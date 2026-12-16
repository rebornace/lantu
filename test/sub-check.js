/* Imports a real Figma file, opens the reported 订阅备份 3 board,
   and records how its pictures and icons render. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9801;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = "test/fixtures/large-sample.fig";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-sub-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item"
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
        errors.push(message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description || "exception");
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
      if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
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
    await sleep(900);

    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await evaluate(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '图标检查');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(900);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(250);
    await setFiles([fig]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 180; i += 1) {
      await sleep(500);
      const hidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
      if (hidden) break;
    }
    results.afterImport = await evaluate(`({
      dialogHidden: document.getElementById('pjUploadDialog').hidden,
      boards: document.querySelectorAll('.pj-board-item').length,
      boardsNamed: Array.from(document.querySelectorAll('.pj-board-item')).map(b => b.getAttribute('title')).filter(n => n && n.includes('订阅备份'))
    })`);

    /* Inspect the imported board data. */
    results.data = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      const hits = [];
      d.artboards.forEach((a, i) => {
        if ((a.name || '').includes('订阅备份')) {
          hits.push({
            i, name: a.name, page: a.page, w: a.w, h: a.h, layers: a.layers.length,
            images: a.layers.filter(l => l.src).length,
            vectors: a.layers.filter(l => l.kind === 'vector').length,
            missing: a.layers.filter(l => (l.name || '').includes('缺失')).length,
            kinds: a.layers.reduce((m, l) => { m[l.kind] = (m[l.kind] || 0) + 1; return m; }, {}),
            srcLengths: a.layers.filter(l => l.src).map(l => l.src.length),
            layerNames: a.layers.map(l => l.kind + ':' + l.name)
          });
        }
      });
      return { total: d.artboards.length, hits };
    })()`);

    /* Open it. */
    await evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.pj-board-item'));
      const row = rows.find(r => (r.getAttribute('title') || '').includes('订阅备份 3'));
      if (row) row.click();
    })()`);
    await sleep(1500);

    results.board = await evaluate(`(() => {
      const s = document.querySelector('.pj-screen');
      const imgs = Array.from(document.querySelectorAll('.pj-di-image img'));
      return {
        name: s && s.getAttribute('data-spec-name'),
        size: s && [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height)],
        layers: document.querySelectorAll('.pj-di-layer').length,
        images: imgs.length,
        loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
        broken: imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => (i.getAttribute('src') || '').slice(0, 60)),
        srcs: imgs.slice(0, 15).map(i => ({ len: (i.getAttribute('src') || '').length, head: (i.getAttribute('src') || '').slice(0, 40), w: i.naturalWidth })),
        vectors: document.querySelectorAll('.pj-di-vector').length,
        missing: document.querySelectorAll('[data-missing], .pj-di-missing').length,
        kinds: (() => { const m = {}; document.querySelectorAll('.pj-di-layer').forEach(n => { const k = n.className.replace('pj-di-layer pj-di-', '').split(' ')[0]; m[k] = (m[k] || 0) + 1; }); return m; })(),
        text: document.querySelectorAll('.pj-di-text').length,
        html: (s && s.innerHTML || '').slice(0, 1200)
      };
    })()`);
    await shot("sub-import-fit");

    /* Zoom to 100% via the zoom number button menu, then choose 100%. */
    await evaluate(`(() => {
      const items = Array.from(document.querySelectorAll('#pjSpZoomMenu button, .pj-zoom-menu button, [data-sp-zoom]'));
      const first = items.find(b => /100%/.test(b.textContent || ''));
      if (first) first.click();
      else {
        const num = document.getElementById('pjSpZoomNum');
        if (num) {
          num.click();
        }
      }
    })()`);
    await sleep(500);
    await shot("sub-import-zoom");
    results.zoom = await evaluate(`({ zoom: document.getElementById('pjSpZoomNum').textContent, html: document.querySelector('.pj-screen') && document.querySelector('.pj-screen').style.transform })`);
    results.errors = errors;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
