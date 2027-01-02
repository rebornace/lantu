import type { FastifyInstance } from "fastify";
import { fail, requestMeta } from "../../http";
import { now } from "../../db";
import { OAUTH_SCOPES } from "../../services/access-tokens";
import { grantedScopes, publicToken } from "../../services/tokens";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* The account's own token and the tokens of the whole account. */

export function apiAccountRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { resolveToken, tokenAccess, auditTokenUse, personToken } = shared;
  const { projects, tokens } = ctx;
  app.get("/api/v1/token", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    let project: { id: string; name: string; type: string } | null = null;
    if (token.project_id) {
      const row = await projects.byId(token.project_id);
      if (!row || row.deleted_at) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      const access = await tokenAccess(token, row);
      if (!access || !access.read) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      project = { id: row.id, name: row.name, type: row.type };
      await auditTokenUse(req, token, row);
    }
    await tokens.touch(token.id, now());
    return reply.header("cache-control", "no-store").send({ token: publicToken(token), project });
  });

  /* The tokens of the whole account, for agents that work across projects. A token may list its own, make
     more — never with more than it has — and revoke them. */
  app.get("/api/v1/tokens", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const rows = (await tokens.listForUser(token.user_id)).filter((row) => !row.project_id);
    return reply.header("cache-control", "no-store").send({ tokens: rows.map(publicToken) });
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/tokens", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const granted = grantedScopes(token, body.scopes, OAUTH_SCOPES);
    if (!granted.ok) {
      return fail(reply, 403, "这个 Token 自己没有 " + granted.missing.join("、") + " 权限，不能授予", "forbidden");
    }
    const issued = await ctx.tokenService.issue({
      user: token.user_id,
      name: String(body.name || "Agent").trim().slice(0, 60) || "Agent",
      scopes: granted.scopes,
      expiresInDays: Number(body.expiresInDays),
      meta: requestMeta(req)
    });
    return reply.code(201).header("cache-control", "no-store").send({ token: issued.token, record: publicToken(issued.record) });
  });

  app.delete<{ Params: { tokenId: string } }>("/api/v1/tokens/:tokenId", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const row = await tokens.byId(req.params.tokenId);
    if (!row || row.user_id !== token.user_id || row.project_id) return fail(reply, 404, "Token 不存在", "not_found");
    await ctx.tokenService.revoke(row, token.user_id, requestMeta(req));
    return reply.send({ ok: true });
  });
}
