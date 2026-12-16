import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageConfig } from "./config";

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function safeKey(key: string): string {
  const normalized = String(key || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) throw new Error("invalid storage key");
  return normalized;
}

export interface StorageDriver {
  driver: string;
  describe(): Record<string, unknown>;
  put(key: string, buffer: Buffer): Promise<{ key: string; size: number; url: string | null }>;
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
    async put(key, buffer) {
      const target = pathFor(key);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const temp = target + ".tmp-" + process.pid + "-" + Date.now();
      await fs.promises.writeFile(temp, buffer);
      await fs.promises.rename(temp, target);
      return { key, size: buffer.length, url: null };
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
    async put(key, buffer) {
      assertConfigured();
      const clean = safeKey(key);
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: clean,
          Body: buffer,
          ContentType: "application/octet-stream",
          ContentLength: buffer.length
        })
      );
      return { key: clean, size: buffer.length, url: config.publicBase ? config.publicBase + "/" + clean : null };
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
