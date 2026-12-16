import fs from "node:fs";
import { parseFig } from "openfig-core";
const doc = parseFig(new Uint8Array(fs.readFileSync("test/fixtures/large-sample.fig")));
let nonUniform=0, samples=[];
for(const n of doc.nodes){
  const a=[n.rectangleTopLeftRadius,n.rectangleTopRightRadius,n.rectangleBottomRightRadius,n.rectangleBottomLeftRadius].map(Number);
  const set=a.filter(v=>v>0);
  if(set.length && new Set(a).size>1){ nonUniform++; if(samples.length<8) samples.push({name:n.name,type:n.type,a,corner:n.cornerRadius}); }
}
console.log('non-uniform radii',nonUniform, samples);
// arcs / donuts
const arc=doc.nodes.filter(n=>n.arcData); console.log('arcData',arc.length,arc.slice(0,3).map(n=>({name:n.name,type:n.type,arc:n.arcData})));
