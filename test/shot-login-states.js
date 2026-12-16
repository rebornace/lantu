/* Screenshot the rebuilt sign-in overlays (WeChat, DingTalk, SSO) at three widths. */
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9899;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const [width, height, view, file] = [Number(process.argv[2] || 1440), Number(process.argv[3] || 900), process.argv[4] || "home", process.argv[5] || ""];

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--window-size=${width},${height}`,
  `--user-data-dir=./AppData/Local\\Temp\\edge-login-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/main/" + view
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
  if (file) {
    await evaluate(`document.getElementById('ssoTeam').value = ${JSON.stringify(file)}; document.getElementById('ssoTeam').dispatchEvent(new Event('input'));`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (process.env.CLICK) {
      await evaluate(`document.getElementById('ssoGo').click()`);
      await new Promise((resolve) => setTimeout(resolve, 1400));
    }
  }
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const name = `login-${view}-${width}${file ? "-filled" : ""}.png`;
  fs.writeFileSync(path.join(outDir, name), Buffer.from(shot.result.data, "base64"));
  const info = await evaluate(`(() => {
    const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [+r.x.toFixed(1), +r.y.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)]; };
    return {
      scroll: [document.documentElement.scrollWidth, innerWidth],
      hash: location.hash,
      title: box('[data-view="${view}"] .loginTitle'),
      qr: box('[data-view="${view}"] .qr-card'),
      combo: box('.sso-combo'),
      button: box('#ssoGo'),
      toolbar: box('.dd-toolbar'),
      errors: window.__errors || []
    };
  })()`);
  console.log(JSON.stringify({ name, info }, null, 2));
  ws.close();
  child.kill();
  process.exit(0);
})().catch((error) => { console.error(error); child.kill(); process.exit(1); });
