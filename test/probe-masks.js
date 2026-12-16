import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";

const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const kidsOf = (n) => doc.childrenMap.get(nodeId(n)) || [];
const parentOf = (n) => n.parentIndex ? doc.nodeMap.get(n.parentIndex.guid ? undefined : undefined) : null;

// masks
const masks = doc.nodes.filter(n => n.mask);
console.log("masks", masks.length);
const mt = {}, mtype = {};
masks.forEach(m => { mt[m.type] = (mt[m.type] || 0) + 1; mtype[m.maskType || "-"] = (mtype[m.maskType || "-"] || 0) + 1; });
console.log("mask node types", mt, "maskType", mtype);

// For the first few masks, find parent children order and following sibling count
const byParent = new Map();
for (const n of doc.nodes) {
  const p = n.parentIndex && n.parentIndex.guid ? (n.parentIndex.guid.sessionID + ":" + n.parentIndex.guid.localID) : null;
  if (!p) continue;
  if (!byParent.has(p)) byParent.set(p, []);
  byParent.get(p).push(n);
}
let shown = 0;
for (const [pkey, kids] of byParent) {
  const mi = kids.findIndex(k => k.mask);
  if (mi < 0) continue;
  const parent = doc.nodes.find(n => (n.guid ? n.guid.sessionID + ":" + n.guid.localID : "") === pkey);
  console.log("PARENT", parent && parent.type, JSON.stringify(parent && parent.name), "kids", kids.length, "firstMaskIndex", mi);
  console.log("  ", kids.map(k => (k.mask ? "[MASK]" : "") + k.type + ":" + String(k.name).slice(0, 12) + (k.fillPaints && k.fillPaints[0] ? "/" + k.fillPaints[0].type : "")).slice(Math.max(0, mi - 1), mi + 5));
  if (++shown >= 8) break;
}

// image paints: scaleMode / imageTransform presence
const imgs = doc.nodes.filter(n => (n.fillPaints || []).some(p => p.type === "IMAGE"));
const sm = {};
let transformCount = 0;
imgs.forEach(n => (n.fillPaints || []).forEach(p => {
  if (p.type !== "IMAGE") return;
  sm[p.scaleMode || "-"] = (sm[p.scaleMode || "-"] || 0) + 1;
  if (p.imageTransform) transformCount++;
}));
console.log("image scaleModes", sm, "with imageTransform", transformCount);
const one = imgs.find(n => (n.fillPaints || []).some(p => p.type === "IMAGE" && p.imageTransform));
if (one) {
  const p = one.fillPaints.find(p => p.type === "IMAGE" && p.imageTransform);
  console.log("sample image paint", JSON.stringify({ name: one.name, size: one.size, scaleMode: p.scaleMode, transform: p.imageTransform, image: p.image && p.image.hash && Array.from(p.image.hash).slice(0, 8) }));
}

// frame clip flags
const frames = doc.nodes.filter(n => n.type === "FRAME");
let fmdTrue = 0, fmdFalse = 0;
frames.forEach(f => { if (f.frameMaskDisabled) fmdTrue++; else fmdFalse++; });
console.log("frameMaskDisabled true/false", fmdTrue, fmdFalse);

// text cases
const tc = {};
doc.nodes.forEach(n => { if (n.type === "TEXT") tc[n.textCase || "-"] = (tc[n.textCase || "-"] || 0) + 1; });
console.log("textCase", tc);

// symbols/instances unresolved
let unresolved = 0;
doc.nodes.filter(n => n.type === "INSTANCE").forEach(n => {
  const sid = n.symbolData && n.symbolData.symbolID;
  if (!sid || !doc.nodeMap.get(sid.sessionID + ":" + sid.localID)) unresolved++;
});
console.log("instances unresolved", unresolved, "of", doc.nodes.filter(n => n.type === "INSTANCE").length);
