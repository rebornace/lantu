import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
fs.writeFileSync("test/out/2025-thumb.png", doc.thumbnail);
console.log("thumb", doc.thumbnail.length);
