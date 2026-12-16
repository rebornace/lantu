/* Pure version diff: added/removed boards, text and image changes, layer count. */
const diff = require("../src/design-diff.js");

const oldDesign = {
  id: "d",
  name: "旧",
  artboards: [
    {
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [
        { name: "标题", kind: "text", x: 24, y: 30, w: 200, h: 30, text: { content: "旧标题" } },
        { name: "图片", kind: "image", x: 24, y: 100, w: 200, h: 100, src: "data:image/png;base64,AAA" },
        { name: "主按钮", kind: "shape", x: 24, y: 220, w: 80, h: 32, fill: { hex: "#2878FF", alpha: 1 } }
      ]
    },
    { name: "详情", width: 375, height: 667, layers: [] }
  ]
};
const newDesign = {
  id: "d",
  name: "新",
  artboards: [
    {
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [
        { name: "标题", kind: "text", x: 24, y: 30, w: 200, h: 30, text: { content: "新标题" } },
        { name: "图片", kind: "image", x: 24, y: 100, w: 200, h: 100, src: "data:image/png;base64,BBB" },
        { name: "主按钮", kind: "shape", x: 24, y: 220, w: 80, h: 32, fill: { hex: "#FF6A00", alpha: 1 } },
        { name: "按钮", kind: "shape", x: 24, y: 280, w: 80, h: 32 }
      ]
    },
    { name: "新增", width: 375, height: 812, layers: [] }
  ]
};

const result = diff.compareDesigns(oldDesign, newDesign);
const reordered = diff.compareDesigns(oldDesign, oldDesign);
const boards = {};
result.boards.forEach((board) => { boards[board.name] = board; });
const moved = diff.compareDesigns(
  { artboards: [{ name: "A", width: 10, height: 10, layers: [] }, { name: "B", width: 10, height: 10, layers: [] }] },
  { artboards: [{ name: "B", width: 10, height: 10, layers: [] }, { name: "A", width: 10, height: 10, layers: [] }] }
);

const checks = [
  [result.boards.length === 3, "board union"],
  [result.totals.added === 1 && boards["新增"] && boards["新增"].status === "added", "added board"],
  [result.totals.removed === 1 && boards["详情"] && boards["详情"].status === "removed", "removed board"],
  [result.totals.changed === 1 && boards["首页"].status === "changed", "changed board"],
  [boards["首页"].textChanges[0].oldText === "旧标题" && boards["首页"].textChanges[0].newText === "新标题", "text change"],
  [result.totals.layersChanged === 3 && boards["首页"].layers.changes.some((change) => change.name === "主按钮" && change.fields.indexOf("颜色") > -1), "colour change"],
  [result.totals.imageChanges === 1 && boards["首页"].imageChanges[0].status === "changed", "image change"],
  [result.totals.layersAdded === 1, "added layer"],
  [result.same === false, "different"],
  [reordered.same === true, "same design"],
  [moved.same === true && moved.totals.changed === 0, "reordered boards match by name"]
];

console.log(JSON.stringify({
  totals: result.totals,
  boards: result.boards.map((board) => ({ index: board.index, status: board.status, text: board.textChanges.length, image: board.imageChanges.length })),
  checks: checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1])
}, null, 2));
process.exitCode = checks.every((item) => item[0]) ? 0 : 1;
