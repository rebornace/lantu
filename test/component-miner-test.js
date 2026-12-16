/* Component candidate miner on parsed payloads. No uploaded file is read:
   the synthetic payloads mirror designs.payload and exercise repeated groups,
   variants, backgrounds and single unnamed groups. */
const { ensureBuild } = require("../server/launch");
ensureBuild();
const { mineComponentCandidates } = require("../server/build/services/component-miner");

function layer(name, kind, x, y, w, h, parent, extra) {
  return Object.assign({
    name, kind, x, y, w, h, parent, depth: parent == null ? 1 : 2,
    fill: null, text: null
  }, extra || {});
}

function button(name, x, y, fill) {
  return [
    layer(name, "group", x, y, 160, 44, null),
    layer("背景", "shape", x, y, 160, 44, 0, { fill: { hex: fill, alpha: 1 }, radius: 8 }),
    layer("文字", "text", x + 16, y + 12, 48, 20, 0, {
      text: { content: "按钮", size: 14, weight: "500", family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } }
    })
  ];
}

function board(name) {
  const layers = [];
  const add = (items) => {
    const base = layers.length;
    items.forEach((item, index) => {
      const copy = Object.assign({}, item);
      if (copy.parent == null) copy.parent = null;
      else copy.parent = base + copy.parent;
      layers.push(copy);
    });
  };
  add(button("Button/Primary", 20, 100, "#2878FF"));
  add(button("Button/Secondary", 20, 160, "#FFFFFF"));
  add([
    layer("Card", "group", 20, 240, 320, 120, null),
    layer("背景", "shape", 20, 240, 320, 120, 0, { fill: { hex: "#F5F7FB", alpha: 1 }, radius: 12 }),
    layer("标题", "text", 36, 260, 160, 24, 0, {
      text: { content: "卡片标题", size: 16, weight: "600", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } }
    })
  ]);
  add([
    layer("Background", "group", 0, 0, 375, 812, null),
    layer("底图", "shape", 0, 0, 375, 812, 0, { fill: { hex: "#FFFFFF", alpha: 1 } })
  ]);
  add([
    layer("Icon/Search", "group", 20, 380, 24, 24, null),
    layer("搜索图标", "vector", 20, 380, 24, 24, 0, { vectorColors: ["#2878FF"] })
  ]);
  add([
    layer("Unnamed", "group", 20, 420, 100, 44, null),
    layer("形状", "shape", 20, 420, 100, 44, 0, { fill: { hex: "#EEEEEE", alpha: 1 } }),
    layer("文字", "text", 36, 432, 60, 20, 0, {
      text: { content: "未命名", size: 14, weight: "400", family: "PingFang SC", lineHeight: 20, color: { hex: "#333333", alpha: 1 } }
    })
  ]);
  add([
    layer("源列表备份", "group", 20, 480, 160, 40, null),
    layer("背景", "shape", 20, 480, 160, 40, 0, { fill: { hex: "#FFFFFF", alpha: 1 }, radius: 6 }),
    layer("文字", "text", 32, 492, 80, 18, 0, {
      text: { content: "源列表", size: 12, weight: "400", family: "PingFang SC", lineHeight: 18, color: { hex: "#333333", alpha: 1 } }
    })
  ]);
  return { name, width: 375, height: 812, layers };
}

function design(projectId, projectName, designId, designName) {
  return {
    projectId,
    projectName,
    designId,
    designName,
    body: {
      id: designId,
      name: designName,
      format: "sketch",
      parserVersion: 7,
      artboards: [board("首页"), board("详情")]
    }
  };
}

const designs = [
  design("proj-a", "项目甲", "design-a", "设计甲"),
  design("proj-b", "项目乙", "design-b", "设计乙")
];
const crypto = require("crypto");
const { boardSignatures, signatureHash } = require("../server/launch").load("services/component-signature");
const sha1 = (value) => crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);

function appendGroup(target, boardIndex, items) {
  const layers = target.body.artboards[boardIndex].layers;
  const base = layers.length;
  items.forEach((item) => {
    const copy = Object.assign({}, item);
    copy.parent = copy.parent == null ? null : base + copy.parent;
    layers.push(copy);
  });
}

appendGroup(designs[0], 0, [
  layer("Banner/Unique", "group", 20, 700, 330, 80, null),
  layer("背景", "shape", 20, 700, 330, 80, 0, { fill: { hex: "#FFF1BF", alpha: 1 }, radius: 10 }),
  layer("文字", "text", 36, 720, 160, 24, 0, {
    text: { content: "唯一横幅", size: 16, weight: "500", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } }
  })
]);
appendGroup(designs[0], 1, [
  layer("UniqueUnnamed", "group", 20, 700, 120, 48, null),
  layer("背景", "shape", 20, 700, 120, 48, 0, { fill: { hex: "#FAFAFA", alpha: 1 } }),
  layer("文字", "text", 36, 716, 60, 20, 0, {
    text: { content: "唯一", size: 14, weight: "400", family: "PingFang SC", lineHeight: 20, color: { hex: "#333333", alpha: 1 } }
  })
]);

const result = mineComponentCandidates(designs);
const byName = new Map(result.candidates.map((candidate) => [candidate.name, candidate]));
const buttonCandidate = byName.get("Button/Primary");
const card = byName.get("Card");
const banner = byName.get("Banner/Unique");
const list = byName.get("源列表");

/* Capability parity: even if an importer keeps Sketch/Figma component
   identity fields, extraction must stay on the same unified payload rules. */
const enriched = JSON.parse(JSON.stringify(designs));
for (const design of enriched) {
  for (const board of design.body.artboards) {
    for (const layer of board.layers) {
      layer.componentId = "comp-" + layer.name;
      layer.componentRole = "instance";
      layer.symbolID = "sym-" + layer.name;
      layer.symbolData = { symbolID: "sym-" + layer.name };
    }
  }
}
const enrichedResult = mineComponentCandidates(enriched);
const signature = (value) => value.candidates.map((candidate) => [
  candidate.key, candidate.name, candidate.confidence, candidate.occurrences,
  candidate.structureHash, JSON.stringify(candidate.size)
].join("|")).sort().join("\n");
const parity = signature(result) === signature(enrichedResult);

const checks = [
  ["has candidates", result.candidates.length >= 3],
  ["background is skipped", !result.candidates.some((candidate) => /background|bg|背景/i.test(candidate.name))],
  ["unique unnamed group is skipped", !result.candidates.some((candidate) => candidate.name === "UniqueUnnamed")],
  ["button repeats across boards and projects", Boolean(buttonCandidate) && buttonCandidate.occurrences === 8 &&
    buttonCandidate.uniqueProjects === 2 && buttonCandidate.uniqueDesigns === 2],
  ["button variants keep different styles", Boolean(buttonCandidate) && buttonCandidate.variantCount >= 2],
  ["button preview has structure", Boolean(buttonCandidate) && buttonCandidate.preview.length >= 2],
  ["card repeats", Boolean(card) && card.occurrences === 4],
  ["copy suffix is cleaned", Boolean(list) && list.name === "源列表" &&
    !result.candidates.some((candidate) => candidate.name === "源列表备份")],
  ["source-specific component metadata does not change extraction", parity],
  ["named single banner is low confidence", Boolean(banner) && banner.occurrences === 1 && banner.confidence === "low"],
  ["candidates have stable keys", result.candidates.every((candidate) => /^cand:[0-9a-f]{16}$/.test(candidate.key))],
  ["candidates keep sources and representative", result.candidates.every((candidate) =>
    candidate.sources.length === Math.min(candidate.occurrences, 60) && candidate.representative.boardIndex >= 0)],
  ["background and unnamed counters", result.stats.skippedBackground >= 4 && result.stats.skippedUnnamedSingle >= 1],
  ["stats count confidence", result.stats.high + result.stats.medium + result.stats.low === result.stats.candidates],
  ["signature hash matches node crypto", signatureHash("(group|0|0|1|1||)") === sha1("(group|0|0|1|1||)") &&
    signatureHash("按钮|文字") === sha1("按钮|文字")],
  ["board signature matches the mined candidate", Boolean(buttonCandidate) &&
    boardSignatures(designs[0].body.artboards[0].layers).get(buttonCandidate.representative.layerIndex) === buttonCandidate.structureHash]
];

const report = {
  stats: result.stats,
  warnings: result.warnings,
  checks: checks.map(([name, ok]) => (ok ? "ok   - " : "FAIL - ") + name),
  failures: checks.filter(([, ok]) => !ok).map(([name]) => name),
  sample: result.candidates.slice(0, 8).map((candidate) => ({
    key: candidate.key,
    name: candidate.name,
    confidence: candidate.confidence,
    occurrences: candidate.occurrences,
    uniqueProjects: candidate.uniqueProjects,
    variantCount: candidate.variantCount,
    size: candidate.size
  }))
};
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.failures.length ? 1 : 0;
