import { now } from "../db";
import type { ProjectRow } from "../types";
import type { DesignMeta } from "../repositories/designs";
import type { designsRepo } from "../repositories/designs";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { eventsRepo } from "../repositories/collab";
import type { createNotifier } from "./notifier";
import type { createWebhookService } from "./webhooks";
import type { StorageDriver } from "../storage";

/* One design, saved, deleted, restored and versioned once for every way in: the page, the v1 API, the plugins and,
   through the API, the CLI and MCP. Validation, archiving, notifications, webhooks and audit all happen here. */

export type DesignFailure = { status: number; code: string; message: string };
export type DesignResult<T> = ({ ok: true; value: T } | { ok: false; failure: DesignFailure });

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export type DesignSource = "web" | "api" | "figma" | "xd";

function refused<T = never>(status: number, code: string, message: string): DesignResult<T> {
  return { ok: false, failure: { status, code, message } };
}

interface Access {
  project: ProjectRow;
}

export function createDesignService(deps: {
  projects: Pick<ReturnType<typeof projectsRepo>, "access" | "projectMembers">;
  teams: Pick<ReturnType<typeof teamsRepo>, "members">;
  designs: ReturnType<typeof designsRepo>;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
  notifier: Pick<ReturnType<typeof createNotifier>, "notify">;
  webhook: Pick<ReturnType<typeof createWebhookService>, "emit">;
  storage: Pick<StorageDriver, "remove">;
}) {
  async function accessFor(actorId: string, projectId: string, level: "read" | "write"): Promise<DesignResult<Access>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const row = await deps.projects.access(actorId, projectId);
    if (!row) return refused(404, "not_found", "项目不存在或没有权限");
    const teamAdmin = row.teamRole === "owner" || row.teamRole === "admin";
    const role = row.projectRole || "";
    const creator = row.creator === actorId;
    const allowed = level === "read"
      ? teamAdmin || Boolean(role) || creator
      : teamAdmin || role === "manager" || role === "editor" || creator;
    if (!allowed) return refused(403, "forbidden", "没有这个项目的权限");
    return { ok: true, value: { project: row as ProjectRow } };
  }

  /* Who hears of a design change: the team's owners and admins, and whoever is on the project. */
  async function audience(project: ProjectRow) {
    const members = await deps.teams.members(project.team_id);
    const projectMembers = await deps.projects.projectMembers(project.id);
    const allowed = new Set(projectMembers.map((member) => member.userId));
    return members.filter((member) => member.role === "owner" || member.role === "admin" || allowed.has(member.userId));
  }

  async function announceSaved(input: {
    project: ProjectRow;
    actorId: string;
    by: string;
    designId: string;
    meta: DesignMeta;
    layers: number;
    source: DesignSource;
    eventKind: string;
    eventPayload: Record<string, unknown>;
    meta_?: RequestMeta;
  }) {
    await deps.events.record(input.actorId, input.eventKind, input.eventPayload, now(), input.project.id, input.meta_);
    try {
      const members = await audience(input.project);
      await deps.notifier.notify(members.map((member) => member.userId), {
        kind: "design.saved",
        projectId: input.project.id,
        designId: input.designId,
        payload: { projectName: input.project.name, name: input.meta.name, layers: input.meta.layers, by: input.by },
        exceptUserId: input.actorId
      });
    } catch (error) {
      /* The design is already saved; a notification failure must not undo it. */
    }
    void deps.webhook.emit({ id: input.project.id, name: input.project.name, teamId: input.project.team_id }, "design.saved", {
      designId: input.designId,
      name: input.meta.name,
      layers: input.meta.layers,
      by: input.by,
      source: input.source
    });
  }

  /* The page's save: the browser already parsed the file, so the body only has to be an object. */
  async function saveWeb(input: {
    actorId: string;
    projectId: string;
    rawDesignId: string;
    body: unknown;
    by: string;
    meta?: RequestMeta;
  }): Promise<DesignResult<{ design: DesignMeta }>> {
    const access = await accessFor(input.actorId, input.projectId, "write");
    if (!access.ok) return access;
    const project = access.value.project;
    const designId = String(input.rawDesignId || "").slice(0, 120);
    if (!designId) return refused(400, "bad_design", "缺少设计稿 id");
    const body = input.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return refused(400, "bad_design", "设计稿内容必须是 JSON 对象");
    }
    const record = body as { name?: string; format?: string; parserVersion?: number; artboards?: unknown[] };
    const artboards = Array.isArray(record.artboards) ? record.artboards : [];
    const layers = artboards.reduce((sum: number, board) => {
      const list = board && typeof board === "object" ? (board as { layers?: unknown[] }).layers : undefined;
      return sum + (Array.isArray(list) ? list.length : 0);
    }, 0);
    const meta = await deps.designs.save(project.id, null, {
      id: designId,
      name: String(record.name || designId).slice(0, 200),
      format: String(record.format || "unknown").slice(0, 24),
      parserVersion: Number(record.parserVersion || 0) || 0,
      artboards: artboards.length,
      layers,
      body: { ...record, id: designId }
    }, now());
    await announceSaved({
      project,
      actorId: input.actorId,
      by: input.by,
      designId,
      meta,
      layers,
      source: "web",
      eventKind: "design.saved",
      eventPayload: { project: project.id, id: designId, layers },
      meta_: input.meta
    });
    return { ok: true, value: { design: meta } };
  }

  function validateImport(body: unknown): DesignResult<{ designId: string; record: Record<string, unknown>; artboards: unknown[]; layers: number }> {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return refused(400, "bad_design", "设计稿内容必须是 JSON 对象");
    }
    const record = body as Record<string, unknown>;
    const rawId = String(record.id || record.designId || "").trim().slice(0, 120);
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(rawId)) {
      return refused(400, "bad_design", "设计稿 id 只能包含字母、数字、点、下划线、冒号和连字符");
    }
    const artboards = Array.isArray(record.artboards) ? record.artboards : [];
    if (!artboards.length) return refused(400, "bad_design", "设计稿至少需要一张画板");
    if (artboards.length > 2000) return refused(400, "bad_design", "画板数量超过 2000");
    let layers = 0;
    for (const board of artboards) {
      if (!board || typeof board !== "object" || Array.isArray(board)) {
        return refused(400, "bad_design", "画板必须是 JSON 对象");
      }
      const width = Number((board as { width?: unknown }).width);
      const height = Number((board as { height?: unknown }).height);
      if (!(width > 0) || !(height > 0)) return refused(400, "bad_design", "画板尺寸无效");
      const list = (board as { layers?: unknown }).layers;
      layers += Array.isArray(list) ? list.length : 0;
    }
    if (layers > 200000) return refused(400, "bad_design", "图层数量超过 200000");
    return { ok: true, value: { designId: rawId, record, artboards, layers } };
  }

  /* The API's and plugins' import: the body carries the design id and its artboards, and is validated strictly. */
  async function importDesign(input: {
    actorId: string;
    projectId: string;
    body: unknown;
    by: string;
    source: Exclude<DesignSource, "web">;
    meta?: RequestMeta;
  }): Promise<DesignResult<{ design: DesignMeta }>> {
    const access = await accessFor(input.actorId, input.projectId, "write");
    if (!access.ok) return access;
    const project = access.value.project;
    const checked = validateImport(input.body);
    if (!checked.ok) return checked;
    const { designId, record, artboards, layers } = checked.value;
    const meta = await deps.designs.save(project.id, null, {
      id: designId,
      name: String(record.name || designId).slice(0, 200),
      format: String(record.format || "unknown").slice(0, 24),
      parserVersion: Number(record.parserVersion || 0) || 0,
      artboards: artboards.length,
      layers,
      body: { ...record, id: designId, projectId: project.id }
    }, now());
    await announceSaved({
      project,
      actorId: input.actorId,
      by: input.by,
      designId,
      meta,
      layers,
      source: input.source,
      eventKind: "api.design.imported",
      eventPayload: {
        project: project.id,
        id: designId,
        name: meta.name,
        artboards: meta.artboards,
        layers: meta.layers,
        source: input.source
      },
      meta_: input.meta
    });
    return { ok: true, value: { design: meta } };
  }

  async function remove(input: {
    actorId: string;
    projectId: string;
    rawDesignId: string;
    meta?: RequestMeta;
  }): Promise<DesignResult<{ ok: true; removed: boolean }>> {
    const access = await accessFor(input.actorId, input.projectId, "write");
    if (!access.ok) return access;
    const result = await deps.designs.remove(access.value.project.id, decodeURIComponent(input.rawDesignId));
    if (result.removed) {
      for (const key of result.verificationKeys) {
        try {
          await deps.storage.remove(key);
        } catch (error) {
          /* A missing verification image must not undo deleting the design. */
        }
      }
      await deps.events.record(input.actorId, "design.deleted", { project: access.value.project.id }, now(), access.value.project.id, input.meta);
    }
    return { ok: true, value: { ok: true, removed: result.removed } };
  }

  async function restore(input: {
    actorId: string;
    projectId: string;
    rawDesignId: string;
    rawVersionNo: string | number;
    by: string;
    meta?: RequestMeta;
  }): Promise<DesignResult<{ design: DesignMeta; restoredFrom: number }>> {
    const access = await accessFor(input.actorId, input.projectId, "write");
    if (!access.ok) return access;
    const project = access.value.project;
    const designId = decodeURIComponent(input.rawDesignId);
    const versionNo = typeof input.rawVersionNo === "number" ? input.rawVersionNo : Number.parseInt(String(input.rawVersionNo ?? ""), 10);
    if (!Number.isFinite(versionNo) || versionNo < 1) return refused(400, "bad_version", "版本号无效");
    const found = await deps.designs.loadVersion(project.id, designId, versionNo);
    if (!found) return refused(404, "not_found", "这个版本不存在");
    const meta = await deps.designs.save(project.id, null, {
      id: designId,
      name: found.meta.name,
      format: found.meta.format,
      parserVersion: found.meta.parserVersion,
      artboards: found.meta.artboards,
      layers: found.meta.layers,
      body: found.payload
    }, now());
    await deps.events.record(input.actorId, "design.restored", { project: project.id, id: designId, version: versionNo }, now(), project.id, input.meta);
    try {
      const members = await audience(project);
      await deps.notifier.notify(members.map((member) => member.userId), {
        kind: "version.restored",
        projectId: project.id,
        designId,
        payload: { projectName: project.name, name: found.meta.name, version: versionNo, by: input.by },
        exceptUserId: input.actorId
      });
    } catch (error) {
      /* The restore is already saved; a notification failure must not undo it. */
    }
    void deps.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "design.restored", {
      designId,
      version: versionNo,
      name: found.meta.name,
      by: input.by
    });
    return { ok: true, value: { design: meta, restoredFrom: versionNo } };
  }

  async function list(actorId: string, projectId: string): Promise<DesignResult<{ designs: DesignMeta[] }>> {
    const access = await accessFor(actorId, projectId, "read");
    if (!access.ok) return access;
    return { ok: true, value: { designs: await deps.designs.listMeta(access.value.project.id) } };
  }

  async function load(actorId: string, projectId: string, rawDesignId: string): Promise<DesignResult<{ design: unknown }>> {
    const access = await accessFor(actorId, projectId, "read");
    if (!access.ok) return access;
    const design = await deps.designs.load(access.value.project.id, decodeURIComponent(rawDesignId));
    if (!design) return refused(404, "not_found", "设计稿不存在");
    return { ok: true, value: { design } };
  }

  async function versions(actorId: string, projectId: string, rawDesignId: string): Promise<DesignResult<{ versions: Awaited<ReturnType<ReturnType<typeof designsRepo>["listVersions"]>> }>> {
    const access = await accessFor(actorId, projectId, "read");
    if (!access.ok) return access;
    return {
      ok: true,
      value: { versions: await deps.designs.listVersions(access.value.project.id, decodeURIComponent(rawDesignId)) }
    };
  }

  async function version(actorId: string, projectId: string, rawDesignId: string, rawVersionNo: string | number): Promise<DesignResult<{ version: Awaited<ReturnType<ReturnType<typeof designsRepo>["listVersions"]>>[number]; design: unknown }>> {
    const access = await accessFor(actorId, projectId, "read");
    if (!access.ok) return access;
    const versionNo = typeof rawVersionNo === "number" ? rawVersionNo : Number.parseInt(String(rawVersionNo ?? ""), 10);
    if (!Number.isFinite(versionNo) || versionNo < 1) return refused(400, "bad_version", "版本号无效");
    const found = await deps.designs.loadVersion(access.value.project.id, decodeURIComponent(rawDesignId), versionNo);
    if (!found) return refused(404, "not_found", "这个版本不存在");
    return { ok: true, value: { version: found.meta, design: found.payload } };
  }

  return { saveWeb, importDesign, remove, restore, list, load, versions, version };
}

export type DesignService = ReturnType<typeof createDesignService>;
