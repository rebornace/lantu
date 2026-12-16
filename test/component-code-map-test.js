/* Component-to-code mappings: validation, Code Connect generation and the
   supported subset of Code Connect parsing. Pure service test. */
const crypto = require("crypto");
const { load } = require("../server/launch");

const maps = load("services/component-code-map");
const signatures = load("services/component-signature");

const checks = [];
const check = (name, ok) => checks.push([name, !!ok]);
const has = (text, piece) => String(text || "").indexOf(piece) > -1;

const baseMap = {
  structureHash: "0123456789abcdef",
  componentName: "主按钮",
  figmaUrl: "https://www.figma.com/design/AbC123?node-id=1-2",
  targets: {
    react: { component: "Button", importPath: "./Button", importKind: "default" },
    vue: { component: "ElButton", importPath: "element-plus", importKind: "named" }
  },
  props: [
    { source: "text", prop: "label", figmaName: "Text" },
    { source: "image", prop: "icon", figmaName: "Icon" },
    { source: "const", prop: "variant", value: "primary" }
  ]
};

const valid = maps.normalizeCodeMap(baseMap);
check("valid map passes", Boolean(valid.map) && valid.errors.length === 0);
check("bad hash is rejected", !maps.normalizeCodeMap(Object.assign({}, baseMap, { structureHash: "nope" })).map);
check("missing target is rejected", !maps.normalizeCodeMap(Object.assign({}, baseMap, { targets: {} })).map);
check("duplicate props are rejected", !maps.normalizeCodeMap(Object.assign({}, baseMap, { props: [
  { source: "text", prop: "label" }, { source: "text", prop: "label" }
] })).map);
check("two text props are rejected", !maps.normalizeCodeMap(Object.assign({}, baseMap, { props: [
  { source: "text", prop: "label" }, { source: "text", prop: "title" }
] })).map);
check("const needs a value", !maps.normalizeCodeMap(Object.assign({}, baseMap, { props: [{ source: "const", prop: "variant" }] })).map);

const reactFile = maps.codeConnectFile(valid.map, "react");
const vueFile = maps.codeConnectFile(valid.map, "vue");
check("react file is code connect", reactFile.indexOf('import { figma } from "@figma/code-connect";') === 0 &&
  has(reactFile, 'import Button from "./Button";'));
check("react props are converted", has(reactFile, 'label: figma.string("Text")') &&
  has(reactFile, 'icon: figma.instance("Icon")') && has(reactFile, 'variant: "primary"'));
check("react example uses the component", has(reactFile, "example: (props) => <Button {...props} />"));
check("vue file uses the named import", has(vueFile, 'import { ElButton } from "element-plus";') && has(vueFile, "<ElButton"));

const noUrl = maps.codeConnectFile(maps.normalizeCodeMap(Object.assign({}, baseMap, { figmaUrl: "" })).map, "react");
check("missing figma url is a marked placeholder", has(noUrl, "REPLACE_WITH") && has(noUrl, "TODO"));

const parsed = maps.parseCodeConnect(reactFile);
check("generated react file parses back", Boolean(parsed.map) && parsed.map.targets && parsed.map.targets.react &&
  parsed.map.targets.react.component === "Button" && parsed.map.targets.react.importPath === "./Button");
check("parsed props keep their sources", (parsed.map.props || []).some((rule) => rule.source === "text" && rule.prop === "label") &&
  (parsed.map.props || []).some((rule) => rule.source === "image" && rule.prop === "icon") &&
  (parsed.map.props || []).some((rule) => rule.source === "const" && rule.prop === "variant"));
const unsupported = maps.parseCodeConnect('import { Button } from "antd";\nfigma.connect(Button, "https://x", { props: { disabled: figma.boolean("Disabled"), size: figma.enum("Size", { small: "sm" }) } });');
check("unsupported figma helpers are reported", unsupported.unparsed.length >= 2);

const noImport = maps.parseCodeConnect('figma.connect(Button, "https://x", { props: { label: figma.string("Text") } });');
check("missing import returns a null map", !noImport.map && noImport.errors.length > 0);

const helpers = maps.parseCodeConnect('import { Button } from "antd";\nfigma.connect(Button, "https://x", { props: { disabled: figma.boolean("Disabled"), size: figma.enum("Size", { small: "sm" }), label: figma.string("Text") } });');
check("boolean and enum stay out of props", (helpers.map.props || []).length === 1 && (helpers.map.props || [])[0].prop === "label");
check("boolean and enum are reported as unparsed", helpers.unparsed.some((entry) => entry.indexOf("figma.boolean") > -1) &&
  helpers.unparsed.some((entry) => entry.indexOf("figma.enum") > -1));

const twoConnects = maps.parseCodeConnect('import { Button } from "antd";\nfigma.connect(Button, "https://x", {});\nfigma.connect(Button, "https://y", {});');
check("extra figma.connect calls are reported", twoConnects.unparsed.filter((entry) => entry.indexOf("figma.connect") > -1).length >= 1);

check("invalid component name is rejected", !maps.normalizeCodeMap(Object.assign({}, baseMap, {
  targets: { react: { component: "Primary Button", importPath: "./Button", importKind: "default" } }
})).map);

const brokenProps = maps.parseCodeConnect('import { Button } from "antd";\nfigma.connect(Button, "https://x", { props: { label: "hi" );');
check("unbalanced props block is reported", brokenProps.errors.some((entry) => entry.indexOf("props") > -1));

const dynamicUrl = maps.parseCodeConnect('import { Button } from "antd";\nfigma.connect(Button, figmaUrl, { props: {} });');
check("non-literal figma url is reported", dynamicUrl.errors.some((entry) => entry.indexOf("Figma") > -1) && !dynamicUrl.map.figmaUrl);

const sha1 = (value) => crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);
check("signature hash matches node crypto", signatures.signatureHash("(group|0|0|1|1||)") === sha1("(group|0|0|1|1||)"));
check("signature hash keeps unicode", signatures.signatureHash("按钮|文字") === sha1("按钮|文字"));

const failures = checks.filter(([, ok]) => !ok).map(([name]) => name);
console.log(JSON.stringify({ checks: checks.length, failures }, null, 2));
process.exitCode = failures.length ? 1 : 0;