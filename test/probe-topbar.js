import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";

const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const kids = (n) => doc.childrenMap.get(nodeId(n)) || [];
const canvas = doc.nodes.find(n => n.type === "CANVAS" && n.name === (process.env.FIG_PAGE || "页面 1"));
const frame = kids(canvas).find(n => n.name && n.name.indexOf("订阅粮坑-已选") === 0) || kids(canvas).find(n => n.type === "FRAME");
console.log("FRAME", frame.name, frame.size, frame.transform, "fill", frame.fillPaints && frame.fillPaints.map(p => p.type + ":" + (p.color ? [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") : "")));
function walk(n, depth, parentY) {
  const t = n.transform || {};
  const y = (parentY || 0) + (t.m12 || 0);
  if (depth <= 3) {
    console.log(" ".repeat(depth * 2) + n.type + " " + JSON.stringify(String(n.name).slice(0, 30)) +
      " y=" + Math.round(y) + " h=" + Math.round(n.size && n.size.y || 0) +
      " paint=" + (n.fillPaints || []).map(p => p.type + (p.color ? "(" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") + ")" : "")).join("|") +
      (n.mask ? " MASK" : "") + (n.type === "INSTANCE" ? " inst" : ""));
  }
  if (depth < 3) kids(n).slice(0, 12).forEach(c => walk(c, depth + 1, y));
}
kids(frame).slice(0, 12).forEach(c => walk(c, 1, 0));
