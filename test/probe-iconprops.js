import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
for (const id of ["0:863","0:867","0:864","0:865","0:866"]) {
  const n = doc.nodeMap.get(id);
  console.log("\n", id, n.type, n.name);
  console.log(JSON.stringify(n, (k,v) => (k==="guid"||k==="parentIndex") ? undefined : v, 1).slice(0,2500));
}
