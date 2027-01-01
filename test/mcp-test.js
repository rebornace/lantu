/* Local stdio MCP and remote /mcp smoke test. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const readline = require("readline");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-mcp-"));
const dbPath = path.join(temp, "mcp.sqlite");
const port = 13720 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (chunk) => { output += chunk.toString(); });
server.stderr.on("data", (chunk) => { output += chunk.toString(); });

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
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function rawRequest(method, pathname, headers, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const finalHeaders = Object.assign({}, headers || {});
    if (payload) finalHeaders["content-length"] = String(payload.length);
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text });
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
    await sleep(120);
  }
  throw new Error("server did not start: " + output.slice(-400));
}

function design() {
  return {
    id: "mcp-design",
    name: "MCP 测试设计稿",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      previewSrc: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      layers: [
        { name: "背景", kind: "shape", x: 0, y: 0, w: 375, h: 812, fill: { hex: "#FFFFFF", alpha: 1 } },
        { name: "标题", kind: "text", x: 20, y: 48, w: 180, h: 24, text: { content: "蓝兔", size: 18, weight: "600", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } } }
      ]
    }]
  };
}

function startLocalMcp(token) {
  const child = spawn(process.execPath, [path.join(appDir, "mcp", "server.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      LANTU_BASE: base,
      LANTU_TOKEN: token,
      LANTU_PROJECT: "mcp-proj",
      LANTU_CONFIG: path.join(temp, "no-config.json")
    }),
    stdio: ["pipe", "pipe", "pipe"]
  });
  const pending = new Map();
  let nextId = 1;
  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch (error) { return; }
    if (message.id !== undefined && pending.has(message.id)) {
      const resolve = pending.get(message.id);
      pending.delete(message.id);
      resolve(message);
    }
  });
  function call(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: params || {} }) + "\n");
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error("MCP response timeout for " + method));
        }
      }, 5000);
    });
  }
  async function notify(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params: params || {} }) + "\n");
  }
  return { child, call, notify };
}

function parseTool(result) {
  const text = result && result.result && result.result.content && result.result.content[0] && result.result.content[0].text;
  return text ? JSON.parse(text) : null;
}

(async () => {
  const results = {};
  let local = null;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", { account: "mcp@example.com", password: "mcp password", name: "MCP 测试" });
    const session = owner.json.token;
    await request("POST", "/api/projects", session, { id: "mcp-proj", name: "MCP 项目" });
    await request("PUT", "/api/projects/mcp-proj/designs/mcp-design", session, design());
    await request("POST", "/api/projects/mcp-proj/comments", session, { body: "检查按钮间距", x: 10, y: 20 });
    const tokenRes = await request("POST", "/api/projects/mcp-proj/tokens", session, { name: "MCP", download: true });
    const apiToken = tokenRes.json.token;
    const writeTokenRes = await request("POST", "/api/projects/mcp-proj/tokens", session, { name: "MCP write", download: true, write: true });
    const writeToken = writeTokenRes.json.token;
    const manageTokenRes = await request("POST", "/api/projects/mcp-proj/tokens", session, { name: "MCP manage", download: true, write: true, manage: true });
    const manageToken = manageTokenRes.json.token;

    local = startLocalMcp(apiToken);
    const init = await local.call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    await local.notify("notifications/initialized");
    const listed = await local.call("tools/list");
    const toolNames = (listed.result && listed.result.tools || []).map((tool) => tool.name);
    const projects = parseTool(await local.call("tools/call", { name: "list_projects", arguments: {} }));
    const overview = parseTool(await local.call("tools/call", { name: "get_project_overview", arguments: {} }));
    const designs = parseTool(await local.call("tools/call", { name: "list_designs", arguments: { projectId: "mcp-proj" } }));
    const summary = parseTool(await local.call("tools/call", { name: "get_design_summary", arguments: { designId: "mcp-design" } }));
    const delivery = parseTool(await local.call("tools/call", { name: "get_delivery", arguments: { designId: "mcp-design" } }));
    const comments = parseTool(await local.call("tools/call", { name: "list_comments", arguments: { limit: 10 } }));
    const components = parseTool(await local.call("tools/call", { name: "get_components", arguments: {} }));
    const unknown = await local.call("tools/call", { name: "nope", arguments: {} });

    const remoteUnauthorized = await request("POST", "/mcp", "", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    const remoteInit = await request("POST", "/mcp", apiToken, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    const remoteTools = await request("POST", "/mcp", apiToken, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const remoteDesigns = await request("POST", "/mcp", apiToken, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_designs", arguments: {} } });
    const remoteDelete = await request("DELETE", "/mcp", apiToken);
    const remoteGet = await request("GET", "/mcp", apiToken);

    const protectedMeta = await request("GET", "/.well-known/oauth-protected-resource");
    const authMeta = await request("GET", "/.well-known/oauth-authorization-server");
    const registration = await request("POST", "/oauth/register", "", {
      client_name: "MCP Test Client",
      redirect_uris: ["http://127.0.0.1:19999/callback"]
    });
    const clientId = registration.json && registration.json.client_id;
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const authorizeQuery = new URLSearchParams({
      response_type: "code",
      client_id: clientId || "",
      redirect_uri: "http://127.0.0.1:19999/callback",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "test-state",
      scope: "read write"
    }).toString();
    const loginPage = await request("GET", "/oauth/authorize?" + authorizeQuery);
    const consent = await rawRequest("GET", "/oauth/authorize?" + authorizeQuery, { cookie: "yt_session=" + session });
    const approval = await rawRequest("POST", "/oauth/authorize/approve", {
      cookie: "yt_session=" + session,
      "content-type": "application/json"
    }, {
      response_type: "code",
      client_id: clientId,
      redirect_uri: "http://127.0.0.1:19999/callback",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "test-state",
      scope: "read write",
      scopes: ["read", "write"]
    });
    const redirect = approval.json && approval.json.redirect ? new URL(approval.json.redirect) : null;
    const code = redirect && redirect.searchParams.get("code");
    const tokenResponse = await rawRequest("POST", "/oauth/token", {
      "content-type": "application/x-www-form-urlencoded"
    }, new URLSearchParams({
      grant_type: "authorization_code",
      code: code || "",
      client_id: clientId || "",
      redirect_uri: "http://127.0.0.1:19999/callback",
      code_verifier: verifier
    }).toString());
    const oauthToken = tokenResponse.json && tokenResponse.json.access_token;
    const oauthMcp = await request("POST", "/mcp", oauthToken, { jsonrpc: "2.0", id: 4, method: "tools/list", params: {} });
    const oauthWriteComment = await request("POST", "/mcp", oauthToken, {
      jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "create_comment", arguments: { body: "OAuth 写入评论", designId: "mcp-design" } }
    });
    const oauthWriteCommentData = oauthWriteComment.json && oauthWriteComment.json.result && JSON.parse(oauthWriteComment.json.result.content[0].text);
    const remoteWriteComment = await request("POST", "/mcp", writeToken, {
      jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "create_comment", arguments: { body: "MCP 写入评论", designId: "mcp-design" } }
    });
    const remoteWriteCommentData = remoteWriteComment.json && remoteWriteComment.json.result && JSON.parse(remoteWriteComment.json.result.content[0].text);
    const remoteReadDenied = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "create_comment", arguments: { body: "不应成功" } }
    });
    const importedDesign = Object.assign({}, design(), { id: "mcp-design-2", name: "MCP 导入设计稿" });
    const remoteImport = await request("POST", "/mcp", writeToken, {
      jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "import_design", arguments: { design: importedDesign } }
    });
    const remoteImportData = remoteImport.json && remoteImport.json.result && JSON.parse(remoteImport.json.result.content[0].text);
    const designsAfterImport = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "list_designs", arguments: {} }
    });
    const designsAfterImportData = designsAfterImport.json && designsAfterImport.json.result && JSON.parse(designsAfterImport.json.result.content[0].text);
    const sliceStart = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "create_slice_job", arguments: { designId: "mcp-design", mode: "board", renderMode: "plate", scales: [1] } }
    });
    const sliceStartData = sliceStart.json && sliceStart.json.result && JSON.parse(sliceStart.json.result.content[0].text);
    const sliceGet = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "get_slice_job", arguments: { jobId: sliceStartData && sliceStartData.jobId } }
    });
    const sliceGetData = sliceGet.json && sliceGet.json.result && JSON.parse(sliceGet.json.result.content[0].text);
    const versionImport = await request("POST", "/mcp", writeToken, {
      jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "import_design", arguments: { design: Object.assign({}, design(), { name: "MCP 测试设计稿 v2" }) } }
    });
    const versions = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "list_design_versions", arguments: { designId: "mcp-design" } }
    });
    const versionsData = versions.json && versions.json.result && JSON.parse(versions.json.result.content[0].text);
    const versionNo = versionsData && versionsData.versions && versionsData.versions[0] && versionsData.versions[0].versionNo;
    const versionGet = await request("POST", "/mcp", apiToken, {
      jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "get_design_version", arguments: { designId: "mcp-design", versionNo } }
    });
    const versionGetData = versionGet.json && versionGet.json.result && JSON.parse(versionGet.json.result.content[0].text);
    const versionRestore = await request("POST", "/mcp", writeToken, {
      jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "restore_design_version", arguments: { designId: "mcp-design", versionNo } }
    });
    const versionRestoreData = versionRestore.json && versionRestore.json.result && JSON.parse(versionRestore.json.result.content[0].text);
    const shareSave = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 16, method: "tools/call", params: { name: "save_share", arguments: { allowDownload: true, allowVersions: true } }
    });
    const shareSaveData = shareSave.json && shareSave.json.result && JSON.parse(shareSave.json.result.content[0].text);
    const shareGet = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 17, method: "tools/call", params: { name: "get_share", arguments: {} }
    });
    const shareGetData = shareGet.json && shareGet.json.result && JSON.parse(shareGet.json.result.content[0].text);
    const shareDelete = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 18, method: "tools/call", params: { name: "delete_share", arguments: {} }
    });
    const shareDeleteData = shareDelete.json && shareDelete.json.result && JSON.parse(shareDelete.json.result.content[0].text);
    const tokenCreate = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 19, method: "tools/call", params: { name: "create_token", arguments: { name: "MCP child", scopes: ["read"] } }
    });
    const tokenCreateData = tokenCreate.json && tokenCreate.json.result && JSON.parse(tokenCreate.json.result.content[0].text);
    const tokenList = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 20, method: "tools/call", params: { name: "list_tokens", arguments: {} }
    });
    const tokenListData = tokenList.json && tokenList.json.result && JSON.parse(tokenList.json.result.content[0].text);
    const tokenRevoke = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 21, method: "tools/call", params: { name: "revoke_token", arguments: { tokenId: tokenCreateData && tokenCreateData.record && tokenCreateData.record.id } }
    });
    const webhookSave = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 22, method: "tools/call", params: { name: "save_webhook", arguments: { url: "http://127.0.0.1:9/lantu-hook", secret: "mcp-test-secret", events: ["comment.created"], enabled: true } }
    });
    const webhookSaveData = webhookSave.json && webhookSave.json.result && JSON.parse(webhookSave.json.result.content[0].text);
    const webhookGet = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 23, method: "tools/call", params: { name: "get_webhook", arguments: {} }
    });
    const webhookGetData = webhookGet.json && webhookGet.json.result && JSON.parse(webhookGet.json.result.content[0].text);
    const webhookDelete = await request("POST", "/mcp", manageToken, {
      jsonrpc: "2.0", id: 24, method: "tools/call", params: { name: "delete_webhook", arguments: {} }
    });
    const webhookDeleteData = webhookDelete.json && webhookDelete.json.result && JSON.parse(webhookDelete.json.result.content[0].text);

    results.checks = {
      initialize: init.result && init.result.serverInfo && init.result.serverInfo.name === "lantu" &&
        init.result.protocolVersion === "2024-11-05",
      toolList: ["list_projects", "get_project", "list_designs", "get_project_overview", "get_design_summary", "get_design", "get_delivery", "list_comments", "get_components", "list_files", "get_slice_job", "import_design", "create_slice_job", "create_comment"]
        .every((name) => toolNames.includes(name)),
      listProjects: projects && projects.projects && projects.projects[0] && projects.projects[0].id === "mcp-proj",
      overview: overview && overview.project && overview.project.id === "mcp-proj" && overview.counts && overview.counts.designs === 1 && overview.counts.comments >= 1,
      listDesigns: designs && designs.designs && designs.designs.length === 1 && designs.designs[0].id === "mcp-design",
      summary: Boolean(summary && summary.design && summary.design.id === "mcp-design" &&
        summary.boards && summary.boards.length === 1 && summary.checklist && summary.checklist.totals),
      delivery: Boolean(delivery && delivery.design && delivery.design.id === "mcp-design" && delivery.boards.length === 1),
      comments: Boolean(comments && comments.total >= 1 && comments.comments[0].body === "检查按钮间距"),
      components: Boolean(components && Array.isArray(components.components)),
      unknownTool: Boolean((unknown.result && unknown.result.isError === true) || (unknown.error && unknown.error.code === -32602)),
      remoteAuth: remoteUnauthorized.status === 401 && remoteInit.status === 200 &&
        remoteInit.json && remoteInit.json.result && remoteInit.json.result.serverInfo.name === "lantu",
      remoteTools: remoteTools.status === 200 && remoteTools.json.result.tools.length >= 8,
      remoteDesigns: remoteDesigns.status === 200 && remoteDesigns.json.result &&
        JSON.parse(remoteDesigns.json.result.content[0].text).designs[0].id === "mcp-design",
      remoteMethods: remoteDelete.status === 204 && remoteGet.status === 405,
      remoteAuthMetadata: remoteUnauthorized.status === 401 &&
        String(remoteUnauthorized.headers["www-authenticate"] || "").includes("oauth-protected-resource"),
      oauthMetadata: protectedMeta.status === 200 &&
        String(protectedMeta.json.resource || "").endsWith("/mcp") &&
        authMeta.status === 200 &&
        String(authMeta.json.authorization_endpoint || "").endsWith("/oauth/authorize") &&
        String(authMeta.json.token_endpoint || "").endsWith("/oauth/token"),
      oauthRegistration: registration.status === 201 && Boolean(clientId) &&
        Array.isArray(registration.json.redirect_uris),
      oauthAuthorizePage: loginPage.status === 200 && loginPage.text.includes("登录蓝兔") &&
        consent.status === 200 && consent.text.includes("授权 MCP 客户端") && consent.text.includes("write"),
      oauthApproval: approval.status === 200 && Boolean(redirect) && redirect.searchParams.get("state") === "test-state" && Boolean(code),
      oauthToken: tokenResponse.status === 200 && String(oauthToken || "").startsWith("ytk_"),
      oauthMcpAccess: oauthMcp.status === 200 && oauthMcp.json && oauthMcp.json.result &&
        oauthMcp.json.result.tools.length >= 12,
      oauthScopedWrite: oauthWriteComment.status === 200 && oauthWriteComment.json && oauthWriteComment.json.result &&
        oauthWriteComment.json.result.isError === false &&
        oauthWriteCommentData && oauthWriteCommentData.comment && oauthWriteCommentData.comment.body === "OAuth 写入评论",
      writeComment: remoteWriteComment.status === 200 && remoteWriteComment.json && remoteWriteComment.json.result &&
        remoteWriteComment.json.result.isError === false &&
        remoteWriteCommentData && remoteWriteCommentData.comment && remoteWriteCommentData.comment.body === "MCP 写入评论",
      readTokenDeniedWrite: remoteReadDenied.json && remoteReadDenied.json.result &&
        remoteReadDenied.json.result.isError === true &&
        String(remoteReadDenied.json.result.content[0].text).includes("写入权限"),
      writeImport: remoteImport.json && remoteImport.json.result &&
        remoteImport.json.result.isError === false &&
        remoteImportData && remoteImportData.design && remoteImportData.design.id === "mcp-design-2",
      designsAfterImport: designsAfterImportData && designsAfterImportData.designs.some((item) => item.id === "mcp-design-2"),
      sliceTools: Boolean(sliceStartData && sliceStartData.jobId) &&
        Boolean(sliceGetData && sliceGetData.jobId === sliceStartData.jobId),
      versionTools: versionImport.json && versionImport.json.result && versionImport.json.result.isError === false &&
        Boolean(versionNo) && versionGetData && versionGetData.version && versionGetData.design &&
        versionRestoreData && versionRestoreData.restoredFrom === versionNo,
      shareTools: shareSaveData && shareSaveData.share && shareSaveData.share.token &&
        shareGetData && shareGetData.share && shareGetData.share.token === shareSaveData.share.token &&
        shareDeleteData && shareDeleteData.removed === true,
      tokenTools: tokenCreateData && tokenCreateData.token && tokenCreateData.record && tokenCreateData.record.id &&
        tokenListData && tokenListData.tokens.some((item) => item.id === tokenCreateData.record.id) &&
        tokenRevoke.json && tokenRevoke.json.result && tokenRevoke.json.result.isError === false,
      webhookTools: webhookSaveData && webhookSaveData.webhook && webhookSaveData.webhook.enabled &&
        webhookGetData && webhookGetData.webhook && webhookGetData.webhook.enabled &&
        webhookDeleteData && webhookDeleteData.removed === true
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    if (local && local.child) local.child.kill();
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
