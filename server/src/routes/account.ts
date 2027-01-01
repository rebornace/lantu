import type { FastifyInstance } from "fastify";
import { bearerToken, fail, requestMeta } from "../http";
import type { Context } from "../context";
import { normalizeScopes, OAUTH_SCOPES } from "../services/access-tokens";
import { publicToken } from "../services/tokens";

/* The tokens of a whole account, for agents and CLIs that work across projects rather than in one: what the
   page's account menu lists, makes and revokes. The tokens of one project are managed with that project. */
export function accountRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, tokens, tokenService } = ctx;

  async function currentUser(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  /* what stands for the person themself: personal tokens and the ones an OAuth client was given */
  async function accountTokens(userId: string) {
    const rows = await tokens.listForUser(userId);
    return rows.filter((row) => !row.project_id);
  }

  app.get("/api/me/tokens", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const rows = await accountTokens(user.id);
    return reply.send({ tokens: rows.map(publicToken) });
  });

  app.post<{ Body: Record<string, unknown> }>("/api/me/tokens", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as Record<string, unknown>;
    const legacy = String(body.permissions || "");
    const asked = Array.isArray(body.scopes)
      ? body.scopes
      : [
          body.download || legacy.indexOf("download") > -1 ? "download" : "",
          body.write || legacy.indexOf("write") > -1 ? "write" : "",
          body.manage || legacy.indexOf("manage") > -1 ? "manage" : "",
          body.team || legacy.indexOf("team") > -1 ? "team" : ""
        ].filter(Boolean);
    const scopes = normalizeScopes(asked, OAUTH_SCOPES);
    const issued = await tokenService.issue({
      user: user.id,
      name: String(body.name || "Agent").trim().slice(0, 60) || "Agent",
      scopes,
      expiresInDays: Number(body.expiresInDays),
      meta: requestMeta(req)
    });
    return reply.code(201).send({ token: issued.token, record: publicToken(issued.record) });
  });

  app.delete<{ Params: { tokenId: string } }>("/api/me/tokens/:tokenId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const row = await tokens.byId(req.params.tokenId);
    /* a token of one project is revoked where it was made */
    if (!row || row.user_id !== user.id || row.project_id) return fail(reply, 404, "Token 不存在", "not_found");
    await tokenService.revoke(row, user.id, requestMeta(req));
    return reply.send({ ok: true });
  });
}
