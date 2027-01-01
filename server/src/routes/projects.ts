import path from "node:path";
import zlib from "node:zlib";
import type { Readable } from "node:stream";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { now, uid } from "../db";
import { bearerToken, decodeHeader, fail, publicComment, publicEvent, publicFile, publicProject, requestMeta } from "../http";
import type { Context } from "../context";
import type { AccessTokenRow, ProjectRow } from "../types";
import { normalizeAccount } from "../services/auth";
import { PROJECT_SCOPES, normalizeScopes, newToken, parseScopes, scopeString, tokenHash } from "../services/access-tokens";
import { WebhookError } from "../services/webhooks";
import { parseProjectCanvas } from "../services/projects";
import { collectTeamResources } from "../services/team-resources";
import { COMPONENT_MINER_VERSION, mineComponentCandidates } from "../services/component-miner";
import { SliceError } from "../services/slices";
import { UploadTooLargeError, type SpooledUpload } from "../services/upload-spool";
import { codeConnectFiles, normalizeCodeMap, parseCodeConnect, type CodeFramework } from "../services/component-code-map";
import { buildZip, type ZipEntry } from "../services/zip";

const PROJECT_ROLES = ["manager", "editor", "viewer"];

const MIME: Record<string, string> = {  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".fig": "application/octet-stream",
  ".sketch": "application/octet-stream",
  ".psd": "application/octet-stream"
};

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export function projectRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, config, projects, designs, components, files, comments, shares, events, storage, slices, renderer, teams, uploads } = ctx;
  type TeamResourceTokens = Awaited<ReturnType<typeof collectTeamResources>>;
  const resourceCache = new Map<string, {
    tokens: TeamResourceTokens;
    projects: Array<{ id: string; name: string }>;
    generatedAt: string;
    expiresAt: number;
  }>();
  const RESOURCE_CACHE_TTL = 5 * 60 * 1000;
  const RESOURCE_CACHE_MAX = 4;
  type ComponentMineResult = ReturnType<typeof mineComponentCandidates>;
  const componentCache = new Map<string, {
    candidates: ComponentMineResult["candidates"];
    stats: ComponentMineResult["stats"];
    warnings: string[];
    projects: Array<{ id: string; name: string; teamId: string }>;
    generatedAt: string;
    expiresAt: number;
  }>();
  const COMPONENT_CACHE_TTL = 5 * 60 * 1000;
  const COMPONENT_CACHE_MAX = 2;

  function withComponentState<T extends { key: string; name: string }>(list: T[], ignored: Set<string>, confirmed: Set<string>): Array<T & { ignored: boolean; confirmed: boolean }> {
    return list.map((candidate) => Object.assign({}, candidate, {
      ignored: ignored.has(candidate.key),
      confirmed: confirmed.has(candidate.key)
    }));
  }

  /* The preview endpoint resolves a candidate from the same materialized scan
     the library just read, so it never re-parses a file. */
  async function componentScope(userId: string, teamId = "") {
    const allRows = await projects.listLiteForUser(userId);
    const rows = teamId ? allRows.filter((row) => row.team_id === teamId) : allRows;
    const projectList = rows.map((row) => ({
      id: row.id,
      name: row.name,
      teamId: row.team_id
    }));
    const revisions = await designs.revisionsForProjects(rows.map((row) => row.id));
    const scopeKey = "v" + COMPONENT_MINER_VERSION + "|" +
      projectList.map((row) => row.id + ":" + row.name).sort().join("|") + "#" +
      revisions.map((row) => row.project_id + ":" + row.n + ":" + (row.updated || "") + ":" + row.bytes + ":" + row.revision).sort().join("|");
    return { rows, projectList, revisions, scopeKey };
  }

  /* Shared curation follows the teams that own the projects this person can
     open. When a team is selected, its library stays isolated from other teams. */
  function shareScopeFromRows(rows: Array<{ team_id: string }>, userId: string) {
    const teamIds = [...new Set(rows.map((row) => row.team_id).filter(Boolean))].sort();
    if (teamIds.length) return teamIds.length === 1 ? teamIds[0] : "teams:" + teamIds.join(",");
    return "user:" + userId;
  }

  async function componentShareScope(userId: string, teamId = "") {
    if (teamId) {
      const member = await teams.memberRole(teamId, userId);
      return member ? teamId : "user:" + userId;
    }
    const rows = await projects.listLiteForUser(userId);
    return shareScopeFromRows(rows, userId);
  }

  const COMPONENT_CURATOR_ROLES = new Set(["owner", "admin", "member"]);

  /* Viewers can still read, export and keep a personal ignore list, but shared
     component curation belongs to team members and above. */
  async function canCurateComponents(shareScope: string, userId: string) {
    if (shareScope.startsWith("user:")) return true;
    const teamIds = shareScope.startsWith("teams:")
      ? shareScope.slice("teams:".length).split(",").filter(Boolean)
      : [shareScope];
    for (const teamId of teamIds) {
      const member = await teams.memberRole(teamId, userId);
      if (!member || !COMPONENT_CURATOR_ROLES.has(member.role)) return false;
    }
    return true;
  }

  function componentAuditTeam(shareScope: string) {
    return shareScope.startsWith("user:") || shareScope.startsWith("teams:") ? undefined : shareScope;
  }

  async function recordComponentEvent(userId: string, kind: string, payload: Record<string, unknown>, shareScope: string) {
    const teamId = componentAuditTeam(shareScope);
    await events.record(userId, kind, payload, now(), null, teamId ? { teamId } : undefined);
  }

  async function currentComponentCandidates(userId: string, teamId = "") {
    try {
      const { scopeKey } = await componentScope(userId, teamId);
      const hit = componentCache.get(scopeKey);
      if (hit && hit.expiresAt > Date.now()) return hit.candidates;
      const persisted = await components.get(scopeKey);
      if (!persisted || persisted.expires_at <= Date.now()) return null;
      const snapshot = JSON.parse((await gunzip(persisted.payload)).toString("utf8")) as {
        candidates: ComponentMineResult["candidates"];
      };
      return snapshot.candidates;
    } catch (error) {
      return null;
    }
  }

  async function findComponentCandidate(userId: string, candidateKey: string, teamId = "") {
    const list = await currentComponentCandidates(userId, teamId);
    return list ? list.find((candidate) => candidate.key === candidateKey) || null : null;
  }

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

  function publicToken(row: AccessTokenRow) {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      projectId: row.project_id,
      scopes: parseScopes(row.scopes),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at
    };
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

  async function sendContent(reply: Parameters<typeof fail>[0], row: { name: string; storage_key: string }) {    if (storage.driver === "s3") {
      const url = await storage.url(row.storage_key);
      return reply.header("cache-control", "no-store").redirect(url as string);
    }
    const ext = (path.extname(row.name) || "").toLowerCase();
    /* Only inert image formats may render in the app's origin. HTML, SVG and
       other active content are forced to a download with a neutral type. */
    const inlineSafe = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].includes(ext);
    return reply
      .header("content-type", inlineSafe ? (MIME[ext] || "application/octet-stream") : "application/octet-stream")
      .header("content-disposition", (inlineSafe ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(row.name))
      .header("cache-control", "private, max-age=60")
      .send(storage.createReadStream(row.storage_key));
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
    const teamId = String(req.query.teamId || "").trim();
    const allRows = await projects.listLiteForUser(user.id);
    const rows = teamId ? allRows.filter((row) => row.team_id === teamId) : allRows;
    const projectList = rows.map((row) => ({ id: row.id, name: row.name, teamId: row.team_id }));
    const revisions = await designs.revisionsForProjects(rows.map((row) => row.id));
    const key = projectList.map((row) => row.id + ":" + row.name).sort().join("|") + "#" +
      revisions.map((row) => row.project_id + ":" + row.n + ":" + (row.updated || "") + ":" + row.bytes + ":" + row.revision).sort().join("|");
    const hit = resourceCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return reply.send({
        tokens: hit.tokens,
        projects: hit.projects,
        generatedAt: hit.generatedAt,
        cached: true
      });
    }
    const tokens = await collectTeamResources(rows, designs);
    const generatedAt = now();
    resourceCache.set(key, {
      tokens,
      projects: projectList,
      generatedAt,
      expiresAt: Date.now() + RESOURCE_CACHE_TTL
    });
    if (resourceCache.size > RESOURCE_CACHE_MAX) {
      const oldest = resourceCache.keys().next().value;
      if (oldest) resourceCache.delete(oldest);
    }
    return reply.send({ tokens, projects: projectList, generatedAt, cached: false });
  });

  /* Component candidates are mined from already-saved parsed payloads. This
     never re-reads an uploaded file, so existing projects work without a
     re-import. Results are candidates: original Symbol/INSTANCE identity was
     flattened by the importers. */
  app.get<{ Querystring: { teamId?: string } }>("/api/components", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const teamId = String(req.query.teamId || "").trim();
    const { rows, projectList, scopeKey: key } = await componentScope(user.id, teamId);
    const shareScope = shareScopeFromRows(rows, user.id);
    const shared = !shareScope.startsWith("user:");
    const canEdit = await canCurateComponents(shareScope, user.id);
    const ignored = await components.ignoredKeys(user.id);
    const confirmed = await components.sharedConfirmedKeys(shareScope);
    const groups = await components.listSharedGroups(shareScope);
    const hit = componentCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return reply.send({
        candidates: withComponentState(hit.candidates, ignored, confirmed),
        groups,
        shared,
        canEdit,
        previewAvailable: renderer.available(),
        stats: hit.stats,
        warnings: hit.warnings,
        projects: hit.projects,
        generatedAt: hit.generatedAt,
        cached: true
      });
    }
    try {
      const persisted = await components.get(key);
      if (persisted && persisted.expires_at > Date.now()) {
        const snapshot = JSON.parse((await gunzip(persisted.payload)).toString("utf8")) as {
          candidates: ComponentMineResult["candidates"];
          stats: ComponentMineResult["stats"];
          warnings: string[];
          projects: Array<{ id: string; name: string; teamId: string }>;
          generatedAt: string;
        };
        componentCache.set(key, {
          candidates: snapshot.candidates,
          stats: snapshot.stats,
          warnings: snapshot.warnings,
          projects: snapshot.projects,
          generatedAt: snapshot.generatedAt,
          expiresAt: persisted.expires_at
        });
        return reply.send({
          candidates: withComponentState(snapshot.candidates, ignored, confirmed),
          groups,
          shared,
          canEdit,
          previewAvailable: renderer.available(),
          stats: snapshot.stats,
          warnings: snapshot.warnings,
          projects: snapshot.projects,
          generatedAt: snapshot.generatedAt,
          cached: true
        });
      }
    } catch (error) {
      /* A corrupt or old snapshot is treated as a cache miss. */
    }
    const projectNames = new Map(rows.map((row) => [row.id, row.name]));
    const loaded = await designs.loadForProjects(rows.map((row) => row.id));
    const mined = mineComponentCandidates(loaded.map((item) => ({
      projectId: item.projectId,
      projectName: projectNames.get(item.projectId) || "项目",
      designId: item.id,
      designName: item.name,
      body: item.body
    })));
    const generatedAt = now();
    const expiresAt = Date.now() + COMPONENT_CACHE_TTL;
    componentCache.set(key, {
      candidates: mined.candidates,
      stats: mined.stats,
      warnings: mined.warnings,
      projects: projectList,
      generatedAt,
      expiresAt
    });
    try {
      const snapshot = JSON.stringify({
        candidates: mined.candidates,
        stats: mined.stats,
        warnings: mined.warnings,
        projects: projectList,
        generatedAt
      });
      await components.put(key, await gzip(Buffer.from(snapshot, "utf8")), generatedAt, expiresAt);
      await components.pruneExpired(Date.now());
    } catch (error) {
      /* Persistence failure must not break the read-only view. */
    }
    if (componentCache.size > COMPONENT_CACHE_MAX) {
      const oldest = componentCache.keys().next().value;
      if (oldest) componentCache.delete(oldest);
    }
    return reply.send({
      candidates: withComponentState(mined.candidates, ignored, confirmed),
      groups,
      shared,
      canEdit,
      previewAvailable: renderer.available(),
      stats: mined.stats,
      warnings: mined.warnings,
      projects: projectList,
      generatedAt,
      cached: false
    });
  });

  /* Real pixel preview for one candidate: render the representative board and
     crop the candidate's box. The UI keeps the SVG structure sketch as a
     fallback when this endpoint is unavailable or fails. */
  app.get<{ Params: { key: string }; Querystring: { teamId?: string; v?: string } }>("/api/components/preview/:key", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const candidateKey = String(req.params.key || "");
    if (!/^cand:[0-9a-f]{16}$/.test(candidateKey)) return fail(reply, 400, "组件候选 key 无效", "bad_key");
    const teamId = String(req.query.teamId || "").trim();
    const candidate = await findComponentCandidate(user.id, candidateKey, teamId);
    if (!candidate) return fail(reply, 404, "组件候选不存在或已过期", "not_found");
    const source = candidate.representative || (candidate.sources || [])[0];
    if (!source || !(Number(source.w) > 0) || !(Number(source.h) > 0)) {
      return fail(reply, 404, "组件没有可用的来源区域", "no_source");
    }
    const maxSide = Math.max(Number(source.w) || 0, Number(source.h) || 0, 1);
    const scale = Math.max(1, Math.min(3, Math.ceil(96 / maxSide)));
    try {
      const created = await slices.create({
        projectId: source.projectId,
        projectName: source.projectName || "",
        designId: source.designId,
        boardIndex: Number(source.boardIndex) || 0,
        mode: "manual",
        renderMode: renderer.available() ? "full" : "auto",
        boxes: [{
          id: "preview",
          name: candidate.name || "preview",
          x: Number(source.x) || 0,
          y: Number(source.y) || 0,
          w: Number(source.w),
          h: Number(source.h),
          scales: [scale]
        }],
        scales: [scale],
        format: "png"
      });
      let job = created.job;
      const deadline = Date.now() + 20000;
      while (job.status === "pending" || job.status === "running") {
        if (Date.now() > deadline) return fail(reply, 504, "组件预览渲染超时", "render_timeout");
        await new Promise((resolve) => setTimeout(resolve, 200));
        job = slices.get(job.jobId) || job;
      }
      if (job.status !== "done") return fail(reply, 502, job.error || "组件预览渲染失败", "render_failed");
      const slice = await slices.readSlice(job.jobId, "preview", scale);
      if (!slice) return fail(reply, 404, "组件预览不存在", "not_found");
      return reply
        .header("content-type", "image/png")
        .header("cache-control", "private, max-age=3600")
        .send(slice.bytes);
    } catch (error) {
      const status = error instanceof SliceError ? error.status : 500;
      const message = error instanceof Error ? error.message : "组件预览失败";
      return fail(reply, status, message, "preview_failed");
    }
  });

  app.post<{ Body: { key?: string; ignored?: boolean } }>("/api/components/feedback", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { key?: string; ignored?: boolean };
    const key = String(body.key || "").trim();
    if (!/^cand:[0-9a-f]{16}$/.test(key)) return fail(reply, 400, "组件候选 key 无效", "bad_key");
    const ignored = body.ignored !== false;
    await components.setIgnored(user.id, key, ignored, now());
    return reply.send({ ok: true, key, ignored });
  });

  app.post<{ Body: { key?: string; confirmed?: boolean; teamId?: string } }>("/api/components/confirm", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { key?: string; confirmed?: boolean; teamId?: string };
    const key = String(body.key || "").trim();
    if (!/^cand:[0-9a-f]{16}$/.test(key)) return fail(reply, 400, "组件候选 key 无效", "bad_key");
    const confirmed = body.confirmed !== false;
    const teamId = String(body.teamId || "").trim();
    const shareScope = await componentShareScope(user.id, teamId);
    if (!(await canCurateComponents(shareScope, user.id))) {
      return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
    }
    const candidate = await findComponentCandidate(user.id, key, teamId);
    await components.setSharedConfirmed(shareScope, key, confirmed, user.id, now());
    if (confirmed) await components.setIgnored(user.id, key, false, now());
    await recordComponentEvent(user.id, confirmed ? "component.confirmed" : "component.unconfirmed", {
      key,
      name: candidate ? candidate.name : key
    }, shareScope);
    return reply.send({ ok: true, key, confirmed });
  });

  /* Manual grouping is a presentation decision only: the mined candidates keep
     their keys and structure, and the group stores which keys to show together. */
  app.post<{ Body: { keys?: unknown; name?: unknown; teamId?: string } }>("/api/components/groups", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { keys?: unknown; name?: unknown; teamId?: string };
    const raw = Array.isArray(body.keys) ? body.keys : [];
    const keys = [...new Set(raw.map((key) => String(key || "").trim()).filter((key) => /^cand:[0-9a-f]{16}$/.test(key)))];
    if (!keys.length) return fail(reply, 400, "至少选择一个组件候选", "bad_keys");
    if (keys.length > 50) return fail(reply, 400, "一次最多合并 50 个候选", "too_many_keys");
    const name = String(body.name || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80);
    const teamId = String(body.teamId || "").trim();
    const shareScope = await componentShareScope(user.id, teamId);
    if (!(await canCurateComponents(shareScope, user.id))) {
      return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
    }
    const group = await components.saveSharedGroup(shareScope, keys, name || "未命名组件", user.id, now());
    await recordComponentEvent(user.id, "component.grouped", {
      groupKey: group.key,
      name: group.name,
      members: group.members.length,
      source: "manual"
    }, shareScope);
    return reply.send({ ok: true, group });
  });

  /* Persist the current same-name + same-size suggestions as team groups.
     Candidates already in a group are left alone, so manual decisions win. */
  app.post<{ Body: { confidence?: string; teamId?: string } }>("/api/components/groups/suggested", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { confidence?: string; teamId?: string };
    const confidence = body.confidence === "medium" ? "medium" : body.confidence === "all" ? "all" : "high";
    const teamId = String(body.teamId || "").trim();
    const candidates = await currentComponentCandidates(user.id, teamId);
    if (!candidates) return fail(reply, 409, "组件库尚未扫描，请先打开组件库", "not_scanned");
    const shareScope = await componentShareScope(user.id, teamId);
    if (!(await canCurateComponents(shareScope, user.id))) {
      return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
    }
    const existing = await components.listSharedGroups(shareScope);
    const used = new Set(existing.flatMap((group) => group.members));
    const suggestions = new Map<string, { name: string; keys: string[]; occurrences: number }>();
    for (const candidate of candidates) {
      if (confidence === "high" && candidate.confidence !== "high") continue;
      if (confidence === "medium" && candidate.confidence === "low") continue;
      if (used.has(candidate.key)) continue;
      const name = candidate.name;
      const key = name.toLowerCase() + "|" + candidate.size.w + "|" + candidate.size.h;
      const entry = suggestions.get(key) || { name, keys: [], occurrences: 0 };
      entry.keys.push(candidate.key);
      entry.occurrences += Number(candidate.occurrences || 0);
      suggestions.set(key, entry);
    }
    const chosen = [...suggestions.values()]
      .filter((entry) => entry.keys.length > 1)
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 50);
    for (const entry of chosen) {
      await components.saveSharedGroup(shareScope, entry.keys, entry.name, user.id, now(), "auto");
    }
    await recordComponentEvent(user.id, "component.groups_suggested", {
      applied: chosen.length,
      suggestions: chosen.slice(0, 20).map((entry) => ({ name: entry.name, members: entry.keys.length }))
    }, shareScope);
    return reply.send({
      ok: true,
      applied: chosen.length,
      suggestions: chosen.map((entry) => ({ name: entry.name, members: entry.keys.length }))
    });
  });

  function publicCodeMap(row: {
    structure_hash: string; candidate_key: string | null; component_name: string; figma_url: string | null;
    targets: string; props: string; code_connect: string; updated_by: string; updated_at: string;
  }) {
    const read = <T>(value: string, fallback: T): T => {
      try { return JSON.parse(value) as T; } catch (error) { return fallback; }
    };
    return {
      structureHash: row.structure_hash,
      candidateKey: row.candidate_key,
      componentName: row.component_name,
      figmaUrl: row.figma_url,
      targets: read(row.targets, {}),
      props: read(row.props, []),
      codeConnect: read(row.code_connect, {}),
      updatedBy: row.updated_by,
      updatedAt: row.updated_at
    };
  }

  app.get<{ Querystring: { teamId?: string } }>("/api/components/code-maps", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const teamId = String(req.query.teamId || "").trim();
    const shareScope = await componentShareScope(user.id, teamId);
    const canEdit = await canCurateComponents(shareScope, user.id);
    const rows = await components.listCodeMaps(shareScope);
    return reply.send({
      maps: rows.map(publicCodeMap),
      canEdit,
      shared: !shareScope.startsWith("user:")
    });
  });

  /* One ZIP with every mapped component's Code Connect files plus the raw map
     list. The design sketched a client-side zip; the server already has buildZip,
     so the browser only downloads the blob (requestBlob). */
  app.get<{ Querystring: { teamId?: string } }>("/api/components/code-maps/export", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const teamId = String(req.query.teamId || "").trim();
    const shareScope = await componentShareScope(user.id, teamId);
    const rows = await components.listCodeMaps(shareScope);
    const maps = rows.map(publicCodeMap);
    const entries: ZipEntry[] = [];
    for (const map of maps) {
      const files = (map.codeConnect || {}) as Partial<Record<CodeFramework, string>>;
      for (const framework of ["react", "vue"] as CodeFramework[]) {
        const source = files[framework];
        if (!source) continue;
        const safe = (map.componentName || "Component").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Component";
        entries.push({ name: safe + "-" + map.structureHash.slice(0, 8) + "." + framework + ".figma.ts", data: Buffer.from(source, "utf8") });
      }
    }
    entries.push({ name: "component-map.json", data: Buffer.from(JSON.stringify({ maps }, null, 2), "utf8") });
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent("code-connect.zip"))
      .send(buildZip(entries));
  });

  app.put<{ Params: { structureHash: string }; Body: { map?: unknown; codeConnect?: unknown; teamId?: string } }>(
    "/api/components/code-maps/:structureHash",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const hash = String(req.params.structureHash || "").trim();
      if (!/^[0-9a-f]{16}$/.test(hash)) return fail(reply, 400, "结构哈希无效", "bad_key");
      const body = (req.body || {}) as { map?: unknown; codeConnect?: unknown; teamId?: string };
      const raw = body.map && typeof body.map === "object" ? { structureHash: hash, ...(body.map as Record<string, unknown>) } : { structureHash: hash };
      const normalized = normalizeCodeMap(raw);
      if (!normalized.map) return fail(reply, 400, "组件映射无效：" + normalized.errors.join("；"), "bad_map");
      const map = normalized.map;
      const shareScope = await componentShareScope(user.id, String(body.teamId || "").trim());
      if (!(await canCurateComponents(shareScope, user.id))) {
        return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
      }
      const generated = codeConnectFiles(map);
      const overrides = body.codeConnect && typeof body.codeConnect === "object" ? body.codeConnect as Record<string, unknown> : {};
      const files: Partial<Record<CodeFramework, string>> = {};
      for (const framework of ["react", "vue"] as CodeFramework[]) {
        const override = typeof overrides[framework] === "string" ? String(overrides[framework]) : "";
        if (override) {
          if (override.length > 65536) return fail(reply, 400, "Code Connect 文件过大", "too_large");
          files[framework] = override;
        } else if (generated[framework]) {
          files[framework] = generated[framework];
        }
      }
      const existing = await components.getCodeMap(shareScope, hash);
      await components.putCodeMap(shareScope, {
        structureHash: hash,
        candidateKey: map.candidateKey || null,
        componentName: map.componentName,
        figmaUrl: map.figmaUrl || null,
        targets: JSON.stringify(map.targets),
        props: JSON.stringify(map.props),
        codeConnect: JSON.stringify(files),
        updatedBy: user.id,
        at: now()
      });
      await recordComponentEvent(user.id, existing ? "component.code_map_updated" : "component.code_mapped", {
        structureHash: hash,
        name: map.componentName,
        targets: Object.keys(map.targets)
      }, shareScope);
      return reply.send({ ok: true, map: Object.assign({}, map, { codeConnect: files }) });
    }
  );

  app.delete<{ Params: { structureHash: string }; Querystring: { teamId?: string } }>(
    "/api/components/code-maps/:structureHash",
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
      const hash = String(req.params.structureHash || "").trim();
      if (!/^[0-9a-f]{16}$/.test(hash)) return fail(reply, 400, "结构哈希无效", "bad_key");
      const shareScope = await componentShareScope(user.id, String(req.query.teamId || "").trim());
      if (!(await canCurateComponents(shareScope, user.id))) {
        return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
      }
      const existing = await components.getCodeMap(shareScope, hash);
      if (!existing) return fail(reply, 404, "组件映射不存在", "not_found");
      await components.deleteCodeMap(shareScope, hash);
      await recordComponentEvent(user.id, "component.code_map_removed", { structureHash: hash, name: existing.component_name }, shareScope);
      return reply.send({ ok: true });
    }
  );

  app.post<{ Body: { files?: unknown } }>("/api/components/code-maps/import", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const body = (req.body || {}) as { files?: unknown };
    const files = Array.isArray(body.files) ? body.files.slice(0, 20) : [];
    if (!files.length) return fail(reply, 400, "至少提供一个文件", "bad_files");
    const parsed: Array<{ file: string; map: unknown }> = [];
    const unparsed: Array<{ file: string; line: string }> = [];
    const errors: string[] = [];
    for (const raw of files) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as { name?: unknown; text?: unknown };
      const name = String(item.name || "").slice(0, 200);
      const source = String(item.text || "");
      if (source.length > 65536) { errors.push(name + "：文件过大"); continue; }
      const result = parseCodeConnect(source);
      if (result.errors.length) errors.push(name + "：" + result.errors.join("；"));
      parsed.push({ file: name, map: result.map });
      for (const line of result.unparsed) unparsed.push({ file: name, line });
    }
    return reply.send({ parsed, unparsed, errors });
  });
  app.delete<{ Params: { key: string }; Querystring: { teamId?: string } }>("/api/components/groups/:key", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const key = String(req.params.key || "");
    if (!/^grp:[0-9a-z]{6,32}$/i.test(key)) return fail(reply, 400, "组件分组 key 无效", "bad_key");
    const teamId = String(req.query.teamId || "").trim();
    const shareScope = await componentShareScope(user.id, teamId);
    if (!(await canCurateComponents(shareScope, user.id))) {
      return fail(reply, 403, "当前账号没有组件库编辑权限", "forbidden");
    }
    await components.deleteSharedGroup(shareScope, key);
    await recordComponentEvent(user.id, "component.group_split", { groupKey: key }, shareScope);
    return reply.send({ ok: true, key });
  });

  /* Team-wide quick search: matching project names plus design names across
     every project this person can open. Board/layer text stays in the
     in-project search, which already has the design JSON in the browser. */
  app.get<{ Querystring: { q?: string; teamId?: string; limit?: string; offset?: string; projectLimit?: string; projectOffset?: string; starred?: string } }>("/api/search", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const q = String(req.query.q || "").trim().slice(0, 80);
    if (!q) return reply.send({ query: "", projects: [], designs: [] });
    const allRows = await projects.listLiteForUser(user.id);
    const teamId = String(req.query.teamId || "").trim();
    const rows = teamId ? allRows.filter((row) => row.team_id === teamId) : allRows;
    const starred = new Set(await projects.starredIds(user.id));
    const onlyStarred = String(req.query.starred || "") === "1";
    const scope = onlyStarred ? rows.filter((row) => starred.has(row.id)) : rows;
    const lower = q.toLowerCase();
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const projectLimit = Math.max(1, Math.min(50, Number(req.query.projectLimit) || 8));
    const projectOffset = Math.max(0, Number(req.query.projectOffset) || 0);
    const projectMatches = scope.filter((row) => row.name.toLowerCase().indexOf(lower) > -1);
    const projectPage = projectMatches.slice(projectOffset, projectOffset + projectLimit);
    /* A compact project row: search never needs the (possibly large) cover. */
    const projectHits: Array<{
      id: string; name: string; type: string; folder: string; teamId: string;
      files: number; boards: number; starred: boolean;
    }> = [];
    for (const row of projectPage) {
      const stats = await projects.fileStats(row.id);
      projectHits.push({
        id: row.id,
        name: row.name,
        type: row.type,
        folder: row.folder,
        teamId: row.team_id,
        files: stats.files,
        boards: stats.boards,
        starred: starred.has(row.id)
      });
    }
    /* Fetch one extra row to know whether another design page exists without
       running a second COUNT over the full-text index. */
    const designRows = await designs.search(scope.map((row) => row.id), q, limit + 1, offset);
    const designHasMore = designRows.length > limit;
    const lowerQuery = q.toLowerCase();
    const designHits = designRows.slice(0, limit).map(({ searchDisplay, ...item }) => {
      const lines = String(searchDisplay || "")
        .split("\n")
        .filter((line) => {
          const at = line.indexOf(" ");
          const value = at > -1 ? line.slice(at + 1) : line;
          return value.toLowerCase().indexOf(lowerQuery) > -1;
        });
      const content = lines.filter((line) => line.indexOf("设计稿 ") !== 0);
      const matches = (content.length ? content : lines)
        .slice(0, 2)
        .map((line) => line.slice(0, 160));
      return { ...item, matches };
    });
    return reply.send({
      query: q,
      projects: projectHits,
      designs: designHits,
      limit,
      offset,
      designHasMore,
      projectLimit,
      projectOffset,
      projectTotal: projectMatches.length,
      projectHasMore: projectOffset + projectHits.length < projectMatches.length
    });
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
    const project = found.project;
    return reply.send({ files: (await files.listByProject(project.id)).map(publicFile) });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/files", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "write");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;

    /* The file is written to disk while it arrives and never held whole in
       memory (services/upload-spool). Over the limit it gets the answer it
       always got; the rest of it is not read, so the connection closes after
       that answer. */
    const tooLarge = () => {
      reply.header("connection", "close");
      return fail(reply, 413, "文件超过服务端上限", "server_error");
    };
    if (Number(req.headers["content-length"]) > config.maxUploadBytes) return tooLarge();
    const stream = req.body as Readable | undefined;
    if (!stream || typeof stream.pipe !== "function") return fail(reply, 400, "文件是空的", "empty_file");
    let spooled: SpooledUpload;
    try {
      spooled = await uploads.spool(stream);
    } catch (error) {
      if (error instanceof UploadTooLargeError) return tooLarge();
      /* The client went away part-way: there is nobody left to answer. */
      if (req.raw.destroyed || req.raw.aborted) return reply.hijack();
      throw error;
    }
    if (!spooled.size) return fail(reply, 400, "文件是空的", "empty_file");

    const name = decodeHeader(req.headers["x-file-name"]) || "未命名文件";
    const ext = String(req.headers["x-file-ext"] || path.extname(name).replace(".", "")).toLowerCase().slice(0, 8);
    const kind = String(req.headers["x-file-kind"] || "unknown").slice(0, 24);
    const boards = Number.parseInt(String(req.headers["x-file-boards"] || "0"), 10) || 0;
    const meta = decodeHeader(req.headers["x-file-meta"]).slice(0, 200000);
    const hash = spooled.sha256;

    const existing = await files.byHash(project.id, hash);
    if (existing) {
      await uploads.discard(spooled.file);
      return reply.send({ file: publicFile(existing), duplicate: true });
    }

    const key = "blobs/" + hash.slice(0, 2) + "/" + hash.slice(2, 4) + "/" + hash + (ext ? "." + ext : "");
    await storage.putFile(key, spooled);
    const createdAt = now();
    const row = await files.create({
      id: uid("file"),
      project_id: project.id,
      user_id: user.id,
      name: name.slice(0, 240),
      ext,
      kind,
      size: spooled.size,
      sha256: hash,
      storage_key: key,
      boards,
      meta: meta || "{}",
      created_at: createdAt
    });
    await projects.update(project.id, { updated_at: createdAt });
    await events.record(user.id, "file.uploaded", { id: row.id, name, size: spooled.size }, now(), row.project_id, requestMeta(req));
    void ctx.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "file.uploaded", {
      fileId: row.id,
      name: row.name,
      fileName: row.name,
      size: row.size,
      by: user.name
    });
    return reply.code(201).send({ file: publicFile(row) });
  });

  app.get<{ Params: { id: string; fileId: string } }>("/api/projects/:id/files/:fileId/content", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const found = await projectFor(user.id, req.params.id, "read");
    if (found.status) return projectFailure(reply, found.status);
    const project = found.project;
    const row = await files.inProject(project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    return sendContent(reply, row);
  });

  /* Any file in a project of a team the user belongs to. */
  app.get<{ Params: { id: string } }>("/api/files/:id/content", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const row = await files.readableBy(decodeURIComponent(req.params.id), user.id);
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    await events.record(user.id, "file.downloaded", { id: row.id, name: row.name, size: row.size }, now(), row.project_id, requestMeta(req));
    return sendContent(reply, row);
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
    const scopes = normalizeScopes(requested, PROJECT_SCOPES);
    const days = Number(body.expiresInDays);
    const raw = newToken();
    const row = await ctx.tokens.create({
      id: uid("tok"),
      user_id: user.id,
      project_id: project.id,
      kind: "pat",
      client_id: null,
      name,
      token_hash: tokenHash(raw),
      scopes: scopeString(scopes),
      expires_at: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
      created_at: now(),
      last_used_at: null,
      revoked_at: null
    });
    await events.record(user.id, "api.token.created", {
      project: project.id,
      tokenId: row.id,
      name: row.name,
      scopes,
      expiresAt: row.expires_at
    }, now(), project.id, requestMeta(req));
    return reply.code(201).send({ token: raw, record: publicToken(row) });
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
    await ctx.tokens.revoke(row.id, now());
    await events.record(user.id, "api.token.revoked", {
      project: project.id,
      tokenId: row.id,
      name: row.name
    }, now(), project.id, requestMeta(req));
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
