/* Board multi-select: shift range, ctrl add, selection bar, batch copy/move/
   delete. Runs the real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-batch-"));
const port = 11620 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "batch.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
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
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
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

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function board(name, color) {
  return {
    name, width: 375, height: 812, background: "#FFFFFF",
    layers: [{ name: name + "按钮", kind: "shape", x: 24, y: 40, w: 120, h: 40, fill: { hex: color, alpha: 1 } }]
  };
}

let browser = null;

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "项目负责人"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "batch-proj", name: "批量操作测试", category: "mobile" });
    await request("PUT", "/api/projects/batch-proj/designs/design-a", token, {
      id: "design-a", name: "设计稿 A", format: "internal", parserVersion: 6,
      artboards: [board("A1", "#2878FF"), board("A2", "#1D9E63"), board("A3", "#FF6B35")]
    });
    await request("PUT", "/api/projects/batch-proj/designs/design-b", token, {
      id: "design-b", name: "设计稿 B", format: "internal", parserVersion: 6,
      artboards: [board("B1", "#7B61FF")]
    });

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-batch-" + Date.now())}`,
      base + "/index.html"
    ], { stdio: "ignore" });

    const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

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
    const waitFor = async (expression, timeout = 12000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(160);
      }
      throw new Error("timed out waiting for: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1200);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_cloud_account', 'owner@example.com'); true`);
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=batch-proj" });
    /* the navigation is answered before the page has finished loading */
    await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-board-item').length === 4`);

    await ev(`(() => {
      const group = () => Array.from(document.querySelectorAll('.pj-group')).filter(g => g.querySelector('.pj-group-name').textContent === '设计稿 A')[0];
      group().querySelectorAll('.pj-board-item')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(300);
    await ev(`(() => {
      const group = () => Array.from(document.querySelectorAll('.pj-group')).filter(g => g.querySelector('.pj-group-name').textContent === '设计稿 A')[0];
      group().querySelectorAll('.pj-board-item')[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    })()`);
    await sleep(400);
    results.shift = await ev(`({
      selected: document.querySelectorAll('.pj-board-item.is-active').length,
      hidden: document.getElementById('pjSelBar').hidden,
      text: document.getElementById('pjSelCount').textContent
    })`);

    await ev(`document.querySelector('[data-sel-act="clear"]').click()`);
    await sleep(300);
    results.cleared = await ev(`document.getElementById('pjSelBar').hidden`);

    await ev(`(() => {
      const group = () => Array.from(document.querySelectorAll('.pj-group')).filter(g => g.querySelector('.pj-group-name').textContent === '设计稿 A')[0];
      const rows = group().querySelectorAll('.pj-board-item');
      rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(250);
    await ev(`(() => {
      const group = () => Array.from(document.querySelectorAll('.pj-group')).filter(g => g.querySelector('.pj-group-name').textContent === '设计稿 A')[0];
      group().querySelectorAll('.pj-board-item')[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    })()`);
    await sleep(350);
    results.ctrl = await ev(`({ selected: document.querySelectorAll('.pj-board-item.is-active').length, hidden: document.getElementById('pjSelBar').hidden })`);

    await ev(`document.querySelector('[data-sel-act="copy"]').click()`);
    await sleep(300);
    results.copyToast = await ev(`(document.querySelector('.pj-toast, #pjToast') || {}).textContent || ''`);

    await ev(`document.querySelector('[data-sel-act="move"]').click()`);
    await sleep(400);
    results.moveMenu = await ev(`({ open: !document.getElementById('pjContext').hidden, title: (document.querySelector('#pjContext .pj-context-title') || {}).textContent, targets: document.querySelectorAll('[data-pjctx-group]').length })`);
    await ev(`(() => {
      const groups = Array.from(document.querySelectorAll('[data-pjctx-group]'));
      const target = groups.filter(g => g.textContent.indexOf('设计稿 B') > -1)[0];
      if (target) target.click();
    })()`);
    await sleep(600);
    results.afterMove = await ev(`Array.from(document.querySelectorAll('.pj-group')).map(g => ({ name: g.querySelector('.pj-group-name').textContent, boards: g.querySelectorAll('.pj-board-item').length }))`);

    await ev(`document.querySelector('[data-sel-act="delete"]').click()`);
    await sleep(500);
    results.afterDelete = await ev(`({ total: document.querySelectorAll('.pj-board-item').length, toast: (document.querySelector('.pj-toast, #pjToast') || {}).textContent || '' })`);

    const checks = [
      [results.shift.selected === 3 && results.shift.hidden === false && results.shift.text.indexOf("3") > -1, "shift range"],
      [results.cleared === true, "clear selection"],
      [results.ctrl.selected === 2 && results.ctrl.hidden === false, "ctrl add"],
      [results.copyToast.indexOf("已复制 2") > -1, "batch copy"],
      [results.moveMenu.open && results.moveMenu.title.indexOf("移动至分组") > -1, "move picker"],
      [results.afterMove.some((g) => g.name === "设计稿 B" && g.boards === 3), "move to group"],
      [results.afterDelete.total === 2 && results.afterDelete.toast.indexOf("已删除 2") > -1, "batch delete"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
  }
})();
