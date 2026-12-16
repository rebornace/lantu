import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const masks=doc.nodes.filter(n=>n.mask);
const stats={total:masks.length, byType:{}, visibleStroke:0, hiddenStroke:0, noStroke:0, weightZero:0, fillTypes:{}};
for(const m of masks){ stats.byType[m.maskType||'ALPHA']=(stats.byType[m.maskType||'ALPHA']||0)+1;
 const sp=(m.strokePaints||[]).filter(p=>p.visible!==false);
 if(!(m.strokePaints||[]).length) stats.noStroke++; else if(sp.length) stats.visibleStroke++; else stats.hiddenStroke++;
 if(!(Number(m.strokeWeight)>0)) stats.weightZero++;
 const ft=(m.fillPaints||[]).map(p=>p.type).join('+')||'none'; stats.fillTypes[ft]=(stats.fillTypes[ft]||0)+1;
}
console.log(stats);
// find a board with OUTLINE masks and list its masks + siblings
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId({sessionID:n.parentIndex.guid.sessionID,localID:n.parentIndex.guid.localID})):null;
function rootOf(n){ let cur=n; while(cur){const p=parentOf(cur); if(!p) break; if(p.type==='CANVAS') return cur; cur=p;} return null; }
const groups=new Map();
for(const m of masks){ const r=rootOf(m); if(!r) continue; const k=r.name+'|'+r.type; if(!groups.has(k)) groups.set(k,{board:r.name,type:r.type,count:0,masks:[]}); const g=groups.get(k); g.count++; if(g.masks.length<2) g.masks.push({name:m.name,w:m.size&&m.size.x,h:m.size&&m.size.y,r:m.cornerRadius,strokeVis:(m.strokePaints||[]).filter(p=>p.visible!==false).length,sw:m.strokeWeight,fill:(m.fillPaints||[]).map(p=>p.type)}); }
console.log([...groups.values()].slice(0,20));
