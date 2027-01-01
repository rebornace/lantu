/* Backup + restore drill: snapshot a running server's database and local files,
   change the data, restore, and check the original project and file bytes. */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-backup-"));
const port = 10720 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const dataDir = path.join(temp, "data");
const dbPath = path.join(dataDir, "lantu.sqlite");
const storageDir = path.join(dataDir, "files");
const env = Object.assign({}, process.env, {
  PORT: String(port),
  HOST: "127.0.0.1",
  DATA_DIR: dataDir,
  DB_PATH: dbPath,
  STORAGE_DIR: storageDir,
  STORAGE_DRIVER: "local",
  PUBLIC_DIR: path.join(appDir, "dist"),
  METRICS_TOKEN: "metrics-test",
  ACCESS_LOG: "0"
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;

function startServer() {
  server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  server.stdout.on("data", (c) => { output += c.toString(); });
  server.stderr.on("data", (c) => { output += c.toString(); });
  return { process: server, output: () => output };
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server || server.killed) return resolve();
    server.once("exit", () => resolve());
    server.kill();
    setTimeout(resolve, 2500);
  });
}

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const isBinary = Buffer.isBuffer(body);
    const payload = body === undefined ? null : isBinary ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = isBinary ? "application/octet-stream" : "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, buffer });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer(current) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + current.output().slice(-300));
}

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

(async () => {
  const results = {};
  try {
    const first = startServer();
    await waitForServer(first);
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "备份测试"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "before-backup", name: "备份前项目" });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6, 5]);
    const upload = await request("POST", "/api/projects/before-backup/files", token, png, {
      "x-file-name": b64("备份图片.png"),
      "x-file-ext": "png",
      "x-file-kind": "image",
      "x-file-boards": "1",
      "x-file-meta": b64("{}")
    });
    const fileId = upload.json.file.id;
    await request("POST", "/api/projects/before-backup/comments", token, { body: "备份前评论", x: 10, y: 20 });
    await stopServer();

    const backupDir = path.join(temp, "backup");
    const backup = spawnSync(process.execPath, [path.join(appDir, "server", "backup.js"), backupDir], {
      cwd: appDir, env, encoding: "utf8"
    });
    results.backup = {
      status: backup.status,
      manifest: fs.existsSync(path.join(backupDir, "manifest.json")) ? JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8")) : null,
      hasDb: fs.existsSync(path.join(backupDir, "lantu.sqlite")),
      files: fs.existsSync(path.join(backupDir, "files")) ? fs.readdirSync(path.join(backupDir, "files"), { recursive: true }).length : 0,
      statusFile: fs.existsSync(path.join(dataDir, "backup-status.json")) ? JSON.parse(fs.readFileSync(path.join(dataDir, "backup-status.json"), "utf8")) : null,
      output: (backup.stdout || "").slice(0, 200)
    };

    const second = startServer();
    await waitForServer(second);
    await request("POST", "/api/projects", token, { id: "after-backup", name: "备份后新增" });
    await stopServer();

    const restore = spawnSync(process.execPath, [path.join(appDir, "server", "restore.js"), backupDir, "--yes"], {
      cwd: appDir, env, encoding: "utf8"
    });
    results.restore = { status: restore.status, output: (restore.stdout || "").slice(0, 400) };

    const third = startServer();
    await waitForServer(third);
    const list = (await request("GET", "/api/projects", token)).json.projects.map((p) => p.id).sort();
    const file = await request("GET", "/api/projects/before-backup/files/" + fileId + "/content", token);
    const comments = (await request("GET", "/api/projects/before-backup/comments", token)).json.comments;
    const health = await request("GET", "/api/health");
    const metrics = await request("GET", "/metrics", "metrics-test");
    const metricsDenied = await request("GET", "/metrics");
    results.after = {
      projects: list,
      fileStatus: file.status,
      sameBytes: Buffer.compare(file.buffer, png) === 0,
      comments: comments.map((comment) => comment.body),
      backupOk: Boolean(health.json && health.json.backup && health.json.backup.ok),
      metricsStatus: metrics.status,
      metricsDenied: metricsDenied.status,
      metricsText: metrics.text
    };
    results.preRestoreCopies = fs.readdirSync(dataDir).filter((name) => name.indexOf("pre-restore") > -1);
    await stopServer();

    /* Optional encryption: backup with a key, restore without the key is refused, with the key works. */
    const encryptedDir = path.join(temp, "backup-encrypted");
    const encryptedEnv = Object.assign({}, env, { BACKUP_ENCRYPTION_KEY: "backup test passphrase" });
    const encryptedBackup = spawnSync(process.execPath, [path.join(appDir, "server", "backup.js"), encryptedDir], {
      cwd: appDir, env: encryptedEnv, encoding: "utf8"
    });
    const encryptedManifest = fs.existsSync(path.join(encryptedDir, "manifest.json"))
      ? JSON.parse(fs.readFileSync(path.join(encryptedDir, "manifest.json"), "utf8")) : null;
    const encryptedHeader = fs.existsSync(path.join(encryptedDir, "lantu.sqlite"))
      ? fs.readFileSync(path.join(encryptedDir, "lantu.sqlite")).subarray(0, 9).toString("utf8") : "";
    const restoreNoKey = spawnSync(process.execPath, [path.join(appDir, "server", "restore.js"), encryptedDir, "--yes"], {
      cwd: appDir, env, encoding: "utf8"
    });
    const restoreEncrypted = spawnSync(process.execPath, [path.join(appDir, "server", "restore.js"), encryptedDir, "--yes"], {
      cwd: appDir, env: encryptedEnv, encoding: "utf8"
    });
    const fourth = startServer();
    await waitForServer(fourth);
    const encryptedList = (await request("GET", "/api/projects", token)).json.projects.map((p) => p.id).sort();
    const encryptedFile = await request("GET", "/api/projects/before-backup/files/" + fileId + "/content", token);
    await stopServer();
    results.encrypted = {
      backupStatus: encryptedBackup.status,
      manifest: encryptedManifest,
      header: encryptedHeader,
      noKey: { status: restoreNoKey.status, stderr: (restoreNoKey.stderr || "").slice(0, 200) },
      restoreStatus: restoreEncrypted.status,
      projects: encryptedList,
      sameBytes: encryptedFile.status === 200 && Buffer.compare(encryptedFile.buffer, png) === 0
    };

    results.checks = {
      backupCreated: results.backup.status === 0 && results.backup.hasDb === true &&
        results.backup.manifest && results.backup.manifest.files === 1 &&
        results.backup.manifest.storageIncluded === true,
      restoreSucceeded: results.restore.status === 0 && results.restore.output.indexOf("数据库已恢复") > -1,
      databaseRolledBack: results.after.projects.join(",") === "before-backup",
      fileBytesRestored: results.after.fileStatus === 200 && results.after.sameBytes === true,
      commentsRestored: results.after.comments.length === 1 && results.after.comments[0] === "备份前评论",
      backupStatusRecorded: results.backup.statusFile && results.backup.statusFile.ok === true,
      backupHealth: results.after.backupOk === true,
      metrics: results.after.metricsStatus === 200 &&
        results.after.metricsDenied === 401 &&
        results.after.metricsText.indexOf("lantu_up 1") > -1 &&
        results.after.metricsText.indexOf("lantu_backup_ok 1") > -1,
      oldDataKeptAside: results.preRestoreCopies.some((name) => name.indexOf("lantu.pre-restore") === 0) &&
        results.preRestoreCopies.some((name) => name.indexOf("files.pre-restore") === 0),
      encryptedBackup: results.encrypted.backupStatus === 0 &&
        results.encrypted.manifest && results.encrypted.manifest.encrypted === true &&
        results.encrypted.manifest.encryption === "aes-256-gcm" &&
        results.encrypted.header === "LANTUENC1" &&
        results.encrypted.noKey.status !== 0 &&
        results.encrypted.noKey.stderr.includes("BACKUP_ENCRYPTION_KEY") &&
        results.encrypted.restoreStatus === 0 &&
        results.encrypted.projects.join(",") === "before-backup" &&
        results.encrypted.sameBytes === true
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    await stopServer();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
