import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId = new Map(); for (const n of doc.nodes) byId.set(nodeId(n), n);
const parentOf = n => n.parentIndex ? byId.get(nodeId({sessionID:n.parentIndex.guid.sessionID, localID:n.parentIndex.guid.localID})) : null;
function boardOf(n){ let cur=n; while(cur){ const p=parentOf(cur); if(!p) return null; if(p.type==='CANVAS'){ return null; } if(p.type==='FRAME'&&!p.resizeToFit) return p; cur=p; } return null; }
const bname = n => { const b=boardOf(n); let cur=n; while(cur&&!b){cur=parentOf(cur);} return b?b.name:'?'; };
// find nearest ancestor FRAME that is a top-level board
function topBoard(n){ let cur=n; let last=null; while(cur){ const p=parentOf(cur); if(!p) break; if(p.type==='CANVAS') return cur; cur=p; } return null; }
const tb = n => { const b=topBoard(n); return b?b.name+' ('+b.type+')':'?'; };
const gradientVectors = doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION') && (n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
console.log('gradient vectors per board', gradientVectors.reduce((a,n)=>{a[tb(n)]=(a[tb(n)]||0)+1;return a;},{}));
const masks=doc.nodes.filter(n=>n.mask);
console.log('masks per board', masks.reduce((a,n)=>{a[tb(n)]=(a[tb(n)]||0)+1;return a;},{}));
const vecEff=doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.effects||[]).length);
console.log('vector effects per board', vecEff.reduce((a,n)=>{a[tb(n)]=(a[tb(n)]||0)+1;return a;},{}));
// enum info
const schema=doc.schema;
function findEnum(name){ try{ const s=JSON.stringify(schema); const i=s.indexOf(name); return i>-1?s.slice(i-200,i+800):'none'; }catch(e){return e.message} }
console.log('schema maskType snippet', findEnum('MaskType'));
console.log('mask keys', Object.keys(masks[1]));
console.log('mask node', JSON.stringify({name:masks[1].name,type:masks[1].type,maskType:masks[1].maskType,radius:masks[1].cornerRadius,rectR:masks[1].rectangleCornerRadius,fill:masks[1].fillPaints,stroke:masks[1].strokePaints,effects:masks[1].effects,strokeWeight:masks[1].strokeWeight}));
