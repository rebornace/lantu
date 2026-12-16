const fs=require('fs');
for(const f of ['spec-results.json','import-results.json']){
  const j=JSON.parse(fs.readFileSync('test/out/'+f,'utf8'));
  console.log(f, Array.isArray(j)? j.length : Object.keys(j));
  const s=JSON.stringify(j);
  console.log('contains errors?', /error|fail/i.test(s));
}
