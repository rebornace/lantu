import { tokensCss, type DesignTokens, type TokenColor } from "./design-tokens";

/* Design token exports for agents and codebases: W3C Design Tokens (DTCG), CSS variables, a Tailwind theme
   extension and plain JSON. Names are deterministic: rank by real usage count, then value. */

export type TokenFormat = "dtcg" | "css" | "tailwind" | "tailwind4" | "json";

export type TokenExportFailure = { status: number; code: string; message: string };
export type TokenExportResult = ({ ok: true; value: TokenExport } | { ok: false; failure: TokenExportFailure });

export interface TokenExport {
  format: TokenFormat;
  fileName: string;
  mime: string;
  content: string;
  generatedAt: string;
  projects: Array<{ id: string; name: string; teamId: string }>;
  totals: DesignTokens["totals"];
}

function pad(index: number): string {
  return String(index + 1).padStart(2, "0");
}

interface ColorValue {
  colorSpace: "srgb";
  components: [number, number, number];
  alpha: number;
}

interface DimensionValue {
  value: number;
  unit: "px";
}

function colorValue(color: TokenColor): string {
  if (color.alpha >= 1) return color.hex;
  return "rgba(" + rgbParts(color.hex).join(", ") + ", " + color.alpha + ")";
}

function rgbParts(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
}

function colorComponents(hex: string, alpha: number): ColorValue {
  return {
    colorSpace: "srgb",
    components: (rgbParts(hex).map((part) => Math.round((part / 255) * 10000) / 10000) as [number, number, number]),
    alpha
  };
}

export function parseCssColor(raw: string): { hex: string; alpha: number } | null {
  const value = raw.trim();
  if (!value) return null;
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgba) {
    const parts = [rgba[1], rgba[2], rgba[3]].map((part) => Math.max(0, Math.min(255, Math.round(Number(part)))));
    const hex = "#" + parts.map((part) => ("0" + part.toString(16)).slice(-2).toUpperCase()).join("");
    return { hex, alpha: rgba[4] == null ? 1 : Math.round(Number(rgba[4]) * 100) / 100 };
  }
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split("").map((part) => part + part).join("");
  const alpha = hex.length === 8 ? Math.round((parseInt(hex.slice(6, 8), 16) / 255) * 100) / 100 : 1;
  return { hex: "#" + hex.slice(0, 6).toUpperCase(), alpha };
}

function splitShadowList(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts.filter(Boolean);
}

function dtcgShadow(value: string): unknown {
  const parts = splitShadowList(value);
  if (!parts.length) return value;
  const shadows: Array<Record<string, unknown>> = [];
  for (const part of parts) {
    let rest = part;
    const inset = /(^|\s)inset(\s|$)/i.test(rest);
    rest = rest.replace(/(^|\s)inset(\s|$)/gi, " ").trim();
    let colorRaw = "";
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(rest);
    if (colorMatch) {
      colorRaw = colorMatch[0];
      rest = rest.replace(colorRaw, " ").trim();
    }
    const lengths = rest.split(/\s+/).filter(Boolean).map((item) => {
      if (item === "0") return 0;
      const match = /^(-?[\d.]+)px$/i.exec(item);
      return match ? Number(match[1]) : null;
    });
    if (lengths.some((item) => item === null) || lengths.length < 2 || lengths.length > 4) return value;
    const parsedColor = parseCssColor(colorRaw || "#000000");
    if (!parsedColor) return value;
    const [offsetX, offsetY, blur = 0, spread = 0] = lengths as number[];
    const shadow: Record<string, unknown> = {
      color: colorComponents(parsedColor.hex, parsedColor.alpha),
      offsetX: { value: offsetX, unit: "px" } as DimensionValue,
      offsetY: { value: offsetY, unit: "px" } as DimensionValue,
      blur: { value: blur, unit: "px" } as DimensionValue,
      spread: { value: spread, unit: "px" } as DimensionValue
    };
    if (inset) shadow.inset = true;
    shadows.push(shadow);
  }
  return shadows.length === 1 ? shadows[0] : shadows;
}

function compactTokens(tokens: DesignTokens) {
  return {
    totals: tokens.totals,
    colors: tokens.colors.map((row) => ({ hex: row.hex, alpha: row.alpha, count: row.count })),
    typography: tokens.typography.map((row) => ({
      family: row.family,
      size: row.size,
      weight: row.weight,
      lineHeight: row.lineHeight,
      letterSpacing: row.letterSpacing,
      color: row.color,
      count: row.count
    })),
    radii: tokens.radii.map((row) => ({ value: row.value, count: row.count })),
    shadows: tokens.shadows.map((row) => ({ value: row.value, count: row.count }))
  };
}

function dtcg(tokens: DesignTokens): string {
  const color: Record<string, unknown> = {};
  tokens.colors.forEach((row, index) => {
    color["color-" + pad(index)] = {
      $type: "color",
      $value: colorComponents(row.hex, row.alpha),
      $description: row.hex + " · used " + row.count + " times"
    };
  });
  const typography: Record<string, unknown> = {};
  tokens.typography.forEach((row, index) => {
    const weightNumber = Number(row.weight);
    const value: Record<string, unknown> = {
      fontFamily: row.family,
      fontSize: { value: row.size, unit: "px" } as DimensionValue,
      fontWeight: row.weight.trim() !== "" && Number.isFinite(weightNumber) ? weightNumber : row.weight
    };
    if (row.lineHeight > 0) value.lineHeight = { value: row.lineHeight, unit: "px" } as DimensionValue;
    if (row.letterSpacing) value.letterSpacing = { value: row.letterSpacing, unit: "px" } as DimensionValue;
    const parsedColor = parseCssColor(row.color);
    if (parsedColor) value.color = colorComponents(parsedColor.hex, parsedColor.alpha);
    typography["text-" + pad(index)] = {
      $type: "typography",
      $value: value,
      $description: "used " + row.count + " times"
    };
  });
  const radius: Record<string, unknown> = {};
  tokens.radii.forEach((row, index) => {
    radius["radius-" + pad(index)] = {
      $type: "dimension",
      $value: { value: parseFloat(row.value) || 0, unit: "px" } as DimensionValue,
      $description: row.value + " · used " + row.count + " times"
    };
  });
  const shadow: Record<string, unknown> = {};
  tokens.shadows.forEach((row, index) => {
    shadow["shadow-" + pad(index)] = {
      $type: "shadow",
      $value: dtcgShadow(row.value),
      $description: "used " + row.count + " times",
      $extensions: { "com.raai.lantu": { css: row.value } }
    };
  });
  return JSON.stringify({ color, typography, radius, shadow }, null, 2) + "\n";
}

function tailwind(tokens: DesignTokens): string {
  const colors: Record<string, string> = {};
  tokens.colors.forEach((row, index) => { colors["lantu-color-" + (index + 1)] = colorValue(row); });
  const radius: Record<string, string> = {};
  tokens.radii.forEach((row, index) => { radius["lantu-radius-" + (index + 1)] = row.value; });
  const shadow: Record<string, string> = {};
  tokens.shadows.forEach((row, index) => { shadow["lantu-shadow-" + (index + 1)] = row.value; });
  const fontFamily: Record<string, string[]> = {};
  const families: string[] = [];
  tokens.typography.forEach((row) => { if (families.indexOf(row.family) < 0) families.push(row.family); });
  families.forEach((family, index) => { fontFamily["lantu-font-" + (index + 1)] = [family]; });
  const fontSize: Record<string, unknown> = {};
  tokens.typography.forEach((row, index) => {
    const options: Record<string, unknown> = {};
    if (row.lineHeight > 0) options.lineHeight = row.lineHeight + "px";
    if (row.letterSpacing) options.letterSpacing = row.letterSpacing + "px";
    if (row.weight) options.fontWeight = /^\d+$/.test(row.weight) ? Number(row.weight) : row.weight;
    fontSize["lantu-text-" + (index + 1)] = Object.keys(options).length ? [row.size + "px", options] : row.size + "px";
  });
  return [
    "/** @type {import('tailwindcss').Config} */",
    "module.exports = {",
    "  theme: {",
    "    extend: {",
    "      colors: " + JSON.stringify(colors, null, 2).replace(/\n/g, "\n      ") + ",",
    "      borderRadius: " + JSON.stringify(radius, null, 2).replace(/\n/g, "\n      ") + ",",
    "      boxShadow: " + JSON.stringify(shadow, null, 2).replace(/\n/g, "\n      ") + ",",
    "      fontFamily: " + JSON.stringify(fontFamily, null, 2).replace(/\n/g, "\n      ") + ",",
    "      fontSize: " + JSON.stringify(fontSize, null, 2).replace(/\n/g, "\n      ") + "",
    "    }",
    "  }",
    "};",
    ""
  ].join("\n");
}

function tailwind4(tokens: DesignTokens): string {
  const lines: string[] = ["@theme {"];
  tokens.colors.forEach((row, index) => {
    lines.push("  --color-lantu-color-" + (index + 1) + ": " + colorValue(row) + ";");
  });
  tokens.radii.forEach((row, index) => {
    lines.push("  --radius-lantu-radius-" + (index + 1) + ": " + row.value + ";");
  });
  tokens.shadows.forEach((row, index) => {
    lines.push("  --shadow-lantu-shadow-" + (index + 1) + ": " + row.value + ";");
  });
  const families: string[] = [];
  tokens.typography.forEach((row) => { if (families.indexOf(row.family) < 0) families.push(row.family); });
  families.forEach((family, index) => {
    lines.push('  --font-lantu-font-' + (index + 1) + ': "' + family.replace(/"/g, "") + '";');
  });
  tokens.typography.forEach((row, index) => {
    const key = "--text-lantu-text-" + (index + 1);
    lines.push("  " + key + ": " + row.size + "px;");
    if (row.lineHeight > 0) lines.push("  " + key + "--line-height: " + row.lineHeight + "px;");
    if (row.weight) lines.push("  " + key + "--font-weight: " + row.weight + ";");
    if (row.letterSpacing) lines.push("  " + key + "--letter-spacing: " + row.letterSpacing + "px;");
  });
  lines.push("}", "");
  return lines.join("\n");
}

export function formatDesignTokens(tokens: DesignTokens, rawFormat: unknown, projects: Array<{ id: string; name: string; teamId: string }>, generatedAt: string): TokenExportResult {
  const format = String(rawFormat || "dtcg").toLowerCase();
  if (format !== "dtcg" && format !== "css" && format !== "tailwind" && format !== "tailwind4" && format !== "json") {
    return { ok: false, failure: { status: 400, code: "bad_format", message: "format 只能是 dtcg、css、tailwind、tailwind4 或 json" } };
  }
  const files: Record<TokenFormat, { fileName: string; mime: string }> = {
    dtcg: { fileName: "lantu-tokens.dtcg.json", mime: "application/json" },
    css: { fileName: "lantu-tokens.css", mime: "text/css" },
    tailwind: { fileName: "tailwind.config.cjs", mime: "text/javascript" },
    tailwind4: { fileName: "lantu-theme.css", mime: "text/css" },
    json: { fileName: "lantu-tokens.json", mime: "application/json" }
  };
  const content = format === "dtcg"
    ? dtcg(tokens)
    : format === "css"
      ? tokensCss(tokens)
      : format === "tailwind"
        ? tailwind(tokens)
        : format === "tailwind4"
          ? tailwind4(tokens)
          : JSON.stringify(compactTokens(tokens), null, 2) + "\n";
  return {
    ok: true,
    value: {
      format,
      fileName: files[format].fileName,
      mime: files[format].mime,
      content,
      generatedAt,
      projects,
      totals: tokens.totals
    }
  };
}
