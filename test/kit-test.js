/* Uploads a real Ant Design UI kit .sketch and checks what the
   rebuilt importer produced (counts, timing, errors, screenshots). */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9793;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const file = path.join(__dirname, "fixtures", "antdesign-kit.sketch");
if (!fs.existsSync(file)) {
  console.log("test/fixtures/antdesign-kit.sketch is not in this checkout; nothing to upload (see README).");
  process.exit(0);
}
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-kit-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=qa-kit"
], { stdio: "ignore" });

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function waitForPage() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const pages = await getJson("/json/list");
      const page = pages.find((item) => item.type === "page");
      if (page) return page;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("no page");
}

(async () => {
  const results = {};
  const errors = [];
  try {
    const page = await waitForPage();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception &&
          message.params.exceptionDetails.exception.description || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map((arg) => arg.value || arg.description).join(" "));
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    function send(method, params) {
      return new Promise((resolve) => {
        const messageId = ++id;
        pending.set(messageId, resolve);
        ws.send(JSON.stringify({ id: messageId, method, params }));
      });
    }
    async function evaluate(expression) {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result && response.result.exceptionDetails) {
        throw new Error(JSON.stringify(response.result.exceptionDetails));
      }
      return response.result.result.value;
    }
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function shot(name) {
      const response = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(response.result.data, "base64"));
    }
    async function setFiles(files) {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(400);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1000);

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(300);
    await setFiles([file]);
    results.queued = await evaluate(`({
      rows: document.querySelectorAll('.pj-upload-row').length,
      state: document.querySelector('.pj-upload-row-state') && document.querySelector('.pj-upload-row-state').textContent.trim(),
      size: document.querySelector('.pj-upload-row-main span') && document.querySelector('.pj-upload-row-main span').textContent.trim()
    })`);
    await shot("kit-00-queued");
    const started = Date.now();
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    let finished = false;
    let last = null;
    for (let i = 0; i < 240; i += 1) {
      await sleep(1000);
      last = await evaluate(`({
        dialog: !document.getElementById('pjUploadDialog').hidden,
        status: document.getElementById('pjUploadStatus').textContent,
        bar: document.getElementById('pjUploadBar').style.width,
        error: document.getElementById('pjUploadError').hidden ? '' : document.getElementById('pjUploadError').textContent,
        toast: document.getElementById('pjToast').textContent,
        boards: document.querySelectorAll('.pj-imported').length
      })`);
      if (!last.dialog) { finished = true; break; }
    }
    results.parseMs = Date.now() - started;
    results.parseLast = last;
    results.finished = finished;
    await shot("kit-01-canvas");

    if (finished) {
      results.imported = await evaluate(`(() => {
        const boards = Array.from(document.querySelectorAll('.pj-imported'));
        const designs = window.__DI_DESIGNS || {};
        const totalBoards = Object.keys(designs).reduce((sum, id) => sum + designs[id].artboards.length, 0);
        const counts = { boards: boards.length, totalBoards: totalBoards,
          elements: document.querySelectorAll('.pj-imported [data-di-index]').length,
          texts: document.querySelectorAll('.pj-imported .pj-di-text').length,
          images: document.querySelectorAll('.pj-imported img').length };
        const groups = Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim());
        const toast = document.getElementById('pjToast').textContent;
        const specText = document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 500);
        const boardNames = boards.slice(0, 80).map(b => b.getAttribute('data-spec-name') + ' ' + b.style.width + 'x' + b.style.height);
        return { counts, groups, toast, specText, boardNames };
      })()`);
      await evaluate(`(() => {
        const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('典型页面') > -1);
        if (row) row.click();
      })()`);
      await sleep(800);
      await evaluate(`(() => {
        const board = Array.from(document.querySelectorAll('.pj-artboard')).find(a => {
          const t = a.querySelector('.pj-artboard-name');
          return t && /^首页/.test(t.textContent.trim());
        });
        if (!board) return;
        const world = document.getElementById('pjWorld');
        const scale = 0.62;
        world.style.transform = 'translate(' + (300 - board.offsetLeft * scale) + 'px,' +
          (86 - board.offsetTop * scale) + 'px) scale(' + scale + ')';
      })()`);
      await sleep(500);
      await shot("kit-01b-home");
      await evaluate(`(() => {
        const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('图标') > -1);
        if (row) row.click();
      })()`);
      await sleep(800);
      await evaluate(`(() => {
        const board = document.querySelector('.pj-artboard');
        if (!board) return;
        const world = document.getElementById('pjWorld');
        const scale = 0.36;
        world.style.transform = 'translate(' + (300 - board.offsetLeft * scale) + 'px,' +
          (86 - board.offsetTop * scale) + 'px) scale(' + scale + ')';
      })()`);
      await sleep(500);
      await shot("kit-01c-icons");
      await evaluate(`(() => {
        const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('典型页面') > -1);
        if (row) row.click();
      })()`);
      await sleep(800);
      await evaluate(`(() => {
        const board = Array.from(document.querySelectorAll('.pj-artboard')).find(a => {
          const t = a.querySelector('.pj-artboard-name');
          return t && /^首页/.test(t.textContent.trim());
        });
        if (!board) return;
        const world = document.getElementById('pjWorld');
        const scale = 0.62;
        world.style.transform = 'translate(' + (300 - board.offsetLeft * scale) + 'px,' +
          (86 - board.offsetTop * scale) + 'px) scale(' + scale + ')';
      })()`);
      results.layerAudit = await evaluate(`(() => {
        const designs = window.__DI_DESIGNS || {};
        const design = designs[Object.keys(designs)[0]];
        if (!design) return null;
        const audit = {};
        for (const wanted of design.artboards.map((item) => item.name).filter((name) => /^(Cover$|Icon$|首页|DataEntry)/.test(name))) {
          const art = design.artboards.find(a => a.name === wanted);
          if (!art) { audit[wanted] = null; continue; }
          const kinds = {};
          const fallbacks = [];
          let images = 0;
          for (const layer of art.layers) {
            kinds[layer.kind] = (kinds[layer.kind] || 0) + 1;
            if (layer.kind === 'image') images += 1;
            if (layer.kind === 'shape' && layer.fill && layer.fill.hex === '#F2F4F7' && !layer.placeholder) fallbacks.push(layer);
          }
          const vectors = art.layers.filter(l => l.kind === 'vector');
          audit[wanted] = {
            size: [art.width, art.height], layers: art.layers.length, kinds, images,
            fallbackCount: fallbacks.length,
            vectors: vectors.length,
            vectorNone: vectors.filter(l => (l.svg || '').indexOf('fill="none"') > -1).length,
            vectorEmpty: vectors.filter(l => !l.svg || l.svg.replace(/<defs>[\\s\\S]*<\\/defs>/g, '').trim() === '').length,
            zeroPaths: vectors.filter(l => /[dD]="[^"]*"[^>]*M 0 0 L 0 0/.test(l.svg || '')).length
          };
        }
        const shapeEls = Array.from(document.querySelectorAll('.pj-imported .pj-di-shape'));
        audit.dom = {
          shapes: shapeEls.length,
          fallback: shapeEls.filter(el => (el.style.background || '').indexOf('rgb(242, 244, 247)') > -1).length,
          svg: document.querySelectorAll('.pj-imported svg.pj-di-vector').length
        };
        return audit;
      })()`);
      await evaluate(`document.querySelector('[data-spec-tab-switch="handoff"]').click()`);
      await sleep(500);
      results.handoff = await evaluate(`({
        meta: document.querySelector('.pj-handoff-meta') && document.querySelector('.pj-handoff-meta').textContent.replace(/\\s+/g,' ').trim(),
        colors: Array.from(document.querySelectorAll('.pj-handoff-swatch b')).map(n => n.textContent.trim()).slice(0, 12),
        types: Array.from(document.querySelectorAll('.pj-handoff-type span')).map(n => n.textContent.trim()).slice(0, 8)
      })`);
      await shot("kit-02-handoff");
    }

    await send("Page.reload", { ignoreCache: true });
    await sleep(4000);
    results.persisted = await evaluate(`({
      boards: document.querySelectorAll('.pj-imported').length,
      texts: document.querySelectorAll('.pj-imported .pj-di-text').length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim())
    })`);
    await shot("kit-04-reload");

    results.errors = errors;
    const problems = [];
    if (!results.finished) problems.push("upload did not finish");
    if (!results.imported || results.imported.counts.totalBoards !== 72) problems.push("expected 72 artboards");
    if (!results.persisted || results.persisted.boards < 1) problems.push("artboards were not restored after reload");
    if (!results.layerAudit || !results.layerAudit.Icon || results.layerAudit.Icon.vectors < 500) problems.push("icon vectors missing");
    if (results.layerAudit && results.layerAudit.Cover && results.layerAudit.Cover.zeroPaths > 0) problems.push("zero-coordinate paths remain");
    if (errors.length) problems.push("console errors: " + errors.join(" | "));
    results.problems = problems;
    fs.writeFileSync(path.join(outDir, "kit-results.json"), JSON.stringify(results, null, 2));
    if (problems.length) {
      console.error("KIT CHECK FAILED: " + problems.join("; "));
      process.exitCode = 1;
    }
    console.log("done: " + path.join(outDir, "kit-results.json"));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
