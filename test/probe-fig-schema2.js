const fs = require('fs');
const { parseFig } = require('openfig-core');
(async () => {
  const doc = await parseFig(fs.readFileSync(process.argv[2] || 'test/fixtures/medium-complex.fig'));
  const s = JSON.stringify(doc.schema);
  for (const kw of ['textDecoration', 'blendMode', 'textCase', 'TextDecoration']) {
    let i = s.indexOf(kw);
    let n = 0;
    while (i >= 0 && n < 3) {
      console.log('---', kw, i, s.slice(Math.max(0, i - 400), i + 300));
      i = s.indexOf(kw, i + 1);
      n++;
    }
  }
})();
