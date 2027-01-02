import { formatDesignTokens, parseCssColor, type TokenExport, type TokenFormat, type TokenNamingOptions } from "./token-formats";
import type { DesignTokens } from "./design-tokens";

/* Token drift: compare a token file already in a repository with what the project's designs currently produce.
   The repository file is parsed in its own format (DTCG, CSS variables, Tailwind config, Tailwind v4 @theme or
   plain JSON) and matched by token name, so the report lists added, removed and changed tokens. */

export type TokenDriftFailure = { status: number; code: string; message: string };
export type TokenDriftResult = ({ ok: true; value: TokenDrift } | { ok: false; failure: TokenDriftFailure });
export type TokenCategory = "color" | "typography" | "radius" | "shadow";

export interface TokenDriftItem {
  category: TokenCategory;
  name: string;
  value?: string;
  from?: string;
  to?: string;
}

export interface TokenDrift {
  format: TokenFormat;
  drifted: boolean;
  summary: {
    added: number;
    removed: number;
    changed: number;
    baseline: number;
    current: number;
  };
  changes: {
    added: TokenDriftItem[];
    removed: TokenDriftItem[];
    changed: TokenDriftItem[];
  };
  current: TokenExport;
}

interface SnapshotToken {
  category: TokenCategory;
  name: string;
  value: string;
}

type Snapshot = Map<string, SnapshotToken>;

const CATEGORY_ORDER: Record<TokenCategory, number> = { color: 0, typography: 1, radius: 2, shadow: 3 };

function refused<T = never>(status: number, code: string, message: string): { ok: false; failure: TokenDriftFailure } {
  return { ok: false, failure: { status, code, message } };
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function whitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return "{" + keys.filter((key) => record[key] !== undefined).map((key) => JSON.stringify(key) + ":" + stable(record[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function normalizeColor(raw: unknown): string {
  if (typeof raw === "string") {
    const parsed = parseCssColor(raw);
    return parsed ? parsed.hex.toUpperCase() + "|" + round(parsed.alpha, 2) : whitespace(raw);
  }
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (typeof record.hex === "string") {
      const parsed = parseCssColor(record.hex);
      if (parsed) {
        const alpha = record.alpha == null ? parsed.alpha : Number(record.alpha);
        return parsed.hex.toUpperCase() + "|" + round(Number.isFinite(alpha) ? alpha : parsed.alpha, 2);
      }
    }
    if (Array.isArray(record.components) && record.components.length >= 3) {
      const parts = record.components.slice(0, 3).map((part) => Math.max(0, Math.min(255, Math.round(Number(part) * 255))));
      if (parts.every((part) => Number.isFinite(part))) {
        const hex = "#" + parts.map((part) => ("0" + part.toString(16)).slice(-2)).join("");
        const alpha = record.alpha == null ? 1 : Number(record.alpha);
        return hex.toUpperCase() + "|" + round(Number.isFinite(alpha) ? alpha : 1, 2);
      }
    }
  }
  return whitespace(String(raw));
}

function dimension(value: unknown): string {
  if (typeof value === "number") return value + "px";
  if (typeof value === "string") return whitespace(value).replace(/\s+/g, "");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.value !== undefined) {
      const unit = record.unit == null ? "px" : String(record.unit);
      return String(record.value) + unit;
    }
  }
  return whitespace(String(value));
}

function shadow(value: unknown): string {
  if (typeof value === "string") return whitespace(value).replace(/\s*,\s*/g, ", ");
  if (value && typeof value === "object") return stable(value);
  return String(value);
}

function typographyDtcg(value: unknown): string {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const family = Array.isArray(record.fontFamily) ? record.fontFamily.join(", ") : String(record.fontFamily == null ? "" : record.fontFamily);
  return [
    whitespace(family),
    dimension(record.fontSize),
    whitespace(String(record.fontWeight == null ? "" : record.fontWeight)),
    record.lineHeight == null ? "" : dimension(record.lineHeight),
    record.letterSpacing == null ? "" : dimension(record.letterSpacing),
    record.color == null ? "" : normalizeColor(record.color)
  ].join(" | ");
}

function typographyJson(value: unknown): string {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return [
    whitespace(String(record.family == null ? "" : record.family)),
    dimension(record.size),
    whitespace(String(record.weight == null ? "" : record.weight)),
    record.lineHeight ? dimension(record.lineHeight) : "",
    record.letterSpacing ? dimension(record.letterSpacing) : "",
    record.color ? normalizeColor(record.color) : ""
  ].join(" | ");
}

function typographyCss(declarations: Record<string, string>): string {
  return [
    whitespace(declarations["font-family"] || ""),
    dimension(declarations["font-size"] || ""),
    whitespace(declarations["font-weight"] || ""),
    declarations["line-height"] ? dimension(declarations["line-height"]) : "",
    declarations["letter-spacing"] ? dimension(declarations["letter-spacing"]) : "",
    declarations.color ? normalizeColor(declarations.color) : ""
  ].join(" | ");
}

function add(map: Snapshot, category: TokenCategory, name: string, value: string): void {
  map.set(category + "|" + name, { category, name, value });
}

function parseDeclarations(body: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  body.split(";").forEach((part) => {
    const index = part.indexOf(":");
    if (index < 0) return;
    const key = part.slice(0, index).trim().toLowerCase();
    const value = part.slice(index + 1).trim();
    if (key && value) declarations[key] = value;
  });
  return declarations;
}

function parseCssVariables(content: string): Map<string, string> {
  const vars = new Map<string, string>();
  const re = /--([A-Za-z0-9-]+)\s*:\s*([^;]+);/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content))) vars.set(match[1], match[2].trim());
  return vars;
}

function parseCss(content: string, map: Snapshot): string | null {
  const vars = parseCssVariables(content);
  if (!vars.size && !/\.text-\d+\s*\{/.test(content)) return "没有找到 CSS 变量或文字样式";
  for (const [name, value] of vars) {
    const colorMatch = /^(?:[a-z0-9]+-)*color-(.+)$/.exec(name);
    const radiusMatch = /^(?:[a-z0-9]+-)*radius-(.+)$/.exec(name);
    const shadowMatch = /^(?:[a-z0-9]+-)*shadow-(.+)$/.exec(name);
    if (colorMatch) add(map, "color", "--" + name, normalizeColor(value));
    else if (radiusMatch) add(map, "radius", "--" + name, dimension(value));
    else if (shadowMatch) add(map, "shadow", "--" + name, shadow(value));
  }
  const classRe = /\.text-([a-z0-9-]+)\s*\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = classRe.exec(content))) {
    add(map, "typography", "text-" + match[1], typographyCss(parseDeclarations(match[2])));
  }
  return null;
}

function parseTailwind4(content: string, map: Snapshot): string | null {
  const vars = parseCssVariables(content);
  if (!vars.size || !/@theme\s*\{/.test(content)) return "没有找到 Tailwind @theme 变量";
  for (const [name, value] of vars) {
    if (/^color-.+$/.test(name)) add(map, "color", "--" + name, normalizeColor(value));
    else if (/^radius-.+$/.test(name)) add(map, "radius", "--" + name, dimension(value));
    else if (/^shadow-.+$/.test(name)) add(map, "shadow", "--" + name, shadow(value));
    else if (/^font-.+$/.test(name) && !name.includes("--")) add(map, "typography", "--" + name, whitespace(value));
  }
  for (const [name] of vars) {
    if (!name.startsWith("text-") || name.includes("--")) continue;
    const lineHeight = vars.get(name + "--line-height");
    const weight = vars.get(name + "--font-weight");
    const letterSpacing = vars.get(name + "--letter-spacing");
    const canonical = [
      dimension(vars.get(name) || ""),
      lineHeight ? dimension(lineHeight) : "",
      weight ? whitespace(weight) : "",
      letterSpacing ? dimension(letterSpacing) : ""
    ].join(" | ");
    add(map, "typography", "--" + name, canonical);
  }
  return null;
}

function balancedSection(content: string, key: string): unknown | null {
  const re = new RegExp("(?:[\"']?" + key + "[\"']?)\\s*:\\s*\\{");
  const match = re.exec(content);
  if (!match) return null;
  const start = match.index + match[0].length - 1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = start; index < content.length; index += 1) {
    const char = content[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const slice = content.slice(start, index + 1);
        try {
          return JSON.parse(slice);
        } catch (error) {
          return null;
        }
      }
    }
  }
  return null;
}

function parseTailwind3(content: string, map: Snapshot): string | null {
  const sections = {
    colors: balancedSection(content, "colors"),
    radius: balancedSection(content, "borderRadius"),
    shadow: balancedSection(content, "boxShadow"),
    fontFamily: balancedSection(content, "fontFamily"),
    fontSize: balancedSection(content, "fontSize")
  };
  if (Object.values(sections).every((value) => value === null)) return "无法解析 Tailwind theme.extend 配置";
  function objectOf(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }
  for (const [name, value] of Object.entries(objectOf(sections.colors))) add(map, "color", name, normalizeColor(value));
  for (const [name, value] of Object.entries(objectOf(sections.radius))) add(map, "radius", name, dimension(value));
  for (const [name, value] of Object.entries(objectOf(sections.shadow))) add(map, "shadow", name, shadow(value));
  for (const [name, value] of Object.entries(objectOf(sections.fontFamily))) add(map, "typography", name, stable(value));
  for (const [name, value] of Object.entries(objectOf(sections.fontSize))) add(map, "typography", name, stable(value));
  return null;
}

function parseDtcg(content: string, map: Snapshot): string | null {
  let root: unknown;
  try {
    root = JSON.parse(content);
  } catch (error) {
    return "不是有效的 JSON";
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return "DTCG 文件必须是 JSON 对象";
  const record = root as Record<string, unknown>;
  const groups: Array<[string, TokenCategory]> = [
    ["color", "color"], ["typography", "typography"], ["radius", "radius"], ["shadow", "shadow"]
  ];
  let found = false;
  for (const [group, category] of groups) {
    const entries = record[group];
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
    for (const [name, raw] of Object.entries(entries as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object" || !("$value" in (raw as Record<string, unknown>))) continue;
      found = true;
      const value = (raw as Record<string, unknown>).$value;
      if (category === "color") add(map, category, name, normalizeColor(value));
      else if (category === "typography") add(map, category, name, typographyDtcg(value));
      else if (category === "radius") add(map, category, name, dimension(value));
      else add(map, category, name, shadow(value));
    }
  }
  if (!found) return "没有找到 DTCG token（需要 color / typography / radius / shadow 分组与 $value）";
  return null;
}

function parseJson(content: string, map: Snapshot): string | null {
  let root: unknown;
  try {
    root = JSON.parse(content);
  } catch (error) {
    return "不是有效的 JSON";
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return "token JSON 必须是对象";
  const record = root as Record<string, unknown>;
  const lists: Array<[string, TokenCategory]> = [["colors", "color"], ["typography", "typography"], ["radii", "radius"], ["shadows", "shadow"]];
  let found = false;
  for (const [key, category] of lists) {
    const list = record[key];
    if (!Array.isArray(list)) continue;
    list.forEach((row, index) => {
      found = true;
      const recordRow = row && typeof row === "object" ? row as Record<string, unknown> : {};
      const fallback = (category === "color" ? "color-" : category === "typography" ? "text-" : category === "radius" ? "radius-" : "shadow-") + (index + 1);
      const name = typeof recordRow.name === "string" && recordRow.name.trim() ? recordRow.name.trim() : fallback;
      if (category === "color") add(map, category, name, normalizeColor(row));
      else if (category === "typography") add(map, category, name, typographyJson(row));
      else if (category === "radius") add(map, category, name, dimension(recordRow.value));
      else add(map, category, name, shadow(recordRow.value));
    });
  }
  if (!found) return "没有找到 colors / typography / radii / shadows 数组";
  return null;
}

function parseSnapshot(format: TokenFormat, content: string): { map: Snapshot } | { error: string } {
  const map: Snapshot = new Map();
  let error: string | null = null;
  if (format === "dtcg") error = parseDtcg(content, map);
  else if (format === "css") error = parseCss(content, map);
  else if (format === "tailwind") error = parseTailwind3(content, map);
  else if (format === "tailwind4") error = parseTailwind4(content, map);
  else error = parseJson(content, map);
  return error ? { error } : { map };
}

function sortItems(items: TokenDriftItem[]): TokenDriftItem[] {
  return items.sort((a, b) => (CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]) || a.name.localeCompare(b.name));
}

export function checkTokenDrift(
  tokens: DesignTokens,
  rawFormat: unknown,
  baselineContent: unknown,
  projects: Array<{ id: string; name: string; teamId: string }>,
  generatedAt: string,
  naming: TokenNamingOptions = {}
): TokenDriftResult {
  const format = String(rawFormat || "dtcg").toLowerCase() as TokenFormat;
  if (["dtcg", "css", "tailwind", "tailwind4", "json"].indexOf(format) < 0) {
    return refused(400, "bad_format", "format 只能是 dtcg、css、tailwind、tailwind4 或 json");
  }
  const content = typeof baselineContent === "string" ? baselineContent : "";
  if (!content.trim()) return refused(400, "bad_content", "请提供仓库里的 token 文件内容");
  if (content.length > 5 * 1024 * 1024) return refused(413, "too_large", "token 文件超过 5 MB");
  const currentExport = formatDesignTokens(tokens, format, projects, generatedAt, naming);
  if (!currentExport.ok) return currentExport;
  const baseline = parseSnapshot(format, content);
  if ("error" in baseline) return refused(400, "bad_content", "无法解析 token 文件：" + baseline.error);
  const current = parseSnapshot(format, currentExport.value.content);
  if ("error" in current) return refused(500, "bad_export", "无法解析当前导出的 token：" + current.error);
  const added: TokenDriftItem[] = [];
  const removed: TokenDriftItem[] = [];
  const changed: TokenDriftItem[] = [];
  for (const [key, next] of current.map) {
    const before = baseline.map.get(key);
    if (!before) {
      added.push({ category: next.category, name: next.name, value: next.value });
    } else if (before.value !== next.value) {
      changed.push({ category: next.category, name: next.name, from: before.value, to: next.value });
    }
  }
  for (const [key, before] of baseline.map) {
    if (!current.map.has(key)) removed.push({ category: before.category, name: before.name, value: before.value });
  }
  sortItems(added);
  sortItems(removed);
  sortItems(changed);
  return {
    ok: true,
    value: {
      format,
      drifted: added.length > 0 || removed.length > 0 || changed.length > 0,
      summary: {
        added: added.length,
        removed: removed.length,
        changed: changed.length,
        baseline: baseline.map.size,
        current: current.map.size
      },
      changes: { added, removed, changed },
      current: currentExport.value
    }
  };
}
