const fs=require('fs');
const clips=JSON.parse(fs.readFileSync('test/out/dump-board-clips.json','utf8'));
clips.slice(0,8).forEach((c,i)=>console.log(i,JSON.stringify(c)));
