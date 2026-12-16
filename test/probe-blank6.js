import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const sym = doc.nodeMap.get("0:12346");
console.log("symbol", sym && nodeId(sym), sym && sym.name, sym && sym.type, "kids", sym && (doc.childrenMap.get(nodeId(sym)) || []).length);
function walk(n, depth) {
  console.log("  ".repeat(depth) + nodeId(n) + " " + n.type + " " + JSON.stringify(n.name) + " size=" + JSON.stringify(n.size) + " keys=" + Object.keys(n).filter(k => !["guid","parentIndex","name","type","size","transform","phase","visible","opacity","horizontalConstraint","verticalConstraint","strokeWeight","strokeAlign","strokeJoin"].includes(k)).join(",") + " paints=" + (n.fillPaints || []).map(p => p.type).join(","));
  if (depth < 4) for (const c of (doc.childrenMap.get(nodeId(n)) || [])) walk(c, depth + 1);
}
if (sym) walk(sym, 0);
