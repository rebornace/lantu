/* Screenshot and measure the rebuilt sign-in page at several widths. */
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const fs = require("fs");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9894;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const widths = (process.argv[2] || "1440,768,390").split(",").map(Number);

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--window-size=1440,900`,
  `--user-data-dir=./AppData/Local\\Temp\\edge-login-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/")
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
  for (const width of widths) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: 900 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(outDir, `login-${width}.png`), Buffer.from(shot.result.data, "base64"));
    const result = await evaluate(`(() => {
      const info = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1), fs:c.fontSize, lh:c.lineHeight, color:c.color, disp:c.display }; };
      return {
        inner: [innerWidth, innerHeight],
        doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        panel: info('.app-left'),
        speech: info('.speech'),
        nameBox: info('.name-box'),
        name: info('.name-box .name'),
        signature: info('.name-box .signature'),
        logo: info('.logo.white'),
        title: info('.loginView .loginTitle'),
        input: info('#account'),
        button: info('#submitAccount'),
        agreement: info('.agreement'),
        divider: info('.thirdLogin .line'),
        third: info('.open_wx_btn')
      };
    })()`);
    console.log(width, JSON.stringify(result));
  }
  ws.close();
  child.kill();
})().catch((error) => { console.error(error); child.kill(); process.exit(1); });
