import sharp from "sharp";
import { SliceError } from "./slices";
import { checkTarget, fetchChecked } from "./fetch-guard";
import { colorRef, parseColor, type ParsedColor } from "./color-utils";
import { colorTokenKey, radiusTokenKey, shadowTokenKey, typographyTokenKey } from "./token-formats";
import { cropPngBytes, parseCropBox, parseCropPadding, parseCropScale, type CropBox } from "./image-crop";
import type { designsRepo } from "../repositories/designs";
import type { createSliceService } from "./slices";
import type { ProjectRow } from "../types";

/* Visual verification: render a design board to PNG and compare an implementation screenshot against it.
   Deterministic pixel comparison without a model: mismatch ratio, bounding box and the busiest diff regions. */

export type VisualFailure = { status: number; code: string; message: string };
export type VisualResult<T> = ({ ok: true; value: T } | { ok: false; failure: VisualFailure });

export interface VisualComparison {
  check: Record<string, unknown>;
  baselineBytes: Buffer;
  screenshotBytes: Buffer;
  diffBytes: Buffer;
}

export const VISUAL_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = VISUAL_MAX_IMAGE_BYTES;
const MAX_PIXELS = 25_000_000;
const ALGORITHM = "pixel-v1";
const DEFAULT_THRESHOLD = 0.02;
const DEFAULT_TOLERANCE = 24;
const POLL_MS = 100;
const RENDER_TIMEOUT_MS = 30000;

function refused<T = never>(status: number, code: string, message: string): VisualResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function drawBorder(buffer: Buffer, width: number, height: number, x: number, y: number, w: number, h: number, color: [number, number, number], thickness = 1): void {
  const left = Math.max(0, Math.min(width - 1, Math.floor(x)));
  const top = Math.max(0, Math.min(height - 1, Math.floor(y)));
  const right = Math.max(left, Math.min(width - 1, Math.ceil(x + w) - 1));
  const bottom = Math.max(top, Math.min(height - 1, Math.ceil(y + h) - 1));
  const put = (px: number, py: number) => {
    const at = (py * width + px) * 3;
    buffer[at] = color[0];
    buffer[at + 1] = color[1];
    buffer[at + 2] = color[2];
  };
  for (let t = 0; t < thickness; t += 1) {
    const y0 = Math.min(height - 1, top + t);
    const y1 = Math.max(0, bottom - t);
    const x0 = Math.min(width - 1, left + t);
    const x1 = Math.max(0, right - t);
    if (x0 > x1 || y0 > y1) break;
    for (let px = x0; px <= x1; px += 1) {
      put(px, y0);
      put(px, y1);
    }
    for (let py = y0; py <= y1; py += 1) {
      put(x0, py);
      put(x1, py);
    }
  }
}

function roundVisual(value: number, digits = 5): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function tokenAlpha(value: ParsedColor): number {
  return Math.round(value.a * 100) / 100;
}

function tokenRefsForLayer(layer: any, aliases: Record<string, string>): Array<{ category: string; key: string; alias: string | null }> {
  const refs: Array<{ category: string; key: string; alias: string | null }> = [];
  const seen = new Set<string>();
  const add = (category: string, key: string) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    refs.push({ category, key, alias: aliases[key] || null });
  };
  const addColor = (value: unknown) => {
    const color = parseColor(value);
    if (!color) return;
    add("color", colorTokenKey({ hex: color.hex, alpha: tokenAlpha(color) }));
  };
  if (!layer) return refs;
  if (layer.kind === "text" && layer.text && typeof layer.text === "object") {
    const style = layer.text;
    const color = parseColor(style.color);
    if (color) addColor(style.color);
    const size = Number(style.size) || 0;
    const family = String(style.family == null ? "" : style.family).trim();
    if (family && size > 0) {
      add("typography", typographyTokenKey({
        family,
        size,
        weight: String(style.weight == null ? "" : style.weight).trim() || "400",
        lineHeight: Number(style.lineHeight) || 0,
        letterSpacing: Math.round((Number(style.letterSpacing) || 0) * 100) / 100,
        color: color ? color.hex : ""
      }));
    }
  } else {
    addColor(layer.fill);
    if (Array.isArray(layer.fills)) {
      layer.fills.forEach((fill: any) => {
        if (fill && fill.solid !== undefined) addColor(fill.solid);
      });
    }
  }
  if (layer.border && layer.border.color) addColor(layer.border.color);
  const radius = Number(layer.radius) || 0;
  if (radius > 0) add("radius", radiusTokenKey({ value: Math.round(radius * 100) / 100 + "px" }));
  if (layer.shadow) add("shadow", shadowTokenKey({ value: String(layer.shadow).trim() }));
  return refs;
}

function expectedStyleForLayer(layer: any): Record<string, unknown> {
  if (!layer) return {};
  if (layer.kind === "text" && layer.text && typeof layer.text === "object") {
    const style = layer.text;
    const color = parseColor(style.color);
    return {
      text: String(style.content == null ? "" : style.content).slice(0, 120),
      fontFamily: style.family == null ? "" : String(style.family),
      fontSize: Number(style.size) || 0,
      fontWeight: style.weight == null ? "" : String(style.weight),
      lineHeight: Number(style.lineHeight) || 0,
      letterSpacing: Number(style.letterSpacing) || 0,
      color: colorRef(color)
    };
  }
  let fill = parseColor(layer.fill);
  if (!fill && Array.isArray(layer.fills)) {
    for (const item of layer.fills) {
      if (item && item.solid !== undefined) {
        fill = parseColor(item.solid);
        if (fill) break;
      }
    }
  }
  const borderColor = layer.border && layer.border.color ? parseColor(layer.border.color) : null;
  return {
    fill: colorRef(fill),
    border: layer.border ? { width: Number(layer.border.width) || 0, color: colorRef(borderColor), style: layer.border.style || null } : null,
    radius: Number(layer.radius) || 0,
    shadow: layer.shadow || null,
    gradient: layer.gradient || null,
    hasImage: Boolean(layer.src),
    opacity: layer.opacity == null ? 1 : Number(layer.opacity)
  };
}

/* Attributes each differing pixel to the most specific design layer containing it (deeper depth wins, then the
   smaller box). A tile index keeps the per-pixel lookup small even on boards with many layers. */
function createDiffLayerTracker(board: any, width: number, height: number) {
  const layers = Array.isArray(board && board.layers) ? board.layers : [];
  const boardWidth = Number(board && board.width) || width;
  const boardHeight = Number(board && board.height) || height;
  const scaleX = boardWidth > 0 ? width / boardWidth : 1;
  const scaleY = boardHeight > 0 ? height / boardHeight : 1;
  interface Candidate {
    layerIndex: number;
    layer: any;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    area: number;
    depth: number;
  }
  const candidates: Candidate[] = [];
  layers.forEach((layer: any, layerIndex: number) => {
    if (!layer || layer.placeholder || layer.kind === "clip") return;
    const lx = Number(layer.x);
    const ly = Number(layer.y);
    const lw = Number(layer.w);
    const lh = Number(layer.h);
    if (![lx, ly, lw, lh].every(Number.isFinite) || lw <= 0 || lh <= 0) return;
    const x0 = Math.max(0, Math.floor(lx * scaleX));
    const y0 = Math.max(0, Math.floor(ly * scaleY));
    const x1 = Math.min(width, Math.ceil((lx + lw) * scaleX));
    const y1 = Math.min(height, Math.ceil((ly + lh) * scaleY));
    if (x1 <= x0 || y1 <= y0) return;
    candidates.push({
      layerIndex,
      layer,
      x0,
      y0,
      x1,
      y1,
      area: (x1 - x0) * (y1 - y0),
      depth: Number(layer.depth) || 0
    });
  });
  const tile = Math.max(8, Math.min(64, Math.ceil(Math.max(width, height) / 128) || 8));
  const columns = Math.max(1, Math.ceil(width / tile));
  const buckets = new Map<number, number[]>();
  candidates.forEach((candidate, candidateIndex) => {
    const tx0 = Math.floor(candidate.x0 / tile);
    const tx1 = Math.floor((candidate.x1 - 1) / tile);
    const ty0 = Math.floor(candidate.y0 / tile);
    const ty1 = Math.floor((candidate.y1 - 1) / tile);
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        const key = ty * columns + tx;
        const list = buckets.get(key);
        if (list) list.push(candidateIndex);
        else buckets.set(key, [candidateIndex]);
      }
    }
  });
  const attributed = new Map<number, number>();
  let unmatchedDiffPixels = 0;

  function record(x: number, y: number): void {
    const list = buckets.get(Math.floor(y / tile) * columns + Math.floor(x / tile));
    if (!list) {
      unmatchedDiffPixels += 1;
      return;
    }
    let best = -1;
    let bestDepth = -1;
    let bestArea = Infinity;
    let bestLayerIndex = -1;
    for (let index = 0; index < list.length; index += 1) {
      const candidate = candidates[list[index]];
      if (x < candidate.x0 || x >= candidate.x1 || y < candidate.y0 || y >= candidate.y1) continue;
      const better = candidate.depth > bestDepth ||
        (candidate.depth === bestDepth && (candidate.area < bestArea ||
          (candidate.area === bestArea && candidate.layerIndex > bestLayerIndex)));
      if (better) {
        best = list[index];
        bestDepth = candidate.depth;
        bestArea = candidate.area;
        bestLayerIndex = candidate.layerIndex;
      }
    }
    if (best < 0) {
      unmatchedDiffPixels += 1;
      return;
    }
    const layerIndex = candidates[best].layerIndex;
    attributed.set(layerIndex, (attributed.get(layerIndex) || 0) + 1);
  }

  function finish(totalDiffPixels: number, aliases: Record<string, string>) {
    const rows: Array<Record<string, unknown>> = [];
    const candidateByLayer = new Map<number, Candidate>();
    for (const candidate of candidates) candidateByLayer.set(candidate.layerIndex, candidate);
    attributed.forEach((diffPixels, layerIndex) => {
      const layer = layers[layerIndex];
      const candidate = candidateByLayer.get(layerIndex);
      if (!layer || !candidate) return;
      const pathNames: string[] = [];
      const seen = new Set<number>([layerIndex]);
      let parentIndex = layer.parent === undefined || layer.parent === null ? null : Number(layer.parent);
      while (parentIndex !== null && Number.isInteger(parentIndex) && parentIndex >= 0 && parentIndex < layers.length && !seen.has(parentIndex)) {
        seen.add(parentIndex);
        const parentLayer = layers[parentIndex];
        if (parentLayer && !parentLayer.placeholder) pathNames.unshift(String(parentLayer.name == null ? "" : parentLayer.name));
        parentIndex = parentLayer && parentLayer.parent !== undefined && parentLayer.parent !== null ? Number(parentLayer.parent) : null;
      }
      let componentLayer: any = layer.kind === "group" ? layer : null;
      if (!componentLayer) {
        const visited = new Set<number>([layerIndex]);
        let current = layer.parent === undefined || layer.parent === null ? null : Number(layer.parent);
        while (current !== null && Number.isInteger(current) && current >= 0 && current < layers.length && !visited.has(current)) {
          visited.add(current);
          const ancestor = layers[current];
          if (ancestor && ancestor.kind === "group") {
            componentLayer = ancestor;
            break;
          }
          current = ancestor && ancestor.parent !== undefined && ancestor.parent !== null ? Number(ancestor.parent) : null;
        }
      }
      const name = String(layer.name == null ? "" : layer.name).trim() || "图层 " + (layerIndex + 1);
      const box = { x: candidate.x0, y: candidate.y0, w: candidate.x1 - candidate.x0, h: candidate.y1 - candidate.y0 };
      const padding = 4;
      const cropLeft = Math.max(0, box.x - padding);
      const cropTop = Math.max(0, box.y - padding);
      const cropRight = Math.min(width, box.x + box.w + padding);
      const cropBottom = Math.min(height, box.y + box.h + padding);
      const crop = { x: cropLeft, y: cropTop, w: Math.max(1, cropRight - cropLeft), h: Math.max(1, cropBottom - cropTop) };
      rows.push({
        layerIndex,
        name,
        kind: String(layer.kind == null ? "" : layer.kind),
        depth: candidate.depth,
        parent: layer.parent === undefined || layer.parent === null ? null : Number(layer.parent),
        path: pathNames.concat([name]).filter(Boolean),
        component: componentLayer ? String(componentLayer.name == null ? "" : componentLayer.name) : null,
        box,
        area: candidate.area,
        diffPixels,
        diffRatio: roundVisual(diffPixels / Math.max(1, candidate.area)),
        share: roundVisual(diffPixels / Math.max(1, totalDiffPixels)),
        crop,
        expected: expectedStyleForLayer(layer),
        tokens: tokenRefsForLayer(layer, aliases)
      });
    });
    rows.sort((a, b) => (Number(b.diffPixels) - Number(a.diffPixels)) ||
      (Number(b.depth) - Number(a.depth)) ||
      (Number(a.layerIndex) - Number(b.layerIndex)));
    return { diffLayers: rows.slice(0, 20), unmatchedDiffPixels };
  }

  return { record, finish };
}

function decodeBase64(raw: unknown): Buffer | null {
  let text = String(raw || "").trim();
  const dataUrl = /^data:[^,]*;base64,(.*)$/s.exec(text);
  if (dataUrl) text = dataUrl[1];
  text = text.replace(/\s+/g, "");
  if (!text) return null;
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  return Buffer.from(text, "base64");
}

/* Read a response body up to a fixed byte limit instead of trusting Content-Length. */
async function readLimited(response: Response, max: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > max) {
        try { await reader.cancel(); } catch (error) { /* ignore cancel failure */ }
        const tooLarge = new Error("too_large") as Error & { code?: string };
        tooLarge.code = "too_large";
        throw tooLarge;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export function createVisualCheckService(deps: {
  designs: ReturnType<typeof designsRepo>;
  slices: Pick<ReturnType<typeof createSliceService>, "create" | "get" | "readSlice">;
  tokenAliases?: { mapForProject(projectId: string): Promise<Record<string, string>> };
}) {
  interface BoardContext {
    designId: string;
    design: any;
    board: any;
    boardIndex: number;
  }

  async function boardContext(project: ProjectRow, rawDesignId: string, rawBoardIndex: unknown = 0): Promise<VisualResult<BoardContext>> {
    const designId = decodeURIComponent(rawDesignId);
    const design = await deps.designs.load(project.id, designId) as any;
    if (!design) return refused(404, "not_found", "设计稿不存在");
    const boardIndex = rawBoardIndex === undefined || rawBoardIndex === null || rawBoardIndex === "" ? 0 : Number(rawBoardIndex);
    if (!Number.isInteger(boardIndex) || boardIndex < 0) return refused(400, "bad_board", "boardIndex 必须是非负整数");
    const artboards = Array.isArray(design.artboards) ? design.artboards : [];
    if (!artboards[boardIndex]) return refused(400, "bad_board", "画板不存在");
    return { ok: true, value: { designId, design, board: artboards[boardIndex] || {}, boardIndex } };
  }

  async function renderContext(project: ProjectRow, context: BoardContext): Promise<VisualResult<{
    bytes: Buffer;
    width: number;
    height: number;
    boardIndex: number;
    boardName: string;
    sourceKind: string;
    renderMode: string;
  }>> {
    const { designId, boardIndex, board } = context;
    let job;
    try {
      const created = await deps.slices.create({
        projectId: project.id,
        projectName: project.name,
        designId,
        boardIndex,
        mode: "board",
        renderMode: "auto",
        boxes: null,
        scales: [1],
        format: "png"
      });
      job = created.job;
    } catch (error) {
      if (error instanceof SliceError) return refused(error.status, error.code, error.message);
      return refused(422, "render_failed", error instanceof Error ? error.message : "渲染设计稿失败");
    }
    const deadline = Date.now() + RENDER_TIMEOUT_MS;
    while (job.status === "pending" || job.status === "running") {
      if (Date.now() > deadline) return refused(504, "render_timeout", "渲染设计稿超时");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      job = deps.slices.get(job.jobId) || job;
    }
    if (job.status !== "done") return refused(422, "render_failed", job.error || "渲染设计稿失败");
    const entry = job.manifest && job.manifest.slices && job.manifest.slices[0];
    if (!entry) return refused(422, "render_failed", "渲染结果为空");
    const slice = await deps.slices.readSlice(job.jobId, entry.id, entry.scale);
    if (!slice) return refused(404, "not_found", "渲染结果不存在或已过期");
    const meta = await sharp(slice.bytes).metadata();
    return {
      ok: true,
      value: {
        bytes: slice.bytes,
        width: Number(meta.width) || entry.width,
        height: Number(meta.height) || entry.height,
        boardIndex,
        boardName: String(entry.name || (board && board.name) || ""),
        sourceKind: job.manifest ? job.manifest.sourceKind : "",
        renderMode: job.manifest ? job.manifest.renderMode : ""
      }
    };
  }

  async function renderBoard(project: ProjectRow, rawDesignId: string, rawBoardIndex: unknown = 0): Promise<VisualResult<{
    bytes: Buffer;
    width: number;
    height: number;
    boardIndex: number;
    boardName: string;
    sourceKind: string;
    renderMode: string;
  }>> {
    const context = await boardContext(project, rawDesignId, rawBoardIndex);
    if (!context.ok) return context;
    return renderContext(project, context.value);
  }

  async function renderRegion(project: ProjectRow, rawDesignId: string, input: {
    boardIndex?: unknown;
    layerIndex?: unknown;
    x?: unknown;
    y?: unknown;
    w?: unknown;
    h?: unknown;
    scale?: unknown;
    padding?: unknown;
  }): Promise<VisualResult<{
    bytes: Buffer;
    mime: string;
    width: number;
    height: number;
    crop: { x: number; y: number; w: number; h: number; scale: number };
    source: { width: number; height: number };
    boardIndex: number;
    boardName: string;
    layer: { index: number; name: string; kind: string; x: number; y: number; w: number; h: number } | null;
  }>> {
    const context = await boardContext(project, rawDesignId, input.boardIndex);
    if (!context.ok) return context;
    const { board, boardIndex } = context.value;
    const layers = Array.isArray(board.layers) ? board.layers : [];
    let requested: CropBox | null = null;
    let layerInfo: { index: number; name: string; kind: string; x: number; y: number; w: number; h: number } | null = null;
    if (input.layerIndex !== undefined && input.layerIndex !== null && input.layerIndex !== "") {
      const layerIndex = Number(input.layerIndex);
      if (!Number.isInteger(layerIndex) || layerIndex < 0) return refused(400, "bad_layer", "layerIndex 必须是非负整数");
      const layer = layers[layerIndex];
      if (!layer) return refused(400, "bad_layer", "图层不存在");
      const x = Number(layer.x);
      const y = Number(layer.y);
      const w = Number(layer.w);
      const h = Number(layer.h);
      if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return refused(400, "bad_layer", "图层没有可裁剪的尺寸");
      requested = { x, y, w, h };
      layerInfo = { index: layerIndex, name: String(layer.name == null ? "" : layer.name), kind: String(layer.kind == null ? "" : layer.kind), x, y, w, h };
    } else {
      const parsed = parseCropBox(input);
      if (!parsed.ok) return refused(parsed.failure.status, parsed.failure.code, parsed.failure.message);
      if (!parsed.value) return refused(400, "bad_region", "请提供 layerIndex 或 x、y、w、h");
      requested = parsed.value;
    }
    const scaleResult = parseCropScale(input.scale);
    if (!scaleResult.ok) return refused(scaleResult.failure.status, scaleResult.failure.code, scaleResult.failure.message);
    const paddingResult = parseCropPadding(input.padding);
    if (!paddingResult.ok) return refused(paddingResult.failure.status, paddingResult.failure.code, paddingResult.failure.message);
    const baseline = await renderContext(project, context.value);
    if (!baseline.ok) return baseline;
    const cropped = await cropPngBytes(baseline.value.bytes, requested, {
      scale: scaleResult.value,
      padding: paddingResult.value,
      maxBytes: MAX_IMAGE_BYTES
    });
    if (!cropped.ok) return refused(cropped.failure.status, cropped.failure.code, cropped.failure.message);
    return {
      ok: true,
      value: {
        bytes: cropped.value.bytes,
        mime: "image/png",
        width: cropped.value.width,
        height: cropped.value.height,
        crop: cropped.value.crop,
        source: cropped.value.source,
        boardIndex,
        boardName: baseline.value.boardName,
        layer: layerInfo
      }
    };
  }

  async function screenshotBytes(input: { screenshotBase64?: unknown; screenshotUrl?: unknown }): Promise<VisualResult<Buffer>> {
    if (input.screenshotBase64 !== undefined && input.screenshotBase64 !== null && input.screenshotBase64 !== "") {
      const bytes = decodeBase64(input.screenshotBase64);
      if (!bytes || !bytes.length) return refused(400, "bad_screenshot", "screenshotBase64 不是有效的 base64 图片");
      if (bytes.length > MAX_IMAGE_BYTES) return refused(413, "screenshot_too_large", "截图超过 8 MB");
      return { ok: true, value: bytes };
    }
    if (input.screenshotUrl !== undefined && input.screenshotUrl !== null && input.screenshotUrl !== "") {
      const raw = String(input.screenshotUrl);
      const checked = await checkTarget(raw, process.env.WEBHOOK_ALLOW_PRIVATE === "1");
      if (!checked.ok) return refused(400, "bad_url", "截图地址无效或不在允许访问的范围内");
      const origin = checked.url.origin;
      let response: Response;
      try {
        response = await fetchChecked(checked.url.toString(), {
          allow: (url) => url.origin === origin,
          headers: { accept: "image/*, */*" },
          signal: AbortSignal.timeout(60000)
        });
      } catch (error) {
        return refused(400, "fetch_failed", (error as Error).message || "拉取截图失败");
      }
      if (!response.ok) return refused(400, "fetch_failed", "拉取截图失败：HTTP " + response.status);
      if (Number(response.headers.get("content-length") || 0) > MAX_IMAGE_BYTES) {
        try { await response.body?.cancel(); } catch (error) { /* ignore cancel failure */ }
        return refused(413, "screenshot_too_large", "截图超过 8 MB");
      }
      let bytes: Buffer;
      try {
        bytes = await readLimited(response, MAX_IMAGE_BYTES);
      } catch (error) {
        if ((error as { code?: string }).code === "too_large") return refused(413, "screenshot_too_large", "截图超过 8 MB");
        return refused(400, "fetch_failed", (error as Error).message || "读取截图失败");
      }
      if (!bytes.length) return refused(400, "bad_screenshot", "截图是空的");
      return { ok: true, value: bytes };
    }
    return refused(400, "bad_screenshot", "请提供 screenshotBase64 或 screenshotUrl");
  }

  async function compare(project: ProjectRow, rawDesignId: string, input: {
    boardIndex?: unknown;
    screenshotBase64?: unknown;
    screenshotUrl?: unknown;
    threshold?: unknown;
    tolerance?: unknown;
  }): Promise<VisualResult<VisualComparison>> {
    const screenshot = await screenshotBytes(input);
    if (!screenshot.ok) return screenshot;
    const context = await boardContext(project, rawDesignId, input.boardIndex);
    if (!context.ok) return context;
    const baseline = await renderContext(project, context.value);
    if (!baseline.ok) return baseline;
    const width = baseline.value.width;
    const height = baseline.value.height;
    if (!(width > 0) || !(height > 0)) return refused(422, "render_failed", "设计稿画板尺寸无效");
    if (width * height > MAX_PIXELS) return refused(413, "image_too_large", "画板尺寸过大，无法比较");
    let screenshotMeta;
    try {
      screenshotMeta = await sharp(screenshot.value).metadata();
    } catch (error) {
      return refused(400, "bad_screenshot", "截图不是可识别的图片");
    }
    const shotW = Number(screenshotMeta.width) || 0;
    const shotH = Number(screenshotMeta.height) || 0;
    if (!(shotW > 0) || !(shotH > 0)) return refused(400, "bad_screenshot", "截图尺寸无效");
    if (shotW * shotH > MAX_PIXELS) return refused(413, "screenshot_too_large", "截图尺寸过大");
    const thresholdRaw = input.threshold === undefined || input.threshold === null || input.threshold === ""
      ? DEFAULT_THRESHOLD
      : Number(input.threshold);
    if (!Number.isFinite(thresholdRaw) || thresholdRaw < 0 || thresholdRaw > 1) {
      return refused(400, "bad_threshold", "threshold 必须在 0 到 1 之间");
    }
    const toleranceRaw = input.tolerance === undefined || input.tolerance === null || input.tolerance === ""
      ? DEFAULT_TOLERANCE
      : Number(input.tolerance);
    if (!Number.isFinite(toleranceRaw) || toleranceRaw < 0 || toleranceRaw > 255) {
      return refused(400, "bad_tolerance", "tolerance 必须在 0 到 255 之间");
    }
    const threshold = thresholdRaw;
    const tolerance = Math.round(toleranceRaw);
    let baseRaw: Buffer;
    let shotRaw: Buffer;
    try {
      baseRaw = await sharp(baseline.value.bytes)
        .flatten({ background: "#ffffff" })
        .removeAlpha()
        .raw()
        .toBuffer();
      shotRaw = await sharp(screenshot.value)
        .resize(width, height, { fit: "fill" })
        .flatten({ background: "#ffffff" })
        .removeAlpha()
        .raw()
        .toBuffer();
    } catch (error) {
      return refused(400, "bad_screenshot", "无法读取图片像素");
    }
    const expected = width * height * 3;
    if (baseRaw.length !== expected || shotRaw.length !== expected) {
      return refused(422, "render_failed", "图片像素格式不一致，无法比较");
    }
    const totalPixels = width * height;
    const overlay = Buffer.alloc(expected);
    const layerTracker = createDiffLayerTracker(context.value.board, width, height);
    let diffPixels = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    const grid = Math.max(8, Math.ceil(Math.max(width, height) / 16));
    const cells = new Map<string, { x: number; y: number; w: number; h: number; diff: number }>();
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 3;
        const dr = Math.abs(baseRaw[p] - shotRaw[p]);
        const dg = Math.abs(baseRaw[p + 1] - shotRaw[p + 1]);
        const db = Math.abs(baseRaw[p + 2] - shotRaw[p + 2]);
        if (Math.max(dr, dg, db) <= tolerance) {
          const gray = Math.round((shotRaw[p] * 0.299 + shotRaw[p + 1] * 0.587 + shotRaw[p + 2] * 0.114) * 0.3 + 150);
          overlay[p] = gray;
          overlay[p + 1] = gray;
          overlay[p + 2] = gray;
          continue;
        }
        overlay[p] = 255;
        overlay[p + 1] = 45;
        overlay[p + 2] = 70;
        diffPixels += 1;
        layerTracker.record(x, y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const cx = Math.floor(x / grid);
        const cy = Math.floor(y / grid);
        const key = cx + ":" + cy;
        const cell = cells.get(key) || {
          x: cx * grid,
          y: cy * grid,
          w: Math.min(grid, width - cx * grid),
          h: Math.min(grid, height - cy * grid),
          diff: 0
        };
        cell.diff += 1;
        cells.set(key, cell);
      }
    }
    const diffRatio = totalPixels ? diffPixels / totalPixels : 0;
    let aliases: Record<string, string> = {};
    if (deps.tokenAliases) {
      try {
        aliases = await deps.tokenAliases.mapForProject(project.id);
      } catch (error) {
        aliases = {};
      }
    }
    const located = layerTracker.finish(diffPixels, aliases);
    const regions = [...cells.values()]
      .map((cell) => ({
        x: cell.x,
        y: cell.y,
        w: cell.w,
        h: cell.h,
        diffPixels: cell.diff,
        ratio: Math.round((cell.diff / Math.max(1, cell.w * cell.h)) * 10000) / 10000
      }))
      .sort((a, b) => b.diffPixels - a.diffPixels)
      .slice(0, 20);
    const aspectMatched = Math.abs(shotW / shotH - width / height) <= Math.max(0.02, (width / height) * 0.05);
    const differenceBox = maxX >= 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;
    if (differenceBox) drawBorder(overlay, width, height, differenceBox.x, differenceBox.y, differenceBox.w, differenceBox.h, [255, 170, 0], 2);
    regions.slice(0, 5).forEach((region) => {
      drawBorder(overlay, width, height, region.x, region.y, region.w, region.h, [40, 120, 255], 1);
    });
    let diffBytes: Buffer;
    try {
      diffBytes = await sharp(overlay, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer();
    } catch (error) {
      return refused(422, "diff_failed", "无法生成差异高亮图");
    }
    return {
      ok: true,
      value: {
        check: {
          algorithm: ALGORITHM,
          ok: diffRatio <= threshold && aspectMatched,
          diffRatio: Math.round(diffRatio * 100000) / 100000,
          matchRatio: Math.round((1 - diffRatio) * 100000) / 100000,
          diffPixels,
          totalPixels,
          threshold,
          tolerance,
          dimensions: {
            width,
            height,
            design: { width, height },
            screenshot: { width: shotW, height: shotH },
            aspectMatched
          },
          baseline: {
            boardIndex: baseline.value.boardIndex,
            boardName: baseline.value.boardName,
            sourceKind: baseline.value.sourceKind,
            renderMode: baseline.value.renderMode
          },
          differenceBox,
          regions,
          diffLayers: located.diffLayers,
          unmatchedDiffPixels: located.unmatchedDiffPixels
        },
        baselineBytes: baseline.value.bytes,
        screenshotBytes: screenshot.value,
        diffBytes
      }
    };
  }

  return { renderBoard, renderRegion, compare };
}

export type VisualCheckService = ReturnType<typeof createVisualCheckService>;
