/* Whole-page code for one artboard: HTML with CSS, a Vue single-file component
   and a React component, written from the real layers. code-layout decides where
   every element goes and raster-shape what a shape's picture shows; this file
   gives them units, names, picture files and syntax. Nothing is guessed: what
   the design does not contain is not written. */

import { buildCodeTree, Box, CodeNode, ListInfo } from "./code-layout";
import { RasterShape, knownRaster } from "./raster-shape";
import { ComponentCodeMap, CodeFramework } from "./component-code-map";
import { emitNative, NativeDraft, NativeLang } from "./code-native";

export type CodeUnit = "px" | "rem" | "vw" | "rpx";
export type CodeTarget = "html" | "vue" | "react";
export type CodeStyle = "css" | "tailwind";
export type LayerSnippetLang = "css" | "tailwind" | "html" | "vue" | "react";
/* a whole artboard in the words of a native platform */
export type NativeTarget = NativeLang;
type Syntax = CodeTarget | "preview";

export interface CodeOptions {
  layout?: "auto" | "absolute";
  unit?: CodeUnit;
  maxLayers?: number;
  rootFontSize?: number;
  /* "tailwind" also writes utility-class versions of every target */
  style?: CodeStyle;
  /* replace colours in the stylesheet with the token variables */
  tokens?: boolean;
  /* structure hash -> component mapping, from the component library */
  components?: Record<string, ComponentCodeMap>;
}

export interface CodeAsset {
  /* path inside the code package; empty for a remote address the code names as it is */
  name: string;
  layerName: string;
  src: string;
  /* the bytes are in src (a data address) and only need decoding */
  inline: boolean;
}

export interface CodeNodeInfo {
  id: string;
  parentId: string;
  layerIndex: number;
  name: string;
  path: string;
  className: string;
  signature: string;
  kind: string;
  box: Box;
  list: { axis: string; count: number } | null;
}

export interface CodeStats {
  elements: number;
  rows: number;
  columns: number;
  grids: number;
  lists: number;
  absolute: number;
  texts: number;
  images: number;
}

export interface CodeToken {
  name: string;
  value: string;
  kind: "color" | "font" | "size" | "weight" | "leading" | "radius" | "shadow" | "space";
  count: number;
  layers: string[];
}

export interface CodeTokens {
  colors: CodeToken[];
  fonts: CodeToken[];
  sizes: CodeToken[];
  weights: CodeToken[];
  leadings: CodeToken[];
  radii: CodeToken[];
  shadows: CodeToken[];
  spacing: CodeToken[];
  /* :root { --color-...: ... } */
  css: string;
  /* module.exports = { theme: { extend: ... } } */
  tailwind: string;
}

export interface LayerSnippet {
  id: string;
  name: string;
  path: string;
  kind: string;
  box: Box;
  className: string;
  css: string;
  tailwind: string;
  tailwindHtml: string;
  html: string;
  vue: string;
  react: string;
  signature: string;
  component: {
    name: string;
    react: string;
    vue: string;
    reactImports: string[];
    vueImports: string[];
  } | null;
}

export interface CodeDraft {
  board: string;
  width: number;
  height: number;
  component: string;
  layout: "auto" | "absolute";
  unit: CodeUnit;
  style: CodeStyle;
  css: string;
  markup: string;
  /* the same markup with an id on every element and pictures left in place, for the live preview */
  preview: string;
  page: string;
  vue: string;
  react: string;
  /* the same three targets written with Tailwind utility classes */
  tailwind: {
    markup: string;
    page: string;
    vue: string;
    react: string;
  };
  tokens: CodeTokens;
  readme: string;
  assets: CodeAsset[];
  /* every element in document order: what the preview's ids refer to */
  nodes: CodeNodeInfo[];
  /* mapped components that appeared in the draft, by structure hash */
  componentHits: Array<{ structureHash: string; name: string; count: number }>;
  skipped: { placeholders: number; zeroSize: number; truncated: number; pictures: number };
  warnings: string[];
  stats: CodeStats;
}

interface Attr {
  name: string;
  value: string;
  /* the value is code: a Vue expression or a React expression */
  code: boolean;
}

interface Value {
  text?: string;
  src?: string;
  bound?: boolean;
  /* the same element in the list item being shown */
  node?: CodeNode;
}

interface Field {
  name: string;
  kind: "text" | "src";
  leaf: CodeNode;
}

interface ListData {
  name: string;
  fields: Field[];
  rows: Array<Record<string, string>>;
  /* items that are all the same are repeated this many times without data */
  repeat: number;
}

interface Ctx {
  len: (px: number) => string;
  css: (text: string) => string;
  line: (lineHeight: number, fontSize: number) => string;
  source: (src: string, name: string) => string;
  lists: Map<CodeNode, ListData>;
  board: any;
  /* when set, markup uses these utility classes instead of the stylesheet classes */
  tailwindClasses: Map<CodeNode, string> | null;
  components: Map<string, ComponentCodeMap> | null;
  /* filled while one target is emitted */
  imports: Map<string, string>;
  hits: Map<string, { name: string; count: number }>;
  parents: Map<CodeNode, CodeNode | null>;
  warnings: Set<string>;
}

const FONT_STACK = '"PingFang SC", "PingFangSC-Medium", "Microsoft YaHei", Arial, sans-serif';
/* A Latin family such as Inter falls back to the platform's own Latin UI font, not to a Chinese one. */
const LATIN_FONTS = /^(Inter|Roboto|Helvetica|Helvetica Neue|Arial|SF Pro|SFPro|Lato|Poppins|Montserrat|Open Sans|Manrope|DM Sans|Public Sans|Geist|Nunito|Rubik|Work Sans|IBM Plex Sans|Futura|Avenir|Avenir Next|Proxima Nova|Circular|Graphik|Gilroy|Sofia Pro|Barlow|Mulish|Karla|Space Grotesk|Plus Jakarta Sans|Figtree|Onest|Instrument Sans|Söhne|Suisse)\b/i;
const KIND_LABEL: Record<string, string> = { box: "形状", text: "文本", image: "图片", vector: "矢量", row: "行", col: "列" };
const FALLBACK: Record<string, string> = { box: "shape", text: "text", image: "image", vector: "icon", row: "row", col: "col" };
const EXTENSIONS: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/bmp": "bmp", "image/svg+xml": "svg", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico"
};

/* ------------------------------ values ------------------------------ */

function esc(value: unknown): string {
  return String(value == null ? "" : value).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[ch]);
}

function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

function wordsOf(name: unknown): string[] {
  return (String(name == null ? "" : name).match(/[A-Za-z][A-Za-z0-9]*/g) || []).map((word) => word.toLowerCase());
}

function camel(words: string[]): string {
  return words.map((word, index) => (index ? word.charAt(0).toUpperCase() + word.slice(1) : word)).join("");
}

function componentName(name: unknown): string {
  const words = wordsOf(name).slice(0, 3);
  return words.length ? camel(words).replace(/^./, (ch) => ch.toUpperCase()) : "Board";
}

function cssColor(color: any): string {
  if (!color || !color.hex) return "transparent";
  const alpha = color.alpha == null ? 1 : Number(color.alpha);
  if (isFinite(alpha) && alpha < 1) {
    const n = parseInt(String(color.hex).slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + Math.round(alpha * 100) / 100 + ")";
  }
  return String(color.hex);
}

function solidOf(fill: any): string {
  if (!fill || !fill.hex) return "";
  const alpha = fill.alpha == null ? 1 : Number(fill.alpha);
  if (!(alpha > 0)) return "";
  return cssColor(fill);
}

function fontStack(family: unknown): string {
  const name = String(family == null ? "" : family).trim().replace(/^["']+|["']+$/g, "");
  if (!name) return FONT_STACK;
  const quoted = '"' + name.replace(/"/g, "") + '"';
  if (FONT_STACK.indexOf(quoted) === 0) return FONT_STACK;
  if (LATIN_FONTS.test(name)) return quoted + ', "Inter", "Segoe UI", "Helvetica Neue", Arial, "Microsoft YaHei", sans-serif';
  return quoted + ", " + FONT_STACK;
}

function indent(depth: number): string {
  return "  ".repeat(depth);
}

function textOf(layer: any): string {
  const text = layer && layer.text;
  if (!text) return "";
  if (text.content != null && String(text.content).trim()) return String(text.content);
  if (Array.isArray(text.runs) && text.runs.length) return text.runs.map((run: any) => String((run && run.t) || "")).join("");
  return "";
}

function hasRuns(node: CodeNode): boolean {
  const text = node.layer && node.layer.text;
  return Boolean(text && Array.isArray(text.runs) && text.runs.length);
}

/* a layer's picture when the code shows it as one; a shape CSS draws from its
   colour is not a picture */
function shownPicture(layer: any, raster: RasterShape | null): string {
  if (!layer || !layer.src) return "";
  if (layer.kind === "image" || layer.kind === "vector") return layer.svg ? "" : String(layer.src);
  return raster && (raster.kind === "picture" || raster.kind === "unknown") ? String(layer.src) : "";
}

/* the picture an element shows: its own, or the one of the layer that became its background */
/* a text with words of its own */
function speaks(node: CodeNode): boolean {
  return node.kind === "text" && !pictureOf(node, undefined);
}

/* an element and everything below it, the other items of its lists included */
function everyNode(node: CodeNode): CodeNode[] {
  const out: CodeNode[] = [];
  const walk = (current: CodeNode): void => {
    out.push(current);
    for (const kid of current.children) walk(kid);
    if (current.list) for (const other of current.list.items.slice(1)) walk(other);
  };
  walk(node);
  return out;
}

/* the elements a list item varies: those with words or with a picture */
function leaves(node: CodeNode): CodeNode[] {
  return everyNode(node).filter((current) => speaks(current) || pictureOf(current, undefined));
}

/* ------------------------------ styles ------------------------------ */

function fitOf(layer: any): string {
  return layer.fit === "fill" ? "fill" : layer.fit === "contain" ? "contain" : "cover";
}

function backgroundSize(fit: string): string {
  return fit === "fill" ? "100% 100%" : fit === "contain" ? "contain" : "cover";
}

function radiusOf(layer: any, raster: RasterShape | null, ctx: Ctx): string {
  if (raster && raster.kind === "ellipse") return "50%";
  const source = layer.clipBox && layer.clipBox.radius != null ? layer.clipBox : layer;
  const radius = source.radius;
  if (typeof radius === "number") return radius ? ctx.len(radius) : "";
  if (radius) return ctx.css(String(radius));
  return "";
}

/* the stroke of a box as CSS can draw it; dashed and other styles are drawn as they are */
function strokeOf(layer: any, raster: RasterShape | null): { width: number; style: string; colour: string } | null {
  const border = layer.border;
  if (!border) return null;
  const width = Number(border.width) || 0;
  if (!(width > 0)) return null;
  const style = border.style || "solid";
  if (style !== "solid") return null;
  /* an outline's picture knows the colour of its stroke */
  const alpha = border.color && border.color.alpha != null ? border.color.alpha : 1;
  const colour = raster && raster.kind === "outline" && raster.colour ? cssColor({ hex: raster.colour.hex, alpha }) : cssColor(border.color);
  return { width, style, colour };
}

function borderDecls(layer: any, raster: RasterShape | null, ctx: Ctx, shadows: string[]): string[] {
  const stroke = strokeOf(layer, raster);
  if (!stroke) {
    const border = layer.border;
    if (border && Number(border.width) > 0 && border.style && border.style !== "solid") {
      return ["border: " + ctx.len(Number(border.width)) + " " + border.style + " " + cssColor(border.color) + ";"];
    }
    return [];
  }
  if (layer.border.sides) {
    const sides = layer.border.sides;
    return [
      "border-style: " + stroke.style + ";",
      "border-color: " + stroke.colour + ";",
      "border-width: " + [sides.top, sides.right, sides.bottom, sides.left].map((value: unknown) => ctx.len(Number(value) || 0)).join(" ") + ";"
    ];
  }
  const width = ctx.len(stroke.width);
  const align = layer.border.align;
  if (align === "inside") shadows.push("inset 0 0 0 " + width + " " + stroke.colour);
  else if (align === "outside") shadows.push("0 0 0 " + width + " " + stroke.colour);
  else return ["border: " + width + " " + stroke.style + " " + stroke.colour + ";"];
  return [];
}

function effectDecls(layer: any, ctx: Ctx): string[] {
  const out: string[] = [];
  if (layer.filter) out.push("filter: " + ctx.css(layer.filter) + ";");
  if (layer.backdrop) {
    out.push("backdrop-filter: " + ctx.css(layer.backdrop) + ";");
    out.push("-webkit-backdrop-filter: " + ctx.css(layer.backdrop) + ";");
  }
  return out;
}

/* Background, border, shadow and effects of a box: a shape, a group, or the
   layer that became a container's background. */
function boxPaint(layer: any, raster: RasterShape | null, name: string, ctx: Ctx): string[] {
  const out: string[] = [];
  const shadows: string[] = [];
  if (layer.shadow) shadows.push(ctx.css(layer.shadow));
  let colour = "";
  const images: string[] = [];
  const sizes: string[] = [];
  if (Array.isArray(layer.fills) && layer.fills.length) {
    /* stacked fills: the first solid gives the base colour; the rest are layers CSS paints top first */
    for (const fill of layer.fills) {
      if (fill && fill.solid) {
        colour = solidOf(fill.solid);
        break;
      }
    }
    for (let i = layer.fills.length - 1; i >= 0; i -= 1) {
      const fill = layer.fills[i] || {};
      if (fill.image && fill.image.src) {
        images.push('url("' + ctx.source(fill.image.src, name) + '")');
        sizes.push(backgroundSize(fill.image.fit || "cover"));
      } else if (fill.gradient) {
        images.push(ctx.css(fill.gradient));
        sizes.push("auto");
      }
    }
  } else {
    colour = solidOf(layer.fill);
    if (layer.gradient) {
      images.push(ctx.css(layer.gradient));
      sizes.push("auto");
    }
  }
  /* the picture a design tool left for a shape is either the shape itself (then
     CSS draws it from its colour, radius and stroke) or all it shows, its
     stroke included */
  const artwork = Boolean(layer.src && raster && (raster.kind === "picture" || raster.kind === "unknown"));
  if (layer.src && (!raster || artwork)) {
    images.length = 0;
    sizes.length = 0;
    images.push('url("' + ctx.source(layer.src, name) + '")');
    sizes.push(raster ? "100% 100%" : backgroundSize(fitOf(layer)));
    /* until the picture is read, a shape that says it is filled is drawn as a
       filled box under it, so it still looks right when the picture is missing */
    if (raster && raster.kind !== "unknown") colour = "";
  }
  /* the pixels of a shape know its colour, and how solid it is, better than its description */
  if (raster && raster.colour && raster.kind !== "outline") colour = cssColor({ hex: raster.colour.hex, alpha: raster.colour.alpha });
  if (raster && raster.kind === "outline") colour = "";

  /* a line is a stroke with no room for a box of its own */
  const thin = Math.min(Number(layer.w) || 0, Number(layer.h) || 0) <= 1.5;
  const unread = Boolean(raster && raster.kind === "unknown" && solidOf(layer.fill));
  const stroke = artwork && !unread ? null : strokeOf(layer, raster);
  if (thin && stroke && !colour) {
    out.push("background-color: " + stroke.colour + ";");
  } else {
    if (colour) out.push("background-color: " + colour + ";");
    if (images.length) {
      out.push("background-image: " + images.join(", ") + ";");
      out.push("background-size: " + sizes.join(", ") + ";");
      out.push("background-position: center;");
      out.push("background-repeat: no-repeat;");
    }
    out.push(...(artwork && !unread ? [] : borderDecls(layer, raster, ctx, shadows)));
  }
  if (shadows.length) out.push("box-shadow: " + shadows.join(", ") + ";");
  return out.concat(effectDecls(layer, ctx));
}

function ownPaint(node: CodeNode, root: boolean, ctx: Ctx): string[] {
  const layer: any = node.layer;
  const out: string[] = [];
  if (!layer) {
    /* a row or column the layout added shows nothing of its own */
    if (!root) return out;
    /* the board: its own colour and picture */
    const board = ctx.board || {};
    if (board.background && board.background !== "transparent") out.push("background-color: " + String(board.background) + ";");
    if (typeof board.backgroundImage === "string" && board.backgroundImage) {
      if (/^data:/i.test(board.backgroundImage)) {
        out.push("background-image: url(\"" + ctx.source(board.backgroundImage, String(board.name || "画板")) + "\");");
        out.push("background-size: cover;", "background-position: center;", "background-repeat: no-repeat;");
      } else {
        out.push("background-image: " + board.backgroundImage + ";");
      }
    }
    return out;
  }
  if (layer.opacity != null && Number(layer.opacity) < 1) out.push("opacity: " + Math.round(Number(layer.opacity) * 100) / 100 + ";");
  if (node.rotate) out.push("transform: rotate(" + node.rotate + "deg);");
  if (layer.blend) out.push("mix-blend-mode: " + layer.blend + ";");
  if (node.kind === "text") return out;
  if (node.kind === "vector") {
    /* the artwork is in the inline SVG; a background would paint its bounding box */
    return out.concat(effectDecls(layer, ctx), ["overflow: visible;"]);
  }
  if (node.kind === "image") {
    const shadows: string[] = [];
    if (layer.shadow) shadows.push(ctx.css(layer.shadow));
    const radius = radiusOf(layer, null, ctx);
    if (radius) out.push("border-radius: " + radius + ";");
    if (!node.children.length && !node.backLayer) out.push("object-fit: " + fitOf(layer) + ";");
    else {
      /* a picture other elements sit on is painted as a background */
      out.push("background-image: url(\"" + ctx.source(layer.src, node.name) + "\");");
      out.push("background-size: " + backgroundSize(fitOf(layer)) + ";");
      out.push("background-position: center;", "background-repeat: no-repeat;");
    }
    out.push(...borderDecls(layer, null, ctx, shadows));
    if (shadows.length) out.push("box-shadow: " + shadows.join(", ") + ";");
    return out.concat(effectDecls(layer, ctx));
  }
  const radius = radiusOf(layer, node.raster, ctx);
  const paint = boxPaint(layer, node.raster, node.name, ctx);
  if (radius) paint.unshift("border-radius: " + radius + ";");
  return out.concat(paint);
}

/* how wide words are, counted from their characters: a character of a script
   written in squares takes one em, a Latin one a little more than half */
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

/* the lines a text is written in and how wide each of them is */
function textLines(node: CodeNode): { words: string[]; widths: number[] } {
  const text: any = (node.layer && node.layer.text) || {};
  const words: string[] = [""];
  const widths: number[] = [0];
  const add = (piece: string, size: number): void => {
    piece.split("\n").forEach((part, index) => {
      if (index) {
        words.push("");
        widths.push(0);
      }
      words[words.length - 1] += part;
      widths[widths.length - 1] += textWidth(part, size);
    });
  };
  if (hasRuns(node)) {
    (text.runs as any[]).forEach((run) => add(String((run && run.t) || ""), Number(run && run.size) || Number(text.size) || 12));
  } else {
    add(textOf(node.layer), Number(text.size) || 12);
  }
  return { words, widths };
}

function textDecls(node: CodeNode, lines: number, flowing: boolean, ctx: Ctx): string[] {
  const layer: any = node.layer;
  const text = layer.text;
  const out: string[] = [];
  const size = Number(text.size) || 12;
  const leading = Number(text.lineHeight) || size;
  out.push("color: " + cssColor(text.color) + ";");
  out.push("font-family: " + fontStack(text.family) + ";");
  out.push("font-size: " + ctx.len(size) + ";");
  out.push("font-weight: " + (text.weight || 400) + ";");
  out.push("line-height: " + ctx.line(leading, size) + ";");
  if (text.letterSpacing) out.push("letter-spacing: " + ctx.len(Number(text.letterSpacing)) + ";");
  if (text.align && text.align !== "left") out.push("text-align: " + text.align + ";");
  if (text.italic) out.push("font-style: italic;");
  if (text.decoration) out.push("text-decoration: " + ctx.css(String(text.decoration)) + ";");
  if (text.textCase) out.push("text-transform: " + text.textCase + ";");
  /* line breaks come from the design, not from the font that happens to be
     installed: the lines the design wrote stay as they are and one line stays
     one line. A line wider than its box is one the design wrapped itself, and
     those words wrap again at the width of the box. */
  if (text.clamp || flowing) out.push("white-space: pre-wrap;");
  else if (text.nowrap || lines > 1) out.push("white-space: pre;");
  else out.push("white-space: nowrap;");
  return out;
}

/* what a text box needs around its words to sit like the design: lines cut
   short, or words at the bottom or in the middle of the box */
function textStyle(node: CodeNode): string[] {
  const layer: any = node.layer;
  const text = layer.text;
  if (text.clamp) {
    return ["display: -webkit-box;", "-webkit-box-orient: vertical;", "-webkit-line-clamp: " + Number(text.clamp) + ";", "overflow: hidden;", "width: 100%;"];
  }
  if (layer.fixed && (text.alignV === "center" || text.alignV === "middle" || text.alignV === "bottom")) {
    return ["display: flex;", "flex-direction: column;", "justify-content: " + (text.alignV === "bottom" ? "flex-end" : "center") + ";", "width: 100%;", "height: 100%;"];
  }
  return [];
}

function propertyOf(decl: string): string {
  return decl.slice(0, decl.indexOf(":"));
}

/* the container's own paint wins over the paint of its background layer */
function mergeDecls(base: string[], own: string[]): string[] {
  const ownProps = new Set(own.map(propertyOf));
  return base.filter((decl) => !ownProps.has(propertyOf(decl))).concat(own);
}

function nodeDecls(node: CodeNode, parent: CodeNode | null, ctx: Ctx): string[] {
  const out: string[] = [];
  const layer: any = node.layer || {};
  const words = node.kind === "text" ? textOf(layer) : "";
  const text = words && layer.text ? layer.text : null;
  const measured = textLines(node);
  const lines = measured.words.length;
  const size = text ? Number(text.size) || 12 : 0;
  const leading = text ? Number(text.lineHeight) || size : 0;
  /* a line wider than its box is one the design wrapped to fit it */
  const flowing = Boolean(text) && !text.nowrap && !text.clamp && (lines > 1 || node.box.h >= leading * 1.6) &&
    measured.widths.some((width) => width > node.box.w * 1.15);
  /* the lines the words take once the long ones wrap */
  const shown = measured.widths.reduce((sum, width) => sum + Math.max(1, Math.ceil(width / Math.max(1, node.box.w) - 0.02)), 0);
  /* words that run past their box by a line or more are cut where the box ends,
     which is how the design shows them */
  const cut = Boolean(text) && Boolean(layer.fixed) && !text.nowrap && !text.clamp && shown * leading > node.box.h + leading * 0.9;

  /* size: a box keeps its own; a text box that was not fixed hugs its one line */
  const hug = Boolean(text) && !layer.fixed && !text.nowrap && lines === 1 && node.box.h < leading * 1.6;
  if (!node.cover) {
    if (!hug) out.push("width: " + ctx.len(node.box.w) + ";");
    if (!text || cut || Math.abs(lines * leading - node.box.h) > 1.5) out.push("height: " + ctx.len(node.box.h) + ";");
  }

  if (node.absolute) {
    out.push("position: absolute;");
    if (node.cover) out.push("inset: 0;");
    else if (parent) {
      out.push("left: " + ctx.len(node.box.x - parent.box.x) + ";");
      out.push("top: " + ctx.len(node.box.y - parent.box.y) + ";");
    }
  } else {
    out.push("position: relative;");
    if (parent && (parent.layout === "row" || parent.layout === "column")) out.push("flex-shrink: 0;");
    if (node.margin[0]) out.push("margin-top: " + ctx.len(node.margin[0]) + ";");
    if (node.margin[1]) out.push("margin-left: " + ctx.len(node.margin[1]) + ";");
    if (node.alignSelf) out.push("align-self: " + node.alignSelf + ";");
  }

  if (node.layout === "row" || node.layout === "column") {
    out.push("display: flex;");
    if (node.layout === "column") out.push("flex-direction: column;");
    if (node.gap) out.push("gap: " + ctx.len(node.gap) + ";");
    if (node.justify) out.push("justify-content: " + node.justify + ";");
    if (node.align) out.push("align-items: " + node.align + ";");
  } else if (node.layout === "grid") {
    out.push("display: grid;");
    out.push("grid-template-columns: " + node.tracks.map((track) => ctx.len(track)).join(" ") + ";");
    out.push("gap: " + ctx.len(node.gap) + (node.colGap === node.gap ? "" : " " + ctx.len(node.colGap)) + ";");
    out.push("justify-items: start;", "align-items: start;");
  }
  if (node.layout === "row" || node.layout === "column" || node.layout === "grid") {
    const [top, right, bottom, left] = node.padding;
    if (top || right || bottom || left) {
      out.push("padding: " + (top === right && right === bottom && bottom === left ? ctx.len(top) : [top, right, bottom, left].map(ctx.len).join(" ")) + ";");
    }
  }
  if (!parent) out.push("margin: 0 auto;");
  if (node.clip || cut) out.push("overflow: hidden;");
  if (layer.maskSrc) {
    const url = 'url("' + ctx.source(layer.maskSrc, node.name) + '")';
    out.push("-webkit-mask-image: " + url + ";", "mask-image: " + url + ";");
    out.push("-webkit-mask-size: 100% 100%;", "mask-size: 100% 100%;");
    out.push("-webkit-mask-repeat: no-repeat;", "mask-repeat: no-repeat;");
    out.push("-webkit-mask-position: center;", "mask-position: center;");
  }

  if (text) return out.concat(textDecls(node, lines, flowing, ctx));
  const base = node.backLayer ? boxPaint(node.backLayer, node.backRaster, node.name, ctx) : [];
  /* the container wears the absorbed shape's corners as well as its paint */
  if (node.backLayer) {
    const backRadius = radiusOf(node.backLayer, node.backRaster, ctx);
    if (backRadius) base.unshift("border-radius: " + backRadius + ";");
  }
  return out.concat(mergeDecls(base, ownPaint(node, !parent, ctx)));
}

/* ------------------------------ markup ------------------------------ */

function cleanSvg(markup: string): string {
  return String(markup || "").replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/\son[a-z-]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function attrsOf(list: Attr[], target: Syntax): string {
  let out = "";
  for (const attr of list) {
    const name = attr.name === "class" && target === "react" ? "className" : attr.name;
    if (target === "react") {
      if (!attr.code) {
        out += " " + name + '="' + esc(attr.value) + '"';
      } else {
        /* JSX expressions need braces; style and dangerouslySetInnerHTML always
           take an object literal, so their value gets one more brace pair */
        const value = String(attr.value);
        if (name === "style" || name === "dangerouslySetInnerHTML") out += " " + name + "={" + value + "}";
        else out += " " + name + "=" + (/^\{[\s\S]*\}$/.test(value) ? value : "{" + value + "}");
      }
    }
    else if (target === "vue" && attr.code) out += attr.name.indexOf("v-") === 0 ? " " + attr.name + '="' + esc(attr.value) + '"' : " :" + attr.name + '="' + esc(attr.value) + '"';
    else out += " " + attr.name + '="' + esc(attr.value) + '"';
  }
  return out;
}

function styleObject(decls: string[]): string {
  const parts: string[] = [];
  for (const decl of decls) {
    const at = decl.indexOf(":");
    const property = decl.slice(0, at).trim().replace(/-([a-z])/g, (_match, ch: string) => ch.toUpperCase());
    parts.push(property + ": " + JSON.stringify(decl.slice(at + 1).replace(/;$/, "").trim()));
  }
  return "{ " + parts.join(", ") + " }";
}

function styleAttr(decls: string[], target: Syntax): Attr {
  if (target === "react") return { name: "style", value: styleObject(decls), code: true };
  return { name: "style", value: decls.join(" ").replace(/\s+/g, " ").trim(), code: false };
}

function srcAttr(node: CodeNode, values: Map<CodeNode, Value> | null, ctx: Ctx): Attr {
  const value = values ? values.get(node) : undefined;
  /* an item of a list shows its own picture, or reads it from its data */
  if (value && value.bound) return { name: "src", value: value.src || "", code: true };
  return { name: "src", value: ctx.source(pictureOf(node, value), node.name), code: false };
}

/* the picture of an element, or of its counterpart in the list item being shown */
function pictureOf(node: CodeNode, value: Value | undefined): string {
  if (value && value.node) return shownPicture(value.node.layer, value.node.raster) || shownPicture(value.node.backLayer, value.node.backRaster);
  if (value && value.src) return value.src;
  const layer: any = node.layer || {};
  if (node.kind === "text") return textOf(layer) ? "" : layer.textSrc || "";
  if (node.kind === "vector" && layer.svg) return "";
  return shownPicture(layer, node.raster) || shownPicture(node.backLayer, node.backRaster);
}

function runHtml(run: any, ctx: Ctx, target: Syntax): string {
  const decls: string[] = ["font-size: " + ctx.len(Number(run.size) || 12) + ";", "font-weight: " + (run.weight || 400) + ";", "font-family: " + fontStack(run.family) + ";"];
  if (run.italic) decls.push("font-style: italic;");
  if (run.letterSpacing) decls.push("letter-spacing: " + ctx.len(Number(run.letterSpacing)) + ";");
  if (run.textCase) decls.push("text-transform: " + run.textCase + ";");
  if (run.decoration) decls.push("text-decoration: " + ctx.css(String(run.decoration)) + ";");
  if (run.color) decls.push("color: " + cssColor(run.color) + ";");
  const words = String(run.t == null ? "" : run.t);
  const body = target === "react" ? "{" + JSON.stringify(words) + "}" : esc(words);
  const style = target === "react" ? "{" + styleObject(decls) + "}" : '"' + esc(decls.join(" ")) + '"';
  return "<span style=" + style + ">" + body + "</span>";
}

function textWords(node: CodeNode, ctx: Ctx, values: Map<CodeNode, Value> | null, target: Syntax): string {
  if (hasRuns(node)) return (node.layer.text.runs as any[]).map((run) => runHtml(run, ctx, target)).join("");
  const value = values ? values.get(node) : undefined;
  /* an item of a list says its own words, or reads them from its data */
  if (value && value.bound) return target === "vue" ? "{{ " + value.text + " }}" : "{" + value.text + "}";
  const words = value && value.node ? textOf(value.node.layer) : value && value.text != null ? value.text : textOf(node.layer);
  if (target === "react") return "{" + JSON.stringify(words) + "}";
  return esc(words);
}

/* The words go straight between their tags: the box keeps line breaks, so a
   newline or indentation around them would be shown. */
function textInner(node: CodeNode, ctx: Ctx, values: Map<CodeNode, Value> | null, target: Syntax): string {
  const words = textWords(node, ctx, values, target);
  const wrap = textStyle(node);
  if (!wrap.length) return words;
  return "<div" + attrsOf([styleAttr(wrap, target)], target) + ">" + words + "</div>";
}

const LAYOUT_DECL = /^(position|top|right|bottom|left|inset|inset-[a-z]+|z-index|width|height|min-width|min-height|max-width|max-height|margin(-[a-z]+)?|flex|flex-[a-z]+|align-self|order):/;

function layoutOnly(decls: string[]): string[] {
  return decls.filter((decl) => LAYOUT_DECL.test(decl));
}

function firstText(node: CodeNode): CodeNode | null {
  if (speaks(node)) return node;
  for (const child of node.children) {
    const hit = firstText(child);
    if (hit) return hit;
  }
  return null;
}

function firstPicture(node: CodeNode): CodeNode | null {
  if (node.kind !== "text" && pictureOf(node, undefined)) return node;
  for (const child of node.children) {
    const hit = firstPicture(child);
    if (hit) return hit;
  }
  return null;
}

function componentAttr(name: string, value: string, target: Syntax, bound: boolean): string {
  if (!bound) return name + '="' + esc(value) + '"';
  return target === "vue" ? ":" + name + '="' + esc(value) + '"' : name + "={" + value + "}";
}

function componentTag(node: CodeNode, ctx: Ctx, target: Syntax, values: Map<CodeNode, Value> | null, mapping: ComponentCodeMap): string {
  const framework: CodeFramework = target === "vue" ? "vue" : "react";
  const info = mapping.targets[framework];
  if (!info || !info.component || !info.importPath) return "";
  const line = info.importKind === "named"
    ? "import { " + info.component + " } from " + JSON.stringify(info.importPath) + ";"
    : "import " + info.component + " from " + JSON.stringify(info.importPath) + ";";
  ctx.imports.set(line, line);
  const attrs: string[] = [];
  let children = "";
  for (const rule of mapping.props) {
    if (rule.source === "text") {
      const textNode = firstText(node);
      if (!textNode) continue;
      const value = values ? values.get(textNode) : undefined;
      const bound = Boolean(value && value.bound);
      const words = bound && value ? String(value.text || "") : textOf(textNode.layer);
      if (!words) continue;
      if (rule.prop) attrs.push(componentAttr(rule.prop, words, target, bound));
      else children = bound
        ? (target === "vue" ? "{{ " + words + " }}" : "{" + words + "}")
        : (target === "vue" ? esc(words) : "{" + JSON.stringify(words) + "}");
    } else if (rule.source === "image") {
      const picture = firstPicture(node);
      if (!picture) continue;
      const value = values ? values.get(picture) : undefined;
      const bound = Boolean(value && value.bound);
      const src = bound && value ? String(value.src || "") : ctx.source(pictureOf(picture, value), picture.name);
      if (!src) continue;
      attrs.push(componentAttr(rule.prop || "src", src, target, bound));
    } else if (rule.prop) {
      attrs.push(componentAttr(rule.prop, rule.value || "", target, false));
    }
  }
  const attrText = attrs.length ? " " + attrs.join(" ") : "";
  const tag = info.component;
  const usage = children
    ? "<" + tag + attrText + ">" + children + "</" + tag + ">"
    : "<" + tag + attrText + " />";
  const hit = ctx.hits.get(mapping.structureHash) || { name: mapping.componentName, count: 0 };
  hit.count += 1;
  ctx.hits.set(mapping.structureHash, hit);
  return usage;
}

function wrapComponent(node: CodeNode, ctx: Ctx, target: Syntax, depth: number, tag: string, extra: Attr[]): string {
  const pad = indent(depth);
  const decls = layoutOnly(nodeDecls(node, ctx.parents.get(node) || null, ctx));
  const attrs: Attr[] = [];
  if (decls.length) {
    if (ctx.tailwindClasses) attrs.push({ name: "class", value: tailwindOf(decls), code: false });
    else attrs.push(styleAttr(decls, target));
  }
  for (const item of extra) attrs.push(item);
  if (!attrs.length) return pad + tag + "\n";
  return pad + "<div" + attrsOf(attrs, target) + ">\n" + indent(depth + 1) + tag + "\n" + pad + "</div>\n";
}

function emit(node: CodeNode, ctx: Ctx, target: Syntax, depth: number, values: Map<CodeNode, Value> | null, index: number, extra: Attr[]): string {
  const pad = indent(depth);
  const mapping = ctx.components && node.signature ? ctx.components.get(node.signature) : undefined;
  if (mapping && (target === "vue" || target === "react")) {
    const tag = componentTag(node, ctx, target, values, mapping);
    if (tag) return wrapComponent(node, ctx, target, depth, tag, extra);
    ctx.warnings.add("组件映射「" + mapping.componentName + "」缺少 " + (target === "vue" ? "Vue" : "React") + " 的组件名或导入路径，已回退原始代码");
  }
  const layer: any = node.layer || {};
  const classes = ctx.tailwindClasses ? ctx.tailwindClasses.get(node) || "" : node.className;
  const attr: Attr[] = classes ? [{ name: "class", value: classes, code: false }] : [];
  if (target === "preview") attr.push({ name: "data-node", value: index > 0 ? node.id + "@" + index : node.id, code: false });
  for (const item of extra) attr.push(item);

  /* a picture nobody sits on stays a picture element */
  const picture = (node.kind === "image" || (node.kind === "text" && !textOf(layer))) && !node.children.length && !node.backLayer;
  if (picture) {
    attr.push(srcAttr(node, values, ctx));
    attr.push({ name: "alt", value: String(layer.name || ""), code: false });
    return pad + "<img" + attrsOf(attr, target) + " />\n";
  }
  /* an item of a list that shows another picture as its background says so inline */
  const shown = values ? values.get(node) : undefined;
  const shownSrc = pictureOf(node, shown);
  if (!picture && shown && shownSrc && (shown.bound || shownSrc !== pictureOf(node, undefined))) {
    if (shown.bound && target === "vue") attr.push({ name: "style", value: "{ backgroundImage: 'url(' + " + shown.src + " + ')' }", code: true });
    else if (shown.bound) attr.push({ name: "style", value: '{ backgroundImage: "url(" + ' + shown.src + ' + ")" }', code: true });
    else attr.push({ name: "style", value: 'background-image: url("' + ctx.source(shownSrc, node.name) + '");', code: false });
  }
  if (node.kind === "text") return pad + "<div" + attrsOf(attr, target) + ">" + textInner(node, ctx, values, target) + "</div>\n";
  let inner = "";
  if (node.kind === "vector" && layer.svg) {
    const svg = '<svg viewBox="0 0 ' + (layer.vw || node.box.w) + " " + (layer.vh || node.box.h) + '" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true" style="display:block;overflow:visible">' + cleanSvg(layer.svg) + "</svg>";
    if (target === "react") attr.push({ name: "dangerouslySetInnerHTML", value: "{ __html: " + JSON.stringify(svg) + " }", code: true });
    else inner = indent(depth + 1) + svg + "\n";
  } else {
    inner = emitChildren(node, ctx, target, depth + 1, values);
  }
  if (!inner) return pad + "<div" + attrsOf(attr, target) + "></div>\n";
  return pad + "<div" + attrsOf(attr, target) + ">\n" + inner + pad + "</div>\n";
}

/* For every element of the template, the same element in the list item being
   shown: its words, its picture, and the items of the lists inside it. */
function listValues(template: CodeNode, item: CodeNode): Map<CodeNode, Value> {
  const out = new Map<CodeNode, Value>();
  const from = everyNode(template);
  const to = everyNode(item);
  from.forEach((node, index) => {
    if (to[index]) out.set(node, { node: to[index] });
  });
  return out;
}

function listData(node: CodeNode, ctx: Ctx): ListData {
  const known = ctx.lists.get(node);
  if (known) return known;
  const info = node.list as ListInfo;
  const template = node.children[0];
  const shape = leaves(template);
  const shapes = info.items.map((item) => leaves(item));
  const fields: Field[] = [];
  let texts = 0;
  let pictures = 0;
  shape.forEach((leaf, index) => {
    const isText = speaks(leaf);
    /* text made of differently styled runs is kept as it is */
    if (isText && hasRuns(leaf)) return;
    const values = info.items.map((_item, at) => (isText ? textOf(shapes[at][index].layer) : pictureOf(shapes[at][index], undefined)));
    if (values.every((value) => value === values[0])) return;
    const words = wordsOf(leaf.name);
    const name = words.length ? camel(words) : isText ? "value" + (texts += 1) : "picture" + (pictures += 1);
    fields.push({ name, kind: isText ? "text" : "src", leaf });
  });
  const data: ListData = { name: "list" + (ctx.lists.size + 1), fields, rows: [], repeat: fields.length ? 0 : info.count };
  if (fields.length) {
    data.rows = info.items.map((_item, at) => {
      const row: Record<string, string> = {};
      fields.forEach((field, index) => {
        const leaf = shapes[at][index];
        row[field.name] = field.kind === "text" ? textOf(leaf.layer) : ctx.source(pictureOf(leaf, undefined), leaf.name);
      });
      return row;
    });
  }
  ctx.lists.set(node, data);
  return data;
}

function emitChildren(node: CodeNode, ctx: Ctx, target: Syntax, depth: number, values: Map<CodeNode, Value> | null): string {
  /* inside an item of a list, the lists of the template show that item's items */
  const peer = values ? values.get(node) : undefined;
  const info = peer && peer.node && peer.node.list ? peer.node.list : node.list;
  if (!info) {
    let out = "";
    for (const kid of node.children) out += emit(kid, ctx, target, depth, values, 0, []);
    return out;
  }
  const template = node.children[0];
  if (target === "html" || target === "preview") {
    /* plain markup repeats every item with its own words */
    let out = "";
    info.items.forEach((item, index) => {
      out += emit(template, ctx, target, depth, listValues(template, item), index, []);
    });
    return out;
  }
  const data = listData(node, ctx);
  const bound = new Map<CodeNode, Value>();
  data.fields.forEach((field) => {
    bound.set(field.leaf, field.kind === "text" ? { text: "item." + field.name, bound: true } : { src: "item." + field.name, bound: true });
  });
  if (target === "vue") {
    const loop = data.fields.length
      ? [{ name: "v-for", value: "(item, index) in " + data.name, code: true }, { name: "key", value: "index", code: true }]
      : [{ name: "v-for", value: "index in " + data.repeat, code: true }, { name: "key", value: "index", code: true }];
    return emit(template, ctx, target, depth, bound, 0, loop);
  }
  const head = data.fields.length ? data.name + ".map((item, index) => (" : "Array.from({ length: " + data.repeat + " }, (_, index) => (";
  return indent(depth) + "{" + head + "\n" + emit(template, ctx, target, depth + 1, bound, 0, [{ name: "key", value: "index", code: true }]) + indent(depth) + "))}\n";
}

/* ------------------------------ sheets ------------------------------ */

function nameClasses(root: CodeNode, nodes: CodeNode[]): void {
  const taken = new Set<string>(["board"]);
  const counters: Record<string, number> = {};
  root.className = "board";
  for (const node of nodes) {
    if (node === root) continue;
    const words = wordsOf(node.name);
    let base = words.join("-").slice(0, 32);
    if (base.length < 2 || words.every((word) => /^[0-9a-f]{4,}$/i.test(word))) base = "";
    if (!base) {
      const kind = FALLBACK[node.kind] || "shape";
      counters[kind] = (counters[kind] || 0) + 1;
      base = kind + "-" + counters[kind];
    }
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = base + "-" + n;
    taken.add(name);
    node.className = name;
  }
}

function stylesheet(nodes: CodeNode[], parents: Map<CodeNode, CodeNode | null>, ctx: Ctx, title: string): string {
  /* elements that look the same share one rule */
  const groups = new Map<string, { decls: string[]; nodes: CodeNode[] }>();
  for (const node of nodes) {
    const decls = nodeDecls(node, parents.get(node) || null, ctx);
    if (!decls.length) continue;
    const key = decls.join("\n");
    const group = groups.get(key);
    if (group) group.nodes.push(node);
    else groups.set(key, { decls, nodes: [node] });
  }
  const out: string[] = ["/* " + title + " */", "* { box-sizing: border-box; margin: 0; padding: 0; }", "img, svg { display: block; }", ""];
  groups.forEach((group) => {
    const names = group.nodes.map((node) => node.name).filter(Boolean);
    const label = names.length ? names.slice(0, 6).join(" · ") + (names.length > 6 ? " 等 " + names.length + " 个" : "") : KIND_LABEL[group.nodes[0].kind] || "";
    out.push("/* " + label + " */");
    out.push(group.nodes.map((node) => "." + node.className).join(",\n") + " {");
    for (const decl of group.decls) out.push("  " + decl);
    out.push("}", "");
  });
  return out.join("\n");
}

function listsScript(lists: ListData[]): string {
  return lists.filter((list) => list.rows.length).map((list) => {
    return "const " + list.name + " = [\n" + list.rows.map((row) => "  " + JSON.stringify(row)).join(",\n") + "\n];";
  }).join("\n\n");
}

function readmeOf(draft: CodeDraft, pictures: number): string {
  const found = draft.stats;
  const layout = draft.layout === "absolute"
    ? "绝对定位，每个元素按设计稿坐标定位"
    : "自动布局，识别出 " + found.rows + " 个行、" + found.columns + " 个列、" + found.grids + " 个网格、" + found.lists + " 组重复列表，" + found.absolute + " 个元素因重叠或旋转保持绝对定位";
  const component = draft.component;
  return [
    "# " + draft.board + " · 整页代码",
    "",
    "- 设计稿：" + draft.board + "（" + draft.width + " × " + draft.height + "）",
    "- 布局：" + layout,
    "- 单位：" + draft.unit,
    "- 元素：" + found.elements + " 个（文本 " + found.texts + "，图片 " + found.images + "）",
    "",
    "## 文件",
    "",
    "- `index.html` + `index.css`（同 `styles.css`）：纯 HTML / CSS，浏览器直接打开",
    "- `" + component + ".vue`：Vue 3 单文件组件（`<script setup>`）",
    "- `" + component + ".jsx` + `" + component + ".css`：React 组件",
    "- `index.tailwind.html`、`" + component + ".tailwind.vue`、`" + component + ".tailwind.jsx`：同一页的 Tailwind 工具类版本",
    "- `tokens.css` + `tailwind.config.js`：颜色、字体、字号、字重、行高、圆角、阴影、间距变量",
    ...(pictures ? ["- `assets/`：设计稿里的 " + pictures + " 张图片"] : []),
    "",
    "## 使用",
    "",
    "- HTML：`index.html` 直接打开；Tailwind 版 `index.tailwind.html` 用浏览器打开即可（通过 CDN 运行），但要和 `tokens.css` 放在同一目录。",
    "- Vue：把 `" + component + ".vue` 和 `assets/` 放进组件目录，在页面里引入。",
    "- React：把 `" + component + ".jsx`、`" + component + ".css` 和 `assets/` 放进组件目录，在页面里引入。",
    "- Tailwind：`" + component + ".tailwind.vue` / `" + component + ".tailwind.jsx` 不写样式块，构建时引入 `tokens.css` 和 `tailwind.config.js`。",
    "- 设计 token：`tokens.css` 定义 CSS 变量，`tailwind.config.js` 把同一批变量映射成 Tailwind 主题。",
    "- CSS 版页面已自动链接 `tokens.css`；在 Vue / React 项目里使用时，请在入口引入 `tokens.css`，否则颜色变量没有值。",
    "",
    "## 说明",
    "",
    "- 代码只描述设计稿里有的内容，不含交互；事件和状态需要自己接。",
    "- 字体使用设计稿里的字体名并带回退栈；用了专用字体时请自己引入 `@font-face`。",
    "- 自动布局是按位置推断的，改文字或加元素前先看一眼结构；要像素级还原时在 LanhuCraft 里切到「绝对定位」重新生成。",
    ...draft.warnings.map((warning) => "- " + warning),
    ""
  ].join("\n");
}

/* ------------------------------ entry ------------------------------ */

function extOf(src: string): string {
  const mime = /^data:([^;,]+)/i.exec(src);
  return (mime && EXTENSIONS[mime[1].toLowerCase()]) || "png";
}

/* the path a picture takes inside a code package, named after its layer */
export function assetPath(layerName: unknown, ext: string, taken: string[]): string {
  const words = wordsOf(layerName);
  const joined = words.join("-").slice(0, 40);
  const base = joined && !words.every((word) => /^[0-9a-f]{4,}$/i.test(word)) ? joined : "image";
  let file = "assets/" + base + "." + ext;
  for (let n = 2; taken.indexOf(file) >= 0; n += 1) file = "assets/" + base + "-" + n + "." + ext;
  return file;
}

/* Names the pictures of a design: data addresses become files, remote addresses
   stay and are noted for the download. Without a file list the address is left
   as it is, which is what the live preview needs. */
function sourceTaker(files: CodeAsset[] | null): Ctx["source"] {
  const known = new Map<string, string>();
  const taken = new Set<string>();
  return (src: string, name: string): string => {
    if (!src) return "";
    if (!/^data:/i.test(src)) {
      if (files && !known.has(src)) {
        known.set(src, src);
        files.push({ name: "", layerName: name, src, inline: false });
      }
      return src;
    }
    if (!files) return src;
    const found = known.get(src);
    if (found) return found;
    const file = assetPath(name, extOf(src), Array.from(taken));
    taken.add(file);
    known.set(src, file);
    files.push({ name: file, layerName: name, src, inline: true });
    return file;
  };
}

function unitScale(unit: CodeUnit, boardWidth: number, rootFontSize: number): number {
  if (unit === "rem") return 1 / rootFontSize;
  if (unit === "vw") return 100 / boardWidth;
  if (unit === "rpx") return 750 / boardWidth;
  return 1;
}

/* lengths inside a CSS string a design tool wrote whole (a gradient, a shadow,
   a corner list) change units like every other length */
function scaleCss(text: string, scale: number, unit: CodeUnit): string {
  return String(text || "").replace(/(-?\d+(?:\.\d+)?)px\b/g, (_match, digits: string) => fmt(Number(digits) * scale) + unit);
}

function makeContext(board: any, unit: CodeUnit, scale: number, files: CodeAsset[] | null, tailwindClasses: Map<CodeNode, string> | null = null, components: Map<string, ComponentCodeMap> | null = null): Ctx {
  return {
    len: (px) => fmt(px * scale) + unit,
    css: (text) => scaleCss(text, scale, unit),
    line: (lineHeight, fontSize) => (unit === "px" ? fmt(lineHeight) + "px" : fontSize > 0 ? fmt(lineHeight / fontSize) : "normal"),
    source: sourceTaker(files),
    lists: new Map<CodeNode, ListData>(),
    board,
    tailwindClasses,
    components,
    imports: new Map(),
    hits: new Map(),
    parents: new Map(),
    warnings: new Set()
  };
}

/* ------------------------------ tokens ------------------------------ */

interface TokenBucket {
  value: string;
  count: number;
  layers: string[];
}

function addToken(map: Map<string, TokenBucket>, value: string, layer: string): void {
  const text = String(value == null ? "" : value).trim();
  if (!text || text === "0" || text === "0px" || text === "normal" || text === "auto" || text === "transparent") return;
  const key = text.toLowerCase();
  const hit = map.get(key);
  if (hit) {
    hit.count += 1;
    if (layer && hit.layers.length < 6 && hit.layers.indexOf(layer) < 0) hit.layers.push(layer);
    return;
  }
  map.set(key, { value: text, count: 1, layers: layer ? [layer] : [] });
}

function parseColorText(text: string): any {
  const value = String(text || "").trim();
  if (/^#[0-9a-f]{3,8}$/i.test(value)) {
    const raw = value.slice(1);
    const full = raw.length === 3 || raw.length === 4
      ? raw.split("").map((ch) => ch + ch).join("")
      : raw;
    return { hex: "#" + full.slice(0, 6), alpha: full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1 };
  }
  const match = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (!match) return null;
  const parts = match[1].split(",").map((part) => part.trim());
  if (parts.length < 3) return null;
  const channel = (part: string) => Math.max(0, Math.min(255, Math.round(Number(part) || 0)));
  const hex = "#" + [channel(parts[0]), channel(parts[1]), channel(parts[2])]
    .map((part) => part.toString(16).padStart(2, "0")).join("");
  return { hex, alpha: parts[3] == null ? 1 : Math.max(0, Math.min(1, Number(parts[3]) || 0)) };
}

function layerColors(layer: any): any[] {
  const out: any[] = [];
  if (!layer) return out;
  if (layer.fill) out.push(layer.fill);
  if (Array.isArray(layer.fills)) {
    for (const fill of layer.fills) {
      if (!fill) continue;
      if (fill.solid) out.push(fill.solid);
      else if (fill.hex) out.push(fill);
    }
  }
  if (layer.text && layer.text.color) out.push(layer.text.color);
  if (layer.border && layer.border.color) out.push(layer.border.color);
  if (typeof layer.shadow === "string") {
    const found = layer.shadow.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) || [];
    for (const text of found) {
      const color = parseColorText(text);
      if (color) out.push(color);
    }
  }
  return out;
}

function radiusValue(layer: any): string {
  if (!layer) return "";
  const source = layer.clipBox && layer.clipBox.radius != null ? layer.clipBox : layer;
  const radius = source.radius;
  if (typeof radius === "number") return radius > 0 ? fmt(radius) + "px" : "";
  const text = String(radius == null ? "" : radius).trim();
  return text && text !== "0" && text !== "0px" ? text : "";
}

function colorSlug(value: string): string {
  const hex = /^#([0-9a-f]{6})/i.exec(value);
  if (hex) return hex[1].toLowerCase();
  const rgba = /^rgba?\(([^)]+)\)/i.exec(value);
  if (rgba) {
    const parts = rgba[1].split(",").map((part) => part.trim());
    const body = parts.slice(0, 3).map((part) => Math.max(0, Math.min(255, Math.round(Number(part) || 0))).toString(16).padStart(2, "0")).join("");
    return body + (parts[3] == null ? "" : "-" + Math.round(Number(parts[3]) * 100));
  }
  return "value";
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let n = 2; used.has(name); n += 1) name = base + "-" + n;
  used.add(name);
  return name;
}

function tokenList(map: Map<string, TokenBucket>, kind: CodeToken["kind"], prefix: string, slug: (value: string, index: number) => string): CodeToken[] {
  const used = new Set<string>();
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .map((item, index) => ({
      name: uniqueName("--" + prefix + "-" + slug(item.value, index), used),
      value: item.value,
      kind,
      count: item.count,
      layers: item.layers
    }));
}

function collectTokens(tree: { root: CodeNode; nodes: CodeNode[] }, title: string): CodeTokens {
  const colors = new Map<string, TokenBucket>();
  const fonts = new Map<string, TokenBucket>();
  const sizes = new Map<string, TokenBucket>();
  const weights = new Map<string, TokenBucket>();
  const leadings = new Map<string, TokenBucket>();
  const radii = new Map<string, TokenBucket>();
  const shadows = new Map<string, TokenBucket>();
  const spacing = new Map<string, TokenBucket>();

  for (const node of tree.nodes) {
    const layer: any = node.layer || {};
    for (const color of layerColors(layer)) addToken(colors, cssColor(color), node.name);
    for (const color of layerColors(node.backLayer)) addToken(colors, cssColor(color), node.name);
    const text = layer.text;
    if (text) {
      if (text.family) addToken(fonts, String(text.family), node.name);
      if (Number(text.size) > 0) addToken(sizes, fmt(Number(text.size)) + "px", node.name);
      if (Number(text.weight) > 0) addToken(weights, String(Number(text.weight)), node.name);
      if (Number(text.lineHeight) > 0) addToken(leadings, fmt(Number(text.lineHeight)) + "px", node.name);
    }
    const radius = radiusValue(layer);
    if (radius) addToken(radii, radius, node.name);
    if (typeof layer.shadow === "string") addToken(shadows, layer.shadow.replace(/;\s*$/, ""), node.name);
    if (node.gap > 0) addToken(spacing, fmt(node.gap) + "px", node.name);
    if (node.colGap > 0) addToken(spacing, fmt(node.colGap) + "px", node.name);
    for (const value of node.padding) if (value > 0) addToken(spacing, fmt(value) + "px", node.name);
    for (const value of node.margin) if (value > 0) addToken(spacing, fmt(value) + "px", node.name);
  }

  const tokens: CodeTokens = {
    colors: tokenList(colors, "color", "color", (value) => colorSlug(value)),
    fonts: tokenList(fonts, "font", "font-family", (value) => wordsOf(value).join("-") || "base"),
    sizes: tokenList(sizes, "size", "font-size", (value) => value.replace(/[^0-9.]+/g, "") || "base"),
    weights: tokenList(weights, "weight", "font-weight", (value) => value.replace(/[^0-9]+/g, "") || "base"),
    leadings: tokenList(leadings, "leading", "line-height", (value) => value.replace(/[^0-9.]+/g, "") || "base"),
    radii: tokenList(radii, "radius", "radius", (value) => value.replace(/[^0-9.]+/g, "") || "base"),
    shadows: tokenList(shadows, "shadow", "shadow", (_value, index) => String(index + 1)),
    spacing: tokenList(spacing, "space", "space", (value) => value.replace(/[^0-9.]+/g, "") || "base"),
    css: "",
    tailwind: ""
  };
  tokens.css = tokensCss(title, tokens);
  tokens.tailwind = tokensTailwind(tokens);
  return tokens;
}

function commentSafe(value: unknown): string {
  return String(value == null ? "" : value).replace(/\*\//g, "* /");
}

function tokensCss(title: string, tokens: CodeTokens): string {
  const out: string[] = ["/* Design tokens · " + commentSafe(title) + " */", ":root {"];
  const group = (label: string, list: CodeToken[]): void => {
    if (!list.length) return;
    out.push("", "  /* " + label + " */");
    for (const token of list) {
      const uses = token.layers.length ? "  /* " + token.layers.slice(0, 3).map(commentSafe).join(" · ") + (token.layers.length > 3 ? " 等" : "") + " */" : "";
      out.push("  " + token.name + ": " + token.value + ";" + uses);
    }
  };
  group("颜色", tokens.colors);
  group("字体", tokens.fonts);
  group("字号", tokens.sizes);
  group("字重", tokens.weights);
  group("行高", tokens.leadings);
  group("圆角", tokens.radii);
  group("阴影", tokens.shadows);
  group("间距", tokens.spacing);
  out.push("}", "");
  return out.join("\n");
}

function tokensTailwind(tokens: CodeTokens): string {
  const lines: string[] = [
    "/** @type {import('tailwindcss').Config} */",
    "module.exports = {",
    "  theme: {",
    "    extend: {"
  ];
  const section = (key: string, list: Array<[string, string]>): void => {
    if (!list.length) return;
    lines.push("      " + key + ": {");
    for (const [name, value] of list) lines.push("        " + JSON.stringify(name) + ": " + value + ",");
    lines.push("      },");
  };
  section("colors", tokens.colors.map((token) => [token.name.replace(/^--color-/, ""), JSON.stringify("var(" + token.name + ")")]));
  section("fontFamily", tokens.fonts.map((token) => [token.name.replace(/^--font-family-/, ""), JSON.stringify([token.value, "sans-serif"])]));
  section("fontSize", tokens.sizes.map((token) => [token.name.replace(/^--font-size-/, ""), JSON.stringify(token.value)]));
  section("fontWeight", tokens.weights.map((token) => [token.name.replace(/^--font-weight-/, ""), JSON.stringify(token.value)]));
  section("lineHeight", tokens.leadings.map((token) => [token.name.replace(/^--line-height-/, ""), JSON.stringify(token.value)]));
  section("borderRadius", tokens.radii.map((token) => [token.name.replace(/^--radius-/, ""), JSON.stringify(token.value)]));
  section("boxShadow", tokens.shadows.map((token) => [token.name.replace(/^--shadow-/, ""), JSON.stringify(token.value)]));
  section("spacing", tokens.spacing.map((token) => [token.name.replace(/^--space-/, ""), JSON.stringify(token.value)]));
  lines.push("    }", "  }", "};", "");
  return lines.join("\n");
}

function applyColorTokens(css: string, tokens: CodeTokens): string {
  let out = css;
  const colors = tokens.colors.slice().sort((a, b) => b.value.length - a.value.length);
  for (const token of colors) {
    const escaped = token.value.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
    out = out.replace(new RegExp("(?<![0-9a-f])" + escaped + "(?![0-9a-f])", "gi"), "var(" + token.name + ")");
  }
  return out;
}

/* ------------------------------ tailwind ------------------------------ */

function twArb(value: string): string {
  return "[" + String(value || "").trim().replace(/\s+/g, "_") + "]";
}

function twBox(kind: "p" | "m", value: string): string[] {
  const parts = String(value || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const at = (side: string, item: string) => kind + side + "-" + twArb(item);
  if (parts.length === 1) return [at("", parts[0])];
  if (parts.length === 2) return [at("y", parts[0]), at("x", parts[1])];
  if (parts.length === 3) return [at("t", parts[0]), at("x", parts[1]), at("b", parts[2])];
  return [at("t", parts[0]), at("r", parts[1]), at("b", parts[2]), at("l", parts[3])];
}

function twBorderWidth(value: string): string[] {
  const parts = String(value || "").trim().split(/\s+/).filter(Boolean);
  const at = (side: string, item: string) => "border" + side + "-" + twArb(item);
  if (!parts.length) return [];
  if (parts.length === 1) return [parts[0] === "1px" ? "border" : at("", parts[0])];
  if (parts.length === 2) return [at("y", parts[0]), at("x", parts[1])];
  if (parts.length === 3) return [at("t", parts[0]), at("x", parts[1]), at("b", parts[2])];
  return [at("t", parts[0]), at("r", parts[1]), at("b", parts[2]), at("l", parts[3])];
}

function tailwindOf(decls: string[]): string {
  const out: string[] = [];
  const push = (value: string): void => {
    if (value && out.indexOf(value) < 0) out.push(value);
  };
  const color = (value: string): string => (value === "transparent" ? "transparent" : twArb(value));
  const mapValue = (value: string, table: Record<string, string>, fallback: string): string => table[value] || fallback + twArb(value);

  for (const decl of decls) {
    const at = decl.indexOf(":");
    if (at < 0) continue;
    const prop = decl.slice(0, at).trim();
    const value = decl.slice(at + 1).replace(/;\s*$/, "").trim();
    if (!value) continue;
    switch (prop) {
      case "width": push("w-" + twArb(value)); break;
      case "height": push("h-" + twArb(value)); break;
      case "min-width": push("min-w-" + twArb(value)); break;
      case "max-width": push("max-w-" + twArb(value)); break;
      case "min-height": push("min-h-" + twArb(value)); break;
      case "max-height": push("max-h-" + twArb(value)); break;
      case "position":
        push(mapValue(value, { absolute: "absolute", relative: "relative", fixed: "fixed", sticky: "sticky", static: "static" }, ""));
        break;
      case "inset":
        push(value === "0" ? "inset-0" : "inset-" + twArb(value));
        break;
      case "left": push("left-" + twArb(value)); break;
      case "top": push("top-" + twArb(value)); break;
      case "right": push("right-" + twArb(value)); break;
      case "bottom": push("bottom-" + twArb(value)); break;
      case "display":
        push(mapValue(value, { flex: "flex", grid: "grid", block: "block", "inline-block": "inline-block", "inline-flex": "inline-flex", none: "hidden" }, ""));
        break;
      case "flex-direction":
        push(mapValue(value, { column: "flex-col", "column-reverse": "flex-col-reverse", row: "flex-row", "row-reverse": "flex-row-reverse" }, ""));
        break;
      case "flex-wrap":
        push(mapValue(value, { wrap: "flex-wrap", nowrap: "flex-nowrap", "wrap-reverse": "flex-wrap-reverse" }, ""));
        break;
      case "flex-shrink":
        push(value === "0" ? "shrink-0" : "shrink-" + twArb(value));
        break;
      case "flex-grow":
        push(value === "0" ? "grow-0" : "grow-" + twArb(value));
        break;
      case "justify-content":
        push(mapValue(value, {
          "space-between": "justify-between", "space-around": "justify-around", "space-evenly": "justify-evenly",
          center: "justify-center", "flex-start": "justify-start", "flex-end": "justify-end", start: "justify-start", end: "justify-end"
        }, "justify-"));
        break;
      case "align-items":
        push(mapValue(value, {
          center: "items-center", "flex-start": "items-start", "flex-end": "items-end", start: "items-start", end: "items-end",
          stretch: "items-stretch", baseline: "items-baseline"
        }, "items-"));
        break;
      case "align-self":
        push(mapValue(value, {
          center: "self-center", "flex-start": "self-start", "flex-end": "self-end", start: "self-start", end: "self-end",
          stretch: "self-stretch", auto: "self-auto"
        }, "self-"));
        break;
      case "gap": push("gap-" + twArb(value)); break;
      case "row-gap": push("gap-y-" + twArb(value)); break;
      case "column-gap": push("gap-x-" + twArb(value)); break;
      case "padding": for (const item of twBox("p", value)) push(item); break;
      case "padding-top": push("pt-" + twArb(value)); break;
      case "padding-right": push("pr-" + twArb(value)); break;
      case "padding-bottom": push("pb-" + twArb(value)); break;
      case "padding-left": push("pl-" + twArb(value)); break;
      case "margin": for (const item of twBox("m", value)) push(item); break;
      case "margin-top": push("mt-" + twArb(value)); break;
      case "margin-right": push("mr-" + twArb(value)); break;
      case "margin-bottom": push("mb-" + twArb(value)); break;
      case "margin-left": push("ml-" + twArb(value)); break;
      case "background-color": push("bg-" + color(value)); break;
      case "background-image": push("bg-" + twArb(value)); break;
      case "background-size":
        push({ cover: "bg-cover", contain: "bg-contain", auto: "bg-auto" }[value] || "bg-[length:" + value.replace(/\s+/g, "_") + "]");
        break;
      case "background-position":
        push({ center: "bg-center", top: "bg-top", bottom: "bg-bottom", left: "bg-left", right: "bg-right" }[value] || "bg-[position:" + value.replace(/\s+/g, "_") + "]");
        break;
      case "background-repeat":
        push(mapValue(value, { "no-repeat": "bg-no-repeat", repeat: "bg-repeat", "repeat-x": "bg-repeat-x", "repeat-y": "bg-repeat-y" }, "bg-"));
        break;
      case "color": push("text-" + color(value)); break;
      case "font-size": push("text-" + twArb(value)); break;
      case "font-weight":
        push(mapValue(value, { "400": "font-normal", "500": "font-medium", "600": "font-semibold", "700": "font-bold", "800": "font-extrabold", "900": "font-black" }, "font-"));
        break;
      case "font-style": if (value === "italic") push("italic"); break;
      case "line-height": push("leading-" + twArb(value)); break;
      case "letter-spacing": push("tracking-" + twArb(value)); break;
      case "text-align":
        push(mapValue(value, { center: "text-center", right: "text-right", left: "text-left", justify: "text-justify" }, "text-"));
        break;
      case "text-transform":
        push(mapValue(value, { uppercase: "uppercase", lowercase: "lowercase", capitalize: "capitalize", none: "normal-case" }, ""));
        break;
      case "text-decoration":
        if (value === "underline") push("underline");
        else if (value === "line-through") push("line-through");
        else if (value === "none") push("no-underline");
        break;
      case "white-space":
        push(mapValue(value, { nowrap: "whitespace-nowrap", normal: "whitespace-normal", pre: "whitespace-pre", "pre-wrap": "whitespace-pre-wrap" }, ""));
        break;
      case "border":
        for (const part of value.split(/\s+/).filter(Boolean)) {
          if (/^\d/.test(part)) push(part === "1px" ? "border" : "border-" + twArb(part));
          else if (/^(solid|dashed|dotted|double)$/.test(part)) push("border-" + part);
          else if (/^(#|rgb|var)/.test(part)) push("border-" + twArb(part));
        }
        break;
      case "border-width": for (const item of twBorderWidth(value)) push(item); break;
      case "border-color": push("border-" + color(value)); break;
      case "border-style": push("border-" + value); break;
      case "border-radius": push("rounded-" + twArb(value)); break;
      case "border-top-left-radius": push("rounded-tl-" + twArb(value)); break;
      case "border-top-right-radius": push("rounded-tr-" + twArb(value)); break;
      case "border-bottom-left-radius": push("rounded-bl-" + twArb(value)); break;
      case "border-bottom-right-radius": push("rounded-br-" + twArb(value)); break;
      case "box-shadow": push(value === "none" ? "shadow-none" : "shadow-" + twArb(value)); break;
      case "opacity": push("opacity-" + twArb(value)); break;
      case "overflow": push("overflow-" + value); break;
      case "overflow-x": push("overflow-x-" + value); break;
      case "overflow-y": push("overflow-y-" + value); break;
      case "object-fit": push("object-" + value); break;
      case "transform":
        if (/^rotate\(/.test(value)) push("rotate-" + twArb(value.replace(/^rotate\(|\)$/g, "")));
        else push("[transform:" + value.replace(/\s+/g, "_") + "]");
        break;
      case "grid-template-columns": push("grid-cols-" + twArb(value)); break;
      case "grid-template-rows": push("grid-rows-" + twArb(value)); break;
      case "justify-items": push("justify-items-" + value); break;
      case "font-family":
        push("[font-family:" + value.replace(/"/g, "'").replace(/\s+/g, "_") + "]");
        break;
      default:
        push("[" + prop + ":" + value.replace(/\s+/g, "_") + "]");
        break;
    }
  }
  return out.join(" ");
}

function tailwindPage(title: string, markup: string): string {
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    "  <title>" + esc(title) + "</title>",
    '  <script src="https://cdn.tailwindcss.com"></script>',
    '  <link rel="stylesheet" href="./tokens.css" />',
    "</head>",
    "<body>",
    markup.trimEnd(),
    "</body>",
    "</html>",
    ""
  ].join("\n");
}

function allNodesDeep(root: CodeNode): CodeNode[] {
  const out: CodeNode[] = [];
  const seen = new Set<CodeNode>();
  const walk = (node: CodeNode): void => {
    if (seen.has(node)) return;
    seen.add(node);
    out.push(node);
    if (node.list) for (const item of node.list.items) walk(item);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

/* Native code for one artboard: Objective-C, Swift, Android XML, Jetpack Compose
   or Flutter, from the same layout tree as the web targets. The layout option
   means the same as there: rows, columns and grids are recognised, or every
   element keeps its coordinates. Units do not apply: a design pixel is a pt,
   a dp or a logical pixel. */
export interface NativeBoardDraft extends NativeDraft {
  board: string;
  width: number;
  height: number;
  component: string;
  layout: "auto" | "absolute";
  /* the pictures the code names, for the download */
  assets: CodeAsset[];
  skipped: { placeholders: number; zeroSize: number; truncated: number; pictures: number };
  warnings: string[];
  stats: CodeStats;
}

export function generateBoardNative(design: any, boardIndex: number, lang: NativeLang, options: CodeOptions = {}): NativeBoardDraft {
  const layout = options.layout === "absolute" ? "absolute" : "auto";
  const maxLayers = options.maxLayers && options.maxLayers > 0 ? options.maxLayers : 1500;
  const boards: any[] = Array.isArray(design && design.artboards) ? design.artboards : [];
  const board = boards[boardIndex] || boards[0];
  const title = String((board && board.name) || "画板");
  const component = componentName(title);
  const native = lang === "objc" || lang === "swift" || lang === "android" || lang === "compose" ? lang : "flutter";
  const empty: NativeBoardDraft = {
    board: title, width: 0, height: 0, component, layout, lang: native, fileName: "", code: "", lines: 0, marks: [], files: [], notes: [], hints: [], assets: [],
    skipped: { placeholders: 0, zeroSize: 0, truncated: 0, pictures: 0 }, warnings: ["这张设计图没有画板数据"], stats: emptyStats()
  };
  if (!board) return empty;

  const tree = buildCodeTree(board, { layout, maxLayers });
  /* the other items of a list are written out too, so they need names of their own */
  const all: CodeNode[] = [];
  const walk = (node: CodeNode): void => {
    all.push(node);
    for (const kid of node.children) walk(kid);
    if (node.list) for (const item of node.list.items) walk(item);
  };
  walk(tree.root);
  nameClasses(tree.root, all);
  /* every picture the code names gets a path of its own, once */
  const assets: CodeAsset[] = [];
  const draft = emitNative(tree.root, native, { source: sourceTaker(assets), board, component, auto: layout === "auto" });
  return {
    board: title, width: tree.root.box.w, height: tree.root.box.h, component, layout,
    lang: native, fileName: draft.fileName, code: draft.code, lines: draft.lines, marks: draft.marks, files: draft.files, notes: draft.notes, hints: draft.hints,
    assets, skipped: tree.skipped, warnings: [], stats: tree.stats
  };
}

/* The pictures of shapes that lie at remote addresses and have not been read
   yet: the page fetches each one, has it classified and remembers the answer.
   Pictures of image layers are not listed: they are shown as they are. */
export function remoteRasters(board: any): Array<{ src: string; layer: any }> {
  const out: Array<{ src: string; layer: any }> = [];
  const seen = new Set<string>();
  for (const layer of (Array.isArray(board && board.layers) ? board.layers : [])) {
    if (!layer || layer.kind === "image" || layer.kind === "text" || layer.kind === "clip" || typeof layer.src !== "string" || !layer.src) continue;
    if (/^data:/i.test(layer.src) || seen.has(layer.src) || knownRaster(layer.src)) continue;
    seen.add(layer.src);
    out.push({ src: layer.src, layer });
  }
  return out;
}

function emptyStats(): CodeStats {
  return { elements: 0, rows: 0, columns: 0, grids: 0, lists: 0, absolute: 0, texts: 0, images: 0 };
}

function emptyTokens(): CodeTokens {
  return { colors: [], fonts: [], sizes: [], weights: [], leadings: [], radii: [], shadows: [], spacing: [], css: "", tailwind: "" };
}

export function generateBoardCode(design: any, boardIndex: number, options: CodeOptions = {}): CodeDraft {
  const layout = options.layout === "absolute" ? "absolute" : "auto";
  const style: CodeStyle = options.style === "tailwind" ? "tailwind" : "css";
  const unit: CodeUnit = options.unit === "rem" || options.unit === "vw" || options.unit === "rpx" ? options.unit : "px";
  const maxLayers = options.maxLayers && options.maxLayers > 0 ? options.maxLayers : 1500;
  const rootFontSize = options.rootFontSize && options.rootFontSize > 0 ? options.rootFontSize : 16;
  const boards: any[] = Array.isArray(design && design.artboards) ? design.artboards : [];
  const board = boards[boardIndex] || boards[0];
  const title = String((board && board.name) || "画板");
  const component = componentName(title);

  if (!board) {
    return {
      board: title, width: 0, height: 0, component, layout, unit, style,
      css: "", markup: "", preview: "", page: "", vue: "", react: "",
      tailwind: { markup: "", page: "", vue: "", react: "" }, tokens: emptyTokens(),
      readme: "", assets: [], nodes: [], componentHits: [],
      skipped: { placeholders: 0, zeroSize: 0, truncated: 0, pictures: 0 }, warnings: ["这张设计图没有画板数据"], stats: emptyStats()
    };
  }

  const tree = buildCodeTree(board, { layout, maxLayers });
  const components = new Map(Object.entries(options.components || {}));
  nameClasses(tree.root, tree.nodes);
  const nodes: CodeNodeInfo[] = [];
  const parents = new Map<CodeNode, CodeNode | null>();
  const walk = (node: CodeNode, parent: CodeNode | null, path: string[]): void => {
    parents.set(node, parent);
    const names = node.layer ? path.concat(node.name) : path;
    nodes.push({
      id: node.id, parentId: parent ? parent.id : "", layerIndex: node.layerIndex, name: node.name, path: names.join(" / "),
      className: node.className, signature: node.signature, kind: node.kind, box: node.box, list: node.list ? { axis: node.list.axis, count: node.list.count } : null
    });
    for (const kid of node.children) walk(kid, node, names);
  };
  walk(tree.root, null, []);

  const scale = unitScale(unit, tree.root.box.w, rootFontSize);
  /* the three package files share one set of picture names */
  const files: CodeAsset[] = [];
  const fileCtx = makeContext(board, unit, scale, files, null, components);
  const previewCtx = makeContext(board, unit, scale, null);

  fileCtx.parents = parents;
  const preview = emit(tree.root, previewCtx, "preview", 0, null, 0, []);
  const markup = emit(tree.root, fileCtx, "html", 0, null, 0, []);
  fileCtx.imports = new Map();
  fileCtx.hits = new Map();
  const vueInner = emitChildren(tree.root, fileCtx, "vue", 2, null);
  const vueImports = [...fileCtx.imports.values()];
  const vueHits = new Map(fileCtx.hits);
  fileCtx.imports = new Map();
  fileCtx.hits = new Map();
  const reactInner = emitChildren(tree.root, fileCtx, "react", 4, null);
  const reactImports = [...fileCtx.imports.values()];
  const componentHits = [...vueHits.entries()].concat([...fileCtx.hits.entries()])
    .reduce((list, [hash, hit]) => {
      const found = list.find((item) => item.structureHash === hash);
      if (found) found.count = Math.max(found.count, hit.count);
      else list.push({ structureHash: hash, name: hit.name, count: hit.count });
      return list;
    }, [] as Array<{ structureHash: string; name: string; count: number }>);
  const css = stylesheet(tree.nodes, parents, fileCtx, title + " · " + tree.root.box.w + " × " + tree.root.box.h + " · " + layout + " · " + unit);

  const tokens = collectTokens(tree, title);
  const finalCss = options.tokens ? applyColorTokens(css, tokens) : css;

  /* the same tree with utility classes; no stylesheet is needed for this version */
  const tailwindClasses = new Map<CodeNode, string>();
  for (const node of tree.nodes) {
    tailwindClasses.set(node, tailwindOf(nodeDecls(node, parents.get(node) || null, fileCtx)));
  }
  fileCtx.imports = new Map();
  fileCtx.hits = new Map();
  fileCtx.tailwindClasses = tailwindClasses;
  const tailwindMarkup = emit(tree.root, fileCtx, "html", 0, null, 0, []);
  const tailwindVueInner = emitChildren(tree.root, fileCtx, "vue", 2, null);
  const tailwindReactInner = emitChildren(tree.root, fileCtx, "react", 4, null);
  fileCtx.tailwindClasses = null;
  const rootClasses = tailwindClasses.get(tree.root) || "";

  /* lists were found while the Vue file was written; React repeats their names */
  const lists = Array.from(fileCtx.lists.values());
  const script = listsScript(lists);
  const vueScript = [...vueImports, ...(script ? [script] : [])].join("\n");
  const vue = [
    "<template>",
    '  <div class="board">',
    vueInner.trimEnd(),
    "  </div>",
    "</template>",
    "",
    ...(vueScript ? ["<script setup>", vueScript, "</script>", ""] : []),
    "<style scoped>",
    finalCss.trimEnd(),
    "</style>",
    ""
  ].join("\n");
  const react = [
    'import "./' + component + '.css";',
    ...reactImports,
    "",
    ...(script ? [script, ""] : []),
    "export default function " + component + "() {",
    "  return (",
    '    <div className="board">',
    reactInner.trimEnd(),
    "    </div>",
    "  );",
    "}",
    ""
  ].join("\n");
  const page = [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    "  <title>" + esc(title) + "</title>",
    '  <link rel="stylesheet" href="./tokens.css" />',
    '  <link rel="stylesheet" href="./styles.css" />',
    "</head>",
    "<body>",
    markup.trimEnd(),
    "</body>",
    "</html>",
    ""
  ].join("\n");

  const tailwindVue = [
    "<template>",
    '  <div class="' + rootClasses + '">',
    tailwindVueInner.trimEnd(),
    "  </div>",
    "</template>",
    "",
    ...(vueScript ? ["<script setup>", vueScript, "</script>", ""] : []),
    "<!-- Tailwind: build this file with Tailwind and include tokens.css. -->",
    ""
  ].join("\n");
  const tailwindReact = [
    "/* Tailwind: build this file with Tailwind and include tokens.css. */",
    ...reactImports,
    ...(script ? [script, ""] : []),
    "export default function " + component + "() {",
    "  return (",
    '    <div className="' + rootClasses + '">',
    tailwindReactInner.trimEnd(),
    "    </div>",
    "  );",
    "}",
    ""
  ].join("\n");
  const tailwind = {
    markup: tailwindMarkup,
    page: tailwindPage(title, tailwindMarkup),
    vue: tailwindVue,
    react: tailwindReact
  };

  const stats: CodeStats = emptyStats();
  for (const key of Object.keys(stats) as Array<keyof CodeStats>) stats[key] = tree.stats[key];
  const warnings: string[] = [];
  for (const warning of fileCtx.warnings) warnings.push(warning);
  if (tree.skipped.placeholders) warnings.push(tree.skipped.placeholders + " 个隐藏或占位的图层没有输出");
  if (tree.skipped.zeroSize) warnings.push(tree.skipped.zeroSize + " 个尺寸为 0 的图层没有输出");
  if (tree.skipped.truncated) warnings.push("图层超过 " + maxLayers + " 个，后面的 " + tree.skipped.truncated + " 个没有输出");
  if (tree.skipped.pictures) warnings.push(tree.skipped.pictures + " 张图片或图标没有源文件，没有输出");
  if (layout === "auto" && stats.absolute) warnings.push(stats.absolute + " 个元素与其他元素重叠或带旋转，按设计稿坐标绝对定位");

  const draft: CodeDraft = {
    board: title,
    width: tree.root.box.w,
    height: tree.root.box.h,
    component,
    layout,
    unit,
    style,
    css: finalCss,
    markup,
    preview,
    page,
    vue,
    react,
    tailwind,
    tokens,
    readme: "",
    assets: files,
    nodes,
    componentHits,
    skipped: tree.skipped,
    warnings,
    stats
  };
  draft.readme = readmeOf(draft, files.filter((asset) => asset.name).length);
  return draft;
}

/* One layer, for the code panel's inspect mode: its own rule, its utility
   classes, and the same element in HTML, Vue and React. */
export function generateLayerSnippet(design: any, boardIndex: number, layerIndex: number, options: CodeOptions = {}): LayerSnippet | null {
  const layout = options.layout === "absolute" ? "absolute" : "auto";
  const unit: CodeUnit = options.unit === "rem" || options.unit === "vw" || options.unit === "rpx" ? options.unit : "px";
  const maxLayers = options.maxLayers && options.maxLayers > 0 ? options.maxLayers : 1500;
  const rootFontSize = options.rootFontSize && options.rootFontSize > 0 ? options.rootFontSize : 16;
  const boards: any[] = Array.isArray(design && design.artboards) ? design.artboards : [];
  const board = boards[boardIndex] || boards[0];
  if (!board) return null;

  const tree = buildCodeTree(board, { layout, maxLayers });
  nameClasses(tree.root, tree.nodes);
  const all = allNodesDeep(tree.root);
  const node = all.filter((item) => item.layerIndex === Number(layerIndex))[0] || null;
  if (!node) return null;

  const parents = new Map<CodeNode, CodeNode | null>();
  const paths = new Map<CodeNode, string[]>();
  const seen = new Set<CodeNode>();
  const walk = (current: CodeNode, parent: CodeNode | null, names: string[]): void => {
    if (seen.has(current)) return;
    seen.add(current);
    parents.set(current, parent);
    const next = current.layer ? names.concat(current.name) : names;
    paths.set(current, next);
    for (const child of current.children) walk(child, current, next);
    if (current.list) for (const item of current.list.items) walk(item, current, next);
  };
  walk(tree.root, null, []);

  const scale = unitScale(unit, tree.root.box.w, rootFontSize);
  const components = new Map(Object.entries(options.components || {}));
  const ctx = makeContext(board, unit, scale, null, null, components);
  ctx.parents = parents;
  const decls = nodeDecls(node, parents.get(node) || null, ctx);
  const classes = new Map<CodeNode, string>();
  for (const item of all) classes.set(item, tailwindOf(nodeDecls(item, parents.get(item) || null, ctx)));
  const twCtx = makeContext(board, unit, scale, null, classes, components);
  twCtx.parents = parents;

  const name = node.name || "图层";
  const rule = "/* " + commentSafe(name) + " · " + (KIND_LABEL[node.kind] || node.kind) + " */\n." + (node.className || "layer") + " {\n" +
    decls.map((decl) => "  " + decl).join("\n") + "\n}\n";
  const mapping = node.signature ? components.get(node.signature) : undefined;
  let component: LayerSnippet["component"] = null;
  if (mapping) {
    const reactCtx = makeContext(board, unit, scale, null, null, components);
    reactCtx.parents = parents;
    const reactTag = componentTag(node, reactCtx, "react", null, mapping);
    const vueCtx = makeContext(board, unit, scale, null, null, components);
    vueCtx.parents = parents;
    const vueTag = componentTag(node, vueCtx, "vue", null, mapping);
    if (reactTag || vueTag) {
      component = {
        name: mapping.componentName,
        react: reactTag,
        vue: vueTag,
        reactImports: [...reactCtx.imports.values()],
        vueImports: [...vueCtx.imports.values()]
      };
    }
  }
  const vue = component && component.vue ? component.vue : emit(node, ctx, "vue", 0, null, 0, []);
  const react = component && component.react ? component.react : emit(node, ctx, "react", 0, null, 0, []);
  const tokens = collectTokens(tree, String((board && board.name) || "画板"));
  return {
    id: node.id,
    name,
    path: (paths.get(node) || []).join(" / "),
    kind: node.kind,
    box: node.box,
    className: node.className,
    css: options.tokens ? applyColorTokens(rule, tokens) : rule,
    tailwind: tailwindOf(decls),
    tailwindHtml: emit(node, twCtx, "html", 0, null, 0, []),
    html: emit(node, ctx, "html", 0, null, 0, []),
    signature: node.signature || "",
    component,
    vue,
    react
  };
}
