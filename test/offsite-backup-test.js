/* Offsite backup + remote restore against a tiny S3-compatible mock.
   Verifies upload layout, remote retention and downloading a snapshot back. */
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-offsite-"));
const bucket = "lantu-backups";
const prefix = "site/";
const store = new Map();
let port = 0;

function keyOf(pathname) {
  const clean = decodeURIComponent(pathname).replace(/^\/+/, "");
  return clean.indexOf(bucket + "/") === 0 ? clean.slice(bucket.length + 1) : clean;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    if (req.method === "PUT") {
      store.set(keyOf(url.pathname), body);
      res.writeHead(200).end();
      return;
    }
    if (req.method === "POST" && url.searchParams.has("delete")) {
      const xml = body.toString("utf8");
      const keys = [];
      xml.replace(/<Key>([^<]+)<\/Key>/g, (_, key) => { keys.push(key); return ""; });
      keys.forEach((key) => store.delete(key));
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
        keys.map((key) => "<Deleted><Key>" + key + "</Key></Deleted>").join("") + "</DeleteResult>");
      return;
    }
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const wanted = url.searchParams.get("prefix") || "";
      const keys = Array.from(store.keys()).filter((key) => key.indexOf(wanted) === 0).sort();
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
        "<Name>" + bucket + "</Name><Prefix>" + wanted.replace(/&/g, "&amp;") + "</Prefix>" +
        "<KeyCount>" + keys.length + "</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>" +
        keys.map((key) => "<Contents><Key>" + key.replace(/&/g, "&amp;") + "</Key><Size>" +
          (store.get(key) || Buffer.alloc(0)).length + "</Size><ETag>&quot;x&quot;</ETag>" +
          "<LastModified>2026-01-01T00:00:00.000Z</LastModified><StorageClass>STANDARD</StorageClass></Contents>").join("") +
        "</ListBucketResult>");
      return;
    }
    if (req.method === "GET") {
      const key = keyOf(url.pathname);
      const value = store.get(key);
      if (!value) {
        res.writeHead(404, { "content-type": "application/xml" });
        res.end("<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>");
        return;
      }
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(value.length) });
      res.end(value);
      return;
    }
    res.writeHead(400).end();
  });
});

function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("exit", (code) => resolve({ status: code, stdout, stderr }));
  });
}

(async () => {
  const results = {};
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
    const dataDir = path.join(temp, "data");
    const dbPath = path.join(dataDir, "lantu.sqlite");
    const filesDir = path.join(dataDir, "files");
    fs.mkdirSync(filesDir, { recursive: true });
    const db = new Database(dbPath);
    db.exec("create table if not exists marker (id text primary key); insert into marker values ('offsite');");
    db.close();
    fs.writeFileSync(path.join(filesDir, "asset.bin"), Buffer.from([1, 2, 3, 4]));

    const env = Object.assign({}, process.env, {
      DATA_DIR: dataDir,
      DB_PATH: dbPath,
      STORAGE_DIR: filesDir,
      STORAGE_DRIVER: "local",
      BACKUP_S3_BUCKET: bucket,
      BACKUP_S3_REGION: "us-east-1",
      BACKUP_S3_ENDPOINT: "http://127.0.0.1:" + port,
      BACKUP_S3_ACCESS_KEY: "test",
      BACKUP_S3_SECRET_KEY: "test",
      BACKUP_S3_FORCE_PATH_STYLE: "1",
      BACKUP_S3_PREFIX: prefix,
      BACKUP_REMOTE_KEEP: "2",
      BACKUP_ENCRYPTION_KEY: "offsite test passphrase"
    });

    const snapshots = ["2026-01-01T00-00-00", "2026-01-02T00-00-00", "2026-01-03T00-00-00"];
    const outputs = [];
    for (const stamp of snapshots) {
      const dir = path.join(temp, stamp);
      const runBackup = await run([path.join(appDir, "server", "backup.js"), dir], env);
      outputs.push({ stamp, status: runBackup.status, out: (runBackup.stdout || "").slice(0, 120), err: (runBackup.stderr || "").slice(0, 200) });
    }
    results.backups = outputs;
    const keys = Array.from(store.keys()).sort();
    results.keys = keys;
    results.remote01 = keys.some((key) => key.indexOf(prefix + snapshots[0] + "/") === 0);
    results.remote03 = keys.some((key) => key.indexOf(prefix + snapshots[2] + "/") === 0);

    const restoreDir = path.join(temp, "downloaded");
    const restoreData = path.join(temp, "restored-data");
    const restoreEnv = Object.assign({}, env, {
      DATA_DIR: restoreData,
      DB_PATH: path.join(restoreData, "lantu.sqlite"),
      STORAGE_DIR: path.join(restoreData, "files"),
      BACKUP_RESTORE_DIR: restoreDir
    });
    const restored = await run([path.join(appDir, "server", "restore-remote.js"), "--yes"], restoreEnv);
    results.restore = { status: restored.status, out: (restored.stdout || "").slice(0, 400), err: (restored.stderr || "").slice(0, 300) };
    let restoredMarker = "";
    try {
      const db2 = new Database(path.join(restoreData, "lantu.sqlite"), { readonly: true });
      restoredMarker = db2.prepare("select id from marker").get().id;
      db2.close();
    } catch (error) { /* checked below */ }

    const checks = [
      [outputs.every((item) => item.status === 0), "three backups uploaded"],
      [results.remote03 && !results.remote01, "remote retention keeps newest two"],
      [keys.some((key) => /\/manifest\.json$/.test(key)), "manifest uploaded"],
      [keys.some((key) => /\/lantu\.sqlite$/.test(key)), "database uploaded"],
      [keys.some((key) => /\/files\/asset\.bin$/.test(key)), "files uploaded"],
      [results.restore.status === 0 && restoredMarker === "offsite", "remote restore"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), store: Array.from(store.keys()) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
