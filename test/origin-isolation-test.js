/* unk_38bca52: does changing the preview port lose the login and uploads?

   One persistent browser profile, served from app/dist on two different ports.
   Same origin twice is the positive control; the second port is the question.
   Nothing outside app/ is written except the browser profile in %TEMP%. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const chrome = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const root = path.join(__dirname, "..", "dist");
// The rebuild no longer imports .fig, so the upload half uses a real .sketch.
const fig = process.env.FIG || path.join(__dirname, "fixtures", "training-cases.sketch");
const outDir = path.join(__dirname, "out");
const profile = path.join(process.env.TEMP || "./AppData/Local\\Temp", "chrome-origin-" + Date.now());
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".ico": "image/x-icon",
  ".webp": "image/webp", ".gif": "image/gif", ".map": "application/json; charset=utf-8"
};

function serve(port) {
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent((req.url || "/").split("?")[0].split("#")[0]);
    let file = path.join(root, clean === "/" ? "index.html" : clean);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html");
    const body = fs.readFileSync(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function launch(debugPort, url) {
  const child = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${debugPort}`, "--window-size=1440,900", `--user-data-dir=${profile}`, url
  ], { stdio: "ignore" });
  let page;
  for (let i = 0; i < 120; i += 1) {
    try {
      const pages = await getJson(debugPort, "/json/list");
      page = pages.find((item) => item.type === "page" && item.url.indexOf("127.0.0.1") > -1);
      if (page) break;
    } catch (error) { /* retry */ }
    await sleep(200);
  }
  if (!page) throw new Error("no page on " + debugPort);
  return { child, page };
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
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

const snapshot = (evaluate) => evaluate(`(() => ({
  origin: location.origin,
  loggedIn: !document.getElementById('workbench').hidden,
  cards: Array.from(document.querySelectorAll('.wb-card')).map(c => (c.textContent || '').trim()).filter(Boolean),
  projects: (() => { try { return (JSON.parse(localStorage.getItem('yt_projects') || '[]') || []).map(p => p.name); } catch (error) { return 'parse failed'; } })(),
  designs: (() => { try { return Object.keys(localStorage).filter(k => k.indexOf('yt_designs_') === 0).map(k => k + ':' + localStorage.getItem(k).length); } catch (error) { return 'read failed'; } })(),
  local: (() => { const o = {}; for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = (localStorage.getItem(k) || '').length; } return o; })(),
  dbs: indexedDB.databases ? null : 'unsupported'
}))()`);

const dbNames = (evaluate) => evaluate(`(async () => {
  if (!indexedDB.databases) return { supported: false };
  const list = await indexedDB.databases();
  const out = { supported: true, names: list.map(d => d.name) };
  out.designs = await new Promise((resolve) => {
    const req = indexedDB.open('lantu-designs');
    req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (e) {} };
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) return resolve([]);
      const all = db.transaction('projects', 'readonly').objectStore('projects').getAll();
      all.onsuccess = () => resolve(all.result.map(r => ({ pid: r.pid, designs: (r.designs || []).length })));
      all.onerror = () => resolve('getAll failed');
    };
    req.onerror = () => resolve([]);
  });
  return out;
})()`);

async function session(debugPort, url, label) {
  const { child, page } = await launch(debugPort, url);
  const cdp = await connect(page);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await sleep(1500);
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(outDir, "origin-" + label + ".png"), Buffer.from(shot.result.data, "base64"));
  const state = await snapshot(cdp.evaluate);
  state.dbs = await dbNames(cdp.evaluate);
  await cdp.send("Browser.close");
  await sleep(1200);
  if (!child.killed) child.kill();
  return state;
}

async function loginAndUpload(debugPort, url) {
  const { child, page } = await launch(debugPort, url);
  const cdp = await connect(page);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await sleep(1200);

  await cdp.evaluate(`(() => {
    const account = document.getElementById('account');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(account, 'origin@example.com');
    account.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('agreeBox').click();
    document.getElementById('submitAccount').click();
  })()`);
  await sleep(400);
  await cdp.evaluate(`(() => {
    const pwd = document.getElementById('password');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(pwd, 'demo-pass');
    pwd.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('submitPassword').click();
  })()`);
  await sleep(900);

  await cdp.evaluate(`document.querySelector('[data-add="project"]').click()`);
  await sleep(250);
  await cdp.evaluate(`(() => {
    const el = document.getElementById('wbCreateName');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, '端口实验项目');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('wbCreateConfirm').click();
  })()`);
  await sleep(900);

  await cdp.evaluate(`document.getElementById('pjEmptyUpload').click()`);
  await sleep(250);
  const doc = await cdp.send("DOM.getDocument", { depth: -1 });
  const node = await cdp.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
  await cdp.send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [fig] });
  await sleep(400);
  await cdp.evaluate(`document.getElementById('pjUploadStart').click()`);
  for (let i = 0; i < 120; i += 1) {
    await sleep(500);
    if (await cdp.evaluate(`document.getElementById('pjUploadDialog').hidden`)) break;
  }
  await sleep(1200);

  const state = await snapshot(cdp.evaluate);
  state.dbs = await dbNames(cdp.evaluate);
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(outDir, "origin-A-login-upload.png"), Buffer.from(shot.result.data, "base64"));
  await cdp.send("Browser.close");
  await sleep(1200);
  if (!child.killed) child.kill();
  return state;
}

(async () => {
  const A = 55301;
  const B = 55302;
  const serverA = await serve(A);
  const serverB = await serve(B);
  const results = { ports: { A, B }, profile };
  try {
    results.step1_loginUploadOnA = await loginAndUpload(9861, `http://127.0.0.1:${A}/`);
    results.step2_reopenSamePortA = await session(9862, `http://127.0.0.1:${A}/`, "B-same-port");
    results.step3_samePortBSameProfile = await session(9863, `http://127.0.0.1:${B}/`, "C-other-port");
    results.step4_backToPortA = await session(9864, `http://127.0.0.1:${A}/`, "D-back-to-A");

    const s1 = results.step1_loginUploadOnA;
    const s2 = results.step2_reopenSamePortA;
    const s3 = results.step3_samePortBSameProfile;
    const s4 = results.step4_backToPortA;
    results.verdict = {
      loginSurvivesSamePort: Boolean(s2.loggedIn),
      loginVisibleOnOtherPort: Boolean(s3.loggedIn),
      projectVisibleOnOtherPort: (s3.projects || []).some((c) => c.indexOf("端口实验项目") > -1),
      designsVisibleOnOtherPort: Boolean(s3.dbs && s3.dbs.designs && s3.dbs.designs.length) || (s3.designs || []).length > 0,
      dataStillThereWhenPortReturns: Boolean(s4.loggedIn) && (s4.projects || []).some((c) => c.indexOf("端口实验项目") > -1),
      uploadsOnA: s1.dbs && s1.dbs.designs,
      designKeysOnA: s1.designs,
      projectOnA: (s1.projects || []).filter((n) => n.indexOf("端口实验项目") > -1),
      localKeysOnA: Object.keys(s1.local || {}),
      localKeysOnB: Object.keys(s3.local || {})
    };
    results.ranAt = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, "origin-isolation-run.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    serverA.close();
    serverB.close();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();
