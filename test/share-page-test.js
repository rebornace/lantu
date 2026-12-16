/* Public share page: password gate, project summary, designs, files, comments
   and downloads. Runs the real server and a headless Chrome without signing in. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-share-page-"));
const port = 10420 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "share.sqlite"),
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

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const isBinary = Buffer.isBuffer(body);
    const payload = body === undefined ? null : isBinary ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = isBinary ? "application/octet-stream" : "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, buffer });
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
      account: "owner@example.com", password: "owner password", name: "云图所有者"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "share-proj", name: "官网分享稿", category: "web" });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
    const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");
    await request("POST", "/api/projects/share-proj/files", token, png, {
      "x-file-name": b64("首页.png"),
      "x-file-ext": "png",
      "x-file-kind": "image",
      "x-file-boards": "1",
      "x-file-meta": b64("{}")
    });

    const design = {
      id: "design-share",
      name: "官网首页",
      format: "sketch",
      parserVersion: 7,
      artboards: [{
        name: "首页", width: 375, height: 812, background: "#F5F7FA",
        layers: [
          { name: "顶栏", kind: "shape", x: 0, y: 0, w: 375, h: 88, depth: 1, fill: { hex: "#2878FF", alpha: 1 }, radius: 0 },
          { name: "标题", kind: "text", x: 24, y: 34, w: 220, h: 30, depth: 1, text: { content: "官网首页", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#FFFFFF", alpha: 1 }, align: "left", letterSpacing: 0 }, fill: { hex: "#FFFFFF", alpha: 1 } },
          { name: "卡片", kind: "shape", x: 24, y: 120, w: 327, h: 180, depth: 1, fill: { hex: "#FFFFFF", alpha: 1 }, radius: 14, border: { width: 1, color: { hex: "#E4E7EC", alpha: 1 }, style: "solid" } },
          { name: "卡片标题", kind: "text", x: 44, y: 144, w: 260, h: 24, depth: 2, text: { content: "本周设计更新", size: 16, weight: "500", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 }, align: "left", letterSpacing: 0 }, fill: { hex: "#1F2126", alpha: 1 } }
        ]
      }]
    };
    await request("PUT", "/api/projects/share-proj/designs/design-share", token, design);
    await request("POST", "/api/projects/share-proj/comments", token, { body: "首页的按钮再大一点", x: 68, y: 52 });

    const share = await request("POST", "/api/projects/share-proj/share", token, {
      expiresInDays: 7, password: "pass123", allowDownload: true
    });
    const tokenValue = share.json.token;
    results.webPath = share.json.webPath;

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-share-page-" + Date.now())}`,
      base + "/#/share/" + tokenValue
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
    const waitFor = async (expression, timeout = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(160);
      }
      throw new Error("timed out waiting for: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.navigate", { url: base + "/#/share/" + tokenValue });
    await sleep(1500);
    await waitFor(`!document.getElementById('sharePage').hidden`);
    await waitFor(`!document.getElementById('shpGate').hidden`);
    results.gate = await ev(`({
      title: document.getElementById('shpGate').querySelector('h1').textContent,
      loadingHidden: document.getElementById('shpLoading').hidden
    })`);

    /* wrong password */
    await ev(`(() => {
      document.getElementById('shpPassword').value = 'wrong';
      document.getElementById('shpUnlock').click();
    })()`);
    await waitFor(`!document.getElementById('shpGateError').hidden`);
    results.wrong = await ev(`document.getElementById('shpGateError').textContent`);

    /* right password */
    await ev(`(() => {
      document.getElementById('shpPassword').value = 'pass123';
      document.getElementById('shpUnlock').click();
    })()`);
    await waitFor(`!document.getElementById('shpContent').hidden`);
    results.content = await ev(`({
      title: document.getElementById('shpTitle').textContent,
      meta: document.getElementById('shpMeta').textContent,
      designs: document.querySelectorAll('#shpDesigns .shp-design').length,
      designText: document.getElementById('shpDesigns').textContent,
      files: document.querySelectorAll('#shpFiles .shp-file').length,
      fileText: document.getElementById('shpFiles').textContent,
      comments: document.querySelectorAll('#shpComments .shp-comment').length,
      commentText: document.getElementById('shpComments').textContent,
      foot: document.getElementById('shpFoot').textContent,
      downloadHref: (document.querySelector('#shpFiles .shp-download') || {}).getAttribute ? document.querySelector('#shpFiles .shp-download').getAttribute('href') : ''
    })`);

    /* the download link carries the password and serves the original bytes */
    /* downloads do not add another visit */
    results.download = await ev(`(async () => {
      const href = document.querySelector('#shpFiles .shp-download').getAttribute('href');
      const res = await fetch(href);
      const buffer = await res.arrayBuffer();
      return { status: res.status, bytes: buffer.byteLength };
    })()`);

    /* open the design canvas; the board is rendered with the real layer tree */
    await ev(`document.querySelector('[data-shp-design]').click()`);
    await waitFor(`!document.getElementById('shpViewer').hidden && Boolean(document.querySelector('#shpvFrame .pj-screen'))`);
    results.viewer = await ev(`({
      visible: !document.getElementById('shpViewer').hidden,
      title: document.getElementById('shpvTitle').textContent,
      meta: document.getElementById('shpvMeta').textContent,
      boards: document.querySelectorAll('#shpvList .shpv-item').length,
      zoom: document.getElementById('shpvZoom').textContent,
      screenW: document.querySelector('#shpvFrame .pj-screen').getBoundingClientRect().width,
      frameW: document.getElementById('shpvFrame').getBoundingClientRect().width,
      pins: document.querySelectorAll('#shpvFrame .shpv-pin').length,
      layers: document.querySelectorAll('#shpvFrame [data-di-index]').length
    })`);

    /* click a text layer: outline, four measurements and the text specs */
    await ev(`document.querySelector('#shpvFrame [data-di-index="1"]').click()`);
    await waitFor(`!document.getElementById('shpvInspector').hidden`);
    results.annotationText = await ev(`({
      name: document.getElementById('shpviName').textContent,
      kind: document.getElementById('shpviKind').textContent,
      body: document.getElementById('shpviBody').textContent.replace(/\\s+/g, ' ').trim(),
      measures: document.querySelectorAll('#shpvSelection .shpv-measure').length,
      width: document.getElementById('shpvSelection').getBoundingClientRect().width,
      copyValues: Array.from(document.querySelectorAll('#shpvInspector [data-shp-copy]')).map((b) => b.getAttribute('data-shp-copy'))
    })`);
    results.clipboardPatched = await ev(`(() => {
      window.__copied = '';
      if (!navigator.clipboard || !navigator.clipboard.writeText) return false;
      try {
        navigator.clipboard.writeText = function (text) { window.__copied = text; return Promise.resolve(); };
        return true;
      } catch (error) { return false; }
    })()`);
    await ev(`(() => {
      const button = Array.from(document.querySelectorAll('#shpvInspector [data-shp-copy]')).find((b) => b.getAttribute('data-shp-copy') === '#FFFFFF');
      if (button) button.click();
    })()`);
    await sleep(300);
    results.copy = await ev(`({
      copied: window.__copied || '',
      toast: !document.getElementById('shpvToast').hidden,
      toastText: document.getElementById('shpvToast').textContent
    })`);
    const beforeZoom = results.annotationText.width;
    await ev(`document.getElementById('shpvZoomIn').click()`);
    await sleep(250);
    results.zoomSelection = await ev(`document.getElementById('shpvSelection').getBoundingClientRect().width`);
    await ev(`document.getElementById('shpvFit').click()`);
    await sleep(250);

    /* select the card, hover the title inside it: four gaps to the card edges */
    await ev(`(() => {
      document.querySelector('#shpvFrame [data-di-index="2"]').click();
      document.querySelector('#shpvFrame [data-di-index="3"]').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    })()`);
    await sleep(300);
    results.gaps = await ev(`({
      labels: Array.from(document.querySelectorAll('#shpvFrame .shpv-gap')).map((n) => n.textContent).sort(),
      lines: document.querySelectorAll('#shpvFrame .shpv-gap-line').length,
      hover: document.querySelectorAll('#shpvFrame .shpv-hover').length
    })`);

    /* click a shape: fill colour and radius are shown */
    await ev(`document.querySelector('#shpvFrame [data-di-index="0"]').click()`);
    await waitFor(`document.getElementById('shpviName').textContent === '顶栏'`);
    results.annotationShape = await ev(`({
      name: document.getElementById('shpviName').textContent,
      kind: document.getElementById('shpviKind').textContent,
      body: document.getElementById('shpviBody').textContent.replace(/\\s+/g, ' ').trim()
    })`);
    await ev(`document.getElementById('shpviClose').click()`);
    results.annotationClosed = await ev(`document.getElementById('shpvInspector').hidden`);

    await ev(`document.getElementById('shpvClose').click()`);
    results.viewerClosed = await ev(`document.getElementById('shpViewer').hidden`);

    const designOpen = await request("GET", "/api/share/" + tokenValue + "/designs/design-share");
    const designLocked = await request("GET", "/api/share/" + tokenValue + "/designs/design-share", "", undefined, { "x-share-password": "pass123" });
    const ownerShare = await request("GET", "/api/projects/share-proj/share", token);
    results.designApi = {
      locked: designOpen.status,
      open: designLocked.status,
      artboards: designLocked.json && designLocked.json.design && designLocked.json.design.artboards.length,
      visits: ownerShare.json.share.visits
    };

    /* narrow screen */
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    results.mobile = await ev(`({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      designs: document.querySelectorAll('#shpDesigns .shp-design').length,
      download: Boolean(document.querySelector('#shpFiles .shp-download'))
    })`);
    await ev(`document.querySelector('[data-shp-design]').click()`);
    await waitFor(`!document.getElementById('shpViewer').hidden && Boolean(document.querySelector('#shpvFrame .pj-screen'))`, 10000);
    await sleep(500);
    results.mobileViewer = await ev(`({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      title: document.getElementById('shpvTitle').textContent,
      boards: document.querySelectorAll('#shpvList .shpv-item').length,
      zoom: document.getElementById('shpvZoom').textContent,
      screenW: document.querySelector('#shpvFrame .pj-screen').getBoundingClientRect().width
    })`);
    await ev(`document.getElementById('shpvClose').click()`);
    await sleep(250);
    await send("Emulation.clearDeviceMetricsOverride");

    /* bad token */
    await ev(`location.hash = '#/share/nope'`);
    await waitFor(`!document.getElementById('shpError').hidden`);
    results.badToken = await ev(`({
      title: document.getElementById('shpErrorTitle').textContent,
      text: document.getElementById('shpErrorText').textContent
    })`);

    /* Trashing the project hides a password-protected link uniformly: no
       "password required" hint for a project that is already gone. */
    await request("DELETE", "/api/projects/share-proj", token);
    const trashedShare = await request("GET", "/api/share/" + tokenValue);
    const trashedSharePass = await request("GET", "/api/share/" + tokenValue, "", undefined, { "x-share-password": "pass123" });
    results.trashedShare = { plain: trashedShare.status, withPassword: trashedSharePass.status };

    results.checks = {
      usesWebPath: results.webPath === "/#/share/" + tokenValue,
      passwordGate: results.gate.title === "这个分享需要密码" && results.gate.loadingHidden === true,
      wrongPasswordRejected: results.wrong.indexOf("密码不正确") > -1,
      projectRendered: results.content.title === "官网分享稿" &&
        results.content.meta.indexOf("1 个文件") > -1 &&
        results.content.meta.indexOf("1 份设计稿") > -1,
      designsListed: results.content.designs === 1 &&
        results.content.designText.indexOf("官网首页") > -1 &&
        results.content.designText.indexOf("1 张画板") > -1 &&
        results.content.designText.indexOf("4 个图层") > -1,
      filesListed: results.content.files === 1 && results.content.fileText.indexOf("首页.png") > -1,
      commentsListed: results.content.comments === 1 && results.content.commentText.indexOf("首页的按钮再大一点") > -1,
      designCanvasRenders: results.viewer.visible === true &&
        results.viewer.title === "官网首页" &&
        results.viewer.boards === 1 &&
        results.viewer.meta.indexOf("1 张画板") > -1 &&
        results.viewer.layers > 0 &&
        results.viewer.frameW > 0 &&
        results.viewer.pins === 1 &&
        results.viewerClosed === true,
      annotationsWork: results.annotationText.name === "标题" &&
        results.annotationText.kind === "文本" &&
        results.annotationText.body.indexOf("官网首页") > -1 &&
        results.annotationText.body.indexOf("22px") > -1 &&
        results.annotationText.body.indexOf("PingFang SC") > -1 &&
        results.annotationText.measures === 4 &&
        results.annotationText.width > 0 &&
        results.annotationText.copyValues.indexOf("#FFFFFF") > -1 &&
        results.annotationText.copyValues.indexOf("22px") > -1 &&
        (results.clipboardPatched === false || results.copy.copied === "#FFFFFF") &&
        results.copy.toast === true &&
        results.gaps.lines === 4 &&
        results.gaps.hover === 1 &&
        results.gaps.labels.join(",") === "132,20,24,47" &&
        results.zoomSelection > results.annotationText.width &&
        results.annotationShape.name === "顶栏" &&
        results.annotationShape.kind === "形状" &&
        results.annotationShape.body.indexOf("#2878FF") > -1 &&
        results.annotationClosed === true,
      designApiProtected: results.designApi.locked === 401 && results.designApi.open === 200 &&
        results.designApi.artboards === 1 && results.designApi.visits === 1,
      downloadWorks: results.download.status === 200 && results.download.bytes === png.length,
      footerShowsShare: results.content.foot.indexOf("访问 1 次") > -1,
      mobileNoSideScroll: results.mobile.scrollW <= results.mobile.clientW,
      mobileShareUsable: results.mobile.designs === 1 && results.mobile.download === true,
      mobileViewerNoSideScroll: results.mobileViewer.scrollW <= results.mobileViewer.clientW &&
        results.mobileViewer.title === "官网首页" &&
        results.mobileViewer.boards === 1 &&
        results.mobileViewer.screenW > 0,
      trashedShareHidden: results.trashedShare.plain === 404 && results.trashedShare.withPassword === 404,
      badTokenExplained: results.badToken.title === "分享链接不存在" && results.badToken.text.length > 0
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
