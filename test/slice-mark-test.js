/* Slice marks: mark any layer, name it, pick scales, persist to the design and
   list only marked slices. Runs the real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-slice-mark-"));
const port = 11220 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "slice.sqlite"),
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

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const design = {
  id: "slice-design",
  name: "切图标记测试稿",
  format: "internal",
  parserVersion: 6,
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    background: "#FFFFFF",
    layers: [
      { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, text: { content: "标题", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } } },
      { name: "按钮", kind: "shape", x: 24, y: 120, w: 160, h: 44, radius: 8, fill: { hex: "#2878FF", alpha: 1 } },
      { name: "图标", kind: "image", x: 200, y: 120, w: 24, h: 24, src: PNG }
    ]
  }]
};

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
    await request("POST", "/api/projects", token, { id: "slice-proj", name: "切图标记测试", category: "mobile" });
    await request("PUT", "/api/projects/slice-proj/designs/slice-design", token, design);

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-slice-mark-" + Date.now())}`,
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
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=slice-proj" });
    /* the navigation is answered before the page has finished loading */
    await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-screen').length > 0`);
    await sleep(2000);

    await ev(`document.getElementById('pjSpecBtn').click()`);
    await waitFor(`!document.getElementById('pjSpec').hidden`);
    await ev(`document.querySelector('.pj-screen [data-di-index="1"]').click()`);
    await waitFor(`Boolean(document.querySelector('[data-spec-slice-mark]'))`);
    results.before = await ev(`document.querySelector('[data-spec-slice-mark]').textContent`);
    await ev(`document.querySelector('[data-spec-slice-mark]').click()`);
    await sleep(500);
    results.after = await ev(`document.querySelector('[data-spec-slice-mark]').textContent`);
    results.nameInput = await ev(`Boolean(document.querySelector('[data-spec-slice-name]'))`);
    await ev(`(() => {
      const input = document.querySelector('[data-spec-slice-name]');
      input.value = '主按钮';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(300);
    results.scaleBefore = await ev(`document.querySelector('[data-spec-scale-toggle="1"]').getAttribute('aria-pressed')`);
    await ev(`document.querySelector('[data-spec-scale-toggle="1"]').click()`);
    await sleep(400);
    results.scaleAfter = await ev(`document.querySelector('[data-spec-scale-toggle="1"]').getAttribute('aria-pressed')`);
    await sleep(2200);

    const saved = await request("GET", "/api/projects/slice-proj/designs/slice-design", token);
    const savedLayer = saved.json.artboards[0].layers[1];
    results.saved = savedLayer.slice;

    await ev(`document.querySelector('[data-spec-all]').click()`);
    await sleep(600);
    results.list = await ev(`document.getElementById('pjSpecBody').textContent.replace(/\\s+/g, ' ').trim()`);

    await ev(`document.querySelector('[data-spec-tab="props"]').click()`);
    await sleep(500);
    await ev(`document.querySelector('[data-spec-slice-mark]').click()`);
    await sleep(2000);
    const unmarked = await request("GET", "/api/projects/slice-proj/designs/slice-design", token);
    results.unmarked = unmarked.json.artboards[0].layers[1].slice || null;

    const checks = [
      [results.before === "标记为切图" && results.after === "已标记切图", "mark toggles"],
      [results.nameInput === true, "name input shown"],
      [results.scaleBefore === "false" && results.scaleAfter === "true", "scale toggled on"],
      [results.saved && results.saved.enabled === true && results.saved.name === "主按钮", "slice persisted"],
      [results.saved && Array.isArray(results.saved.scales) && results.saved.scales.indexOf(1) > -1 && results.saved.scales.indexOf(3) > -1, "scales persisted"],
      [results.list.indexOf("主按钮") > -1 && results.list.indexOf("只显示已标记的切图") > -1, "marked list"],
      [results.unmarked && results.unmarked.enabled === false, "unmark persisted"]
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
