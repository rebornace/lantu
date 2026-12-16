/* Audit trail around project deletion: deleted/restored stay attached to the
   project, manual purge keeps the operator, and automatic expiry records a
   system event with no user. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-audit-life-"));
const dbPath = path.join(temp, "audit.sqlite");
const port = 12420 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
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
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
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

function eventsFor(projectId) {
  const db = new Database(dbPath, { readonly: true });
  const rows = db.prepare("select kind, user_id, project_id, payload, created_at from events where project_id = ? order by id asc").all(projectId);
  db.close();
  return rows.map((row) => ({
    kind: row.kind,
    userId: row.user_id,
    projectId: row.project_id,
    payload: JSON.parse(row.payload || "{}"),
    createdAt: row.created_at
  }));
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "审计测试"
    });
    const token = owner.json.token;
    const userId = owner.json.user.id;

    await request("POST", "/api/projects", token, { id: "audit-restore", name: "审计恢复项目" });
    await request("DELETE", "/api/projects/audit-restore", token);
    await request("POST", "/api/trash/audit-restore/restore", token);
    const restoredAudit = await request("GET", "/api/projects/audit-restore/audit?limit=50", token);
    results.restored = {
      status: restoredAudit.status,
      kinds: restoredAudit.json && restoredAudit.json.events ? restoredAudit.json.events.map((event) => event.kind) : []
    };

    await request("DELETE", "/api/projects/audit-restore", token);
    const db = new Database(dbPath);
    db.prepare("update projects set deleted_at = ? where id = ?")
      .run(new Date(Date.now() - 31 * 86400000).toISOString(), "audit-restore");
    db.close();
    await request("GET", "/api/trash", token);
    results.autoPurge = eventsFor("audit-restore");

    await request("POST", "/api/projects", token, { id: "audit-manual", name: "审计手动删除项目" });
    await request("DELETE", "/api/projects/audit-manual", token);
    await request("DELETE", "/api/trash/audit-manual", token);
    results.manualPurge = eventsFor("audit-manual");

    const auto = results.autoPurge.filter((event) => event.kind === "project.auto_purged")[0];
    const manual = results.manualPurge.filter((event) => event.kind === "project.purged")[0];
    const checks = [
      [results.restored.status === 200 &&
        results.restored.kinds.indexOf("project.deleted") > -1 &&
        results.restored.kinds.indexOf("project.restored") > -1, "deleted/restored audit stays on the project"],
      [Boolean(auto) && auto.userId === null && auto.projectId === "audit-restore" &&
        auto.payload.name === "审计恢复项目", "automatic purge is a system event"],
      [Boolean(manual) && manual.userId === userId && manual.projectId === "audit-manual",
        "manual purge keeps the operator"],
      [results.autoPurge.some((event) => event.kind === "project.deleted") &&
        results.autoPurge.some((event) => event.kind === "project.auto_purged"), "auto purge keeps the prior delete event"],
      [results.manualPurge.some((event) => event.kind === "project.deleted") &&
        results.manualPurge.some((event) => event.kind === "project.purged"), "manual purge keeps the prior delete event"]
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
