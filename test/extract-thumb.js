import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
if (doc.thumbnail) fs.writeFileSync("test/out/fig-thumb.png", doc.thumbnail);
console.log("wrote", doc.thumbnail && doc.thumbnail.length);
