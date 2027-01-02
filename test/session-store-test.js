/* Sessions on the real server, read in its database: a session token is kept
   as its hash and never as it was given out, the token itself still opens its
   session, a row with a plain token lets nobody in, a new password ends the
   other sessions, and signing out removes the row. */
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-session-store-"));
const dbPath = path.join(temp, "sessions.sqlite");
const port = 15320 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const account = "owner@example.com";
const password = "correct horse battery";
const nextPassword = "a different password";

let server = null;
let serverOutput = "";

function startServer() {
  serverOutput = "";
  server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STORAGE_DIR: path.join(temp, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0"
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve();
    server.kill();
    const timer = setTimeout(resolve, 3000);
    server.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

function request(pathname, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const body = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (body) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(body.length);
    }
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: options.method || "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await request("/api/health")).status === 200) return;
    } catch (error) { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const bearer = (token) => ({ authorization: "Bearer " + token });

/* what the sessions table holds, with the server up or down */
function openDb(readonly) {
  return new Database(dbPath, readonly ? { readonly: true } : {});
}
function storedTokens() {
  const db = openDb(true);
  try {
    return db.prepare("SELECT token FROM sessions").all().map((row) => row.token);
  } finally {
    db.close();
  }
}
function eventKindCount(kind) {
  const db = openDb(true);
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = ?").get(kind).n;
  } finally {
    db.close();
  }
}
function userIdOf(name) {
  const db = openDb(true);
  try {
    return db.prepare("SELECT id FROM users WHERE account = ?").get(name).id;
  } finally {
    db.close();
  }
}
/* a session row as an older version left it: the token as it was given out */
function addPlainSession(token, userId) {
  const db = openDb(false);
  try {
    db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(token, userId, new Date().toISOString(), new Date(Date.now() + 86400000).toISOString());
  } finally {
    db.close();
  }
}

(async () => {
  const results = {};
  const checks = [];
  const check = (ok, name) => checks.push([name, !!ok]);
  try {
    startServer();
    await waitForServer();

    const registered = await request("/api/auth/register", { method: "POST", headers: { "user-agent": "Lantu Test A" }, body: { account, password, name: "Owner" } });
    const signedIn = await request("/api/auth/login", { method: "POST", headers: { "user-agent": "Lantu Test B" }, body: { account, password } });
    const first = (registered.json && registered.json.token) || "";
    const second = (signedIn.json && signedIn.json.token) || "";
    results.signedIn = { registered: registered.status, signedIn: signedIn.status };

    const kept = storedTokens();
    results.kept = { rows: kept.length, asGiven: [first, second].filter((token) => kept.includes(token)).length, asHash: [first, second].filter((token) => kept.includes(sha256(token))).length };
    check(registered.status === 201 && signedIn.status === 200 && first && second && first !== second, "signing in twice makes two sessions");
    check(kept.length === 2 && results.kept.asGiven === 0 && results.kept.asHash === 2, "a session is kept as the hash of its token, and never as the token");

    const meBearer = await request("/api/me", { headers: bearer(first) });
    const meCookie = await request("/api/me", { headers: { cookie: "yt_session=" + first } });
    results.tokenWorks = { bearer: meBearer.status, cookie: meCookie.status };
    check(meBearer.status === 200 && meCookie.status === 200, "the token itself opens its session, as a bearer token and as a cookie");

    const legacy = "legacy-session-token-as-it-was-given-out";
    const userId = userIdOf(account);
    addPlainSession(legacy, userId);
    const meLegacy = await request("/api/me", { headers: bearer(legacy) });
    results.legacy = { rows: storedTokens().length, me: meLegacy.status };
    check(meLegacy.status === 401, "a session row with the token as an older version left it lets nobody in");

    const changed = await request("/api/auth/password", { method: "POST", headers: bearer(first), body: { currentPassword: password, nextPassword } });
    const meSecond = await request("/api/me", { headers: bearer(second) });
    const meFirst = await request("/api/me", { headers: bearer(first) });
    const afterChange = storedTokens();
    results.newPassword = { changed: changed.status, other: meSecond.status, own: meFirst.status, rows: afterChange.length };
    check(changed.status === 200 && meSecond.status === 401 && meFirst.status === 200, "a new password ends the other sessions and keeps the one that asked");
    check(afterChange.length === 1 && afterChange[0] === sha256(first), "and what is left in the database is the hash of the one kept");

    const again = await request("/api/auth/login", { method: "POST", headers: { "user-agent": "Lantu Test C" }, body: { account, password: nextPassword } });
    const third = (again.json && again.json.token) || "";
    const afterAgain = storedTokens();
    results.signInAgain = { signedIn: again.status, rows: afterAgain.length };
    check(again.status === 200 && third && afterAgain.length === 2 && afterAgain.indexOf(sha256(third)) > -1, "signing in with the new password makes a fresh session kept as a hash");

    /* Active sessions: metadata, revoke one other device, protect the current
       one, and sign out everywhere else. */
    const listed = await request("/api/me/sessions", { headers: bearer(first) });
    const listedRows = (listed.json && listed.json.sessions) || [];
    const currentRow = listedRows.filter((row) => row.current)[0];
    const otherRow = listedRows.filter((row) => !row.current)[0];
    results.sessions = {
      status: listed.status,
      count: listedRows.length,
      current: currentRow && { id: currentRow.id.slice(0, 4) + "...", ua: currentRow.userAgent, ip: currentRow.ip, expires: Boolean(currentRow.expiresAt) },
      other: otherRow && { ua: otherRow.userAgent, current: otherRow.current }
    };
    check(listed.status === 200 && listedRows.length === 2 && Boolean(currentRow) && Boolean(otherRow) &&
      currentRow.userAgent === "Lantu Test A" && currentRow.ip === "127.0.0.1" && currentRow.expiresAt &&
      otherRow.userAgent === "Lantu Test C" && otherRow.current === false,
      "active sessions list current/other devices with metadata");
    const deleteCurrent = currentRow ? await request("/api/me/sessions/" + encodeURIComponent(currentRow.id), { method: "DELETE", headers: bearer(first) }) : null;
    const revoked = otherRow ? await request("/api/me/sessions/" + encodeURIComponent(otherRow.id), { method: "DELETE", headers: bearer(first) }) : null;
    const meThirdAfterRevoke = await request("/api/me", { headers: bearer(third) });
    const meFirstAfterRevoke = await request("/api/me", { headers: bearer(first) });
    results.revokeOne = {
      current: deleteCurrent && deleteCurrent.status,
      currentCode: deleteCurrent && deleteCurrent.json && deleteCurrent.json.error && deleteCurrent.json.error.code,
      other: revoked && revoked.status,
      otherAfter: meThirdAfterRevoke.status,
      currentAfter: meFirstAfterRevoke.status
    };
    check(deleteCurrent && deleteCurrent.status === 400 && results.revokeOne.currentCode === "current_session" &&
      revoked && revoked.status === 200 && meThirdAfterRevoke.status === 401 && meFirstAfterRevoke.status === 200,
      "revoking another device ends only that session; the current session stays");

    const again2 = await request("/api/auth/login", { method: "POST", headers: { "user-agent": "Lantu Test D" }, body: { account, password: nextPassword } });
    const fourth = (again2.json && again2.json.token) || "";
    const revokeOthers = await request("/api/me/sessions/revoke-others", { method: "POST", headers: bearer(first) });
    const meFourth = await request("/api/me", { headers: bearer(fourth) });
    const afterRevokeOthers = await request("/api/me/sessions", { headers: bearer(first) });
    const finalRows = (afterRevokeOthers.json && afterRevokeOthers.json.sessions) || [];
    results.revokeOthers = {
      status: revokeOthers.status,
      removed: revokeOthers.json && revokeOthers.json.removed,
      fourthAfter: meFourth.status,
      remaining: finalRows.length,
      currentOnly: finalRows.length === 1 && finalRows[0].current === true,
      audit: eventKindCount("auth.session.revoked")
    };
    check(revokeOthers.status === 200 && revokeOthers.json && revokeOthers.json.removed === 1 &&
      fourth && meFourth.status === 401 && finalRows.length === 1 && finalRows[0].current === true &&
      results.revokeOthers.audit >= 2,
      "signing out other devices keeps the current session and writes the audit event");

    const out = await request("/api/auth/logout", { method: "POST", headers: bearer(third) });
    const meOut = await request("/api/me", { headers: bearer(third) });
    const firstOut = await request("/api/auth/logout", { method: "POST", headers: bearer(first) });
    const firstMe = await request("/api/me", { headers: bearer(first) });
    results.signedOut = { logout: out.status, me: meOut.status, first: firstOut.status, firstMe: firstMe.status, rows: storedTokens().length };
    check(out.status === 200 && meOut.status === 401 && firstOut.status === 200 && firstMe.status === 401 && storedTokens().length === 0, "signing out takes each session out of the database");
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-800));
    checks.push(["test completes", false]);
  } finally {
    await stopServer();
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "session-store.json"), JSON.stringify({ results, checks }, null, 2));
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* left behind */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 300);
  }
})();
