import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const board = doc.nodes.find(n => n.name === "订阅备份 3");
function kids(n) { return doc.childrenMap.get(nodeId(n)) || []; }
function find(n, name) { if (n.name === name) return n; for (const c of kids(n)) { const f = find(c, name); if (f) return f; } return null; }
const home = find(board, "home");
function walk(n, depth) {
  const paints = (n.fillPaints || []).map(p => p.type + (p.color ? ":" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") : "") + (p.opacity != null ? "@" + p.opacity : ""));
  const strokes = (n.strokePaints || []).map(p => p.type + (p.color ? ":" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") : ""));
  console.log("  ".repeat(depth) + nodeId(n) + " " + n.type + " " + JSON.stringify(n.name) + " " + Math.round((n.size||{}).x) + "x" + Math.round((n.size||{}).y) +
    " fill[" + paints.join("|") + "] stroke[" + strokes.join("|") + "] sw=" + n.strokeWeight + " blend=" + (n.blendMode || "") + " op=" + n.opacity + " vis=" + n.visible + " rot=" + (n.transform ? Math.atan2(n.transform.m10, n.transform.m00) * 180 / Math.PI : 0).toFixed(1));
  if (depth < 6) for (const c of kids(n)) walk(c, depth + 1);
}
walk(home, 0);
