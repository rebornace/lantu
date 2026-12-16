const fs=require('fs');
const j=JSON.parse(fs.readFileSync('test/out/import-results.json','utf8'));
console.log(JSON.stringify(j.errors,null,1).slice(0,2000));
