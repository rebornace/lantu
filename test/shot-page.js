/* Screenshot a local page for comparison: node test/shot-page.js <file-or-url> <out-name> [width] [height] */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const target = process.argv[2];
const name = process.argv[3] || "shot";
const width = Number(process.argv[4] || 1440);
const height = Number(process.argv[5] || 900);
if (!target) {
  console.error("用法: node test/shot-page.js <file-or-url> <out-name> [width] [height]");
  process.exit(2);
}

const url = /^https?:|^file:/.test(target) ? target : "file:///" + path.resolve(target).replace(/\\/g, "/");
const port = 9817;
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(process.env.BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--window-size=${width},${height}`,
  `--user-data-dir=${path.join(os.tmpdir(), "chrome-shot-" + Date.now())}`,
  url
], { stdio: "ignore" });

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

(async () => {
  try {
    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(1600);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    const file = path.join(outDir, name + ".png");
    fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"));
    const info = await send("Runtime.evaluate", { expression: "JSON.stringify({title: document.title, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth, nodes: document.querySelectorAll('*').length})", returnByValue: true });
    console.log(JSON.stringify({ file, info: JSON.parse(info.result.result.value) }, null, 2));
  } catch (error) {
    console.error("FAILED", (error && error.stack) || error);
    process.exitCode = 1;
  } finally {
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
