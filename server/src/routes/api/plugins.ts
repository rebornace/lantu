import type { FastifyInstance } from "fastify";
import { fail, requestMeta } from "../../http";
import { hasScope, parseScopes } from "../../services/access-tokens";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Headless render token and the Figma / Adobe XD plugin routes. */

export function apiPluginRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { resolvePluginToken } = shared;
  const { designs } = ctx;
  /* Internal to the headless renderer: a one-time random token exchanges for
     the design JSON the render page draws. It is never exposed by the CLI. */
  app.get<{ Querystring: { token?: string } }>("/api/render/design", async (req, reply) => {
    const design = ctx.renderer.takeToken(String(req.query.token || ""));
    if (!design) return fail(reply, 404, "渲染 token 无效或已过期", "not_found");
    return reply.header("cache-control", "no-store").send(design);
  });

  /* Figma plugin: a dedicated, cookie-free endpoint with CORS for the plugin
     iframe. It only accepts a Bearer token and never falls back to yt_session. */
  app.get("/api/plugin/token", async (req, reply) => {
    const found = await resolvePluginToken(req);
    if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    return reply.header("cache-control", "no-store").send({
      token: {
        name: found.token.name,
        scopes: parseScopes(found.token.scopes),
        expiresAt: found.token.expires_at
      },
      project: { id: found.project.id, name: found.project.name }
    });
  });

  app.get("/api/plugin/designs", async (req, reply) => {
    const found = await resolvePluginToken(req);
    if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    return reply.header("cache-control", "no-store").send({ designs: await designs.listMeta(found.project.id) });
  });

  app.post<{ Body: Record<string, unknown> }>(
    "/api/plugin/designs",
    { bodyLimit: ctx.config.maxDesignBytes },
    async (req, reply) => {
      const found = await resolvePluginToken(req);
      if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      if (!hasScope(found.token, "write")) {
        return fail(reply, 403, "这个 Token 没有写入权限", "forbidden");
      }
      if (!found.access.write) {
        return fail(reply, 403, "Token 所属账号已经没有写入权限", "forbidden");
      }
      const source = String((req.body && (req.body as Record<string, unknown>).source) || "figma-plugin");
      const xd = source === "xd-plugin";
      const result = await ctx.designService.importDesign({
        actorId: found.token.user_id,
        projectId: found.project.id,
        body: req.body,
        by: xd ? "XD 插件" : "Figma 插件",
        source: xd ? "xd" : "figma",
        meta: requestMeta(req)
      });
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.code(201).send(result.value);
    }
  );
}
