/* Checks what the Figma-link converter does with the details that decide
   whether an imported board looks like the design: clipping frames, turned
   layers, mixed text styles, inside strokes, stacked fills and blur.
   Runs in plain Node (no browser) against a synthetic REST node tree. */
const assert = require("assert");
const figurl = require("../src/figma-url.js");

const white = { r: 1, g: 1, b: 1, a: 1 };
const ink = { r: 0.12, g: 0.13, b: 0.15, a: 1 };
const blue = { r: 0.16, g: 0.47, b: 1, a: 1 };
const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const deg = Math.PI / 180;

/* A card frame that clips its content, with a child wider than the card. */
const card = {
  id: "2:1", type: "FRAME", name: "卡片", clipsContent: true,
  absoluteBoundingBox: { x: 20, y: 20, width: 200, height: 120 },
  cornerRadius: 12,
  fills: [{ type: "SOLID", color: white }],
  strokes: [{ type: "SOLID", color: blue }], strokeWeight: 2, strokeAlign: "INSIDE",
  children: [
    {
      id: "2:2", type: "RECTANGLE", name: "溢出色块",
      absoluteBoundingBox: { x: 20, y: 120, width: 320, height: 60 },
      fills: [{ type: "SOLID", color: blue }]
    },
    {
      id: "2:3", type: "TEXT", name: "卡片标题",
      absoluteBoundingBox: { x: 36, y: 36, width: 168, height: 22 },
      characters: "卡片标题", fills: [{ type: "SOLID", color: ink }],
      style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 14, lineHeightPx: 22 }
    }
  ]
};

/* A badge turned 30°, described the way Figma describes it. */
const rotated = {
  id: "2:4", type: "RECTANGLE", name: "角标",
  absoluteBoundingBox: {
    x: 100, y: 50,
    width: 80 * Math.cos(30 * deg) + 24 * Math.sin(30 * deg),
    height: 80 * Math.sin(30 * deg) + 24 * Math.cos(30 * deg)
  },
  relativeTransform: [
    [Math.cos(30 * deg), -Math.sin(30 * deg), 100],
    [Math.sin(30 * deg), Math.cos(30 * deg), 50]
  ],
  fills: [{ type: "SOLID", color: blue }], cornerRadius: 6
};

const mixed = {
  id: "2:5", type: "TEXT", name: "混合文字",
  absoluteBoundingBox: { x: 20, y: 170, width: 260, height: 26 },
  characters: "立减 50 元",
  characterStyleOverrides: [0, 0, 0, 1, 1, 1, 0],
  styleOverrideTable: { "1": { fontWeight: 700, fontSize: 20 } },
  fills: [{ type: "SOLID", color: ink }],
  style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 14, lineHeightPercent: 150, lineHeightUnit: "INTRINSIC_%" }
};

const photo = {
  id: "2:6", type: "RECTANGLE", name: "照片加蒙层",
  absoluteBoundingBox: { x: 230, y: 170, width: 120, height: 90 },
  fills: [
    { type: "IMAGE", imageRef: "img1", scaleMode: "FILL" },
    { type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.24 }
  ],
  effects: [{ type: "BACKGROUND_BLUR", radius: 12, visible: true }]
};

const trimmed = {
  id: "2:7", type: "TEXT", name: "两行截断",
  absoluteBoundingBox: { x: 20, y: 220, width: 200, height: 40 },
  characters: "这一行文字太长，需要在第二行末尾省略号截断显示",
  textAutoResize: "NONE", textTruncation: "ENDING", maxLines: 2,
  textAlignVertical: "BOTTOM",
  fills: [{ type: "SOLID", color: ink }],
  style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 13, lineHeightPx: 20, textAlignVertical: "BOTTOM" }
};

const board = {
  id: "1:1", type: "FRAME", name: "细节检查",
  absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 },
  fills: [{ type: "SOLID", color: white }],
  children: [card, rotated, mixed, photo, trimmed]
};

const design = figurl.toDesign({ name: "细节" }, [{ node: board, page: "页面 1" }], {
  name: "细节",
  images: new Map([["img1", image]]),
  raster: new Map()
});
const layers = design.artboards[0].layers;
const byName = (name) => layers.find((layer) => layer.name === name);
const cardLayer = byName("卡片");
const clip = layers[layers.indexOf(cardLayer) + 1];

assert.ok(cardLayer, "card frame is a layer");
assert.strictEqual(clip.kind, "clip", "card frame adds a clip layer");
assert.deepStrictEqual([clip.x, clip.y, clip.w, clip.h], [20, 20, 200, 120], "clip keeps the frame box");
assert.strictEqual(clip.depth, cardLayer.depth, "clip covers only the frame's own children");
assert.strictEqual(clip.radius, 12, "clip follows the rounded corners");
console.log("ok 1 - a frame that clips content gets a clip wrapper of its own");

const spill = byName("溢出色块");
assert.ok(spill && spill.x === 20 && spill.w === 320, "overflowing child keeps its real geometry inside the clip");
console.log("ok 2 - children stay at board coordinates inside the clip");

const badge = byName("角标");
assert.ok(badge.rotate, "rotated layer carries an angle");
assert.ok(Math.abs(badge.rotate - 30) < 0.6, "angle reads 30 deg, got " + badge.rotate);
assert.ok(Math.abs(badge.w - 80) < 0.6 && Math.abs(badge.h - 24) < 0.6,
  "unrotated size 80 x 24, got " + badge.w + " x " + badge.h);
assert.ok(Math.abs(badge.x + badge.w / 2 - 140.6) < 0.8, "centred on the box centre, got x " + badge.x);
console.log("ok 3 - turned layers keep their true size and centre");

assert.strictEqual(cardLayer.border.align, "inside", "inside stroke is recorded");
assert.strictEqual(cardLayer.border.width, 2);
console.log("ok 4 - stroke alignment and weight are kept");

const mixedLayer = byName("混合文字");
assert.ok(mixedLayer.text.runs && mixedLayer.text.runs.length === 3, "mixed text splits into runs");
assert.strictEqual(mixedLayer.text.runs[1].t, "50 ");
assert.strictEqual(mixedLayer.text.runs[1].weight, 700, "bold run keeps its weight");
assert.strictEqual(mixedLayer.text.runs[1].size, 20, "bold run keeps its size");
assert.strictEqual(mixedLayer.text.runs[0].t, "立减 ");
assert.strictEqual(mixedLayer.text.lineHeight, 21, "percent line height is resolved to pixels");
console.log("ok 5 - mixed text styles survive as runs");

const photoLayer = byName("照片加蒙层");
assert.ok(photoLayer.fills && photoLayer.fills.length === 2, "stacked fills are kept in order");
assert.strictEqual(photoLayer.fills[0].image.fit, "cover");
assert.ok(photoLayer.fills[0].image.src.indexOf("data:image") === 0, "photo fill resolves to a picture");
assert.ok(photoLayer.fills[1].solid.alpha < 0.3, "tint keeps its alpha");
assert.strictEqual(photoLayer.backdrop, "blur(12px)", "background blur is mapped");
console.log("ok 6 - stacked fills and background blur are mapped");

const trimmedLayer = byName("两行截断");
assert.strictEqual(trimmedLayer.text.clamp, 2, "line clamp is recorded for truncated text");
assert.strictEqual(trimmedLayer.text.alignV, "bottom", "vertical alignment is recorded");
console.log("ok 7 - truncated text and vertical alignment are recorded");

assert.ok(design.warnings.indexOf("图层") > -1);
console.log("all fidelity checks passed");
