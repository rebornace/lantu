import type { FastifyInstance } from "fastify";
import { now, uid } from "../db";
import { bearerToken, decodeHeader, fail, publicComment, publicEvent, publicFile, publicProject, requestMeta } from "../http";
import type { Context } from "../context";
import type { ProjectRow } from "../types";
import { normalizeAccount } from "../services/auth";
import { PROJECT_SCOPES, normalizeScopes } from "../services/access-tokens";
import { WebhookError } from "../services/webhooks";
import { parseProjectCanvas } from "../services/projects";
import { publicToken } from "../services/tokens";
import { SliceError } from "../services/slices";

const PROJECT_ROLES = ["manager", "editor", "viewer"];

export function projectRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, config, projects, designs, components, files, comments, shares, events, slices, renderer, teams } = ctx;
  async function currentUser(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  /* Team owners/admins keep access to every project; other team members only
     see a project after it has a project membership row. Notifications follow
     the same rule, so removing someone from a project also stops its messages. */
  async function projectAudience(teamId: string, projectId: string) {
    const members = await ctx.teams.members(teamId);
    if (!projectId) return members;
    const projectMembers = await ctx.projects.projectMembers(projectId);
    const allowed = new Set(projectMembers.map((member) => member.userId));
    return members.filter((member) => member.role === "owner" || member.role === "admin" || allowed.has(member.userId));
  }

  /* Tells the rest of the project what happened; the person who did it isn't told. */
  async function notifyTeam(teamId: string, input: {
    kind: string;
    projectId: string;
    designId?: string | null;
    payload: Record<string, unknown>;
    exceptUserId: string;
  }, skipUserIds: string[] = []) {
    const members = await projectAudience(teamId, input.projectId);
    await ctx.notifier.notify(members
      .map((member) => member.userId)
      .filter((id) => skipUserIds.indexOf(id) === -1), input);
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
     roles describe what each person may do inside this one project. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const mine = await projects.projectMemberRole(project.id, user.id);
    if (!mine && project.creator) {
      await projects.addProjectMember(project.id, project.creator, "manager", project.creator, project.created_at);
    }
    const members = await projects.projectMembers(project.id);
    return reply.send({
      members,
      me: {
        role: (await projects.projectMemberRole(project.id, user.id))?.role || null,
        canManage: await canManageProject(user.id, project)
      }
    });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;

    const body = (req.body || {}) as { userId?: string; account?: string; role?: string };
    const role = PROJECT_ROLES.indexOf(String(body.role || "viewer")) > -1 ? String(body.role) : "viewer";
    const target = body.userId ? await ctx.users.byId(String(body.userId)) : await ctx.users.byAccount(normalizeAccount(body.account));
    if (!target) return fail(reply, 404, "这个账号还没有注册", "not_found");
    if (!(await ctx.teams.memberRole(project.team_id, target.id))) {
      return fail(reply, 400, "请先让对方加入团队，再添加为项目成员", "not_team_member");
    }
    if (target.id === project.creator && role !== "manager") {
      return fail(reply, 403, "项目创建者需要保留可管理权限", "creator_protected");
    }
    await projects.addProjectMember(project.id, target.id, role, user.id, now());
    await events.record(user.id, "project.member.added", { project: project.id, userId: target.id, role }, now(), project.id, requestMeta(req));
    return reply.code(201).send({ member: { userId: target.id, name: target.name, account: target.account, role } });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members/batch", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const body = (req.body || {}) as { userIds?: string[]; role?: string };
    const role = PROJECT_ROLES.indexOf(String(body.role || "viewer")) > -1 ? String(body.role) : "viewer";
    const ids = Array.isArray(body.userIds) ? body.userIds.map(String).slice(0, 200) : [];
    if (!ids.length) return fail(reply, 400, "请选择要添加的成员", "empty_selection");
    let added = 0;
    let skipped = 0;
    for (const id of ids) {
      if (id === project.creator) {
        skipped += 1;
        continue;
      }
      const target = await ctx.users.byId(id);
      if (!target || !(await ctx.teams.memberRole(project.team_id, target.id))) {
        skipped += 1;
        continue;
      }
      await projects.addProjectMember(project.id, target.id, role, user.id, now());
      added += 1;
    }
    await events.record(user.id, "project.member.batch", { project: project.id, added, role }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, added, skipped, role });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members/remove", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const body = (req.body || {}) as { userIds?: string[] };
    const ids = Array.isArray(body.userIds) ? body.userIds.map(String).slice(0, 200) : [];
    if (!ids.length) return fail(reply, 400, "请选择要移出的成员", "empty_selection");
    let removed = 0;
    let skipped = 0;
    for (const id of ids) {
      if (project.creator === id) {
        skipped += 1;
        continue;
      }
      if (!(await projects.projectMemberRole(project.id, id))) {
        skipped += 1;
        continue;
      }
      await projects.removeProjectMember(project.id, id);
      removed += 1;
    }
    await events.record(user.id, "project.member.batch_removed", { project: project.id, removed }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, removed, skipped });
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "manage");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const role = String(((req.body || {}) as { role?: string }).role || "");
    if (PROJECT_ROLES.indexOf(role) === -1) return fail(reply, 400, "角色只能是 manager、editor 或 viewer", "bad_role");
    if (!(await projects.projectMemberRole(project.id, req.params.userId))) return fail(reply, 404, "这个人不是项目成员", "not_found");
    if (project.creator === req.params.userId && role !== "manager") {
      return fail(reply, 403, "项目创建者需要保留可管理权限", "creator_protected");
    }
    await projects.setProjectMemberRole(project.id, req.params.userId, role);
    await events.record(user.id, "project.member.role", { project: project.id, userId: req.params.userId, role }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, role });
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const self = user.id === req.params.userId;
    if (!self && !(await canManageProject(user.id, project))) return fail(reply, 403, "只有项目管理员可以移除成员", "forbidden");
    if (project.creator === req.params.userId) return fail(reply, 403, "不能移除项目创建者", "creator_protected");
    if (!(await projects.projectMemberRole(project.id, req.params.userId))) return fail(reply, 404, "这个人不是项目成员", "not_found");
    await projects.removeProjectMember(project.id, req.params.userId);
    await events.record(user.id, self ? "project.member.left" : "project.member.removed", { project: project.id, userId: req.params.userId }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true });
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

  /* Project-scoped API tokens for the CLI / CI. The raw token is shown once;
     only its SHA-256 hash is stored. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/tokens", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以管理 API Token", "forbidden");
    }
    const rows = await ctx.tokens.listForProject(project.id);
    return reply.send({ tokens: rows.map(publicToken) });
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
    const body = (req.body || {}) as Record<string, unknown>;
    const name = String(body.name || "CLI").trim().slice(0, 60) || "CLI";
    const legacyPermissions = String(body.permissions || "");
    const requested = Array.isArray(body.scopes)
      ? body.scopes
      : [
          "read",
          body.download || legacyPermissions.indexOf("download") > -1 ? "download" : "",
          body.write || legacyPermissions.indexOf("write") > -1 ? "write" : "",
          body.manage || legacyPermissions.indexOf("manage") > -1 ? "manage" : ""
        ].filter(Boolean);
    const issued = await ctx.tokenService.issue({
      user: user.id,
      project: project.id,
      name,
      scopes: normalizeScopes(requested, PROJECT_SCOPES),
      expiresInDays: Number(body.expiresInDays),
      meta: requestMeta(req)
    });
    return reply.code(201).send({ token: issued.token, record: publicToken(issued.record) });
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
    const row = await ctx.tokens.byId(req.params.tokenId);
    if (!row || row.project_id !== project.id) return fail(reply, 404, "Token 不存在", "not_found");
    await ctx.tokenService.revoke(row, user.id, requestMeta(req));
    return reply.send({ ok: true });
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以查看 Webhook", "forbidden");
    }
    return reply.send({ webhook: await ctx.webhook.get(project.id) });
  });

  app.put<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以修改 Webhook", "forbidden");
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const eventList = Array.isArray(body.events) ? body.events.map((item) => String(item)) : undefined;
    try {
      const config = await ctx.webhook.save(project.id, {
        url: String(body.url || ""),
        secret: body.secret === undefined ? undefined : String(body.secret || ""),
        events: eventList,
        format: body.format === undefined ? undefined : String(body.format),
        enabled: body.enabled === undefined ? undefined : Boolean(body.enabled),
        notifyFailures: body.notifyFailures === undefined ? undefined : Boolean(body.notifyFailures)
      });
      let host = "";
      try { host = new URL(String(config && config.url)).hostname; } catch (error) { host = ""; }
      await events.record(user.id, "webhook.updated", {
        project: project.id,
        host,
        events: config ? config.events : [],
        format: config ? config.format : "",
        enabled: config ? config.enabled : false,
        notifyFailures: config ? config.notifyFailures : false
      }, now(), project.id, requestMeta(req));
      return reply.send({ webhook: config });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id/webhook", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以删除 Webhook", "forbidden");
    }
    const removed = await ctx.webhook.remove(project.id);
    if (removed) await events.record(user.id, "webhook.removed", { project: project.id }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, removed });
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; event?: string; ok?: string } }>("/api/projects/:id/webhook/deliveries", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以查看投递记录", "forbidden");
    }
    const limit = Number(req.query.limit) || 20;
    const event = String(req.query.event || "").slice(0, 60);
    const okRaw = String(req.query.ok === undefined ? "" : req.query.ok);
    const ok = okRaw === "1" ? 1 : okRaw === "0" ? 0 : undefined;
    return reply.send({
      deliveries: await ctx.webhook.deliveries(project.id, limit, { event: event || undefined, ok })
    });
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id/webhook/deliveries", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以清空投递记录", "forbidden");
    }
    const removed = await ctx.webhook.clearDeliveries(project.id);
    await events.record(user.id, "webhook.cleared", { project: project.id, removed }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, removed });
  });

  app.post<{ Params: { id: string; deliveryId: string } }>("/api/projects/:id/webhook/deliveries/:deliveryId/resend", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以重发 Webhook", "forbidden");
    }
    try {
      const result = await ctx.webhook.resend(
        { id: project.id, name: project.name, teamId: project.team_id },
        decodeURIComponent(req.params.deliveryId)
      );
      await events.record(user.id, "webhook.resent", {
        project: project.id,
        deliveryId: result.deliveryId,
        event: result.event || "",
        ok: result.ok,
        status: result.status
      }, now(), project.id, requestMeta(req));
      return reply.send({ result });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/webhook/test", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    if (!(await canManageProject(user.id, project))) {
      return fail(reply, 403, "只有项目管理员可以测试 Webhook", "forbidden");
    }
    try {
      const result = await ctx.webhook.test({ id: project.id, name: project.name, teamId: project.team_id });
      await events.record(user.id, "webhook.tested", {
        project: project.id,
        ok: result.ok,
        status: result.status
      }, now(), project.id, requestMeta(req));
      return reply.send({ result });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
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

  /* Parsed designs: the artboards and layer tree the browser produced. Another
     machine reads these instead of uploading and parsing the file again. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/designs", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    return reply.send({ designs: await ctx.designs.listMeta(project.id) });
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const design = await ctx.designs.load(project.id, decodeURIComponent(req.params.designId));
    if (!design) return fail(reply, 404, "设计稿不存在", "not_found");
    return reply.send(design);
  });

  app.put<{ Params: { id: string; designId: string } }>(
    "/api/projects/:id/designs/:designId",
    { bodyLimit: config.maxDesignBytes },
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const found = await projectFor(user.id, req.params.id, "write");
      if (found.status) return projectFailure(reply, found.status);
      const project = found.project;

      const designId = decodeURIComponent(req.params.designId).slice(0, 120);
      if (!designId) return fail(reply, 400, "缺少设计稿 id", "bad_design");

      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return fail(reply, 400, "设计稿内容必须是 JSON 对象", "bad_design");
      }
      const record = body as { name?: string; format?: string; parserVersion?: number; artboards?: unknown[] };
      const artboards = Array.isArray(record.artboards) ? record.artboards : [];
      const layers = artboards.reduce((sum: number, board) => {
        const list = (board as { layers?: unknown[] }).layers;
        return sum + (Array.isArray(list) ? list.length : 0);
      }, 0);

      const meta = await ctx.designs.save(
        project.id,
        null,
        {
          id: designId,
          name: String(record.name || designId).slice(0, 200),
          format: String(record.format || "unknown").slice(0, 24),
          parserVersion: Number(record.parserVersion || 0) || 0,
          artboards: artboards.length,
          layers,
          body: { ...record, id: designId }
        },
        now()
      );
      await events.record(user.id, "design.saved", { project: project.id, id: designId, layers }, now(), project.id, requestMeta(req));
      await notifyTeam(project.team_id, {
        kind: "design.saved",
        projectId: project.id,
        designId,
        payload: { projectName: project.name, name: meta.name, layers: meta.layers, by: user.name },
        exceptUserId: user.id
      });
      void ctx.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "design.saved", {
        designId,
        name: meta.name,
        layers: meta.layers,
        by: user.name,
        source: "web"
      });
      return reply.send({ design: meta });
    }
  );

  app.delete<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const removed = await ctx.designs.remove(project.id, decodeURIComponent(req.params.designId));
    if (removed) await events.record(user.id, "design.deleted", { project: project.id }, now(), project.id, requestMeta(req));
    return reply.send({ ok: true, removed });
  });

  /* Version history: every replaced copy of a design is kept, and an earlier one
     can be put back (the copy it replaces is archived too, so nothing is lost). */
  app.get<{ Params: { id: string; designId: string } }>("/api/projects/:id/designs/:designId/versions", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    return reply.send({ versions: await ctx.designs.listVersions(project.id, decodeURIComponent(req.params.designId)) });
  });

  app.get<{ Params: { id: string; designId: string; versionNo: string } }>(
    "/api/projects/:id/designs/:designId/versions/:versionNo",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const access = await projectFor(user.id, req.params.id, "read");
      if (access.status) return projectFailure(reply, access.status);
      const project = access.project;
      const versionNo = Number.parseInt(req.params.versionNo, 10);
      const found = await ctx.designs.loadVersion(project.id, decodeURIComponent(req.params.designId), versionNo);
      if (!found) return fail(reply, 404, "这个版本不存在", "not_found");
      return reply.send(found.payload);
    }
  );

  app.post<{ Params: { id: string; designId: string; versionNo: string } }>(
    "/api/projects/:id/designs/:designId/versions/:versionNo/restore",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const access = await projectFor(user.id, req.params.id, "write");
      if (access.status) return projectFailure(reply, access.status);
      const project = access.project;
      const designId = decodeURIComponent(req.params.designId);
      const versionNo = Number.parseInt(req.params.versionNo, 10);
      const found = await ctx.designs.loadVersion(project.id, designId, versionNo);
      if (!found) return fail(reply, 404, "这个版本不存在", "not_found");
      const meta = await ctx.designs.save(
        project.id,
        null,
        {
          id: designId,
          name: found.meta.name,
          format: found.meta.format,
          parserVersion: found.meta.parserVersion,
          artboards: found.meta.artboards,
          layers: found.meta.layers,
          body: found.payload
        },
        now()
      );
      await events.record(user.id, "design.restored", { project: project.id, id: designId, version: versionNo }, now(), project.id, requestMeta(req));
      await notifyTeam(project.team_id, {
        kind: "version.restored",
        projectId: project.id,
        designId,
        payload: { projectName: project.name, name: found.meta.name, version: versionNo, by: user.name },
        exceptUserId: user.id
      });
      void ctx.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "design.restored", {
        designId,
        version: versionNo,
        name: found.meta.name,
        by: user.name
      });
      return reply.send({ design: meta, restoredFrom: versionNo });
    }
  );
}
