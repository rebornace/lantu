/* The cloud panel now signs in with account + password, and creates the first
   account when the server has none. Runs the real server serving the built site,
   so the page and /api share one origin. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-cloud-auth-"));
const port = 9400 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "cloud.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

const debugPort = 9811;
let browser = null;

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

async function waitForServer() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const ok = await new Promise((resolve) => {
        http.get(base + "/api/health", (res) => { res.resume(); resolve(res.statusCode === 200); }).on("error", () => resolve(false));
      });
      if (ok) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start");
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-cloud-auth-" + Date.now())}`,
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

    /* prototype sign-in first, as a person would */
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

    /* open 服务端 panel and fill the three fields */
    await ev(`document.getElementById('wbAvatar').click()`);
    await sleep(300);
    await ev(`document.getElementById('wbCloudRow').click()`);
    await sleep(600);
    results.panel = await ev(`({
      hasAccount: Boolean(document.getElementById('wbCloudAccount')),
      hasPassword: Boolean(document.getElementById('wbCloudPassword')),
      accountPrefilled: (document.getElementById('wbCloudAccount') || {}).value || ''
    })`);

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

    /* no account on the server yet: connecting offers registration */
    await ev(`document.getElementById('wbCloudConnect').click()`);
    await sleep(1500);
    results.firstConnect = await ev(`({
      error: ((document.getElementById('wbCloudError') || {}).textContent || '').trim(),
      registerVisible: !document.getElementById('wbCloudRegister').hidden
    })`);

    await ev(`document.getElementById('wbCloudRegister').click()`);
    await sleep(1800);
    results.afterRegister = await ev(`({
      token: Boolean(localStorage.getItem('yt_cloud_token')),
      chip: (document.getElementById('wbCloudChip') || {}).textContent && document.getElementById('wbCloudChip').textContent.trim(),
      error: ((document.getElementById('wbCloudError') || {}).textContent || '').trim(),
      rowText: (document.querySelector('.wb-cloud-row-text') || {}).textContent || ''
    })`);

    /* the token really works against the API */
    results.me = await ev(`(async () => {
      const token = localStorage.getItem('yt_cloud_token');
      const res = await fetch('/api/me', { headers: { authorization: 'Bearer ' + token } });
      const body = await res.json();
      return { status: res.status, account: body.user && body.user.account };
    })()`);

    /* the live channel opens as soon as the person is connected */
    results.live = { connected: false };
    for (let i = 0; i < 24; i += 1) {
      const state = await ev(`window.YTCloud.eventsState()`);
      if (state && state.connected) {
        results.live = state;
        break;
      }
      await sleep(250);
    }

    /* a second browser session with the right password logs in, a wrong one fails */
    results.login = await ev(`(async () => {
      const post = async (password) => {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ account: 'owner@example.com', password })
        });
        return res.status;
      };
      return { right: await post('first account password'), wrong: await post('not the password') };
    })()`);

    results.checks = {
      panelHasFields: results.panel.hasAccount && results.panel.hasPassword,
      accountPrefilled: results.panel.accountPrefilled === 'owner@example.com',
      offersRegistration: results.firstConnect.registerVisible === true && results.firstConnect.error.length > 0,
      tokenSavedAndChipOnline: results.afterRegister.token === true && results.afterRegister.chip === '云端',
      tokenWorks: results.me.status === 200 && results.me.account === 'owner@example.com',
      liveChannelOpens: results.live.connected === true,
      passwordLoginWorks: results.login.right === 200 && results.login.wrong === 401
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
