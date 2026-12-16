import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function find(n, name) { if (n.name === name) return n; for (const c of kids(n)) { const f = find(c, name); if (f) return f; } return null; }
const blank = find(board, "空白");
function walk(n, depth) {
  console.log("  ".repeat(depth) + n.type + " " + JSON.stringify(n.name) + " size=" + JSON.stringify(n.size) + " keys=" + Object.keys(n).filter(k => !["guid","parentIndex","name","type","size","transform","phase","visible","opacity","horizontalConstraint","verticalConstraint","strokeWeight","strokeAlign","strokeJoin"].includes(k)).join(","));
  for (const c of kids(n)) walk(c, depth + 1);
}
walk(blank, 0);
const p = find(board, "路径_119");
if (p) console.log("P119", JSON.stringify(p, (k, v) => k === "guid" ? undefined : v, 1).slice(0, 3000));
