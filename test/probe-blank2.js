import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function find(n, name) { if (n.name === name) return n; for (const c of kids(n)) { const f = find(c, name); if (f) return f; } return null; }
const blank = find(board, "空白");
const sym = blank && doc.nodeMap.get(nodeId({ sessionID: blank.symbolData.symbolID.guid.sessionID, localID: blank.symbolData.symbolID.guid.localID }));
console.log("symbol", sym && nodeId(sym), sym && sym.name, sym && sym.type, "kids", sym && kids(sym).length);
function walk(n, depth) {
  console.log("  ".repeat(depth) + n.type + " " + JSON.stringify(n.name) + " size=" + JSON.stringify(n.size) + " keys=" + Object.keys(n).filter(k => !["guid","parentIndex","name","type","size","transform","phase","visible","opacity","horizontalConstraint","verticalConstraint","strokeWeight","strokeAlign","strokeJoin"].includes(k)).join(","));
  if (depth < 3) for (const c of kids(n)) walk(c, depth + 1);
}
if (sym) walk(sym, 0);
const p = find(sym, "路径_119");
if (p) console.log("P119", JSON.stringify(p, (k, v) => k === "guid" ? undefined : v, 1).slice(0, 3000));
