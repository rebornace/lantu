import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Context } from "../context";
import { bearerToken, fail } from "../http";
import { fetchChecked } from "../services/fetch-guard";
import type { GuardedRequest } from "../services/fetch-guard";

/* Figma's rendered images live on a US S3 bucket. From a Chinese network a
   4x board can be 6-12 MB and take minutes, which is longer than a browser
   fetch is willing to wait. This route does the API call and the download on
   the server, keeps the bytes on disk, and lets the browser poll. The first
   visit is still bounded by the download; every later visit is local. */

const FIGMA_API = (process.env.FIGMA_API_BASE || "https://api.figma.com").replace(/\/+$/, "");
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_CACHE_BYTES = Number(process.env.FIGMA_CACHE_BYTES) || 2 * 1024 * 1024 * 1024;
const API_TIMEOUT = 3 * 60 * 1000;
const IMAGE_TIMEOUT = 10 * 60 * 1000;
const RETRY_AFTER_ERROR = 20_000;

interface Job {
  status: "pending" | "error";
  message?: string;
  phase?: "api" | "download";
  downloaded?: number;
  total?: number;
  at: number;
}

const jobs = new Map<string, Job>();

function cacheHash(key: string, node: string, scale: number, format: string): string {
  return crypto.createHash("sha256").update(`${key}|${node}|${scale}|${format}`).digest("hex");
}

function extensionOf(format: string): string {
  if (format === "svg") return "svg";
  if (format === "jpg" || format === "jpeg") return "jpg";
  return "png";
}

function typeOf(ext: string): string {
  if (ext === "svg") return "image/svg+xml";
  if (ext === "jpg") return "image/jpeg";
  return "image/png";
}

/* The image address is checked before the request is sent and again for every
   redirect (fetchChecked): Figma's storage may move a picture to another of its
   hosts, but not to an address outside them. */
const FIGMA_API_ORIGIN = (() => {
  try {
    return new URL(FIGMA_API).origin;
  } catch (error) {
    return "https://api.figma.com";
  }
})();

function figmaImageAllowed(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return host === "figma.com" ||
    host.endsWith(".figma.com") ||
    host.endsWith(".figma-alpha-api.com") ||
    host.endsWith(".amazonaws.com");
}

function safeImageUrl(raw: unknown): string {
  const url = new URL(String(raw || ""));
  if (!figmaImageAllowed(url)) throw new Error("Figma 返回了不支持的图片主机");
  return url.toString();
}

/* The API may be a gateway of the deployment's own (FIGMA_API_BASE). It, and
   Figma's own hosts over https, are where its answers may lead; the token only
   ever goes to the API itself. */
function figmaApiAllowed(url: URL): boolean {
  if (url.username || url.password) return false;
  return url.origin === FIGMA_API_ORIGIN ||
    (url.protocol === "https:" && /(^|\.)figma\.com$/i.test(url.hostname));
}

async function guardedWithTimeout(target: string, request: Omit<GuardedRequest, "signal">, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchChecked(target, { ...request, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function downloadImage(
  key: string,
  node: string,
  scale: number,
  format: string,
  token: string,
  file: string,
  job: Job
): Promise<void> {
  job.phase = "api";
  job.downloaded = 0;
  job.total = 0;
  const query = new URLSearchParams({ format, ids: node });
  if (format !== "svg") query.set("scale", String(scale));
  const api = await guardedWithTimeout(
    `${FIGMA_API}/v1/images/${encodeURIComponent(key)}?${query.toString()}`,
    { allow: figmaApiAllowed, headers: (url: URL): Record<string, string> => (url.origin === FIGMA_API_ORIGIN ? { "X-Figma-Token": token } : {}) },
    API_TIMEOUT
  );
  if (api.status === 429) throw new Error("Figma 接口限流，请稍后再试");
  if (!api.ok) {
    const body = await api.text().catch(() => "");
    throw new Error("Figma 图片接口返回 HTTP " + api.status + (body ? "：" + body.slice(0, 160) : ""));
  }
  const payload = (await api.json()) as { images?: Record<string, string> };
  const imageUrl = payload && payload.images ? payload.images[node] : "";
  if (!imageUrl) throw new Error("Figma 没有返回图片地址");
  const response = await guardedWithTimeout(safeImageUrl(imageUrl), { allow: figmaImageAllowed, headers: {} }, IMAGE_TIMEOUT);
  if (!response.ok) throw new Error("Figma 图片下载失败（HTTP " + response.status + "）");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) throw new Error("Figma 图片超过服务端上限");
  job.phase = "download";
  job.total = declared > 0 ? declared : 0;
  const chunks: Buffer[] = [];
  let received = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!chunk.value) continue;
      chunks.push(Buffer.from(chunk.value));
      received += chunk.value.length;
      job.downloaded = received;
      if (received > MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Figma 图片超过服务端上限");
      }
    }
  } else {
    const buffer = Buffer.from(await response.arrayBuffer());
    chunks.push(buffer);
    received = buffer.length;
    job.downloaded = received;
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length > MAX_BYTES) throw new Error("Figma 图片超过服务端上限");
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = file + ".part-" + process.pid + "-" + Date.now();
  await fsp.writeFile(temp, bytes);
  await fsp.rename(temp, file);
  await pruneCache(path.dirname(file), file);
}

async function pruneCache(dir: string, keepFile: string): Promise<void> {
  try {
    const entries = await fsp.readdir(dir);
    const files: Array<{ full: string; size: number; mtime: number }> = [];
    let total = 0;
    for (const name of entries) {
      const full = path.join(dir, name);
      try {
        const stat = await fsp.stat(full);
        if (!stat.isFile()) continue;
        files.push({ full, size: stat.size, mtime: stat.mtimeMs });
        total += stat.size;
      } catch (error) {
        /* a file can disappear between readdir and stat */
      }
    }
    if (total <= MAX_CACHE_BYTES) return;
    files.sort((a, b) => a.mtime - b.mtime);
    for (const file of files) {
      if (total <= MAX_CACHE_BYTES) break;
      if (file.full === keepFile) continue;
      try {
        await fsp.unlink(file.full);
        total -= file.size;
      } catch (error) {
        /* keep going */
      }
    }
  } catch (error) {
    /* the cache is best-effort */
  }
}

export function figmaRoutes(app: FastifyInstance, ctx: Context) {
  const loopbackHost = (() => {
    const host = String(ctx.config.host || "").toLowerCase();
    return host === "127.0.0.1" || host === "::1" || host === "localhost";
  })();
  const dir = path.join(ctx.config.dataDir, "figma-cache");

  async function caller(req: FastifyRequest) {
    const user = await ctx.auth.userFromToken(bearerToken(req));
    if (user) return user;
    return loopbackHost ? { id: "local" } : null;
  }

  app.get<{ Querystring: { key?: string; node?: string; scale?: string; format?: string } }>(
    "/api/figma/image",
    async (req, reply) => {
      const user = await caller(req);
      if (!user) return fail(reply, 401, "需要登录后才能读取 Figma 图片", "unauthorized");

      const key = String(req.query.key || "").trim();
      const node = String(req.query.node || "").trim();
      const format = String(req.query.format || "png").toLowerCase();
      const scale = format === "svg" ? 1 : Math.max(1, Math.min(4, Number(req.query.scale) || 2));
      if (!key || !node) return fail(reply, 400, "缺少 Figma 文件或节点", "bad_request");
      if (!/^(png|jpg|jpeg|svg)$/.test(format)) return fail(reply, 400, "不支持的图片格式", "bad_request");

      const hash = cacheHash(key, node, scale, format);
      const extension = extensionOf(format);
      const file = path.join(dir, hash + "." + extension);

      try {
        const stat = await fsp.stat(file);
        if (stat.isFile() && stat.size > 0) {
          reply
            .header("content-type", typeOf(extension))
            .header("content-length", stat.size)
            .header("cache-control", "no-cache, must-revalidate")
            .header("x-figma-cache", "hit");
          return reply.send(fs.createReadStream(file));
        }
      } catch (error) {
        /* not cached yet */
      }

      const token = String(req.headers["x-figma-token"] || "").trim();
      if (!token) return fail(reply, 400, "缺少 Figma 访问令牌", "bad_token");

      let job = jobs.get(hash);
      if (job && job.status === "error" && Date.now() - job.at > RETRY_AFTER_ERROR) {
        jobs.delete(hash);
        job = undefined;
      }
      if (!job) {
        const created: Job = { status: "pending", at: Date.now() };
        jobs.set(hash, created);
        downloadImage(key, node, scale, format, token, file, created)
          .then(() => { jobs.delete(hash); })
          .catch((error: Error) => {
            jobs.set(hash, { status: "error", message: error.message, at: Date.now() });
          });
        job = created;
      }
      if (job.status === "error") {
        return reply.code(502).send({
          error: { code: "figma_error", message: job.message || "Figma 图片读取失败" }
        });
      }
      return reply.code(202).send({
        status: "pending",
        phase: job.phase || "api",
        downloaded: job.downloaded || 0,
        total: job.total || 0,
        message: job.phase === "download" ? "正在下载高清图" : "Figma 正在生成高清图"
      });
    }
  );

  app.get("/api/figma/cache", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要登录后才能查看缓存", "unauthorized");
    let files = 0;
    let bytes = 0;
    try {
      const entries = await fsp.readdir(dir);
      for (const name of entries) {
        try {
          const stat = await fsp.stat(path.join(dir, name));
          if (!stat.isFile()) continue;
          files += 1;
          bytes += stat.size;
        } catch (error) {
          /* a file can disappear while counting */
        }
      }
    } catch (error) {
      /* an empty cache has no directory yet */
    }
    return reply.send({ files, bytes, limit: MAX_CACHE_BYTES, pending: jobs.size });
  });

  app.delete("/api/figma/cache", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要登录后才能清空缓存", "unauthorized");
    let removed = 0;
    let bytes = 0;
    try {
      const entries = await fsp.readdir(dir);
      for (const name of entries) {
        const full = path.join(dir, name);
        try {
          const stat = await fsp.stat(full);
          if (!stat.isFile()) continue;
          await fsp.unlink(full);
          removed += 1;
          bytes += stat.size;
        } catch (error) {
          /* a running job may have replaced it */
        }
      }
    } catch (error) {
      /* nothing to clear */
    }
    jobs.clear();
    return reply.send({ removed, bytes });
  });
}
