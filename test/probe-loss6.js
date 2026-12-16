import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const sym=doc.nodes.find(n=>n.type==='SYMBOL'&&n.name==='收藏备份');
console.log('sym',nodeId(sym), sym.name);
const insts=doc.nodes.filter(n=>n.type==='INSTANCE'&&n.symbolData&&n.symbolData.symbolID&&nodeId({sessionID:n.symbolData.symbolID.sessionID,localID:n.symbolData.symbolID.localID})===nodeId(sym));
console.log('instances',insts.length);
function ancestors(n){ const a=[]; let cur=n; for(let i=0;i<12&&cur;i++){a.push(cur.name+'['+cur.type+']');cur=cur.parentIndex?byId.get(nodeId(cur.parentIndex)):null;} return a.join(' < '); }
console.log(insts.slice(0,8).map(ancestors));
// list symbols on 控件 page with gradient descendants
const gradients=doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
const roots=new Set();
for(const g of gradients){ let cur=g; while(cur&&cur.type!=='SYMBOL'&&cur.type!=='CANVAS'){ cur=cur.parentIndex?byId.get(nodeId(cur.parentIndex)):null; } if(cur) roots.add(cur.name+'['+cur.type+']'); }
console.log([...roots]);
