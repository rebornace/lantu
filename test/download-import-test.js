/* Checks PNG and slice exports for an imported (vector) design. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9798;
const outDir = path.join(__dirname, "out");
const downloadDir = path.join(outDir, "downloads-import");
const siteRoot = path.join(__dirname, "..", "dist");
const server = http.createServer((req, res) => {
  let target = decodeURIComponent(req.url.split("?")[0]);
  if (target === "/") target = "/index.html";
  const file = path.join(siteRoot, target.replace(/^\//, ""));
  if (!file.startsWith(siteRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
const sitePort = 9799;
fs.rmSync(downloadDir, { recursive: true, force: true });
fs.mkdirSync(downloadDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-download-import-${Date.now()}`,
  `http://127.0.0.1:${sitePort}/#/item/project/stage?tid=demo-team&pid=qa-import`
], { stdio: "ignore" });
server.listen(sitePort);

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
function pngSize(file) {
  const buffer = fs.readFileSync(file);
  return { magic: buffer.slice(0, 8).toString("hex"), width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), bytes: buffer.length };
}
function zipEntries(file) {
  const buffer = fs.readFileSync(file);
  const names = [];
  let offset = 0;
  while (offset + 30 < buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const compressed = buffer.readUInt32LE(offset + 18);
    names.push(buffer.slice(offset + 30, offset + 30 + nameLength).toString("utf8"));
    offset += 30 + nameLength + extraLength + compressed;
  }
  return { names, bytes: buffer.length };
}
function waitForFile(pattern, timeout, before) {
  const started = Date.now();
  const seen = before || new Set();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const found = fs.readdirSync(downloadDir).filter((name) => pattern.test(name) && !seen.has(name));
      if (found.length) {
        const file = path.join(downloadDir, found[0]);
        if (fs.statSync(file).size > 0) { resolve(file); return; }
      }
      if (Date.now() - started > timeout) { reject(new Error("timeout " + pattern)); return; }
      setTimeout(tick, 150);
    };
    tick();
  });
}

(async () => {
  const results = {};
  const errors = [];
  let failed = false;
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
        errors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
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
    await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    await sleep(1200);

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(400);
    await evaluate(`document.getElementById('pjUploadSample').click()`);
    await sleep(3500);
    results.boards = await evaluate(`document.querySelectorAll('.pj-artboard').length`);
    results.hasImported = await evaluate(`Boolean(document.querySelector('.pj-screen[data-design]'))`);
    await evaluate(`document.getElementById('pjSpecClose').click()`);
    await sleep(700);
    results.stageBoards = await evaluate(`document.querySelectorAll('.pj-artboard').length`);

    await evaluate(`(() => {
      const boards = Array.from(document.querySelectorAll('.pj-artboard'));
      const target = boards[boards.length - 1];
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 420, clientY: 320 }));
    })()`);
    await sleep(300);
    results.menuState = await evaluate(`({hidden:document.getElementById('pjContext').hidden, html:document.getElementById('pjContextBody').innerHTML.slice(0,120), board: !!document.querySelector('.pj-artboard'), upload: !document.getElementById('pjUploadDialog').hidden, toast: document.getElementById('pjToast').textContent})`);
    const dbgShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "import-state.png"), Buffer.from(dbgShot.result.data, "base64"));
    await evaluate(`document.querySelector('[data-pjctx="download"]').click()`);
    const beforePng = new Set(fs.readdirSync(downloadDir));
    const pngFile = await waitForFile(/\.png$/, 20000, beforePng);
    results.importPng = pngSize(pngFile);
    results.importPngName = path.basename(pngFile);

    await evaluate(`(() => {
      const target = Array.from(document.querySelectorAll('.pj-artboard')).pop();
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 420, clientY: 320 }));
    })()`);
    await sleep(300);
    await evaluate(`document.querySelector('[data-pjctx="slices"]').click()`);
    await sleep(500);
    const beforeZip = new Set(fs.readdirSync(downloadDir));
    await evaluate(`document.getElementById('pjSliceDownload').click()`);
    await sleep(1000);
    const zipFile = await waitForFile(/\.zip$/, 20000, beforeZip);
    results.importZip = zipEntries(zipFile);
    results.importZipName = path.basename(zipFile);

    /* a raster upload exercises nested data URLs inside the rasterizer */
    await send("DOM.enable");
    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(400);
    const doc = await send("DOM.getDocument", { depth: -1 });
    const input = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
    await send("DOM.setFileInputFiles", { nodeId: input.result.nodeId, files: [path.join(__dirname, "fixtures", "picture.png")] });
    await sleep(400);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(3000);
    await evaluate(`document.getElementById('pjSpecClose').click()`);
    await sleep(600);
    await evaluate(`(() => {
      const target = Array.from(document.querySelectorAll('.pj-artboard')).pop();
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 420, clientY: 320 }));
    })()`);
    await sleep(300);
    await evaluate(`document.querySelector('[data-pjctx="download"]').click()`);
    const beforeRaster = new Set(fs.readdirSync(downloadDir));
    const rasterFile = await waitForFile(/\.png$/, 20000, beforeRaster);
    results.rasterPng = pngSize(rasterFile);
    results.rasterPngName = path.basename(rasterFile);

    results.errors = errors;
    results.pass = results.hasImported && results.importPng.magic === "89504e470d0a1a0a" &&
      results.importPng.width > 100 && results.importPng.height > 100 && results.importPng.bytes > 3000 &&
      results.importZip.names.length > 0 &&
      results.rasterPng.magic === "89504e470d0a1a0a" && results.rasterPng.bytes > 1000 &&
      errors.length === 0;
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.errors = errors;
    failed = true;
  }
  fs.writeFileSync(path.join(outDir, "download-import-test.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  try { child.kill(); } catch (error) { /* ignore */ }
  server.close();
  setTimeout(() => process.exit(failed || !results.pass ? 1 : 0), 200);
})();
