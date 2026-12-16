import fs from "node:fs";
import { parseFig, nodeId, parseVectorNetworkBlob } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
console.log("doc keys", Object.keys(doc));
for (const k of Object.keys(doc)) {
  const v = doc[k];
  console.log(k, Array.isArray(v) ? "array " + v.length : (v instanceof Map ? "map " + v.size : typeof v));
}
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function walk(n, out) { out.push(n); for (const c of kids(n)) walk(c, out); }
const list = []; walk(board, list);
for (const n of list) {
  if (n.type === "VECTOR" || n.type === "BOOLEAN_OPERATION" || n.type === "ELLIPSE" || (n.type === "ROUNDED_RECTANGLE" && n.fillPaints && n.fillPaints.some(p => p.type === "IMAGE"))) {
    console.log("\nNODE", nodeId(n), n.type, JSON.stringify(n.name), "size", n.size, "keys", Object.keys(n));
    const vd = n.vectorData;
    if (vd) {
      console.log("vectorData keys", Object.keys(vd), "blobIdx", vd.vectorNetworkBlob, "norm", vd.normalizedSize, "styleOverride", vd.styleOverrideTable && vd.styleOverrideTable.length);
    }
    console.log("fillGeometry", n.fillGeometry && n.fillGeometry.length, "strokeGeometry", n.strokeGeometry && n.strokeGeometry.length);
  }
}
// Look for blob storage
for (const k of Object.keys(doc)) {
  if (/blob/i.test(k)) console.log("BLOBS FIELD", k, doc[k].length, Object.keys(doc[k]).slice(0, 5));
}
