/* Deterministic delivery cleanup: naming, duplicate slice names and text
   metadata derived from the same design. Pure service test (no browser). */
const assert = require("assert");
const { load } = require("../server/launch");

const fix = load("services/delivery-fix");
const check = load("services/delivery-check");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const design = {
  id: "fix-design",
  name: "整理测试稿",
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    background: "#FFFFFF",
    layers: [
      {
        name: "副标题", kind: "text", x: 24, y: 80, w: 220, h: 24,
        text: { content: "副标题文案", size: 16, weight: "500", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } }
      },
      { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, text: { content: "限时活动", size: 22 } },
      { name: "矩形 2", kind: "shape", x: 24, y: 150, w: 120, h: 40, fill: { hex: "#2878FF", alpha: 1 } },
      { name: "头像", kind: "image", x: 24, y: 220, w: 48, h: 48, src: PNG },
      { name: "头像", kind: "image", x: 90, y: 220, w: 48, h: 48, src: PNG },
      { name: "图标", kind: "image", x: 160, y: 220, w: 24, h: 24 },
      { name: "零尺寸", kind: "shape", x: 0, y: 0, w: 0, h: 0, fill: { hex: "#EEEEEE", alpha: 1 } }
    ]
  }]
};

const before = check.checkDelivery(design);
const proposal = fix.proposeDeliveryFixes(design);
const layers = proposal.design.artboards[0].layers;
const originalLayers = design.artboards[0].layers;
const after = check.checkDelivery(proposal.design);
const second = fix.proposeDeliveryFixes(proposal.design);

const markedDesign = {
  artboards: [{
    name: "标记板",
    width: 375,
    height: 812,
    layers: [
      { name: "卡片一", kind: "shape", x: 10, y: 10, w: 100, h: 50, fill: { hex: "#FFFFFF", alpha: 1 }, slice: { enabled: true, name: "主图", scales: [3] } },
      { name: "卡片二", kind: "shape", x: 10, y: 80, w: 100, h: 50, fill: { hex: "#FFFFFF", alpha: 1 }, slice: { enabled: true, name: "主图", scales: [3] } }
    ]
  }]
};
const markedBefore = check.checkDelivery(markedDesign);
const markedProposal = fix.proposeDeliveryFixes(markedDesign);
const markedAfter = check.checkDelivery(markedProposal.design);

const title = layers.filter((layer) => layer.name === "标题")[0];
const results = {
  counts: proposal.counts,
  changes: proposal.changes.map((change) => change.category + ":" + change.field + " " + change.oldValue + "→" + change.newValue),
  before: before.totals,
  after: after.totals,
  secondChanges: second.changes.length,
  original: {
    generic: originalLayers.filter((layer) => layer.name === "矩形 2").length,
    duplicates: originalLayers.filter((layer) => layer.name === "头像").length
  },
  patched: {
    names: layers.map((layer) => layer.name),
    titleText: title && title.text
  },
  marked: {
    before: markedBefore.totals,
    after: markedAfter.totals,
    proposal: markedProposal.counts,
    names: markedProposal.design.artboards[0].layers.map((layer) => layer.slice && layer.slice.name)
  }
};

const checks = [
  [proposal.changes.length >= 6, "lists every fixable change"],
  [proposal.counts.name === 1, "one name fixed"],
  [proposal.counts.slice === 1, "one duplicate slice renamed"],
  [proposal.counts.font === 3, "family/weight/lineHeight filled"],
  [proposal.counts.color === 1, "text colour filled"],
  [results.original.generic === 1 && results.original.duplicates === 2, "original untouched"],
  [results.patched.names.indexOf("矩形 120×40") > -1, "generic shape named"],
  [results.patched.names.filter((name) => name.indexOf("头像") === 0).length === 2, "slice names unique"],
  [results.patched.names.indexOf("头像 2") > -1, "duplicate suffix"],
  [title && title.text.family === "PingFang SC" && title.text.weight === "500" && title.text.lineHeight > title.text.size, "text style derived"],
  [title && title.text.color && title.text.color.hex === "#1F2126", "text colour derived"],
  [before.totals.warnings > 0 && after.totals.warnings === 0, "warnings cleared"],
  [before.totals.errors === 2 && after.totals.errors === 2, "unfixable errors remain"],
  [markedProposal.counts.slice === 1 && markedProposal.design.artboards[0].layers[1].slice.name === "主图 2", "duplicate marked slices renamed"],
  [markedBefore.totals.slice > 0 && markedAfter.totals.slice === 0, "marked slice warning cleared"],
  [second.changes.length === 0, "idempotent"]
];

try {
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
