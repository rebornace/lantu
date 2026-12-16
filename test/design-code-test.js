/* Whole-page code generator: tree, background extraction, layout inference,
   absolute mode, units, assets, targets, lists and limits. Pure service test. */
const { load } = require("../server/launch");
const esbuild = require("esbuild");
const zlib = require("zlib");

const code = load("services/design-code");
const rasterShape = load("services/raster-shape");
const jsxOk = (text) => { try { esbuild.transformSync(String(text), { loader: "jsx" }); return true; } catch (error) { return false; } };
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG2 = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

/* a PNG data address painted pixel by pixel: the picture a design tool leaves for a shape */
function pngOf(width, height, paint, colour) {
  const ink = colour || [193, 193, 193];
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) raw.set(paint(x, y) ? [ink[0], ink[1], ink[2], 255] : [0, 0, 0, 0], y * (width * 4 + 1) + 1 + x * 4);
  }
  const table = new Int32Array(256).map((_value, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const byte of buf) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "ascii"), body])));
    return Buffer.concat([len, Buffer.from(type, "ascii"), body, sum]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  return "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

const checks = [];
const check = (name, ok) => checks.push([name, !!ok]);
const cssOf = (draft, selector) => {
  const text = draft.css;
  const at = text.indexOf("\n" + selector + " {");
  if (at < 0) return "";
  const end = text.indexOf("\n}", at);
  return end < 0 ? text.slice(at) : text.slice(at, end + 2);
};
const has = (text, piece) => String(text || "").indexOf(piece) > -1;

function run(name, fn) {
  try { fn(); } catch (error) { checks.push([name + ": threw " + error.message, false]); }
}

/* ------------------------------ 1. board ------------------------------ */
run("board basics", () => {
  const design = { artboards: [{ name: "首页", width: 375, height: 812, background: "#F5F7FA", layers: [
    { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1, text: { content: '<Hello> & "world"', size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } } }
  ] }] };
  const draft = code.generateBoardCode(design, 0);
  check("board name and size", draft.board === "首页" && draft.width === 375 && draft.height === 812);
  check("component name is a identifier", /^[A-Z][A-Za-z0-9]*$/.test(draft.component));
  check("html page is a document", draft.page.startsWith("<!doctype html>") && has(draft.page, '<link rel="stylesheet" href="./styles.css" />'));
  check("html page links the design tokens", has(draft.page, '<link rel="stylesheet" href="./tokens.css" />'));
  check("text is escaped in html", has(draft.markup, "&lt;Hello&gt; &amp; &quot;world&quot;"));
  check("text is escaped in react", has(draft.react, '{"<Hello> & \\"world\\""}'));
  check("vue is a single file component", has(draft.vue, "<template>") && has(draft.vue, "<style scoped>"));
  check("react imports its own css", draft.react.startsWith('import "./' + draft.component + '.css";'));
  check("board background from artboard", has(cssOf(draft, ".board"), "background-color: #F5F7FA"));
  check("readme explains the package", has(draft.readme, "styles.css") && has(draft.readme, "assets/"));
});

/* ------------------------------ 2. clip ------------------------------ */
run("clip container", () => {
  const design = { artboards: [{ name: "裁切", width: 200, height: 200, layers: [
    { name: "圆角裁切", kind: "clip", x: 20, y: 20, w: 120, h: 80, depth: 1, radius: 12 },
    { name: "内容", kind: "shape", x: 30, y: 30, w: 60, h: 40, depth: 2, fill: { hex: "#2878FF", alpha: 1 } }
  ] }] };
  const draft = code.generateBoardCode(design, 0);
  const clip = cssOf(draft, ".clip-1") || cssOf(draft, ".shape-1");
  check("clip becomes a container", has(clip, "overflow: hidden") && has(clip, "border-radius: 12px"));
  const inside = draft.nodes.find((node) => node.name === "内容");
  check("clip children stay inside", inside && has(draft.markup, inside.className) && has(clip, "overflow: hidden"));
});

/* ---------------------- 3. background extraction ---------------------- */
run("background extraction", () => {
  const design = { artboards: [{ name: "卡片", width: 375, height: 300, layers: [
    { name: "卡片", kind: "group", x: 24, y: 24, w: 327, h: 120, depth: 1 },
    { name: "卡片底", kind: "shape", x: 24, y: 24, w: 327, h: 120, depth: 2, parent: 0, radius: 12, fill: { hex: "#FFFFFF", alpha: 1 } },
    { name: "文字", kind: "text", x: 40, y: 40, w: 100, h: 20, depth: 2, parent: 0, text: { content: "你好", size: 14, family: "PingFang SC", lineHeight: 20, color: { hex: "#1F2126", alpha: 1 } } }
  ] }] };
  const draft = code.generateBoardCode(design, 0);
  const card = cssOf(draft, ".shape-1");
  check("covering bottom shape becomes the container background", has(card, "background-color: #FFFFFF") && has(card, "border-radius: 12px"));
  check("background shape is not a separate element", !draft.nodes.some((node) => node.name === "卡片底"));
  check("container keeps its children", has(draft.markup, '<div class="text-1">你好</div>'));
});

/* ------------------------ 4. row / column / grid --------------------- */
run("layout inference", () => {
  const layers = [
    { name: "行容器", kind: "group", x: 0, y: 0, w: 320, h: 60, depth: 1 },
    { name: "甲", kind: "shape", x: 0, y: 10, w: 80, h: 40, depth: 2, parent: 0, fill: { hex: "#111111", alpha: 1 } },
    { name: "乙", kind: "shape", x: 110, y: 10, w: 80, h: 40, depth: 2, parent: 0, fill: { hex: "#222222", alpha: 1 } },
    { name: "丙", kind: "shape", x: 220, y: 10, w: 80, h: 40, depth: 2, parent: 0, fill: { hex: "#333333", alpha: 1 } },
    { name: "列容器", kind: "group", x: 0, y: 100, w: 120, h: 240, depth: 1 },
    { name: "上", kind: "shape", x: 0, y: 100, w: 100, h: 100, depth: 2, parent: 4, fill: { hex: "#444444", alpha: 1 } },
    { name: "下", kind: "shape", x: 0, y: 220, w: 100, h: 120, depth: 2, parent: 4, fill: { hex: "#555555", alpha: 1 } },
    { name: "宫格容器", kind: "group", x: 0, y: 400, w: 326, h: 213, depth: 1 }
  ];
  for (let i = 0; i < 6; i++) layers.push({ name: "格" + (i + 1), kind: "shape", x: (i % 3) * 113, y: 400 + Math.floor(i / 3) * 113, w: 100, h: 100, depth: 2, parent: 7, fill: { hex: "#EEF2FF", alpha: 1 } });
  const draft = code.generateBoardCode({ artboards: [{ name: "布局", width: 400, height: 700, layers }] }, 0);
  const cls = (name) => "." + draft.nodes.find((node) => node.name === name).className;
  const row = cssOf(draft, cls("行容器"));
  const column = cssOf(draft, cls("列容器"));
  const grid = cssOf(draft, cls("宫格容器"));
  check("horizontal siblings become a row", has(row, "display: flex") && !has(row, "flex-direction: column"));
  check("row gap is the shared spacing", has(row, "gap: 30px"));
  check("stacked siblings become a column", has(column, "flex-direction: column"));
  check("equal tiles become a grid", has(grid, "display: grid") && has(grid, "grid-template-columns: 100px 100px 100px"));
  check("layout stats count the structures", draft.stats.rows >= 1 && draft.stats.columns >= 1 && draft.stats.grids === 1);
});

/* ----------------------- 5. spacing / alignment ---------------------- */
run("spacing and alignment", () => {
  const layers = [
    { name: "贴边", kind: "group", x: 0, y: 0, w: 300, h: 50, depth: 1 },
    { name: "左", kind: "shape", x: 0, y: 0, w: 60, h: 50, depth: 2, parent: 0, fill: { hex: "#111111", alpha: 1 } },
    { name: "中", kind: "shape", x: 120, y: 0, w: 60, h: 50, depth: 2, parent: 0, fill: { hex: "#222222", alpha: 1 } },
    { name: "右", kind: "shape", x: 240, y: 0, w: 60, h: 50, depth: 2, parent: 0, fill: { hex: "#333333", alpha: 1 } },
    { name: "居中", kind: "group", x: 0, y: 100, w: 200, h: 100, depth: 1 },
    { name: "高", kind: "shape", x: 20, y: 110, w: 50, h: 80, depth: 2, parent: 4, fill: { hex: "#444444", alpha: 1 } },
    { name: "矮", kind: "shape", x: 120, y: 135, w: 50, h: 30, depth: 2, parent: 4, fill: { hex: "#555555", alpha: 1 } }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "对齐", width: 320, height: 260, layers }] }, 0);
  const edge = cssOf(draft, "." + draft.nodes.find((node) => node.name === "贴边").className);
  const middle = cssOf(draft, "." + draft.nodes.find((node) => node.name === "居中").className);
  check("edge to edge children use space-between", has(edge, "justify-content: space-between"));
  check("vertically centred children use center", has(middle, "align-items: center"));
});

/* -------------------- 6. overlap and rotation ------------------------ */
run("overlap and rotation", () => {
  const layers = [
    { name: "按钮", kind: "shape", x: 20, y: 20, w: 160, h: 44, depth: 1, fill: { hex: "#2878FF", alpha: 1 } },
    { name: "角标", kind: "shape", x: 60, y: 10, w: 20, h: 20, depth: 1, fill: { hex: "#FF3366", alpha: 1 } },
    { name: "旋转", kind: "shape", x: 20, y: 100, w: 60, h: 60, depth: 1, rotate: 30, fill: { hex: "#22C55E", alpha: 1 } }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "叠放", width: 300, height: 200, layers }] }, 0);
  check("overlapping layer is absolute", has(cssOf(draft, ".shape-2"), "position: absolute") && has(cssOf(draft, ".shape-2"), "left: 60px"));
  check("rotated layer keeps its rotation", has(cssOf(draft, ".shape-3"), "transform: rotate(30deg)"));
  check("absolute count and warning", draft.stats.absolute === 2 && draft.warnings.some((item) => has(item, "绝对定位")));
});

/* ----------------------- 7. absolute mode ---------------------------- */
run("absolute mode", () => {
  const layers = [
    { name: "卡片", kind: "group", x: 24, y: 100, w: 200, h: 120, depth: 1 },
    { name: "头像", kind: "image", x: 40, y: 116, w: 48, h: 48, depth: 2, parent: 0, src: PNG },
    { name: "名字", kind: "text", x: 104, y: 120, w: 80, h: 24, depth: 2, parent: 0, text: { content: "张三", size: 16, family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } } }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "绝对", width: 375, height: 400, layers }] }, 0, { layout: "absolute" });
  check("absolute mode is recorded", draft.layout === "absolute");
  check("children are relative to their parent", has(cssOf(draft, ".image-1"), "left: 16px") && has(cssOf(draft, ".image-1"), "top: 16px"));
  check("every element is absolute", draft.stats.absolute === draft.stats.elements);
  check("no layout wrappers in absolute mode", draft.stats.rows === 0 && draft.stats.grids === 0 && !draft.nodes.some((node) => node.kind === "row" || node.kind === "col"));
});

/* ------------------------------ 8. units ------------------------------ */
run("units", () => {
  const design = { artboards: [{ name: "单位", width: 375, height: 200, layers: [
    { name: "块", kind: "shape", x: 0, y: 0, w: 75, h: 50, depth: 1, fill: { hex: "#2878FF", alpha: 1 } },
    { name: "字", kind: "text", x: 0, y: 60, w: 100, h: 32, depth: 1, text: { content: "字", size: 16, family: "PingFang SC", lineHeight: 32, color: { hex: "#1F2126", alpha: 1 } } }
  ] }] };
  const rem = code.generateBoardCode(design, 0, { unit: "rem" });
  const vw = code.generateBoardCode(design, 0, { unit: "vw" });
  const rpx = code.generateBoardCode(design, 0, { unit: "rpx" });
  check("rem uses a 16px root", has(cssOf(rem, ".shape-1"), "width: 4.688rem") && has(cssOf(rem, ".text-1"), "line-height: 2"));
  check("vw follows the board width", has(cssOf(vw, ".shape-1"), "width: 20vw"));
  check("rpx follows a 750 grid", has(cssOf(rpx, ".shape-1"), "width: 150rpx"));
  check("unit is recorded", rem.unit === "rem" && vw.unit === "vw" && rpx.unit === "rpx");
});

/* --------------------------- 9. class names -------------------------- */
run("class names", () => {
  const layers = [
    { name: "Hero Card", kind: "shape", x: 0, y: 0, w: 50, h: 50, depth: 1, fill: { hex: "#111111", alpha: 1 } },
    { name: "Hero Card", kind: "shape", x: 60, y: 0, w: 50, h: 50, depth: 1, fill: { hex: "#222222", alpha: 1 } },
    { name: "中文名", kind: "shape", x: 0, y: 60, w: 50, h: 50, depth: 1, fill: { hex: "#333333", alpha: 1 } }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "命名", width: 200, height: 200, layers }] }, 0, { layout: "absolute" });
  check("ascii layer names become kebab classes", draft.nodes[1].className === "hero-card" && draft.nodes[2].className === "hero-card-2");
  check("layers without ascii words fall back by kind", /^shape-\d+$/.test(draft.nodes[3].className));
});

/* ------------------------------ 10. assets ---------------------------- */
run("assets", () => {
  const layers = [
    { name: "图标", kind: "image", x: 0, y: 0, w: 24, h: 24, depth: 1, src: PNG },
    { name: "另一张", kind: "image", x: 30, y: 0, w: 24, h: 24, depth: 1, src: PNG2 },
    { name: "远程", kind: "image", x: 60, y: 0, w: 24, h: 24, depth: 1, src: "https://cdn.example.com/a.png" }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "图片", width: 200, height: 100, layers }] }, 0);
  const inline = draft.assets.filter((asset) => asset.inline);
  const remote = draft.assets.filter((asset) => !asset.inline);
  check("data pictures become files", inline.length === 2 && inline.every((asset) => /^assets\/.+\.(png|gif)$/.test(asset.name)));
  check("different pictures get different files", inline[0].name !== inline[1].name);
  check("no data address is left in the output", ![draft.markup, draft.css, draft.page, draft.vue, draft.react].some((text) => has(text, "data:image")));
  check("remote pictures stay and are noted", remote.length === 1 && has(draft.markup, "https://cdn.example.com/a.png"));
  check("preview keeps the real picture", has(draft.preview, "data:image/png"));
});

/* ------------------------- 10b. component mapping ------------------------- */
run("component mapping", () => {
  const design = { artboards: [{ name: "映射", width: 375, height: 300, layers: [
    { name: "提交按钮", kind: "group", x: 20, y: 120, w: 160, h: 44, depth: 1 },
    { name: "背景", kind: "shape", x: 20, y: 120, w: 160, h: 44, depth: 2, parent: 0, radius: 8, fill: { hex: "#2878FF", alpha: 1 } },
    { name: "文字", kind: "text", x: 40, y: 132, w: 60, h: 20, depth: 2, parent: 0, text: { content: "提交", size: 14, family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } }
  ] }] };
  const plain = code.generateBoardCode(design, 0);
  const group = plain.nodes.filter((node) => node.layerIndex === 0)[0];
  const hash = group && group.signature;
  check("a group carries a structure signature", /^[0-9a-f]{16}$/.test(hash || ""));
  const components = {};
  components[hash] = {
    structureHash: hash,
    componentName: "提交按钮",
    targets: {
      react: { component: "Button", importPath: "./Button", importKind: "default" },
      vue: { component: "ElButton", importPath: "element-plus", importKind: "named" }
    },
    props: [{ source: "text", prop: "label" }, { source: "const", prop: "type", value: "primary" }]
  };
  const mapped = code.generateBoardCode(design, 0, { components });
  check("react uses the mapped component", has(mapped.react, 'import Button from "./Button";') &&
    has(mapped.react, "<Button") && has(mapped.react, 'label="提交"') && has(mapped.react, 'type="primary"'));
  check("vue uses the named import", has(mapped.vue, 'import { ElButton } from "element-plus";') && has(mapped.vue, "<ElButton"));
  check("html stays raw", !has(mapped.page, "<Button") && has(mapped.page, "提交"));
  check("mapped hits are counted", mapped.componentHits.length === 1 && mapped.componentHits[0].count === 1);
  const layer = code.generateLayerSnippet(design, 0, 0, { components });
  check("layer snippet reports the mapping", Boolean(layer.component) && layer.component.name === "提交按钮" && layer.signature === hash);
  check("layer react renders the component", has(layer.react, "<Button") && layer.component.reactImports[0].indexOf('import Button from "./Button";') === 0);
  check("mapped react output is valid jsx", jsxOk(mapped.react));
  check("mapped tailwind react output is valid jsx", jsxOk(mapped.tailwind.react));
  check("mapped layer react snippet is valid jsx", jsxOk(layer.react));
  const broken = {};
  broken[hash] = Object.assign({}, components[hash], { targets: { react: { component: "", importPath: "", importKind: "default" } } });
  const fallback = code.generateBoardCode(design, 0, { components: broken });
  check("a broken mapping falls back with a warning", !has(fallback.react, "<Button") &&
    fallback.warnings.some((warning) => warning.indexOf("组件映射") > -1));
});

/* --------------------- 10c. react jsx validity ----------------------- */
run("react jsx validity", () => {
  const design = { artboards: [{ name: "富文本", width: 320, height: 200, layers: [
    { name: "段落", kind: "text", x: 16, y: 16, w: 240, h: 44, depth: 1, text: { content: "混合样式", size: 14, family: "PingFang SC", lineHeight: 22, color: { hex: "#1F2126", alpha: 1 }, runs: [
      { t: "加粗", size: 16, weight: 700, family: "PingFang SC", color: { hex: "#111111" } },
      { t: " 斜体", size: 12, weight: 400, family: "PingFang SC", italic: true, letterSpacing: 1, color: { hex: "#333333" } }
    ] } },
    { name: "图标", kind: "vector", x: 16, y: 90, w: 24, h: 24, depth: 1, vw: 24, vh: 24, svg: '<path d="M0 0h24v24H0z" fill="#2878FF"></path>' }
  ] }] };
  const draft = code.generateBoardCode(design, 0);
  check("rich text and vector react output is valid jsx", jsxOk(draft.react));
  check("rich text and vector tailwind react output is valid jsx", jsxOk(draft.tailwind.react));
  check("rich text runs get a style object", has(draft.react, "<span style={{"));
  check("vector svg gets an object for dangerouslySetInnerHTML", has(draft.react, "dangerouslySetInnerHTML={{ __html:"));
});

/* ------------------------------ 11. lists ----------------------------- */
run("lists", () => {
  function listBoard(count, same) {
    const layers = [{ name: "列表", kind: "group", x: 0, y: 0, w: 300, h: 40 * count, depth: 1 }];
    for (let i = 0; i < count; i++) {
      layers.push({ name: "项", kind: "group", x: 0, y: i * 40, w: 300, h: 40, depth: 2, parent: 0 });
      layers.push({ name: "项文字", kind: "text", x: 0, y: i * 40 + 8, w: same ? 100 : 100 + i, h: 24, depth: 3, parent: 1 + i * 2, text: { content: "第" + (i + 1) + "项", size: 14, family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } } });
    }
    return { artboards: [{ name: "列表", width: 320, height: 40 * count + 20, layers }] };
  }
  const three = code.generateBoardCode(listBoard(3, true), 0);
  const two = code.generateBoardCode(listBoard(2, true), 0);
  const uneven = code.generateBoardCode(listBoard(3, false), 0);
  check("three equal siblings become a list", three.stats.lists === 1);
  check("vue repeats with v-for", has(three.vue, "v-for="));
  check("react repeats with map", has(three.react, ".map("));
  check("react list keys are JSX expressions", has(three.react, "key={index}"));
  check("html repeats the markup", (three.markup.match(/第[123]项/g) || []).length === 3);
  check("two siblings are not a list", two.stats.lists === 0);
  const unevenBoard = listBoard(3, true);
  unevenBoard.artboards[0].layers[1].w = 260;
  check("siblings of different sizes are not a list", code.generateBoardCode(unevenBoard, 0).stats.lists === 0);
});

/* --------------------------- 11b. text lines ---------------------------- */
run("text lines", () => {
  const style = { size: 12, lineHeight: 17, color: { hex: "#666666", alpha: 1 } };
  const words = (name, content, w, h, extra) => Object.assign({ name, kind: "text", fixed: true, x: 16, y: 20, w, h, depth: 1, text: Object.assign({}, style, { content }) }, extra);
  const ruleOf = (layer) => {
    const draft = code.generateBoardCode({ artboards: [{ name: "文字", width: 320, height: 400, layers: [layer] }] }, 0);
    const node = draft.nodes.find((item) => item.name === layer.name);
    return { draft, rule: node ? cssOf(draft, "." + node.className) : "" };
  };
  const title = ruleOf(words("Title", "第一行\n第二行", 200, 34));
  check("lines that fit keep the breaks of the design", has(title.rule, "white-space: pre;") && !has(title.rule, "overflow: hidden"));
  const label = ruleOf(words("Label", "按钮", 40, 17));
  check("one line stays one line", has(label.rule, "white-space: nowrap;") && !/\n\s+height:/.test(label.rule));
  const paragraph = ruleOf(words("Para", "很短\n第二行是一段很长的文字长到放不进框里需要折行", 120, 34));
  check("a line wider than its box wraps", has(paragraph.rule, "width: 120px;") && has(paragraph.rule, "white-space: pre-wrap;") && !has(paragraph.rule, "white-space: pre;"));
  check("words that run past their box are cut where it ends", has(paragraph.rule, "height: 34px;") && has(paragraph.rule, "overflow: hidden;"));
  check("wrapped text is cut in tailwind too", has(paragraph.draft.tailwind.markup, "whitespace-pre-wrap") && has(paragraph.draft.tailwind.markup, "overflow-hidden"));
  const roomy = ruleOf(words("Roomy", "很短\n第二行是一段很长的文字长到放不进框里", 120, 170));
  check("words that fit the box are not cut", has(roomy.rule, "white-space: pre-wrap;") && !has(roomy.rule, "overflow: hidden"));
  const alone = ruleOf(words("Alone", "这是一整段没有手动换行符的文字长到放不进框里所以需要自动折行显示", 120, 51));
  check("one long line in a tall box wraps", has(alone.rule, "white-space: pre-wrap;") && has(alone.rule, "overflow: hidden"));
});

/* --------------------------- 11c. shape pictures ------------------------ */
run("shape pictures", () => {
  const stroke = { width: 1, style: "solid", color: { hex: "#C1C1C1", alpha: 1 } };
  const shape = (src, w, h, radius) => ({ kind: "shape", src, w, h, radius, fill: null, border: stroke });
  const box = rasterShape.rasterOf(pngOf(20, 12, (x, y) => x === 0 || y === 0 || x === 19 || y === 11), shape("", 20, 12, 0));
  check("a hollow box with a stroke is an outline", box.kind === "outline" && box.colour && box.colour.hex === "#C1C1C1");
  const ring = rasterShape.rasterOf(pngOf(20, 12, (x, y) => x === 0 || y === 0 || x === 19 || y === 11), shape("", 20, 12, 6));
  check("an outline with rounded corners is an outline", ring.kind === "outline");
  /* a line icon: a thumb at the top left, a stem down the left and a foot along the bottom */
  const icon = pngOf(18, 19, (x, y) => (x < 2 && y > 5) || y === 18 || (x < 3 && y > 6 && y < 10) || (x > 2 && x < 5 && y > 6 && y < 10));
  check("a line icon with a stroke is a picture, not a box", rasterShape.rasterOf(icon, shape("", 18, 19, 0)).kind === "picture");
  /* an outline whose top corners are rounded: the square bottom corners must still show */
  const radius = 8;
  const inside = (x, y) => {
    if (x < 0 || x > 23 || y < 0 || y > 15) return false;
    const left = x + 0.5 - radius;
    const right = 24 - 0.5 - x - radius;
    const top = radius - 0.5 - y;
    if (top <= 0) return true;
    return (left >= 0 || left * left + top * top <= radius * radius) && (right >= 0 || right * right + top * top <= radius * radius);
  };
  const sheet = pngOf(24, 16, (x, y) => inside(x, y) && (!inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1)));
  check("an outline rounded at the top only is an outline", rasterShape.rasterOf(sheet, shape("", 24, 16, "8px 8px 0px 0px")).kind === "outline");
  check("the same outline with square corners declared is a picture", rasterShape.rasterOf(sheet, shape("", 24, 16, 0)).kind === "picture");
});

/* ------------------------ 11d. remote pictures ------------------------- */
run("remote pictures", () => {
  const remote = "https://lanhu.oss-cn-beijing.aliyuncs.com/SketchPngRemoteBox";
  const design = { artboards: [{ name: "远程", width: 200, height: 200, layers: [
    { name: "卡片底", kind: "shape", x: 20, y: 20, w: 160, h: 60, depth: 1, radius: 0, fill: { hex: "#FFAA00", alpha: 1 }, src: remote, fit: "fill" }
  ] }] };
  const listed = () => code.remoteRasters(design.artboards[0]).map((item) => item.src).join();
  check("a remote picture is listed until it is read", listed() === remote);
  const first = code.generateBoardCode(design, 0);
  check("an unread picture is shown as a picture", has(first.css, "background-image: url(\"" + remote + "\")"));
  check("a remote picture is noted for the download", first.assets.some((asset) => asset.src === remote && !asset.name && !asset.inline));
  check("a picture that could not be read on the spot is still listed", listed() === remote);
  rasterShape.primeRaster(remote, rasterShape.rasterOf(pngOf(32, 12, () => true, [255, 170, 0]), design.artboards[0].layers[0]));
  check("a read picture is no longer listed", listed() === "");
  const second = code.generateBoardCode(design, 0);
  check("a read box is drawn with css", has(second.css, "background-color: #FFAA00;") && !has(second.css, remote));
  check("a box drawn with css needs no picture in the package", !second.assets.some((asset) => asset.src === remote));
  const other = "https://lanhu-oss-2537-2.lanhuapp.com/x/other";
  rasterShape.primeRaster(other, { kind: "unknown", colour: null });
  check("a picture read and not understood is not asked for again", code.remoteRasters({ layers: [{ kind: "shape", src: other, w: 9, h: 9, depth: 1 }] }).length === 0);
  check("picture paths are named after their layer", code.assetPath("Banner 图", "png", []) === "assets/banner.png" && code.assetPath("Banner 图", "png", ["assets/banner.png"]) === "assets/banner-2.png");
  check("picture paths without words of their own are still distinct", code.assetPath("矩形", "png", []) === "assets/image.png" && code.assetPath("矩形", "png", ["assets/image.png"]) === "assets/image-2.png");
});

/* --------------------------- 12. limits ------------------------------- */
run("limits and skips", () => {
  const layers = [
    { name: "占位", kind: "text", x: 0, y: 0, w: 100, h: 20, depth: 1, placeholder: true, text: { content: "占位" } },
    { name: "零", kind: "shape", x: 0, y: 0, w: 0, h: 0, depth: 1, fill: { hex: "#EEEEEE", alpha: 1 } },
    { name: "甲", kind: "shape", x: 0, y: 0, w: 20, h: 20, depth: 1, fill: { hex: "#111111", alpha: 1 } },
    { name: "乙", kind: "shape", x: 30, y: 0, w: 20, h: 20, depth: 1, fill: { hex: "#222222", alpha: 1 } },
    { name: "丙", kind: "shape", x: 60, y: 0, w: 20, h: 20, depth: 1, fill: { hex: "#333333", alpha: 1 } }
  ];
  const design = { artboards: [{ name: "限制", width: 100, height: 100, layers }] };
  const capped = code.generateBoardCode(design, 0, { maxLayers: 2 });
  check("placeholder and zero layers are skipped", capped.skipped.placeholders === 1 && capped.skipped.zeroSize === 1);
  check("max layers truncates the rest", capped.skipped.truncated === 1 && capped.warnings.some((item) => has(item, "没有输出")));
  const missing = code.generateBoardCode({ artboards: [] }, 0);
  check("a design without boards is explained", missing.warnings.length > 0 && missing.width === 0);
});

/* ------------------------------ 13. nodes ----------------------------- */
run("nodes map", () => {
  const layers = [
    { name: "组", kind: "group", x: 0, y: 0, w: 100, h: 100, depth: 1 },
    { name: "子", kind: "shape", x: 10, y: 10, w: 20, h: 20, depth: 2, parent: 0, fill: { hex: "#111111", alpha: 1 } }
  ];
  const draft = code.generateBoardCode({ artboards: [{ name: "节点", width: 120, height: 120, layers }] }, 0);
  const ids = draft.nodes.map((node) => node.id);
  check("node ids are unique and ordered", new Set(ids).size === ids.length && ids[0] === "n0");
  const child = draft.nodes.find((node) => node.name === "子");
  check("node records its parent and layer", child && child.parentId === "n1" && child.layerIndex === 1);
  check("node path names the ancestors", child && child.path === "组 / 子");
  check("every node class exists in css", draft.nodes.every((node) => has(draft.css, "." + node.className)));
});

/* --------------------- 14. tokens / tailwind / layer ----------------- */
run("tokens and tailwind", () => {
  const design = { artboards: [{ name: "Token", width: 375, height: 300, layers: [
    { name: "Title", kind: "text", x: 20, y: 20, w: 200, h: 30, depth: 1, text: { content: "Hello", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } } },
    { name: "Card", kind: "shape", x: 20, y: 70, w: 200, h: 100, depth: 1, radius: 12, fill: { hex: "#2878FF", alpha: 1 } }
  ] }] };
  const plain = code.generateBoardCode(design, 0);
  const tokenized = code.generateBoardCode(design, 0, { tokens: true });
  check("tokens list colours and type", plain.tokens.colors.some((token) => token.value === "#2878FF") && plain.tokens.fonts.some((token) => token.value === "PingFang SC") && plain.tokens.radii.some((token) => token.value === "12px"));
  check("tokens css is a :root block", plain.tokens.css.indexOf("/* Design tokens") === 0 && has(plain.tokens.css, ":root {") && has(plain.tokens.css, "--color-2878ff: #2878FF;"));
  check("tailwind config uses the token variables", has(plain.tokens.tailwind, "module.exports") && has(plain.tokens.tailwind, '"2878ff": "var(--color-2878ff)"'));
  check("tokenized css uses variables", has(tokenized.css, "var(--color-2878ff)") && !has(tokenized.css, "#2878FF"));
  check("tailwind markup uses utility classes", has(plain.tailwind.markup, 'class="') && has(plain.tailwind.markup, "bg-[#2878FF]") && has(plain.tailwind.markup, "rounded-[12px]"));
  check("tailwind page loads the runtime", has(plain.tailwind.page, "cdn.tailwindcss.com") && has(plain.tailwind.page, "tokens.css"));
  check("tailwind keeps the font family", has(plain.tailwind.markup, "[font-family:'PingFang_SC'") && has(plain.tailwind.react, "[font-family:'PingFang_SC'") && !has(plain.tailwind.react, "&#39;"));
  const snippet = code.generateLayerSnippet(design, 0, 1, { tokens: true });
  check("layer snippet is one layer", Boolean(snippet) && snippet.name === "Card" && has(snippet.css, "border-radius: 12px") && has(snippet.css, "var(--color-2878ff)"));
  check("layer snippet has tailwind and markup", Boolean(snippet) && has(snippet.tailwind, "rounded-[12px]") && has(snippet.tailwindHtml, 'class="') && has(snippet.html, "<div"));
  check("layer snippet has vue and react", Boolean(snippet) && has(snippet.vue, "<div") && has(snippet.react, "className="));
});

/* ------------------------- 15. native whole page ------------------------- */
/* A board with the shapes a page is made of: a bar with a title and a round picture, a list
   of three cards, a grid of four cells, a badge that floats over the bar, and two texts. */
const NATIVE_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const NATIVE_AVATAR = "https://design.example.invalid/avatar.png";
function nativeBoard() {
  const text = (name, x, y, w, h, extra) => Object.assign({ name, kind: "text", x, y, w, h, depth: 2, fixed: true, text: Object.assign({ size: 14, weight: "400", lineHeight: 20, color: { hex: "#1F2126", alpha: 1 }, align: "left" }, extra) });
  const shape = (name, x, y, w, h, extra) => Object.assign({ name, kind: "shape", x, y, w, h, depth: 1, fill: { hex: "#FFFFFF", alpha: 1 } }, extra || {});
  const picture = (name, x, y, w, h, extra) => Object.assign({ name, kind: "image", x, y, w, h, depth: 2, src: NATIVE_PNG, fit: "cover" }, extra || {});
  const layers = [
    { name: "导航栏", kind: "group", x: 0, y: 0, w: 375, h: 88, depth: 0 },
    shape("导航背景", 0, 0, 375, 88),
    text("页面标题", 16, 44, 100, 32, { content: "首页", size: 20, weight: "600", lineHeight: 28 }),
    picture("头像", 327, 52, 24, 24, { src: NATIVE_AVATAR, radius: 12 }),
    { name: "列表", kind: "group", x: 0, y: 104, w: 375, h: 288, depth: 0 }
  ];
  [0, 1, 2].forEach((i) => {
    const y = 104 + i * 100;
    layers.push(shape("卡片背景", 16, y, 343, 88, { radius: 12, shadow: "0 2px 8px rgba(0,0,0,.08)" }));
    layers.push(picture("封面", 28, y + 12, 64, 64, { radius: 8 }));
    layers.push(text("标题" + i, 108, y + 14, 239, 22, { content: "第" + (i + 1) + "条", size: 16, weight: "500", lineHeight: 22, nowrap: true }));
    layers.push(text("描述" + i, 108, y + 44, 239, 32, { content: "一行说明\n第二行说明", size: 12, lineHeight: 16, color: { hex: "#667085", alpha: 1 } }));
  });
  layers.push({ name: "入口", kind: "group", x: 0, y: 420, w: 375, h: 240, depth: 0 });
  [0, 1, 2, 3].forEach((i) => {
    const x = 16 + (i % 2) * 176, y = 420 + Math.floor(i / 2) * 120;
    layers.push(shape("入口背景", x, y, 159, 104, { radius: 8, border: { width: 1, color: { hex: "#EEEFF1", alpha: 1 } } }));
    layers.push(text("入口名称", x + 12, y + 72, 135, 20, { content: "入口" + i, align: "center" }));
  });
  layers.push(shape("角标", 330, 46, 10, 10, { depth: 1, fill: { hex: "#FF3B30", alpha: 1 }, radius: 5, rotate: 15, opacity: 0.8, gradient: "linear-gradient(#f00, #0f0)" }));
  /* a text the design did not fix hugs its line; one it did fix is cut where its box ends */
  layers.push(text("标语", 16, 700, 300, 20, { content: "一句话标语" }));
  delete layers[layers.length - 1].fixed;
  layers.push(text("长文", 16, 730, 100, 32, { content: "一\n二\n三", lineHeight: 16 }));
  return { name: "Home 首页", width: 375, height: 812, background: "#F5F7FA", layers };
}
const NATIVE_FILES = { swift: "Home.swift", objc: "Home.m", android: "res/layout/home.xml", compose: "Home.kt", flutter: "home.dart" };
const count = (text, piece) => String(text || "").split(piece).length - 1;
/* the lines the generator marked as one layer's, as text */
const marked = (draft, layer) => {
  const lines = draft.code.split("\n");
  return draft.marks.filter((mark) => mark.layer === layer).map((mark) => lines.slice(mark.from - 1, mark.to).join("\n")).join("\n");
};
/* a Dart stack places its children itself: every Positioned is one item of a children list,
   never something wrapped and handed to a parent as its one child */
const placedInAStack = (text) => {
  const lines = text.split("\n");
  const placed = lines.filter((line) => /^\s+Positioned\($/.test(line));
  return placed.length > 0 && placed.every((line) => {
    let before = lines.indexOf(line) - 1;
    while (before >= 0 && /^\s*\/\//.test(lines[before])) before -= 1;
    return /children: \[$|,$/.test(lines[before]);
  });
};
/* every bracket that opens closes: no string of the generated code holds one */
const balanced = (text) => ["()", "[]", "{}"].every((pair) => count(text, pair[0]) === count(text, pair[1]));
/* an xml document that a parser takes whole: tags in order, no attribute twice on one element */
function xmlWhole(text) {
  const body = String(text).replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  const stack = [];
  const tags = body.match(/<[^>]+>/g) || [];
  if (tags.join("").replace(/\s/g, "").length !== body.replace(/\s/g, "").length) return "text outside a tag";
  for (const tag of tags) {
    const closing = /^<\/([\w.]+)\s*>$/.exec(tag);
    if (closing) {
      if (stack.pop() !== closing[1]) return "closed " + closing[1] + " out of turn";
      continue;
    }
    const opening = /^<([\w.]+)([\s\S]*?)\/?>$/.exec(tag);
    if (!opening) return "a tag that is neither opened nor closed: " + tag.slice(0, 40);
    const attrs = /([\w:.-]+)\s*=\s*"[^"]*"/g;
    const names = [];
    let found;
    while ((found = attrs.exec(opening[2]))) {
      if (names.indexOf(found[1]) >= 0) return opening[1] + " says " + found[1] + " twice";
      names.push(found[1]);
    }
    const rest = opening[2].replace(/\s/g, "").replace(/\/$/, "");
    if (names.map((name) => name.length).reduce((sum, size) => sum + size, 0) + tags.length * 0 > rest.length) return opening[1] + " has an attribute that is not a name with a value";
    if (!/\/>$/.test(tag)) stack.push(opening[1]);
  }
  return stack.length ? "left open: " + stack.join(",") : "";
}

run("native page: every language", () => {
  const design = { artboards: [nativeBoard()] };
  const layers = design.artboards[0].layers;
  const at = (name) => layers.findIndex((layer) => layer.name === name);
  for (const lang of Object.keys(NATIVE_FILES)) {
    const draft = code.generateBoardNative(design, 0, lang);
    const text = draft.code;
    check(lang + ": names the board, the component and the file", draft.board === "Home 首页" && draft.component === "Home" && draft.fileName === NATIVE_FILES[lang] && draft.width === 375 && draft.height === 812 && draft.layout === "auto");
    check(lang + ": no picture is written as data, and each is a file of the package", !has(text, "data:") && draft.assets.filter((asset) => asset.name).length === 1 && /^assets\/.+\.png$/.test(draft.assets.filter((asset) => asset.name)[0].name) && draft.assets.some((asset) => asset.src === NATIVE_AVATAR && !asset.name));
    check(lang + ": the code names its picture the way its platform reads it", {
      swift: has(text, 'UIImage(named: "image")'), objc: has(text, '[UIImage imageNamed:"image"]'),
      android: has(text, 'android:src="@drawable/image"'), compose: has(text, "painterResource(id = R.drawable.image)"), flutter: has(text, '"assets/image.png"')
    }[lang]);
    check(lang + ": a picture at a remote address is left to a library of the platform", draft.notes.indexOf("网络图片需要图片加载库（1 张）") >= 0 && {
      swift: has(text, "// 网络图片"), objc: has(text, "// 网络图片"), android: has(text, "网络图片，需要图片加载库"), compose: has(text, "AsyncImage(") && draft.hints.some((hint) => /Coil/.test(hint)), flutter: has(text, "Image.network(")
    }[lang]);
    check(lang + ": what the platform cannot draw is counted and said", draft.notes.indexOf("渐变没有输出（1 处）") >= 0 && draft.notes.indexOf("阴影没有输出（3 处）") >= 0 && draft.warnings.length === 0);
    check(lang + ": the list is written out for every item, the grid is rows and columns", count(text, "卡片背景") === 3 && count(text, "入口名称") === 4 && {
      swift: count(text, "let ") >= 26, objc: count(text, " = [[") >= 26, android: has(text, "<LinearLayout") && draft.files.length >= 5,
      compose: has(text, "Column(") && has(text, "Row(") && has(text, "Arrangement.spacedBy("), flutter: has(text, "Column(") && has(text, "Row(") && has(text, "spacing: ")
    }[lang]);
    check(lang + ": sizes are the design's own pixels, in the unit of the platform", {
      swift: has(text, "CGRect(x: 16, y: 44, width: 100, height: 32)"), objc: has(text, "CGRectMake(16, 44, 100, 32)"),
      android: has(text, 'android:layout_width="375dp"') && has(text, 'android:layout_height="812dp"'), compose: has(text, ".width(375.dp)") && has(text, ".height(812.dp)"), flutter: has(text, "width: 375,") && has(text, "height: 812,")
    }[lang]);
    check(lang + ": a shape that became a group's background is the group's own", count(text, "导航背景") === 0 && {
      swift: /\/\/ 导航栏\n\s+let \w+ = UIView\(frame: [^\n]+\)\n\s+\w+\.backgroundColor = UIColor\(red: 1\.000, green: 1\.000, blue: 1\.000/.test(text),
      objc: /\/\/ 导航栏\n\s+\w+ \*\w+ = \[\[UIView alloc\] initWithFrame:[^\n]+\];\n\s+\w+\.backgroundColor = \[UIColor colorWithRed:1\.000/.test(text),
      android: /<!-- 导航栏 -->\n\s+<FrameLayout\n(?:\s+[^\n]+\n)*?\s+android:background="#FFFFFF"/.test(text),
      compose: /\/\/ 导航栏\n\s+Box\(\n\s+modifier = Modifier\n(?:\s+\.[^\n]+\n)*?\s+\.background\(Color\(0xFFFFFFFF\)\)/.test(text),
      flutter: /\/\/ 导航栏\n\s+Container\(\n\s+width: 375,\n\s+height: 88,\n\s+decoration: BoxDecoration\(color: Color\(0xFFFFFFFF\)\)/.test(text)
    }[lang]);
    /* the lines of a layer: inside the file, and the layer's own */
    const lines = text.split("\n").length - 1;
    const title = at("页面标题"), card = at("标题1"), slogan = at("标语"), long = at("长文");
    check(lang + ": every layer is told where it is written", draft.marks.length > 0 && draft.lines === lines && draft.marks.every((mark) => mark.from >= 1 && mark.to >= mark.from && mark.to <= lines) && new Set(draft.marks.map((mark) => mark.layer)).size >= layers.length - 2);
    check(lang + ": the lines of a layer are its own", has(marked(draft, title), "首页") && has(marked(draft, card), "第2条") && has(marked(draft, slogan), "一句话标语") && !has(marked(draft, card), "一行说明"));
    check(lang + ": every bracket closes", balanced(text) && draft.files.every((file) => balanced(file.text)));
    check(lang + ": a view has one name, and no two share one", {
      swift: new Set((text.match(/^\s+let (\w+) =/gm) || []).map((line) => line.trim().split(" ")[1])).size === count(text, "        let "),
      objc: new Set((text.match(/\*(\w+) = \[\[/g) || []).map((piece) => piece.slice(1).split(" ")[0])).size === count(text, " = [["),
      android: true, compose: true, flutter: true
    }[lang]);
    /* a text the design did not fix sizes itself; one it fixed is cut where its box ends */
    check(lang + ": a fixed text is cut where its box ends, a free one keeps its own size", {
      swift: has(marked(draft, long), "numberOfLines = 2"), objc: has(marked(draft, long), "numberOfLines = 2;"),
      android: /android:layout_width="wrap_content"/.test(marked(draft, slogan)) && has(marked(draft, long), 'android:maxLines="2"'),
      compose: !has(marked(draft, slogan), ".width(") && has(marked(draft, long), "maxLines = 2"), flutter: !has(marked(draft, slogan), "width:") && has(marked(draft, long), "maxLines: 2")
    }[lang]);
  }
  const swift = code.generateBoardNative(design, 0, "swift").code;
  const objc = code.generateBoardNative(design, 0, "objc").code;
  const android = code.generateBoardNative(design, 0, "android");
  const compose = code.generateBoardNative(design, 0, "compose");
  const flutter = code.generateBoardNative(design, 0, "flutter").code;
  check("swift page is one view class that builds itself with frames", swift.indexOf("import UIKit") === 0 && has(swift, "final class Home: UIView {") && has(swift, "private func build() {") && has(swift, "self.addSubview(") && has(swift, ".alpha = 0.8") && has(swift, "rotationAngle: ") && has(swift, "layer.borderWidth = 1"));
  check("objective-c page is the same class in its own words", objc.indexOf("#import <UIKit/UIKit.h>") === 0 && has(objc, "@interface Home : UIView") && has(objc, "@implementation Home") && has(objc, "- (void)build {") && has(objc, "[self addSubview:") && has(objc, "layer.borderColor = ") && has(objc, ".CGColor;") && !has(objc, "let "));
  check("android page is a layout file that parses whole, with its drawables", xmlWhole(android.code) === "" && android.files.length > 0 && android.files.every((file) => /^res\/drawable\/[a-z0-9_]+_bg\.xml$/.test(file.path) && xmlWhole(file.text) === "" && has(file.text, "<shape")) && android.files.every((file) => has(android.code, "@drawable/" + file.path.replace(/^.*\//, "").replace(/\.xml$/, ""))));
  check("android: a picture with corners is cut by a card", has(android.code, "androidx.cardview.widget.CardView") && has(android.code, 'app:cardCornerRadius="8dp"') && /^\s+xmlns:app="http:\/\/schemas\.android\.com\/apk\/res-auto"$/m.test(android.code) && android.hints.some((hint) => /CardView/.test(hint)) && android.hints.some((hint) => /res\/drawable\//.test(hint)));
  check("android: rows and columns are linear layouts, a grid a list of lists", has(android.code, 'android:orientation="vertical"') && has(android.code, 'android:orientation="horizontal"') && has(android.code, 'android:paddingTop="12dp"') && has(android.code, 'android:gravity="center_horizontal"'));
  check("compose page is one composable with the imports it uses", compose.code.indexOf("// ") === 0 && has(compose.code, "@Composable\nfun Home(modifier: Modifier = Modifier) {") && compose.code.indexOf("import androidx.compose.material3.Text\n") > -1 && compose.code.indexOf("import androidx.compose.ui.draw.alpha\n") > -1 && compose.code.indexOf("import androidx.compose.ui.draw.rotate\n") > -1 && compose.code.indexOf("import androidx.compose.ui.draw.paint\n") < 0 && compose.code.indexOf("import androidx.compose.ui.draw.clipToBounds\n") < 0 && compose.code.trim().endsWith("}") && compose.code.indexOf("import coil.compose.AsyncImage\n") > -1 && compose.hints.some((hint) => /Coil/.test(hint)) && compose.hints.some((hint) => /res\/drawable\//.test(hint)));
  check("compose: a chain of modifiers carries its comma on the last link only", !/(?:^|\n)\s+\.[^\n]+,\n\s+\./.test(compose.code) && has(compose.code, ".clip(RoundedCornerShape(8.dp))") && has(compose.code, ".border(1.dp, Color(0xFFEEEFF1), RoundedCornerShape(8.dp))"));
  check("flutter page is one stateless widget laid out the way dart is", flutter.indexOf("import 'package:flutter/material.dart';") === 0 && has(flutter, "class Home extends StatelessWidget {") && has(flutter, "  Widget build(BuildContext context) {\n    return Container(") && flutter.trim().endsWith("}") && !/child:\s*$/m.test(flutter) && placedInAStack(flutter) && has(flutter, "opacity: 0.8,") && has(flutter, "borderRadius: BorderRadius.circular(8)") && code.generateBoardNative(design, 0, "flutter").hints.some((hint) => /assets\//.test(hint)));
});

run("native page: layout and limits", () => {
  const design = { artboards: [nativeBoard()] };
  for (const lang of Object.keys(NATIVE_FILES)) {
    const auto = code.generateBoardNative(design, 0, lang);
    const absolute = code.generateBoardNative(design, 0, lang, { layout: "absolute" });
    check(lang + ": the layout option means what it does for the web", auto.layout === "auto" && absolute.layout === "absolute" && {
      swift: has(absolute.code, "CGRect(x: 16, y: 44, width: 100, height: 32)") && has(absolute.code, "self.addSubview(") && absolute.code !== auto.code,
      objc: has(absolute.code, "CGRectMake(16, 44, 100, 32)") && has(absolute.code, "[self addSubview:") && absolute.code !== auto.code,
      android: !has(absolute.code, "LinearLayout") && has(absolute.code, "全部按坐标摆放") && has(absolute.code, 'android:layout_marginTop="44dp"'),
      compose: !has(absolute.code, "Column(") && !has(absolute.code, "Row(") && has(absolute.code, ".offset(x = 16.dp, y = 44.dp)") && has(absolute.code, "全部按坐标摆放"),
      flutter: !has(absolute.code, "Column(") && !has(absolute.code, "Row(") && has(absolute.code, "Positioned(") && has(absolute.code, "全部按坐标摆放")
    }[lang]);
    check(lang + ": what is left out does not depend on the layout", absolute.notes.join("|") === auto.notes.join("|") && absolute.marks.every((mark) => mark.to <= absolute.code.split("\n").length));
  }
  const none = code.generateBoardNative({}, 0, "swift");
  check("a design without boards is explained, in every language", none.code === "" && none.warnings.length === 1 && has(none.warnings[0], "没有画板数据") && none.marks.length === 0 && none.files.length === 0 && none.hints.length === 0 && code.generateBoardNative({}, 3, "android").fileName === "");
  check("a language that is not one of the five falls back to flutter", code.generateBoardNative(design, 0, "nope").lang === "flutter" && code.generateBoardNative(design, 0, "swift", { layout: "absolute" }).layout === "absolute");
  /* a page with nothing but a text: no import for pictures, no note, one layer told */
  const plain = { artboards: [{ name: "Plain", width: 100, height: 50, layers: [{ name: "Note", kind: "text", x: 10, y: 10, w: 80, h: 20, depth: 1, text: { content: "Hi", size: 12, lineHeight: 16, color: { hex: "#000000", alpha: 1 } } }] }] };
  const kotlin = code.generateBoardNative(plain, 0, "compose");
  check("a page without pictures imports nothing for them and notes nothing", kotlin.notes.length === 0 && kotlin.hints.length === 0 && kotlin.files.length === 0 && kotlin.assets.length === 0 && !has(kotlin.code, "painterResource") && !has(kotlin.code, "AsyncImage") && !has(kotlin.code, "coil") && has(kotlin.code, '    text = "Hi",') && kotlin.marks.length === 1 && marked(kotlin, 0).trim().indexOf("// Note") === 0 && kotlin.code.trim().endsWith("}"));
});

checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
const failures = checks.filter(([, ok]) => !ok);
console.log(JSON.stringify({ checks: checks.length, failures: failures.map(([name]) => name) }));
process.exitCode = failures.length ? 1 : 0;
