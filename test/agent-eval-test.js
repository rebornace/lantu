/* Task-oriented Agent evaluation over the real remote /mcp endpoint.
   Each task follows a documented workflow with a call budget: task prompts,
   design review comments, token sync/drift, and visual implementation check. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-agent-eval-"));
const port = 16420 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "eval.sqlite"),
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
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function textLayer(name, content, color) {
  return {
    name, kind: "text", x: 4, y: 4, w: 30, h: 12,
    text: { content, size: 12, weight: "500", family: "PingFang SC", lineHeight: 16, color: { hex: color, alpha: 1 } }
  };
}

(async () => {
  const stats = { requests: 0, toolCalls: 0 };
  const tasks = [];
  let mcpToken = "";
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "agent-eval@example.com", password: "agent eval password", name: "Agent Eval"
    });
    const session = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", session, { id: "eval-proj", name: "Agent 评测项目", teamId });
    const redPng = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const previewSrc = "data:image/png;base64," + redPng.toString("base64");
    const baseLayers = [
      { name: "背景", kind: "shape", x: 0, y: 0, w: 40, h: 30, fill: { hex: "#FF0000", alpha: 1 } },
      textLayer("标题", "欢迎使用蓝兔", "#111111"),
      { name: "按钮", kind: "shape", x: 4, y: 18, w: 10, h: 8, fill: { hex: "#0000FF", alpha: 1 }, radius: 2 }
    ];
    const designV1 = {
      id: "eval-design", name: "评测设计稿", format: "internal", parserVersion: 6,
      artboards: [{ name: "首页", width: 40, height: 30, background: "#FFFFFF", previewSrc, layers: baseLayers }]
    };
    await request("PUT", "/api/projects/eval-proj/designs/eval-design", session, designV1);
    const v2Layers = JSON.parse(JSON.stringify(baseLayers));
    v2Layers[1] = textLayer("标题", "欢迎使用蓝兔 v2", "#222222");
    v2Layers[2].fill = { hex: "#00FF00", alpha: 1 };
    v2Layers.push({ name: "说明", kind: "text", x: 4, y: 26, w: 30, h: 8,
      text: { content: "Agent 评测", size: 8, weight: "400", family: "PingFang SC", lineHeight: 10, color: { hex: "#333333", alpha: 1 } } });
    await request("PUT", "/api/projects/eval-proj/designs/eval-design", session, {
      id: "eval-design", name: "评测设计稿", format: "internal", parserVersion: 6,
      artboards: [{ name: "首页", width: 40, height: 30, background: "#F7F7F7", previewSrc, layers: v2Layers }]
    });
    const tokenRes = await request("POST", "/api/projects/eval-proj/tokens", session, {
      name: "Agent Eval", download: true, write: true, manage: true
    });
    mcpToken = tokenRes.json.token;

    async function rpc(method, params) {
      stats.requests += 1;
      const response = await request("POST", "/mcp", mcpToken, {
        jsonrpc: "2.0", id: stats.requests, method, params: params || {}
      });
      if (response.status !== 200 || !response.json) {
        throw new Error("MCP " + method + " failed: HTTP " + response.status + " " + response.text.slice(0, 200));
      }
      if (response.json.error) throw new Error("MCP " + method + " error: " + response.json.error.message);
      return response.json.result;
    }

    async function tool(name, args) {
      stats.toolCalls += 1;
      const result = await rpc("tools/call", { name, arguments: args || {} });
      const text = result && result.content && result.content[0] && result.content[0].text;
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
      if (result && result.isError) {
        throw new Error("tool " + name + " failed: " + String(text || "").slice(0, 300));
      }
      return data;
    }

    async function runTask(name, budget, fn) {
      const started = Date.now();
      const beforeRequests = stats.requests;
      const beforeTools = stats.toolCalls;
      const checks = [];
      const check = (ok, label) => checks.push({ ok: Boolean(ok), label });
      let error = "";
      try {
        await fn(check);
      } catch (failure) {
        error = String((failure && failure.message) || failure);
      }
      const task = {
        name,
        ok: checks.length > 0 && checks.every((item) => item.ok) && !error,
        checks,
        error,
        requests: stats.requests - beforeRequests,
        toolCalls: stats.toolCalls - beforeTools,
        budget,
        withinBudget: stats.toolCalls - beforeTools <= budget,
        ms: Date.now() - started
      };
      tasks.push(task);
    }

    await runTask("prompt_workflows", 0, async (check) => {
      const init = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "agent-eval", version: "1" } });
      check(init && init.serverInfo && init.serverInfo.name === "lantu", "initialize identifies lantu");
      check(init && init.capabilities && init.capabilities.prompts && init.capabilities.tools, "initialize advertises tools and prompts");
      check(String(init && init.instructions || "").includes("get_design_context"), "instructions mention the design context workflow");
      const listed = await rpc("prompts/list", {});
      const names = (listed.prompts || []).map((item) => item.name);
      check(["review_design_changes", "implement_design", "sync_design_tokens", "triage_comments"].every((item) => names.includes(item)), "Templates cover review, implementation, tokens and comment triage");
      const prompt = await rpc("prompts/get", { name: "implement_design", arguments: { designId: "eval-design", boardIndex: 0 } });
      const text = prompt && prompt.messages && prompt.messages[0] && prompt.messages[0].content && prompt.messages[0].content.text || "";
      check(text.includes("get_design_context") && text.includes("compare_screenshot") && text.includes("check_design_qa") && text.includes("render_region") && text.includes("eval-design"), "implementation prompt names the tools and target");
    });

    let createdCommentId = "";
    await runTask("review_and_comment", 7, async (check) => {
      const changes = await tool("get_design_changes", { designId: "eval-design" });
      check(changes && changes.changed === true, "semantic diff reports changes");
      check(changes && changes.summary && changes.summary.layersAdded >= 1 && changes.summary.layersChanged >= 1, "diff summarizes added and changed layers");
      const context = await tool("get_design_context", { designId: "eval-design", maxTokens: 4000, resources: "boards,text,tokens,comments" });
      const contextJson = JSON.stringify(context || {});
      check(context && context.context && context.context.design && context.context.design.id === "eval-design", "context targets the design");
      check(contextJson.includes("欢迎使用蓝兔 v2") && contextJson.includes("#FF0000"), "context carries current copy and real tokens");
      const created = await tool("create_comment", {
        designId: "eval-design", boardIndex: 0, x: 10, y: 12,
        body: "Agent 评审：确认主按钮颜色 #00FF00 是否与设计 token 一致"
      });
      createdCommentId = created && created.comment && created.comment.id;
      check(Boolean(createdCommentId), "comment created through MCP");
      const open = await tool("list_comments", { status: "open", designId: "eval-design", limit: 50 });
      const found = (open && open.comments || []).find((item) => item.id === createdCommentId);
      check(Boolean(found) && found.body.includes("Agent 评审"), "open comments include the new review note");
      const resolved = await tool("resolve_comment", { commentId: createdCommentId });
      check(resolved && resolved.id === createdCommentId && resolved.status === "resolved", "comment resolution returns resolved status");
      const after = await tool("list_comments", { status: "open", designId: "eval-design", limit: 50 });
      check(!(after && after.comments || []).some((item) => item.id === createdCommentId), "resolved comment leaves the open list");
    });

    await runTask("token_sync", 5, async (check) => {
      const exported = await tool("export_design_tokens", { projectId: "eval-proj", format: "tailwind4" });
      const content = String(exported && exported.content || "");
      check(content.includes("@theme") && /#FF0000/i.test(content), "tailwind4 export has theme and real colour");
      const clean = await tool("check_token_drift", { projectId: "eval-proj", format: "tailwind4", content });
      check(clean && clean.drifted === false, "clean repository file reports no drift");
      const mutated = content.replace(/#[0-9a-f]{6}/i, "#123456");
      const drift = await tool("check_token_drift", { projectId: "eval-proj", format: "tailwind4", content: mutated });
      check(drift && drift.drifted === true && drift.changes && drift.changes.changed.length >= 1, "changed token is reported as drift");
      check(drift && drift.current && drift.current.content === content, "drift returns fresh export content");
      const aliases = await tool("list_token_aliases", { projectId: "eval-proj" });
      check(Boolean(aliases && (aliases.aliases !== undefined || aliases.tokens !== undefined)), "token alias inventory is readable");
    });

    await runTask("visual_verify", 7, async (check) => {
      const rendered = await tool("render_design", { designId: "eval-design", boardIndex: 0 });
      check(rendered && rendered.width === 40 && rendered.height === 30 && String(rendered.contentBase64 || "").length > 100, "render returns a baseline PNG");
      const qa = await tool("check_design_qa", { designId: "eval-design", boardIndex: 0 });
      check(qa && qa.ok === false && (qa.issues || []).some((item) => item.category === "touch" && item.layerName === "按钮"), "design QA reports the small button with its layer");
      const region = await tool("render_region", { designId: "eval-design", boardIndex: 0, layerIndex: 2 });
      check(region && region.width === 10 && region.height === 8 && region.crop && region.crop.x === 4 && region.crop.y === 18 && region.layer && region.layer.name === "按钮", "region render crops the button layer");
      const compared = await tool("compare_screenshot", {
        designId: "eval-design", boardIndex: 0,
        screenshotBase64: redPng.toString("base64"),
        threshold: 0.01, tolerance: 0,
        commit: "eval-commit", branch: "eval-branch", label: "agent-eval"
      });
      check(compared && compared.ok === true && compared.diffRatio <= 0.01, "identical screenshot passes verification");
      check(Boolean(compared && compared.id) && Array.isArray(compared.diffLayers) && compared.diffLayers.length === 0, "verification id is saved with empty diffLayers for a match");
      const history = await tool("list_verifications", { designId: "eval-design", boardIndex: 0, limit: 5 });
      check(history && history.total >= 1 && (history.verifications || []).some((item) => item.id === compared.id), "history includes the new verification");
      const detail = await tool("get_verification", { verificationId: compared.id });
      check(detail && detail.verification && detail.verification.id === compared.id && detail.verification.ok === true, "verification detail is complete");
      const image = await tool("get_verification_image", { verificationId: compared.id, kind: "diff" });
      check(image && String(image.contentBase64 || "").length > 50 && image.mime === "image/png", "diff image is readable");
    });

    /* Server-side confirmation of write effects beyond the tool responses. */
    const commentsAfter = await request("GET", "/api/projects/eval-proj/comments", session);
    const resolvedRow = (commentsAfter.json && commentsAfter.json.comments || []).find((row) => row.id === createdCommentId);
    const writesOk = Boolean(resolvedRow && resolvedRow.status === "resolved");

    const checks = [
      [tasks.every((task) => task.ok), "all eval tasks succeed"],
      [tasks.every((task) => task.withinBudget), "every task stays within its tool-call budget"],
      [writesOk, "comment state persisted on the server"]
    ];
    let failed = 0;
    for (const [ok, label] of checks) {
      console.log((ok ? "ok   - " : "FAIL - ") + label);
      if (!ok) failed += 1;
    }
    for (const task of tasks) {
      console.log((task.ok && task.withinBudget ? "ok   - " : "FAIL - ") + task.name +
        " (" + task.toolCalls + "/" + task.budget + " tool calls, " + task.requests + " MCP requests, " + task.ms + "ms)");
    }
    const results = {
      ok: failed === 0,
      tasks,
      totals: { requests: stats.requests, toolCalls: stats.toolCalls }
    };
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.log("FAIL - " + String((error && error.stack) || error));
    console.log(JSON.stringify({ tasks, server: serverOutput.slice(-400) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
    await sleep(100);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
})();
