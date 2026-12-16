/* Upload a design, close the whole browser, reopen and check the project still
   has its artboards. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const url = process.env.APP_URL || "http://127.0.0.1:63465/";
const fig = process.env.FIG || path.join(__dirname, "fixtures", "medium-complex.fig");
const outDir = path.join(__dirname, "out");
const profile = "./AppData/Local\\Temp\\edge-persist2-" + Date.now();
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
    boardCount: document.querySelectorAll('.pj-board-item').length,
    boards: Array.from(document.querySelectorAll('.pj-board-item')).map(r => r.getAttribute('title') || r.textContent.trim()).slice(0, 5),
    toast: (document.getElementById('pjToast') || {}).textContent || '',
    cards: Array.from(document.querySelectorAll('.wb-card')).map(c => (c.textContent || '').trim()).filter(t => t.indexOf('持久化') > -1),
    savedProjects: JSON.parse(localStorage.getItem('yt_projects') || '[]').map(p => ({ id: p.id, name: p.name }))
  }))()`);
}

(async () => {
  const results = {};
  let first = null;
  let second = null;
  try {
    first = await launch(9851, url);
    const a = await connect(first.page);
    await a.send("Page.enable");
    await a.send("Runtime.enable");
    await a.send("DOM.enable");
    await sleep(1000);

    await a.evaluate(`(() => {
      const account = document.getElementById('account');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(account, 'upload@example.com');
      account.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('agreeBox').click();
      document.getElementById('submitAccount').click();
    })()`);
    await sleep(400);
    await a.evaluate(`(() => {
      const pwd = document.getElementById('password');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(pwd, 'demo-pass');
      pwd.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('submitPassword').click();
    })()`);
    await sleep(800);

    await a.evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(250);
    await a.evaluate(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '持久化项目');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(900);
    await a.evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(250);
    const doc = await a.send("DOM.getDocument", { depth: -1 });
    const node = await a.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
    await a.send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [fig] });
    await sleep(400);
    await a.evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 140; i += 1) {
      await sleep(500);
      if (await a.evaluate(`document.getElementById('pjUploadDialog').hidden`)) break;
    }
    await sleep(900);
    results.afterUpload = await snapshot(a.evaluate);
    results.storage = await a.evaluate(`(async () => {
      const out = { local: {}, idb: null };
      for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); out.local[k] = (localStorage.getItem(k) || '').length; }
      out.idb = await new Promise((resolve) => {
        const req = indexedDB.open('yuntu-designs');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('projects', 'readonly');
          const all = tx.objectStore('projects').getAll();
          all.onsuccess = () => resolve(all.result.map(r => ({ pid: r.pid, designs: r.designs.length, savedAt: r.savedAt, bytes: JSON.stringify(r.designs).length })));
          all.onerror = () => resolve('getAll failed');
        };
        req.onerror = () => resolve('open failed');
      });
      return out;
    })()`);
    const shot = await a.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "persist2-after-upload.png"), Buffer.from(shot.result.data, "base64"));

    await a.send("Browser.close");
    await sleep(2500);

    second = await launch(9852, url);
    const b = await connect(second.page);
    await b.send("Page.enable");
    await b.send("Runtime.enable");
    await sleep(1800);
    results.afterRestart = await snapshot(b.evaluate);
    const opened = await b.evaluate(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('持久化项目') > -1);
      if (!card) return false;
      card.click();
      return true;
    })()`);
    await sleep(2500);
    results.projectAfterRestart = await snapshot(b.evaluate);
    results.opened = opened;
    const shot2 = await b.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "persist2-after-restart.png"), Buffer.from(shot2.result.data, "base64"));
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
