import fs from "node:fs";
import { parseFig, nodeId, getBlobBytes } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function walk(n, out) { out.push(n); for (const c of kids(n)) walk(c, out); }
const list = []; walk(board, list);
const symIds = [];
for (const n of list) {
  if (n.type === "INSTANCE" && n.symbolData && n.symbolData.symbolID) {
    const sym = doc.nodeMap.get(n.symbolData.symbolID.sessionID + ":" + n.symbolData.symbolID.localID);
    if (sym) walk(sym, list);
  }
}
console.log("list expanded", list.length);
const outDir = "test/out/imgs";
fs.mkdirSync(outDir, { recursive: true });
let i = 0;
const seen = new Set();
for (const n of list) {
  const paints = n.fillPaints || [];
  for (const p of paints) {
    if (p.type !== "IMAGE" || !p.image || !p.image.hash) continue;
    const hex = Array.from(p.image.hash).map(b => b.toString(16).padStart(2, "0")).join("");
    if (seen.has(hex)) continue;
    seen.add(hex);
    const bytes = doc.images.get(hex);
    if (!bytes) { console.log("missing", hex); continue; }
    console.log("img", i, JSON.stringify(n.name), "layerSize", n.size, "hash", hex, "bytes", bytes.length, "head", String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]));
    const ext = bytes[0] === 0x89 ? "png" : bytes[0] === 0xff ? "jpg" : "bin";
    fs.writeFileSync(`${outDir}/img-${i}.${ext}`, bytes);
    i++;
  }
}
// Dump a vector node network
const vec = list.find(n => n.name === "路径_119");
const blob = getBlobBytes(doc, vec.vectorData.vectorNetworkBlob);
console.log("vec", vec.name, vec.size, "norm", vec.vectorData.normalizedSize, "blob", blob.length, "vectorNetworkBlob", vec.vectorData.vectorNetworkBlob);
