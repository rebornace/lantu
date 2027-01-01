#!/usr/bin/env node
/* Download the newest (or a named) offsite backup from S3, then run the normal
   restore. Stop the server first.

     node server/restore-remote.js --yes
     node server/restore-remote.js 2026-11-24T03-00-00-000Z --yes

   Uses the same BACKUP_S3_* variables as server/backup.js. */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");

function config() {
  const bucket = String(process.env.BACKUP_S3_BUCKET || "").trim();
  if (!bucket) throw new Error("缺少 BACKUP_S3_BUCKET");
  let prefix = String(process.env.BACKUP_S3_PREFIX || "lantu-backups/").trim();
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  return {
    bucket,
    region: process.env.BACKUP_S3_REGION || process.env.S3_REGION || "us-east-1",
    endpoint: (process.env.BACKUP_S3_ENDPOINT || process.env.S3_ENDPOINT || "").replace(/\/+$/, ""),
    accessKey: process.env.BACKUP_S3_ACCESS_KEY || process.env.S3_ACCESS_KEY || "",
    secretKey: process.env.BACKUP_S3_SECRET_KEY || process.env.S3_SECRET_KEY || "",
    forcePathStyle: process.env.BACKUP_S3_FORCE_PATH_STYLE !== "0",
    prefix
  };
}

function clientFor(cfg) {
  const { S3Client } = require("@aws-sdk/client-s3");
  return new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,
    credentials: cfg.accessKey && cfg.secretKey
      ? { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey }
      : undefined
  });
}

async function main() {
  const args = process.argv.slice(2);
  const requested = args.find((arg) => !arg.startsWith("--")) || "";
  if (!args.includes("--yes")) throw new Error("恢复会覆盖当前数据。请先停止服务端，确认后加 --yes 再运行。");
  const cfg = config();
  const { ListObjectsV2Command, GetObjectCommand } = require("@aws-sdk/client-s3");
  const client = clientFor(cfg);
  const keys = [];
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: cfg.bucket,
      Prefix: cfg.prefix,
      ContinuationToken: token
    }));
    (page.Contents || []).forEach((item) => { if (item.Key) keys.push(item.Key); });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  const snapshots = Array.from(new Set(keys.map((key) => key.slice(cfg.prefix.length).split("/")[0]).filter(Boolean)))
    .sort()
    .reverse();
  const snapshot = requested || snapshots[0];
  if (!snapshot) throw new Error("远端没有备份");
  if (snapshots.indexOf(snapshot) < 0) throw new Error("远端找不到备份: " + snapshot);
  const selected = keys.filter((key) => key.indexOf(cfg.prefix + snapshot + "/") === 0);
  if (!selected.length) throw new Error("远端备份是空的: " + snapshot);
  const target = path.resolve(process.env.BACKUP_RESTORE_DIR || path.join(root, "backups", "remote-" + snapshot));
  fs.mkdirSync(target, { recursive: true });
  console.log("正在下载 " + cfg.bucket + "/" + cfg.prefix + snapshot + " → " + target);
  for (const key of selected) {
    const relative = key.slice((cfg.prefix + snapshot + "/").length);
    if (!relative || relative.endsWith("/")) continue;
    const out = path.join(target, relative);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const object = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
    const body = object.Body && object.Body.transformToByteArray
      ? await object.Body.transformToByteArray()
      : Buffer.from("");
    fs.writeFileSync(out, Buffer.from(body));
  }
  if (!fs.existsSync(path.join(target, "manifest.json"))) throw new Error("下载的备份缺少 manifest.json");
  console.log("下载完成，开始恢复…");
  const restore = spawnSync(process.execPath, [path.join(root, "server", "restore.js"), target, "--yes"], {
    cwd: root,
    env: process.env,
    stdio: "inherit"
  });
  if (restore.status !== 0) throw new Error("restore.js 退出码 " + restore.status);
}

main().catch((error) => {
  console.error("异地恢复失败: " + ((error && error.stack) || error));
  process.exit(1);
});
