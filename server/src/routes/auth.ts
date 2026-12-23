import type { FastifyInstance } from "fastify";
import { now, uid } from "../db";
import { clearSessionCookie, bearerToken, fail, setSessionCookie } from "../http";
import { normalizeAccount, validAccount } from "../services/auth";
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
      const link = await ctx.teams.joinLink(joinToken);
      const active = link && !link.revoked_at && (!link.expires_at || new Date(link.expires_at).getTime() > Date.now());
      if (!active) return fail(reply, 404, "邀请链接已失效", "not_found");
      const team = await ctx.teams.byId(link.team_id);
      if (!team) return fail(reply, 404, "团队不存在", "not_found");
      const account = normalizeAccount(body.account);
      if (!validAccount(account)) return fail(reply, 400, "请输入有效的邮箱或手机号", "invalid_account");
      if (await ctx.users.byAccount(account)) {
        return fail(reply, 409, "账号已经注册，请直接登录后再接受邀请", "account_taken");
      }
      let invite = await ctx.teams.pendingInviteFor(account);
      let tempInviteId = "";
      if (!invite) {
        tempInviteId = uid("inv");
        const role = link.role === "viewer" ? "viewer" : "member";
        await ctx.teams.invite({
          id: tempInviteId,
          teamId: team.id,
          account,
          role,
          by: null,
          at: now()
        });
        invite = await ctx.teams.pendingInviteFor(account);
      }
      const result = await auth.register(body.account, body.password, body.name);
      if (auth.isFailure(result)) {
        if (tempInviteId) await ctx.teams.removeInvite(team.id, tempInviteId);
        const status = result.error === "account_taken" ? 409 : result.error === "registration_closed" ? 403 : 400;
        return fail(reply, status, result.message, result.error);
      }
      if (team.join_approval === 1) {
        await ctx.teams.removeMember(team.id, result.user.id);
        const request = await ctx.teams.createRequest(uid("req"), team.id, result.user.id, now());
        await ctx.events.record(result.user.id, "team.join.requested", { team: team.id, link: link.id }, now());
        const members = await ctx.teams.members(team.id);
        const targets = members
          .filter((member) => member.role === "owner" || member.role === "admin")
          .map((member) => member.userId);
        if (targets.length) {
          await ctx.notifier.notify(targets, {
            kind: "team.join.requested",
            payload: {
              teamId: team.id,
              teamName: team.name,
              by: result.user.name || account,
              userId: result.user.id,
              requestId: request.id
            }
          });
        }
        setSessionCookie(reply, config, result.token);
        return reply.code(201).send({ ...result, team: { id: team.id, name: team.name }, joinPending: true });
      }
      setSessionCookie(reply, config, result.token);
      return reply.code(201).send({ ...result, team: { id: team.id, name: team.name }, joinPending: false });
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
