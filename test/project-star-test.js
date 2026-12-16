/* Workbench project favourites: per-person API persistence and the 收藏 tab,
   with a real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-star-"));
const port = 11640 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "star.sqlite"),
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

let browser = null;

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "收藏测试"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "star-a", name: "收藏项目 A", category: "mobile" });
    await request("POST", "/api/projects", token, { id: "star-b", name: "收藏项目 B", category: "web" });

    const initial = await request("GET", "/api/projects", token);
    const initialA = initial.json.projects.filter((p) => p.id === "star-a")[0];
    await request("PUT", "/api/projects/star-a/star", token);
    const starredAgain = await request("PUT", "/api/projects/star-a/star", token);
    const afterStar = await request("GET", "/api/projects", token);
    const detail = await request("GET", "/api/projects/star-a", token);
    const unauth = await request("PUT", "/api/projects/star-b/star", "");
    results.api = {
      initial: initialA && initialA.starred,
      idempotent: starredAgain.status === 200 && starredAgain.json && starredAgain.json.starred === true,
      list: afterStar.json.projects.map((p) => ({ id: p.id, starred: p.starred })),
      detail: detail.json && detail.json.project && detail.json.project.starred,
      unauth: unauth.status
    };

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-star-" + Date.now())}`,
      base + "/#/item"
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
    const waitFor = async (expression, timeout = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out waiting for: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_account', 'owner@example.com'); localStorage.setItem('yt_cloud_account', 'owner@example.com'); true`);
    await send("Page.reload");
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 2`);
    await waitFor(`Boolean(document.querySelector('.wb-card[data-id="star-a"] [data-card-star]'))`, 20000).catch(async (error) => {
      results.debug = await ev(`({
        hash: location.hash,
        cloud: window.YTCloud ? window.YTCloud.status() : null,
        cards: Array.from(document.querySelectorAll('#wbCards .wb-card')).map((card) => card.getAttribute('data-id')),
        projects: (window.WB_PROJECTS || []).map((project) => ({ id: project.id, type: project.type, cloud: project.cloud, starred: project.starred }))
      })`);
      throw error;
    });

    results.initialButton = await ev(`({
      a: document.querySelector('.wb-card[data-id="star-a"] [data-card-star]').getAttribute('aria-pressed'),
      b: document.querySelector('.wb-card[data-id="star-b"] [data-card-star]').getAttribute('aria-pressed')
    })`);

    await ev(`document.querySelector('.wb-card[data-id="star-b"] [data-card-star]').click()`);
    await waitFor(`document.querySelector('.wb-card[data-id="star-b"] [data-card-star]').getAttribute('aria-pressed') === 'true'`);
    results.starClick = {
      hash: await ev(`location.hash`),
      toast: await ev(`document.getElementById('wbToast').textContent`)
    };

    await ev(`document.querySelector('.wb-tab[data-tab="starred"]').click()`);
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length === 2`);
    results.starredTab = await ev(`Array.from(document.querySelectorAll('#wbCards .wb-card')).map((card) => card.getAttribute('data-id'))`);

    await ev(`document.querySelector('.wb-card[data-id="star-a"] [data-card-star]').click()`);
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length === 1`);
    const afterUnstar = await request("GET", "/api/projects", token);
    results.unstar = {
      cards: await ev(`Array.from(document.querySelectorAll('#wbCards .wb-card')).map((card) => card.getAttribute('data-id'))`),
      api: afterUnstar.json.projects.map((p) => ({ id: p.id, starred: p.starred }))
    };

    await send("Page.reload");
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 2`);
    await waitFor(`Boolean(document.querySelector('.wb-card[data-id="star-b"] [data-card-star]'))`);
    await ev(`document.querySelector('.wb-tab[data-tab="starred"]').click()`);
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length === 1`);
    results.reload = await ev(`({
      cards: Array.from(document.querySelectorAll('#wbCards .wb-card')).map((card) => card.getAttribute('data-id')),
      pressed: document.querySelector('.wb-card[data-id="star-b"] [data-card-star]').getAttribute('aria-pressed')
    })`);

    const checks = [
      [results.api.initial === false, "new project is not starred"],
      [results.api.idempotent, "star is idempotent"],
      [results.api.list.filter((p) => p.id === "star-a")[0].starred === true, "list returns starred"],
      [results.api.list.filter((p) => p.id === "star-b")[0].starred === false, "other project is not starred"],
      [results.api.detail === true, "detail returns starred"],
      [results.api.unauth === 401, "anonymous star rejected"],
      [results.initialButton.a === "true" && results.initialButton.b === "false", "card buttons reflect server state"],
      [results.starClick.hash === "#/item", "star click does not open project"],
      [results.starClick.toast.indexOf("已收藏") > -1, "star toast"],
      [results.starredTab.length === 2 && results.starredTab.indexOf("star-a") > -1 && results.starredTab.indexOf("star-b") > -1, "starred tab lists both"],
      [results.unstar.cards.length === 1 && results.unstar.cards[0] === "star-b", "unstar removes card from tab"],
      [results.unstar.api.filter((p) => p.id === "star-a")[0].starred === false, "unstar persisted"],
      [results.reload.cards.length === 1 && results.reload.cards[0] === "star-b" && results.reload.pressed === "true", "star survives reload"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
  }
})();
