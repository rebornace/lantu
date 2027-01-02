/* Rule-based design QA: contrast, touch targets, text overflow, token/style consistency, filters, Markdown/CSV
   exports, session page route, MCP tool and CLI command. Runs a real server on a temporary database. */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-design-qa-"));
const port = 16520 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "qa.sqlite"),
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
    data
  };
}

function textLayer(name, content, color, size, weight, lineHeight, x, y, w, h) {
  return {
    name, kind: "text", x, y, w, h,
    text: { content, size, weight, family: "PingFang SC", lineHeight, color: { hex: color, alpha: 1 } }
  };
}

function qaDesign() {
  return {
    id: "qa-design", name: "QA 设计稿", format: "internal", parserVersion: 6,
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

(async () => {
  const results = {};
  let ok = false;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "qa@example.com", password: "qa test password", name: "QA 测试"
    });
    const session = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", session, { id: "qa-proj", name: "QA 项目", teamId });
    await request("PUT", "/api/projects/qa-proj/designs/qa-design", session, qaDesign());
    const tokenRes = await request("POST", "/api/projects/qa-proj/tokens", session, { name: "QA Token", scopes: ["read", "write"] });
    const token = tokenRes.json.token;
    const aliasesRes = await request("PUT", "/api/v1/projects/qa-proj/design-tokens/aliases", token, {
      aliases: { "color:#2878FF|1": "brand-blue" }
    });

    const reportRes = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa", token);
    const report = reportRes.json || {};
    const issue = (category, layerName) => (report.issues || []).find((item) => item.category === category && item.layerName === layerName);
    results.report = { status: reportRes.status, ok: report.ok, totals: report.totals, categories: report.categories, issues: report.issues };
    results.checks = {
      report: reportRes.status === 200 && report.ok === false &&
        report.totals.boards === 2 && report.totals.layers === 10 &&
        report.totals.errors === 2 && report.totals.warnings === 6 && report.totals.issues === 8 &&
        report.categories.contrast.total === 1 && report.categories.touch.total === 3 &&
        report.categories.overflow.total === 1 && report.categories.consistency.total === 3 &&
        report.design.id === "qa-design" && report.standard.wcag === "AA" && report.standard.minTouchSize === 44 &&
        report.boards.length === 2 && report.boards[0].issues.length === 7 && report.boards[1].issues.length === 1,
      contrast: (() => {
        const item = issue("contrast", "低对比文字");
        return Boolean(item && item.severity === "error" && item.rule === "contrast-normal" &&
          item.metrics && item.metrics.ratio < 4.5 && item.metrics.foreground === "#CCCCCC" &&
          item.metrics.background === "#FFFFFF" && item.box && item.box.x === 16 && item.box.y === 56 &&
          item.suggestion.includes("4.5") && report.issues.every((row) => row.layerName !== "大标题"));
      })(),
      touch: (() => {
        const close = issue("touch", "关闭按钮");
        const icon = issue("touch", "图标");
        const back = issue("touch", "返回");
        return Boolean(close && close.severity === "error" && close.rule === "touch-target-minimum" &&
          close.metrics.width === 20 && close.metrics.height === 20 &&
          icon && icon.severity === "warning" && icon.rule === "touch-target-recommended" &&
          back && back.severity === "warning" && back.metrics.width === 40 &&
          !report.issues.some((row) => row.layerName === "主按钮"));
      })(),
      overflow: (() => {
        const item = issue("overflow", "长文案");
        return Boolean(item && item.severity === "warning" && item.metrics &&
          item.metrics.estimatedLines >= 2 && item.metrics.verticalOverflow === true &&
          item.metrics.requiredHeight > item.metrics.height && item.suggestion.includes("截断"));
      })(),
      consistency: (() => {
        const color = issue("consistency", "次要色");
        const font = issue("consistency", "说明");
        const radius = issue("consistency", "图标");
        return Boolean(color && color.rule === "color-near-duplicate" &&
          color.metrics.color === "#2879FE" && color.metrics.similarTo === "#2878FF" &&
          color.metrics.distance === 1 && color.metrics.similarAlias === "brand-blue" &&
          color.message.includes("brand-blue") && color.suggestion.includes("brand-blue") &&
          font && font.rule === "font-size-near-duplicate" && font.metrics.size === 15 && font.metrics.similarSize === 14 &&
          radius && radius.rule === "radius-near-duplicate" && radius.metrics.radius === 7 && radius.metrics.similarRadius === 8);
      })(),
      aliases: aliasesRes.status === 200 && (aliasesRes.json.aliases || []).some((row) => row.tokenKey === "color:#2878FF|1" && row.alias === "brand-blue"),
      filterCategory: null,
      filterBoard: null,
      filterSeverity: null,
      touchOption: null,
      invalid: null,
      exportFormats: null,
      sessionRoute: null,
      mcp: null,
      cli: null
    };

    const contrastOnly = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?category=contrast", token);
    results.checks.filterCategory = contrastOnly.status === 200 && contrastOnly.json.totals.issues === 1 &&
      contrastOnly.json.issues[0].category === "contrast" && contrastOnly.json.ok === false &&
      contrastOnly.json.filters.categories[0] === "contrast";

    const boardOne = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?boardIndex=1", token);
    results.checks.filterBoard = boardOne.status === 200 && boardOne.json.totals.boards === 1 &&
      boardOne.json.totals.layers === 2 && boardOne.json.issues.length === 1 &&
      boardOne.json.issues[0].boardIndex === 1 && boardOne.json.issues[0].layerName === "返回" &&
      boardOne.json.filters.boardIndex === 1;

    const warningsOnly = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?severity=warning", token);
    results.checks.filterSeverity = warningsOnly.status === 200 && warningsOnly.json.totals.errors === 0 &&
      warningsOnly.json.totals.warnings === 6 && warningsOnly.json.ok === true &&
      warningsOnly.json.issues.every((row) => row.severity === "warning");

    const touch32 = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?category=touch&minTouchSize=32", token);
    results.checks.touchOption = touch32.status === 200 && touch32.json.totals.issues === 1 &&
      touch32.json.issues[0].layerName === "关闭按钮" && touch32.json.issues[0].severity === "error";

    const [badCategory, badSeverity, badBoard, badTouch, badFormat, missingDesign] = await Promise.all([
      request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?category=nope", token),
      request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?severity=nope", token),
      request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?boardIndex=9", token),
      request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?minTouchSize=10", token),
      request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?format=xml", token),
      request("GET", "/api/v1/projects/qa-proj/designs/missing/qa", token)
    ]);
    results.checks.invalid = badCategory.status === 400 && badSeverity.status === 400 &&
      badBoard.status === 400 && badTouch.status === 400 && badFormat.status === 400 && missingDesign.status === 404;

    const markdown = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?format=markdown", token);
    const csv = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?format=csv", token);
    const markdownDownload = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?format=markdown&download=1", token);
    const jsonDownload = await request("GET", "/api/v1/projects/qa-proj/designs/qa-design/qa?format=json&download=1", token);
    results.checks.exportFormats = markdown.status === 200 && markdown.json.format === "markdown" &&
      markdown.json.fileName === "lantu-design-qa.md" && markdown.json.mime === "text/markdown" &&
      markdown.json.content.includes("# 设计 QA · QA 设计稿") && markdown.json.content.includes("低对比文字") &&
      markdown.json.content.includes("###") === false && markdown.json.totals.issues === 8 &&
      csv.status === 200 && csv.json.format === "csv" && csv.json.fileName === "lantu-design-qa.csv" &&
      csv.json.content.startsWith("id,category,rule,severity,boardIndex,boardName,layerIndex,layerName,layerKind,x,y,w,h,message,suggestion\n") &&
      csv.json.content.includes("color-near-duplicate") &&
      markdownDownload.status === 200 && String(markdownDownload.headers["content-type"] || "").includes("text/markdown") &&
      String(markdownDownload.headers["content-disposition"] || "").includes("lantu-design-qa.md") &&
      markdownDownload.text.includes("低对比文字") &&
      jsonDownload.status === 200 && String(jsonDownload.headers["content-disposition"] || "").includes("lantu-design-qa.json") &&
      jsonDownload.json.ok === false && jsonDownload.json.totals.issues === 8;

    const sessionRoute = await request("GET", "/api/projects/qa-proj/designs/qa-design/qa", session);
    const noAuth = await request("GET", "/api/projects/qa-proj/designs/qa-design/qa", "");
    const sessionMarkdown = await request("GET", "/api/projects/qa-proj/designs/qa-design/qa?format=markdown", session);
    results.checks.sessionRoute = sessionRoute.status === 200 && sessionRoute.json.totals.issues === 8 &&
      noAuth.status === 401 && sessionMarkdown.status === 200 && sessionMarkdown.json.content.includes("低对比文字");

    const mcpReport = await mcpTool(token, "check_design_qa", { designId: "qa-design" });
    const mcpMarkdown = await mcpTool(token, "check_design_qa", { designId: "qa-design", category: "overflow", format: "markdown" });
    const tools = await request("POST", "/mcp", token, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const qaTool = ((tools.json && tools.json.result && tools.json.result.tools) || []).find((item) => item.name === "check_design_qa");
    results.checks.mcp = !mcpReport.isError && mcpReport.data && mcpReport.data.totals.issues === 8 &&
      mcpReport.data.issues.some((item) => item.rule === "contrast-normal") &&
      !mcpMarkdown.isError && mcpMarkdown.data && mcpMarkdown.data.format === "markdown" &&
      mcpMarkdown.data.totals.issues === 1 && mcpMarkdown.data.content.includes("文字可能溢出") &&
      Boolean(qaTool && qaTool.annotations && qaTool.annotations.readOnlyHint === true);

    const cliEnv = Object.assign({}, process.env, {
      LANTU_BASE: base,
      LANTU_TOKEN: token,
      LANTU_CONFIG: path.join(temp, "no-config.json")
    });
    const cliText = spawnSync(process.execPath, [path.join(appDir, "cli", "lantu.js"), "qa", "--project", "qa-proj", "--design", "qa-design"], {
      cwd: appDir, env: cliEnv, encoding: "utf8"
    });
    const outDir = path.join(temp, "qa-out");
    const cliMarkdown = spawnSync(process.execPath, [path.join(appDir, "cli", "lantu.js"), "qa", "--project", "qa-proj", "--design", "qa-design", "--category", "overflow", "--format", "markdown", "--out", outDir], {
      cwd: appDir, env: cliEnv, encoding: "utf8"
    });
    const exportedFile = path.join(outDir, "qa", "qa-design-qa.md");
    const exportedContent = fs.existsSync(exportedFile) ? fs.readFileSync(exportedFile, "utf8") : "";
    results.cli = { text: cliText.stdout.trim(), markdown: cliMarkdown.stdout.trim() };
    results.checks.cli = cliText.status === 0 && cliText.stdout.includes("QA 发现 2 处错误") &&
      cliText.stdout.includes("提醒 6") && cliText.stdout.includes("低对比文字") &&
      cliMarkdown.status === 0 && cliMarkdown.stdout.includes("已导出 QA 报告") &&
      exportedContent.includes("# 设计 QA · QA 设计稿") && exportedContent.includes("长文案");

    ok = Object.keys(results.checks).every((key) => results.checks[key]);
    results.ok = ok;
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exit(ok ? 0 : 1);
})();
