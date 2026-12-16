/* Read the live sign-in page's testimonial a few times to see whether it is
   chosen per load or rotated on a timer. */
const { spawn } = require("child_process");
const http = require("http");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9802;
const url = "https://lanhuapp.com/sso/?redirect_to=https%3A%2F%2Flanhuapp.com%2Fdashboard%2F%23%2Fitem";
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-quote-${Date.now()}`, url], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 80; i += 1) { try { const pages = await getJson("/json/list"); page = pages.find((x) => x.type === "page"); if (page) break; } catch (e) {} await new Promise((r) => setTimeout(r, 250)); }
  if (!page) throw new Error("no page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  const read = () => ev(`(() => { const s = document.querySelector('.app-left .speech'); const n = document.querySelector('.app-left .name'); const g = document.querySelector('.app-left .signature'); return s ? { speech: s.innerText, name: n && n.innerText, signature: g && g.innerText, lines: s.getClientRects().length } : null; })()`);
  await new Promise((r) => setTimeout(r, 2500));
  const loads = [];
  for (let i = 0; i < 4; i += 1) {
    loads.push(await read());
    await send("Page.reload", { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 2600));
  }
  const before = await read();
  await new Promise((r) => setTimeout(r, 12000));
  const after = await read();
  console.log(JSON.stringify({ loads, before, after, changedOver12s: JSON.stringify(before) !== JSON.stringify(after) }, null, 2));
  child.kill();
  process.exit(0);
})().catch((error) => { console.error(error); child.kill(); process.exit(1); });
