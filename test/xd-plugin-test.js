/* XD plugin conversion: layer tree, coordinates, text styles, fills, shadows
   and limits. No Adobe XD required; mock nodes use the same property names. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const convert = require("../xd-plugin/convert.js");

function color(hex, alpha) {
  const raw = hex.replace("#", "");
  return {
    a: Math.round((alpha == null ? 1 : alpha) * 255),
    toHex: function () { return "#" + raw.toUpperCase(); }
  };
}

const artboard = {
  name: "首页",
  globalBounds: { x: 100, y: 50, width: 375, height: 812 },
  fill: color("#F5F7FA"),
  fillEnabled: true,
  children: [
    {
      name: "卡片组",
      globalBounds: { x: 120, y: 160, width: 320, height: 220 },
      children: [
        {
          name: "标题", text: "开始使用云图", globalBounds: { x: 140, y: 180, width: 240, height: 32 },
          fontFamily: "PingFang SC", fontSize: 20, fontStyle: "Bold", lineSpacing: 32,
          charSpacing: 500, textAlign: "center", fill: color("#1F2126"), opacity: 1
        },
        {
          name: "按钮", globalBounds: { x: 140, y: 240, width: 160, height: 44 },
          fill: color("#2878FF", 0.5), stroke: color("#FFFFFF"), strokeEnabled: true, strokeWidth: 2,
          effectiveCornerRadii: { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
          shadow: { x: 0, y: 4, blur: 12, color: color("#2878FF", 0.3), visible: true },
          rotation: 15
        },
        { name: "隐藏", globalBounds: { x: 0, y: 0, width: 10, height: 10 }, visible: false, fill: color("#000000") }
      ]
    },
    {
      name: "图片", globalBounds: { x: 120, y: 420, width: 100, height: 80 },
      fill: { constructor: { name: "ImageFill" } }
    }
  ]
};

const meta = convert.artboardMeta(artboard);
const layers = convert.collectLayers(artboard);
const group = layers.filter((layer) => layer.kind === "group")[0];
const title = layers.filter((layer) => layer.name === "标题")[0];
const button = layers.filter((layer) => layer.name === "按钮")[0];
const image = layers.filter((layer) => layer.name === "图片")[0];

const wide = {
  name: "大画板",
  globalBounds: { x: 0, y: 0, width: 100, height: 100 },
  children: Array.from({ length: convert.MAX_LAYERS + 12 }, (_, index) => ({
    name: "L" + index, globalBounds: { x: 1, y: 1, width: 2, height: 2 }, fill: color("#FFFFFF")
  }))
};
const capped = convert.collectLayers(wide);

const results = {
  meta: meta,
  layers: layers.map((layer) => ({ name: layer.name, kind: layer.kind, x: layer.x, y: layer.y, w: layer.w, h: layer.h, depth: layer.depth })),
  title: title && title.text,
  button: button && { fill: button.fill, border: button.border, radius: button.radius, shadow: button.shadow, rotate: button.rotate },
  imageFill: image && image.fill,
  capped: capped.length
};

const checks = [
  [meta && meta.name === "首页" && meta.width === 375 && meta.height === 812 && meta.background === "#F5F7FA", "artboard meta"],
  [group && group.depth === 1 && group.kind === "group", "group layer"],
  [title && title.depth === 2 && title.x === 40 && title.y === 130, "relative coordinates"],
  [title && title.text.content === "开始使用云图" && title.text.weight === "700", "text content and weight"],
  [title && title.text.lineHeight === 32 && title.text.align === "center", "text line height and align"],
  [title && title.text.letterSpacing === 10, "letter spacing"],
  [button && button.fill.hex === "#2878FF" && button.fill.alpha === 0.5, "fill alpha"],
  [button && button.border && button.border.width === 2 && button.border.color.hex === "#FFFFFF", "border"],
  [button && button.radius === 8 && button.rotate === 15, "radius and rotation"],
  [button && /rgba\(40, 120, 255, 0.3\)/.test(button.shadow), "shadow css"],
  [image && image.fill === null, "image fill not guessed"],
  [!layers.some((layer) => layer.name === "隐藏"), "hidden layer skipped"],
  [capped.length === convert.MAX_LAYERS, "layer cap"],
  [convert.colorOf(null) === null, "missing color"]
];

try {
  execFileSync(process.execPath, ["--check", path.join(__dirname, "..", "xd-plugin", "main.js")]);
  execFileSync(process.execPath, ["--check", path.join(__dirname, "..", "xd-plugin", "convert.js")]);
  JSON.parse(fs.readFileSync(path.join(__dirname, "..", "xd-plugin", "manifest.json"), "utf8"));
  checks.push([true, "plugin files parse"]);
  checks.forEach(([ok, label]) => {
    assert.ok(ok, label);
    console.log("ok   - " + label);
  });
  console.log(JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ failures: [] }));
} catch (error) {
  console.log(JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ failures: [error.message] }));
  process.exitCode = 1;
}
