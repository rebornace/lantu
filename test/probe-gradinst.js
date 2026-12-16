import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId=new Map(); for(const n of doc.nodes) byId.set(nodeId(n),n);
const parentOf=n=>n.parentIndex?byId.get(nodeId(n.parentIndex)):null;
const gk=g=>g?g.sessionID+':'+g.localID:'';
function componentSymbol(node){
  const prop={};
  const data=node.symbolData||{};
  const target=data.symbolID||node.componentId;
  let source=target?byId.get(gk(target)):null;
  const own=(data.symbolOverrides||[]).filter(e=>{if(!e||!e.overriddenSymbolID)return false;const gs=e.guidPath&&e.guidPath.guids;return gs&&gs.length===1&&source&&source.overrideKey&&gk(gs[0])===gk(source.overrideKey);})[0];
  if(own){const s=byId.get(gk(own.overriddenSymbolID)); if(s) return s;}
  return source||null;
}
function hasGradient(sym){ const stack=[sym]; const seen=new Set(); while(stack.length){const n=stack.pop(); if(!n||seen.has(n))continue; seen.add(n); if((n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')&&p.visible!==false)) return true; for(const c of (doc.childrenMap.get(nodeId(n))||[])) stack.push(c);} return false; }
function topBoard(n){ let cur=n; while(cur){const p=parentOf(cur); if(!p) break; if(p.type==='CANVAS') return cur.type==='FRAME'?cur:null; cur=p;} return null; }
const hits=[];
for(const n of doc.nodes){ if(n.type!=='INSTANCE')continue; const s=componentSymbol(n); if(s&&hasGradient(s)){ const b=topBoard(n); hits.push({board:b&&b.name, symbol:s.name, inst:n.name}); } }
console.log('instances using gradient symbols',hits.length);
const agg={}; for(const h of hits) agg[h.board||h.symbol]=(agg[h.board||h.symbol]||0)+1;
console.log(agg);
console.log(hits.slice(0,30));
