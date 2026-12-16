/* Verifies the developer handoff actions produce usable files. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9793;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const downloadDir = path.join(outDir, "downloads");
fs.rmSync(downloadDir, { recursive: true, force: true });
fs.mkdirSync(downloadDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-export-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=qa-export"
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
      await sleep(350);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    await sleep(800);

    await evaluate(`document.getElementById('pjEmptySample').click()`);
    await sleep(1200);


    await evaluate(`document.querySelector('[data-spec-tab-switch="handoff"]').click()`);
    await sleep(350);
    await evaluate(`document.querySelector('[data-handoff-css]').click()`);
    await sleep(900);
    results.copyCss = await evaluate(`document.getElementById('pjToast').textContent`);

    await evaluate(`document.querySelector('[data-handoff-json]').click()`);
    await sleep(800);
    await evaluate(`document.querySelector('[data-handoff-zip]').click()`);
    await sleep(500);

    await evaluate(`document.querySelector('[data-spec-tab-switch="layers"]').click()`);
    await sleep(250);
    results.layers = await evaluate(`Array.from(document.querySelectorAll('[data-spec-layer]')).slice(0, 6).map(n => n.textContent.replace(/\\s+/g,' ').trim())`);

    await evaluate(`document.querySelectorAll('[data-spec-layer]')[1].click()`);
    await sleep(400);
    await evaluate(`document.querySelector('.pj-sp-return')?.click()`);
    await sleep(300);
    results.selected = await evaluate(`({
      name: document.querySelector('#pjSpecBody .pj-sp-row:first-child .pj-sp-field span') && document.querySelector('#pjSpecBody .pj-sp-row:first-child .pj-sp-field span').textContent,
      chips: Array.from(document.querySelectorAll('.pj-sp-field')).map(n => n.textContent.trim()),
      rows: Array.from(document.querySelectorAll('.pj-sp-row')).slice(0, 8).map(n => n.textContent.replace(/\\s+/g,' ').trim())
    })`);
    await evaluate(`document.querySelector('[data-spec-tab-switch="code"]').click()`);
    await sleep(300);
    results.code = await evaluate(`document.querySelector('#pjSpecBody').textContent.replace(/\\s+/g, ' ').slice(0, 500)`);
    await evaluate(`document.querySelector('.pj-sp-return')?.click()`);
    await sleep(300);
    results.hasDownload = await evaluate(`Boolean(document.querySelector('[data-spec-download]'))`);
    await evaluate(`document.querySelector('[data-spec-download]').click()`);
    await sleep(1500);
    results.toast = await evaluate(`document.getElementById('pjToast').textContent`);

    const files = fs.readdirSync(downloadDir);
    results.files = files.map((name) => ({ name, bytes: fs.statSync(path.join(downloadDir, name)).size }));
    const json = files.find((name) => /\.json$/.test(name));
    if (json) {
      const parsed = JSON.parse(fs.readFileSync(path.join(downloadDir, json), "utf8"));
      results.json = {
        keys: Object.keys(parsed),
        colors: parsed.colors.slice(0, 6),
        size: parsed.size,
        assets: parsed.assets
      };
    }
    const zip = files.find((name) => /\.zip$/.test(name));
    if (zip) {
      const head = fs.readFileSync(path.join(downloadDir, zip)).slice(0, 4);
      results.zipSignature = Array.from(head).map((b) => b.toString(16).padStart(2, "0")).join(" ");
    }
    const png = files.filter((name) => /\.png$/i.test(name) && !/^0[0-9]/.test(name));
    results.pngCount = png.length;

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
