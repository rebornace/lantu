import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { buildZip, type ZipEntry } from "./zip";
import type { Renderer } from "./renderer";
import type { designsRepo } from "../repositories/designs";

/* Phase 1 slice renderer.

   It crops the board's own bottom picture (Lanhu original / Figma preview /
   raster import) and never invents detail: a scale above the source pixel
   ratio is still produced, but marked `upscaled` so the caller can decide.
   Text and vector-only boards need the Phase 2 headless renderer and are
   rejected with a clear error instead of returning a blurry guess. */

const RENDERER_VERSION = 1;
const MAX_AUTO = 50;
const MAX_MANUAL = 200;
const MAX_SLICES = 400;
const MAX_DIM = 8192;
const MAX_PIXELS = 40_000_000;
const MAX_TOTAL_PIXELS = 400_000_000;
const MAX_SCALES = 4;
const JOB_KEEP = 200;

export class SliceError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SliceBox {
  id?: string;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  scales?: number[];
}

export interface SliceEntry {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  width: number;
  height: number;
  sourceRatio: number;
  upscaled: boolean;
  sha256: string;
  path: string;
  bytes: number;
}

export interface SliceManifest {
  projectId: string;
  designId: string;
  designName: string;
  boardIndex: number;
  board: { name: string; width: number; height: number };
  mode: "board" | "auto" | "manual" | "marked";
  renderMode: "plate" | "full";
  fallback: boolean;
  sourceKind: string;
  sourceWidth: number;
  sourceHeight: number;
  sourceRatio: number;
  generatedAt: string;
  slices: SliceEntry[];
}

export interface SliceJobView {
  jobId: string;
  status: "pending" | "running" | "done" | "failed";
  progress: number;
  cached: boolean;
  error: string;
  createdAt: string;
  updatedAt: string;
  manifest: SliceManifest | null;
}

interface Job extends SliceJobView {
  projectId: string;
  designId: string;
  files: Map<string, { key: string; entry: SliceEntry }>;
}

export interface SliceRequest {
  projectId: string;
  projectName: string;
  designId: string;
  boardIndex: number;
  mode: "board" | "auto" | "manual" | "marked";
  renderMode: "auto" | "plate" | "full";
  boxes: SliceBox[] | null;
  scales: number[];
  format: "png";
}

export interface SliceServiceDeps {
  designs: ReturnType<typeof designsRepo>;
  dataDir: string;
  renderer: Renderer;
  cacheBytes?: number;
}

function sha256(value: string | Buffer): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function safeName(value: unknown, fallback = "slice"): string {
  const name = String(value == null ? "" : value)
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return name || fallback;
}

function dataUrlBytes(src: unknown): Buffer | null {
  const text = String(src || "");
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(text);
  if (!match || !match[2]) return null;
  try {
    return Buffer.from(match[3], "base64");
  } catch (error) {
    return null;
  }
}

function visualOf(design: any, board: any): { src: string; kind: string } | null {
  if (board && board.visual && board.visual.src) return { src: String(board.visual.src), kind: "visual" };
  if (board && board.previewSrc) return { src: String(board.previewSrc), kind: "preview" };
  if (board && board.imageSrc) return { src: String(board.imageSrc), kind: "image" };
  if (design && design.render === "image" && design.imageSrc) return { src: String(design.imageSrc), kind: "design" };
  return null;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function autoBoxes(board: any): SliceBox[] {
  const out: SliceBox[] = [];
  const seen = new Set<string>();
  const add = (layer: any) => {
    const x = Math.max(0, Number(layer.x) || 0);
    const y = Math.max(0, Number(layer.y) || 0);
    const w = Math.min(Number(board.width) - x, Number(layer.w) || 0);
    const h = Math.min(Number(board.height) - y, Number(layer.h) || 0);
    if (!(w >= 2) || !(h >= 2)) return;
    const key = [round(x), round(y), round(w), round(h)].join(",");
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: "s" + out.length, name: layer.name || "image", x, y, w, h });
  };
  for (const layer of board.layers || []) {
    if (!layer || layer.visible === false) continue;
    if (layer.kind === "image" && layer.src) add(layer);
    if (Array.isArray(layer.fills)) {
      for (const fill of layer.fills) {
        if (fill && fill.image && fill.image.src) {
          add(layer);
          break;
        }
      }
    }
  }
  return out.slice(0, MAX_AUTO);
}

function normalizeScales(input: unknown): number[] {
  const raw = Array.isArray(input) && input.length ? input : [1, 2];
  const scales: number[] = [];
  for (const value of raw) {
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    const clamped = Math.round(Math.min(4, Math.max(1, n)) * 100) / 100;
    if (!scales.includes(clamped)) scales.push(clamped);
    if (scales.length >= MAX_SCALES) break;
  }
  return scales.length ? scales : [1];
}

export function createSliceService(deps: SliceServiceDeps) {
  const cacheDir = path.join(deps.dataDir, "slice-cache");
  const cacheBytes = Math.max(64 * 1024 * 1024, deps.cacheBytes || Number(process.env.SLICE_CACHE_BYTES) || 4 * 1024 * 1024 * 1024);
  fs.mkdirSync(cacheDir, { recursive: true });

  const jobs = new Map<string, Job>();
  const order: string[] = [];
  const queue: Array<() => void> = [];
  let running = 0;

  function enqueue(task: () => Promise<void>) {
    queue.push(() => {
      task().catch(() => undefined);
    });
    drain();
  }

  function drain() {
    while (running < 2 && queue.length) {
      const task = queue.shift();
      if (!task) return;
      running += 1;
      Promise.resolve()
        .then(task)
        .catch(() => undefined)
        .finally(() => {
          running -= 1;
          drain();
        });
    }
  }

  function pngPath(key: string) {
    return path.join(cacheDir, key + ".png");
  }

  function metaPath(key: string) {
    return path.join(cacheDir, key + ".json");
  }

  async function writeAtomic(file: string, data: Buffer) {
    const temp = file + ".tmp-" + process.pid + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    await fs.promises.writeFile(temp, data);
    await fs.promises.rename(temp, file);
  }

  async function readCached(key: string): Promise<SliceEntry | null> {
    try {
      const text = await fs.promises.readFile(metaPath(key), "utf8");
      const entry = JSON.parse(text) as SliceEntry;
      if (!entry || !entry.path || !entry.sha256) return null;
      await fs.promises.access(pngPath(key));
      return entry;
    } catch (error) {
      return null;
    }
  }

  function view(job: Job): SliceJobView {
    return {
      jobId: job.jobId,
      status: job.status,
      progress: job.progress,
      cached: job.cached,
      error: job.error,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      manifest: job.manifest
    };
  }

  function remember(job: Job) {
    jobs.set(job.jobId, job);
    order.push(job.jobId);
    while (order.length > JOB_KEEP) {
      const old = order.shift();
      if (old) jobs.delete(old);
    }
  }

  async function create(input: SliceRequest): Promise<{ cached: boolean; job: SliceJobView }> {
    const design = (await deps.designs.load(input.projectId, input.designId)) as any;
    if (!design) throw new SliceError(404, "设计稿不存在", "not_found");
    const designMeta = await deps.designs.meta(input.projectId, input.designId);
    const boards = Array.isArray(design.artboards) ? design.artboards : [];
    const board = boards[input.boardIndex];
    if (!board) throw new SliceError(400, "画板序号超出范围", "bad_board");
    const boardWidth = Number(board.width) || 0;
    const boardHeight = Number(board.height) || 0;
    if (!(boardWidth > 0) || !(boardHeight > 0)) throw new SliceError(422, "这张画板没有有效尺寸", "bad_board");

    const visual = visualOf(design, board);
    const plateBytes = visual ? dataUrlBytes(visual.src) : null;
    const wantsFull = input.renderMode === "full" || (input.renderMode === "auto" && !visual);
    const renderMode: "plate" | "full" = wantsFull ? "full" : "plate";
    let bytes: Buffer | null = null;
    let sourceWidth = 0;
    let sourceHeight = 0;
    let sourceRatio = 0;
    let sourceKind = "render";
    if (wantsFull) {
      sourceWidth = boardWidth;
      sourceHeight = boardHeight;
    } else {
      if (!visual) {
        throw new SliceError(422, "这版设计稿没有底板图片；可以改用 renderMode=full 走 Headless 渲染", "no_source");
      }
      bytes = plateBytes;
      if (!bytes) {
        throw new SliceError(422, "底板是远程地址或临时 blob，底板模式只支持内嵌图片；可以改用 renderMode=full", "remote_source");
      }
      let metadata: sharp.Metadata;
      try {
        metadata = await sharp(bytes).metadata();
      } catch (error) {
        throw new SliceError(422, "底板图片无法解码", "bad_source");
      }
      sourceWidth = Number(metadata.width) || 0;
      sourceHeight = Number(metadata.height) || 0;
      if (!(sourceWidth > 0) || !(sourceHeight > 0)) throw new SliceError(422, "底板图片没有有效尺寸", "bad_source");
      sourceRatio = Math.min(sourceWidth / boardWidth, sourceHeight / boardHeight);
      sourceKind = visual.kind;
    }

    const scales = normalizeScales(input.scales);
    const mode = input.mode;
    let boxes: SliceBox[];
    let fallback = false;

    const normalizeBoxes = (rawList: unknown[]): SliceBox[] => {
      if (rawList.length > MAX_MANUAL) throw new SliceError(400, "手动切图最多 " + MAX_MANUAL + " 个", "too_many_boxes");
      const usedIds = new Set<string>();
      return rawList.map((raw: any, index: number) => {
        const x = Number(raw && raw.x);
        const y = Number(raw && raw.y);
        const w = Number(raw && raw.w);
        const h = Number(raw && raw.h);
        if (![x, y, w, h].every((n) => Number.isFinite(n)) || w <= 0 || h <= 0) {
          throw new SliceError(400, "第 " + (index + 1) + " 个切图坐标无效", "bad_boxes");
        }
        if (x < -0.5 || y < -0.5 || x + w > boardWidth + 0.5 || y + h > boardHeight + 0.5) {
          throw new SliceError(400, "第 " + (index + 1) + " 个切图超出画板范围", "box_outside");
        }
        let id = raw && raw.id ? String(raw.id) : "s" + index;
        if (usedIds.has(id)) id = id + "-" + index;
        usedIds.add(id);
        const ownScales = raw && Array.isArray(raw.scales) && raw.scales.length ? normalizeScales(raw.scales) : undefined;
        return {
          id,
          name: raw && raw.name ? String(raw.name) : "slice-" + (index + 1),
          x: Math.max(0, x),
          y: Math.max(0, y),
          w: Math.min(w, boardWidth - Math.max(0, x)),
          h: Math.min(h, boardHeight - Math.max(0, y)),
          scales: ownScales
        };
      });
    };

    if (mode === "manual" || mode === "marked") {
      let rawList: unknown[];
      if (mode === "manual") {
        if (!Array.isArray(input.boxes) || !input.boxes.length) {
          throw new SliceError(400, "manual 模式需要 boxes", "bad_boxes");
        }
        rawList = input.boxes;
      } else {
        rawList = (Array.isArray(board.layers) ? board.layers : [])
          .filter((layer: any) => layer && layer.slice && layer.slice.enabled && Number(layer.w) > 0 && Number(layer.h) > 0)
          .map((layer: any, index: number) => ({
            id: "s" + index,
            name: layer.slice.name || layer.name || "slice-" + (index + 1),
            x: layer.x,
            y: layer.y,
            w: layer.w,
            h: layer.h,
            scales: Array.isArray(layer.slice.scales) && layer.slice.scales.length ? layer.slice.scales : undefined
          }));
        if (!rawList.length) {
          throw new SliceError(400, "这个画板没有标记切图，请先在标注页标记", "no_marked_slices");
        }
      }
      boxes = normalizeBoxes(rawList);
    } else if (mode === "auto") {
      boxes = autoBoxes(board);
      if (!boxes.length) {
        boxes = [{ id: "s0", name: board.name || "board", x: 0, y: 0, w: boardWidth, h: boardHeight }];
        fallback = true;
      }
    } else {
      boxes = [{ id: "s0", name: board.name || "board", x: 0, y: 0, w: boardWidth, h: boardHeight }];
    }

    const boxScales = (box: SliceBox): number[] =>
      box.scales && box.scales.length ? normalizeScales(box.scales) : scales;
    const total = boxes.reduce((sum, box) => sum + boxScales(box).length, 0);
    if (total > MAX_SLICES) throw new SliceError(400, "这次请求共 " + total + " 张切图，超过上限 " + MAX_SLICES, "too_many_slices");
    let totalPixels = 0;
    for (const box of boxes) {
      for (const scale of boxScales(box)) {
        const width = Math.max(1, Math.round(box.w * scale));
        const height = Math.max(1, Math.round(box.h * scale));
        if (width > MAX_DIM || height > MAX_DIM) {
          throw new SliceError(400, "切图 " + box.name + " @" + scale + "x 单边超过 " + MAX_DIM + "px", "too_large");
        }
        if (width * height > MAX_PIXELS) {
          throw new SliceError(400, "切图 " + box.name + " @" + scale + "x 像素超过 40MP", "too_large");
        }
        totalPixels += width * height;
      }
    }
    if (totalPixels > MAX_TOTAL_PIXELS) {
      throw new SliceError(400, "这次请求总像素超过 400MP，请减少切图数量或倍率", "too_large");
    }

    const ratioX = sourceWidth / boardWidth;
    const ratioY = sourceHeight / boardHeight;
    const updatedAt = designMeta ? designMeta.updatedAt : "";
    const usedNames = new Set<string>();
    const items: Array<{ boxIndex: number; box: SliceBox; scale: number; key: string; path: string }> = [];
    for (let boxIndex = 0; boxIndex < boxes.length; boxIndex += 1) {
      const box = boxes[boxIndex];
      for (const scale of boxScales(box)) {
        const key = sha256([
          "v" + RENDERER_VERSION,
          input.projectId,
          input.designId,
          updatedAt,
          input.boardIndex,
          renderMode,
          round(box.x),
          round(box.y),
          round(box.w),
          round(box.h),
          scale,
          "png"
        ].join("|"));
        let base = safeName(box.name) + "@" + scale + "x";
        let name = base;
        let n = 2;
        while (usedNames.has(name + ".png")) {
          name = base + "-" + n;
          n += 1;
        }
        usedNames.add(name + ".png");
        items.push({ boxIndex, box, scale, key, path: "slices/" + name + ".png" });
      }
    }

    const cachedEntries = new Map<string, SliceEntry>();
    let allCached = true;
    for (const item of items) {
      const entry = await readCached(item.key);
      if (entry) {
        entry.id = item.box.id || "s0";
        entry.name = String(item.box.name || "slice");
        entry.path = item.path;
        cachedEntries.set(item.key, entry);
      } else {
        allCached = false;
      }
    }

    if (!allCached && wantsFull && !deps.renderer.available()) {
      throw new SliceError(501, "纯矢量画板需要 Headless 渲染，但服务端没有可用浏览器：" + deps.renderer.reason(), "renderer_unavailable");
    }

    const job: Job = {
      jobId: "slice_" + crypto.randomBytes(9).toString("base64url"),
      projectId: input.projectId,
      designId: input.designId,
      status: "pending",
      progress: 0,
      cached: false,
      error: "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      manifest: null,
      files: new Map()
    };
    remember(job);

    const manifestFor = (entries: SliceEntry[]): SliceManifest => ({
      projectId: input.projectId,
      designId: input.designId,
      designName: String(design.name || input.designId),
      boardIndex: input.boardIndex,
      board: { name: String(board.name || ""), width: boardWidth, height: boardHeight },
      mode,
      renderMode,
      fallback,
      sourceKind,
      sourceWidth,
      sourceHeight,
      sourceRatio: Math.round(sourceRatio * 10000) / 10000,
      generatedAt: new Date().toISOString(),
      slices: entries
    });

    if (allCached) {
      const entries: SliceEntry[] = [];
      for (const item of items) {
        const entry = cachedEntries.get(item.key) as SliceEntry;
        job.files.set(entry.id + "@" + entry.scale, { key: item.key, entry });
        entries.push(entry);
      }
      job.status = "done";
      job.progress = 1;
      job.cached = true;
      job.manifest = manifestFor(entries);
      job.updatedAt = new Date().toISOString();
      return { cached: true, job: view(job) };
    }

    job.status = "running";
    job.updatedAt = new Date().toISOString();
    enqueue(async () => {
      const entries: SliceEntry[] = [];
      try {
        let done = 0;
        let rendered: Map<string, Buffer> | null = null;
        if (renderMode === "full") {
          const renderScales: number[] = [];
          boxes.forEach((box) => boxScales(box).forEach((scale) => {
            if (!renderScales.includes(scale)) renderScales.push(scale);
          }));
          rendered = await deps.renderer.render({
            design,
            boardIndex: input.boardIndex,
            boxes,
            scales: renderScales
          });
        }
        for (const item of items) {
          const cached = cachedEntries.get(item.key);
          if (cached) {
            cached.id = item.box.id || "s0";
            cached.name = String(item.box.name || "slice");
            job.files.set(cached.id + "@" + cached.scale, { key: item.key, entry: cached });
            entries.push(cached);
            done += 1;
            job.progress = done / items.length;
            continue;
          }
          const outW = Math.max(1, Math.round(item.box.w * item.scale));
          const outH = Math.max(1, Math.round(item.box.h * item.scale));
          let png: Buffer;
          if (renderMode === "full") {
            const shot = rendered ? rendered.get(item.boxIndex + "@" + item.scale) : null;
            if (!shot) throw new Error("渲染结果缺少 " + item.box.name + " @" + item.scale + "x");
            png = shot;
            const meta = await sharp(png).metadata();
            if (meta.width !== outW || meta.height !== outH) {
              png = await sharp(png).resize(outW, outH, { fit: "fill" }).png().toBuffer();
            }
          } else {
            if (!bytes) throw new Error("底板图片不存在");
            const left = Math.max(0, Math.min(sourceWidth - 1, Math.round(item.box.x * ratioX)));
            const top = Math.max(0, Math.min(sourceHeight - 1, Math.round(item.box.y * ratioY)));
            const cropW = Math.max(1, Math.min(sourceWidth - left, Math.round(item.box.w * ratioX)));
            const cropH = Math.max(1, Math.min(sourceHeight - top, Math.round(item.box.h * ratioY)));
            let pipeline = sharp(bytes).extract({ left, top, width: cropW, height: cropH });
            if (cropW !== outW || cropH !== outH) {
              pipeline = pipeline.resize(outW, outH, { fit: "fill", kernel: "lanczos3" });
            }
            png = await pipeline.png({ compressionLevel: 6 }).toBuffer();
          }
          const entry: SliceEntry = {
            id: item.box.id || "s0",
            name: String(item.box.name || "slice"),
            x: round(item.box.x),
            y: round(item.box.y),
            w: round(item.box.w),
            h: round(item.box.h),
            scale: item.scale,
            width: outW,
            height: outH,
            sourceRatio: Math.round(sourceRatio * 10000) / 10000,
            upscaled: renderMode === "full" ? false : item.scale > sourceRatio + 0.01,
            sha256: sha256(png),
            path: item.path,
            bytes: png.length
          };
          await writeAtomic(pngPath(item.key), png);
          await writeAtomic(metaPath(item.key), Buffer.from(JSON.stringify({
            ...entry,
            projectId: input.projectId,
            designId: input.designId,
            boardIndex: input.boardIndex
          }, null, 2), "utf8"));
          job.files.set(entry.id + "@" + entry.scale, { key: item.key, entry });
          entries.push(entry);
          done += 1;
          job.progress = done / items.length;
          job.updatedAt = new Date().toISOString();
        }
        job.manifest = manifestFor(entries);
        job.status = "done";
        job.progress = 1;
        job.updatedAt = new Date().toISOString();
        await prune();
      } catch (error) {
        job.status = "failed";
        job.error = error instanceof Error && error.message ? error.message : "切图失败";
        job.updatedAt = new Date().toISOString();
      }
    });

    return { cached: false, job: view(job) };
  }

  function get(jobId: string): SliceJobView | null {
    const job = jobs.get(jobId);
    return job ? view(job) : null;
  }

  function jobProject(jobId: string): string | null {
    const job = jobs.get(jobId);
    return job ? job.projectId : null;
  }

  async function readSlice(jobId: string, sliceId: string, scale: number): Promise<{ entry: SliceEntry; bytes: Buffer } | null> {
    const job = jobs.get(jobId);
    if (!job || job.status !== "done") return null;
    const found = job.files.get(sliceId + "@" + scale);
    if (!found) return null;
    try {
      const bytes = await fs.promises.readFile(pngPath(found.key));
      return { entry: found.entry, bytes };
    } catch (error) {
      return null;
    }
  }

  async function archive(jobId: string): Promise<Buffer | null> {
    const job = jobs.get(jobId);
    if (!job || job.status !== "done" || !job.manifest) return null;
    const entries: ZipEntry[] = [];
    const included: typeof job.manifest.slices = [];
    for (const slice of job.manifest.slices) {
      const found = job.files.get(slice.id + "@" + slice.scale);
      if (!found) continue;
      try {
        entries.push({ name: slice.path, data: await fs.promises.readFile(pngPath(found.key)) });
        included.push(slice);
      } catch (error) {
        /* A pruned cache file must not break the whole archive. */
      }
    }
    entries.push({
      name: "manifest.json",
      data: Buffer.from(JSON.stringify({ ...job.manifest, slices: included }, null, 2), "utf8")
    });
    return buildZip(entries);
  }

  async function stats(projectId?: string) {
    let files = 0;
    let bytes = 0;
    let projects = 0;
    const projectIds = new Set<string>();
    try {
      const names = await fs.promises.readdir(cacheDir);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const file = path.join(cacheDir, name);
        const info = await fs.promises.stat(file);
        let owner = "";
        try {
          const entry = JSON.parse(await fs.promises.readFile(file, "utf8")) as SliceEntry & { projectId?: string };
          owner = String(entry.projectId || "");
        } catch (error) {
          owner = "";
        }
        if (projectId && owner !== projectId) continue;
        files += 1;
        bytes += info.size;
        try {
          bytes += (await fs.promises.stat(path.join(cacheDir, name.replace(/\.json$/, ".png")))).size;
        } catch (error) {
          /* png missing; count the sidecar only */
        }
        if (owner) projectIds.add(owner);
      }
      projects = projectIds.size;
    } catch (error) {
      /* empty cache */
    }
    return { files, bytes, limitBytes: cacheBytes, projects };
  }

  async function prune() {
    try {
      const names = await fs.promises.readdir(cacheDir);
      const pairs = new Map<string, { base: string; size: number; mtimeMs: number }>();
      for (const name of names) {
        if (!/\.(png|json)$/.test(name)) continue;
        const base = name.replace(/\.(png|json)$/, "");
        const info = await fs.promises.stat(path.join(cacheDir, name));
        const pair = pairs.get(base) || { base, size: 0, mtimeMs: 0 };
        pair.size += info.size;
        pair.mtimeMs = Math.max(pair.mtimeMs, info.mtimeMs);
        pairs.set(base, pair);
      }
      let total = 0;
      for (const pair of pairs.values()) total += pair.size;
      if (total <= cacheBytes) return;
      const entries = Array.from(pairs.values()).sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const entry of entries) {
        if (total <= cacheBytes * 0.9) break;
        for (const ext of [".png", ".json"]) {
          try {
            await fs.promises.unlink(path.join(cacheDir, entry.base + ext));
          } catch (error) {
            /* already gone */
          }
        }
        total -= entry.size;
      }
    } catch (error) {
      /* pruning is best effort */
    }
  }

  return { create, get, jobProject, readSlice, archive, stats, prune, cacheDir };
}
