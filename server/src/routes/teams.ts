import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import { now, uid } from "../db";
import { bearerToken, fail, publicEvent } from "../http";
import { normalizeAccount, validAccount } from "../services/auth";
import type { Context } from "../context";

/* Team members and invitations. Roles rank owner > admin > member > viewer: an
   admin manages everyone below them, and the last owner can't be removed or
   demoted. */
const RANK: Record<string, number> = { owner: 3, admin: 2, member: 1, viewer: 0 };
const ASSIGNABLE = ["admin", "member", "viewer"];

export function teamRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, teams, users, events } = ctx;

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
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

  async function notifyJoinRequest(teamId: string, userId: string) {
    const members = await teams.members(teamId);
    const targets = members
      .filter((member) => member.role === "owner" || member.role === "admin")
      .map((member) => member.userId)
      .filter((id) => id !== userId);
    if (!targets.length) return;
    const team = await teams.byId(teamId);
    const person = await users.byId(userId);
    await ctx.notifier.notify(targets, {
      kind: "team.join.requested",
      payload: {
        teamId,
        teamName: team ? team.name : "团队",
        by: person ? person.name || person.account : "有人",
        userId
      }
    });
  }

  function activeJoinLink(link: { revoked_at: string | null; expires_at: string | null } | undefined) {
    if (!link || link.revoked_at) return false;
    return !link.expires_at || new Date(link.expires_at).getTime() > Date.now();
  }

  app.post("/api/teams", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { name?: string };
    const name = String(body.name || "").trim().slice(0, 40);
    if (!name) return fail(reply, 400, "团队名称不能为空", "bad_name");
    const id = uid("team");
    const at = now();
    await teams.create(id, name, user.id, at);
    await events.record(user.id, "team.created", { team: id, name }, at);
    return reply.code(201).send({ team: { id, name, role: "owner", createdAt: at } });
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/members", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    const members = await teams.members(req.params.id);
    const groups = await teams.groupNames(req.params.id);
    return reply.send({
      members: members.map((row) => ({
        userId: row.userId,
        name: row.name,
        account: row.account,
        role: row.role,
        lastSeenAt: row.lastSeenAt,
        joinedAt: row.joinedAt,
        groups: groups.get(row.userId) || []
      }))
    });
  });

  /* Team details and the settings page. */
  app.get<{ Params: { id: string } }>("/api/teams/:id", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    const team = await teams.byId(req.params.id);
    if (!team) return fail(reply, 404, "团队不存在", "not_found");
    return reply.send({
      team: {
        id: team.id,
        name: team.name,
        ownerId: team.owner_id,
        joinApproval: team.join_approval === 1,
        seatLimit: team.seat_limit,
        role: access.role
      }
    });
  });

  app.patch<{ Params: { id: string } }>("/api/teams/:id", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    const body = (req.body || {}) as { name?: string; joinApproval?: boolean; ownerId?: string };

    if (body.ownerId !== undefined) {
      if (access.role !== "owner") return fail(reply, 403, "只有所有者可以移交团队", "forbidden");
      const target = await teams.memberRole(req.params.id, String(body.ownerId));
      if (!target) return fail(reply, 404, "这个人不在团队里", "not_found");
      if (target.role === "owner") return fail(reply, 409, "这个人已经是所有者了", "already_owner");
      await teams.transferOwner(req.params.id, access.user.id, String(body.ownerId));
      await events.record(access.user.id, "team.transferred", { team: req.params.id, to: body.ownerId }, now());
      return reply.send({ ok: true, ownerId: body.ownerId });
    }

    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以修改团队设置", "forbidden");
    const patch: { name?: string; join_approval?: number } = {};
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return fail(reply, 400, "团队名称不能为空", "bad_name");
      patch.name = name.slice(0, 40);
    }
    if (body.joinApproval !== undefined) patch.join_approval = body.joinApproval ? 1 : 0;
    await teams.update(req.params.id, patch);
    await events.record(access.user.id, "team.updated", { team: req.params.id, fields: Object.keys(patch) }, now());
    const team = await teams.byId(req.params.id);
    return reply.send({
      team: team && {
        id: team.id,
        name: team.name,
        ownerId: team.owner_id,
        joinApproval: team.join_approval === 1,
        seatLimit: team.seat_limit,
        role: access.role
      }
    });
  });

  /* User groups: names only; members are assigned below. */
  app.get<{ Params: { id: string } }>("/api/teams/:id/groups", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    return reply.send({ groups: await teams.groups(req.params.id) });
  });

  app.post<{ Params: { id: string } }>("/api/teams/:id/groups", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以新建用户组", "forbidden");
    const name = String(((req.body || {}) as { name?: string }).name || "").trim();
    if (!name) return fail(reply, 400, "用户组名称不能为空", "bad_name");
    const existing = await teams.groups(req.params.id);
    if (existing.some((group) => group.name === name)) return fail(reply, 409, "已经有同名的用户组了", "duplicate_name");
    const group = await teams.createGroup(uid("grp"), req.params.id, name.slice(0, 30), now());
    await events.record(access.user.id, "team.group.created", { team: req.params.id, group: group.id }, now());
    return reply.code(201).send({ group: { id: group.id, name: group.name, members: 0, createdAt: group.created_at } });
  });

  app.patch<{ Params: { id: string; groupId: string } }>("/api/teams/:id/groups/:groupId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以修改用户组", "forbidden");
    const name = String(((req.body || {}) as { name?: string }).name || "").trim();
    if (!name) return fail(reply, 400, "用户组名称不能为空", "bad_name");
    const group = await teams.groupInTeam(req.params.id, req.params.groupId);
    if (!group) return fail(reply, 404, "用户组不存在", "not_found");
    await teams.renameGroup(req.params.id, req.params.groupId, name.slice(0, 30));
    return reply.send({ ok: true, name: name.slice(0, 30) });
  });

  app.delete<{ Params: { id: string; groupId: string } }>("/api/teams/:id/groups/:groupId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以删除用户组", "forbidden");
    const group = await teams.groupInTeam(req.params.id, req.params.groupId);
    if (!group) return fail(reply, 404, "用户组不存在", "not_found");
    await teams.deleteGroup(req.params.id, req.params.groupId);
    await events.record(access.user.id, "team.group.deleted", { team: req.params.id, group: group.id }, now());
    return reply.send({ ok: true });
  });

  /* Sets the groups a member belongs to (the dialog replaces the whole list). */
  app.put<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId/groups", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以调整用户组", "forbidden");
    if (!(await teams.memberRole(req.params.id, req.params.userId))) return fail(reply, 404, "这个人不在团队里", "not_found");
    const raw = ((req.body || {}) as { groupIds?: string[] }).groupIds;
    const groupIds = Array.isArray(raw) ? raw.map(String) : [];
    const applied = await teams.setMemberGroups(req.params.id, req.params.userId, groupIds);
    return reply.send({ ok: true, groupIds: applied });
  });

  /* Join requests: with approval on, a signed-in person asks and an admin
     answers. With approval off the first call simply adds them. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/join", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const team = await teams.byId(req.params.id);
    if (!team) return fail(reply, 404, "团队不存在", "not_found");
    const mine = await teams.memberRole(req.params.id, user.id);
    if (mine) return reply.send({ joined: true, pending: false, role: mine.role });
    if (team.join_approval !== 1) {
      await teams.addMember(req.params.id, user.id, "member");
      await events.record(user.id, "team.member.joined", { team: req.params.id }, now());
      return reply.send({ joined: true, pending: false, role: "member" });
    }
    const pending = await teams.pendingRequest(req.params.id, user.id);
    if (pending) return reply.send({ joined: false, pending: true, requestId: pending.id });
    const request = await teams.createRequest(uid("req"), req.params.id, user.id, now());
    await events.record(user.id, "team.join.requested", { team: req.params.id }, now());
    await notifyJoinRequest(req.params.id, user.id);
    return reply.code(201).send({ joined: false, pending: true, requestId: request.id });
  });

  /* Project folders for the current account's team. Single-team deployments
     still pass through the team lookup so the routes are safe if a server has
     more than one. */
  async function folderParentError(teamId: string, parentId: string, selfId?: string) {
    if (!parentId) return "";
    const seen = new Set<string>();
    let cursor = await teams.folder(parentId);
    if (!cursor) return "父文件夹不存在";
    while (cursor) {
      if (cursor.team_id !== teamId) return "父文件夹不属于当前团队";
      if (cursor.id === selfId) return "不能移动到自身或子文件夹";
      if (seen.has(cursor.id)) return "文件夹层级不能循环";
      seen.add(cursor.id);
      if (!cursor.parent_id) break;
      cursor = await teams.folder(cursor.parent_id);
    }
    return "";
  }

  app.get("/api/folders", async (req, reply) => {
    const found = await teamForUser(req);
    if (found.error) return declineAccess(reply, found.error);
    if (!found.team) return reply.send({ folders: [] });
    const rows = await teams.folders(found.team.id);
    const projects = await ctx.projects.forTeam(found.team.id);
    const counts = new Map<string, number>();
    for (const project of projects) {
      counts.set(project.folder, (counts.get(project.folder) || 0) + 1);
    }
    return reply.send({
      team: { id: found.team.id, name: found.team.name },
      folders: rows.map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id || "",
        sortOrder: row.sort_order,
        createdAt: row.created_at,
        count: counts.get(row.id) || 0
      }))
    });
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
    const parentId = String(body.parentId || "").trim();
    const parentError = await folderParentError(found.team.id, parentId);
    if (parentError) return fail(reply, 400, parentError, "bad_parent");
    const siblings = await teams.folders(found.team.id);
    const sortOrder = siblings.filter(function (row) { return (row.parent_id || "") === parentId; }).length;
    const id = uid("folder");
    const at = now();
    const folder = await teams.createFolder({ id, teamId: found.team.id, name, parentId, sortOrder, at });
    await events.record(found.user.id, "folder.created", { team: found.team.id, folder: id, name, parentId }, at);
    return reply.code(201).send({ folder: { id, name, parentId, sortOrder, createdAt: at, count: 0 } });
  });

  app.patch<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const folder = await teams.folder(req.params.id);
    if (!folder) return fail(reply, 404, "文件夹不存在", "not_found");
    const access = await guard(req, folder.team_id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.member) return fail(reply, 403, "只有团队成员可以修改文件夹", "forbidden");
    const body = (req.body || {}) as { name?: string; parentId?: string };
    const name = body.name === undefined ? folder.name : String(body.name || "").trim().slice(0, 40);
    if (!name) return fail(reply, 400, "文件夹名称不能为空", "bad_name");
    const parentId = body.parentId === undefined ? (folder.parent_id || "") : String(body.parentId || "").trim();
    const parentError = await folderParentError(folder.team_id, parentId, folder.id);
    if (parentError) return fail(reply, 400, parentError, "bad_parent");
    if (body.name !== undefined && name !== folder.name) {
      await teams.renameFolder(folder.team_id, folder.id, name);
      await events.record(access.user.id, "folder.renamed", { team: folder.team_id, folder: folder.id, name }, now());
    }
    if (body.parentId !== undefined && parentId !== (folder.parent_id || "")) {
      const siblings = await teams.folders(folder.team_id);
      const sortOrder = siblings.filter(function (row) { return row.id !== folder.id && (row.parent_id || "") === parentId; }).length;
      await teams.moveFolder(folder.team_id, folder.id, parentId, sortOrder);
      await events.record(access.user.id, "folder.moved", { team: folder.team_id, folder: folder.id, parentId }, now());
    }
    return reply.send({ ok: true, name, parentId });
  });

  app.delete<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const folder = await teams.folder(req.params.id);
    if (!folder) return fail(reply, 404, "文件夹不存在", "not_found");
    const access = await guard(req, folder.team_id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.member) return fail(reply, 403, "只有团队成员可以删除文件夹", "forbidden");
    await teams.deleteFolder(folder.team_id, folder.id);
    await events.record(access.user.id, "folder.removed", { team: folder.team_id, folder: folder.id }, now());
    return reply.send({ ok: true, removed: true });
  });

  /* A shareable link. The token is the secret; it can be revoked or expire. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/join-links", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以创建邀请链接", "forbidden");
    const body = (req.body || {}) as { role?: string; expiresInDays?: number };
    const role = body.role === "viewer" ? "viewer" : "member";
    const days = Math.max(1, Math.min(30, Number(body.expiresInDays) || 7));
    const token = crypto.randomBytes(18).toString("base64url");
    const id = uid("jlink");
    const at = now();
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await teams.createJoinLink({
      id,
      teamId: req.params.id,
      token,
      role,
      by: access.user.id,
      at,
      expiresAt
    });
    await events.record(access.user.id, "team.join_link.created", { team: req.params.id, link: id, role, days }, at);
    return reply.code(201).send({
      link: { id, token, role, createdAt: at, expiresAt, revokedAt: null }
    });
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/join-links", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以查看邀请链接", "forbidden");
    const rows = await teams.joinLinks(req.params.id);
    return reply.send({
      links: rows.map((row) => ({
        id: row.id,
        token: row.token,
        role: row.role,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        active: activeJoinLink(row)
      }))
    });
  });

  app.delete<{ Params: { id: string; linkId: string } }>("/api/teams/:id/join-links/:linkId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if (access.error) return declineAccess(reply, access.error);
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以撤销邀请链接", "forbidden");
    await teams.revokeJoinLink(req.params.id, req.params.linkId, now());
    await events.record(access.user.id, "team.join_link.revoked", { team: req.params.id, link: req.params.linkId }, now());
    return reply.send({ ok: true, revoked: true });
  });

  /* Public preview so the login page can name the team before signing in. */
  app.get<{ Params: { token: string } }>("/api/join/:token", async (req, reply) => {
    const link = await teams.joinLink(req.params.token);
    if (!activeJoinLink(link)) return fail(reply, 404, "邀请链接已失效", "not_found");
    const team = await teams.byId(link!.team_id);
    if (!team) return fail(reply, 404, "团队不存在", "not_found");
    return reply.send({
      team: { id: team.id, name: team.name },
      role: link!.role,
      requiresApproval: team.join_approval === 1,
      expiresAt: link!.expires_at
    });
  });

  app.post<{ Params: { token: string } }>("/api/join/:token", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const link = await teams.joinLink(req.params.token);
    if (!activeJoinLink(link)) return fail(reply, 404, "邀请链接已失效", "not_found");
    const team = await teams.byId(link!.team_id);
    if (!team) return fail(reply, 404, "团队不存在", "not_found");
    const mine = await teams.memberRole(team.id, user.id);
    if (mine) return reply.send({ joined: true, pending: false, role: mine.role, team: { id: team.id, name: team.name } });
    const members = await teams.members(team.id);
    if (team.seat_limit > 0 && members.length >= team.seat_limit) {
      return fail(reply, 403, "团队席位已满，请联系管理员", "seat_limit");
    }
    if (team.join_approval === 1) {
      const pending = await teams.pendingRequest(team.id, user.id);
      if (pending) return reply.send({ joined: false, pending: true, requestId: pending.id, team: { id: team.id, name: team.name } });
      const request = await teams.createRequest(uid("req"), team.id, user.id, now());
      await events.record(user.id, "team.join.requested", { team: team.id, link: link!.id }, now());
      await notifyJoinRequest(team.id, user.id);
      return reply.code(201).send({ joined: false, pending: true, requestId: request.id, team: { id: team.id, name: team.name } });
    }
    const role = link!.role === "viewer" ? "viewer" : "member";
    await teams.addMember(team.id, user.id, role);
    await events.record(user.id, "team.member.joined", { team: team.id, link: link!.id, role }, now());
    return reply.send({ joined: true, pending: false, role, team: { id: team.id, name: team.name } });
  });

  /* Audit view: which team member has which role in each project. Team owners
     and admins can open every project regardless of this table. */
  app.get<{ Params: { id: string } }>("/api/teams/:id/access", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以查看项目访问", "forbidden");
    const members = await teams.members(req.params.id);
    const projects = await ctx.projects.forTeam(req.params.id);
    const rows = [];
    for (const project of projects) {
      const projectMembers = await ctx.projects.projectMembers(project.id);
      rows.push({
        id: project.id,
        name: project.name,
        type: project.type,
        creator: project.creator,
        members: projectMembers.map((member) => ({ userId: member.userId, role: member.role }))
      });
    }
    return reply.send({
      members: members.map((member) => ({
        userId: member.userId,
        name: member.name,
        account: member.account,
        role: member.role
      })),
      projects: rows
    });
  });

  /* Cross-project audit for operators: project events remain after a project
     is purged, so this is the only place to review the full team history. */
  app.get<{
    Params: { id: string };
    Querystring: { actor?: string; kind?: string; project?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>("/api/teams/:id/audit", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以查看系统审计", "forbidden");
    const filters = {
      actor: req.query.actor ? String(req.query.actor) : "",
      kind: req.query.kind ? String(req.query.kind) : "",
      project: req.query.project ? String(req.query.project) : "",
      from: req.query.from ? String(req.query.from) : "",
      to: req.query.to ? String(req.query.to) : ""
    };
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = await events.listTeam(req.params.id, { ...filters, limit, offset });
    const total = await events.countTeam(req.params.id, filters);
    const members = await teams.members(req.params.id);
    const teamProjects = await ctx.projects.forTeamAudit(req.params.id);
    return reply.send({
      events: rows.map(publicEvent),
      actors: members.map((member) => ({
        userId: member.userId,
        name: member.name,
        account: member.account,
        role: member.role
      })),
      projects: teamProjects.map((project) => ({ id: project.id, name: project.name })),
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total
    });
  });

  app.get<{ Params: { id: string }; Querystring: { status?: string } }>("/api/teams/:id/requests", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以查看加入申请", "forbidden");
    const status = String(req.query.status || "pending");
    return reply.send({ requests: await teams.requests(req.params.id, status) });
  });

  async function decide(req: Parameters<typeof caller>[0], reply: Parameters<typeof fail>[0], approve: boolean) {
    const params = req.params as { id: string; requestId: string };
    const access = await guard(req, params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以处理加入申请", "forbidden");
    const request = await teams.requestInTeam(params.id, params.requestId);
    if (!request) return fail(reply, 404, "申请不存在", "not_found");
    if (request.status !== "pending") return fail(reply, 409, "这条申请已经处理过了", "already_decided");
    if (approve) await teams.addMember(params.id, request.user_id, "member");
    await teams.decideRequest(params.id, params.requestId, approve ? "approved" : "rejected", access.user.id, now());
    await events.record(access.user.id, approve ? "team.join.approved" : "team.join.rejected", { team: params.id, userId: request.user_id }, now());
    return reply.send({ ok: true, status: approve ? "approved" : "rejected" });
  }

  app.post<{ Params: { id: string; requestId: string } }>("/api/teams/:id/requests/:requestId/approve", (req, reply) => decide(req, reply, true));
  app.post<{ Params: { id: string; requestId: string } }>("/api/teams/:id/requests/:requestId/reject", (req, reply) => decide(req, reply, false));

  /* Invites an account: an existing person joins right away, an unknown one gets
     a pending invitation that their registration picks up. */
  app.post<{ Params: { id: string } }>("/api/teams/:id/members", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以邀请成员", "forbidden");

    const body = (req.body || {}) as { account?: string; role?: string };
    const account = normalizeAccount(body.account);
    const role = ASSIGNABLE.indexOf(String(body.role || "member")) > -1 ? String(body.role) : "member";
    if (!validAccount(account)) return fail(reply, 400, "请输入有效的邮箱或手机号", "invalid_account");

    const existing = await users.byAccount(account);
    if (existing) {
      const already = await teams.memberRole(req.params.id, existing.id);
      if (already) return fail(reply, 409, "这个人已经是团队成员了", "already_member");
      await teams.addMember(req.params.id, existing.id, role);
      await events.record(access.user.id, "team.member.added", { team: req.params.id, userId: existing.id, role }, now());
      return reply.code(201).send({
        member: { userId: existing.id, name: existing.name, account: existing.account, role, joinedAt: now() }
      });
    }

    const pending = await teams.invites(req.params.id);
    if (pending.some((invite) => invite.account === account)) {
      return fail(reply, 409, "已经邀请过这个账号了", "already_invited");
    }
    const id = uid("inv");
    const at = now();
    await teams.invite({ id, teamId: req.params.id, account, role, by: access.user.id, at });
    await events.record(access.user.id, "team.invite.created", { team: req.params.id, account, role }, at);
    return reply.code(201).send({ invite: { id, account, role, createdAt: at } });
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以改角色", "forbidden");

    const body = (req.body || {}) as { role?: string };
    const role = String(body.role || "");
    if (ASSIGNABLE.indexOf(role) === -1) return fail(reply, 400, "角色只能是 admin、member 或 viewer", "bad_role");

    const target = await teams.memberRole(req.params.id, req.params.userId);
    if (!target) return fail(reply, 404, "这个人不在团队里", "not_found");
    if (target.role === "owner") return fail(reply, 403, "不能修改所有者的角色", "forbidden");
    if (access.rank <= RANK[target.role]) return fail(reply, 403, "只能修改比自己权限低的成员", "forbidden");

    await teams.setRole(req.params.id, req.params.userId, role);
    await events.record(access.user.id, "team.member.role", { team: req.params.id, userId: req.params.userId, role }, now());
    return reply.send({ ok: true, role });
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/teams/:id/members/:userId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以移除成员", "forbidden");

    const target = await teams.memberRole(req.params.id, req.params.userId);
    if (!target) return fail(reply, 404, "这个人不在团队里", "not_found");
    if (target.role === "owner") {
      if ((await teams.ownerCount(req.params.id)) <= 1) return fail(reply, 409, "团队至少要有 1 位所有者", "last_owner");
      return fail(reply, 403, "不能移除所有者", "forbidden");
    }
    if (access.rank <= RANK[target.role]) return fail(reply, 403, "只能移除比自己权限低的成员", "forbidden");

    await teams.removeMember(req.params.id, req.params.userId);
    await events.record(access.user.id, "team.member.removed", { team: req.params.id, userId: req.params.userId }, now());
    return reply.send({ ok: true });
  });

  app.get<{ Params: { id: string } }>("/api/teams/:id/invites", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以查看邀请", "forbidden");
    const rows = await teams.invites(req.params.id);
    return reply.send({
      invites: rows.map((row) => ({
        id: row.id,
        account: row.account,
        role: row.role,
        invitedBy: row.invited_by,
        createdAt: row.created_at
      }))
    });
  });

  app.delete<{ Params: { id: string; inviteId: string } }>("/api/teams/:id/invites/:inviteId", async (req, reply) => {
    const access = await guard(req, req.params.id);
    if ("error" in access) {
      return access.error === "unauthorized"
        ? fail(reply, 401, "需要先登录", "unauthorized")
        : fail(reply, 404, "团队不存在或没有权限", "not_found");
    }
    if (access.rank < RANK.admin) return fail(reply, 403, "只有管理员可以撤销邀请", "forbidden");
    await teams.removeInvite(req.params.id, req.params.inviteId);
    await events.record(access.user.id, "team.invite.cancelled", { team: req.params.id, invite: req.params.inviteId }, now());
    return reply.send({ ok: true });
  });
}
