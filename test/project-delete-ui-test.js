/* Deleting a project from the 团队空间 card menu must drop it from BOTH the
   home cards and the left 团队空间 tree without a manual reload. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-project-delete-ui-"));
const port = 12180 + Math.floor(Math.random() * 60);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "project-delete-ui.sqlite"),
    STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = String(payload.length); }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
function getJson(p) {
  return new Promise((resolve, reject) => http.get({ hostname: "127.0.0.1", port: debugPort, path: p }, (res) => {
    let d = "";
    res.on("data", (c) => { d += c; });
    res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
  }).on("error", reject));
}

(async () => {
  const checks = [], results = {}, errors = [];
  let browser = null;
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    for (let i = 0; i < 120; i += 1) {
      try { if ((await request("GET", "/api/health")).status === 200) break; } catch (error) { /* retry */ }
      await sleep(150);
    }
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "删除测试" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "delete-me", name: "待删除项目", teamId });
    await request("POST", "/api/projects", token, { id: "keep-me", name: "保留项目", teamId });

    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i += 1) { try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ } if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception");
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) { /* retry */ } await sleep(120); } throw new Error("timed out: " + expression); };
    const ids = (selector) => ev("Array.from(document.querySelectorAll('" + selector + "')).map(function (n) { return n.getAttribute('data-tree-project') || n.getAttribute('data-id'); })");
    const treeIds = () => ids("#wbTree [data-tree-project]");
    const cardIds = () => ids("#wbCards .wb-card");

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online && window.WB_PROJECTS && WB_PROJECTS.some(function (p) { return p.id === 'delete-me'; })");

    /* both lists show the two projects first */
    await waitFor("document.querySelectorAll('#wbCards .wb-card').length === 2 && document.querySelectorAll('#wbTree [data-tree-project]').length >= 2");
    results.treeBefore = await treeIds();
    results.cardsBefore = await cardIds();
    check("the project shows in the 团队空间 tree and the home cards before the delete", results.treeBefore.indexOf("delete-me") > -1 && results.cardsBefore.indexOf("delete-me") > -1);

    /* delete it through its real entry point: the card's more button → 删除 → confirm */
    await ev("(() => { const card = document.querySelector('#wbCards .wb-card[data-id=\"delete-me\"]'); card.querySelector('[data-card-more]').click(); return true; })()");
    await waitFor("!!document.querySelector('#wbCardMenu [data-wb-card-action=\"delete\"]')");
    await ev("document.querySelector('#wbCardMenu [data-wb-card-action=\"delete\"]').click(); true");
    await waitFor("!!document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]')");
    await ev("document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click(); true");
    await waitFor("!document.querySelector('.wb-dialog-layer') && (document.querySelector('#wbToast') || {}).textContent.indexOf('回收站') > -1", 15000);

    results.treeAfter = await treeIds();
    results.cardsAfter = await cardIds();
    check("the home cards drop the deleted project", results.cardsAfter.indexOf("delete-me") < 0 && results.cardsAfter.indexOf("keep-me") > -1);
    check("the 团队空间 tree drops the deleted project without a reload", results.treeAfter.indexOf("delete-me") < 0 && results.treeAfter.indexOf("keep-me") > -1);

    /* the same through the tree's own more button: the tree and cards stay in step */
    await ev("(() => { const row = document.querySelector('#wbTree [data-tree-project=\"keep-me\"]'); row.querySelector('[data-tree-project-more]').click(); return true; })()");
    await waitFor("!!document.querySelector('#wbCardMenu [data-wb-card-action=\"delete\"]')");
    await ev("document.querySelector('#wbCardMenu [data-wb-card-action=\"delete\"]').click(); true");
    await waitFor("!!document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]')");
    await ev("document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click(); true");
    await waitFor("!document.querySelector('.wb-dialog-layer')", 15000);
    await sleep(600);
    results.treeFinal = await treeIds();
    results.cardsFinal = await cardIds();
    check("deleting from the tree's own menu clears both lists", results.treeFinal.indexOf("keep-me") < 0 && results.cardsFinal.indexOf("keep-me") < 0);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "project-delete-ui.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
