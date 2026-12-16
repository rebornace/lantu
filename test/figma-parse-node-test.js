/* Full parse of a Figma file link against a mocked REST API, in plain Node.
   Covers the page/section/layer node-id cases and the full-board picture
   fallback for figures Figma could not render. */
const assert = require("assert");
const figurl = require("../src/figma-url.js");

const KEY = "ParseFigKey123";
const white = { r: 1, g: 1, b: 1, a: 1 };
const ink = { r: 0.12, g: 0.13, b: 0.15, a: 1 };

function frame(id, name, x, withVector) {
  const children = [{
    id: id + "1", type: "RECTANGLE", name: "底栏",
    absoluteBoundingBox: { x, y: 0, width: 375, height: 60 },
    fills: [{ type: "SOLID", color: white }]
  }, {
    id: id + "2", type: "TEXT", name: "标题",
    absoluteBoundingBox: { x: x + 24, y: 100, width: 200, height: 40 },
    characters: name, fills: [{ type: "SOLID", color: ink }],
    style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 28, lineHeightPx: 40 }
  }];
  if (withVector) {
    children.push({
      id: id + "4", type: "VECTOR", name: "图标",
      absoluteBoundingBox: { x: x + 24, y: 180, width: 24, height: 24 }, fills: []
    });
  }
  return {
    id, type: "FRAME", name, absoluteBoundingBox: { x, y: 0, width: 375, height: 812 },
    fills: [{ type: "SOLID", color: white }], children
  };
}

const login = frame("1:1", "登录页", 0, true);
const feed = frame("1:2", "首页", 480, false);
const section = {
  id: "5:5", type: "SECTION", name: "整组", absoluteBoundingBox: { x: -10, y: -10, width: 900, height: 840 },
  children: [login, feed]
};
const fileMeta = {
  name: "解析测试",
  document: { id: "0:0", type: "DOCUMENT", children: [{
    id: "0:1", type: "CANVAS", name: "页面 1",
    children: [login, feed].map((f) => ({ id: f.id, type: "FRAME", name: f.name, absoluteBoundingBox: f.absoluteBoundingBox }))
  }] }
};
const boardPicture = "data:image/png;base64,BOARDPNG";
const calls = [];

async function mockFetch(url) {
  const u = String(url);
  calls.push(u);
  const respond = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  if (u.indexOf("/files/" + KEY + "?depth=2") > -1) return respond(fileMeta);
  if (u.indexOf("/nodes") > -1) {
    const ids = decodeURIComponent((u.match(/ids=([^&]+)/) || [])[1] || "").split(",");
    const nodes = {};
    ids.forEach((id) => {
      if (id === "1:1") nodes[id] = { document: login };
      else if (id === "1:2") nodes[id] = { document: feed };
      else if (id === "5:5") nodes[id] = { document: section };
      else if (id === "1:12") nodes[id] = { document: login.children[1] };
      else if (id === "0:1") nodes[id] = { document: fileMeta.document.children[0] };
      else if (id === "0:77") nodes[id] = { document: login };
    });
    return respond({ nodes });
  }
  if (u.indexOf("/files/" + KEY + "/images") > -1) return respond({ meta: { images: {} } });
  if (u.indexOf("/images/" + KEY) > -1) {
    const ids = decodeURIComponent((u.match(/ids=([^&]+)/) || [])[1] || "").split(",");
    const images = {};
    if (ids.indexOf("1:1") > -1) images["1:1"] = boardPicture;
    return respond({ images });
  }
  return respond({ error: true });
}

(async () => {
  global.fetch = mockFetch;

  const pageLink = "https://www.figma.com/design/" + KEY + "/Demo?node-id=0-1";
  const pageDesign = await figurl.parse(pageLink, "figd_test");
  assert.strictEqual(pageDesign.artboards.length, 2, "page link imports both boards");
  assert.deepStrictEqual(pageDesign.artboards.map((b) => b.name), ["登录页", "首页"]);
  assert.ok(!calls.some((u) => u.indexOf("ids=0%3A1") > -1), "does not ask Figma for the page node");
  assert.behavior = true;

  assert.ok(pageDesign.artboards[0].previewSrc, "board with a render uses its picture");
  assert.ok(!pageDesign.artboards[1].previewSrc, "a board without a render keeps native layers");
  assert.strictEqual(pageDesign.artboards[0].layers[0].opacity, 0, "background layer yields to the picture");
  assert.ok(calls.some((u) => u.indexOf("/images/" + KEY) > -1), "board picture requested");
  console.log("ok 1 - page link imports every board and completes a broken one");

  const sectionDesign = await figurl.parse("https://www.figma.com/design/" + KEY + "/Demo?node-id=5-5", "figd_test");
  assert.deepStrictEqual(sectionDesign.artboards.map((b) => b.name), ["登录页", "首页"]);
  console.log("ok 2 - selected section imports the boards inside it");

  calls.length = 0;
  const bareDesign = await figurl.parse("https://www.figma.com/design/" + KEY + "/Demo?node-id=1-12", "figd_test");
  assert.strictEqual(bareDesign.artboards.length, 2, "a selected layer still shows the file's boards");
  console.log("ok 3 - selected layer falls back to the file's boards");

  const fileDesign = await figurl.parse("https://www.figma.com/design/" + KEY + "/Demo?node-id=0-1", "figd_test");
  assert.strictEqual(fileDesign.figma.nodeId, "", "page links dedupe like whole-file links");
  console.log("ok 4 - page links replace whole-file imports instead of duplicating");

  const zeroBoard = await figurl.parse("https://www.figma.com/design/" + KEY + "/Demo?node-id=0-77", "figd_test");
  assert.strictEqual(zeroBoard.artboards.length, 1, "a board id starting with 0 is not mistaken for a page");
  assert.strictEqual(zeroBoard.figma.nodeId, "0:77", "the board link keeps its own node id");
  console.log("ok 5 - board ids that start with 0 stay one board");

  assert.ok(pageDesign.warnings.indexOf("2 张画板") > -1);
  console.log("ok 6 - warnings describe the imported boards");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
