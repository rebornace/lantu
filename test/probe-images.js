import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const entries = [...doc.images.entries()];
let total = 0;
const byExt = {};
for (const [k, v] of entries) {
  total += v.length;
  const head = String.fromCharCode(v[0], v[1], v[2], v[3]);
  const ext = v[0] === 0x89 ? "png" : v[0] === 0xff ? "jpg" : head === "RIFF" ? "webp" : head === "<svg" ? "svg" : "other";
  byExt[ext] = byExt[ext] || { n: 0, bytes: 0 };
  byExt[ext].n++; byExt[ext].bytes += v.length;
}
console.log("images", entries.length, "bytes", total, byExt);
const sizes = entries.map(([k, v]) => [k, v.length]).sort((a, b) => b[1] - a[1]);
console.log("largest", sizes.slice(0, 10));
console.log("keys", entries.slice(0, 5).map(e => e[0]));
const pages = doc.nodes.filter(n => n.type === "CANVAS");
for (const p of pages) {
  const kids = doc.childrenMap.get(nodeId(p)) || [];
  const kt = {}; kids.forEach(k => kt[k.type] = (kt[k.type] || 0) + 1);
  console.log("PAGE", p.name, nodeId(p), kids.length, kt);
}
const topFrame = pages[0] && (doc.childrenMap.get(nodeId(pages[0])) || []).find(n => n.type === "FRAME");
if (topFrame) console.log("frame sample", JSON.stringify({
  name: topFrame.name, type: topFrame.type, size: topFrame.size, transform: topFrame.transform,
  maskDisabled: topFrame.frameMaskDisabled, radius: topFrame.cornerRadius, stack: topFrame.stackMode,
  children: (doc.childrenMap.get(nodeId(topFrame)) || []).length,
  clip: topFrame.clip, frameMaskDisabled: topFrame.frameMaskDisabled
}, null, 1));
// Count all boards that current boardCandidates would collect
function collect(node, page, out) {
  if (!node || node.phase === "REMOVED" || node.visible === false) return;
  if (node.type === "FRAME" && !node.resizeToFit) { out.push({ node, page }); return; }
  if (node.type === "SECTION") (doc.childrenMap.get(nodeId(node)) || []).forEach(c => collect(c, page, out));
}
const boards = [];
for (const p of pages) {
  if (String(p.name).indexOf("Internal") === 0) continue;
  (doc.childrenMap.get(nodeId(p)) || []).forEach(n => collect(n, p, boards));
}
console.log("current boards", boards.length);
const names = {}; boards.forEach(b => { const p = b.page.name; names[p] = (names[p] || 0) + 1; });
console.log(names);
console.log("sample boards", boards.slice(0, 15).map(b => b.node.name + " [" + b.page.name + "] " + Math.round(b.node.size?.x) + "x" + Math.round(b.node.size?.y)));
