import { now } from "../db";
import { normalizeAccount } from "./auth";
import type { ProjectRow } from "../types";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { usersRepo } from "../repositories/users";
import type { eventsRepo } from "../repositories/collab";

/* Project-level members and roles. Team membership still grants access; these roles describe what each person may
   do inside one project. The page, the v1 API and, through it, the CLI and MCP run these same rules. */

export type ProjectMemberFailure = { status: number; code: string; message: string };
export type ProjectMemberResult<T> = ({ ok: true; value: T } | { ok: false; failure: ProjectMemberFailure });

const PROJECT_ROLES = ["manager", "editor", "viewer"];

interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

function refused<T = never>(status: number, code: string, message: string): ProjectMemberResult<T> {
  return { ok: false, failure: { status, code, message } };
}

export function createProjectMemberService(deps: {
  projects: Pick<ReturnType<typeof projectsRepo>,
    "access" | "projectMembers" | "projectMemberRole" | "addProjectMember" | "setProjectMemberRole" | "removeProjectMember">;
  teams: Pick<ReturnType<typeof teamsRepo>, "memberRole">;
  users: Pick<ReturnType<typeof usersRepo>, "byId" | "byAccount">;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
}) {
  async function canManage(userId: string, project: ProjectRow) {
    if (project.creator === userId) return true;
    const teamRole = await deps.teams.memberRole(project.team_id, userId);
    if (teamRole && (teamRole.role === "owner" || teamRole.role === "admin")) return true;
    const mine = await deps.projects.projectMemberRole(project.id, userId);
    return Boolean(mine && mine.role === "manager");
  }

  type ProjectAccess = { error: ProjectMemberResult<never> } | { project: ProjectRow };

  async function projectAccess(userId: string, projectId: string, level: "read" | "manage"): Promise<ProjectAccess> {
    if (!userId) return { error: refused(401, "unauthorized", "需要先登录") };
    const row = await deps.projects.access(userId, projectId);
    if (!row) return { error: refused(404, "not_found", "项目不存在或没有权限") };
    const teamAdmin = row.teamRole === "owner" || row.teamRole === "admin";
    const role = row.projectRole || "";
    const creator = row.creator === userId;
    const allowed = level === "read"
      ? teamAdmin || Boolean(role) || creator
      : teamAdmin || role === "manager" || creator;
    if (!allowed) return { error: refused(403, "forbidden", "没有这个项目的权限") };
    return { project: row as ProjectRow };
  }

  /* Members with their roles and what this account may do in the project. */
  async function list(actorId: string, projectId: string): Promise<ProjectMemberResult<{
    members: Awaited<ReturnType<ReturnType<typeof projectsRepo>["projectMembers"]>>;
    me: { role: string | null; canManage: boolean };
  }>> {
    const access = await projectAccess(actorId, projectId, "read");
    if ("error" in access) return access.error;
    const project = access.project;
    const mine = await deps.projects.projectMemberRole(project.id, actorId);
    if (!mine && project.creator) {
      await deps.projects.addProjectMember(project.id, project.creator, "manager", project.creator, project.created_at);
    }
    const members = await deps.projects.projectMembers(project.id);
    return {
      ok: true,
      value: {
        members,
        me: {
          role: (await deps.projects.projectMemberRole(project.id, actorId))?.role || null,
          canManage: await canManage(actorId, project)
        }
      }
    };
  }

  /* An existing account joins by user id or account; they have to be in the team already. */
  async function add(
    actorId: string,
    projectId: string,
    input: { userId?: unknown; account?: unknown; role?: unknown },
    meta?: RequestMeta
  ): Promise<ProjectMemberResult<{ member: { userId: string; name: string; account: string; role: string } }>> {
    const access = await projectAccess(actorId, projectId, "manage");
    if ("error" in access) return access.error;
    const project = access.project;
    const role = PROJECT_ROLES.indexOf(String(input.role || "viewer")) > -1 ? String(input.role) : "viewer";
    const target = input.userId
      ? await deps.users.byId(String(input.userId))
      : await deps.users.byAccount(normalizeAccount(input.account));
    if (!target) return refused(404, "not_found", "这个账号还没有注册");
    if (!(await deps.teams.memberRole(project.team_id, target.id))) {
      return refused(400, "not_team_member", "请先让对方加入团队，再添加为项目成员");
    }
    if (target.id === project.creator && role !== "manager") {
      return refused(403, "creator_protected", "项目创建者需要保留可管理权限");
    }
    await deps.projects.addProjectMember(project.id, target.id, role, actorId, now());
    await deps.events.record(actorId, "project.member.added", { project: project.id, userId: target.id, role }, now(), project.id, meta);
    return { ok: true, value: { member: { userId: target.id, name: target.name, account: target.account, role } } };
  }

  /* Adds several team members at once; the creator and non-team-members are skipped. */
  async function batchAdd(
    actorId: string,
    projectId: string,
    input: { userIds?: unknown; role?: unknown },
    meta?: RequestMeta
  ): Promise<ProjectMemberResult<{ ok: true; added: number; skipped: number; role: string }>> {
    const access = await projectAccess(actorId, projectId, "manage");
    if ("error" in access) return access.error;
    const project = access.project;
    const role = PROJECT_ROLES.indexOf(String(input.role || "viewer")) > -1 ? String(input.role) : "viewer";
    const ids = Array.isArray(input.userIds) ? input.userIds.map(String).slice(0, 200) : [];
    if (!ids.length) return refused(400, "empty_selection", "请选择要添加的成员");
    let added = 0;
    let skipped = 0;
    for (const id of ids) {
      if (id === project.creator) {
        skipped += 1;
        continue;
      }
      const target = await deps.users.byId(id);
      if (!target || !(await deps.teams.memberRole(project.team_id, target.id))) {
        skipped += 1;
        continue;
      }
      await deps.projects.addProjectMember(project.id, target.id, role, actorId, now());
      added += 1;
    }
    await deps.events.record(actorId, "project.member.batch", { project: project.id, added, role }, now(), project.id, meta);
    return { ok: true, value: { ok: true, added, skipped, role } };
  }

  /* Removes several at once; the creator and people who are not members are skipped. */
  async function batchRemove(
    actorId: string,
    projectId: string,
    input: { userIds?: unknown },
    meta?: RequestMeta
  ): Promise<ProjectMemberResult<{ ok: true; removed: number; skipped: number }>> {
    const access = await projectAccess(actorId, projectId, "manage");
    if ("error" in access) return access.error;
    const project = access.project;
    const ids = Array.isArray(input.userIds) ? input.userIds.map(String).slice(0, 200) : [];
    if (!ids.length) return refused(400, "empty_selection", "请选择要移出的成员");
    let removed = 0;
    let skipped = 0;
    for (const id of ids) {
      if (project.creator === id) {
        skipped += 1;
        continue;
      }
      if (!(await deps.projects.projectMemberRole(project.id, id))) {
        skipped += 1;
        continue;
      }
      await deps.projects.removeProjectMember(project.id, id);
      removed += 1;
    }
    await deps.events.record(actorId, "project.member.batch_removed", { project: project.id, removed }, now(), project.id, meta);
    return { ok: true, value: { ok: true, removed, skipped } };
  }

  async function changeRole(
    actorId: string,
    projectId: string,
    targetUserId: string,
    rawRole: unknown,
    meta?: RequestMeta
  ): Promise<ProjectMemberResult<{ ok: true; role: string }>> {
    const access = await projectAccess(actorId, projectId, "manage");
    if ("error" in access) return access.error;
    const project = access.project;
    const role = String(rawRole || "");
    if (PROJECT_ROLES.indexOf(role) === -1) return refused(400, "bad_role", "角色只能是 manager、editor 或 viewer");
    if (!(await deps.projects.projectMemberRole(project.id, targetUserId))) return refused(404, "not_found", "这个人不是项目成员");
    if (project.creator === targetUserId && role !== "manager") {
      return refused(403, "creator_protected", "项目创建者需要保留可管理权限");
    }
    await deps.projects.setProjectMemberRole(project.id, targetUserId, role);
    await deps.events.record(actorId, "project.member.role", { project: project.id, userId: targetUserId, role }, now(), project.id, meta);
    return { ok: true, value: { ok: true, role } };
  }

  /* Anyone may leave on their own; removing someone else needs a project manager. */
  async function remove(
    actorId: string,
    projectId: string,
    targetUserId: string,
    meta?: RequestMeta
  ): Promise<ProjectMemberResult<{ ok: true }>> {
    const access = await projectAccess(actorId, projectId, "read");
    if ("error" in access) return access.error;
    const project = access.project;
    const self = actorId === targetUserId;
    if (!self && !(await canManage(actorId, project))) return refused(403, "forbidden", "只有项目管理员可以移除成员");
    if (project.creator === targetUserId) return refused(403, "creator_protected", "不能移除项目创建者");
    if (!(await deps.projects.projectMemberRole(project.id, targetUserId))) return refused(404, "not_found", "这个人不是项目成员");
    await deps.projects.removeProjectMember(project.id, targetUserId);
    await deps.events.record(actorId, self ? "project.member.left" : "project.member.removed", { project: project.id, userId: targetUserId }, now(), project.id, meta);
    return { ok: true, value: { ok: true } };
  }

  return { list, add, batchAdd, batchRemove, changeRole, remove };
}

export type ProjectMemberService = ReturnType<typeof createProjectMemberService>;
