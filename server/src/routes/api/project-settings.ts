import type { FastifyInstance } from "fastify";
import { fail, requestMeta } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Project-level settings: share links, project API tokens and webhooks. */

export function apiProjectSettingsRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor } = shared;
  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.settings(found.token.user_id, found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.save(found.token.user_id, found.project.id, (req.body || {}) as {
      expiresInDays?: number | null;
      password?: string | null;
      allowDownload?: boolean;
      allowVersions?: boolean;
      watermark?: boolean;
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.remove(found.token.user_id, found.project.id, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/tokens", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectTokenService.list(found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/tokens", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectTokenService.createFromApi({
      maker: found.token,
      projectId: found.project.id,
      body: (req.body || {}) as Record<string, unknown>,
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { id: string; tokenId: string } }>("/api/v1/projects/:id/tokens/:tokenId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectTokenService.revoke({
      actorId: found.token.user_id,
      projectId: found.project.id,
      tokenId: req.params.tokenId,
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.get(found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.save(
      found.token.user_id,
      found.project,
      (req.body || {}) as Record<string, unknown>,
      requestMeta(req)
    );
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.remove(found.token.user_id, found.project.id, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; event?: string; ok?: string } }>("/api/v1/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.deliveries(found.project.id, req.query);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.clear(found.token.user_id, found.project.id, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string; deliveryId: string } }>("/api/v1/projects/:id/webhook/deliveries/:deliveryId/resend", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.resend(found.token.user_id, found.project, req.params.deliveryId, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/v1/projects/:id/webhook/test", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectWebhookService.test(found.token.user_id, found.project, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });
}
