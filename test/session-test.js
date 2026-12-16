/* Sign in, close the whole browser, reopen the preview address and check the
   person stays signed in. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const url = process.env.APP_URL || "http://127.0.0.1:63465/";
const outDir = path.join(__dirname, "out");
const profile = "./AppData/Local\\Temp\\edge-session-" + Date.now();
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function launch(port, openUrl) {
  const child = spawn(edge, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${port}`, "--window-size=1440,900", `--user-data-dir=${profile}`, openUrl
  ], { stdio: "ignore" });
  let page;
  for (let i = 0; i < 120; i += 1) {
    try {
      const pages = await getJson(port, "/json/list");
      page = pages.find((item) => item.type === "page" && item.url.indexOf("127.0.0.1") > -1);
      if (page) break;
    } catch (error) { /* retry */ }
    await sleep(200);
  }
  if (!page) throw new Error("no page");
  return { child, page };
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };
  await new Promise((resolve) => { ws.onopen = resolve; });
  const send = (method, params) => new Promise((resolve) => {
    const messageId = ++id;
    pending.set(messageId, resolve);
    ws.send(JSON.stringify({ id: messageId, method, params }));
  });
  const evaluate = async (expression) => {
    const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
    return response.result.result.value;
  };
  return { ws, send, evaluate };
}

async function snapshot(evaluate) {
  return evaluate(`(() => ({
    hash: location.hash,
    wb: !document.getElementById('workbench').hidden,
    project: !document.getElementById('projectPage').hidden,
    visibleViews: Array.from(document.querySelectorAll('[data-view]')).filter(v => !v.hidden && !v.closest('[hidden]')).map(v => v.getAttribute('data-view')),
    accountShown: (document.getElementById('wbAccount') || {}).textContent || '',
    title: document.title,
    savedAccount: localStorage.getItem('yt_account') || ''
  }))()`);
}

(async () => {
  const results = {};
  let first = null;
  let second = null;
  try {
    first = await launch(9841, url);
    const a = await connect(first.page);
    await a.send("Page.enable");
    await a.send("Runtime.enable");
    await sleep(1200);
    results.beforeSignIn = await snapshot(a.evaluate);

    await a.evaluate(`(() => {
      const account = document.getElementById('account');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(account, 'remember@example.com');
      account.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('agreeBox').click();
      document.getElementById('submitAccount').click();
    })()`);
    await sleep(500);
    await a.evaluate(`(() => {
      const pwd = document.getElementById('password');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(pwd, 'demo-pass');
      pwd.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('submitPassword').click();
    })()`);
    await sleep(900);
    results.afterSignIn = await snapshot(a.evaluate);
    await a.send("Browser.close");
    await sleep(2500);

    second = await launch(9842, url);
    const b = await connect(second.page);
    await b.send("Page.enable");
    await b.send("Runtime.enable");
    await sleep(1800);
    results.afterRestart = await snapshot(b.evaluate);
    const shot = await b.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "session-after-restart.png"), Buffer.from(shot.result.data, "base64"));
    await b.send("Browser.close");

    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (first) first.child.kill();
    if (second) second.child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
