/* Re-uploading the same file name matches only inside the current project. Two
   projects with the same login.sketch keep separate design ids; re-uploading in
   project A updates A and leaves B alone. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-reupload-cross-"));
const port = 12420 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const fixture = path.join(__dirname, "fixtures", "login.sketch");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "cross.sqlite"),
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

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => {
  let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
}).on("error", rej));

(async () => {
  const results = {};
  let browser = null;
  let ws = null;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "cross@example.com", password: "cross upload password", name: "跨项目重传"
    });
    const token = owner.json.token;
    const createdA = await request("POST", "/api/projects", token, { id: "cross-a", name: "跨项目甲" });
    const teamId = createdA.json.project.teamId;
    await request("POST", "/api/projects", token, { id: "cross-b", name: "跨项目乙" });

    browser = spawn(require("./browser").executable, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-cross-" + Date.now())}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    let page;
    for (let i = 0; i < 120 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve, reject) => {
      const i = ++id;
      const timer = setTimeout(() => { pending.delete(i); reject(new Error("CDP timeout: " + method)); }, 20000);
      pending.set(i, (message) => { clearTimeout(timer); resolve(message); });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const waitFor = async (expression, timeout = 20000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out: " + expression);
    };
    const setFile = async () => {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [fixture] });
      await sleep(400);
    };
    const openProject = async (pid) => {
      await send("Page.navigate", { url: base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=" + encodeURIComponent(pid) });
      /* the navigation is answered before the page has finished loading */
      await waitFor(`document.getElementById('projectPage') && !document.getElementById('projectPage').hidden`, 20000);
    };
    const uploadFirst = async () => {
      await waitFor(`!document.getElementById('pjEmptyUpload').hidden`, 15000);
      await ev(`document.getElementById('pjEmptyUpload').click()`);
      await waitFor(`!document.getElementById('pjUploadDialog').hidden`, 10000);
      await setFile();
      await ev(`document.getElementById('pjUploadStart').click()`);
      await waitFor(`document.getElementById('pjUploadDialog').hidden`, 30000);
      await waitFor(`document.querySelectorAll('.pj-board-item').length >= 1`, 20000);
    };
    const reupload = async () => {
      await ev(`document.querySelector('[data-tool="image"]').click()`);
      await waitFor(`!document.getElementById('pjUploadDialog').hidden`, 10000);
      await setFile();
      await ev(`document.getElementById('pjUploadStart').click()`);
      await waitFor(`document.getElementById('pjUploadDialog').hidden`, 30000);
      await sleep(800);
    };
    const designs = async (pid) => (await request("GET", "/api/projects/" + pid + "/designs", token)).json.designs;

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1200);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)});
      localStorage.setItem('yt_cloud_account', 'cross@example.com'); localStorage.setItem('yt_account', 'cross@example.com'); true`);
    await send("Page.reload");
    await sleep(1200);
    await waitFor(`Boolean(window.YTCloud && window.YTCloud.status().online && window.YTCloud.status().user)`, 20000);

    await openProject("cross-a");
    await uploadFirst();
    const aFirst = (await designs("cross-a"))[0];
    await openProject("cross-b");
    await uploadFirst();
    const bFirst = (await designs("cross-b"))[0];
    results.first = { a: aFirst.id, b: bFirst.id, different: aFirst.id !== bFirst.id };

    await request("POST", "/api/projects/cross-a/comments", token, {
      body: "甲项目评论", designId: aFirst.id, boardIndex: 0, x: 10, y: 10
    });

    await openProject("cross-a");
    await waitFor(`document.querySelectorAll('.pj-board-item').length >= 1`, 20000);
    await reupload();
    const aAfter = await designs("cross-a");
    const bAfter = await designs("cross-b");
    const commentsA = await request("GET", "/api/projects/cross-a/comments", token);
    const commentsB = await request("GET", "/api/projects/cross-b/comments", token);
    const resources = await request("GET", "/api/resources", token);
    const accountSources = resources.json.tokens.colors
      .filter((color) => (color.sources || []).some((source) => source.projectId === "cross-a" || source.projectId === "cross-b"))
      .map((color) => color.sources.filter((source) => source.projectId === "cross-a" || source.projectId === "cross-b")
        .map((source) => source.projectId + ":" + source.designId));
    const flatSources = Array.from(new Set([].concat.apply([], accountSources))).sort();

    results.after = {
      aDesigns: aAfter.map((design) => design.id),
      aSameId: aAfter.length === 1 && aAfter[0].id === aFirst.id,
      bDesigns: bAfter.map((design) => design.id),
      bSameId: bAfter.length === 1 && bAfter[0].id === bFirst.id,
      aComments: commentsA.json.comments.length,
      bComments: commentsB.json.comments.length,
      sources: flatSources
    };

    results.checks = {
      separateFirstUpload: results.first.different === true,
      reuploadKeepsProjectA: results.after.aSameId === true && results.after.aComments === 1,
      projectBUntouched: results.after.bSameId === true && results.after.bComments === 0,
      resourcesKeepProjectsApart: results.after.sources.indexOf("cross-a:" + aFirst.id) > -1 &&
        results.after.sources.indexOf("cross-b:" + bFirst.id) > -1 &&
        results.after.sources.indexOf("cross-a:" + bFirst.id) === -1 &&
        results.after.sources.indexOf("cross-b:" + aFirst.id) === -1
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    try { if (ws) ws.close(); } catch (error) { /* ignore */ }
    if (browser) browser.kill();
    server.kill();
  }
  console.log(JSON.stringify(results, null, 2));
  setTimeout(() => process.exit(results.ok ? 0 : 1), 200);
})();
