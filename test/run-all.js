/* Runs every `test:*` script of package.json one after another, which is how
   the suite is meant to be run: never two at once, since most of them start a
   server and a browser of their own. A test that runs out of time is stopped
   together with the server and browser it started. What each test printed is
   kept under test/out/all/, with a summary.json next to it.
     npm test                        all of them
     ONLY=cloud,live npm test        only these (names without the `test:` prefix)
     TEST_LIMIT_MS=600000 npm test   a longer limit for one test (5 minutes by default) */
"use strict";

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const outDir = path.join(__dirname, "out", "all");
const limit = Number(process.env.TEST_LIMIT_MS || 300000);
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const all = Object.keys(pkg.scripts).filter((name) => name.startsWith("test:"));
const wanted = process.env.ONLY ? process.env.ONLY.split(",").map((name) => name.trim()).filter(Boolean) : null;
if (wanted) {
  const unknown = wanted.filter((name) => !all.includes("test:" + name));
  if (unknown.length) {
    console.error("no such test: " + unknown.join(", ") + "   (names are those of package.json without the `test:` prefix)");
    process.exit(2);
  }
}
const list = wanted ? all.filter((name) => wanted.includes(name.slice(5))) : all;

fs.mkdirSync(outDir, { recursive: true });

/* the test leads its own process group, so that everything it started goes with it */
function stopTree(child) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      child.kill("SIGKILL");
    }
  }
}

function run(name) {
  return new Promise((resolve) => {
    const words = pkg.scripts[name].split(/\s+/);
    if (words[0] !== "node") {
      resolve({ name, status: "skipped", reason: "not a plain node script: " + pkg.scripts[name], ms: 0, output: "" });
      return;
    }
    const started = Date.now();
    let output = "";
    let timedOut = false;
    const child = spawn(process.execPath, words.slice(1), {
      cwd: root,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32"
    });
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(child);
    }, limit);
    /* the end of what a test printed is what explains a failure */
    const take = (chunk) => {
      output += chunk;
      if (output.length > 600000) output = output.slice(-300000);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ name, status: "error", code: null, ms: Date.now() - started, output: output + String(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ name, status: timedOut ? "timeout" : code === 0 ? "pass" : "fail", code, ms: Date.now() - started, output });
    });
  });
}

(async () => {
  const results = [];
  for (const name of list) {
    process.stdout.write("-> " + name + " ... ");
    const result = await run(name);
    fs.writeFileSync(path.join(outDir, name.slice(5) + ".log"), result.output);
    results.push(result);
    process.stdout.write(result.status + "  " + (result.ms / 1000).toFixed(1) + "s\n");
  }
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(results.map((result) => {
    const rest = Object.assign({}, result);
    delete rest.output;
    return rest;
  }), null, 2));

  const count = (status) => results.filter((result) => result.status === status).length;
  console.log("\n" + results.length + " run: " + count("pass") + " passed, " + (results.length - count("pass")) + " not passed" +
    "   (" + (results.reduce((sum, result) => sum + result.ms, 0) / 60000).toFixed(1) + " minutes)");
  for (const result of results) {
    if (result.status === "pass") continue;
    console.log("\n[" + result.status + "] " + result.name + "  (" + (result.ms / 1000).toFixed(1) + "s)");
    if (result.reason) console.log("  " + result.reason);
    const lines = String(result.output || "").split("\n").filter((line) => line.trim() !== "");
    /* a line is cut late: the reason of an exception thrown in the page comes
       at the end of one long line */
    for (const line of lines.slice(-15)) console.log("  | " + line.slice(0, 2000));
  }
  if (results.some((result) => result.status !== "pass")) console.log("\nlogs: test/out/all/");
  process.exit(results.length && results.every((result) => result.status === "pass") ? 0 : 1);
})();
