/* Component-library spike against real files.
   It does not touch the shipped importers: it reads the raw Sketch JSON and
   openfig document to answer one question — can we reliably recover component
   masters, instances and usage before building a component library? */
const fs = require("fs");
const path = require("path");
const { unzipSync } = require("fflate");
const { parseFig } = require("openfig-core");

const fixtureDir = path.join(__dirname, "fixtures");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

function guidKey(guid) {
  return guid && guid.sessionID != null ? guid.sessionID + ":" + guid.localID : "";
}

function figmaReport(file) {
  const started = Date.now();
  const doc = parseFig(new Uint8Array(fs.readFileSync(file)));
  const parent = new Map();
  for (const [parentKey, children] of doc.childrenMap) {
    for (const child of children) parent.set(guidKey(child.guid), parentKey);
  }
  function pageOf(node) {
    let key = guidKey(node.guid);
    let guard = 0;
    while (key && guard < 80) {
      const parentKey = parent.get(key);
      if (!parentKey) break;
      const upper = doc.nodeMap.get(parentKey);
      if (upper && upper.type === "CANVAS") return upper.name || "";
      key = parentKey;
      guard += 1;
    }
    return "";
  }
  const symbols = doc.nodes.filter((node) => node.type === "SYMBOL" && node.phase !== "REMOVED");
  const instances = doc.nodes.filter((node) => node.type === "INSTANCE" && node.phase !== "REMOVED");
  const byId = new Map(symbols.map((node) => [guidKey(node.guid), node]));
  const records = new Map();
  for (const node of symbols) {
    const key = guidKey(node.guid);
    records.set(key, {
      key: "figma:" + key,
      source: "figma",
      sourceFile: path.basename(file),
      name: node.name || "",
      variants: node.variantProperties || node.componentProperties || {},
      size: node.size || null,
      page: pageOf(node),
      childCount: (doc.childrenMap.get(key) || []).length,
      usageCount: 0,
      instanceKeys: []
    });
  }
  const unresolved = [];
  for (const node of instances) {
    const target = guidKey(node.symbolData && node.symbolData.symbolID);
    const record = records.get(target);
    if (!record) {
      unresolved.push({ key: guidKey(node.guid), name: node.name || "", target });
      continue;
    }
    record.usageCount += 1;
    record.instanceKeys.push(guidKey(node.guid));
  }
  const componentSets = doc.nodes.filter((node) => node.type === "COMPONENT_SET" && node.phase !== "REMOVED");
  const list = [...records.values()];
  return {
    file: path.basename(file),
    bytes: fs.statSync(file).size,
    durationMs: Date.now() - started,
    totals: {
      symbols: symbols.length,
      instances: instances.length,
      resolvedInstances: instances.length - unresolved.length,
      unresolvedInstances: unresolved.length,
      componentSets: componentSets.length,
      componentsWithVariants: list.filter((item) => Object.keys(item.variants).length > 0).length,
      uniqueNames: new Set(list.map((item) => item.name)).size
    },
    topUsage: list.slice().sort((a, b) => b.usageCount - a.usageCount).slice(0, 8).map((item) => ({
      name: item.name, usageCount: item.usageCount, size: item.size
    })),
    sampleComponents: list.slice(0, 5),
    unresolved: unresolved.slice(0, 8)
  };
}

function readSketch(file) {
  const zip = unzipSync(new Uint8Array(fs.readFileSync(file)));
  const names = Object.keys(zip);
  const docName = names.find((name) => /(^|\/)document\.json$/.test(name));
  if (!docName) throw new Error("no document.json: " + file);
  const document = JSON.parse(Buffer.from(zip[docName]).toString("utf8"));
  const pages = [];
  for (const name of names) {
    if (!/pages\/[^/]+\.json$/.test(name)) continue;
    try {
      pages.push({ path: name, json: JSON.parse(Buffer.from(zip[name]).toString("utf8")) });
    } catch (error) { /* ignore a broken page */ }
  }
  return { document, pages };
}

function walk(layer, visit) {
  if (!layer) return;
  visit(layer);
  for (const child of layer.layers || []) walk(child, visit);
}

function addMaster(map, master, page, extra) {
  if (!master || !master.symbolID) return;
  const key = master.symbolID;
  if (!map.has(key)) {
    map.set(key, Object.assign({
      key: "sketch:" + key,
      source: "sketch",
      symbolID: key,
      name: master.name || "",
      size: master.frame ? { w: master.frame.width, h: master.frame.height } : null,
      page: page || "",
      childCount: (master.layers || []).length,
      usageCount: 0,
      instanceKeys: []
    }, extra || {}));
  }
}

function sketchReport(file) {
  const started = Date.now();
  const { document, pages } = readSketch(file);
  const masters = new Map();
  const instances = [];
  const pageNames = [];
  let localMasters = 0;
  let foreignMasters = 0;
  for (const page of pages) {
    pageNames.push(page.json.name || page.path);
    walk(page.json, (layer) => {
      if (layer._class === "symbolMaster") {
        localMasters += 1;
        addMaster(masters, layer, page.json.name, { local: true, remoteKey: "" });
      } else if (layer._class === "symbolInstance") {
        instances.push(layer);
      }
    });
  }
  for (const entry of document.foreignSymbols || []) {
    const original = entry && entry.originalMaster;
    const local = entry && entry.symbolMaster;
    [original, local].forEach((master) => {
      if (!master || master._class !== "symbolMaster") return;
      foreignMasters += 1;
      addMaster(masters, master, "", {
        local: false,
        remoteKey: original && original.symbolID ? original.symbolID : "",
        library: entry.sourceLibraryName || "",
        originalName: original && original.name || ""
      });
    });
  }
  const unresolved = [];
  for (const instance of instances) {
    const key = instance.symbolID;
    const master = masters.get(key);
    if (!master) {
      unresolved.push({
        key: instance.do_objectID || "",
        name: instance.name || "",
        target: key || "",
        reason: key ? "missing_master" : "empty_symbol_id"
      });
      continue;
    }
    master.usageCount += 1;
    master.instanceKeys.push(instance.do_objectID || "");
  }
  const list = [...masters.values()];
  return {
    file: path.basename(file),
    bytes: fs.statSync(file).size,
    durationMs: Date.now() - started,
    pages: pageNames,
    totals: {
      localMasters,
      foreignMasters,
      masterRecords: list.length,
      duplicateNames: list.length - new Set(list.map((item) => item.name)).size,
      instances: instances.length,
      resolvedInstances: instances.length - unresolved.length,
      unresolvedInstances: unresolved.length,
      emptySymbolIds: unresolved.filter((item) => item.reason === "empty_symbol_id").length,
      missingMasters: unresolved.filter((item) => item.reason === "missing_master").length,
      uniqueNames: new Set(list.map((item) => item.name)).size
    },
    topUsage: list.slice().sort((a, b) => b.usageCount - a.usageCount).slice(0, 8).map((item) => ({
      name: item.name, usageCount: item.usageCount, size: item.size
    })),
    sampleComponents: list.slice(0, 5),
    unresolved: unresolved.slice(0, 8)
  };
}

const figma = figmaReport(path.join(fixtureDir, "medium-complex.fig"));
/* The Ant Design kit is a third-party file that is not distributed with the
   repository (README, "测试"). Its checks are left out without the file. */
const hasKit = fs.existsSync(path.join(fixtureDir, "antdesign-kit.sketch"));
const sketchFiles = ["real-symbols.sketch", "real-library-symbols.sketch"].concat(hasKit ? ["antdesign-kit.sketch"] : []);
const sketch = sketchFiles.map((name) => sketchReport(path.join(fixtureDir, name)));

function kit(name, test) {
  if (!hasKit) return [name, true, true];
  return [name, test(sketch.find((entry) => entry.file === "antdesign-kit.sketch")), false];
}

const checks = [
  ["figma symbols found", figma.totals.symbols >= 1],
  ["figma instances found", figma.totals.instances >= 1],
  ["figma instances resolve to a master", figma.totals.unresolvedInstances === 0],
  ["figma component records have names", figma.sampleComponents.every((item) => item.name && item.key)],
  ["sketch real-symbols has one master and one instance", (() => {
    const item = sketch.find((entry) => entry.file === "real-symbols.sketch");
    return item.totals.masterRecords >= 1 && item.totals.instances === 1 && item.totals.resolvedInstances === 1;
  })()],
  kit("antdesign kit exposes library masters", (item) => item.totals.foreignMasters >= 40 && item.totals.masterRecords >= 40),
  kit("antdesign kit resolves real instances and classifies empty placeholders", (item) =>
    item.totals.instances >= 500 && item.totals.resolvedInstances >= 250 &&
    item.totals.emptySymbolIds >= 200 && item.totals.missingMasters === 0),
  kit("name alone is not a unique component key", (item) => item.totals.duplicateNames > 0),
  ["component names are present", sketch.every((item) => item.sampleComponents.every((entry) => entry.name && entry.key))]
];

const report = {
  generatedAt: new Date().toISOString(),
  figma,
  sketch,
  checks: checks.map(([name, ok, skipped]) => (skipped ? "skip - " : ok ? "ok   - " : "FAIL - ") + name),
  ok: checks.every(([, ok]) => ok)
};
fs.writeFileSync(path.join(outDir, "component-spike.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
