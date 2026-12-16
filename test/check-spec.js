const fs=require('fs');
const j=JSON.parse(fs.readFileSync('test/out/spec-results.json','utf8'));
console.log(JSON.stringify({errors:j.errors,problems:j.problems,at390:j.at390,at768:j.at768},null,1).slice(0,3000));
