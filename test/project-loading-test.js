
/* Project detail must show a loading state instead of the empty upload screen. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = require("./browser").executable;
const port = 9808 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", `--user-data-dir=${require("./browser").profileDir("edge-project-loading-")}`,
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
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1300);
    await ev("window.__resolveDesigns = null; window.DI.load = function () { return new Promise(function (resolve) { window.__resolveDesigns = resolve; }); }; true");
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=empty-project'; true");
    await sleep(250);
    results.pending = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");
    await ev("window.__resolveDesigns([]); true");
    await sleep(500);
    results.empty = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");

    /* The same while the first check of the server connection is still on its
       way: the designs are read from the server once it is over, so until then
       the page keeps waiting and does not show the project as empty. */
    await ev("window.__realStatus = YTCloud.status; YTCloud.status = function () { return Object.assign({}, window.__realStatus(), { checking: true }); }; true");
    await ev("location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=empty-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([]); true");
    await sleep(500);
    results.checking = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");
    await ev("YTCloud.status = window.__realStatus; window.dispatchEvent(new CustomEvent('yt-cloud', { detail: window.__realStatus() })); true");
    await sleep(500);
    results.checked = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");
    const checks = [
      [results.pending.loading && !results.pending.empty && results.pending.world === "none", "project detail shows loading instead of the upload empty state"],
      [!results.empty.loading && results.empty.empty, "a genuinely empty project shows the upload state after loading"],
      [results.checking.loading && !results.checking.empty, "while the server connection is still being checked, the project waits in the loading state"],
      [!results.checked.loading && results.checked.empty, "once the check is over without a server, an empty project shows the upload state"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "project-loading.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
