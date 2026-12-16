/* Lanhu clipping masks: the mask layer must not paint, and the siblings that
   follow it in the same group must be wrapped in its clip box. */
const assert = require("assert");
const LANHU = require("../src/lanhu-url.js");

function layer(extra) {
  return Object.assign({
    type: "rectangle",
    ddsType: "rectangle",
    isVisible: true,
    opacity: 100,
    rotation: 0
  }, extra);
}

function schema(children) {
  return {
    ArtboardID: "root",
    width: 400,
    height: 400,
    info: [
      layer({ id: "root", ddsType: "artboard-group", type: "artboard-group", left: 0, top: 0, width: 400, height: 400 }),
      ...children
    ]
  };
}

const image = layer({
  id: "card-image",
  ddsType: "bitmap",
  type: "bitmap",
  parentID: "root",
  left: 20,
  top: 30,
  width: 300,
  height: 180,
  ddsImage: { imageUrl: "https://cdn.example/card.png" },
  name: "卡片图片"
});

const mask = layer({
  id: "card-mask",
  parentID: "root",
  left: 30,
  top: 40,
  width: 200,
  height: 120,
  radius: 12,
  hasClippingMask: true,
  fills: [{ type: "color", color: { value: "rgba(255,255,255,1)" } }],
  name: "蒙版"
});

const clipped = LANHU.layersOf(schema([mask, image])).layers;
assert.strictEqual(clipped.filter((item) => item.kind === "clip").length, 1, "one clip wrapper");
assert.ok(clipped.every((item) => item.name !== "蒙版"), "mask is not painted as a layer");
assert.strictEqual(clipped[0].kind, "clip", "clip comes before the clipped sibling");
assert.deepStrictEqual(clipped[0].clipBox, { x: 30, y: 40, w: 200, h: 120, radius: 12 });
assert.strictEqual(clipped[1].kind, "image", "card image stays inside the clip");
assert.strictEqual(clipped[1].depth, 1);

const noSibling = LANHU.layersOf(schema([mask])).layers;
assert.strictEqual(noSibling.filter((item) => item.kind === "clip").length, 0, "an empty mask chain adds no clip");
assert.strictEqual(noSibling.length, 0, "the mask itself is not painted");

const broken = LANHU.layersOf(schema([
  mask,
  layer(Object.assign({}, image, { shouldBreakMaskChain: true }))
])).layers;
assert.strictEqual(broken.filter((item) => item.kind === "clip").length, 0, "a broken mask chain is left flat");
assert.strictEqual(broken.length, 1, "the sibling is still rendered");

const rounded = LANHU.layersOf(schema([
  mask,
  layer(Object.assign({}, image, { id: "second", left: 40, top: 50, width: 100, height: 80 }))
])).layers;
assert.strictEqual(rounded[0].clipBox.radius, 12, "radius travels into the clip box");

const multiRadius = LANHU.layersOf(schema([
  layer(Object.assign({}, mask, { id: "card-mask-multi", radius: [2, 8, 2, 8] })),
  image
])).layers;
assert.strictEqual(multiRadius[0].clipBox.radius, "2px 8px 2px 8px", "four mask corners survive");

const shadowed = LANHU.layersOf(schema([
  layer({
    id: "shadowed-card", parentID: "root", left: 0, top: 0, width: 120, height: 60,
    name: "带阴影卡片",
    shadow: [{
      type: "内阴影", offsetX: 1, offsetY: 2, blurRadius: 4, spread: 3,
      opacity: 0.5, color: { value: "rgba(0,0,0,1)" }
    }]
  })
])).layers;
assert.strictEqual(shadowed[0].shadow.slice(0, 6), "inset ", "inner shadow keeps inset");
assert.strictEqual(shadowed[0].shadow.slice(6, 100).indexOf("1px 2px 4px 3px") > -1, true, "shadow geometry is kept");
assert.strictEqual(shadowed[0].shadow.indexOf("rgba(0, 0, 0, 0.5)") > -1, true, "shadow opacity multiplies its color");

const faded = LANHU.layersOf(schema([
  layer({
    id: "faded-group", ddsType: "layer-group", type: "layer-group",
    parentID: "root", left: 10, top: 10, width: 200, height: 200,
    opacity: 50, name: "半透明组"
  }),
  layer(Object.assign({}, image, {
    id: "faded-child", parentID: "faded-group", left: 20, top: 30, width: 100, height: 80,
    opacity: 80, blendMode: 2, name: "组内图片"
  }))
])).layers;
const group = faded.find((item) => item.name === "半透明组");
const child = faded.find((item) => item.name === "组内图片");
assert.strictEqual(group.opacity, 0.5, "group opacity is kept");
assert.strictEqual(child.opacity, 0.4, "child opacity multiplies the parent group");
assert.strictEqual(child.blend, "multiply", "blend mode becomes a CSS mode");

console.log("ok   - mask does not paint");
console.log("ok   - following siblings are clipped");
console.log("ok   - empty and broken chains fall back safely");
console.log("ok   - clip radius is preserved");
console.log("ok   - four mask corners survive");
console.log("ok   - inner shadow keeps inset and opacity");
console.log("ok   - group opacity multiplies into children");
console.log("ok   - blend modes map to CSS");
