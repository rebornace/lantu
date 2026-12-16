/* Checks the annotation page for an uploaded raster (PNG) against the real
   signed-in original, where a PNG has no layer tree and the drawer says
   该设计图无标注 / 用插件上传使用自动标注 with the Sketch, Photoshop and XD
   plugin rows. Also checks a structured upload still gets the normal panel. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const browser = process.env.BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9798;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const sketch = path.join(__dirname, "fixtures", "training-cases.sketch");
fs.mkdirSync(outDir, { recursive: true });

const crcTable = (() => {
  const table = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/* A 240x160 image with a blue block on white, so the board has obvious edges. */
function makePng(width, height) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x += 1) {
      const inside = x > width * 0.2 && x < width * 0.8 && y > height * 0.2 && y < height * 0.8;
      const off = y * stride + 1 + x * 3;
      raw[off] = inside ? 0x21 : 0xff;
      raw[off + 1] = inside ? 0x6b : 0xff;
      raw[off + 2] = inside ? 0xee : 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const pngPath = path.join(os.tmpdir(), "lanhu-spec-raster-" + Date.now() + ".png");
fs.writeFileSync(pngPath, makePng(240, 160));

const child = spawn(browser, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=${path.join(os.tmpdir(), "chrome-spec-raster-" + Date.now())}`,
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
    async function upload(file) {
      await evaluate(`document.querySelector('[data-tool="image"]').click()`);
      await sleep(300);
      await setFiles([file]);
      await evaluate(`document.getElementById('pjUploadStart').click()`);
      for (let i = 0; i < 180; i += 1) {
        await sleep(800);
        const done = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
        if (done) break;
      }
      await sleep(900);
      return evaluate(`({
        designs: Object.keys(window.__DI_DESIGNS || {}).map(k => ({ id: k, format: window.__DI_DESIGNS[k].format, boards: window.__DI_DESIGNS[k].artboards.length })),
        error: document.getElementById('pjUploadError').hidden ? '' : document.getElementById('pjUploadError').textContent
      })`);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1600);

    /* --- the raster upload ------------------------------------------------- */
    results.rasterUpload = await upload(pngPath);
    /* the app may already be on the annotation page after an import */
    if (!(await evaluate(`document.getElementById('projectPage').classList.contains('pj-spec-page')`))) {
      await evaluate(`document.getElementById('pjSpecBtn').click()`);
      await sleep(900);
    }
    /* the original opens the drawer when the image itself is clicked */
    const box = await evaluate(`(() => { const el = document.querySelector('.pj-screen'); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await sleep(700);

    results.raster = await evaluate(`(() => {
      const spec = document.getElementById('pjSpec');
      const body = document.getElementById('pjSpecBody');
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
      const drawer = rect(spec);
      const art = rect(body.querySelector('.pj-sp-raster-art'));
      const lines = Array.from(body.querySelectorAll('.pj-sp-raster-line')).map((el) => ({ text: el.textContent, ...rect(el), fs: getComputedStyle(el).fontSize, lh: getComputedStyle(el).lineHeight, color: getComputedStyle(el).color, opacity: getComputedStyle(el).opacity }));
      const title = body.querySelector('.pj-sp-plugins-title span');
      const rows = Array.from(body.querySelectorAll('.pj-sp-plugin')).map((el) => ({ text: el.textContent.trim(), ...rect(el), color: getComputedStyle(el).color, fs: getComputedStyle(el).fontSize }));
      return {
        visible: !spec.hidden,
        rasterClass: spec.classList.contains('pj-spec-raster'),
        hasSel: document.getElementById('projectPage').classList.contains('pj-spec-has-sel'),
        deviceDisplay: getComputedStyle(document.getElementById('pjSpecDeviceBar')).display,
        layerCount: document.getElementById('pjSpecLayerCount').textContent,
        bodyText: body.textContent.replace(/\\s+/g, ' ').trim(),
        drawer, art,
        artGapFromTop: drawer && art ? art.y - drawer.y : null,
        lines,
        title: title ? { text: title.textContent, ...rect(title), fs: getComputedStyle(title).fontSize, color: getComputedStyle(title).color, line: getComputedStyle(body.querySelector('.pj-sp-plugins-title'), '::before').backgroundColor } : null,
        rows,
        rowPitch: rows.length > 1 ? rows[1].y - rows[0].y : null
      };
    })()`);
    await shot("spec-raster-01-empty-1440");

    /* --- 390px: the drawer becomes a sheet; nothing may overflow ---------- */
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await evaluate(`window.dispatchEvent(new Event('resize'))`);
    await sleep(900);
    /* the resize drops the selection; pick the board again as a person would */
    const narrowBox = await evaluate(`(() => { const el = document.querySelector('.pj-screen'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    if (narrowBox) {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: narrowBox.x, y: narrowBox.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: narrowBox.x, y: narrowBox.y, button: "left", clickCount: 1 });
      await sleep(700);
    }
    results.narrow = await evaluate(`(() => {
      const spec = document.getElementById('pjSpec');
      const art = document.querySelector('.pj-sp-raster-art');
      const line = document.querySelector('.pj-sp-raster-line');
      return {
        collapsed: spec.classList.contains('is-collapsed'),
        pageClass: document.getElementById('projectPage').className,
        specHidden: spec.hidden,
        hasSel: document.getElementById('projectPage').classList.contains('pj-spec-has-sel'),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hintVisible: Boolean(line && line.getBoundingClientRect().height),
        drawer: (() => { const r = spec.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
        artGap: art ? Math.round(art.getBoundingClientRect().y - spec.getBoundingClientRect().y) : null
      };
    })()`);
    await shot("spec-raster-03-empty-390");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`window.dispatchEvent(new Event('resize'))`);
    await sleep(900);

    /* --- a structured upload must keep the normal panel -------------------- */
    await evaluate(`document.getElementById('pjSpExit').click()`);
    await sleep(800);
    results.sketchUpload = await upload(sketch);
    if (!(await evaluate(`document.getElementById('projectPage').classList.contains('pj-spec-page')`))) {
      await evaluate(`document.getElementById('pjSpecBtn').click()`);
      await sleep(900);
    }
    await evaluate(`(() => {
      const el = document.querySelector('.pj-screen [data-spec-kind="text"]') || document.querySelector('.pj-screen [data-spec-name]');
      if (el) el.click();
    })()`);
    await sleep(700);
    results.sketch = await evaluate(`(() => {
      const spec = document.getElementById('pjSpec');
      const body = document.getElementById('pjSpecBody');
      return {
        rasterClass: spec.classList.contains('pj-spec-raster'),
        deviceDisplay: getComputedStyle(document.getElementById('pjSpecDeviceBar')).display,
        hasRasterHint: body.textContent.indexOf('该设计图无标注') > -1,
        bodyText: body.textContent.replace(/\\s+/g, ' ').slice(0, 220)
      };
    })()`);
    await shot("spec-raster-02-sketch-normal-1440");

    results.errors = errors;
    results.png = pngPath;
    results.checks = {
      drawerLikeOriginal: results.raster.artGapFromTop === 190 &&
        results.raster.lines[0].y - results.raster.drawer.y === 296 &&
        results.raster.lines[1].y - results.raster.lines[0].y === 20,
      hintText: results.raster.bodyText.indexOf("该设计图无标注") > -1 &&
        results.raster.bodyText.indexOf("用插件上传使用自动标注") > -1,
      deviceRowsHidden: results.raster.deviceDisplay === "none",
      threePluginRows: results.raster.rows.length === 3 && results.raster.rowPitch === 41,
      layerCountZero: results.raster.layerCount === "0",
      sketchKeepsNormalPanel: results.sketch.rasterClass === false &&
        results.sketch.deviceDisplay === "flex" && !results.sketch.hasRasterHint,
      narrowNoOverflow: results.narrow.overflow <= 0 && results.narrow.hintVisible,
      noConsoleErrors: errors.length === 0
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
