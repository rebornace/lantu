import type { FastifyInstance } from "fastify";
import { bearerToken, fail, requestMeta } from "../http";
import type { Context } from "../context";

/* Share links: the owner's settings and the public visitor's view. The password gate, visit counting, expiry and
   the public payloads all live in the share service shared with the v1 API and MCP; these routes are the page's
   and the public viewer's HTTP shapes for them. */
export function shareRoutes(app: FastifyInstance, ctx: Context) {
  const { auth } = ctx;

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  async function actorOf(req: Parameters<typeof bearerToken>[0]) {
    const user = await caller(req);
    return user ? user.id : "";
  }

  function passwordFrom(req: Parameters<typeof bearerToken>[0]): string {
    const header = String(req.headers["x-share-password"] || "");
    if (header) return header;
    const query = (req.query as { password?: string } | undefined)?.password;
    return query ? String(query) : "";
  }

  function accessOf(req: Parameters<typeof bearerToken>[0]) {
    const meta = requestMeta(req);
    return { password: passwordFrom(req), ip: meta.ip, meta };
  }

  function sendFailure(reply: Parameters<typeof fail>[0], failure: {
    status: number; code: string; message: string; headers?: Record<string, string>;
  }) {
    for (const [name, value] of Object.entries(failure.headers || {})) reply.header(name, value);
    return fail(reply, failure.status, failure.message, failure.code);
  }

  /* The owner's view of the link and its settings. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/share", async (req, reply) => {
    const result = await ctx.shareService.settings(await actorOf(req), req.params.id);
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.send(result.value);
  });

  /* Creates the link, or changes its options when it already exists. */
  app.post<{ Params: { id: string } }>("/api/projects/:id/share", async (req, reply) => {
    const body = (req.body || {}) as {
      expiresInDays?: number | null;
      password?: string | null;
      allowDownload?: boolean;
      allowVersions?: boolean;
      watermark?: boolean;
    };
    const result = await ctx.shareService.save(await actorOf(req), req.params.id, body, requestMeta(req));
    if (!result.ok) return sendFailure(reply, result.failure);
    const { createdAt, ...share } = result.value.share;
    return reply.send(share);
  });

  app.get<{ Params: { token: string } }>("/api/share/:token", async (req, reply) => {
    const result = await ctx.shareService.viewLink(req.params.token, accessOf(req));
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.send(result.value);
  });

  /* One design's parsed artboards for the public viewer. The page itself has
     already been opened once, so this doesn't count as another visit. */
  app.get<{ Params: { token: string; designId: string } }>("/api/share/:token/designs/:designId", async (req, reply) => {
    const result = await ctx.shareService.design(req.params.token, req.params.designId, accessOf(req));
    if (!result.ok) return sendFailure(reply, result.failure);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* Historical versions are opt-in per link: old versions may contain content
     the owner removed from the current design. */
  app.get<{ Params: { token: string; designId: string } }>(
    "/api/share/:token/designs/:designId/versions",
    async (req, reply) => {
      const result = await ctx.shareService.versions(req.params.token, req.params.designId, accessOf(req));
      if (!result.ok) return sendFailure(reply, result.failure);
      return reply.header("cache-control", "no-store").send(result.value);
    }
  );

  app.get<{ Params: { token: string; designId: string; versionNo: string } }>(
    "/api/share/:token/designs/:designId/versions/:versionNo",
    async (req, reply) => {
      const result = await ctx.shareService.version(req.params.token, req.params.designId, req.params.versionNo, accessOf(req));
      if (!result.ok) return sendFailure(reply, result.failure);
      return reply.header("cache-control", "no-store").send(result.value);
    }
  );

  /* A visitor downloads an original file through the link, if downloads are on. */
  app.get<{ Params: { token: string; fileId: string } }>("/api/share/:token/files/:fileId", async (req, reply) => {
    const result = await ctx.shareService.file(req.params.token, req.params.fileId, accessOf(req));
    if (!result.ok) return sendFailure(reply, result.failure);
    if (result.value.redirect) {
      return reply.header("cache-control", "no-store").redirect(result.value.redirect);
    }
    return reply
      .header("content-type", result.value.contentType)
      .header("content-disposition", result.value.disposition)
      .header("cache-control", "private, max-age=60")
      .send(result.value.stream);
  });
}
