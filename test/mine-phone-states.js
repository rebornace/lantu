/* Checks the rebuild's sign-in states on a phone width: no sideways scroll, panels fit. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = Number(process.env.PORT || 9809);
const url = process.argv[2] || "http://127.0.0.1:60809/";
const width = Number(process.argv[3] || 390);
const outDir = path.join(__dirname, "out", "live");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--window-size=${width},900`,
  `--user-data-dir=./AppData/Local\\Temp\\edge-phone-${Date.now()}`,
  url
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
      const page = pages.find((item) => item.type === "page" && !item.url.startsWith("devtools"));
      if (page) return page;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("no page");
}

(async () => {
  const results = { states: {} };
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
    if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails).slice(0, 300));
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function shot(name) {
    await sleep(350);
    const response = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, `phone${width}-${name}.png`), Buffer.from(response.result.data, "base64"));
    const metrics = await evaluate(`(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth, scrollHeight: document.documentElement.scrollHeight }))()`);
    results.states[name] = metrics;
  }
  async function click(selector) {
    const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    await sleep(500);
    return ok;
  }

  try {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(3000);
    await shot("01-home");
    await click(".wx-box");
    await shot("02-wechat");
    await click("[data-back='login'], .loginView .back");
    await click(".dingding-box");
    await shot("03-dingtalk");
    await click("[data-back='login'], .loginView .back");
    await click(".sso-box");
    await shot("04-sso");
    await click("[data-back='login'], .loginView .back");
    await click(".agreement .lanhu[data-doc='service']");
    await shot("05-doc");
    await evaluate(`document.querySelectorAll('[data-close="doc"]')[0].click()`);
    await sleep(400);
    await evaluate(`(() => { const el = document.querySelector('input.phoneView');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, 'test@example.com'); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await click(".loginButton.registerButton");
    await shot("06-agree");
    await click("#agreeOk");
    await sleep(1500);
    await shot("07-password");
  } catch (error) {
    results.error = String(error);
  }

  fs.writeFileSync(path.join(outDir, `phone${width}-states.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
