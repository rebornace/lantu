import type { FastifyInstance } from "fastify";
import { now, uid } from "../db";
import { bearerToken, decodeHeader, fail, publicComment, publicEvent, publicFile, publicProject, requestMeta } from "../http";
import type { Context } from "../context";
import type { ProjectRow } from "../types";
import { parseProjectCanvas } from "../services/projects";
import { VISUAL_MAX_IMAGE_BYTES } from "../services/visual-check";
import { formatDesignTokens } from "../services/token-formats";
import { sendDesignQa, type DesignQaQuery } from "./design-qa";

export function projectRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, config, projects, components, files, comments, shares, events, slices, renderer, teams } = ctx;
  async function currentUser(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  /* Who may change a project's members: team owners/admins, the project's
     manager, and the person who created it. */
  async function canManageProject(userId: string, project: ProjectRow) {
    if (project.creator === userId) return true;
    const teamRole = await ctx.teams.memberRole(project.team_id, userId);
    if (teamRole && (teamRole.role === "owner" || teamRole.role === "admin")) return true;
    const mine = await projects.projectMemberRole(project.id, userId);
    return Boolean(mine && mine.role === "manager");
  }

  type ProjectLevel = "read" | "write" | "manage";

  /* Resolves a project together with what this person may do in it. Team
     owners/admins can do everything; everyone else follows their project role
     (manager / editor / viewer); the creator is always a manager. */
  async function projectFor(userId: string, projectId: string, level: ProjectLevel) {
    const row = await projects.access(userId, projectId);
    if (!row) return { status: 404 as const };
    const teamAdmin = row.teamRole === "owner" || row.teamRole === "admin";
    const role = row.projectRole || "";
    const creator = row.creator === userId;
    const allowed = level === "read"
      ? teamAdmin || Boolean(role) || creator
      : level === "write"
        ? teamAdmin || role === "manager" || role === "editor" || creator
        : teamAdmin || role === "manager" || creator;
    if (!allowed) return { status: 403 as const };
    return { project: row as ProjectRow };
  }

  function projectFailure(reply: Parameters<typeof fail>[0], status: number) {
    return status === 403
      ? fail(reply, 403, "没有这个项目的权限", "forbidden")
      : fail(reply, 404, "项目不存在或没有权限", "not_found");
  }

  app.get("/api/projects", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const rows = await projects.listForUser(user.id);
    const starred = new Set(await projects.starredIds(user.id));
    const list = [];
    for (const row of rows) list.push(publicProject(row, user.id, await projects.fileStats(row.id), starred.has(row.id)));
    return reply.send({ projects: list });
  });

  /* Team resources: real colours, fonts, radii and shadows from every design
     the current person may open. Tokens are collected on demand, never guessed. */
  app.get<{ Querystring: { teamId?: string } }>("/api/resources", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    return reply.send(await ctx.resourceService.forUser(user.id, String(req.query.teamId || "").trim()));
  });

  /* Component library and code maps: the library, real previews, personal ignore, team curation, groups and the
     component-to-code maps all run through the component service shared with the v1 API and MCP. */
  function componentFailure(reply: Parameters<typeof fail>[0], result: { failure: { status: number; code: string; message: string } }) {
    return fail(reply, result.failure.status, result.failure.message, result.failure.code);
  }

  app.get<{ Querystring: { teamId?: string } }>("/api/components", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.componentService.list(user ? user.id : "", String(req.query.teamId || "").trim());
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  app.get<{ Querystring: { teamId?: string; projectId?: string; designId?: string } }>("/api/components/usage", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const result = await ctx.componentService.usage(user.id, String(req.query.teamId || "").trim(), {
      projectId: req.query.projectId,
      designId: req.query.designId
    });
    if (!result.ok) return componentFailure(reply, result);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* Real pixel preview for one candidate: render the representative board and
     crop the candidate's box. The UI keeps the SVG structure sketch as a
     fallback when this endpoint is unavailable or fails. */
  app.get<{ Params: { key: string }; Querystring: { teamId?: string; v?: string } }>("/api/components/preview/:key", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.componentService.preview(user ? user.id : "", String(req.params.key || ""), String(req.query.teamId || "").trim());
    if (!result.ok) return componentFailure(reply, result);
    return reply
      .header("content-type", "image/png")
      .header("cache-control", "private, max-age=3600")
      .send(result.value.bytes);
  });

  app.post<{ Body: { key?: string; ignored?: boolean } }>("/api/components/feedback", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { key?: string; ignored?: boolean };
    const result = await ctx.componentService.feedback(user ? user.id : "", body.key, body.ignored);
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  app.post<{ Body: { key?: string; confirmed?: boolean; teamId?: string } }>("/api/components/confirm", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { key?: string; confirmed?: boolean; teamId?: string };
    const result = await ctx.componentService.confirm(user ? user.id : "", body.key, body.confirmed, body.teamId);
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  /* Manual grouping is a presentation decision only: the mined candidates keep
     their keys and structure, and the group stores which keys to show together. */
  app.post<{ Body: { keys?: unknown; name?: unknown; teamId?: string } }>("/api/components/groups", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { keys?: unknown; name?: unknown; teamId?: string };
    const result = await ctx.componentService.createGroup(user ? user.id : "", body.keys, body.name, body.teamId);
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  /* Persist the current same-name + same-size suggestions as team groups.
     Candidates already in a group are left alone, so manual decisions win. */
  app.post<{ Body: { confidence?: string; teamId?: string } }>("/api/components/groups/suggested", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { confidence?: string; teamId?: string };
    const result = await ctx.componentService.suggestGroups(user ? user.id : "", body.confidence, body.teamId);
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  app.get<{ Querystring: { teamId?: string } }>("/api/components/code-maps", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.componentService.listCodeMaps(user ? user.id : "", String(req.query.teamId || "").trim());
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  /* One ZIP with every mapped component's Code Connect files plus the raw map
     list. The design sketched a client-side zip; the server already has buildZip,
     so the browser only downloads the blob (requestBlob). */
  app.get<{ Querystring: { teamId?: string } }>("/api/components/code-maps/export", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.componentService.exportCodeMaps(user ? user.id : "", String(req.query.teamId || "").trim());
    if (!result.ok) return componentFailure(reply, result);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.value.fileName))
      .send(result.value.zip);
  });

  app.put<{ Params: { structureHash: string }; Body: { map?: unknown; codeConnect?: unknown; teamId?: string } }>(
    "/api/components/code-maps/:structureHash",
    async (req, reply) => {
      const user = await currentUser(req);
      const body = (req.body || {}) as { map?: unknown; codeConnect?: unknown; teamId?: string };
      const result = await ctx.componentService.saveCodeMap(user ? user.id : "", String(req.params.structureHash || ""), {
        map: body.map,
        codeConnect: body.codeConnect,
        teamId: body.teamId
      });
      if (!result.ok) return componentFailure(reply, result);
      return reply.send(result.value);
    }
  );

  app.delete<{ Params: { structureHash: string }; Querystring: { teamId?: string } }>(
    "/api/components/code-maps/:structureHash",
    async (req, reply) => {
      const user = await currentUser(req);
      const result = await ctx.componentService.deleteCodeMap(user ? user.id : "", String(req.params.structureHash || ""), String(req.query.teamId || "").trim());
      if (!result.ok) return componentFailure(reply, result);
      return reply.send(result.value);
    }
  );

  app.post<{ Body: { files?: unknown } }>("/api/components/code-maps/import", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { files?: unknown };
    const result = await ctx.componentService.importCodeConnect(user ? user.id : "", body.files);
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  app.delete<{ Params: { key: string }; Querystring: { teamId?: string } }>("/api/components/groups/:key", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.componentService.deleteGroup(user ? user.id : "", String(req.params.key || ""), String(req.query.teamId || "").trim());
    if (!result.ok) return componentFailure(reply, result);
    return reply.send(result.value);
  });

  /* Across every project this person can open: projects by name, designs by name, board, layer, text and colour. */
  app.get<{ Querystring: { q?: string; teamId?: string; limit?: string; offset?: string; projectLimit?: string; projectOffset?: string; starred?: string } }>("/api/search", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    return reply.send(await ctx.searchService.forUser({
      user: user.id,
      q: String(req.query.q || ""),
      teamId: String(req.query.teamId || ""),
      starred: String(req.query.starred || "") === "1",
      paging: req.query
    }));
  });

  app.post("/api/projects", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as Record<string, unknown>;
    let canvasJson: string | undefined;
    try {
      if (body.canvas !== undefined) canvasJson = parseProjectCanvas(body.canvas);
    } catch (error) {
      return fail(reply, 400, (error as Error).message, "bad_canvas");
    }
    if (body.id) {
      const existing = await projects.byId(String(body.id));
      if (existing) {
        const found = await projectFor(user.id, String(body.id), "manage");
        if (found.status) return projectFailure(reply, found.status);
      }
    }
    if (body.teamId && !(await ctx.teams.memberRole(String(body.teamId), user.id))) {
      return fail(reply, 403, "不能在其他团队创建项目", "forbidden");
    }
    const result = await ctx.projectService.ensure({
      actor: user.id,
      id: body.id ? String(body.id) : undefined,
      name: body.name ? String(body.name) : undefined,
      type: body.type ? String(body.type) : undefined,
      folder: body.folder ? String(body.folder) : undefined,
      cover: body.cover ? String(body.cover) : undefined,
      category: body.category ? String(body.category) : undefined,
      teamId: body.teamId ? String(body.teamId) : undefined,
      canvasJson
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const project = result.value;
    return reply.code(201).send({ project: publicProject(project, user.id, await projects.fileStats(project.id), false) });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/copy", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const body = (req.body || {}) as { name?: string; includeFiles?: boolean; includeMembers?: boolean };
    const copied = await ctx.projectService.copy({
      actor: user,
      source: found.project,
      name: body.name,
      includeFiles: body.includeFiles,
      includeMembers: body.includeMembers,
      meta: requestMeta(req)
    });
    return reply.code(201).send({
      project: publicProject(copied.project, user.id, await projects.fileStats(copied.project.id), false),
      copied: copied.copied
    });
  });

  app.patch<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const result = await ctx.projectService.change({ project, patch: (req.body || {}) as Record<string, unknown> });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send({
      project: publicProject(result.value, user.id, await projects.fileStats(project.id), await projects.isStarred(project.id, user.id))
    });
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    return reply.send({
      project: publicProject(project, user.id, await projects.fileStats(project.id), await projects.isStarred(project.id, user.id))
    });
  });

  /* Personal favourites: only the current person's list changes. */
  app.put<{ Params: { id: string } }>("/api/projects/:id/star", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    await projects.star(found.project.id, user.id, now());
    return reply.send({ starred: true });
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id/star", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    await projects.unstar(found.project.id, user.id);
    return reply.send({ starred: false });
  });

  /* Project-level members and roles. Team membership still grants access; these
     roles describe what each person may do inside this one project. The rules
     and audit trail live in the project member service shared with the API and MCP. */
  function memberFailure(reply: Parameters<typeof fail>[0], result: { failure: { status: number; code: string; message: string } }) {
    return fail(reply, result.failure.status, result.failure.message, result.failure.code);
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.projectMemberService.list(user ? user.id : "", req.params.id);
    if (!result.ok) return memberFailure(reply, result);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { userId?: string; account?: string; role?: string };
    const result = await ctx.projectMemberService.add(user ? user.id : "", req.params.id, body, requestMeta(req));
    if (!result.ok) return memberFailure(reply, result);
    return reply.code(201).send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members/batch", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { userIds?: string[]; role?: string };
    const result = await ctx.projectMemberService.batchAdd(user ? user.id : "", req.params.id, body, requestMeta(req));
    if (!result.ok) return memberFailure(reply, result);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members/remove", async (req, reply) => {
    const user = await currentUser(req);
    const body = (req.body || {}) as { userIds?: string[] };
    const result = await ctx.projectMemberService.batchRemove(user ? user.id : "", req.params.id, body, requestMeta(req));
    if (!result.ok) return memberFailure(reply, result);
    return reply.send(result.value);
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const user = await currentUser(req);
    const role = ((req.body || {}) as { role?: string }).role;
    const result = await ctx.projectMemberService.changeRole(user ? user.id : "", req.params.id, req.params.userId, role, requestMeta(req));
    if (!result.ok) return memberFailure(reply, result);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.projectMemberService.remove(user ? user.id : "", req.params.id, req.params.userId, requestMeta(req));
    if (!result.ok) return memberFailure(reply, result);
    return reply.send(result.value);
  });

  app.put<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const body = (req.body || {}) as Record<string, string>;
    await projects.update(project.id, {
      name: String(body.name || project.name),
      type: String(body.type || project.type),
      folder: String(body.folder || project.folder),
      cover: String(body.cover || project.cover),
      updated_at: now()
    });
    const fresh = (await projects.byId(project.id)) as ProjectRow;
    return reply.send({
      project: publicProject(fresh, user.id, await projects.fileStats(project.id), await projects.isStarred(project.id, user.id))
    });
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    await ctx.projectService.remove({ actor: user.id, project: found.project, meta: requestMeta(req) });
    return reply.send({ ok: true });
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/files", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    return reply.send({ files: await ctx.fileService.list(found.project.id) });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/files", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const received = await ctx.fileService.receive(req);
    if (received === "gone") return reply.hijack();
    if (!received.ok) {
      /* what is still coming is not read; the connection closes after this answer */
      if (received.failure.status === 413) reply.header("connection", "close");
      return fail(reply, received.failure.status, received.failure.message, received.failure.code);
    }
    const stored = await ctx.fileService.store({
      project: found.project,
      actor: user,
      spooled: received.value,
      name: decodeHeader(req.headers["x-file-name"]) || "未命名文件",
      kind: String(req.headers["x-file-kind"] || "unknown"),
      boards: Number.parseInt(String(req.headers["x-file-boards"] || "0"), 10) || 0,
      meta: decodeHeader(req.headers["x-file-meta"]),
      request: requestMeta(req)
    });
    if (!stored.ok) {
      if (stored.failure.status === 413) reply.header("connection", "close");
      return fail(reply, stored.failure.status, stored.failure.message, stored.failure.code);
    }
    if (stored.value.duplicate) return reply.send({ file: publicFile(stored.value.file), duplicate: true });
    return reply.code(201).send({ file: publicFile(stored.value.file) });
  });

  app.get<{ Params: { id: string; fileId: string } }>("/api/projects/:id/files/:fileId/content", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const row = await files.inProject(found.project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    return ctx.fileService.send(reply, row, "private, max-age=60");
  });

  /* Any file in a project of a team the user belongs to. */
  app.get<{ Params: { id: string } }>("/api/files/:id/content", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const row = await files.readableBy(decodeURIComponent(req.params.id), user.id);
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    await events.record(user.id, "file.downloaded", { id: row.id, name: row.name, size: row.size }, now(), row.project_id, requestMeta(req));
    return ctx.fileService.send(reply, row, "private, max-age=60");
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/comments", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const rows = await comments.listByProject(project.id);
    return reply.send({
      comments: rows.map((row) => ({
        ...publicComment(row),
        userName: (row as typeof row & { user_name?: string | null }).user_name || ""
      }))
    });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/comments", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.commentService.create({
      project: found.project,
      actor: user,
      body: String(body.body || ""),
      fileId: body.fileId ? String(body.fileId) : null,
      designId: body.designId ? String(body.designId) : null,
      boardIndex: Number(body.boardIndex) || 0,
      x: Number(body.x) || 0,
      y: Number(body.y) || 0,
      parentId: body.parentId ? String(body.parentId) : null,
      mentions: Array.isArray(body.mentions) ? (body.mentions as unknown[]) : [],
      reviewerId: body.reviewerId ? String(body.reviewerId) : null,
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const { comment, userName, reviewerName } = result.value;
    return reply.code(201).send({ comment: { ...comment, userName, reviewerName } });
  });

  /* Edit the body, resolve/reopen/approve a thread, or assign a reviewer.
     Editing someone else's words is not allowed; approval is limited to the
     assigned reviewer or a project manager. */
  app.patch<{ Params: { id: string; commentId: string } }>("/api/projects/:id/comments/:commentId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.commentService.change({
      project: found.project,
      actor: user,
      commentId: req.params.commentId,
      change: {
        ...(body.body !== undefined ? { body: String(body.body) } : {}),
        ...(body.status !== undefined ? { status: String(body.status || "") } : {}),
        ...(body.resolved !== undefined ? { resolved: Boolean(body.resolved) } : {}),
        ...(body.reviewerId !== undefined ? { reviewerId: body.reviewerId ? String(body.reviewerId) : null } : {})
      },
      canManage: await canManageProject(user.id, found.project),
      meta: requestMeta(req)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const { comment, userName, reviewerName } = result.value;
    return reply.send({ comment: { ...comment, userName, reviewerName } });
  });

  /* Project audit: who opened/downloaded/shared/edited, for managers only. */
  app.get<{
    Params: { id: string };
    Querystring: { actor?: string; kind?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>(
    "/api/projects/:id/audit",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "read");
      if (found.status) return projectFailure(reply, found.status);
      const project = found.project;
      if (!(await canManageProject(user.id, project))) {
        return fail(reply, 403, "只有项目管理员可以查看访问审计", "forbidden");
      }
      const filters = {
        actor: req.query.actor ? String(req.query.actor) : "",
        kind: req.query.kind ? String(req.query.kind) : "",
        from: req.query.from ? String(req.query.from) : "",
        to: req.query.to ? String(req.query.to) : ""
      };
      const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const rows = await events.listProject(project.id, { ...filters, limit, offset });
      const total = await events.countProject(project.id, filters);
      return reply.send({
        events: rows.map(publicEvent),
        actors: await projects.projectMembers(project.id),
        total,
        limit,
        offset,
        hasMore: offset + rows.length < total
      });
    }
  );

  /* Project API tokens: the page, the v1 API and MCP share the issuing, scope and revocation rules. */
  function projectTokenFailure(reply: Parameters<typeof fail>[0], failure: { status: number; code: string; message: string }) {
    return fail(reply, failure.status, failure.message, failure.code);
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/tokens", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以管理 API Token", "forbidden");
    }
    const result = await ctx.projectTokenService.list(project.id);
    if (!result.ok) return projectTokenFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/tokens", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以创建 API Token", "forbidden");
    }
    const result = await ctx.projectTokenService.createFromPage({
      actorId: user.id,
      projectId: project.id,
      body: (req.body || {}) as Record<string, unknown>,
      meta: requestMeta(req)
    });
    if (!result.ok) return projectTokenFailure(reply, result.failure);
    return reply.code(201).send(result.value);
  });

  app.delete<{ Params: { id: string; tokenId: string } }>("/api/projects/:id/tokens/:tokenId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以撤销 API Token", "forbidden");
    }
    const result = await ctx.projectTokenService.revoke({
      actorId: user.id,
      projectId: project.id,
      tokenId: req.params.tokenId,
      meta: requestMeta(req)
    });
    if (!result.ok) return projectTokenFailure(reply, result.failure);
    return reply.send(result.value);
  });

  /* Project webhooks: the page's manager rules stay here; the operations and their audit live in the service. */
  function webhookFailure(reply: Parameters<typeof fail>[0], failure: { status: number; code: string; message: string }) {
    return fail(reply, failure.status, failure.message, failure.code);
  }

  async function webhookProject(req: Parameters<typeof bearerToken>[0], reply: Parameters<typeof fail>[0], denied: string) {
    const user = await currentUser(req);
    if (!user) {
      fail(reply, 401, "需要先登录", "unauthorized");
      return null;
    }
    const found = await projectFor(user.id, (req.params as { id: string }).id, "read");
    if (found.status) {
      projectFailure(reply, found.status);
      return null;
    }
    if (!(await canManageProject(user.id, found.project))) {
      fail(reply, 403, denied, "forbidden");
      return null;
    }
    return { user, project: found.project };
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以查看 Webhook");
    if (!found) return;
    const result = await ctx.projectWebhookService.get(found.project.id);
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.put<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以修改 Webhook");
    if (!found) return;
    const result = await ctx.projectWebhookService.save(
      found.user.id,
      found.project,
      (req.body || {}) as Record<string, unknown>,
      requestMeta(req)
    );
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以删除 Webhook");
    if (!found) return;
    const result = await ctx.projectWebhookService.remove(found.user.id, found.project.id, requestMeta(req));
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; event?: string; ok?: string } }>("/api/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以查看投递记录");
    if (!found) return;
    const result = await ctx.projectWebhookService.deliveries(found.project.id, req.query);
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以清空投递记录");
    if (!found) return;
    const result = await ctx.projectWebhookService.clear(found.user.id, found.project.id, requestMeta(req));
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string; deliveryId: string } }>("/api/projects/:id/webhook/deliveries/:deliveryId/resend", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以重发 Webhook");
    if (!found) return;
    const result = await ctx.projectWebhookService.resend(found.user.id, found.project, req.params.deliveryId, requestMeta(req));
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/webhook/test", async (req, reply) => {
    const found = await webhookProject(req, reply, "只有项目管理员可以测试 Webhook");
    if (!found) return;
    const result = await ctx.projectWebhookService.test(found.user.id, found.project, requestMeta(req));
    if (!result.ok) return webhookFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/visit", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    await events.record(user.id, "project.view", { project: project.id }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true });
  });

  /* Parsed designs: one service for the page, the v1 API, the plugins and MCP. */
  function designFailure(reply: Parameters<typeof fail>[0], failure: { status: number; code: string; message: string }) {
    return fail(reply, failure.status, failure.message, failure.code);
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/designs", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.designService.list(user ? user.id : "", req.params.id);
    if (!result.ok) return designFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.designService.load(user ? user.id : "", req.params.id, req.params.designId);
    if (!result.ok) return designFailure(reply, result.failure);
    return reply.send(result.value.design);
  });

  app.put<{ Params: { id: string; designId: string } }>(
    "/api/projects/:id/designs/:designId",
    { bodyLimit: config.maxDesignBytes },
    async (req, reply) => {
      const user = await currentUser(req);
      const result = await ctx.designService.saveWeb({
        actorId: user ? user.id : "",
        projectId: req.params.id,
        rawDesignId: decodeURIComponent(req.params.designId),
        body: req.body,
        by: user ? user.name : "",
        meta: requestMeta(req)
      });
      if (!result.ok) return designFailure(reply, result.failure);
      return reply.send(result.value);
    }
  );

  app.delete<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.designService.remove({
      actorId: user ? user.id : "",
      projectId: req.params.id,
      rawDesignId: req.params.designId,
      meta: requestMeta(req)
    });
    if (!result.ok) return designFailure(reply, result.failure);
    return reply.send(result.value);
  });

  /* Version history: every replaced copy of a design is kept, and an earlier one
     can be put back (the copy it replaces is archived too, so nothing is lost). */
  app.get<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId/versions", async (req, reply) => {
    const user = await currentUser(req);
    const result = await ctx.designService.versions(user ? user.id : "", req.params.id, req.params.designId);
    if (!result.ok) return designFailure(reply, result.failure);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string; designId: string; versionNo: string } }>(
    "/api/projects/:id/designs/:designId/versions/:versionNo",
    async (req, reply) => {
      const user = await currentUser(req);
      const result = await ctx.designService.version(user ? user.id : "", req.params.id, req.params.designId, req.params.versionNo);
      if (!result.ok) return designFailure(reply, result.failure);
      return reply.send(result.value.design);
    }
  );

  app.post<{ Params: { id: string; designId: string; versionNo: string } }>(
    "/api/projects/:id/designs/:designId/versions/:versionNo/restore",
    async (req, reply) => {
      const user = await currentUser(req);
      const result = await ctx.designService.restore({
        actorId: user ? user.id : "",
        projectId: req.params.id,
        rawDesignId: req.params.designId,
        rawVersionNo: req.params.versionNo,
        by: user ? user.name : "",
        meta: requestMeta(req)
      });
      if (!result.ok) return designFailure(reply, result.failure);
      return reply.send(result.value);
    }
  );

  /* Implementation verification in the page: the same service as the v1 API, authorized by the signed-in person
     instead of API token scopes. Viewers can read history and images; submitting a check needs write access. */
  function verificationFailure(reply: Parameters<typeof fail>[0], failure: { status: number; code: string; message: string }) {
    return fail(reply, failure.status, failure.message, failure.code);
  }

  app.post<{ Params: { id: string; designId: string }; Body: Record<string, unknown> }>(
    "/api/projects/:id/designs/:designId/verifications",
    { bodyLimit: Math.ceil(VISUAL_MAX_IMAGE_BYTES * 1.4) + 262144 },
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "write");
      if (!found.project) return projectFailure(reply, found.status);
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await ctx.verificationService.verify(found.project, req.params.designId, body, { id: user.id, name: user.name }, "web");
      if (!result.ok) return verificationFailure(reply, result.failure);
      return reply.header("cache-control", "no-store").send({ check: result.value });
    }
  );

  app.get<{ Params: { id: string; designId: string }; Querystring: { boardIndex?: string; limit?: string; offset?: string } }>(
    "/api/projects/:id/designs/:designId/verifications",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "read");
      if (!found.project) return projectFailure(reply, found.status);
      const boardIndex = req.query.boardIndex === undefined || req.query.boardIndex === "" ? undefined : Number(req.query.boardIndex);
      if (boardIndex !== undefined && (!Number.isInteger(boardIndex) || boardIndex < 0)) {
        return fail(reply, 400, "boardIndex 必须是非负整数", "bad_board");
      }
      const result = await ctx.verificationService.list(found.project.id, {
        designId: decodeURIComponent(req.params.designId),
        boardIndex,
        limit: req.query.limit,
        offset: req.query.offset
      });
      if (!result.ok) return verificationFailure(reply, result.failure);
      return reply.header("cache-control", "no-store").send(result.value);
    }
  );

  app.get<{ Params: { id: string; verificationId: string } }>("/api/projects/:id/verifications/:verificationId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (!found.project) return projectFailure(reply, found.status);
    const result = await ctx.verificationService.get(found.project.id, decodeURIComponent(req.params.verificationId));
    if (!result.ok) return verificationFailure(reply, result.failure);
    return reply.header("cache-control", "no-store").send({ verification: result.value });
  });

  /* Project token aliases from the page: same validation and storage as the v1 API. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/design-tokens/aliases", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (!found.project) return projectFailure(reply, found.status);
    const resources = await ctx.resourceService.forUser(user.id, "", found.project.id);
    const result = await ctx.tokenAliasService.describe(found.project.id, resources.tokens);
    if (!result.ok) return verificationFailure(reply, result.failure);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/projects/:id/design-tokens/aliases", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (!found.project) return projectFailure(reply, found.status);
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.tokenAliasService.update(found.project.id, body.aliases, user.id, requestMeta(req));
    if (!result.ok) return verificationFailure(reply, result.failure);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* The page's token export uses the same service as the v1 API, with project aliases and prefix. */
  app.get<{ Params: { id: string }; Querystring: { format?: string; prefix?: string; download?: string } }>("/api/projects/:id/design-tokens/export", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (!found.project) return projectFailure(reply, found.status);
    const resources = await ctx.resourceService.forUser(user.id, "", found.project.id);
    const aliases = await ctx.tokenAliasService.mapForProject(found.project.id);
    const result = formatDesignTokens(resources.tokens, req.query.format || "dtcg", resources.projects, resources.generatedAt, {
      aliases,
      prefix: req.query.prefix
    });
    if (!result.ok) return verificationFailure(reply, result.failure);
    if (String(req.query.download || "") === "1") {
      return reply
        .header("content-type", result.value.mime + "; charset=utf-8")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.value.fileName))
        .header("cache-control", "no-store")
        .send(result.value.content);
    }
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* Rule-based design QA from the page: same service and response format as the v1 API. */
  app.get<{ Params: { id: string; designId: string }; Querystring: DesignQaQuery }>(
    "/api/projects/:id/designs/:designId/qa",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "read");
      if (!found.project) return projectFailure(reply, found.status);
      return sendDesignQa(ctx, reply, found.project, req.params.designId, req.query);
    }
  );

  app.get<{ Params: { id: string; verificationId: string; kind: string }; Querystring: { as?: string; x?: string; y?: string; w?: string; h?: string; scale?: string } }>(
    "/api/projects/:id/verifications/:verificationId/images/:kind",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "read");
      if (!found.project) return projectFailure(reply, found.status);
      const verificationId = decodeURIComponent(req.params.verificationId);
      const hasCrop = ["x", "y", "w", "h", "scale"].some((key) => {
        const value = (req.query as Record<string, unknown>)[key];
        return value !== undefined && value !== "";
      });
      if (req.query.as === "base64") {
        const result = await ctx.verificationService.base64(found.project.id, verificationId, req.params.kind, req.query);
        if (!result.ok) return verificationFailure(reply, result.failure);
        return reply.header("cache-control", "no-store").send(result.value);
      }
      if (hasCrop) {
        const cropped = await ctx.verificationService.cropped(found.project.id, verificationId, req.params.kind, req.query);
        if (!cropped.ok) return verificationFailure(reply, cropped.failure);
        return reply
          .header("content-type", cropped.value.mime)
          .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent(cropped.value.fileName))
          .header("cache-control", "private, max-age=300")
          .send(cropped.value.bytes);
      }
      const info = await ctx.verificationService.imageInfo(found.project.id, verificationId, req.params.kind);
      if (!info.ok) return verificationFailure(reply, info.failure);
      return ctx.verificationService.send(reply, info.value);
    }
  );
}
