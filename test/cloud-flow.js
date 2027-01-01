/* End-to-end cloud check: real server + real browser. Signs in, creates a
   project, uploads a Figma file and reads it back from SQLite + disk. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const outDir = path.join(__dirname, "out");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-cloud-"));
const dbPath = path.join(temp, "cloud.sqlite");
const storageDir = path.join(temp, "files");
const port = 9100 + Math.floor(Math.random() * 200);
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const fig = path.join(appDir, "test", "fixtures", "medium-complex.fig");
const sketch = path.join(appDir, "test", "fixtures", "login.sketch");
fs.mkdirSync(outDir, { recursive: true });

const server = spawn(process.execPath, ["--no-warnings", path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STORAGE_DIR: storageDir,
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverLog = "";
server.stdout.on("data", (chunk) => { serverLog += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverLog += chunk.toString(); });

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const health = await getJson("/api/health");
      if (health.ok) return health;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server did not start: " + serverLog);
}

let debugPort = 0;
let browser = null;

function cdpJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function waitForPage() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const pages = await cdpJson("/json/list");
      const page = pages.find((item) => item.type === "page");
      if (page) return page;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("no browser page");
}
async function startBrowser() {
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    debugPort = 9400 + Math.floor(Math.random() * 200);
    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${require("./browser").profileDir("edge-cloud-")}`,
      base + "/#/item"
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    browser.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    try {
      const page = await waitForPage();
      return page;
    } catch (error) {
      lastError = error.message + (stderr ? ": " + stderr.slice(-300) : "");
      try { browser.kill(); } catch (killError) { /* ignore */ }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(lastError || "no browser page");
}

(async () => {
  const results = {};
  const errors = [];
  const health = await waitForServer();
  results.health = { database: health.database.driver, storage: health.storage.driver };
  try {
    const registered = await fetch(base + "/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: "designer@example.com", password: "cloud flow password", name: "蓝兔设计师" })
    }).then((response) => response.json());
    const token = registered && registered.token;
    const page = await startBrowser();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map((arg) => arg.value || arg.description).join(" "));
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    function send(method, params) {
      return new Promise((resolve) => {
        const messageId = ++id;
        pending.set(messageId, resolve);
        ws.send(JSON.stringify({ id: messageId, method, params }));
      });
    }
    async function evaluate(expression) {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    }
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function waitFor(expression, timeout) {
      const started = Date.now();
      while (Date.now() - started < (timeout || 15000)) {
        if (await evaluate(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out waiting for: " + expression);
    }
    async function shot(name) {
      const response = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(response.result.data, "base64"));
    }
    async function setInput(selector, value) {
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    }
    async function setFiles(files) {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(400);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1200);

    /* Sign in with the account created above, then reload into the workbench. */
    await evaluate(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)});
      localStorage.setItem('yt_cloud_account', 'designer@example.com');
      localStorage.setItem('yt_account', 'designer@example.com')`);
    await evaluate(`location.reload()`);
    await waitFor(`Boolean(window.YTCloud && window.YTCloud.status().online && window.YTCloud.status().user)`);

    results.cloud = await evaluate(`(() => {
      const s = window.YTCloud.status();
      return {
        online: s.online,
        base: s.base,
        user: s.user && s.user.account,
        chip: document.getElementById('wbCloudChip') && document.getElementById('wbCloudChip').textContent.trim(),
        health: s.health && { db: s.health.database.driver, storage: s.health.storage.driver }
      };
    })()`);
    await shot("cloud-workbench");

    await evaluate(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await setInput("#wbCreateName", "订阅备份 · 云端");
    await evaluate(`document.getElementById('wbCreateConfirm').click()`);
    await sleep(1600);
    await waitFor(`!document.getElementById('projectPage').hidden && !document.getElementById('pjEmptyUpload').hidden`);

    results.afterCreate = await evaluate(`(async () => {
      const list = await window.YTCloud.pullProjects();
      return {
        online: window.YTCloud.status().online,
        projects: list.map(p => ({ id: p.id, name: p.name })),
        hash: location.hash
      };
    })()`);

    await evaluate(`document.getElementById('pjEmptyUpload').click()`);
    await sleep(300);
    await setFiles([fig, sketch]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 160; i += 1) {
      await sleep(500);
      const hidden = await evaluate(`document.getElementById('pjUploadDialog').hidden`);
      if (hidden) break;
    }
    await sleep(1500);
    await waitFor(`document.querySelectorAll('.pj-board-item').length >= 2`, 20000);
    await waitFor(`Boolean(document.querySelector('#pjZoom .pj-group-frame'))`, 15000);
    await waitFor(`document.querySelectorAll('.pj-screen').length >= 2`, 15000);
    await sleep(300);

    results.afterUpload = await evaluate(`(async () => {
      const pid = new URLSearchParams(location.hash.split('?')[1] || '').get('pid');
      const files = await window.YTCloud.listFiles(pid);
      const designs = await window.YTCloud.listDesigns(pid);
      return {
        pid,
        boards: document.querySelectorAll('.pj-board-item').length,
        screens: document.querySelectorAll('.pj-screen').length,
        overview: document.getElementById('pjSpec').hidden,
        zoomLabel: document.getElementById('pjZoomNum') ? document.getElementById('pjZoomNum').textContent : '',
        fitZoom: (() => {
          const zoom = parseFloat(document.getElementById('pjZoom').style.zoom);
          return isFinite(zoom) ? zoom : 1;
        })(),
        firstWrap: (() => {
          const wrap = document.querySelector('.pj-artboard .pj-screen-wrap');
          return wrap ? { w: wrap.offsetWidth, h: wrap.offsetHeight } : null;
        })(),
        designs: designs.map(d => ({ id: d.id, name: d.name, boards: d.artboards })),
        files: files.map(f => ({ name: f.name, size: f.size, boards: f.boards, kind: f.kind })),
        restoreButton: document.getElementById('pjEmptyCloud') ? !document.getElementById('pjEmptyCloud').hidden : null
      };
    })()`);

    await shot("cloud-overview");

    /* Multi-page .fig: switching a page folder must refit the canvas and keep
       virtualized boards rendering. */
    const switched = await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row'))
        .find((item) => /Page 3/.test(item.textContent));
      if (row) row.click();
      return Boolean(row);
    })()`);
    await waitFor(`/Page 3/.test(document.querySelector('#pjZoom .pj-group-label').textContent)`, 12000);
    await waitFor(`document.querySelectorAll('.pj-screen').length >= 2`, 15000);
    await sleep(300);
    results.folder = await evaluate(`({
      label: document.querySelector('#pjZoom .pj-group-label').textContent.replace(/\\s+/g, ' ').trim(),
      boards: document.querySelectorAll('#pjZoom .pj-artboard').length,
      screens: document.querySelectorAll('.pj-screen').length,
      fitZoom: (() => { const z = parseFloat(document.getElementById('pjZoom').style.zoom); return isFinite(z) ? z : 1; })()
    })`);
    await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row'))
        .find((item) => /Page 2/.test(item.textContent));
      if (row) row.click();
    })()`);
    await waitFor(`/Page 2/.test(document.querySelector('#pjZoom .pj-group-label').textContent)`, 12000);
    await waitFor(`document.querySelectorAll('.pj-screen').length >= 2`, 15000);
    await sleep(300);

    /* Synthetic double-click avoids depending on rect/hit-test differences
       between Chrome and Edge when the canvas is zoomed with CSS zoom. */
    await evaluate(`(() => {
      const board = document.querySelector('.pj-artboard');
      board.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`);
    await waitFor(`!document.getElementById('pjSpec').hidden`, 15000);
    results.annotation = {
      visible: await evaluate(`!document.getElementById('pjSpec').hidden`),
      title: await evaluate(`document.getElementById('pjSpCrumbText').textContent`)
    };
    await shot("cloud-stage");

    const sketchDesign = results.afterUpload.designs.filter((item) => item.name === "login")[0];
    const projectId = results.afterCreate.projects[0].id;
    await fetch(base + "/api/projects/" + encodeURIComponent(projectId) + "/comments", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ body: "重新上传后应该还在", designId: sketchDesign.id, boardIndex: 0, x: 10, y: 10 })
    });
    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await waitFor(`!document.getElementById('pjUploadDialog').hidden`);
    await setFiles([sketch]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await waitFor(`document.getElementById('pjUploadDialog').hidden`, 20000);
    const reimport = await evaluate(`(async () => {
      const pid = new URLSearchParams(location.hash.split('?')[1] || '').get('pid');
      const designs = await window.YTCloud.listDesigns(pid);
      return { designs: designs.map(d => ({ id: d.id, name: d.name })), boards: document.querySelectorAll('.pj-board-item').length };
    })()`);
    const comments = await fetch(base + "/api/projects/" + encodeURIComponent(projectId) + "/comments", {
      headers: { authorization: "Bearer " + token }
    }).then((response) => response.json());
    results.reimport = {
      count: reimport.designs.length,
      sameSketchId: reimport.designs.some((item) => item.id === sketchDesign.id && item.name === "login"),
      boards: reimport.boards,
      comments: comments.comments ? comments.comments.length : 0
    };

    results.share = await evaluate(`(async () => {
      const pid = new URLSearchParams(location.hash.split('?')[1] || '').get('pid');
      try {
        const share = await window.YTCloud.shareProject(pid);
        return { url: share.url };
      } catch (error) {
        return { error: error.message };
      }
    })()`);
    const failures = [];
    if (!results.cloud || !results.cloud.user) failures.push("signed-in workbench");
    if (!results.afterCreate || !results.afterCreate.projects.length) failures.push("create project");
    if (!results.afterUpload || results.afterUpload.boards < 2) failures.push("upload renders .fig and Sketch");
    if (!results.afterUpload || results.afterUpload.screens < 2 || !results.afterUpload.overview) failures.push("multi-board upload opens the canvas overview");
    if (!results.afterUpload || !results.afterUpload.firstWrap ||
      results.afterUpload.firstWrap.w < 100 || results.afterUpload.firstWrap.h < 100 ||
      !(results.afterUpload.fitZoom < 0.95)) failures.push("overview boards keep their real size and zoom to fit");
    if (!results.folder || !switched || !/Page 3/.test(results.folder.label) ||
      results.folder.boards < 2 || results.folder.screens < 2 || !(results.folder.fitZoom < 0.95)) {
      failures.push("page folder switch refits the canvas");
    }
    if (!results.annotation || !results.annotation.visible) failures.push("double-click opens annotation mode");
    if (!results.afterUpload || results.afterUpload.designs.length < 2) failures.push("both designs synced to the server");
    if (!results.afterUpload || results.afterUpload.files.length < 2) failures.push("upload stored both files");
    if (!results.reimport || results.reimport.count !== 2 || !results.reimport.sameSketchId ||
      results.reimport.boards < 2 || results.reimport.comments < 1) failures.push("re-upload keeps the same design");
    if (!results.share || !results.share.url) failures.push("share link");
    results.failures = failures;
  } catch (error) {
    errors.push(error && error.stack || String(error));
  } finally {
    if (browser) browser.kill();
    server.kill();
  }

  const { DatabaseSync } = require("node:sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    results.db = db.prepare("SELECT (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM projects) projects, (SELECT COUNT(*) FROM files) files, (SELECT COUNT(*) FROM sessions) sessions").get();
    results.filesOnDisk = fs.existsSync(storageDir) ? fs.readdirSync(storageDir, { recursive: true }).length : 0;
    db.close();
  } catch (error) {
    results.db = { error: error.message };
  }
  results.errors = errors;
  console.log(JSON.stringify(results, null, 2));
  if (errors.length || (results.failures && results.failures.length)) process.exitCode = 1;
  setTimeout(() => {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    process.exit(process.exitCode || 0);
  }, 400);
})();
