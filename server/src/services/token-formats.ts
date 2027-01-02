import type { DesignTokens, TokenColor, TokenType, TokenValue } from "./design-tokens";

/* Design token exports for agents and codebases: W3C Design Tokens (DTCG), CSS variables, Tailwind v3 and v4
   themes and plain JSON. Names are deterministic: rank by real usage count, then value, unless a project alias
   or prefix overrides them. */

export type TokenFormat = "dtcg" | "css" | "tailwind" | "tailwind4" | "json";

export type TokenExportFailure = { status: number; code: string; message: string };
export type TokenExportResult = ({ ok: true; value: TokenExport } | { ok: false; failure: TokenExportFailure });

export interface TokenNamingOptions {
  aliases?: Record<string, string>;
  prefix?: string;
}

export interface TokenExport {
  format: TokenFormat;
  fileName: string;
  mime: string;
  content: string;
  generatedAt: string;
  projects: Array<{ id: string; name: string; teamId: string }>;
  totals: DesignTokens["totals"];
}

interface NamingContext {
  aliases: Record<string, string>;
  prefix: string;
}

const PREFIX_PATTERN = /^[a-z][a-z0-9-]{0,23}$/;
const ALIAS_PATTERN = /^[a-z](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const RESERVED_ALIASES = /^(?:(?:color|text|typography|radius|shadow)-\d+|lantu-(?:color|radius|shadow|text|font)-\d+)$/;

export function normalizeTokenPrefix(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!value) return { ok: true, value: "" };
  if (!PREFIX_PATTERN.test(value) || value.includes("--")) {
    return { ok: false, message: "prefix 只能由小写字母、数字和单个连字符组成，以字母开头，最长 24 个字符" };
  }
  return { ok: true, value };
}

export function normalizeTokenAlias(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!value) return { ok: false, message: "别名不能为空" };
  if (!ALIAS_PATTERN.test(value)) {
    return { ok: false, message: "别名只能由小写字母、数字和单个连字符组成，以字母开头和结尾，最长 48 个字符" };
  }
  if (value.includes("--")) return { ok: false, message: "别名不能包含连续的连字符" };
  if (RESERVED_ALIASES.test(value)) return { ok: false, message: "别名不能与自动生成的编号名冲突：" + value };
  return { ok: true, value };
}

export function colorTokenKey(row: Pick<TokenColor, "hex" | "alpha">): string {
  return "color:" + row.hex.toUpperCase() + "|" + row.alpha;
}

export function typographyTokenKey(row: Pick<TokenType, "family" | "size" | "weight" | "lineHeight" | "letterSpacing" | "color">): string {
  return "typography:" + [row.family, row.size, row.weight, row.lineHeight, row.letterSpacing, row.color.toUpperCase()].join("|");
}

export function radiusTokenKey(row: Pick<TokenValue, "value">): string {
  return "radius:" + row.value;
}

export function shadowTokenKey(row: Pick<TokenValue, "value">): string {
  return "shadow:" + row.value;
}

function contextFor(options: TokenNamingOptions = {}): NamingContext {
  const aliases: Record<string, string> = {};
  for (const [key, raw] of Object.entries(options.aliases || {})) {
    const checked = normalizeTokenAlias(raw);
    if (checked.ok) aliases[key] = checked.value;
  }
  const prefix = normalizeTokenPrefix(options.prefix);
  return { aliases, prefix: prefix.ok ? prefix.value : "" };
}

function aliasOf(context: NamingContext, key: string): string {
  return context.aliases[key] || "";
}

function prefixed(name: string, prefix: string): string {
  return prefix ? prefix + "-" + name : name;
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

function dtcgName(context: NamingContext, key: string, fallback: string): string {
  return prefixed(aliasOf(context, key) || fallback, context.prefix);
}

function compactTokens(tokens: DesignTokens, context: NamingContext) {
  const nameOf = (contextValue: NamingContext, key: string, fallback: string) =>
    prefixed(aliasOf(contextValue, key) || fallback, contextValue.prefix);
  return {
    totals: tokens.totals,
    colors: tokens.colors.map((row, index) => ({
      name: nameOf(context, colorTokenKey(row), "color-" + (index + 1)),
      hex: row.hex,
      alpha: row.alpha,
      count: row.count
    })),
    typography: tokens.typography.map((row, index) => ({
      name: nameOf(context, typographyTokenKey(row), "text-" + (index + 1)),
      family: row.family,
      size: row.size,
      weight: row.weight,
      lineHeight: row.lineHeight,
      letterSpacing: row.letterSpacing,
      color: row.color,
      count: row.count
    })),
    radii: tokens.radii.map((row, index) => ({
      name: nameOf(context, radiusTokenKey(row), "radius-" + (index + 1)),
      value: row.value,
      count: row.count
    })),
    shadows: tokens.shadows.map((row, index) => ({
      name: nameOf(context, shadowTokenKey(row), "shadow-" + (index + 1)),
      value: row.value,
      count: row.count
    }))
  };
}

function dtcg(tokens: DesignTokens, context: NamingContext): string {
  const color: Record<string, unknown> = {};
  tokens.colors.forEach((row, index) => {
    color[dtcgName(context, colorTokenKey(row), "color-" + pad(index))] = {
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
    typography[dtcgName(context, typographyTokenKey(row), "text-" + pad(index))] = {
      $type: "typography",
      $value: value,
      $description: "used " + row.count + " times"
    };
  });
  const radius: Record<string, unknown> = {};
  tokens.radii.forEach((row, index) => {
    radius[dtcgName(context, radiusTokenKey(row), "radius-" + pad(index))] = {
      $type: "dimension",
      $value: { value: parseFloat(row.value) || 0, unit: "px" } as DimensionValue,
      $description: row.value + " · used " + row.count + " times"
    };
  });
  const shadow: Record<string, unknown> = {};
  tokens.shadows.forEach((row, index) => {
    shadow[dtcgName(context, shadowTokenKey(row), "shadow-" + pad(index))] = {
      $type: "shadow",
      $value: dtcgShadow(row.value),
      $description: "used " + row.count + " times",
      $extensions: { "com.raai.lantu": { css: row.value } }
    };
  });
  return JSON.stringify({ color, typography, radius, shadow }, null, 2) + "\n";
}

function cssVariableName(context: NamingContext, key: string, category: string, fallbackIndex: number): string {
  const alias = aliasOf(context, key);
  const base = alias ? category + "-" + alias : category + "-" + fallbackIndex;
  return "--" + prefixed(base, context.prefix);
}

function tokensCssStyled(tokens: DesignTokens, context: NamingContext): string {
  const lines: string[] = [":root {"];
  tokens.colors.forEach((color, index) => {
    lines.push("  " + cssVariableName(context, colorTokenKey(color), "color", index + 1) + ": " + colorValue(color) + ";");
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
  families.forEach((family, index) => lines.push("  " + cssVariableName(context, "", "font-family", index + 1) + ': "' + family.replace(/"/g, "") + '";'));
  sizes.forEach((size, index) => lines.push("  " + cssVariableName(context, "", "font-size", index + 1) + ": " + size + "px;"));
  weights.forEach((weight, index) => lines.push("  " + cssVariableName(context, "", "font-weight", index + 1) + ": " + weight + ";"));
  lineHeights.forEach((lineHeight, index) => lines.push("  " + cssVariableName(context, "", "line-height", index + 1) + ": " + lineHeight + "px;"));
  tokens.radii.forEach((radius, index) => lines.push("  " + cssVariableName(context, radiusTokenKey(radius), "radius", index + 1) + ": " + radius.value + ";"));
  tokens.shadows.forEach((shadowRow, index) => lines.push("  " + cssVariableName(context, shadowTokenKey(shadowRow), "shadow", index + 1) + ": " + shadowRow.value + ";"));
  lines.push("}", "");
  tokens.typography.forEach((type, index) => {
    const alias = aliasOf(context, typographyTokenKey(type));
    const suffix = prefixed(alias || String(index + 1), context.prefix);
    lines.push(".text-" + suffix + " {");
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

function tailwindKey(context: NamingContext, key: string, fallback: string): string {
  return prefixed(aliasOf(context, key) || fallback, context.prefix);
}

function tailwind(tokens: DesignTokens, context: NamingContext): string {
  const colors: Record<string, string> = {};
  tokens.colors.forEach((row, index) => { colors[tailwindKey(context, colorTokenKey(row), "lantu-color-" + (index + 1))] = colorValue(row); });
  const radius: Record<string, string> = {};
  tokens.radii.forEach((row, index) => { radius[tailwindKey(context, radiusTokenKey(row), "lantu-radius-" + (index + 1))] = row.value; });
  const shadow: Record<string, string> = {};
  tokens.shadows.forEach((row, index) => { shadow[tailwindKey(context, shadowTokenKey(row), "lantu-shadow-" + (index + 1))] = row.value; });
  const fontFamily: Record<string, string[]> = {};
  const families: string[] = [];
  tokens.typography.forEach((row) => { if (families.indexOf(row.family) < 0) families.push(row.family); });
  families.forEach((family, index) => { fontFamily[prefixed("lantu-font-" + (index + 1), context.prefix)] = [family]; });
  const fontSize: Record<string, unknown> = {};
  tokens.typography.forEach((row, index) => {
    const options: Record<string, unknown> = {};
    if (row.lineHeight > 0) options.lineHeight = row.lineHeight + "px";
    if (row.letterSpacing) options.letterSpacing = row.letterSpacing + "px";
    if (row.weight) options.fontWeight = /^\d+$/.test(row.weight) ? Number(row.weight) : row.weight;
    fontSize[tailwindKey(context, typographyTokenKey(row), "lantu-text-" + (index + 1))] = Object.keys(options).length ? [row.size + "px", options] : row.size + "px";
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

function tailwind4(tokens: DesignTokens, context: NamingContext): string {
  const lines: string[] = ["@theme {"];
  tokens.colors.forEach((row, index) => {
    lines.push("  --color-" + tailwindKey(context, colorTokenKey(row), "lantu-color-" + (index + 1)) + ": " + colorValue(row) + ";");
  });
  tokens.radii.forEach((row, index) => {
    lines.push("  --radius-" + tailwindKey(context, radiusTokenKey(row), "lantu-radius-" + (index + 1)) + ": " + row.value + ";");
  });
  tokens.shadows.forEach((row, index) => {
    lines.push("  --shadow-" + tailwindKey(context, shadowTokenKey(row), "lantu-shadow-" + (index + 1)) + ": " + row.value + ";");
  });
  const families: string[] = [];
  tokens.typography.forEach((row) => { if (families.indexOf(row.family) < 0) families.push(row.family); });
  families.forEach((family, index) => {
    lines.push('  --font-' + prefixed("lantu-font-" + (index + 1), context.prefix) + ': "' + family.replace(/"/g, "") + '";');
  });
  tokens.typography.forEach((row, index) => {
    const key = "--text-" + tailwindKey(context, typographyTokenKey(row), "lantu-text-" + (index + 1));
    lines.push("  " + key + ": " + row.size + "px;");
    if (row.lineHeight > 0) lines.push("  " + key + "--line-height: " + row.lineHeight + "px;");
    if (row.weight) lines.push("  " + key + "--font-weight: " + row.weight + ";");
    if (row.letterSpacing) lines.push("  " + key + "--letter-spacing: " + row.letterSpacing + "px;");
  });
  lines.push("}", "");
  return lines.join("\n");
}

export function formatDesignTokens(
  tokens: DesignTokens,
  rawFormat: unknown,
  projects: Array<{ id: string; name: string; teamId: string }>,
  generatedAt: string,
  naming: TokenNamingOptions = {}
): TokenExportResult {
  const format = String(rawFormat || "dtcg").toLowerCase();
  if (format !== "dtcg" && format !== "css" && format !== "tailwind" && format !== "tailwind4" && format !== "json") {
    return { ok: false, failure: { status: 400, code: "bad_format", message: "format 只能是 dtcg、css、tailwind、tailwind4 或 json" } };
  }
  const prefix = normalizeTokenPrefix(naming.prefix);
  if (!prefix.ok) return { ok: false, failure: { status: 400, code: "bad_prefix", message: prefix.message } };
  const context = contextFor(naming);
  const files: Record<TokenFormat, { fileName: string; mime: string }> = {
    dtcg: { fileName: "lantu-tokens.dtcg.json", mime: "application/json" },
    css: { fileName: "lantu-tokens.css", mime: "text/css" },
    tailwind: { fileName: "tailwind.config.cjs", mime: "text/javascript" },
    tailwind4: { fileName: "lantu-theme.css", mime: "text/css" },
    json: { fileName: "lantu-tokens.json", mime: "application/json" }
  };
  const content = format === "dtcg"
    ? dtcg(tokens, context)
    : format === "css"
      ? tokensCssStyled(tokens, context)
      : format === "tailwind"
        ? tailwind(tokens, context)
        : format === "tailwind4"
          ? tailwind4(tokens, context)
          : JSON.stringify(compactTokens(tokens, context), null, 2) + "\n";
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
