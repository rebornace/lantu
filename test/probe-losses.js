import fs from "node:fs";
import { parseFig, nodeId } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
const byId = new Map(); for (const n of doc.nodes) byId.set(nodeId(n), n);
const parentOf = n => n.parentIndex ? byId.get(nodeId({sessionID:n.parentIndex.guid.sessionID, localID:n.parentIndex.guid.localID})) : null;
const boards = doc.nodes.filter(n => n.type === "FRAME" && !n.resizeToFit && (() => { const p=parentOf(n); return p && p.type === "CANVAS" && p.name !== "Internal Only Canvas"; })());
function boardOf(n){ let cur=n; while(cur){ const p=parentOf(cur); if(!p) return null; if(p.type==='CANVAS') return cur; cur=p; } return null; }
const bname = n => { const b=boardOf(n); return b?b.name:'?'; };
const maskNodes = doc.nodes.filter(n=>n.mask);
console.log('masks', maskNodes.length, 'types', maskNodes.reduce((a,n)=>(a[n.type]=(a[n.type]||0)+1,a),{}));
console.log('mask types', maskNodes.reduce((a,n)=>(a[n.maskType||'-']=(a[n.maskType||'-']||0)+1,a),{}));
console.log('mask samples');
for(const n of maskNodes.slice(0,12)){
  console.log(JSON.stringify({board:bname(n), name:n.name, type:n.type, maskType:n.maskType, size:n.size, fill:(n.fillPaints||[]).map(p=>({type:p.type,color:p.color&&[p.color.r,p.color.g,p.color.b,p.color.a],opacity:p.opacity})), stroke:(n.strokePaints||[]).length, effects:(n.effects||[]).map(e=>e.type), vectorNet:!!(n.vectorData&&n.vectorData.vectorNetworkBlob), fillGeom:(n.fillGeometry||[]).length}));
}
const gradientVectors = doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION') && (n.fillPaints||[]).some(p=>String(p.type).startsWith('GRADIENT')));
console.log('gradient vectors', gradientVectors.length);
for(const n of gradientVectors.slice(0,12)) console.log(JSON.stringify({board:bname(n), name:n.name, type:n.type, fills:(n.fillPaints||[]).map(p=>({t:p.type,stops:(p.stops||[]).length,strings:p.stops&&p.stops.map(s=>s.color&&`${s.position}:${(s.color.r*255|0)},${(s.color.g*255|0)},${(s.color.b*255|0)},${s.color.a}`)})), size:n.size}));
const dash = doc.nodes.filter(n=>(n.strokeDashes&&n.strokeDashes.length) || n.strokeStyle==='DASHED' || n.strokeStyle==='DOTTED');
console.log('dashed nodes', dash.length, dash.reduce((a,n)=>(a[n.type]=(a[n.type]||0)+1,a),{}));
for(const n of dash.slice(0,12)) console.log(JSON.stringify({board:bname(n), name:n.name, type:n.type, dashes:n.strokeDashes, style:n.strokeStyle, stroke:(n.strokePaints||[]).map(p=>p.type+':'+(p.color&&`${p.color.r*255|0},${p.color.g*255|0},${p.color.b*255|0}`)), w:n.strokeWeight}));
const vecEff = doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION')&&(n.effects||[]).length);
console.log('vector effects', vecEff.length);
for(const n of vecEff.slice(0,8)) console.log(JSON.stringify({board:bname(n), name:n.name, type:n.type, effects:(n.effects||[]).map(e=>({t:e.type,r:e.radius,o:e.offset,c:e.color&&[e.color.r,e.color.g,e.color.b,e.color.a]}))}));
const imgVectors = doc.nodes.filter(n=>(n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION') && (n.fillPaints||[]).some(p=>p.type==='IMAGE'));
console.log('image vectors', imgVectors.length);
