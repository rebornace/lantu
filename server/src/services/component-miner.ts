import { buildSignatureTrees, signatureHash, signatureOf } from "./component-signature";
import type { SignatureNode } from "./component-signature";

/* Component candidates from already-parsed designs.
 *
 * This intentionally never reads an uploaded file. It consumes the same
 * artboards/layers payload the viewer uses, rebuilds group trees and clusters
 * repeated structures. Results are candidates, not original component masters:
 * the importers flatten Sketch symbols and Figma instances before saving. */

export interface MinedDesign {
  projectId: string;
  projectName?: string;
  designId: string;
  designName?: string;
  body: unknown;
}

/* Bump when mining or naming changes so persisted snapshots and the in-memory
   cache cannot serve results produced by an older algorithm. */
export const COMPONENT_MINER_VERSION = 2;

export interface CandidateSource {
  projectId: string;
  projectName: string;
  designId: string;
  designName: string;
  boardIndex: number;
  boardName: string;
  layerIndex: number;
  layerName: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CandidateVariant {
  styleKey: string;
  count: number;
  colors: string[];
  fonts: string[];
  radii: string[];
  shadows: string[];
}

export interface PreviewShape {
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  stroke: string;
  radius: number;
  text: boolean;
}

export interface ComponentCandidate {
  key: string;
  name: string;
  namePath: string[];
  confidence: "high" | "medium" | "low";
  semanticName: boolean;
  nested: boolean;
  nestedUnder: string | null;
  occurrences: number;
  uniqueDesigns: number;
  uniqueProjects: number;
  structureHash: string;
  size: { w: number; h: number };
  variantCount: number;
  variants: CandidateVariant[];
  preview: PreviewShape[];
  sources: CandidateSource[];
  representative: CandidateSource;
  tokens: {
    colors: string[];
    fonts: string[];
    radii: string[];
    shadows: string[];
  };
  layers: number;
  ignored?: boolean;
}

export interface MineStats {
  designs: number;
  boards: number;
  groups: number;
  clusters: number;
  candidates: number;
  high: number;
  medium: number;
  low: number;
  skippedBackground: number;
  skippedSmall: number;
  skippedUnnamedSingle: number;
  capped: boolean;
}

export interface MineResult {
  candidates: ComponentCandidate[];
  stats: MineStats;
  warnings: string[];
}

interface LayerLike {
  name?: unknown;
  kind?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  parent?: unknown;
  depth?: unknown;
  fill?: unknown;
  border?: unknown;
  text?: unknown;
  vectorColors?: unknown;
  radius?: unknown;
  shadow?: unknown;
  placeholder?: unknown;
  [key: string]: unknown;
}

interface Occurrence {
  projectId: string;
  projectName: string;
  designId: string;
  designName: string;
  boardIndex: number;
  boardName: string;
  boardWidth: number;
  boardHeight: number;
  layerIndex: number;
  layerName: string;
  pathNames: string[];
  ancestorHashes: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  structureHash: string;
  styleKey: string;
  tokens: ComponentCandidate["tokens"];
  preview: PreviewShape[];
  layers: number;
}

const SEMANTIC_NAME = /(button|btn|card|banner|alert|chip|tag|nav|navbar|tab|icon|input|field|checkbox|radio|avatar|badge|tooltip|toast|modal|dialog|dropdown|menu|list|item|header|footer|pagination|breadcrumb|switch|slider|按钮|卡片|导航|图标|输入|标签|弹窗|对话框|下拉|菜单|列表|头部|底部|分页|面包屑|开关|滑块)/i;
const GENERIC_NAME = /^(text|title|bg|background|rectangle|rect|shape|group|layer|image|photo|mask|oval|ellipse|line|path|unnamed)\b/i;
const GENERIC_CJK_NAME = /^(矩形|文本|文字|背景|形状|分组|图层|标题|图片|照片|椭圆|圆形|线条|路径|未命名)/;
const CODE_NAME = /(^|[\s/_-])(ant|rc|el|mui|semi|arco|btn|icon)-|^(ant|rc|el|mui|semi|arco)-/i;
const BACKGROUND_NAME = /(background|bg|背景)/i;
const MAX_SOURCES = 60;
const MAX_VARIANTS = 24;
const MAX_CANDIDATES = 800;

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function colorOf(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value.trim().toUpperCase();
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const hex = text(record.hex).trim();
    if (hex) return hex.toUpperCase();
  }
  return "";
}

function addUnique(list: string[], value: string): void {
  const clean = value.trim();
  if (!clean) return;
  if (list.indexOf(clean) < 0) list.push(clean);
}

function layerTokens(node: SignatureNode, out: ComponentCandidate["tokens"], state: { layers: number }): void {
  state.layers += 1;
  const layer = node.layer;
  if (!layer.placeholder) {
    addUnique(out.colors, colorOf(layer.fill));
    if (layer.border && typeof layer.border === "object") {
      addUnique(out.colors, colorOf((layer.border as Record<string, unknown>).color));
    }
    if (Array.isArray(layer.vectorColors)) {
      for (const color of layer.vectorColors) addUnique(out.colors, text(color));
    }
    if (layer.text && typeof layer.text === "object") {
      const style = layer.text as Record<string, unknown>;
      addUnique(out.colors, colorOf(style.color));
      const family = text(style.family).trim();
      const size = num(style.size);
      if (family && size > 0) {
        addUnique(out.fonts, family + " " + size + "px " + (text(style.weight).trim() || "400"));
      }
    }
    if (num(layer.radius) > 0) addUnique(out.radii, round(num(layer.radius)) + "px");
    addUnique(out.shadows, text(layer.shadow).trim());
  }
  for (const child of node.children) layerTokens(child, out, state);
}

function previewOf(node: SignatureNode, rootX: number, rootY: number, rootW: number, rootH: number, out: PreviewShape[], depth = 0): void {
  if (out.length >= 48 || depth > 12) return;
  const layer = node.layer;
  const kind = text(layer.kind) || "shape";
  if (!layer.placeholder) {
    const w = num(layer.w);
    const h = num(layer.h);
    const x = (num(layer.x) - rootX) / Math.max(1, rootW);
    const y = (num(layer.y) - rootY) / Math.max(1, rootH);
    const fill = kind === "image" ? "#DDE3EC"
      : kind === "text" ? (layer.text && typeof layer.text === "object" ? colorOf((layer.text as Record<string, unknown>).color) : "")
        : colorOf(layer.fill) || (Array.isArray(layer.vectorColors) ? text(layer.vectorColors[0]) : "");
    const stroke = layer.border && typeof layer.border === "object"
      ? colorOf((layer.border as Record<string, unknown>).color) : "";
    const outline = kind === "group" && node.children.length > 0 && !fill && !stroke;
    if ((fill || stroke || outline || kind === "text" || kind === "image") && w > 0.5 && h > 0.5) {
      out.push({
        kind,
        x: Math.round(x * 10000) / 10000,
        y: Math.round(y * 10000) / 10000,
        w: Math.round((w / Math.max(1, rootW)) * 10000) / 10000,
        h: Math.round((h / Math.max(1, rootH)) * 10000) / 10000,
        fill: fill || (outline ? "transparent" : "#EEF2F8"),
        stroke: stroke || (outline ? "#DCE3EE" : ""),
        radius: Math.round((num(layer.radius) / Math.max(1, rootW)) * 10000) / 10000,
        text: kind === "text"
      });
    }
  }
  for (const child of node.children) previewOf(child, rootX, rootY, rootW, rootH, out, depth + 1);
}

function styleKey(tokens: ComponentCandidate["tokens"]): string {
  return JSON.stringify({
    colors: tokens.colors.slice().sort(),
    fonts: tokens.fonts.slice().sort(),
    radii: tokens.radii.slice().sort(),
    shadows: tokens.shadows.slice().sort()
  });
}

function cleanName(value: unknown): string {
  return text(value).replace(/\s+/g, " ").trim().slice(0, 160);
}

/* Display-only cleanup for import copy artifacts. It never changes the
   structure hash, cluster key or occurrence data. */
function polishName(value: unknown): string {
  let name = cleanName(value);
  if (!name) return "";
  name = name.replace(/[。．.、,，;；]+$/u, "").trim();
  name = name.replace(/\s*(?:备份|拷贝|副本|copy|backup|bkp)(?:\s*\d+)?$/iu, "").trim();
  name = name.replace(/[\s/_-]+$/u, "").trim();
  if (!name) return cleanName(value);
  const parts = name.split(/\s+/);
  if (parts.length > 1) {
    const collapsed = parts.filter((part, index) => index === 0 || part !== parts[index - 1]);
    if (collapsed.length !== parts.length) name = collapsed.join(" ");
  }
  /* Collapse a long CJK phrase repeated twice, e.g. 下拉选项下拉选项. */
  if (name.length >= 6 && name.length % 2 === 0) {
    const half = name.slice(0, name.length / 2);
    if (half.repeat(2) === name) name = half;
  }
  return name;
}

function isGenericName(name: string): boolean {
  return GENERIC_NAME.test(name) || GENERIC_CJK_NAME.test(name);
}

function isCodeName(name: string): boolean {
  return CODE_NAME.test(name);
}

/* Prefer the nearest meaningful ancestor over CSS-like layer names.
   Example: ant-select-item inside 下拉菜单 is displayed as 下拉菜单. */
function displayNameFor(occurrence: Occurrence): string {
  const names = occurrence.pathNames.slice().reverse();
  for (const name of names) {
    const clean = polishName(name);
    if (!clean || isCodeName(clean) || isGenericName(clean)) continue;
    if (SEMANTIC_NAME.test(clean)) return clean;
  }
  for (const name of names) {
    const clean = polishName(name);
    if (!clean || isCodeName(clean) || isGenericName(clean)) continue;
    return clean;
  }
  return polishName(occurrence.layerName) || polishName(names[0]) || "未命名组合";
}

function addSource(occurrence: Occurrence): CandidateSource {
  return {
    projectId: occurrence.projectId,
    projectName: occurrence.projectName,
    designId: occurrence.designId,
    designName: occurrence.designName,
    boardIndex: occurrence.boardIndex,
    boardName: occurrence.boardName,
    layerIndex: occurrence.layerIndex,
    layerName: occurrence.layerName,
    x: Math.round(occurrence.x),
    y: Math.round(occurrence.y),
    w: Math.round(occurrence.w),
    h: Math.round(occurrence.h)
  };
}

function isBackground(node: SignatureNode, boardWidth: number, boardHeight: number): boolean {
  const layer = node.layer;
  const name = text(layer.name);
  const w = num(layer.w);
  const h = num(layer.h);
  const ratio = boardWidth > 0 && boardHeight > 0 ? (w * h) / (boardWidth * boardHeight) : 0;
  if (BACKGROUND_NAME.test(name) && ratio > 0.15) return true;
  if (ratio >= 0.88 && node.children.length <= 3) return true;
  return false;
}

function confidenceOf(occurrences: number, semantic: boolean, generic: boolean): ComponentCandidate["confidence"] {
  if (generic) return "low";
  if (occurrences >= 3 && semantic) return "high";
  if (occurrences >= 2) return "medium";
  return "low";
}

export function mineComponentCandidates(designs: MinedDesign[], options: { maxCandidates?: number } = {}): MineResult {
  const warnings: string[] = [];
  const stats: MineStats = {
    designs: 0,
    boards: 0,
    groups: 0,
    clusters: 0,
    candidates: 0,
    high: 0,
    medium: 0,
    low: 0,
    skippedBackground: 0,
    skippedSmall: 0,
    skippedUnnamedSingle: 0,
    capped: false
  };
  const clusters = new Map<string, Occurrence[]>();

  for (const design of designs) {
    stats.designs += 1;
    const body = design.body && typeof design.body === "object" ? design.body as Record<string, unknown> : {};
    const artboards = Array.isArray(body.artboards) ? body.artboards : [];
    for (let boardIndex = 0; boardIndex < artboards.length; boardIndex += 1) {
      const board = artboards[boardIndex] && typeof artboards[boardIndex] === "object"
        ? artboards[boardIndex] as Record<string, unknown>
        : {};
      const layers = Array.isArray(board.layers) ? board.layers as LayerLike[] : [];
      if (!layers.length) continue;
      stats.boards += 1;
      const boardWidth = num(board.width);
      const boardHeight = num(board.height);
      const roots = buildSignatureTrees(layers);

      const visit = (node: SignatureNode, ancestors: string[], ancestorHashes: string[]) => {
        const layer = node.layer;
        const name = cleanName(layer.name);
        const hasChildren = node.children.length > 0;
        let candidateHash = "";
        if (hasChildren) {
          stats.groups += 1;
          const w = num(layer.w);
          const h = num(layer.h);
          const semantic = SEMANTIC_NAME.test(name);
          if (isBackground(node, boardWidth, boardHeight)) {
            stats.skippedBackground += 1;
          } else if (w < 8 || h < 8) {
            stats.skippedSmall += 1;
          } else if (node.children.length >= 2 || semantic) {
            const tokens = { colors: [] as string[], fonts: [] as string[], radii: [] as string[], shadows: [] as string[] };
            const state = { layers: 0 };
            layerTokens(node, tokens, state);
            const structure = signatureOf(node);
            const structureHash = signatureHash(structure);
            candidateHash = structureHash;
            const preview: PreviewShape[] = [];
            previewOf(node, num(layer.x), num(layer.y), w, h, preview);
            const occurrence: Occurrence = {
              projectId: design.projectId,
              projectName: design.projectName || "项目",
              designId: design.designId,
              designName: design.designName || "",
              boardIndex,
              boardName: cleanName(board.name) || "画板",
              boardWidth,
              boardHeight,
              layerIndex: node.index,
              layerName: name || "未命名组合",
              pathNames: name ? ancestors.concat(name) : ancestors,
              ancestorHashes: ancestorHashes.slice(),
              x: num(layer.x),
              y: num(layer.y),
              w,
              h,
              structureHash,
              styleKey: styleKey(tokens),
              tokens,
              preview,
              layers: state.layers
            };
            const list = clusters.get(structureHash) || [];
            list.push(occurrence);
            clusters.set(structureHash, list);
          }
        }
        const nextPath = name ? ancestors.concat(name) : ancestors;
        const nextHashes = candidateHash ? ancestorHashes.concat(candidateHash) : ancestorHashes;
        for (const child of node.children) visit(child, nextPath, nextHashes);
      };
      for (const root of roots) visit(root, [], []);
    }
  }

  const candidates: ComponentCandidate[] = [];
  for (const occurrences of clusters.values()) {
    if (!occurrences.length) continue;
    const anySemantic = occurrences.some((item) => SEMANTIC_NAME.test(displayNameFor(item)));
    if (occurrences.length < 2 && !anySemantic) {
      stats.skippedUnnamedSingle += 1;
      continue;
    }
    stats.clusters += 1;
    const nameCounts = new Map<string, number>();
    for (const occurrence of occurrences) {
      const name = displayNameFor(occurrence).trim();
      if (!name || name === "未命名组合") continue;
      nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    }
    const name = [...nameCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "未命名组合";
    const semantic = SEMANTIC_NAME.test(name);
    const first = occurrences[0];
    const byStyle = new Map<string, Occurrence[]>();
    for (const occurrence of occurrences) {
      const list = byStyle.get(occurrence.styleKey) || [];
      list.push(occurrence);
      byStyle.set(occurrence.styleKey, list);
    }
    const variants: CandidateVariant[] = [...byStyle.entries()].slice(0, MAX_VARIANTS).map(([key, list]) => ({
      styleKey: key,
      count: list.length,
      colors: list[0].tokens.colors.slice(0, 24),
      fonts: list[0].tokens.fonts.slice(0, 24),
      radii: list[0].tokens.radii.slice(0, 12),
      shadows: list[0].tokens.shadows.slice(0, 12)
    }));
    const uniqueDesigns = new Set(occurrences.map((item) => item.designId)).size;
    const uniqueProjects = new Set(occurrences.map((item) => item.projectId)).size;
    const generic = !semantic && isGenericName(name);
    const codeName = isCodeName(name);
    const confidence = confidenceOf(occurrences.length, semantic, generic || codeName);
    const representative = occurrences
      .slice()
      .sort((a, b) => b.layers - a.layers || b.w * b.h - a.w * a.h || a.layerIndex - b.layerIndex)[0];
    const allTokens = { colors: [] as string[], fonts: [] as string[], radii: [] as string[], shadows: [] as string[] };
    for (const occurrence of occurrences) {
      for (const value of occurrence.tokens.colors) addUnique(allTokens.colors, value);
      for (const value of occurrence.tokens.fonts) addUnique(allTokens.fonts, value);
      for (const value of occurrence.tokens.radii) addUnique(allTokens.radii, value);
      for (const value of occurrence.tokens.shadows) addUnique(allTokens.shadows, value);
    }
    candidates.push({
      key: "cand:" + first.structureHash,
      name,
      namePath: representative.pathNames.filter((part) => !isCodeName(part)).map(cleanName).filter(Boolean).slice(0, 8),
      confidence,
      semanticName: semantic,
      nested: false,
      nestedUnder: null,
      occurrences: occurrences.length,
      uniqueDesigns,
      uniqueProjects,
      structureHash: first.structureHash,
      size: { w: Math.round(first.w), h: Math.round(first.h) },
      variantCount: byStyle.size,
      variants,
      preview: representative.preview,
      sources: occurrences.slice(0, MAX_SOURCES).map(addSource),
      representative: addSource(representative),
      tokens: {
        colors: allTokens.colors.slice(0, 40),
        fonts: allTokens.fonts.slice(0, 40),
        radii: allTokens.radii.slice(0, 20),
        shadows: allTokens.shadows.slice(0, 20)
      },
      layers: representative.layers
    });
  }

  const byHash = new Map(candidates.map((candidate) => [candidate.structureHash, candidate]));
  for (const candidate of candidates) {
    const occurrences = clusters.get(candidate.structureHash) || [];
    const ancestor = occurrences.map((occurrence) => occurrence.ancestorHashes
      .slice()
      .reverse()
      .map((hash) => byHash.get(hash))
      .find((item) => item && item.structureHash !== candidate.structureHash &&
        (item.semanticName || item.confidence !== "low") && item.size.w >= candidate.size.w * 0.8 &&
        item.size.h >= candidate.size.h * 0.8)).find(Boolean);
    candidate.nested = Boolean(ancestor);
    candidate.nestedUnder = ancestor ? ancestor.key : null;
    if (candidate.nested && !candidate.semanticName) candidate.confidence = "low";
  }

  candidates.sort((a, b) => {
    const rank = { high: 3, medium: 2, low: 1 };
    return rank[b.confidence] - rank[a.confidence] || b.occurrences - a.occurrences || b.uniqueDesigns - a.uniqueDesigns;
  });
  const limit = Math.max(1, Number(options.maxCandidates) || MAX_CANDIDATES);
  if (candidates.length > limit) {
    stats.capped = true;
    candidates.length = limit;
  }
  stats.candidates = candidates.length;
  for (const candidate of candidates) stats[candidate.confidence] += 1;
  if (stats.designs && stats.boards && stats.groups > 20000) {
    warnings.push("命中组合超过 20000 个，第一版只输出排序后的前 " + limit + " 个候选");
  }
  if (!stats.boards) warnings.push("没有可分析的画板；设计稿可能未导入完成或不是结构化设计稿");
  return { candidates, stats, warnings };
}
