const fs = require('fs');
const path = require('path');
const dir = '../lanhu-figma-chrome-extension';
const t = fs.readFileSync(path.join(dir, 'background.js'), 'utf8');
const start = Number(process.argv[2] || 17000);
const end = Number(process.argv[3] || 23000);
const s = t.slice(start, end);
// crude prettify: insert newlines at ; { } and after , when long
let out = s.replace(/;/g, ';\n').replace(/\{/g, '{\n').replace(/\}/g, '\n}').replace(/,\s*(?=[a-zA-Z_$])/g, ',\n');
console.log(out);
