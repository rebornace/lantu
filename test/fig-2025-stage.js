/* Checks the stage view, a reload and the phone width for the person's big file. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9800;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = "test/fixtures/large-sample.fig";

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-figstage-${Date.now()}`,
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
      setter.call(el, '舞台检查');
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
      if (await evaluate(`document.getElementById('pjUploadDialog').hidden`)) break;
    }

    /* Leave annotation mode: the whole page (41 boards) has to render. */
    const started = Date.now();
    await evaluate(`document.getElementById('pjSpExit').click()`);
    let stageMs = 0;
    for (let i = 0; i < 120; i += 1) {
      await sleep(250);
      const state = await evaluate(`({ screens: document.querySelectorAll('.pj-imported').length, tab: document.getElementById('projectPage').className })`);
      if (state.screens > 1) { stageMs = Date.now() - started; break; }
    }
    results.stage = {
      ms: stageMs,
      ...(await evaluate(`({
        screens: document.querySelectorAll('.pj-imported').length,
        layers: document.querySelectorAll('.pj-di-layer').length,
        images: Array.from(document.querySelectorAll('.pj-di-image img')).filter(i => i.complete && i.naturalWidth > 0).length,
        scrollWidth: document.documentElement.scrollWidth,
        viewport: innerWidth,
        zoom: document.getElementById('pjZoomNum') && document.getElementById('pjZoomNum').textContent
      })`))
    };
    await shot("2025-stage-1440");

    /* Reload: the design should come back from the browser's storage. */
    const reloadStart = Date.now();
    await send("Page.reload", { ignoreCache: true });
    await sleep(1500);
    let reloadMs = 0;
    for (let i = 0; i < 120; i += 1) {
      await sleep(250);
      const screens = await evaluate(`document.querySelectorAll('.pj-imported').length`);
      if (screens > 0) { reloadMs = Date.now() - reloadStart; break; }
    }
    results.reload = {
      ms: reloadMs,
      ...(await evaluate(`({
        screens: document.querySelectorAll('.pj-imported').length,
        layers: document.querySelectorAll('.pj-di-layer').length,
        groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent).slice(0, 8),
        url: location.hash
      })`))
    };
    await shot("2025-stage-reload");

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(1200);
    results.phone = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      screens: document.querySelectorAll('.pj-imported').length,
      fab: getComputedStyle(document.getElementById('pjSpecFab')).display
    })`);
    await shot("2025-stage-390");

    /* Annotation page on the phone. */
    await evaluate(`document.getElementById('pjSpecFab').click()`);
    await sleep(1200);
    results.phoneSpec = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      screens: document.querySelectorAll('.pj-imported').length,
      panel: (() => { const p = document.getElementById('pjSpec'); const r = p.getBoundingClientRect(); return { top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) }; })()
    })`);
    await shot("2025-spec-390");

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
