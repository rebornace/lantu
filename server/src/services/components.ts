import zlib from "node:zlib";
import { promisify } from "node:util";
import { now } from "../db";
import { SliceError } from "./slices";
import { COMPONENT_MINER_VERSION, mineComponentCandidates } from "./component-miner";
import { codeConnectFiles, normalizeCodeMap, parseCodeConnect, type CodeFramework, type ComponentCodeMap } from "./component-code-map";
import { buildZip, type ZipEntry } from "./zip";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { designsRepo } from "../repositories/designs";
import type { componentsRepo } from "../repositories/components";
import type { eventsRepo } from "../repositories/collab";
import type { createRenderer } from "./renderer";
import type { createSliceService } from "./slices";

/* The component library: candidates mined from saved designs, team curation (confirm, ignore, group), a real
   pixel preview, and the component-to-code maps with Code Connect generation and import. The page, the v1 API
   and, through it, the CLI and MCP all run this one code, so who may curate a team's library is decided in one
   place. A failure carries the answer to give. */

export type ComponentFailure = { status: number; code: string; message: string };
export type ComponentResult<T> = ({ ok: true; value: T } | { ok: false; failure: ComponentFailure });

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const COMPONENT_CACHE_TTL = 5 * 60 * 1000;
const COMPONENT_CACHE_MAX = 2;
const COMPONENT_CURATOR_ROLES = new Set(["owner", "admin", "member"]);
const CANDIDATE_KEY = /^cand:[0-9a-f]{16}$/;
const GROUP_KEY = /^grp:[0-9a-z]{6,32}$/i;
const STRUCTURE_HASH = /^[0-9a-f]{16}$/;

export interface ComponentListOptions {
  q?: string;
  limit?: string | number;
  offset?: string | number;
}

export interface CodeMapListOptions {
  q?: string;
  limit?: string | number;
  offset?: string | number;
}

interface CodeMapRow {
  structure_hash: string;
  candidate_key: string | null;
  component_name: string;
  figma_url: string | null;
  targets: string;
  props: string;
  code_connect: string;
  updated_by: string;
  updated_at: string;
}

export interface PublicCodeMap {
  structureHash: string;
  candidateKey: string | null;
  componentName: string;
  figmaUrl: string | null;
  targets: Record<string, unknown>;
  props: unknown[];
  codeConnect: Record<string, unknown>;
  updatedBy: string;
  updatedAt: string;
}

function refused<T = never>(status: number, code: string, message: string): ComponentResult<T> {
  return { ok: false, failure: { status, code, message } };
}

export function publicCodeMap(row: CodeMapRow): PublicCodeMap {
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

export function createComponentService(deps: {
  projects: Pick<ReturnType<typeof projectsRepo>, "listLiteForUser">;
  designs: Pick<ReturnType<typeof designsRepo>, "revisionsForProjects" | "loadForProjects">;
  components: ReturnType<typeof componentsRepo>;
  teams: Pick<ReturnType<typeof teamsRepo>, "memberRole">;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
  renderer: Pick<ReturnType<typeof createRenderer>, "available">;
  slices: Pick<ReturnType<typeof createSliceService>, "create" | "get" | "readSlice">;
}) {
  type ComponentMineResult = ReturnType<typeof mineComponentCandidates>;
  const componentCache = new Map<string, {
    candidates: ComponentMineResult["candidates"];
    stats: ComponentMineResult["stats"];
    warnings: string[];
    projects: Array<{ id: string; name: string; teamId: string }>;
    generatedAt: string;
    expiresAt: number;
  }>();

  function withComponentState<T extends { key: string; name: string }>(list: T[], ignored: Set<string>, confirmed: Set<string>): Array<T & { ignored: boolean; confirmed: boolean }> {
    return list.map((candidate) => Object.assign({}, candidate, {
      ignored: ignored.has(candidate.key),
      confirmed: confirmed.has(candidate.key)
    }));
  }

  /* The preview endpoint resolves a candidate from the same materialized scan
     the library just read, so it never re-parses a file. */
  async function componentScope(userId: string, teamId = "", scope?: { projectId?: string; designId?: string }) {
    const allRows = await deps.projects.listLiteForUser(userId);
    const projectId = String(scope && scope.projectId || "").trim();
    const designId = String(scope && scope.designId || "").trim();
    const rows = allRows.filter((row) => (!teamId || row.team_id === teamId) && (!projectId || row.id === projectId));
    const projectList = rows.map((row) => ({
      id: row.id,
      name: row.name,
      teamId: row.team_id
    }));
    const revisions = await deps.designs.revisionsForProjects(rows.map((row) => row.id));
    const scopeKey = "v" + COMPONENT_MINER_VERSION + "|" +
      (teamId ? "team:" + teamId : "") + "|" + (projectId ? "project:" + projectId : "") + "|" + (designId ? "design:" + designId : "") + "|" +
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

  async function componentShareScope(userId: string, teamId = "", projectId = "") {
    if (teamId && !projectId) {
      const member = await deps.teams.memberRole(teamId, userId);
      return member ? teamId : "user:" + userId;
    }
    const allRows = await deps.projects.listLiteForUser(userId);
    const rows = allRows.filter((row) => (!teamId || row.team_id === teamId) && (!projectId || row.id === projectId));
    const scope = shareScopeFromRows(rows, userId);
    if (scope.startsWith("user:") && teamId) {
      const member = await deps.teams.memberRole(teamId, userId);
      if (member) return teamId;
    }
    return scope;
  }

  /* Viewers can still read, export and keep a personal ignore list, but shared
     component curation belongs to team members and above. */
  async function canCurateComponents(shareScope: string, userId: string) {
    if (shareScope.startsWith("user:")) return true;
    const teamIds = shareScope.startsWith("teams:")
      ? shareScope.slice("teams:".length).split(",").filter(Boolean)
      : [shareScope];
    for (const teamId of teamIds) {
      const member = await deps.teams.memberRole(teamId, userId);
      if (!member || !COMPONENT_CURATOR_ROLES.has(member.role)) return false;
    }
    return true;
  }

  function componentAuditTeam(shareScope: string) {
    return shareScope.startsWith("user:") || shareScope.startsWith("teams:") ? undefined : shareScope;
  }

  async function recordComponentEvent(userId: string, kind: string, payload: Record<string, unknown>, shareScope: string) {
    const teamId = componentAuditTeam(shareScope);
    await deps.events.record(userId, kind, payload, now(), null, teamId ? { teamId } : undefined);
  }

  async function currentComponentCandidates(userId: string, teamId = "") {
    try {
      const { scopeKey } = await componentScope(userId, teamId);
      const hit = componentCache.get(scopeKey);
      if (hit && hit.expiresAt > Date.now()) return hit.candidates;
      const persisted = await deps.components.get(scopeKey);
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

  /* The library, with each candidate marked with whether this person ignored it
     and whether the team confirmed it. Mined from saved parsed payloads only. */
  function presentList(value: Record<string, unknown>, options?: ComponentListOptions): Record<string, unknown> {
    if (!options) return value;
    const all = Array.isArray(value.candidates) ? value.candidates as Array<{ key?: string; name?: string }> : [];
    const q = String(options.q || "").trim().toLowerCase();
    const filtered = q
      ? all.filter((candidate) => String(candidate.name || "").toLowerCase().includes(q) || String(candidate.key || "").toLowerCase().includes(q))
      : all;
    const total = filtered.length;
    const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
    const offset = Math.max(0, Number(options.offset) || 0);
    const page = filtered.slice(offset, offset + limit);
    return { ...value, candidates: page, total, limit, offset, hasMore: offset + page.length < total };
  }

  async function list(userId: string, rawTeamId = "", options?: ComponentListOptions, scope?: { projectId?: string; designId?: string }): Promise<ComponentResult<Record<string, unknown>>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const teamId = String(rawTeamId || "").trim();
    const scopeProjectId = String(scope && scope.projectId || "").trim();
    const scopeDesignId = String(scope && scope.designId || "").trim();
    const { rows, projectList, scopeKey: key } = await componentScope(userId, teamId, { projectId: scopeProjectId, designId: scopeDesignId });
    const shareScope = shareScopeFromRows(rows, userId);
    const shared = !shareScope.startsWith("user:");
    const canEdit = await canCurateComponents(shareScope, userId);
    const ignored = await deps.components.ignoredKeys(userId);
    const confirmed = await deps.components.sharedConfirmedKeys(shareScope);
    const groups = await deps.components.listSharedGroups(shareScope);
    const hit = componentCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return {
        ok: true,
        value: presentList({
          candidates: withComponentState(hit.candidates, ignored, confirmed),
          groups,
          shared,
          canEdit,
          previewAvailable: deps.renderer.available(),
          stats: hit.stats,
          warnings: hit.warnings,
          projects: hit.projects,
          generatedAt: hit.generatedAt,
          cached: true
        }, options)
      };
    }
    try {
      const persisted = await deps.components.get(key);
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
        return {
          ok: true,
          value: presentList({
            candidates: withComponentState(snapshot.candidates, ignored, confirmed),
            groups,
            shared,
            canEdit,
            previewAvailable: deps.renderer.available(),
            stats: snapshot.stats,
            warnings: snapshot.warnings,
            projects: snapshot.projects,
            generatedAt: snapshot.generatedAt,
            cached: true
          }, options)
        };
      }
    } catch (error) {
      /* A corrupt or old snapshot is treated as a cache miss. */
    }
    const projectNames = new Map(rows.map((row) => [row.id, row.name]));
    const loadedAll = await deps.designs.loadForProjects(rows.map((row) => row.id));
    const loaded = scopeDesignId ? loadedAll.filter((item) => item.id === scopeDesignId) : loadedAll;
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
      await deps.components.put(key, await gzip(Buffer.from(snapshot, "utf8")), generatedAt, expiresAt);
      await deps.components.pruneExpired(Date.now());
    } catch (error) {
      /* Persistence failure must not break the read-only view. */
    }
    if (componentCache.size > COMPONENT_CACHE_MAX) {
      const oldest = componentCache.keys().next().value;
      if (oldest) componentCache.delete(oldest);
    }
    return {
      ok: true,
      value: presentList({
        candidates: withComponentState(mined.candidates, ignored, confirmed),
        groups,
        shared,
        canEdit,
        previewAvailable: deps.renderer.available(),
        stats: mined.stats,
        warnings: mined.warnings,
        projects: projectList,
        generatedAt,
        cached: false
      }, options)
    };
  }

  /* Real pixel preview for one candidate: render the representative board and
     crop the candidate's box. The UI keeps the SVG structure sketch as a
     fallback when this endpoint is unavailable or fails. */
  async function preview(userId: string, rawKey: string, rawTeamId = ""): Promise<ComponentResult<{ bytes: Buffer }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const candidateKey = String(rawKey || "");
    if (!CANDIDATE_KEY.test(candidateKey)) return refused(400, "bad_key", "组件候选 key 无效");
    const teamId = String(rawTeamId || "").trim();
    const candidate = await findComponentCandidate(userId, candidateKey, teamId);
    if (!candidate) return refused(404, "not_found", "组件候选不存在或已过期");
    const source = candidate.representative || (candidate.sources || [])[0];
    if (!source || !(Number(source.w) > 0) || !(Number(source.h) > 0)) {
      return refused(404, "no_source", "组件没有可用的来源区域");
    }
    const maxSide = Math.max(Number(source.w) || 0, Number(source.h) || 0, 1);
    const scale = Math.max(1, Math.min(3, Math.ceil(96 / maxSide)));
    try {
      const created = await deps.slices.create({
        projectId: source.projectId,
        projectName: source.projectName || "",
        designId: source.designId,
        boardIndex: Number(source.boardIndex) || 0,
        mode: "manual",
        renderMode: deps.renderer.available() ? "full" : "auto",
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
        if (Date.now() > deadline) return refused(504, "render_timeout", "组件预览渲染超时");
        await new Promise((resolve) => setTimeout(resolve, 200));
        job = deps.slices.get(job.jobId) || job;
      }
      if (job.status !== "done") return refused(502, "render_failed", job.error || "组件预览渲染失败");
      const slice = await deps.slices.readSlice(job.jobId, "preview", scale);
      if (!slice) return refused(404, "not_found", "组件预览不存在");
      return { ok: true, value: { bytes: slice.bytes } };
    } catch (error) {
      const status = error instanceof SliceError ? error.status : 500;
      const message = error instanceof Error ? error.message : "组件预览失败";
      return refused(status, "preview_failed", message);
    }
  }

  /* A personal ignore list: hiding a candidate for oneself changes nothing for the team. */
  async function feedback(userId: string, rawKey: unknown, rawIgnored: unknown): Promise<ComponentResult<{ ok: true; key: string; ignored: boolean }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const key = String(rawKey || "").trim();
    if (!CANDIDATE_KEY.test(key)) return refused(400, "bad_key", "组件候选 key 无效");
    const ignored = rawIgnored !== false;
    await deps.components.setIgnored(userId, key, ignored, now());
    return { ok: true, value: { ok: true, key, ignored } };
  }

  /* Team curation: confirming a candidate keeps it in the shared library. */
  async function confirm(userId: string, rawKey: unknown, rawConfirmed: unknown, rawTeamId: unknown): Promise<ComponentResult<{ ok: true; key: string; confirmed: boolean }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const key = String(rawKey || "").trim();
    if (!CANDIDATE_KEY.test(key)) return refused(400, "bad_key", "组件候选 key 无效");
    const confirmed = rawConfirmed !== false;
    const teamId = String(rawTeamId || "").trim();
    const shareScope = await componentShareScope(userId, teamId);
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    const candidate = await findComponentCandidate(userId, key, teamId);
    await deps.components.setSharedConfirmed(shareScope, key, confirmed, userId, now());
    if (confirmed) await deps.components.setIgnored(userId, key, false, now());
    await recordComponentEvent(userId, confirmed ? "component.confirmed" : "component.unconfirmed", {
      key,
      name: candidate ? candidate.name : key
    }, shareScope);
    return { ok: true, value: { ok: true, key, confirmed } };
  }

  /* Manual grouping is a presentation decision only: the mined candidates keep
     their keys and structure, and the group stores which keys to show together. */
  async function createGroup(userId: string, rawKeys: unknown, rawName: unknown, rawTeamId: unknown): Promise<ComponentResult<{ ok: true; group: Awaited<ReturnType<ReturnType<typeof componentsRepo>["saveSharedGroup"]>> }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const raw = Array.isArray(rawKeys) ? rawKeys : [];
    const keys = [...new Set(raw.map((key) => String(key || "").trim()).filter((key) => CANDIDATE_KEY.test(key)))];
    if (!keys.length) return refused(400, "bad_keys", "至少选择一个组件候选");
    if (keys.length > 50) return refused(400, "too_many_keys", "一次最多合并 50 个候选");
    const name = String(rawName || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80);
    const teamId = String(rawTeamId || "").trim();
    const shareScope = await componentShareScope(userId, teamId);
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    const group = await deps.components.saveSharedGroup(shareScope, keys, name || "未命名组件", userId, now());
    await recordComponentEvent(userId, "component.grouped", {
      groupKey: group.key,
      name: group.name,
      members: group.members.length,
      source: "manual"
    }, shareScope);
    return { ok: true, value: { ok: true, group } };
  }

  /* Persist the current same-name + same-size suggestions as team groups.
     Candidates already in a group are left alone, so manual decisions win. */
  async function suggestGroups(userId: string, rawConfidence: unknown, rawTeamId: unknown): Promise<ComponentResult<{ ok: true; applied: number; suggestions: Array<{ name: string; members: number }> }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const confidence = rawConfidence === "medium" ? "medium" : rawConfidence === "all" ? "all" : "high";
    const teamId = String(rawTeamId || "").trim();
    const candidates = await currentComponentCandidates(userId, teamId);
    if (!candidates) return refused(409, "not_scanned", "组件库尚未扫描，请先打开组件库");
    const shareScope = await componentShareScope(userId, teamId);
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    const existing = await deps.components.listSharedGroups(shareScope);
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
      await deps.components.saveSharedGroup(shareScope, entry.keys, entry.name, userId, now(), "auto");
    }
    await recordComponentEvent(userId, "component.groups_suggested", {
      applied: chosen.length,
      suggestions: chosen.slice(0, 20).map((entry) => ({ name: entry.name, members: entry.keys.length }))
    }, shareScope);
    return {
      ok: true,
      value: {
        ok: true,
        applied: chosen.length,
        suggestions: chosen.map((entry) => ({ name: entry.name, members: entry.keys.length }))
      }
    };
  }

  async function listCodeMaps(userId: string, rawTeamId = "", options?: CodeMapListOptions, projectId = ""): Promise<ComponentResult<{ maps: PublicCodeMap[]; canEdit: boolean; shared: boolean; total?: number; limit?: number; offset?: number; hasMore?: boolean }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const teamId = String(rawTeamId || "").trim();
    const shareScope = await componentShareScope(userId, teamId, String(projectId || "").trim());
    const canEdit = await canCurateComponents(shareScope, userId);
    const rows = await deps.components.listCodeMaps(shareScope);
    const all = rows.map(publicCodeMap);
    const base = { canEdit, shared: !shareScope.startsWith("user:") };
    if (!options) return { ok: true, value: { maps: all, ...base } };
    const q = String(options.q || "").trim().toLowerCase();
    const filtered = q
      ? all.filter((map) => map.componentName.toLowerCase().includes(q) || map.structureHash.toLowerCase().includes(q))
      : all;
    const total = filtered.length;
    const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
    const offset = Math.max(0, Number(options.offset) || 0);
    const maps = filtered.slice(offset, offset + limit);
    return {
      ok: true,
      value: { maps, ...base, total, limit, offset, hasMore: offset + maps.length < total }
    };
  }

  /* One ZIP with every mapped component's Code Connect files plus the raw map list. */
  async function exportCodeMaps(userId: string, rawTeamId = ""): Promise<ComponentResult<{ zip: Buffer; fileName: string }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const teamId = String(rawTeamId || "").trim();
    const shareScope = await componentShareScope(userId, teamId);
    const rows = await deps.components.listCodeMaps(shareScope);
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
    return { ok: true, value: { zip: buildZip(entries), fileName: "code-connect.zip" } };
  }

  async function saveCodeMap(
    userId: string,
    rawHash: string,
    input: { map?: unknown; codeConnect?: unknown; teamId?: unknown }
  ): Promise<ComponentResult<{ ok: true; map: ComponentCodeMap & { codeConnect: Partial<Record<CodeFramework, string>> } }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const hash = String(rawHash || "").trim();
    if (!STRUCTURE_HASH.test(hash)) return refused(400, "bad_key", "结构哈希无效");
    const raw = input.map && typeof input.map === "object" ? { structureHash: hash, ...(input.map as Record<string, unknown>) } : { structureHash: hash };
    const normalized = normalizeCodeMap(raw);
    if (!normalized.map) return refused(400, "bad_map", "组件映射无效：" + normalized.errors.join("；"));
    const map = normalized.map;
    const shareScope = await componentShareScope(userId, String(input.teamId || "").trim());
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    const generated = codeConnectFiles(map);
    const overrides = input.codeConnect && typeof input.codeConnect === "object" ? input.codeConnect as Record<string, unknown> : {};
    const files: Partial<Record<CodeFramework, string>> = {};
    for (const framework of ["react", "vue"] as CodeFramework[]) {
      const override = typeof overrides[framework] === "string" ? String(overrides[framework]) : "";
      if (override) {
        if (override.length > 65536) return refused(400, "too_large", "Code Connect 文件过大");
        files[framework] = override;
      } else if (generated[framework]) {
        files[framework] = generated[framework];
      }
    }
    const existing = await deps.components.getCodeMap(shareScope, hash);
    await deps.components.putCodeMap(shareScope, {
      structureHash: hash,
      candidateKey: map.candidateKey || null,
      componentName: map.componentName,
      figmaUrl: map.figmaUrl || null,
      targets: JSON.stringify(map.targets),
      props: JSON.stringify(map.props),
      codeConnect: JSON.stringify(files),
      updatedBy: userId,
      at: now()
    });
    await recordComponentEvent(userId, existing ? "component.code_map_updated" : "component.code_mapped", {
      structureHash: hash,
      name: map.componentName,
      targets: Object.keys(map.targets)
    }, shareScope);
    return { ok: true, value: { ok: true, map: Object.assign({}, map, { codeConnect: files }) } };
  }

  async function deleteCodeMap(userId: string, rawHash: string, rawTeamId = ""): Promise<ComponentResult<{ ok: true }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const hash = String(rawHash || "").trim();
    if (!STRUCTURE_HASH.test(hash)) return refused(400, "bad_key", "结构哈希无效");
    const shareScope = await componentShareScope(userId, String(rawTeamId || "").trim());
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    const existing = await deps.components.getCodeMap(shareScope, hash);
    if (!existing) return refused(404, "not_found", "组件映射不存在");
    await deps.components.deleteCodeMap(shareScope, hash);
    await recordComponentEvent(userId, "component.code_map_removed", { structureHash: hash, name: existing.component_name }, shareScope);
    return { ok: true, value: { ok: true } };
  }

  async function importCodeConnect(userId: string, rawFiles: unknown): Promise<ComponentResult<{ parsed: Array<{ file: string; map: unknown }>; unparsed: Array<{ file: string; line: string }>; errors: string[] }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const files = Array.isArray(rawFiles) ? rawFiles.slice(0, 20) : [];
    if (!files.length) return refused(400, "bad_files", "至少提供一个文件");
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
    return { ok: true, value: { parsed, unparsed, errors } };
  }

  async function deleteGroup(userId: string, rawKey: string, rawTeamId = ""): Promise<ComponentResult<{ ok: true; key: string }>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const key = String(rawKey || "");
    if (!GROUP_KEY.test(key)) return refused(400, "bad_key", "组件分组 key 无效");
    const teamId = String(rawTeamId || "").trim();
    const shareScope = await componentShareScope(userId, teamId);
    if (!(await canCurateComponents(shareScope, userId))) {
      return refused(403, "forbidden", "当前账号没有组件库编辑权限");
    }
    await deps.components.deleteSharedGroup(shareScope, key);
    await recordComponentEvent(userId, "component.group_split", { groupKey: key }, shareScope);
    return { ok: true, value: { ok: true, key } };
  }

  /* Coverage of the team's component library against its code maps, and where each confirmed component is used. */
  async function usage(userId: string, rawTeamId = "", options: { projectId?: unknown; designId?: unknown } = {}): Promise<ComponentResult<Record<string, unknown>>> {
    if (!userId) return refused(401, "unauthorized", "需要先登录");
    const projectId = String(options.projectId || "").trim();
    const designId = String(options.designId || "").trim();
    const listResult = await list(userId, rawTeamId, undefined, { projectId, designId });
    if (!listResult.ok) return listResult;
    const value = listResult.value as Record<string, any>;
    const mapsResult = await listCodeMaps(userId, rawTeamId, undefined, projectId);
    if (!mapsResult.ok) return mapsResult;
    const maps = mapsResult.value.maps;
    const candidates: any[] = Array.isArray(value.candidates) ? value.candidates : [];
    const byCandidateKey = new Map<string, PublicCodeMap>();
    const byHash = new Map<string, PublicCodeMap>();
    for (const map of maps) {
      if (!byHash.has(map.structureHash)) byHash.set(map.structureHash, map);
      if (map.candidateKey && !byCandidateKey.has(map.candidateKey)) byCandidateKey.set(map.candidateKey, map);
    }
    const mapOf = (candidate: any): PublicCodeMap | null =>
      (candidate.key && byCandidateKey.get(candidate.key)) ||
      (candidate.structureHash && byHash.get(candidate.structureHash)) ||
      null;
    const candidateByKey = new Map<string, any>();
    for (const candidate of candidates) candidateByKey.set(candidate.key, candidate);
    const groupByKey = new Map<string, any>();
    const groups = (Array.isArray(value.groups) ? value.groups : []).map((group: any) => {
      const keys: string[] = Array.isArray(group.members) ? group.members.map(String) : [];
      keys.forEach((key) => groupByKey.set(key, group));
      const members = keys.map((key) => candidateByKey.get(key)).filter(Boolean);
      const confirmedMembers = members.filter((candidate) => candidate.confirmed);
      const mappedMembers = confirmedMembers.filter((candidate) => Boolean(mapOf(candidate)));
      return {
        key: String(group.key || ""),
        name: String(group.name || ""),
        source: String(group.source || "manual"),
        keys,
        members: members.length,
        confirmed: confirmedMembers.length,
        mapped: mappedMembers.length,
        unmapped: confirmedMembers.length - mappedMembers.length
      };
    });
    const confirmed = candidates.filter((candidate) => candidate.confirmed);
    const summarize = (candidate: any) => {
      const map = mapOf(candidate);
      const group = groupByKey.get(candidate.key);
      const sourceList: any[] = Array.isArray(candidate.sources) ? candidate.sources : [];
      return {
        key: candidate.key,
        name: candidate.name,
        confidence: candidate.confidence,
        structureHash: candidate.structureHash,
        size: candidate.size || null,
        occurrences: Number(candidate.occurrences || 0),
        uniqueProjects: Number(candidate.uniqueProjects || 0),
        uniqueDesigns: Number(candidate.uniqueDesigns || 0),
        sourceCount: sourceList.length,
        sources: sourceList.slice(0, 20).map((source) => ({
          projectId: source.projectId,
          projectName: source.projectName,
          designId: source.designId,
          designName: source.designName,
          boardIndex: source.boardIndex,
          boardName: source.boardName,
          layerIndex: source.layerIndex,
          layerName: source.layerName,
          x: source.x,
          y: source.y,
          w: source.w,
          h: source.h
        })),
        tokens: {
          colors: (candidate.tokens && candidate.tokens.colors || []).slice(0, 12),
          fonts: (candidate.tokens && candidate.tokens.fonts || []).slice(0, 6),
          radii: (candidate.tokens && candidate.tokens.radii || []).slice(0, 6),
          shadows: (candidate.tokens && candidate.tokens.shadows || []).slice(0, 4)
        },
        confirmed: Boolean(candidate.confirmed),
        mapped: Boolean(map),
        group: group ? { key: String(group.key || ""), name: String(group.name || ""), source: String(group.source || "manual") } : null,
        codeMap: map ? {
          componentName: map.componentName,
          targets: Object.keys(map.targets || {}),
          figmaUrl: map.figmaUrl || null,
          updatedAt: map.updatedAt
        } : null
      };
    };
    const mappedCandidates = confirmed.filter((candidate) => Boolean(mapOf(candidate)));
    const mappedCount = mappedCandidates.length;
    const unmappedConfirmed = confirmed.filter((candidate) => !mapOf(candidate));
    const confirmedKeys = new Set(confirmed.map((candidate) => candidate.key));
    const confirmedHashes = new Set(confirmed.map((candidate) => candidate.structureHash).filter(Boolean));
    const orphanCodeMaps = maps
      .filter((map) => !(map.candidateKey && confirmedKeys.has(map.candidateKey)) && !confirmedHashes.has(map.structureHash))
      .map((map) => ({ structureHash: map.structureHash, componentName: map.componentName, candidateKey: map.candidateKey }));
    const components = confirmed
      .map(summarize)
      .sort((a, b) => b.occurrences - a.occurrences || String(a.name).localeCompare(String(b.name), "zh-CN"));
    const totalOccurrences = confirmed.reduce((sum, candidate) => sum + Number(candidate.occurrences || 0), 0);
    const mappedOccurrences = mappedCandidates.reduce((sum, candidate) => sum + Number(candidate.occurrences || 0), 0);
    return {
      ok: true,
      value: {
        generatedAt: now(),
        shared: Boolean(value.shared),
        canEdit: Boolean(value.canEdit),
        filters: {
          teamId: String(rawTeamId || "").trim() || null,
          projectId: projectId || null,
          designId: designId || null
        },
        projects: value.projects || [],
        stats: value.stats || null,
        summary: {
          candidates: candidates.length,
          confirmed: confirmed.length,
          mapped: mappedCount,
          unmapped: unmappedConfirmed.length,
          coverage: confirmed.length ? Math.round((mappedCount / confirmed.length) * 10000) / 10000 : 0,
          occurrences: totalOccurrences,
          mappedOccurrences,
          occurrenceCoverage: totalOccurrences ? Math.round((mappedOccurrences / totalOccurrences) * 10000) / 10000 : 0,
          groups: groups.length,
          codeMaps: maps.length,
          orphanCodeMaps: orphanCodeMaps.length
        },
        components,
        groups,
        unmapped: unmappedConfirmed.map(summarize),
        orphanCodeMaps
      }
    };
  }

  return {
    list,
    preview,
    feedback,
    confirm,
    createGroup,
    suggestGroups,
    listCodeMaps,
    exportCodeMaps,
    saveCodeMap,
    deleteCodeMap,
    importCodeConnect,
    deleteGroup,
    usage
  };
}

export type ComponentService = ReturnType<typeof createComponentService>;
