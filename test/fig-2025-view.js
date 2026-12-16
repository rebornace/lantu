/* Opens a rich board from a real file and checks the annotation
   spacing lines around a selected layer. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9799;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = "test/fixtures/large-sample.fig";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-figview-${Date.now()}`,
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
      setter.call(el, '真实文件检查');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(900);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(250);
    await setFiles([fig]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 120; i += 1) {
      await sleep(500);
      const hidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
      if (hidden) break;
    }
    results.afterImport = await evaluate(`({
      dialogs: document.getElementById('pjUploadDialog').hidden,
      boards: document.querySelectorAll('.pj-board-item').length,
      group: document.querySelector('.pj-group-name') && document.querySelector('.pj-group-name').textContent,
      layers: document.querySelectorAll('.pj-di-layer').length
    })`);

    results.srcBoards = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      return d.artboards.map((a, i) => ({ i, name: a.name, page: a.page, src: a.layers.filter(l => l.src).length, total: a.layers.length }))
        .filter(b => b.src).sort((a, b) => b.src - a.src).slice(0, 12);
    })()`);

    /* Open the richest board with pictures and masks on this page. */
    const pick = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      let best = null;
      d.artboards.forEach((a, i) => {
        if (a.page !== (process.env.FIG_PAGE || '页面 1')) return;
        const clips = a.layers.filter(l => l.kind === 'clip').length;
        const srcs = a.layers.filter(l => l.src).length;
        const score = clips * 2 + srcs;
        if (!best || score > best.score) best = { i, name: a.name, clips, srcs, score };
      });
      return best;
    })()`);
    results.pick = pick;
    await evaluate(`(() => {
      const name = ${JSON.stringify(String(pick.name))};
      const rows = Array.from(document.querySelectorAll('.pj-board-item'));
      const row = rows.find(r => r.getAttribute('title') === name) || rows[0];
      if (row) row.click();
    })()`);
    await sleep(1800);
    results.board = await evaluate(`(() => {
      const s = document.querySelector('.pj-screen');
      const imgs = Array.from(document.querySelectorAll('.pj-di-image img'));
      return {
        name: s && s.getAttribute('data-spec-name'),
        size: s && [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height)],
        layers: document.querySelectorAll('.pj-di-layer').length,
        images: imgs.length,
        loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
        clips: document.querySelectorAll('.pj-di-clip').length,
        bgs: document.querySelectorAll('[data-di-bg]').length,
        kinds: (() => { const m = {}; document.querySelectorAll('.pj-di-layer').forEach(n => { const k = n.className.replace('pj-di-layer pj-di-', ''); m[k] = (m[k] || 0) + 1; }); return m; })(),
        data: (() => {
          const d = Object.values(window.__DI_DESIGNS)[0];
          const s = document.querySelector('.pj-screen');
          const a = d && d.artboards[Number(s.getAttribute('data-artboard'))];
          if (!a) return null;
          return {
            withSrc: a.layers.filter(l => l.src).length,
            withFill: a.layers.filter(l => l.fill).length,
            clip: a.layers.filter(l => l.kind === 'clip').length,
            kinds: a.layers.reduce((m, l) => { m[l.kind] = (m[l.kind] || 0) + 1; return m; }, {})
          };
        })(),
        parents: document.querySelectorAll('[data-spec-parent]').length,
        zoom: document.getElementById('pjSpZoomNum').textContent,
        target: ${JSON.stringify(String(pick.name))}
      };
    })()`);
    await shot("2025-rich-fit");

    /* Zoom so the page is readable. */
    await evaluate(`(() => {
      const btn = document.getElementById('pjSpZoom');
      if (btn) btn.click();
    })()`);
    await sleep(300);
    await shot("2025-zoom-menu");
    await evaluate(`(() => {
      const items = Array.from(document.querySelectorAll('[data-sp-zoom], .pj-sp-zoom-item, button'));
      const fit = items.find(b => /适应|100%/.test(b.textContent || ''));
      if (fit) fit.click();
    })()`);
    await sleep(500);

    /* Select an image layer and look at the measurement pills. */
    results.selection = await evaluate(`(() => {
      const img = document.querySelector('.pj-di-image') || document.querySelector('.pj-di-text') || document.querySelector('.pj-di-layer');
      if (!img) return null;
      img.click();
      const overlays = document.querySelectorAll('.pj-spec-overlay');
      return { clicked: img.getAttribute('data-spec-name'), overlayCount: overlays.length };
    })()`);
    await sleep(600);
    results.measure = await evaluate(`(() => {
      const labels = Array.from(document.querySelectorAll('.pj-spec-mlabel')).map(n => n.textContent);
      const related = document.querySelectorAll('.pj-spec-related').length;
      const drawer = document.getElementById('pjSpec');
      const rows = Array.from(document.querySelectorAll('.pj-spec-row')).map(n => n.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 12);
      return {
        labels,
        related,
        drawerOpen: drawer && !drawer.hidden,
        rows,
        selected: document.querySelector('.pj-spec-selected') && !document.querySelector('.pj-spec-selected').hidden
      };
    })()`);
    await shot("2025-measure-image");

    /* Also check a text layer, the case the person reported. */
    results.textSelection = await evaluate(`(() => {
      const t = Array.from(document.querySelectorAll('.pj-di-text')).find(n => (n.textContent || '').trim().length > 2);
      if (!t) return null;
      t.click();
      return t.getAttribute('data-spec-name');
    })()`);
    await sleep(700);
    results.textMeasure = await evaluate(`(() => {
      return {
        labels: Array.from(document.querySelectorAll('.pj-spec-mlabel')).map(n => n.textContent),
        parentName: (() => { const s = document.querySelector('.pj-spec-selected'); return s ? s.getAttribute('aria-label') : null; })(),
        drawerRows: Array.from(document.querySelectorAll('.pj-spec-row')).map(n => n.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 16)
      };
    })()`);
    await shot("2025-measure-text");

    /* Left layer list should show the real hierarchy. */
    results.layerList = await evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.pj-sp-layer-row')).map(n => ({ text: n.textContent.trim(), pad: n.style.paddingLeft }));
      return { count: rows.length, first: rows.slice(0, 12) };
    })()`);
    await shot("2025-layer-list");

    results.scroll = await evaluate(`({ sw: document.documentElement.scrollWidth, vw: innerWidth })`);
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
