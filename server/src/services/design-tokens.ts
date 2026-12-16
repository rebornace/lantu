/* Project design tokens collected from real layer data. Deterministic: no
   colour guessing, no extra samples, no model. */

export interface TokenSource {
  projectId: string;
  projectName: string;
  designId: string;
  designName: string;
}

export interface TokenColor {
  hex: string;
  alpha: number;
  count: number;
  designs: string[];
  sources: TokenSource[];
}

export interface TokenType {
  family: string;
  size: number;
  weight: string;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  count: number;
  sample: string;
  designs: string[];
  sources: TokenSource[];
}

export interface TokenValue {
  value: string;
  count: number;
  designs: string[];
  sources: TokenSource[];
}

export interface DesignTokens {
  colors: TokenColor[];
  typography: TokenType[];
  radii: TokenValue[];
  shadows: TokenValue[];
  totals: { designs: number; boards: number; colors: number; fonts: number; radii: number; shadows: number };
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function round(value: unknown): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function parseHex(raw: string): { hex: string; alpha: number } | null {
  const value = raw.trim();
  if (!value) return null;
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgba) {
    const hex = "#" + [rgba[1], rgba[2], rgba[3]].map((part) => {
      const n = Math.max(0, Math.min(255, Number(part)));
      return ("0" + n.toString(16)).slice(-2).toUpperCase();
    }).join("");
    return { hex, alpha: rgba[4] == null ? 1 : Number(rgba[4]) };
  }
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split("").map((part) => part + part).join("");
  const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { hex: "#" + hex.slice(0, 6).toUpperCase(), alpha: Math.round(alpha * 100) / 100 };
}

function colorValue(value: any): { hex: string; alpha: number } | null {
  if (!value) return null;
  if (typeof value === "string") return parseHex(value);
  if (typeof value === "object" && value.hex) {
    const parsed = parseHex(text(value.hex));
    if (!parsed) return null;
    if (value.alpha != null) parsed.alpha = Math.round((Number(value.alpha) || 0) * 100) / 100;
    return parsed;
  }
  return null;
}

function colorCss(color: TokenColor): string {
  return color.alpha >= 1 ? color.hex : color.hex + " · " + Math.round(color.alpha * 100) + "%";
}

export function collectDesignTokens(designs: any[]): DesignTokens {
  const colors = new Map<string, TokenColor>();
  const types = new Map<string, TokenType>();
  const radii = new Map<string, TokenValue>();
  const shadows = new Map<string, TokenValue>();
  const boardCount = { value: 0 };
  const designList = (designs || []).filter((design) => design && Array.isArray(design.artboards));

  function addSource(row: { sources: TokenSource[] }, source: TokenSource): void {
    if (!row.sources) row.sources = [];
    if (!row.sources.some((item) => item.projectId === source.projectId && item.designId === source.designId)) {
      row.sources.push(source);
    }
  }

  function addColor(value: any, designName: string, source: TokenSource): void {
    const parsed = colorValue(value);
    if (!parsed) return;
    const key = parsed.hex.toLowerCase() + "|" + parsed.alpha;
    const row = colors.get(key) || { hex: parsed.hex, alpha: parsed.alpha, count: 0, designs: [], sources: [] };
    row.count += 1;
    if (row.designs.indexOf(designName) < 0) row.designs.push(designName);
    addSource(row, source);
    colors.set(key, row);
  }

  function addGradient(value: unknown, designName: string, source: TokenSource): void {
    const raw = text(value);
    const found = raw.match(/#[0-9a-f]{3,8}\b/gi) || [];
    found.forEach((hex) => addColor(hex, designName, source));
  }

  function addValue(map: Map<string, TokenValue>, value: string, designName: string, source: TokenSource): void {
    const clean = value.trim();
    if (!clean) return;
    const row = map.get(clean) || { value: clean, count: 0, designs: [], sources: [] };
    row.count += 1;
    if (row.designs.indexOf(designName) < 0) row.designs.push(designName);
    addSource(row, source);
    map.set(clean, row);
  }

  designList.forEach((design) => {
    const designName = text(design.name) || text(design.id) || "设计稿";
    const source: TokenSource = {
      projectId: text(design.projectId),
      projectName: text(design.projectName) || "项目",
      designId: text(design.id),
      designName
    };
    (design.artboards || []).forEach((board: any) => {
      if (!board) return;
      boardCount.value += 1;
      addColor(board.background, designName, source);
      (Array.isArray(board.palette) ? board.palette : []).forEach((item: any) => addColor(item, designName, source));
      (Array.isArray(board.layers) ? board.layers : []).forEach((layer: any) => {
        if (!layer || layer.placeholder) return;
        addColor(layer.fill, designName, source);
        (Array.isArray(layer.fills) ? layer.fills : []).forEach((fill: any) => {
          if (fill && fill.solid) addColor(fill.solid, designName, source);
          if (fill && fill.gradient) addGradient(fill.gradient, designName, source);
        });
        if (layer.border && layer.border.color) addColor(layer.border.color, designName, source);
        (Array.isArray(layer.vectorColors) ? layer.vectorColors : []).forEach((hex: string) => addColor(hex, designName, source));
        if (layer.gradient) addGradient(layer.gradient, designName, source);
        if (layer.text && layer.text.color) addColor(layer.text.color, designName, source);
        if (layer.shadow) {
          addValue(shadows, text(layer.shadow), designName, source);
          const shadowColors = text(layer.shadow).match(/#[0-9a-f]{3,8}\b/gi) || [];
          shadowColors.forEach((hex) => addColor(hex, designName, source));
        }
        if (Number(layer.radius) > 0) addValue(radii, round(layer.radius) + "px", designName, source);
        if (layer.kind === "text" && layer.text) {
          const style = layer.text;
          const family = text(style.family).trim();
          const size = Number(style.size) || 0;
          if (!family || !(size > 0)) return;
          const weight = text(style.weight).trim() || "400";
          const lineHeight = Number(style.lineHeight) || 0;
          const letterSpacing = round(style.letterSpacing);
          const color = colorValue(style.color);
          const colorHex = color ? color.hex : "";
          const key = [family, size, weight, lineHeight, letterSpacing, colorHex].join("|");
          const row = types.get(key) || {
            family, size, weight, lineHeight, letterSpacing, color: colorHex,
            count: 0,
            sample: text(style.content).replace(/\s+/g, " ").trim().slice(0, 24),
            designs: [],
            sources: []
          };
          row.count += 1;
          if (row.designs.indexOf(designName) < 0) row.designs.push(designName);
          addSource(row, source);
          types.set(key, row);
        }
      });
    });
  });

  const colorRows = Array.from(colors.values()).sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
  const typeRows = Array.from(types.values()).sort((a, b) => b.count - a.count || b.size - a.size || a.family.localeCompare(b.family));
  const radiusRows = Array.from(radii.values()).sort((a, b) => b.count - a.count || parseFloat(a.value) - parseFloat(b.value));
  const shadowRows = Array.from(shadows.values()).sort((a, b) => b.count - a.count);

  return {
    colors: colorRows,
    typography: typeRows,
    radii: radiusRows,
    shadows: shadowRows,
    totals: {
      designs: designList.length,
      boards: boardCount.value,
      colors: colorRows.length,
      fonts: typeRows.length,
      radii: radiusRows.length,
      shadows: shadowRows.length
    }
  };
}

export function tokensCss(tokens: DesignTokens): string {
  const lines: string[] = [":root {"];
  tokens.colors.forEach((color, index) => {
    let css = color.hex;
    if (color.alpha < 1) {
      const raw = color.hex.replace("#", "");
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      css = "rgba(" + r + ", " + g + ", " + b + ", " + color.alpha + ")";
    }
    lines.push("  --color-" + (index + 1) + ": " + css + ";");
  });
  const families: string[] = [];
  const sizes: number[] = [];
  const weights: string[] = [];
  const lineHeights: number[] = [];
  tokens.typography.forEach((type) => {
    if (families.indexOf(type.family) < 0) families.push(type.family);
    if (sizes.indexOf(type.size) < 0) sizes.push(type.size);
    if (weights.indexOf(type.weight) < 0) weights.push(type.weight);
    if (type.lineHeight > 0 && lineHeights.indexOf(type.lineHeight) < 0) lineHeights.push(type.lineHeight);
  });
  families.forEach((family, index) => lines.push("  --font-family-" + (index + 1) + ': "' + family.replace(/"/g, "") + '";'));
  sizes.forEach((size, index) => lines.push("  --font-size-" + (index + 1) + ": " + size + "px;"));
  weights.forEach((weight, index) => lines.push("  --font-weight-" + (index + 1) + ": " + weight + ";"));
  lineHeights.forEach((lineHeight, index) => lines.push("  --line-height-" + (index + 1) + ": " + lineHeight + "px;"));
  tokens.radii.forEach((radius, index) => lines.push("  --radius-" + (index + 1) + ": " + radius.value + ";"));
  tokens.shadows.forEach((shadow, index) => lines.push("  --shadow-" + (index + 1) + ": " + shadow.value + ";"));
  lines.push("}", "");
  tokens.typography.forEach((type, index) => {
    lines.push(".text-" + (index + 1) + " {");
    lines.push('  font-family: "' + type.family.replace(/"/g, "") + '", "Noto Sans SC", sans-serif;');
    lines.push("  font-size: " + type.size + "px;");
    lines.push("  font-weight: " + type.weight + ";");
    if (type.lineHeight > 0) lines.push("  line-height: " + type.lineHeight + "px;");
    if (type.letterSpacing) lines.push("  letter-spacing: " + type.letterSpacing + "px;");
    if (type.color) lines.push("  color: " + type.color + ";");
    lines.push("}", "");
  });
  return lines.join("\n").trim() + "\n";
}
