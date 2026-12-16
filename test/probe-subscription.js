import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const all = doc.nodes;
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
for (const n of all) {
  if (String(n.name || "").includes("订阅备份")) {
    const p = n.parentIndex && doc.nodeMap.get(nodeId({ sessionID: n.parentIndex.guid.sessionID, localID: n.parentIndex.guid.localID }));
    console.log("FOUND", nodeId(n), n.type, JSON.stringify(n.name), "size", n.size, "page", p && p.name, "kids", kids(n).length);
  }
}
const board = all.find(n => String(n.name || "").includes("订阅备份"));
if (!board) process.exit();
const counts = {}; const paintTypes = {}; const missingImgs = []; const imageKeys = new Set();
let total = 0;
function walk(n, depth) {
  total++;
  counts[n.type] = (counts[n.type] || 0) + 1;
  const fills = n.fillPaints || [];
  for (const f of fills) {
    paintTypes[f.type] = (paintTypes[f.type] || 0) + 1;
    if (f.type === "IMAGE") {
      const key = f.image && (f.image.hash || f.image.name || f.image.uri || f.image);
      if (key) imageKeys.add(key);
    }
  }
  if (depth < 4) console.log("  ".repeat(depth) + n.type + " " + JSON.stringify(n.name) + " size=" + JSON.stringify(n.size) + " fill=" + fills.map(f => f.type + (f.image ? ":" + (f.image.hash || f.image.name || "?") : "")).join(",") + " stroke=" + (n.strokePaints || []).length + " vis=" + n.visible);
  for (const c of kids(n)) walk(c, depth + 1);
}
walk(board, 0);
console.log("total", total, "counts", counts, "paints", paintTypes);
console.log("image keys", [...imageKeys]);
console.log("doc images", [...doc.images.keys()].slice(0, 20), "size", doc.images.size);
for (const k of imageKeys) console.log("has", k, doc.images.has(k));
