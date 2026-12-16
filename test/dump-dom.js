const fs=require('fs');
const dom=JSON.parse(fs.readFileSync('test/out/dump-board-dom.json','utf8'));
for(const el of dom){ const i=Number(el.i); if((i>=94&&i<=108)||(i>=0&&i<=3)) console.log(JSON.stringify(el)); }
