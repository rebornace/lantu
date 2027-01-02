import path from "node:path";
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { now } from "../db";
import { bearerToken, fail, fromOwnAddress, publicFile, publicProject } from "../http";
import type { Context } from "../context";

let storageSizeCache = { at: 0, bytes: 0 };

function dirBytes(dir: string): number {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(full);
    else if (entry.isFile()) {
      try { total += fs.statSync(full).size; } catch (error) { /* file may rotate */ }
    }
  }
  return total;
}

function storageBytes(ctx: Context): number {
  if (ctx.config.storage.driver !== "local") return -1;
  const nowMs = Date.now();
  if (nowMs - storageSizeCache.at < 30_000) return storageSizeCache.bytes;
  const bytes = dirBytes(ctx.config.storage.dir);
  storageSizeCache = { at: nowMs, bytes };
  return bytes;
}

function backupStatus(ctx: Context) {
  const file = path.join(ctx.config.dataDir, "backup-status.json");
  try {
    const row = JSON.parse(fs.readFileSync(file, "utf8"));
    const finished = row.finishedAt ? new Date(row.finishedAt).getTime() : 0;
    const ageSeconds = finished ? Math.max(0, Math.round((Date.now() - finished) / 1000)) : -1;
    return {
      ok: Boolean(row.ok),
      startedAt: row.startedAt || "",
      finishedAt: row.finishedAt || "",
      ageSeconds,
      outDir: row.outDir || "",
      remote: row.remote || null,
      error: String(row.error || "").slice(0, 300)
    };
  } catch (error) {
    return { ok: false, startedAt: "", finishedAt: "", ageSeconds: -1, outDir: "", remote: null, error: "还没有备份记录" };
  }
}

function metricLine(name: string, value: number, help: string, type = "gauge"): string {
  return "# HELP " + name + " " + help + "\n# TYPE " + name + " " + type + "\n" + name + " " + value + "\n";
}

type MetricRow = { name: string; value: number; help: string; type: string };

async function metricsSnapshot(ctx: Context) {
  const { config, stats, startedAt, renderer, httpMetrics } = ctx;
  const counts = await stats.counts();
  const memory = process.memoryUsage();
  const backup = backupStatus(ctx);
  const dbBytes = config.dbDriver === "postgres"
    ? Number((await stats.databaseSize().catch(() => null)) || 0)
    : (() => {
        try { return fs.statSync(config.dbPath).size; } catch (error) { return 0; }
      })();
  const uptimeSeconds = Math.round((Date.now() - startedAt) / 1000);
  const storageSize = storageBytes(ctx);
  const rendererAvailable = renderer.available();
  const definitions: Array<[string, number, string]> = [
    ["lantu_up", 1, "Server is reachable"],
    ["lantu_uptime_seconds", uptimeSeconds, "Server uptime"],
    ["lantu_users", counts.users, "Registered users"],
    ["lantu_projects", counts.projects, "Active projects"],
    ["lantu_files", counts.files, "Stored files"],
    ["lantu_comments", counts.comments, "Comments"],
    ["lantu_database_size_bytes", dbBytes, "Database size in bytes"],
    ["lantu_storage_size_bytes", storageSize, "Local object storage size; -1 when remote"],
    ["lantu_process_resident_memory_bytes", memory.rss, "Process RSS"],
    ["lantu_process_heap_used_bytes", memory.heapUsed, "V8 heap used"],
    ["lantu_renderer_available", rendererAvailable ? 1 : 0, "Headless renderer availability"],
    ["lantu_backup_ok", backup.ok ? 1 : 0, "Last backup completed successfully"],
    ["lantu_backup_age_seconds", backup.ageSeconds, "Seconds since the last successful backup; -1 when unknown"],
    ["lantu_backup_last_success_timestamp_seconds", backup.ok && backup.finishedAt ? Math.round(new Date(backup.finishedAt).getTime() / 1000) : 0, "Unix timestamp of the last successful backup"]
  ];
  const rows: MetricRow[] = definitions.map(([name, value, help]) => ({ name, value, help, type: "gauge" }));
  const http = httpMetrics.snapshot();
  let httpText = "";
  if (http.entries.length) {
    httpText += "# HELP lantu_http_requests_total Total HTTP requests by method and status class\n# TYPE lantu_http_requests_total counter\n";
    for (const entry of http.entries) {
      httpText += 'lantu_http_requests_total{method="' + entry.method + '",status="' + entry.status + '"} ' + entry.count + "\n";
    }
  }
  httpText += "# HELP lantu_http_5xx_total Total HTTP 5xx responses\n# TYPE lantu_http_5xx_total counter\nlantu_http_5xx_total " + http.errors5xx + "\n";
  return {
    counts,
    memory: { rss: memory.rss, heapUsed: memory.heapUsed },
    backup,
    dbBytes,
    storageSize,
    uptimeSeconds,
    rendererAvailable,
    rendererReason: renderer.reason(),
    http,
    rows,
    text: rows.map((row) => metricLine(row.name, row.value, row.help, row.type)).join("") + httpText
  };
}

function databaseInfo(config: Context["config"]) {
  if (config.dbDriver === "postgres") {
    try {
      const parsed = new URL(config.databaseUrl);
      return {
        driver: "postgresql",
        host: parsed.hostname,
        database: decodeURIComponent(parsed.pathname.replace(/^\/+/, ""))
      };
    } catch (error) {
      return { driver: "postgresql" };
    }
  }
  return { driver: "sqlite", path: path.basename(config.dbPath) };
}

export function publicRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, config, projects, stats, storage, startedAt, renderer } = ctx;
  /* Anyone may learn that the server is up and what it is. Where its files
     live, how many users and projects it holds and how its renderer and backups
     are doing go only to a signed-in session or to a request from the server's
     own address (an operator's curl, a container's health check). The database
     is still read every time, so an unreadable one is reported to all. */
  app.get("/api/health", async (req, reply) => {
    const brief = { ok: true, service: "lantu-server", version: config.version };
    try {
      const counts = await stats.counts();
      const user = await auth.userFromToken(bearerToken(req));
      if (!user && !fromOwnAddress(req)) return reply.header("cache-control", "no-store").send(brief);
      return reply.header("cache-control", "no-store").send({
        ...brief,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        database: { ...databaseInfo(config), counts },
        storage: storage.describe(),
        renderer: { available: renderer.available(), reason: renderer.reason() },
        backup: backupStatus(ctx),
        time: now()
      });
    } catch (error) {
      return fail(reply, 500, "database is not readable", "db_error");
    }
  });

  /* Prometheus text format. Set METRICS_TOKEN to require a bearer token; when
     it is empty only the server's own address can read metrics, so a public
     deployment does not accidentally expose project counts. */
  app.get("/metrics", async (req, reply) => {
    if (config.metricsToken) {
      if (bearerToken(req) !== config.metricsToken) return fail(reply, 401, "metrics token required", "unauthorized");
    } else if (!fromOwnAddress(req)) {
      return fail(reply, 404, "not found", "not_found");
    }
    try {
      const snapshot = await metricsSnapshot(ctx);
      return reply
        .header("content-type", "text/plain; version=0.0.4; charset=utf-8")
        .header("cache-control", "no-store")
        .send(snapshot.text);
    } catch (error) {
      return fail(reply, 500, "database is not readable", "db_error");
    }
  });

  /* The admin page reads the same values over a session-authenticated route.
     /metrics itself stays loopback/METRICS_TOKEN only, so it is never exposed
     to a remote browser by mistake. */
  app.get("/api/metrics", async (req, reply) => {
    const user = await auth.userFromToken(bearerToken(req));
    if (!user) return fail(reply, 401, "需要登录后才能查看运行监控", "unauthorized");
    const teams = await ctx.teams.allForUser(user.id);
    if (!teams.some((row) => row.role === "owner" || row.role === "admin")) {
      return fail(reply, 403, "只有团队所有者或管理员可以查看运行监控", "forbidden");
    }
    try {
      const snapshot = await metricsSnapshot(ctx);
      return reply.header("cache-control", "no-store").send({
        ok: true,
        service: "lantu-server",
        version: config.version,
        time: now(),
        storage: storage.describe(),
        metricsPath: config.metricsToken ? "/metrics（需要 METRICS_TOKEN）" : "/metrics（仅回环地址）",
        ...snapshot
      });
    } catch (error) {
      return fail(reply, 500, "读取运行指标失败", "metrics_error");
    }
  });

  /* Public reads of a shared project live in routes/shares.ts, where the
     password and download rules sit next to them. */

  app.get("/api/me", async (req, reply) => {
    const user = await auth.userFromToken(bearerToken(req));
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    return reply.send({ user, teams: await auth.teams(user.id) });
  });

  app.get("/api/stats", async (req, reply) => {
    const user = await auth.userFromToken(bearerToken(req));
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const rows = await projects.listForUser(user.id);
    const list = [];
    for (const row of rows) list.push(publicProject(row, user.id, await projects.fileStats(row.id)));
    return reply.send({ user, teams: await auth.teams(user.id), projects: list });
  });
}
