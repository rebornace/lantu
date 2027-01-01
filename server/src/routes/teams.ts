import type { FastifyInstance } from "fastify";
import { bearerToken, fail } from "../http";
import type { Context } from "../context";
import { TEAM_RANK } from "../services/folders";

/* Team members and invitations. Roles rank owner > admin > member > viewer: an
   admin manages everyone below them, and the last owner can't be removed or
   demoted. The rules live in the team service; these routes are the admin page's
   HTTP shape for them. */
const RANK = TEAM_RANK;

export function teamRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, teams } = ctx;

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  async function actorOf(req: Parameters<typeof bearerToken>[0]) {
    const user = await caller(req);
    return user ? user.id : "";
  }

  async function guard(req: Parameters<typeof bearerToken>[0], teamId: string) {
    const user = await caller(req);
    if (!user) return { error: "unauthorized" as const };
    const mine = await teams.memberRole(teamId, user.id);
    if (!mine) return { error: "not_found" as const };
    return { user, role: mine.role, rank: RANK[mine.role] ?? 0 };
  }

  async function teamForUser(req: Parameters<typeof bearerToken>[0]) {
    const user = await caller(req);
    if (!user) return { error: "unauthorized" as const };
    const query = (req.query || {}) as { teamId?: string };
    const requested = String(query.teamId || "").trim();
    if (requested) {
      const role = await teams.memberRole(requested, user.id);
      if (!role) return { user, team: null, error: "not_found" as const };
      return { user, team: await teams.byId(requested) };
    }
    const team = await teams.firstForUser(user.id);
    return { user, team };
  }

  function declineAccess(reply: Parameters<typeof fail>[0], error: string) {
    return error === "unauthorized"
      ? fail(reply, 401, "需要先登录", "unauthorized")
      : fail(reply, 404, "团队不存在或没有权限", "not_found");
  }

  app.post("/api/teams", async (req, reply) => {
    const body = (req.body || {}) as { name?: string };
    const result = await ctx.teamService.create(await actorOf(req), body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/members", async (req, reply) => {
    const result = await ctx.teamService.members(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Team details and the settings page. */
  app.get<{ Params: { id: string } }>("/api/teams/:id", async (req, reply) => {
    const result = await ctx.teamService.detail(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.patch<{ Params: { id: string } }>("/api/teams/:id", async (req, reply) => {
    const actor = await actorOf(req);
    const body = (req.body || {}) as { name?: string; joinApproval?: boolean; ownerId?: string };
    if (body.ownerId !== undefined) {
      const result = await ctx.teamService.transferOwner(actor, req.params.id, body.ownerId);
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.send(result.value);
    }
    const result = await ctx.teamService.updateSettings(actor, req.params.id, { name: body.name, joinApproval: body.joinApproval });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* User groups: names only; members are assigned below. */
  app.get<{ Params: { id: string } }>("/api/teams/:id/groups", async (req, reply) => {
    const result = await ctx.teamService.listGroups(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string } }>("/api/teams/:id/groups", async (req, reply) => {
    const body = (req.body || {}) as { name?: string };
    const result = await ctx.teamService.createGroup(await actorOf(req), req.params.id, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.patch<{ Params: { id: string; groupId: string } }>("/api/teams/:id/groups/:groupId", async (req, reply) => {
    const body = (req.body || {}) as { name?: string };
    const result = await ctx.teamService.renameGroup(await actorOf(req), req.params.id, req.params.groupId, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string; groupId: string } }>("/api/teams/:id/groups/:groupId", async (req, reply) => {
    const result = await ctx.teamService.deleteGroup(await actorOf(req), req.params.id, req.params.groupId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Sets the groups a member belongs to (the dialog replaces the whole list). */
  app.put<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId/groups", async (req, reply) => {
    const body = (req.body || {}) as { groupIds?: string[] };
    const result = await ctx.teamService.setMemberGroups(await actorOf(req), req.params.id, req.params.userId, body.groupIds);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Join requests: with approval on, a signed-in person asks and an admin
     answers. With approval off the first call simply adds them. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/join", async (req, reply) => {
    const result = await ctx.teamService.join(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).send(result.value.body);
  });

  /* Project folders for the current account's team. Single-team deployments
     still pass through the team lookup so the routes are safe if a server has
     more than one. */
  app.get("/api/folders", async (req, reply) => {
    const found = await teamForUser(req);
    if (found.error) return declineAccess(reply, found.error);
    if (!found.team) return reply.send({ folders: [] });
    return reply.send({ team: { id: found.team.id, name: found.team.name }, folders: await ctx.folderService.list(found.team.id) });
  });

  app.post("/api/folders", async (req, reply) => {
    const found = await teamForUser(req);
    if (found.error) return declineAccess(reply, found.error);
    if (!found.team) return fail(reply, 404, "还没有加入团队", "not_found");
    const role = await teams.memberRole(found.team.id, found.user.id);
    if (!role || (RANK[role.role] ?? 0) < RANK.member) {
      return fail(reply, 403, "只有团队成员可以新建文件夹", "forbidden");
    }
    const body = (req.body || {}) as { name?: string; parentId?: string };
    const name = String(body.name || "").trim().slice(0, 40);
    if (!name) return fail(reply, 400, "文件夹名称不能为空", "bad_name");
    const made = await ctx.folderService.create({ actor: found.user.id, teamId: found.team.id, name: body.name, parentId: body.parentId });
    if (!made.ok) return fail(reply, made.failure.status, made.failure.message, made.failure.code);
    return reply.code(201).send({ folder: ctx.folderService.view(made.value, 0) });
  });

  app.patch<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const folder = await teams.folder(req.params.id);
    if (!folder) return fail(reply, 404, "文件夹不存在", "not_found");
    const access = await guard(req, folder.team_id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.member) return fail(reply, 403, "只有团队成员可以修改文件夹", "forbidden");
    const body = (req.body || {}) as { name?: string; parentId?: string };
    const changed = await ctx.folderService.change({ actor: access.user.id, folder, name: body.name, parentId: body.parentId });
    if (!changed.ok) return fail(reply, changed.failure.status, changed.failure.message, changed.failure.code);
    return reply.send({ ok: true, name: changed.value.name, parentId: changed.value.parent_id || "" });
  });

  app.delete<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const folder = await teams.folder(req.params.id);
    if (!folder) return fail(reply, 404, "文件夹不存在", "not_found");
    const access = await guard(req, folder.team_id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.member) return fail(reply, 403, "只有团队成员可以删除文件夹", "forbidden");
    await ctx.folderService.remove({ actor: access.user.id, folder });
    return reply.send({ ok: true, removed: true });
  });

  /* A shareable link. The token is the secret; it can be revoked or expire. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/join-links", async (req, reply) => {
    const body = (req.body || {}) as { role?: string; expiresInDays?: number };
    const result = await ctx.teamService.createJoinLink(await actorOf(req), req.params.id, body);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/join-links", async (req, reply) => {
    const result = await ctx.teamService.listJoinLinks(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string; linkId: string } }>("/api/teams/:id/join-links/:linkId", async (req, reply) => {
    const result = await ctx.teamService.revokeJoinLink(await actorOf(req), req.params.id, req.params.linkId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Public preview so the login page can name the team before signing in. */
  app.get<{ Params: { token: string } }>("/api/join/:token", async (req, reply) => {
    const result = await ctx.teamService.previewJoinLink(req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { token: string } }>("/api/join/:token", async (req, reply) => {
    const result = await ctx.teamService.acceptJoinLink(await actorOf(req), req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).send(result.value.body);
  });

  /* Audit view: which team member has which role in each project. Team owners
     and admins can open every project regardless of this table. */
  app.get<{ Params: { id: string } }>("/api/teams/:id/access", async (req, reply) => {
    const result = await ctx.teamService.accessMatrix(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Cross-project audit for operators: project events remain after a project
     is purged, so this is the only place to review the full team history. */
  app.get<{ Params: { id: string }; Querystring: { actor?: string; kind?: string; project?: string; from?: string; to?: string; limit?: string; offset?: string } }>("/api/teams/:id/audit", async (req, reply) => {
    const result = await ctx.teamService.audit(await actorOf(req), req.params.id, req.query);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string }; Querystring: { status?: string } }>("/api/teams/:id/requests", async (req, reply) => {
    const result = await ctx.teamService.listRequests(await actorOf(req), req.params.id, req.query.status);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string; requestId: string } }>("/api/teams/:id/requests/:requestId/approve", async (req, reply) => {
    const result = await ctx.teamService.decideRequest(await actorOf(req), req.params.id, req.params.requestId, true);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string; requestId: string } }>("/api/teams/:id/requests/:requestId/reject", async (req, reply) => {
    const result = await ctx.teamService.decideRequest(await actorOf(req), req.params.id, req.params.requestId, false);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Invites an account: an existing person joins right away, an unknown one gets
     a pending invitation that their registration picks up. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/members", async (req, reply) => {
    const body = (req.body || {}) as { account?: string; role?: string };
    const result = await ctx.teamService.inviteMember(await actorOf(req), req.params.id, body);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId", async (req, reply) => {
    const body = (req.body || {}) as { role?: string };
    const result = await ctx.teamService.changeMemberRole(await actorOf(req), req.params.id, req.params.userId, body.role);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId", async (req, reply) => {
    const result = await ctx.teamService.removeMember(await actorOf(req), req.params.id, req.params.userId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/invites", async (req, reply) => {
    const result = await ctx.teamService.listInvites(await actorOf(req), req.params.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { id: string; inviteId: string } }>("/api/teams/:id/invites/:inviteId", async (req, reply) => {
    const result = await ctx.teamService.cancelInvite(await actorOf(req), req.params.id, req.params.inviteId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });
}
