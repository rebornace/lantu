/* Deterministic cleanup for delivery warnings: layer names, duplicate slice
   names and missing text metadata that can be copied from other text on the
   same design. Nothing is invented from a model; every change is listed. */

import { isGenericLayerName } from "./delivery-check";

export interface DeliveryFixChange {
  boardIndex: number;
  boardName: string;
  layerIndex: number;
  layerName: string;
  category: "name" | "slice" | "font" | "color";
  field: string;
  oldValue: string;
  newValue: string;
  reason: string;
}

export interface DeliveryFixResult {
  design: any;
  changes: DeliveryFixChange[];
  counts: { name: number; slice: number; font: number; color: number };
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function colorHex(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  return text((value as { hex?: unknown }).hex).trim();
}

function validHex(value: unknown): boolean {
  const raw = colorHex(value);
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw) || /^rgba?\(/i.test(raw);
}

function round(value: unknown): number {
  return Math.round(Number(value) || 0);
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  values.forEach((value) => {
    if (!value) return;
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  let best = "";
  let bestCount = 0;
  counts.forEach((count, value) => {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  });
  return best;
}

function generatedName(layer: any): string {
  const kind = text(layer.kind);
  const size = round(layer.w) + "×" + round(layer.h);
  if (kind === "text") {
    const content = text(layer.text && layer.text.content).replace(/\s+/g, " ").trim().slice(0, 12);
    return content ? "文本 · " + content : "文本 " + size;
  }
  if (kind === "image") return "图片 " + size;
  if (kind === "vector") return "矢量图标 " + size;
  if (kind === "shape") {
    const prefix = Number(layer.radius) > 0 ? "圆角矩形" : "矩形";
    return prefix + " " + size;
  }
  return "图层 " + size;
}

function textProfile(board: any, design: any) {
  const collect = (layers: any[]) => {
    const families: string[] = [];
    const weights: string[] = [];
    const colors: string[] = [];
    const lineHeights: string[] = [];
    const lineHeightsBySize: Record<string, string[]> = {};
    let lineHeightSum = 0;
    let lineHeightCount = 0;
    layers.forEach((layer) => {
      if (!layer || layer.placeholder || layer.kind !== "text" || !layer.text) return;
      const style = layer.text;
      if (text(style.family).trim()) families.push(text(style.family).trim());
      if (text(style.weight).trim()) weights.push(text(style.weight).trim());
      if (style.color && validHex(style.color)) colors.push(colorHex(style.color));
      if (Number(style.lineHeight) > 0) {
        lineHeights.push(String(Number(style.lineHeight)));
        lineHeightSum += Number(style.lineHeight);
        lineHeightCount += 1;
        const sizeKey = String(round(style.size));
        lineHeightsBySize[sizeKey] = lineHeightsBySize[sizeKey] || [];
        lineHeightsBySize[sizeKey].push(String(Number(style.lineHeight)));
      }
    });
    const bySize: Record<string, string> = {};
    Object.keys(lineHeightsBySize).forEach((key) => {
      bySize[key] = mostCommon(lineHeightsBySize[key]);
    });
    return {
      family: mostCommon(families),
      weight: mostCommon(weights),
      color: mostCommon(colors),
      lineHeight: mostCommon(lineHeights),
      lineHeightAverage: lineHeightCount ? lineHeightSum / lineHeightCount : 0,
      lineHeightsBySize: bySize
    };
  };
  const designLayers: any[] = [];
  (design.artboards || []).forEach((item: any) => {
    (item.layers || []).forEach((layer: any) => designLayers.push(layer));
  });
  return {
    board: collect(board.layers || []),
    design: collect(designLayers)
  };
}

export function proposeDeliveryFixes(design: any): DeliveryFixResult {
  const patched = JSON.parse(JSON.stringify(design || {}));
  const changes: DeliveryFixChange[] = [];
  const counts = { name: 0, slice: 0, font: 0, color: 0 };

  (patched.artboards || []).forEach((board: any, boardIndex: number) => {
    const boardName = text(board && board.name) || "画板 " + (boardIndex + 1);
    const layers = Array.isArray(board && board.layers) ? board.layers : [];
    const used = new Set<string>();

    layers.forEach((layer: any) => {
      if (!layer || layer.placeholder) return;
      const kind = text(layer.kind);
      if (kind === "group" || kind === "clip") return;
      const name = text(layer.name).trim();
      if (name && !isGenericLayerName(name)) used.add(name.toLowerCase());
    });

    layers.forEach((layer: any, layerIndex: number) => {
      if (!layer || layer.placeholder) return;
      const kind = text(layer.kind);
      if (kind === "group" || kind === "clip") return;
      const current = text(layer.name).trim();
      if (current && !isGenericLayerName(current)) return;
      let next = generatedName(layer);
      let suffix = 2;
      while (used.has(next.toLowerCase())) {
        next = generatedName(layer) + " " + suffix;
        suffix += 1;
      }
      used.add(next.toLowerCase());
      changes.push({
        boardIndex,
        boardName,
        layerIndex,
        layerName: current || "未命名图层",
        category: "name",
        field: "名称",
        oldValue: current || "（空）",
        newValue: next,
        reason: "图层名是默认名或为空，按类型和尺寸生成可对应名称"
      });
      counts.name += 1;
      layer.name = next;
    });

    /* Slice files are written by slice name: duplicates overwrite each other.
       When the board has marked slices, only those are exported. */
    const markedSlices = layers.filter((layer: any) => layer && layer.slice && layer.slice.enabled);
    const sliceTargets = markedSlices.length ? markedSlices : layers.filter((layer: any) => layer && layer.kind === "image");
    markedSlices.forEach((layer: any) => {
      const name = text(layer.slice && layer.slice.name ? layer.slice.name : layer.name).trim();
      if (name) used.add(name.toLowerCase());
    });
    const seenSlices = new Map<string, number>();
    sliceTargets.forEach((layer: any) => {
      if (!layer || layer.placeholder) return;
      const layerIndex = layers.indexOf(layer);
      const marked = Boolean(layer.slice && layer.slice.enabled);
      const name = text(marked && layer.slice.name ? layer.slice.name : layer.name).trim();
      if (!name) return;
      const key = name.toLowerCase();
      const seen = seenSlices.get(key) || 0;
      seenSlices.set(key, seen + 1);
      if (!seen) return;
      let next = name + " " + (seen + 1);
      let suffix = seen + 2;
      while (used.has(next.toLowerCase())) {
        next = name + " " + suffix;
        suffix += 1;
      }
      used.add(next.toLowerCase());
      changes.push({
        boardIndex,
        boardName,
        layerIndex,
        layerName: name,
        category: "slice",
        field: "切图名称",
        oldValue: name,
        newValue: next,
        reason: "同一画板里有同名切图，导出会互相覆盖"
      });
      counts.slice += 1;
      if (marked) layer.slice.name = next;
      else layer.name = next;
    });

    const profile = textProfile(board, patched);
    const fallback = profile.board;
    const designDefault = profile.design;

    layers.forEach((layer: any, layerIndex: number) => {
      if (!layer || layer.placeholder || layer.kind !== "text" || !layer.text) return;
      const style = layer.text;
      const label = text(layer.name) || "文本图层";
      const size = Number(style.size) || 0;

      if (!text(style.family).trim()) {
        const family = fallback.family || designDefault.family;
        if (family) {
          changes.push({
            boardIndex, boardName, layerIndex, layerName: label,
            category: "font", field: "字体", oldValue: "（空）", newValue: family,
            reason: "使用本设计稿里出现最多的字体"
          });
          counts.font += 1;
          style.family = family;
        }
      }

      if (!text(style.weight).trim()) {
        const weight = fallback.weight || designDefault.weight || "400";
        changes.push({
          boardIndex, boardName, layerIndex, layerName: label,
          category: "font", field: "字重", oldValue: "（空）", newValue: weight,
          reason: fallback.weight || designDefault.weight ? "使用本设计稿里出现最多的字重" : "默认常规字重 400"
        });
        counts.font += 1;
        style.weight = weight;
      }

      if (!validHex(style.color)) {
        const color = (layer.fill && validHex(layer.fill) ? colorHex(layer.fill) : "") ||
          fallback.color || designDefault.color;
        if (color) {
          changes.push({
            boardIndex, boardName, layerIndex, layerName: label,
            category: "color", field: "文字颜色", oldValue: "（空）", newValue: color,
            reason: layer.fill && validHex(layer.fill) ? "沿用图层的填充色" : "使用本设计稿里出现最多的文字颜色"
          });
          counts.color += 1;
          style.color = { hex: color, alpha: 1 };
          if (!layer.fill) layer.fill = { hex: color, alpha: 1 };
        }
      }

      if (!(Number(style.lineHeight) > 0) && size > 0) {
        const sizeKey = String(round(size));
        const sameSize = Number(
          (fallback.lineHeightsBySize && fallback.lineHeightsBySize[sizeKey]) ||
          (designDefault.lineHeightsBySize && designDefault.lineHeightsBySize[sizeKey]) ||
          0
        );
        const common = Number(fallback.lineHeight || designDefault.lineHeight) || 0;
        const lineHeight = Math.round(sameSize > 0 ? sameSize : common > 0 ? common : size * 1.4);
        changes.push({
          boardIndex, boardName, layerIndex, layerName: label,
          category: "font", field: "行高", oldValue: "（空）", newValue: String(lineHeight),
          reason: sameSize > 0 ? "使用同字号文字的行高" : common > 0 ? "使用本设计稿里出现最多的行高" : "按字号 1.4 倍补齐"
        });
        counts.font += 1;
        style.lineHeight = lineHeight;
      }
    });
  });

  return { design: patched, changes, counts };
}
