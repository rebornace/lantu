/* Optional encryption for backups. Each file is encrypted in place as
   AES-256-GCM with a key derived from BACKUP_ENCRYPTION_KEY by scrypt; the
   header carries the magic, salt and IV, the trailing 16 bytes are the auth
   tag. The backup manifest stays readable (it only carries metadata) and says
   encryption is on. */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream");
const { Readable } = require("stream");

const MAGIC = Buffer.from("LANTUENC1", "utf8");
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN;

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(String(passphrase), salt, 32, { N: 16384, r: 8, p: 1 });
}

function encryptFileInPlace(file, passphrase) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(SALT_LEN);
    const iv = crypto.randomBytes(IV_LEN);
    const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
    const tmp = file + ".encrypt-tmp";
    const out = fs.createWriteStream(tmp);
    const source = fs.createReadStream(file);
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      try { out.destroy(); } catch (error) { /* ignore */ }
      try { source.destroy(); } catch (error) { /* ignore */ }
      try { fs.rmSync(tmp, { force: true }); } catch (error) { /* ignore */ }
      reject(error);
    };
    out.on("error", fail);
    source.on("error", fail);
    cipher.on("error", fail);
    out.write(Buffer.concat([MAGIC, salt, iv]));
    cipher.on("data", (chunk) => {
      if (!out.write(chunk)) {
        cipher.pause();
        out.once("drain", () => cipher.resume());
      }
    });
    cipher.on("end", () => {
      if (settled) return;
      try {
        const tag = cipher.getAuthTag();
        out.end(tag, () => {
          if (settled) return;
          settled = true;
          try {
            fs.renameSync(tmp, file);
            resolve();
          } catch (error) {
            try { fs.rmSync(tmp, { force: true }); } catch (rmError) { /* ignore */ }
            reject(error);
          }
        });
      } catch (error) {
        fail(error);
      }
    });
    source.pipe(cipher);
  });
}

function decryptFileTo(sourceFile, targetFile, passphrase) {
  return new Promise((resolve, reject) => {
    let size = 0;
    try {
      size = fs.statSync(sourceFile).size;
    } catch (error) {
      reject(error);
      return;
    }
    if (size < HEADER_LEN + TAG_LEN) {
      reject(new Error("加密备份文件不完整: " + sourceFile));
      return;
    }
    const header = Buffer.alloc(HEADER_LEN);
    const tag = Buffer.alloc(TAG_LEN);
    let fd = null;
    try {
      fd = fs.openSync(sourceFile, "r");
      fs.readSync(fd, header, 0, HEADER_LEN, 0);
      fs.readSync(fd, tag, 0, TAG_LEN, size - TAG_LEN);
    } catch (error) {
      if (fd !== null) try { fs.closeSync(fd); } catch (closeError) { /* ignore */ }
      reject(error);
      return;
    } finally {
      if (fd !== null) try { fs.closeSync(fd); } catch (closeError) { /* ignore */ }
    }
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
      reject(new Error("不是蓝兔加密备份格式: " + sourceFile));
      return;
    }
    const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
    const iv = header.subarray(MAGIC.length + SALT_LEN, HEADER_LEN);
    let decipher = null;
    try {
      decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
      decipher.setAuthTag(tag);
    } catch (error) {
      reject(error);
      return;
    }
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    const bodyStart = HEADER_LEN;
    const bodyEnd = size - TAG_LEN - 1;
    const source = bodyEnd >= bodyStart
      ? fs.createReadStream(sourceFile, { start: bodyStart, end: bodyEnd })
      : Readable.from([]);
    const out = fs.createWriteStream(targetFile);
    pipeline(source, decipher, out, (error) => {
      if (error) {
        try { fs.rmSync(targetFile, { force: true }); } catch (rmError) { /* ignore */ }
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function encryptTreeInPlace(dir, passphrase) {
  for (const file of walkFiles(dir)) {
    await encryptFileInPlace(file, passphrase);
  }
}

async function decryptTree(sourceDir, targetDir, passphrase) {
  if (!fs.existsSync(sourceDir)) return;
  const base = path.resolve(sourceDir);
  for (const file of walkFiles(base)) {
    const relative = path.relative(base, file);
    await decryptFileTo(file, path.join(targetDir, relative), passphrase);
  }
}

module.exports = { encryptFileInPlace, decryptFileTo, encryptTreeInPlace, decryptTree, MAGIC };
