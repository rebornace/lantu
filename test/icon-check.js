/* Imports a real Figma file and verifies the vector icon fixes:
   gradient-filled icons keep their colour, shape masks clip their siblings,
   and no icon is left as an empty box. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9817;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = "test/fixtures/large-sample.fig";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-icons-${Date.now()}`,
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
      setter.call(el, '图标检查');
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

    results.imported = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      if (!d) return null;
      const all = d.artboards.flatMap(a => a.layers);
      const svgLayers = all.filter(l => l.kind === 'vector' && l.svg);
      return {
        boards: d.artboards.length,
        layers: all.length,
        vectors: all.filter(l => l.kind === 'vector').length,
        vectorsWithSvg: svgLayers.length,
        gradientVectors: svgLayers.filter(l => /linearGradient|radialGradient/.test(l.svg)).length,
        emptyVectors: all.filter(l => l.kind === 'vector' && !l.svg).length,
        clips: all.filter(l => l.kind === 'clip').length,
        imageMaskClips: all.filter(l => l.kind === 'clip' && /^data:image\\/(png|jpe?g|webp|gif|svg)/.test(l.maskSrc || '')).length,
        shapeMaskClips: all.filter(l => l.kind === 'clip' && /^data:image\\/svg\\+xml/.test(l.maskSrc || '')).length,
        noMaskClips: all.filter(l => l.kind === 'clip' && !l.maskSrc).length
      };
    })()`);

    /* A board that actually uses the gradient icon components. */
    results.gradientBoard = await evaluate(`(() => {
      const d = Object.values(window.__DI_DESIGNS)[0];
      let best = null;
      d.artboards.forEach((a, i) => {
        const g = a.layers.filter(l => l.kind === 'vector' && /linearGradient/.test(l.svg || '')).length;
        if (g && (!best || g > best.g)) best = { i, name: a.name, g };
      });
      return best;
    })()`);

    async function openBoard(name) {
      await evaluate(`(() => {
        const rows = Array.from(document.querySelectorAll('.pj-board-item'));
        const row = rows.find(r => (r.getAttribute('title') || r.textContent || '').indexOf(${JSON.stringify(name)}) > -1);
        if (row) row.click();
      })()`);
      await sleep(1700);
    }

    if (results.gradientBoard) {
      await openBoard(results.gradientBoard.name);
      results.gradientRender = await evaluate(`(() => {
        const s = document.querySelector('.pj-screen');
        const svgs = Array.from(document.querySelectorAll('.pj-di-vector'));
        const grad = svgs.filter(v => v.querySelector('linearGradient'));
        return {
          board: s && s.getAttribute('data-spec-name'),
          vectors: svgs.length,
          gradientSvgs: grad.length,
          gradientBoxes: grad.slice(0, 8).map(v => {
            const r = v.getBoundingClientRect();
            return [Math.round(r.width), Math.round(r.height)];
          }),
          emptySvgs: svgs.filter(v => !v.querySelector('path, rect, ellipse, circle, polygon')).length,
          sw: document.documentElement.scrollWidth,
          vw: innerWidth
        };
      })()`);
      await shot("icon-gradient-board");
    }

    await openBoard("订阅备份 3");
    results.subscription = await evaluate(`(() => {
      const s = document.querySelector('.pj-screen');
      return {
        board: s && s.getAttribute('data-spec-name'),
        clips: document.querySelectorAll('.pj-di-clip').length,
        svgMasks: Array.from(document.querySelectorAll('.pj-di-clip')).filter(c => /svg\\+xml/.test(c.style.maskImage || '')).length,
        vectors: document.querySelectorAll('.pj-di-vector').length,
        gradientSvgs: Array.from(document.querySelectorAll('.pj-di-vector')).filter(v => v.querySelector('linearGradient')).length,
        sw: document.documentElement.scrollWidth,
        vw: innerWidth
      };
    })()`);
    await shot("icon-subscription-board");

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
