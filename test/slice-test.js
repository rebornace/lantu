/* Phase 1 slice API: crop the board's own picture, mark upscaled scales,
   cache repeats, require download permission, and drive the whole thing from
   the CLI. Runs against a throwaway server so the real data dir is untouched. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-slices-"));
const port = 9800 + Math.floor(Math.random() * 150);
const externalBase = process.env.YUNTU_TEST_BASE || "";
const base = externalBase || "http://127.0.0.1:" + port;

function findBrowser() {
  const explicit = process.env.CHROME_PATH;
  if (explicit) {
    try { return fs.statSync(explicit).isFile(); } catch (error) { return false; }
  }
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable"
  ].some((file) => { try { return fs.statSync(file).isFile(); } catch (error) { return false; } });
}

const hasBrowser = process.env.YUNTU_TEST_RENDERER === "0" ? false
  : process.env.YUNTU_TEST_RENDERER === "1" ? true
    : findBrowser();

const server = externalBase ? null : spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: temp,
    DB_PATH: path.join(temp, "slices.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
if (server) {
  server.stdout.on("data", (c) => { serverOutput += c.toString(); });
  server.stderr.on("data", (c) => { serverOutput += c.toString(); });
}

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
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: options.method || "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString("utf8");
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
          resolve({ status: res.statusCode, headers: res.headers, json, text, raw });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 160; i += 1) {
    try {
      const health = await request("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readZip(buffer) {
  const out = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extraLen;
    if (method !== 0) throw new Error("unexpected compression method " + method + " for " + name);
    out[name] = buffer.subarray(start, start + size);
    offset = start + size;
  }
  return out;
}

async function pixelOf(png) {
  const raw = await sharp(png).extract({ left: 4, top: 4, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return { r: raw[0], g: raw[1], b: raw[2] };
}

async function waitJob(jobId, headers) {
  for (let i = 0; i < 240; i += 1) {
    const status = await request("/api/v1/slice-jobs/" + encodeURIComponent(jobId), { headers });
    if (status.status !== 200) throw new Error("job read failed: " + status.text);
    if (status.json.job.status === "done" || status.json.job.status === "failed") return status.json.job;
    await sleep(120);
  }
  throw new Error("job did not finish");
}

function runCli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(appDir, "cli", "yuntu.js")].concat(args), {
      cwd: appDir,
      env: env || process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (c) => { output += c.toString(); });
    child.stderr.on("data", (c) => { output += c.toString(); });
    child.on("exit", (code) => resolve({ code, output }));
  });
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const registered = await request("/api/auth/register", {
      method: "POST",
      body: { account: "slicer@example.com", password: "slice test password" }
    });
    const session = { authorization: "Bearer " + registered.json.token };
    const jsonSession = Object.assign({ "content-type": "application/json" }, session);

    await request("/api/projects", {
      method: "POST",
      headers: jsonSession,
      body: { id: "proj-slices", name: "切图测试" }
    });

    /* 375x812 board with a 2x plate; the red block is exactly the box below,
       so a correct crop comes out red and a wrong offset does not. */
    const plate = await sharp({ create: { width: 750, height: 1624, channels: 3, background: { r: 245, g: 247, b: 250 } } })
      .composite([{
        input: await sharp({ create: { width: 654, height: 360, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer(),
        left: 48,
        top: 240
      }])
      .png()
      .toBuffer();
    const plateUrl = "data:image/png;base64," + plate.toString("base64");

    const design = {
      id: "design-slice",
      name: "切图设计稿",
      format: "sketch",
      parserVersion: 7,
      artboards: [{
        name: "首页",
        width: 375,
        height: 812,
        previewSrc: plateUrl,
        previewWidth: 750,
        previewHeight: 1624,
        layers: [
          { name: "封面", kind: "image", x: 24, y: 120, w: 327, h: 180, src: plateUrl, slice: { enabled: true, name: "封面图", scales: [1, 2] } },
          { name: "标题", kind: "text", x: 24, y: 40, w: 200, h: 30, text: { content: "切图" }, slice: { enabled: true, name: "标题文字", scales: [3] } }
        ]
      }]
    };
    const saved = await request("/api/projects/proj-slices/designs/design-slice", {
      method: "PUT",
      headers: jsonSession,
      body: design
    });
    results.save = saved.status;

    const noPlate = JSON.parse(JSON.stringify(design));
    noPlate.id = "design-vector";
    noPlate.name = "纯矢量";
    delete noPlate.artboards[0].previewSrc;
    delete noPlate.artboards[0].previewWidth;
    delete noPlate.artboards[0].previewHeight;
    await request("/api/projects/proj-slices/designs/design-vector", {
      method: "PUT",
      headers: jsonSession,
      body: noPlate
    });

    const tokenResponse = await request("/api/projects/proj-slices/tokens", {
      method: "POST",
      headers: jsonSession,
      body: { name: "Slice CI", download: true, expiresInDays: 1 }
    });
    const token = tokenResponse.json.token;
    const api = { authorization: "Bearer " + token };
    const jsonApi = Object.assign({ "content-type": "application/json" }, api);

    const readOnly = await request("/api/projects/proj-slices/tokens", {
      method: "POST",
      headers: jsonSession,
      body: { name: "Slice Read", download: false, expiresInDays: 1 }
    });
    const readApi = { authorization: "Bearer " + readOnly.json.token };
    const jsonReadApi = Object.assign({ "content-type": "application/json" }, readApi);

    const writeOnly = await request("/api/projects/proj-slices/tokens", {
      method: "POST",
      headers: jsonSession,
      body: { name: "Slice Write", download: false, write: true, expiresInDays: 1 }
    });
    const writeToken = writeOnly.json.token;
    const writeApi = { authorization: "Bearer " + writeToken, "content-type": "application/json" };

    const importDesign = {
      id: "imported-a",
      name: "导入 A",
      format: "sketch",
      parserVersion: 7,
      artboards: [{
        name: "首页",
        width: 375,
        height: 812,
        layers: [{ name: "标题", kind: "text", x: 0, y: 0, w: 100, h: 20, text: { content: "导入" } }]
      }]
    };
    const imported = await request("/api/v1/projects/proj-slices/designs", {
      method: "POST",
      headers: writeApi,
      body: importDesign
    });
    results.import = {
      status: imported.status,
      id: imported.json && imported.json.design && imported.json.design.id,
      layers: imported.json && imported.json.design && imported.json.design.layers
    };
    const importedRead = await request("/api/v1/projects/proj-slices/designs/imported-a", { headers: api });
    results.importRead = {
      status: importedRead.status,
      name: importedRead.json && importedRead.json.design && importedRead.json.design.name
    };
    const readOnlyImport = await request("/api/v1/projects/proj-slices/designs", {
      method: "POST",
      headers: jsonReadApi,
      body: Object.assign({}, importDesign, { id: "imported-b" })
    });
    results.readOnlyImport = {
      status: readOnlyImport.status,
      code: readOnlyImport.json && readOnlyImport.json.error && readOnlyImport.json.error.code
    };
    const badImport = await request("/api/v1/projects/proj-slices/designs", {
      method: "POST",
      headers: writeApi,
      body: { id: "bad-import", artboards: [] }
    });
    results.badImport = {
      status: badImport.status,
      code: badImport.json && badImport.json.error && badImport.json.error.code
    };

    const manual = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: {
        mode: "manual",
        boardIndex: 0,
        boxes: [{ id: "cover", name: "封面", x: 24, y: 120, w: 327, h: 180 }],
        scales: [1, 2, 3]
      }
    });
    results.create = { status: manual.status, jobId: manual.json && manual.json.jobId };
    const job = await waitJob(manual.json.jobId, api);
    results.job = {
      status: job.status,
      cached: job.cached,
      sourceRatio: job.manifest && job.manifest.sourceRatio,
      count: job.manifest && job.manifest.slices.length,
      slices: job.manifest && job.manifest.slices.map((s) => ({
        scale: s.scale, width: s.width, height: s.height, upscaled: s.upscaled, id: s.id
      }))
    };

    const zipResponse = await request("/api/v1/slice-jobs/" + encodeURIComponent(job.jobId) + "/download", { headers: api });
    const files = readZip(zipResponse.raw);
    const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
    const pngOne = files["slices/封面@1x.png"];
    const pngTwo = files["slices/封面@2x.png"];
    results.zip = {
      status: zipResponse.status,
      contentType: zipResponse.headers["content-type"],
      names: Object.keys(files).sort(),
      manifestSlices: manifest.slices.length,
      oneSize: pngOne ? await sharp(pngOne).metadata().then((m) => m.width + "x" + m.height) : "",
      twoSize: pngTwo ? await sharp(pngTwo).metadata().then((m) => m.width + "x" + m.height) : "",
      twoPixel: pngOne ? await pixelOf(pngOne) : null
    };

    const cached = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: {
        mode: "manual",
        boardIndex: 0,
        boxes: [{ id: "cover", name: "封面", x: 24, y: 120, w: 327, h: 180 }],
        scales: [1, 2, 3]
      }
    });
    results.cacheHit = { status: cached.status, cached: cached.json && cached.json.cached, jobStatus: cached.json && cached.json.status };

    const markedResponse = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: { mode: "marked", boardIndex: 0, renderMode: "plate", scales: [1, 2, 3] }
    });
    const markedJob = markedResponse.status === 202 ? await waitJob(markedResponse.json.jobId, api) : markedResponse.json;
    results.marked = {
      status: markedResponse.status,
      job: markedJob.status,
      mode: markedJob.manifest && markedJob.manifest.mode,
      count: markedJob.manifest && markedJob.manifest.slices.length,
      slices: markedJob.manifest && markedJob.manifest.slices.map((s) => ({
        name: s.name, scale: s.scale, width: s.width, height: s.height
      })),
      jobId: markedJob.jobId
    };

    const single = await request("/api/v1/slice-jobs/" + encodeURIComponent(job.jobId) + "/slices/cover?scale=2", { headers: api });
    results.single = {
      status: single.status,
      contentType: single.headers["content-type"],
      size: single.raw.length ? await sharp(single.raw).metadata().then((m) => m.width + "x" + m.height) : ""
    };

    const readOnlyDownload = await request("/api/v1/slice-jobs/" + encodeURIComponent(job.jobId) + "/download", { headers: readApi });
    results.readOnlyDownload = {
      status: readOnlyDownload.status,
      code: readOnlyDownload.json && readOnlyDownload.json.error && readOnlyDownload.json.error.code
    };

    const outside = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: { mode: "manual", boxes: [{ x: 300, y: 700, w: 200, h: 200 }], scales: [1] }
    });
    results.outside = { status: outside.status, code: outside.json && outside.json.error && outside.json.error.code };

    const vectorPlate = await request("/api/v1/projects/proj-slices/designs/design-vector/slices", {
      method: "POST",
      headers: jsonApi,
      body: { mode: "board", renderMode: "plate", scales: [1] }
    });
    results.vectorPlate = { status: vectorPlate.status, code: vectorPlate.json && vectorPlate.json.error && vectorPlate.json.error.code };

    if (hasBrowser) {
      const vectorFull = await request("/api/v1/projects/proj-slices/designs/design-vector/slices", {
        method: "POST",
        headers: jsonApi,
        body: { mode: "board", renderMode: "full", scales: [1, 2] }
      });
      const vectorJob = vectorFull.status === 202 ? await waitJob(vectorFull.json.jobId, api) : vectorFull.json;
      const vectorPng = vectorJob.status === "done"
        ? await request("/api/v1/slice-jobs/" + encodeURIComponent(vectorJob.jobId) + "/slices/s0?scale=1", { headers: api })
        : null;
      let nonBlank = false;
      if (vectorPng && vectorPng.raw.length) {
        const stats = await sharp(vectorPng.raw).stats();
        nonBlank = stats.channels.some((channel) => channel.max - channel.min > 8);
      }
      results.vectorFull = {
        status: vectorFull.status,
        job: vectorJob.status,
        renderMode: vectorJob.manifest && vectorJob.manifest.renderMode,
        count: vectorJob.manifest && vectorJob.manifest.slices.length,
        size: vectorJob.manifest && vectorJob.manifest.slices[0] &&
          vectorJob.manifest.slices[0].width + "x" + vectorJob.manifest.slices[0].height,
        nonBlank
      };

      const fullSlice = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
        method: "POST",
        headers: jsonApi,
        body: {
          mode: "manual",
          renderMode: "full",
          boxes: [{ id: "cover", name: "封面", x: 24, y: 120, w: 327, h: 180 }],
          scales: [2]
        }
      });
      const fullSliceJob = fullSlice.status === 202 ? await waitJob(fullSlice.json.jobId, api) : fullSlice.json;
      const fullPng = fullSliceJob.status === "done"
        ? await request("/api/v1/slice-jobs/" + encodeURIComponent(fullSliceJob.jobId) + "/slices/cover?scale=2", { headers: api })
        : null;
      results.fullSlice = {
        status: fullSlice.status,
        job: fullSliceJob.status,
        renderMode: fullSliceJob.manifest && fullSliceJob.manifest.renderMode,
        size: fullPng && fullPng.raw.length ? await sharp(fullPng.raw).metadata().then((m) => m.width + "x" + m.height) : "",
        pixel: fullPng && fullPng.raw.length ? await pixelOf(fullPng.raw) : null
      };
    } else {
      const noBrowser = await request("/api/v1/projects/proj-slices/designs/design-vector/slices", {
        method: "POST",
        headers: jsonApi,
        body: { mode: "board", renderMode: "full", scales: [1] }
      });
      results.vectorFull = { status: noBrowser.status, code: noBrowser.json && noBrowser.json.error && noBrowser.json.error.code };
    }

    const auto = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: { mode: "auto", scales: [1] }
    });
    const autoJob = auto.status === 202 ? await waitJob(auto.json.jobId, api) : auto.json;
    results.auto = {
      status: auto.status,
      count: autoJob.manifest && autoJob.manifest.slices.length,
      names: autoJob.manifest && autoJob.manifest.slices.map((s) => s.name)
    };

    const boardMode = await request("/api/v1/projects/proj-slices/designs/design-slice/slices", {
      method: "POST",
      headers: jsonApi,
      body: { mode: "board", boardIndex: 0, scales: [1] }
    });
    const boardJob = boardMode.status === 202 ? await waitJob(boardMode.json.jobId, api) : boardMode.json;
    results.board = {
      status: boardMode.status,
      count: boardJob.manifest && boardJob.manifest.slices.length,
      size: boardJob.manifest && boardJob.manifest.slices[0] &&
        boardJob.manifest.slices[0].width + "x" + boardJob.manifest.slices[0].height
    };

    const stats = await request("/api/v1/projects/proj-slices/slice-cache", { headers: api });
    results.cache = stats.json && stats.json.cache;

    /* The CLI is the acceptance path: no browser, only a token. */
    const outDir = path.join(temp, "cli-out");
    const cli = spawn(process.execPath, [
      path.join(appDir, "cli", "yuntu.js"), "slices",
      "--project", "proj-slices",
      "--design", "design-slice",
      "--board", "0",
      "--scales", "1,2",
      "--box", "封面:24,120,327,180",
      "--out", outDir
    ], {
      cwd: appDir,
      env: Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: token }),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let cliOutput = "";
    cli.stdout.on("data", (c) => { cliOutput += c.toString(); });
    cli.stderr.on("data", (c) => { cliOutput += c.toString(); });
    const cliCode = await new Promise((resolve) => cli.on("exit", resolve));
    const cliZip = path.join(outDir, "design-slice-slices.zip");
    results.cli = {
      code: cliCode,
      output: cliOutput.trim().split(/\r?\n/).slice(-4),
      zip: fs.existsSync(cliZip) ? fs.statSync(cliZip).size : 0
    };

    const markedOut = path.join(temp, "cli-marked");
    const cliMarked = spawn(process.execPath, [
      path.join(appDir, "cli", "yuntu.js"), "slices",
      "--project", "proj-slices",
      "--design", "design-slice",
      "--marked",
      "--out", markedOut
    ], {
      cwd: appDir,
      env: Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: token }),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let markedOutput = "";
    cliMarked.stdout.on("data", (c) => { markedOutput += c.toString(); });
    cliMarked.stderr.on("data", (c) => { markedOutput += c.toString(); });
    const cliMarkedCode = await new Promise((resolve) => cliMarked.on("exit", resolve));
    const cliMarkedZip = path.join(markedOut, "design-slice-slices.zip");
    const cliMarkedFiles = fs.existsSync(cliMarkedZip) ? readZip(fs.readFileSync(cliMarkedZip)) : {};
    results.cliMarked = {
      code: cliMarkedCode,
      output: markedOutput.trim().split(/\r?\n/).slice(-4),
      zip: fs.existsSync(cliMarkedZip) ? fs.statSync(cliMarkedZip).size : 0,
      names: Object.keys(cliMarkedFiles).sort()
    };

    if (hasBrowser) {
      const fullOut = path.join(temp, "cli-full");
      const cliFull = spawn(process.execPath, [
        path.join(appDir, "cli", "yuntu.js"), "slices",
        "--project", "proj-slices",
        "--design", "design-vector",
        "--mode", "board",
        "--render", "full",
        "--scales", "1",
        "--out", fullOut
      ], {
        cwd: appDir,
        env: Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: token }),
        stdio: ["ignore", "pipe", "pipe"]
      });
      let fullOutput = "";
      cliFull.stdout.on("data", (c) => { fullOutput += c.toString(); });
      cliFull.stderr.on("data", (c) => { fullOutput += c.toString(); });
      const fullCode = await new Promise((resolve) => cliFull.on("exit", resolve));
      const fullZip = path.join(fullOut, "design-vector-slices.zip");
      results.cliFull = {
        code: fullCode,
        output: fullOutput.trim().split(/\r?\n/).slice(-3),
        zip: fs.existsSync(fullZip) ? fs.statSync(fullZip).size : 0
      };
    }

    const importFile = path.join(temp, "import-one.json");
    fs.writeFileSync(importFile, JSON.stringify({
      id: "imported-cli",
      name: "CLI 导入",
      format: "sketch",
      parserVersion: 7,
      artboards: [{ name: "首页", width: 375, height: 812, layers: [{ name: "矩形", kind: "shape", x: 0, y: 0, w: 10, h: 10 }] }]
    }));
    const cliImport = await runCli(["import", "--project", "proj-slices", "--file", importFile],
      Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: writeToken }));
    const importedCliRead = await request("/api/v1/projects/proj-slices/designs/imported-cli", { headers: api });

    const importDir = path.join(temp, "import-dir");
    fs.mkdirSync(importDir, { recursive: true });
    for (const [id, name] of [["imported-dir-a", "目录 A"], ["imported-dir-b", "目录 B"]]) {
      fs.writeFileSync(path.join(importDir, id + ".json"), JSON.stringify({
        id,
        name,
        format: "sketch",
        parserVersion: 7,
        artboards: [{ name: "首页", width: 375, height: 812, layers: [] }]
      }));
    }
    const cliImportDir = await runCli(["import", "--project", "proj-slices", "--dir", importDir],
      Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: writeToken }));
    const dirA = await request("/api/v1/projects/proj-slices/designs/imported-dir-a", { headers: api });
    const dirB = await request("/api/v1/projects/proj-slices/designs/imported-dir-b", { headers: api });
    results.cliImport = {
      fileCode: cliImport.code,
      fileOutput: /imported-cli/.test(cliImport.output),
      fileRead: importedCliRead.status,
      dirCode: cliImportDir.code,
      dirA: dirA.status,
      dirB: dirB.status
    };

    const pullOut = path.join(temp, "cli-pull");
    const cliPull = await runCli(["pull", "--project", "proj-slices", "--out", pullOut, "--delivery"],
      Object.assign({}, process.env, { YUNTU_BASE: base, YUNTU_TOKEN: token }));
    let pullManifest = null;
    try { pullManifest = JSON.parse(fs.readFileSync(path.join(pullOut, "manifest.json"), "utf8")); } catch (error) { pullManifest = null; }
    results.cliPull = {
      code: cliPull.code,
      manifest: Boolean(pullManifest),
      designs: pullManifest && pullManifest.designs ? pullManifest.designs.length : 0,
      files: fs.existsSync(path.join(pullOut, "designs")) ? fs.readdirSync(path.join(pullOut, "designs")).length : 0,
      delivery: fs.existsSync(path.join(pullOut, "delivery")) ? fs.readdirSync(path.join(pullOut, "delivery")).length : 0
    };

    const cliConfig = path.join(temp, "cli-config.json");
    const cleanEnv = Object.assign({}, process.env, { YUNTU_CONFIG: cliConfig });
    delete cleanEnv.YUNTU_BASE;
    delete cleanEnv.YUNTU_TOKEN;
    delete cleanEnv.YUNTU_PROJECT;
    const login = await runCli(["login", "--base", base, "--token", token], cleanEnv);
    const loginFile = fs.existsSync(cliConfig);
    const whoami = await runCli(["whoami"], cleanEnv);
    const projectsFromConfig = await runCli(["projects"], cleanEnv);
    const logout = await runCli(["logout"], cleanEnv);
    results.cliLogin = {
      loginCode: login.code,
      file: loginFile,
      whoamiCode: whoami.code,
      whoamiHasProject: /proj-slices/.test(whoami.output),
      whoamiHasToken: /Slice CI/.test(whoami.output),
      projectsCode: projectsFromConfig.code,
      projectsHasProject: /proj-slices/.test(projectsFromConfig.output),
      logoutCode: logout.code,
      removed: !fs.existsSync(cliConfig)
    };

    const auditUsed = await request("/api/projects/proj-slices/audit?kind=api.token.used&limit=20", { headers: session });
    const auditCreated = await request("/api/projects/proj-slices/audit?kind=api.token.created&limit=20", { headers: session });
    const auditImport = await request("/api/projects/proj-slices/audit?kind=api.design.imported&limit=20", { headers: session });
    results.audit = {
      usedStatus: auditUsed.status,
      usedCount: auditUsed.json && auditUsed.json.events ? auditUsed.json.events.length : 0,
      usedName: auditUsed.json && auditUsed.json.events && auditUsed.json.events[0] ? auditUsed.json.events[0].payload.name : "",
      createdCount: auditCreated.json && auditCreated.json.events ? auditCreated.json.events.length : 0,
      importedCount: auditImport.json && auditImport.json.events ? auditImport.json.events.length : 0
    };

    results.renderer = { available: hasBrowser };
    results.serverErrors = serverOutput.split(/\r?\n/).filter((line) => /error/i.test(line)).slice(0, 5);

    const failures = [];
    if (results.save !== 200) failures.push("save design");
    if (results.create.status !== 202) failures.push("create job");
    if (results.job.status !== "done") failures.push("job done");
    if (results.job.count !== 3) failures.push("3 slices");
    if (results.job.sourceRatio !== 2) failures.push("source ratio 2");
    if (!results.job.slices || results.job.slices.find((s) => s.scale === 3 && !s.upscaled)) failures.push("3x upscaled");
    if (!results.zip.names.includes("slices/封面@2x.png")) failures.push("zip names");
    if (results.zip.oneSize !== "327x180") failures.push("1x size");
    if (results.zip.twoSize !== "654x360") failures.push("2x size");
    if (!results.zip.twoPixel || results.zip.twoPixel.r < 200 || results.zip.twoPixel.g > 60) failures.push("crop pixel");
    if (results.cacheHit.status !== 200 || !results.cacheHit.cached) failures.push("cache hit");
    if (results.marked.mode !== "marked" || results.marked.count !== 3) failures.push("marked slices");
    if (!results.marked.slices || results.marked.slices.filter((s) => s.name === "封面图").length !== 2 ||
      results.marked.slices.filter((s) => s.name === "标题文字").length !== 1) failures.push("marked names/scales");
    if (results.single.status !== 200 || results.single.size !== "654x360") failures.push("single slice");
    if (results.readOnlyDownload.status !== 403) failures.push("read-only download refused");
    if (results.outside.status !== 400 || results.outside.code !== "box_outside") failures.push("outside box");
    if (results.vectorPlate.status !== 422 || results.vectorPlate.code !== "no_source") failures.push("vector plate refused");
    if (hasBrowser) {
      if (results.vectorFull.status !== 202 || results.vectorFull.job !== "done") failures.push("vector full render");
      if (results.vectorFull.renderMode !== "full") failures.push("full renderMode");
      if (results.vectorFull.size !== "375x812" || !results.vectorFull.nonBlank) failures.push("vector full pixels");
      if (results.fullSlice.job !== "done" || results.fullSlice.size !== "654x360") failures.push("full slice");
      if (!results.fullSlice.pixel || results.fullSlice.pixel.r < 200) failures.push("full slice pixel");
    } else if (results.vectorFull.status !== 501 || results.vectorFull.code !== "renderer_unavailable") {
      failures.push("renderer unavailable");
    }
    if (results.auto.count !== 1 || results.auto.names[0] !== "封面") failures.push("auto box");
    if (results.board.count !== 1 || results.board.size !== "375x812") failures.push("board mode");
    if (!results.cache || results.cache.files < 4) failures.push("cache stats");
    if (results.cli.code !== 0 || !results.cli.zip) failures.push("cli");
    if (results.cliMarked.code !== 0 || !results.cliMarked.zip) failures.push("cli marked");
    if (!results.cliMarked.names.includes("slices/封面图@1x.png") ||
      !results.cliMarked.names.includes("slices/封面图@2x.png") ||
      !results.cliMarked.names.includes("slices/标题文字@3x.png")) failures.push("cli marked names");
    if (hasBrowser && (results.cliFull.code !== 0 || !results.cliFull.zip)) failures.push("cli full");
    if (results.cliLogin.loginCode !== 0 || !results.cliLogin.file) failures.push("cli login");
    if (results.cliLogin.whoamiCode !== 0 || !results.cliLogin.whoamiHasProject) failures.push("cli whoami");
    if (!results.cliLogin.whoamiHasToken) failures.push("cli whoami token");
    if (results.cliLogin.projectsCode !== 0 || !results.cliLogin.projectsHasProject) failures.push("cli config projects");
    if (results.cliLogin.logoutCode !== 0 || !results.cliLogin.removed) failures.push("cli logout");
    if (results.audit.usedStatus !== 200 || results.audit.usedCount < 1) failures.push("token audit used");
    if (results.audit.createdCount < 2) failures.push("token audit created");
    if (results.import.status !== 201 || results.import.id !== "imported-a") failures.push("api import");
    if (results.importRead.status !== 200 || results.importRead.name !== "导入 A") failures.push("api import read");
    if (results.readOnlyImport.status !== 403 || results.readOnlyImport.code !== "forbidden") failures.push("read-only import refused");
    if (results.badImport.status !== 400 || results.badImport.code !== "bad_design") failures.push("bad import");
    if (results.cliImport.fileCode !== 0 || !results.cliImport.fileOutput || results.cliImport.fileRead !== 200) failures.push("cli import file");
    if (results.cliImport.dirCode !== 0 || results.cliImport.dirA !== 200 || results.cliImport.dirB !== 200) failures.push("cli import dir");
    if (results.cliPull.code !== 0 || !results.cliPull.manifest) failures.push("cli pull");
    if (results.cliPull.designs < 6 || results.cliPull.files !== results.cliPull.designs) failures.push("cli pull designs");
    if (results.cliPull.delivery !== results.cliPull.designs) failures.push("cli pull delivery");
    if (results.audit.importedCount < 4) failures.push("audit imported");
    results.failures = failures;

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.error("slice test failed:", error && error.stack || error);
    console.error(serverOutput.slice(-1200));
    process.exitCode = 1;
  } finally {
    if (server) {
      server.kill();
      await sleep(200);
    }
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
  }
})();
