
/* Parser upgrade metadata must not leave a permanent stale banner. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9828 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-parser-stale-" + Date.now(),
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
    await sleep(1300);

    await ev("(() => { window.YTCloud.status = function () { return { online: true }; }; window.YTCloud.listDesigns = async function () { return [{ id: 'design-current', name: '最新设计', parserVersion: 6, updatedAt: '2026-11-29T00:00:00.000Z' }]; }; window.YTCloud.getDesign = async function () { return { id: 'design-current', name: '最新设计', format: 'fig', artboards: [{ name: '画板', width: 800, height: 600, layers: [] }] }; }; window.DI.load = async function () { return []; }; window.DI.save = async function () {}; window.DI.isStale = function (design) { return !design || !design.parserVersion || Number(design.parserVersion) < 6; }; return true; })()");
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=metadata-project'; true");
    await waitFor("window.__DI_DESIGNS && !!window.__DI_DESIGNS['design-current']");
    await sleep(400);
    results.metadata = await ev("({ version: window.__DI_DESIGNS['design-current'].parserVersion, staleHidden: document.getElementById('pjStale').hidden })");

    await ev("(() => { window.__getDesignCalls = 0; window.YTCloud.getDesign = async function () { window.__getDesignCalls += 1; return { id: 'design-current', name: '最新设计', format: 'fig', artboards: [{ name: '画板', width: 800, height: 600, layers: [] }] }; }; window.DI.load = async function () { return [{ id: 'design-current', name: '最新设计', format: 'fig', updatedAt: '2026-11-29T00:00:00.000Z', artboards: [{ name: '画板', width: 800, height: 600, layers: [] }] }]; }; return true; })()");
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=metadata-local-project'; true");
    await waitFor("window.__DI_DESIGNS && !!window.__DI_DESIGNS['design-current']");
    await sleep(400);
    results.metadataLocal = await ev("({ version: window.__DI_DESIGNS['design-current'].parserVersion, staleHidden: document.getElementById('pjStale').hidden, calls: window.__getDesignCalls })");

    await ev("(() => { window.YTCloud.status = function () { return { online: false }; }; window.DI.load = async function () { return [{ id: 'design-old', name: '旧设计', parserVersion: 5, artboards: [{ name: '旧画板', width: 800, height: 600, layers: [] }] }]; }; window.DI.loadSource = async function () { return null; }; window.DI.isStale = function (design) { return !design || !design.parserVersion || Number(design.parserVersion) < 6; }; return true; })()");
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=no-source-project'; true");
    await waitFor("window.__DI_DESIGNS && !!window.__DI_DESIGNS['design-old']");
    await sleep(600);
    results.noSource = await ev("({ staleHidden: document.getElementById('pjStale').hidden, text: document.getElementById('pjStaleText').textContent })");

    const checks = [
      [results.metadata.version === 6 && results.metadata.staleHidden, "server parser metadata is merged into the payload"],
      [results.metadataLocal.version === 6 && results.metadataLocal.staleHidden && results.metadataLocal.calls === 0, "equal-timestamp local copies receive parser metadata without re-downloading"],
      [results.noSource.staleHidden, "designs without a reparse source do not keep a permanent upgrade banner"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "parser-stale.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
