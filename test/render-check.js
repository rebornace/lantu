/* Renders selected real boards from the person's Figma file at 100% so the
   icon and mask fixes can be inspected. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9821;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = process.env.FIG || "test/fixtures/large-sample.fig";
const wanted = (process.env.BOARDS || "订阅备份 3,付费文,发现,瀑布流 文").split(",");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-render-${Date.now()}`,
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
      setter.call(el, '渲染检查');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(900);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(250);
    await setFiles([fig]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 160; i += 1) {
      await sleep(500);
      const hidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
      if (hidden) break;
    }

    results.boards = [];
    for (const name of wanted) {
      const opened = await evaluate(`(() => {
        const rows = Array.from(document.querySelectorAll('.pj-board-item'));
        const row = rows.find(r => (r.getAttribute('title') || '') === ${JSON.stringify(name)}) ||
          rows.find(r => (r.getAttribute('title') || '').indexOf(${JSON.stringify(name)}) > -1);
        if (!row) return false;
        row.click();
        return true;
      })()`);
      if (!opened) { results.boards.push({ name, missing: true }); continue; }
      await sleep(1700);
      if (process.env.ZOOM === "1") {
        for (let z = 0; z < 8; z += 1) {
          await evaluate(`(() => { const b = document.querySelector('[data-sp-zoom="in"]'); if (b) b.click(); })()`);
          await sleep(80);
        }
        await sleep(500);
      }
      if (process.env.ZOOM === "100") {
        await evaluate(`document.getElementById('pjSpZoom').click()`);
        await sleep(120);
        await evaluate(`document.querySelector('[data-setzoom="1"]').click()`);
        await sleep(700);
        const rect = await evaluate(`(() => { const r = document.querySelector('.pj-screen').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
        const shotData = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...rect, scale: 1 } });
        fs.writeFileSync(path.join(outDir, "render-100-" + name.replace(/\\s+/g, "-") + ".png"), Buffer.from(shotData.result.data, "base64"));
      }
      const info = await evaluate(`(() => {
        const s = document.querySelector('.pj-screen');
        const svgs = Array.from(document.querySelectorAll('.pj-di-vector'));
        const imgs = Array.from(document.querySelectorAll('.pj-di-image img'));
        const clips = Array.from(document.querySelectorAll('.pj-di-clip'));
        return {
          name: s && s.getAttribute('data-spec-name'),
          size: s && [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height)],
          layers: document.querySelectorAll('.pj-di-layer').length,
          vectors: svgs.length,
          gradientSvgs: svgs.filter(v => v.querySelector('linearGradient, radialGradient')).length,
          images: imgs.length,
          loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
          clips: clips.length,
          svgMasks: clips.filter(c => /svg\\+xml/.test(c.style.maskImage || '')).length,
          emptyClips: clips.filter(c => { const r = c.getBoundingClientRect(); return r.width < 1 || r.height < 1; }).length
        };
      })()`);
      results.boards.push(info);
      await shot("render-" + name.replace(/\\s+/g, "-"));
    }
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
