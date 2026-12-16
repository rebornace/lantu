/* Opens one imported Figma board, puts it at 1:1 and screenshots exactly the
   artboard, plus dumps a few computed styles for fidelity work. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9833;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fig = process.env.FIG || "test/fixtures/large-sample.fig";
const boardName = process.env.BOARD || "订阅备份 2";
const outName = process.env.OUT || "compare-board";
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-cmp-${Date.now()}`,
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
    async function setFiles(files) {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(500);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1100, deviceScaleFactor: 1, mobile: false });
    await sleep(1000);

    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await evaluate(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '对照');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(1000);
    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(300);
    await setFiles([fig]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 240; i += 1) {
      await sleep(500);
      const hidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
      if (hidden) break;
    }
    results.dialogHidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
    results.rows = await evaluate(`Array.from(document.querySelectorAll('.pj-board-item')).length`);
    await sleep(500);
    const opened = await evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.pj-board-item'));
      const row = rows.find(r => (r.getAttribute('title') || '') === ${JSON.stringify(boardName)});
      if (!row) return false;
      row.click();
      return true;
    })()`);
    if (!opened) throw new Error("board not found; rows=" + results.rows);
    await sleep(1600);
    await evaluate(`(() => {
      const s = document.querySelector('.pj-screen');
      if (s) s.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    })()`);
    await sleep(900);

    results.info = await evaluate(`(() => {
      const canvas = document.getElementById('pjCanvas');
      canvas.style.position = 'fixed';
      canvas.style.left = '0';
      canvas.style.top = '0';
      canvas.style.width = '1400px';
      canvas.style.height = '1100px';
      canvas.style.zIndex = '99999';
      canvas.style.background = '#ffffff';
      const world = document.getElementById('pjWorld');
      world.style.transform = 'translate3d(40px,40px,0) scale(1)';
      const screen = document.querySelector('.pj-screen');
      const r = screen.getBoundingClientRect();
      const cs = getComputedStyle(screen);
      const textEls = Array.from(document.querySelectorAll('.pj-di-text')).slice(0, 20).map(n => {
        const s = getComputedStyle(n);
        return { text: (n.textContent || '').slice(0, 20), size: s.fontSize, weight: s.fontWeight, color: s.color, family: s.fontFamily, lh: s.lineHeight, ls: s.letterSpacing, box: [Math.round(n.getBoundingClientRect().width), Math.round(n.getBoundingClientRect().height)] };
      });
      const painted = [];
      screen.querySelectorAll('*').forEach(n => {
        const b = n.getBoundingClientRect();
        const s = getComputedStyle(n);
        const bg = s.backgroundColor;
        if (b.width > 4 && b.height > 4 && bg && bg !== 'rgba(0, 0, 0, 0)' &&
            b.top - r.top > 835 && b.top - r.top < 872) {
          painted.push({ cls: String(n.className || ''), name: n.getAttribute('data-spec-name'), rect: [Math.round(b.left - r.left), Math.round(b.top - r.top), Math.round(b.width), Math.round(b.height)], bg, radius: s.borderRadius });
        }
      });
      return {
        name: screen.getAttribute('data-spec-name'),
        rect: { x: r.x, y: r.y, width: r.width, height: r.height },
        bg: cs.backgroundColor,
        textEls,
        vectors: document.querySelectorAll('.pj-di-vector').length,
        painted,
        images: Array.from(document.querySelectorAll('.pj-di-image img')).length
      };
    })()`);

    const rect = results.info.rect;
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
      clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 }
    });
    fs.writeFileSync(path.join(outDir, outName + ".png"), Buffer.from(shot.result.data, "base64"));
    results.errors = errors;
    fs.writeFileSync(path.join(outDir, outName + ".json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ rect, vectors: results.info.vectors, images: results.info.images, painted: results.info.painted, errors: errors.length }));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
