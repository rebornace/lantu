const fs = require('fs');
const path = require('path');
const dir = '../lanhu-figma-chrome-extension';
for (const f of ['background.js', 'content-scripts/content.js', 'popup-content.js']) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  console.log('===== ' + f + ' len=' + t.length);
  const urls = new Set();
  const re = /https?:\/\/[^\s"'`)]{6,200}/g;
  let m;
  while ((m = re.exec(t))) urls.add(m[1]);
  console.log('URLS:', [...urls].slice(0, 60).join('\n'));
  for (const kw of ['fig-kiwi', 'kiwi', '.fig', 'figma.com/api', 'render', 'getNodes', 'images', 'pluginMessage', 'postMessage', 'lanhuapp.com/api', 'upload']) {
    let i = -1, n = 0;
    while ((i = t.indexOf(kw, i + 1)) >= 0 && n < 4) {
      console.log(`-- ${kw} @${i}: ...${t.slice(Math.max(0, i - 160), i + 220).replace(/\n/g, ' ')}...`);
      n++;
    }
  }
}
