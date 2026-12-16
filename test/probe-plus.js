import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
for (const id of ["0:856","0:857","0:860","0:858","0:859"]) {
  const n = doc.nodeMap.get(id);
  console.log(id, n && n.type, n && n.name, "size", n && n.size, "transform", n && n.transform, "fill", n && (n.fillPaints||[]).map(p=>p.type+"#"+[p.color.r,p.color.g,p.color.b,p.color.a].map(v=>Math.round(v*255)).join(",")), "stroke", n && (n.strokePaints||[]).length, "sw", n && n.strokeWeight);
}
