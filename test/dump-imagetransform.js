const fs = require("fs");
const { parseFig, nodeId } = require("openfig-core");
const data = new Uint8Array(fs.readFileSync(process.argv[2] || "test/fixtures/large-sample.fig"));
const doc = parseFig(data);
const seen = {};
let count = 0;
doc.nodes.forEach((n) => {
  (n.fillPaints || []).forEach((p) => {
    if (p.type === "IMAGE" || p.imageHash) {
      const key = JSON.stringify({ t: p.imageTransform, s: p.scaleMode, f: p.scalingFactor, o: p.opacity, r: p.rotation });
      if (!seen[key]) { seen[key] = { n: 0, example: n.name, type: n.type }; }
      seen[key].n += 1; count += 1;
    }
  });
});
console.log("total image paints", count);
Object.entries(seen).slice(0, 50).forEach(([k, v]) => console.log(v.n, v.type, JSON.stringify(v.example), k));
