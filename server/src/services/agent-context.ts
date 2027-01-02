import crypto from "node:crypto";
import { collectDesignTokens, type DesignTokens } from "./design-tokens";
import type { commentsRepo } from "../repositories/collab";
import type { designsRepo, DesignMeta, VersionMeta } from "../repositories/designs";
import type { ProjectRow } from "../types";

/* Agent context and design changes: compact, budgeted context built from the real design, and semantic diffs between
   archived versions or the current design. Both are deterministic and read-only. */

export type AgentFailure = { status: number; code: string; message: string };
export type AgentResult<T> = ({ ok: true; value: T } | { ok: false; failure: AgentFailure });

const RESOURCES = ["boards", "text", "tokens", "comments", "prototype", "layers"];
const DEFAULT_RESOURCES = ["boards", "text", "tokens", "comments"];
const DEFAULT_MAX_TOKENS = 4000;
const MIN_MAX_TOKENS = 256;
const MAX_MAX_TOKENS = 32000;

function refused<T = never>(status: number, code: string, message: string): AgentResult<T> {
  return { ok: false, failure: { status, code, message } };
}

/* Rough token estimate: ASCII text is about four characters per token, while CJK and other
   non-ASCII characters are much denser. Counting them heavier keeps a budget honest for Chinese. */
function estimateTokens(value: unknown): number {
  try {
    const text = JSON.stringify(value) || "";
    let ascii = 0;
    let other = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text.charCodeAt(i) <= 0x7f) ascii += 1;
      else other += 1;
    }
    return Math.ceil(ascii / 4 + other * 1.2);
  } catch (error) {
    return 0;
  }
}

function textOf(value: unknown): string {
  return value == null ? "" : String(value);
}

function displayValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.length > 160) {
      const digest = crypto.createHash("sha256").update(value).digest("hex").slice(0, 12);
      return value.slice(0, 160) + "… (len " + value.length + ", sha256 " + digest + ")";
    }
    return value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map(displayValue);
  if (value && typeof value === "object") return canonicalize(value);
  return value;
}

function canonicalize(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.length > 240) return "sha256:" + crypto.createHash("sha256").update(value).digest("hex").slice(0, 16) + ":len" + value.length;
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    Object.keys(value as Record<string, unknown>).sort().forEach((key) => {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) return;
      out[key] = canonicalize(item);
    });
    return out;
  }
  return value;
}

function shrinkArray(holder: Record<string, unknown>, key: string, minimum = 0): boolean {
  const list = holder[key];
  if (!Array.isArray(list)) return false;
  if (list.length <= minimum) return false;
  const nextLength = Math.max(minimum, Math.min(list.length - 1, Math.ceil(list.length * 0.6)));
  holder[key] = list.slice(0, nextLength);
  return true;
}

function textEntries(design: any, boardIndex?: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  (design && Array.isArray(design.artboards) ? design.artboards : []).forEach((board: any, index: number) => {
    if (boardIndex !== undefined && index !== boardIndex) return;
    (board && Array.isArray(board.layers) ? board.layers : []).forEach((layer: any) => {
      if (!layer || layer.kind !== "text" || !layer.text) return;
      const style = typeof layer.text === "object" ? layer.text : { content: textOf(layer.text) };
      out.push({
        boardIndex: index,
        boardName: textOf(board.name),
        layerName: textOf(layer.name),
        content: textOf(style.content),
        style: {
          family: textOf(style.family),
          size: Number(style.size) || 0,
          weight: textOf(style.weight),
          lineHeight: Number(style.lineHeight) || 0,
          color: style.color && typeof style.color === "object" ? textOf(style.color.hex) : textOf(style.color)
        }
      });
    });
  });
  return out;
}

function layerEntries(design: any, boardIndex?: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  (design && Array.isArray(design.artboards) ? design.artboards : []).forEach((board: any, index: number) => {
    if (boardIndex !== undefined && index !== boardIndex) return;
    (board && Array.isArray(board.layers) ? board.layers : []).forEach((layer: any) => {
      if (!layer || layer.placeholder) return;
      out.push({
        boardIndex: index,
        boardName: textOf(board.name),
        name: textOf(layer.name),
        kind: textOf(layer.kind),
        depth: Number(layer.depth) || 0,
        x: layer.x ?? null,
        y: layer.y ?? null,
        w: layer.w ?? null,
        h: layer.h ?? null
      });
    });
  });
  return out;
}

function compactTokens(tokens: DesignTokens) {
  return {
    colors: tokens.colors.map((row) => ({ hex: row.hex, alpha: row.alpha, count: row.count })),
    typography: tokens.typography.map((row) => ({
      family: row.family,
      size: row.size,
      weight: row.weight,
      lineHeight: row.lineHeight,
      color: row.color,
      count: row.count
    })),
    radii: tokens.radii.map((row) => ({ value: row.value, count: row.count })),
    shadows: tokens.shadows.map((row) => ({ value: row.value, count: row.count }))
  };
}

export function createAgentContextService(deps: {
  designs: ReturnType<typeof designsRepo>;
  comments: ReturnType<typeof commentsRepo>;
}) {
  async function designContext(project: ProjectRow, rawDesignId: string, options: {
    maxTokens?: unknown;
    resources?: unknown;
    boardIndex?: unknown;
  } = {}): Promise<AgentResult<Record<string, unknown>>> {
    const designId = decodeURIComponent(rawDesignId);
    const meta = await deps.designs.meta(project.id, designId);
    if (!meta) return refused(404, "not_found", "设计稿不存在");
    const design = await deps.designs.load(project.id, designId) as any;
    if (!design) return refused(404, "not_found", "设计稿不存在");
    const maxTokens = Math.max(MIN_MAX_TOKENS, Math.min(MAX_MAX_TOKENS, Number(options.maxTokens) || DEFAULT_MAX_TOKENS));
    const boardIndexRaw = options.boardIndex === undefined || options.boardIndex === null || options.boardIndex === ""
      ? undefined
      : Number(options.boardIndex);
    if (boardIndexRaw !== undefined && (!Number.isInteger(boardIndexRaw) || boardIndexRaw < 0)) {
      return refused(400, "bad_board", "boardIndex 必须是非负整数");
    }
    const boardIndex = boardIndexRaw;
    let requested = DEFAULT_RESOURCES;
    if (Array.isArray(options.resources)) requested = options.resources.map(String);
    else if (options.resources !== undefined && options.resources !== "") requested = String(options.resources).split(",");
    const wanted = new Set(requested.map((item) => item.trim()).filter((item) => RESOURCES.indexOf(item) > -1));
    if (!wanted.size) DEFAULT_RESOURCES.forEach((item) => wanted.add(item));

    const artboards = Array.isArray(design.artboards) ? design.artboards : [];
    if (boardIndex !== undefined && boardIndex >= artboards.length) {
      return refused(400, "bad_board", "画板不存在");
    }
    const scopedArtboards = boardIndex === undefined ? artboards : [artboards[boardIndex]];
    const scopedDesign = boardIndex === undefined ? design : Object.assign({}, design, { artboards: scopedArtboards });
    const boards = scopedArtboards.map((board: any, offset: number) => {
      const layers = board && Array.isArray(board.layers) ? board.layers : [];
      return {
        index: boardIndex === undefined ? offset : boardIndex,
        name: textOf(board && board.name),
        width: Number(board && board.width) || 0,
        height: Number(board && board.height) || 0,
        background: textOf(board && board.background),
        layers: layers.length,
        texts: layers.filter((layer: any) => layer && layer.kind === "text").length,
        images: layers.filter((layer: any) => layer && layer.kind === "image").length
      };
    });

    const allText = textEntries(design, boardIndex);
    const allLayers = layerEntries(design, boardIndex);
    const tokens = collectDesignTokens([Object.assign({}, scopedDesign, {
      id: designId,
      projectId: project.id,
      projectName: project.name
    })]);
    const allComments = (await deps.comments.listByProject(project.id))
      .filter((row) => !row.design_id || row.design_id === designId)
      .filter((row) => boardIndex === undefined || Number(row.board_index) === boardIndex);
    const comments = allComments.slice(-20).map((row) => ({
      id: row.id,
      body: row.body,
      status: row.status || (row.resolved_at ? "resolved" : "open"),
      boardIndex: row.board_index,
      designId: row.design_id,
      parentId: row.parent_id || null,
      x: row.x,
      y: row.y,
      createdAt: row.created_at,
      userName: (row as typeof row & { user_name?: string | null }).user_name || "",
      reviewerId: row.reviewer_id || null
    }));

    const designLayers = artboards.reduce((sum: number, board: any) => sum + (Array.isArray(board && board.layers) ? board.layers.length : 0), 0);
    const fullCounts = {
      boards: scopedArtboards.length,
      layers: scopedArtboards.reduce((sum: number, board: any) => sum + (Array.isArray(board && board.layers) ? board.layers.length : 0), 0),
      text: allText.length,
      comments: allComments.length,
      colors: tokens.totals.colors,
      typography: tokens.totals.fonts,
      radii: tokens.totals.radii,
      shadows: tokens.totals.shadows
    };

    const context: Record<string, unknown> = {
      project: { id: project.id, name: project.name },
      scope: { boardIndex: boardIndex === undefined ? null : boardIndex },
      design: {
        id: designId,
        name: meta.name,
        format: meta.format,
        parserVersion: meta.parserVersion,
        artboards: artboards.length || meta.artboards,
        layers: designLayers || meta.layers,
        updatedAt: meta.updatedAt
      },
      availableResources: RESOURCES,
      counts: fullCounts
    };
    if (wanted.has("boards")) context.boards = boards.slice(0, 100);
    if (wanted.has("text")) context.text = allText.slice(0, 150);
    if (wanted.has("layers")) context.layers = allLayers.slice(0, 200);
    if (wanted.has("tokens")) {
      const compact = compactTokens(tokens);
      context.tokens = {
        colors: compact.colors.slice(0, 32),
        typography: compact.typography.slice(0, 16),
        radii: compact.radii.slice(0, 16),
        shadows: compact.shadows.slice(0, 8)
      };
    }
    if (wanted.has("comments")) context.comments = comments;
    if (wanted.has("prototype") && design.prototype !== undefined) context.prototype = design.prototype;

    const capped = (wanted.has("boards") && boards.length > 100) ||
      (wanted.has("text") && allText.length > 150) ||
      (wanted.has("layers") && allLayers.length > 200) ||
      (wanted.has("tokens") && (tokens.colors.length > 32 || tokens.typography.length > 16 || tokens.radii.length > 16 || tokens.shadows.length > 8)) ||
      (wanted.has("comments") && allComments.length > 20);
    let truncated = capped;
    const shrinkSteps: Array<[string, string, number]> = [];
    if (Array.isArray(context.boards)) shrinkSteps.push(["context", "boards", 0]);
    if (Array.isArray(context.layers)) shrinkSteps.push(["context", "layers", 0]);
    if (Array.isArray(context.text)) shrinkSteps.push(["context", "text", 0]);
    if (Array.isArray(context.comments)) shrinkSteps.push(["context", "comments", 0]);
    const tokenObj = context.tokens as Record<string, unknown[]> | undefined;
    if (tokenObj) {
      shrinkSteps.push(["tokens", "colors", 0], ["tokens", "typography", 0], ["tokens", "radii", 0], ["tokens", "shadows", 0]);
    }
    let estimated = estimateTokens(context);
    let guard = 0;
    while (estimated > maxTokens && guard < 240) {
      guard += 1;
      let changed = false;
      for (const [group, key, minimum] of shrinkSteps) {
        const holder = group === "tokens" ? tokenObj : context;
        if (holder && shrinkArray(holder as Record<string, unknown>, key, minimum)) {
          changed = true;
          truncated = true;
          estimated = estimateTokens(context);
          if (estimated <= maxTokens) break;
        }
      }
      if (estimated <= maxTokens) break;
      if (context.prototype !== undefined) {
        delete context.prototype;
        truncated = true;
        estimated = estimateTokens(context);
        if (estimated <= maxTokens) break;
        continue;
      }
      if (!changed) break;
    }
    return {
      ok: true,
      value: {
        context,
        maxTokens,
        estimatedTokens: estimateTokens(context),
        truncated,
        availableResources: RESOURCES
      }
    };
  }

  /* ---------- semantic design diff ---------- */

  function layerKey(layer: any): string {
    return textOf(layer && layer.name).trim() + "|" + textOf(layer && layer.kind);
  }

  function layerMap(layers: any[]): Map<string, any[]> {
    const map = new Map<string, any[]>();
    layers.forEach((layer) => {
      if (!layer || layer.placeholder) return;
      const key = layerKey(layer);
      const list = map.get(key) || [];
      list.push(layer);
      map.set(key, list);
    });
    return map;
  }

  function diffLayers(beforeLayers: any[], afterLayers: any[], limit: number) {
    const before = layerMap(beforeLayers);
    const after = layerMap(afterLayers);
    const added: Array<Record<string, unknown>> = [];
    const removed: Array<Record<string, unknown>> = [];
    const changed: Array<Record<string, unknown>> = [];
    let addedCount = 0;
    let removedCount = 0;
    let changedCount = 0;
    const keys = new Set([...before.keys(), ...after.keys()]);
    for (const key of keys) {
      const left = before.get(key) || [];
      const right = after.get(key) || [];
      const count = Math.max(left.length, right.length);
      for (let i = 0; i < count; i += 1) {
        const oldLayer = left[i];
        const newLayer = right[i];
        if (!oldLayer && newLayer) {
          addedCount += 1;
          if (added.length < limit) added.push({
            name: textOf(newLayer.name),
            kind: textOf(newLayer.kind),
            index: afterLayers.indexOf(newLayer)
          });
          continue;
        }
        if (oldLayer && !newLayer) {
          removedCount += 1;
          if (removed.length < limit) removed.push({
            name: textOf(oldLayer.name),
            kind: textOf(oldLayer.kind),
            index: beforeLayers.indexOf(oldLayer)
          });
          continue;
        }
        const oldCanonical = canonicalize(oldLayer) as Record<string, unknown>;
        const newCanonical = canonicalize(newLayer) as Record<string, unknown>;
        const fields: Array<Record<string, unknown>> = [];
        const keysAll = new Set([...Object.keys(oldCanonical), ...Object.keys(newCanonical)]);
        for (const field of keysAll) {
          const a = JSON.stringify(oldCanonical[field] ?? null);
          const b = JSON.stringify(newCanonical[field] ?? null);
          if (a !== b) {
            fields.push({
              field,
              from: displayValue((oldLayer as Record<string, unknown>)[field] ?? null),
              to: displayValue((newLayer as Record<string, unknown>)[field] ?? null)
            });
          }
        }
        if (fields.length) {
          changedCount += 1;
          if (changed.length < limit) changed.push({
            name: textOf(newLayer.name),
            kind: textOf(newLayer.kind),
            fields
          });
        }
      }
    }
    return {
      added, removed, changed,
      counts: { added: addedCount, removed: removedCount, changed: changedCount },
      truncated: addedCount > added.length || removedCount > removed.length || changedCount > changed.length
    };
  }

  function diffTokenValues(
    beforeRows: any[],
    afterRows: any[],
    keyOf: (row: any) => string,
    summarize: (row: any) => Record<string, unknown>
  ) {
    const oldMap = new Map<string, any>();
    beforeRows.forEach((row) => oldMap.set(keyOf(row), row));
    const newMap = new Map<string, any>();
    afterRows.forEach((row) => newMap.set(keyOf(row), row));
    const added: Array<Record<string, unknown>> = [];
    const removed: Array<Record<string, unknown>> = [];
    const changed: Array<Record<string, unknown>> = [];
    for (const [key, row] of newMap) {
      if (!oldMap.has(key)) added.push(summarize(row));
    }
    for (const [key, row] of oldMap) {
      if (!newMap.has(key)) removed.push(summarize(row));
      else {
        const next = newMap.get(key);
        if (Number(next.count) !== Number(row.count)) {
          changed.push({ ...summarize(next), countFrom: Number(row.count), countTo: Number(next.count) });
        }
      }
    }
    return { added, removed, changed };
  }

  interface DesignState {
    label: string;
    versionNo: number | null;
    meta: DesignMeta | VersionMeta;
    payload: any;
  }

  async function stateFor(projectId: string, designId: string, ref: unknown): Promise<{ state: DesignState } | { error: AgentFailure }> {
    const label = ref === undefined || ref === null || ref === "" ? "current" : String(ref).trim();
    if (label === "current") {
      const meta = await deps.designs.meta(projectId, designId);
      const payload = await deps.designs.load(projectId, designId) as any;
      if (!meta || !payload) return { error: { status: 404, code: "not_found", message: "设计稿不存在" } };
      return { state: { label: "current", versionNo: null, meta, payload } };
    }
    const versionNo = Number.parseInt(label, 10);
    if (!/^\d+$/.test(label) || !Number.isFinite(versionNo) || versionNo < 1) {
      return { error: { status: 400, code: "bad_version", message: "版本引用只能是版本号或 current" } };
    }
    const found = await deps.designs.loadVersion(projectId, designId, versionNo);
    if (!found) return { error: { status: 404, code: "not_found", message: "这个版本不存在" } };
    return {
      state: {
        label: "version:" + versionNo,
        versionNo,
        meta: found.meta,
        payload: found.payload as any
      }
    };
  }

  async function designChanges(project: ProjectRow, rawDesignId: string, options: { from?: unknown; to?: unknown; limit?: unknown } = {}): Promise<AgentResult<Record<string, unknown>>> {
    const designId = decodeURIComponent(rawDesignId);
    const exists = await deps.designs.meta(project.id, designId);
    if (!exists) return refused(404, "not_found", "设计稿不存在");
    let fromRef = options.from;
    if (fromRef === undefined || fromRef === null || fromRef === "") {
      const versions = await deps.designs.listVersions(project.id, designId);
      const latest = versions.find((row) => row.versionNo > 0);
      if (!latest) return refused(404, "no_previous_version", "没有历史版本可供对比");
      fromRef = String(latest.versionNo);
    }
    const toRef = options.to === undefined || options.to === null || options.to === "" ? "current" : options.to;
    const fromResult = await stateFor(project.id, designId, fromRef);
    if ("error" in fromResult) return { ok: false, failure: fromResult.error };
    const toResult = await stateFor(project.id, designId, toRef);
    if ("error" in toResult) return { ok: false, failure: toResult.error };
    const from = fromResult.state;
    const to = toResult.state;
    const limit = Math.max(1, Math.min(500, Number(options.limit) || 100));
    const same = from.label === to.label;
    const beforeBoards = Array.isArray(from.payload.artboards) ? from.payload.artboards : [];
    const afterBoards = Array.isArray(to.payload.artboards) ? to.payload.artboards : [];
    const metadata: Record<string, { from: unknown; to: unknown }> = {};
    if (!same) {
      if (textOf(from.meta.name) !== textOf(to.meta.name)) metadata.name = { from: from.meta.name, to: to.meta.name };
      if (textOf(from.meta.format) !== textOf(to.meta.format)) metadata.format = { from: from.meta.format, to: to.meta.format };
      if (from.meta.artboards !== to.meta.artboards) metadata.artboards = { from: from.meta.artboards, to: to.meta.artboards };
      if (from.meta.layers !== to.meta.layers) metadata.layers = { from: from.meta.layers, to: to.meta.layers };
    }
    const boardChanges: Array<Record<string, unknown>> = [];
    const boardsAdded: Array<Record<string, unknown>> = [];
    const boardsRemoved: Array<Record<string, unknown>> = [];
    let layersAdded = 0;
    let layersRemoved = 0;
    let layersChanged = 0;
    let detailTruncated = false;
    if (!same) {
      const layerCount = (board: any) => (Array.isArray(board && board.layers) ? board.layers : [])
        .filter((layer: any) => layer && !layer.placeholder).length;
      const maxBoards = Math.max(beforeBoards.length, afterBoards.length);
      for (let index = 0; index < maxBoards; index += 1) {
        const oldBoard = beforeBoards[index];
        const newBoard = afterBoards[index];
        if (!oldBoard && newBoard) {
          const count = layerCount(newBoard);
          layersAdded += count;
          boardsAdded.push({ index, name: textOf(newBoard.name), layers: count });
          continue;
        }
        if (oldBoard && !newBoard) {
          const count = layerCount(oldBoard);
          layersRemoved += count;
          boardsRemoved.push({ index, name: textOf(oldBoard.name), layers: count });
          continue;
        }
        const fields: Array<Record<string, unknown>> = [];
        for (const key of ["name", "width", "height", "background"]) {
          const a = oldBoard ? oldBoard[key] : undefined;
          const b = newBoard ? newBoard[key] : undefined;
          if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
            fields.push({ field: key, from: displayValue(a ?? null), to: displayValue(b ?? null) });
          }
        }
        const layers = diffLayers(
          oldBoard && Array.isArray(oldBoard.layers) ? oldBoard.layers : [],
          newBoard && Array.isArray(newBoard.layers) ? newBoard.layers : [],
          limit
        );
        layersAdded += layers.counts.added;
        layersRemoved += layers.counts.removed;
        layersChanged += layers.counts.changed;
        if (layers.truncated) detailTruncated = true;
        if (fields.length || layers.counts.added || layers.counts.removed || layers.counts.changed) {
          boardChanges.push({
            index,
            name: textOf((newBoard || oldBoard).name),
            fields,
            layers
          });
        }
      }
    }
    const beforeTokens = collectDesignTokens([Object.assign({}, from.payload, { id: designId, projectId: project.id, projectName: project.name })]);
    const afterTokens = collectDesignTokens([Object.assign({}, to.payload, { id: designId, projectId: project.id, projectName: project.name })]);
    const colors = same ? { added: [], removed: [], changed: [] } : diffTokenValues(
      beforeTokens.colors, afterTokens.colors,
      (row) => row.hex.toLowerCase() + "|" + row.alpha,
      (row) => ({ hex: row.hex, alpha: row.alpha, count: row.count })
    );
    const typography = same ? { added: [], removed: [], changed: [] } : diffTokenValues(
      beforeTokens.typography, afterTokens.typography,
      (row) => [row.family, row.size, row.weight, row.lineHeight, row.letterSpacing, row.color].join("|"),
      (row) => ({
        family: row.family,
        size: row.size,
        weight: row.weight,
        lineHeight: row.lineHeight,
        color: row.color,
        count: row.count
      })
    );
    const radii = same ? { added: [], removed: [], changed: [] } : diffTokenValues(
      beforeTokens.radii, afterTokens.radii,
      (row) => row.value,
      (row) => ({ value: row.value, count: row.count })
    );
    const shadows = same ? { added: [], removed: [], changed: [] } : diffTokenValues(
      beforeTokens.shadows, afterTokens.shadows,
      (row) => row.value,
      (row) => ({ value: row.value, count: row.count })
    );
    const tokenSummary = {
      colors: { added: colors.added.length, removed: colors.removed.length, changed: colors.changed.length },
      typography: { added: typography.added.length, removed: typography.removed.length, changed: typography.changed.length },
      radii: { added: radii.added.length, removed: radii.removed.length, changed: radii.changed.length },
      shadows: { added: shadows.added.length, removed: shadows.removed.length, changed: shadows.changed.length }
    };
    const summary = {
      boardsAdded: boardsAdded.length,
      boardsRemoved: boardsRemoved.length,
      boardsChanged: boardChanges.length,
      layersAdded,
      layersRemoved,
      layersChanged,
      tokensAdded: tokenSummary.colors.added + tokenSummary.typography.added + tokenSummary.radii.added + tokenSummary.shadows.added,
      tokensRemoved: tokenSummary.colors.removed + tokenSummary.typography.removed + tokenSummary.radii.removed + tokenSummary.shadows.removed,
      tokensChanged: tokenSummary.colors.changed + tokenSummary.typography.changed + tokenSummary.radii.changed + tokenSummary.shadows.changed
    };
    const changed = !same && (
      Object.keys(metadata).length > 0 || boardsAdded.length > 0 || boardsRemoved.length > 0 ||
      boardChanges.length > 0 || summary.tokensAdded > 0 || summary.tokensRemoved > 0 || summary.tokensChanged > 0
    );
    return {
      ok: true,
      value: {
        design: { id: designId, name: to.meta.name },
        from: {
          ref: from.label,
          versionNo: from.versionNo,
          name: from.meta.name,
          updatedAt: "updatedAt" in from.meta ? from.meta.updatedAt : null,
          archivedAt: "archivedAt" in from.meta ? from.meta.archivedAt : null
        },
        to: {
          ref: to.label,
          versionNo: to.versionNo,
          name: to.meta.name,
          updatedAt: "updatedAt" in to.meta ? to.meta.updatedAt : null,
          archivedAt: "archivedAt" in to.meta ? to.meta.archivedAt : null
        },
        changed,
        summary,
        details: {
          metadata,
          boardsAdded,
          boardsRemoved,
          boards: boardChanges,
          tokens: {
            colors: {
              added: colors.added.slice(0, limit),
              removed: colors.removed.slice(0, limit),
              changed: colors.changed.slice(0, limit)
            },
            typography: {
              added: typography.added.slice(0, limit),
              removed: typography.removed.slice(0, limit),
              changed: typography.changed.slice(0, limit)
            },
            radii: {
              added: radii.added.slice(0, limit),
              removed: radii.removed.slice(0, limit),
              changed: radii.changed.slice(0, limit)
            },
            shadows: {
              added: shadows.added.slice(0, limit),
              removed: shadows.removed.slice(0, limit),
              changed: shadows.changed.slice(0, limit)
            },
            counts: tokenSummary
          }
        },
        truncated: detailTruncated ||
          colors.added.length > limit || colors.removed.length > limit || colors.changed.length > limit ||
          typography.added.length > limit || typography.removed.length > limit || typography.changed.length > limit ||
          radii.added.length > limit || radii.removed.length > limit || radii.changed.length > limit ||
          shadows.added.length > limit || shadows.removed.length > limit || shadows.changed.length > limit
      }
    };
  }

  return { designContext, designChanges };
}

export type AgentContextService = ReturnType<typeof createAgentContextService>;
