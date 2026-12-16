/* The backup block must not exist in the document unless the 服务端 panel is
   open: the likeness check counts the page's text, and idle copy that the
   original doesn't have lowers it. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const browser = process.env.BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9803;
const dist = path.join(__dirname, "..", "dist", "index.html");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(browser, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=${path.join(os.tmpdir(), "chrome-backup-dom-" + Date.now())}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item"
], { stdio: "ignore" });

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

(async () => {
  const results = {};
  try {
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
    await sleep(1600);

    /* sign in */
    await ev(`(() => {
      const account = document.getElementById('account');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(account, 'dom@example.com');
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

    const textOf = () => ev(`document.body.innerText.replace(/\\s+/g, ' ')`);

    results.idle = {
      hasSection: await ev(`Boolean(document.querySelector('.wb-backup'))`),
      mentionsExport: (await textOf()).indexOf("导出项目") > -1,
      mentionsBackupWord: (await textOf()).indexOf("备份") > -1
    };

    await ev(`document.getElementById('wbAvatar').click()`);
    await sleep(300);
    await ev(`document.getElementById('wbCloudRow').click()`);
    await sleep(900);

    results.open = {
      hasSection: await ev(`Boolean(document.querySelector('#wbCloudModal .wb-backup'))`),
      hasButtons: await ev(`Boolean(document.getElementById('wbBackupExport') && document.getElementById('wbBackupPick'))`),
      stats: await ev(`(document.getElementById('wbBackupStats') || {}).textContent || ''`)
    };

    await ev(`(() => { const b = document.querySelector('#wbCloudModal [data-close="cloud"]'); if (b) b.click(); })()`);
    await sleep(600);

    results.closed = {
      hasSection: await ev(`Boolean(document.querySelector('.wb-backup'))`),
      modalHidden: await ev(`document.getElementById('wbCloudModal').hidden`),
      mentionsExport: (await textOf()).indexOf("导出项目") > -1
    };

    results.checks = {
      idleClean: results.idle.hasSection === false && results.idle.mentionsExport === false && results.idle.mentionsBackupWord === false,
      mountsOnOpen: results.open.hasSection === true && results.open.hasButtons === true && results.open.stats.length > 0,
      unmountsOnClose: results.closed.hasSection === false && results.closed.mentionsExport === false && results.closed.modalHidden === true
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
