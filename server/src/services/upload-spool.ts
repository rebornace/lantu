import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Transform } from "node:stream";
import type { Readable } from "node:stream";

/* A file on its way from a client to storage: written to a temporary file
   while it arrives and hashed on the way, so that a large upload never has to
   fit in memory. */
export interface SpooledUpload {
  /* The file the bytes are in; whoever stores it removes it. */
  file: string;
  size: number;
  sha256: string;
  /* CRC-32 of the bytes, base64. Given to the S3 client up front (storage.ts). */
  crc32: string;
}

export class UploadTooLargeError extends Error {
  code: string;

  constructor() {
    super("upload is over the limit");
    this.code = "upload_too_large";
  }
}

export interface UploadSpool {
  dir: string;
  /* Writes the stream to a file of its own while hashing it. Refuses with
     UploadTooLargeError once more than the limit has arrived, and with the
     stream's own error when the client goes away; in both cases the request
     is left paused, not destroyed, so that an answer still reaches the
     client. A refused or empty upload leaves no file behind. */
  spool(source: Readable): Promise<SpooledUpload>;
  discard(file: string): Promise<void>;
  /* Removes the files a server that was killed during an upload left behind;
     an upload still in progress is younger than the age given. */
  sweep(olderThanMs: number): Promise<number>;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

/* The CRC-32 of a buffer that continues a previous one. zlib.crc32 came in
   Node 20.15; the table serves the versions before it. */
export function crc32Of(buffer: Buffer, previous: number): number {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buffer, previous);
  let crc = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function createUploadSpool(deps: { dir: string; maxBytes: number }): UploadSpool {
  const { dir, maxBytes } = deps;

  async function remove(file: string) {
    if (file) await fs.promises.rm(file, { force: true });
  }

  /* A destroyed write stream still holds its file until it reports that it is
     closed, and on Windows the file cannot be removed until then. A stream
     that never says so is not waited for forever. */
  async function closeQuietly(stream: fs.WriteStream) {
    if (stream.closed) return;
    const closed = new Promise<void>((resolve) => stream.once("close", resolve));
    stream.destroy();
    await Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, 5000))]);
  }

  async function spool(source: Readable): Promise<SpooledUpload> {
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, process.pid + "-" + crypto.randomBytes(8).toString("hex") + ".part");
    const hash = crypto.createHash("sha256");
    let size = 0;
    let crc = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > maxBytes) {
          done(new UploadTooLargeError());
          return;
        }
        hash.update(chunk);
        crc = crc32Of(chunk, crc);
        done(null, chunk);
      }
    });
    const out = fs.createWriteStream(file);
    const written = new Promise<void>((resolve, reject) => {
      source.once("error", reject);
      source.once("aborted", () => reject(new Error("the client stopped sending the file")));
      meter.once("error", reject);
      out.once("error", reject);
      out.once("finish", resolve);
    });
    source.pipe(meter).pipe(out);
    try {
      await written;
    } catch (error) {
      /* An error that follows the first one has nowhere to go; it must not
         take the server down. */
      for (const stream of [source, meter, out]) stream.on("error", () => { /* already handled */ });
      source.unpipe(meter);
      meter.destroy();
      await closeQuietly(out);
      source.pause();
      await remove(file);
      throw error;
    }
    if (!size) {
      await remove(file);
      return { file: "", size: 0, sha256: hash.digest("hex"), crc32: "" };
    }
    return {
      file,
      size,
      sha256: hash.digest("hex"),
      crc32: Buffer.from(crc.toString(16).padStart(8, "0"), "hex").toString("base64")
    };
  }

  async function sweep(olderThanMs: number): Promise<number> {
    let names: string[];
    try {
      names = await fs.promises.readdir(dir);
    } catch (error) {
      return 0;
    }
    let removed = 0;
    for (const name of names) {
      if (!name.endsWith(".part")) continue;
      const file = path.join(dir, name);
      try {
        const age = Date.now() - (await fs.promises.stat(file)).mtimeMs;
        if (age < olderThanMs) continue;
        await fs.promises.rm(file, { force: true });
        removed += 1;
      } catch (error) {
        /* gone or in the way meanwhile */
      }
    }
    return removed;
  }

  return { dir, spool, discard: remove, sweep };
}
