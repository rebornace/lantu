import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";

const file = process.argv[2] || "test/fixtures/large-sample.fig";
const t0 = Date.now();
const buf = fs.readFileSync(file);
console.log("read", buf.length, "bytes in", Date.now() - t0, "ms");
const t1 = Date.now();
const doc = parseFig(new Uint8Array(buf));
console.log("parse", Date.now() - t1, "ms", "nodes", doc.nodes.length, "childrenMap", doc.childrenMap.size, "images", doc.images.size);

const types = {};
const phases = {};
const masks = { frameMaskDisabled: 0, mask: 0, maskType: 0 };
let withText = 0, withImage = 0, withGradient = 0, withEffects = 0, withStroke = 0, withRadius = 0, withStack = 0, withRotation = 0, withOpacity = 0, withBlend = 0, hidden = 0;
const paints = {};
for (const n of doc.nodes) {
  types[n.type] = (types[n.type] || 0) + 1;
  phases[n.phase || "-"] = (phases[n.phase || "-"] || 0) + 1;
  if (n.frameMaskDisabled) masks.frameMaskDisabled++;
  if (n.mask) masks.mask++;
  if (n.maskType) masks.maskType++;
  if (n.textData && n.textData.characters) withText++;
  if (n.fillPaints) {
    for (const p of n.fillPaints) {
      paints[p.type] = (paints[p.type] || 0) + 1;
      if (p.type === "IMAGE") withImage++;
      if (String(p.type).startsWith("GRADIENT")) withGradient++;
    }
  }
  if (n.effects && n.effects.length) withEffects++;
  if (n.strokePaints && n.strokePaints.length) withStroke++;
  if (n.cornerRadius) withRadius++;
  if (n.stackMode && n.stackMode !== "NONE") withStack++;
  if (n.transform && (n.transform.m01 || n.transform.m10)) withRotation++;
  if (n.opacity != null && n.opacity < 1) withOpacity++;
  if (n.blendMode && n.blendMode !== "PASS_THROUGH" && n.blendMode !== "NORMAL") withBlend++;
  if (n.visible === false) hidden++;
}
console.log("types", types);
console.log("paints", paints);
console.log({ withText, withImage, withGradient, withEffects, withStroke, withRadius, withStack, withRotation, withOpacity, withBlend, hidden, masks, phases });

const canvases = doc.nodes.filter(n => n.type === "CANVAS");
console.log("canvases", canvases.map(n => ({ id: nodeId(n), name: n.name, kids: (doc.childrenMap.get(nodeId(n)) || []).length })));
const frames = doc.nodes.filter(n => n.type === "FRAME" && !n.resizeToFit);
console.log("frames", frames.length, "first", frames.slice(0, 10).map(n => n.name));
const topFrames = frames.filter(n => {
  const p = n.parentIndex && doc.nodeMap.get(nodeId({ sessionID: n.parentIndex.guid.sessionID, localID: n.parentIndex.guid.localID }));
  return p && p.type === "CANVAS";
});
console.log("top frames", topFrames.length, topFrames.map(n => n.name));
console.log("thumbnail", doc.thumbnail && doc.thumbnail.length);

const text = doc.nodes.find(n => n.textData && n.textData.characters);
if (text) console.log("sample text", JSON.stringify({
  name: text.name, chars: text.textData.characters.slice(0, 80), font: text.fontName, size: text.fontSize,
  lineHeight: text.lineHeight, letterSpacing: text.letterSpacing, align: text.textAlignHorizontal,
  vert: text.textAlignVertical, autoResize: text.textAutoResize, w: text.size
}, null, 1));

const inst = doc.nodes.find(n => n.type === "INSTANCE");
if (inst) console.log("sample instance", Object.keys(inst).filter(k => !["guid", "name", "type"].includes(k)).slice(0, 60));
