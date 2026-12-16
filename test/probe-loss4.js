import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId({sessionID:n.parentIndex.guid.sessionID,localID:n.parentIndex.guid.localID})):null;
function chain(n){ const a=[]; let cur=n; let i=0; while(cur&&i<12){a.push(cur.name+'['+cur.type+']');cur=parentOf(cur);i++;} return a.join(' < '); }
const gv=doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
for(const n of gv.slice(0,21)) console.log(chain(n));
const m=doc.nodes.filter(n=>n.mask&&n.maskType==='OUTLINE').slice(0,5);
console.log('--- masks'); for(const n of m) console.log(chain(n));
