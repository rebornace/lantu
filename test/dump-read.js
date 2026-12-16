const fs=require('fs');
const d=JSON.parse(fs.readFileSync('test/out/dump-board-data.json','utf8'));
const rows=d.layers.map((l,i)=>({i,d:l.depth,kind:l.kind,name:String(l.name||'').slice(0,24),x:l.x,y:l.y,w:l.w,h:l.h,parent:l.parent,clip:l.clipId||'',src:l.src?'img':'',text:(l.text&&l.text.content||'').replace(/\n/g,' ').slice(0,18)}));
console.log(rows.filter(r=>r.d<=4).map(r=>`${String(r.i).padStart(3)} d${r.d} ${r.kind.padEnd(5)} y${String(Math.round(r.y)).padStart(4)} x${String(Math.round(r.x)).padStart(3)} ${Math.round(r.w)}x${Math.round(r.h)} ${r.name} ${r.text} ${r.clip}`).join('\n'));
