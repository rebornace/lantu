import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { decodeHeader, fail, requestMeta } from "../../http";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";
import type { SpooledUpload } from "../../services/upload-spool";

/* Original files: list, record, upload (stream or JSON), download and delete. */

export function apiFileRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, apiFile, tokenActor } = shared;
  const { files } = ctx;
  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/files", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({
      files: (await files.listByProject(found.project.id)).map((row) => apiFile(row, found.project.id))
    });
  });

  app.get<{ Params: { id: string; fileId: string } }>("/api/v1/projects/:id/files/:fileId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const row = await files.inProject(found.project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ file: apiFile(row, found.project.id) });
  });

  /* A file comes in as the page sends it — the bytes as application/octet-stream with x-file-* headers — or as
     JSON: the bytes in base64, or a URL for the server to fetch itself (the webhook rule decides which
     addresses it may ask). The limit on what is stored is the server's upload limit, whichever way it comes. */
  app.post<{ Params: { id: string } }>(
    "/api/v1/projects/:id/files",
    { bodyLimit: Math.ceil(ctx.config.maxUploadBytes * 1.4) + 262144 },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      const actor = await tokenActor(found.token);
      const project = found.project;
      const answer = (stored: Awaited<ReturnType<typeof ctx.fileService.store>>) => {
        if (!stored.ok) return fail(reply, stored.failure.status, stored.failure.message, stored.failure.code);
        if (stored.value.duplicate) return reply.send({ file: apiFile(stored.value.file, project.id), duplicate: true });
        return reply.code(201).send({ file: apiFile(stored.value.file, project.id) });
      };
      const type = String(req.headers["content-type"] || "");
      if (!type.startsWith("application/json")) {
        const received = await ctx.fileService.receive(req);
        if (received === "gone") return reply.hijack();
        if (!received.ok) {
          if (received.failure.status === 413) reply.header("connection", "close");
          return fail(reply, received.failure.status, received.failure.message, received.failure.code);
        }
        return answer(await ctx.fileService.store({
          project,
          actor,
          spooled: received.value,
          name: decodeHeader(req.headers["x-file-name"]) || "未命名文件",
          kind: String(req.headers["x-file-kind"] || "unknown"),
          boards: Number.parseInt(String(req.headers["x-file-boards"] || "0"), 10) || 0,
          meta: decodeHeader(req.headers["x-file-meta"]),
          request: requestMeta(req)
        }));
      }
      const body = (req.body || {}) as Record<string, unknown>;
      let spooled: SpooledUpload;
      let name = String(body.name || "").trim().slice(0, 240);
      if (body.url !== undefined && body.url !== "") {
        const fetched = await ctx.fileService.fromUrl(String(body.url));
        if (!fetched.ok) return fail(reply, fetched.failure.status, fetched.failure.message, fetched.failure.code);
        spooled = fetched.value;
        if (!name) {
          try { name = decodeURIComponent(new URL(String(body.url)).pathname.split("/").pop() || ""); } catch (error) { name = ""; }
        }
      } else {
        const content = String(body.contentBase64 || "");
        if (!content) return fail(reply, 400, "文件是空的", "empty_file");
        /* Buffer.from silently drops what is not base64; check it really is first. */
        const normalized = content.replace(/\s+/g, "");
        if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
          return fail(reply, 400, "contentBase64 不是 base64", "bad_content");
        }
        const bytes = Buffer.from(normalized, "base64");
        if (!bytes.length) return fail(reply, 400, "文件是空的", "empty_file");
        const received = await ctx.fileService.receive({
          headers: { "content-length": bytes.length },
          body: Readable.from([bytes]),
          raw: req.raw
        });
        if (received === "gone") return reply.hijack();
        if (!received.ok) return fail(reply, received.failure.status, received.failure.message, received.failure.code);
        spooled = received.value;
      }
      return answer(await ctx.fileService.store({
        project,
        actor,
        spooled,
        name: name || "未命名文件",
        kind: typeof body.kind === "string" ? body.kind : "unknown",
        boards: Number(body.boards) || 0,
        meta: body.meta === undefined ? "" : JSON.stringify(body.meta).slice(0, 200000),
        request: requestMeta(req)
      }));
    }
  );

  /* The bytes. `as=base64` answers JSON with them in base64, for a client that cannot read a stream; a file
     over BASE64_MAX_BYTES is refused that way and has to be streamed. */
  app.get<{ Params: { id: string; fileId: string }; Querystring: { as?: string } }>("/api/v1/projects/:id/files/:fileId/content", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, true);
    if (!found) return;
    const row = await files.inProject(found.project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    if (req.query.as === "base64") {
      const content = await ctx.fileService.base64(row);
      if (!content.ok) return fail(reply, content.failure.status, content.failure.message, content.failure.code);
      return reply.header("cache-control", "no-store").send({ file: apiFile(row, found.project.id), contentBase64: content.value });
    }
    return ctx.fileService.send(reply, row, "no-store");
  });

  /* Remove a file from a project. Its bytes go only when no other file is made of them. */
  app.delete<{ Params: { id: string; fileId: string } }>("/api/v1/projects/:id/files/:fileId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const removed = await ctx.fileService.remove({
      project: found.project,
      actor: { id: found.token.user_id },
      fileId: decodeURIComponent(req.params.fileId),
      request: requestMeta(req)
    });
    if (!removed.ok) return fail(reply, removed.failure.status, removed.failure.message, removed.failure.code);
    return reply.send({ ok: true, ...removed.value });
  });
}
