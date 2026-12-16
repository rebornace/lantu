const fs=require('fs');
const d=JSON.parse(fs.readFileSync('test/out/dump-board-data.json','utf8'));
d.layers.forEach((l,i)=>{ if(i>=107&&i<=140) console.log(i,'d'+l.depth,l.kind,String(l.name||'').slice(0,24),'x'+Math.round(l.x),'y'+Math.round(l.y),Math.round(l.w)+'x'+Math.round(l.h),'parent',l.parent,'src',l.src?String(l.src).slice(0,40):'', 'fill',l.fill&&l.fill.hex||''); });
