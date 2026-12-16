const fs = require('fs');
const path = require('path');
const { parseFig } = require('openfig-core');
(async () => {
  const file = process.argv[2] || path.join(__dirname, 'fixtures', 'medium-complex.fig');
  const doc = await parseFig(fs.readFileSync(file));
  const text = doc.nodes.filter((n) => n.type === 'TEXT');
  console.log('text count', text.length);
  console.log(JSON.stringify(text[0], (k, v) => (v instanceof Uint8Array ? '<bytes ' + v.length + '>' : v), 2).slice(0, 4000));
})();
