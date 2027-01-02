import { compositeColor, contrastRatio, parseColor, withAlpha, type ParsedColor } from "./color-utils";
import { colorTokenKey, radiusTokenKey, typographyTokenKey } from "./token-formats";
import type { designsRepo } from "../repositories/designs";
import type { TokenAliasesRepo } from "../repositories/token-aliases";
import type { ProjectRow } from "../types";

/* Rule-based design QA: deterministic checks for WCAG AA text contrast, touch target size, estimated text
   overflow and token/style consistency. No model is called; every issue carries the board, layer, layer box,
   measurements and a concrete suggestion. The page, v1 API, MCP and CLI share this service. */

export const QA_CATEGORIES = ["contrast", "touch", "overflow", "consistency"] as const;
export type QaCategory = (typeof QA_CATEGORIES)[number];
export const QA_SEVERITIES = ["error", "warning"] as const;
export type QaSeverity = (typeof QA_SEVERITIES)[number];
export const QA_FORMATS = ["json", "markdown", "csv"] as const;
export type QaFormat = (typeof QA_FORMATS)[number];

const CATEGORY_LABELS: Record<QaCategory, string> = {
  contrast: "对比度",
  touch: "触控尺寸",
  overflow: "文字溢出",
  consistency: "样式一致性"
};
const SEVERITY_LABELS: Record<QaSeverity, string> = { error: "错误", warning: "提醒" };

const DEFAULT_MIN_TOUCH_SIZE = 44;
const WCAG_MIN_TOUCH_SIZE = 24;
const CONTRAST_NORMAL = 4.5;
const CONTRAST_LARGE = 3;

const INTERACTIVE_NAME = /(?:^|[^a-z])(button|btn|icon|tab|tabs|checkbox|radio|switch|input|select|close|search|back|menu|action|chip|tag|link)(?:[^a-z]|$)|按钮|图标|标签页|复选|单选|开关|输入|下拉|关闭|搜索|返回|菜单|操作|链接/i;

export interface QaFailure {
  status: number;
  code: string;
  message: string;
}
export type QaResult<T> = ({ ok: true; value: T } | { ok: false; failure: QaFailure });

export interface QaIssue {
  id: string;
  category: QaCategory;
  rule: string;
  severity: QaSeverity;
  boardIndex: number;
  boardName: string;
  layerIndex: number | null;
  layerName: string;
  layerKind: string;
  box: { x: number; y: number; w: number; h: number } | null;
  message: string;
  suggestion: string;
  metrics: Record<string, unknown>;
}

export interface QaBoardSummary {
  index: number;
  name: string;
  layers: number;
  errors: number;
  warnings: number;
  issues: QaIssue[];
}

export interface DesignQaReport {
  ok: boolean;
  design: { id: string; name: string; format: string };
  generatedAt: string;
  standard: {
    wcag: "AA";
    contrastNormal: number;
    contrastLarge: number;
    largeText: string;
    minTouchSize: number;
    wcagMinTouchSize: number;
    textOverflow: "estimated";
  };
  filters: { boardIndex: number | null; categories: QaCategory[]; severities: QaSeverity[] };
  totals: {
    boards: number;
    layers: number;
    issues: number;
    errors: number;
    warnings: number;
    categories: Record<QaCategory, number>;
  };
  categories: Record<QaCategory, { errors: number; warnings: number; total: number }>;
  issues: QaIssue[];
  boards: QaBoardSummary[];
}

export interface QaCheckOptions {
  boardIndex?: number | null;
  categories?: QaCategory[];
  severities?: QaSeverity[];
  minTouchSize?: number;
  aliases?: Record<string, string>;
  generatedAt?: string;
  designId?: string;
  designName?: string;
  designFormat?: string;
}

interface NormalizedQaOptions {
  boardIndex: number | null;
  categories: QaCategory[];
  severities: QaSeverity[];
  minTouchSize: number;
}

export type QaOptionsResult = { ok: true; value: NormalizedQaOptions } | { ok: false; failure: QaFailure };

function refused<T = never>(status: number, code: string, message: string): QaResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function parseList(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (Array.isArray(raw)) return raw.map((item) => String(item).trim()).filter(Boolean);
  return String(raw).split(",").map((item) => item.trim()).filter(Boolean);
}

export function normalizeQaOptions(raw: {
  boardIndex?: unknown;
  category?: unknown;
  severity?: unknown;
  minTouchSize?: unknown;
} = {}): QaOptionsResult {
  let boardIndex: number | null = null;
  if (raw.boardIndex !== undefined && raw.boardIndex !== null && raw.boardIndex !== "") {
    const parsed = Number(raw.boardIndex);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { ok: false, failure: { status: 400, code: "bad_board", message: "boardIndex 必须是非负整数" } };
    }
    boardIndex = parsed;
  }
  const categories: QaCategory[] = [];
  for (const item of parseList(raw.category !== undefined ? raw.category : (raw as { categories?: unknown }).categories)) {
    const value = item.toLowerCase() as QaCategory;
    if (QA_CATEGORIES.indexOf(value) < 0) {
      return { ok: false, failure: { status: 400, code: "bad_category", message: "category 只能是 contrast、touch、overflow 或 consistency" } };
    }
    if (categories.indexOf(value) < 0) categories.push(value);
  }
  const severities: QaSeverity[] = [];
  for (const item of parseList(raw.severity !== undefined ? raw.severity : (raw as { severities?: unknown }).severities)) {
    const value = item.toLowerCase() as QaSeverity;
    if (QA_SEVERITIES.indexOf(value) < 0) {
      return { ok: false, failure: { status: 400, code: "bad_severity", message: "severity 只能是 error 或 warning" } };
    }
    if (severities.indexOf(value) < 0) severities.push(value);
  }
  let minTouchSize = DEFAULT_MIN_TOUCH_SIZE;
  if (raw.minTouchSize !== undefined && raw.minTouchSize !== null && raw.minTouchSize !== "") {
    const parsed = Number(raw.minTouchSize);
    if (!Number.isFinite(parsed) || parsed < WCAG_MIN_TOUCH_SIZE || parsed > 96) {
      return { ok: false, failure: { status: 400, code: "bad_touch_size", message: "minTouchSize 必须在 24 到 96 之间" } };
    }
    minTouchSize = Math.round(parsed);
  }
  return { ok: true, value: { boardIndex, categories, severities, minTouchSize } };
}

interface Location {
  boardIndex: number;
  boardName: string;
  layerIndex: number;
  layer: any;
  box: { x: number; y: number; w: number; h: number } | null;
}

interface IssueDraft {
  category: QaCategory;
  rule: string;
  severity: QaSeverity;
  boardIndex: number;
  boardName: string;
  layerIndex: number | null;
  layerName: string;
  layerKind: string;
  box: { x: number; y: number; w: number; h: number } | null;
  message: string;
  suggestion: string;
  metrics: Record<string, unknown>;
}

function layerBox(layer: any): { x: number; y: number; w: number; h: number } | null {
  if (!layer) return null;
  const x = numberOrZero(layer.x);
  const y = numberOrZero(layer.y);
  const w = numberOrZero(layer.w);
  const h = numberOrZero(layer.h);
  if (!(w > 0) || !(h > 0)) return null;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

function layerName(layer: any, index: number): string {
  return text(layer && layer.name).trim() || "图层 " + (index + 1);
}

function boardName(board: any, index: number): string {
  return text(board && board.name).trim() || "画板 " + (index + 1);
}

function location(boardIndex: number, boardNames: string[], layerIndex: number, layer: any): Location {
  return {
    boardIndex,
    boardName: boardNames[boardIndex],
    layerIndex,
    layer,
    box: layerBox(layer)
  };
}

function weightNumber(weight: unknown): number {
  const raw = text(weight).trim().toLowerCase();
  if (!raw) return 400;
  if (raw === "bold") return 700;
  if (raw === "normal" || raw === "regular") return 400;
  if (raw === "medium") return 500;
  if (raw === "semibold" || raw === "demibold") return 600;
  if (raw === "light") return 300;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 400;
}

function normalizedWeight(weight: unknown): string {
  return String(weightNumber(weight));
}

function isLargeText(size: number, weight: unknown): boolean {
  return size >= 24 || (size >= 18.66 && weightNumber(weight) >= 700);
}

function boardBackground(board: any): ParsedColor | null {
  if (!board) return null;
  if (board.backgroundImage) return null;
  const raw = board.background;
  if (raw === undefined || raw === null || raw === "") return parseColor("#FFFFFF");
  const parsed = parseColor(raw);
  if (!parsed) return null;
  return parsed.a < 1 ? compositeColor(parsed, parseColor("#FFFFFF") as ParsedColor) : parsed;
}

/* Resolve the colour behind a text layer by painting the layers underneath it in order. Image, gradient and
   rotated backgrounds count as unknown so the check stays silent instead of guessing. */
function textBackground(board: any, layers: any[], textIndex: number, box: { x: number; y: number; w: number; h: number }): ParsedColor | null {
  const base = boardBackground(board);
  if (!base) return null;
  let background = base;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  for (let index = 0; index < textIndex; index += 1) {
    const layer = layers[index];
    if (!layer || layer.placeholder || layer.kind === "clip" || layer.kind === "text") continue;
    if (layer.visible === false) continue;
    const geometry = layerBox(layer);
    if (!geometry) continue;
    if (!(cx >= geometry.x && cx <= geometry.x + geometry.w && cy >= geometry.y && cy <= geometry.y + geometry.h)) continue;
    const opacity = Number(layer.opacity == null ? 1 : layer.opacity);
    if (Number.isFinite(opacity) && opacity <= 0) continue;
    if (numberOrZero(layer.rotate) !== 0) return null;
    if (layer.kind === "vector") return null;
    if (layer.src) return null;
    if (layer.gradient) return null;
    if (Array.isArray(layer.fills) && layer.fills.length) {
      let solid: ParsedColor | null = null;
      for (const fill of layer.fills) {
        if (!fill) continue;
        if (fill.image || fill.gradient) return null;
        if (fill.solid !== undefined) {
          const parsed = parseColor(fill.solid);
          if (!parsed) return null;
          solid = parsed;
        }
      }
      if (solid) {
        const layerOpacity = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
        background = compositeColor(withAlpha(solid, solid.a * layerOpacity), background);
      }
      continue;
    }
    if (layer.fill !== undefined && layer.fill !== null && layer.fill !== "") {
      const parsed = parseColor(layer.fill);
      if (!parsed) return null;
      const layerOpacity = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
      const alpha = parsed.a * layerOpacity;
      if (alpha > 0) background = compositeColor(withAlpha(parsed, alpha), background);
    }
  }
  return background;
}

function textStyleOf(layer: any): any {
  return layer && layer.text && typeof layer.text === "object" ? layer.text : null;
}

function textContentOf(style: any): string {
  if (!style) return "";
  if (style.content !== undefined && style.content !== null) return String(style.content);
  if (Array.isArray(style.runs)) return style.runs.map((run: any) => text(run && run.t)).join("");
  return "";
}

function firstRunColor(style: any): ParsedColor | null {
  if (!style) return null;
  const direct = parseColor(style.color);
  if (direct) return direct;
  if (Array.isArray(style.runs)) {
    for (const run of style.runs) {
      const parsed = run && run.color ? parseColor(run.color) : null;
      if (parsed) return parsed;
    }
  }
  return null;
}

function isCjk(ch: string): boolean {
  const code = ch.codePointAt(0) || 0;
  return (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef) || (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x1f300 && code <= 0x1faff);
}

function glyphWidth(ch: string, size: number, letterSpacing: number, bold: boolean): number {
  const code = ch.codePointAt(0) || 0;
  let ratio = 0.56;
  if (ch === " " || ch === "\t") ratio = 0.28;
  else if (isCjk(ch)) ratio = 1;
  else if (code < 0x20) ratio = 0;
  else if (/[ilI.,:;'!|]/.test(ch)) ratio = 0.28;
  else if (/[MW@#%&]/.test(ch)) ratio = 0.85;
  else if (/[A-Z]/.test(ch)) ratio = 0.64;
  else if (/[a-z]/.test(ch)) ratio = 0.52;
  else if (/[0-9]/.test(ch)) ratio = 0.56;
  const width = size * ratio * (bold ? 1.03 : 1);
  return width + (letterSpacing || 0);
}

interface TextToken {
  text: string;
  breakable: boolean;
  width: number;
}

function tokenizeParagraph(paragraph: string, size: number, letterSpacing: number, bold: boolean): TextToken[] {
  const tokens: TextToken[] = [];
  let word = "";
  let wordWidth = 0;
  const flush = () => {
    if (word) {
      tokens.push({ text: word, breakable: false, width: wordWidth });
      word = "";
      wordWidth = 0;
    }
  };
  for (const ch of paragraph) {
    if (ch === " ") {
      flush();
      tokens.push({ text: " ", breakable: true, width: glyphWidth(ch, size, letterSpacing, bold) });
    } else if (isCjk(ch)) {
      flush();
      tokens.push({ text: ch, breakable: true, width: glyphWidth(ch, size, letterSpacing, bold) });
    } else {
      word += ch;
      wordWidth += glyphWidth(ch, size, letterSpacing, bold);
    }
  }
  flush();
  return tokens;
}

function wrapParagraph(paragraph: string, width: number, size: number, letterSpacing: number, bold: boolean): { lines: number; horizontal: boolean; maxLineWidth: number } {
  const tokens = tokenizeParagraph(paragraph, size, letterSpacing, bold);
  if (!tokens.length) return { lines: 1, horizontal: false, maxLineWidth: 0 };
  let lines = 1;
  let current = 0;
  let horizontal = false;
  let maxLineWidth = 0;
  for (const token of tokens) {
    if (token.text === " " && current === 0) continue;
    if (current + token.width <= width + 0.5) {
      current += token.width;
      maxLineWidth = Math.max(maxLineWidth, current);
      continue;
    }
    if (token.breakable) {
      if (token.text === " ") {
        maxLineWidth = Math.max(maxLineWidth, current);
        lines += 1;
        current = 0;
        continue;
      }
      if (current > 0) {
        maxLineWidth = Math.max(maxLineWidth, current);
        lines += 1;
        current = 0;
      }
      current += token.width;
      if (token.width > width + 0.5) horizontal = true;
      maxLineWidth = Math.max(maxLineWidth, current);
      continue;
    }
    if (current === 0) {
      horizontal = true;
      current = token.width;
      maxLineWidth = Math.max(maxLineWidth, current);
      continue;
    }
    maxLineWidth = Math.max(maxLineWidth, current);
    lines += 1;
    current = token.width;
    if (token.width > width + 0.5) horizontal = true;
    maxLineWidth = Math.max(maxLineWidth, current);
  }
  return { lines, horizontal, maxLineWidth };
}

function measureTextOverflow(style: any, width: number, height: number) {
  const content = textContentOf(style);
  const size = numberOrZero(style.size);
  if (!content.trim() || !(size > 0) || !(width > 0) || !(height > 0)) return null;
  const lineHeight = numberOrZero(style.lineHeight) > 0 ? numberOrZero(style.lineHeight) : size * 1.35;
  const letterSpacing = numberOrZero(style.letterSpacing);
  const bold = weightNumber(style.weight) >= 600;
  const nowrap = Boolean(style.nowrap);
  const paragraphs = content.split(/\r?\n/);
  let lines = 0;
  let horizontal = false;
  let maxWidth = 0;
  let longestWord = 0;
  if (nowrap) {
    lines = paragraphs.length;
    for (const paragraph of paragraphs) {
      let widthPx = 0;
      let wordPx = 0;
      for (const ch of paragraph) {
        widthPx += glyphWidth(ch, size, letterSpacing, bold);
        if (isCjk(ch) || ch === " ") {
          if (!isCjk(ch)) longestWord = Math.max(longestWord, wordPx);
          wordPx = 0;
        } else {
          wordPx += glyphWidth(ch, size, letterSpacing, bold);
        }
      }
      longestWord = Math.max(longestWord, wordPx);
      maxWidth = Math.max(maxWidth, widthPx);
    }
    horizontal = maxWidth > width + 0.5;
  } else {
    for (const paragraph of paragraphs) {
      const wrapped = wrapParagraph(paragraph, width, size, letterSpacing, bold);
      lines += wrapped.lines;
      horizontal = horizontal || wrapped.horizontal;
      maxWidth = Math.max(maxWidth, wrapped.maxLineWidth);
    }
  }
  const requiredHeight = lines * lineHeight;
  const vertical = requiredHeight > height + 1;
  if (!horizontal && !vertical) return null;
  return {
    contentLength: content.length,
    estimatedLines: lines,
    lineHeight: round(lineHeight),
    requiredHeight: round(requiredHeight),
    width: round(width),
    height: round(height),
    estimatedWidth: round(maxWidth),
    horizontalOverflow: horizontal,
    verticalOverflow: vertical,
    wrapMode: nowrap ? "nowrap" : "wrap",
    longestWord: round(longestWord)
  };
}

interface ColorUse {
  color: ParsedColor;
  count: number;
  locations: Location[];
}

function layerColors(layer: any): ParsedColor[] {
  if (!layer) return [];
  const found: ParsedColor[] = [];
  const add = (value: unknown) => {
    const parsed = parseColor(value);
    if (parsed && parsed.a > 0) found.push(parsed);
  };
  if (layer.kind === "text") add(layer.text && layer.text.color);
  add(layer.fill);
  if (Array.isArray(layer.fills)) {
    for (const fill of layer.fills) {
      if (fill && fill.solid !== undefined) add(fill.solid);
    }
  }
  if (layer.border && layer.border.color) add(layer.border.color);
  const unique: ParsedColor[] = [];
  const seen = new Set<string>();
  for (const color of found) {
    const key = color.hex + "|" + round(color.a, 3);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(color);
  }
  return unique;
}

function colorAlias(aliases: Record<string, string>, color: ParsedColor): string {
  const key = colorTokenKey({ hex: color.hex, alpha: round(color.a) });
  return aliases[key] || "";
}

function radiusAlias(aliases: Record<string, string>, radius: number): string {
  const key = radiusTokenKey({ value: round(radius) + "px" });
  return aliases[key] || "";
}

function typographyAlias(aliases: Record<string, string>, style: any): string {
  const size = numberOrZero(style && style.size);
  if (!(size > 0)) return "";
  const color = parseColor(style.color);
  const key = typographyTokenKey({
    family: text(style.family).trim(),
    size,
    weight: text(style.weight).trim() || "400",
    lineHeight: numberOrZero(style.lineHeight),
    letterSpacing: round(numberOrZero(style.letterSpacing)),
    color: color ? color.hex : ""
  });
  return aliases[key] || "";
}

interface RadiusUse {
  value: number;
  count: number;
  locations: Location[];
}

function buildIssues(design: any, options: QaCheckOptions, normalized: NormalizedQaOptions): DesignQaReport {
  const artboards = Array.isArray(design && design.artboards) ? design.artboards : [];
  const boardIndices: number[] = [];
  if (normalized.boardIndex !== null) {
    if (normalized.boardIndex >= artboards.length) throw Object.assign(new Error("画板不存在"), { status: 400, code: "bad_board" });
    boardIndices.push(normalized.boardIndex);
  } else {
    artboards.forEach((_board: unknown, index: number) => boardIndices.push(index));
  }
  const boardNames = artboards.map((board: any, index: number) => boardName(board, index));
  const aliases = options.aliases || {};
  const minTouchSize = normalized.minTouchSize;
  const drafts: IssueDraft[] = [];
  const boardLayerCounts = new Map<number, number>();

  interface TextOccurrence { location: Location; style: any; size: number; family: string; weight: string; }
  const textOccurrences: TextOccurrence[] = [];
  const colorUses = new Map<string, ColorUse & { locations: Location[] }>();
  const radiusUses = new Map<string, RadiusUse>();

  for (const boardIndex of boardIndices) {
    const board = artboards[boardIndex] || {};
    const layers = Array.isArray(board.layers) ? board.layers : [];
    boardLayerCounts.set(boardIndex, layers.length);
    const interactive = new Set<number>();

    layers.forEach((layer: any, layerIndex: number) => {
      if (!layer || layer.placeholder || layer.kind === "clip") return;
      const name = layerName(layer, layerIndex);
      if (layer.kind !== "text" && INTERACTIVE_NAME.test(name)) interactive.add(layerIndex);
    });

    layers.forEach((layer: any, layerIndex: number) => {
      if (!layer || layer.placeholder || layer.kind === "clip") return;
      const name = layerName(layer, layerIndex);
      const kind = text(layer.kind);
      const box = layerBox(layer);
      const loc = location(boardIndex, boardNames, layerIndex, layer);
      const style = textStyleOf(layer);

      /* contrast: WCAG AA for text layers over a resolvable solid background */
      if (kind === "text" && style && box && !layer.textSrc) {
        const content = textContentOf(style);
        if (content.trim()) {
          const foreground = firstRunColor(style);
          const background = foreground ? textBackground(board, layers, layerIndex, box) : null;
          if (foreground && background) {
            const opacityRaw = Number(layer.opacity == null ? 1 : layer.opacity);
            const opacity = Number.isFinite(opacityRaw) ? Math.max(0, Math.min(1, opacityRaw)) : 1;
            const effectiveFg = compositeColor(withAlpha(foreground, foreground.a * opacity), background);
            const ratio = contrastRatio(effectiveFg, background);
            const fontSize = numberOrZero(style.size);
            const large = isLargeText(fontSize, style.weight);
            const required = large ? CONTRAST_LARGE : CONTRAST_NORMAL;
            if (ratio < required) {
              const fgHex = foreground.hex;
              const bgHex = background.hex;
              drafts.push({
                category: "contrast",
                rule: large ? "contrast-large" : "contrast-normal",
                severity: "error",
                boardIndex,
                boardName: boardNames[boardIndex],
                layerIndex,
                layerName: name,
                layerKind: kind,
                box,
                message: "文字对比度 " + ratio.toFixed(2) + ":1，低于 WCAG AA 要求的 " + required + ":1（" +
                  (large ? "大字号文字" : "正文") + "，" + fgHex + " 在 " + bgHex + " 上）",
                suggestion: "调整文字或背景颜色到至少 " + required + ":1" +
                  (colorAlias(aliases, foreground) ? "，或改用已有 Token「" + colorAlias(aliases, foreground) + "」" : ""),
                metrics: {
                  ratio,
                  required,
                  foreground: fgHex,
                  background: bgHex,
                  fontSize,
                  fontWeight: text(style.weight),
                  largeText: large,
                  foregroundToken: colorAlias(aliases, foreground) || null,
                  backgroundToken: colorAlias(aliases, background) || null
                }
              });
            }
          }
        }
      }

      /* touch target size for layers that look interactive */
      if (kind !== "text" && interactive.has(layerIndex) && box) {
        let ancestor = layer.parent;
        let coveredByAncestor = false;
        const seen = new Set<number>();
        while (ancestor !== undefined && ancestor !== null) {
          const parentIndex = Number(ancestor);
          if (!Number.isInteger(parentIndex) || parentIndex < 0 || parentIndex >= layers.length || seen.has(parentIndex)) break;
          seen.add(parentIndex);
          if (interactive.has(parentIndex)) { coveredByAncestor = true; break; }
          ancestor = layers[parentIndex] && layers[parentIndex].parent;
        }
        if (!coveredByAncestor) {
          const tooSmallError = box.w < WCAG_MIN_TOUCH_SIZE || box.h < WCAG_MIN_TOUCH_SIZE;
          const tooSmallWarn = box.w < minTouchSize || box.h < minTouchSize;
          if (tooSmallError || tooSmallWarn) {
            const severity: QaSeverity = tooSmallError ? "error" : "warning";
            const limit = tooSmallError ? WCAG_MIN_TOUCH_SIZE : minTouchSize;
            drafts.push({
              category: "touch",
              rule: tooSmallError ? "touch-target-minimum" : "touch-target-recommended",
              severity,
              boardIndex,
              boardName: boardNames[boardIndex],
              layerIndex,
              layerName: name,
              layerKind: kind,
              box,
              message: "触控目标尺寸 " + round(box.w) + " × " + round(box.h) + " px，小于" +
                (tooSmallError ? " WCAG 2.2 AA 最低 " + WCAG_MIN_TOUCH_SIZE + " px" : "建议的 " + minTouchSize + " px"),
              suggestion: "把可点击区域增大到至少 " + limit + " × " + limit + " px；若视觉尺寸不变，可扩大透明点击热区",
              metrics: {
                width: box.w,
                height: box.h,
                minTouchSize,
                wcagMinTouchSize: WCAG_MIN_TOUCH_SIZE,
                threshold: limit
              }
            });
          }
        }
      }

      /* estimated text overflow */
      if (kind === "text" && style && box && !layer.textSrc && !style.clamp) {
        const overflow = measureTextOverflow(style, box.w, box.h);
        if (overflow) {
          const reasons: string[] = [];
          if (overflow.horizontalOverflow) {
            reasons.push("单行文字估算宽度约 " + overflow.estimatedWidth + " px，超过文本框宽度 " + overflow.width + " px");
          }
          if (overflow.verticalOverflow) {
            reasons.push("文本框高度 " + overflow.height + " px 不足以容纳估算的 " + overflow.estimatedLines +
              " 行文字（约需 " + overflow.requiredHeight + " px）");
          }
          drafts.push({
            category: "overflow",
            rule: overflow.horizontalOverflow && overflow.verticalOverflow ? "text-overflow" : (overflow.horizontalOverflow ? "text-overflow-horizontal" : "text-overflow-vertical"),
            severity: "warning",
            boardIndex,
            boardName: boardNames[boardIndex],
            layerIndex,
            layerName: name,
            layerKind: kind,
            box,
            message: "文字可能溢出或被截断：" + reasons.join("；"),
            suggestion: "增大文本框宽高、减少文案，或确认需要设置多行截断（clamp）；估算基于字号与行高，请结合真实字体复核",
            metrics: overflow
          });
        }
      }

      /* collect style/token consistency data */
      if (box) {
        const colors = layerColors(layer);
        if (colors.length) {
          for (const color of colors) {
            const key = color.hex + "|" + round(color.a, 3);
            const existing = colorUses.get(key) as (ColorUse & { locations: Location[] }) | undefined;
            if (existing) {
              existing.count += 1;
              if (existing.locations.length < 20) existing.locations.push(loc);
            } else {
              colorUses.set(key, { color, count: 1, locations: [loc] });
            }
          }
        }
        const radius = numberOrZero(layer.radius);
        if (radius > 0) {
          const key = String(round(radius));
          const existing = radiusUses.get(key);
          if (existing) {
            existing.count += 1;
            if (existing.locations.length < 20) existing.locations.push(loc);
          } else {
            radiusUses.set(key, { value: round(radius), count: 1, locations: [loc] });
          }
        }
        if (kind === "text" && style) {
          const size = numberOrZero(style.size);
          if (size > 0) {
            textOccurrences.push({
              location: loc,
              style,
              size: round(size),
              family: text(style.family).trim(),
              weight: normalizedWeight(style.weight)
            });
          }
        }
      }
    });
  }

  /* consistency: near-duplicate colours, font sizes and radii, preferring the more frequent value */
  const consistency: IssueDraft[] = [];
  const colorList = Array.from(colorUses.values()).sort((a, b) => b.count - a.count || a.color.hex.localeCompare(b.color.hex));
  const colorPairs: Array<{ first: ColorUse; second: ColorUse; distance: number }> = [];
  for (let i = 0; i < colorList.length; i += 1) {
    for (let j = i + 1; j < colorList.length; j += 1) {
      const a = colorList[i];
      const b = colorList[j];
      if (Math.abs(a.color.a - b.color.a) > 0.05) continue;
      const distance = Math.max(Math.abs(a.color.r - b.color.r), Math.abs(a.color.g - b.color.g), Math.abs(a.color.b - b.color.b));
      if (distance > 0 && distance <= 8) colorPairs.push({ first: a, second: b, distance });
    }
  }
  colorPairs.sort((a, b) => a.distance - b.distance || (b.first.count + b.second.count) - (a.first.count + a.second.count));
  const usedColors = new Set<string>();
  let colorIssues = 0;
  for (const pair of colorPairs) {
    if (colorIssues >= 8) break;
    const keyA = pair.first.color.hex + "|" + round(pair.first.color.a, 3);
    const keyB = pair.second.color.hex + "|" + round(pair.second.color.a, 3);
    if (usedColors.has(keyA) || usedColors.has(keyB)) continue;
    usedColors.add(keyA);
    usedColors.add(keyB);
    const preferred = pair.first.count > pair.second.count ? pair.first : (pair.second.count > pair.first.count ? pair.second : (pair.first.color.hex < pair.second.color.hex ? pair.first : pair.second));
    const other = preferred === pair.first ? pair.second : pair.first;
    const target = other.locations[0];
    if (!target) continue;
    const otherAlias = colorAlias(aliases, other.color);
    const preferredAlias = colorAlias(aliases, preferred.color);
    const targetName = preferredAlias ? "Token「" + preferredAlias + "」(" + preferred.color.hex + ")" : preferred.color.hex;
    const otherLabel = otherAlias ? "Token「" + otherAlias + "」(" + other.color.hex + ")" : other.color.hex;
    consistency.push({
      category: "consistency",
      rule: "color-near-duplicate",
      severity: "warning",
      boardIndex: target.boardIndex,
      boardName: target.boardName,
      layerIndex: target.layerIndex,
      layerName: layerName(target.layer, target.layerIndex),
      layerKind: text(target.layer.kind),
      box: target.box,
      message: "颜色 " + otherLabel + " 与 " + targetName + " 非常接近（RGB 最大差 " + pair.distance + "），可能是重复的颜色值",
      suggestion: "若非有意区分，建议合并为 " + targetName + "（" + (preferredAlias ? "复用已有 Token" : "同一个颜色 Token") + "）",
      metrics: {
        color: other.color.hex,
        alpha: round(other.color.a),
        similarTo: preferred.color.hex,
        distance: pair.distance,
        count: other.count,
        similarCount: preferred.count,
        tokenKey: colorTokenKey({ hex: other.color.hex, alpha: round(other.color.a) }),
        alias: otherAlias || null,
        similarTokenKey: colorTokenKey({ hex: preferred.color.hex, alpha: round(preferred.color.a) }),
        similarAlias: preferredAlias || null
      }
    });
    colorIssues += 1;
  }

  interface SizeUse { size: number; family: string; weight: string; count: number; locations: Location[]; style: any; }
  const sizeUses = new Map<string, SizeUse>();
  for (const row of textOccurrences) {
    const key = row.family + "|" + row.weight + "|" + row.size;
    const existing = sizeUses.get(key);
    if (existing) {
      existing.count += 1;
      if (existing.locations.length < 20) existing.locations.push(row.location);
    } else {
      sizeUses.set(key, { size: row.size, family: row.family, weight: row.weight, count: 1, locations: [row.location], style: row.style });
    }
  }
  const sizeList = Array.from(sizeUses.values());
  const sizePairs: Array<{ first: SizeUse; second: SizeUse; distance: number }> = [];
  for (let i = 0; i < sizeList.length; i += 1) {
    for (let j = i + 1; j < sizeList.length; j += 1) {
      const a = sizeList[i];
      const b = sizeList[j];
      if (a.family !== b.family || a.weight !== b.weight) continue;
      const distance = Math.abs(a.size - b.size);
      if (distance > 0 && distance <= 1) sizePairs.push({ first: a, second: b, distance });
    }
  }
  sizePairs.sort((a, b) => a.distance - b.distance || (b.first.count + b.second.count) - (a.first.count + a.second.count));
  const usedSizes = new Set<string>();
  let sizeIssues = 0;
  for (const pair of sizePairs) {
    if (sizeIssues >= 8) break;
    const keyA = pair.first.family + "|" + pair.first.weight + "|" + pair.first.size;
    const keyB = pair.second.family + "|" + pair.second.weight + "|" + pair.second.size;
    if (usedSizes.has(keyA) || usedSizes.has(keyB)) continue;
    usedSizes.add(keyA);
    usedSizes.add(keyB);
    const preferred = pair.first.count > pair.second.count ? pair.first : (pair.second.count > pair.first.count ? pair.second : (pair.first.size < pair.second.size ? pair.first : pair.second));
    const other = preferred === pair.first ? pair.second : pair.first;
    const target = other.locations[0];
    if (!target) continue;
    const preferredAlias = typographyAlias(aliases, preferred.style);
    consistency.push({
      category: "consistency",
      rule: "font-size-near-duplicate",
      severity: "warning",
      boardIndex: target.boardIndex,
      boardName: target.boardName,
      layerIndex: target.layerIndex,
      layerName: layerName(target.layer, target.layerIndex),
      layerKind: text(target.layer.kind),
      box: target.box,
      message: "字号 " + other.size + "px 与 " + preferred.size + "px 只差 " + pair.distance + "px，且字体与字重相同，可能是意外的字号差异",
      suggestion: "若非有意区分，建议统一为 " + preferred.size + "px" + (preferredAlias ? "（Token「" + preferredAlias + "」）" : ""),
      metrics: {
        size: other.size,
        similarSize: preferred.size,
        family: other.family,
        weight: other.weight,
        count: other.count,
        similarCount: preferred.count,
        alias: preferredAlias || null
      }
    });
    sizeIssues += 1;
  }

  const radiusList = Array.from(radiusUses.values()).sort((a, b) => b.count - a.count || a.value - b.value);
  const radiusPairs: Array<{ first: RadiusUse; second: RadiusUse; distance: number }> = [];
  for (let i = 0; i < radiusList.length; i += 1) {
    for (let j = i + 1; j < radiusList.length; j += 1) {
      const a = radiusList[i];
      const b = radiusList[j];
      const distance = Math.abs(a.value - b.value);
      if (distance > 0 && distance <= 1) radiusPairs.push({ first: a, second: b, distance });
    }
  }
  radiusPairs.sort((a, b) => a.distance - b.distance || (b.first.count + b.second.count) - (a.first.count + a.second.count));
  const usedRadii = new Set<number>();
  let radiusIssues = 0;
  for (const pair of radiusPairs) {
    if (radiusIssues >= 8) break;
    if (usedRadii.has(pair.first.value) || usedRadii.has(pair.second.value)) continue;
    usedRadii.add(pair.first.value);
    usedRadii.add(pair.second.value);
    const preferred = pair.first.count > pair.second.count ? pair.first : (pair.second.count > pair.first.count ? pair.second : (pair.first.value < pair.second.value ? pair.first : pair.second));
    const other = preferred === pair.first ? pair.second : pair.first;
    const target = other.locations[0];
    if (!target) continue;
    const preferredAlias = radiusAlias(aliases, preferred.value);
    consistency.push({
      category: "consistency",
      rule: "radius-near-duplicate",
      severity: "warning",
      boardIndex: target.boardIndex,
      boardName: target.boardName,
      layerIndex: target.layerIndex,
      layerName: layerName(target.layer, target.layerIndex),
      layerKind: text(target.layer.kind),
      box: target.box,
      message: "圆角 " + other.value + "px 与 " + preferred.value + "px 只差 " + pair.distance + "px，可能是意外的圆角差异",
      suggestion: "若非有意区分，建议统一为 " + preferred.value + "px" + (preferredAlias ? "（Token「" + preferredAlias + "」）" : ""),
      metrics: {
        radius: other.value,
        similarRadius: preferred.value,
        count: other.count,
        similarCount: preferred.count,
        alias: preferredAlias || null,
        tokenKey: radiusTokenKey({ value: other.value + "px" }),
        similarTokenKey: radiusTokenKey({ value: preferred.value + "px" })
      }
    });
    radiusIssues += 1;
  }
  drafts.push(...consistency);

  const filtered = drafts.filter((issue) => {
    if (normalized.categories.length && normalized.categories.indexOf(issue.category) < 0) return false;
    if (normalized.severities.length && normalized.severities.indexOf(issue.severity) < 0) return false;
    return true;
  });
  const categoryOrder = new Map<QaCategory, number>(QA_CATEGORIES.map((category, index) => [category, index]));
  filtered.sort((a, b) => {
    if (a.boardIndex !== b.boardIndex) return a.boardIndex - b.boardIndex;
    const layerA = a.layerIndex === null ? Number.MAX_SAFE_INTEGER : a.layerIndex;
    const layerB = b.layerIndex === null ? Number.MAX_SAFE_INTEGER : b.layerIndex;
    if (layerA !== layerB) return layerA - layerB;
    const categoryA = categoryOrder.get(a.category) || 0;
    const categoryB = categoryOrder.get(b.category) || 0;
    if (categoryA !== categoryB) return categoryA - categoryB;
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return a.rule.localeCompare(b.rule);
  });

  const categories: DesignQaReport["categories"] = {
    contrast: { errors: 0, warnings: 0, total: 0 },
    touch: { errors: 0, warnings: 0, total: 0 },
    overflow: { errors: 0, warnings: 0, total: 0 },
    consistency: { errors: 0, warnings: 0, total: 0 }
  };
  let errors = 0;
  let warnings = 0;
  const issues: QaIssue[] = filtered.map((issue, index) => {
    categories[issue.category][issue.severity === "error" ? "errors" : "warnings"] += 1;
    if (issue.severity === "error") errors += 1;
    else warnings += 1;
    return Object.assign({ id: "qa_" + String(index + 1).padStart(3, "0") }, issue);
  });
  for (const category of QA_CATEGORIES) categories[category].total = categories[category].errors + categories[category].warnings;

  const boards: QaBoardSummary[] = boardIndices.map((boardIndex) => {
    const boardIssues = issues
      .filter((issue) => issue.boardIndex === boardIndex)
      .sort((a, b) => {
        const layerA = a.layerIndex === null ? Number.MAX_SAFE_INTEGER : a.layerIndex;
        const layerB = b.layerIndex === null ? Number.MAX_SAFE_INTEGER : b.layerIndex;
        return layerA - layerB || (categoryOrder.get(a.category) || 0) - (categoryOrder.get(b.category) || 0);
      });
    return {
      index: boardIndex,
      name: boardNames[boardIndex],
      layers: boardLayerCounts.get(boardIndex) || 0,
      errors: boardIssues.filter((issue) => issue.severity === "error").length,
      warnings: boardIssues.filter((issue) => issue.severity === "warning").length,
      issues: boardIssues
    };
  });

  const totalLayers = boardIndices.reduce((sum, index) => sum + (boardLayerCounts.get(index) || 0), 0);
  const totalCategories: Record<QaCategory, number> = { contrast: 0, touch: 0, overflow: 0, consistency: 0 };
  for (const category of QA_CATEGORIES) totalCategories[category] = categories[category].total;

  return {
    ok: errors === 0,
    design: {
      id: options.designId || text(design && design.id),
      name: options.designName || text(design && design.name) || "设计稿",
      format: options.designFormat || text(design && design.format)
    },
    generatedAt: options.generatedAt || new Date().toISOString(),
    standard: {
      wcag: "AA",
      contrastNormal: CONTRAST_NORMAL,
      contrastLarge: CONTRAST_LARGE,
      largeText: "24px regular or 18.66px bold and larger",
      minTouchSize,
      wcagMinTouchSize: WCAG_MIN_TOUCH_SIZE,
      textOverflow: "estimated"
    },
    filters: {
      boardIndex: normalized.boardIndex,
      categories: normalized.categories,
      severities: normalized.severities
    },
    totals: {
      boards: boardIndices.length,
      layers: totalLayers,
      issues: issues.length,
      errors,
      warnings,
      categories: totalCategories
    },
    categories,
    issues,
    boards
  };
}

export function checkDesignQA(design: any, options: QaCheckOptions = {}): DesignQaReport {
  const normalized: NormalizedQaOptions = {
    boardIndex: options.boardIndex === undefined ? null : options.boardIndex,
    categories: options.categories || [],
    severities: options.severities || [],
    minTouchSize: options.minTouchSize === undefined ? DEFAULT_MIN_TOUCH_SIZE : options.minTouchSize
  };
  if (normalized.boardIndex !== null) {
    const artboards = Array.isArray(design && design.artboards) ? design.artboards : [];
    if (!Number.isInteger(normalized.boardIndex) || normalized.boardIndex < 0 || normalized.boardIndex >= artboards.length) {
      throw Object.assign(new Error("画板不存在"), { status: 400, code: "bad_board" });
    }
  }
  return buildIssues(design, options, normalized);
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(raw) || raw !== raw.trim()) return '"' + raw.replace(/"/g, '""') + '"';
  return raw;
}

export function qaMarkdown(report: DesignQaReport): string {
  const lines: string[] = [];
  lines.push("# 设计 QA · " + report.design.name);
  lines.push("");
  lines.push("状态：" + (report.ok ? "通过（没有错误）" : "发现 " + report.totals.errors + " 处必须处理"));
  lines.push("汇总：错误 " + report.totals.errors + " · 提醒 " + report.totals.warnings + " · 总计 " + report.totals.issues);
  lines.push("范围：" + report.totals.boards + " 张画板 · " + report.totals.layers + " 个图层" +
    (report.filters.categories.length ? " · 类别 " + report.filters.categories.join(",") : "") +
    (report.filters.severities.length ? " · 级别 " + report.filters.severities.join(",") : ""));
  lines.push("标准：WCAG " + report.standard.wcag + " 对比度；触控目标建议 ≥" + report.standard.minTouchSize + "px（低于 " +
    report.standard.wcagMinTouchSize + "px 记为错误）；文字溢出为估算提醒");
  lines.push("");
  lines.push("| 类别 | 错误 | 提醒 | 合计 |");
  lines.push("| --- | --- | --- | --- |");
  for (const category of QA_CATEGORIES) {
    const row = report.categories[category];
    lines.push("| " + CATEGORY_LABELS[category] + " | " + row.errors + " | " + row.warnings + " | " + row.total + " |");
  }
  for (const board of report.boards) {
    if (!board.issues.length) continue;
    lines.push("", "## " + board.name + "（" + board.index + "）");
    for (const issue of board.issues) {
      const who = issue.layerName || "整体";
      const where = issue.box ? " [x=" + issue.box.x + ", y=" + issue.box.y + ", " + issue.box.w + "×" + issue.box.h + "]" : "";
      lines.push("- [" + SEVERITY_LABELS[issue.severity] + "][" + CATEGORY_LABELS[issue.category] + "] " + who + where + "：" + issue.message);
      if (issue.suggestion) lines.push("  - 建议：" + issue.suggestion);
    }
  }
  if (!report.issues.length) {
    lines.push("", "没有发现对比度、触控尺寸、文字溢出或样式一致性问题。");
  }
  lines.push("");
  return lines.join("\n");
}

export function qaCsv(report: DesignQaReport): string {
  const header = ["id", "category", "rule", "severity", "boardIndex", "boardName", "layerIndex", "layerName", "layerKind", "x", "y", "w", "h", "message", "suggestion"];
  const lines = [header.join(",")];
  for (const issue of report.issues) {
    lines.push([
      issue.id,
      issue.category,
      issue.rule,
      issue.severity,
      issue.boardIndex,
      issue.boardName,
      issue.layerIndex === null ? "" : issue.layerIndex,
      issue.layerName,
      issue.layerKind,
      issue.box ? issue.box.x : "",
      issue.box ? issue.box.y : "",
      issue.box ? issue.box.w : "",
      issue.box ? issue.box.h : "",
      issue.message,
      issue.suggestion
    ].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

export interface QaExport {
  format: QaFormat;
  fileName: string;
  mime: string;
  content: string;
  generatedAt: string;
  totals: DesignQaReport["totals"];
}

export function formatDesignQA(report: DesignQaReport, rawFormat: unknown): QaResult<QaExport> {
  const format = String(rawFormat == null || rawFormat === "" ? "json" : rawFormat).toLowerCase() as QaFormat;
  if (QA_FORMATS.indexOf(format) < 0) {
    return refused(400, "bad_format", "format 只能是 json、markdown 或 csv");
  }
  const mime = format === "markdown" ? "text/markdown" : format === "csv" ? "text/csv" : "application/json";
  const extension = format === "markdown" ? "md" : format;
  const content = format === "markdown" ? qaMarkdown(report) : format === "csv" ? qaCsv(report) : JSON.stringify(report, null, 2) + "\n";
  return {
    ok: true,
    value: {
      format,
      fileName: "lantu-design-qa." + extension,
      mime,
      content,
      generatedAt: report.generatedAt,
      totals: report.totals
    }
  };
}

export function createDesignQaService(deps: {
  designs: Pick<ReturnType<typeof designsRepo>, "load" | "meta">;
  tokenAliases: Pick<TokenAliasesRepo, "mapForProject">;
}) {
  async function run(project: ProjectRow, rawDesignId: string, rawOptions: {
    boardIndex?: unknown;
    category?: unknown;
    severity?: unknown;
    minTouchSize?: unknown;
  } = {}): Promise<QaResult<DesignQaReport>> {
    const normalized = normalizeQaOptions(rawOptions);
    if (!normalized.ok) return normalized;
    const designId = decodeURIComponent(rawDesignId);
    const meta = await deps.designs.meta(project.id, designId);
    if (!meta) return refused(404, "not_found", "设计稿不存在");
    const design = await deps.designs.load(project.id, designId) as any;
    if (!design) return refused(404, "not_found", "设计稿不存在");
    const artboards = Array.isArray(design.artboards) ? design.artboards : [];
    if (normalized.value.boardIndex !== null && normalized.value.boardIndex >= artboards.length) {
      return refused(400, "bad_board", "画板不存在");
    }
    let aliases: Record<string, string> = {};
    try {
      aliases = await deps.tokenAliases.mapForProject(project.id);
    } catch (error) {
      aliases = {};
    }
    const report = checkDesignQA(design, {
      boardIndex: normalized.value.boardIndex,
      categories: normalized.value.categories,
      severities: normalized.value.severities,
      minTouchSize: normalized.value.minTouchSize,
      aliases,
      generatedAt: new Date().toISOString(),
      designId,
      designName: meta.name || design.name || designId,
      designFormat: meta.format || design.format || ""
    });
    return { ok: true, value: report };
  }

  return { run, format: formatDesignQA };
}

export type DesignQaService = ReturnType<typeof createDesignQaService>;
