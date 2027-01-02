import crypto from "node:crypto";
import { now, uid } from "../db";
import { normalizeAccount, validAccount, displayName } from "./auth";
import type { Config } from "../config";
import type { usersRepo } from "../repositories/users";
import type { teamsRepo } from "../repositories/projects";
import type { eventsRepo } from "../repositories/collab";
import type { TeamRow } from "../types";

/* SCIM 2.0 provisioning for one team: Users map to team members (passwordless; sign in through SSO) and Groups map
   to team user groups. A static bearer token guards the endpoints; SCIM_TEAM_ID picks the team. */

export type ScimFailure = { status: number; detail: string; scimType?: string };
export type ScimResult<T> = ({ ok: true; value: T } | { ok: false; failure: ScimFailure });

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const SP_CONFIG_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
const RESOURCE_TYPE_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:ResourceType";
const SCHEMA_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Schema";
const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
const SCIM_ACCEPT = "application/scim+json";

interface TeamMemberView {
  userId: string;
  name: string;
  account: string;
  role: string;
  lastSeenAt: string | null;
  joinedAt: string;
  groups: string[];
}

function refused<T = never>(status: number, detail: string, scimType?: string): ScimResult<T> {
  return { ok: false, failure: { status, detail, scimType } };
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    /* Compare constant-time against itself so length differences still cost similar work. */
    crypto.timingSafeEqual(left, left);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function parsePaging(query: { startIndex?: unknown; count?: unknown }) {
  let startIndex = Number.parseInt(String(query.startIndex == null ? "" : query.startIndex), 10);
  if (!Number.isFinite(startIndex) || startIndex < 1) startIndex = 1;
  let count = Number.parseInt(String(query.count == null ? "" : query.count), 10);
  if (!Number.isFinite(count) || count < 0) count = 100;
  count = Math.min(200, count);
  return { startIndex, count };
}

function listResponse<T>(resources: T[], total: number, startIndex: number, count: number) {
  return {
    schemas: [LIST_SCHEMA],
    totalResults: total,
    startIndex,
    itemsPerPage: Math.min(resources.length, count),
    Resources: resources
  };
}

export function createScimService(deps: {
  config: Config;
  users: ReturnType<typeof usersRepo>;
  teams: ReturnType<typeof teamsRepo>;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
}) {
  const { config, users, teams, events } = deps;

  function enabled(): boolean {
    return Boolean(config.scimToken);
  }

  function roleForProvisioning(): string {
    return ["admin", "member", "viewer"].indexOf(config.scimRole) > -1 ? config.scimRole : "member";
  }

  function authorize(header: unknown): { ok: true } | { ok: false; status: number; detail: string; challenge?: string } {
    if (!enabled()) return { ok: false, status: 404, detail: "SCIM 未启用" };
    const match = /^Bearer\s+(.+)$/i.exec(String(header || "").trim());
    if (!match || !safeEqual(match[1], config.scimToken)) {
      return { ok: false, status: 401, detail: "SCIM Token 无效", challenge: "Bearer" };
    }
    return { ok: true };
  }

  async function teamForScim(): Promise<ScimResult<TeamRow>> {
    if (!enabled()) return refused(404, "SCIM 未启用");
    const configured = String(config.scimTeamId || "").trim();
    if (configured) {
      const found = await teams.byId(configured);
      if (!found) return refused(503, "SCIM_TEAM_ID 指向的团队不存在");
      return { ok: true, value: found };
    }
    const all = await teams.all();
    if (all.length === 1) return { ok: true, value: all[0] };
    return refused(503, "服务器有多个团队，请设置 SCIM_TEAM_ID 指定 SCIM 管理的团队");
  }

  function userResource(teamId: string, user: { id: string; account: string; name: string; created_at: string; last_seen_at: string | null }, role: string, active = true) {
    return {
      schemas: [USER_SCHEMA],
      id: user.id,
      userName: user.account,
      displayName: user.name,
      name: { formatted: user.name },
      active,
      emails: [{ value: user.account, primary: true }],
      roles: role ? [{ value: role, primary: true }] : [],
      meta: {
        resourceType: "User",
        created: user.created_at,
        lastModified: user.last_seen_at || user.created_at,
        location: "/scim/v2/Users/" + encodeURIComponent(user.id)
      },
      "urn:ietf:params:scim:schemas:extension:lantu:2.0:User": { teamId, role, active }
    };
  }

  function memberToResource(teamId: string, member: TeamMemberView) {
    return userResource(teamId, {
      id: member.userId,
      account: member.account,
      name: member.name,
      created_at: member.joinedAt,
      last_seen_at: member.lastSeenAt
    }, member.role, true);
  }

  async function findMember(teamId: string, userId: string) {
    const members = await teams.members(teamId);
    return (members as TeamMemberView[]).find((member) => member.userId === userId) || null;
  }

  function parseUserName(body: Record<string, unknown>): string {
    if (typeof body.userName === "string" && body.userName.trim()) return normalizeAccount(body.userName);
    if (Array.isArray(body.emails)) {
      const primary = (body.emails as any[]).find((item) => item && item.primary && typeof item.value === "string") ||
        (body.emails as any[]).find((item) => item && typeof item.value === "string");
      if (primary) return normalizeAccount(primary.value);
    }
    return "";
  }

  function parseDisplayName(body: Record<string, unknown>, fallback: string): string {
    if (typeof body.displayName === "string" && body.displayName.trim()) return body.displayName.replace(/\s+/g, " ").trim().slice(0, 60);
    const name = body.name && typeof body.name === "object" ? body.name as Record<string, unknown> : null;
    if (name) {
      if (typeof name.formatted === "string" && name.formatted.trim()) return name.formatted.replace(/\s+/g, " ").trim().slice(0, 60);
      const joined = [name.givenName, name.familyName].filter((part) => typeof part === "string" && part.trim()).join(" ").trim();
      if (joined) return joined.slice(0, 60);
    }
    return fallback;
  }

  function parseBool(value: unknown, fallback: boolean): boolean {
    if (value === undefined || value === null) return fallback;
    if (typeof value === "boolean") return value;
    return !/^(false|0|no|off)$/i.test(String(value).trim());
  }

  async function listUsers(query: { filter?: unknown; startIndex?: unknown; count?: unknown }): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const { startIndex, count } = parsePaging(query);
    let rows = (await teams.members(team.value.id)) as TeamMemberView[];
    const filter = typeof query.filter === "string" ? query.filter.trim() : "";
    if (filter) {
      const userNameMatch = /^userName\s+eq\s+"((?:[^"\\]|\\.)*)"$/i.exec(filter);
      if (userNameMatch) {
        const wanted = normalizeAccount(userNameMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
        rows = rows.filter((member) => normalizeAccount(member.account) === wanted);
      } else {
        const activeMatch = /^active\s+eq\s+(true|false)$/i.exec(filter);
        if (activeMatch) {
          if (/^false$/i.test(activeMatch[1])) rows = [];
        } else {
          return refused(400, "不支持的 SCIM 过滤表达式", "invalidFilter");
        }
      }
    }
    rows = rows.slice().sort((a, b) => a.account.localeCompare(b.account));
    const total = rows.length;
    const page = count === 0 ? [] : rows.slice(startIndex - 1, startIndex - 1 + count);
    return { ok: true, value: listResponse(page.map((member) => memberToResource(team.value.id, member)), total, startIndex, count) };
  }

  async function getUser(id: string): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const member = await findMember(team.value.id, id);
    if (!member) return refused(404, "SCIM 用户不存在");
    return { ok: true, value: memberToResource(team.value.id, member) };
  }

  async function createUser(body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM User 对象");
    const input = body as Record<string, unknown>;
    if (parseBool(input.active, true) === false) return refused(400, "创建用户时 active 必须为 true", "invalidValue");
    const account = parseUserName(input);
    if (!validAccount(account)) return refused(400, "userName 不是有效的邮箱或账号", "invalidValue");
    const role = roleForProvisioning();
    let user = await users.byAccount(account);
    if (user) {
      const member = await teams.memberRole(team.value.id, user.id);
      if (member) return refused(409, "这个账号已经在团队里了", "uniqueness");
      await teams.addMember(team.value.id, user.id, role);
      await events.record(null, "scim.user.added", { userId: user.id, account, role }, now(), null, { teamId: team.value.id });
      const added = await findMember(team.value.id, user.id);
      return { ok: true, value: memberToResource(team.value.id, added || {
        userId: user.id, name: user.name, account: user.account, role, lastSeenAt: user.last_seen_at, joinedAt: now(), groups: []
      }) };
    }
    const createdAt = now();
    const name = parseDisplayName(input, displayName(account));
    const created = await users.create({
      id: uid("user"),
      account,
      name,
      createdAt,
      salt: "",
      hash: ""
    });
    await teams.addMember(team.value.id, created.id, role);
    await events.record(null, "scim.user.created", { userId: created.id, account, role }, createdAt, null, { teamId: team.value.id });
    const member: TeamMemberView = {
      userId: created.id,
      name: created.name,
      account: created.account,
      role,
      lastSeenAt: created.last_seen_at,
      joinedAt: createdAt,
      groups: []
    };
    return { ok: true, value: memberToResource(team.value.id, member) };
  }

  async function updateUserInternal(teamId: string, id: string, patch: { active?: boolean; displayName?: string; userName?: string }): Promise<ScimResult<Record<string, unknown>>> {
    const user = await users.byId(id);
    if (!user) return refused(404, "SCIM 用户不存在");
    const member = await findMember(teamId, id);
    if (!member && patch.active !== true) return refused(404, "SCIM 用户不存在");
    let account = user.account;
    if (patch.userName !== undefined && patch.userName !== user.account) {
      const nextAccount = normalizeAccount(patch.userName);
      if (!validAccount(nextAccount)) return refused(400, "userName 不是有效的邮箱或账号", "invalidValue");
      const conflict = await users.byAccount(nextAccount);
      if (conflict && conflict.id !== id) return refused(409, "userName 已被占用", "uniqueness");
      account = nextAccount;
    }
    const name = patch.displayName !== undefined
      ? (patch.displayName.replace(/\s+/g, " ").trim().slice(0, 60) || user.name)
      : user.name;
    if (account !== user.account || name !== user.name) {
      await users.updateProfile(id, { account: account !== user.account ? account : undefined, name: name !== user.name ? name : undefined });
      await events.record(null, "scim.user.updated", { userId: id, account }, now(), null, { teamId });
    }
    let role = member ? member.role : roleForProvisioning();
    let active = Boolean(member);
    if (patch.active === false) {
      if (member) {
        if (member.role === "owner") return refused(400, "不能通过 SCIM 停用团队所有者", "invalidValue");
        await teams.removeMember(teamId, id);
        await events.record(null, "scim.user.deactivated", { userId: id, account }, now(), null, { teamId });
      }
      active = false;
      role = "";
    } else if (patch.active === true) {
      if (!member) {
        await teams.addMember(teamId, id, roleForProvisioning());
        role = roleForProvisioning();
        await events.record(null, "scim.user.reactivated", { userId: id, account, role }, now(), null, { teamId });
      }
      active = true;
    }
    return {
      ok: true,
      value: userResource(teamId, {
        id,
        account,
        name,
        created_at: user.created_at,
        last_seen_at: user.last_seen_at
      }, active ? role : "", active)
    };
  }

  async function replaceUser(id: string, body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM User 对象");
    const input = body as Record<string, unknown>;
    const patch: { active: boolean; displayName?: string; userName?: string } = { active: parseBool(input.active, true) };
    if (typeof input.userName === "string" && input.userName.trim()) patch.userName = input.userName;
    patch.displayName = parseDisplayName(input, "");
    return updateUserInternal(team.value.id, id, patch);
  }

  async function patchUser(id: string, body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM PatchOp 对象");
    const input = body as Record<string, unknown>;
    const operations = Array.isArray(input.Operations) ? input.Operations : Array.isArray(input.operations) ? input.operations : null;
    if (!operations) return refused(400, "缺少 Operations", "invalidSyntax");
    const patch: { active?: boolean; displayName?: string; userName?: string } = {};
    for (const rawOp of operations) {
      if (!rawOp || typeof rawOp !== "object") continue;
      const op = rawOp as Record<string, unknown>;
      const action = String(op.op || "").toLowerCase();
      if (["add", "replace", "remove"].indexOf(action) < 0) return refused(400, "不支持的 PATCH 操作：" + action, "invalidSyntax");
      const path = typeof op.path === "string" ? op.path.trim().toLowerCase() : "";
      const value = op.value;
      const assign = (key: string, val: unknown) => {
        if (key === "active") patch.active = action === "remove" ? false : parseBool(val, true);
        else if (key === "displayname" || key === "name.formatted") {
          if (action !== "remove") patch.displayName = String(val == null ? "" : val);
        } else if (key === "username") {
          if (action !== "remove") patch.userName = String(val == null ? "" : val);
        }
      };
      if (path) {
        assign(path, value);
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
          const lower = key.toLowerCase();
          if (lower === "name" && val && typeof val === "object") {
            const formatted = (val as Record<string, unknown>).formatted;
            if (formatted !== undefined) assign("name.formatted", formatted);
          } else {
            assign(lower, val);
          }
        }
      }
    }
    return updateUserInternal(team.value.id, id, patch);
  }

  async function deleteUser(id: string): Promise<ScimResult<{ ok: true }>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const member = await findMember(team.value.id, id);
    if (!member) return refused(404, "SCIM 用户不存在");
    if (member.role === "owner") return refused(400, "不能通过 SCIM 删除团队所有者", "invalidValue");
    await teams.removeMember(team.value.id, id);
    await events.record(null, "scim.user.deleted", { userId: id, account: member.account }, now(), null, { teamId: team.value.id });
    return { ok: true, value: { ok: true } };
  }

  function groupResource(teamId: string, group: { id: string; name: string; created_at?: string; createdAt?: string }, userIds: string[], memberMap: Map<string, TeamMemberView>) {
    const created = group.createdAt || group.created_at || "";
    return {
      schemas: [GROUP_SCHEMA],
      id: group.id,
      displayName: group.name,
      members: userIds.map((userId) => ({
        value: userId,
        display: (memberMap.get(userId) || ({} as TeamMemberView)).name || "",
        $ref: "/scim/v2/Users/" + encodeURIComponent(userId)
      })),
      meta: {
        resourceType: "Group",
        created,
        lastModified: created,
        location: "/scim/v2/Groups/" + encodeURIComponent(group.id)
      },
      "urn:ietf:params:scim:schemas:extension:lantu:2.0:Group": { teamId }
    };
  }

  async function groupContext(teamId: string) {
    const members = (await teams.members(teamId)) as TeamMemberView[];
    const memberMap = new Map(members.map((member) => [member.userId, member]));
    const groupRows = await teams.groupMembers(teamId);
    return { memberMap, groupRows };
  }

  function memberIdsFor(groupRows: Array<{ groupId: string; userId: string }>, groupId: string): string[] {
    return groupRows.filter((row) => row.groupId === groupId).map((row) => row.userId);
  }

  function parseGroupMemberIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => typeof item === "string" ? item : item && typeof item === "object" ? String((item as Record<string, unknown>).value || "") : "")
      .filter(Boolean);
  }

  async function listGroups(query: { filter?: unknown; startIndex?: unknown; count?: unknown }): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const { startIndex, count } = parsePaging(query);
    const { memberMap, groupRows } = await groupContext(team.value.id);
    let groups = await teams.groups(team.value.id);
    const filter = typeof query.filter === "string" ? query.filter.trim() : "";
    if (filter) {
      const match = /^displayName\s+eq\s+"((?:[^"\\]|\\.)*)"$/i.exec(filter);
      if (!match) return refused(400, "不支持的 SCIM 过滤表达式", "invalidFilter");
      const wanted = match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").toLowerCase();
      groups = groups.filter((group) => group.name.toLowerCase() === wanted);
    }
    const total = groups.length;
    const page = count === 0 ? [] : groups.slice(startIndex - 1, startIndex - 1 + count);
    return {
      ok: true,
      value: listResponse(page.map((group) => groupResource(team.value.id, group, memberIdsFor(groupRows, group.id), memberMap)), total, startIndex, count)
    };
  }

  async function getGroup(id: string): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const group = await teams.groupInTeam(team.value.id, id);
    if (!group) return refused(404, "SCIM 用户组不存在");
    const { memberMap, groupRows } = await groupContext(team.value.id);
    return { ok: true, value: groupResource(team.value.id, group, memberIdsFor(groupRows, id), memberMap) };
  }

  async function createGroup(body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM Group 对象");
    const input = body as Record<string, unknown>;
    const name = String(input.displayName || "").replace(/\s+/g, " ").trim();
    if (!name) return refused(400, "displayName 不能为空", "invalidValue");
    if (name.length > 30) return refused(400, "displayName 最长 30 个字符", "invalidValue");
    const existing = await teams.groups(team.value.id);
    if (existing.some((group) => group.name === name)) return refused(409, "已经有同名的用户组了", "uniqueness");
    const wanted = [...new Set(parseGroupMemberIds(input.members))];
    const { memberMap } = await groupContext(team.value.id);
    const invalid = wanted.filter((id) => !memberMap.has(id));
    if (invalid.length) return refused(400, "成员不在团队里：" + invalid.join(", "), "invalidValue");
    const createdAt = now();
    const group = await teams.createGroup(uid("grp"), team.value.id, name, createdAt);
    await teams.setGroupMembers(team.value.id, group.id, wanted);
    await events.record(null, "scim.group.created", { groupId: group.id, name, members: wanted.length }, createdAt, null, { teamId: team.value.id });
    const { groupRows } = await groupContext(team.value.id);
    return { ok: true, value: groupResource(team.value.id, group, memberIdsFor(groupRows, group.id), memberMap) };
  }

  async function updateGroupInternal(teamId: string, id: string, patch: { name?: string; members?: string[] }): Promise<ScimResult<Record<string, unknown>>> {
    const group = await teams.groupInTeam(teamId, id);
    if (!group) return refused(404, "SCIM 用户组不存在");
    let name = group.name;
    if (patch.name !== undefined) {
      const trimmed = patch.name.replace(/\s+/g, " ").trim();
      if (!trimmed) return refused(400, "displayName 不能为空", "invalidValue");
      if (trimmed.length > 30) return refused(400, "displayName 最长 30 个字符", "invalidValue");
      const existing = await teams.groups(teamId);
      if (existing.some((item) => item.id !== id && item.name === trimmed)) return refused(409, "已经有同名的用户组了", "uniqueness");
      name = trimmed;
      if (name !== group.name) await teams.renameGroup(teamId, id, name);
    }
    const { memberMap, groupRows } = await groupContext(teamId);
    if (patch.members !== undefined) {
      const wanted = [...new Set(patch.members)];
      const invalid = wanted.filter((userId) => !memberMap.has(userId));
      if (invalid.length) return refused(400, "成员不在团队里：" + invalid.join(", "), "invalidValue");
      await teams.setGroupMembers(teamId, id, wanted);
    }
    if (patch.name !== undefined || patch.members !== undefined) {
      await events.record(null, "scim.group.updated", { groupId: id, name, members: patch.members === undefined ? undefined : patch.members.length }, now(), null, { teamId });
    }
    const currentRows = patch.members !== undefined ? await teams.groupMembers(teamId) : groupRows;
    return { ok: true, value: groupResource(teamId, { id, name, created_at: group.created_at }, memberIdsFor(currentRows, id), memberMap) };
  }

  async function replaceGroup(id: string, body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM Group 对象");
    const input = body as Record<string, unknown>;
    return updateGroupInternal(team.value.id, id, {
      name: typeof input.displayName === "string" ? input.displayName : undefined,
      members: input.members === undefined ? undefined : parseGroupMemberIds(input.members)
    });
  }

  async function patchGroup(id: string, body: unknown): Promise<ScimResult<Record<string, unknown>>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    if (!body || typeof body !== "object" || Array.isArray(body)) return refused(400, "请求体必须是 SCIM PatchOp 对象");
    const input = body as Record<string, unknown>;
    const operations = Array.isArray(input.Operations) ? input.Operations : Array.isArray(input.operations) ? input.operations : null;
    if (!operations) return refused(400, "缺少 Operations", "invalidSyntax");
    const group = await teams.groupInTeam(team.value.id, id);
    if (!group) return refused(404, "SCIM 用户组不存在");
    const { groupRows } = await groupContext(team.value.id);
    let name: string | undefined;
    let members: string[] | undefined = memberIdsFor(groupRows, id);
    for (const rawOp of operations) {
      if (!rawOp || typeof rawOp !== "object") continue;
      const op = rawOp as Record<string, unknown>;
      const action = String(op.op || "").toLowerCase();
      if (["add", "replace", "remove"].indexOf(action) < 0) return refused(400, "不支持的 PATCH 操作：" + action, "invalidSyntax");
      const path = typeof op.path === "string" ? op.path.trim() : "";
      const lower = path.toLowerCase();
      if (lower === "displayname") {
        if (action !== "remove") name = String(op.value == null ? "" : op.value);
      } else if (lower === "members" || lower.startsWith("members[")) {
        if (lower.startsWith("members[") && lower.indexOf("value eq") > -1) {
          const match = /value\s+eq\s+"([^"]+)"/i.exec(path);
          if (match) {
            const target = match[1];
            members = action === "remove" ? (members || []).filter((userId) => userId !== target) : [...(members || []), target];
          }
        } else if (action === "remove") {
          const removeIds = new Set(parseGroupMemberIds(op.value));
          members = (members || []).filter((userId) => !removeIds.has(userId));
        } else {
          const incoming = parseGroupMemberIds(op.value);
          members = action === "add" ? [...new Set([...(members || []), ...incoming])] : incoming;
        }
      } else if (!path && op.value && typeof op.value === "object" && !Array.isArray(op.value)) {
        const value = op.value as Record<string, unknown>;
        if (value.displayName !== undefined) name = String(value.displayName);
        if (value.members !== undefined) {
          const incoming = parseGroupMemberIds(value.members);
          members = action === "add" ? [...new Set([...(members || []), ...incoming])] : incoming;
        }
      }
    }
    return updateGroupInternal(team.value.id, id, { name, members });
  }

  async function deleteGroup(id: string): Promise<ScimResult<{ ok: true }>> {
    const team = await teamForScim();
    if (!team.ok) return team;
    const group = await teams.groupInTeam(team.value.id, id);
    if (!group) return refused(404, "SCIM 用户组不存在");
    await teams.deleteGroup(team.value.id, id);
    await events.record(null, "scim.group.deleted", { groupId: id, name: group.name }, now(), null, { teamId: team.value.id });
    return { ok: true, value: { ok: true } };
  }

  function serviceProviderConfig(reqBase: string) {
    return {
      schemas: [SP_CONFIG_SCHEMA],
      documentationUri: reqBase + "/api/v1/docs",
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: "oauthbearer", name: "Bearer token", description: "Static SCIM_TOKEN bearer token" }],
      meta: { resourceType: "ServiceProviderConfig", location: "/scim/v2/ServiceProviderConfig" }
    };
  }

  function resourceTypes() {
    return {
      schemas: [LIST_SCHEMA],
      totalResults: 2,
      startIndex: 1,
      itemsPerPage: 2,
      Resources: [
        { schemas: [RESOURCE_TYPE_SCHEMA], id: "User", name: "User", endpoint: "/Users", schema: USER_SCHEMA, meta: { resourceType: "ResourceType", location: "/scim/v2/ResourceTypes/User" } },
        { schemas: [RESOURCE_TYPE_SCHEMA], id: "Group", name: "Group", endpoint: "/Groups", schema: GROUP_SCHEMA, meta: { resourceType: "ResourceType", location: "/scim/v2/ResourceTypes/Group" } }
      ]
    };
  }

  function schemas() {
    const userSchema = {
      schemas: [SCHEMA_SCHEMA],
      id: USER_SCHEMA,
      name: "User",
      attributes: [
        { name: "userName", type: "string", multiValued: false, required: true, uniqueness: "server" },
        { name: "displayName", type: "string", multiValued: false, required: false },
        { name: "active", type: "boolean", multiValued: false, required: false },
        { name: "emails", type: "complex", multiValued: true, required: false, subAttributes: [{ name: "value", type: "string", multiValued: false, required: false }, { name: "primary", type: "boolean", multiValued: false, required: false }] }
      ]
    };
    const groupSchema = {
      schemas: [SCHEMA_SCHEMA],
      id: GROUP_SCHEMA,
      name: "Group",
      attributes: [
        { name: "displayName", type: "string", multiValued: false, required: true },
        { name: "members", type: "complex", multiValued: true, required: false, subAttributes: [{ name: "value", type: "string", multiValued: false, required: false }, { name: "$ref", type: "reference", multiValued: false, required: false }] }
      ]
    };
    return { schemas: [LIST_SCHEMA], totalResults: 2, startIndex: 1, itemsPerPage: 2, Resources: [userSchema, groupSchema] };
  }

  return {
    enabled,
    authorize,
    teamForScim,
    listUsers,
    getUser,
    createUser,
    replaceUser,
    patchUser,
    deleteUser,
    listGroups,
    getGroup,
    createGroup,
    replaceGroup,
    patchGroup,
    deleteGroup,
    serviceProviderConfig,
    resourceTypes,
    schemas
  };
}

export type ScimService = ReturnType<typeof createScimService>;
export const SCIM_CONSTANTS = { USER_SCHEMA, GROUP_SCHEMA, LIST_SCHEMA, ERROR_SCHEMA, SCIM_ACCEPT };
