import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";

const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const kids = (n) => doc.childrenMap.get(nodeId(n)) || [];
const key = (g) => g ? g.sessionID + ":" + g.localID : "";
const canvas = doc.nodes.find(n => n.type === "CANVAS" && n.name === (process.env.FIG_PAGE || "页面 1"));
const frame = kids(canvas).find(n => n.name && n.name.indexOf("订阅粮坑-已选") === 0);
const nav = kids(frame).find(n => n.type === "INSTANCE" && n.name === "nav");
const symId = nav.symbolData && nav.symbolData.symbolID && key(nav.symbolData.symbolID);
const sym = symId && doc.nodeMap.get(symId);
console.log("nav symbol", sym && sym.name, sym && sym.type, sym && sym.size, "fill", sym && sym.fillPaints && sym.fillPaints.map(p => p.type + (p.color ? "(" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") + ")" : "")));
if (sym) {
  kids(sym).forEach(c => console.log("  ", c.type, JSON.stringify(c.name), c.size, "fill", (c.fillPaints || []).map(p => p.type + (p.color ? "(" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") + ")" : ""))));
  const bg = kids(sym)[0];
  if (bg) kids(bg).forEach(c => console.log("    ", c.type, JSON.stringify(c.name), c.size, "fill", (c.fillPaints || []).map(p => p.type + (p.color ? "(" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") + ")" : ""))));
  console.log("derived", (nav.derivedSymbolData || []).slice(0, 5).map(d => ({ size: d.size, transform: d.transform, effects: d.effects && d.effects.length })));
  const props = (nav.symbolData && nav.symbolData.symbolOverrides || []).slice(0, 5);
  console.log("overrides", props.map(o => ({ path: o.guidPath && o.guidPath.guids.length, fill: o.fillPaints && o.fillPaints.map(p => p.type + (p.color ? "(" + [p.color.r, p.color.g, p.color.b, p.color.a].map(v => Math.round(v * 255)).join(",") + ")" : "")), visible: o.visible })));
}
