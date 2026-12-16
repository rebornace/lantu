/* Dumps one imported board's layer data and DOM boxes for diagnosis. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9825;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = "test/fixtures/large-sample.fig";
const boardName = process.env.BOARD || "发现";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-dump-${Date.now()}`,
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
  for (let i = 0; i < 120; i += 1) {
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

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(900);
    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await evaluate(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '诊断');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(900);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(250);
    const doc = await send("DOM.getDocument", { depth: -1 });
    const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
    await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [fig] });
    await sleep(400);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 160; i += 1) {
      await sleep(500);
      if (await evaluate(`document.getElementById('pjUploadDialog').hidden`)) break;
    }

    const boardIndex = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      return d.artboards.findIndex(a => a.name === ${JSON.stringify(boardName)});
    })()`);
    const data = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      return d.artboards[${boardIndex}];
    })()`);
    fs.writeFileSync(path.join(outDir, "dump-board-data.json"), JSON.stringify(data, null, 2));

    await evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.pj-board-item'));
      const row = rows.find(r => (r.getAttribute('title') || '') === ${JSON.stringify(boardName)});
      if (row) row.click();
    })()`);
    await sleep(1600);
    const clips = await evaluate(`(() => {
      return Array.from(document.querySelectorAll('.pj-di-clip')).map(el => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
          mask: (cs.maskImage || cs.webkitMaskImage || '').slice(0, 90),
          maskLen: (cs.maskImage || '').length,
          style: (el.getAttribute('style') || '').slice(0, 130),
          radius: cs.borderRadius,
          kids: el.querySelectorAll('.pj-di-layer').length,
          imgs: Array.from(el.querySelectorAll('img')).map(i => ({ src: i.src.slice(0, 30), ok: i.complete && i.naturalWidth > 0, w: i.naturalWidth, h: i.naturalHeight }))
        };
      });
    })()`);
    fs.writeFileSync(path.join(outDir, "dump-board-clips.json"), JSON.stringify(clips, null, 2));
    const dom = await evaluate(`(() => {
      return Array.from(document.querySelectorAll('.pj-di-layer')).map(el => {
        const r = el.getBoundingClientRect();
        return {
          i: el.getAttribute('data-di-index'),
          name: el.getAttribute('data-spec-name'),
          kind: (el.className || '').replace('pj-di-layer pj-di-', ''),
          parent: el.getAttribute('data-spec-parent'),
          depth: el.getAttribute('data-spec-depth'),
          style: el.getAttribute('style'),
          box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
          svg: el.querySelector('svg') ? el.querySelector('svg').innerHTML.length : 0,
          text: el.textContent.trim().slice(0, 40)
        };
      });
    })()`);
    fs.writeFileSync(path.join(outDir, "dump-board-dom.json"), JSON.stringify(dom, null, 2));
    console.log(JSON.stringify({
      board: data && data.name,
      size: data && [data.width, data.height],
      layers: data && data.layers.length,
      domLayers: dom.length,
      clips: data && data.layers.filter(l => l.kind === 'clip').length,
      groups: data && data.layers.filter(l => l.kind === 'group').length,
      texts: data && data.layers.filter(l => l.kind === 'text').length,
      images: data && data.layers.filter(l => l.kind === 'image').length,
      vectors: data && data.layers.filter(l => l.kind === 'vector').length,
      shapes: data && data.layers.filter(l => l.kind === 'shape').length
    }, null, 2));
  } finally {
    child.kill();
    setTimeout(() => process.exit(0), 300);
  }
})();
