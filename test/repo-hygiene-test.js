/* Keeps the repository fit to be public. What must never be in it again is
   looked for where it would show up: in the files, in the commits of this
   branch and, when asked, in the files of every commit there has been.

   The strings that are private to the owner are not written here, where they
   would be published in turn. They come from HYGIENE_DENY in the environment
   (what the continuous integration is given as a secret) or, failing that,
   from `git config hygiene.deny` of the checkout. Either is a list separated
   by commas or new lines. Without a list the private strings are not looked
   for, except on main where the integration requires them (HYGIENE_REQUIRE_DENY=1).
     npm run test:repo-hygiene                     files and the commits of this branch
     HYGIENE_HISTORY=1 npm run test:repo-hygiene    and the files of every commit */
"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const SIZE_LIMIT = 5 * 1024 * 1024;
const historyToo = process.env.HYGIENE_HISTORY === "1";

function git(args) {
  const result = spawnSync("git", args, { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  return { status: result.status, text: result.stdout.toString("utf8"), error: result.stderr.toString("utf8").trim() };
}

/* the folder of a user on a development machine: a path under it tells where
   on whose disk a file lay, and works on no other machine. The name of the
   folder starts with a letter or a digit, so that an example with a placeholder
   in its place does not count. */
const PERSONAL_PATH = [
  /[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9][^\\"'/\s]*/,
  /\/(Users|home)\/[A-Za-z0-9][A-Za-z0-9._-]*\//
];
const SECRET = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /gh[pousr]_[0-9A-Za-z]{30,}/],
  ["Amazon access key", /AKIA[0-9A-Z]{16}/],
  ["Slack token", /xox[baprs]-[0-9A-Za-z-]{10,}/],
  ["Figma token", /figd_[0-9A-Za-z]{30,}/]
];

const checks = [];
const check = (name, ok, detail) => { checks.push([name, !!ok, detail || ""]); };

const repo = git(["rev-parse", "--is-inside-work-tree"]);
if (repo.status !== 0 || repo.text.trim() !== "true") {
  console.log("FAIL - the repository is a git checkout (git says: " + (repo.error || repo.text.trim()) + ")");
  process.exit(1);
}

/* ---------- the files ---------- */
const listed = git(["ls-files", "-z"]);
const files = listed.status === 0 ? listed.text.split("\0").filter(Boolean) : [];
check("the files of the repository can be listed", listed.status === 0 && files.length > 0, listed.error);

let largest = { file: "", size: 0 };
const oversized = [];
const contents = new Map();
const text = new Map();
for (const file of files) {
  let data;
  try {
    data = fs.readFileSync(path.join(root, file));
  } catch (error) {
    continue;
  }
  contents.set(file, data);
  if (data.length > largest.size) largest = { file, size: data.length };
  if (data.length > SIZE_LIMIT) oversized.push(file + " (" + (data.length / 1048576).toFixed(1) + " MB)");
  if (!data.subarray(0, 8000).includes(0)) text.set(file, data.toString("utf8"));
}
check("no file over " + (SIZE_LIMIT / 1048576) + " MB is kept in the repository" + (oversized.length ? ": " + oversized.join(", ") : ""),
  !oversized.length, "largest: " + largest.file + " (" + (largest.size / 1048576).toFixed(1) + " MB)");

const where = (patterns) => {
  const found = [];
  for (const [file, content] of text) {
    for (const [label, pattern] of patterns) {
      const match = pattern.exec(content);
      if (match) found.push(file + ": " + (label || match[0]));
    }
  }
  return found;
};
const personal = where(PERSONAL_PATH.map((pattern) => ["", pattern]));
check("no path of a personal machine is in the files" + (personal.length ? ": " + personal.slice(0, 6).join(", ") : ""), personal.length === 0);

const secrets = where(SECRET);
check("no private key or service token is in the files" + (secrets.length ? ": " + secrets.slice(0, 6).join(", ") : ""), secrets.length === 0);

const ignore = text.get(".gitignore") || "";
check(".gitignore keeps the local configuration and data out", /^\.env\s*$/m.test(ignore) && /^server\/data\/\s*$/m.test(ignore) && /^\.zcode\/\s*$/m.test(ignore));
check("package-lock.json is kept, so that an install can be repeated", files.includes("package-lock.json"));
/* kept out on purpose: the plans and designs made with an agent stay on the machine of the owner */
const notes = files.filter((file) => file.startsWith("docs/superpowers/"));
check("the planning notes under docs/superpowers/ are not in the repository", notes.length === 0, notes.slice(0, 6).join(", "));

/* ---------- the private strings ---------- */
const fromConfig = git(["config", "--get", "hygiene.deny"]);
const deny = (process.env.HYGIENE_DENY || (fromConfig.status === 0 ? fromConfig.text : ""))
  .split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);
if (!deny.length) {
  if (process.env.HYGIENE_REQUIRE_DENY === "1") {
    check("the integration is given the private strings (HYGIENE_DENY)", false, "the secret is empty or not set");
  } else if (process.env.CI) {
    console.log("note - HYGIENE_DENY is not set (pull requests from forks and Dependabot do not get it): private strings are only checked on main");
  } else {
    console.log("note - HYGIENE_DENY is not set and `git config hygiene.deny` is empty: private strings are not looked for");
  }
} else {
  const inFiles = [];
  for (const [file, data] of contents) {
    for (const item of deny) if (data.includes(Buffer.from(item))) inFiles.push(file);
  }
  check("none of the " + deny.length + " private strings is in the files" + (inFiles.length ? ": " + inFiles.slice(0, 6).join(", ") : ""), inFiles.length === 0);

  /* one record per commit, cut at NUL: names, addresses, message */
  const log = git(["log", "--format=%an%n%ae%n%cn%n%ce%n%B%x00", "HEAD"]);
  const commits = log.text.split("\0").filter((record) => record.trim() !== "");
  const badCommits = commits.filter((record) => deny.some((item) => record.includes(item)));
  check("none of the private strings is in the " + commits.length + " commits of this branch" +
    (badCommits.length ? ": " + badCommits.length + " commit(s) carry one" : ""), log.status === 0 && commits.length > 0 && badCommits.length === 0);

  if (historyToo) {
    /* -S lists the commits in which the number of times a string occurs changed */
    const carriers = deny.flatMap((item) => git(["log", "--format=%h %s", "-S" + item, "HEAD"]).text.split("\n").filter(Boolean));
    check("none of the private strings is in the files of any of the " + commits.length + " commits" +
      (carriers.length ? ": " + carriers.slice(0, 6).join("; ") : ""), carriers.length === 0);
  }
}

/* ---------- the answer ---------- */
checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "out", "repo-hygiene.json"), JSON.stringify({
  checkedAt: new Date().toISOString(),
  files: files.length,
  largest,
  privateStrings: deny.length,
  history: historyToo,
  checks: checks.map(([name, ok, detail]) => ({ name, ok, detail })),
  authors: git(["log", "--format=%an <%ae>", "HEAD"]).text.split("\n").filter(Boolean).filter((value, index, all) => all.indexOf(value) === index)
}, null, 2));
process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
