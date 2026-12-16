/* Auto-expiry and manual purge can fire at the same time. The project must be
   removed once, with one audit event and no 5xx, and a repeated manual delete is
   an idempotent success. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-purge-race-"));
const dbPath = path.join(temp, "race.sqlite");
const storageDir = path.join(temp, "files");
const port = 12620 + Math.floor(Math.random() * 60);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STORAGE_DIR: storageDir,
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = headers["content-type"] || (Buffer.isBuffer(body) ? "application/octet-stream" : "application/json");
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function countBlobs() {
  if (!fs.existsSync(storageDir)) return 0;
  let count = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else count += 1;
    }
  };
  walk(storageDir);
  return count;
}

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "purge-race@example.com", password: "purge race password", name: "清理并发"
    });
    const token = owner.json.token;

    /* Expired project: bin reads and manual delete race. */
    await request("POST", "/api/projects", token, { id: "race-expired", name: "并发过期项目" });
    await request("POST", "/api/projects/race-expired/files", token, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), {
      "x-file-name": b64("race.sketch"), "x-file-ext": "sketch", "x-file-kind": "sketch", "x-file-boards": "1", "x-file-meta": b64("{}")
    });
    await request("DELETE", "/api/projects/race-expired", token);
    const db = new Database(dbPath);
    db.prepare("update projects set deleted_at = ? where id = ?")
      .run(new Date(Date.now() - 31 * 86400000).toISOString(), "race-expired");
    db.close();

    const tasks = [];
    for (let i = 0; i < 6; i += 1) {
      tasks.push(request("GET", "/api/trash", token));
      tasks.push(request("DELETE", "/api/trash/race-expired", token));
    }
    const responses = await Promise.all(tasks);
    const after = new Database(dbPath, { readonly: true });
    const projectRows = after.prepare("select count(*) n from projects where id = ?").get("race-expired").n;
    const fileRows = after.prepare("select count(*) n from files where project_id = ?").get("race-expired").n;
    const purgeEvents = after.prepare("select kind from events where project_id = ? and kind in ('project.purged','project.auto_purged')").all("race-expired");
    const deleteEvents = after.prepare("select count(*) n from events where project_id = ? and kind = 'project.deleted'").get("race-expired").n;
    after.close();
    results.expired = {
      statuses: responses.map((row) => row.status),
      projectRows,
      fileRows,
      blobs: countBlobs(),
      purgeEvents: purgeEvents.map((row) => row.kind),
      deleteEvents
    };

    /* Non-expired project: repeated manual deletes race. */
    await request("POST", "/api/projects", token, { id: "race-manual", name: "并发手动项目" });
    await request("POST", "/api/projects/race-manual/files", token, Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]), {
      "x-file-name": b64("manual.sketch"), "x-file-ext": "sketch", "x-file-kind": "sketch", "x-file-boards": "1", "x-file-meta": b64("{}")
    });
    await request("DELETE", "/api/projects/race-manual", token);
    const manualResponses = await Promise.all(Array.from({ length: 6 }, () =>
      request("DELETE", "/api/trash/race-manual", token)
    ));
    const afterManual = new Database(dbPath, { readonly: true });
    const manualRows = afterManual.prepare("select count(*) n from projects where id = ?").get("race-manual").n;
    const manualEvents = afterManual.prepare("select kind from events where project_id = ? and kind = 'project.purged'").all("race-manual");
    afterManual.close();
    results.manual = {
      statuses: manualResponses.map((row) => row.status),
      projectRows: manualRows,
      purgeEvents: manualEvents.length,
      alreadyPurged: manualResponses.filter((row) => row.json && row.json.alreadyPurged).length,
      blobs: countBlobs()
    };

    const checks = [
      [results.expired.statuses.every((status) => status < 500), "expired race has no 5xx"],
      [results.expired.projectRows === 0 && results.expired.fileRows === 0 && results.expired.blobs === 0,
        "expired project removed once with files"],
      [results.expired.purgeEvents.length === 1 && results.expired.deleteEvents === 1,
        "expired race writes one purge audit"],
      [results.manual.statuses.every((status) => status < 500), "manual race has no 5xx"],
      [results.manual.projectRows === 0 && results.manual.blobs === 0 && results.manual.purgeEvents === 1,
        "manual race purges once"],
      [results.manual.alreadyPurged >= 1 || results.manual.statuses.indexOf(404) > -1,
        "repeated manual delete is idempotent"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-500) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
