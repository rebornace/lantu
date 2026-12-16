import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const g=doc.nodes.find(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
const p=g.fillPaints.find(p=>String(p.type).startsWith('GRADIENT'));
console.log(JSON.stringify({name:g.name,size:g.size,paint:{type:p.type,transform:p.transform,gradientTransform:p.gradientTransform,stops:p.stops,opacity:p.opacity,visible:p.visible}},null,1).slice(0,1800));
const rects=doc.nodes.filter(n=>String((n.fillPaints||[])[0]&&n.fillPaints[0].type).startsWith('GRADIENT')&&n.type!=='VECTOR'&&n.type!=='BOOLEAN_OPERATION').slice(0,2);
for(const r of rects){const q=r.fillPaints.find(p=>String(p.type).startsWith('GRADIENT'));console.log(JSON.stringify({name:r.name,type:r.type,size:r.size,transform:q.transform||q.gradientTransform,stops:q.stops},null,1).slice(0,900));}
