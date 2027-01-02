import crypto from "node:crypto";
import { now, uid } from "../db";
import { publicEvent } from "../http";
import { normalizeAccount, validAccount, type Auth, type SessionResult } from "./auth";
import { TEAM_RANK } from "./folders";
import type { TeamRow } from "../types";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { usersRepo } from "../repositories/users";
import type { eventsRepo } from "../repositories/collab";
import type { createNotifier } from "./notifier";

/* A team, made once for every way in: the admin page, registration through a join link, the v1 API and, through
   it, the CLI and MCP. Membership, roles, groups, invitations, join links, join requests, the access matrix and the
   audit trail all live here; every caller names the person acting, and this service decides what that person may
   do. A failure carries the answer to give. */

export type TeamFailure = { status: number; code: string; message: string };
export type TeamResult<T> = ({ ok: true; value: T } | { ok: false; failure: TeamFailure });

const RANK = TEAM_RANK;
const ASSIGNABLE = ["admin", "member", "viewer"];

export interface TeamView {
  id: string;
  name: string;
  ownerId: string;
  joinApproval: boolean;
  seatLimit: number;
  role: string;
}

export interface JoinOutcome {
  status: 200 | 201;
  body: {
    joined: boolean;
    pending: boolean;
    role?: string;
    requestId?: string;
    team?: { id: string; name: string };
  };
}

interface Access {
  actorId: string;
  role: string;
  rank: number;
}

function refused<T = never>(status: number, code: string, message: string): TeamResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function activeJoinLink(link: { revoked_at: string | null; expires_at: string | null } | undefined) {
  if (!link || link.revoked_at) return false;
  return !link.expires_at || new Date(link.expires_at).getTime() > Date.now();
}

function teamView(team: TeamRow, role: string): TeamView {
  return {
    id: team.id,
    name: team.name,
    ownerId: team.owner_id,
    joinApproval: team.join_approval === 1,
    seatLimit: team.seat_limit,
    role
  };
}

export function createTeamService(deps: {
  teams: ReturnType<typeof teamsRepo>;
  projects: Pick<ReturnType<typeof projectsRepo>, "forTeam" | "forTeamAudit" | "projectMembers">;
  users: ReturnType<typeof usersRepo>;
  events: ReturnType<typeof eventsRepo>;
  notifier: Pick<ReturnType<typeof createNotifier>, "notify">;
  auth: Pick<Auth, "register" | "isFailure">;
}) {
  async function accessFor(actorId: string, teamId: string): Promise<TeamResult<Access>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const mine = await deps.teams.memberRole(teamId, actorId);
    if (!mine) return refused(404, "not_found", "团队不存在或没有权限");
    return { ok: true, value: { actorId, role: mine.role, rank: RANK[mine.role] ?? 0 } };
  }

  async function notifyJoinRequest(teamId: string, userId: string) {
    const members = await deps.teams.members(teamId);
    const targets = members
      .filter((member) => member.role === "owner" || member.role === "admin")
      .map((member) => member.userId)
      .filter((id) => id !== userId);
    if (!targets.length) return;
    const team = await deps.teams.byId(teamId);
    const person = await deps.users.byId(userId);
    await deps.notifier.notify(targets, {
      kind: "team.join.requested",
      payload: {
        teamId,
        teamName: team ? team.name : "团队",
        by: person ? person.name || person.account : "有人",
        userId
      }
    });
  }

  /* Every team the person belongs to, with the role they hold in it. */
  async function list(actorId: string): Promise<TeamResult<{ teams: Array<{ id: string; name: string; ownerId: string; role: string; createdAt: string }> }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const rows = await deps.teams.allForUser(actorId);
    return {
      ok: true,
      value: {
        teams: rows.map((row) => ({
          id: row.id,
          name: row.name,
          ownerId: row.owner_id,
          role: row.role,
          createdAt: row.created_at
        }))
      }
    };
  }

  async function create(actorId: string, rawName: unknown): Promise<TeamResult<{ team: { id: string; name: string; role: string; createdAt: string } }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const name = String(rawName || "").trim().slice(0, 40);
    if (!name) return refused(400, "bad_name", "团队名称不能为空");
    const id = uid("team");
    const at = now();
    await deps.teams.create(id, name, actorId, at);
    await deps.events.record(actorId, "team.created", { team: id, name }, at);
    return { ok: true, value: { team: { id, name, role: "owner", createdAt: at } } };
  }

  async function detail(actorId: string, teamId: string): Promise<TeamResult<{ team: TeamView }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    const team = await deps.teams.byId(teamId);
    if (!team) return refused(404, "not_found", "团队不存在");
    return { ok: true, value: { team: teamView(team, access.value.role) } };
  }

  /* Name and join approval; moving ownership is its own step. */
  async function updateSettings(actorId: string, teamId: string, input: { name?: unknown; joinApproval?: unknown }): Promise<TeamResult<{ team: TeamView }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以修改团队设置");
    const patch: { name?: string; join_approval?: number } = {};
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) return refused(400, "bad_name", "团队名称不能为空");
      patch.name = name.slice(0, 40);
    }
    if (input.joinApproval !== undefined) patch.join_approval = input.joinApproval ? 1 : 0;
    await deps.teams.update(teamId, patch);
    await deps.events.record(access.value.actorId, "team.updated", { team: teamId, fields: Object.keys(patch) }, now());
    const team = (await deps.teams.byId(teamId)) as TeamRow;
    return { ok: true, value: { team: teamView(team, access.value.role) } };
  }

  async function transferOwner(actorId: string, teamId: string, rawOwnerId: unknown): Promise<TeamResult<{ ok: true; ownerId: string }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.role !== "owner") return refused(403, "forbidden", "只有所有者可以移交团队");
    const ownerId = String(rawOwnerId);
    const target = await deps.teams.memberRole(teamId, ownerId);
    if (!target) return refused(404, "not_found", "这个人不在团队里");
    if (target.role === "owner") return refused(409, "already_owner", "这个人已经是所有者了");
    await deps.teams.transferOwner(teamId, access.value.actorId, ownerId);
    await deps.events.record(access.value.actorId, "team.transferred", { team: teamId, to: ownerId }, now());
    return { ok: true, value: { ok: true, ownerId } };
  }

  async function members(actorId: string, teamId: string): Promise<TeamResult<{ members: Array<{ userId: string; name: string; account: string; role: string; lastSeenAt: string | null; joinedAt: string; groups: string[] }> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    const rows = await deps.teams.members(teamId);
    const groups = await deps.teams.groupNames(teamId);
    return {
      ok: true,
      value: {
        members: rows.map((row) => ({
          userId: row.userId,
          name: row.name,
          account: row.account,
          role: row.role,
          lastSeenAt: row.lastSeenAt,
          joinedAt: row.joinedAt,
          groups: groups.get(row.userId) || []
        }))
      }
    };
  }

  async function listGroups(actorId: string, teamId: string): Promise<TeamResult<{ groups: Awaited<ReturnType<typeof deps.teams.groups>> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    return { ok: true, value: { groups: await deps.teams.groups(teamId) } };
  }

  async function createGroup(actorId: string, teamId: string, rawName: unknown): Promise<TeamResult<{ group: { id: string; name: string; members: number; createdAt: string } }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以新建用户组");
    const name = String(rawName || "").trim();
    if (!name) return refused(400, "bad_name", "用户组名称不能为空");
    const existing = await deps.teams.groups(teamId);
    if (existing.some((group) => group.name === name)) return refused(409, "duplicate_name", "已经有同名的用户组了");
    const group = await deps.teams.createGroup(uid("grp"), teamId, name.slice(0, 30), now());
    await deps.events.record(access.value.actorId, "team.group.created", { team: teamId, group: group.id }, now());
    return { ok: true, value: { group: { id: group.id, name: group.name, members: 0, createdAt: group.created_at } } };
  }

  async function renameGroup(actorId: string, teamId: string, groupId: string, rawName: unknown): Promise<TeamResult<{ ok: true; name: string }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以修改用户组");
    const name = String(rawName || "").trim();
    if (!name) return refused(400, "bad_name", "用户组名称不能为空");
    const group = await deps.teams.groupInTeam(teamId, groupId);
    if (!group) return refused(404, "not_found", "用户组不存在");
    const shortened = name.slice(0, 30);
    await deps.teams.renameGroup(teamId, groupId, shortened);
    return { ok: true, value: { ok: true, name: shortened } };
  }

  async function deleteGroup(actorId: string, teamId: string, groupId: string): Promise<TeamResult<{ ok: true }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以删除用户组");
    const group = await deps.teams.groupInTeam(teamId, groupId);
    if (!group) return refused(404, "not_found", "用户组不存在");
    await deps.teams.deleteGroup(teamId, groupId);
    await deps.events.record(access.value.actorId, "team.group.deleted", { team: teamId, group: group.id }, now());
    return { ok: true, value: { ok: true } };
  }

  /* The dialog replaces the whole list of groups a member belongs to. */
  async function setMemberGroups(actorId: string, teamId: string, targetUserId: string, rawGroupIds: unknown): Promise<TeamResult<{ ok: true; groupIds: string[] }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以调整用户组");
    if (!(await deps.teams.memberRole(teamId, targetUserId))) return refused(404, "not_found", "这个人不在团队里");
    const groupIds = Array.isArray(rawGroupIds) ? rawGroupIds.map(String) : [];
    const applied = await deps.teams.setMemberGroups(teamId, targetUserId, groupIds);
    return { ok: true, value: { ok: true, groupIds: applied } };
  }

  /* With approval off the first call simply adds them; with approval on it asks. */
  async function join(actorId: string, teamId: string): Promise<TeamResult<JoinOutcome>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const team = await deps.teams.byId(teamId);
    if (!team) return refused(404, "not_found", "团队不存在");
    const mine = await deps.teams.memberRole(teamId, actorId);
    if (mine) return { ok: true, value: { status: 200, body: { joined: true, pending: false, role: mine.role } } };
    if (team.join_approval !== 1) {
      await deps.teams.addMember(teamId, actorId, "member");
      await deps.events.record(actorId, "team.member.joined", { team: teamId }, now());
      return { ok: true, value: { status: 200, body: { joined: true, pending: false, role: "member" } } };
    }
    const pending = await deps.teams.pendingRequest(teamId, actorId);
    if (pending) return { ok: true, value: { status: 200, body: { joined: false, pending: true, requestId: pending.id } } };
    const request = await deps.teams.createRequest(uid("req"), teamId, actorId, now());
    await deps.events.record(actorId, "team.join.requested", { team: teamId }, now());
    await notifyJoinRequest(teamId, actorId);
    return { ok: true, value: { status: 201, body: { joined: false, pending: true, requestId: request.id } } };
  }

  async function createJoinLink(actorId: string, teamId: string, input: { role?: unknown; expiresInDays?: unknown }): Promise<TeamResult<{ link: { id: string; token: string; role: string; createdAt: string; expiresAt: string; revokedAt: null } }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以创建邀请链接");
    const role = input.role === "viewer" ? "viewer" : "member";
    const days = Math.max(1, Math.min(30, Number(input.expiresInDays) || 7));
    const token = crypto.randomBytes(18).toString("base64url");
    const id = uid("jlink");
    const at = now();
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await deps.teams.createJoinLink({ id, teamId, token, role, by: access.value.actorId, at, expiresAt });
    await deps.events.record(access.value.actorId, "team.join_link.created", { team: teamId, link: id, role, days }, at);
    return { ok: true, value: { link: { id, token, role, createdAt: at, expiresAt, revokedAt: null } } };
  }

  async function listJoinLinks(actorId: string, teamId: string): Promise<TeamResult<{ links: Array<{ id: string; token: string; role: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; active: boolean }> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以查看邀请链接");
    const rows = await deps.teams.joinLinks(teamId);
    return {
      ok: true,
      value: {
        links: rows.map((row) => ({
          id: row.id,
          token: row.token,
          role: row.role,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          revokedAt: row.revoked_at,
          active: activeJoinLink(row)
        }))
      }
    };
  }

  async function revokeJoinLink(actorId: string, teamId: string, linkId: string): Promise<TeamResult<{ ok: true; revoked: true }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以撤销邀请链接");
    await deps.teams.revokeJoinLink(teamId, linkId, now());
    await deps.events.record(access.value.actorId, "team.join_link.revoked", { team: teamId, link: linkId }, now());
    return { ok: true, value: { ok: true, revoked: true } };
  }

  /* Public preview so the login page can name the team before signing in. */
  async function previewJoinLink(token: string): Promise<TeamResult<{ team: { id: string; name: string }; role: string; requiresApproval: boolean; expiresAt: string | null }>> {
    const link = await deps.teams.joinLink(token);
    if (!activeJoinLink(link)) return refused(404, "not_found", "邀请链接已失效");
    const team = await deps.teams.byId(link!.team_id);
    if (!team) return refused(404, "not_found", "团队不存在");
    return {
      ok: true,
      value: {
        team: { id: team.id, name: team.name },
        role: link!.role,
        requiresApproval: team.join_approval === 1,
        expiresAt: link!.expires_at
      }
    };
  }

  async function acceptJoinLink(actorId: string, token: string): Promise<TeamResult<JoinOutcome>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const link = await deps.teams.joinLink(token);
    if (!activeJoinLink(link)) return refused(404, "not_found", "邀请链接已失效");
    const team = await deps.teams.byId(link!.team_id);
    if (!team) return refused(404, "not_found", "团队不存在");
    const teamName = { id: team.id, name: team.name };
    const mine = await deps.teams.memberRole(team.id, actorId);
    if (mine) return { ok: true, value: { status: 200, body: { joined: true, pending: false, role: mine.role, team: teamName } } };
    const current = await deps.teams.members(team.id);
    if (team.seat_limit > 0 && current.length >= team.seat_limit) {
      return refused(403, "seat_limit", "团队席位已满，请联系管理员");
    }
    if (team.join_approval === 1) {
      const pending = await deps.teams.pendingRequest(team.id, actorId);
      if (pending) return { ok: true, value: { status: 200, body: { joined: false, pending: true, requestId: pending.id, team: teamName } } };
      const request = await deps.teams.createRequest(uid("req"), team.id, actorId, now());
      await deps.events.record(actorId, "team.join.requested", { team: team.id, link: link!.id }, now());
      await notifyJoinRequest(team.id, actorId);
      return { ok: true, value: { status: 201, body: { joined: false, pending: true, requestId: request.id, team: teamName } } };
    }
    const role = link!.role === "viewer" ? "viewer" : "member";
    await deps.teams.addMember(team.id, actorId, role);
    await deps.events.record(actorId, "team.member.joined", { team: team.id, link: link!.id, role }, now());
    return { ok: true, value: { status: 200, body: { joined: true, pending: false, role, team: teamName } } };
  }

  /* Registration through a join link: the invite gets the new account into the
     team, unless approval is on, in which case it becomes a join request. */
  async function registerWithJoinLink(input: { joinToken: string; account: unknown; password: unknown; name?: unknown; meta?: { ip?: string; userAgent?: string } }): Promise<TeamResult<SessionResult>> {
    const link = await deps.teams.joinLink(input.joinToken);
    if (!activeJoinLink(link)) return refused(404, "not_found", "邀请链接已失效");
    const team = await deps.teams.byId(link!.team_id);
    if (!team) return refused(404, "not_found", "团队不存在");
    const account = normalizeAccount(input.account);
    if (!validAccount(account)) return refused(400, "invalid_account", "请输入有效的邮箱或手机号");
    if (await deps.users.byAccount(account)) {
      return refused(409, "account_taken", "账号已经注册，请直接登录后再接受邀请");
    }
    let invite = await deps.teams.pendingInviteFor(account);
    let tempInviteId = "";
    if (!invite) {
      tempInviteId = uid("inv");
      const role = link!.role === "viewer" ? "viewer" : "member";
      await deps.teams.invite({ id: tempInviteId, teamId: team.id, account, role, by: null, at: now() });
      invite = await deps.teams.pendingInviteFor(account);
    }
    const result = await deps.auth.register(input.account, input.password, input.name, input.meta);
    if (deps.auth.isFailure(result)) {
      if (tempInviteId) await deps.teams.removeInvite(team.id, tempInviteId);
      const status = result.error === "account_taken" ? 409 : result.error === "registration_closed" ? 403 : 400;
      return refused(status, result.error, result.message);
    }
    if (team.join_approval === 1) {
      await deps.teams.removeMember(team.id, result.user.id);
      const request = await deps.teams.createRequest(uid("req"), team.id, result.user.id, now());
      await deps.events.record(result.user.id, "team.join.requested", { team: team.id, link: link!.id }, now());
      const current = await deps.teams.members(team.id);
      const targets = current
        .filter((member) => member.role === "owner" || member.role === "admin")
        .map((member) => member.userId);
      if (targets.length) {
        await deps.notifier.notify(targets, {
          kind: "team.join.requested",
          payload: {
            teamId: team.id,
            teamName: team.name,
            by: result.user.name || account,
            userId: result.user.id,
            requestId: request.id
          }
        });
      }
      return {
        ok: true,
        value: { ...result, team: { id: team.id, name: team.name }, joinPending: true }
      };
    }
    return {
      ok: true,
      value: { ...result, team: { id: team.id, name: team.name }, joinPending: false }
    };
  }

  /* Which team member has which role in each project. */
  async function accessMatrix(actorId: string, teamId: string): Promise<TeamResult<{ members: Array<{ userId: string; name: string; account: string; role: string }>; projects: Array<{ id: string; name: string; type: string; creator: string | null; members: Array<{ userId: string; role: string }> }> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以查看项目访问");
    const rows = await deps.teams.members(teamId);
    const teamProjects = await deps.projects.forTeam(teamId);
    const projects = [];
    for (const project of teamProjects) {
      const projectMembers = await deps.projects.projectMembers(project.id);
      projects.push({
        id: project.id,
        name: project.name,
        type: project.type,
        creator: project.creator,
        members: projectMembers.map((member) => ({ userId: member.userId, role: member.role }))
      });
    }
    return {
      ok: true,
      value: {
        members: rows.map((member) => ({
          userId: member.userId,
          name: member.name,
          account: member.account,
          role: member.role
        })),
        projects
      }
    };
  }

  /* Cross-project audit for operators: project events remain after a project is purged. */
  async function audit(actorId: string, teamId: string, query: { actor?: unknown; kind?: unknown; project?: unknown; from?: unknown; to?: unknown; limit?: unknown; offset?: unknown }): Promise<TeamResult<{ events: ReturnType<typeof publicEvent>[]; actors: Array<{ userId: string; name: string; account: string; role: string }>; projects: Array<{ id: string; name: string }>; total: number; limit: number; offset: number; hasMore: boolean }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以查看系统审计");
    const filters = {
      actor: query.actor ? String(query.actor) : "",
      kind: query.kind ? String(query.kind) : "",
      project: query.project ? String(query.project) : "",
      from: query.from ? String(query.from) : "",
      to: query.to ? String(query.to) : ""
    };
    const limit = Math.max(1, Math.min(500, Number(query.limit) || 50));
    const offset = Math.max(0, Number(query.offset) || 0);
    const rows = await deps.events.listTeam(teamId, { ...filters, limit, offset });
    const total = await deps.events.countTeam(teamId, filters);
    const rowsMembers = await deps.teams.members(teamId);
    const teamProjects = await deps.projects.forTeamAudit(teamId);
    return {
      ok: true,
      value: {
        events: rows.map(publicEvent),
        actors: rowsMembers.map((member) => ({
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
      }
    };
  }

  async function listRequests(actorId: string, teamId: string, statusRaw?: unknown): Promise<TeamResult<{ requests: Awaited<ReturnType<typeof deps.teams.requests>> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以查看加入申请");
    const status = String(statusRaw || "pending");
    return { ok: true, value: { requests: await deps.teams.requests(teamId, status) } };
  }

  async function decideRequest(actorId: string, teamId: string, requestId: string, approve: boolean): Promise<TeamResult<{ ok: true; status: "approved" | "rejected" }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以处理加入申请");
    const request = await deps.teams.requestInTeam(teamId, requestId);
    if (!request) return refused(404, "not_found", "申请不存在");
    if (request.status !== "pending") return refused(409, "already_decided", "这条申请已经处理过了");
    if (approve) await deps.teams.addMember(teamId, request.user_id, "member");
    const status = approve ? "approved" : "rejected";
    await deps.teams.decideRequest(teamId, requestId, status, access.value.actorId, now());
    await deps.events.record(access.value.actorId, approve ? "team.join.approved" : "team.join.rejected", { team: teamId, userId: request.user_id }, now());
    return { ok: true, value: { ok: true, status } };
  }

  /* An existing account joins right away; an unknown one gets a pending invitation. */
  async function inviteMember(actorId: string, teamId: string, input: { account?: unknown; role?: unknown }): Promise<TeamResult<{ member: { userId: string; name: string; account: string; role: string; joinedAt: string } } | { invite: { id: string; account: string; role: string; createdAt: string } }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以邀请成员");
    const account = normalizeAccount(input.account);
    const role = ASSIGNABLE.indexOf(String(input.role || "member")) > -1 ? String(input.role) : "member";
    if (!validAccount(account)) return refused(400, "invalid_account", "请输入有效的邮箱或手机号");
    const existing = await deps.users.byAccount(account);
    if (existing) {
      if (await deps.teams.memberRole(teamId, existing.id)) {
        return refused(409, "already_member", "这个人已经是团队成员了");
      }
      await deps.teams.addMember(teamId, existing.id, role);
      await deps.events.record(access.value.actorId, "team.member.added", { team: teamId, userId: existing.id, role }, now());
      return {
        ok: true,
        value: {
          member: { userId: existing.id, name: existing.name, account: existing.account, role, joinedAt: now() }
        }
      };
    }
    const pending = await deps.teams.invites(teamId);
    if (pending.some((invite) => invite.account === account)) {
      return refused(409, "already_invited", "已经邀请过这个账号了");
    }
    const id = uid("inv");
    const at = now();
    await deps.teams.invite({ id, teamId, account, role, by: access.value.actorId, at });
    await deps.events.record(access.value.actorId, "team.invite.created", { team: teamId, account, role }, at);
    return { ok: true, value: { invite: { id, account, role, createdAt: at } } };
  }

  async function changeMemberRole(actorId: string, teamId: string, targetUserId: string, rawRole: unknown): Promise<TeamResult<{ ok: true; role: string }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以改角色");
    const role = String(rawRole || "");
    if (ASSIGNABLE.indexOf(role) === -1) return refused(400, "bad_role", "角色只能是 admin、member 或 viewer");
    const target = await deps.teams.memberRole(teamId, targetUserId);
    if (!target) return refused(404, "not_found", "这个人不在团队里");
    if (target.role === "owner") return refused(403, "forbidden", "不能修改所有者的角色");
    if (access.value.rank <= RANK[target.role]) return refused(403, "forbidden", "只能修改比自己权限低的成员");
    await deps.teams.setRole(teamId, targetUserId, role);
    await deps.events.record(access.value.actorId, "team.member.role", { team: teamId, userId: targetUserId, role }, now());
    return { ok: true, value: { ok: true, role } };
  }

  async function removeMember(actorId: string, teamId: string, targetUserId: string): Promise<TeamResult<{ ok: true }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以移除成员");
    const target = await deps.teams.memberRole(teamId, targetUserId);
    if (!target) return refused(404, "not_found", "这个人不在团队里");
    if (target.role === "owner") {
      if ((await deps.teams.ownerCount(teamId)) <= 1) return refused(409, "last_owner", "团队至少要有 1 位所有者");
      return refused(403, "forbidden", "不能移除所有者");
    }
    if (access.value.rank <= RANK[target.role]) return refused(403, "forbidden", "只能移除比自己权限低的成员");
    await deps.teams.removeMember(teamId, targetUserId);
    await deps.events.record(access.value.actorId, "team.member.removed", { team: teamId, userId: targetUserId }, now());
    return { ok: true, value: { ok: true } };
  }

  async function listInvites(actorId: string, teamId: string): Promise<TeamResult<{ invites: Array<{ id: string; account: string; role: string; invitedBy: string | null; createdAt: string }> }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以查看邀请");
    const rows = await deps.teams.invites(teamId);
    return {
      ok: true,
      value: {
        invites: rows.map((row) => ({
          id: row.id,
          account: row.account,
          role: row.role,
          invitedBy: row.invited_by,
          createdAt: row.created_at
        }))
      }
    };
  }

  async function cancelInvite(actorId: string, teamId: string, inviteId: string): Promise<TeamResult<{ ok: true }>> {
    const access = await accessFor(actorId, teamId);
    if (!access.ok) return access;
    if (access.value.rank < RANK.admin) return refused(403, "forbidden", "只有管理员可以撤销邀请");
    await deps.teams.removeInvite(teamId, inviteId);
    await deps.events.record(access.value.actorId, "team.invite.cancelled", { team: teamId, invite: inviteId }, now());
    return { ok: true, value: { ok: true } };
  }

  return {
    list,
    create,
    detail,
    updateSettings,
    transferOwner,
    members,
    listGroups,
    createGroup,
    renameGroup,
    deleteGroup,
    setMemberGroups,
    join,
    createJoinLink,
    listJoinLinks,
    revokeJoinLink,
    previewJoinLink,
    acceptJoinLink,
    registerWithJoinLink,
    accessMatrix,
    audit,
    listRequests,
    decideRequest,
    inviteMember,
    changeMemberRole,
    removeMember,
    listInvites,
    cancelInvite
  };
}

export type TeamService = ReturnType<typeof createTeamService>;
