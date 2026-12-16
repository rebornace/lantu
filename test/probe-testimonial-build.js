/* Reload the built sign-in page a few times: confirm each load picks one
   testimonial, keeps a 240 px six-line block, and logs no errors. */
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9803;
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-quote-build-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/")], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 80; i += 1) { try { const pages = await getJson("/json/list"); page = pages.find((x) => x.type === "page"); if (page) break; } catch (e) {} await new Promise((r) => setTimeout(r, 250)); }
  if (!page) throw new Error("no page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception");
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value || a.description).join(" "));
  };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  await send("Runtime.enable");
  const read = () => ev(`(() => { const s = document.querySelector('.app-left .speech'); const n = document.querySelector('.app-left .text-name .name'); const r = n && n.getBoundingClientRect(); const box = s && s.getBoundingClientRect(); return s ? { text: s.innerText, name: n && n.innerText, role: document.querySelector('.app-left .signature').innerText, height: box.height, top: box.top, nameWidth: r && r.width } : null; })()`);
  const out = [];
  await new Promise((r) => setTimeout(r, 900));
  for (let i = 0; i < 6; i += 1) {
    out.push(await read());
    await send("Page.reload", { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 900));
  }
  console.log(JSON.stringify({ loads: out, names: out.map((o) => o.name), errors }, null, 2));
  child.kill();
  process.exit(0);
})().catch((error) => { console.error(error); child.kill(); process.exit(1); });
