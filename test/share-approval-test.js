/* Approved and pending comments on the public share page: both states must be
   visible, with the reviewer name, without exposing any account credentials. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-share-approval-"));
const port = 12020 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "share.sqlite"),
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
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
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

const design = {
  id: "share-design",
  name: "审批分享稿",
  format: "sketch",
  parserVersion: 7,
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    background: "#FFFFFF",
    layers: [{
      name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1,
      text: { content: "审批分享", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
    }]
  }]
};

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => {
  let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
}).on("error", rej));

(async () => {
  const results = {};
  let browser = null;
  let ws = null;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "approval-share@example.com", password: "share approval password", name: "验收负责人"
    });
    const token = owner.json.token;
    const userId = owner.json.user.id;
    await request("POST", "/api/projects", token, { id: "share-proj", name: "审批分享" });
    await request("PATCH", "/api/projects/share-proj", token, { approvalEnabled: true });
    await request("PUT", "/api/projects/share-proj/designs/share-design", token, design);
    const pending = await request("POST", "/api/projects/share-proj/comments", token, {
      body: "待审批评论", designId: "share-design", boardIndex: 0, x: 30, y: 40, reviewerId: userId
    });
    const approved = await request("POST", "/api/projects/share-proj/comments", token, {
      body: "已通过评论", designId: "share-design", boardIndex: 0, x: 60, y: 50, reviewerId: userId
    });
    await request("PATCH", "/api/projects/share-proj/comments/" + encodeURIComponent(approved.json.comment.id), token, { status: "approved" });
    const share = await request("POST", "/api/projects/share-proj/share", token, { expiresInDays: 7, allowDownload: true });
    const shareToken = share.json.token;

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-share-approval-" + Date.now())}`,
      base + "/#/share/" + shareToken
    ], { stdio: "ignore" });

    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no browser page");

    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pendingMessages = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pendingMessages.has(message.id)) {
        pendingMessages.get(message.id)(message);
        pendingMessages.delete(message.id);
      }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve, reject) => {
      const i = ++id;
      const timer = setTimeout(() => { pendingMessages.delete(i); reject(new Error("CDP timeout: " + method)); }, 15000);
      pendingMessages.set(i, (message) => { clearTimeout(timer); resolve(message); });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const waitFor = async (expression, timeout = 20000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await waitFor(`Boolean(document.getElementById('sharePage') && !document.getElementById('sharePage').hidden &&
      document.getElementById('shpContent') && !document.getElementById('shpContent').hidden)`, 25000);
    await waitFor(`document.querySelectorAll('#shpComments .shp-comment').length >= 2`, 15000);
    await sleep(500);
    results.share = await ev(`({
      count: document.querySelectorAll('#shpComments .shp-comment').length,
      label: document.getElementById('shpCommentCount').textContent,
      rows: Array.from(document.querySelectorAll('#shpComments .shp-comment')).map((row) => ({
        text: (row.querySelector('.shp-comment-text') || {}).textContent || '',
        badge: (row.querySelector('.shp-comment-resolved') || {}).textContent || '',
        badgeClass: (row.querySelector('.shp-comment-resolved') || {}).className || '',
        reviewer: (row.querySelector('.shp-comment-reviewer') || {}).textContent || ''
      }))
    })`);
    const pendingRow = results.share.rows.filter((row) => row.text.indexOf("待审批评论") > -1)[0];
    const approvedRow = results.share.rows.filter((row) => row.text.indexOf("已通过评论") > -1)[0];
    results.checks = {
      bothListed: results.share.count === 2 && results.share.label.indexOf("2") > -1,
      pendingBadge: pendingRow && pendingRow.badge === "待审批" && pendingRow.badgeClass.indexOf("is-open") > -1,
      approvedBadge: approvedRow && approvedRow.badge === "已通过" && approvedRow.badgeClass.indexOf("is-approved") > -1,
      reviewerShown: pendingRow && approvedRow &&
        pendingRow.reviewer.indexOf("验收负责人") > -1 && approvedRow.reviewer.indexOf("验收负责人") > -1,
      noAccountLeak: results.share.rows.every((row) => row.reviewer.indexOf("approval-share@example.com") === -1)
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    try { if (ws) ws.close(); } catch (error) { /* ignore */ }
    if (browser) browser.kill();
    server.kill();
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
