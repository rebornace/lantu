import type { FastifyInstance } from "fastify";
import { now } from "../db";
import { clearSessionCookie, bearerToken, fail, setSessionCookie } from "../http";
import { validAccount } from "../services/auth";
import type { Context } from "../context";

export function authRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, config, events } = ctx;

  app.post("/api/auth/device", async (req, reply) => {
    if (!config.allowDeviceAuth) {
      return fail(reply, 410, "设备登录已关闭，请用账号和密码登录", "device_signin_disabled");
    }
    const body = (req.body || {}) as { account?: string; name?: string };
    const account = String(body.account || "").trim();
    if (!validAccount(account)) return fail(reply, 400, "请输入有效的邮箱或手机号", "invalid_account");
    const session = await auth.signIn(account, body.name);
    if (auth.isFailure(session)) return fail(reply, 403, session.message, session.error);
    setSessionCookie(reply, config, session.token);
    await events.record(session.user.id, "auth.device", { account: account.slice(0, 3) + "***" }, now());
    return reply.send(session);
  });

  app.post("/api/auth/register", async (req, reply) => {
    const body = (req.body || {}) as { account?: string; password?: string; name?: string; joinToken?: string };
    const joinToken = String(body.joinToken || "").trim();
    if (joinToken) {
      const result = await ctx.teamService.registerWithJoinLink({
        joinToken,
        account: body.account,
        password: body.password,
        name: body.name
      });
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      setSessionCookie(reply, config, result.value.token);
      return reply.code(201).send(result.value);
    }
    const result = await auth.register(body.account, body.password, body.name);
    if (auth.isFailure(result)) {
      const status = result.error === "account_taken" ? 409 : result.error === "registration_closed" ? 403 : 400;
      return fail(reply, status, result.message, result.error);
    }
    setSessionCookie(reply, config, result.token);
    return reply.code(201).send(result);
  });

  app.post("/api/auth/login", async (req, reply) => {
    const body = (req.body || {}) as { account?: string; password?: string };
    const result = await auth.login(body.account, body.password);
    if (auth.isFailure(result)) {
      const status = result.error === "too_many_attempts" ? 429 : result.error === "invalid_account" ? 400 : 401;
      reply.header("retry-after", String(Math.max(1, Math.ceil((result.retryAfterMs || 0) / 1000))));
      return fail(reply, status, result.message, result.error);
    }
    setSessionCookie(reply, config, result.token);
    return reply.send(result);
  });

  app.post("/api/auth/password", async (req, reply) => {
    const token = bearerToken(req);
    const user = await auth.userFromToken(token);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { currentPassword?: string; nextPassword?: string };
    const result = await auth.changePassword(user.id, token, body.currentPassword, body.nextPassword);
    if ("error" in result) return fail(reply, result.error === "invalid_credentials" ? 403 : 400, result.message, result.error);
    return reply.send({ ok: true });
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = bearerToken(req);
    if (token) await ctx.sessions.remove(token);
    clearSessionCookie(reply);
    return reply.send({ ok: true });
  });
}
