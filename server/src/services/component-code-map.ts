/* Component-to-code mappings: validation, Code Connect generation and the
   supported subset of Code Connect parsing. Pure functions shared by the
   server routes and the browser code page. */

export type CodeFramework = "react" | "vue";
export type CodeImportKind = "default" | "named";
export type CodePropSource = "text" | "image" | "const";

export interface CodeMapTarget {
  component: string;
  importPath: string;
  importKind: CodeImportKind;
}

export interface CodeMapProp {
  source: CodePropSource;
  prop: string;
  value?: string;
  figmaName?: string;
}

export interface ComponentCodeMap {
  structureHash: string;
  candidateKey?: string | null;
  componentName: string;
  figmaUrl?: string | null;
  targets: Partial<Record<CodeFramework, CodeMapTarget>>;
  props: CodeMapProp[];
}

export interface CodeMapParseResult {
  map: Partial<ComponentCodeMap> | null;
  unparsed: string[];
  errors: string[];
}

const HASH = /^[0-9a-f]{16}$/;
const PROP_NAME = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const FIGMA_PLACEHOLDER = "https://www.figma.com/design/REPLACE_WITH_FILE_KEY?node-id=REPLACE_WITH_NODE_ID";

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function clean(value: unknown, max: number): string {
  return text(value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function validImportPath(value: string): boolean {
  return value.length > 0 && value.length <= 300 && !CONTROL.test(value) && !/["'`]/.test(value);
}

export function normalizeCodeMap(input: unknown): { map: ComponentCodeMap | null; errors: string[] } {
  const errors: string[] = [];
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const structureHash = text(record.structureHash).trim();
  if (!HASH.test(structureHash)) errors.push("结构哈希无效");
  const componentName = clean(record.componentName, 80);
  if (!componentName) errors.push("组件名不能为空");
  const figmaUrlRaw = text(record.figmaUrl).trim();
  const figmaUrl = figmaUrlRaw ? figmaUrlRaw.slice(0, 500) : null;
  if (figmaUrl && !/^https?:\/\//.test(figmaUrl)) errors.push("Figma 地址必须以 http(s):// 开头");

  const targetsIn = record.targets && typeof record.targets === "object" ? record.targets as Record<string, unknown> : {};
  const targets: Partial<Record<CodeFramework, CodeMapTarget>> = {};
  for (const framework of ["react", "vue"] as CodeFramework[]) {
    const raw = targetsIn[framework];
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const component = clean(item.component, 80);
    const importPath = clean(item.importPath, 300);
    const importKind: CodeImportKind = item.importKind === "named" ? "named" : "default";
    if (!component) errors.push(framework + " 组件名不能为空");
    else if (!IDENT.test(component)) errors.push(framework + " 组件名必须是合法标识符");
    if (!importPath) errors.push(framework + " 导入路径不能为空");
    else if (!validImportPath(importPath)) errors.push(framework + " 导入路径包含无效字符");
    if (component && importPath && validImportPath(importPath)) targets[framework] = { component, importPath, importKind };
  }
  if (!targets.react && !targets.vue) errors.push("至少填写一个框架的组件和导入路径");

  const propsIn = Array.isArray(record.props) ? record.props : [];
  const props: CodeMapProp[] = [];
  const seen = new Set<string>();
  let texts = 0;
  let images = 0;
  for (const raw of propsIn.slice(0, 24)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const source: CodePropSource = item.source === "image" ? "image" : item.source === "const" ? "const" : "text";
    const prop = text(item.prop).trim();
    if (prop && !PROP_NAME.test(prop)) { errors.push("prop 名无效：" + prop); continue; }
    if (prop && seen.has(prop)) { errors.push("prop 重复：" + prop); continue; }
    if (source === "text") { texts += 1; if (texts > 1) { errors.push("文本 prop 最多一条"); continue; } }
    if (source === "image") { images += 1; if (images > 1) { errors.push("图片 prop 最多一条"); continue; } }
    const value = text(item.value);
    if (source === "const" && !value) { errors.push("常量 prop 需要值"); continue; }
    const figmaName = clean(item.figmaName, 80);
    const rule: CodeMapProp = { source, prop };
    if (source === "const") rule.value = value;
    if (figmaName) rule.figmaName = figmaName;
    if (prop) seen.add(prop);
    props.push(rule);
  }
  if (errors.length) return { map: null, errors };
  return {
    map: {
      structureHash,
      candidateKey: record.candidateKey ? text(record.candidateKey).slice(0, 80) : null,
      componentName,
      figmaUrl,
      targets,
      props
    },
    errors
  };
}

function importLine(target: CodeMapTarget): string {
  if (target.importKind === "named") return "import { " + target.component + " } from " + JSON.stringify(target.importPath) + ";";
  return "import " + target.component + " from " + JSON.stringify(target.importPath) + ";";
}

function propValue(rule: CodeMapProp): string {
  if (rule.source === "const") return JSON.stringify(rule.value || "");
  const name = rule.figmaName || rule.prop || (rule.source === "text" ? "Text" : "Image");
  return rule.source === "text" ? "figma.string(" + JSON.stringify(name) + ")" : "figma.instance(" + JSON.stringify(name) + ")";
}

export function codeConnectFile(map: ComponentCodeMap, framework: CodeFramework): string {
  const target = map.targets[framework];
  if (!target) return "";
  const url = map.figmaUrl || FIGMA_PLACEHOLDER;
  const lines: string[] = ['import { figma } from "@figma/code-connect";', importLine(target), ""];
  if (!map.figmaUrl) lines.push("// TODO: 填入真实的 Figma 节点地址，否则 Code Connect 无法关联。");
  lines.push("figma.connect(" + target.component + ", " + JSON.stringify(url) + ", {");
  const props = map.props.filter((rule) => rule.prop || rule.source === "const");
  if (props.length) {
    lines.push("  props: {");
    for (const rule of props) {
      const key = rule.prop || (rule.source === "text" ? "children" : "src");
      lines.push("    " + key + ": " + propValue(rule) + ",");
    }
    lines.push("  },");
  }
  lines.push("  example: (props) => <" + target.component + " {...props} />");
  lines.push("});");
  lines.push("");
  return lines.join("\n");
}

export function codeConnectFiles(map: ComponentCodeMap): Partial<Record<CodeFramework, string>> {
  const files: Partial<Record<CodeFramework, string>> = {};
  for (const framework of ["react", "vue"] as CodeFramework[]) {
    const file = codeConnectFile(map, framework);
    if (file) files[framework] = file;
  }
  return files;
}

function matching(source: string, open: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevel(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
    else if (ch === "," && depth === 0) { parts.push(source.slice(start, i)); start = i + 1; }
  }
  parts.push(source.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function parsePropValue(value: string): Omit<CodeMapProp, "prop"> | null {
  let match = /^figma\.string\(\s*["']([^"']*)["']\s*\)$/.exec(value);
  if (match) return { source: "text", figmaName: match[1] };
  match = /^figma\.instance\(\s*["']([^"']*)["']\s*\)$/.exec(value);
  if (match) return { source: "image", figmaName: match[1] };
  /* figma.boolean / figma.enum have no equivalent in this map format; the
     caller reports them as unparsed instead of faking a constant. */
  if (/^figma\.(boolean|enum)\(/.test(value)) return null;
  if (/^["'`]/.test(value) || /^-?\d+(?:\.\d+)?$/.test(value) || value === "true" || value === "false") {
    let literal = value;
    try { literal = JSON.parse(value.replace(/^'/, '"').replace(/'$/, '"')); } catch (error) { /* keep the raw text */ }
    return { source: "const", value: String(literal) };
  }
  return null;
}

export function parseCodeConnect(source: string): CodeMapParseResult {
  const file = String(source || "");
  const errors: string[] = [];
  const unparsed: string[] = [];
  const map: Partial<ComponentCodeMap> = { targets: {} };
  const props: CodeMapProp[] = [];
  const imports = [...file.matchAll(/import\s+(?:\{\s*([A-Za-z_$][\w$]*)\s*\}|([A-Za-z_$][\w$]*))\s+from\s+["']([^"']+)["'];?/g)]
    .map((match) => ({ component: match[1] || match[2], path: match[3], kind: match[1] ? "named" : "default" }));
  const connects = [...file.matchAll(/figma\.connect\(/g)];
  if (!connects.length) {
    errors.push("没有找到 figma.connect");
    return { map: null, unparsed, errors };
  }
  for (const extra of connects.slice(1)) unparsed.push("额外的 figma.connect 调用（位置 " + (extra.index || 0) + "）");
  const at = connects[0].index || 0;
  const open = file.indexOf("(", at);
  const close = matching(file, open, "(", ")");
  if (close < 0) {
    errors.push("figma.connect 括号不完整");
    return { map: null, unparsed, errors };
  }
  const args = splitTopLevel(file.slice(open + 1, close));
  const component = (args[0] || "").trim();
  const urlMatch = /^["']([^"']+)["']$/.exec((args[1] || "").trim());
  map.figmaUrl = urlMatch ? urlMatch[1] : null;
  if (!urlMatch) errors.push("Figma 地址不是字符串字面量");
  const imported = imports.find((item) => item.component === component);
  if (!imported) {
    errors.push("组件 " + component + " 没有对应的 import");
    return { map: null, unparsed, errors };
  }
  /* Code Connect itself has no framework marker: a Vue file imports .vue or
     a Vue-style component, everything else is React. */
  const framework: CodeFramework = imported.path.indexOf(".vue") > -1 || /^El[A-Z]/.test(component) ? "vue" : "react";
  const targets: Partial<Record<CodeFramework, CodeMapTarget>> = {};
  targets[framework] = {
    component,
    importPath: imported.path,
    importKind: imported.kind === "named" ? "named" : "default"
  };
  map.targets = targets;
  map.componentName = component;
  const options = args[2] || "";
  const propsAt = options.indexOf("props:");
  if (propsAt >= 0) {
    const brace = options.indexOf("{", propsAt);
    const end = brace >= 0 ? matching(options, brace, "{", "}") : -1;
    if (brace < 0 || end <= brace) {
      errors.push("props 块大括号不匹配");
    } else {
      for (const entry of splitTopLevel(options.slice(brace + 1, end))) {
        const colon = entry.indexOf(":");
        if (colon < 0) { unparsed.push(entry); continue; }
        const prop = entry.slice(0, colon).trim();
        const parsed = parsePropValue(entry.slice(colon + 1).trim());
        if (!parsed) { unparsed.push(entry); continue; }
        props.push(Object.assign({ prop }, parsed));
      }
    }
  }
  map.props = props;
  return { map, unparsed, errors };
}