import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";

const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const pages = doc.nodes.filter(n => n.type === "CANVAS");
for (const p of pages) {
  const kids = doc.childrenMap.get(nodeId(p)) || [];
  console.log("PAGE", p.name, "kids", kids.length);
  for (const k of kids.slice(0, 20)) {
    console.log("  ", k.type, JSON.stringify(k.name), "resizeToFit=", k.resizeToFit, "size=", k.size && [Math.round(k.size.x), Math.round(k.size.y)], "kids=", (doc.childrenMap.get(nodeId(k)) || []).length, "visible=", k.visible);
  }
}

// how many top-level frames are resizeToFit
const direct = pages.flatMap(p => doc.childrenMap.get(nodeId(p)) || []);
console.log("direct children types", direct.reduce((a, n) => (a[n.type] = (a[n.type] || 0) + 1, a), {}));
console.log("direct FRAME resizeToFit true", direct.filter(n => n.type === "FRAME" && n.resizeToFit).length, "false", direct.filter(n => n.type === "FRAME" && !n.resizeToFit).length);

// depth-1 frames under top frames
for (const p of pages.slice(0, 1)) {
  for (const k of (doc.childrenMap.get(nodeId(p)) || []).slice(0, 3)) {
    const ks = doc.childrenMap.get(nodeId(k)) || [];
    console.log("TOP", JSON.stringify(k.name), k.type, "->", ks.map(c => c.type + ":" + JSON.stringify(String(c.name).slice(0, 20)) + (c.resizeToFit ? "(rtf)" : "")).slice(0, 10));
  }
}
