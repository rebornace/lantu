/* Agent tools: budgeted design context, semantic design diff, board render, screenshot verification, token exports
   and component usage/coverage, through the v1 API and remote MCP. Runs a real server on a temporary database. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-agent-tools-"));
const port = 15220 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "agent.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    WEBHOOK_ALLOW_PRIVATE: "1",
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

function request(method, pathname, token, body, raw) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(raw ? body : JSON.stringify(body));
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
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, buffer, headers: res.headers });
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
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

async function mcpTool(token, name, args) {
  const reply = await request("POST", "/mcp", token, {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} }
  });
  const result = reply.json && reply.json.result;
  const text = result && result.content && result.content[0] && result.content[0].text;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
  return {
    status: reply.status,
    isError: Boolean((result && result.isError) || (reply.json && reply.json.error)),
    text: String(text || (reply.json && reply.json.error && reply.json.error.message) || ""),
    data,
    raw: reply.json
  };
}

function textLayer(name, content, color) {
  return {
    name, kind: "text", x: 4, y: 4, w: 30, h: 12,
    text: { content, size: 12, weight: "500", family: "PingFang SC", lineHeight: 16, color: { hex: color, alpha: 1 } }
  };
}

(async () => {
  const results = {};
  let urlServer = null;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "agent@example.com", password: "agent password", name: "Agent 测试"
    });
    const session = owner.json.token;
    const teamId = owner.json.team.id;
    const accountRes = await request("POST", "/api/me/tokens", session, {
      name: "Agent", scopes: ["read", "write", "manage", "team"]
    });
    const accountToken = accountRes.json.token;
    await request("POST", "/api/projects", session, { id: "agent-proj", name: "Agent 项目" });
    await request("PUT", "/api/v1/projects/agent-proj/design-tokens/aliases", accountToken, {
      aliases: { "color:#00FF00|1": "accent-green" }
    });

    const redPng = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const greenPng = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } } }).png().toBuffer();
    const previewSrc = "data:image/png;base64," + redPng.toString("base64");
    const baseLayers = [
      { name: "背景", kind: "shape", x: 0, y: 0, w: 40, h: 30, fill: { hex: "#FF0000", alpha: 1 } },
      textLayer("标题", "Hello", "#111111"),
      { name: "按钮", kind: "shape", x: 4, y: 18, w: 10, h: 8, fill: { hex: "#0000FF", alpha: 1 }, radius: 2, shadow: "0 4px 12px rgba(0, 0, 0, 0.2)" }
    ];
    const v1 = {
      id: "demo-design", name: "Agent 设计稿", format: "internal", parserVersion: 6,
      artboards: [{ name: "首页", width: 40, height: 30, background: "#FFFFFF", previewSrc, layers: baseLayers }]
    };
    const saved1 = await request("PUT", "/api/projects/agent-proj/designs/demo-design", session, v1);
    const v2Layers = JSON.parse(JSON.stringify(baseLayers));
    v2Layers[1] = textLayer("标题", "Hello AI", "#222222");
    v2Layers[2].fill = { hex: "#00FF00", alpha: 1 };
    v2Layers.push({ name: "新图层", kind: "shape", x: 20, y: 18, w: 8, h: 8, fill: { hex: "#00FF00", alpha: 1 } });
    for (let i = 0; i < 15; i += 1) v2Layers.push(textLayer("文案" + i, "示例文本 " + i, "#333333"));
    const v2 = {
      id: "demo-design", name: "Agent 设计稿", format: "internal", parserVersion: 6,
      artboards: [{ name: "首页", width: 40, height: 30, background: "#F0F0F0", previewSrc, layers: v2Layers }]
    };
    const saved2 = await request("PUT", "/api/projects/agent-proj/designs/demo-design", session, v2);
    results.setup = { saved1: saved1.status, saved2: saved2.status };

    /* ---- context & diff through v1 ---- */
    const context = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/context?maxTokens=4000", accountToken);
    const budget = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/context?maxTokens=256&resources=text,tokens", accountToken);
    const noDesignContext = await request("GET", "/api/v1/projects/agent-proj/designs/missing/context", accountToken);
    const multiBoard = {
      id: "multi-board", name: "多画板", format: "internal", parserVersion: 6,
      artboards: [
        { name: "红", width: 20, height: 20, background: "#FF0000", layers: [textLayer("A", "甲", "#111111")] },
        { name: "蓝", width: 20, height: 20, background: "#0000FF", layers: [textLayer("B", "乙", "#FFFFFF")] }
      ]
    };
    await request("PUT", "/api/projects/agent-proj/designs/multi-board", session, multiBoard);
    const boardContext = await request("GET", "/api/v1/projects/agent-proj/designs/multi-board/context?boardIndex=1&resources=boards,text,tokens", accountToken);
    const badBoardContext = await request("GET", "/api/v1/projects/agent-proj/designs/multi-board/context?boardIndex=9", accountToken);
    const changes = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/changes", accountToken);
    const sameChanges = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/changes?from=1&to=1", accountToken);
    const missingVersion = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/changes?from=99", accountToken);
    const badVersion = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/changes?from=nope", accountToken);
    const missingDesignChanges = await request("GET", "/api/v1/projects/agent-proj/designs/missing/changes", accountToken);
    results.context = {
      status: context.status,
      design: context.json && context.json.context && context.json.context.design,
      boards: context.json && context.json.context && context.json.context.boards,
      firstText: context.json && context.json.context && context.json.context.text && context.json.context.text[0],
      counts: context.json && context.json.context && context.json.context.counts,
      truncated: context.json && context.json.truncated,
      budget: { status: budget.status, truncated: budget.json && budget.json.truncated, estimated: budget.json && budget.json.estimatedTokens, max: budget.json && budget.json.maxTokens },
      missing: noDesignContext.status,
      boardScope: {
        status: boardContext.status,
        scope: boardContext.json && boardContext.json.context && boardContext.json.context.scope,
        boards: boardContext.json && boardContext.json.context && boardContext.json.context.boards,
        counts: boardContext.json && boardContext.json.context && boardContext.json.context.counts,
        text: boardContext.json && boardContext.json.context && boardContext.json.context.text,
        colors: boardContext.json && boardContext.json.context && boardContext.json.context.tokens && boardContext.json.context.tokens.colors,
        badBoard: badBoardContext.status
      }
    };
    const board0 = changes.json && changes.json.details && changes.json.details.boards && changes.json.details.boards[0];
    const changedLayer = board0 && (board0.layers.changed || []).find((layer) => layer.name === "标题");
    results.changes = {
      status: changes.status,
      changed: changes.json && changes.json.changed,
      summary: changes.json && changes.json.summary,
      from: changes.json && changes.json.from,
      to: changes.json && changes.json.to,
      boardFields: board0 && board0.fields && board0.fields.map((field) => field.field),
      titleFields: changedLayer && changedLayer.fields && changedLayer.fields.map((field) => field.field),
      tokenColors: changes.json && changes.json.details && changes.json.details.tokens && changes.json.details.tokens.counts && changes.json.details.tokens.counts.colors,
      sameChanged: sameChanges.json && sameChanges.json.changed,
      missingStatus: missingVersion.status,
      badStatus: badVersion.status,
      missingDesignStatus: missingDesignChanges.status
    };

    /* ---- render, compare and verify ---- */
    const rendered = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0", accountToken);
    const renderedBase64 = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&as=base64", accountToken);
    const regionLayer = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&layerIndex=2&as=base64", accountToken);
    const regionBox = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&x=4&y=18&w=10&h=8&scale=2&padding=2&as=base64", accountToken);
    const regionPng = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&layerIndex=2", accountToken);
    const regionBadLayer = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&layerIndex=999&as=base64", accountToken);
    const regionBadBox = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&x=1&y=2&w=0&h=4&as=base64", accountToken);
    const regionBadScale = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/render?boardIndex=0&layerIndex=2&scale=9&as=base64", accountToken);
    const baselineBase64 = renderedBase64.json && renderedBase64.json.contentBase64;
    const sameCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: "data:image/png;base64," + baselineBase64
    });
    const greenCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: greenPng.toString("base64")
    });
    const relaxedCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: greenPng.toString("base64"), threshold: 1
    });
    const badCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: "not-an-image"
    });
    const tallRedPng = await sharp({ create: { width: 40, height: 60, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const aspectCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: tallRedPng.toString("base64")
    });
    const largeRaw = crypto.randomBytes(1100 * 900 * 3);
    const largePng = await sharp(largeRaw, { raw: { width: 1100, height: 900, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    const largeCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotBase64: largePng.toString("base64")
    });
    urlServer = http.createServer((req, res) => {
      res.on("error", () => {});
      if (req.url === "/huge.png") {
        res.writeHead(200, { "content-type": "image/png" });
        for (let i = 0; i < 10; i += 1) res.write(Buffer.alloc(1024 * 1024, 1));
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "image/png", "content-length": String(greenPng.length) });
      res.end(greenPng);
    });
    await new Promise((resolve) => urlServer.listen(0, "127.0.0.1", resolve));
    const urlBase = "http://127.0.0.1:" + urlServer.address().port;
    const urlCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotUrl: urlBase + "/screen.png"
    });
    const hugeUrlCheck = await request("POST", "/api/v1/projects/agent-proj/designs/demo-design/verify", accountToken, {
      screenshotUrl: urlBase + "/huge.png"
    });
    await new Promise((resolve) => urlServer.close(resolve));
    urlServer = null;
    const sameId = sameCheck.json && sameCheck.json.check && sameCheck.json.check.id;
    const greenId = greenCheck.json && greenCheck.json.check && greenCheck.json.check.id;
    const diffCrop = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?as=base64&x=4&y=18&w=10&h=8", accountToken) : null;
    const diffCropScale = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?as=base64&x=4&y=18&w=10&h=8&scale=2", accountToken) : null;
    const diffCropDirect = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?x=4&y=18&w=10&h=8", accountToken) : null;
    const diffCropBad = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?as=base64&x=4&y=18&w=0&h=8", accountToken) : null;
    const diffCropOutside = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?as=base64&x=100&y=100&w=10&h=10", accountToken) : null;
    const diffCropPartial = greenId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + greenId + "/images/diff?as=base64&x=4", accountToken) : null;
    const history = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/verifications?limit=2", accountToken);
    const historyPage2 = await request("GET", "/api/v1/projects/agent-proj/designs/demo-design/verifications?limit=2&offset=2", accountToken);
    const detail = sameId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + sameId, accountToken) : null;
    const diffImage = sameId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + sameId + "/images/diff", accountToken) : null;
    const diffBase64 = sameId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + sameId + "/images/diff?as=base64", accountToken) : null;
    const badImageKind = sameId ? await request("GET", "/api/v1/projects/agent-proj/verifications/" + sameId + "/images/nope", accountToken) : null;
    results.verify = {
      renderStatus: rendered.status,
      renderType: String(rendered.headers["content-type"] || ""),
      renderPng: rendered.buffer.subarray(0, 4).toString("hex") === "89504e47",
      base64: { status: renderedBase64.status, mime: renderedBase64.json && renderedBase64.json.mime, width: renderedBase64.json && renderedBase64.json.width, height: renderedBase64.json && renderedBase64.json.height, prefix: String(baselineBase64 || "").slice(0, 8) },
      same: sameCheck.json && sameCheck.json.check,
      green: greenCheck.json && greenCheck.json.check,
      relaxed: relaxedCheck.json && relaxedCheck.json.check,
      bad: badCheck.status,
      aspect: aspectCheck.json && aspectCheck.json.check,
      large: { status: largeCheck.status, bytes: largePng.length, ok: largeCheck.json && largeCheck.json.check && largeCheck.json.check.ok },
      url: urlCheck.json && urlCheck.json.check,
      hugeUrlStatus: hugeUrlCheck.status,
      hugeUrlCode: hugeUrlCheck.json && hugeUrlCheck.json.error && hugeUrlCheck.json.error.code,
      sameId,
      greenId,
      sameLayers: sameCheck.json && sameCheck.json.check && sameCheck.json.check.diffLayers,
      greenLayers: greenCheck.json && greenCheck.json.check && greenCheck.json.check.diffLayers,
      greenUnmatched: greenCheck.json && greenCheck.json.check && greenCheck.json.check.unmatchedDiffPixels,
      region: {
        layer: regionLayer.json && { status: regionLayer.status, width: regionLayer.json.width, height: regionLayer.json.height, crop: regionLayer.json.crop, layer: regionLayer.json.layer, source: regionLayer.json.source, prefix: String(regionLayer.json.contentBase64 || "").slice(0, 8) },
        box: regionBox.json && { status: regionBox.status, width: regionBox.json.width, height: regionBox.json.height, crop: regionBox.json.crop, prefix: String(regionBox.json.contentBase64 || "").slice(0, 8) },
        png: { status: regionPng.status, type: String(regionPng.headers["content-type"] || ""), header: regionPng.buffer.subarray(0, 4).toString("hex") },
        badLayer: { status: regionBadLayer.status, code: regionBadLayer.json && regionBadLayer.json.error && regionBadLayer.json.error.code },
        badBox: regionBadBox.status,
        badScale: regionBadScale.status
      },
      diffCrop: {
        crop: diffCrop && { status: diffCrop.status, width: diffCrop.json && diffCrop.json.width, height: diffCrop.json && diffCrop.json.height, crop: diffCrop.json && diffCrop.json.crop, prefix: String(diffCrop.json && diffCrop.json.contentBase64 || "").slice(0, 8) },
        scale: diffCropScale && { status: diffCropScale.status, width: diffCropScale.json && diffCropScale.json.width, height: diffCropScale.json && diffCropScale.json.height, crop: diffCropScale.json && diffCropScale.json.crop },
        direct: diffCropDirect && { status: diffCropDirect.status, type: String(diffCropDirect.headers["content-type"] || ""), header: diffCropDirect.buffer.subarray(0, 4).toString("hex") },
        bad: diffCropBad && diffCropBad.status,
        outside: diffCropOutside && diffCropOutside.status,
        partial: diffCropPartial && diffCropPartial.status
      },
      sameMeta: sameCheck.json && sameCheck.json.check && {
        id: sameCheck.json.check.id,
        images: sameCheck.json.check.images,
        designName: sameCheck.json.check.designName,
        boardName: sameCheck.json.check.boardName,
        createdBy: sameCheck.json.check.createdBy,
        createdAt: sameCheck.json.check.createdAt
      },
      history: {
        status: history.status,
        count: history.json && history.json.verifications && history.json.verifications.length,
        total: history.json && history.json.total,
        hasMore: history.json && history.json.hasMore
      },
      historyPage2: {
        status: historyPage2.status,
        count: historyPage2.json && historyPage2.json.verifications && historyPage2.json.verifications.length,
        hasMore: historyPage2.json && historyPage2.json.hasMore
      },
      detail: detail && { status: detail.status, id: detail.json && detail.json.verification && detail.json.verification.id, ok: detail.json && detail.json.verification && detail.json.verification.ok },
      diff: {
        status: diffImage && diffImage.status,
        type: diffImage && String(diffImage.headers["content-type"] || ""),
        png: diffImage && diffImage.buffer.subarray(0, 4).toString("hex") === "89504e47",
        base64Status: diffBase64 && diffBase64.status,
        base64Prefix: String(diffBase64 && diffBase64.json && diffBase64.json.contentBase64 || "").slice(0, 8),
        badKind: badImageKind && badImageKind.status
      }
    };

    /* ---- token exports ---- */
    const dtcg = await request("GET", "/api/v1/resources/export?format=dtcg", accountToken);
    const css = await request("GET", "/api/v1/resources/export?format=css", accountToken);
    const tailwind = await request("GET", "/api/v1/resources/export?format=tailwind", accountToken);
    const jsonTokens = await request("GET", "/api/v1/resources/export?format=json", accountToken);
    const badFormat = await request("GET", "/api/v1/resources/export?format=nope", accountToken);
    const downloaded = await request("GET", "/api/v1/resources/export?format=css&download=1", accountToken);
    let dtcgJson = null;
    try { dtcgJson = dtcg.json ? JSON.parse(dtcg.json.content) : null; } catch (error) { dtcgJson = null; }
    results.tokens = {
      dtcg: {
        status: dtcg.status,
        fileName: dtcg.json && dtcg.json.fileName,
        keys: dtcgJson ? Object.keys(dtcgJson) : [],
        firstColor: dtcgJson && dtcgJson.color && dtcgJson.color["color-01"],
        firstType: dtcgJson && dtcgJson.typography && dtcgJson.typography["text-01"],
        firstShadow: dtcgJson && dtcgJson.shadow && dtcgJson.shadow["shadow-01"]
      },
      css: { status: css.status, hasColor: String(css.json && css.json.content || "").includes("--color-1:"), hasRadius: String(css.json && css.json.content || "").includes("--radius-1:") },
      tailwind: { status: tailwind.status, hasColors: String(tailwind.json && tailwind.json.content || "").includes("lantu-color-1"), hasWeight: String(tailwind.json && tailwind.json.content || "").includes('"fontWeight": 500') },
      json: { status: jsonTokens.status, colors: jsonTokens.json && jsonTokens.json.content ? JSON.parse(jsonTokens.json.content).colors.length : 0 },
      bad: badFormat.status,
      download: { status: downloaded.status, type: String(downloaded.headers["content-type"] || ""), disposition: String(downloaded.headers["content-disposition"] || ""), hasColor: downloaded.text.includes("--color-1:") }
    };

    /* ---- component coverage ---- */
    const componentDesign = {
      id: "agent-components", name: "组件覆盖测试", format: "internal", parserVersion: 6,
      artboards: [0, 1].map((boardIndex) => ({
        name: "画板" + boardIndex, width: 200, height: 120, background: "#FFFFFF",
        layers: [
          { name: "Button/Primary", kind: "group", x: 20, y: 20, w: 100, h: 40, depth: 1 },
          { name: "背景", kind: "shape", parent: 0, x: 20, y: 20, w: 100, h: 40, fill: { hex: "#2878FF", alpha: 1 }, radius: 8 },
          { name: "文字", kind: "text", parent: 0, x: 34, y: 30, w: 50, h: 20, text: { content: "按钮", size: 14, weight: "500", family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } }
        ]
      }))
    };
    await request("PUT", "/api/projects/agent-proj/designs/agent-components", session, componentDesign);
    const library = await request("GET", "/api/v1/components", accountToken);
    const candidate = (library.json.candidates || []).find((item) => item.name === "Button/Primary") || (library.json.candidates || [])[0];
    const confirm = candidate ? await request("POST", "/api/v1/components/confirm", accountToken, { key: candidate.key, confirmed: true }) : null;
    const usageBefore = await request("GET", "/api/v1/components/usage", accountToken);
    const groupCreated = candidate ? await request("POST", "/api/v1/components/groups", accountToken, { keys: [candidate.key], name: "按钮组" }) : null;
    const mapSaved = candidate ? await request("PUT", "/api/v1/components/code-maps/" + candidate.structureHash, accountToken, {
      map: {
        componentName: "Button",
        targets: { react: { component: "Button", importPath: "./Button", importKind: "default" } },
        props: [{ source: "text", prop: "label", figmaName: "Text" }],
        candidateKey: candidate.key
      }
    }) : null;
    const usageAfter = await request("GET", "/api/v1/components/usage", accountToken);
    const usageScoped = await request("GET", "/api/v1/components/usage?projectId=agent-proj&designId=agent-components", accountToken);
    const usageMissing = await request("GET", "/api/v1/components/usage?projectId=agent-proj&designId=missing-design", accountToken);
    results.components = {
      candidate: candidate && { key: candidate.key, hash: candidate.structureHash, confirmed: candidate.confirmed },
      confirm: confirm && confirm.status,
      before: usageBefore.json && usageBefore.json.summary,
      group: groupCreated && groupCreated.status,
      mapSaved: mapSaved && mapSaved.status,
      after: usageAfter.json && usageAfter.json.summary,
      groups: usageAfter.json && usageAfter.json.groups,
      first: usageAfter.json && usageAfter.json.components && usageAfter.json.components[0],
      scoped: {
        status: usageScoped.status,
        summary: usageScoped.json && usageScoped.json.summary,
        filters: usageScoped.json && usageScoped.json.filters
      },
      missingScope: {
        status: usageMissing.status,
        summary: usageMissing.json && usageMissing.json.summary,
        filters: usageMissing.json && usageMissing.json.filters
      }
    };

    /* ---- MCP tools ---- */
    const mcpContext = await mcpTool(accountToken, "get_design_context", { designId: "demo-design", maxTokens: 4000 });
    const mcpChanges = await mcpTool(accountToken, "get_design_changes", { designId: "demo-design" });
    const mcpRender = await mcpTool(accountToken, "render_design", { designId: "demo-design" });
    const mcpRenderRegion = await mcpTool(accountToken, "render_region", { designId: "demo-design", layerIndex: 2 });
    const mcpCompare = await mcpTool(accountToken, "compare_screenshot", { designId: "demo-design", screenshotBase64: greenPng.toString("base64") });
    const mcpTokens = await mcpTool(accountToken, "export_design_tokens", { format: "css" });
    const mcpUsage = await mcpTool(accountToken, "get_component_usage", {});
    const mcpUsageScoped = await mcpTool(accountToken, "get_component_usage", { projectId: "agent-proj", designId: "agent-components" });
    const mcpHistory = await mcpTool(accountToken, "list_verifications", { designId: "demo-design", limit: 2 });
    const mcpVerification = sameId ? await mcpTool(accountToken, "get_verification", { verificationId: sameId }) : null;
    const mcpDiff = sameId ? await mcpTool(accountToken, "get_verification_image", { verificationId: sameId, kind: "diff" }) : null;
    const mcpCropDiff = greenId ? await mcpTool(accountToken, "get_verification_image", { verificationId: greenId, kind: "diff", x: 4, y: 18, w: 10, h: 8 }) : null;
    const mcpError = await mcpTool(accountToken, "get_design_context", { designId: "missing-design" });
    results.mcp = {
      context: mcpContext.isError ? mcpContext.text : mcpContext.data && mcpContext.data.context && mcpContext.data.context.design.id,
      changes: mcpChanges.isError ? mcpChanges.text : mcpChanges.data && mcpChanges.data.changed,
      render: mcpRender.isError ? mcpRender.text : { width: mcpRender.data && mcpRender.data.width, bytes: String(mcpRender.data && mcpRender.data.contentBase64 || "").length },
      renderRegion: mcpRenderRegion.isError ? mcpRenderRegion.text : {
        width: mcpRenderRegion.data && mcpRenderRegion.data.width,
        height: mcpRenderRegion.data && mcpRenderRegion.data.height,
        crop: mcpRenderRegion.data && mcpRenderRegion.data.crop,
        layer: mcpRenderRegion.data && mcpRenderRegion.data.layer && mcpRenderRegion.data.layer.name
      },
      compare: mcpCompare.isError ? mcpCompare.text : mcpCompare.data && mcpCompare.data,
      tokens: mcpTokens.isError ? mcpTokens.text : { format: mcpTokens.data && mcpTokens.data.format, hasColor: String(mcpTokens.data && mcpTokens.data.content || "").includes("--color-1:") },
      usage: mcpUsage.isError ? mcpUsage.text : mcpUsage.data && mcpUsage.data.summary,
      usageScoped: mcpUsageScoped.isError ? mcpUsageScoped.text : {
        summary: mcpUsageScoped.data && mcpUsageScoped.data.summary,
        filters: mcpUsageScoped.data && mcpUsageScoped.data.filters
      },
      history: mcpHistory.isError ? mcpHistory.text : {
        count: mcpHistory.data && mcpHistory.data.verifications && mcpHistory.data.verifications.length,
        total: mcpHistory.data && mcpHistory.data.total
      },
      verification: mcpVerification && (mcpVerification.isError ? mcpVerification.text : {
        id: mcpVerification.data && mcpVerification.data.verification && mcpVerification.data.verification.id,
        ok: mcpVerification.data && mcpVerification.data.verification && mcpVerification.data.verification.ok
      }),
      diff: mcpDiff && (mcpDiff.isError ? mcpDiff.text : {
        mime: mcpDiff.data && mcpDiff.data.mime,
        prefix: String(mcpDiff.data && mcpDiff.data.contentBase64 || "").slice(0, 8)
      }),
      cropDiff: mcpCropDiff && (mcpCropDiff.isError ? mcpCropDiff.text : {
        mime: mcpCropDiff.data && mcpCropDiff.data.mime,
        width: mcpCropDiff.data && mcpCropDiff.data.width,
        height: mcpCropDiff.data && mcpCropDiff.data.height,
        crop: mcpCropDiff.data && mcpCropDiff.data.crop,
        prefix: String(mcpCropDiff.data && mcpCropDiff.data.contentBase64 || "").slice(0, 8)
      }),
      error: { isError: mcpError.isError, text: mcpError.text }
    };

    results.checks = {
      setup: results.setup.saved1 === 200 && results.setup.saved2 === 200,
      context: results.context.status === 200 &&
        results.context.design && results.context.design.id === "demo-design" &&
        results.context.boards.length === 1 && results.context.firstText.content === "Hello AI" &&
        results.context.counts.text === 16 && results.context.counts.boards === 1 &&
        results.context.counts.comments === 0 && results.context.truncated === false &&
        results.context.missing === 404 &&
        results.context.budget.status === 200 && results.context.budget.truncated === true &&
        results.context.budget.estimated <= results.context.budget.max &&
        results.context.boardScope.status === 200 &&
        results.context.boardScope.scope && results.context.boardScope.scope.boardIndex === 1 &&
        results.context.boardScope.boards.length === 1 && results.context.boardScope.boards[0].name === "蓝" &&
        results.context.boardScope.counts.boards === 1 && results.context.boardScope.counts.text === 1 &&
        results.context.boardScope.text.length === 1 && results.context.boardScope.text[0].content === "乙" &&
        results.context.boardScope.colors.some((row) => row.hex === "#0000FF") &&
        !results.context.boardScope.colors.some((row) => row.hex === "#FF0000") &&
        results.context.boardScope.badBoard === 400,
      changes: results.changes.status === 200 && results.changes.changed === true &&
        results.changes.from.ref === "version:1" && results.changes.to.ref === "current" &&
        results.changes.summary.boardsChanged === 1 &&
        results.changes.summary.layersAdded >= 16 && results.changes.summary.layersChanged >= 2 &&
        results.changes.boardFields.includes("background") &&
        results.changes.titleFields.includes("text") &&
        results.changes.tokenColors && (results.changes.tokenColors.added + results.changes.tokenColors.removed + results.changes.tokenColors.changed) >= 1 &&
        results.changes.sameChanged === false && results.changes.missingStatus === 404 &&
        results.changes.badStatus === 400 && results.changes.missingDesignStatus === 404,
      renderCompare: results.verify.renderStatus === 200 && results.verify.renderType.includes("image/png") &&
        results.verify.renderPng === true &&
        results.verify.base64.status === 200 && results.verify.base64.mime === "image/png" &&
        results.verify.base64.width === 40 && results.verify.base64.height === 30 &&
        results.verify.base64.prefix === "iVBORw0K" &&
        results.verify.same.ok === true && results.verify.same.diffRatio === 0 && results.verify.same.diffPixels === 0 &&
        results.verify.green.ok === false && results.verify.green.diffRatio >= 0.99 &&
        results.verify.green.differenceBox && results.verify.green.differenceBox.w === 40 && results.verify.green.differenceBox.h === 30 &&
        results.verify.green.regions.length >= 1 &&
        results.verify.relaxed.ok === true && results.verify.bad === 400 &&
        results.verify.aspect && results.verify.aspect.ok === false &&
        results.verify.aspect.diffRatio === 0 && results.verify.aspect.dimensions.aspectMatched === false &&
        results.verify.large.status === 200 && results.verify.large.bytes > 2 * 1024 * 1024 && results.verify.large.ok === false &&
        results.verify.hugeUrlStatus === 413 && results.verify.hugeUrlCode === "screenshot_too_large" &&
        results.verify.url && results.verify.url.ok === false && results.verify.url.diffRatio >= 0.99 &&
        results.verify.sameId && results.verify.sameMeta && results.verify.sameMeta.id === results.verify.sameId &&
        results.verify.sameMeta.designName === "Agent 设计稿" && results.verify.sameMeta.boardName === "首页" &&
        results.verify.sameMeta.createdBy && results.verify.sameMeta.createdBy.name === "Agent 测试" &&
        results.verify.sameMeta.images && results.verify.sameMeta.images.diff && results.verify.sameMeta.images.diff.path.includes("/images/diff") &&
        results.verify.sameMeta.createdAt &&
        results.verify.history.status === 200 && results.verify.history.count === 2 &&
        results.verify.history.total >= 5 && results.verify.history.hasMore === true &&
        results.verify.historyPage2.status === 200 && results.verify.historyPage2.count === 2 &&
        results.verify.detail && results.verify.detail.status === 200 &&
        results.verify.detail.id === results.verify.sameId && results.verify.detail.ok === true &&
        results.verify.diff.status === 200 && results.verify.diff.type.includes("image/png") &&
        results.verify.diff.png === true && results.verify.diff.base64Status === 200 &&
        results.verify.diff.base64Prefix === "iVBORw0K" && results.verify.diff.badKind === 400,
      tokenExports: results.tokens.dtcg.status === 200 && results.tokens.dtcg.fileName === "lantu-tokens.dtcg.json" &&
        results.tokens.dtcg.keys.includes("color") && results.tokens.dtcg.keys.includes("typography") &&
        results.tokens.dtcg.firstColor && results.tokens.dtcg.firstColor.$type === "color" &&
        results.tokens.dtcg.firstColor.$value && Array.isArray(results.tokens.dtcg.firstColor.$value.components) &&
        results.tokens.dtcg.firstType && results.tokens.dtcg.firstType.$value &&
        results.tokens.dtcg.firstType.$value.fontSize && results.tokens.dtcg.firstType.$value.fontSize.value === 12 &&
        results.tokens.dtcg.firstType.$value.fontWeight === 500 &&
        results.tokens.dtcg.firstShadow && results.tokens.dtcg.firstShadow.$value &&
        results.tokens.dtcg.firstShadow.$value.offsetY && results.tokens.dtcg.firstShadow.$value.offsetY.value === 4 &&
        results.tokens.dtcg.firstShadow.$value.color && Array.isArray(results.tokens.dtcg.firstShadow.$value.color.components) &&
        results.tokens.css.status === 200 && results.tokens.css.hasColor && results.tokens.css.hasRadius &&
        results.tokens.tailwind.status === 200 && results.tokens.tailwind.hasColors && results.tokens.tailwind.hasWeight &&
        results.tokens.json.status === 200 && results.tokens.json.colors >= 3 &&
        results.tokens.bad === 400 &&
        results.tokens.download.status === 200 && results.tokens.download.type.includes("text/css") &&
        results.tokens.download.disposition.includes("lantu-tokens.css") && results.tokens.download.hasColor,
      componentUsage: Boolean(results.components.candidate) && results.components.confirm === 200 &&
        results.components.before.confirmed >= 1 && results.components.before.mapped === 0 &&
        results.components.before.unmapped >= 1 && results.components.before.coverage === 0 &&
        results.components.before.occurrenceCoverage === 0 && results.components.before.groups === 0 &&
        results.components.group === 200 && results.components.mapSaved === 200 &&
        results.components.after.mapped >= 1 && results.components.after.unmapped === 0 &&
        results.components.after.coverage >= 1 && results.components.after.occurrenceCoverage === 1 &&
        results.components.after.groups === 1 && results.components.after.occurrences >= 2 &&
        results.components.groups.length === 1 && results.components.groups[0].name === "按钮组" &&
        results.components.groups[0].confirmed >= 1 && results.components.groups[0].mapped >= 1 &&
        results.components.first &&
        results.components.first.mapped === true && results.components.first.codeMap &&
        results.components.first.codeMap.componentName === "Button" &&
        results.components.first.sourceCount >= 1 && results.components.first.sources.length >= 1 &&
        results.components.first.sources[0].designId === "agent-components" &&
        results.components.first.group && results.components.first.group.name === "按钮组" &&
        results.components.scoped.status === 200 && results.components.scoped.summary &&
        results.components.scoped.summary.candidates >= 1 && results.components.scoped.summary.mapped >= 1 &&
        results.components.scoped.filters && results.components.scoped.filters.projectId === "agent-proj" &&
        results.components.scoped.filters.designId === "agent-components" &&
        results.components.missingScope.status === 200 && results.components.missingScope.summary &&
        results.components.missingScope.summary.candidates === 0 && results.components.missingScope.summary.confirmed === 0 &&
        results.components.missingScope.summary.mapped === 0 && results.components.missingScope.summary.coverage === 0 &&
        results.components.missingScope.filters && results.components.missingScope.filters.designId === "missing-design",
      regionCrop: results.verify.region.layer && results.verify.region.layer.status === 200 &&
        results.verify.region.layer.width === 10 && results.verify.region.layer.height === 8 &&
        results.verify.region.layer.crop && results.verify.region.layer.crop.x === 4 &&
        results.verify.region.layer.crop.y === 18 && results.verify.region.layer.crop.w === 10 &&
        results.verify.region.layer.crop.h === 8 && results.verify.region.layer.crop.scale === 1 &&
        results.verify.region.layer.layer && results.verify.region.layer.layer.name === "按钮" &&
        results.verify.region.layer.source && results.verify.region.layer.source.width === 40 &&
        results.verify.region.layer.source.height === 30 && results.verify.region.layer.prefix === "iVBORw0K" &&
        results.verify.region.box && results.verify.region.box.status === 200 &&
        results.verify.region.box.width === 28 && results.verify.region.box.height === 24 &&
        results.verify.region.box.crop && results.verify.region.box.crop.x === 2 &&
        results.verify.region.box.crop.y === 16 && results.verify.region.box.crop.w === 14 &&
        results.verify.region.box.crop.h === 12 && results.verify.region.box.crop.scale === 2 &&
        results.verify.region.box.prefix === "iVBORw0K" &&
        results.verify.region.png && results.verify.region.png.status === 200 &&
        results.verify.region.png.type.includes("image/png") && results.verify.region.png.header === "89504e47" &&
        results.verify.region.badLayer && results.verify.region.badLayer.status === 400 &&
        results.verify.region.badBox === 400 && results.verify.region.badScale === 400,
      diffLocalization: (() => {
        const layers = results.verify.greenLayers || [];
        const byName = (name) => layers.find((layer) => layer.name === name);
        const button = byName("按钮");
        const background = byName("背景");
        const text = byName("文案14");
        const fresh = byName("新图层");
        const total = layers.reduce((sum, layer) => sum + (Number(layer.diffPixels) || 0), 0) + (Number(results.verify.greenUnmatched) || 0);
        return Array.isArray(results.verify.sameLayers) && results.verify.sameLayers.length === 0 &&
          layers.length >= 4 && total === results.verify.green.diffPixels &&
          Boolean(button) && button.diffPixels === 80 && button.box && button.box.x === 4 && button.box.y === 18 &&
          button.box.w === 10 && button.box.h === 8 && button.diffRatio === 1 &&
          button.crop && button.crop.x === 0 && button.crop.y === 14 && button.crop.w === 18 && button.crop.h === 16 &&
          button.expected && button.expected.fill && button.expected.fill.hex === "#00FF00" &&
          Array.isArray(button.tokens) && button.tokens.some((item) => item.key === "color:#00FF00|1" && item.alias === "accent-green") &&
          Boolean(background) && background.diffPixels === 696 &&
          Boolean(text) && text.kind === "text" && text.diffPixels === 360 &&
          text.expected && text.expected.text === "示例文本 14" && text.expected.color && text.expected.color.hex === "#333333" &&
          Boolean(fresh) && fresh.diffPixels === 64;
      })(),
      verificationCrop: results.verify.diffCrop.crop && results.verify.diffCrop.crop.status === 200 &&
        results.verify.diffCrop.crop.width === 10 && results.verify.diffCrop.crop.height === 8 &&
        results.verify.diffCrop.crop.crop && results.verify.diffCrop.crop.crop.x === 4 &&
        results.verify.diffCrop.crop.crop.y === 18 && results.verify.diffCrop.crop.crop.w === 10 &&
        results.verify.diffCrop.crop.crop.h === 8 && results.verify.diffCrop.crop.crop.scale === 1 &&
        results.verify.diffCrop.crop.prefix === "iVBORw0K" &&
        results.verify.diffCrop.scale && results.verify.diffCrop.scale.status === 200 &&
        results.verify.diffCrop.scale.width === 20 && results.verify.diffCrop.scale.height === 16 &&
        results.verify.diffCrop.scale.crop && results.verify.diffCrop.scale.crop.scale === 2 &&
        results.verify.diffCrop.direct && results.verify.diffCrop.direct.status === 200 &&
        results.verify.diffCrop.direct.type.includes("image/png") && results.verify.diffCrop.direct.header === "89504e47" &&
        results.verify.diffCrop.bad === 400 && results.verify.diffCrop.outside === 400 &&
        results.verify.diffCrop.partial === 400,
      mcpTools: results.mcp.context === "demo-design" && results.mcp.changes === true &&
        results.mcp.render && results.mcp.render.width === 40 && results.mcp.render.bytes > 100 &&
        results.mcp.renderRegion && results.mcp.renderRegion.width === 10 && results.mcp.renderRegion.height === 8 &&
        results.mcp.renderRegion.layer === "按钮" && results.mcp.renderRegion.crop && results.mcp.renderRegion.crop.x === 4 &&
        results.mcp.renderRegion.crop.y === 18 && results.mcp.cropDiff &&
        results.mcp.cropDiff.width === 10 && results.mcp.cropDiff.height === 8 &&
        results.mcp.cropDiff.crop && results.mcp.cropDiff.crop.x === 4 && results.mcp.cropDiff.crop.y === 18 &&
        results.mcp.cropDiff.mime === "image/png" && results.mcp.cropDiff.prefix === "iVBORw0K" &&
        results.mcp.compare && results.mcp.compare.ok === false && results.mcp.compare.diffRatio >= 0.99 &&
        results.mcp.compare.id && results.mcp.compare.images && results.mcp.compare.images.diff &&
        results.mcp.tokens && results.mcp.tokens.format === "css" && results.mcp.tokens.hasColor === true &&
        results.mcp.usage && results.mcp.usage.mapped >= 1 && results.mcp.usage.unmapped === 0 &&
        results.mcp.usageScoped && results.mcp.usageScoped.summary && results.mcp.usageScoped.summary.mapped >= 1 &&
        results.mcp.usageScoped.filters && results.mcp.usageScoped.filters.projectId === "agent-proj" &&
        results.mcp.usageScoped.filters.designId === "agent-components" &&
        results.mcp.history && results.mcp.history.count === 2 && results.mcp.history.total >= 5 &&
        results.mcp.verification && results.mcp.verification.id === results.verify.sameId && results.mcp.verification.ok === true &&
        results.mcp.diff && results.mcp.diff.mime === "image/png" && results.mcp.diff.prefix === "iVBORw0K" &&
        results.mcp.error.isError === true && results.mcp.error.text.includes("设计稿不存在")
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    if (urlServer) try { urlServer.close(); } catch (error) { /* ignore */ }
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
})();
