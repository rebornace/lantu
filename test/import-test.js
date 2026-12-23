/* Drives the built site in headless Edge over CDP and exercises the
   upload �?parse �?display �?handoff flow end to end. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { out: fixtureDir } = require("./make-fixtures");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9791;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const sourcePng = "./Desktop\\Lantu\\checks\\dashboard\\final3-1440.png";
if (fs.existsSync(sourcePng)) fs.copyFileSync(sourcePng, path.join(fixtureDir, "picture.png"));

fs.writeFileSync(path.join(fixtureDir, "card.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240" viewBox="0 0 360 240">' +
  '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2878FF"/><stop offset="1" stop-color="#7FB0FF"/></linearGradient></defs>' +
  '<rect id="bg" data-name="卡片背景" x="0" y="0" width="360" height="240" rx="18" fill="url(#g)"/>' +
  '<text id="title" data-name="卡片标题" x="28" y="58" font-family="PingFang SC" font-size="22" font-weight="600" fill="#FFFFFF">设计交付</text>' +
  '<text id="desc" data-name="卡片说明" x="28" y="84" font-family="PingFang SC" font-size="13" fill="#EAF1FF">尺寸、颜色、间距一次说明</text>' +
  '<rect id="pill" data-name="标签" x="28" y="108" width="92" height="26" rx="13" fill="#FFFFFF" fill-opacity="0.22"/>' +
  '<text id="pill-label" data-name="标签文字" x="74" y="125" text-anchor="middle" font-family="PingFang SC" font-size="11" fill="#FFFFFF">自动标注</text>' +
  '<circle id="dot" data-name="装饰圆" cx="302" cy="190" r="48" fill="#FFFFFF" fill-opacity="0.16"/>' +
  '</svg>');

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-import-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=qa-import"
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
      if (response.result && response.result.exceptionDetails) {
        throw new Error(JSON.stringify(response.result.exceptionDetails));
      }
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

    results.opened = await evaluate(`({
      empty: !document.getElementById('pjEmpty').hidden,
      emptyTitle: document.querySelector('#pjEmpty h2').textContent.trim(),
      uploadButton: Boolean(document.querySelector('[data-tool="image"]')),
      leftUpload: Boolean(document.getElementById('pjTreeUpload')),
      dialogHidden: document.getElementById('pjUploadDialog').hidden,
      url: location.hash
    })`);
    await shot("01-empty");

    await evaluate(`document.getElementById('pjEmptySample').click()`);
    await sleep(1400);
    results.sample = await evaluate(`(() => {
      const screen = document.querySelector('.pj-imported');
      const r = screen ? screen.getBoundingClientRect() : null;
      return {
        dialogHidden: document.getElementById('pjUploadDialog').hidden,
        artboards: document.querySelectorAll('.pj-imported').length,
        screenW: r ? Math.round(r.width) : 0,
        layers: screen ? screen.querySelectorAll('[data-di-index]').length : 0,
        specOpen: !document.getElementById('pjSpec').hidden,
        activeTab: document.querySelector('[data-spec-tab-switch].is-active') && document.querySelector('[data-spec-tab-switch].is-active').textContent.trim(),
        specText: document.getElementById('pjSpecBody').textContent.slice(0, 400),
        treeUploadGroup: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()),
        toast: document.getElementById('pjToast').textContent
      };
    })()`);
    await shot("02-sample");

    results.handoff = await evaluate(`({
      colors: Array.from(document.querySelectorAll('.pj-handoff-swatch b')).slice(0, 6).map(n => n.textContent.trim()),
      types: Array.from(document.querySelectorAll('.pj-handoff-type')).slice(0, 4).map(n => n.textContent.replace(/\\s+/g,' ').trim()),
      buttons: Array.from(document.querySelectorAll('.pj-handoff-actions button')).map(n => n.textContent.trim()),
      meta: document.querySelector('.pj-handoff-meta') && document.querySelector('.pj-handoff-meta').textContent.replace(/\\s+/g,' ').trim()
    })`);

    await send("Page.reload", { ignoreCache: true });
    await sleep(1400);
    results.persisted = await evaluate(`({
      artboards: document.querySelectorAll('.pj-imported').length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()),
      specOpen: !document.getElementById('pjSpec').hidden
    })`);

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(250);
    await setFiles([path.join(fixtureDir, "card.svg")]);
    results.svgQueued = await evaluate(`({
      rows: document.querySelectorAll('.pj-upload-row').length,
      startDisabled: document.getElementById('pjUploadStart').disabled,
      state: document.querySelector('.pj-upload-row-state') && document.querySelector('.pj-upload-row-state').textContent.trim()
    })`);
    await shot("03-upload-dialog");
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(1600);
    results.svgParsed = await evaluate(`({
      dialogHidden: document.getElementById('pjUploadDialog').hidden,
      artboards: document.querySelectorAll('.pj-imported').length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()),
      layers: (() => { const s = Array.from(document.querySelectorAll('.pj-imported')).pop(); return s ? s.querySelectorAll('[data-di-index]').length : 0; })(),
      specText: document.getElementById('pjSpecBody').textContent.slice(0, 300),
      toast: document.getElementById('pjToast').textContent
    })`);
    await shot("04-svg");

    await evaluate(`document.querySelector('[data-spec-tab-switch="layers"]').click()`);
    await sleep(300);
    results.svgLayers = await evaluate(`Array.from(document.querySelectorAll('[data-spec-layer]')).map(n => n.textContent.replace(/\\s+/g,' ').trim())`);
    await evaluate(`Array.from(document.querySelectorAll('[data-spec-layer]')).find(n => n.textContent.indexOf('卡片标题') > -1).click()`);
    await sleep(350);
    results.svgSelection = await evaluate(`({
      tab: (document.querySelector('[data-spec-tab-switch].is-active') || {}).textContent || '',
      name: document.querySelector('#pjSpecBody .pj-sp-row:first-child .pj-sp-field span') && document.querySelector('#pjSpecBody .pj-sp-row:first-child .pj-sp-field span').textContent,
      chips: Array.from(document.querySelectorAll('.pj-sp-field')).map(n => n.textContent.trim()),
      textRows: Array.from(document.querySelectorAll('.pj-sp-row')).map(n => n.textContent.replace(/\\s+/g,' ').trim()),
      cells: Array.from(document.querySelectorAll('.pj-sp-field')).map(n => n.textContent.replace(/\\s+/g,' ').trim())
    })`);
    await shot("04b-svg-text");

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(250);
    await setFiles([path.join(fixtureDir, "picture.png")]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(2200);
    results.pngParsed = await evaluate(`({
      artboards: document.querySelectorAll('.pj-imported').length,
      lastW: (() => { const s = Array.from(document.querySelectorAll('.pj-imported')).pop(); return s ? parseInt(s.style.width, 10) : 0; })(),
      palette: Array.from(document.querySelectorAll('.pj-handoff-swatch b')).slice(0, 5).map(n => n.textContent.trim()),
      device: document.getElementById('pjSpecDevice').textContent,
      size: document.getElementById('pjSpecDeviceSize').textContent,
      toast: document.getElementById('pjToast').textContent
    })`);
    await shot("05-png");

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(250);
    await setFiles([path.join(fixtureDir, "login.sketch")]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(2000);
    results.sketchParsed = await evaluate(`(() => {
      const screens = Array.from(document.querySelectorAll('.pj-imported'));
      const last = screens[screens.length - 1];
      return {
        artboards: screens.length,
        groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()),
        sketchW: last ? last.style.width : '',
        sketchH: last ? last.style.height : '',
        lastLayers: last ? last.querySelectorAll('[data-di-index]').length : 0,
        hasText: last ? last.textContent.indexOf('欢迎回来') > -1 : false,
        images: last ? last.querySelectorAll('img').length : 0,
        warning: (() => { const el = document.querySelector('.pj-handoff .pj-upload-error'); return el ? el.textContent : ''; })(),
        device: document.getElementById('pjSpecDevice').textContent,
        specText: document.getElementById('pjSpecBody').textContent.slice(0, 300),
        toast: document.getElementById('pjToast').textContent,
        texts: last ? Array.from(last.querySelectorAll('.pj-di-text')).map(el => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { txt: el.textContent, style: el.getAttribute('style'), size: cs.fontSize, color: cs.color, align: cs.textAlign, weight: cs.fontWeight, w: Math.round(r.width), h: Math.round(r.height) };
        }) : []
      };
    })()`);
    await shot("06-sketch");

    await evaluate(`document.querySelector('[data-spec-tab-switch="handoff"]').click()`);
    await sleep(300);
    results.sketchHandoff = await evaluate(`({
      meta: document.querySelector('.pj-handoff-meta').textContent.replace(/\\s+/g,' ').trim(),
      colors: Array.from(document.querySelectorAll('.pj-handoff-swatch b')).map(n => n.textContent.trim()),
      types: Array.from(document.querySelectorAll('.pj-handoff-type span')).slice(0, 5).map(n => n.textContent.trim()),
      radii: Array.from(document.querySelectorAll('.pj-handoff-tag')).map(n => n.textContent.trim())
    })`);
    await shot("07-handoff");

    /* Real .sketch files are deflate-compressed, not stored. */
    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(250);
    await setFiles([path.join(fixtureDir, "login-deflate.sketch")]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(2000);
    results.deflateSketch = await evaluate(`(() => {
      const screens = Array.from(document.querySelectorAll('.pj-imported'));
      const last = screens[screens.length - 1];
      return {
        artboards: screens.length,
        layers: last ? last.querySelectorAll('[data-di-index]').length : 0,
        hasText: last ? last.textContent.indexOf('欢迎回来') > -1 : false,
        toast: document.getElementById('pjToast').textContent
      };
    })()`);

    /* A richer file: shared styles, a real gradient, a symbol master and an
       instance with a text override. */
    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(250);
    await setFiles([path.join(fixtureDir, "rich.sketch")]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(2200);
    await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('组件') > -1);
      if (row) row.click();
    })()`);
    await sleep(700);
    results.richSketch = await evaluate(`(() => {
      const board = document.querySelector('.pj-imported[data-spec-name="交付�?]');
      const named = (name) => board ? board.querySelector('[data-spec-name="' + name + '"]') : null;
      const styleOf = (el) => el ? el.getAttribute('style') : '';
      const csOf = (el) => el ? getComputedStyle(el) : null;
      const title = named('共享标题');
      const sharedRect = named('共享样式按钮');
      const hero = named('渐变头图');
      const label = Array.from(board ? board.querySelectorAll('.pj-di-text') : []).find(n => n.textContent === '立即查看');
      const button = Array.from(board ? board.querySelectorAll('.pj-di-shape') : []).find(n => {
        const s = n.getAttribute('style') || '';
        return s.indexOf('160px') > -1 && s.indexOf('44px') > -1 && s.indexOf('border-radius:22px') > -1;
      });
      return {
        artboards: document.querySelectorAll('.pj-imported').length,
        boardFound: Boolean(board),
        layers: board ? board.querySelectorAll('[data-di-index]').length : 0,
        hasOverrideText: Boolean(label),
        textCount: board ? board.querySelectorAll('.pj-di-text').length : 0,
        heroStyle: styleOf(hero),
        sharedFill: styleOf(sharedRect),
        titleStyle: styleOf(title),
        titleFont: csOf(title) ? csOf(title).fontFamily : '',
        titleWeight: csOf(title) ? csOf(title).fontWeight : '',
        buttonStyle: styleOf(button),
        warning: (() => { const el = document.querySelector('.pj-handoff .pj-upload-error'); return el ? el.textContent : ''; })(),
        handoffMeta: document.querySelector('.pj-handoff-meta') ? document.querySelector('.pj-handoff-meta').textContent.replace(/\\s+/g,' ').trim() : ''
      };
    })()`);
    await shot("06b-rich-sketch");

    results.realSketch = [];
    const realNames = ["groups", "prototypes", "symbols", "symbol-overrides", "library-styles", "library-symbols", "text", "images", "shapes", "shape-paths", "blur", "export-formats", "slice"];
    for (const name of realNames) {
      const file = path.join(fixtureDir, "real-" + name + ".sketch");
      if (!fs.existsSync(file)) continue;
      await evaluate(`document.querySelector('[data-tool="image"]').click()`);
      await sleep(200);
      await setFiles([file]);
      await evaluate(`document.getElementById('pjUploadStart').click()`);
      await sleep(1700);
      const row = await evaluate(`(() => {
        const screens = Array.from(document.querySelectorAll('.pj-imported'));
        const last = screens[screens.length - 1];
        const dialog = document.getElementById('pjUploadDialog');
        return {
          name: ${JSON.stringify(name)},
          artboards: screens.length,
          board: last ? last.getAttribute('data-spec-name') : '',
          size: last ? (last.style.width + ' x ' + last.style.height) : '',
          layers: last ? last.querySelectorAll('[data-di-index]').length : 0,
          texts: last ? last.querySelectorAll('.pj-di-text').length : 0,
          images: last ? last.querySelectorAll('img').length : 0,
          dialogOpen: !dialog.hidden,
          error: (() => { const el = document.querySelector('#pjUploadDialog .pj-upload-error, .pj-handoff .pj-upload-error'); return el && el.offsetParent ? el.textContent.replace(/\\s+/g,' ').trim() : ''; })(),
          toast: document.getElementById('pjToast').textContent
        };
      })()`);
      results.realSketch.push(row);
      if (row.dialogOpen) await evaluate(`document.querySelector('#pjUploadDialog [data-close]') && document.querySelector('#pjUploadDialog [data-close]').click()`);
      await sleep(150);
    }

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(900);
    results.mobile = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      dialogWidth: (() => { const el = document.querySelector('#pjUploadDialog .pj-dialog-card'); return el ? Math.round(el.getBoundingClientRect().width) : 0; })(),
      canvasScroll: document.querySelector('.pj-canvas').scrollWidth
    })`);
    await shot("08-mobile");
    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(300);
    results.mobileDialog = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      width: Math.round(document.querySelector('#pjUploadDialog .pj-dialog-card').getBoundingClientRect().width),
      left: Math.round(document.querySelector('#pjUploadDialog .pj-dialog-card').getBoundingClientRect().left)
    })`);
    await shot("09-mobile-dialog");

    results.errors = errors;
    fs.writeFileSync(path.join(outDir, "import-results.json"), JSON.stringify(results, null, 2));
    console.log("done: " + path.join(outDir, "import-results.json"));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
