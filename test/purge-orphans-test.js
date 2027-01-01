/* A permanent project delete must leave no rows behind in any project-scoped
   table. Events are intentionally retained as audit history. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-purge-orphans-"));
const storageDir = path.join(temp, "files");
const dbPath = path.join(temp, "orphans.sqlite");
const port = 12520 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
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
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const merged = Object.assign({}, headers || {});
    if (token) merged.authorization = "Bearer " + token;
    if (payload) {
      merged["content-type"] = Buffer.isBuffer(body) ? "application/octet-stream" : "application/json";
      merged["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers: merged }, (res) => {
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

function countBlobs() {
  let count = 0;
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else count += 1;
    }
  };
  walk(storageDir);
  return count;
}

const design = (text) => ({
  id: "orphan-design",
  name: "孤儿检查稿",
  format: "sketch",
  parserVersion: 7,
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    background: "#FFFFFF",
    layers: [{
      name: "标题",
      kind: "text",
      x: 24,
      y: 40,
      w: 220,
      h: 30,
      text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
    }]
  }]
});

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "清理检查"
    });
    const token = owner.json.token;
    const userId = owner.json.user.id;
    await request("POST", "/api/projects", token, { id: "orphan-proj", name: "孤儿数据检查" });
    await request("PUT", "/api/projects/orphan-proj/designs/orphan-design", token, design("第一版"));
    await request("PUT", "/api/projects/orphan-proj/designs/orphan-design", token, design("第二版"));
    await request("POST", "/api/projects/orphan-proj/comments", token, {
      body: "清理检查评论", designId: "orphan-design", boardIndex: 0, x: 10, y: 10
    });
    const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");
    await request("POST", "/api/projects/orphan-proj/files", token,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
      { "x-file-name": b64("orphan.sketch"), "x-file-ext": "sketch", "x-file-kind": "sketch", "x-file-boards": "1", "x-file-meta": b64("{}") });
    await request("PUT", "/api/projects/orphan-proj/star", token);
    const share = await request("POST", "/api/projects/orphan-proj/share", token, { allowDownload: true });
    const shareToken = share.json.token;
    await request("POST", "/api/projects/orphan-proj/tokens", token, { name: "清理检查", download: true });
    await request("PUT", "/api/projects/orphan-proj/webhook", token, {
      url: "http://127.0.0.1:1/hook", secret: "orphan-secret", events: ["design.saved"], enabled: true
    });

    const db = new Database(dbPath);
    db.prepare("insert into notifications (id, user_id, kind, project_id, design_id, payload, read_at, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("ntf-orphan", userId, "design.saved", "orphan-proj", null, "{}", null, new Date().toISOString());
    db.prepare("insert into webhook_deliveries (id, project_id, event, status, ok, attempts, duration_ms, error, body, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run("wh-orphan", "orphan-proj", "design.saved", 200, 1, 1, 10, "", "{}", new Date().toISOString());
    db.close();

    await request("DELETE", "/api/projects/orphan-proj", token);
    const purge = await request("DELETE", "/api/trash/orphan-proj", token);

    const after = new Database(dbPath, { readonly: true });
    const tables = ["projects", "project_members", "project_stars", "files", "designs", "design_versions", "design_search", "comments", "shares", "notifications", "access_tokens", "webhooks", "webhook_deliveries"];
    const counts = {};
    tables.forEach((table) => {
      counts[table] = after.prepare("select count(*) n from " + table + " where " + (table === "projects" ? "id" : "project_id") + " = ?").get("orphan-proj").n;
    });
    const events = after.prepare("select kind, user_id from events where project_id = ? order by id asc").all("orphan-proj");
    after.close();

    results.purge = { status: purge.status, removedBlobs: purge.json && purge.json.removedBlobs };
    results.counts = counts;
    results.blobs = countBlobs();
    results.events = events.map((event) => event.kind);

    const goneProject = await request("GET", "/api/projects/orphan-proj", token);
    const goneAudit = await request("GET", "/api/projects/orphan-proj/audit", token);
    const goneDeliveries = await request("GET", "/api/projects/orphan-proj/webhook/deliveries", token);
    const goneShare = await request("GET", "/api/share/" + encodeURIComponent(shareToken));
    const goneSearch = await request("GET", "/api/search?q=" + encodeURIComponent("孤儿检查稿"), token);
    const goneResources = await request("GET", "/api/resources", token);
    results.visibility = {
      project: goneProject.status,
      audit: goneAudit.status,
      deliveries: goneDeliveries.status,
      share: goneShare.status,
      search: goneSearch.json.designs.length,
      resourceProject: goneResources.json.projects.some((project) => project.id === "orphan-proj"),
      resourceSources: goneResources.json.tokens.colors.some((color) =>
        (color.sources || []).some((source) => source.projectId === "orphan-proj"))
    };

    const failures = [];
    Object.keys(counts).forEach((table) => {
      if (counts[table] !== 0) failures.push("orphan " + table);
    });
    if (results.blobs !== 0) failures.push("orphan blobs");
    if (!events.some((event) => event.kind === "project.purged" && event.user_id === userId)) failures.push("purge audit");
    if (results.visibility.project !== 404 || results.visibility.audit !== 404 ||
      results.visibility.deliveries !== 404 || results.visibility.share !== 404 ||
      results.visibility.search !== 0 || results.visibility.resourceProject !== false ||
      results.visibility.resourceSources !== false) failures.push("purge visibility");
    results.failures = failures;
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-500) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
