/* The recycle bin inside the workbench: it lists what was deleted, filters by
   name, restores a project back into the list and purges one for good. Runs the
   real server and a headless Chrome against the built site. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-trash-page-"));
const port = 9700 + Math.floor(Math.random() * 120);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "trash.sqlite"),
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

const debugPort = 9871;
let browser = null;

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const ok = await new Promise((resolve) => {
        http.get(base + "/api/health", (res) => { res.resume(); resolve(res.statusCode === 200); }).on("error", () => resolve(false));
      });
      if (ok) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-trash-page-" + Date.now())}`,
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

    /* prototype sign-in, then connect the cloud panel and create the account */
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
    await sleep(1400);

    await ev(`document.getElementById('wbAvatar').click()`);
    await sleep(250);
    await ev(`document.getElementById('wbCloudRow').click()`);
    await sleep(400);
    await ev(`(() => {
      const set = (id, value) => {
        const el = document.getElementById(id);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('wbCloudUrl', location.origin);
      set('wbCloudAccount', 'owner@example.com');
      set('wbCloudPassword', 'first account password');
    })()`);
    await ev(`document.getElementById('wbCloudConnect').click()`);
    await sleep(1200);
    await ev(`document.getElementById('wbCloudRegister').click()`);
    await sleep(1600);

    /* two projects, then delete them so the bin has something to show */
    results.seed = await ev(`(async () => {
      const token = localStorage.getItem('yt_cloud_token');
      const call = async (method, url, body) => {
        const headers = { authorization: 'Bearer ' + token };
        if (body) headers['content-type'] = 'application/json';
        const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
        return res.status;
      };
      return {
        first: await call('POST', '/api/projects', { id: 'trash-a', name: '被删除的官网' }),
        second: await call('POST', '/api/projects', { id: 'trash-b', name: '旧版 App' }),
        removeFirst: await call('DELETE', '/api/projects/trash-a'),
        removeSecond: await call('DELETE', '/api/projects/trash-b')
      };
    })()`);

    await ev(`location.hash = '#/item/trash'`);
    await sleep(1600);

    results.page = await ev(`({
      trashShown: !document.getElementById('wbTrash').hidden,
      homeHidden: document.getElementById('wbHome').hidden,
      workbenchHidden: document.getElementById('workbench').hidden,
      fullPage: document.getElementById('wbTrash').classList.contains('is-page'),
      title: document.title,
      navActive: (document.querySelector('.wb-nav-item[data-page="trash"]') || {}).className || '',
      rows: document.querySelectorAll('#trashRows .trash-row').length,
      names: Array.from(document.querySelectorAll('#trashRows .trash-file-name')).map((n) => n.textContent),
      countdown: Array.from(document.querySelectorAll('#trashRows .trash-row .col-count .trash-countdown')).map((n) => n.textContent),
      operators: Array.from(document.querySelectorAll('#trashRows .trash-operator-name')).map((n) => n.textContent),
      retention: document.getElementById('trashRetention').textContent
    })`);

    /* search narrows the list, clearing it brings both back */
    await ev(`(() => {
      const input = document.getElementById('trashSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '官网');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    results.search = await ev(`({
      rows: document.querySelectorAll('#trashRows .trash-row').length,
      names: Array.from(document.querySelectorAll('#trashRows .trash-file-name')).map((n) => n.textContent)
    })`);
    await ev(`(() => {
      const input = document.getElementById('trashSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);

    /* the deleted-date range also narrows the list */
    await ev(`(() => {
      const input = document.getElementById('trashFrom');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '2099-01-01');
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(300);
    results.dateFilter = await ev(`document.querySelectorAll('#trashRows .trash-row').length`);
    await ev(`(() => {
      const input = document.getElementById('trashFrom');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(250);

    /* restore the first row */
    await ev(`document.querySelector('#trashRows .trash-row [data-restore]').click()`);
    await sleep(1400);
    results.afterRestore = await ev(`(async () => ({
      rows: document.querySelectorAll('#trashRows .trash-row').length,
      toast: (document.getElementById('wbToast') || {}).textContent || '',
      restoredOnServer: await fetch('/api/projects', { headers: { authorization: 'Bearer ' + localStorage.getItem('yt_cloud_token') } })
        .then((r) => r.json())
        .then((b) => (b.projects || []).some((p) => p.id === 'trash-b'))
    }))()`);

    /* purge the remaining row (confirm is answered yes) */
    await ev(`window.confirm = () => true`);
    await ev(`document.querySelector('#trashRows .trash-row [data-purge]').click()`);
    await sleep(1400);
    results.afterPurge = await ev(`(async () => ({
      rows: document.querySelectorAll('#trashRows .trash-row').length,
      emptyShown: !document.getElementById('trashEmpty').hidden,
      toast: (document.getElementById('wbToast') || {}).textContent || '',
      goneOnServer: await fetch('/api/projects/trash-a', { headers: { authorization: 'Bearer ' + localStorage.getItem('yt_cloud_token') } })
        .then((r) => r.json())
        .then((b) => b.error && b.error.code === 'not_found')
    }))()`);

    /* the back arrow returns to the project list */
    await ev(`document.querySelector('.trash-back').click()`);
    await sleep(800);
    results.back = await ev(`({
      hash: location.hash,
      homeShown: !document.getElementById('wbHome').hidden,
      trashHidden: document.getElementById('wbTrash').hidden,
      title: document.title
    })`);

    results.checks = {
      seeded: results.seed.first === 201 && results.seed.second === 201 &&
        results.seed.removeFirst === 200 && results.seed.removeSecond === 200,
      pageSwitchesToTrash: results.page.trashShown === true && results.page.workbenchHidden === true &&
        results.page.fullPage === true && results.page.title.indexOf("回收站") === 0,
      listsDeletedProjects: results.page.rows === 2 &&
        results.page.names.join(",") === "旧版 App,被删除的官网" &&
        results.page.countdown.join(",") === "30天,30天" &&
        results.page.operators.join(",") === "owner@example.com,owner@example.com" &&
        results.page.retention === "30",
      searchFilters: results.search.rows === 1 && results.search.names[0] === "被删除的官网",
      dateRangeFilters: results.dateFilter === 0,
      restoreWorks: results.afterRestore.rows === 1 &&
        results.afterRestore.toast.indexOf("已恢复") > -1 &&
        results.afterRestore.restoredOnServer === true,
      purgeWorks: results.afterPurge.rows === 0 && results.afterPurge.emptyShown === true &&
        results.afterPurge.toast.indexOf("已彻底删除") > -1 && results.afterPurge.goneOnServer === true,
      backReturnsHome: results.back.homeShown === true && results.back.trashHidden === true &&
        results.back.hash === "#/item" && results.back.title.indexOf("主页") === 0
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-400));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser && !browser.killed) browser.kill();
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();
