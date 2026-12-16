/* Compare the in-app PNG export (SVG foreignObject + canvas) with the server
   Headless renderer (CDP screenshot) for the same board at 2x. Writes the two
   PNGs, a diff image and a side-by-side image under test/out/compare/. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const outDir = path.join(__dirname, "out", "compare");
const downloadDir = path.join(outDir, "downloads");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-compare-"));
const port = 9860 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const debugPort = port + 100;
const edgeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable"
];
const browserPath = edgeCandidates.find((file) => {
  if (!file) return false;
  try { return fs.statSync(file).isFile(); } catch (error) { return false; }
});

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(downloadDir, { recursive: true });

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: temp,
    DB_PATH: path.join(temp, "compare.sqlite"),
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

let browser = null;
let ws = null;
let profileDir = "";
let seq = 0;
const pending = new Map();

function request(pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const body = options.body === undefined ? null
      : Buffer.isBuffer(options.body) ? options.body : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (body) {
      headers["content-type"] = options.contentType || "application/json";
      headers["content-length"] = String(body.length);
    }
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: options.method || "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text, raw });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  for (let i = 0; i < 160; i += 1) {
    try {
      const health = await request("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

function waitForDebugger() {
  return new Promise(async (resolve, reject) => {
    for (let i = 0; i < 200; i += 1) {
      try {
        const response = await fetch("http://127.0.0.1:" + debugPort + "/json/list");
        if (response.ok) {
          const list = await response.json();
          const page = list.find((item) => item.type === "page");
          if (page && page.webSocketDebuggerUrl) {
            resolve(page.webSocketDebuggerUrl);
            return;
          }
        }
      } catch (error) { /* retry */ }
      await sleep(100);
    }
    reject(new Error("browser debugger did not start"));
  });
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    if (!ws) {
      reject(new Error("no websocket"));
      return;
    }
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("timeout " + method));
    }, 30000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.text || "evaluate failed");
  }
  return response.result ? response.result.value : null;
}

function waitForFile(pattern, timeout, before) {
  const started = Date.now();
  const seen = before || new Set();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let names = [];
      try { names = fs.readdirSync(downloadDir); } catch (error) { names = []; }
      const found = names.filter((name) => pattern.test(name) && !seen.has(name));
      if (found.length) {
        const file = path.join(downloadDir, found[0]);
        try {
          if (fs.statSync(file).size > 0) {
            resolve(file);
            return;
          }
        } catch (error) { /* still writing */ }
      }
      if (Date.now() - started > timeout) {
        reject(new Error("timeout " + pattern));
        return;
      }
      setTimeout(tick, 150);
    };
    tick();
  });
}

async function compare(appFile, serverFile) {
  const appImage = await sharp(appFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const serverImage = await sharp(serverFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = appImage.info.width;
  const height = appImage.info.height;
  const sameSize = width === serverImage.info.width && height === serverImage.info.height;
  const count = width * height;
  const diff = Buffer.alloc(count * 4);
  let sum = 0;
  let max = 0;
  let over8 = 0;
  let over16 = 0;
  let over32 = 0;
  if (sameSize) {
    for (let i = 0; i < count; i += 1) {
      const a = i * 4;
      const dr = Math.abs(appImage.data[a] - serverImage.data[a]);
      const dg = Math.abs(appImage.data[a + 1] - serverImage.data[a + 1]);
      const db = Math.abs(appImage.data[a + 2] - serverImage.data[a + 2]);
      const d = Math.max(dr, dg, db);
      sum += d;
      if (d > max) max = d;
      if (d > 8) over8 += 1;
      if (d > 16) over16 += 1;
      if (d > 32) over32 += 1;
      const value = Math.min(255, d * 4);
      diff[a] = value;
      diff[a + 1] = value;
      diff[a + 2] = value;
      diff[a + 3] = 255;
    }
  }
  if (sameSize) {
    await sharp(diff, { raw: { width, height, channels: 4 } }).png().toFile(path.join(outDir, "diff.png"));
    const gap = 20;
    await sharp({
      create: { width: width * 2 + gap, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
    }).composite([
      { input: appFile, left: 0, top: 0 },
      { input: serverFile, left: width + gap, top: 0 }
    ]).png().toFile(path.join(outDir, "side-by-side.png"));
  }
  return {
    width,
    height,
    serverWidth: serverImage.info.width,
    serverHeight: serverImage.info.height,
    sameSize,
    mean: sameSize ? Math.round((sum / count) * 100) / 100 : null,
    max,
    over8: sameSize ? Math.round((over8 / count) * 10000) / 100 : null,
    over16: sameSize ? Math.round((over16 / count) * 10000) / 100 : null,
    over32: sameSize ? Math.round((over32 / count) * 10000) / 100 : null
  };
}

(async () => {
  const results = {};
  try {
    if (!browserPath) throw new Error("没有找到 Chrome / Edge，无法做像素对比");
    await waitForServer();

    const registered = await request("/api/auth/register", {
      method: "POST",
      body: { account: "compare@example.com", password: "compare test password" }
    });
    const session = { authorization: "Bearer " + registered.json.token, "content-type": "application/json" };
    await request("/api/projects", {
      method: "POST",
      headers: session,
      body: { id: "compare", name: "像素对比" }
    });

    const imagePixels = Buffer.alloc(64 * 64 * 3);
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const i = (y * 64 + x) * 3;
        const on = ((x >> 4) + (y >> 4)) % 2;
        imagePixels[i] = on ? 255 : 40;
        imagePixels[i + 1] = on ? 120 : 80;
        imagePixels[i + 2] = on ? 60 : 200;
      }
    }
    const imagePng = await sharp(imagePixels, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
    const imageUrl = "data:image/png;base64," + imagePng.toString("base64");

    const design = {
      id: "compare-design",
      name: "像素对比",
      format: "sketch",
      parserVersion: 7,
      artboards: [{
        name: "首页",
        width: 375,
        height: 812,
        background: "#F5F7FA",
        layers: [
          { name: "顶栏", kind: "shape", x: 0, y: 0, w: 375, h: 88, depth: 1, fill: { hex: "#2878FF", alpha: 1 } },
          {
            name: "标题", kind: "text", x: 24, y: 34, w: 220, h: 30, depth: 1,
            fill: { hex: "#FFFFFF", alpha: 1 },
            text: { content: "验收首页", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#FFFFFF", alpha: 1 }, align: "left", letterSpacing: 0 }
          },
          {
            name: "卡片", kind: "shape", x: 24, y: 120, w: 327, h: 180, depth: 1,
            fill: { hex: "#FFFFFF", alpha: 1 }, radius: 14,
            border: { width: 1, color: { hex: "#E4E7EC", alpha: 1 }, style: "solid" }
          },
          {
            name: "卡片标题", kind: "text", x: 44, y: 144, w: 260, h: 24, depth: 2,
            fill: { hex: "#1F2126", alpha: 1 },
            text: { content: "本机验收通过", size: 16, weight: "500", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 }, align: "left", letterSpacing: 0 }
          },
          {
            name: "渐变块", kind: "shape", x: 24, y: 330, w: 327, h: 80, depth: 1,
            fill: { hex: "#2878FF", alpha: 1 }, radius: 12,
            gradient: "linear-gradient(90deg, #2878FF 0%, #7B61FF 100%)"
          },
          {
            name: "阴影块", kind: "shape", x: 24, y: 440, w: 150, h: 100, depth: 1,
            fill: { hex: "#FFFFFF", alpha: 1 }, radius: 12,
            shadow: "0px 8px 24px 0px rgba(29,41,57,0.16)"
          },
          { name: "图片", kind: "image", x: 195, y: 440, w: 156, h: 100, depth: 1, src: imageUrl, fit: "cover", radius: 12 },
          { name: "矢量", kind: "vector", x: 24, y: 580, w: 60, h: 60, depth: 1, vw: 60, vh: 60, svg: '<circle cx="30" cy="30" r="28" fill="#FF7A45"/>' }
        ]
      }]
    };
    const saved = await request("/api/projects/compare/designs/compare-design", {
      method: "PUT",
      headers: session,
      body: design
    });
    if (saved.status !== 200) throw new Error("save design failed: " + saved.text);

    const tokenResponse = await request("/api/projects/compare/tokens", {
      method: "POST",
      headers: session,
      body: { name: "Compare", download: true, expiresInDays: 1 }
    });
    const api = { authorization: "Bearer " + tokenResponse.json.token, "content-type": "application/json" };

    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-compare-edge-"));
    profileDir = profile;
    browser = spawn(browserPath, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--mute-audio", "--disable-dev-shm-usage",
      "--remote-debugging-port=" + debugPort,
      "--user-data-dir=" + profile,
      "about:blank"
    ], { stdio: ["ignore", "pipe", "pipe"] });
    const wsUrl = await waitForDebugger();
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const item = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(item.timer);
        if (message.error) item.reject(new Error(message.error.message));
        else item.resolve(message.result);
      }
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });

    /* The app reads the base from the page origin; set the session token on a
       first load, then open the project route. */
    await send("Page.navigate", { url: base + "/index.html?r=" + Date.now() });
    await sleep(1500);
    await evaluate(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(registered.json.token)});
      localStorage.setItem('yt_cloud_account', 'compare@example.com'); 'ok'`);
    await send("Page.navigate", { url: base + "/#/item/project/stage?tid=demo-team&pid=compare" });

    let designId = "";
    for (let i = 0; i < 120; i += 1) {
      await sleep(250);
      designId = await evaluate(`(() => {
        const screen = document.querySelector('.pj-artboard .pj-screen');
        return screen ? (screen.getAttribute('data-design') || '') : '';
      })()`);
      if (designId === "compare-design") break;
    }
    results.appBoard = designId;
    if (designId !== "compare-design") {
      throw new Error("app did not render compare-design (saw " + designId + ")");
    }

    await evaluate(`(() => {
      const board = document.querySelector('.pj-artboard');
      board.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      board.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 300 }));
    })()`);
    await sleep(250);
    const before = new Set(fs.readdirSync(downloadDir));
    await evaluate(`document.querySelector('[data-pjctx="download"]').click()`);
    const appFile = await waitForFile(/\.png$/i, 15000, before);
    results.appFile = path.basename(appFile);

    const created = await request("/api/v1/projects/compare/designs/compare-design/slices", {
      method: "POST",
      headers: api,
      body: { mode: "board", renderMode: "full", scales: [2] }
    });
    let job = created.json;
    for (let i = 0; i < 300 && job.status !== "done" && job.status !== "failed"; i += 1) {
      await sleep(200);
      job = (await request("/api/v1/slice-jobs/" + encodeURIComponent(job.jobId), { headers: api })).json.job;
    }
    if (job.status !== "done") throw new Error("server render failed: " + job.error);
    const serverResponse = await fetch(base + "/api/v1/slice-jobs/" + encodeURIComponent(job.jobId) + "/slices/s0?scale=2", { headers: api });
    const serverFile = path.join(outDir, "server.png");
    fs.writeFileSync(serverFile, Buffer.from(await serverResponse.arrayBuffer()));
    const appCopy = path.join(outDir, "app.png");
    fs.copyFileSync(appFile, appCopy);

    results.compare = await compare(appCopy, serverFile);
    results.thresholds = {
      sameSize: results.compare.sameSize,
      meanUnder12: results.compare.mean !== null && results.compare.mean <= 12,
      pct16Under3: results.compare.over16 !== null && results.compare.over16 <= 3
    };
    results.failures = [];
    if (!results.compare.sameSize) results.failures.push("size");
    if (!results.thresholds.meanUnder12) results.failures.push("mean");
    if (!results.thresholds.pct16Under3) results.failures.push("pixels");

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.error("render compare failed:", error && error.stack || error);
    console.error(serverOutput.slice(-800));
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (error) { /* ignore */ }
    try { if (browser) browser.kill(); } catch (error) { /* ignore */ }
    try { server.kill(); } catch (error) { /* ignore */ }
    await sleep(500);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
    if (profileDir) {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
    }
  }
})();
