const fs = require("fs");
const { parseFig, nodeId } = require("openfig-core");
const file = process.argv[2];
const doc = parseFig(new Uint8Array(fs.readFileSync(file)));
const root = doc.nodes.find(n => n.type === "DOCUMENT");
const kids = (n) => (doc.childrenMap.get(nodeId(n)) || []).filter(c => !c.phase || c.phase === "CREATED");
const pages = kids(root);
console.log("pages", pages.length, "nodes", doc.nodes.length, "images", doc.images.size);
pages.forEach(p => {
  console.log("PAGE", p.name);
  kids(p).slice(0, 20).forEach(n => console.log(" ", n.type, JSON.stringify(n.name), n.size && Math.round(n.size.x) + "x" + Math.round(n.size.y)));
});
