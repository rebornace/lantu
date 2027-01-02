#!/usr/bin/env node
/* Consistent backup of the database and local object storage.

   Usage:
     node server/backup.js [output-directory]

   With SQLite, better-sqlite3's online backup gives a consistent snapshot while
   the server is running. With DATABASE_URL PostgreSQL, pg_dump writes a custom
   format dump (install postgresql-client). Local files are copied as-is; with
   S3/OSS, enable bucket versioning or a lifecycle copy instead (the manifest
   says so).

   Optional encryption:
     BACKUP_ENCRYPTION_KEY=...   encrypts every backup file with AES-256-GCM
                                 (restore needs the same key)

   Optional offsite copy (S3-compatible):
     BACKUP_S3_BUCKET=lantu-backups
     BACKUP_S3_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
     BACKUP_S3_REGION=oss-cn-hangzhou
     BACKUP_S3_ACCESS_KEY=...
     BACKUP_S3_SECRET_KEY=...
     BACKUP_S3_PREFIX=lantu-backups/
     BACKUP_REMOTE_KEEP=30
   The backup is uploaded as prefix + <timestamp>/<relative path>, with the
   manifest last. Older snapshots beyond BACKUP_REMOTE_KEEP are removed.
   A local status file (DATA_DIR/backup-status.json) feeds /api/health and
   /metrics so monitoring can alert when backups stop succeeding. */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Database = require("better-sqlite3");
const { encryptFileInPlace, encryptTreeInPlace } = require("./backup-crypto");

const root = path.join(__dirname, "..");
const dataDir = process.env.DATA_DIR || path.join(__dirname, "data");
const dbPath = process.env.DB_PATH || path.join(dataDir, "lantu.sqlite");
const databaseUrl = String(process.env.DATABASE_URL || "").trim();
const databaseDriver = /^postgres(ql)?:\/\//i.test(databaseUrl) ? "postgresql" : "sqlite";
const dbFileName = databaseDriver === "postgresql" ? "lantu.dump" : "lantu.sqlite";
const storageDir = process.env.STORAGE_DIR || path.join(dataDir, "files");
const storageDriver = (process.env.STORAGE_DRIVER || "local").toLowerCase();
const encryptionKey = String(process.env.BACKUP_ENCRYPTION_KEY || "").trim();
const startedAt = new Date().toISOString();
let outDirForStatus = "";

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function walkFiles(dir, base) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relative = path.relative(base || dir, full).split(path.sep).join("/");
    if (entry.isDirectory()) out.push(...walkFiles(full, base || dir));
    else if (entry.isFile()) out.push({ full, relative, bytes: fs.statSync(full).size });
  }
  return out;
}

function walkSize(dir) {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = walkSize(full);
      files += inner.files;
      bytes += inner.bytes;
    } else if (entry.isFile()) {
      files += 1;
      bytes += fs.statSync(full).size;
    }
  }
  return { files, bytes };
}

function writeStatus(patch) {
  const status = Object.assign({
    startedAt,
    finishedAt: "",
    ok: false,
    outDir: outDirForStatus,
    error: ""
  }, patch);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "backup-status.json"), JSON.stringify(status, null, 2), "utf8");
  } catch (error) {
    /* monitoring must not make the backup fail */
  }
  return status;
}

function pruneLocal(backupRoot, keep) {
  if (!(keep > 0) || !fs.existsSync(backupRoot)) return 0;
  const dirs = fs.readdirSync(backupRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
  let removed = 0;
  dirs.slice(keep).forEach((name) => {
    fs.rmSync(path.join(backupRoot, name), { recursive: true, force: true });
    removed += 1;
  });
  return removed;
}

function backupS3Config() {
  const bucket = String(process.env.BACKUP_S3_BUCKET || "").trim();
  if (!bucket) return null;
  let prefix = String(process.env.BACKUP_S3_PREFIX || "lantu-backups/").trim();
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  return {
    bucket,
    region: process.env.BACKUP_S3_REGION || process.env.S3_REGION || "us-east-1",
    endpoint: (process.env.BACKUP_S3_ENDPOINT || process.env.S3_ENDPOINT || "").replace(/\/+$/, ""),
    accessKey: process.env.BACKUP_S3_ACCESS_KEY || process.env.S3_ACCESS_KEY || "",
    secretKey: process.env.BACKUP_S3_SECRET_KEY || process.env.S3_SECRET_KEY || "",
    forcePathStyle: process.env.BACKUP_S3_FORCE_PATH_STYLE !== "0",
    prefix,
    keep: Math.max(1, Number(process.env.BACKUP_REMOTE_KEEP) || 30)
  };
}

function contentType(file) {
  if (/\.json$/i.test(file)) return "application/json";
  if (/\.sqlite(?:-wal|-shm)?$/i.test(file)) return "application/octet-stream";
  if (/\.png$/i.test(file)) return "image/png";
  if (/\.jpe?g$/i.test(file)) return "image/jpeg";
  if (/\.webp$/i.test(file)) return "image/webp";
  return "application/octet-stream";
}

async function uploadOffsite(outDir, config, snapshot) {
  const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require("@aws-sdk/client-s3");
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint || undefined,
    forcePathStyle: config.forcePathStyle,
    credentials: config.accessKey && config.secretKey
      ? { accessKeyId: config.accessKey, secretAccessKey: config.secretKey }
      : undefined
  });
  const prefix = config.prefix + snapshot + "/";
  const files = walkFiles(outDir, outDir).sort((a, b) => {
    if (a.relative === "manifest.json") return 1;
    if (b.relative === "manifest.json") return -1;
    return a.relative.localeCompare(b.relative);
  });
  let bytes = 0;
  for (const file of files) {
    await client.send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: prefix + file.relative,
      Body: fs.readFileSync(file.full),
      ContentType: contentType(file.relative)
    }));
    bytes += file.bytes;
  }

  /* Keep the newest N snapshots and remove the rest under this prefix. */
  const keys = [];
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: config.prefix,
      ContinuationToken: token
    }));
    (page.Contents || []).forEach((item) => { if (item.Key) keys.push(item.Key); });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  const snapshots = Array.from(new Set(keys.map((key) => key.slice(config.prefix.length).split("/")[0]).filter(Boolean)))
    .sort()
    .reverse();
  const removeSnapshots = snapshots.slice(config.keep);
  let removed = 0;
  for (const old of removeSnapshots) {
    const stale = keys.filter((key) => key.indexOf(config.prefix + old + "/") === 0);
    for (let i = 0; i < stale.length; i += 1000) {
      const batch = stale.slice(i, i + 1000);
      if (!batch.length) continue;
      await client.send(new DeleteObjectsCommand({
        Bucket: config.bucket,
        Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true }
      }));
      removed += batch.length;
    }
  }
  return {
    bucket: config.bucket,
    prefix: config.prefix + snapshot + "/",
    files: files.length,
    bytes,
    removedSnapshots: removeSnapshots.length,
    removedObjects: removed
  };
}

async function main() {
  const outArg = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "";
  outDirForStatus = path.resolve(outArg || path.join(root, "backups", stamp()));
  const outDir = outDirForStatus;
  fs.mkdirSync(outDir, { recursive: true });
  const dbFilePath = path.join(outDir, dbFileName);

  if (databaseDriver === "postgresql") {
    const result = spawnSync("pg_dump", [
      "--format=custom", "--no-owner", "--no-privileges", "--file", dbFilePath, databaseUrl
    ], { encoding: "utf8" });
    if (result.error) {
      throw new Error("找不到 pg_dump，请安装 postgresql-client 后再备份 PostgreSQL: " + result.error.message);
    }
    if (result.status !== 0) {
      throw new Error("pg_dump 失败: " + String(result.stderr || result.stdout || "").trim().slice(0, 500));
    }
  } else {
    if (!fs.existsSync(dbPath)) {
      throw new Error("找不到数据库: " + dbPath);
    }
    const db = new Database(dbPath, { readonly: true });
    try {
      await db.backup(dbFilePath);
    } finally {
      db.close();
    }
  }

  let storage = { files: 0, bytes: 0 };
  if (storageDriver === "local" && fs.existsSync(storageDir)) {
    fs.cpSync(storageDir, path.join(outDir, "files"), { recursive: true });
    storage = walkSize(path.join(outDir, "files"));
  }

  const encrypted = Boolean(encryptionKey);
  if (encrypted) {
    await encryptFileInPlace(dbFilePath, encryptionKey);
    if (storageDriver === "local" && fs.existsSync(path.join(outDir, "files"))) {
      await encryptTreeInPlace(path.join(outDir, "files"), encryptionKey);
    }
  }
  const storedStorage = encrypted && storageDriver === "local" && fs.existsSync(path.join(outDir, "files"))
    ? walkSize(path.join(outDir, "files"))
    : storage;

  let version = "1.0.0";
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version || version;
  } catch (error) {
    /* keep the default */
  }

  const remoteConfig = backupS3Config();
  const snapshot = path.basename(outDir);
  const manifest = {
    createdAt: new Date().toISOString(),
    version,
    database: dbFileName,
    databaseDriver,
    storageDriver,
    storageIncluded: storageDriver === "local",
    encrypted,
    encryption: encrypted ? "aes-256-gcm" : null,
    files: storage.files,
    fileBytes: storage.bytes,
    remote: remoteConfig
      ? { bucket: remoteConfig.bucket, prefix: remoteConfig.prefix + snapshot + "/", keep: remoteConfig.keep }
      : null,
    note: (databaseDriver === "postgresql"
      ? "PostgreSQL pg_dump 快照"
      : "SQLite 数据库快照") + (storageDriver === "local"
      ? " + files/ 原始对象文件"
      : "；对象存储请开启版本控制或另行复制桶") + (encrypted ? "（已加密）" : "")
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  let remote = null;
  if (remoteConfig) {
    try {
      remote = await uploadOffsite(outDir, remoteConfig, snapshot);
    } catch (error) {
      writeStatus({ ok: false, finishedAt: new Date().toISOString(), remote: null, error: "异地备份失败: " + ((error && error.message) || error) });
      throw error;
    }
  }

  let removedLocal = 0;
  if (!outArg) {
    removedLocal = pruneLocal(path.join(root, "backups"), Math.max(1, Number(process.env.BACKUP_KEEP) || 30));
  }

  const totalBytes = fs.statSync(dbFilePath).size + storedStorage.bytes;
  const status = writeStatus({
    ok: true,
    finishedAt: new Date().toISOString(),
    outDir,
    encrypted,
    remote,
    removedLocal,
    files: storage.files,
    totalBytes
  });
  console.log(JSON.stringify({
    ok: true,
    outDir,
    encrypted,
    databaseDriver,
    databaseBytes: fs.statSync(dbFilePath).size,
    files: storage.files,
    totalBytes,
    remote,
    removedLocal,
    status
  }, null, 2));
}

main().catch((error) => {
  writeStatus({ ok: false, finishedAt: new Date().toISOString(), error: String((error && error.stack) || error) });
  console.error("备份失败: " + ((error && error.stack) || error));
  process.exit(1);
});
