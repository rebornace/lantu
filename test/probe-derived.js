import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
const inst = board && doc.childrenMap.get("0:842").find(n => n.name === "空白");
console.log("derived", inst.derivedSymbolData.length);
for (const d of inst.derivedSymbolData) {
  const id = d.guidPath.guids[0].sessionID + ":" + d.guidPath.guids[0].localID;
  const n = doc.nodeMap.get(id);
  console.log(id, n && n.type, n && n.name, "geom", !!(d.fillGeometry && d.fillGeometry.length), !!(d.strokeGeometry && d.strokeGeometry.length), "size", d.size, "transform", d.transform && d.transform.m02 + "," + d.transform.m12, "paints", d.fillPaints && d.fillPaints.length);
}
