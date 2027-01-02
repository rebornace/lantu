import type { FastifyInstance } from "fastify";
import { fail, publicOrigin, requestMeta, setSessionCookie } from "../http";
import type { Context } from "../context";

/* OIDC single sign-on endpoints. The callback returns the session token in the URL fragment (never sent to the
   server or logs) so the static page can store it the same way as a password login. */

export function ssoRoutes(app: FastifyInstance, ctx: Context) {
  const { config, ssoService } = ctx;

  function callbackUrl(req: Parameters<typeof publicOrigin>[0]): string {
    const base = config.publicBaseUrl || publicOrigin(req, config);
    return base.replace(/\/+$/, "") + "/api/auth/sso/callback";
  }

  function pageBase(req: Parameters<typeof publicOrigin>[0]): string {
    return (config.publicBaseUrl || publicOrigin(req, config)).replace(/\/+$/, "");
  }

  app.get("/api/auth/sso/status", async (_req, reply) => {
    return reply.header("cache-control", "no-store").send(ssoService.status());
  });

  app.get("/api/auth/sso/login", async (req, reply) => {
    if (!ssoService.enabled()) return fail(reply, 404, "没有配置 SSO 登录", "sso_disabled");
    const started = await ssoService.begin(callbackUrl(req));
    if (!started.ok) return fail(reply, started.failure.status, started.failure.message, started.failure.code);
    return reply.header("cache-control", "no-store").redirect(started.value.url);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>(
    "/api/auth/sso/callback",
    async (req, reply) => {
      if (!ssoService.enabled()) return fail(reply, 404, "没有配置 SSO 登录", "sso_disabled");
      const result = await ssoService.complete(req.query, callbackUrl(req), requestMeta(req));
      if (!result.ok) {
        return reply
          .header("cache-control", "no-store")
          .redirect(pageBase(req) + "/#/main/sso?error=" + encodeURIComponent(result.failure.code) + "&message=" + encodeURIComponent(result.failure.message));
      }
      setSessionCookie(reply, config, result.value.token);
      return reply
        .header("cache-control", "no-store")
        .redirect(pageBase(req) + "/#/main/sso?token=" + encodeURIComponent(result.value.token) +
          "&account=" + encodeURIComponent(result.value.user.account));
    }
  );
}
