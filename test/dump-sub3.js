const fs = require("fs");
const { parseFig, nodeId } = require("openfig-core");

const data = new Uint8Array(fs.readFileSync(process.argv[2] || "test/fixtures/large-sample.fig"));
const doc = parseFig(data);
const can = (node) => node && !node.phase || node.phase === "CREATED";
const kids = (node) => (doc.childrenMap.get(nodeId(node)) || []).filter(can);

function paint(p) {
  const c = p.color ? `rgba(${Math.round(p.color.r*255)},${Math.round(p.color.g*255)},${Math.round(p.color.b*255)},${p.color.a})` : "";
  return `${p.type}${p.visible === false ? "(hidden)" : ""}${c ? " " + c : ""}${p.opacity != null && p.opacity !== 1 ? " op=" + p.opacity : ""}${p.imageHash ? " img=" + p.imageHash.toString("hex").slice(0,12) : ""}`;
}
function nodeInfo(n) {
  const b = n.size ? `${Math.round(n.size.x)}x${Math.round(n.size.y)}` : "";
  const t = n.transform ? ` @${Math.round(n.transform.m02)},${Math.round(n.transform.m12)}` : "";
  const f = (n.fillPaints || []).filter(p => p.visible !== false).map(paint).join(" | ");
  const s = (n.strokePaints || []).filter(p => p.visible !== false).map(paint).join(" | ");
  return `${n.type} "${n.name}" ${b}${t}${f ? " fill=[" + f + "]" : ""}${s ? " stroke=[" + s + "]" : ""}${n.opacity != null && n.opacity !== 1 ? " opacity=" + n.opacity : ""}${n.isMask ? " MASK" : ""}${n.visible === false ? " hidden" : ""}`;
}

const root = doc.nodes.find(n => n.type === "DOCUMENT");
const pages = kids(root);
let target = null;
for (const page of pages) {
  for (const n of kids(page)) {
    if (n.name === "订阅备份 3") target = n;
  }
}
if (!target) { console.log("not found"); process.exit(1); }
function walk(n, depth) {
  console.log("  ".repeat(depth) + nodeInfo(n));
  if (depth < 8) kids(n).forEach(c => walk(c, depth + 1));
}
walk(target, 0);
