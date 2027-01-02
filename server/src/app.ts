import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { fail } from "./http";
import { authRoutes } from "./routes/auth";
import { accountRoutes } from "./routes/account";
import { projectRoutes } from "./routes/projects";
import { trashRoutes } from "./routes/trash";
import { teamRoutes } from "./routes/teams";
import { notificationRoutes } from "./routes/notifications";
import { shareRoutes } from "./routes/shares";
import { publicRoutes } from "./routes/public";
import { lanhuRoutes } from "./routes/lanhu";
import { figmaRoutes } from "./routes/figma";
import { apiRoutes } from "./routes/api";
import { oauthRoutes } from "./routes/oauth";
import { ssoRoutes } from "./routes/sso";
import { scimRoutes } from "./routes/scim";
import type { Context } from "./context";
import { createRateLimiter } from "./services/rate-limit";
import { trustProxyFrom } from "./services/trust-proxy";
import { contentSecurityPolicy } from "./services/csp";

const MIME: Record<string, string> = {  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".fig": "application/octet-stream",
  ".sketch": "application/octet-stream",
  ".psd": "application/octet-stream"
};

const gzip = promisify(zlib.gzip);

export async function buildApp(ctx: Context): Promise<FastifyInstance> {
  const { config } = ctx;
  const rateLimiter = createRateLimiter(ctx.redis);
  /* Built here, where a setting that is not understood stops the server. */
  const csp = contentSecurityPolicy(config);

  /* X-Forwarded-For is believed only from a trusted proxy, as far as the
     address that proxy wrote (TRUST_PROXY, see trustProxyFrom). Believing it
     from everyone let a client choose its own address, and so its rate-limit
     bucket and its lock-outs. An unknown TRUST_PROXY value throws here, and the
     server does not start. */
  const app = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: trustProxyFrom(config.trustProxy)
  });

  /* Large JSON reads (component candidates, team resources, search) compress
     well. Browsers and fetch clients advertise gzip and decompress
     transparently; scripted http clients that do not ask for it keep the
     plain response. */
  app.addHook("onSend", async (request, reply, payload) => {
    if (reply.getHeader("content-encoding")) return payload;
    if (!String(request.headers["accept-encoding"] || "").includes("gzip")) return payload;
    const type = String(reply.getHeader("content-type") || "");
    if (type.indexOf("application/json") < 0) return payload;
    const body = typeof payload === "string"
      ? Buffer.from(payload)
      : Buffer.isBuffer(payload) ? payload : null;
    if (!body || body.length < 1024) return payload;
    const compressed = await gzip(body);
    reply.header("content-encoding", "gzip");
    reply.header("vary", "Accept-Encoding");
    reply.header("content-length", String(compressed.length));
    return compressed;
  });

  await app.register(cookie);
  /* The Figma plugin iframe has a null/opaque origin. Answer its preflight
     before the normal same-origin CORS policy, and only for /api/plugin. */
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS" && String(req.url || "").startsWith("/api/plugin/")) {
      return reply
        .header("access-control-allow-origin", "*")
        .header("access-control-allow-headers", "authorization,content-type")
        .header("access-control-allow-methods", "GET,POST,OPTIONS")
        .code(204)
        .send();
    }
  });
  const corsOrigins = config.corsOrigin
    ? config.corsOrigin.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
  const loopbackHost = ["127.0.0.1", "::1", "localhost"].includes(String(config.host || "").toLowerCase());
  const corsOrigin = corsOrigins.length
    ? corsOrigins
    : (origin: string | undefined, cb: (err: Error | null, allow: boolean) => void) => {
        /* Without CORS_ORIGIN, production is same-origin only. Local file://
           and loopback dev pages still work when the server is bound locally. */
        if (!origin) return cb(null, true);
        if (loopbackHost) {
          if (origin === "null") return cb(null, true);
          try {
            const host = new URL(origin).hostname.toLowerCase();
            if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
              return cb(null, true);
            }
          } catch (error) {
            /* fall through to deny */
          }
        }
        return cb(null, false);
      };
  await app.register(cors, {
    origin: corsOrigin,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-file-name",
      "x-file-ext",
      "x-file-kind",
      "x-file-boards",
      "x-file-meta",
      "x-lanhu-cookie",
      "x-figma-token"
    ],
    exposedHeaders: ["content-length"]
  });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "SAMEORIGIN");
    reply.header("referrer-policy", "same-origin");
    if (String(_req.url || "").startsWith("/api/plugin/")) {
      reply.header("access-control-allow-origin", "*");
      reply.header("access-control-allow-headers", "authorization,content-type");
      reply.header("access-control-allow-methods", "GET,POST,OPTIONS");
    }
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-request-id", req.id);
    const limited = await rateLimiter.hit(req.ip, req.method, req.url.split("?")[0]);
    if (!limited.ok) {
      reply.header("retry-after", String(limited.retry));
      return reply.code(429).send({
        error: { code: "rate_limited", message: "请求过于频繁，请 " + limited.retry + " 秒后再试" }
      });
    }
  });

  app.addHook("onResponse", async (req, reply) => {
    ctx.httpMetrics.record(req.method, reply.statusCode);
    if (!config.accessLog) return;
    const apiPath = req.url.split("?")[0];
    if (!apiPath.startsWith("/api/")) return;
    const line = {
      time: new Date().toISOString(),
      level: reply.statusCode >= 500 ? "error" : reply.statusCode >= 400 ? "warn" : "info",
      msg: "request",
      id: req.id,
      method: req.method,
      path: apiPath,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime * 10) / 10,
      ip: req.ip
    };
    process.stdout.write(JSON.stringify(line) + "\n");
  });

  /* A project file arrives as raw bytes under whatever content type the
     browser gives the file, or under none at all. That one route takes the
     stream unread and writes it to disk as it arrives (services/upload-spool).
     OAuth token requests use the standard form encoding; every other route
     only reads JSON or plain text. They used to be read whole into memory up
     to MAX_UPLOAD_BYTES before being ignored, which let anyone who could
     reach the server take that much memory without signing in; now such a
     request is refused unread, with the answer Fastify gives when no parser
     takes a content type. */
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (req, body, done) => {
    const pathname = String(req.url || "").split("?")[0];
    if (pathname !== "/oauth/token") {
      done(Object.assign(new Error("Unsupported Media Type"), { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", statusCode: 415 }), undefined);
      return;
    }
    try {
      const params = new URLSearchParams(String(body || ""));
      const parsed: Record<string, string> = {};
      params.forEach((value, key) => { parsed[key] = value; });
      done(null, parsed);
    } catch (error) {
      done(error as Error);
    }
  });
  app.addContentTypeParser("application/scim+json", { parseAs: "string" }, (req, body, done) => {
    try {
      const text = String(body || "").trim();
      done(null, text ? JSON.parse(text) : {});
    } catch (error) {
      done(Object.assign(new Error("SCIM 请求体不是有效的 JSON"), { statusCode: 400, code: "bad_scim_json" }), undefined);
    }
  });
  app.addContentTypeParser("*", (req, stream, done) => {
    if (req.is404) {
      done(null, undefined);
      return;
    }
    if (req.routeOptions.url === "/api/projects/:id/files" || req.routeOptions.url === "/api/v1/projects/:id/files") {
      done(null, stream);
      return;
    }
    done(Object.assign(new Error("Unsupported Media Type"), { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", statusCode: 415 }), undefined);
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (error && (error.message === "payload too large" || error.code === "FST_ERR_CTP_BODY_TOO_LARGE")) {
      return fail(reply, 413, "文件超过服务端上限", "server_error");
    }
    if (error && error.code === "FST_ERR_CTP_INVALID_JSON_BODY") {
      return fail(reply, 400, "请求体不是有效的 JSON", "bad_json");
    }
    if (error && error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return fail(reply, 415, "不支持的请求类型", "bad_content_type");
    }
    const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    if (status >= 500) {
      process.stderr.write(JSON.stringify({
        time: new Date().toISOString(),
        level: "error",
        msg: "request_error",
        id: req.id,
        method: req.method,
        path: req.url.split("?")[0],
        error: error.message,
        stack: error.stack
      }) + "\n");
    }
    return fail(reply, status, "服务端处理失败", "server_error");
  });

  await authRoutes(app, ctx);
  await ssoRoutes(app, ctx);
  await scimRoutes(app, ctx);
  await accountRoutes(app, ctx);
  await oauthRoutes(app, ctx);
  await publicRoutes(app, ctx);
  await apiRoutes(app, ctx);
  await projectRoutes(app, ctx);
  await lanhuRoutes(app, ctx);
  await figmaRoutes(app, ctx);
  await trashRoutes(app, ctx);
  await teamRoutes(app, ctx);
  await notificationRoutes(app, ctx);
  await shareRoutes(app, ctx);

  app.get("/*", async (req, reply) => {
    const url = req.url.split("?")[0];
    if (url.startsWith("/api/")) return fail(reply, 404, "接口不存在", "not_found");

    let pathname: string;
    try {
      pathname = decodeURIComponent(url);
    } catch (error) {
      return fail(reply, 400, "路径无效", "bad_path");
    }
    if (pathname === "/") pathname = "/index.html";
    const root = path.normalize(config.publicDir);
    const target = path.normalize(path.join(root, pathname));
    if (!target.startsWith(root)) return fail(reply, 403, "禁止访问", "forbidden");

    const sendFile = (file: string, stat: fs.Stats) => {
      const ext = path.extname(file).toLowerCase();
      /* Code and HTML must be revalidated: a 24-hour cache made people keep
         running yesterday's renderer after a deploy. Images can stay cached. */
      const revalidate = ext === ".html" || ext === ".js" || ext === ".css";
      /* The pages of the app are held to the Content-Security-Policy. The
         pages under figma-plugin and xd-plugin are not pages of this site:
         Figma and Adobe load them into their own editors. */
      if (ext === ".html" && !/^\/(figma-plugin|xd-plugin)\//i.test(pathname)) {
        reply.header("content-security-policy", csp);
      }
      return reply
        .header("content-type", MIME[ext] || "application/octet-stream")
        .header("content-length", stat.size)
        .header("cache-control", revalidate ? "no-cache, must-revalidate" : "public, max-age=86400")
        .send(fs.createReadStream(file));
    };

    try {
      const stat = fs.statSync(target);
      if (stat.isFile()) return sendFile(target, stat);
      if (stat.isDirectory()) {
        const index = path.join(target, "index.html");
        if (fs.existsSync(index)) return sendFile(index, fs.statSync(index));
      }
    } catch (error) {
      /* fall through to the app shell */
    }
    if (path.extname(pathname)) return fail(reply, 404, "找不到这个文件", "not_found");

    const shell = path.join(root, "index.html");
    if (!fs.existsSync(shell)) return fail(reply, 500, "前端还没有构建，请先运行 npm run build", "no_build");
    return sendFile(shell, fs.statSync(shell));
  });

  return app;
}
