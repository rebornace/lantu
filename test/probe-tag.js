import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const hits=doc.nodes.filter(n=>/TAG|tag|屏蔽|遮罩/i.test(n.name||''));
console.log('tag-named nodes',hits.length);
console.log(hits.slice(0,40).map(n=>n.name+' ['+n.type+']'));
