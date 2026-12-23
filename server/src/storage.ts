import fs from "node:fs";
import path from "node:path";
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageConfig } from "./config";
import type { SpooledUpload } from "./services/upload-spool";

export function safeKey(key: string): string {
  const normalized = String(key || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) throw new Error("invalid storage key");
  return normalized;
}

export interface StorageDriver {
  driver: string;
  describe(): Record<string, unknown>;
  /* Stores an upload that was written to a temporary file as it arrived
     (services/upload-spool), then removes that file, whether storing went
     well or not. Nothing holds the whole file in memory. */
  putFile(key: string, spooled: SpooledUpload): Promise<{ key: string; size: number; url: string | null }>;
  createReadStream(key: string): fs.ReadStream;
  remove(key: string): Promise<void>;
  url(key: string): Promise<string | null>;
}

function localDriver(config: StorageConfig): StorageDriver {
  const root = config.dir;
  fs.mkdirSync(root, { recursive: true });
  const pathFor = (key: string) => path.join(root, safeKey(key));

  return {
    driver: "local",
    describe: () => ({ driver: "local", root }),
    async putFile(key, spooled) {
      const target = pathFor(key);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      try {
        /* The path names the content's hash, so a file already there is this
           very content; it is left alone rather than written over while some
           download may be reading it. */
        const there = await fs.promises.stat(target).then(() => true, () => false);
        if (!there) {
          try {
            await fs.promises.rename(spooled.file, target);
          } catch (error) {
            /* The storage directory may be on another disk than the data
               directory, which a rename cannot cross: copy across instead. */
            if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
            const copy = target + ".tmp-" + process.pid + "-" + Date.now();
            await fs.promises.copyFile(spooled.file, copy);
            await fs.promises.rename(copy, target);
          }
        }
      } finally {
        await fs.promises.rm(spooled.file, { force: true });
      }
      return { key, size: spooled.size, url: null };
    },
    createReadStream: (key) => fs.createReadStream(pathFor(key)),
    async remove(key) {
      await fs.promises.rm(pathFor(key), { force: true });
    },
    async url() {
      return null;
    }
  };
}

/* S3, OSS, MinIO and R2 all understand the S3 API; the official client handles
   signing, region redirects and retries so we don't hand-roll SigV4. */
function s3Driver(config: StorageConfig): StorageDriver {
  const endpoint = config.endpoint || undefined;
  const client = new S3Client({
    region: config.region,
    endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials:
      config.accessKey && config.secretKey
        ? { accessKeyId: config.accessKey, secretAccessKey: config.secretKey }
        : undefined
  });

  function assertConfigured() {
    if (!config.bucket || !config.accessKey || !config.secretKey) {
      throw new Error("S3 storage is selected but S3_BUCKET / S3_ACCESS_KEY / S3_SECRET_KEY are missing");
    }
  }

  return {
    driver: "s3",
    describe: () => ({
      driver: "s3",
      bucket: config.bucket,
      endpoint: endpoint || "aws",
      region: config.region,
      pathStyle: config.forcePathStyle
    }),
    async putFile(key, spooled) {
      assertConfigured();
      const clean = safeKey(key);
      try {
        /* The checksum is given up front, which keeps the request one plain
           PUT of a known length, as a whole buffer would be. Left to work the
           checksum out for itself, the client sends chunked encoding with a
           trailing checksum, which not every S3-compatible store reads. */
        await client.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: clean,
            Body: fs.createReadStream(spooled.file),
            ContentType: "application/octet-stream",
            ContentLength: spooled.size,
            ChecksumCRC32: spooled.crc32
          })
        );
      } finally {
        await fs.promises.rm(spooled.file, { force: true });
      }
      return { key: clean, size: spooled.size, url: config.publicBase ? config.publicBase + "/" + clean : null };
    },
    createReadStream() {
      throw new Error("streaming reads are only available for the local driver");
    },
    async remove(key) {
      assertConfigured();
      await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: safeKey(key) }));
    },
    async url(key) {
      assertConfigured();
      return getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: safeKey(key) }), {
        expiresIn: config.signedUrlSeconds
      });
    }
  };
}

export function createStorage(config: StorageConfig): StorageDriver {
  return config.driver === "s3" ? s3Driver(config) : localDriver(config);
}
