import fs from "node:fs";
import { parseFig, nodeId, parseVectorNetworkBlob, getBlobBytes } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function walk(n, out) { out.push(n); for (const c of kids(n)) walk(c, out); }
const list = []; walk(board, list);
let ok = 0, fail = 0;
for (const n of list) {
  if (!n.vectorData || n.vectorData.vectorNetworkBlob == null) continue;
  const bytes = getBlobBytes(doc, n.vectorData.vectorNetworkBlob);
  try {
    const net = parseVectorNetworkBlob(bytes);
    ok++;
    console.log("OK", nodeId(n), n.type, JSON.stringify(n.name), "size", n.size, "norm", n.vectorData.normalizedSize, "blob", bytes.length, "v", net.vertices.length, "s", net.segments.length, "r", net.regions.length, "firstV", net.vertices.slice(0, 4), "region", JSON.stringify(net.regions[0]).slice(0, 200));
  } catch (e) {
    fail++;
    console.log("FAIL", nodeId(n), n.name, n.size, e.message, bytes && bytes.length);
  }
}
console.log({ ok, fail });
