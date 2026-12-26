/* Sessions on the real server, read in its database: a session token is kept
   as its hash and never as it was given out, the token itself still opens its
   session, a row with the token as an older version left it lets nobody in, a
   new password ends the other sessions, and the sessions of a database made
   before this go when the server starts. */
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-session-store-"));
const dbPath = path.join(temp, "sessions.sqlite");
const port = 15320 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const account = "owner@example.com";
const password = "correct horse battery";
const nextPassword = "a different password";
const MIGRATION = "042_session_tokens_hashed";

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
function migrationRecorded() {
  const db = openDb(true);
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = ?").get(MIGRATION).n;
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

    const registered = await request("/api/auth/register", { method: "POST", body: { account, password, name: "Owner" } });
    const signedIn = await request("/api/auth/login", { method: "POST", body: { account, password } });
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

    /* A database made before this: the step is not put down as done, and the
       rows hold the tokens as they were given out. */
    await stopServer();
    const old = openDb(false);
    try {
      old.prepare("DELETE FROM schema_migrations WHERE id = ?").run(MIGRATION);
      old.prepare("DELETE FROM sessions").run();
    } finally {
      old.close();
    }
    addPlainSession(first, userId);
    addPlainSession(legacy, userId);
    const beforeStart = { rows: storedTokens().length, recorded: migrationRecorded() };

    startServer();
    await waitForServer();
    const meOld = await request("/api/me", { headers: bearer(first) });
    results.upgrade = Object.assign({}, beforeStart, { rowsAfter: storedTokens().length, recordedAfter: migrationRecorded(), me: meOld.status });
    check(beforeStart.rows === 2 && beforeStart.recorded === 0 && results.upgrade.rowsAfter === 0 && results.upgrade.recordedAfter === 1 && meOld.status === 401, "the sessions of a database made before this go when the server starts, and the step is put down as done");

    const again = await request("/api/auth/login", { method: "POST", body: { account, password: nextPassword } });
    const third = (again.json && again.json.token) || "";
    const afterUpgrade = storedTokens();
    results.afterUpgrade = { signedIn: again.status, rows: afterUpgrade.length };
    check(again.status === 200 && third && afterUpgrade.length === 1 && afterUpgrade[0] === sha256(third), "whoever held one signs in again, and that session is kept the same way");

    const out = await request("/api/auth/logout", { method: "POST", headers: bearer(third) });
    const meOut = await request("/api/me", { headers: bearer(third) });
    results.signedOut = { logout: out.status, me: meOut.status, rows: storedTokens().length };
    check(out.status === 200 && meOut.status === 401 && storedTokens().length === 0, "signing out takes the session out of the database");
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
