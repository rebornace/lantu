/* Project cover: API validation, setting from a board, workbench/tree
   thumbnails. Runs the real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-cover-"));
const port = 11420 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "cover.sqlite"),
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
  id: "cover-design",
  name: "封面测试稿",
  format: "sketch",
  parserVersion: 7,
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    previewSrc: PNG,
    previewWidth: 2,
    previewHeight: 4,
    background: "#EEF3FF",
    layers: [
      { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, text: { content: "封面", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } } }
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
    await request("POST", "/api/projects", token, { id: "cover-proj", name: "封面测试项目", category: "mobile" });
    await request("PUT", "/api/projects/cover-proj/designs/cover-design", token, design);

    const bad = await request("PATCH", "/api/projects/cover-proj", token, { cover: "javascript:alert(1)" });
    results.bad = { status: bad.status, code: bad.json && bad.json.error && bad.json.error.code };
    const huge = await request("PATCH", "/api/projects/cover-proj", token, { cover: "data:image/png;base64," + "A".repeat(300001) });
    results.huge = { status: huge.status, code: huge.json && huge.json.error && huge.json.error.code };
    const preset = await request("PATCH", "/api/projects/cover-proj", token, { cover: "web" });
    results.preset = { status: preset.status, cover: preset.json && preset.json.project && preset.json.project.cover };

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-cover-" + Date.now())}`,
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
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=cover-proj" });
    /* the navigation is answered before the page has finished loading */
    await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-screen').length > 0`);
    await waitFor(`document.querySelectorAll('.pj-board-thumb.has-image').length > 0`);
    results.thumb = await ev(`({ count: document.querySelectorAll('.pj-board-thumb.has-image').length, style: document.querySelector('.pj-board-thumb.has-image').style.backgroundImage.slice(0, 30) })`);

    await ev(`document.querySelector('.pj-artboard').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 300 }))`);
    await waitFor(`!document.getElementById('pjContext').hidden`);
    await ev(`document.querySelector('[data-pjctx="cover"]').click()`);
    await sleep(2600);

    const saved = await request("GET", "/api/projects/cover-proj", token);
    const cover = String(saved.json.project.cover || "");
    results.cover = {
      prefix: cover.slice(0, 24),
      bytes: cover.length,
      dataImage: cover.indexOf("data:image/jpeg;base64,") === 0
    };

    const checks = [
      [results.bad.status === 400 && results.bad.code === "bad_cover", "invalid cover rejected"],
      [results.huge.status === 400 && results.huge.code === "cover_too_large", "oversized cover rejected"],
      [results.preset.status === 200 && results.preset.cover === "web", "preset cover allowed"],
      [results.thumb.count > 0 && results.thumb.style.indexOf("url(") > -1, "tree thumbnail"],
      [results.cover.dataImage, "cover generated from board"],
      [results.cover.bytes < 300000, "cover size limited"]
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
