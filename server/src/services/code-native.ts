/* Native code for one artboard: UIKit in Objective-C and in Swift, Android XML,
   Jetpack Compose and Flutter, written from the layout tree the web targets are
   written from (code-layout). Compose and Flutter lay rows, columns and grids
   out with their own stacks and place everything else by coordinates; UIKit and
   Android XML place every element by its frame. Sizes are the board's own pixels,
   read as pt, dp and logical pixels: a design is drawn at 1x. What a platform
   cannot take from the design's data (a gradient, a shadow, vector artwork) is
   counted and said, not guessed. */

import { CodeNode } from "./code-layout";

export type NativeLang = "objc" | "swift" | "android" | "compose" | "flutter";

export interface NativeMark {
  /* index in board.layers, and the lines the layer itself is written on: from 1, inclusive */
  layer: number;
  from: number;
  to: number;
}

/* a file the code needs beside it, such as an Android drawable */
export interface NativeFile {
  path: string;
  text: string;
}

export interface NativeDraft {
  lang: NativeLang;
  /* the main file of the language */
  fileName: string;
  code: string;
  lines: number;
  marks: NativeMark[];
  files: NativeFile[];
  /* what was left out, each said once with its count */
  notes: string[];
  /* what the project has to provide: where the pictures go, which library reads them */
  hints: string[];
}

export interface NativeContext {
  /* names a picture: a data address becomes a file, a remote address stays */
  source: (src: string, name: string) => string;
  board: any;
  component: string;
  /* rows and columns were recognised; otherwise everything keeps its coordinates */
  auto: boolean;
}

interface Rgba { r: number; g: number; b: number; a: number; }
interface Border { width: number; colour: Rgba; }
interface Picture { src: string; fit: string; }
interface TextInfo {
  words: string;
  size: number;
  weight: number;
  leading: number;
  spacing: number;
  align: string;
  /* "", "center" or "bottom": where the words sit in a box taller than they are */
  vertical: string;
  colour: Rgba | null;
  lines: number;
  clamp: number;
  /* the lines the box has room for; 0 when the words are free to take their own */
  cut: number;
  /* a text box the design did not fix sizes itself around its one line */
  hug: boolean;
}
interface Look {
  name: string;
  text: TextInfo | null;
  colour: Rgba | null;
  radius: number;
  border: Border | null;
  /* a picture the element shows */
  picture: Picture | null;
  /* a picture other elements sit on: their background */
  background: Picture | null;
  opacity: number;
  rotate: number;
  clip: boolean;
  notes: string[];
}
type Align = "start" | "center" | "end";
interface Cell { node: CodeNode; main: number; cross: number; align: Align; }
interface Strip { cells: Cell[]; width: number; height: number; }
interface Flow {
  vertical: boolean;
  grid: boolean;
  /* between two items; for a grid the space between two rows */
  gap: number;
  colGap: number;
  justify: "start" | "center" | "between";
  align: Align;
  /* top, right, bottom, left */
  padding: [number, number, number, number];
  strips: Strip[];
  tracks: number[];
}
/* a part of a file with brace bodies (Compose, Android XML) that belongs to one
   element: its own lines, what lies inside it, and how it closes */
interface Block { layer: number; own: string[]; kids: Block[]; tail: string[]; pad: number; }
/* one call of a Dart file: its comment, its own lines, and the one child or the
   list of children written inside it */
interface Dart { layer: number; note: string[]; head: string[]; kids: Dart[]; list: boolean; }
/* how Android XML places an element: the space before it and its gravity */
interface Placement { margins: [number, number]; gravity: string; fill: boolean; }

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const INDENT: Record<NativeLang, string> = { objc: "    ", swift: "    ", android: "    ", compose: "    ", flutter: "  " };
const NOTE: Record<string, string> = {
  gradient: "渐变", shadow: "阴影", vector: "矢量图形", svg: "SVG 矢量图", mask: "遮罩", corners: "多个圆角",
  dash: "非实线描边", sides: "单边描边", rich: "富文本样式", effect: "混合或模糊", clip: "圆角裁切",
  family: "设计稿指定的字体", network: "网络图片"
};
/* what the code names but a library or a conversion has to provide */
const BY_HAND: Record<string, string> = {
  network: "网络图片需要图片加载库", svg: "SVG 矢量图需要转换成平台格式"
};
const SWIFT_WORDS = new Set(["as", "break", "case", "catch", "class", "continue", "default", "defer", "do", "else", "enum", "extension", "false", "fileprivate", "for", "func", "guard", "if", "import", "in", "init", "inout", "internal", "is", "let", "nil", "open", "operator", "private", "protocol", "public", "repeat", "rethrows", "return", "self", "static", "struct", "subscript", "super", "switch", "throw", "throws", "true", "try", "typealias", "var", "where", "while"]);

/* ------------------------------ values ------------------------------ */

function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function rgba(color: any): Rgba | null {
  if (!color || !color.hex) return null;
  const hex = String(color.hex).replace("#", "");
  if (hex.length !== 6 && hex.length !== 3) return null;
  const full = hex.length === 3 ? hex.split("").map((ch) => ch + ch).join("") : hex;
  const alpha = color.alpha == null ? 1 : Number(color.alpha);
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0,
    a: isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1
  };
}

/* 0xAARRGGBB, as Compose and Flutter write a colour */
function argb(colour: Rgba): string {
  const alpha = colour.a < 1 ? Math.round(colour.a * 255).toString(16).padStart(2, "0").toUpperCase() : "FF";
  return "0x" + alpha + hexOf(colour);
}

/* #RRGGBB or #AARRGGBB, as Android writes one */
function androidColour(colour: Rgba): string {
  return "#" + (colour.a < 1 ? Math.round(colour.a * 255).toString(16).padStart(2, "0").toUpperCase() : "") + hexOf(colour);
}

function hexOf(colour: Rgba): string {
  return [colour.r, colour.g, colour.b].map((value) => value.toString(16).padStart(2, "0").toUpperCase()).join("");
}

/* a double-quoted string literal for Swift, Objective-C, Kotlin and Dart */
function quote(text: string, dollar: boolean): string {
  const literal = JSON.stringify(String(text == null ? "" : text));
  return dollar ? literal.replace(/\$/g, "\\$") : literal;
}

function xmlValue(text: string): string {
  return String(text == null ? "" : text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "&#10;");
}

/* a name inside a comment */
function safe(text: string): string {
  return String(text == null ? "" : text).replace(/\*\/|-->|\r?\n/g, " ").trim();
}

function snake(name: string): string {
  return String(name || "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
}

function resourceName(className: string, suffix: string): string {
  let name = snake(className).replace(/[^a-z0-9_]/g, "_");
  if (!/^[a-z]/.test(name)) name = "res_" + name;
  return name + suffix;
}

/* the base name of a picture file: what a bundle knows an image by */
function pictureName(path: string): string {
  return path.replace(/^.*\//, "").replace(/\.[^.]*$/, "");
}

function drawableName(path: string): string {
  return resourceName(pictureName(path), "");
}

/* a local variable's name, from the element's class */
function identifier(className: string, objc: boolean, taken: Set<string>): string {
  const parts = String(className || "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  let name = parts.map((part, index) => (index ? part.charAt(0).toUpperCase() + part.slice(1) : part)).join("");
  if (!/^[A-Za-z_]/.test(name)) name = "view" + name;
  if (!objc && SWIFT_WORDS.has(name)) name += "View";
  let free = name;
  for (let n = 2; taken.has(free); n += 1) free = name + n;
  taken.add(free);
  return free;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}

function fitOf(layer: any): string {
  return layer.fit === "fill" ? "fill" : layer.fit === "contain" ? "contain" : "cover";
}

function solidOf(source: any): any {
  if (!source || !source.hex) return null;
  return source.alpha == null || Number(source.alpha) > 0 ? source : null;
}

/* the base colour of a box: the first solid of its stacked fills, or its fill */
function fillOf(paint: any): any {
  if (Array.isArray(paint.fills) && paint.fills.length) {
    const first = (paint.fills as any[]).find((fill) => fill && fill.solid && fill.solid.hex);
    return first ? solidOf(first.solid) : null;
  }
  return solidOf(paint.fill);
}

/* the corner radius a platform can draw: one value for every corner */
function cornerValue(layer: any, box: { w: number; h: number }): { value: number; many: boolean } {
  const source = layer.clipBox && layer.clipBox.radius != null ? layer.clipBox : layer;
  const radius = source ? source.radius : null;
  if (typeof radius === "number") return { value: Math.max(0, radius), many: false };
  if (!radius) return { value: 0, many: false };
  const parts = String(radius).trim().split(/\s+/);
  if (parts.length === 1 || (parts.length === 4 && parts.every((part) => part === parts[0]))) {
    const number = parseFloat(parts[0]);
    const value = parts[0].slice(-1) === "%" ? (number / 100) * Math.min(box.w, box.h) : number;
    return { value: value > 0 ? value : 0, many: false };
  }
  return { value: 0, many: true };
}

/* how wide words are, counted from their characters, as design-code counts them */
function textWidth(words: string, size: number): number {
  let ems = 0;
  for (const ch of words) {
    const code = ch.charCodeAt(0);
    if (code > 0x2e7f && !(code >= 0xff61 && code <= 0xff9f)) ems += 1;
    else if (ch === " ") ems += 0.3;
    else ems += /[A-Z0-9]/.test(ch) ? 0.62 : 0.55;
  }
  return ems * size;
}

function angle(degrees: number): string {
  return (degrees * Math.PI / 180).toFixed(4);
}

function groundColour(ctx: NativeContext): Rgba | null {
  const ground = ctx.board && ctx.board.background;
  return typeof ground === "string" && /^#[0-9a-f]{3,6}$/i.test(ground) ? rgba({ hex: ground, alpha: 1 }) : null;
}

function use(out: Out, ...flags: string[]): void {
  for (const flag of flags) out.uses.add(flag);
}

/* ------------------------------ the tree ------------------------------ */

/* the children on show: a list repeats every item, not only the one kept as its template */
function childrenOf(node: CodeNode): CodeNode[] {
  return node.list ? node.list.items : node.children;
}

/* How the children of a row, a column or a grid are placed. The container gives
   the gap between two items; each cell says what is left beyond it: the space
   before the item on the main axis, its offset on the cross axis, and where it
   sits there. */
function flowOf(node: CodeNode): Flow | null {
  if (node.layout !== "row" && node.layout !== "column" && node.layout !== "grid") return null;
  const items = childrenOf(node).filter((kid) => !kid.absolute);
  if (!items.length) return null;
  const grid = node.layout === "grid";
  const vertical = node.layout === "column" || grid;
  const alignOf = (value: string): Align => (value === "center" ? "center" : value === "flex-end" ? "end" : "start");
  const groups = grid ? chunk(items, Math.max(1, node.columns)) : [items];
  const tracks: number[] = [];
  groups.forEach((group) => group.forEach((kid, index) => {
    tracks[index] = Math.max(tracks[index] || 0, node.tracks[index] || 0, kid.box.w);
  }));
  const strips: Strip[] = groups.map((group) => {
    const cells: Cell[] = group.map((kid) => {
      const own = alignOf(kid.alignSelf);
      return {
        node: kid,
        main: vertical ? kid.margin[0] : kid.margin[1],
        cross: own === "start" ? (vertical ? kid.margin[1] : kid.margin[0]) : 0,
        align: own !== "start" ? own : alignOf(node.align)
      };
    });
    return {
      cells,
      height: cells.reduce((most, cell) => Math.max(most, (vertical ? cell.main : cell.cross) + cell.node.box.h), 0),
      width: tracks.slice(0, group.length).reduce((sum, track) => sum + track, 0) + node.colGap * Math.max(0, group.length - 1)
    };
  });
  return {
    vertical, grid, gap: node.gap, colGap: node.colGap,
    justify: node.justify === "space-between" ? "between" : node.justify === "center" ? "center" : "start",
    align: alignOf(node.align), padding: node.padding.slice() as [number, number, number, number], strips, tracks
  };
}

interface Paint { colour: Rgba | null; radius: number; border: Border | null; picture: Picture | null; }

/* the colour, corners, stroke and picture of one layer's paint */
function paintOf(layer: any, raster: any, box: { w: number; h: number }, say: (kind: string) => void): Paint {
  const paint: Paint = { colour: null, radius: 0, border: null, picture: null };
  const fill = fillOf(layer);
  if (fill) paint.colour = rgba(fill);
  const corners = cornerValue(layer, box);
  if (corners.value) paint.radius = corners.value;
  else if (raster && raster.kind === "ellipse") paint.radius = Math.min(box.w, box.h) / 2;
  else if (corners.many) say("corners");
  const stroke: any = layer.border;
  if (stroke && Number(stroke.width) > 0) {
    const outline = raster && raster.kind === "outline" ? raster.colour : null;
    const sides = stroke.sides ? [stroke.sides.top, stroke.sides.right, stroke.sides.bottom, stroke.sides.left].map(Number) : null;
    if (stroke.style && stroke.style !== "solid") say("dash");
    else if (sides && sides.some((side) => Math.abs(side - sides[0]) > 0.5)) say("sides");
    else paint.border = { width: Number(sides ? Math.max.apply(null, sides) : stroke.width), colour: rgba(outline || stroke.color) || BLACK };
  }
  if (layer.gradient || (Array.isArray(layer.fills) && (layer.fills as any[]).some((item) => item && item.gradient))) say("gradient");
  if (layer.shadow) say("shadow");
  if (layer.maskSrc) say("mask");
  if (layer.blend || layer.filter || layer.backdrop) say("effect");
  /* the picture a design tool left for a shape is the shape itself, stroke and all */
  const artwork = Boolean(layer.src && (!raster || raster.kind === "picture" || raster.kind === "unknown"));
  if (artwork) paint.picture = { src: String(layer.src), fit: raster ? "fill" : fitOf(layer) };
  else if (Array.isArray(layer.fills)) {
    const image = (layer.fills as any[]).filter((item) => item && item.image && item.image.src).pop();
    if (image) paint.picture = { src: String(image.image.src), fit: image.image.fit || "cover" };
  }
  /* the pixels of a picture know the colour under it, and how solid it is */
  if (raster && raster.colour && raster.kind !== "outline") paint.colour = rgba(raster.colour);
  if (raster && raster.kind === "outline") paint.colour = null;
  return paint;
}

/* what an element shows, and what of it could not be carried over */
function analyse(node: CodeNode, out: Out): Look {
  const layer: any = node.layer || {};
  const notes: string[] = [];
  const say = (kind: string): void => {
    if (notes.indexOf(kind) < 0) notes.push(kind);
    out.note(kind);
  };
  const look: Look = {
    name: node.layer ? String(node.name || "") : "", text: null, colour: null, radius: 0, border: null, picture: null, background: null,
    opacity: layer.opacity == null ? 1 : Number(layer.opacity), rotate: node.rotate || 0, clip: Boolean(node.clip), notes
  };
  if (node.layer && node.kind === "text") look.text = textInfo(layer, node, say);
  const artwork = Boolean(node.layer && (node.kind === "image" || node.kind === "vector") && layer.svg);
  if (artwork) say("vector");
  const own = node.layer && !look.text && !artwork ? paintOf(node.layer, node.raster, node.box, say) : null;
  /* a container wears the paint of the layer that became its background where it has none of its own */
  const base = node.backLayer ? paintOf(node.backLayer, node.backRaster, node.box, say) : null;
  const pick = (mine: any, theirs: any, fallback: any): any => (mine != null && mine !== false && mine !== 0 ? mine : theirs != null ? theirs : fallback);
  const merged: Paint = own || base ? {
    colour: pick(own && own.colour, base && base.colour, null),
    radius: pick(own && own.radius, base && base.radius, 0),
    border: pick(own && own.border, base && base.border, null),
    picture: pick(own && own.picture, base && base.picture, null)
  } : { colour: null, radius: 0, border: null, picture: null };
  look.colour = merged.colour;
  look.radius = merged.radius;
  look.border = merged.border;
  /* a picture nothing sits on is the element; one with elements on it is their background */
  if (merged.picture) {
    if (childrenOf(node).length) look.background = merged.picture;
    else look.picture = merged.picture;
  }
  return look;
}

function textInfo(layer: any, node: CodeNode, say: (kind: string) => void): TextInfo | null {
  const info = layer.text;
  if (!info) return null;
  const runs: any[] = Array.isArray(info.runs) && info.runs.length ? info.runs : [];
  let words = info.content != null && String(info.content).trim() ? String(info.content) : "";
  if (!words && runs.length) words = runs.map((run) => String((run && run.t) || "")).join("");
  if (!words) return null;
  const first: any = runs[0] || {};
  const style = (run: any): string => [run && run.size, run && run.weight, run && run.color && run.color.hex].join("|");
  if (runs.some((run) => style(run) !== style(first))) say("rich");
  const size = Number(first.size != null ? first.size : info.size) || 12;
  const family = String(first.family != null ? first.family : info.family || "").replace(/^["']+|["']+$/g, "");
  if (family && !/^(pingfang|苹方|helvetica|sf|system|arial|roboto|sans|segoe)/i.test(family)) say("family");
  const leading = Number(info.lineHeight) || size;
  const clamp = Number(info.clamp) || 0;
  const nowrap = Boolean(info.nowrap);
  const fixed = Boolean(layer.fixed);
  const widths = words.split("\n").map((line) => textWidth(line, size));
  const lines = widths.length;
  /* the lines the words take once the long ones wrap */
  const shown = widths.reduce((sum, width) => sum + Math.max(1, Math.ceil(width / Math.max(1, node.box.w) - 0.02)), 0);
  return {
    words, size, weight: Number(first.weight != null ? first.weight : info.weight) || 400, leading,
    spacing: Number(first.letterSpacing != null ? first.letterSpacing : info.letterSpacing) || 0,
    align: info.align === "center" || info.align === "right" ? info.align : "left",
    vertical: !fixed ? "" : info.alignV === "center" || info.alignV === "middle" ? "center" : info.alignV === "bottom" ? "bottom" : "",
    colour: rgba(first.color || info.color), lines, clamp,
    /* words that run past their box by a line or more are cut where the box ends */
    cut: fixed && !nowrap && !clamp && shown * leading > node.box.h + leading * 0.9 ? Math.max(1, Math.floor(node.box.h / leading)) : 0,
    hug: !fixed && !nowrap && lines === 1 && node.box.h < leading * 1.6
  };
}

/* the lines a text may take: cut where the design cut it, a line kept one, otherwise free */
function maxLines(text: TextInfo): number {
  if (text.clamp) return text.clamp;
  if (text.cut) return text.cut;
  return text.lines === 1 ? 1 : 0;
}

/* whether a text keeps the height of its box: words cut short, or a box taller than its lines */
function tallText(text: TextInfo, box: { h: number }): boolean {
  return Boolean(text.cut || Math.abs(text.lines * text.leading - box.h) > 1.5);
}

/* ------------------------------ writing ------------------------------ */

class Out {
  lines: string[] = [];
  marks: NativeMark[] = [];
  counts = new Map<string, number>();
  /* what the code names that lives in a picture file of the package */
  assets = false;
  /* the imports and the libraries a file needs */
  uses = new Set<string>();
  /* the variable names handed out to a UIKit file */
  names = new Set<string>();
  constructor(public unit: string) {}
  note(kind: string): void {
    this.counts.set(kind, (this.counts.get(kind) || 0) + 1);
  }
}

/* a Kotlin call with a brace body, or an XML element: the content sits one level in */
function braced(layer: number, own: string[], kids: Block[], tail: string[]): Block {
  return { layer, own, kids, tail, pad: 0 };
}

function render(item: Block, depth: number, out: Out): void {
  const pad = out.unit.repeat(depth);
  const from = out.lines.length + 1;
  for (const line of item.own) out.lines.push(pad + line);
  const to = out.lines.length;
  if (item.layer >= 0 && to >= from) out.marks.push({ layer: item.layer, from, to });
  for (const kid of item.kids) render(kid, depth + 1 + item.pad, out);
  for (const line of item.tail) out.lines.push(pad + line);
}

/* one call of a Dart file, written the way Dart is laid out: the one child
   starts on the line that names it */
function writeDart(node: Dart, level: number, prefix: string, out: Out, top: boolean): void {
  const pad = "  ".repeat(level);
  const from = out.lines.length + 1;
  for (const line of node.note) out.lines.push(pad + line);
  out.lines.push(pad + prefix + node.head[0]);
  for (let at = 1; at < node.head.length; at += 1) out.lines.push(pad + node.head[at]);
  if (node.layer >= 0) out.marks.push({ layer: node.layer, from, to: out.lines.length });
  if (node.list) {
    out.lines.push(pad + "  children: [");
    for (const kid of node.kids) writeDart(kid, level + 2, "", out, false);
    out.lines.push(pad + "  ],");
  } else if (node.kids.length === 1) {
    writeDart(node.kids[0], level + 1, "child: ", out, false);
  }
  out.lines.push(pad + ")" + (top ? "" : ","));
}

/* joins the ranges of one layer that are next to each other in the file */
function mergeMarks(marks: NativeMark[]): NativeMark[] {
  const out: NativeMark[] = [];
  for (const mark of marks.slice().sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out[out.length - 1];
    if (last && last.layer === mark.layer && mark.from <= last.to + 1) last.to = Math.max(last.to, mark.to);
    else out.push({ layer: mark.layer, from: mark.from, to: mark.to });
  }
  return out;
}

/* the element's name, and what of it was not carried over */
function comment(node: CodeNode, look: Look, prefix: string, suffix: string): string[] {
  if (!node.layer) return [];
  const lines = [prefix + safe(String(node.name || "")) + suffix];
  const notes = look.notes.filter((kind) => !BY_HAND[kind]).map((kind) => NOTE[kind] + "没有输出");
  if (notes.length) lines.push(prefix + notes.join("，") + suffix);
  return lines;
}

function notesOf(counts: Map<string, number>): string[] {
  const out: string[] = [];
  for (const [kind, count] of counts) {
    const byHand = BY_HAND[kind];
    out.push((byHand || NOTE[kind] + "没有输出") + "（" + count + (byHand ? " 张" : " 处") + "）");
  }
  return out;
}

/* how a picture is named: a file of the package, or its remote address */
function pictureSource(src: string, name: string, ctx: NativeContext, out: Out): { src: string; remote: boolean } {
  const file = src ? ctx.source(src, name) : "";
  const remote = /^(https?:)?\/\//i.test(file);
  if (remote) out.note("network");
  else if (file) {
    out.assets = true;
    if (/\.svg$/i.test(file)) out.note("svg");
  }
  return { src: file, remote };
}

const hasPadding = (padding: [number, number, number, number]): boolean => padding.some((value) => value > 0);

function flutterWeight(weight: number): string {
  return "w" + Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
}

function composeWeight(weight: number): string {
  if (weight >= 800) return "W800";
  if (weight >= 700) return "Bold";
  if (weight >= 600) return "SemiBold";
  if (weight >= 500) return "Medium";
  return weight < 400 ? "Light" : "Normal";
}

function uikitWeight(weight: number, objc: boolean): string {
  const name = weight >= 900 ? "Black" : weight >= 800 ? "Heavy" : weight >= 700 ? "Bold" : weight >= 600 ? "Semibold" : weight >= 500 ? "Medium" : weight < 300 ? "Light" : weight < 400 ? "Thin" : "Regular";
  return objc ? "UIFontWeight" + name : name.toLowerCase();
}

function colourValue(colour: Rgba, objc: boolean): string {
  const channels = [colour.r, colour.g, colour.b].map((value) => (value / 255).toFixed(3));
  const alpha = colour.a.toFixed(1);
  return objc
    ? "[UIColor colorWithRed:" + channels[0] + " green:" + channels[1] + " blue:" + channels[2] + " alpha:" + alpha + "]"
    : "UIColor(red: " + channels[0] + ", green: " + channels[1] + ", blue: " + channels[2] + ", alpha: " + alpha + ")";
}

const dart = (layer: number, note: string[], head: string[], kids: Dart[] = [], list = false): Dart => ({ layer, note, head, kids, list });

/* ------------------------------ flutter ------------------------------ */

/* the size a text keeps: its width unless it hugs its line, its height when the box is taller or cut */
function textSize(text: TextInfo, box: { w: number; h: number }): { width: number | null; height: number | null } {
  return { width: text.hug ? null : box.w, height: tallText(text, box) ? box.h : null };
}

function flutterNode(node: CodeNode, parent: CodeNode | null, ctx: NativeContext, out: Out, sized: boolean, space: [number, number], position: "fill" | [number, number] | null): Dart {
  const look = analyse(node, out);
  if (!parent && !look.colour) look.colour = groundColour(ctx);
  const flow = flowOf(node);
  const kids = childrenOf(node);
  const floating = kids.some((kid) => kid.absolute);
  const text = look.text;
  const fill = position === "fill" || node.cover;
  /* what its parent places keeps its size; a text keeps the width it wraps at */
  const size: string[] = [];
  const width = fill ? null : text ? textSize(text, node.box).width : sized ? node.box.w : null;
  const height = fill ? null : sized && (!text || textSize(text, node.box).height != null) ? node.box.h : null;
  if (width != null) size.push("  width: " + num(node.box.w) + ",");
  if (height != null) size.push("  height: " + num(node.box.h) + ",");
  const parts: string[] = [];
  if (look.colour) parts.push("color: Color(" + argb(look.colour) + ")");
  if (look.radius) parts.push("borderRadius: BorderRadius.circular(" + num(look.radius) + ")");
  if (look.border) parts.push("border: Border.all(" + (look.border.width !== 1 ? "width: " + num(look.border.width) + ", " : "") + "color: Color(" + argb(look.border.colour) + ")" + ")");
  if (look.background) {
    const back = pictureSource(look.background.src, look.name, ctx, out);
    if (!back.remote) parts.push("image: DecorationImage(fit: BoxFit." + flutterFit(look.background.fit) + ", image: AssetImage(" + quote(back.src, true) + "))");
  }
  /* clipping needs a shape to clip by */
  if (look.clip && !parts.length) parts.push("color: Colors.transparent");
  const decoration: string[] = parts.length ? ["  decoration: BoxDecoration(" + parts.join(", ") + "),"] : [];
  if (look.clip && parts.length) decoration.push("  clipBehavior: Clip.antiAlias,");

  let item: Dart;
  if (text) {
    const head = ["Text(", "  " + quote(text.words, true) + ",", ...flutterStyle(text)];
    if (text.align !== "left") head.push("  textAlign: TextAlign." + (text.align === "center" ? "center" : "right") + ",");
    const count = maxLines(text);
    if (count) head.push("  maxLines: " + count + ",");
    if (text.clamp) head.push("  overflow: TextOverflow.ellipsis,");
    item = dart(node.layerIndex, comment(node, look, "// ", ""), head);
    if (text.vertical && height != null) {
      const place = (text.vertical === "center" ? "center" : "bottom") + (text.align === "center" ? "Center" : text.align === "right" ? "Right" : "Left");
      item = dart(node.layerIndex, [], ["SizedBox(", ...size], [dart(node.layerIndex, [], ["Align(", "  alignment: Alignment." + place + ","], [item])]);
    } else if (width != null) {
      item = dart(node.layerIndex, [], ["SizedBox(", ...size], [item]);
    }
  } else if (!kids.length && look.picture) {
    const shot = pictureSource(look.picture.src, look.name, ctx, out);
    item = dart(node.layerIndex, comment(node, look, "// ", ""), ["Image." + (shot.remote ? "network(" : "asset("), "  " + quote(shot.src, true) + ",", ...size, "  fit: BoxFit." + flutterFit(look.picture.fit) + ","]);
    if (look.radius) item = dart(node.layerIndex, [], ["ClipRRect(", "  borderRadius: BorderRadius.circular(" + num(look.radius) + "),"], [item]);
  } else if (!kids.length) {
    item = dart(node.layerIndex, comment(node, look, "// ", ""), [decoration.length ? "Container(" : "SizedBox(", ...size, ...decoration]);
  } else if (flow && !floating && !position) {
    const head = ["Container(", ...size, ...decoration];
    if (hasPadding(flow.padding)) head.push("  padding: const EdgeInsets.only(" + flutterEdges(flow.padding) + "),");
    item = dart(node.layerIndex, comment(node, look, "// ", ""), head, [flutterList(flow, node, ctx, out)]);
  } else {
    const stack: Dart[] = [];
    let placed = false;
    for (const kid of kids) {
      if (!kid.absolute) {
        if (placed || !flow) continue;
        placed = true;
        let list = flutterList(flow, node, ctx, out);
        /* inside a stack the list has the whole box to itself, so it can centre or spread its items */
        if (flow.justify !== "start") {
          list = dart(-1, [], ["SizedBox(", "  width: " + num(node.box.w - flow.padding[1] - flow.padding[3]) + ",", "  height: " + num(node.box.h - flow.padding[0] - flow.padding[2]) + ","], [list]);
        }
        if (hasPadding(flow.padding)) list = dart(-1, [], ["Padding(", "  padding: const EdgeInsets.only(" + flutterEdges(flow.padding) + "),"], [list]);
        stack.push(list);
      } else {
        stack.push(flutterNode(kid, node, ctx, out, true, [0, 0], kid.cover ? "fill" : [kid.box.x - node.box.x, kid.box.y - node.box.y]));
      }
    }
    item = dart(node.layerIndex, comment(node, look, "// ", ""), ["Container(", ...size, ...decoration], [dart(-1, [], ["Stack("], stack, true)]);
  }
  if (space[0] || space[1]) item = dart(-1, [], ["Padding(", "  padding: const EdgeInsets.only(" + [space[0] ? "top: " + num(space[0]) : "", space[1] ? "left: " + num(space[1]) : ""].filter(Boolean).join(", ") + "),"], [item]);
  if (look.opacity < 1) item = dart(-1, [], ["Opacity(", "  opacity: " + num(look.opacity) + ","], [item]);
  if (look.rotate) item = dart(-1, [], ["Transform.rotate(", "  angle: " + angle(look.rotate) + ","], [item]);
  /* what a stack places by coordinates comes last: a Positioned has to be the stack's own child */
  if (position === "fill") item = dart(-1, [], ["Positioned.fill("], [item]);
  else if (position) item = dart(-1, [], ["Positioned(", "  left: " + num(position[0]) + ",", "  top: " + num(position[1]) + ","], [item]);
  return item;
}

function flutterFit(fit: string): string {
  return fit === "contain" ? "contain" : fit === "fill" ? "fill" : "cover";
}

function flutterStyle(text: TextInfo): string[] {
  const props = [
    "color: Color(" + argb(text.colour || BLACK) + ")", "fontSize: " + num(text.size),
    text.weight !== 400 ? "fontWeight: FontWeight." + flutterWeight(text.weight) : "",
    text.leading !== text.size ? "height: " + num(text.leading / text.size) : "",
    text.spacing ? "letterSpacing: " + num(text.spacing) : ""
  ].filter(Boolean);
  if (props.length <= 2) return ["  style: TextStyle(" + props.join(", ") + "),"];
  return ["  style: TextStyle("].concat(props.map((prop) => "    " + prop + ","), ["  ),"]);
}

function flutterEdges(padding: [number, number, number, number]): string {
  return padding.map((value, index) => (value ? (["top", "right", "bottom", "left"][index]) + ": " + num(value) : "")).filter(Boolean).join(", ");
}

/* the Column or Row that lays a container's flow out; a grid is a column of rows */
function flutterList(flow: Flow, node: CodeNode, ctx: NativeContext, out: Out): Dart {
  const cell = (item: Cell): Dart => flutterNode(item.node, node, ctx, out, true, flow.vertical ? [item.main, item.cross] : [item.cross, item.main], null);
  const head = [flow.vertical ? "Column(" : "Row("];
  if (flow.justify === "start") head.push("  mainAxisSize: MainAxisSize.min,");
  else head.push("  mainAxisAlignment: MainAxisAlignment." + (flow.justify === "center" ? "center" : "spaceBetween") + ",");
  if (flow.align !== "start") head.push("  crossAxisAlignment: CrossAxisAlignment." + flow.align + ",");
  if (flow.gap && flow.justify !== "between") head.push("  spacing: " + num(flow.gap) + ",");
  const cells: Dart[] = [];
  if (flow.grid) flow.strips.forEach((strip) => strip.cells.forEach((item, at) => cells.push(flutterCell(item, strip.height, flow.tracks[at] || item.node.box.w, cell(item)))));
  else flow.strips[0].cells.forEach((item) => cells.push(cell(item)));
  return dart(-1, [], head, cells, true);
}

/* a cell of a grid row: its track's width, the row's height, and where it sits in them */
function flutterCell(item: Cell, height: number, width: number, inner: Dart): Dart {
  let box: Dart = inner;
  if (item.align !== "start") box = dart(-1, [], ["Align(", "  alignment: Alignment." + (item.align === "center" ? "centerLeft" : "bottomLeft") + ","], [box]);
  else if (item.main) box = dart(-1, [], ["Padding(", "  padding: const EdgeInsets.only(top: " + num(item.main) + "),"], [box]);
  if (item.cross) box = dart(-1, [], ["Padding(", "  padding: const EdgeInsets.only(left: " + num(item.cross) + "),"], [box]);
  return dart(-1, [], ["SizedBox(", "  width: " + num(width) + ",", "  height: " + num(height) + ","], [box]);
}

/* ------------------------------ compose ------------------------------ */

/* a modifier parameter: one line for a short chain, one line a link for a long one */
function param(parts: string[]): string[] {
  if (!parts.length) return [];
  if (parts.length === 1) return ["    modifier = Modifier" + parts[0] + ","];
  return ["    modifier = Modifier"].concat(parts.map((part, index) => "        " + part + (index === parts.length - 1 ? "," : "")));
}

function composeEdges(padding: [number, number, number, number]): string {
  if (!hasPadding(padding)) return "";
  const values = padding.map((value, index) => (value ? (["top", "end", "bottom", "start"][index]) + " = " + num(value) + ".dp" : "")).filter(Boolean);
  return ".padding(" + values.join(", ") + ")";
}

/* how a Column or Row spaces and lines up its content; what is the default is not written */
function composeArrangement(flow: Flow): string[] {
  const vertical = flow.vertical;
  const side = vertical ? "CenterVertically" : "CenterHorizontally";
  const main = flow.justify === "between" ? "Arrangement.SpaceBetween"
    : flow.justify === "center" ? (flow.gap ? "Arrangement.spacedBy(" + num(flow.gap) + ".dp, Alignment." + side + ")" : "Arrangement.Center")
    : flow.gap ? "Arrangement.spacedBy(" + num(flow.gap) + ".dp)" : "";
  const lines: string[] = [];
  if (main) lines.push("    " + (vertical ? "verticalArrangement" : "horizontalArrangement") + " = " + main + ",");
  if (flow.align !== "start") {
    const cross = vertical ? (flow.align === "center" ? "CenterHorizontally" : "End") : flow.align === "center" ? "CenterVertically" : "Bottom";
    lines.push("    " + (vertical ? "horizontalAlignment" : "verticalAlignment") + " = Alignment." + cross + ",");
  }
  return lines;
}

function composeScale(fit: string): string {
  return fit === "contain" ? "Fit" : fit === "fill" ? "FillBounds" : "Crop";
}

function composeNode(node: CodeNode, parent: CodeNode | null, ctx: NativeContext, out: Out, sized: boolean, space: [number, number], offset: [number, number] | null): Block {
  const look = analyse(node, out);
  if (!parent && !look.colour) look.colour = groundColour(ctx);
  const flow = flowOf(node);
  const kids = childrenOf(node);
  const floating = kids.some((kid) => kid.absolute);
  const text = look.text;
  const fill = node.cover;
  /* what its parent places keeps its size; a text keeps the width it wraps at */
  const width: number | null = !fill && (text ? !text.hug : sized) ? node.box.w : null;
  const height: number | null = fill || !sized ? null : text ? (tallText(text, node.box) ? node.box.h : null) : node.box.h;
  const parts: string[] = [];
  if (offset) parts.push(".offset(x = " + num(offset[0]) + ".dp, y = " + num(offset[1]) + ".dp)");
  if (fill) parts.push(".fillMaxSize()");
  if (space[0] || space[1]) parts.push(".padding(" + [space[0] ? "top = " + num(space[0]) + ".dp" : "", space[1] ? "start = " + num(space[1]) + ".dp" : ""].filter(Boolean).join(", ") + ")");
  if (width != null) parts.push(".width(" + num(width) + ".dp)");
  if (height != null) parts.push(".height(" + num(height) + ".dp)");
  const shape = look.radius ? ", RoundedCornerShape(" + num(look.radius) + ".dp)" : "";
  if (look.background) {
    const back = pictureSource(look.background.src, look.name, ctx, out);
    if (!back.remote) {
      use(out, "paint", "painterResource", "ContentScale");
      parts.push(".paint(painterResource(id = R.drawable." + drawableName(back.src) + "), contentScale = ContentScale." + composeScale(look.background.fit) + ")");
    }
  }
  if (look.colour) { use(out, "background", "Color"); parts.push(".background(Color(" + argb(look.colour) + ")" + shape + ")"); }
  if (look.border) { use(out, "border", "Color"); parts.push(".border(" + num(look.border.width) + ".dp, Color(" + argb(look.border.colour) + ")" + shape + ")"); }
  if (look.clip && look.radius) { use(out, "clip", "RoundedCornerShape"); parts.push(".clip(RoundedCornerShape(" + num(look.radius) + ".dp))"); }
  else if (look.clip) { use(out, "clipToBounds"); parts.push(".clipToBounds()"); }
  if (look.radius) use(out, "RoundedCornerShape");
  /* what the element and everything on it shows as a whole */
  const whole: string[] = [];
  if (look.opacity < 1) { use(out, "alpha"); whole.push(".alpha(" + num(look.opacity) + "f)"); }
  if (look.rotate) { use(out, "rotate"); whole.push(".rotate(" + num(look.rotate) + "f)"); }
  const note = comment(node, look, "// ", "");

  if (text) {
    const words = ["Text(", "    text = " + quote(text.words, true) + ","];
    use(out, "Text", "Color", "sp");
    const props = [
      "color = Color(" + argb(text.colour || BLACK) + ")", "fontSize = " + num(text.size) + ".sp",
      text.weight !== 400 ? "fontWeight = FontWeight." + composeWeight(text.weight) : "",
      text.leading !== text.size ? "lineHeight = " + num(text.leading) + ".sp" : "",
      text.spacing ? "letterSpacing = " + num(text.spacing) + ".sp" : "",
      text.align !== "left" ? "textAlign = TextAlign." + (text.align === "center" ? "Center" : "Right") : ""
    ].filter(Boolean);
    if (text.weight !== 400) use(out, "FontWeight");
    if (text.align !== "left") use(out, "TextAlign");
    words.push(...props.map((prop) => "    " + prop + ","));
    const count = maxLines(text);
    if (count) words.push("    maxLines = " + count + ",");
    if (text.vertical && height != null) {
      const place = (text.vertical === "center" ? "Center" : "Bottom") + (text.align === "center" ? "Center" : text.align === "right" ? "End" : "Start");
      return braced(node.layerIndex, note.concat(["Box("], param(parts.concat(whole)), ["    contentAlignment = Alignment." + place + ",", ") {"]), [braced(node.layerIndex, words.concat(param(width != null ? [".width(" + num(width) + ".dp)"] : []), [")"]), [], [])], ["}"]);
    }
    return braced(node.layerIndex, note.concat(words, param(parts.concat(whole)), [")"]), [], []);
  }
  if (!kids.length && look.picture) {
    const shot = pictureSource(look.picture.src, look.name, ctx, out);
    use(out, "ContentScale", shot.remote ? "AsyncImage" : "Image");
    if (!shot.remote) use(out, "painterResource");
    if (look.radius) use(out, "clip", "RoundedCornerShape");
    return braced(node.layerIndex, note.concat([
      shot.remote ? "AsyncImage(" : "Image(",
      shot.remote ? "    model = " + quote(shot.src, true) + "," : "    painter = painterResource(id = R.drawable." + drawableName(shot.src) + "),",
      "    contentDescription = " + quote(look.name, true) + ",",
      "    contentScale = ContentScale." + composeScale(look.picture.fit) + ","
    ], param(parts.concat(look.radius ? [".clip(RoundedCornerShape(" + num(look.radius) + ".dp))"] : [], whole)), [")"]), [], []);
  }
  if (!kids.length) return braced(node.layerIndex, note.concat(["Box("], param(parts.concat(whole)), [")"]), [], []);
  const padding = flow ? composeEdges(flow.padding) : "";
  if (flow && !floating && !offset) {
    return braced(node.layerIndex, note.concat([flow.vertical ? "Column(" : "Row("], param(parts.concat(padding ? [padding] : [], whole)), composeArrangement(flow), [") {"]), composeCells(flow, node, ctx, out), ["}"]);
  }
  const content: Block[] = [];
  let placed = false;
  for (const kid of kids) {
    if (!kid.absolute) {
      if (placed || !flow) continue;
      placed = true;
      /* inside a box the list has the whole box to itself, so it can centre or spread its items */
      const chain: string[] = (flow.justify !== "start" ? [".fillMaxSize()"] : []).concat(padding ? [padding] : []);
      const inner: string[] = [flow.vertical ? "Column(" : "Row("];
      if (chain.length) {
        inner.push("    modifier = Modifier");
        inner.push(...chain.map((part, index) => "        " + part + (index === chain.length - 1 ? "," : "")));
      }
      inner.push(...composeArrangement(flow).map((line) => "    " + line), ") {");
      content.push(braced(-1, inner, composeCells(flow, node, ctx, out), ["}"]));
    } else {
      content.push(composeNode(kid, node, ctx, out, true, [0, 0], kid.cover ? null : [kid.box.x - node.box.x, kid.box.y - node.box.y]));
    }
  }
  return braced(node.layerIndex, note.concat(["Box("], param(parts.concat(whole)), [") {"]), content, ["}"]);
}


/* a part of a file with brace bodies (Compose, Android XML) that belongs to one
   element: its own lines, what lies inside it, and how it closes */
const flat = (layer: number, own: string[], kids: Block[] = [], tail: string[] = []): Block => ({ layer, own, kids, tail, pad: 0 });

/* the content of a Column or Row; a grid's content is its rows */
function composeCells(flow: Flow, node: CodeNode, ctx: NativeContext, out: Out): Block[] {
  const cell = (item: Cell): Block => composeNode(item.node, node, ctx, out, true, flow.vertical ? [item.main, item.cross] : [item.cross, item.main], null);
  if (!flow.grid) return flow.strips[0].cells.map(cell);
  return flow.strips.map((strip) => flat(-1, ["Row("].concat(
    param([".width(" + num(strip.width) + ".dp)", ".height(" + num(strip.height) + ".dp)"]),
    [
      "    horizontalArrangement = Arrangement.spacedBy(" + num(flow.colGap) + ".dp),",
      "    verticalAlignment = Alignment.Top,",
      ") {"
    ]
  ), strip.cells.map((item, index) => {
    /* a cell that sits where its row starts needs no box of its own */
    if (item.align === "start") return cell(item);
    return flat(-1, ["Box("].concat(
      param([".width(" + num(flow.tracks[index] || item.node.box.w) + ".dp)", ".height(" + num(strip.height) + ".dp)"]),
      ["    contentAlignment = Alignment." + (item.align === "center" ? "CenterStart" : "BottomStart") + ",", ") {"]
    ), [composeNode(item.node, node, ctx, out, true, [0, item.cross], null)], ["}"]);
  }), ["}"]));
}

/* ------------------------------ uikit ------------------------------ */

function uikitFit(fit: string, objc: boolean): string {
  const name = fit === "contain" ? "ScaleAspectFit" : fit === "fill" ? "ScaleToFill" : "ScaleAspectFill";
  return objc ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

/* one view class that builds its hierarchy with frames, in each language's own words */
function uikitView(node: CodeNode, parent: CodeNode | null, id: string, holder: string, ctx: NativeContext, out: Out, objc: boolean): Block[] {
  const look = analyse(node, out);
  const own = comment(node, look, "// ", "");
  const text = look.text;
  const shot = look.picture ? pictureSource(look.picture.src, look.name, ctx, out) : null;
  const view = text ? "UILabel" : shot ? "UIImageView" : "UIView";
  const lines = text ? maxLines(text) : 0;
  /* what covers its parent fills it; words at the bottom stand on their last line */
  const bottom = Boolean(text && text.vertical === "bottom");
  const stack = text && bottom ? (lines || text.lines) * text.leading : 0;
  /* the board's own children are placed from the board's corner */
  const x = node.cover && parent ? 0 : node.box.x - (parent ? parent.box.x : 0);
  const y = node.cover && parent ? 0 : node.box.y - (parent ? parent.box.y : 0) + (bottom ? node.box.h - stack : 0);
  const w = node.cover && parent ? parent.box.w : node.box.w;
  const h = node.cover && parent ? parent.box.h : bottom ? stack : node.box.h;
  const fit = look.picture ? look.picture.fit : "cover";
  const clip = Boolean(look.clip || look.radius || (shot && fit === "cover"));
  const set = (line: string): string => id + "." + line;
  const frame = objc
    ? "CGRectMake(" + [x, y, w, h].map(num).join(", ") + ")"
    : "CGRect(x: " + num(x) + ", y: " + num(y) + ", width: " + num(w) + ", height: " + num(h) + ")";

  if (objc) {
    own.push(view + " *" + id + " = [[" + view + " alloc] initWithFrame:" + frame + "];");
    if (text) {
      own.push(set("text = " + quote(text.words, false) + ";"));
      own.push(set("font = [UIFont systemFontOfSize:" + num(text.size) + " weight:" + uikitWeight(text.weight, true) + "];"));
      own.push(set("textColor = " + colourValue(text.colour || BLACK, true) + ";"));
      if (text.align !== "left") own.push(set("textAlignment = NSTextAlignment" + (text.align === "center" ? "Center" : "Right") + ";"));
      own.push(set("numberOfLines = " + lines + ";"));
    } else if (shot) {
      if (shot.remote) own.push("// 网络图片，需要图片加载库：" + safe(shot.src));
      else own.push(set("image = [UIImage imageNamed:" + quote(pictureName(shot.src), false) + "];"));
      own.push(set("contentMode = UIViewContentMode" + uikitFit(fit, true) + ";"));
    } else if (look.colour) {
      own.push(set("backgroundColor = " + colourValue(look.colour, true) + ";"));
    }
    if (look.radius && !shot) own.push(set("layer.cornerRadius = " + num(look.radius) + ";"));
    if (look.border) own.push(set("layer.borderWidth = " + num(look.border.width) + ";"), set("layer.borderColor = " + colourValue(look.border.colour, true) + ".CGColor;"));
    if (clip && !text) own.push(set("clipsToBounds = YES;"));
    if (look.opacity < 1) own.push(set("alpha = " + num(look.opacity) + ";"));
    if (look.rotate) own.push(set("transform = CGAffineTransformMakeRotation(" + angle(look.rotate) + ");"));
    own.push("[" + holder + " addSubview:" + id + "];");
  } else {
    own.push("let " + id + " = " + view + "(frame: " + frame + ")");
    if (text) {
      own.push(set("text = " + quote(text.words, false)));
      own.push(set("font = UIFont.systemFont(ofSize: " + num(text.size) + ", weight: ." + uikitWeight(text.weight, false) + ")"));
      own.push(set("textColor = " + colourValue(text.colour || BLACK, false)));
      if (text.align !== "left") own.push(set("textAlignment = ." + (text.align === "center" ? "center" : "right")));
      own.push(set("numberOfLines = " + lines));
    } else if (shot) {
      if (shot.remote) own.push("// 网络图片，需要图片加载库：" + safe(shot.src));
      else own.push(set("image = UIImage(named: " + quote(pictureName(shot.src), false) + ")"));
      own.push(set("contentMode = ." + uikitFit(fit, false)));
    } else if (look.colour) {
      own.push(set("backgroundColor = " + colourValue(look.colour, false)));
    }
    if (look.radius && !shot) own.push(set("layer.cornerRadius = " + num(look.radius)));
    if (look.border) own.push(set("layer.borderWidth = " + num(look.border.width)), set("layer.borderColor = " + colourValue(look.border.colour, false) + ".cgColor"));
    if (clip && !text) own.push(set("clipsToBounds = true"));
    if (look.opacity < 1) own.push(set("alpha = " + num(look.opacity)));
    if (look.rotate) own.push(set("transform = CGAffineTransform(rotationAngle: " + angle(look.rotate) + ")"));
    own.push(holder + ".addSubview(" + id + ")");
  }
  return [flat(node.layerIndex, own)].concat(uikitBackground(look, node, id, ctx, out, objc));
}

/* the picture other elements sit on: a view added right after the one that holds
   it, so everything added later lies on top of it */
function uikitBackground(look: Look, node: CodeNode, id: string, ctx: NativeContext, out: Out, objc: boolean): Block[] {
  if (!look.background) return [];
  const back = pictureSource(look.background.src, look.name, ctx, out);
  if (back.remote) return [flat(-1, ["// 网络图片，需要图片加载库：" + safe(back.src)])];
  const own = identifier(node.className + " image", objc, out.names);
  const fit = uikitFit(look.background.fit, objc);
  const picture = quote(pictureName(back.src), false);
  const lines = objc
    ? ["UIImageView *" + own + " = [[UIImageView alloc] initWithFrame:" + id + ".bounds];", own + ".image = [UIImage imageNamed:" + picture + "];", own + ".contentMode = UIViewContentMode" + fit + ";", "[" + id + " addSubview:" + own + "];"]
    : ["let " + own + " = UIImageView(frame: " + id + ".bounds)", own + ".image = UIImage(named: " + picture + ")", own + ".contentMode = ." + fit, id + ".addSubview(" + own + ")"];
  return [flat(-1, lines)];
}

/* every element in document order, each written after the view that holds it */
function uikitBody(root: CodeNode, ctx: NativeContext, out: Out, objc: boolean): Block[] {
  const blocks: Block[] = [];
  const walk = (node: CodeNode, parent: CodeNode | null, holder: string): void => {
    for (const kid of childrenOf(node)) {
      if (!kid.layer) {
        /* a row or column the layout added is no view: what it holds goes to the view that holds it */
        walk(kid, parent, holder);
        continue;
      }
      /* the name is made here, once: the lines that declare the view and the views it holds share it */
      const id = identifier(kid.className, objc, out.names);
      blocks.push(...uikitView(kid, parent, id, holder, ctx, out, objc));
      walk(kid, kid, id);
    }
  };
  walk(root, null, "self");
  return blocks;
}

/* ------------------------------ android ------------------------------ */

const xml = (name: string, value: string): string => "android:" + name + "=\"" + xmlValue(value) + "\"";

/* the opening lines of an element: its tag and its attributes, one a line */
function open(name: string, attrs: string[]): string[] {
  return ["<" + name].concat(attrs.map((attr) => "    " + attr));
}

function androidScale(fit: string): string {
  return fit === "contain" ? "centerInside" : fit === "fill" ? "fitXY" : "centerCrop";
}

function androidNode(node: CodeNode, parent: CodeNode | null, ctx: NativeContext, out: Out, files: NativeFile[], place: Placement): Block {
  const look = analyse(node, out);
  if (!parent && !look.colour) look.colour = groundColour(ctx);
  const flow = flowOf(node);
  const kids = childrenOf(node);
  const floating = kids.some((kid) => kid.absolute);
  const text = look.text;
  const shot = look.picture ? pictureSource(look.picture.src, look.name, ctx, out) : null;
  const back = look.background ? pictureSource(look.background.src, look.name, ctx, out) : null;
  /* a picture as the background of a box with corners keeps the picture and loses the corners */
  if (back && !back.remote && look.radius) { look.notes.push("clip"); out.note("clip"); }
  /* a fill with corners or a stroke is a drawable of its own; a plain colour is written where it is used */
  const drawable = !shot && (look.radius || look.border) ? resourceName(node.className, "_bg") : "";
  if (drawable && !files.some((file) => file.path === "res/drawable/" + drawable + ".xml")) files.push({ path: "res/drawable/" + drawable + ".xml", text: drawableXml(look) });
  const own = comment(node, look, "<!-- ", " -->");
  /* rows and columns become a LinearLayout while nothing floats over them */
  const linear = flow !== null && !floating && flow.justify !== "between";
  /* a picture with corners needs a card to cut them: an image is not cut by its own background */
  const card = Boolean(shot && !shot.remote && look.radius);
  if (card) use(out, "cardview");
  let tag = kids.length ? (linear ? "LinearLayout" : "FrameLayout") : "View";
  if (text) tag = "TextView";
  else if (shot) tag = "ImageView";
  /* a text box the design did not fix hugs its one line */
  const hug = Boolean(text && text.hug);
  const size = place.fill ? "match_parent" : num(node.box.w) + "dp";
  const attrs: string[] = parent ? [] : ["xmlns:android=\"http://schemas.android.com/apk/res/android\""];
  attrs.push(xml("layout_width", hug ? "wrap_content" : size), xml("layout_height", hug ? "wrap_content" : place.fill ? "match_parent" : num(node.box.h) + "dp"));
  if (!place.fill) {
    if (place.margins[0]) attrs.push(xml("layout_marginTop", num(place.margins[0]) + "dp"));
    if (place.margins[1]) attrs.push(xml("layout_marginStart", num(place.margins[1]) + "dp"));
    if (place.gravity) attrs.push(xml("layout_gravity", place.gravity));
  }
  if (back && !back.remote) attrs.push(xml("background", "@drawable/" + drawableName(back.src)));
  else if (drawable) attrs.push(xml("background", "@drawable/" + drawable));
  else if (look.colour && !text && !shot && !card) attrs.push(xml("background", androidColour(look.colour)));
  if (text) {
    attrs.push(xml("text", text.words), xml("textSize", num(text.size) + "sp"), xml("textColor", androidColour(text.colour || BLACK)));
    if (text.weight >= 600) attrs.push("android:textStyle=\"bold\"");
    else if (text.weight >= 500) attrs.push("android:fontFamily=\"sans-serif-medium\"");
    const gravity = [text.align === "center" ? "center_horizontal" : text.align === "right" ? "right" : "", text.vertical ? "center_vertical" : ""].filter(Boolean).join("|");
    if (gravity) attrs.push(xml("gravity", gravity));
    const count = maxLines(text);
    if (count) attrs.push(xml("maxLines", String(count)));
    if (text.clamp) attrs.push("android:ellipsize=\"end\"");
    if (text.leading !== text.size) attrs.push(xml("lineHeight", num(text.leading) + "dp"));
    if (text.spacing) attrs.push(xml("letterSpacing", (text.spacing / text.size).toFixed(3)));
  } else if (shot && !card) {
    if (shot.remote) {
      own.push("<!-- 网络图片，需要图片加载库：" + safe(shot.src) + " -->");
      attrs.push(xml("background", "#F0F0F0"));
    } else {
      attrs.push(xml("src", "@drawable/" + drawableName(shot.src)));
    }
    attrs.push(xml("scaleType", androidScale(look.picture ? look.picture.fit : "cover")));
  }
  if (look.clip && drawable && kids.length) attrs.push("android:clipToOutline=\"true\"");
  if (look.opacity < 1) attrs.push(xml("alpha", num(look.opacity)));
  if (look.rotate) attrs.push(xml("rotation", num(look.rotate)));
  if (linear && flow) {
    attrs.push(xml("orientation", flow.vertical ? "vertical" : "horizontal"));
    const [top, right, bottom, left] = flow.padding;
    if (top) attrs.push(xml("paddingTop", num(top) + "dp"));
    if (right) attrs.push(xml("paddingEnd", num(right) + "dp"));
    if (bottom) attrs.push(xml("paddingBottom", num(bottom) + "dp"));
    if (left) attrs.push(xml("paddingStart", num(left) + "dp"));
    if (flow.justify === "center") attrs.push(xml("gravity", flow.vertical ? "center_vertical" : "center_horizontal"));
  }

  if (card && shot && look.picture) {
    /* the card takes the picture's place and cuts its corners; the image fills the card */
    const outer = open("androidx.cardview.widget.CardView", attrs.filter((attr) => /^android:layout_/.test(attr)).concat([
      "app:cardCornerRadius=\"" + num(look.radius) + "dp\"", "app:cardElevation=\"0dp\""
    ]));
    outer[outer.length - 1] += ">";
    const image = open("ImageView", [
      xml("layout_width", "match_parent"), xml("layout_height", "match_parent"),
      xml("src", "@drawable/" + drawableName(shot.src)), xml("scaleType", androidScale(look.picture.fit)), xml("importantForAccessibility", "no")
    ]);
    image[image.length - 1] += " />";
    return flat(node.layerIndex, own.concat(outer), [flat(-1, image)], ["</androidx.cardview.widget.CardView>"]);
  }
  const head = open(tag, attrs);
  if (!kids.length) {
    head[head.length - 1] += " />";
    return flat(node.layerIndex, own.concat(head));
  }
  head[head.length - 1] += ">";
  const item = flat(node.layerIndex, own.concat(head), [], ["</" + tag + ">"]);
  if (linear && flow && !flow.grid) {
    for (const kid of kids) {
      const cell = flow.strips[0].cells.find((one) => one.node === kid);
      if (!cell) continue;
      const gravity = cell.align === "center" ? (flow.vertical ? "center_horizontal" : "center_vertical") : cell.align === "end" ? (flow.vertical ? "right" : "bottom") : "";
      item.kids.push(androidNode(kid, node, ctx, out, files, { margins: [flow.vertical ? cell.main : cell.cross, flow.vertical ? cell.cross : cell.main], gravity, fill: false }));
    }
  } else if (linear && flow) {
    /* a grid is a vertical list of horizontal lists */
    flow.strips.forEach((strip, index) => {
      const row = open("LinearLayout", [
        xml("layout_width", num(strip.width) + "dp"), xml("layout_height", num(strip.height) + "dp"), xml("orientation", "horizontal")
      ].concat(index ? [xml("layout_marginTop", num(flow.gap) + "dp")] : []));
      row[row.length - 1] += ">";
      item.kids.push(flat(-1, row, strip.cells.map((cell, at) => {
        const inner = androidNode(cell.node, node, ctx, out, files, {
          margins: [cell.align === "start" ? cell.main : 0, cell.cross],
          gravity: cell.align === "center" ? "center_vertical" : cell.align === "end" ? "bottom" : "",
          fill: false
        });
        /* a cell that sits where its row starts needs no box of its own */
        if (cell.align === "start") return inner;
        const box = open("FrameLayout", [xml("layout_width", num(flow.tracks[at] || cell.node.box.w) + "dp"), xml("layout_height", num(strip.height) + "dp")]);
        box[box.length - 1] += ">";
        return flat(-1, box, [inner], ["</FrameLayout>"]);
      }), ["</LinearLayout>"]));
    });
  } else {
    for (const kid of kids) {
      item.kids.push(androidNode(kid, node, ctx, out, files, { margins: [kid.box.y - node.box.y, kid.box.x - node.box.x], gravity: "", fill: kid.cover }));
    }
  }
  return item;
}

function drawableXml(look: Look): string {
  const lines = ["<?xml version=\"1.0\" encoding=\"utf-8\"?>", "<shape xmlns:android=\"http://schemas.android.com/apk/res/android\" android:shape=\"rectangle\">"];
  if (look.colour) lines.push("    <solid android:color=\"" + androidColour(look.colour) + "\" />");
  if (look.border) lines.push("    <stroke android:width=\"" + num(look.border.width) + "dp\" android:color=\"" + androidColour(look.border.colour) + "\" />");
  if (look.radius) lines.push("    <corners android:radius=\"" + num(look.radius) + "dp\" />");
  lines.push("</shape>", "");
  return lines.join("\n");
}

/* ------------------------------ entry ------------------------------ */

/* the imports a Compose file may need, by the flag that says one is used; no flag: always */
const COMPOSE_IMPORTS: Array<[string, string]> = [
  ["Image", "import androidx.compose.foundation.Image"],
  ["background", "import androidx.compose.foundation.background"],
  ["border", "import androidx.compose.foundation.border"],
  ["", "import androidx.compose.foundation.layout.*"],
  ["RoundedCornerShape", "import androidx.compose.foundation.shape.RoundedCornerShape"],
  ["Text", "import androidx.compose.material3.Text"],
  ["", "import androidx.compose.ui.Alignment"],
  ["", "import androidx.compose.ui.Modifier"],
  ["alpha", "import androidx.compose.ui.draw.alpha"],
  ["clip", "import androidx.compose.ui.draw.clip"],
  ["clipToBounds", "import androidx.compose.ui.draw.clipToBounds"],
  ["paint", "import androidx.compose.ui.draw.paint"],
  ["rotate", "import androidx.compose.ui.draw.rotate"],
  ["Color", "import androidx.compose.ui.graphics.Color"],
  ["ContentScale", "import androidx.compose.ui.layout.ContentScale"],
  ["painterResource", "import androidx.compose.ui.res.painterResource"],
  ["FontWeight", "import androidx.compose.ui.text.font.FontWeight"],
  ["TextAlign", "import androidx.compose.ui.text.style.TextAlign"],
  ["", "import androidx.compose.ui.unit.dp"],
  ["sp", "import androidx.compose.ui.unit.sp"],
  ["AsyncImage", "import coil.compose.AsyncImage"]
];

/* lines of a file's head as that language writes a comment */
function headNotes(lang: NativeLang, notes: string[]): string[] {
  const mark = lang === "android" ? ["<!-- ", " -->"] : lang === "flutter" ? ["/// ", ""] : ["// ", ""];
  return notes.map((line) => mark[0] + safe(line) + mark[1]);
}

export function emitNative(root: CodeNode, lang: NativeLang, ctx: NativeContext): NativeDraft {
  const out = new Out(INDENT[lang]);
  const body = new Out(INDENT[lang]);
  const files: NativeFile[] = [];
  const name = String((ctx.board && ctx.board.name) || "画板");
  const unit = lang === "objc" || lang === "swift" ? "pt" : lang === "flutter" ? "逻辑像素" : "dp";
  const stacks = lang === "android" ? "LinearLayout" : "Column / Row";
  const intro = lang === "objc" || lang === "swift"
    ? "坐标与尺寸取自设计稿，1px = 1pt，全部用 frame 摆放。"
    : !ctx.auto
      ? "坐标与尺寸取自设计稿，1px = 1" + unit + "，全部按坐标摆放。"
      : "尺寸取自设计稿，1px = 1" + unit + "；行、列和网格用 " + stacks + "，其余按坐标摆放。";
  const title = name + " · " + num(root.box.w) + " × " + num(root.box.h) + " " + unit;
  const lines: string[] = [];
  const hints: string[] = [];
  let head = 0;

  if (lang === "objc" || lang === "swift") {
    const objc = lang === "objc";
    const ground = groundColour(ctx);
    const own = ground ? [(objc ? "self.backgroundColor = " : "backgroundColor = ") + colourValue(ground, objc) + (objc ? ";" : "")] : [];
    const blocks = [flat(-1, own)].concat(uikitBody(root, ctx, out, objc));
    for (const item of blocks) {
      if (!item.own.length) continue;
      if (body.lines.length) body.lines.push("");
      const from = body.lines.length + 1;
      for (const line of item.own) body.lines.push(line);
      if (item.layer >= 0) body.marks.push({ layer: item.layer, from, to: body.lines.length });
    }
    /* the code reads a picture by its file name, as a file of the bundle */
    if (out.assets) hints.push("图片放在工程里（作为资源文件，不放进图片集），代码按文件名用 UIImage(named:) 读取。");
    lines.push(...(objc ? ["#import <UIKit/UIKit.h>"] : ["import UIKit"]), "", ...headNotes(lang, [title, intro].concat(notesOf(out.counts))), "");
    if (objc) {
      lines.push("@interface " + ctx.component + " : UIView", "@end", "", "@implementation " + ctx.component, "", "- (instancetype)init {", "    self = [super initWithFrame:CGRectMake(0, 0, " + num(root.box.w) + ", " + num(root.box.h) + ")];", "    if (self) {", "        [self build];", "    }", "    return self;", "}", "", "- (void)build {");
    } else {
      lines.push("final class " + ctx.component + ": UIView {", "", "    init() {", "        super.init(frame: CGRect(x: 0, y: 0, width: " + num(root.box.w) + ", height: " + num(root.box.h) + "))", "        build()", "    }", "", "    required init?(coder: NSCoder) {", "        fatalError(\"init(coder:) has not been implemented\")", "    }", "", "    private func build() {");
    }
    head = lines.length;
    lines.push(...body.lines.map((line) => (line ? INDENT[lang].repeat(objc ? 1 : 2) + line : "")));
    lines.push(...(objc ? ["}", "", "@end", ""] : ["    }", "}", ""]));
  } else if (lang === "android") {
    render(androidNode(root, null, ctx, out, files, { margins: [0, 0], gravity: "", fill: false }), 0, body);
    if (out.assets) hints.push("图片放在 res/drawable/，文件名只用小写字母、数字和下划线。");
    if (out.uses.has("cardview")) hints.push("圆角图片用了 CardView，在 app 的 build.gradle.kts 里加入 implementation(\"androidx.cardview:cardview:1.0.0\")");
    lines.push("<?xml version=\"1.0\" encoding=\"utf-8\"?>", ...headNotes("android", [title, intro].concat(notesOf(out.counts), hints)));
    head = lines.length;
    if (out.uses.has("cardview")) {
      /* the card's attributes live in another namespace, named on the root element */
      const at = body.lines.findIndex((line) => line.indexOf("xmlns:android=") > -1);
      if (at >= 0) {
        body.lines.splice(at + 1, 0, body.lines[at].replace(/xmlns:android=.*/, "xmlns:app=\"http://schemas.android.com/apk/res-auto\""));
        for (const mark of body.marks) {
          if (mark.from > at + 1) mark.from += 1;
          if (mark.to > at + 1) mark.to += 1;
        }
      }
    }
    lines.push(...body.lines);
  } else if (lang === "compose") {
    render(composeNode(root, null, ctx, out, true, [0, 0], null), 1, body);
    if (out.assets) hints.push("图片放在 app/src/main/res/drawable/，文件名只用小写字母、数字和下划线。");
    if (out.uses.has("AsyncImage")) hints.push("网络图片用 Coil 加载，在 app 的 build.gradle.kts 里加入 implementation(\"io.coil-kt:coil-compose:2.6.0\")");
    lines.push(...headNotes("compose", [title, intro].concat(notesOf(out.counts), hints)), "", ...COMPOSE_IMPORTS.filter((entry) => !entry[0] || out.uses.has(entry[0])).map((entry) => entry[1]));
    lines.push("", "@Composable", "fun " + ctx.component + "(modifier: Modifier = Modifier) {");
    head = lines.length;
    lines.push(...body.lines, "}");
  } else {
    writeDart(flutterNode(root, null, ctx, out, true, [0, 0], null), 0, "", body, true);
    body.lines[0] = "return " + body.lines[0];
    body.lines[body.lines.length - 1] += ";";
    if (out.assets) hints.push("图片放在 assets/ 目录，并在 pubspec.yaml 的 flutter.assets 下登记。");
    lines.push("import 'package:flutter/material.dart';", "", ...headNotes("flutter", [title, intro].concat(notesOf(out.counts), hints)));
    lines.push("", "class " + ctx.component + " extends StatelessWidget {", "  const " + ctx.component + "({super.key});", "", "  @override", "  Widget build(BuildContext context) {");
    head = lines.length;
    lines.push(...body.lines.map((line) => "    " + line), "  }", "}");
  }
  const marks = mergeMarks(body.marks).map((mark) => ({ layer: mark.layer, from: mark.from + head, to: mark.to + head }));
  const file = lang === "android" ? "res/layout/" + snake(ctx.component) + ".xml" : lang === "flutter" ? snake(ctx.component) + ".dart" : ctx.component + (lang === "compose" ? ".kt" : lang === "swift" ? ".swift" : ".m");
  return { lang, fileName: file, code: lines.join("\n") + "\n", lines: lines.length, marks, files, notes: notesOf(out.counts), hints };
}
