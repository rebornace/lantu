/* The version history drawer: it lists the copies kept on the server for the
   current design and puts one back, and the canvas shows the restored content. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-versions-"));
const port = 9300 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const debugPort = port + 200;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "versions.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let browser = null;

function api(pathname, options = {}, token = "") {
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const body = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (body) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(body.length);
    }
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method: options.method || "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

function designWithText(text) {
  return {
    id: "design-versions",
    name: "版本演示",
    format: "sketch",
    parserVersion: 7,
    artboards: [
      {
        name: "版本演示",
        width: 375,
        height: 812,
        background: "#FFFFFF",
        layers: [
          {
            name: "标题", kind: "text", x: 24, y: 88, w: 200, h: 24, depth: 1,
            text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
          }
        ]
      }
    ]
  };
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await api("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start");
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const registered = await api("/api/auth/register", {
      method: "POST",
      body: { account: "owner@example.com", password: "versions password", name: "示例成员" }
    });
    const token = registered.json.token;
    await api("/api/projects", { method: "POST", body: { id: "proj-versions", name: "版本演示" } }, token);
    await api("/api/projects/proj-versions/designs/design-versions", { method: "PUT", body: designWithText("版本一") }, token);
    await api("/api/projects/proj-versions/designs/design-versions", { method: "PUT", body: designWithText("版本二") }, token);
    const seeded = await api("/api/projects/proj-versions/designs/design-versions/versions", {}, token);
    results.seeded = { versions: seeded.json.versions.length, currentText: (await api("/api/projects/proj-versions/designs/design-versions", {}, token)).json.artboards[0].layers[0].text.content };

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-versions-" + Date.now())}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };

    await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
    await sleep(1800);

    await ev(`(() => {
      const account = document.getElementById('account');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(account, 'owner@example.com');
      account.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('agreeBox').click();
      document.getElementById('submitAccount').click();
    })()`);
    await sleep(500);
    await ev(`(() => {
      const pwd = document.getElementById('password');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(pwd, 'demo-pass');
      pwd.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('submitPassword').click();
    })()`);
    await sleep(1600);
    await ev(`window.YTCloud.signIn('owner@example.com', 'versions password')`);
    await sleep(500);

    await ev(`location.hash = '#/item/project/stage?tid=demo-team&pid=proj-versions'`);
    await sleep(1500);
    for (let i = 0; i < 25; i += 1) {
      await sleep(400);
      if ((await ev(`document.querySelectorAll('.pj-screen').length`)) >= 1) break;
    }
    results.boardReady = await ev(`document.querySelectorAll('.pj-screen').length`);

    /* into the annotation page, then the history drawer */
    await ev(`document.getElementById('pjSpecBtn').click()`);
    await sleep(900);
    await ev(`document.querySelector('[data-sp-tool="history"]').click()`);
    await sleep(1200);
    {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
      fs.writeFileSync(path.join(__dirname, "out", "versions-panel.png"), Buffer.from(shot.result.data, "base64"));
    }

    results.panel = await ev(`(() => {
      const panel = document.getElementById('pjHistory');
      const rows = panel.querySelectorAll('.pj-history-row');
      return {
        visible: !panel.hidden,
        rows: rows.length,
        text: panel.innerText.replace(/\\s+/g, ' ').slice(0, 200),
        restoreButtons: panel.querySelectorAll('[data-restore-version]').length
      };
    })()`);

    /* The drawer comparison must report text changes, not just layer counts. */
    await ev(`document.querySelector('#pjHistoryBody [data-compare-version="1"]').click()`);
    let compareReady = false;
    for (let i = 0; i < 30; i += 1) {
      await sleep(300);
      compareReady = await ev(`Boolean(document.querySelector('#pjHistoryCompare .pj-history-compare-stats'))`);
      if (compareReady) break;
    }
    results.compare = await ev(`(() => {
      const box = document.getElementById('pjHistoryCompare');
      return {
        ready: Boolean(box.querySelector('.pj-history-compare-stats')),
        text: box.innerText.replace(/\\s+/g, ' '),
        stats: Array.from(box.querySelectorAll('.pj-history-compare-stats div')).map((item) => item.innerText.replace(/\\s+/g, ' ').trim()),
        rows: box.querySelectorAll('.pj-history-compare-row').length
      };
    })()`);
    await ev(`document.querySelector('#pjHistoryCompare [data-compare-close="1"]').click()`);
    await sleep(200);

    await ev(`document.querySelector('[data-restore-version]').click()`);
    await sleep(2500);

    results.afterRestore = await ev(`(() => ({
      toast: (document.getElementById('pjToast') || {}).textContent || '',
      rows: document.querySelectorAll('#pjHistory .pj-history-row').length,
      panelText: document.getElementById('pjHistory').innerText.replace(/\\s+/g, ' ').slice(0, 200)
    }))()`);

    const after = await api("/api/projects/proj-versions/designs/design-versions", {}, token);
    const versionsAfter = await api("/api/projects/proj-versions/designs/design-versions/versions", {}, token);
    results.server = {
      text: after.json.artboards[0].layers[0].text.content,
      versions: versionsAfter.json.versions.length
    };

    results.checks = {
      seededTwoVersions: results.seeded.versions === 1 && results.seeded.currentText === "版本二",
      panelListsVersions: results.panel.visible === true && results.panel.rows === 2 && results.panel.restoreButtons === 1 &&
        results.panel.text.indexOf("版本 1") > -1,
      drawerCompareShowsTextChange: results.compare.ready === true &&
        results.compare.stats.join(",").indexOf("变化图层 1") > -1 &&
        results.compare.text.indexOf("版本一") > -1 &&
        results.compare.text.indexOf("版本二") > -1 &&
        results.compare.text.indexOf("文字") > -1 &&
        results.compare.rows >= 2,
      restoreToldThePerson: results.afterRestore.toast.indexOf("已恢复到版本 1") > -1,
      serverContentRestored: results.server.text === "版本一",
      restoreArchivedCurrent: results.server.versions === 2,
      panelRefreshed: results.afterRestore.rows === 3 && results.afterRestore.panelText.indexOf("版本 2") > -1
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser && !browser.killed) browser.kill();
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();
