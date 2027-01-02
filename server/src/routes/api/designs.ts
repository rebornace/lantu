import path from "node:path";
import type { FastifyInstance } from "fastify";
import { bearerToken, fail, requestMeta } from "../../http";
import { now } from "../../db";
import { hasScope } from "../../services/access-tokens";
import { SliceError } from "../../services/slices";
import { BASE64_MAX_BYTES } from "../../services/files";
import type { Context } from "../../context";
import type { ProjectRow } from "../../types";
import type { ApiShared } from "./shared";

/* Designs, delivery payloads and packages, slices and versions. */

export function apiDesignRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, buildDelivery, buildDeliveryPackage, safeName, resolveToken, tokenAccess, auditTokenUse } = shared;
  const { auth, projects, designs, slices, events, storage, tokens } = ctx;
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/designs",
    { bodyLimit: ctx.config.maxDesignBytes },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      const result = await ctx.designService.importDesign({
        actorId: found.token.user_id,
        projectId: found.project.id,
        body: req.body,
        by: "API",
        source: "api",
        meta: requestMeta(req)
      });
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.code(201).send(result.value);
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/designs", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.designService.list(found.token.user_id, found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { id: string; designId: string }; Querystring: { maxTokens?: string; resources?: string; boardIndex?: string } }>("/api/v1/projects/:id/designs/:designId/context", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.agentContextService.designContext(found.project, req.params.designId, {
      maxTokens: req.query.maxTokens,
      resources: req.query.resources,
      boardIndex: req.query.boardIndex
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { id: string; designId: string }; Querystring: { from?: string; to?: string; limit?: string } }>("/api/v1/projects/:id/designs/:designId/changes", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.agentContextService.designChanges(found.project, req.params.designId, {
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{
    Params: { id: string; designId: string };
    Querystring: { boardIndex?: string; as?: string; x?: string; y?: string; w?: string; h?: string; layerIndex?: string; scale?: string; padding?: string };
  }>("/api/v1/projects/:id/designs/:designId/render", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const raw = req.query as Record<string, string | undefined>;
    const hasRegion = ["layerIndex", "x", "y", "w", "h"].some((key) => raw[key] !== undefined && raw[key] !== "");
    const result = hasRegion
      ? await ctx.visualCheckService.renderRegion(found.project, req.params.designId, {
          boardIndex: req.query.boardIndex,
          layerIndex: req.query.layerIndex,
          x: req.query.x,
          y: req.query.y,
          w: req.query.w,
          h: req.query.h,
          scale: req.query.scale,
          padding: req.query.padding
        })
      : await ctx.visualCheckService.renderBoard(found.project, req.params.designId, req.query.boardIndex);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const region = hasRegion && "crop" in result.value ? result.value as {
      bytes: Buffer;
      width: number;
      height: number;
      boardIndex: number;
      boardName: string;
      crop: { x: number; y: number; w: number; h: number; scale: number };
      source: { width: number; height: number };
      layer: { index: number; name: string; kind: string; x: number; y: number; w: number; h: number } | null;
    } : null;
    const contentParams = new URLSearchParams();
    contentParams.set("boardIndex", String(result.value.boardIndex));
    if (region) {
      for (const key of ["layerIndex", "x", "y", "w", "h", "scale", "padding"] as const) {
        if (raw[key] !== undefined && raw[key] !== "") contentParams.set(key, String(raw[key]));
      }
    }
    const contentPath = "/api/v1/projects/" + encodeURIComponent(found.project.id) + "/designs/" +
      encodeURIComponent(decodeURIComponent(req.params.designId)) + "/render?" + contentParams.toString();
    if (req.query.as === "base64") {
      if (result.value.bytes.length > BASE64_MAX_BYTES) {
        return fail(reply, 413, "渲染图片太大，不能作为 base64 返回，请直接下载", "too_large_for_base64");
      }
      return reply.header("cache-control", "no-store").send(Object.assign({
        mime: "image/png",
        boardIndex: result.value.boardIndex,
        boardName: result.value.boardName,
        width: result.value.width,
        height: result.value.height,
        contentPath,
        contentBase64: result.value.bytes.toString("base64")
      }, region ? { crop: region.crop, source: region.source, layer: region.layer } : {}));
    }
    return reply
      .header("content-type", "image/png")
      .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent((region && region.layer && region.layer.name) || result.value.boardName || "design") + ".png")
      .header("cache-control", "private, max-age=300")
      .send(result.value.bytes);
  });


  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.designService.load(found.token.user_id, found.project.id, req.params.designId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const result = await ctx.designService.remove({
      actorId: found.token.user_id,
      projectId: found.project.id,
      rawDesignId: req.params.designId,
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId/delivery", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const payload = await buildDelivery(found.project.id, found.project.name, found.project.team_id, decodeURIComponent(req.params.designId));
    if (!payload) return fail(reply, 404, "设计稿不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ delivery: payload.delivery });
  });

  app.get<{ Params: { id: string; designId: string }; Querystring: { files?: string; assets?: string } }>(
    "/api/v1/projects/:id/designs/:designId/package",
    async (req, reply) => {
      const wantsFiles = String(req.query.files || "") === "1";
      const wantsAssets = String(req.query.assets || "") === "1";
      const found = await projectFor(req, reply, req.params.id, wantsFiles);
      if (!found) return;
      if (wantsFiles && storage.driver !== "local") {
        return fail(reply, 400, "当前对象存储不支持服务端打包原始文件，请用 CLI + 下载 API", "unsupported_storage");
      }
      const pkg = await buildDeliveryPackage(found.project, decodeURIComponent(req.params.designId), wantsFiles, wantsAssets);
      if (!pkg) return fail(reply, 404, "设计稿不存在", "not_found");
      return reply
        .header("content-type", "application/zip")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(pkg.fileName))
        .header("cache-control", "no-store")
        .send(pkg.zip);
    }
  );

  /* The same ZIP for the signed-in web UI. The project token route stays the
     CLI/CI path; this one accepts the normal session so people can export
     without creating a token first. */
  app.get<{ Params: { id: string; designId: string }; Querystring: { files?: string; assets?: string } }>(
    "/api/projects/:id/designs/:designId/package",
    async (req, reply) => {
      const user = await auth.userFromToken(bearerToken(req));
      if (!user) return fail(reply, 401, "需要登录后才能导出交付包", "unauthorized");
      const access = await projects.access(user.id, req.params.id);
      if (!access) return fail(reply, 404, "项目不存在或没有权限", "not_found");
      const teamAdmin = access.teamRole === "owner" || access.teamRole === "admin";
      if (!(teamAdmin || access.projectRole || access.creator === user.id)) {
        return fail(reply, 403, "没有这个项目的权限", "forbidden");
      }
      const wantsFiles = String(req.query.files || "") === "1";
      const wantsAssets = String(req.query.assets || "") === "1";
      if (wantsFiles && storage.driver !== "local") {
        return fail(reply, 400, "当前对象存储不支持服务端打包原始文件，请用 CLI + 下载 API", "unsupported_storage");
      }
      const pkg = await buildDeliveryPackage(access as ProjectRow, decodeURIComponent(req.params.designId), wantsFiles, wantsAssets);
      if (!pkg) return fail(reply, 404, "设计稿不存在", "not_found");
      return reply
        .header("content-type", "application/zip")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(pkg.fileName))
        .header("cache-control", "no-store")
        .send(pkg.zip);
    }
  );

  async function jobFor(req: Parameters<typeof bearerToken>[0], reply: Parameters<typeof fail>[0], jobId: string, download = false) {
    const token = await resolveToken(req);
    if (!token) {
      fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      return null;
    }
    const job = slices.get(jobId);
    const projectId = job ? slices.jobProject(jobId) : "";
    if (!job || !projectId || (token.project_id && token.project_id !== projectId)) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    const project = await projects.byId(projectId);
    if (!project || project.deleted_at) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    const access = await tokenAccess(token, project);
    if (!access || !access.read || !hasScope(token, "read")) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    if (download && !hasScope(token, "download")) {
      fail(reply, 403, "这个 Token 没有下载权限", "forbidden");
      return null;
    }
    await tokens.touch(token.id, now());
    await auditTokenUse(req, token, project);
    return { job, token, project };
  }

  app.post<{ Params: { id: string; designId: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/designs/:designId/slices",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const body = (req.body || {}) as Record<string, unknown>;
      const rawMode = String(body.mode || "auto");
      const mode = rawMode === "manual" ? "manual" : rawMode === "board" ? "board" : rawMode === "marked" ? "marked" : "auto";
      const rawRender = String(body.renderMode || "auto");
      const renderMode = rawRender === "full" ? "full" : rawRender === "plate" ? "plate" : "auto";
      const rawBoard = body.boardIndex == null ? 0 : Number(body.boardIndex);
      if (!Number.isInteger(rawBoard) || rawBoard < 0) {
        return fail(reply, 400, "boardIndex 必须是非负整数", "bad_board");
      }
      try {
        const result = await slices.create({
          projectId: found.project.id,
          projectName: found.project.name,
          designId: decodeURIComponent(req.params.designId),
          boardIndex: rawBoard,
          mode,
          renderMode,
          boxes: Array.isArray(body.boxes) ? (body.boxes as never[]) : null,
          scales: Array.isArray(body.scales) ? (body.scales as number[]) : [1, 2],
          format: "png"
        });
        if (result.cached) return reply.header("cache-control", "no-store").send(result.job);
        return reply
          .code(202)
          .header("cache-control", "no-store")
          .header("location", "/api/v1/slice-jobs/" + encodeURIComponent(result.job.jobId))
          .send(result.job);
      } catch (error) {
        if (error instanceof SliceError) return fail(reply, error.status, error.message, error.code);
        throw error;
      }
    }
  );

  app.get<{ Params: { jobId: string } }>("/api/v1/slice-jobs/:jobId", async (req, reply) => {
    const found = await jobFor(req, reply, req.params.jobId);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ job: found.job });
  });

  app.get<{ Params: { jobId: string }; Querystring: { as?: string } }>("/api/v1/slice-jobs/:jobId/download", async (req, reply) => {
    const found = await jobFor(req, reply, req.params.jobId, true);
    if (!found) return;
    if (found.job.status !== "done") {
      return fail(reply, 409, found.job.status === "failed" ? "切图失败：" + found.job.error : "切图还没有完成", "not_ready");
    }
    const zip = await slices.archive(found.job.jobId);
    if (!zip) return fail(reply, 409, "切图文件已过期，请重新创建任务", "expired");
    const name = safeName(found.job.manifest && found.job.manifest.designName || "design") + "-slices.zip";
    if (req.query.as === "base64") {
      if (zip.length > BASE64_MAX_BYTES) {
        return fail(reply, 413, "切图压缩包太大，不能作为 base64 返回，请直接下载", "too_large_for_base64");
      }
      return reply.header("cache-control", "no-store").send({
        jobId: found.job.jobId,
        fileName: name,
        contentPath: "/api/v1/slice-jobs/" + encodeURIComponent(found.job.jobId) + "/download",
        contentBase64: zip.toString("base64")
      });
    }
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(name))
      .header("cache-control", "no-store")
      .send(zip);
  });

  app.get<{ Params: { jobId: string; sliceId: string }; Querystring: { scale?: string; as?: string } }>(
    "/api/v1/slice-jobs/:jobId/slices/:sliceId",
    async (req, reply) => {
      const found = await jobFor(req, reply, req.params.jobId, true);
      if (!found) return;
      if (found.job.status !== "done") {
        return fail(reply, 409, "切图还没有完成", "not_ready");
      }
      const scale = Number(req.query.scale == null ? 1 : req.query.scale);
      if (!Number.isFinite(scale) || scale <= 0) return fail(reply, 400, "scale 无效", "bad_scale");
      const slice = await slices.readSlice(found.job.jobId, decodeURIComponent(req.params.sliceId), scale);
      if (!slice) return fail(reply, 404, "切图不存在或已过期", "not_found");
      if (req.query.as === "base64") {
        if (slice.bytes.length > BASE64_MAX_BYTES) {
          return fail(reply, 413, "切图文件太大，不能作为 base64 返回，请直接下载", "too_large_for_base64");
        }
        return reply.header("cache-control", "no-store").send({
          jobId: found.job.jobId,
          sliceId: decodeURIComponent(req.params.sliceId),
          scale,
          mime: "image/png",
          contentPath: "/api/v1/slice-jobs/" + encodeURIComponent(found.job.jobId) + "/slices/" + encodeURIComponent(decodeURIComponent(req.params.sliceId)) + "?scale=" + scale,
          contentBase64: slice.bytes.toString("base64")
        });
      }
      return reply
        .header("content-type", "image/png")
        .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent(path.basename(slice.entry.path)))
        .header("cache-control", "private, max-age=3600")
        .send(slice.bytes);
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/slice-cache", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ cache: await slices.stats(found.project.id) });
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId/versions", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.designService.versions(found.token.user_id, found.project.id, req.params.designId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { id: string; designId: string; versionNo: string } }>("/api/v1/projects/:id/designs/:designId/versions/:versionNo", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.designService.version(found.token.user_id, found.project.id, req.params.designId, req.params.versionNo);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string; designId: string; versionNo: string } }>("/api/v1/projects/:id/designs/:designId/versions/:versionNo/restore", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const result = await ctx.designService.restore({
      actorId: found.token.user_id,
      projectId: found.project.id,
      rawDesignId: req.params.designId,
      rawVersionNo: req.params.versionNo,
      by: "API",
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });
}
