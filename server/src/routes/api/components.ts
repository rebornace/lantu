import type { FastifyInstance } from "fastify";
import { fail } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* The team's component library and component-to-code maps. */

export function apiComponentRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { personToken } = shared;
  /* Component library: candidates mined from designs, previews, personal ignores, team curation, groups and
     component-to-code maps. Curation follows the caller's team role; reads take any account-level token and
     changes take write scope. */
  app.get<{ Querystring: { teamId?: string; q?: string; limit?: string; offset?: string } }>("/api/v1/components", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.list(token.user_id, String(req.query.teamId || "").trim(), {
      q: req.query.q,
      limit: req.query.limit,
      offset: req.query.offset
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { key: string }; Querystring: { teamId?: string; as?: string } }>("/api/v1/components/preview/:key", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.preview(token.user_id, req.params.key, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    if (req.query.as === "base64") {
      return reply.header("cache-control", "no-store").send({
        key: String(req.params.key || ""),
        mime: "image/png",
        contentBase64: result.value.bytes.toString("base64")
      });
    }
    return reply
      .header("content-type", "image/png")
      .header("cache-control", "private, max-age=3600")
      .send(result.value.bytes);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/feedback", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.feedback(token.user_id, body.key, body.ignored === undefined ? true : body.ignored);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/confirm", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.confirm(token.user_id, body.key, body.confirmed, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/groups", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.createGroup(token.user_id, body.keys, body.name, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/groups/suggested", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.suggestGroups(token.user_id, body.confidence, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { key: string }; Querystring: { teamId?: string } }>("/api/v1/components/groups/:key", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const result = await ctx.componentService.deleteGroup(token.user_id, req.params.key, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Querystring: { teamId?: string; projectId?: string; designId?: string } }>("/api/v1/components/usage", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.usage(token.user_id, String(req.query.teamId || "").trim(), {
      projectId: req.query.projectId,
      designId: req.query.designId
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Querystring: { teamId?: string; q?: string; limit?: string; offset?: string } }>("/api/v1/components/code-maps", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.listCodeMaps(token.user_id, String(req.query.teamId || "").trim(), {
      q: req.query.q,
      limit: req.query.limit,
      offset: req.query.offset
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Querystring: { teamId?: string } }>("/api/v1/components/code-maps/export", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.exportCodeMaps(token.user_id, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.value.fileName))
      .send(result.value.zip);
  });

  app.put<{ Params: { structureHash: string }; Body: Record<string, unknown> }>("/api/v1/components/code-maps/:structureHash", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.saveCodeMap(token.user_id, req.params.structureHash, {
      map: body.map,
      codeConnect: body.codeConnect,
      teamId: body.teamId
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { structureHash: string }; Querystring: { teamId?: string } }>("/api/v1/components/code-maps/:structureHash", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const result = await ctx.componentService.deleteCodeMap(token.user_id, req.params.structureHash, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/code-maps/import", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.importCodeConnect(token.user_id, body.files);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });
}
