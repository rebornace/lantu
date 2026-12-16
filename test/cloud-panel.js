/* Opens the new server panel against a live local server and photographs it. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const outDir = path.join(__dirname, "out");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-panel-"));
const port = 9300 + Math.floor(Math.random() * 120);
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
fs.mkdirSync(outDir, { recursive: true });

const server = spawn(process.execPath, ["--no-warnings", path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "panel.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0"
  }),
  stdio: "ignore"
});

const browser = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=9777", "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-panel-${Date.now()}`,
  base + "/#/item"
], { stdio: "ignore" });

function getJson(url) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    http.get({ host: target.hostname, port: target.port, path: target.pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function waitFor(fn, label) {
  for (let i = 0; i < 100; i += 1) {
    try { const value = await fn(); if (value) return value; } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("timeout: " + label);
}

(async () => {
  const page = await waitFor(async () => {
    const list = await getJson("http://127.0.0.1:9777/json/list");
    return list.find((item) => item.type === "page");
  }, "browser page");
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
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await send("Page.enable");
  await send("Runtime.enable");
  await sleep(900);
  await evaluate(`localStorage.setItem('yt_account', 'designer@example.com'); location.reload()`);
  await sleep(2400);
  await evaluate(`document.getElementById('wbCloudChip').click()`);
  await sleep(600);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(outDir, "cloud-panel.png"), Buffer.from(shot.result.data, "base64"));
  const text = await evaluate(`({
    title: document.getElementById('wbCloudStateTitle').textContent,
    db: document.getElementById('wbCloudDb').textContent,
    storage: document.getElementById('wbCloudStorage').textContent,
    projects: document.getElementById('wbCloudProjects').textContent,
    files: document.getElementById('wbCloudFiles').textContent
  })`);
  console.log(JSON.stringify(text, null, 2));
  browser.kill();
  server.kill();
  setTimeout(() => {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    process.exit(0);
  }, 300);
})();
