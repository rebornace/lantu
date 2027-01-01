import type { FastifyInstance } from "fastify";
import { bearerToken, fail, requestMeta } from "../http";
import type { Context } from "../context";

export function trashRoutes(app: FastifyInstance, ctx: Context) {
  async function currentUser(req: Parameters<typeof bearerToken>[0]) {
    return ctx.auth.userFromToken(bearerToken(req));
  }

  /* Deleted projects wait in the bin for 30 days and are then removed for good; the page lists them with how
     long is left and who removed them. */
  app.get("/api/trash", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    return reply.send(await ctx.trashService.list(user.id));
  });

  app.post<{ Params: { id: string } }>("/api/trash/:id/restore", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const restored = await ctx.trashService.restore({ actor: user.id, projectId: req.params.id, meta: requestMeta(req) });
    if (!restored.ok) return fail(reply, restored.failure.status, restored.failure.message, restored.failure.code);
    const fresh = restored.value;
    return reply.send({
      project: fresh && {
        id: fresh.id,
        name: fresh.name,
        type: fresh.type,
        folder: fresh.folder,
        cover: fresh.cover,
        teamId: fresh.team_id
      }
    });
  });

  app.delete<{ Params: { id: string } }>("/api/trash/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const destroyed = await ctx.trashService.destroy({ actor: user.id, projectId: req.params.id });
    if (!destroyed.ok) return fail(reply, destroyed.failure.status, destroyed.failure.message, destroyed.failure.code);
    return reply.send({ ok: true, ...destroyed.value });
  });
}
