
/* The first check of the server at start can fail while the server is only
   busy. The app must not stay in local mode until someone presses connect: a
   project opened meanwhile says that the server is out of reach, and reads its
   designs again by itself once the server answers. The page's requests for
   /api/health are refused before they leave the browser, then let through. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-reconnect-"));
const port = 13020 + Math.floor(Math.random() * 40);
const debugPort = port + 150;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "reconnect.sqlite"),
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
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: debugPort, path: p }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

function designWithText(text) {
  return {
    id: "reconnect-design", name: "云端设计稿", format: "sketch", parserVersion: 7,
    artboards: [{
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 24, y: 88, w: 240, h: 28, depth: 1,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

let browser = null;
(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", { account: "reconnect@example.com", password: "reconnect password", name: "所有者" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    const created = await request("POST", "/api/projects", token, { id: "reconnect-proj", name: "断线时打开的项目", teamId });
    const saved = await request("PUT", "/api/projects/reconnect-proj/designs/reconnect-design", token, designWithText("服务端上的标题"));
    results.seed = { project: created.status, design: saved.status };

    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + require("./browser").profileDir("edge-reconnect-"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(200);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    let blocking = false;
    let healthRefused = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails || {};
        errors.push((detail.exception && detail.exception.description) || detail.text || "exception");
      }
      if (blocking && message.method === "Fetch.requestPaused" && /\/api\/health/.test(message.params.request.url)) {
        healthRefused += 1;
        ws.send(JSON.stringify({ id: ++id, method: "Fetch.failRequest", params: { requestId: message.params.requestId, errorReason: "ConnectionRefused" } }));
        return;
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
    const waitFor = async (expression, timeout = 8000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* the page may be loading */ }
        await sleep(150);
      }
      return false;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1200);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','reconnect@example.com'); localStorage.setItem('yt_account','reconnect@example.com'); true");

    /* the start finds the server out of reach */
    blocking = true;
    await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/health*", requestStage: "Request" }] });
    await send("Page.reload", { ignoreCache: true });
    await waitFor("window.YTCloud && !YTCloud.status().online && !YTCloud.status().checking && document.getElementById('workbench') && !document.getElementById('workbench').hidden", 15000);
    results.start = await ev("({ online: YTCloud.status().online, user: !!YTCloud.status().user, error: YTCloud.status().error, chip: (document.querySelector('#wbCloudChip span') || {}).textContent || '' })");

    /* and a project is opened before it answers */
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=reconnect-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.getElementById('pjLoading').hidden", 15000);
    await sleep(600);
    results.outOfReach = await ev("({ designs: Object.keys(window.__DI_DESIGNS || {}).length, empty: !document.getElementById('pjEmpty').hidden, note: !document.getElementById('pjOffline').hidden, noteText: document.getElementById('pjOfflineText').textContent, online: YTCloud.status().online })");

    /* the server answers from here on, and nothing else is done */
    blocking = false;
    await send("Fetch.disable");
    const askedAt = Date.now();
    results.recovered = await waitFor("YTCloud.status().online && !!YTCloud.status().user && !!(window.__DI_DESIGNS && window.__DI_DESIGNS['reconnect-design'])", 25000);
    results.afterMs = Date.now() - askedAt;
    await sleep(800);
    results.back = results.recovered ? await ev("({ online: YTCloud.status().online, user: !!YTCloud.status().user, designs: Object.keys(window.__DI_DESIGNS || {}).length, boards: document.querySelectorAll('.pj-board-item').length, empty: !document.getElementById('pjEmpty').hidden, note: !document.getElementById('pjOffline').hidden, text: window.__DI_DESIGNS['reconnect-design'].artboards[0].layers[0].text.content, name: document.getElementById('pjName').textContent, chip: (document.querySelector('#wbCloudChip span') || {}).textContent || '' })") : null;
    results.healthRefused = healthRefused;

    const checks = [
      [results.seed.project < 300 && results.seed.design < 300, "a project with a design waits on the server"],
      [!results.start.online && !results.start.user && healthRefused >= 1, "a start while the server is out of reach ends in local mode"],
      [results.outOfReach.empty && results.outOfReach.designs === 0, "a project opened meanwhile shows none of the designs of the server"],
      [results.outOfReach.note && results.outOfReach.noteText.indexOf("未连接服务端") > -1, "the project page says that the server is out of reach"],
      [results.recovered && results.afterMs < 20000, "the app asks again by itself once the server answers (" + results.afterMs + " ms)"],
      [!!results.back && results.back.online && results.back.user, "the sign-in that the failed start left out is made"],
      [!!results.back && results.back.designs === 1 && results.back.boards >= 1 && !results.back.empty && results.back.text === "服务端上的标题", "the open project shows the designs of the server"],
      [!!results.back && results.back.name === "断线时打开的项目", "and takes its name from the list of projects the sign-in brings in"],
      [!!results.back && !results.back.note, "the note is gone once the server is back"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "reconnect.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
