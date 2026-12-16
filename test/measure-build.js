/* Open the built workbench in headless Edge and report measured boxes. */
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9893;
const dist = path.join(__dirname, "..", "dist", "index.html");
const width = Number(process.argv[2] || 1440);
const height = Number(process.argv[3] || 900);

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--window-size=${width},${height}`,
  `--user-data-dir=./AppData/Local\\Temp\\edge-measure-${Date.now()}`,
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
  const target = await waitForPage();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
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
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  require("fs").writeFileSync(path.join(__dirname, "out", `mine-workbench-cdp-${width}.png`), Buffer.from(shot.result.data, "base64"));
  const result = await evaluate(`(() => {
    const info = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1), disp:c.display, pos:c.position, over:c.overflowY }; };
    return {
      inner: [innerWidth, innerHeight],
      doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      workbench: info('.workbench'),
      top: info('.wb-top'),
      body: info('.wb-body'),
      sider: info('.wb-sider'),
      main: info('.wb-main'),
      head: info('.wb-head'),
      createRow: info('.wb-create-row'),
      createAI: info('.wb-create-ai'),
      createProject: info('.wb-create-project'),
      createFolder: info('.wb-create-folder-btn'),
      createMore: info('.wb-create-more'),
      recommend: info('.wb-recommend'),
      filter: info('.wb-filter'),
      cards: info('.wb-cards'),
      card: info('.wb-card'),
      siderFoot: info('.wb-sider-foot'),
      actions: info('.wb-actions'),
      action1: info('.wb-actions .wb-icon-btn:nth-child(2)'),
      avatar: info('.wb-avatar'),
      recClose: info('.wb-rec-close'),
      recTitle: info('.wb-rec-title'),
      recItem: info('.wb-rec-item'),
      recCover: info('.wb-rec-cover'),
      recInfo: info('.wb-rec-info'),
      filters: info('.wb-tools'),
      type: info('.wb-tools .wb-select'),
      siderSpaceHead: info('.wb-space-head'),
      treeFirst: info('.wb-tree-item')
    };
  })()`);
  console.log(JSON.stringify(result, null, 2));
  ws.close();
  child.kill();
})().catch((error) => { console.error(error); child.kill(); process.exit(1); });
