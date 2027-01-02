#!/usr/bin/env node
/* Restore a backup made by server/backup.js.

   Stop the server first, then:
     node server/restore.js backups/2026-11-19T... --yes

   The current database and local files are renamed with a `.pre-restore-<time>`
   suffix instead of being deleted, so a wrong restore can still be undone. */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { decryptFileTo, decryptTree } = require("./backup-crypto");

const root = path.join(__dirname, "..");
const dataDir = process.env.DATA_DIR || path.join(__dirname, "data");
const dbPath = process.env.DB_PATH || path.join(dataDir, "lantu.sqlite");
const databaseUrl = String(process.env.DATABASE_URL || "").trim();
const storageDir = process.env.STORAGE_DIR || path.join(dataDir, "files");
const storageDriver = (process.env.STORAGE_DRIVER || "local").toLowerCase();
const encryptionKey = String(process.env.BACKUP_ENCRYPTION_KEY || "").trim();

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function main() {
  const backupArg = process.argv[2];
  if (!backupArg || backupArg.startsWith("--")) {
    fail("用法: node server/restore.js <备份目录> --yes");
  }
  const backupDir = path.resolve(backupArg);
  if (!fs.existsSync(backupDir)) fail("备份目录不存在: " + backupDir);
  if (!process.argv.includes("--yes")) {
    fail("恢复会覆盖当前数据。请先停止服务端，确认后加 --yes 再运行。");
  }

  let manifest = {};
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8"));
  } catch (error) {
    /* older or manual backups */
  }
  const dbName = manifest.database || "lantu.sqlite";
  const dbBackup = path.join(backupDir, dbName);
  if (!fs.existsSync(dbBackup)) fail("备份里没有数据库: " + dbBackup);
  const encrypted = manifest.encrypted === true;
  if (encrypted && !encryptionKey) fail("这个备份已加密，请设置 BACKUP_ENCRYPTION_KEY 后再恢复");

  fs.mkdirSync(dataDir, { recursive: true });
  const at = stamp();
  const postgresBackup = manifest.databaseDriver === "postgresql" || /\.dump$/i.test(dbName);
  if (postgresBackup) {
    if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
      fail("这是 PostgreSQL 备份，请先设置 DATABASE_URL 后再恢复");
    }
    const dumpPath = encrypted ? path.join(dataDir, "lantu.restore-" + at + ".dump") : dbBackup;
    if (encrypted) await decryptFileTo(dbBackup, dumpPath, encryptionKey);
    const result = spawnSync("pg_restore", [
      "--clean", "--if-exists", "--no-owner", "--no-privileges", "--dbname", databaseUrl, dumpPath
    ], { encoding: "utf8" });
    if (encrypted && fs.existsSync(dumpPath)) fs.rmSync(dumpPath, { force: true });
    if (result.error) {
      fail("找不到 pg_restore，请安装 postgresql-client 后再恢复 PostgreSQL: " + result.error.message);
    }
    if (result.status !== 0) {
      fail("pg_restore 失败: " + String(result.stderr || result.stdout || "").trim().slice(0, 500));
    }
    console.log("PostgreSQL 数据库已恢复" + (encrypted ? "（已解密）" : ""));
  } else {
    if (fs.existsSync(dbPath)) {
      const keep = path.join(dataDir, "lantu.pre-restore-" + at + ".sqlite");
      fs.copyFileSync(dbPath, keep);
      console.log("当前数据库已另存: " + keep);
    }
    if (encrypted) {
      await decryptFileTo(dbBackup, dbPath, encryptionKey);
    } else {
      fs.copyFileSync(dbBackup, dbPath);
    }
    for (const suffix of ["-wal", "-shm"]) {
      const side = dbPath + suffix;
      if (fs.existsSync(side)) fs.rmSync(side, { force: true });
    }
    console.log("数据库已恢复: " + dbPath + (encrypted ? "（已解密）" : ""));
  }

  const filesBackup = path.join(backupDir, "files");
  if (storageDriver === "local" && fs.existsSync(filesBackup)) {
    if (fs.existsSync(storageDir)) {
      const keep = storageDir + ".pre-restore-" + at;
      fs.renameSync(storageDir, keep);
      console.log("当前文件目录已另存: " + keep);
    }
    if (encrypted) {
      await decryptTree(filesBackup, storageDir, encryptionKey);
    } else {
      fs.cpSync(filesBackup, storageDir, { recursive: true });
    }
    console.log("文件目录已恢复: " + storageDir + (encrypted ? "（已解密）" : ""));
  } else if (storageDriver !== "local") {
    console.log("对象存储为 " + storageDriver + "，本次只恢复数据库；桶里的文件请用版本控制/快照恢复。");
  } else {
    console.log("备份里没有 files/，当前文件目录保持不变。");
  }

  console.log(JSON.stringify({
    ok: true,
    restoredFrom: backupDir,
    database: postgresBackup ? "postgresql" : dbPath,
    storage: storageDriver === "local" ? storageDir : storageDriver
  }, null, 2));
  console.log("现在可以重新启动服务端。");
}

main().catch((error) => {
  console.error("恢复失败: " + ((error && error.message) || error));
  process.exit(1);
});
