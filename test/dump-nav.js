const fs = require("fs");
const { parseFig, nodeId } = require("openfig-core");
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/home-deco-sample.fig")));
const kids = n => (doc.childrenMap.get(nodeId(n)) || []).filter(c => !c.phase || c.phase === "CREATED");
const all = doc.nodes;
function find(name) { return all.find(n => n.name === name); }
function walk(n, d) {
  if (!n) return;
  const b = n.size ? Math.round(n.size.x) + "x" + Math.round(n.size.y) : "";
  const t = n.transform ? Math.round(n.transform.m02) + "," + Math.round(n.transform.m12) : "";
  console.log(" ".repeat(d) + n.type + " " + JSON.stringify(n.name) + " " + b + " @" + t + (n.symbolID ? " symbolID=" + n.symbolID : "") + (n.overriddenSymbolID ? " overridden=" + n.overriddenSymbolID : ""));
  if (d < 5) kids(n).forEach(c => walk(c, d + 1));
}
const nav = find("NavigationBar");
walk(nav, 0);
const inst = all.find(n => n.type === "INSTANCE" && n.name === "NavigationBar");
console.log("---- instance data keys", Object.keys(inst || {}));
console.log(JSON.stringify(inst && { symbolID: inst.symbolID, overriddenSymbolID: inst.overriddenSymbolID, symbolData: inst.symbolData && Object.keys(inst.symbolData), size: inst.size, transform: inst.transform }, null, 1));
