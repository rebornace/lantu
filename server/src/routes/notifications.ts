import type { FastifyInstance } from "fastify";
import { bearerToken, fail } from "../http";
import type { Context } from "../context";

export function notificationRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, notifications, notifier } = ctx;

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  app.get("/api/notifications", async (req, reply) => {
    const user = await caller(req);
    const result = await ctx.notificationService.list(user ? user.id : "");
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post("/api/notifications/read", async (req, reply) => {
    const user = await caller(req);
    const body = (req.body || {}) as { ids?: string[] };
    const result = await ctx.notificationService.markRead(user ? user.id : "", body.ids);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Live channel: one text/event-stream per signed-in person. The session comes
     from the cookie the browser already has, or from ?token= when the page is
     served from somewhere else. */
  app.get("/api/events", async (req, reply) => {
    const queryToken = String((req.query as { token?: string } | undefined)?.token || "");
    const user = await auth.userFromToken(bearerToken(req) || queryToken);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write(": connected\n\n");
    res.write("event: hello\ndata: " + JSON.stringify({ userId: user.id, unread: await notifications.unreadCount(user.id) }) + "\n\n");

    const unsubscribe = notifier.subscribe(user.id, (event) => {
      res.write("event: notification\ndata: " + JSON.stringify(event) + "\n\n");
    });
    const ping = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch (error) {
        /* the socket is gone */
      }
    }, 25000);

    const close = () => {
      clearInterval(ping);
      unsubscribe();
      try {
        res.end();
      } catch (error) {
        /* already closed */
      }
    };
    req.raw.on("close", close);
    req.raw.on("aborted", close);
  });
}
