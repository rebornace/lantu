
/* Design detail navigation should match Lanhu: canvas double-click opens a
   history entry, tree double-click only focuses, and back/X returns to overview. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9848 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-detail-route-" + Date.now(),
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

(async () => {
  const results = {};
  const errors = [];
  try {
    let page;
    for (let i = 0; i < 80 && !page; i++) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) {}
      if (!page) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails || {};
        errors.push((detail.exception && detail.exception.description) || detail.text || "exception");
      }
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const waitFor = async (expression, timeout = 7000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await ev(expression)) return true;
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1600);
    await waitFor("document.querySelectorAll('.pj-artboard').length > 0");
    await ev("document.querySelector('[data-zoom=in]').click(); true");
    await sleep(250);
    results.viewBefore = await ev("({ zoom: document.getElementById('pjZoomNum').textContent, transform: document.getElementById('pjWorld').style.transform })");

    await ev("(() => { const art = document.querySelector('.pj-artboard'); art.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden");
    results.opened = await ev("({ hash: location.hash, spec: !document.getElementById('pjSpec').hidden, project: !document.getElementById('projectPage').hidden, treeActive: (document.querySelector('.pj-board-item.is-active') || {}).getAttribute ? document.querySelector('.pj-board-item.is-active').getAttribute('data-gi') + '-' + document.querySelector('.pj-board-item.is-active').getAttribute('data-bi') : '' })");

    await ev("document.getElementById('pjBack').click(); true");
    await waitFor("document.getElementById('pjSpec').hidden");
    results.backButton = await ev("({ hash: location.hash, spec: !document.getElementById('pjSpec').hidden, project: !document.getElementById('projectPage').hidden, workbench: !document.getElementById('workbench').hidden, zoom: document.getElementById('pjZoomNum').textContent, transform: document.getElementById('pjWorld').style.transform, treeActive: (document.querySelector('.pj-board-item.is-active') || {}).getAttribute ? document.querySelector('.pj-board-item.is-active').getAttribute('data-gi') + '-' + document.querySelector('.pj-board-item.is-active').getAttribute('data-bi') : '' })");

    await ev("(() => { const art = document.querySelector('.pj-artboard'); art.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden");
    await ev("window.history.back(); true");
    await waitFor("document.getElementById('pjSpec').hidden");
    results.historyBack = await ev("({ hash: location.hash, project: !document.getElementById('projectPage').hidden })");

    await ev("(() => { const row = document.querySelector('.pj-board-item'); row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await sleep(350);
    results.treeDouble = await ev("({ hash: location.hash, spec: !document.getElementById('pjSpec').hidden })");

    await ev("(() => { const art = document.querySelector('.pj-artboard'); art.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden");
    const beforeHash = await ev("location.hash");
    await ev("(() => { const rows = document.querySelectorAll('.pj-board-item'); const row = rows[Math.min(1, rows.length - 1)]; row.click(); return true; })()");
    await sleep(450);
    results.treeSwitch = await ev("({ before: " + JSON.stringify(beforeHash) + ", after: location.hash, spec: !document.getElementById('pjSpec').hidden, boards: document.querySelectorAll('.pj-artboard').length })");

    const checks = [
      [results.opened.hash.indexOf("inspect=1") > -1 && results.opened.spec && results.opened.project, "canvas double-click opens a detail history entry"],
      [results.backButton.hash.indexOf("inspect=1") < 0 && !results.backButton.spec && results.backButton.project, "top back returns to the project overview"],
      [results.backButton.zoom === results.viewBefore.zoom && results.backButton.transform === results.viewBefore.transform, "returning from detail restores the overview zoom and position"],
      [results.backButton.treeActive === results.opened.treeActive, "returning from detail restores the overview selection"],
      [!results.historyBack.hash.includes("inspect=1") && results.historyBack.project, "browser back exits detail to the overview"],
      [!results.treeDouble.spec, "tree double-click focuses without opening detail"],
      [results.treeSwitch.spec && results.treeSwitch.after !== results.treeSwitch.before && results.treeSwitch.after.indexOf("inspect=1") > -1, "choosing another tree board stays in detail and updates the URL"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "detail-route.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
