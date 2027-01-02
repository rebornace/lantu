import type { FastifyInstance } from "fastify";
import { fail } from "../../http";
import { VISUAL_MAX_IMAGE_BYTES } from "../../services/visual-check";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Implementation verification: run a pixel comparison, keep its history and serve the baseline, screenshot and
   highlighted diff images. The legacy page routes live in routes/projects.ts and call the same service. */

export function apiVerificationRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, tokenActor } = shared;

  app.post<{ Params: { id: string; designId: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/designs/:designId/verify",
    { bodyLimit: Math.ceil(VISUAL_MAX_IMAGE_BYTES * 1.4) + 262144 },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const actor = await tokenActor(found.token);
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await ctx.verificationService.verify(found.project, req.params.designId, body, actor, "api");
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.header("cache-control", "no-store").send({ check: result.value });
    }
  );

  async function listAnswer(req: Parameters<typeof projectFor>[0], reply: Parameters<typeof fail>[0], projectId: string, designId: string, query: { boardIndex?: string; limit?: string; offset?: string }) {
    const found = await projectFor(req, reply, projectId);
    if (!found) return;
    const boardIndex = query.boardIndex === undefined || query.boardIndex === "" ? undefined : Number(query.boardIndex);
    if (boardIndex !== undefined && (!Number.isInteger(boardIndex) || boardIndex < 0)) {
      return fail(reply, 400, "boardIndex 必须是非负整数", "bad_board");
    }
    const result = await ctx.verificationService.list(found.project.id, {
      designId: decodeURIComponent(designId),
      boardIndex,
      limit: query.limit,
      offset: query.offset
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  }

  app.get<{ Params: { id: string; designId: string }; Querystring: { boardIndex?: string; limit?: string; offset?: string } }>(
    "/api/v1/projects/:id/designs/:designId/verifications",
    async (req, reply) => listAnswer(req, reply, req.params.id, req.params.designId, req.query)
  );

  app.get<{ Params: { id: string; verificationId: string } }>("/api/v1/projects/:id/verifications/:verificationId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.verificationService.get(found.project.id, decodeURIComponent(req.params.verificationId));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send({ verification: result.value });
  });

  app.get<{ Params: { id: string; verificationId: string; kind: string }; Querystring: { as?: string; x?: string; y?: string; w?: string; h?: string; scale?: string } }>(
    "/api/v1/projects/:id/verifications/:verificationId/images/:kind",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const verificationId = decodeURIComponent(req.params.verificationId);
      const hasCrop = ["x", "y", "w", "h", "scale"].some((key) => {
        const value = (req.query as Record<string, unknown>)[key];
        return value !== undefined && value !== "";
      });
      if (req.query.as === "base64") {
        const result = await ctx.verificationService.base64(found.project.id, verificationId, req.params.kind, req.query);
        if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
        return reply.header("cache-control", "no-store").send(result.value);
      }
      if (hasCrop) {
        const cropped = await ctx.verificationService.cropped(found.project.id, verificationId, req.params.kind, req.query);
        if (!cropped.ok) return fail(reply, cropped.failure.status, cropped.failure.message, cropped.failure.code);
        return reply
          .header("content-type", cropped.value.mime)
          .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent(cropped.value.fileName))
          .header("cache-control", "private, max-age=300")
          .send(cropped.value.bytes);
      }
      const info = await ctx.verificationService.imageInfo(found.project.id, verificationId, req.params.kind);
      if (!info.ok) return fail(reply, info.failure.status, info.failure.message, info.failure.code);
      return ctx.verificationService.send(reply, info.value);
    }
  );
}
