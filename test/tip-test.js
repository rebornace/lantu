/* Checks the original's first-selection tip: top info toast, 520 px wide on
   desktop, five seconds, "不再提醒" hides it for good, no sideways scroll. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9797;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=390,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-tip-${Date.now()}`,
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
        errors.push((message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description) || "exception");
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
    async function clickAt(point) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
      await sleep(300);
    }
    async function firstScreenPoint() {
      return evaluate(`(() => {
        const el = document.querySelector('.pj-screen-wrap');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: Math.min(r.top + 80, r.bottom - 20) };
      })()`);
    }
    async function tipState() {
      return evaluate(`(() => {
        const tip = document.getElementById('pjShiftTip');
        const box = tip.getBoundingClientRect();
        const style = getComputedStyle(tip);
        return {
          hidden: tip.hidden,
          display: style.display,
          box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) },
          bg: style.backgroundColor,
          border: style.borderColor,
          color: getComputedStyle(tip.querySelector('.pj-shift-text')).color,
          text: tip.querySelector('.pj-shift-text').textContent.trim(),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth
        };
      })()`);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(1700);
    results.before = await tipState();
    await clickAt(await firstScreenPoint());
    results.afterPick = await tipState();
    await shot("30-tip-phone");
    await sleep(5400);
    results.afterFiveSeconds = await tipState();

    await clickAt(await firstScreenPoint());
    await sleep(300);
    await evaluate(`document.getElementById('pjShiftTipDismiss').click()`);
    await sleep(200);
    results.afterDismiss = await tipState();
    results.storedOff = await evaluate(`localStorage.getItem('yt_show_select_tip_off')`);
    await evaluate(`location.reload()`);
    await sleep(1700);
    await clickAt(await firstScreenPoint());
    results.afterReloadPick = await tipState();
    await shot("30b-tip-phone-dismissed");

    results.errors = errors;
    console.log(JSON.stringify(results, null, 2));
    if (errors.length) process.exitCode = 1;
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
