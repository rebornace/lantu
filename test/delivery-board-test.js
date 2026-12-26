/* Project delivery dashboard: checklist + comment status per design, filters,
   opening a design and jumping into the per-design checklist.
   Runs the real server and a headless Chrome signed in as the owner. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-delivery-board-"));
const port = 11020 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "board.sqlite"),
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

const gapDesign = {
  id: "gap-design",
  name: "活动页（缺口）",
  format: "internal",
  parserVersion: 6,
  artboards: [{
    name: "活动首页", width: 375, height: 812, background: "#FFFFFF",
    layers: [
      { name: "标题", kind: "text", x: 24, y: 40, w: 200, h: 30, text: { content: "限时活动" } },
      { name: "图标", kind: "image", x: 24, y: 100, w: 24, h: 24 },
      { name: "矩形 2", kind: "shape", x: 24, y: 150, w: 0, h: 20, fill: { hex: "#FFFFFF", alpha: 1 } }
    ]
  }]
};

const cleanDesign = {
  id: "clean-design",
  name: "会员页（可交付）",
  format: "internal",
  parserVersion: 6,
  artboards: [{
    name: "会员首页", width: 375, height: 812, background: "#F9FAFB",
    layers: [
      {
        name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30,
        text: { content: "会员中心", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 }, align: "left", letterSpacing: 0 },
        fill: { hex: "#1F2126", alpha: 1 }
      },
      { name: "按钮", kind: "shape", x: 24, y: 120, w: 160, h: 44, fill: { hex: "#2878FF", alpha: 1 }, radius: 8 }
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
    await request("POST", "/api/projects", token, { id: "board-proj", name: "交付看板测试", category: "mobile" });
    await request("PATCH", "/api/projects/board-proj", token, { approvalEnabled: true });
    await request("PUT", "/api/projects/board-proj/designs/gap-design", token, gapDesign);
    await request("PUT", "/api/projects/board-proj/designs/clean-design", token, cleanDesign);
    await request("POST", "/api/projects/board-proj/comments", token, {
      body: "这个按钮小一点", designId: "gap-design", boardIndex: 0, x: 30, y: 40
    });
    const approved = await request("POST", "/api/projects/board-proj/comments", token, {
      body: "标题再大一点", designId: "gap-design", boardIndex: 0, x: 50, y: 60
    });
    await request("PATCH", "/api/projects/board-proj/comments/" + approved.json.comment.id, token, { status: "approved" });

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-delivery-board-" + Date.now())}`,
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
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=board-proj" });
    /* the navigation is answered before the page has finished loading */
    await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-screen').length > 0`);
    await sleep(2500);

    await ev(`document.getElementById('pjDeliveryBtn').click()`);
    await waitFor(`!document.getElementById('pjDeliveryBoard').hidden && document.querySelectorAll('#pjBoardBody .pj-board-card').length >= 2`);
    results.summary = await ev(`document.getElementById('pjBoardSummary').textContent`);
    results.sub = await ev(`document.getElementById('pjBoardSub').textContent`);
    results.cards = await ev(`Array.from(document.querySelectorAll('#pjBoardBody .pj-board-card')).map((card) => ({
      name: card.querySelector('.pj-board-card-head b').textContent,
      status: card.querySelector('.pj-board-status').textContent,
      cats: card.querySelector('.pj-board-card-cats').textContent
    }))`);

    await ev(`document.querySelector('[data-board-filter="comments"]').click()`);
    await sleep(300);
    results.commentFilter = await ev(`Array.from(document.querySelectorAll('#pjBoardBody .pj-board-card .pj-board-card-head b')).map((b) => b.textContent)`);
    await ev(`document.querySelector('[data-board-filter="ready"]').click()`);
    await sleep(300);
    results.readyFilter = await ev(`Array.from(document.querySelectorAll('#pjBoardBody .pj-board-card .pj-board-card-head b')).map((b) => b.textContent)`);
    await ev(`document.querySelector('[data-board-filter="all"]').click()`);

    await ev(`document.querySelector('[data-board-check="gap-design"]').click()`);
    await waitFor(`!document.getElementById('pjDeliveryCheck').hidden`);
    results.check = {
      sub: await ev(`document.getElementById('pjCheckSub').textContent`),
      summary: await ev(`document.getElementById('pjCheckSummary').textContent`)
    };
    await ev(`document.getElementById('pjCheckClose').click()`);

    await ev(`document.getElementById('pjDeliveryBtn').click()`);
    await sleep(400);
    await ev(`document.querySelector('[data-board-open="clean-design"]').click()`);
    await sleep(900);
    results.open = {
      closed: await ev(`document.getElementById('pjDeliveryBoard').hidden`),
      cleanScreen: await ev(`Boolean(document.querySelector('.pj-screen[data-design="clean-design"]'))`)
    };

    await ev(`document.getElementById('pjMoreBtn').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-pj-menu="resource"]').click()`);
    await waitFor(`!document.getElementById('pjResourceDialog').hidden`);
    results.resource = await ev(`({
      sub: document.getElementById('pjResSub').textContent,
      colors: document.querySelectorAll('#pjResBody .pj-res-color').length,
      types: document.querySelectorAll('#pjResBody .pj-res-type').length,
      hasCss: Boolean(document.getElementById('pjResCopyCss'))
    })`);
    await ev(`(() => {
      const search = document.getElementById('pjResSearch');
      search.value = '#1F2126';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    results.resource.filtered = await ev(`document.querySelectorAll('#pjResBody .pj-res-color').length`);
    await ev(`document.getElementById('pjResClose').click()`);

    const checks = [
      [results.summary.indexOf("1 份还不能交付") > -1, "summary blocked"],
      [results.summary.indexOf("评论待处理 1") > -1, "summary open comments"],
      [results.summary.indexOf("评论已通过 1") > -1, "summary approved comments"],
      [results.sub.indexOf("2 份设计稿") > -1, "summary design count"],
      [results.cards.length === 2, "two cards"],
      [results.cards[0].name === "活动页（缺口）" && results.cards[0].status.indexOf("2 处必须处理") > -1, "blocked card first"],
      [results.cards[0].cats.indexOf("待处理评论 1") > -1, "comment chip"],
      [results.cards[1].status === "可以交付", "ready card"],
      [results.commentFilter.length === 1 && results.commentFilter[0] === "活动页（缺口）", "comment filter"],
      [results.readyFilter.length === 1 && results.readyFilter[0] === "会员页（可交付）", "ready filter"],
      [results.check.sub.indexOf("活动页（缺口）") > -1 && results.check.summary.indexOf("错误 2") > -1, "per-design check"],
      [results.open.closed === true && results.open.cleanScreen === true, "open design"],
      [results.resource.colors > 0 && results.resource.types > 0 && results.resource.hasCss, "resource library"],
      [results.resource.filtered === 1, "resource search"]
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
