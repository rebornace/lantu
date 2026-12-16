/* Unit checks for the Figma-link converter (no network, no browser). */
const assert = require("assert");
const figurl = require("../src/figma-url.js");

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log("ok " + passed + " - " + name);
}

function solid(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: alpha == null ? 1 : alpha };
}

check("reads design, file and proto links", function () {
  const a = figurl.parseLink("https://www.figma.com/design/abcdEFGH1234/My-File?node-id=12-345&t=xyz");
  assert.strictEqual(a.key, "abcdEFGH1234");
  assert.strictEqual(a.nodeId, "12:345");
  const b = figurl.parseLink("https://figma.com/file/abcdEFGH1234/My-File");
  assert.strictEqual(b.nodeId, "");
  assert.strictEqual(b.key, "abcdEFGH1234");
  const c = figurl.parseLink("www.figma.com/design/abcdEFGH1234/My-File");
  assert.strictEqual(c.key, "abcdEFGH1234");
});

check("rejects other sites and incomplete links", function () {
  assert.throws(function () { figurl.parseLink("https://lanhuapp.com/design/abcdEFGH1234"); }, /Figma/);
  assert.throws(function () { figurl.parseLink("https://www.figma.com/community/file/1234"); }, /文件标识|具体文件/);
  assert.throws(function () { figurl.parseLink("not a link"); }, /完整的链接/);
  assert.throws(function () { figurl.parseLink("https://www.figma.com/files/project/123456/Team"); }, /项目／团队地址/);
});

check("reads a branch link from its path", function () {
  const link = figurl.parseLink("https://www.figma.com/design/abcdEFGH1234/branch/BranchKey99/My-File?node-id=12-345");
  assert.strictEqual(link.key, "abcdEFGH1234");
  assert.strictEqual(link.branch, "BranchKey99");
  assert.strictEqual(link.nodeId, "12:345");
});

check("recognises page links and finds boards inside sections/groups", function () {
  const pageLink = figurl.parseLink("https://www.figma.com/design/abcdEFGH1234/My-File?node-id=0-1");
  assert.strictEqual(pageLink.nodeId, "0:1");
  assert.strictEqual(pageLink.nodeIdPage, true);
  const frameLink = figurl.parseLink("https://www.figma.com/design/abcdEFGH1234/My-File?node-id=12-345");
  assert.strictEqual(frameLink.nodeIdPage, false);

  const fileMeta = { document: { children: [{
    id: "0:1", type: "CANVAS", name: "页面 1", children: [{
      id: "1:1", type: "FRAME", name: "登录页"
    }, {
      id: "1:9", type: "SECTION", name: "模块", children: [{
        id: "1:2", type: "FRAME", name: "首页"
      }, {
        id: "1:8", type: "GROUP", name: "组", children: [{
          id: "1:3", type: "FRAME", name: "详情"
        }]
      }]
    }]
  }, {
    id: "0:2", type: "CANVAS", name: "页面 2", children: [{
      id: "1:4", type: "COMPONENT", name: "按钮"
    }]
  }] } };
  const all = figurl.__test.collectBoardNodes(fileMeta, "");
  assert.deepStrictEqual(all.map(function (b) { return b.node.id; }), ["1:1", "1:2", "1:3", "1:4"]);
  const firstPage = figurl.__test.collectBoardNodes(fileMeta, "0:1");
  assert.deepStrictEqual(firstPage.map(function (b) { return b.node.id; }), ["1:1", "1:2", "1:3"]);
  assert.strictEqual(figurl.__test.pageOfNode(fileMeta, "0:2").name, "页面 2");
  assert.strictEqual(figurl.__test.pageOfNode(fileMeta, "9:9"), null);
});

check("converts boxes, fills, text and gradients", function () {
  const frame = {
    id: "1:1", type: "FRAME", name: "首页", absoluteBoundingBox: { x: 100, y: 50, width: 375, height: 812 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }], clipsContent: true,
    children: [{
      id: "1:2", type: "RECTANGLE", name: "顶部栏", absoluteBoundingBox: { x: 100, y: 50, width: 375, height: 80 },
      fills: [{ type: "SOLID", color: solid("#2878FF") }]
    }, {
      id: "1:3", type: "TEXT", name: "标题", absoluteBoundingBox: { x: 124, y: 76, width: 200, height: 28 },
      characters: "欢迎使用", fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
      style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 20, lineHeightPx: 28, letterSpacing: 0.5, textAlignHorizontal: "CENTER" }
    }, {
      id: "1:4", type: "FRAME", name: "卡片", absoluteBoundingBox: { x: 116, y: 160, width: 343, height: 120 },
      fills: [{ type: "GRADIENT_LINEAR", stops: [{ position: 0, color: solid("#FFFFFF") }, { position: 1, color: solid("#2878FF") }],
        gradientHandlePositions: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }] }],
      rectangleCornerRadii: [12, 12, 0, 0],
      effects: [{ type: "DROP_SHADOW", color: solid("#000000", 0.12), offset: { x: 0, y: 4 }, radius: 8, spread: 0 }],
      strokes: [{ type: "SOLID", color: solid("#E4E7EC") }], strokeWeight: 1,
      children: []
    }]
  };
  const design = figurl.toDesign({ name: "Demo" }, [{ node: frame, page: "页面 1" }], { name: "Demo" });
  assert.strictEqual(design.format, "figma");
  assert.strictEqual(design.artboards.length, 1);
  const board = design.artboards[0];
  assert.strictEqual(board.width, 375);
  assert.strictEqual(board.height, 812);
  assert.strictEqual(board.page, "页面 1");

  const bg = board.layers[0];
  assert.strictEqual(bg.x, 0);
  assert.strictEqual(bg.name, "首页 背景");
  assert.strictEqual(board.layers[1].name, "顶部栏");
  assert.strictEqual(board.layers[1].x, 0);
  assert.strictEqual(board.layers[1].y, 0);
  assert.strictEqual(board.layers[1].fill.hex, "#2878FF");
  assert.strictEqual(board.layers[1].w, 375);

  const text = board.layers[2];
  assert.strictEqual(text.kind, "text");
  assert.strictEqual(text.x, 24);
  assert.strictEqual(text.y, 26);
  assert.strictEqual(text.text.content, "欢迎使用");
  assert.strictEqual(text.text.size, 20);
  assert.strictEqual(text.text.weight, 600);
  assert.strictEqual(text.text.lineHeight, 28);
  assert.strictEqual(text.text.align, "center");
  assert.strictEqual(text.text.color.hex, "#FFFFFF");

  const card = board.layers[3];
  assert.strictEqual(card.kind, "group");
  assert.strictEqual(card.radius, "12px 12px 0px 0px");
  assert.strictEqual(card.y, 110);
  assert.match(card.gradient, /^linear-gradient\(/);
  assert.match(card.shadow, /rgba\(0,0,0,0\.12\)/);
  assert.strictEqual(card.border.width, 1);
  assert.strictEqual(card.parent, 0);
  assert.ok(card.clipContent === false, "empty frame without clipsContent stays open");

  const textImages = new Map([["1:3", "data:image/png;base64,AAAA"]]);
  const withText = figurl.toDesign({ name: "Demo" }, [{ node: frame, page: "页面 1" }], { name: "Demo", textImages: textImages });
  assert.strictEqual(withText.artboards[0].layers[2].textSrc, "data:image/png;base64,AAAA");
});

check("maps image fills and raster artwork", function () {
  const frame = {
    id: "2:1", type: "FRAME", name: "图片页", absoluteBoundingBox: { x: 0, y: 0, width: 320, height: 480 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
    children: [{
      id: "2:2", type: "RECTANGLE", name: "照片", absoluteBoundingBox: { x: 16, y: 16, width: 288, height: 180 },
      fills: [{ type: "IMAGE", imageRef: "ref-1", scaleMode: "FILL", imageTransform: [[1, 0, 0], [0, 1, 0]] }]
    }, {
      id: "2:3", type: "VECTOR", name: "搜索图标", absoluteBoundingBox: { x: 40, y: 220, width: 24, height: 24 }, fills: []
    }]
  };
  const images = new Map([["ref-1", "data:image/png;base64,AAA"]]);
  const raster = new Map([["2:3", "data:image/png;base64,BBB"]]);
  const design = figurl.toDesign({}, [{ node: frame, page: "" }], { images: images, raster: raster });
  const photo = design.artboards[0].layers[1];
  assert.strictEqual(photo.kind, "image");
  assert.strictEqual(photo.src, "data:image/png;base64,AAA");
  assert.deepStrictEqual(photo.img, { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 });
  const icon = design.artboards[0].layers[2];
  assert.strictEqual(icon.kind, "vector");
  assert.strictEqual(icon.src, "data:image/png;base64,BBB");
  assert.strictEqual(icon.w, 24);
});

check("multiplies parent opacity into children", function () {
  const frame = {
    id: "3:1", type: "FRAME", name: "透明页", absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
    children: [{
      id: "3:2", type: "GROUP", name: "半透明组", opacity: 0.5, absoluteBoundingBox: { x: 10, y: 10, width: 80, height: 80 },
      children: [{
        id: "3:3", type: "RECTANGLE", name: "方块", opacity: 0.5, absoluteBoundingBox: { x: 10, y: 10, width: 80, height: 80 },
        fills: [{ type: "SOLID", color: solid("#2878FF") }]
      }]
    }]
  };
  const design = figurl.toDesign({}, [{ node: frame, page: "" }], {});
  const group = design.artboards[0].layers[1];
  const rect = design.artboards[0].layers[2];
  assert.strictEqual(group.opacity, 0.5);
  assert.strictEqual(rect.opacity, 0.25);
});

check("masks become clip layers before the masked siblings", function () {
  const frame = {
    id: "4:1", type: "FRAME", name: "头像卡", absoluteBoundingBox: { x: 0, y: 0, width: 200, height: 200 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
    children: [{
      id: "4:2", type: "ELLIPSE", name: "圆形蒙版", isMask: true,
      absoluteBoundingBox: { x: 20, y: 20, width: 80, height: 80 },
      fills: [{ type: "SOLID", color: solid("#000000") }]
    }, {
      id: "4:3", type: "RECTANGLE", name: "头像照片", absoluteBoundingBox: { x: 10, y: 10, width: 100, height: 100 },
      fills: [{ type: "IMAGE", imageRef: "ref-mask", scaleMode: "FILL" }]
    }, {
      id: "4:4", type: "TEXT", name: "姓名", absoluteBoundingBox: { x: 120, y: 40, width: 60, height: 20 },
      characters: "张三", fills: [{ type: "SOLID", color: solid("#1F2126") }],
      style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 14, lineHeightPx: 20 }
    }]
  };
  const mask = "data:image/png;base64,MASK";
  const design = figurl.toDesign({}, [{ node: frame, page: "" }], {
    raster: new Map([["4:2", mask]]),
    images: new Map([["ref-mask", "data:image/png;base64,PHOTO"]])
  });
  const layers = design.artboards[0].layers;
  const clip = layers[1];
  assert.strictEqual(clip.kind, "clip");
  assert.strictEqual(clip.depth, 1.5);
  assert.strictEqual(clip.maskSrc, mask);
  assert.strictEqual(clip.clipBox.radius, "50%");
  const photo = layers[3];
  assert.strictEqual(photo.name, "头像照片");
  assert.strictEqual(photo.depth, 2);
});

check("text keeps underscores, case and decoration", function () {
  const t = figurl.__test.textLayer({
    characters: "Read more", fills: [{ type: "SOLID", color: solid("#1F2126") }],
    textAutoResize: "WIDTH_AND_HEIGHT",
    style: { fontFamily: "Inter", fontWeight: 700, fontSize: 14, lineHeightPx: 20, textCase: "UPPER", textDecoration: "UNDERLINE", fontStyle: "italic" }
  }, {});
  assert.strictEqual(t.textCase, "uppercase");
  assert.strictEqual(t.decoration, "underline");
  assert.strictEqual(t.italic, true);
  assert.strictEqual(t.nowrap, true);
  assert.strictEqual(t.weight, 700);
});

check("radius and gradient helpers survive edge values", function () {
  assert.strictEqual(figurl.__test.radiusOf({ type: "ELLIPSE" }), "50%");
  assert.strictEqual(figurl.__test.radiusOf({ cornerRadius: 8 }), 8);
  const g = figurl.__test.gradientCss([{
    type: "GRADIENT_LINEAR",
    stops: [{ position: 0, color: solid("#FFFFFF") }, { position: 1, color: solid("#000000", 0.5) }],
    gradientHandlePositions: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }]
  }], 100, 100);
  assert.strictEqual(g, "linear-gradient(180deg, #FFFFFF 0%, rgba(0,0,0,0.5) 100%)");
});

check("a board picture becomes previewSrc and clears incomplete", function () {
  const frame = {
    id: "5:1", type: "FRAME", name: "整板原图",
    absoluteBoundingBox: { x: 0, y: 0, width: 120, height: 80 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
    children: [{
      id: "5:2", type: "VECTOR", name: "图标",
      absoluteBoundingBox: { x: 10, y: 10, width: 8, height: 8 }, fills: []
    }]
  };
  const picture = "data:image/webp;base64,AAAA";
  const withPicture = figurl.toDesign({}, [{ node: frame, page: "页面 1" }], {
    previews: new Map([["5:1", picture]])
  });
  const board = withPicture.artboards[0];
  assert.strictEqual(board.previewSrc, picture);
  assert.strictEqual(board.previewWidth, 120);
  assert.strictEqual(board.previewHeight, 80);
  assert.strictEqual(board.incomplete, false);

  const plain = figurl.toDesign({}, [{ node: frame, page: "页面 1" }], {});
  assert.strictEqual(plain.artboards[0].previewSrc, "");
  assert.strictEqual(plain.artboards[0].previewWidth, 0);
  assert.strictEqual(plain.artboards[0].incomplete, true);
});

check("boolean icons are rebuilt as SVG when Figma cannot render them", function () {
  const frame = {
    id: "6:1", type: "FRAME", name: "导航",
    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
    fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
    children: [{
      id: "6:2", type: "BOOLEAN_OPERATION", name: "加号", booleanOperation: "UNION",
      absoluteBoundingBox: { x: 40, y: 80, width: 19, height: 19 },
      relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 19, y: 19 },
      fills: [{ type: "SOLID", color: solid("#FFFFFF") }], fillGeometry: [],
      children: [{
        id: "6:3", type: "VECTOR", name: "横",
        relativeTransform: [[1, 0, 0], [0, 1, 8.5]], size: { x: 19, y: 2 },
        fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
        fillGeometry: [{ windingRule: "EVENODD", path: "M0 0L19 0L19 2L0 2Z" }]
      }, {
        id: "6:4", type: "VECTOR", name: "竖",
        relativeTransform: [[0, -1, 10.5], [1, 0, 0]], size: { x: 2, y: 19 },
        fills: [{ type: "SOLID", color: solid("#FFFFFF") }],
        fillGeometry: [{ windingRule: "EVENODD", path: "M0 0L19 0L19 2L0 2Z" }]
      }]
    }]
  };
  const design = figurl.toDesign({}, [{ node: frame, page: "" }], {});
  const icon = design.artboards[0].layers.filter(function (layer) { return layer.name === "加号"; })[0];
  assert.ok(icon && icon.svg.indexOf("<path") > -1, "the boolean becomes inline SVG");
  assert.ok(icon.svg.indexOf("matrix(0 1 -1 0 10.5 0)") > -1, "the rotated bar keeps its transform");
  assert.strictEqual(icon.overlay, true);
  assert.strictEqual(design.artboards[0].incomplete, false, "an SVG fallback counts as complete");
});

check("exposes on-demand high-resolution board rendering", function () {
  assert.strictEqual(typeof figurl.renderBoardImage, "function");
  assert.strictEqual(typeof figurl.renderBoardSvg, "function");
});

console.log("\n" + passed + " checks passed");
