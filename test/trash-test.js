/* Recycle bin: a deleted project lists with who deleted it and how long is left,
   can be restored, and can be removed for good — which also takes its files off
   disk. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-trash-"));
const storageDir = path.join(temp, "files");
const port = 9500 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "trash.sqlite"),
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

function request(pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const body = options.body === undefined ? null
      : Buffer.isBuffer(options.body) ? options.body : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (body) {
      headers["content-type"] = options.contentType || "application/json";
      headers["content-length"] = String(body.length);
    }
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method: options.method || "GET", headers }, (res) => {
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
    if (body) req.write(body);
    req.end();
  });
}

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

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

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const registered = await request("/api/auth/register", {
      method: "POST",
      body: { account: "owner@example.com", password: "trash test password", name: "示例管理员" }
    });
    const auth = { authorization: "Bearer " + registered.json.token };

    await request("/api/projects", { method: "POST", headers: auth, body: { id: "proj-trash", name: "被删的项目" } });
    const db = new Database(path.join(temp, "trash.sqlite"));
    db.prepare("insert into notifications (id, user_id, kind, project_id, design_id, payload, read_at, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("ntf-purge-test", registered.json.user.id, "design.saved", "proj-trash", null, "{}", null, new Date().toISOString());
    db.close();

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const upload = await request("/api/projects/proj-trash/files", {
      method: "POST",
      headers: Object.assign({
        "content-type": "application/octet-stream",
        "x-file-name": b64("design.sketch"),
        "x-file-ext": "sketch",
        "x-file-kind": "sketch",
        "x-file-boards": "2",
        "x-file-meta": b64("{}")
      }, auth),
      body: png,
      contentType: "application/octet-stream"
    });
    results.upload = { status: upload.status, blobs: countBlobs() };

    const deleted = await request("/api/projects/proj-trash", { method: "DELETE", headers: auth });
    const trash = await request("/api/trash", { headers: auth });
    results.afterDelete = {
      status: deleted.status,
      count: trash.json.projects.length,
      entry: trash.json.projects[0] && {
        name: trash.json.projects[0].name,
        files: trash.json.projects[0].files,
        deletedBy: trash.json.projects[0].deletedBy,
        daysLeft: trash.json.projects[0].daysLeft
      }
    };

    const stillListed = await request("/api/projects", { headers: auth });
    results.hiddenFromProjects = stillListed.json.projects.length;
    const notificationsWhileDeleted = await request("/api/notifications", { headers: auth });
    results.notificationsWhileDeleted = {
      count: notificationsWhileDeleted.json.notifications.length,
      unread: notificationsWhileDeleted.json.unread
    };

    const restored = await request("/api/trash/proj-trash/restore", { method: "POST", headers: auth });
    const trashAfterRestore = await request("/api/trash", { headers: auth });
    const projectsAfterRestore = await request("/api/projects", { headers: auth });
    const notificationsAfterRestore = await request("/api/notifications", { headers: auth });
    results.restore = {
      status: restored.status,
      trash: trashAfterRestore.json.projects.length,
      projects: projectsAfterRestore.json.projects.length,
      notifications: notificationsAfterRestore.json.notifications.length,
      unread: notificationsAfterRestore.json.unread
    };

    /* restore again: it isn't in the bin any more */
    const restoreTwice = await request("/api/trash/proj-trash/restore", { method: "POST", headers: auth });
    results.restoreNotInBin = restoreTwice.status;

    await request("/api/projects/proj-trash", { method: "DELETE", headers: auth });
    const purged = await request("/api/trash/proj-trash", { method: "DELETE", headers: auth });
    const afterPurgeProjects = await request("/api/projects", { headers: auth });
    const filesAfter = await request("/api/projects/proj-trash/files", { headers: auth });
    const afterDb = new Database(path.join(temp, "trash.sqlite"), { readonly: true });
    const notificationsLeft = afterDb.prepare("select count(*) n from notifications where project_id = ?").get("proj-trash").n;
    afterDb.close();
    results.purge = {
      status: purged.status,
      removedBlobs: purged.json && purged.json.removedBlobs,
      projects: afterPurgeProjects.json.projects.length,
      filesStatus: filesAfter.status,
      blobs: countBlobs(),
      notifications: notificationsLeft
    };

    const purgePlain = await request("/api/trash/proj-trash", { method: "DELETE", headers: auth });
    results.purgeMissing = purgePlain.status;

    /* A project older than 30 days is removed when the bin is read. */
    await request("/api/projects", { method: "POST", headers: auth, body: { id: "proj-expired", name: "过期项目" } });
    await request("/api/projects/proj-expired/files", {
      method: "POST",
      headers: Object.assign({
        "content-type": "application/octet-stream",
        "x-file-name": b64("expired.sketch"),
        "x-file-ext": "sketch",
        "x-file-kind": "sketch",
        "x-file-boards": "1",
        "x-file-meta": b64("{}")
      }, auth),
      body: png,
      contentType: "application/octet-stream"
    });
    await request("/api/projects/proj-expired", { method: "DELETE", headers: auth });
    const expiredDb = new Database(path.join(temp, "trash.sqlite"));
    expiredDb.prepare("update projects set deleted_at = ? where id = ?")
      .run(new Date(Date.now() - 31 * 86400000).toISOString(), "proj-expired");
    expiredDb.close();
    const beforeExpiryCleanup = countBlobs();
    const expiryTrash = await request("/api/trash", { headers: auth });
    const afterExpiryDb = new Database(path.join(temp, "trash.sqlite"), { readonly: true });
    const expiredRows = afterExpiryDb.prepare("select count(*) n from projects where id = ?").get("proj-expired").n;
    afterExpiryDb.close();
    results.expiry = {
      trash: expiryTrash.json.projects.length,
      blobsBefore: beforeExpiryCleanup,
      blobsAfter: countBlobs(),
      rows: expiredRows,
      fileStatus: (await request("/api/projects/proj-expired/files", { headers: auth })).status
    };

    results.checks = {
      listedAfterDelete: results.afterDelete.status === 200 && results.afterDelete.count === 1 &&
        results.afterDelete.entry.name === "被删的项目" && results.afterDelete.entry.files === 1,
      namesTheOperator: results.afterDelete.entry.deletedBy === "示例管理员",
      retentionShown: results.afterDelete.entry.daysLeft === 30,
      hiddenFromProjects: results.hiddenFromProjects === 0,
      notificationsHiddenInTrash: results.notificationsWhileDeleted.count === 0 &&
        results.notificationsWhileDeleted.unread === 0,
      restoreWorks: results.restore.status === 200 && results.restore.trash === 0 && results.restore.projects === 1 &&
        results.restore.notifications === 1 && results.restore.unread === 1,
      restoreRefusedOutsideBin: results.restoreNotInBin === 404,
      purgeRemovesRowsAndFiles: results.purge.status === 200 && results.purge.removedBlobs === 1 &&
        results.purge.projects === 0 && results.purge.filesStatus === 404 && results.purge.blobs === 0 &&
        results.purge.notifications === 0,
      purgeRefusedOutsideBin: results.purgeMissing === 404,
      expiredProjectAutoPurged: results.expiry.trash === 0 && results.expiry.blobsBefore === 1 &&
        results.expiry.blobsAfter === 0 && results.expiry.rows === 0 && results.expiry.fileStatus === 404
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-600));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
