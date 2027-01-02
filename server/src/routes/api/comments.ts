import type { FastifyInstance } from "fastify";
import { fail, publicComment, requestMeta } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Comments: list, read, create and change. */

export function apiCommentRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, tokenActor } = shared;
  const { comments, designs } = ctx;
  /* A comment as the API gives it: what the page shows of it, and the name of who wrote it. */
  function apiComment(row: Parameters<typeof publicComment>[0]) {
    return { ...publicComment(row), userName: (row as { user_name?: string | null }).user_name || "" };
  }

  /* The comments of a project, all of them or only those of a status and of a design. */
  app.get<{ Params: { id: string }; Querystring: { status?: string; designId?: string } }>(
    "/api/v1/projects/:id/comments",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const status = req.query.status ? String(req.query.status) : "";
      if (status && status !== "open" && status !== "resolved" && status !== "approved") {
        return fail(reply, 400, "评论状态无效", "bad_status");
      }
      const designId = req.query.designId ? String(req.query.designId) : "";
      const rows = await comments.listByProject(found.project.id);
      return reply.header("cache-control", "no-store").send({
        comments: rows
          .filter((row) => (!status || publicComment(row).status === status) && (!designId || row.design_id === designId))
          .map(apiComment)
      });
    }
  );

  app.get<{ Params: { id: string; commentId: string } }>("/api/v1/projects/:id/comments/:commentId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const row = await comments.byId(decodeURIComponent(req.params.commentId));
    if (!row || row.project_id !== found.project.id) return fail(reply, 404, "评论不存在", "not_found");
    const view = await ctx.commentService.view(row);
    return reply.header("cache-control", "no-store").send({ comment: { ...view.comment, userName: view.userName, reviewerName: view.reviewerName } });
  });

  /* A comment made or changed through the API is the owner of the token speaking. It is made as from the page,
     by the same code, so the project hears of it the same way; the audit says that the API was the way. */
  const commentAnswer = (reply: Parameters<typeof fail>[0], status: number, result: Awaited<ReturnType<typeof ctx.commentService.create>>) => {
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const { comment, userName, reviewerName } = result.value;
    return reply.code(status).header("cache-control", "no-store").send({ comment: { ...comment, userName, reviewerName } });
  };

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/comments", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const designId = body.designId ? String(body.designId) : null;
    if (designId && !(await designs.load(found.project.id, designId))) return fail(reply, 404, "设计稿不存在", "not_found");
    return commentAnswer(reply, 201, await ctx.commentService.create({
      project: found.project,
      actor: await tokenActor(found.token),
      body: String(body.body || ""),
      fileId: body.fileId ? String(body.fileId) : null,
      designId,
      boardIndex: Number(body.boardIndex) || 0,
      x: Number(body.x) || 0,
      y: Number(body.y) || 0,
      parentId: body.parentId ? String(body.parentId) : null,
      mentions: Array.isArray(body.mentions) ? (body.mentions as unknown[]) : [],
      reviewerId: body.reviewerId ? String(body.reviewerId) : null,
      via: "api",
      meta: requestMeta(req)
    }));
  });

  app.patch<{ Params: { id: string; commentId: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/comments/:commentId",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      const body = (req.body || {}) as Record<string, unknown>;
      return commentAnswer(reply, 200, await ctx.commentService.change({
        project: found.project,
        actor: await tokenActor(found.token),
        commentId: decodeURIComponent(req.params.commentId),
        change: {
          ...(body.body !== undefined ? { body: String(body.body) } : {}),
          ...(body.status !== undefined ? { status: String(body.status || "") } : {}),
          ...(body.resolved !== undefined ? { resolved: Boolean(body.resolved) } : {}),
          ...(body.reviewerId !== undefined ? { reviewerId: body.reviewerId ? String(body.reviewerId) : null } : {})
        },
        canManage: found.access.manage,
        via: "api",
        meta: requestMeta(req)
      }));
    }
  );
}
