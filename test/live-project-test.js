/* Live project refresh: a teammate saves a new design version and a comment
   while the owner has the project open. The owner's canvas/comment pins must
   update without reload, and reloading must not duplicate the comment. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-live-project-"));
const port = 11620 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const debugPort = 13920 + Math.floor(Math.random() * 50);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "live.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    OPEN_REGISTRATION: "1"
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

function designWithText(text) {
  return {
    id: "live-design",
    name: "实时版本",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 24, y: 88, w: 240, h: 28, depth: 1,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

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
      account: "live-owner@example.com", password: "live owner password", name: "负责人"
    });
    const member = await request("POST", "/api/auth/register", "", {
      account: "live-member@example.com", password: "live member password", name: "协同成员"
    });
    const ownerToken = owner.json.token;
    const memberToken = member.json.token;
    const memberId = member.json.user.id;
    const project = await request("POST", "/api/projects", ownerToken, { id: "live-proj", name: "实时项目" });
    const teamId = project.json.project.teamId;
    await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", ownerToken, {
      account: "live-member@example.com", role: "member"
    });
    await request("POST", "/api/projects/live-proj/members", ownerToken, {
      account: "live-member@example.com", role: "editor"
    });
    await request("PATCH", "/api/projects/live-proj", ownerToken, { approvalEnabled: true });
    await request("PUT", "/api/projects/live-proj/designs/live-design", ownerToken, designWithText("第一版标题"));

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "edge-live-project-" + Date.now())}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    let page;
    for (let i = 0; i < 120 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no browser page");

    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === "Runtime.exceptionThrown") {
        errors.push((message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description) || "exception");
      }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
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
    await sleep(1500);
    await ev(`localStorage.removeItem('yt_cloud_token'); localStorage.setItem('yt_cloud_account', 'live-owner@example.com'); localStorage.setItem('yt_account', 'live-owner@example.com'); true`);
    await ev(`window.YTCloud.signIn('live-owner@example.com', 'live owner password')`);
    await waitFor(`Boolean(window.YTCloud.status().online && window.YTCloud.status().user)`);
    await send("Page.reload");
    await sleep(1200);
    await waitFor(`Boolean(window.YTCloud.eventsState && window.YTCloud.eventsState().connected)`, 25000);
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=live-proj" });
    /* the navigation is answered before the page has finished loading */
    await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-board-item').length >= 1`, 25000);
    await sleep(1200);
    results.opened = await ev(`({
      boards: document.querySelectorAll('.pj-board-item').length,
      events: window.YTCloud.eventsState(),
      text: (document.getElementById('pjZoom') || {}).textContent || ''
    })`);

    /* Member saves a new version. */
    await request("PUT", "/api/projects/live-proj/designs/live-design", memberToken, designWithText("第二版标题"));
    await waitFor(`(() => {
      const design = window.__DI_DESIGNS && window.__DI_DESIGNS['live-design'];
      const text = design && design.artboards[0].layers[0].text && design.artboards[0].layers[0].text.content;
      return text === '第二版标题';
    })()`, 25000);
    results.afterVersion = await ev(`({
      text: window.__DI_DESIGNS['live-design'].artboards[0].layers[0].text.content,
      toast: document.getElementById('pjToast').textContent
    })`);

    /* Member leaves a comment on the first board. */
    const comment = await request("POST", "/api/projects/live-proj/comments", memberToken, {
      body: "实时评论：标题再大一点", designId: "live-design", boardIndex: 0, x: 40, y: 30
    });
    results.commentStatus = comment.status;
    await waitFor(`document.querySelectorAll('.pj-comment-pin').length >= 1`, 25000);
    results.afterComment = await ev(`({
      pins: document.querySelectorAll('.pj-comment-pin').length,
      toast: document.getElementById('pjToast').textContent
    })`);

    /* Member restores version 1; the open page follows. */
    const restore = await request("POST", "/api/projects/live-proj/designs/live-design/versions/1/restore", memberToken);
    results.restoreStatus = restore.status;
    await waitFor(`(() => {
      const design = window.__DI_DESIGNS && window.__DI_DESIGNS['live-design'];
      const text = design && design.artboards[0].layers[0].text && design.artboards[0].layers[0].text.content;
      return text === '第一版标题';
    })()`, 25000);
    results.afterRestore = await ev(`({
      text: window.__DI_DESIGNS['live-design'].artboards[0].layers[0].text.content,
      toast: document.getElementById('pjToast').textContent
    })`);

    /* Approval + delivery board counts update live too. */
    await request("POST", "/api/projects/live-proj/comments", ownerToken, {
      body: "验收评论：请通过这一条", designId: "live-design", boardIndex: 0, x: 60, y: 40, reviewerId: memberId
    });
    const commentRows = await request("GET", "/api/projects/live-proj/comments", ownerToken);
    const reviewRow = commentRows.json.comments.filter((row) => row.body.indexOf("验收评论") > -1)[0];
    const otherRow = commentRows.json.comments.filter((row) => row.body.indexOf("实时评论") > -1)[0];
    await ev(`document.getElementById('pjDeliveryBtn').click()`);
    /* the board opens on what it was last told and follows the live channel from
       there: wait for the second comment to have reached it before reading */
    await waitFor(`(() => {
      if (document.getElementById('pjDeliveryBoard').hidden) return false;
      if (document.querySelectorAll('#pjBoardBody .pj-board-card').length < 1) return false;
      return document.getElementById('pjBoardSummary').innerText.replace(/\\s+/g, ' ').indexOf('评论待处理 2') > -1;
    })()`, 25000);
    results.deliveryBefore = await ev(`document.getElementById('pjBoardSummary').innerText.replace(/\\s+/g, ' ').trim()`);
    await request("PATCH", "/api/projects/live-proj/comments/" + encodeURIComponent(reviewRow.id), memberToken, { status: "approved" });
    await request("PATCH", "/api/projects/live-proj/comments/" + encodeURIComponent(otherRow.id), memberToken, { status: "approved" });
    await waitFor(`(() => {
      const text = document.getElementById('pjBoardSummary').innerText.replace(/\\s+/g, ' ');
      return text.indexOf('评论已通过 2') > -1 && text.indexOf('评论待处理 0') > -1;
    })()`, 25000);
    results.deliveryAfter = await ev(`document.getElementById('pjBoardSummary').innerText.replace(/\\s+/g, ' ').trim()`);
    await ev(`document.querySelector('[data-board-filter="comments"]').click()`);
    await sleep(300);
    results.deliveryFilter = await ev(`document.querySelectorAll('#pjBoardBody .pj-board-card').length`);
    await ev(`document.getElementById('pjBoardClose').click()`);

    /* Reload must keep exactly one copy of the same server comment. */
    await send("Page.reload");
    await sleep(1200);
    await waitFor(`!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-comment-pin').length >= 1`, 25000);
    await sleep(1000);
    results.afterReload = await ev(`({
      pins: document.querySelectorAll('.pj-comment-pin').length,
      text: window.__DI_DESIGNS['live-design'].artboards[0].layers[0].text.content
    })`);    results.errors = errors;

    const checks = [
      [results.opened.boards >= 1 && results.opened.events.connected === true, "project open with live channel"],
      [results.afterVersion.text === "第二版标题" && results.afterVersion.toast.indexOf("同步") > -1, "version refresh"],
      [results.commentStatus === 201 && results.afterComment.pins === 1, "comment refresh"],
      [results.restoreStatus === 200 && results.afterRestore.text === "第一版标题" &&
        results.afterRestore.toast.indexOf("恢复") > -1, "restore refresh"],
      [results.deliveryBefore.indexOf("评论待处理 2") > -1 && results.deliveryBefore.indexOf("评论已通过 0") > -1,
        "delivery board sees pending comments"],
      [results.deliveryAfter.indexOf("评论已通过 2") > -1 && results.deliveryAfter.indexOf("评论待处理 0") > -1,
        "approval updates delivery counts live"],
      [results.deliveryFilter === 0, "approved comments leave the pending filter"],
      [results.afterReload.pins === 2 && results.afterReload.text === "第一版标题", "no duplicate comment after reload"],
      [results.errors.length === 0, "no console errors"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-500) }, null, 2));
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (error) { /* ignore */ }
    if (browser) browser.kill();
    server.kill();
  }
})();
