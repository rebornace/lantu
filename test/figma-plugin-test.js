/* The Figma plugin: run code.js against a mocked Figma document, check the
   generated design JSON, then send it through the cookie-free /api/plugin
   endpoint and verify CORS, write permission and cookie rejection. */
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const vm = require("vm");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-figma-plugin-"));
const port = 9760 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: temp,
    DB_PATH: path.join(temp, "plugin.sqlite"),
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

async function runPlugin() {
  const png = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 40, g: 120, b: 255, alpha: 1 } }
  }).png().toBuffer();
  const messages = [];
  const storage = {};
  const frames = [{
    type: "FRAME",
    name: "首页",
    visible: true,
    absoluteBoundingBox: { x: 100, y: 50, width: 375, height: 812 },
    fills: [{ type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
    children: [
      {
        type: "TEXT",
        name: "标题",
        visible: true,
        absoluteBoundingBox: { x: 124, y: 84, width: 220, height: 30 },
        characters: "首页标题",
        fontSize: 22,
        fontName: { family: "Inter", style: "Semi Bold" },
        lineHeight: { unit: "PIXELS", value: 30 },
        letterSpacing: { unit: "PIXELS", value: 0 },
        textAlignHorizontal: "LEFT",
        fills: [{ type: "SOLID", visible: true, color: { r: 0.12, g: 0.13, b: 0.15 }, opacity: 1 }],
        opacity: 1
      },
      {
        type: "RECTANGLE",
        name: "卡片",
        visible: true,
        absoluteBoundingBox: { x: 124, y: 140, width: 327, height: 180 },
        fills: [{ type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
        cornerRadius: 14,
        strokes: [{ type: "SOLID", visible: true, color: { r: 0.9, g: 0.91, b: 0.93 }, opacity: 1 }],
        strokeWeight: 1,
        effects: [{
          type: "DROP_SHADOW",
          visible: true,
          offset: { x: 0, y: 8 },
          radius: 24,
          spread: 0,
          color: { r: 0.1, g: 0.1, b: 0.1, a: 0.16 }
        }],
        opacity: 1,
        children: []
      }
    ]
  }];
  frames.forEach((frame) => {
    frame.exportAsync = async () => png;
  });
  const figma = {
    currentPage: { selection: frames },
    root: { name: "测试文件" },
    mixed: Symbol("mixed"),
    showUI: () => {},
    base64Encode: (bytes) => Buffer.from(bytes).toString("base64"),
    openExternal: () => {},
    closePlugin: () => {},
    on: () => {},
    clientStorage: {
      getAsync: async (key) => storage[key],
      setAsync: async (key, value) => { storage[key] = value; }
    },
    ui: {
      postMessage: (message) => messages.push(message)
    }
  };
  const context = {
    figma,
    __html__: "<html></html>",
    console,
    Buffer,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Math,
    JSON,
    String,
    Number,
    Array,
    Object
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(appDir, "figma-plugin", "code.js"), "utf8"), context);
  await figma.ui.onmessage({ type: "load-settings" });
  await figma.ui.onmessage({ type: "save-settings", settings: { server: "https://design.example.com", token: "ytk_test" } });
  await figma.ui.onmessage({ type: "export", scale: 2, name: "插件测试" });
  const designMessage = messages.filter((message) => message.type === "design").pop();
  if (!designMessage) throw new Error("plugin did not produce a design: " + JSON.stringify(messages));
  return {
    design: designMessage.design,
    messages: messages.map((message) => message.type),
    settings: storage["yuntu-settings"]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const plugin = await runPlugin();
    const design = plugin.design;
    const board = design.artboards[0];
    results.plugin = {
      name: design.name,
      format: design.format,
      idPattern: /^figma-[a-z0-9-]+$/i.test(design.id),
      artboards: design.artboards.length,
      width: board.width,
      height: board.height,
      previewWidth: board.previewWidth,
      previewHeight: board.previewHeight,
      previewData: /^data:image\/png;base64,/.test(board.previewSrc),
      layers: board.layers.length,
      text: (board.layers.find((layer) => layer.kind === "text") || {}).text,
      textX: (board.layers.find((layer) => layer.kind === "text") || {}).x,
      textY: (board.layers.find((layer) => layer.kind === "text") || {}).y,
      shape: board.layers.find((layer) => layer.name === "卡片"),
      messages: plugin.messages,
      settingsSaved: plugin.settings && plugin.settings.token === "ytk_test"
    };

    const registered = await request("/api/auth/register", {
      method: "POST",
      body: { account: "plugin@example.com", password: "figma plugin password" }
    });
    const session = { authorization: "Bearer " + registered.json.token, "content-type": "application/json" };
    await request("/api/projects", {
      method: "POST",
      headers: session,
      body: { id: "proj-plugin", name: "Figma 插件" }
    });
    const writeToken = await request("/api/projects/proj-plugin/tokens", {
      method: "POST",
      headers: session,
      body: { name: "Figma Write", download: false, write: true, expiresInDays: 1 }
    });
    const readToken = await request("/api/projects/proj-plugin/tokens", {
      method: "POST",
      headers: session,
      body: { name: "Figma Read", download: false, write: false, expiresInDays: 1 }
    });
    const pluginHeaders = {
      authorization: "Bearer " + writeToken.json.token,
      "content-type": "application/json",
      origin: "null"
    };

    const tokenInfo = await request("/api/plugin/token", {
      headers: { authorization: "Bearer " + writeToken.json.token, origin: "null" }
    });
    results.tokenInfo = {
      status: tokenInfo.status,
      project: tokenInfo.json && tokenInfo.json.project && tokenInfo.json.project.id,
      cors: tokenInfo.headers["access-control-allow-origin"]
    };

    const preflight = await request("/api/plugin/designs", {
      method: "OPTIONS",
      headers: {
        origin: "null",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type"
      }
    });
    results.preflight = {
      status: preflight.status,
      cors: preflight.headers["access-control-allow-origin"],
      headers: preflight.headers["access-control-allow-headers"]
    };

    const imported = await request("/api/plugin/designs", {
      method: "POST",
      headers: pluginHeaders,
      body: design
    });
    results.import = {
      status: imported.status,
      cors: imported.headers["access-control-allow-origin"],
      id: imported.json && imported.json.design && imported.json.design.id,
      layers: imported.json && imported.json.design && imported.json.design.layers
    };
    const readBack = await request("/api/v1/projects/proj-plugin/designs/" + encodeURIComponent(design.id), {
      headers: { authorization: "Bearer " + writeToken.json.token }
    });
    results.readBack = {
      status: readBack.status,
      name: readBack.json && readBack.json.design && readBack.json.design.name,
      source: readBack.json && readBack.json.design && readBack.json.design.source
    };

    const list = await request("/api/plugin/designs", {
      headers: { authorization: "Bearer " + writeToken.json.token, origin: "null" }
    });
    results.list = {
      status: list.status,
      cors: list.headers["access-control-allow-origin"],
      ids: list.json && list.json.designs ? list.json.designs.map((row) => row.id) : []
    };

    const secondDesign = JSON.parse(JSON.stringify(design));
    secondDesign.name = "插件测试 二版";
    secondDesign.artboards[0].layers[0].text.content = "第二版标题";
    const updated = await request("/api/plugin/designs", {
      method: "POST",
      headers: pluginHeaders,
      body: secondDesign
    });
    const versions = await request("/api/v1/projects/proj-plugin/designs/" + encodeURIComponent(design.id) + "/versions", {
      headers: { authorization: "Bearer " + writeToken.json.token }
    });
    const updatedRead = await request("/api/v1/projects/proj-plugin/designs/" + encodeURIComponent(design.id), {
      headers: { authorization: "Bearer " + writeToken.json.token }
    });
    results.update = {
      status: updated.status,
      id: updated.json && updated.json.design && updated.json.design.id,
      name: updatedRead.json && updatedRead.json.design && updatedRead.json.design.name,
      versionCount: versions.json && versions.json.versions && versions.json.versions.length
    };

    const pluginResources = await request("/api/resources", { headers: session });
    const pluginColors = (pluginResources.json.tokens.colors || []).filter((color) =>
      (color.sources || []).some((source) => source.projectId === "proj-plugin" && source.designId === design.id)
    );
    const pluginTypes = (pluginResources.json.tokens.typography || []).filter((type) =>
      (type.sources || []).some((source) => source.projectId === "proj-plugin" && source.designId === design.id)
    );
    const pluginDelivery = await request("/api/v1/projects/proj-plugin/designs/" + encodeURIComponent(design.id) + "/delivery", {
      headers: { authorization: "Bearer " + writeToken.json.token }
    });
    results.link = {
      colors: pluginColors.map((color) => color.hex),
      fonts: pluginTypes.map((type) => type.family + " " + type.size),
      delivery: pluginDelivery.status,
      boards: pluginDelivery.json && pluginDelivery.json.delivery && pluginDelivery.json.delivery.boards.length,
      layers: pluginDelivery.json && pluginDelivery.json.delivery && pluginDelivery.json.delivery.checklist.totals.layers
    };

    const cookieOnly = await request("/api/plugin/designs", {
      method: "POST",
      headers: { cookie: "yt_session=" + registered.json.token, "content-type": "application/json", origin: "null" },
      body: design
    });
    results.cookieOnly = { status: cookieOnly.status, code: cookieOnly.json && cookieOnly.json.error && cookieOnly.json.error.code };

    const readOnly = await request("/api/plugin/designs", {
      method: "POST",
      headers: { authorization: "Bearer " + readToken.json.token, "content-type": "application/json", origin: "null" },
      body: Object.assign({}, design, { id: design.id + "-readonly" })
    });
    results.readOnly = { status: readOnly.status, code: readOnly.json && readOnly.json.error && readOnly.json.error.code };

    const failures = [];
    if (!results.plugin.idPattern || results.plugin.format !== "figma-plugin") failures.push("plugin design");
    if (results.plugin.artboards !== 1 || results.plugin.width !== 375 || results.plugin.height !== 812) failures.push("board size");
    if (results.plugin.previewWidth !== 750 || results.plugin.previewHeight !== 1624 || !results.plugin.previewData) failures.push("preview");
    if (!results.plugin.text || results.plugin.text.content !== "首页标题" || results.plugin.text.weight !== "600") failures.push("text layer");
    if (results.plugin.textX !== 24 || results.plugin.textY !== 34) failures.push("text position");
    if (!results.plugin.shape || results.plugin.shape.radius !== 14 || !results.plugin.shape.border) failures.push("shape layer");
    if (!/0px 8px 24px/.test(results.plugin.shape.shadow || "")) failures.push("shadow");
    if (!results.plugin.messages.includes("progress") || !results.plugin.messages.includes("design")) failures.push("messages");
    if (!results.plugin.settingsSaved) failures.push("clientStorage");
    if (results.tokenInfo.status !== 200 || results.tokenInfo.project !== "proj-plugin" || results.tokenInfo.cors !== "*") failures.push("token info");
    if (results.preflight.status !== 204 || results.preflight.cors !== "*") failures.push("preflight");
    if (results.import.status !== 201 || results.import.cors !== "*" || results.import.id !== design.id) failures.push("plugin import");
    if (results.readBack.status !== 200 || results.readBack.name !== "插件测试" || results.readBack.source !== "figma-plugin") failures.push("read back");
    if (results.list.status !== 200 || results.list.cors !== "*" || results.list.ids.indexOf(design.id) < 0) failures.push("design list");
    if (results.update.status !== 201 || results.update.id !== design.id || results.update.name !== "插件测试 二版" || results.update.versionCount < 1) failures.push("update existing");
    if (!results.link || results.link.colors.length < 2 || results.link.colors.indexOf("#1F2126") < 0) failures.push("plugin resources");
    if (!results.link || !results.link.fonts.some((font) => font.indexOf("Inter 22") === 0)) failures.push("plugin fonts");
    if (!results.link || results.link.delivery !== 200 || results.link.boards !== 1 || results.link.layers !== 2) failures.push("plugin delivery");
    if (results.cookieOnly.status !== 401) failures.push("cookie rejected");
    if (results.readOnly.status !== 403 || results.readOnly.code !== "forbidden") failures.push("write required");
    results.failures = failures;

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.error("figma plugin test failed:", error && error.stack || error);
    console.error(serverOutput.slice(-800));
    process.exitCode = 1;
  } finally {
    server.kill();
    await sleep(300);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
  }
})();
