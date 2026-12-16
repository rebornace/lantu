import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function find(n, name) { if (n.name === name) return n; for (const c of kids(n)) { const f = find(c, name); if (f) return f; } return null; }
const blank = find(board, "空白");
console.log(JSON.stringify(blank, (k, v) => k === "guid" ? undefined : v, 1).slice(0, 6000));
