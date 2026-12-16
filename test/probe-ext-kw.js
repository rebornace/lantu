const fs = require('fs');
const path = require('path');
const dir = '../lanhu-figma-chrome-extension';
const kws = process.argv.slice(2);
for (const f of ['background.js', 'content-scripts/content.js', 'popup-content.js']) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  console.log('===== ' + f);
  for (const kw of kws) {
    let i = -1, n = 0;
    while ((i = t.indexOf(kw, i + 1)) >= 0 && n < 12) {
      console.log(`-- ${kw} @${i}: ${t.slice(Math.max(0, i - 220), i + 320).replace(/\s+/g, ' ')}`);
      n++;
    }
  }
}
