const fs=require('fs');
const {parseFig}=require('openfig-core');
for(const f of ['test/fixtures/medium-complex.fig','test/fixtures/circle.fig','test/fixtures/openfigs.fig']){
  try{
    const doc=parseFig(new Uint8Array(fs.readFileSync(f)));
    const nodes=doc.nodes||[];
    const masks=nodes.filter(n=>n.mask);
    const vecs=nodes.filter(n=>n.type==='VECTOR'||n.type==='BOOLEAN_OPERATION');
    const counts={};
    nodes.forEach(n=>{counts[n.type]=(counts[n.type]||0)+1});
    console.log(f,'nodes',nodes.length,'masks',masks.length,'vectors',vecs.length);
    console.log('types',counts);
    console.log('mask samples',masks.slice(0,8).map(n=>({type:n.type,name:n.name,fills:n.fillPaints&&n.fillPaints.map(p=>p.type),maskType:n.maskType,hasNet:!!(n.vectorData&&n.vectorData.vectorNetworkBlob),size:n.size})));
    console.log('vector sample',vecs.slice(0,3).map(n=>({type:n.type,name:n.name,fills:n.fillPaints&&n.fillPaints.map(p=>p.type),strokes:n.strokePaints&&n.strokePaints.map(p=>p.type),net:!!(n.vectorData&&n.vectorData.vectorNetworkBlob)})));
  }catch(e){console.log(f,'ERR',e.message)}
}
