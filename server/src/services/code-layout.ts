/* The layout of generated code. Turns the flat layer list of an artboard into a
   tree of elements and decides how each element is placed: where the design has
   rows, columns or a grid the elements become flex or grid children; layers that
   do not line up (decorations, overlaps, rotated layers) keep absolute positions
   so nothing moves. All numbers stay in board pixels here; units are applied
   when the code is written out. No model and no guessed content. */

import { classifyRaster, RasterShape } from "./raster-shape";
import { boardSignatures } from "./component-signature";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LayoutKind = "leaf" | "row" | "column" | "grid" | "stack";
export type NodeKind = "box" | "text" | "image" | "vector" | "row" | "col";

/* Repeated siblings (a list, a row of cards, a grid of cells) are written once;
   the other items only keep their variable text and pictures. */
export interface ListInfo {
  axis: "x" | "y" | "grid";
  count: number;
  columns: number;
  items: CodeNode[];
}

export interface CodeNode {
  /* the imported layer; null for the wrappers the layout adds */
  layer: any;
  /* index in board.layers, -1 for wrappers */
  layerIndex: number;
  kind: NodeKind;
  name: string;
  box: Box;
  rotate: number;
  /* clips its children */
  clip: boolean;
  /* what the picture of a shape shows; null when it has none */
  raster: RasterShape | null;
  /* document order; absolute children keep their paint order */
  children: CodeNode[];
  /* placed with left/top inside its parent */
  absolute: boolean;
  /* absolute and as large as its parent */
  cover: boolean;
  adopted: boolean;
  layout: LayoutKind;
  /* between children; for a grid the row gap */
  gap: number;
  /* grid only */
  colGap: number;
  columns: number;
  tracks: number[];
  justify: string;
  /* top, right, bottom, left */
  padding: [number, number, number, number];
  align: string;
  /* top, left: what is left of a child's offset once gap and alignment are set */
  margin: [number, number];
  alignSelf: string;
  /* the layer whose paint became this element's own background */
  backLayer: any;
  backRaster: RasterShape | null;
  list: ListInfo | null;
  id: string;
  className: string;
  /* structure hash of the original layer group; empty for wrapper nodes */
  signature: string;
}

export interface LayoutTree {
  root: CodeNode;
  /* every element in document order; a list keeps only its first item */
  nodes: CodeNode[];
  skipped: { placeholders: number; zeroSize: number; truncated: number; pictures: number };
  stats: { elements: number; rows: number; columns: number; grids: number; lists: number; absolute: number; texts: number; images: number };
}

const TOL = 1;

function num(value: unknown): number {
  const n = Number(value);
  return isFinite(n) ? n : 0;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function right(box: Box): number {
  return box.x + box.w;
}

function bottom(box: Box): number {
  return box.y + box.h;
}

function area(box: Box): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

function intersection(a: Box, b: Box): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const h = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/* how much of the inner box lies inside the outer one */
function containment(inner: Box, outer: Box): number {
  const total = area(inner);
  return total ? intersection(inner, outer) / total : 0;
}

/* how much of the outer box the inner one covers */
function covers(inner: Box, outer: Box): number {
  const total = area(outer);
  return total ? intersection(inner, outer) / total : 0;
}

function overlapRatio(a: Box, b: Box): number {
  const smaller = Math.min(area(a), area(b));
  return smaller ? intersection(a, b) / smaller : 0;
}

function union(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x = Infinity;
  let y = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const box of boxes) {
    x = Math.min(x, box.x);
    y = Math.min(y, box.y);
    r = Math.max(r, right(box));
    b = Math.max(b, bottom(box));
  }
  return { x, y, w: r - x, h: b - y };
}

function sameBox(a: Box, b: Box): boolean {
  return near(a.x, b.x, 1) && near(a.y, b.y, 1) && near(a.w, b.w, 1) && near(a.h, b.h, 1);
}

function near(a: number, b: number, tolerance?: number): boolean {
  return Math.abs(a - b) <= (tolerance == null ? TOL : tolerance);
}

function make(layer: any, layerIndex: number, kind: NodeKind, name: string, box: Box): CodeNode {
  return {
    layer,
    layerIndex,
    kind,
    name,
    box,
    rotate: layer ? num(layer.rotate) : 0,
    clip: false,
    raster: null,
    children: [],
    absolute: false,
    cover: false,
    adopted: false,
    layout: "leaf",
    gap: 0,
    colGap: 0,
    columns: 0,
    tracks: [],
    justify: "",
    padding: [0, 0, 0, 0],
    align: "",
    margin: [0, 0],
    alignSelf: "",
    backLayer: null,
    backRaster: null,
    list: null,
    id: "",
    className: "",
    signature: ""
  };
}

/* Splits items into strips across one axis: top-to-bottom rows for "y", left-to-right
   columns for "x". An item joins the strip before it while it starts before that strip
   has ended, so a tall item keeps the shorter ones beside it in one row. */
function strips(items: CodeNode[], axis: "x" | "y"): CodeNode[][] {
  const start = (node: CodeNode) => (axis === "x" ? node.box.x : node.box.y);
  const end = (node: CodeNode) => (axis === "x" ? right(node.box) : bottom(node.box));
  const sorted = items.slice().sort((a, b) => start(a) - start(b) || (axis === "x" ? a.box.y - b.box.y : a.box.x - b.box.x));
  const out: CodeNode[][] = [];
  let current: CodeNode[] = [];
  let frontier = -Infinity;
  for (const item of sorted) {
    if (current.length && start(item) >= frontier - TOL) {
      out.push(current);
      current = [];
    }
    current.push(item);
    frontier = Math.max(frontier, end(item));
  }
  if (current.length) out.push(current);
  const cross = (node: CodeNode) => (axis === "x" ? node.box.y : node.box.x);
  return out.map((strip) => strip.sort((a, b) => cross(a) - cross(b)));
}

/* items in a strip do not overlap along the axis they are laid out on */
function disjoint(strip: CodeNode[], axis: "x" | "y"): boolean {
  const start = (node: CodeNode) => (axis === "x" ? node.box.x : node.box.y);
  const end = (node: CodeNode) => (axis === "x" ? right(node.box) : bottom(node.box));
  let frontier = -Infinity;
  for (const item of strip) {
    if (start(item) < frontier - TOL) return false;
    frontier = Math.max(frontier, end(item));
  }
  return true;
}

function stripGaps(group: CodeNode[][], axis: "x" | "y"): number[] {
  const start = (node: CodeNode) => (axis === "x" ? node.box.x : node.box.y);
  const end = (node: CodeNode) => (axis === "x" ? right(node.box) : bottom(node.box));
  const out: number[] = [];
  for (let i = 1; i < group.length; i += 1) {
    let first = Infinity;
    let last = -Infinity;
    for (const item of group[i]) first = Math.min(first, start(item));
    for (const item of group[i - 1]) last = Math.max(last, end(item));
    out.push(first - last);
  }
  return out;
}

function uniform(values: number[]): boolean {
  return values.length > 0 && Math.max(...values) - Math.min(...values) <= 1.5;
}

/* How well a split reads as groups: strips of the same size with the same gaps
   between them are the groups the designer had in mind. */
function score(group: CodeNode[][], axis: "x" | "y"): number {
  if (group.length < 2) return -1;
  const across = (node: CodeNode) => (axis === "x" ? node.box.w : node.box.h);
  const sizes = group.map((strip) => {
    let total = 0;
    for (const item of strip) total = Math.max(total, across(item));
    return total;
  });
  let points = uniform(stripGaps(group, axis)) ? 1 : 0;
  if (sizes.every((size) => near(size, sizes[0], 2))) points += 2;
  return points;
}

/* What makes two siblings the same kind of item: their structure, sizes and
   the paint of every element. Items that differ (one highlighted, one in
   another colour) are not a list. */
function signature(node: CodeNode): string {
  const layer: any = node.layer || {};
  let own = node.kind;
  if (node.kind === "box" || node.kind === "image") {
    /* the paint of the background layer counts too: cards in other colours are other items */
    for (const paint of [layer, node.backLayer || {}]) {
      const fill: any = paint.fill;
      const border: any = paint.border;
      own += "{" + (fill ? fill.hex + "/" + fill.alpha : "") + "|" + (border ? border.width + "/" + (border.color ? border.color.hex : "") : "") +
        "|" + (paint.radius || "") + "|" + (paint.opacity == null ? "" : paint.opacity) + "}";
    }
  } else if (node.kind === "text" && layer.text) {
    const color: any = layer.text.color;
    own += "{" + layer.text.size + "/" + layer.text.weight + "/" + (color ? color.hex : "") + "}";
  }
  if (!node.children.length) return own;
  return own + "(" + node.children.map(signature).join(",") + ")";
}

function sameShape(a: CodeNode, b: CodeNode): boolean {
  return near(a.box.w, b.box.w, 1) && near(a.box.h, b.box.h, 1) && signature(a) === signature(b);
}

/* Padding, gap and alignment that put the children back where the design has them.
   Returns false when the children overlap along the main axis. */
function flexMetrics(node: CodeNode): boolean {
  const horizontal = node.layout !== "column";
  const mainStart = (box: Box) => (horizontal ? box.x : box.y);
  const mainEnd = (box: Box) => (horizontal ? right(box) : bottom(box));
  const crossStart = (box: Box) => (horizontal ? box.y : box.x);
  const crossEnd = (box: Box) => (horizontal ? bottom(box) : right(box));
  node.children.sort((a, b) => mainStart(a.box) - mainStart(b.box));
  const kids = node.children;
  if (!kids.length) return true;

  const content = union(kids.map((kid) => kid.box)) as Box;
  const before = mainStart(content) - mainStart(node.box);
  const after = mainEnd(node.box) - mainEnd(content);
  const lead = crossStart(content) - crossStart(node.box);
  const trail = crossEnd(node.box) - crossEnd(content);
  let padding = horizontal ? [lead, after, trail, before] : [before, trail, after, lead];
  node.justify = "";
  /* equal space on both ends is a centred child, not padding */
  if (near(before, after, 1.5) && before > 1.5) {
    node.justify = "center";
    padding = horizontal ? [padding[0], 0, padding[2], 0] : [0, padding[1], 0, padding[3]];
  }
  node.padding = padding.map((value) => round1(Math.max(0, value))) as [number, number, number, number];

  for (const kid of kids) {
    kid.margin = [0, 0];
    kid.alignSelf = "";
  }
  const gaps: number[] = [];
  for (let i = 1; i < kids.length; i += 1) gaps.push(mainStart(kids[i].box) - mainEnd(kids[i - 1].box));
  if (gaps.some((gap) => gap < -TOL)) return false;
  node.gap = kids.length > 1 ? Math.max(0, round1(Math.min(...gaps))) : 0;
  /* children that touch both ends at one even distance are spread apart */
  const even = gaps.length > 1 && gaps.every((gap) => near(gap, gaps[0], 1.5));
  if (even && near(before, 0, 1.5) && near(after, 0, 1.5) && gaps[0] > 0) {
    node.justify = "space-between";
    node.gap = 0;
  }
  if (node.justify !== "space-between") {
    for (let i = 1; i < kids.length; i += 1) {
      const extra = round1(gaps[i - 1] - node.gap);
      if (extra > 0) {
        if (horizontal) kids[i].margin[1] = extra;
        else kids[i].margin[0] = extra;
      }
    }
  }

  const offsets = kids.map((kid) => crossStart(kid.box) - crossStart(content));
  const centres = kids.map((kid) => (crossStart(kid.box) + crossEnd(kid.box)) / 2 - (crossStart(content) + crossEnd(content)) / 2);
  const ends = kids.map((kid) => crossEnd(kid.box) - crossEnd(content));
  if (offsets.every((value) => near(value, 0, 1.5))) node.align = "flex-start";
  else if (centres.every((value) => near(value, 0, 1.5))) node.align = "center";
  else if (ends.every((value) => near(value, 0, 1.5))) node.align = "flex-end";
  else {
    node.align = "flex-start";
    kids.forEach((kid, index) => {
      const extra = round1(offsets[index]);
      if (extra > 0) {
        if (horizontal) kid.margin[0] = round1(kid.margin[0] + extra);
        else kid.margin[1] = round1(kid.margin[1] + extra);
      }
    });
  }
  return true;
}

/* Rows of the same length whose items line up in columns are a grid. */
function gridOf(rows: CodeNode[][]): { columns: number; widths: number[]; gap: number } | null {
  const count = rows[0].length;
  if (rows.length < 2 || count < 2) return null;
  if (rows.some((row) => row.length !== count)) return null;
  const widths: number[] = [];
  for (let column = 0; column < count; column += 1) {
    const first = rows[0][column].box;
    let width = first.w;
    for (const row of rows) {
      const box = row[column].box;
      if (!near(box.x, first.x, 2)) return null;
      width = Math.max(width, box.w);
    }
    widths.push(width);
  }
  const gaps: number[] = [];
  for (const row of rows) {
    for (let column = 1; column < count; column += 1) {
      gaps.push(row[column].box.x - (row[column - 1].box.x + widths[column - 1]));
    }
  }
  if (!uniform(gaps)) return null;
  return { columns: count, widths, gap: round1(Math.max(0, gaps[0])) };
}

function gridMetrics(node: CodeNode, rows: CodeNode[][]): boolean {
  const gaps = stripGaps(rows, "y");
  if (gaps.some((gap) => gap < -TOL) || !uniform(gaps)) return false;
  node.children = ([] as CodeNode[]).concat(...rows);
  const content = union(node.children.map((kid) => kid.box)) as Box;
  node.padding = [
    content.y - node.box.y, right(node.box) - right(content),
    bottom(node.box) - bottom(content), content.x - node.box.x
  ].map((value) => round1(Math.max(0, value))) as [number, number, number, number];
  node.gap = round1(Math.max(0, gaps[0]));
  node.align = "start";
  node.justify = "start";
  for (const row of rows) {
    const top = Math.min(...row.map((kid) => kid.box.y));
    const foot = Math.max(...row.map((kid) => bottom(kid.box)));
    for (const kid of row) {
      kid.margin = [0, 0];
      kid.alignSelf = "";
      const offset = kid.box.y - top;
      if (offset <= TOL) continue;
      /* a cell that sits in the middle of its row is centred, not pushed down */
      if (near((kid.box.y + bottom(kid.box)) / 2, (top + foot) / 2, 1.5)) kid.alignSelf = "center";
      else kid.margin[0] = round1(offset);
    }
  }
  return true;
}

function wrap(kind: "row" | "col", items: CodeNode[], layout: LayoutKind): CodeNode {
  const node = make(null, -1, kind, kind === "row" ? "行" : "列", union(items.map((item) => item.box)) as Box);
  node.children = items.slice();
  node.layout = layout;
  return node;
}

function reset(node: CodeNode): void {
  node.layout = "stack";
  node.gap = 0;
  node.colGap = 0;
  node.columns = 0;
  node.tracks = [];
  node.justify = "";
  node.padding = [0, 0, 0, 0];
  node.align = "";
}

/* Decides how the children of a container that line up are arranged. Returns false
   when they cannot be, in which case the caller keeps them absolute. */
function arrange(node: CodeNode, flow: CodeNode[]): boolean {
  const rows = strips(flow, "y");
  const cols = strips(flow, "x");
  const rowsOk = rows.every((row) => disjoint(row, "x"));
  const colsOk = cols.every((column) => disjoint(column, "y"));
  let ok = false;

  if (flow.length === 1) {
    node.layout = "row";
    node.children = [flow[0]];
    ok = flexMetrics(node);
  } else if (rowsOk && rows.length >= 2 && !(colsOk && cols.length >= 2 && score(cols, "x") > score(rows, "y"))) {
    const grid = gridOf(rows);
    if (grid) {
      node.layout = "grid";
      node.columns = grid.columns;
      node.colGap = grid.gap;
      node.tracks = grid.widths;
      ok = gridMetrics(node, rows);
    }
    if (!ok) {
      node.layout = "column";
      const structure: CodeNode[] = [];
      for (const row of rows) {
        if (row.length === 1) {
          structure.push(row[0]);
          continue;
        }
        const wrapper = wrap("row", row, "row");
        if (!flexMetrics(wrapper)) {
          structure.length = 0;
          break;
        }
        structure.push(wrapper);
      }
      if (structure.length === rows.length) {
        node.children = structure;
        const rowGaps = stripGaps(rows, "y");
        ok = flexMetrics(node);
        /* rows the same distance apart share one gap; otherwise the smallest gap
           stays and flexMetrics has given the rest to margins */
        if (ok && uniform(rowGaps)) node.gap = Math.max(0, round1(rowGaps[0]));
      }
    }
  } else if (rowsOk && rows.length === 1) {
    node.layout = "row";
    node.children = rows[0];
    ok = flexMetrics(node);
  } else if (colsOk && cols.length >= 2) {
    node.layout = "row";
    const structure: CodeNode[] = [];
    for (const column of cols) {
      if (column.length === 1) {
        structure.push(column[0]);
        continue;
      }
      const wrapper = wrap("col", column, "column");
      if (!arrange(wrapper, column)) {
        structure.length = 0;
        break;
      }
      structure.push(wrapper);
    }
    if (structure.length === cols.length) {
      node.children = structure;
      ok = flexMetrics(node);
    }
  }
  if (!ok) {
    reset(node);
    return false;
  }
  takeLists(node);
  return true;
}

/* Three or more siblings with the same structure and size, evenly spaced, are
   the items of a list. They are written once. */
function takeLists(node: CodeNode): void {
  if (node.layout !== "row" && node.layout !== "column") return;
  if (node.children.some((kid) => kid.list)) return;
  const axis: "x" | "y" = node.layout === "row" ? "x" : "y";
  const mainStart = (box: Box) => (axis === "x" ? box.x : box.y);
  const mainEnd = (box: Box) => (axis === "x" ? right(box) : bottom(box));
  const kids = node.children;
  let start = 0;
  while (start < kids.length) {
    let end = start + 1;
    while (end < kids.length && sameShape(kids[start], kids[end])) end += 1;
    const run = kids.slice(start, end);
    const gaps: number[] = [];
    for (let i = 1; i < run.length; i += 1) gaps.push(mainStart(run[i].box) - mainEnd(run[i - 1].box));
    if (run.length >= 3 && uniform(gaps)) {
      const template = run[0];
      const info = { axis, count: run.length, columns: 0, items: run };
      if (run.length === kids.length) {
        /* the whole container is the list: the padding and gap found for all
           items stay, only the template is kept as its child */
        node.list = info;
        node.children = [template];
        return;
      }
      const holder = make(null, -1, axis === "x" ? "row" : "col", "列表", union(run.map((item) => item.box)) as Box);
      holder.layout = node.layout;
      holder.list = info;
      holder.children = [template];
      holder.gap = Math.max(0, round1(Math.min(...gaps)));
      holder.align = node.align;
      kids.splice(start, run.length, holder);
      end = start + 1;
    }
    start = end;
  }
  flexMetrics(node);
}

function takeGridList(node: CodeNode): void {
  if (node.layout !== "grid") return;
  const cells = node.children;
  if (cells.length < 4 || cells.length < node.columns * 2) return;
  if (!cells.every((cell) => sameShape(cell, cells[0]))) return;
  node.list = { axis: "grid", count: cells.length, columns: node.columns, items: cells };
  node.children = [cells[0]];
}

/* A shape or picture that lies behind everything else and is about as large as
   the container and what lies on it is the container's own background. */
function takeBackground(node: CodeNode, kids: CodeNode[]): CodeNode[] {
  if (!kids.length) return kids;
  const first = kids[0];
  if (first.kind === "text" || first.children.length || first.rotate || first.clip || first.raster && first.raster.kind === "empty") return kids;
  const rest = kids.slice(1);
  const target = rest.length ? union(rest.map((kid) => kid.box)) : node.box;
  /* a picture larger than its container shows a chosen part of itself; kept as
     an element it keeps showing that part */
  if (!target || covers(first.box, target) < 0.9 || covers(first.box, node.box) < 0.9) return kids;
  if (!rest.length && area(first.box) < area(node.box) * 0.5) return kids;
  node.backLayer = first.layer;
  node.backRaster = first.raster;
  return rest;
}

/* A layer that lies inside a bigger one painted below it belongs to it: the label
   of a button, the caption on a photo. It becomes that layer's child. */
function adopt(kids: CodeNode[]): CodeNode[] {
  const kept = kids.slice();
  for (let i = 0; i < kids.length; i += 1) {
    const item = kids[i];
    let best: CodeNode | null = null;
    for (let j = 0; j < i; j += 1) {
      const other = kids[j];
      if (other.kind === "text" || other.adopted) continue;
      if (area(other.box) < area(item.box) * 1.05) continue;
      if (containment(item.box, other.box) < 0.85) continue;
      if (!best || area(other.box) < area(best.box)) best = other;
    }
    if (!best) continue;
    item.adopted = true;
    best.children.push(item);
    kept.splice(kept.indexOf(item), 1);
  }
  return kept;
}

/* A column of rows that are all the same is a grid of cells. One list laid out
   in columns reads better than a list inside a list, and is what the design
   means. */
function promoteGrid(node: CodeNode): void {
  const rows = node.list;
  if (!rows || rows.axis !== "y") return;
  const cells = node.children[0].list;
  /* the cells of a row lie side by side at the same distance */
  if (!cells || cells.axis !== "x" || cells.count < 2) return;
  const first = cells.items;
  let gap = Infinity;
  for (let i = 1; i < first.length; i += 1) gap = Math.min(gap, first[i].box.x - right(first[i - 1].box));
  if (!(gap >= -TOL) || !first.every((cell, at) => at === 0 || near(cell.box.x - right(first[at - 1].box), gap, 1.5))) return;
  const all: CodeNode[] = [];
  for (const row of rows.items) {
    if (!row.list || row.list.count !== cells.count) return;
    all.push(...row.list.items);
  }
  node.list = { axis: "grid", count: all.length, columns: cells.count, items: all };
  node.layout = "grid";
  node.columns = cells.count;
  node.tracks = first.map((cell) => cell.box.w);
  node.colGap = round1(Math.max(0, gap));
  node.children = [all[0]];
}

function spread(node: CodeNode, visit: (kid: CodeNode) => void): void {
  visit(node);
  for (const kid of node.children) spread(kid, visit);
}

function organize(node: CodeNode, auto: boolean): void {
  /* a list lays its items out like any other children; the first stays as the
     template everything is written from */
  if (node.list) node.children = node.list.items.slice();
  let kids = takeBackground(node, node.children);
  if (auto) kids = adopt(kids);
  node.children = kids;
  const flow: CodeNode[] = [];
  for (const child of kids) {
    const free = auto && !child.rotate && containment(child.box, node.box) >= 0.9 &&
      !flow.some((item) => overlapRatio(item.box, child.box) > 0.12);
    if (free) flow.push(child);
    else {
      child.absolute = true;
      child.cover = sameBox(child.box, node.box);
    }
  }
  reset(node);
  let arranged = flow.length > 0 && arrange(node, flow);
  if (!arranged && flow.length > 1) {
    /* items that touch each other cannot stand in one row or column: keep those
       where the design has them and lay out the rest */
    const apart = flow.filter((item, index) => !flow.some((other, at) => at !== index && intersection(item.box, other.box) > 0));
    if (apart.length && arrange(node, apart)) {
      for (const item of flow) {
        if (apart.indexOf(item) < 0) {
          item.absolute = true;
          item.cover = sameBox(item.box, node.box);
        }
      }
      arranged = true;
    }
  }
  if (arranged) {
    takeGridList(node);
    /* The flow elements keep the order they were laid out in. An element that
       kept its own coordinates stands where the design painted it: before the
       first flow element the design painted after it. */
    const structure = node.children.slice();
    const paintIndex = new Map<CodeNode, number>();
    kids.forEach((kid, index) => paintIndex.set(kid, index));
    const firstPainted = new Map<CodeNode, number>();
    for (const top of structure) {
      /* every flow item is shown by the top-level element that holds it, and
         the other items of a list by the one written out */
      const items: CodeNode[] = [];
      spread(top, (kid) => items.push(kid));
      const info = node.list || top.list;
      if (info) for (const item of info.items) if (items.indexOf(item) < 0) items.push(item);
      let first = Infinity;
      for (const item of items) first = Math.min(first, paintIndex.get(item) == null ? Infinity : (paintIndex.get(item) as number));
      firstPainted.set(top, first);
    }
    const floating = kids.filter((kid) => kid.absolute);
    const children: CodeNode[] = [];
    for (const top of structure) {
      const limit = firstPainted.get(top) as number;
      while (floating.length && (paintIndex.get(floating[0]) as number) < limit) children.push(floating.shift() as CodeNode);
      children.push(top);
    }
    node.children = children.concat(floating);
  } else {
    node.children = kids;
    reset(node);
    for (const item of flow) {
      item.absolute = true;
      item.cover = sameBox(item.box, node.box);
    }
  }
  for (const child of node.children) organize(child, auto);
  /* the other items of a list are no longer children but still need a layout of their own */
  if (node.list) {
    for (const item of node.list.items) {
      if (node.children.indexOf(item) < 0) organize(item, auto);
    }
  }
  promoteGrid(node);
}

function nodeKind(kind: string): NodeKind {
  if (kind === "text") return "text";
  if (kind === "image") return "image";
  if (kind === "vector") return "vector";
  return "box";
}

function solid(fill: any): boolean {
  return Boolean(fill && fill.hex && (fill.alpha == null || Number(fill.alpha) > 0));
}

/* What an element shows besides its children. */
function painted(node: CodeNode): boolean {
  const layer: any = node.layer;
  if (node.raster) {
    /* the picture decides: it is either the shape itself or nothing at all */
    if (node.raster.kind === "picture" || node.raster.kind === "unknown") return true;
    if (node.raster.kind === "empty") return false;
    if (node.raster.colour) return true;
  }
  if (solid(layer.fill) || layer.gradient || layer.shadow || layer.backdrop || layer.maskSrc) return true;
  if (Array.isArray(layer.fills) && layer.fills.some((fill: any) => !fill ? false : solid(fill.solid) || fill.gradient || (fill.image && fill.image.src))) {
    return true;
  }
  return Boolean(layer.border && Number(layer.border.width) > 0);
}

/* A group that only grouped, a text without words, a picture that shows nothing
   or a shape whose picture is empty is not written. */
function prune(node: CodeNode, skipped: { pictures: number }): boolean {
  node.children = node.children.filter((kid) => prune(kid, skipped));
  if (node.layerIndex < 0) return node.children.length > 0;
  const layer: any = node.layer;
  if (node.children.length || node.backLayer) return true;
  if (node.kind === "text") return Boolean(textOf(layer)) || Boolean(layer.textSrc);
  /* a picture or an icon whose file never arrived cannot be drawn */
  if (node.kind === "image" || node.kind === "vector") {
    if (layer.src || (layer.svg && node.kind === "vector")) return true;
    skipped.pictures += 1;
    return false;
  }
  return painted(node);
}

function textOf(layer: any): string {
  const text = layer && layer.text;
  if (!text) return "";
  if (text.content != null && String(text.content).trim()) return String(text.content);
  if (Array.isArray(text.runs) && text.runs.length) {
    return text.runs.map((run: any) => String((run && run.t) || "")).join("");
  }
  return "";
}

/* The same rule the annotation page's renderer uses: a clip holds the layers
   after it that lie deeper, or share its depth and id. Returns, for every
   layer, the index of the clip that clips it, or -1. */
function clipOwners(layers: any[]): number[] {
  const owners: number[] = [];
  const open: number[] = [];
  layers.forEach((layer, index) => {
    while (open.length) {
      const clip = layers[open[open.length - 1]];
      if (layer.depth > clip.depth || (layer.depth === clip.depth && layer.clipId === clip.clipId)) break;
      open.pop();
    }
    owners[index] = open.length ? open[open.length - 1] : -1;
    if (layer.kind === "clip") open.push(index);
  });
  return owners;
}

export function buildCodeTree(board: any, options: { layout: "auto" | "absolute"; maxLayers: number }): LayoutTree {
  const layers: any[] = Array.isArray(board && board.layers) ? board.layers : [];
  const signatures = boardSignatures(layers);
  const owners = clipOwners(layers);
  const width = Math.max(1, Math.round(num(board && board.width)));
  const height = Math.max(1, Math.round(num(board && board.height)));
  const skipped = { placeholders: 0, zeroSize: 0, truncated: 0, pictures: 0 };
  const root = make(null, -1, "box", String((board && board.name) || "画板"), { x: 0, y: 0, w: width, h: height });
  const made: (CodeNode | null)[] = [];
  let used = 0;

  layers.forEach((layer, index) => {
    if (!layer || typeof layer !== "object") return;
    const kind = String(layer.kind || "");
    /* a layer nobody can see has no place in the code */
    const hidden = layer.placeholder || layer.hidden || layer.isVisible === false ||
      (layer.opacity != null && Number(layer.opacity) === 0);
    if (hidden) {
      skipped.placeholders += 1;
      return;
    }
    const boxShape = kind === "clip" && layer.clipBox && num(layer.clipBox.w) > 0 ? layer.clipBox : layer;
    const box = { x: num(boxShape.x), y: num(boxShape.y), w: num(boxShape.w), h: num(boxShape.h) };
    if (!(box.w > 0) || !(box.h > 0)) {
      skipped.zeroSize += 1;
      return;
    }
    if (used >= options.maxLayers) {
      skipped.truncated += 1;
      return;
    }
    used += 1;
    const node = make(layer, index, nodeKind(kind), String(layer.name || ""), box);
    node.signature = signatures.get(index) || "";
    node.clip = kind === "clip" || Boolean(layer.clipContent);
    if (kind !== "image" && kind !== "text" && kind !== "vector" && layer.src) node.raster = classifyRaster(layer);
    if (kind === "clip") node.rotate = layer.rotate == null ? 0 : num(layer.rotate);
    made[index] = node;
    let parent: CodeNode | null = null;
    /* the clip around a layer comes before the group the layer names */
    if (owners[index] >= 0) parent = made[owners[index]] || null;
    if (!parent) {
      const declared = layer.parent;
      if (declared != null && declared !== "") {
        const at = num(declared);
        if (at >= 0 && at < index && made[at]) parent = made[at];
      }
    }
    /* without a usable parent index the layer goes to the nearest earlier group that holds it */
    for (let j = index - 1; !parent && j >= 0; j -= 1) {
      const candidate = made[j];
      if (candidate && (candidate.layer.kind === "group" || candidate.layer.kind === "clip") &&
        num(layer.depth) > num(candidate.layer.depth) && containment(box, candidate.box) >= 0.98) {
        parent = candidate;
      }
    }
    (parent || root).children.push(node);
  });

  organize(root, options.layout !== "absolute");
  prune(root, skipped);

  const nodes: CodeNode[] = [];
  const stats = { elements: 0, rows: 0, columns: 0, grids: 0, lists: 0, absolute: 0, texts: 0, images: 0 };
  spread(root, (node) => {
    node.id = "n" + nodes.length;
    nodes.push(node);
    if (node === root) return;
    stats.elements += 1;
    if (node.list) {
      stats.lists += 1;
      stats.elements += node.list.count - 1;
    }
    if (node.layout === "row") stats.rows += 1;
    if (node.layout === "column") stats.columns += 1;
    if (node.layout === "grid") stats.grids += 1;
    if (node.absolute) stats.absolute += 1;
    if (node.kind === "text") stats.texts += 1;
    if (node.kind === "image") stats.images += 1;
  });

  return { root, nodes, skipped, stats };
}
