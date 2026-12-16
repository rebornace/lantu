import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId(n.parentIndex)):null;
const gk=g=>g?g.sessionID+':'+g.localID:'';
function chain(n){const a=[];let c=n;for(let i=0;i<8&&c;i++){a.push(c.name+'['+c.type+']');c=parentOf(c);}return a.join(' < ');}
const hits=doc.nodes.filter(n=>/屏蔽/.test(n.name||''));
console.log(hits.map(n=>({name:n.name,type:n.type,size:n.size,chain:chain(n)})).slice(0,20));
// dashed stroke nodes? count strokeStyle values and strokeDashes
const styles={};let dashCount=0;
for(const n of doc.nodes){ if(n.strokeStyle) styles[n.strokeStyle]=(styles[n.strokeStyle]||0)+1; if(n.strokeDashes&&n.strokeDashes.length)dashCount++; }
console.log('stroke styles',styles,'dashes',dashCount);
