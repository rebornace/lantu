import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const gv=doc.nodes.find(n=>(n.type==='VECTOR')&&(n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
console.log('parentIndex',JSON.stringify(gv.parentIndex));
console.log('nodeId self',nodeId(gv));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
let cur=gv; for(let i=0;i<10&&cur;i++){ console.log(i,cur.name,cur.type,'p=',cur.parentIndex&&JSON.stringify(cur.parentIndex)); cur = cur.parentIndex? byId.get(nodeId(cur.parentIndex)) : null; }
console.log('nodeMap?', !!doc.nodeMap, 'childrenMap size',doc.childrenMap.size);
const kids=doc.childrenMap.get(nodeId(gv)); console.log('self kids',kids&&kids.length);
