/* Project page design QA dialog: open from the More menu and delivery board, render issues and filters, locate a
   board, export/copy reports, and close with Escape. Runs the real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-design-qa-ui-"));
const port = 16620 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "qa-ui.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    OPEN_REGISTRATION: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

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
      res.on("data", (chunk) => chunks.push(chunk));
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

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function textLayer(name, content, color, size, weight, lineHeight, x, y, w, h) {
  return {
    name, kind: "text", x, y, w, h,
    text: { content, size, weight, family: "PingFang SC", lineHeight, color: { hex: color, alpha: 1 } }
  };
}

function qaDesign() {
  return {
    id: "qa-ui-design", name: "QA UI 设计稿", format: "internal", parserVersion: 6,
    artboards: [
      {
        name: "首页", width: 320, height: 220, background: "#FFFFFF",
        layers: [
          textLayer("标题", "标题", "#222222", 16, "600", 24, 16, 16, 200, 28),
          textLayer("低对比文字", "低对比文字", "#CCCCCC", 14, "400", 20, 16, 56, 180, 20),
          textLayer("长文案", "这是一段很长的说明文字用来触发溢出提醒", "#333333", 14, "400", 20, 16, 84, 70, 18),
          { name: "主按钮", kind: "shape", x: 16, y: 120, w: 120, h: 44, fill: { hex: "#2878FF", alpha: 1 }, radius: 8 },
          { name: "关闭按钮", kind: "shape", x: 160, y: 120, w: 20, h: 20, fill: { hex: "#FF0000", alpha: 1 }, radius: 8 },
          { name: "图标", kind: "shape", x: 200, y: 120, w: 32, h: 32, fill: { hex: "#FF0000", alpha: 1 }, radius: 7 },
          { name: "次要色", kind: "shape", x: 16, y: 180, w: 80, h: 24, fill: { hex: "#2879FE", alpha: 1 }, radius: 8 },
          textLayer("说明", "说明文字", "#333333", 15, "400", 22, 120, 180, 150, 24)
        ]
      },
      {
        name: "详情", width: 200, height: 120, background: "#FFFFFF",
        layers: [
          { name: "返回", kind: "shape", x: 8, y: 8, w: 40, h: 40, fill: { hex: "#000000", alpha: 1 }, radius: 8 },
          textLayer("大标题", "大标题", "#888888", 24, "700", 32, 56, 8, 120, 32)
        ]
      }
    ]
  };
}

let browser = null;

(async () => {
  const checks = [];
  const results = {};
  const errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "qa-ui@example.com", password: "qa ui password", name: "QA UI 测试"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "qa-ui-proj", name: "QA UI 项目", teamId });
    await request("PUT", "/api/projects/qa-ui-proj/designs/qa-ui-design", token, qaDesign());

    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"
    ], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(150);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let nextId = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails || {};
        errors.push((details.exception && details.exception.description) || details.text || "exception");
      }
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const ev = async (expression) => {
      const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (reply.result.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails));
      return reply.result.result.value;
    };
    const waitFor = async (expression, timeout = 12000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try {
          if (await ev(expression)) return true;
        } catch (error) { /* retry */ }
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','qa-ui@example.com'); localStorage.setItem('yt_account','qa-ui@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=qa-ui-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-artboard').length === 2");

    await ev("document.getElementById('pjMoreBtn').click(); true");
    await waitFor("!document.getElementById('pjMoreMenu').hidden");
    await ev("document.querySelector('[data-pj-menu=\"qa\"]').click(); true");
    await waitFor("!document.getElementById('pjQaDialog').hidden");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 8");
    results.initial = await ev("({ title: document.getElementById('pjQaTitle').textContent, sub: document.getElementById('pjQaSub').textContent, summary: document.getElementById('pjQaSummary').textContent, foot: document.getElementById('pjQaFoot').textContent, body: document.getElementById('pjQaBody').textContent, options: Array.from(document.querySelectorAll('#pjQaBoard option')).map(function(o){return o.textContent;}), selected: document.getElementById('pjQaBoard').value, issues: document.querySelectorAll('#pjQaBody [data-qa-issue]').length })");
    check("design QA dialog opens from the project menu and renders the report", results.initial.title === "设计 QA" && results.initial.sub.includes("确定性规则") && results.initial.summary.includes("发现 2 处错误") && results.initial.summary.includes("对比度 1") && results.initial.foot.includes("WCAG AA") && results.initial.options.includes("整份设计稿") && results.initial.options.includes("首页") && results.initial.options.includes("详情") && results.initial.selected === "qa-ui-design::all" && results.initial.issues === 8);
    check("design QA dialog lists layer-level issues and suggestions", results.initial.body.includes("低对比文字") && results.initial.body.includes("对比度 1.61:1") && results.initial.body.includes("关闭按钮") && results.initial.body.includes("长文案") && results.initial.body.includes("次要色") && results.initial.body.includes("建议统一为 8px") && results.initial.body.includes("x=16, y=56, 180×20"));

    await ev("(() => { const s=document.getElementById('pjQaCategory'); s.value='contrast'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 1 && document.getElementById('pjQaBody').textContent.includes('低对比文字')");
    results.contrastFilter = await ev("({ issues: document.querySelectorAll('#pjQaBody [data-qa-issue]').length, body: document.getElementById('pjQaBody').textContent, summary: document.getElementById('pjQaSummary').textContent })");
    check("category filter refetches and narrows the issue list", results.contrastFilter.issues === 1 && !results.contrastFilter.body.includes("关闭按钮") && results.contrastFilter.summary.includes("发现 1 处错误"));

    await ev("(() => { const s=document.getElementById('pjQaSeverity'); s.value='warning'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.getElementById('pjQaBody').textContent.includes('没有发现当前筛选范围内')");
    results.emptyFilter = await ev("document.getElementById('pjQaBody').textContent");
    check("filters with no matches show an explicit empty state", results.emptyFilter.includes("没有发现当前筛选范围内"));

    await ev("(() => { const c=document.getElementById('pjQaCategory'); c.value=''; c.dispatchEvent(new Event('change',{bubbles:true})); const s=document.getElementById('pjQaSeverity'); s.value=''; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 8");
    await ev("(() => { const b=document.getElementById('pjQaBoard'); b.value='qa-ui-design::1'; b.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 1 && document.getElementById('pjQaBody').textContent.includes('返回')");
    results.boardFilter = await ev("({ issues: document.querySelectorAll('#pjQaBody [data-qa-issue]').length, body: document.getElementById('pjQaBody').textContent, summary: document.getElementById('pjQaSummary').textContent })");
    check("board selector scopes QA to one artboard", results.boardFilter.issues === 1 && results.boardFilter.body.includes("详情") && results.boardFilter.body.includes("返回") && !results.boardFilter.body.includes("低对比文字"));

    await ev("document.getElementById('pjQaBody').querySelector('[data-qa-board]').click(); true");
    await waitFor("document.getElementById('pjQaDialog').hidden === true");
    results.locate = await ev("({ hidden: document.getElementById('pjQaDialog').hidden })");
    check("clicking a board header closes QA and locates the board", results.locate.hidden === true);

    await ev("window.YTCloud.exportDesignQa = async function(pid, designId, format, options) { window.__qaExport = { pid: pid, designId: designId, format: format, options: options }; return new Blob(['# QA'], { type: 'text/markdown' }); }; true");
    await ev("document.getElementById('pjMoreBtn').click(); true");
    await waitFor("!document.getElementById('pjMoreMenu').hidden");
    await ev("document.querySelector('[data-pj-menu=\"qa\"]').click(); true");
    await waitFor("!document.getElementById('pjQaDialog').hidden");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 8");
    await ev("(() => { const f=document.getElementById('pjQaFormat'); f.value='csv'; document.getElementById('pjQaExport').click(); return true; })()");
    await waitFor("window.__qaExport && window.__qaExport.format === 'csv'");
    results.exportButton = await ev("({ call: window.__qaExport, toast: document.getElementById('pjToast').textContent })");
    check("export button downloads the chosen QA report format", results.exportButton.call.pid === "qa-ui-proj" && results.exportButton.call.designId === "qa-ui-design" && results.exportButton.call.format === "csv" && results.exportButton.toast.includes("QA 报告已导出"));

    await ev("window.__realDesignQa = window.YTCloud.designQa; window.YTCloud.designQa = async function(pid, designId, options) { window.__qaCopy = { pid: pid, designId: designId, options: options }; return { content: '# QA markdown' }; }; true");
    await ev("document.getElementById('pjQaCopy').click(); true");
    await waitFor("window.__qaCopy && window.__qaCopy.options && window.__qaCopy.options.format === 'markdown'");
    results.copyButton = await ev("({ call: window.__qaCopy, toast: document.getElementById('pjToast').textContent })");
    check("copy markdown button fetches the markdown report", results.copyButton.call.designId === "qa-ui-design" && results.copyButton.call.options.format === "markdown" && results.copyButton.call.options.category === "" && results.copyButton.call.options.severity === "");
    await ev("window.YTCloud.designQa = window.__realDesignQa; true");

    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await waitFor("document.getElementById('pjQaDialog').hidden === true");
    check("Escape closes the design QA dialog", await ev("document.getElementById('pjQaDialog').hidden === true"));

    await ev("document.getElementById('pjDeliveryBtn').click(); true");
    await waitFor("!document.getElementById('pjDeliveryBoard').hidden && document.querySelector('[data-board-qa=\"qa-ui-design\"]')");
    await ev("document.querySelector('[data-board-qa=\"qa-ui-design\"]').click(); true");
    await waitFor("!document.getElementById('pjQaDialog').hidden && document.getElementById('pjQaBoard').value === 'qa-ui-design::all'");
    await waitFor("document.querySelectorAll('#pjQaBody [data-qa-issue]').length === 8");
    results.boardEntry = await ev("({ dialog: !document.getElementById('pjQaDialog').hidden, deliveryHidden: document.getElementById('pjDeliveryBoard').hidden, selected: document.getElementById('pjQaBoard').value })");
    check("delivery board card opens QA for that design", results.boardEntry.dialog && results.boardEntry.deliveryHidden && results.boardEntry.selected === "qa-ui-design::all");
    await ev("document.getElementById('pjQaClose').click(); true");
    await waitFor("document.getElementById('pjQaDialog').hidden === true");
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "design-qa-ui.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1200);
      server.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
