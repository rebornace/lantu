/* Imports a real large-sample.fig and measures how long the page takes,
   how responsive it stays and how the first board looks. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9798;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = process.argv[2] || "test/fixtures/large-sample.fig";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-fig2025-${Date.now()}`,
  "--js-flags=--max-old-space-size=4096",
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
    await sleep(1000);

    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await evaluate(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '大文件测试');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(1000);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(300);
    await setFiles([fig]);

    results.queued = await evaluate(`({
      rows: Array.from(document.querySelectorAll('.pj-upload-row-main b')).map(n => n.textContent),
      size: Array.from(document.querySelectorAll('.pj-upload-row-main span')).map(n => n.textContent),
      startDisabled: document.getElementById('pjUploadStart').disabled
    })`);
    await shot("2025-queued");

    /* Watch how the page breathes while it parses: a 100 ms ticker records gaps. */
    await evaluate(`(() => {
      window.__ticks = [];
      window.__tickStart = performance.now();
      window.__lastTick = performance.now();
      window.__ticker = setInterval(() => {
        const now = performance.now();
        window.__ticks.push(now - window.__lastTick);
        window.__lastTick = now;
      }, 100);
    })()`);

    const started = Date.now();
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    let done = false;
    let lastStatus = "";
    for (let i = 0; i < 240; i += 1) {
      await sleep(1000);
      const state = await evaluate(`({
        hidden: document.getElementById('pjUploadDialog').hidden,
        status: document.getElementById('pjUploadStatus').textContent,
        bar: document.getElementById('pjUploadBar').style.width,
        screens: document.querySelectorAll('.pj-imported').length,
        toast: document.getElementById('pjToast').textContent
      })`);
      if (state.status !== lastStatus) {
        results[`t${Math.round((Date.now() - started) / 1000)}s`] = state.status + " " + state.bar;
        lastStatus = state.status;
      }
      if (state.hidden || state.screens > 0) { done = true; results.final = state; break; }
    }
    results.done = done;
    results.elapsedMs = Date.now() - started;

    const lag = await evaluate(`(() => {
      clearInterval(window.__ticker);
      const t = window.__ticks || [];
      const sorted = t.slice().sort((a,b) => a-b);
      return {
        ticks: t.length,
        maxGap: Math.round(Math.max.apply(null, t.concat([0]))),
        p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] || 0),
        over500: t.filter(v => v > 500).length,
        totalMs: Math.round(performance.now() - window.__tickStart)
      };
    })()`);
    results.lag = lag;

    results.result = await evaluate(`(() => {
      const screens = Array.from(document.querySelectorAll('.pj-imported'));
      const s = screens[0];
      return {
        screens: screens.length,
        groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()).slice(0, 12),
        layers: document.querySelectorAll('.pj-di-layer').length,
        images: document.querySelectorAll('.pj-di-image img').length,
        texts: document.querySelectorAll('.pj-di-text').length,
        boardName: s && s.getAttribute('data-spec-name'),
        boardSize: s && [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height)],
        zoom: document.getElementById('pjZoomVal') && document.getElementById('pjZoomVal').textContent,
        warnings: window.__DI_DESIGNS && (() => { const d = Object.values(window.__DI_DESIGNS)[0]; return d && d.warnings; })()
      };
    })()`);

    /* The current board is fitted to the stage; zoom in to check the detail. */
    await evaluate(`(() => { const v = document.getElementById('pjZoomVal'); return v && v.textContent; })()`);
    await shot("2025-board-fit");
    await evaluate(`document.querySelectorAll('[data-zoom-dir]')[0] && document.querySelectorAll('[data-zoom-dir]')[0].click()`);
    await sleep(400);
    await evaluate(`(() => { const btn = document.getElementById('pjZoom100'); if (btn) btn.click(); })()`);
    await sleep(600);
    await shot("2025-board-100");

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
