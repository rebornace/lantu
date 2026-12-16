/* Walks the three stage downloads: selected PNG, slice ZIP, combined preview. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9796;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const downloadDir = path.join(outDir, "downloads");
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
const sitePort = 9797;
fs.rmSync(downloadDir, { recursive: true, force: true });
fs.mkdirSync(downloadDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-download-${Date.now()}`,
  `http://127.0.0.1:${sitePort}/#/item/project/stage?tid=demo-team&pid=demo-project`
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
  const magic = buffer.slice(0, 8).toString("hex");
  return {
    magic,
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length
  };
}

function zipEntries(file) {
  const buffer = fs.readFileSync(file);
  const names = [];
  let offset = 0;
  while (offset + 30 < buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const compressed = buffer.readUInt32LE(offset + 18);
    const name = buffer.slice(offset + 30, offset + 30 + nameLength).toString("utf8");
    names.push(name);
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

    results.boards = await evaluate(`document.querySelectorAll('.pj-artboard').length`);
    results.project = await evaluate(`document.getElementById('pjName').textContent`);

    async function pick(count) {
      await evaluate(`(() => {
        const boards = Array.from(document.querySelectorAll('.pj-artboard'));
        boards.forEach((b, i) => {
          if (i === 0) b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        if (${count} > 1) {
          boards[1].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
        }
      })()`);
      await sleep(250);
    }

    async function openMenu(action) {
      await evaluate(`(() => {
        const board = document.querySelector('.pj-artboard');
        board.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 300 }));
      })()`);
      await sleep(200);
      await evaluate(`document.querySelector('[data-pjctx="${action}"]').click()`);
      await sleep(300);
    }

    /* 1. selected design -> one PNG at 2x */
    await pick(1);
    const beforePng = new Set(fs.readdirSync(downloadDir));
    await openMenu("download");
    const pngFile = await waitForFile(/\.png$/, 10000, beforePng);
    results.designPng = pngSize(pngFile);
    results.designPngName = path.basename(pngFile);

    /* 2. slice popover -> ZIP of slices at @3x */
    await pick(1);
    await openMenu("slices");
    results.sliceOpen = await evaluate(`!document.getElementById('pjSlicePop').hidden`);
    results.sliceTitle = await evaluate(`document.getElementById('pjSliceTitle').textContent`);
    results.sliceScales = await evaluate(`Array.from(document.querySelectorAll('.pj-slice-scales input')).map(i => ({value:i.value, checked:i.checked}))`);
    results.sliceName = await evaluate(`document.getElementById('pjSliceName').value`);
    results.sliceBox = await evaluate(`(() => { const r=document.getElementById('pjSlicePop').getBoundingClientRect(); return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1)}; })()`);
    const sliceShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "slice-pop-1440.png"), Buffer.from(sliceShot.result.data, "base64"));
    const beforeZip = new Set(fs.readdirSync(downloadDir));
    await evaluate(`document.getElementById('pjSliceDownload').click()`);
    await sleep(1200);
    const zipFile = await waitForFile(/\.zip$/, 20000, beforeZip);
    results.slicesZip = zipEntries(zipFile);
    results.slicesZipName = path.basename(zipFile);

    /* 2b. one selected board -> combo is refused with the original wording */
    await pick(1);
    await openMenu("combo");
    results.comboSingleToast = await evaluate(`document.getElementById('pjToast').textContent`);
    results.comboSingleClosed = await evaluate(`document.getElementById('pjComboDialog').hidden`);

    /* 2c. two selected boards -> design images arrive as one ZIP */
    await pick(2);
    const beforeDesignZip = new Set(fs.readdirSync(downloadDir));
    await openMenu("download");
    const designZipFile = await waitForFile(/\.zip$/, 20000, beforeDesignZip);
    results.designZip = zipEntries(designZipFile);
    results.designZipName = path.basename(designZipFile);

    /* 3. multi-select -> combo preview dialog, then PNG */
    await pick(2);
    await openMenu("combo");
    await sleep(1600);
    results.comboOpen = await evaluate(`!document.getElementById('pjComboDialog').hidden`);
    results.comboPreview = await evaluate(`(() => {
      const canvas = document.querySelector('#pjComboPreview canvas');
      return canvas ? { width: canvas.width, height: canvas.height, css: (() => { const r=canvas.getBoundingClientRect(); return {w:+r.width.toFixed(1),h:+r.height.toFixed(1)}; })() } : null;
    })()`);
    results.comboOptions = await evaluate(`({ quality: document.querySelector('input[name="pjComboQuality"]:checked').value, type: document.querySelector('input[name="pjComboType"]:checked').value })`);
    results.comboCard = await evaluate(`(() => { const r=document.querySelector('.pj-download-card').getBoundingClientRect(); return {w:+r.width.toFixed(1),h:+r.height.toFixed(1)}; })()`);
    results.comboFooter = await evaluate(`(() => {
      const q = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1)}; };
      return {
        normal: q('input[value="normal"]'),
        high: q('input[value="high"]'),
        btn: q('#pjComboDownload'),
        labels: Array.from(document.querySelectorAll('.pj-combo-label')).map(el => { const r=el.getBoundingClientRect(); return {text:el.textContent,x:+r.x.toFixed(1),w:+r.width.toFixed(1)}; })
      };
    })()`);
    results.rects = await evaluate(`(() => {
      const box = (sel) => { const el=document.querySelector(sel); const r=el.getBoundingClientRect(); return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1)}; };
      return { dialog: box('#pjComboDialog'), card: box('.pj-download-card'), page: box('#projectPage'), clientWidth: document.documentElement.clientWidth, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
    })()`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "combo-dialog-1440.png"), Buffer.from(shot.result.data, "base64"));
    const beforeCombo = new Set(fs.readdirSync(downloadDir));
    await evaluate(`document.getElementById('pjComboDownload').click()`);
    const comboFile = await waitForFile(/组合图\.png$/, 40000, beforeCombo);
    results.comboPng = pngSize(comboFile);
    results.comboName = path.basename(comboFile);
    await sleep(500);
    results.comboClosed = await evaluate(`document.getElementById('pjComboDialog').hidden`);

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(600);
    await pick(2);
    await openMenu("combo");
    await sleep(1400);
    results.mobile = await evaluate(`(() => {
      const card = document.querySelector('.pj-download-card').getBoundingClientRect();
      return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, card: {w:+card.width.toFixed(1),h:+card.height.toFixed(1)}, dialog: !document.getElementById('pjComboDialog').hidden };
    })()`);
    const mobileShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "combo-dialog-390.png"), Buffer.from(mobileShot.result.data, "base64"));

    await evaluate(`document.querySelector('[data-combo-close]').click()`);
    await sleep(400);
    await pick(1);
    await openMenu("slices");
    await sleep(400);
    results.mobileSlice = await evaluate(`(() => {
      const pop = document.getElementById('pjSlicePop').getBoundingClientRect();
      return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, open: !document.getElementById('pjSlicePop').hidden, box: {x:+pop.x.toFixed(1),y:+pop.y.toFixed(1),w:+pop.width.toFixed(1),h:+pop.height.toFixed(1)} };
    })()`);
    const mobileSliceShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "slice-pop-390.png"), Buffer.from(mobileSliceShot.result.data, "base64"));

    if (process.env.HIGH) {
      await evaluate(`document.getElementById('pjCanvas').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      await sleep(300);
      await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(500);
      await pick(2);
      await openMenu("combo");
      await sleep(1600);
      await evaluate(`document.querySelector('input[name="pjComboQuality"][value="high"]').click()`);
      await evaluate(`document.querySelector('input[name="pjComboType"][value="jpeg"]').click()`);
      await sleep(300);
      const beforeHigh = new Set(fs.readdirSync(downloadDir));
      await evaluate(`document.getElementById('pjComboDownload').click()`);
      const highFile = await waitForFile(/组合图\.jpeg$/, 90000, beforeHigh);
      results.highCombo = { name: path.basename(highFile), bytes: fs.statSync(highFile).size, head: fs.readFileSync(highFile).slice(0, 3).toString("hex") };
      results.highDims = (() => {
        const buffer = fs.readFileSync(highFile);
        let offset = 2;
        while (offset < buffer.length) {
          if (buffer[offset] !== 0xff) { offset += 1; continue; }
          const marker = buffer[offset + 1];
          const length = buffer.readUInt16BE(offset + 2);
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
          }
          offset += 2 + length;
        }
        return null;
      })();
    }


    results.errors = errors;
    results.pass = results.designPng.magic === "89504e470d0a1a0a" &&
      results.designPng.width === 750 &&
      results.sliceOpen && results.slicesZip.names.length > 0 &&
      results.slicesZip.names.every((name) => /@3x(\(\d+\))?\.png$/.test(name)) &&
      results.comboSingleToast === "至少选中 2 张设计图哦!" && results.comboSingleClosed &&
      results.designZip && results.designZip.names.length === 2 &&
      results.comboOpen && results.comboPreview &&
      results.comboOptions.quality === "normal" && results.comboOptions.type === "png" &&
      results.comboPng.width === 7680 && results.comboPng.height === 4320 &&
      results.comboClosed && errors.length === 0 &&
      results.mobile && results.mobile.scrollWidth <= results.mobile.innerWidth && results.mobile.dialog &&
      results.mobileSlice && results.mobileSlice.open && results.mobileSlice.scrollWidth <= results.mobileSlice.innerWidth;
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.errors = errors;
    failed = true;
  }
  fs.writeFileSync(path.join(outDir, "download-test.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  try { child.kill(); } catch (error) { /* ignore */ }
  server.close();
  setTimeout(() => process.exit(failed || !results.pass ? 1 : 0), 200);
})();
