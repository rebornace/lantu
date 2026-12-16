
/* Team-space project entry must open the full design canvas; only a later
   canvas double-click opens one board's detail. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9868 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-project-entry-" + Date.now(),
  "file:///" + dist.replace(/\\/g, "/") + "#/item"], { stdio: "ignore" });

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
    await sleep(1400);

    await ev("localStorage.setItem('yt_projects', " + JSON.stringify(JSON.stringify([{ id: 'entry-project', name: '入口测试项目', type: 'project', folder: 'all', created: true }])) + "); localStorage.setItem('yt_last_board_entry-project', " + JSON.stringify(JSON.stringify({ designId: 'design-entry', artIndex: 0, name: '画板一' })) + "); true");
    await send("Page.reload", { ignoreCache: true });
    await sleep(1400);
    await ev("(() => { window.YTCloud.status = function () { return { online: false }; }; window.DI.load = async function () { return [{ id: 'design-entry', name: '入口设计稿', format: 'fig', parserVersion: 6, artboards: [{ name: '画板一', width: 800, height: 600, layers: [] }, { name: '画板二', width: 800, height: 600, layers: [] }] }]; }; window.DI.isStale = function () { return false; }; window.DI.save = async function () {}; return true; })()");
    await waitFor("!!document.querySelector('[data-tree-project=entry-project]')");
    await ev("document.querySelector('[data-tree-project=entry-project]').click(); true");
    await waitFor("!document.getElementById('projectPage').hidden");
    await sleep(900);
    results.entry = await ev("({ hash: location.hash, spec: !document.getElementById('pjSpec').hidden, boards: document.querySelectorAll('.pj-artboard').length })");

    await ev("(() => { const art = document.querySelector('.pj-artboard'); art.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden");
    results.detail = await ev("({ hash: location.hash, spec: !document.getElementById('pjSpec').hidden, boards: document.querySelectorAll('.pj-artboard').length })");

    const checks = [
      [results.entry.hash.indexOf("inspect=1") < 0 && !results.entry.spec && results.entry.boards > 1, "team-space project click opens the full design canvas"],
      [results.detail.hash.indexOf("inspect=1") > -1 && results.detail.spec && results.detail.boards === 1, "a later canvas double-click opens one board detail"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "project-entry.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
