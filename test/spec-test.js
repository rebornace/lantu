/* Drives the rebuilt annotation page and real PSD / Figma / Sketch uploads. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9796;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-spec-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"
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
  const results = { uploads: {} };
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
    async function viewport(width, height) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      await evaluate(`window.dispatchEvent(new Event('resize'))`);
      await sleep(900);
    }
    async function upload(file, pid) {
      await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=" + pid });
      await sleep(1800);
      await evaluate(`document.querySelector('[data-tool="image"]').click()`);
      await sleep(300);
      await setFiles([file]);
      const started = Date.now();
      await evaluate(`document.getElementById('pjUploadStart').click()`);
      let last = null;
      for (let i = 0; i < 180; i += 1) {
        await sleep(1000);
        last = await evaluate(`({
          dialog: !document.getElementById('pjUploadDialog').hidden,
          status: document.getElementById('pjUploadStatus').textContent,
          error: document.getElementById('pjUploadError').hidden ? '' : document.getElementById('pjUploadError').textContent,
          boards: document.querySelectorAll('.pj-imported').length,
          specOpen: document.getElementById('projectPage').classList.contains('pj-spec-page')
        })`);
        if (!last.dialog) break;
      }
      const info = await evaluate(`(() => {
        const designs = window.__DI_DESIGNS || {};
        const design = Object.keys(designs).map(k => designs[k])[0] || null;
        return {
          boards: document.querySelectorAll('.pj-imported').length,
          designBoards: design ? design.artboards.length : 0,
          layers: design ? design.artboards.reduce((n,a) => n + a.layers.length, 0) : 0,
          texts: design ? design.artboards.reduce((n,a) => n + a.layers.filter(l => l.kind === 'text').length, 0) : 0,
          images: design ? design.artboards.reduce((n,a) => n + a.layers.filter(l => l.src).length, 0) : 0,
          format: design ? design.format : '',
          warnings: design ? design.warnings : '',
          specOpen: document.getElementById('projectPage').classList.contains('pj-spec-page'),
          specText: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 260),
          boardName: document.getElementById('pjSpCrumbText').textContent,
          panelDevice: document.getElementById('pjSpecDevice').textContent,
          panelSize: document.getElementById('pjSpecDeviceSize').textContent,
          quick: document.getElementById('pjSpecQuick').textContent.replace(/\\s+/g,' ').trim()
        };
      })()`);
      info.parseMs = Date.now() - started;
      info.last = last;
      return info;
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1600);

    /* annotation page */
    await evaluate(`document.getElementById('pjSpecBtn').click()`);
    await sleep(900);
    results.specEntered = await evaluate(`({
      page: document.getElementById('projectPage').className,
      head: !document.getElementById('pjSpHead').hidden,
      header: document.getElementById('pjSpHead').getBoundingClientRect().height,
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
      canvas: (() => { const r = document.getElementById('pjCanvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
      crumb: document.getElementById('pjSpCrumbText').textContent,
      device: document.getElementById('pjSpecDevice').textContent,
      size: document.getElementById('pjSpecDeviceSize').textContent,
      body: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 500),
      hasOldChrome: (() => { const h = document.getElementById('pjHead'); return !!h && getComputedStyle(h).display !== 'none'; })()
    })`);
    await shot("spec-01-empty-1440");

    await evaluate(`(() => {
      const el = document.querySelector('.pj-screen [data-spec-name], .pj-screen [data-spec-kind]');
      if (el) el.click();
    })()`);
    await sleep(600);
    results.selected = await evaluate(`({
      panel: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 600),
      selected: !!document.querySelector('.pj-spec-box.pj-spec-selected:not([hidden])'),
      measures: document.querySelectorAll('.pj-spec-mlabel').length,
      sizes: document.querySelectorAll('.pj-sp-size').length,
      selectedBox: (() => { const b = document.querySelector('.pj-spec-box.pj-spec-selected'); return b ? { w: b.style.width, h: b.style.height } : null; })(),
      fields: document.querySelectorAll('#pjSpecBody [data-copy]').length
    })`);
    await shot("spec-02-selected-1440");

    const hoverPoint = await evaluate(`(() => {
      const selected = document.querySelector('.pj-spec-box.pj-spec-selected');
      const els = Array.from(document.querySelectorAll('.pj-screen [data-spec-name]'));
      const target = els.find(el => {
        const r = el.getBoundingClientRect();
        if (!selected) return r.width > 20 && r.height > 10;
        const s = selected.getBoundingClientRect();
        return r.width > 20 && r.height > 10 && (r.top > s.bottom + 4 || r.bottom < s.top - 4);
      });
      if (!target) return null;
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 30)), y: Math.round(r.top + Math.min(r.height / 2, 20)) };
    })()`);
    if (hoverPoint) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hoverPoint.x, y: hoverPoint.y, button: "none" });
    await sleep(600);
    results.hover = await evaluate(`({
      hover: !!document.querySelector('.pj-spec-box.pj-spec-hover:not([hidden])'),
      labels: Array.from(document.querySelectorAll('.pj-spec-mlabel')).map(n => n.textContent)
    })`);
    await shot("spec-03-measure-1440");

    await evaluate(`(() => {
      const copy = document.querySelector('#pjSpecBody [data-copy]');
      if (copy) copy.click();
    })()`);
    await sleep(1200);
    results.copyToast = await evaluate(`document.getElementById('pjToast').textContent`);
    await evaluate(`(() => {
      const pill = document.querySelector('.pj-sp-size, .pj-spec-mlabel');
      if (pill) pill.click();
    })()`);
    await sleep(1200);
    results.pillToast = await evaluate(`document.getElementById('pjToast').textContent`);

    await evaluate(`document.querySelector('[data-spec-tab-switch="layers"]').click()`);
    await sleep(400);
    results.layersTab = await evaluate(`({
      rows: document.querySelectorAll('#pjSpecBody .pj-sp-layer-row').length,
      back: !!document.querySelector('#pjSpecBody .pj-sp-return')
    })`);
    await evaluate(`document.querySelector('#pjSpecBody .pj-sp-layer-row:nth-child(5)')?.click()`);
    await sleep(500);
    results.layerPick = await evaluate(`document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 200)`);
    await shot("spec-04-layers-1440");

    await viewport(768, 900);
    await shot("spec-05-768");
    results.at768 = await evaluate(`({
      head: document.getElementById('pjSpHead').getBoundingClientRect().height,
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height }; })(),
      canvas: (() => { const c = document.getElementById('pjCanvas'); return { w: c.clientWidth, h: c.clientHeight }; })(),
      frame: (() => { const f = document.getElementById('pjWorld').firstElementChild; return f ? { w: f.offsetWidth, h: f.offsetHeight } : null; })(),
      board: (() => { const b = document.querySelector('.pj-screen'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
      transform: document.getElementById('pjWorld').style.transform,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth
    })`);
    await viewport(390, 900);
    await shot("spec-06-390");
    results.at390 = await evaluate(`({
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })(),
      collapsed: document.getElementById('pjSpec').classList.contains('is-collapsed'),
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth
    })`);
    await evaluate(`document.getElementById('pjSpecGrab').click()`);
    await sleep(500);
    results.at390Collapsed = await evaluate(`({
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })(),
      collapsed: document.getElementById('pjSpec').classList.contains('is-collapsed'),
      boardScale: document.getElementById('pjWorld').style.transform
    })`);
    await shot("spec-06b-390-collapsed");
    await viewport(1440, 900);

    /* real files */
    const fixtures = path.join(__dirname, "fixtures");
    results.uploads.sketch = await upload(path.join(fixtures, "training-cases.sketch"), "qa-training");
    await shot("spec-07-training");
    const trainingPoint = await evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('.pj-imported [data-spec-name]')).find(n => n.getBoundingClientRect().width > 8 && n.getBoundingClientRect().height > 8);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (trainingPoint) await send("Input.dispatchMouseEvent", { type: "mousePressed", x: trainingPoint.x, y: trainingPoint.y, button: "left", clickCount: 1 });
    if (trainingPoint) await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: trainingPoint.x, y: trainingPoint.y, button: "left", clickCount: 1 });
    await sleep(700);
    results.trainingSelected = await evaluate(`({
      panel: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 260),
      selected: !!document.querySelector('.pj-spec-box.pj-spec-selected:not([hidden])'),
      measures: document.querySelectorAll('.pj-spec-mlabel').length
    })`);
    await shot("spec-07b-training-selected");
    const design = await evaluate(`(() => {
      const d = Object.keys(window.__DI_DESIGNS || {}).map(k => window.__DI_DESIGNS[k])[0];
      return d ? d.artboards.slice(0, 8).map(a => ({ name: a.name, size: [a.width, a.height], layers: a.layers.length, texts: a.layers.filter(l => l.kind === 'text').length })) : [];
    })()`);
    results.trainingBoards = design;

    results.uploads.psd = await upload(path.join(fixtures, "text-test.psd"), "qa-psd");
    await shot("spec-08-psd");
    results.uploads.psdVector = await upload(path.join(fixtures, "vector-test.psd"), "qa-psd-vector");
    await shot("spec-09-psd-vector");

    results.uploads.fig = await upload(path.join(fixtures, "circle.fig"), "qa-fig");
    await shot("spec-10-fig");
    results.uploads.figBoard = await evaluate(`(() => {
      const d = Object.keys(window.__DI_DESIGNS || {}).map(k => window.__DI_DESIGNS[k])[0];
      return d ? d.artboards.map(a => ({ name: a.name, size: [a.width, a.height], layers: a.layers.map(l => ({ name: l.name, kind: l.kind, fill: l.fill && l.fill.hex, text: l.text && l.text.content })) })) : [];
    })()`);

    results.errors = errors;
    const problems = [];
    if (!results.specEntered || !results.specEntered.head) problems.push("annotation header did not appear");
    if (results.specEntered && results.specEntered.hasOldChrome) problems.push("project header still visible in annotation page");
    if (!results.selected || !results.selected.selected) problems.push("no layer could be selected");
    if (!results.hover || !results.hover.hover) problems.push("hover measurement box did not appear");
    if (results.copyToast && results.copyToast.indexOf("复制") === -1) problems.push("copy toast missing");
    if (results.pillToast && results.pillToast.indexOf("复制") === -1) problems.push("measurement pill did not copy its number");
    if (results.at390 && results.at390.scrollW > results.at390.innerW + 1) problems.push("sideways scroll at 390px");
    if (!results.uploads.sketch || !results.uploads.sketch.designBoards) problems.push("training sketch did not import");
    if (!results.uploads.psd || !results.uploads.psd.designBoards) problems.push("psd did not import");
    const figUpload = results.uploads.fig || {};
    const figLinkHint = Boolean(figUpload.last && /Figma 链接/.test(figUpload.last.error || "") && /\.fig/.test(figUpload.last.error || ""));
    if (!figUpload.designBoards && !figLinkHint) problems.push("figma did not import");
    if (errors.length) problems.push("console errors: " + errors.join(" | "));
    results.problems = problems;
    fs.writeFileSync(path.join(outDir, "spec-results.json"), JSON.stringify(results, null, 2));
    if (problems.length) {
      console.error("SPEC CHECK FAILED: " + problems.join("; "));
      process.exitCode = 1;
    }
    console.log("done: " + path.join(outDir, "spec-results.json"));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
