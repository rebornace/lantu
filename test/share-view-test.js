/* Share link view options: historical versions are opt-in, a version loads
   read-only without comments, and the watermark is drawn over the board.
   Runs the real server and a headless Chrome without signing in. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-share-view-"));
const port = 10620 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "share-view.sqlite"),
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
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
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
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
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

function designWith(title) {
  return {
    id: "design-view",
    name: "版本分享稿",
    format: "internal",
    parserVersion: 6,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#FFFFFF",
      layers: [
        { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1,
          text: { content: title, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 }, align: "left", letterSpacing: 0 },
          fill: { hex: "#1F2126", alpha: 1 } }
      ]
    }]
  };
}

let browser = null;

(async () => {
  const results = {};
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "分享所有人"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "share-view", name: "官网分享稿", category: "web" });
    await request("PUT", "/api/projects/share-view/designs/design-view", token, designWith("旧版本标题"));
    await sleep(250);
    await request("PUT", "/api/projects/share-view/designs/design-view", token, designWith("当前版本标题"));
    await request("POST", "/api/projects/share-view/comments", token, { body: "看这里", x: 10, y: 20 });

    const created = await request("POST", "/api/projects/share-view/share", token, { expiresInDays: 0 });
    const shareToken = created.json.token;
    results.defaults = {
      allowVersions: created.json.allowVersions,
      watermark: created.json.watermark
    };

    const before = await request("GET", "/api/share/" + shareToken);
    results.publicDefaults = {
      allowVersions: before.json.share.allowVersions,
      watermark: before.json.share.watermark
    };
    const blocked = await request("GET", "/api/share/" + shareToken + "/designs/design-view/versions");
    results.blocked = { status: blocked.status, code: blocked.json && blocked.json.error && blocked.json.error.code };

    const changed = await request("POST", "/api/projects/share-view/share", token, {
      allowVersions: true, watermark: true
    });
    results.changed = { allowVersions: changed.json.allowVersions, watermark: changed.json.watermark };
    const settings = await request("GET", "/api/projects/share-view/share", token);
    results.settings = { allowVersions: settings.json.share.allowVersions, watermark: settings.json.share.watermark };

    const after = await request("GET", "/api/share/" + shareToken);
    results.publicAfter = {
      allowVersions: after.json.share.allowVersions,
      watermark: after.json.share.watermark
    };

    const versions = await request("GET", "/api/share/" + shareToken + "/designs/design-view/versions");
    results.versions = {
      status: versions.status,
      count: versions.json && versions.json.versions && versions.json.versions.length,
      firstNo: versions.json && versions.json.versions && versions.json.versions[0] && versions.json.versions[0].versionNo
    };

    const oldVersion = await request("GET", "/api/share/" + shareToken + "/designs/design-view/versions/1");
    results.oldVersion = {
      status: oldVersion.status,
      title: oldVersion.json && oldVersion.json.design && oldVersion.json.design.artboards[0].layers[0].text.content,
      versionNo: oldVersion.json && oldVersion.json.version && oldVersion.json.version.versionNo
    };
    const missing = await request("GET", "/api/share/" + shareToken + "/designs/design-view/versions/99");
    results.missing = { status: missing.status };
    const current = await request("GET", "/api/share/" + shareToken + "/designs/design-view");
    results.currentTitle = current.json && current.json.design.artboards[0].layers[0].text.content;

    /* browser: version picker, old board and watermark */
    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-share-view-" + Date.now())}`,
      base + "/#/share/" + shareToken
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
    /* the page may still be loading: an element that is not there yet is
       "not ready", not a failure of the wait itself */
    await waitFor(`Boolean(document.getElementById('sharePage') && !document.getElementById('sharePage').hidden &&
      document.getElementById('shpContent') && !document.getElementById('shpContent').hidden)`);
    results.foot = await ev(`document.getElementById('shpFoot').textContent`);

    await ev(`document.querySelector('[data-shp-design]').click()`);
    /* the viewer opens in a frame of its own, so its board is not there on the first look */
    const screen = `(() => { const frame = document.getElementById('shpvFrame'); const node = frame && frame.querySelector('.pj-screen'); return node ? node.textContent : ''; })()`;
    await waitFor(`Boolean(document.getElementById('shpViewer') && !document.getElementById('shpViewer').hidden && Boolean(document.querySelector('#shpvFrame .pj-screen')))`);
    await waitFor(`Boolean(document.getElementById('shpvVersion') && !document.getElementById('shpvVersion').hidden)`);
    results.viewerCurrent = await ev(`({
      title: document.querySelector('#shpvFrame .pj-screen').textContent,
      pins: document.querySelectorAll('#shpvFrame .shpv-pin').length,
      mark: Boolean(document.querySelector('#shpvFrame .shpv-mark')),
      markBg: (document.querySelector('#shpvFrame .shpv-mark') || {}).style ? document.querySelector('#shpvFrame .shpv-mark').style.backgroundImage.indexOf('data:image/svg+xml') > -1 : false,
      options: Array.from(document.getElementById('shpvVersion').options).map((o) => o.textContent),
      badgeHidden: document.getElementById('shpvVersionBadge').hidden
    })`);

    await ev(`(() => {
      const select = document.getElementById('shpvVersion');
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`${screen}.indexOf('旧版本标题') > -1`);
    results.viewerOld = await ev(`({
      title: document.querySelector('#shpvFrame .pj-screen').textContent,
      pins: document.querySelectorAll('#shpvFrame .shpv-pin').length,
      badge: document.getElementById('shpvVersionBadge').textContent,
      badgeHidden: document.getElementById('shpvVersionBadge').hidden,
      selected: document.getElementById('shpvVersion').value,
      mark: Boolean(document.querySelector('#shpvFrame .shpv-mark'))
    })`);

    await ev(`(() => {
      const select = document.getElementById('shpvVersion');
      select.value = '0';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`${screen}.indexOf('当前版本标题') > -1`);
    results.viewerBack = await ev(`({
      title: document.querySelector('#shpvFrame .pj-screen').textContent,
      pins: document.querySelectorAll('#shpvFrame .shpv-pin').length,
      badgeHidden: document.getElementById('shpvVersionBadge').hidden
    })`);

    const checks = [
      [results.defaults.allowVersions === false && results.defaults.watermark === false, "defaults off"],
      [results.publicDefaults.allowVersions === false && results.publicDefaults.watermark === false, "public defaults off"],
      [results.blocked.status === 403 && results.blocked.code === "versions_disabled", "versions blocked by default"],
      [results.changed.allowVersions === true && results.changed.watermark === true, "options saved"],
      [results.settings.allowVersions === true && results.settings.watermark === true, "settings read back"],
      [results.publicAfter.allowVersions === true && results.publicAfter.watermark === true, "public options"],
      [results.versions.status === 200 && results.versions.count === 1 && results.versions.firstNo === 1, "version list"],
      [results.oldVersion.status === 200 && results.oldVersion.title === "旧版本标题" && results.oldVersion.versionNo === 1, "version payload"],
      [results.missing.status === 404, "missing version"],
      [results.currentTitle === "当前版本标题", "current design"],
      [results.foot.indexOf("可查看历史版本") > -1, "foot mentions versions"],
      [results.viewerCurrent.title.indexOf("当前版本标题") > -1 && results.viewerCurrent.pins === 1, "viewer current with pin"],
      [results.viewerCurrent.mark && results.viewerCurrent.markBg, "watermark drawn"],
      [results.viewerCurrent.options.length === 2 && results.viewerCurrent.badgeHidden === true, "version picker"],
      [results.viewerOld.title.indexOf("旧版本标题") > -1 && results.viewerOld.pins === 0, "old version read-only"],
      [results.viewerOld.badge.indexOf("历史版本 1") > -1 && results.viewerOld.selected === "1", "history badge"],
      [results.viewerOld.mark === true, "watermark on history"],
      [results.viewerBack.title.indexOf("当前版本标题") > -1 && results.viewerBack.pins === 1 && results.viewerBack.badgeHidden === true, "back to current"]
    ];

    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), server: serverOutput.slice(-800) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
  }
})();
