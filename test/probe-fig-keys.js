const fs = require('fs');
const path = require('path');
const { parseFig } = require('openfig-core');
(async () => {
  const file = process.argv[2] || path.join(__dirname, 'fixtures', 'medium-complex.fig');
  const doc = await parseFig(fs.readFileSync(file));
  const nodes = doc.nodes || [];
  let shown = 0;
  const textKeys = new Set();
  const allKeys = new Set();
  for (const n of nodes) {
    if (n.type === 'TEXT') {
      Object.keys(n).forEach((k) => textKeys.add(k));
      if (shown < 2) {
        console.log('TEXT NODE', n.name);
        console.log(Object.keys(n).join(', '));
        console.log(JSON.stringify({ fontSize: n.fontSize, fontName: n.fontName, textDecoration: n.textDecoration, textCase: n.textCase, blendMode: n.blendMode, textData: n.textData && { keys: Object.keys(n.textData), chars: n.textData.characters.slice(0, 30) } }, null, 2));
        shown++;
      }
    }
    Object.keys(n).forEach((k) => allKeys.add(k));
  }
  console.log('TEXT KEYS', [...textKeys].join(', '));
  console.log('HAS blendMode', allKeys.has('blendMode'), 'HAS textDecoration', allKeys.has('textDecoration'), 'HAS textCase', allKeys.has('textCase'));
  const sample = nodes.find((n) => n.blendMode && n.blendMode !== 'NORMAL');
  if (sample) console.log('blend sample', sample.type, sample.name, sample.blendMode);
})();
