import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
let total=0, visible=0, vecTotal=0, vecVisible=0;
const vecPaints=[];
for(const n of doc.nodes){
  for(const p of (n.fillPaints||[])){
    if(String(p.type).startsWith('GRADIENT')){ total++; if(p.visible!==false) visible++; if(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION'){ vecTotal++; if(p.visible!==false) vecVisible++; if(vecPaints.length<8) vecPaints.push({name:n.name,type:n.type,visible:p.visible,opacity:p.opacity,stops:p.stops.length}); } }
  }
}
console.log({total,visible,vecTotal,vecVisible});
console.log(vecPaints);
// visible gradient vectors details
const vg=doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')&&p.visible!==false));
console.log('visible gradient vectors',vg.length, vg.slice(0,10).map(n=>({name:n.name,type:n.type,size:n.size,fills:n.fillPaints.map(p=>p.type+':'+p.visible)})));
