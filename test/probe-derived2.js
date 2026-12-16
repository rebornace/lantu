import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function find(n, name) { if (n.name === name) return n; for (const c of kids(n)) { const f = find(c, name); if (f) return f; } return null; }
const inst = find(board, "空白");
console.log("derived", inst.derivedSymbolData.length);
for (const d of inst.derivedSymbolData) {
  const id = d.guidPath.guids[0].sessionID + ":" + d.guidPath.guids[0].localID;
  const n = doc.nodeMap.get(id);
  console.log(id, n && n.type, n && n.name, "geom", !!(d.fillGeometry && d.fillGeometry.length), !!(d.strokeGeometry && d.strokeGeometry.length), "size", d.size, "transform", d.transform && d.transform.m02 + "," + d.transform.m12, "paints", d.fillPaints && d.fillPaints.length);
}
