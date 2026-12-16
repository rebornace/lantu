/* Team resources: aggregate real tokens from every accessible project and
   browse/copy them from the workbench. Real server + headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-res-"));
const port = 11940 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "res.sqlite"),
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

function design(id, name) {
  return {
    id,
    name,
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#F5F7FB",
      layers: [
        {
          name: "标题",
          kind: "text",
          x: 24,
          y: 40,
          w: 220,
          h: 30,
          text: {
            content: name + " 标题",
            family: "PingFang SC",
            size: 24,
            weight: "600",
            lineHeight: 32,
            letterSpacing: 0,
            color: { hex: "#1F2126", alpha: 1 }
          }
        },
        {
          name: "按钮",
          kind: "shape",
          x: 24,
          y: 100,
          w: 160,
          h: 44,
          radius: 8,
          fill: { hex: "#2878FF", alpha: 1 },
          shadow: "0 4px 12px rgba(40, 120, 255, 0.3)"
        }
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
      account: "owner@example.com", password: "owner password", name: "资源测试"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "res-a", name: "资源项目甲", category: "mobile" });
    await request("POST", "/api/projects", token, { id: "res-b", name: "资源项目乙", category: "mobile" });
    await request("PUT", "/api/projects/res-a/designs/res-a-design", token, design("res-a-design", "登录页"));
    await request("PUT", "/api/projects/res-b/designs/res-b-design", token, design("res-b-design", "登录弹窗"));

    const unauthorized = await request("GET", "/api/resources", "");
    const resources = await request("GET", "/api/resources", token);
    const cached = await request("GET", "/api/resources", token);
    const tokens = resources.json.tokens;
    const blue = tokens.colors.filter((color) => color.hex === "#2878FF")[0];
    const type = tokens.typography.filter((item) => item.size === 24)[0];
    const radius = tokens.radii.filter((item) => item.value === "8px")[0];
    const shadow = tokens.shadows[0];
    results.api = {
      status: resources.status,
      unauthorized: unauthorized.status,
      firstCached: resources.json.cached,
      secondCached: cached.json.cached,
      sameGeneratedAt: resources.json.generatedAt === cached.json.generatedAt,
      projects: resources.json.projects.map((project) => project.id),
      totals: tokens.totals,
      blue: blue && {
        count: blue.count,
        sources: blue.sources.map((source) => [source.projectId, source.designId, source.projectName])
      },
      typeSources: type && type.sources.length,
      radiusSources: radius && radius.sources.length,
      shadowSources: shadow && shadow.sources.length
    };

    /* Saving a real colour onto a design must show up on the next resources read. */
    const changed = design("res-a-design", "登录页");
    changed.artboards[0].layers[1].fill.hex = "#00FF88";
    await request("PUT", "/api/projects/res-a/designs/res-a-design", token, changed);
    const afterSave = await request("GET", "/api/resources", token);
    const afterSaveAgain = await request("GET", "/api/resources", token);
    const green = afterSave.json.tokens.colors.filter((color) => color.hex === "#00FF88")[0];
    results.update = {
      found: Boolean(green),
      source: green ? green.sources.some((source) => source.projectId === "res-a" && source.designId === "res-a-design") : false,
      invalidated: afterSave.json.cached === false && afterSaveAgain.json.cached === true
    };

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-res-" + Date.now())}`,
      base + "/#/item"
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
    const waitFor = async (expression, timeout = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out waiting for: " + expression);
    };
    const typeSearch = (value) => ev(`(() => {
      const input = document.getElementById('wbResSearch');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_account', 'owner@example.com'); localStorage.setItem('yt_cloud_account', 'owner@example.com'); true`);
    await send("Page.reload");
    await waitFor(`Boolean(window.YTCloud && window.YTCloud.status().online && window.YTCloud.status().user)`);
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 2`);

    await ev(`document.querySelector('[data-resource]').click()`);
    await waitFor(`!document.getElementById('wbResourceModal').hidden && document.querySelectorAll('#wbResBody .wb-res-item').length > 0`);
    results.modal = await ev(`({
      sub: document.getElementById('wbResSub').textContent,
      summary: document.getElementById('wbResSummary').textContent,
      colors: document.querySelectorAll('#wbResBody .pj-res-color').length,
      types: document.querySelectorAll('#wbResBody .pj-res-type').length,
      chips: document.querySelectorAll('#wbResBody .wb-res-chip').length,
      sources: document.querySelectorAll('#wbResBody .wb-res-sources button').length,
      projectOptions: document.querySelectorAll('#wbResProject option').length
    })`);

    await ev(`(() => {
      const select = document.getElementById('wbResProject');
      select.value = 'res-a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await waitFor(`document.querySelectorAll('#wbResBody .wb-res-sources button').length > 0`);
    results.projectFilter = await ev(`({
      items: document.querySelectorAll('#wbResBody .wb-res-item').length,
      sources: Array.from(document.querySelectorAll('#wbResBody .wb-res-sources button')).map((el) => el.textContent)
    })`);
    await ev(`(() => {
      const select = document.getElementById('wbResProject');
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await waitFor(`document.querySelectorAll('#wbResBody .wb-res-sources button').length > 0`);

    await typeSearch("资源项目乙");
    await waitFor(`document.querySelectorAll('#wbResBody .wb-res-item').length > 0`);
    results.filtered = await ev(`({
      items: document.querySelectorAll('#wbResBody .wb-res-item').length,
      sources: Array.from(document.querySelectorAll('#wbResBody .wb-res-sources button')).map((el) => el.textContent)
    })`);
    await typeSearch("");
    await waitFor(`document.querySelectorAll('#wbResBody .wb-res-item').length > 0`);

    await ev(`(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: function (text) { window.__resCopied = String(text); return Promise.resolve(); } }
      });
      document.getElementById('wbResCopyCss').click();
      return true;
    })()`);
    await waitFor(`Boolean(window.__resCopied)`);
    results.css = {
      copied: await ev(`window.__resCopied.indexOf(':root {') === 0 && window.__resCopied.indexOf('--color-') > -1`),
      toast: await ev(`document.getElementById('wbToast').textContent`)
    };

    await ev(`(() => {
      window.__resDownloads = [];
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        window.__resDownloads.push({ blob: blob, name: '' });
        return realCreate.call(URL, blob);
      };
      HTMLAnchorElement.prototype.click = function () {
        const last = window.__resDownloads[window.__resDownloads.length - 1];
        if (last) last.name = this.download || '';
      };
      document.getElementById('wbResExportJson').click();
      return true;
    })()`);
    await waitFor(`(window.__resDownloads || []).length === 1`);
    results.json = await ev(`(async () => {
      const row = window.__resDownloads[0];
      const parsed = JSON.parse(await row.blob.text());
      return { name: row.name, colors: parsed.colors.length, blue: parsed.colors.some((c) => c.hex === '#2878FF') };
    })()`);
    await ev(`document.getElementById('wbResExportScss').click()`);
    await waitFor(`(window.__resDownloads || []).length === 2`);
    results.scss = await ev(`(async () => {
      const row = window.__resDownloads[1];
      const text = await row.blob.text();
      return { name: row.name, color: text.indexOf('$color-1:') > -1, radius: text.indexOf('$radius-1:') > -1 };
    })()`);

    await ev(`document.querySelector('#wbResBody .wb-res-sources button[data-res-pid="res-b"]').click()`);
    await waitFor(`location.hash.indexOf('pid=res-b') > -1 && location.hash.indexOf('design=res-b-design') > -1`);
    await waitFor(`!document.getElementById('projectPage').hidden`);
    results.jump = {
      hash: await ev(`location.hash`),
      modalHidden: await ev(`document.getElementById('wbResourceModal').hidden`)
    };

    const checks = [
      [results.api.status === 200 && results.api.unauthorized === 401, "resources API requires login"],
      [results.api.firstCached === false && results.api.secondCached === true && results.api.sameGeneratedAt === true, "unchanged resources reuse the aggregate cache"],
      [results.update.invalidated === true, "saving a design invalidates the resource cache"],
      [results.api.projects.length === 2 && results.api.totals.designs === 2 && results.api.totals.boards === 2, "totals across projects"],
      [results.api.blue && results.api.blue.count === 2 && results.api.blue.sources.length === 2, "colour count and two sources"],
      [results.api.blue && results.api.blue.sources.some((source) => source[0] === "res-a" && source[1] === "res-a-design") &&
        results.api.blue.sources.some((source) => source[0] === "res-b" && source[1] === "res-b-design"), "sources keep project and design ids"],
      [results.api.typeSources === 2 && results.api.radiusSources === 2 && results.api.shadowSources === 2, "fonts, radii and shadows keep sources"],
      [results.update.found === true && results.update.source === true, "saved colour is extracted"],
      [results.modal.sub.indexOf("2 份设计稿") > -1 && results.modal.colors >= 3 && results.modal.types >= 1 &&
        results.modal.chips >= 2 && results.modal.sources >= 4 && results.modal.projectOptions === 3, "modal shows real resources"],
      [results.projectFilter.items > 0 && results.projectFilter.sources.length > 0 &&
        results.projectFilter.sources.every((text) => text.indexOf("资源项目甲") > -1), "project select filters sources"],
      [results.filtered.items > 0 && results.filtered.sources.length > 0 &&
        results.filtered.sources.every((text) => text.indexOf("资源项目乙") > -1), "search filters by source project"],
      [results.css.copied && results.css.toast.indexOf("CSS 变量已复制") > -1, "copy CSS variables"],
      [results.json.name.indexOf(".json") > -1 && results.json.colors >= 3 && results.json.blue, "export JSON"],
      [results.scss.name.indexOf(".scss") > -1 && results.scss.color && results.scss.radius, "export SCSS"],
      [results.jump.hash.indexOf("pid=res-b") > -1 && results.jump.hash.indexOf("design=res-b-design") > -1 &&
        results.jump.modalHidden, "source opens the design"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
  }
})();
