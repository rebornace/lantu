import { now, uid } from "../db";
import { publicProjectCanvas, requestMeta } from "../http";
import type { ProjectRow } from "../types";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { designsRepo } from "../repositories/designs";
import type { eventsRepo, filesRepo } from "../repositories/collab";

/* A project, made once for every way in: the page, the v1 API and, through it, the CLI and MCP. Making, changing,
   copying and removing a project run through the same rules and leave the same audit trail wherever the call comes
   from. A failure carries the answer to give. */

export type ProjectFailure = { status: number; code: string; message: string };
export type ProjectResult<T> = ({ ok: true; value: T } | { ok: false; failure: ProjectFailure });

export interface ProjectFields {
  name?: string;
  type?: string;
  folder?: string;
  cover?: string;
  category?: string;
}

export interface ProjectPatch extends ProjectFields {
  /* on or off for the comment approval of the project */
  approvalEnabled?: boolean;
  /* the canvas as the client sends it; checked and normalised before it is kept */
  canvas?: unknown;
}

export interface CopiedProject {
  project: ProjectRow;
  copied: { designs: number; files: number };
}

/* What a cover may be: one of these names, or an inline PNG, JPEG or WebP. */
export const COVER_PRESETS = ["phone", "web", "system", "brand", "flow", "doc", "folder"];

export function parseProjectCanvas(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("画布分组格式不正确");
  const value = raw as { groups?: unknown; designGroups?: unknown; elements?: unknown; prototype?: unknown };
  if (!Array.isArray(value.groups) || !value.designGroups || typeof value.designGroups !== "object" || Array.isArray(value.designGroups)) {
    throw new Error("画布分组格式不正确");
  }
  if (value.groups.length > 200) throw new Error("画布分组最多 200 个");
  const ids = new Set<string>();
  const groups = value.groups.map((item: any) => {
    const id = String(item && item.id || "").trim().slice(0, 80);
    const name = String(item && item.name || "").trim().slice(0, 80);
    const parentId = String(item && item.parentId || "").trim().slice(0, 80);
    if (!id || !name || ids.has(id)) throw new Error("画布分组 id 或名称无效");
    ids.add(id);
    return { id, name, parentId };
  });
  const byId = new Map(groups.map((group) => [group.id, group]));
  for (const group of groups) {
    if (group.parentId && !ids.has(group.parentId)) throw new Error("画布父分组不存在");
    const seen = new Set<string>();
    let cursor = group;
    while (cursor.parentId) {
      if (seen.has(cursor.id)) throw new Error("画布分组不能循环嵌套");
      seen.add(cursor.id);
      cursor = byId.get(group.parentId)!;
    }
  }
  const entries = Object.entries(value.designGroups as Record<string, unknown>);
  if (entries.length > 1000) throw new Error("画布设计稿归属最多 1000 条");
  const designGroups: Record<string, string> = {};
  for (const [designId, groupId] of entries) {
    const key = String(designId || "").trim().slice(0, 120);
    const target = String(groupId || "").trim().slice(0, 80);
    if (!key || (target && !ids.has(target))) throw new Error("画布设计稿分组无效");
    if (key) designGroups[key] = target;
  }
  const rawElements = value.elements === undefined ? [] : value.elements;
  if (!Array.isArray(rawElements)) throw new Error("画布元素格式不正确");
  if (rawElements.length > 1000) throw new Error("画布元素最多 1000 个");
  const elementIds = new Set<string>();
  const elements = rawElements.map((item: any) => {
    const id = String(item && item.id || "").trim().slice(0, 80);
    const type = String(item && item.type || "");
    const groupId = String(item && item.groupId || "").trim().slice(0, 80);
    if (!id || elementIds.has(id) || ["text", "link", "connector"].indexOf(type) < 0 || !groupId) {
      throw new Error("画布元素 id、类型或分组无效");
    }
    elementIds.add(id);
    const x = Number(item.x); const y = Number(item.y);
    const width = Number(item.width); const height = Number(item.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || Math.abs(x) > 100000 || Math.abs(y) > 100000 || width > 100000 || height > 100000) {
      throw new Error("画布元素坐标或尺寸无效");
    }
    const text = String(item.text || "").slice(0, 2000);
    let url = String(item.url || "").slice(0, 2000);
    if (type === "link") {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad");
      } catch (error) { throw new Error("画布链接只允许 http/https"); }
    } else {
      url = "";
    }
    const color = /^#[0-9a-f]{6}$/i.test(String(item.color || "")) ? String(item.color).toUpperCase() : "#2878FF";
    const strokeWidth = Number(item.strokeWidth);
    const sourceBoardKey = type === "connector" ? String(item.sourceBoardKey || "").trim().slice(0, 180) : "";
    const targetBoardKey = type === "connector" ? String(item.targetBoardKey || "").trim().slice(0, 180) : "";
    if (type === "connector" && (!sourceBoardKey || !targetBoardKey || sourceBoardKey === targetBoardKey)) {
      throw new Error("画布连线端点无效");
    }
    return Object.assign({ id, type, groupId, x, y, width, height, text, url, points: [], color, strokeWidth: Number.isFinite(strokeWidth) ? Math.max(1, Math.min(50, strokeWidth)) : 4 }, type === "connector" ? { sourceBoardKey, targetBoardKey } : {});
  });
  const rawPrototype = value.prototype === undefined ? {} : value.prototype;
  if (!rawPrototype || typeof rawPrototype !== "object" || Array.isArray(rawPrototype)) throw new Error("交互原型格式不正确");
  const prototypeValue = rawPrototype as { startBoardKey?: unknown; hotspots?: unknown; scroll?: unknown; device?: unknown };
  const startBoardKey = String(prototypeValue.startBoardKey || "").trim().slice(0, 180);
  const rawHotspots = prototypeValue.hotspots === undefined ? [] : prototypeValue.hotspots;
  if (!Array.isArray(rawHotspots)) throw new Error("交互原型热区格式不正确");
  if (rawHotspots.length > 500) throw new Error("交互原型热区最多 500 个");
  const hotspotIds = new Set<string>();
  const hotspots = rawHotspots.map((item: any) => {
    const id = String(item && item.id || "").trim().slice(0, 80);
    const boardKey = String(item && item.boardKey || "").trim().slice(0, 180);
    const targetBoardKey = String(item && item.targetBoardKey || "").trim().slice(0, 180);
    const action = String(item && item.action || "");
    /* "return" is the Lanhu-style back-to-source target: it needs a source board but no target board */
    const isReturn = targetBoardKey === "return";
    if (!id || hotspotIds.has(id) || !boardKey || !targetBoardKey || (!isReturn && boardKey === targetBoardKey) || action !== "navigate") {
      throw new Error("交互原型热区 id、端点或动作无效");
    }
    hotspotIds.add(id);
    const rawType = String(item && item.type || (isReturn ? "return" : "link"));
    /* type and target must agree: a "return" hotspot targets the sentinel, a "link" hotspot targets a board */
    if (rawType !== (isReturn ? "return" : "link")) throw new Error("交互原型热区类型无效");
    const type = rawType;
    const coordinates = [item.x, item.y, item.width, item.height];
    if (!coordinates.every(value => typeof value === "number" && Number.isFinite(value))) throw new Error("交互原型热区坐标无效");
    const [x, y, width, height] = coordinates as number[];
    if (x < 0 || y < 0 || x > 1 || y > 1 || width <= 0 || height <= 0 || x + width > 1.000001 || y + height > 1.000001) {
      throw new Error("交互原型热区坐标越界");
    }
    return { id, boardKey, targetBoardKey, x, y, width, height, action, type };
  });
  /* Per-board fixed (sticky) areas, keyed by stable board key, in design pixels */
  const rawScroll = prototypeValue.scroll === undefined ? {} : prototypeValue.scroll;
  if (!rawScroll || typeof rawScroll !== "object" || Array.isArray(rawScroll)) throw new Error("交互原型固定区域格式不正确");
  const scrollSource = rawScroll as Record<string, unknown>;
  const scrollKeys = Object.keys(scrollSource);
  if (scrollKeys.length > 1000) throw new Error("交互原型固定区域最多 1000 项");
  const scroll: Record<string, { top: number; bottom: number }> = {};
  for (const key of scrollKeys) {
    const boardKey = key.trim().slice(0, 180);
    const entry = scrollSource[boardKey] as any;
    if (!boardKey || !entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("交互原型固定区域格式不正确");
    const offset = (n: unknown, label: string) => {
      if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 5000) throw new Error("交互原型固定区域" + label + "无效");
      return n;
    };
    scroll[boardKey] = { top: offset(entry.top, "顶部高度"), bottom: offset(entry.bottom, "底部高度") };
  }
  /* Demo device: auto | iphone | android | pad | custom; custom carries a size and a background */
  const rawDevice = prototypeValue.device === undefined ? {} : prototypeValue.device;
  if (!rawDevice || typeof rawDevice !== "object" || Array.isArray(rawDevice)) throw new Error("交互原型设备格式不正确");
  const deviceValue = rawDevice as { type?: unknown; name?: unknown; width?: unknown; height?: unknown; background?: unknown; statusBar?: unknown };
  const deviceType = deviceValue.type === undefined ? "auto" : String(deviceValue.type);
  if (["auto", "iphone", "android", "pad", "custom"].indexOf(deviceType) < 0) throw new Error("交互原型设备类型无效");
  const deviceSize = (n: unknown, label: string) => {
    if (n === undefined || n === null || n === 0) return 0;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 100 || n > 5000) throw new Error("交互原型设备" + label + "无效");
    return Math.round(n);
  };
  const deviceBackground = deviceValue.background === undefined ? "#ffffff" : String(deviceValue.background).trim();
  if (!/^#[0-9a-fA-F]{3,8}$/.test(deviceBackground)) throw new Error("交互原型设备背景色无效");
  const device = {
    type: deviceType,
    name: String(deviceValue.name || "").trim().slice(0, 60),
    width: deviceSize(deviceValue.width, "宽度"),
    height: deviceSize(deviceValue.height, "高度"),
    background: deviceBackground,
    statusBar: deviceValue.statusBar === undefined ? true : deviceValue.statusBar === true
  };
  return JSON.stringify({ groups, designGroups, elements, prototype: { startBoardKey, hotspots, scroll, device } });
}

export function createProjectService(deps: {
  projects: ReturnType<typeof projectsRepo>;
  teams: ReturnType<typeof teamsRepo>;
  designs: ReturnType<typeof designsRepo>;
  files: ReturnType<typeof filesRepo>;
  events: ReturnType<typeof eventsRepo>;
  /* the team a person belongs to when none is named */
  teamFor: (userId: string) => Promise<{ id: string }>;
}) {
  function refused(status: number, code: string, message: string): ProjectResult<never> {
    return { ok: false, failure: { status, code, message } };
  }

  function coverValue(raw: string): ProjectResult<string> {
    const preset = COVER_PRESETS.includes(raw);
    const inline = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw);
    if (raw && !preset && !inline) return refused(400, "bad_cover", "项目封面必须是预设或 PNG/JPEG/WebP 图片");
    if (raw.length > 300_000) return refused(400, "cover_too_large", "项目封面图片太大");
    return { ok: true, value: raw };
  }

  /* A new project. Whoever asks for it becomes its manager; without a team it lands in their own. */
  async function create(input: ProjectFields & {
    actor: string;
    /* the page names the id of a project it made offline; the API leaves it to the server */
    id?: string;
    /* already normalised by `canvas` of the patch, or left out for an empty canvas */
    canvasJson?: string;
    teamId?: string;
  }): Promise<ProjectResult<ProjectRow>> {
    if (input.teamId && !(await deps.teams.memberRole(input.teamId, input.actor))) {
      return refused(403, "forbidden", "不能在其他团队创建项目");
    }
    const cover = coverValue(input.cover || "");
    if (!cover.ok) return cover;
    const team = input.teamId ? await deps.teams.byId(input.teamId) : null;
    const teamId = team ? team.id : (await deps.teamFor(input.actor)).id;
    const createdAt = now();
    const project = await deps.projects.create({
      id: input.id || uid("proj"),
      team_id: teamId,
      name: String(input.name || "未命名项目").slice(0, 120),
      type: String(input.type || "project"),
      folder: String(input.folder || "all"),
      cover: cover.value || "phone",
      canvas_json: input.canvasJson || '{"groups":[],"designGroups":{}}',
      category: String(input.category || "mobile"),
      approval_enabled: 0,
      creator: input.actor,
      created_at: createdAt,
      updated_at: createdAt
    });
    await deps.projects.addProjectMember(project.id, input.actor, "manager", input.actor, createdAt);
    await deps.events.record(input.actor, "project.created", { id: project.id, name: project.name }, now(), project.id);
    return { ok: true, value: project };
  }

  /* The page syncs a project it made offline under the id it gave it; when that project is already here, the
     fields it sends replace what is kept, and nothing else is made. */
  async function ensure(input: Parameters<typeof create>[0] & { canvasJson?: string }): Promise<ProjectResult<ProjectRow>> {
    const id = String(input.id || "").slice(0, 80);
    if (id) {
      const existing = await deps.teams.ownedProject(input.actor, id);
      if (existing) {
        await deps.projects.update(id, {
          name: input.name || existing.name,
          type: input.type || existing.type,
          folder: input.folder || existing.folder,
          cover: input.cover || existing.cover,
          category: input.category || existing.category || "mobile",
          canvas_json: input.canvasJson || existing.canvas_json,
          approval_enabled: existing.approval_enabled,
          updated_at: now()
        });
        return { ok: true, value: (await deps.projects.byId(id)) as ProjectRow };
      }
    }
    return create(input);
  }

  /* Change what a project is called and how it is sorted and shown. */
  async function change(input: { project: ProjectRow; patch: ProjectPatch }): Promise<ProjectResult<ProjectRow>> {
    const { project, patch } = input;
    let cover = project.cover;
    if (patch.cover !== undefined) {
      const checked = coverValue(String(patch.cover || ""));
      if (!checked.ok) return checked;
      cover = checked.value;
    }
    const approvalEnabled = patch.approvalEnabled === undefined
      ? project.approval_enabled
      : patch.approvalEnabled ? 1 : 0;
    let canvasJson = project.canvas_json;
    if (patch.canvas !== undefined) {
      try {
        canvasJson = parseProjectCanvas(patch.canvas);
      } catch (error) {
        return refused(400, "bad_canvas", (error as Error).message);
      }
    }
    await deps.projects.update(project.id, {
      name: String(patch.name || project.name),
      type: String(patch.type || project.type),
      folder: String(patch.folder || project.folder),
      cover,
      canvas_json: canvasJson,
      category: String(patch.category || project.category || "mobile"),
      approval_enabled: approvalEnabled,
      updated_at: now()
    });
    return { ok: true, value: (await deps.projects.byId(project.id)) as ProjectRow };
  }

  /* Copy a project as a template: content and (by default) original files only.
     Comments, versions, shares, tokens, webhooks, favourites and approval state
     are intentionally left behind; they are collaboration history, not content. */
  async function copy(input: {
    actor: { id: string };
    source: ProjectRow;
    name?: string;
    includeFiles?: boolean;
    includeMembers?: boolean;
    meta?: ReturnType<typeof requestMeta>;
  }): Promise<CopiedProject> {
    const user = input.actor;
    const source = input.source;
    const name = String(input.name || source.name + " 副本").trim().slice(0, 120) || "项目副本";
    const includeFiles = input.includeFiles !== false;
    const includeMembers = input.includeMembers === true;
    const createdAt = now();
    let projectId = uid("proj");
    while (await deps.projects.byId(projectId)) projectId = uid("proj");
    const project = await deps.projects.create({
      id: projectId,
      team_id: source.team_id,
      name,
      type: source.type,
      folder: source.folder,
      cover: source.cover,
      canvas_json: source.canvas_json,
      category: source.category || "mobile",
      approval_enabled: 0,
      creator: user.id,
      created_at: createdAt,
      updated_at: createdAt
    });
    const fileIdMap: Record<string, string> = {};
    const designIdMap: Record<string, string> = {};
    const boardKeyMap: Record<string, string> = {};
    const sourceCanvas = publicProjectCanvas(source.canvas_json);
    let fileCount = 0;
    let designCount = 0;
    try {
      await deps.projects.addProjectMember(project.id, user.id, "manager", user.id, createdAt);
      /* Membership is access, not content: a copied project starts with only the
         person who made it unless they explicitly ask to bring teammates along. */
      if (includeMembers) {
        const copiedMembers = await deps.projects.projectMembers(source.id);
        for (const member of copiedMembers) {
          if (member.userId === user.id) continue;
          if (!(await deps.teams.memberRole(project.team_id, member.userId))) continue;
          await deps.projects.addProjectMember(project.id, member.userId, member.role, user.id, createdAt);
        }
      }

      if (includeFiles) {
        const sourceFiles = await deps.files.listByProject(source.id);
        for (const row of sourceFiles) {
          const id = uid("file");
          fileIdMap[row.id] = id;
          await deps.files.create({
            id,
            project_id: project.id,
            user_id: user.id,
            name: row.name,
            ext: row.ext,
            kind: row.kind,
            size: row.size,
            sha256: row.sha256,
            storage_key: row.storage_key,
            boards: row.boards,
            meta: row.meta,
            created_at: createdAt
          });
          fileCount += 1;
        }
      }

      const sourceDesigns = await deps.designs.listMeta(source.id);
      for (const meta of sourceDesigns) {
        const payload = await deps.designs.load(source.id, meta.id) as Record<string, unknown> | null;
        if (!payload) continue;
        const clone = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
        const newId = uid("design");
        designIdMap[meta.id] = newId;
        clone.id = newId;
        clone.projectId = project.id;
        if (Object.prototype.hasOwnProperty.call(clone, "fileId")) {
          const nextFileId = fileIdMap[String(clone.fileId)];
          if (includeFiles && nextFileId) clone.fileId = nextFileId;
          else delete clone.fileId;
        }
        const artboards = Array.isArray(clone.artboards) ? clone.artboards as Array<Record<string, unknown>> : [];
        artboards.forEach((board, index) => {
          if (board && typeof board === "object") board.id = newId + "-a" + index;
          boardKeyMap[meta.id + ":" + index] = newId + ":" + index;
        });
        const layers = artboards.reduce((sum, board) => {
          const list = Array.isArray(board.layers) ? board.layers : [];
          return sum + list.length;
        }, 0);
        await deps.designs.save(project.id, null, {
          id: newId,
          name: meta.name,
          format: meta.format,
          parserVersion: meta.parserVersion,
          artboards: artboards.length,
          layers,
          body: clone
        }, createdAt);
        designCount += 1;
      }
      const copiedDesignGroups: Record<string, string> = {};
      Object.keys(sourceCanvas.designGroups).forEach(function (sourceDesignId) {
        const copiedDesignId = designIdMap[sourceDesignId];
        if (copiedDesignId) copiedDesignGroups[copiedDesignId] = sourceCanvas.designGroups[sourceDesignId];
      });
      const copiedElements = (sourceCanvas.elements || []).map((element: any) => element.type === "connector"
        ? Object.assign({}, element, {
            sourceBoardKey: boardKeyMap[element.sourceBoardKey] || element.sourceBoardKey,
            targetBoardKey: boardKeyMap[element.targetBoardKey] || element.targetBoardKey
          })
        : element
      );
      const sourceScroll = sourceCanvas.prototype.scroll || {};
      const copiedScroll: Record<string, { top: number; bottom: number }> = {};
      for (const key of Object.keys(sourceScroll)) {
        const mappedKey = boardKeyMap[key] || key;
        copiedScroll[mappedKey] = sourceScroll[key];
      }
      const copiedPrototype = {
        startBoardKey: boardKeyMap[sourceCanvas.prototype.startBoardKey] || sourceCanvas.prototype.startBoardKey,
        hotspots: (sourceCanvas.prototype.hotspots || []).map((hotspot: any) => Object.assign({}, hotspot, {
          boardKey: boardKeyMap[hotspot.boardKey] || hotspot.boardKey,
          /* "return" is a sentinel, not a board key: boardKeyMap never has it, so the fallback keeps it */
          targetBoardKey: boardKeyMap[hotspot.targetBoardKey] || hotspot.targetBoardKey
        })),
        scroll: copiedScroll,
        device: sourceCanvas.prototype.device || { type: "auto", name: "", width: 0, height: 0, background: "#ffffff" }
      };
      await deps.projects.update(project.id, {
        canvas_json: JSON.stringify({ groups: sourceCanvas.groups, designGroups: copiedDesignGroups, elements: copiedElements, prototype: copiedPrototype }),
        updated_at: createdAt
      });
    } catch (error) {
      /* Never leave a half-copied project behind; blobs are shared with the
         source, so removing this project's rows is enough. */
      try { await deps.projects.purge(project.id); } catch (cleanupError) { /* ignore */ }
      throw error;
    }

    await deps.events.record(user.id, "project.copied", {
      source: source.id,
      id: project.id,
      name: project.name,
      designs: designCount,
      files: fileCount
    }, now(), project.id, input.meta);
    const fresh = (await deps.projects.byId(project.id)) as ProjectRow;
    return { project: fresh, copied: { designs: designCount, files: fileCount } };
  }

  /* To the bin, not gone: the project can be restored for a while (see the trash routes). */
  async function remove(input: { actor: string; project: ProjectRow; meta?: ReturnType<typeof requestMeta> }) {
    await deps.projects.softDelete(input.project.id, now(), input.actor);
    await deps.events.record(input.actor, "project.deleted", { id: input.project.id, name: input.project.name }, now(), input.project.id, input.meta);
  }

  return { create, ensure, change, copy, remove };
}

export type ProjectService = ReturnType<typeof createProjectService>;
