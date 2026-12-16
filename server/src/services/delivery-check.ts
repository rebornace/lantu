/* Delivery readiness: find the gaps that make a design hard to hand off.
   Pure data in, pure data out; the same file powers the browser dialog and
   the delivery API / ZIP checklist. */

export type DeliveryCategory = "color" | "font" | "slice" | "spec";
export type DeliverySeverity = "error" | "warning";

export interface DeliveryIssue {
  category: DeliveryCategory;
  severity: DeliverySeverity;
  message: string;
  layerIndex: number | null;
  layerName: string;
  layerKind: string;
}

export interface DeliveryBoardCheck {
  index: number;
  name: string;
  errors: number;
  warnings: number;
  issues: DeliveryIssue[];
}

export interface DeliveryCheck {
  ok: boolean;
  deliverable: boolean;
  design: string;
  totals: {
    boards: number;
    layers: number;
    errors: number;
    warnings: number;
    color: number;
    font: number;
    slice: number;
    spec: number;
  };
  categories: Record<DeliveryCategory, { errors: number; warnings: number }>;
  global: DeliveryIssue[];
  boards: DeliveryBoardCheck[];
}

const CATEGORIES: DeliveryCategory[] = ["color", "font", "slice", "spec"];
const KNOWN_KINDS = new Set(["text", "image", "shape", "vector", "group", "clip"]);
const GENERIC_NAME = /^(图层|矩形|椭圆|圆形|形状|文本|文字|图片|图像|编组|分组|组|路径|矢量|蒙版|容器|Layer|Shape|Rectangle|Ellipse|Text|Image|Group|Frame|Vector|Path|Mask|Container|Component|Instance)[\s\d._-]*$/i;

export function isGenericLayerName(value: unknown): boolean {
  const name = text(value).trim();
  return !name || GENERIC_NAME.test(name);
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function colorValue(value: unknown): string {
  if (!value || typeof value !== "object") return text(value);
  return text((value as { hex?: unknown }).hex);
}

function validColor(value: unknown): boolean {
  const raw = colorValue(value).trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return true;
  return /^rgba?\(\s*\d/i.test(raw);
}

function gradientHasColor(value: unknown): boolean {
  const raw = text(value);
  return /#[0-9a-f]{3,8}/i.test(raw) || /rgba?\(/i.test(raw);
}

function fillIssue(layer: any): boolean {
  const fills = Array.isArray(layer.fills) ? layer.fills : null;
  if (fills && fills.length) {
    return !fills.some((fill: any) => {
      if (!fill) return false;
      if (fill.solid) return validColor(fill.solid);
      if (fill.gradient) return gradientHasColor(fill.gradient);
      if (fill.image) return true;
      return false;
    });
  }
  if (layer.gradient) return !gradientHasColor(layer.gradient);
  if (layer.fill) return !validColor(layer.fill);
  return false;
}

function sliceNameOf(layer: any): string {
  const slice = layer && layer.slice && layer.slice.enabled ? layer.slice : null;
  return text(slice && slice.name ? slice.name : layer && layer.name).trim();
}

function sliceTargets(layers: any[]): any[] {
  const marked = layers.filter((layer) => layer && layer.slice && layer.slice.enabled);
  return marked.length ? marked : layers.filter((layer) => layer && layer.kind === "image");
}

function namesForSlices(layers: any[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  sliceTargets(layers).forEach((layer) => {
    const index = layers.indexOf(layer);
    if (index < 0) return;
    const name = sliceNameOf(layer);
    if (!name) return;
    const key = name.toLowerCase();
    const list = map.get(key) || [];
    list.push(index);
    map.set(key, list);
  });
  return map;
}

export function checkDelivery(design: any): DeliveryCheck {
  const artboards = Array.isArray(design && design.artboards) ? design.artboards : [];
  const global: DeliveryIssue[] = [];
  const boards: DeliveryBoardCheck[] = [];
  const categories: DeliveryCheck["categories"] = {
    color: { errors: 0, warnings: 0 },
    font: { errors: 0, warnings: 0 },
    slice: { errors: 0, warnings: 0 },
    spec: { errors: 0, warnings: 0 }
  };
  let layerCount = 0;
  let errors = 0;
  let warnings = 0;

  function add(issues: DeliveryIssue[], category: DeliveryCategory, severity: DeliverySeverity, message: string, layer?: any, layerIndex?: number): void {
    issues.push({
      category,
      severity,
      message,
      layerIndex: typeof layerIndex === "number" ? layerIndex : null,
      layerName: layer ? text(layer.name) : "",
      layerKind: layer ? text(layer.kind) : ""
    });
    categories[category][severity === "error" ? "errors" : "warnings"] += 1;
    if (severity === "error") errors += 1;
    else warnings += 1;
  }

  if (!artboards.length) {
    add(global, "spec", "error", "设计稿没有任何画板，无法交付");
  }

  artboards.forEach((board: any, boardIndex: number) => {
    const issues: DeliveryIssue[] = [];
    const layers = board && Array.isArray(board.layers) ? board.layers : [];
    layerCount += layers.length;
    if (!(Number(board && board.width) > 0) || !(Number(board && board.height) > 0)) {
      add(issues, "spec", "error", "画板尺寸为 0，无法标注和导出");
    }
    if (!layers.length) {
      add(issues, "spec", "warning", "空画板：没有任何可交付图层");
    }
    const sliceNames = namesForSlices(layers);

    layers.forEach((layer: any, layerIndex: number) => {
      if (!layer || layer.placeholder) return;
      const kind = text(layer.kind);
      if (kind === "group" || kind === "clip") return;

      if (!KNOWN_KINDS.has(kind)) {
        add(issues, "spec", "warning", "图层类型缺失或未知，前端无法判断如何还原", layer, layerIndex);
      }

      /* colour */
      if (kind === "text") {
        const color = layer.text && layer.text.color;
        if (!validColor(color)) {
          add(issues, "color", "warning", "文字颜色缺失，开发只能用近似色", layer, layerIndex);
        }
      } else if (kind !== "image" && fillIssue(layer)) {
        add(issues, "color", "warning", "填充色缺少有效色值", layer, layerIndex);
      }
      if (layer.border && Number(layer.border.width) > 0 && !validColor(layer.border.color)) {
        add(issues, "color", "warning", "描边缺少有效颜色", layer, layerIndex);
      }

      /* type */
      if (kind === "text") {
        const style = layer.text;
        if (!style) {
          add(issues, "font", "error", "文字图层缺少文字样式", layer, layerIndex);
        } else {
          if (!text(style.family).trim()) {
            add(issues, "font", "warning", "字体缺失，开发无法确认用哪个字体", layer, layerIndex);
          }
          if (!(Number(style.size) > 0)) {
            add(issues, "font", "warning", "字号缺失或为 0", layer, layerIndex);
          }
          if (!text(style.weight).trim()) {
            add(issues, "font", "warning", "字重缺失", layer, layerIndex);
          }
          if (!text(style.content).trim()) {
            add(issues, "font", "warning", "文本内容为空，可能是没填的占位文案", layer, layerIndex);
          }
        }
      }

      /* slices */
      if (kind === "image") {
        if (!text(layer.src).trim()) {
          add(issues, "slice", "error", "图片图层没有源文件，无法导出切图", layer, layerIndex);
        }
      }
      const sliceName = sliceNameOf(layer);
      const same = sliceName ? sliceNames.get(sliceName.toLowerCase()) || [] : [];
      if (same.length > 1 && same[0] === layerIndex) {
        add(issues, "slice", "warning", "切图名称与后面的切图重复（" + sliceName + "），导出会互相覆盖", layer, layerIndex);
      } else if (same.length > 1 && same.indexOf(layerIndex) > 0) {
        add(issues, "slice", "warning", "切图名称与前面的切图重复（" + sliceName + "），导出会互相覆盖", layer, layerIndex);
      }

      /* specs */
      if (!(Number(layer.w) > 0) || !(Number(layer.h) > 0)) {
        add(issues, "spec", "error", "图层没有尺寸，无法测量或标注", layer, layerIndex);
      }
      const name = text(layer.name).trim();
      if (!name || GENERIC_NAME.test(name)) {
        add(issues, "spec", "warning", "图层未命名，标注和切图难以对应到设计项", layer, layerIndex);
      }
    });

    boards.push({
      index: boardIndex,
      name: text(board && board.name) || "画板 " + (boardIndex + 1),
      errors: issues.filter((issue) => issue.severity === "error").length,
      warnings: issues.filter((issue) => issue.severity === "warning").length,
      issues
    });
  });

  const totals: DeliveryCheck["totals"] = {
    boards: boards.length,
    layers: layerCount,
    errors,
    warnings,
    color: 0,
    font: 0,
    slice: 0,
    spec: 0
  };
  for (const category of CATEGORIES) {
    totals[category] = categories[category].errors + categories[category].warnings;
  }

  return {
    ok: errors === 0,
    deliverable: errors === 0,
    design: text(design && design.name) || "设计稿",
    totals,
    categories,
    global,
    boards
  };
}
