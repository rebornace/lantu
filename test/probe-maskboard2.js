import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId(n.parentIndex)):null;
const masks=doc.nodes.filter(n=>n.mask&&n.maskType==='OUTLINE');
const m=masks.find(n=>(n.fillPaints||[]).some(p=>p.type==='IMAGE'));
let p=parentOf(m); console.log('mask',m.name,'parent',p&&p.name,p&&p.type, 'parentIndex pos',m.parentIndex.position);
for(let lvl=0;lvl<4&&p;lvl++){ const kids=doc.childrenMap.get(nodeId(p))||[]; console.log('level',lvl,p.name,p.type,'kids',kids.length); console.log(kids.map(k=>({n:k.name,t:k.type,mask:!!k.mask,pos:k.parentIndex&&k.parentIndex.position,w:k.size&&+k.size.x.toFixed(1),h:k.size&&+k.size.y.toFixed(1)}))); p=parentOf(p); }
