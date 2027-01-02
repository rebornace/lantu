import type { FastifyInstance } from "fastify";
import { fail, publicEvent, requestMeta } from "../../http";
import { now } from "../../db";
import { hasScope } from "../../services/access-tokens";
import { parseProjectCanvas } from "../../services/projects";
import { TRASH_RETENTION_DAYS } from "../../services/project-purge";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* Projects: list, make, read, change, copy, bin, favourites, members, audit and component inventory. */

export function apiProjectRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { projectFor, personToken, apiProject, buildComponentInventory, resolveToken, tokenAccess, auditTokenUse } = shared;
  const { projects, events, tokens } = ctx;
  app.get<{ Querystring: { limit?: string; offset?: string } }>("/api/v1/projects", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    const paged = req.query.limit !== undefined || req.query.offset !== undefined;
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const finish = (list: any[]) => {
      const body: Record<string, unknown> = { projects: list };
      if (paged) {
        const total = list.length;
        const page = list.slice(offset, offset + limit);
        Object.assign(body, { projects: page, total, limit, offset, hasMore: offset + page.length < total });
      }
      return reply.header("cache-control", "no-store").send(body);
    };
    if (token.project_id) {
      const row = await projects.byId(token.project_id);
      if (!row || row.deleted_at) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      const access = await tokenAccess(token, row);
      if (!access || !access.read) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      await tokens.touch(token.id, now());
      await auditTokenUse(req, token, row);
      return finish([{ id: row.id, name: row.name, type: row.type, folder: row.folder, teamId: row.team_id, createdAt: row.created_at, updatedAt: row.updated_at }]);
    }
    const rows = await projects.listLiteForUser(token.user_id);
    await tokens.touch(token.id, now());
    return finish(rows.map((row) => ({ id: row.id, name: row.name, type: row.type, folder: row.folder, teamId: row.team_id, createdAt: row.created_at, updatedAt: row.updated_at })));
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ project: apiProject(found.project) });
  });

  /* Making, changing, copying and removing a project run through the same service as the page. */
  app.post<{ Body: Record<string, unknown> }>("/api/v1/projects", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const text = (value: unknown) => value === undefined || value === null ? undefined : String(value);
    if (!String(text(body.name) || "").trim()) return fail(reply, 400, "项目名称不能为空", "bad_name");
    let canvasJson: string | undefined;
    if (body.canvas !== undefined) {
      try {
        canvasJson = parseProjectCanvas(body.canvas);
      } catch (error) {
        return fail(reply, 400, (error as Error).message, "bad_canvas");
      }
    }
    const result = await ctx.projectService.create({
      actor: token.user_id,
      name: text(body.name),
      folder: text(body.folder),
      cover: text(body.cover),
      category: text(body.category),
      canvasJson,
      teamId: text(body.teamId)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    await auditTokenUse(req, token, result.value);
    return reply.code(201).send({ project: apiProject(result.value) });
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectService.change({ project: found.project, patch: (req.body || {}) as Record<string, unknown> });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send({ project: apiProject(result.value) });
  });

  /* To the bin, not gone: it can be restored from /api/v1/trash for a while. */
  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    await ctx.projectService.remove({ actor: found.token.user_id, project: found.project, meta: requestMeta(req) });
    return reply.send({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/copy", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const copied = await ctx.projectService.copy({
      actor: { id: found.token.user_id },
      source: found.project,
      name: typeof body.name === "string" ? body.name : undefined,
      includeFiles: body.includeFiles === undefined ? undefined : Boolean(body.includeFiles),
      includeMembers: body.includeMembers === undefined ? undefined : Boolean(body.includeMembers),
      meta: requestMeta(req)
    });
    return reply.code(201).send({ project: apiProject(copied.project), copied: copied.copied });
  });

  /* Project members and roles run through the same service as the page. */
  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/members", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.projectMemberService.list(found.token.user_id, found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.add(found.token.user_id, found.project.id, {
      userId: body.userId,
      account: body.account,
      role: body.role
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/batch", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.batchAdd(found.token.user_id, found.project.id, {
      userIds: body.userIds,
      role: body.role
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/remove", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.batchRemove(found.token.user_id, found.project.id, {
      userIds: body.userIds
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.patch<{ Params: { id: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/:userId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.changeRole(found.token.user_id, found.project.id, req.params.userId, body.role, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Leaving on one's own takes write or manage scope; removing someone else takes manage. */
  app.delete<{ Params: { id: string; userId: string } }>("/api/v1/projects/:id/members/:userId", async (req, reply) => {
    const token = await resolveToken(req);
    const selfLeave = Boolean(token && token.user_id === req.params.userId);
    const found = await projectFor(req, reply, req.params.id, false, false, !selfLeave);
    if (!found) return;
    if (selfLeave) {
      if (!hasScope(found.token, "write") && !hasScope(found.token, "manage")) {
        return fail(reply, 403, "这个 Token 没有写入权限", "forbidden");
      }
      if (!found.access.write && !found.access.manage) {
        return fail(reply, 403, "Token 所属账号已经没有写入权限", "forbidden");
      }
    }
    const result = await ctx.projectMemberService.remove(found.token.user_id, found.project.id, req.params.userId, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Personal favourites: only the token owner's list changes. */
  app.put<{ Params: { id: string } }>("/api/v1/projects/:id/star", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    await projects.star(found.project.id, found.token.user_id, now());
    return reply.send({ starred: true });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/star", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    await projects.unstar(found.project.id, found.token.user_id);
    return reply.send({ starred: false });
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/components", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const inventory = await buildComponentInventory(found.project.id, found.project.name, found.project.team_id);
    return reply.header("cache-control", "no-store").send(inventory);
  });

  /* Who opened/downloaded/shared/edited this project, for its managers. */
  app.get<{
    Params: { id: string };
    Querystring: { actor?: string; kind?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>("/api/v1/projects/:id/audit", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    if (!found.access.manage) return fail(reply, 403, "只有项目管理员可以查看访问审计", "forbidden");
    if (!hasScope(found.token, "manage")) return fail(reply, 403, "这个 Token 没有项目管理权限", "forbidden");
    const filters = {
      actor: req.query.actor ? String(req.query.actor) : "",
      kind: req.query.kind ? String(req.query.kind) : "",
      from: req.query.from ? String(req.query.from) : "",
      to: req.query.to ? String(req.query.to) : ""
    };
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = await events.listProject(found.project.id, { ...filters, limit, offset });
    const total = await events.countProject(found.project.id, filters);
    return reply.header("cache-control", "no-store").send({
      events: rows.map(publicEvent),
      actors: await projects.projectMembers(found.project.id),
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total
    });
  });
}
