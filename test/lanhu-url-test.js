/* Unit checks for the Lanhu-link converter (no network, no browser). */
const assert = require("assert");
const lanhu = require("../src/lanhu-url.js");

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log("ok " + passed + " - " + name);
}

check("reads a Lanhu project link", function () {
  const parsed = lanhu.parseLink("https://lanhuapp.com/web/#/item/project/stage?tid=team-1&pid=proj-2&from=dashboard");
  assert.strictEqual(parsed.projectId, "proj-2");
  assert.strictEqual(parsed.teamId, "team-1");
  assert.throws(function () { lanhu.parseLink("https://example.com/#/item?pid=1"); }, /蓝湖/);
  assert.throws(function () { lanhu.parseLink("https://lanhuapp.com/web/#/item/project/stage"); }, /pid/);
});

check("converts a Sketch-style design with text, shape and image", function () {
  const image = "data:image/webp;base64,AAAA";
  const schema = {
    meta: { device: "iOS @2x" },
    artboard: {
      frame: { left: 0, top: 0, width: 750, height: 1624 },
      layers: [{
        name: "标题", type: "textLayer",
        frame: { left: 30, top: 80, width: 300, height: 74 },
        text: {
          value: "若风之声",
          style: {
            color: { value: "rgba(31, 33, 38, 1)" },
            font: { name: "PingFang SC", size: 28, fontWeight: 600, align: "left", lineHeight: { value: 37 } }
          }
        }
      }, {
        name: "卡片", type: "shapeLayer",
        frame: { left: 30, top: 200, width: 690, height: 160 },
        style: { fills: [{ type: "color", color: { value: "rgba(255, 255, 255, 1)" } }] },
        radius: 24
      }, {
        name: "封面", type: "bitmapLayer",
        frame: { left: 30, top: 400, width: 120, height: 160 },
        image: { imageUrl: "https://cdn.example.com/cover.png" }
      }]
    }
  };
  const design = lanhu.toDesign(
    { id: "proj-2", teamId: "team-1", name: "订阅项目" },
    [{ meta: { name: "订阅页", width: 375, height: 812 }, schema: schema, image: image }],
    { url: "https://lanhuapp.com/web/#/item/project/stage?pid=proj-2" }
  );
  assert.strictEqual(design.format, "lanhu");
  assert.strictEqual(design.artboards.length, 1);
  const board = design.artboards[0];
  assert.strictEqual(board.width, 375);
  assert.strictEqual(board.height, 812);
  assert.strictEqual(board.previewSrc, image);
  const text = board.layers.filter(function (layer) { return layer.kind === "text"; })[0];
  assert.strictEqual(text.text.content, "若风之声");
  assert.strictEqual(text.text.family, "PingFang SC");
  assert.strictEqual(text.text.size, 28);
  assert.strictEqual(text.x, 15);
  assert.strictEqual(text.y, 40);
  assert.strictEqual(text.text.color.hex, "#1F2126");
  const shape = board.layers.filter(function (layer) { return layer.name === "卡片"; })[0];
  assert.strictEqual(shape.fill.hex, "#FFFFFF");
  assert.strictEqual(shape.radius, 24);
  const cover = board.layers.filter(function (layer) { return layer.kind === "image"; })[0];
  assert.strictEqual(cover.src, "https://cdn.example.com/cover.png");
  assert.ok(design.lanhu && design.lanhu.projectId === "proj-2");
});

check("preserves Lanhu sector metadata on each design", function () {
  const design = lanhu.toDesign({ id: "p", name: "分组项目" }, [
    { meta: { name: "首页", sectorId: "sec-root", sectorName: "基础页面", sectorParentId: "", sectorOrder: 1 }, schema: null, image: "" },
    { meta: { name: "详情", sectorId: "sec-child", sectorName: "详情页", sectorParentId: "sec-root", sectorOrder: 2 }, schema: null, image: "" }
  ], {});
  assert.strictEqual(design.artboards[0].lanhuSectorId, "sec-root");
  assert.strictEqual(design.artboards[0].lanhuSectorName, "基础页面");
  assert.strictEqual(design.artboards[1].lanhuSectorId, "sec-child");
  assert.strictEqual(design.artboards[1].lanhuSectorParentId, "sec-root");
  assert.strictEqual(design.artboards[1].lanhuSectorOrder, 2);
});

check("converts a DDS-style design", function () {
  const schema = {
    children: [{
      type: "lanhutext",
      props: { style: { left: 10, top: 20, width: 120, height: 24, fontSize: 16, fontWeight: 500, color: "rgba(40, 120, 255, 1)", textAlign: "center" } },
      data: { value: "进入项目" }
    }, {
      type: "lanhuimage",
      props: { style: { left: 20, top: 60, width: 80, height: 80 } },
      data: { value: "https://cdn.example.com/icon.png" }
    }]
  };
  const design = lanhu.toDesign({ id: "p", name: "DDS 项目" }, [{ meta: { name: "首页", width: 375, height: 667 }, schema: schema, image: "" }], {});
  const layers = design.artboards[0].layers;
  const text = layers.filter(function (layer) { return layer.kind === "text"; })[0];
  assert.strictEqual(text.text.content, "进入项目");
  assert.strictEqual(text.text.size, 16);
  assert.strictEqual(text.text.color.hex, "#2878FF");
  const image = layers.filter(function (layer) { return layer.kind === "image"; })[0];
  assert.strictEqual(image.src, "https://cdn.example.com/icon.png");
});

check("converts the sketchPlugin flat info list", function () {
  const schema = {
    type: "sketchPlugin",
    ArtboardID: "ART",
    device: "iOS @1x",
    info: [
      { id: "ART", type: "artboard-group", ddsType: "artboard-group", name: "首页", width: 414, height: 896 },
      { id: "B1", parentID: "ART", type: "bitmap", left: 0, top: 0, width: 414, height: 896, ddsImage: { imageUrl: "https://cdn.example.com/bg.png" } },
      { id: "T1", parentID: "ART", type: "text", left: 16, top: 100, width: 120, height: 24, name: "标题文字",
        font: { size: 17, line: 24, font: "PingFangSC-Medium", content: "标题文字", align: "left", styles: [{ size: "17", color: { value: "rgba(51,51,51,1)" } }] } },
      { id: "S1", parentID: "ART", type: "rectangle", left: 10, top: 200, width: 100, height: 40,
        fills: [{ type: "color", color: { value: "#FFFFFF" } }], radius: 8 }
    ]
  };
  const design = lanhu.toDesign({ id: "p", name: "心愿单项目" }, [{ meta: { name: "心愿单 3", width: 207, height: 448 }, schema: schema, image: "data:image/webp;base64,AAAA", imageWidth: 828, imageHeight: 1792 }], {});
  const board = design.artboards[0];
  assert.strictEqual(board.width, 414);
  assert.strictEqual(board.height, 896);
  assert.strictEqual(board.previewWidth, 828);
  assert.strictEqual(board.previewHeight, 1792);
  const text = board.layers.filter(function (layer) { return layer.kind === "text"; })[0];
  assert.strictEqual(text.text.content, "标题文字");
  assert.strictEqual(text.text.family, "PingFang SC");
  assert.strictEqual(text.text.weight, 500);
  assert.strictEqual(text.text.size, 17);
  assert.strictEqual(text.text.color.hex, "#333333");
  const image = board.layers.filter(function (layer) { return layer.kind === "image"; })[0];
  assert.strictEqual(image.src, "https://cdn.example.com/bg.png");
  const shape = board.layers.filter(function (layer) { return layer.kind === "shape"; })[0];
  assert.strictEqual(shape.fill.hex, "#FFFFFF");
  assert.strictEqual(shape.radius, 8);
});

check("color and fill helpers handle rgba values", function () {
  const color = lanhu.__test.colorOf("rgba(18, 52, 86, 0.5)");
  assert.strictEqual(color.hex, "#123456");
  assert.strictEqual(color.alpha, 0.5);
  const fill = lanhu.__test.fillOf({ style: { fills: [{ type: "color", color: { value: "#FF0000" } }] } });
  assert.strictEqual(fill.fill.hex, "#FF0000");
});

check("drops symbol stand-ins and slice exports in the flat info list", function () {
  const schema = {
    type: "sketchPlugin",
    ArtboardID: "ART",
    device: "iOS @2x",
    info: [
      { id: "ART", type: "artboard-group", ddsType: "artboard-group", name: "首页", width: 414, height: 896 },
      { id: "WRAP", parentID: "ART", type: "layer-group", left: 0, top: 0, width: 414, height: 88, name: "编组" },
      { id: "NAV", parentID: "WRAP", type: "layer-group", left: 0, top: 0, width: 414, height: 88, name: "导航" },
      { id: "BG", parentID: "NAV", type: "shape", ddsType: "rectangle", name: "矩形",
        left: 0, top: 0, width: 414, height: 44,
        ddsImage: { imageUrl: "https://cdn.example.com/nav.png" },
        fills: [{ type: "color", color: { value: "#FFFFFF" } }] },
      { id: "T", parentID: "NAV", type: "text", left: 180, top: 10, width: 60, height: 20, name: "标题",
        font: { size: 16, line: 20, font: "PingFangSC-Regular", content: "首页", textAlignment: 2 } },
      { id: "SYM", parentID: "ART", type: "symbol", left: 0, top: 0, width: 414, height: 88, name: "导航" },
      { id: "ICON", parentID: "ART", type: "layer-group", left: 20, top: 60, width: 24, height: 24, name: "返回",
        ddsImage: { imageUrl: "https://cdn.example.com/back.png" } },
      { id: "ICONKID", parentID: "ICON", type: "shape", left: 20, top: 60, width: 24, height: 24, name: "路径" },
      { id: "SLICE", parentID: "ART", type: "slice", left: 20, top: 60, width: 24, height: 24, name: "返回" }
    ]
  };
  const design = lanhu.toDesign({ id: "p", name: "P" }, [{ meta: { name: "B", width: 414, height: 896 }, schema: schema, image: "" }], {});
  const layers = design.artboards[0].layers;
  assert.strictEqual(layers.filter(function (layer) { return layer.name === "导航"; }).length, 1);
  assert.strictEqual(layers.filter(function (layer) { return layer.kind === "text"; })[0].text.content, "首页");
  assert.strictEqual(layers.filter(function (layer) { return layer.kind === "text"; })[0].text.align, "center");
  /* The icon group keeps its rasterized picture and drops the vector child;
     the slice is an export frame, not artwork. */
  const icon = layers.filter(function (layer) { return layer.name === "返回"; });
  assert.strictEqual(icon.length, 1);
  assert.strictEqual(icon[0].kind, "image");
  assert.strictEqual(icon[0].src, "https://cdn.example.com/back.png");
  /* The nav shape keeps its fill for colour specs and its picture for the
     board fallback. */
  const nav = layers.filter(function (layer) { return layer.name === "矩形"; })[0];
  assert.strictEqual(nav.fill.hex, "#FFFFFF");
  assert.strictEqual(nav.src, "https://cdn.example.com/nav.png");
  assert.ok(layers.every(function (layer) { return Number(layer.depth) >= 1; }));
});

console.log("\n" + passed + " checks passed");
