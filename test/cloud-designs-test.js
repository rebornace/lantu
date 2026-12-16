/* "Another machine opens the project": the designs exist only on the server and
   in no browser store, yet the project page has to show the same boards. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-cloud-designs-"));
const port = 9700 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const debugPort = 9813;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "cloud-designs.sqlite"),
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
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method: options.method || "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
          resolve({ status: res.statusCode, json, text });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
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

const design = {
  id: "design-cloud-1",
  name: "订阅备份 3",
  format: "sketch",
  parserVersion: 7,
  artboards: [
    { name: "订阅备份 3", width: 375, height: 812, background: "#FFFFFF", layers: [
      { name: "标题", kind: "text", x: 24, y: 88, w: 200, h: 24, depth: 1, text: "订阅备份 3" }
    ] },
    { name: "订阅备份 2", width: 375, height: 812, background: "#FFFFFF", layers: [
      { name: "标题", kind: "text", x: 24, y: 88, w: 200, h: 24, depth: 1, text: "订阅备份 2" }
    ] },
    { name: "发现", width: 375, height: 812, background: "#FFFFFF", layers: [
      { name: "标题", kind: "text", x: 24, y: 88, w: 200, h: 24, depth: 1, text: "发现" }
    ] }
  ]
};

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

(async () => {
  const results = {};
  try {
    await waitForServer();

    const registered = await api("/api/auth/register", {
      method: "POST",
      body: { account: "owner@example.com", password: "cloud design password" }
    });
    const token = registered.json.token;
    await api("/api/projects", { method: "POST", body: { id: "proj-cloud-designs", name: "云端设计稿" } }, token);
    const put = await api("/api/projects/proj-cloud-designs/designs/design-cloud-1", { method: "PUT", body: design }, token);
    results.seeded = { putStatus: put.status, artboards: put.json && put.json.design && put.json.design.artboards };

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-cloud-designs-" + Date.now())}`,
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

    /* sign in locally, then give the page a cloud session (this is the "second
       machine": its browser stores are empty, only the account is known) */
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

    results.emptyLocal = await ev(`({
      designs: Object.keys(window.__DI_DESIGNS || {}).length,
      storedPids: Object.keys(localStorage).filter(k => k.indexOf('yt_designs_') === 0)
    })`);

    const cloud = await ev(`window.YTCloud.signIn('owner@example.com', 'cloud design password').then(u => Boolean(u && u.id))`);
    results.cloudSignedIn = cloud;

    await ev(`location.hash = '#/item/project/stage?tid=demo-team&pid=proj-cloud-designs'`);
    await sleep(1200);
    /* opening the project triggers the pull; give the round trips time */
    let boards = 0;
    for (let i = 0; i < 30; i += 1) {
      await sleep(500);
      boards = await ev(`document.querySelectorAll('.pj-screen').length`);
      if (boards >= 3) break;
    }

    results.afterOpen = await ev(`({
      boards: document.querySelectorAll('.pj-screen').length,
      designs: Object.keys(window.__DI_DESIGNS || {}).length,
      designNames: Object.keys(window.__DI_DESIGNS || {}).map(k => window.__DI_DESIGNS[k].name),
      toast: (document.getElementById('pjToast') || {}).textContent || '',
      cacheKeys: Object.keys(localStorage).filter(k => k.indexOf('yt_designs_') === 0)
    })`);

    /* Same design id re-saved on the server: the open project must refresh the
       local copy instead of showing the older cached boards. */
    const second = JSON.parse(JSON.stringify(design));
    second.artboards[0].layers[0].text = "订阅备份 3 · 第二版";
    const put2 = await api("/api/projects/proj-cloud-designs/designs/design-cloud-1", { method: "PUT", body: second }, token);
    const meta2 = await api("/api/projects/proj-cloud-designs/designs", {}, token);
    const serverUpdatedAt = meta2.json.designs[0].updatedAt;
    results.afterUpdate = { putStatus: put2.status, serverUpdatedAt };

    await send("Page.reload");
    await sleep(1200);
    let refreshed = null;
    for (let i = 0; i < 40; i += 1) {
      await sleep(400);
      refreshed = await ev(`(() => {
        const design = window.__DI_DESIGNS && window.__DI_DESIGNS['design-cloud-1'];
        return design ? {
          text: design.artboards[0].layers[0].text,
          updatedAt: design.updatedAt || '',
          toast: (document.getElementById('pjToast') || {}).textContent || ''
        } : null;
      })()`);
      if (refreshed && refreshed.text === "订阅备份 3 · 第二版") break;
    }
    results.afterUpdate.page = refreshed;
    const versionsAfterUpdate = await api("/api/projects/proj-cloud-designs/designs/design-cloud-1/versions", {}, token);
    results.afterUpdate.versions = versionsAfterUpdate.json.versions.length;

    /* Deleting the design on the server must remove the cached ghost, while a
       design that was never synced has no timestamp and stays local. */
    const removedOnServer = await api("/api/projects/proj-cloud-designs/designs/design-cloud-1", { method: "DELETE" }, token);
    results.afterDelete = { status: removedOnServer.status, removed: removedOnServer.json && removedOnServer.json.removed };
    await send("Page.reload");
    await sleep(1200);
    let afterDelete = null;
    for (let i = 0; i < 40; i += 1) {
      await sleep(400);
      afterDelete = await ev(`({
        designs: Object.keys(window.__DI_DESIGNS || {}).length,
        boards: document.querySelectorAll('.pj-board-item').length,
        screens: document.querySelectorAll('.pj-screen').length,
        toast: (document.getElementById('pjToast') || {}).textContent || ''
      })`);
      if (afterDelete.designs === 0 && afterDelete.boards === 0) break;
    }
    results.afterDelete.page = afterDelete;

    results.checks = {
      seededOnServer: results.seeded.putStatus === 200 && results.seeded.artboards === 3,
      browserStartedEmpty: results.emptyLocal.designs === 0,
      signedInToCloud: results.cloudSignedIn === true,
      boardsArrivedFromCloud: results.afterOpen.boards >= 3 && results.afterOpen.designs >= 1,
      cachedLocallyAfterPull: results.afterOpen.cacheKeys.indexOf('yt_designs_proj-cloud-designs') > -1,
      sameIdUpdateRefreshed: results.afterUpdate.putStatus === 200 &&
        results.afterUpdate.page && results.afterUpdate.page.text === "订阅备份 3 · 第二版",
      refreshToldThePerson: results.afterUpdate.page &&
        results.afterUpdate.page.toast.indexOf("更新") > -1,
      localStampMatchesServer: results.afterUpdate.page && results.afterUpdate.serverUpdatedAt &&
        Math.abs(Date.parse(results.afterUpdate.page.updatedAt) - Date.parse(results.afterUpdate.serverUpdatedAt)) < 2000,
      updateArchivedPrevious: results.afterUpdate.versions === 1,
      serverDeleteRemovedLocal: results.afterDelete.status === 200 && results.afterDelete.removed === true &&
        results.afterDelete.page && results.afterDelete.page.designs === 0 &&
        results.afterDelete.page.boards === 0 && results.afterDelete.page.toast.indexOf("移除") > -1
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
