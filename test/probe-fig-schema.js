const fs = require('fs');
const { parseFig } = require('openfig-core');
(async () => {
  const doc = await parseFig(fs.readFileSync(process.argv[2] || 'test/fixtures/medium-complex.fig'));
  const texts = [];
  const walk = (v, depth = 0) => {
    if (!v || depth > 3) return;
    if (v instanceof Uint8Array) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (/decor|underline|blend|case/i.test(k)) texts.push(k);
        walk(v[k], depth + 1);
      }
    }
  };
  walk(doc);
  console.log([...new Set(texts)]);
  console.log('schema type count', doc.schema && doc.schema.length);
  const schemaText = JSON.stringify(doc.schema);
  for (const kw of ['textDecoration', 'blendMode', 'textCase', 'underline']) {
    console.log(kw, schemaText.indexOf(kw));
  }
})();
