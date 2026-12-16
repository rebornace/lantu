/* Checks that a design imported with the current parser is re-read from the
   saved source file after the parser version is lowered (simulating an
   upgrade), and that projects without a source show the re-upload hint. */
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9871;
const dist = path.join(__dirname, "..", "dist", "index.html");
const url = "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?pid=demo-project&room=UPGRADE1";
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${port}`, "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-up-${Date.now()}`, url], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 100; i++) { try { page = (await getJson("/json/list")).find(x => x.type === "page"); if (page) break; } catch (e) {} await new Promise(r => setTimeout(r, 250)); }
  const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pend = new Map(); const errors = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description); };
  await new Promise(r => ws.onopen = r);
  const send = (method, params) => new Promise(done => { const i = ++id; pend.set(i, done); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
  await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable"); await new Promise(r => setTimeout(r, 2000));
  const results = {};
  await ev(`document.querySelector('[data-tool="image"]').click()`); await new Promise(r => setTimeout(r, 300));
  const doc = await send("DOM.getDocument", { depth: -1 });
  const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
  await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [path.join(__dirname, "fixtures", "card.svg")] });
  await ev(`document.getElementById('pjUploadStart').click()`); await new Promise(r => setTimeout(r, 2500));
  results.imported = await ev(`(() => { const d = Object.values(window.__DI_DESIGNS)[0]; return {version: d.parserVersion, name: d.fileName}; })()`);
  results.sourceSaved = await ev(`new Promise(resolve => { const req = indexedDB.open('yuntu-designs', 2); req.onsuccess = () => { const db=req.result; const tx=db.transaction('sources','readonly'); const all=tx.objectStore('sources').getAll(); all.onsuccess=()=>resolve(all.result.map(r=>({name:r.name,size:r.size}))); all.onerror=()=>resolve([]); }; req.onerror=()=>resolve([]); })`);
  await ev(`new Promise(resolve => { const req=indexedDB.open('yuntu-designs',2); req.onsuccess=()=>{ const db=req.result; const tx=db.transaction('projects','readwrite'); const s=tx.objectStore('projects').getAll(); s.onsuccess=()=>{ s.result.forEach(r=>{ (r.designs||[]).forEach(d=>{ d.parserVersion=0; }); s.transaction.objectStore('projects').put(r); }); }; tx.oncomplete=()=>resolve(true); tx.onerror=()=>resolve(false); }; req.onerror=()=>resolve(false); })`);
  await send("Page.reload", { ignoreCache: true }); await new Promise(r => setTimeout(r, 6000));
  results.afterReload = await ev(`(() => { const list=Object.values(window.__DI_DESIGNS||{}); return {versions:list.map(d=>d.parserVersion), designs:list.length, staleHidden:document.getElementById('pjStale').hidden, staleText:document.getElementById('pjStaleText').textContent, toast:document.querySelector('.pj-toast')&&document.querySelector('.pj-toast').textContent}; })()`);
  results.errors = errors.filter(Boolean);
  console.log(JSON.stringify(results, null, 2));
  child.kill(); setTimeout(() => process.exit(0), 300);
})().catch(e => { console.error("TEST FAILED", e); child.kill(); process.exit(1); });
