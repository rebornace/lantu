import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId(n.parentIndex)):null;
function rootOf(n){ let cur=n; while(cur){const p=parentOf(cur); if(!p) break; if(p.type==='CANVAS') return cur; cur=p;} return null; }
const masks=doc.nodes.filter(n=>n.mask&&n.maskType==='OUTLINE');
const boards=maps=>{const m=new Map();for(const x of maps){const r=rootOf(x); if(r)m.set(r.name,(m.get(r.name)||0)+1);}return m;};
console.log('OUTLINE masks by board', [...boards(masks).entries()].slice(0,30));
const withImg=masks.filter(n=>(n.fillPaints||[]).some(p=>p.type==='IMAGE'));
console.log('outline image masks',withImg.length,[...boards(withImg).entries()].slice(0,20));
if(withImg.length){ const m=withImg[0]; const r=rootOf(m); console.log('board',r.name,r.type,r.size);
 const siblings=doc.childrenMap.get(nodeId(parentOf(m)))||[]; console.log('parent children',siblings.map(s=>({name:s.name,type:s.type,mask:!!s.mask,w:s.size&&s.size.x,h:s.size&&s.size.y,fills:(s.fillPaints||[]).map(p=>p.type)})));
}
