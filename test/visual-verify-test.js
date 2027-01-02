/* Project page visual verification dialog: open from the header, upload a real screenshot file, compare against
   the design board through the session-authenticated page route, show baseline/screenshot/diff images and keep
   server-side history across reopening. Runs the real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-visual-verify-"));
const port = 15420 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "verify.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

let browser = null;

(async () => {
  const checks = [];
  const results = {};
  const errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "verify-ui@example.com", password: "verify ui password", name: "验证 UI 测试"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, {
      id: "verify-ui-proj", name: "实现验证项目", teamId,
      canvas: { groups: [{ id: "grp-verify", name: "实现验证", parentId: "" }], designGroups: { "verify-ui-design": "grp-verify" }, elements: [] }
    });
    const redPng = await sharp({ create: { width: 80, height: 60, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const screenshotPath = path.join(temp, "implementation.png");
    fs.writeFileSync(screenshotPath, redPng);
    const previewSrc = "data:image/png;base64," + redPng.toString("base64");
    const design = {
      id: "verify-ui-design", name: "实现验证设计稿", format: "internal", parserVersion: 6,
      artboards: [{
        name: "首页", width: 80, height: 60, background: "#FFFFFF", previewSrc,
        layers: [{ name: "背景", kind: "shape", x: 0, y: 0, w: 80, h: 60, fill: { hex: "#FF0000", alpha: 1 } }]
      }]
    };
    await request("PUT", "/api/projects/verify-ui-proj/designs/verify-ui-design", token, design);

    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"
    ], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(150);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let nextId = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails || {};
        errors.push((details.exception && details.exception.description) || details.text || "exception");
      }
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const ev = async (expression) => {
      const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (reply.result.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails));
      return reply.result.result.value;
    };
    const waitFor = async (expression, timeout = 12000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try {
          if (await ev(expression)) return true;
        } catch (error) { /* retry */ }
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','verify-ui@example.com'); localStorage.setItem('yt_account','verify-ui@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=verify-ui-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-artboard').length === 1");

    await ev("document.getElementById('pjVerifyBtn').click(); true");
    await waitFor("!document.getElementById('pjVerifyDialog').hidden");
    await waitFor("document.querySelectorAll('#pjVerifyBoard option').length === 1");
    results.initial = await ev("({ options: Array.from(document.querySelectorAll('#pjVerifyBoard option')).map(o=>o.textContent), selected: document.getElementById('pjVerifyBoard').value, historyEmpty: document.getElementById('pjVerifyHistory').textContent.indexOf('还没有验证记录') > -1 })");
    check("verify dialog preselects the current design board", results.initial.options.length === 1 && results.initial.options[0].includes("实现验证设计稿") && results.initial.options[0].includes("首页") && results.initial.selected === "verify-ui-design::0");

    await ev("document.getElementById('pjVerifyRun').click(); true");
    await waitFor("!document.getElementById('pjVerifyError').hidden");
    results.emptyError = await ev("document.getElementById('pjVerifyError').textContent");
    check("running without a screenshot explains what is missing", results.emptyError.includes("截图"));

    const doc = await send("DOM.getDocument");
    const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjVerifyFile" });
    await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [screenshotPath] });
    await waitFor("document.getElementById('pjVerifyFileName').textContent.indexOf('implementation.png') > -1");
    results.fileLabel = await ev("document.getElementById('pjVerifyFileName').textContent");
    await ev("document.getElementById('pjVerifyRun').click(); true");
    await waitFor("!document.getElementById('pjVerifyResult').hidden && document.getElementById('pjVerifySummary').textContent.indexOf('通过') > -1", 20000);
    await waitFor("document.querySelectorAll('#pjVerifyHistory [data-verify-id]').length === 1");
    await waitFor("document.getElementById('pjVerifyDiff').naturalWidth === 80 && document.getElementById('pjVerifyBaseline').naturalWidth === 80 && document.getElementById('pjVerifyShot').naturalWidth === 80");
    results.result = await ev("({ summary: document.getElementById('pjVerifySummary').textContent, historyText: document.getElementById('pjVerifyHistory').textContent, historyMeta: document.getElementById('pjVerifyHistoryMeta').textContent, images: { baseline: document.getElementById('pjVerifyBaseline').naturalWidth, shot: document.getElementById('pjVerifyShot').naturalWidth, diff: document.getElementById('pjVerifyDiff').naturalWidth }, toast: document.getElementById('pjToast').textContent })");
    check("real screenshot comparison passes and shows all three images", results.result.summary.includes("通过") && results.result.summary.includes("差异 0%") && results.result.summary.includes("80 × 60") && results.result.summary.includes("宽高比一致") && results.result.images.baseline === 80 && results.result.images.shot === 80 && results.result.images.diff === 80);
    check("verification history is shown and kept on the server", results.result.historyMeta.includes("1") && results.result.historyText.includes("通过") && results.result.historyText.includes("首页"));
    const serverList = await ev("(async () => await YTCloud.listVerifications('verify-ui-proj','verify-ui-design',{limit:5}))()");
    results.serverList = { total: serverList && serverList.total, count: serverList && serverList.verifications && serverList.verifications.length, ok: serverList && serverList.verifications && serverList.verifications[0] && serverList.verifications[0].ok, diff: serverList && serverList.verifications && serverList.verifications[0] && serverList.verifications[0].diffRatio };
    check("server history endpoint returns the saved check", results.serverList.total === 1 && results.serverList.count === 1 && results.serverList.ok === true && results.serverList.diff === 0);

    await ev("document.getElementById('pjVerifyClose').click(); true");
    await waitFor("document.getElementById('pjVerifyDialog').hidden");
    await ev("document.getElementById('pjVerifyBtn').click(); true");
    await waitFor("!document.getElementById('pjVerifyDialog').hidden");
    await waitFor("document.querySelectorAll('#pjVerifyHistory [data-verify-id]').length === 1");
    await ev("document.querySelector('#pjVerifyHistory [data-verify-id]').click(); true");
    await waitFor("!document.getElementById('pjVerifyResult').hidden && document.getElementById('pjVerifyDiff').naturalWidth === 80");
    results.reopen = await ev("({ rows: document.querySelectorAll('#pjVerifyHistory [data-verify-id]').length, resultVisible: !document.getElementById('pjVerifyResult').hidden, summary: document.getElementById('pjVerifySummary').textContent })");
    check("reopening keeps history and restores a saved result with its diff image", results.reopen.rows === 1 && results.reopen.resultVisible === true && results.reopen.summary.includes("通过") && results.reopen.images !== false);

    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await waitFor("document.getElementById('pjVerifyDialog').hidden");
    check("Escape closes the verification dialog", await ev("document.getElementById('pjVerifyDialog').hidden === true"));

    /* A mismatching screenshot localizes the difference to the design layer in the dialog. */
    const greenPng = await sharp({ create: { width: 80, height: 60, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } } }).png().toBuffer();
    const mismatchSaved = await request("POST", "/api/projects/verify-ui-proj/designs/verify-ui-design/verifications", token, {
      screenshotBase64: greenPng.toString("base64"), label: "mismatch"
    });
    await ev("document.getElementById('pjVerifyBtn').click(); true");
    await waitFor("!document.getElementById('pjVerifyDialog').hidden");
    await waitFor("document.querySelectorAll('#pjVerifyHistory [data-verify-id]').length === 2");
    await ev("document.querySelector('#pjVerifyHistory [data-verify-id]').click(); true");
    await waitFor("!document.getElementById('pjVerifyResult').hidden && !document.getElementById('pjVerifyLayers').hidden && document.querySelectorAll('#pjVerifyLayers [data-verify-layer]').length === 1");
    results.layers = await ev("({ summary: document.getElementById('pjVerifySummary').textContent, layers: document.getElementById('pjVerifyLayers').textContent, rows: document.querySelectorAll('#pjVerifyLayers [data-verify-layer]').length, layerIndex: document.querySelector('#pjVerifyLayers [data-verify-layer]').getAttribute('data-verify-layer') })");
    check("mismatching verification localizes diff layers in the dialog", mismatchSaved.status === 200 && results.layers.summary.includes("未通过") && results.layers.layers.includes("差异定位") && results.layers.layers.includes("背景") && results.layers.layers.includes("区域 0,0 · 80×60") && results.layers.rows === 1 && results.layers.layerIndex === "0");
    await ev("document.getElementById('pjVerifyClose').click(); true");
    await waitFor("document.getElementById('pjVerifyDialog').hidden");
    check("closing the dialog clears its layer localization markup", await ev("document.getElementById('pjVerifyLayers').hidden === true"));

    await ev("window.YTCloud.exportProjectTokens = async function(pid, format) { window.__tokenExport = { pid: pid, format: format }; return new Blob(['@theme { --color-1: #fff; }'], { type: 'text/css' }); }; true");
    await ev("document.getElementById('pjMoreBtn').click(); true");
    await waitFor("!document.getElementById('pjMoreMenu').hidden");
    await ev("document.querySelector('[data-pj-menu=\"resource\"]').click(); true");
    await waitFor("!document.getElementById('pjResourceDialog').hidden");
    await ev("(() => { const s=document.getElementById('pjResFormat'); s.value='tailwind4'; s.dispatchEvent(new Event('change',{bubbles:true})); document.getElementById('pjResExport').click(); return true; })()");
    await waitFor("window.__tokenExport && window.__tokenExport.format === 'tailwind4'");
    results.exportButton = await ev("({ called: window.__tokenExport, toast: document.getElementById('pjToast').textContent, formatValue: document.getElementById('pjResFormat').value })");
    check("resource library export button downloads the chosen token format", results.exportButton.called && results.exportButton.called.pid === "verify-ui-proj" && results.exportButton.called.format === "tailwind4" && results.exportButton.formatValue === "tailwind4" && results.exportButton.toast.indexOf("已导出") > -1);

    await ev("document.getElementById('pjResAliases').click(); true");
    await waitFor("!document.getElementById('pjTokenAliasDialog').hidden && document.querySelectorAll('#pjAliasBody [data-alias-key]').length >= 1");
    const firstAliasKey = await ev("document.querySelector('#pjAliasBody [data-alias-key]').getAttribute('data-alias-key')");
    await ev("(() => { const input=document.querySelector('#pjAliasBody [data-alias-key]'); input.value='Bad Alias'; document.getElementById('pjAliasSave').click(); return true; })()");
    await waitFor("document.querySelector('#pjAliasBody .pj-alias-error') && !document.querySelector('#pjAliasBody .pj-alias-error').hidden");
    const aliasError = await ev("document.querySelector('#pjAliasBody .pj-alias-error').textContent");
    await ev("(() => { const input=document.querySelector('#pjAliasBody [data-alias-key]'); input.value='brand-red'; document.getElementById('pjAliasSave').click(); return true; })()");
    await waitFor("document.getElementById('pjAliasMeta').textContent.indexOf('已设置 1 个别名') > -1");
    const savedAliases = await ev("(async () => await YTCloud.listTokenAliases('verify-ui-proj'))()");
    results.aliasDialog = {
      key: firstAliasKey,
      error: aliasError,
      meta: await ev("document.getElementById('pjAliasMeta').textContent"),
      saved: savedAliases && savedAliases.aliases,
      tokenAlias: savedAliases && savedAliases.tokens && savedAliases.tokens.filter((row) => row.key === firstAliasKey)[0]
    };
    check("token alias dialog validates and saves project aliases", aliasError.includes("别名") && results.aliasDialog.meta.includes("已设置 1 个别名") && results.aliasDialog.tokenAlias && results.aliasDialog.tokenAlias.alias === "brand-red" && results.aliasDialog.saved.some((row) => row.tokenKey === firstAliasKey && row.alias === "brand-red"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await waitFor("document.getElementById('pjTokenAliasDialog').hidden");
    check("Escape closes the alias dialog before the resource dialog", await ev("!document.getElementById('pjResourceDialog').hidden"));
    await ev("document.getElementById('pjResClose').click(); true");
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "visual-verify.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1200);
      server.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
