import type { FastifyInstance } from "fastify";
import { fail, requestMeta } from "../../http";
import { formatDesignTokens } from "../../services/token-formats";
import { checkTokenDrift } from "../../services/token-drift";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Project design tokens: export the project's real tokens with optional project aliases and prefix, compare a
   repository token file to report drift, and manage custom token aliases. */

export function apiDesignTokenRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, tokenActor } = shared;

  app.get<{ Params: { id: string }; Querystring: { format?: string; download?: string; prefix?: string } }>("/api/v1/projects/:id/design-tokens/export", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const resources = await ctx.resourceService.forUser(found.token.user_id, "", found.project.id);
    const aliases = await ctx.tokenAliasService.mapForProject(found.project.id);
    const result = formatDesignTokens(resources.tokens, req.query.format || "dtcg", resources.projects, resources.generatedAt, {
      aliases,
      prefix: req.query.prefix
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    if (String(req.query.download || "") === "1") {
      return reply
        .header("content-type", result.value.mime + "; charset=utf-8")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.value.fileName))
        .header("cache-control", "no-store")
        .send(result.value.content);
    }
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/design-tokens/drift",
    { bodyLimit: 5 * 1024 * 1024 + 262144 },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const body = (req.body || {}) as Record<string, unknown>;
      const resources = await ctx.resourceService.forUser(found.token.user_id, "", found.project.id);
      const aliases = await ctx.tokenAliasService.mapForProject(found.project.id);
      const result = checkTokenDrift(resources.tokens, body.format || "dtcg", body.content, resources.projects, resources.generatedAt, {
        aliases,
        prefix: typeof body.prefix === "string" ? body.prefix : undefined
      });
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.header("cache-control", "no-store").send(result.value);
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/design-tokens/aliases", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const resources = await ctx.resourceService.forUser(found.token.user_id, "", found.project.id);
    const result = await ctx.tokenAliasService.describe(found.project.id, resources.tokens);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/design-tokens/aliases", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const actor = await tokenActor(found.token);
    const result = await ctx.tokenAliasService.update(found.project.id, body.aliases, actor.id, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });
}
