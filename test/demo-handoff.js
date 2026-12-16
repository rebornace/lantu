const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9795;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-demo-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 60; i += 1) { try { const pages = await getJson("/json/list"); page = pages.find((x) => x.type === "page"); if (page) break; } catch (e) {} await new Promise((r) => setTimeout(r, 200)); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  async function shot(name) { const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(r.result.data, "base64")); }
  await send("Runtime.enable");
  await send("Page.enable");
  await new Promise((r) => setTimeout(r, 900));
  await ev(`document.getElementById('pjSpecBtn').click()`);
  await new Promise((r) => setTimeout(r, 400));
  await ev(`document.querySelector('[data-spec-tab-switch="handoff"]').click()`);
  await new Promise((r) => setTimeout(r, 400));
  const out = await ev(`({
    meta: document.querySelector('.pj-handoff-meta').textContent.replace(/\\s+/g,' ').trim(),
    colors: Array.from(document.querySelectorAll('.pj-handoff-swatch b')).map(n=>n.textContent),
    types: Array.from(document.querySelectorAll('.pj-handoff-type span')).slice(0,6).map(n=>n.textContent),
    tags: Array.from(document.querySelectorAll('.pj-handoff-tag')).map(n=>n.textContent),
    buttons: Array.from(document.querySelectorAll('.pj-handoff-actions button')).map(n=>n.textContent.trim()),
    assets: document.querySelectorAll('.pj-handoff-asset').length,
    scrollWidth: document.documentElement.scrollWidth
  })`);
  fs.writeFileSync(path.join(outDir, "demo-handoff.json"), JSON.stringify(out, null, 2));
  await shot("13-demo-handoff");
  console.log("ok");
  child.kill();
  setTimeout(() => process.exit(0), 300);
})();
