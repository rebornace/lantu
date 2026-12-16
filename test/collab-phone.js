const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9861;
const dist = path.join(__dirname, "..", "dist", "index.html");
const out = path.join(__dirname, "out");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--remote-debugging-port=${port}`, "--window-size=390,844", `--user-data-dir=./AppData/Local\\Temp\\edge-cp-${Date.now()}`, "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?pid=demo-project&room=PHONE1"], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 80; i++) { try { page = (await getJson("/json/list")).find(x => x.type === "page"); if (page) break; } catch (e) {} await new Promise(r => setTimeout(r, 250)); }
  const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (method, params) => new Promise(done => { const i = ++id; pend.set(i, done); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.result.value;
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 2500));
  const res = {};
  res.scroll = await ev(`({sw:document.documentElement.scrollWidth, vw:innerWidth})`);
  res.head = await ev(`(() => { const p=document.getElementById('pjPresence'); const r=p.getBoundingClientRect(); return {hidden:p.hidden, w:r.width, right:r.right, text:document.getElementById('pjPresenceText').textContent}; })()`);
  const a = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(out, "collab-phone.png"), Buffer.from(a.result.data, "base64"));
  await ev(`document.getElementById('pjPresenceBtn').click()`); await new Promise(r => setTimeout(r, 500));
  res.share = await ev(`(() => { const d=document.getElementById('pjShareDialog'); const c=d.querySelector('.pj-dialog-card').getBoundingClientRect(); return {open:!d.hidden, w:c.width, left:c.left, right:c.right, scroll:document.documentElement.scrollWidth}; })()`);
  const b = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(out, "collab-phone-share.png"), Buffer.from(b.result.data, "base64"));
  console.log(JSON.stringify(res, null, 2));
  child.kill(); setTimeout(() => process.exit(0), 300);
})().catch(e => { console.error(e); child.kill(); process.exit(1); });
