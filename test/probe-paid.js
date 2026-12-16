import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId(n.parentIndex)):null;
const gk=g=>g?g.sessionID+':'+g.localID:'';
function componentSymbol(node){
  const data=node.symbolData||{};
  const target=data.symbolID||node.componentId;
  let source=target?byId.get(gk(target)):null;
  const own=(data.symbolOverrides||[]).filter(e=>{if(!e||!e.overriddenSymbolID)return false;const gs=e.guidPath&&e.guidPath.guids;return gs&&gs.length===1&&source&&source.overrideKey&&gk(gs[0])===gk(source.overrideKey);})[0];
  if(own){const s=byId.get(gk(own.overriddenSymbolID)); if(s) return s;}
  return source||null;
}
function topBoard(n){ let cur=n; while(cur){const p=parentOf(cur); if(!p) break; if(p.type==='CANVAS') return cur.type==='FRAME'?cur:null; cur=p;} return null; }
const inst=doc.nodes.find(n=>n.type==='INSTANCE'&&topBoard(n)&&topBoard(n).name==='付费文');
const sym=componentSymbol(inst);
console.log('instance',inst.name,'sym',sym.name,sym.type, 'symId',gk(sym.guid));
const stack=[sym];const seen=new Set();
while(stack.length){const n=stack.pop(); if(!n||seen.has(n))continue; seen.add(n);
  const g=(n.fillPaints||[]).filter(p=>String(p.type).startsWith('GRADIENT'));
  if(g.length||n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION') console.log(n.type,n.name,'size',n.size,'fills',(n.fillPaints||[]).map(p=>p.type+':'+p.visible),'grad',g.length,'net',!!(n.vectorData&&n.vectorData.vectorNetworkBlob),'geom',(n.fillGeometry||[]).length);
  for(const c of (doc.childrenMap.get(nodeId(n))||[])) stack.push(c);
}
console.log('instance derived',JSON.stringify((inst.derivedSymbolData||[]).slice(0,3),null,1).slice(0,1200));
console.log('instance overrides',JSON.stringify((inst.symbolData&&inst.symbolData.symbolOverrides||[]).slice(0,4),null,1).slice(0,1000));
