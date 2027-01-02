import crypto from "node:crypto";
import { now, uid } from "../db";
import type { Config } from "../config";
import type { PublicTeam, PublicUser, UserRow } from "../types";

export function normalizeAccount(value: unknown): string {
  return String(value || "").trim().toLowerCase();
}

export function validAccount(account: string): boolean {
  const value = String(account || "").trim();
  if (!value || value.length < 2 || value.length > 120 || /\s/.test(value)) return false;
  if (value.includes("@")) return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
  if (/^1[3-9]\d{9}$/.test(value)) return true;
  return /^[A-Za-z0-9._-]{2,60}$/.test(value);
}

export function displayName(account: string): string {
  if (account.includes("@")) return account.split("@")[0] || "designer";
  if (/^1[3-9]\d{9}$/.test(account)) return "设计用户 " + account.slice(-4);
  return account.slice(0, 24) || "designer";
}

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

export function verifyPassword(password: string, saltHex: string, hashHex: string): boolean {
  try {
    const salt = Buffer.from(String(saltHex), "hex");
    const expected = Buffer.from(String(hashHex), "hex");
    if (!salt.length || !expected.length) return false;
    const actual = crypto.scryptSync(String(password), salt, expected.length, SCRYPT);
    return crypto.timingSafeEqual(actual, expected);
  } catch (error) {
    return false;
  }
}

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
}

interface AuthDeps {
  config: Config;
  users: ReturnType<typeof import("../repositories/users").usersRepo>;
  sessions: ReturnType<typeof import("../repositories/users").sessionsRepo>;
  teams: ReturnType<typeof import("../repositories/projects").teamsRepo>;
  events: ReturnType<typeof import("../repositories/collab").eventsRepo>;
}

export interface SessionResult {
  token: string;
  expiresAt: string;
  user: PublicUser;
  team: PublicTeam;
  joinPending?: boolean;
}

export interface AuthFailure {
  error: string;
  message: string;
  retryAfterMs?: number;
}

export function createAuth(deps: AuthDeps) {
  const { config, users, sessions, teams, events } = deps;
  const failures = new Map<string, { count: number; until: number }>();

  function publicUser(row: UserRow | null): PublicUser | null {
    if (!row) return null;
    return {
      id: row.id,
      account: row.account,
      name: row.name,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at
    };
  }

  async function teamFor(userId: string): Promise<PublicTeam> {
    const found = await teams.firstForUser(userId);
    if (found) return { id: found.id, name: found.name };
    const pending = await teams.pendingRequestTeam(userId);
    if (pending) return { id: pending.team_id, name: pending.name };
    const created = await teams.create(uid("team"), "蓝兔团队", userId, now());
    return { id: created.id, name: created.name };
  }

  function passwordProblem(account: string, password: string): string {
    const value = String(password || "");
    if (value.length < MIN_PASSWORD) return "密码至少 " + MIN_PASSWORD + " 位";
    if (value.length > MAX_PASSWORD) return "密码太长了";
    if (normalizeAccount(account) && value.toLowerCase() === normalizeAccount(account)) return "密码不能和账号相同";
    return "";
  }

  async function startSession(userId: string, meta?: SessionMeta) {
    const token = crypto.randomBytes(32).toString("base64url");
    const createdAt = now();
    const expiresAt = new Date(Date.now() + config.sessionDays * 86400000).toISOString();
    await sessions.create({ token, userId, createdAt, expiresAt, ip: meta && meta.ip, userAgent: meta && meta.userAgent });
    await sessions.removeExpired(now());
    return { token, expiresAt };
  }

  function lockLeft(account: string): number {
    const row = failures.get(account);
    if (!row) return 0;
    if (row.until && row.until > Date.now()) return row.until;
    if (row.until && row.until <= Date.now()) failures.delete(account);
    return 0;
  }

  function noteFailure(account: string): void {
    const row = failures.get(account) || { count: 0, until: 0 };
    row.count += 1;
    if (row.count >= MAX_FAILURES) {
      row.count = 0;
      row.until = Date.now() + LOCK_MS;
    }
    failures.set(account, row);
  }

  /* The first account on a fresh server creates it; after that registration is
     closed unless the deployment opts in — or unless an invitation is waiting
     for this account, which is how a private team grows. */
  async function register(account: unknown, password: unknown, name?: unknown, meta?: SessionMeta): Promise<SessionResult | AuthFailure> {
    const normalized = normalizeAccount(account);
    if (!validAccount(normalized)) return { error: "invalid_account", message: "请输入有效的邮箱或手机号" };
    const problem = passwordProblem(normalized, String(password || ""));
    if (problem) return { error: "weak_password", message: problem };
    if (await users.byAccount(normalized)) return { error: "account_taken", message: "这个账号已经注册了" };
    const invite = await teams.pendingInviteFor(normalized);
    if ((await users.count()) > 0 && !config.openRegistration && !invite) {
      return { error: "registration_closed", message: "该服务器不开放注册，请让管理员邀请你" };
    }
    const { salt, hash } = hashPassword(String(password));
    const createdAt = now();
    const user = await users.create({
      id: uid("user"),
      account: normalized,
      name: String(name || displayName(normalized)).slice(0, 60),
      createdAt,
      salt,
      hash
    });
    let team: PublicTeam;
    if (invite) {
      await teams.addMember(invite.team_id, user.id, invite.role);
      await teams.acceptInvite(invite.id, createdAt);
      const joined = await teams.byId(invite.team_id);
      team = { id: invite.team_id, name: joined ? joined.name : "团队" };
    } else {
      team = await teamFor(user.id);
    }
    await events.record(user.id, "user.created", { account: normalized, invited: Boolean(invite) }, now());
    const session = await startSession(user.id, meta);
    return { token: session.token, expiresAt: session.expiresAt, user: publicUser(user)!, team };
  }

  async function login(account: unknown, password: unknown, meta?: SessionMeta): Promise<SessionResult | AuthFailure> {
    const normalized = normalizeAccount(account);
    const wait = lockLeft(normalized);
    if (wait) return { error: "too_many_attempts", message: "尝试次数过多，请稍后再试", retryAfterMs: wait - Date.now() };
    if (!validAccount(normalized)) return { error: "invalid_account", message: "请输入有效的邮箱或手机号" };
    const user = await users.byAccount(normalized);
    /* Accounts made before passwords existed have no hash; an administrator
       resets them rather than letting whoever asks first claim them. */
    if (!user || !user.password_hash) {
      noteFailure(normalized);
      return { error: "invalid_credentials", message: "账号或密码不正确" };
    }
    if (!verifyPassword(String(password), user.password_salt || "", user.password_hash)) {
      noteFailure(normalized);
      return { error: "invalid_credentials", message: "账号或密码不正确" };
    }
    failures.delete(normalized);
    await users.touch(user.id, now());
    const session = await startSession(user.id, meta);
    const team = await teamFor(user.id);
    const pendingRequest = await teams.pendingRequestTeam(user.id);
    await events.record(user.id, "auth.login", {}, now());
    return { token: session.token, expiresAt: session.expiresAt, user: publicUser(user)!, team, joinPending: Boolean(pendingRequest) };
  }

  /* A person coming from OIDC SSO or SCIM-provisioned identity. Accounts without a password can only sign in through
     SSO; invitations and a configured SSO team decide who may join a private server. */
  async function loginExternal(input: { account: unknown; name?: unknown; provider?: string; subject?: string; meta?: SessionMeta }): Promise<SessionResult | AuthFailure> {
    const normalized = normalizeAccount(input.account);
    if (!validAccount(normalized)) return { error: "invalid_account", message: "SSO 返回的账号不是有效的邮箱或用户名" };
    const invite = await teams.pendingInviteFor(normalized);
    const role = ["admin", "member", "viewer"].indexOf(config.ssoRole) > -1 ? config.ssoRole : "member";
    const configuredTeamId = String(config.ssoTeamId || "").trim();
    const configuredTeam = configuredTeamId ? await teams.byId(configuredTeamId) : null;
    if (configuredTeamId && !configuredTeam) return { error: "sso_team_missing", message: "SSO 配置的团队不存在，请检查 SSO_TEAM_ID" };
    let user = await users.byAccount(normalized);
    let created = false;
    if (!user) {
      if (!invite && !configuredTeam && (await users.count()) > 0 && !config.openRegistration) {
        return { error: "not_invited", message: "这个 SSO 账号还没有加入团队，请让管理员先邀请你或配置 SSO_TEAM_ID" };
      }
      const createdAt = now();
      user = await users.create({
        id: uid("user"),
        account: normalized,
        name: String(input.name || displayName(normalized)).replace(/\s+/g, " ").trim().slice(0, 60) || displayName(normalized),
        createdAt,
        salt: "",
        hash: ""
      });
      created = true;
    }
    if (invite) {
      await teams.addMember(invite.team_id, user.id, invite.role);
      await teams.acceptInvite(invite.id, now());
    }
    if (created && configuredTeam) {
      await teams.addMember(configuredTeam.id, user.id, role);
    }
    if (!created) {
      const existingTeams = await teams.allForUser(user.id);
      if (!existingTeams.length && !invite && !config.openRegistration) {
        return { error: "not_invited", message: "这个 SSO 账号目前不属于任何团队，请联系管理员" };
      }
    }
    if (created) {
      await teamFor(user.id);
    }
    await users.touch(user.id, now());
    const session = await startSession(user.id, input.meta);
    const team = await teamFor(user.id);
    if (created) {
      await events.record(user.id, "user.created", { account: normalized, sso: true, provider: input.provider || "" }, now());
    }
    await events.record(user.id, "auth.sso", {
      provider: input.provider || "",
      subject: input.subject ? String(input.subject).slice(0, 120) : "",
      created
    }, now());
    return { token: session.token, expiresAt: session.expiresAt, user: publicUser(user)!, team };
  }

  async function changePassword(
    userId: string,
    currentToken: string,
    currentPassword: unknown,
    nextPassword: unknown
  ): Promise<{ ok: true } | AuthFailure> {
    const user = await users.byId(userId);
    if (!user) return { error: "not_found", message: "账号不存在" };
    if (user.password_hash && !verifyPassword(String(currentPassword), user.password_salt || "", user.password_hash)) {
      noteFailure(user.account);
      return { error: "invalid_credentials", message: "当前密码不正确" };
    }
    const problem = passwordProblem(user.account, String(nextPassword || ""));
    if (problem) return { error: "weak_password", message: problem };
    const { salt, hash } = hashPassword(String(nextPassword));
    await users.setPassword(user.id, salt, hash, now());
    await sessions.removeOthers(user.id, currentToken);
    await events.record(user.id, "auth.password", {}, now());
    return { ok: true };
  }

  async function resetPassword(account: unknown, nextPassword: unknown): Promise<{ ok: true; account: string } | AuthFailure> {
    const normalized = normalizeAccount(account);
    const user = await users.byAccount(normalized);
    if (!user) return { error: "not_found", message: "账号不存在" };
    const problem = passwordProblem(normalized, String(nextPassword || ""));
    if (problem) return { error: "weak_password", message: problem };
    const { salt, hash } = hashPassword(String(nextPassword));
    await users.setPassword(user.id, salt, hash, now());
    await sessions.removeAll(user.id);
    await events.record(user.id, "auth.reset", {}, now());
    return { ok: true, account: normalized };
  }

  async function userFromToken(token: string): Promise<PublicUser | null> {
    if (!token) return null;
    const row = await sessions.userByToken(token);
    return publicUser(row as unknown as UserRow);
  }

  return {
    register,
    login,
    loginExternal,
    changePassword,
    resetPassword,
    userFromToken,
    publicUser,
    teamFor,
    teams: (userId: string) => teams.allForUser(userId),
    isFailure(result: SessionResult | AuthFailure): result is AuthFailure {
      return Boolean((result as AuthFailure).error);
    }
  };
}

export type Auth = ReturnType<typeof createAuth>;
