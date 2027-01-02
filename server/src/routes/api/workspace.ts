import type { FastifyInstance } from "fastify";
import { bearerToken, fail, requestMeta } from "../../http";
import { TEAM_RANK } from "../../services/folders";
import { TRASH_RETENTION_DAYS } from "../../services/project-purge";
import { formatDesignTokens } from "../../services/token-formats";
import type { Context } from "../../context";
import type { ApiShared } from "./shared";

/* The person's workspace: folders, the bin, search, team resources and notifications. */

export function apiWorkspaceRoutes(app: FastifyInstance, ctx: Context, shared: ApiShared) {
  const { personToken, apiProject, resolveToken, projectFor } = shared;
  /* Folders, the bin, search and resources belong to the person as a whole. */
  async function folderTeam(
    req: Parameters<typeof bearerToken>[0],
    reply: Parameters<typeof fail>[0],
    asked: string,
    scope: "read" | "write"
  ) {
    const token = await personToken(req, reply, scope);
    if (!token) return null;
    const id = String(asked || "").trim();
    const team = id
      ? (await ctx.teams.memberRole(id, token.user_id) ? await ctx.teams.byId(id) : null)
      : await ctx.teams.firstForUser(token.user_id);
    if (!team) {
      fail(reply, 404, "团队不存在或没有权限", "not_found");
      return null;
    }
    return { token, team };
  }

  /* Members and up may change a team's folders; viewers only look. */
  async function folderOf(
    req: Parameters<typeof bearerToken>[0],
    reply: Parameters<typeof fail>[0],
    id: string,
    scope: "read" | "write"
  ) {
    const token = await personToken(req, reply, scope);
    if (!token) return null;
    const folder = await ctx.teams.folder(id);
    const role = folder ? await ctx.teams.memberRole(folder.team_id, token.user_id) : null;
    if (!folder || !role) {
      fail(reply, 404, "文件夹不存在", "not_found");
      return null;
    }
    if (scope === "write" && (TEAM_RANK[role.role] ?? 0) < TEAM_RANK.member) {
      fail(reply, 403, "只有团队成员可以修改文件夹", "forbidden");
      return null;
    }
    return { token, folder };
  }

  const apiFolder = (row: Parameters<typeof ctx.folderService.view>[0]) =>
    ctx.folderService.view(row, 0);

  app.get<{ Querystring: { teamId?: string } }>("/api/v1/folders", async (req, reply) => {
    const found = await folderTeam(req, reply, String(req.query.teamId || ""), "read");
    if (!found) return;
    return reply.header("cache-control", "no-store").send({
      team: { id: found.team.id, name: found.team.name },
      folders: await ctx.folderService.list(found.team.id)
    });
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/folders", async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const found = await folderTeam(req, reply, String(body.teamId || ""), "write");
    if (!found) return;
    const role = await ctx.teams.memberRole(found.team.id, found.token.user_id);
    if ((TEAM_RANK[role ? role.role : ""] ?? 0) < TEAM_RANK.member) return fail(reply, 403, "只有团队成员可以新建文件夹", "forbidden");
    const made = await ctx.folderService.create({
      actor: found.token.user_id,
      teamId: found.team.id,
      name: typeof body.name === "string" ? body.name : undefined,
      parentId: typeof body.parentId === "string" ? body.parentId : undefined
    });
    if (!made.ok) return fail(reply, made.failure.status, made.failure.message, made.failure.code);
    return reply.code(201).send({ folder: apiFolder(made.value) });
  });

  app.patch<{ Params: { folderId: string }; Body: Record<string, unknown> }>("/api/v1/folders/:folderId", async (req, reply) => {
    const found = await folderOf(req, reply, req.params.folderId, "write");
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const changed = await ctx.folderService.change({
      actor: found.token.user_id,
      folder: found.folder,
      name: typeof body.name === "string" ? body.name : undefined,
      parentId: typeof body.parentId === "string" ? body.parentId : undefined
    });
    if (!changed.ok) return fail(reply, changed.failure.status, changed.failure.message, changed.failure.code);
    return reply.send({ folder: ctx.folderService.view(changed.value, await ctx.folderService.countIn(changed.value.team_id, changed.value.id)) });
  });

  /* The projects in the folder and the folders inside it move up one level; nothing is removed. */
  app.delete<{ Params: { folderId: string } }>("/api/v1/folders/:folderId", async (req, reply) => {
    const found = await folderOf(req, reply, req.params.folderId, "write");
    if (!found) return;
    await ctx.folderService.remove({ actor: found.token.user_id, folder: found.folder });
    return reply.send({ ok: true, removed: true });
  });

  /* The bin: what was removed, for TRASH_RETENTION_DAYS; then it is cleared for good. */
  app.get("/api/v1/trash", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    return reply.header("cache-control", "no-store").send(await ctx.trashService.list(token.user_id));
  });

  app.post<{ Params: { id: string } }>("/api/v1/trash/:id/restore", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const restored = await ctx.trashService.restore({ actor: token.user_id, projectId: req.params.id, meta: requestMeta(req) });
    if (!restored.ok) return fail(reply, restored.failure.status, restored.failure.message, restored.failure.code);
    return reply.send({ project: apiProject(restored.value) });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/trash/:id", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const destroyed = await ctx.trashService.destroy({ actor: token.user_id, projectId: req.params.id });
    if (!destroyed.ok) return fail(reply, destroyed.failure.status, destroyed.failure.message, destroyed.failure.code);
    return reply.send({ ok: true, ...destroyed.value });
  });

  type SearchQuery = { q?: string; teamId?: string; projectId?: string; starred?: string; limit?: string; offset?: string; projectLimit?: string; projectOffset?: string };

  /* A token made for one project searches in that project; an account-level token in everything the person
     may open, or in what the filters leave. */
  app.get<{ Querystring: SearchQuery }>("/api/v1/search", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    if (token.project_id) {
      const found = await projectFor(req, reply, token.project_id);
      if (!found) return;
      const asked = String(req.query.projectId || "").trim();
      if (asked && asked !== found.project.id) return fail(reply, 404, "项目不存在或 Token 不属于该项目", "not_found");
      return reply.header("cache-control", "no-store").send(await ctx.searchService.inProjects([found.project.id], String(req.query.q || ""), req.query));
    }
    await personToken(req, reply);
    if (reply.sent) return;
    return reply.header("cache-control", "no-store").send(await ctx.searchService.forUser({
      user: token.user_id,
      q: String(req.query.q || ""),
      teamId: String(req.query.teamId || ""),
      projectId: String(req.query.projectId || ""),
      starred: String(req.query.starred || "") === "1",
      paging: req.query
    }));
  });

  /* Team resources: real colours, fonts, radii and shadows from every design the person may open. */
  app.get<{ Querystring: { teamId?: string } }>("/api/v1/resources", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    return reply.send(await ctx.resourceService.forUser(token.user_id, String(req.query.teamId || "").trim()));
  });

  app.get<{ Querystring: { teamId?: string; format?: string; download?: string; prefix?: string } }>("/api/v1/resources/export", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const resources = await ctx.resourceService.forUser(token.user_id, String(req.query.teamId || "").trim());
    const result = formatDesignTokens(resources.tokens, req.query.format || "dtcg", resources.projects, resources.generatedAt, {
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

  /* A person's inbox, for an agent that watches comments, reviews and join requests. */
  app.get("/api/v1/notifications", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.notificationService.list(token.user_id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/notifications/read", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.notificationService.markRead(token.user_id, body.ids);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });
}
