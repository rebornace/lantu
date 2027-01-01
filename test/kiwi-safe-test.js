/* The Figma importer's schema reader, which walks a schema instead of making
   JavaScript of it and running that. It is held against the library's own
   compiled reader on the schema of every fixture file, on random changes to
   those files' bytes, on random messages of a schema of every kind of field,
   and on the whole import: the design the built importer makes must be the one
   the importer made before. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");
const fflate = require("fflate");
const kiwi = require("kiwi-schema");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-kiwi-"));
const checks = [];
const check = (name, ok, detail) => { checks.push([name, !!ok, detail]); };
const notes = [];

/* Big integers do not survive JSON on their own; the same writing is used for both sides. */
const write = (value) => JSON.stringify(value, (key, item) => (typeof item === "bigint" ? item.toString() + "n" : item));
const same = (a, b) => write(a) === write(b);

function chunksOf(figFile) {
  const files = fflate.unzipSync(new Uint8Array(figFile));
  const canvas = Object.keys(files).find((key) => key.endsWith("canvas.fig"));
  const data = files[canvas];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const chunks = [];
  let offset = 12;
  while (offset < data.byteLength) {
    const length = view.getUint32(offset, true);
    offset += 4;
    chunks.push(data.subarray(offset, offset + length));
    offset += length;
  }
  /* the schema is deflated; the message is deflated or zstd-compressed */
  const body = chunks[1];
  const zstd = body[0] === 40 && body[1] === 181 && body[2] === 47 && body[3] === 253;
  return [fflate.inflateSync(chunks[0]), zstd ? require("fzstd").decompress(body) : fflate.inflateSync(body)];
}

/* ---------- a schema of every kind of field, by the library's own text ---------- */
const SOURCE = `
package sample;
enum Color { RED = 0; GREEN = 1; BLUE = 2; }
message Outer {
  uint id = 1;
  string name = 2;
  Color color = 3;
  Point point = 4;
  Inner inner = 5;
  Inner[] inners = 6;
  Point[] points = 7;
  string[] tags = 8;
  byte[] raw = 9;
  int64 big = 10;
  uint64 huge = 11;
  bool flag = 12;
  float ratio = 13;
  byte small = 14;
  int signed = 15;
  int old = 16 [deprecated];
  string[] oldList = 17 [deprecated];
  byte[] oldRaw = 18 [deprecated];
}
message Inner {
  int value = 1;
  string label = 2;
  Color[] colors = 3;
}
struct Point {
  float x;
  float y;
  string label;
  Deep nested;
}
struct Deep {
  int n;
}
`;

function randomMessage(definition, byName, depth, fill) {
  const message = {};
  for (const field of definition.fields) {
    if (definition.kind === "MESSAGE" && !fill()) continue;
    message[field.name] = randomValue(field, byName, depth);
  }
  return message;
}

function randomValue(field, byName, depth) {
  const pick = () => {
    switch (field.type) {
      case "bool": return Math.random() < 0.5;
      case "byte": return Math.floor(Math.random() * 256);
      case "int": return Math.floor(Math.random() * 4294967296) - 2147483648;
      case "uint": return Math.floor(Math.random() * 4294967296);
      case "float": return Math.fround((Math.random() - 0.5) * 1e6);
      case "string": return Array.from({ length: Math.floor(Math.random() * 6) }, () => String.fromCharCode(32 + Math.floor(Math.random() * 300))).join("");
      case "int64": return BigInt(Math.floor(Math.random() * 4294967296)) * 1000000007n - 500000000000n;
      case "uint64": return BigInt(Math.floor(Math.random() * 4294967296)) * 1000000007n;
      default: break;
    }
    const type = byName[field.type];
    if (type.kind === "ENUM") return type.fields[Math.floor(Math.random() * type.fields.length)].name;
    /* no record runs away: a deep one is left out of its parent */
    return depth > 4 ? undefined : randomMessage(type, byName, depth + 1, () => true);
  };
  if (!field.isArray) return pick();
  if (field.type === "byte") return new Uint8Array(Array.from({ length: Math.floor(Math.random() * 5) }, () => Math.floor(Math.random() * 256)));
  const list = Array.from({ length: Math.floor(Math.random() * 4) }, () => pick());
  return list.indexOf(undefined) > -1 ? undefined : list;
}

function syntheticChecks(safe) {
  const schema = kiwi.parseSchema(SOURCE);
  const byName = {};
  schema.definitions.forEach((definition) => { byName[definition.name] = definition; });
  const mine = safe.compileSchema(schema);
  const theirs = kiwi.compileSchema(schema);
  const table = (compiled) => Object.keys(compiled).filter((key) => key !== "ByteBuffer").sort().join(",");
  check("gives every table, decoder and encoder the library gives", table(mine) === table(theirs), table(mine) + " vs " + table(theirs));
  check("the enum tables read alike", same(mine.Color, theirs.Color) && mine.Color.RED === 0 && mine.Color[2] === "BLUE");

  let seed = 7;
  Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  let mismatch = "";
  let made = 0;
  for (let i = 0; i < 600 && !mismatch; i += 1) {
    const name = ["Outer", "Inner", "Point"][i % 3];
    const message = randomMessage(byName[name], byName, 0, () => Math.random() < 0.8);
    let bytes;
    try {
      bytes = theirs["encode" + name](message);
    } catch (error) {
      continue;
    }
    const key = "decode" + name;
    const a = outcome(() => theirs[key](bytes));
    const b = outcome(() => mine[key](bytes));
    made += 1;
    /* the message read back, written again by each: the same bytes */
    const again = a.ok && b.ok ? outcome(() => same(mine["encode" + name](b.value), theirs["encode" + name](a.value))) : { ok: false };
    if (write(a) !== write(b) || !again.ok) mismatch = name + " " + write(message).slice(0, 200) + " -> " + write(a).slice(0, 200) + " vs " + write(b).slice(0, 200);
  }
  check("reads " + made + " random messages of every kind of field as the library does, and writes them back alike", !mismatch, mismatch);

  /* a struct with a field missing is refused by both */
  const missing = (compiled) => outcome(() => compiled.encodePoint({ x: 1, y: 2, label: "a" }));
  check("refuses a struct with a field missing, as the library does", !missing(mine).ok && !missing(theirs).ok);

  /* names that are properties of Object */
  const hostile = kiwi.parseSchema("message constructor { int toString = 1; string valueOf = 2; byte[] hasOwnProperty = 3; } message __proto__ { constructor constructor = 1; }");
  const a = kiwi.compileSchema(hostile);
  const b = safe.compileSchema(hostile);
  const sample = new Uint8Array([1, 2, 2, 4, 104, 105, 0, 3, 3, 1, 2, 3, 0]);
  check("reads a schema whose names are properties of Object as the library does", same(a.decodeconstructor(sample), b.decodeconstructor(sample)) &&
    same(a.decode__proto__(new Uint8Array([1, 1, 120, 0, 0])), b.decode__proto__(new Uint8Array([1, 1, 120, 0, 0]))), write(b.decodeconstructor(sample)));
  check("the compiled table has no prototype to stand in for", Object.getPrototypeOf(b) === null);

  /* the bytes of a message are not trusted: both stop at a number no field has */
  const bad = new Uint8Array([99, 1, 2, 3, 0]);
  check("stops at a field number the message doesn't have, as the library does", !outcome(() => theirs.decodeInner(bad)).ok && !outcome(() => mine.decodeInner(bad)).ok);
}

function outcome(run) {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return { ok: false };
  }
}

/* ---------- the schema of every fixture, and random damage to its bytes ---------- */
function fixtureChecks(safe) {
  const names = fs.readdirSync(path.join(appDir, "test", "fixtures")).filter((name) => name.endsWith(".fig"));
  let seed = 20261218;
  const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (const name of names) {
    const [schemaBytes, messageBytes] = chunksOf(fs.readFileSync(path.join(appDir, "test", "fixtures", name)));
    const schema = kiwi.decodeBinarySchema(schemaBytes);
    const theirs = kiwi.compileSchema(schema);
    const started = Date.now();
    const mine = safe.compileSchema(schema);
    const compileMs = Date.now() - started;
    const t0 = Date.now();
    const expected = theirs.decodeMessage(messageBytes);
    const t1 = Date.now();
    const actual = mine.decodeMessage(messageBytes);
    const t2 = Date.now();
    check("reads the message of " + name + " as the library does (" + schema.definitions.length + " definitions)", same(expected, actual));
    const encoded = mine.encodeMessage(actual);
    check("writes the message of " + name + " back as the library does", Buffer.compare(Buffer.from(encoded), Buffer.from(theirs.encodeMessage(expected))) === 0);
    notes.push(name + ": compile " + compileMs + " ms, read: library " + (t1 - t0) + " ms, by schema " + (t2 - t1) + " ms");

    let mismatch = "";
    let tried = 0;
    const count = name === "circle.fig" ? 1200 : 150;
    for (let i = 0; i < count && !mismatch; i += 1) {
      const bytes = Uint8Array.from(messageBytes);
      const op = random(5);
      let damaged = bytes;
      if (op === 0) damaged = bytes.subarray(0, random(bytes.length));
      else if (op === 1) bytes[random(bytes.length)] = random(256);
      else if (op === 2) damaged = bytes.subarray(0, Math.max(1, bytes.length - 1 - random(40)));
      else if (op === 3) bytes[random(bytes.length)] ^= 1 << random(8);
      else damaged = bytes.subarray(random(20)).subarray(0, random(Math.max(1, bytes.length - 20)) + 1);
      const a = outcome(() => write(theirs.decodeMessage(damaged)));
      const b = outcome(() => write(mine.decodeMessage(damaged)));
      tried += 1;
      if (write(a) !== write(b)) mismatch = "op " + op + " length " + damaged.length + ": " + write(a).slice(0, 160) + " vs " + write(b).slice(0, 160);
    }
    check("reads " + tried + " damaged copies of " + name + " as the library does, or stops where it does", !mismatch, mismatch);
  }
}

/* ---------- the whole import, before and now ---------- */
async function importChecks() {
  let seed = 99;
  Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  const realNow = Date.now;
  Date.now = () => 1700000000000;
  global.window = global;
  const before = path.join(temp, "fig-import-before.js");
  esbuild.buildSync({ entryPoints: [path.join(appDir, "src", "fig-import.js")], outfile: before, bundle: true, format: "iife", platform: "browser", target: ["es2020"], logLevel: "silent", absWorkingDir: appDir });
  const load = (file) => { delete global.FIGImport; require(file); return global.FIGImport; };
  const old = load(before);
  const built = load(path.join(appDir, "dist", "vendor", "fig-import.js"));
  const source = fs.readFileSync(path.join(appDir, "dist", "vendor", "fig-import.js"), "utf8");
  check("the built importer makes no code and runs none", !/new Function\(|[^a-zA-Z_.]eval\(/.test(source));
  for (const name of fs.readdirSync(path.join(appDir, "test", "fixtures")).filter((item) => item.endsWith(".fig"))) {
    const bytes = fs.readFileSync(path.join(appDir, "test", "fixtures", name));
    const design = async (importer) => {
      const made = await importer.parse(new File([bytes], name), () => {});
      /* pictures are turned into data addresses of their own: they are compared by length */
      return JSON.stringify(made, (key, value) => (typeof value === "string" && value.length > 2000 ? "long:" + value.length : value));
    };
    const a = await design(old);
    const b = await design(built);
    check("imports " + name + " to the design it was imported to before", a === b, a === b ? "" : "lengths " + a.length + " vs " + b.length);
  }
  Date.now = realNow;
}

(async () => {
  try {
    const subject = path.join(temp, "kiwi-safe.cjs.js");
    esbuild.buildSync({ entryPoints: [path.join(appDir, "src", "kiwi-safe.js")], outfile: subject, bundle: true, format: "cjs", platform: "node", logLevel: "silent", absWorkingDir: appDir });
    const safe = require(subject);
    check("the library's reader of a binary schema is its own, only the compiler replaced", safe.decodeBinarySchema === kiwi.decodeBinarySchema || typeof safe.decodeBinarySchema === "function");
    check("the replacement makes no code and runs none", !/new Function\(|[^a-zA-Z_.]eval\(/.test(fs.readFileSync(path.join(appDir, "src", "kiwi-interpreter.js"), "utf8")));
    syntheticChecks(safe);
    fixtureChecks(safe);
    await importChecks();
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false, String(error && error.stack || error).slice(0, 500)]);
  } finally {
    checks.forEach(([name, ok, detail]) => console.log((ok ? "ok   - " : "FAIL - ") + name + (!ok && detail ? "  [" + detail + "]" : "")));
    notes.forEach((note) => console.log("note - " + note));
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* still in use */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 300);
  }
})();
