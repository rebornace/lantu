import { createContext } from "./context";
import { buildApp } from "./app";
import { purgeExpiredProjects } from "./services/project-purge";

async function main() {
  const ctx = await createContext();
  const app = await buildApp(ctx);

  await app.listen({ port: ctx.config.port, host: ctx.config.host });
  /* A server that was killed during an upload leaves the file it was writing
     behind; the next start removes those once they are a day old, older than
     any upload still in progress elsewhere. */
  void ctx.uploads.sweep(24 * 60 * 60 * 1000).then((removed) => {
    if (removed) process.stdout.write("已清理未完成的上传留下的临时文件 " + removed + " 个\n");
  }).catch(() => { /* nothing turns on it */ });
  /* Index the designs that existed before design_search was added. Search
     awaits the same promise, so the first query still sees every design. */
  void ctx.designs.ensureSearchIndex().catch((error) => {
    process.stderr.write("搜索索引回填失败: " + ((error && error.message) || error) + "\n");
  });

  /* Recycle bin retention: clean old projects at boot and every six hours. */
  const purgeExpired = () => {
    void purgeExpiredProjects(ctx).then((removed) => {
      if (removed.length) {
        process.stdout.write("已自动清理回收站项目 " + removed.length + " 个\n");
      }
    }).catch((error) => {
      process.stderr.write("回收站自动清理失败: " + ((error && error.message) || error) + "\n");
    });
  };
  purgeExpired();
  const purgeTimer = setInterval(purgeExpired, 6 * 60 * 60 * 1000);
  if (typeof purgeTimer.unref === "function") purgeTimer.unref();
  const shown = ctx.config.host === "0.0.0.0" ? "127.0.0.1" : ctx.config.host;
  let databaseLabel = "SQLite " + ctx.config.dbPath;
  if (ctx.config.dbDriver === "postgres") {
    try {
      const parsed = new URL(ctx.config.databaseUrl);
      databaseLabel = "PostgreSQL " + parsed.hostname + ":" + (parsed.port || "5432") +
        "/" + decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    } catch (error) {
      databaseLabel = "PostgreSQL";
    }
  }
  process.stdout.write(
    "蓝兔服务端已启动\n" +
      "  地址: http://" + shown + ":" + ctx.config.port + "\n" +
      "  静态文件: " + ctx.config.publicDir + "\n" +
      "  数据库: " + databaseLabel + "\n" +
      "  实时通道: " + (ctx.redis ? "Redis（多实例共享限流与事件）" : "进程内") + "\n" +
      "  文件存储: " + JSON.stringify(ctx.storage.describe()) + "\n"
  );

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
      await ctx.notifier.close();
      if (ctx.redis) await ctx.redis.close();
      await ctx.db.destroy();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  process.stderr.write("服务端启动失败: " + ((error && error.stack) || error) + "\n");
  process.exit(1);
});
