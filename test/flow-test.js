/* Tests the path a person takes: workbench �?new project �?upload �?back �?   reopen �?reload, plus the phone width. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9792;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fixture = path.join(__dirname, "fixtures", "login.sketch");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-flow-${Date.now()}`,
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
      await sleep(350);
    }
    async function mouseClick(selector) {
      const point = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    }
    async function setInput(selector, value) {
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(900);

    results.workbench = await evaluate(`({
      cards: document.querySelectorAll('.wb-card').length,
      title: document.querySelector('.wb-title') && document.querySelector('.wb-title').textContent,
      createVisible: Boolean(document.querySelector('[data-add="project"]'))
    })`);

    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await setInput("#wbCreateName", "交付验收项目");
    await evaluate(`document.getElementById('wbCreateConfirm').click()`);
    await sleep(900);

    results.created = await evaluate(`({
      url: location.hash,
      stageOpen: !document.getElementById('projectPage').hidden,
      name: document.getElementById('pjName').textContent,
      empty: !document.getElementById('pjEmpty').hidden,
      cta: document.getElementById('pjEmptyUpload').textContent.trim()
    })`);
    await shot("10-new-project");

    await mouseClick('#pjEmptyUpload');
    await sleep(300);
    results.dialog = await evaluate(`({
      open: !document.getElementById('pjUploadDialog').hidden,
      title: document.getElementById('pjUploadTitle').textContent,
      drop: document.querySelector('.pj-drop b').textContent,
      formats: document.querySelector('.pj-drop > span:last-child').textContent,
      startDisabled: document.getElementById('pjUploadStart').disabled
    })`);
    await setFiles([fixture]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(1600);
    results.uploaded = await evaluate(`({
      dialogHidden: document.getElementById('pjUploadDialog').hidden,
      artboards: document.querySelectorAll('.pj-imported').length,
      specOpen: !document.getElementById('pjSpec').hidden,
      handoff: document.getElementById('pjSpecQuick').textContent.replace(/\\s+/g, ' ').trim(),
      treeTotal: document.getElementById('pjTreeCount').textContent,
      toast: document.getElementById('pjToast').textContent
    })`);
    await shot("11-uploaded");

    await evaluate(`document.getElementById('pjSpecClose').click()`);
    await sleep(300);
    await evaluate(`document.getElementById('pjBack').click()`);
    await sleep(800);
    results.backToList = await evaluate(`({
      cards: Array.from(document.querySelectorAll('.wb-card-name')).map(n => n.textContent.trim()),
      url: location.hash
    })`);

    await evaluate(`Array.from(document.querySelectorAll('.wb-card')).find(card => card.textContent.indexOf('交付验收项目') > -1).click()`);
    await sleep(900);
    results.reopened = await evaluate(`({
      url: location.hash,
      artboards: document.querySelectorAll('.pj-imported').length,
      name: document.getElementById('pjName').textContent
    })`);

    await send("Page.reload", { ignoreCache: true });
    await sleep(1200);
    results.afterReload = await evaluate(`({
      url: location.hash,
      artboards: document.querySelectorAll('.pj-imported').length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim())
    })`);

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    results.mobile = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      artboardVisible: Boolean(document.querySelector('.pj-imported')),
      treeFab: getComputedStyle(document.getElementById('pjTreeFab')).display
    })`);
    await shot("12-mobile-stage");

    await evaluate(`document.getElementById('pjSpecBtn').click()`);
    await sleep(500);
    await evaluate(`document.querySelector('[data-spec-tab-switch="handoff"]').click()`);
    await sleep(400);
    results.mobileHandoff = await evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      panelHeight: Math.round(document.getElementById('pjSpec').getBoundingClientRect().height),
      panelTop: Math.round(document.getElementById('pjSpec').getBoundingClientRect().top),
      colors: document.querySelectorAll('.pj-handoff-swatch').length,
      actions: Array.from(document.querySelectorAll('.pj-handoff-actions button')).map(n => n.textContent.trim())
    })`);
    await shot("12b-mobile-handoff");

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
