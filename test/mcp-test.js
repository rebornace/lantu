/* Local stdio MCP and remote /mcp smoke test. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const readline = require("readline");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-mcp-"));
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
    WEBHOOK_ALLOW_PRIVATE: "1",
    /* a second account joins the project below; registration has to stay open for it */
    OPEN_REGISTRATION: "1"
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

/* One call of a tool over the remote /mcp, with what came back taken apart:
   whether the tool said it failed, its words, and the JSON it answered. */
function remoteTool(token) {
  let nextId = 100;
  return async (name, args) => {
    const reply = await request("POST", "/mcp", token, { jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args || {} } });
    const result = reply.json && reply.json.result;
    const text = result && result.content && result.content[0] && result.content[0].text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
    return { status: reply.status, isError: Boolean((result && result.isError) || (reply.json && reply.json.error)), text: String(text || (reply.json && reply.json.error && reply.json.error.message) || ""), data };
  };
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
    const promptsListed = await local.call("prompts/list");
    const promptNames = (promptsListed.result && promptsListed.result.prompts || []).map((prompt) => prompt.name);
    const promptText = await local.call("prompts/get", { name: "implement_design", arguments: { designId: "mcp-design" } });
    const promptUnknown = await local.call("prompts/get", { name: "nope" });
    const remotePrompts = await request("POST", "/mcp", apiToken, { jsonrpc: "2.0", id: 5, method: "prompts/list", params: {} });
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

    /* Files through the tools: bytes carried as base64, bytes fetched from a URL, the record and the list, the
       bytes read back as base64, and the same bytes sent twice kept once. A page-shaped stream upload and
       download go through the same API. Read-only and write-only tokens are refused where they should be. */
    const as = (token) => remoteTool(token);
    const plainTokenRes = await request("POST", "/api/projects/mcp-proj/tokens", session, { name: "MCP plain" });
    const plainToken = plainTokenRes.json.token;
    const fileText = "蓝兔原始文件测试\n";
    const fileBase64 = Buffer.from(fileText, "utf8").toString("base64");
    const fileUpload = await as(writeToken)("upload_file", { name: "原始文件.txt", contentBase64: fileBase64, kind: "doc", meta: { note: "测试" } });
    const fileUploadData = fileUpload.data;
    const fileId = fileUploadData && fileUploadData.file && fileUploadData.file.id;
    const fileDuplicate = await as(writeToken)("upload_file", { name: "副本.txt", contentBase64: fileBase64 });
    const fileGet = await as(apiToken)("get_file", { fileId });
    const fileList = await as(apiToken)("list_files");
    const fileDownload = await as(manageToken)("download_file", { fileId });
    const uploadDenied = await as(apiToken)("upload_file", { name: "x.txt", contentBase64: fileBase64 });
    const downloadDenied = await as(plainToken)("download_file", { fileId });
    const deleteDenied = await as(writeToken)("delete_file", { fileId });
    const v1Base64 = await request("GET", "/api/v1/projects/mcp-proj/files/" + encodeURIComponent(fileId || "") + "/content?as=base64", apiToken);
    const v1BadContent = await request("POST", "/api/v1/projects/mcp-proj/files", writeToken, { name: "坏文件.txt", contentBase64: "not base64!" });
    const rawUpload = await rawRequest("POST", "/api/v1/projects/mcp-proj/files", {
      authorization: "Bearer " + writeToken,
      "x-file-name": Buffer.from("接口上传.txt", "utf8").toString("base64url"),
      "x-file-kind": "doc",
      "x-file-boards": "0",
      "x-file-meta": Buffer.from(JSON.stringify({ from: "api" }), "utf8").toString("base64url")
    }, "来自接口的字节");
    const rawFileId = rawUpload.json && rawUpload.json.file && rawUpload.json.file.id;
    const rawDownload = await rawRequest("GET", "/api/v1/projects/mcp-proj/files/" + encodeURIComponent(rawFileId || "") + "/content", {
      authorization: "Bearer " + apiToken
    });
    let blobSource = null;
    let urlUpload = null;
    try {
      blobSource = http.createServer((req, res) => {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end("来自地址的内容");
      });
      await new Promise((resolve) => blobSource.listen(0, "127.0.0.1", resolve));
      const blobPort = blobSource.address().port;
      urlUpload = await as(writeToken)("upload_file", {
        url: "http://127.0.0.1:" + blobPort + "/remote-file.txt",
        kind: "doc"
      });
      await new Promise((resolve) => blobSource.close(resolve));
      blobSource = null;
    } catch (error) {
      if (blobSource) try { blobSource.close(); } catch (closeError) { /* ignore */ }
      throw error;
    }
    const fileDelete = await as(manageToken)("delete_file", { fileId });
    const afterDelete = await as(apiToken)("get_file", { fileId });

    /* The life of a comment through the tools: made, read, found by status and by design, changed, resolved,
       reopened, given a reviewer and approved; and what is refused — a read-only token, changing the words of
       someone else, approving or naming a reviewer where approval is off, a comment that is not there. A comment
       made by a tool reaches the project as one made in the page does. */
    const second = await request("POST", "/api/auth/register", "", { account: "second@example.com", password: "a second password", name: "第二位成员" });
    const secondSession = second.json.token;
    const secondId = second.json.user.id;
    await request("POST", "/api/teams/" + owner.json.team.id + "/members", session, { account: "second@example.com", role: "member" });
    await request("POST", "/api/projects/mcp-proj/members", session, { userId: secondId, role: "editor" });
    /* and a third, who is not named: the project as a whole hears of the comment */
    const third = await request("POST", "/api/auth/register", "", { account: "third@example.com", password: "a third password", name: "第三位成员" });
    const thirdSession = third.json.token;
    await request("POST", "/api/teams/" + owner.json.team.id + "/members", session, { account: "third@example.com", role: "member" });
    await request("POST", "/api/projects/mcp-proj/members", session, { userId: third.json.user.id, role: "editor" });
    const theirs = await request("POST", "/api/projects/mcp-proj/comments", secondSession, { body: "成员从页面留的话", designId: "mcp-design" });
    const theirsId = theirs.json && theirs.json.comment && theirs.json.comment.id;
    const ownerId = owner.json.user.id;

    const made = await as(writeToken)("create_comment", { body: "Agent 留言", designId: "mcp-design", mentions: ["第二位成员"] });
    const mine = made.data && made.data.comment;
    const mineId = mine && mine.id;
    const got = await as(writeToken)("get_comment", { commentId: mineId });
    const openOnDesign = await as(apiToken)("list_comments", { status: "open", designId: "mcp-design" });
    const resolvedNow = await as(apiToken)("list_comments", { status: "resolved" });
    const newestTwo = await as(apiToken)("list_comments", { limit: 2 });
    const edited = await as(writeToken)("update_comment", { commentId: mineId, body: "Agent 改过的留言" });
    const editTheirs = await as(writeToken)("update_comment", { commentId: theirsId, body: "想改别人的话" });
    const readOnly = await as(apiToken)("resolve_comment", { commentId: mineId });
    const resolved = await as(writeToken)("resolve_comment", { commentId: mineId });
    const reopened = await as(writeToken)("reopen_comment", { commentId: mineId });
    const approveOff = await as(writeToken)("approve_comment", { commentId: mineId });
    const reviewerOff = await as(writeToken)("assign_reviewer", { commentId: mineId, reviewerId: secondId });
    await request("PATCH", "/api/projects/mcp-proj", session, { approvalEnabled: true });
    const reviewerSet = await as(writeToken)("assign_reviewer", { commentId: mineId, reviewerId: secondId });
    const approved = await as(manageToken)("approve_comment", { commentId: mineId });
    const missing = await as(writeToken)("get_comment", { commentId: "cmt_nope" });
    const reviewerTold = await request("GET", "/api/notifications", secondSession);
    const projectTold = await request("GET", "/api/notifications", thirdSession);
    const commentPath = "/api/v1/projects/mcp-proj/comments/" + encodeURIComponent(mineId || "");
    const v1Get = await request("GET", commentPath, writeToken);
    const v1PatchByReader = await request("PATCH", commentPath, apiToken, { resolved: false });
    const v1BadStatus = await request("GET", "/api/v1/projects/mcp-proj/comments?status=archived", apiToken);
    const v1EditTheirs = await request("PATCH", "/api/v1/projects/mcp-proj/comments/" + encodeURIComponent(theirsId || ""), writeToken, { body: "想改别人的话" });

    /* A token that stands for the person, with the scopes asked for: making a project is not something a
       token made for one project can do. The consent flow again, with the owner agreeing. */
    async function personTokenWith(scopes) {
      const wanted = scopes.split(" ");
      const registered = await request("POST", "/oauth/register", "", {
        client_name: "MCP Test Client (manage)",
        redirect_uris: ["http://127.0.0.1:19999/callback"]
      });
      const personVerifier = crypto.randomBytes(32).toString("base64url");
      const form = {
        response_type: "code",
        client_id: (registered.json && registered.json.client_id) || "",
        redirect_uri: "http://127.0.0.1:19999/callback",
        code_challenge: crypto.createHash("sha256").update(personVerifier).digest("base64url"),
        code_challenge_method: "S256",
        state: "person-state",
        scope: scopes
      };
      const query = new URLSearchParams(form).toString();
      await rawRequest("GET", "/oauth/authorize?" + query, { cookie: "yt_session=" + session });
      const agreed = await rawRequest("POST", "/oauth/authorize/approve", {
        cookie: "yt_session=" + session,
        "content-type": "application/json"
      }, Object.assign({}, form, { scopes: wanted }));
      const personCode = agreed.json && agreed.json.redirect ? new URL(agreed.json.redirect).searchParams.get("code") : "";
      const exchanged = await rawRequest("POST", "/oauth/token", {
        "content-type": "application/x-www-form-urlencoded"
      }, new URLSearchParams({
        grant_type: "authorization_code",
        code: personCode || "",
        client_id: form.client_id,
        redirect_uri: form.redirect_uri,
        code_verifier: personVerifier
      }).toString());
      return exchanged.json && exchanged.json.access_token;
    }

    /* The life of a project through the tools: made, read, changed, copied, starred and removed; and what is
       refused — a token made for one project cannot make a project, a read-only or write-only token cannot change
       or remove one, a project without a name. What the tools made is in the page's list and audit as if the
       page had made it. */
    const personToken = await personTokenWith("read write manage");
    const person = as(personToken);
    const projectMade = await person("create_project", { name: "Agent 新建的项目", category: "web", cover: "web" });
    const madeId = projectMade.data && projectMade.data.project && projectMade.data.project.id;
    const projectRead = await person("get_project", { projectId: madeId });
    const projectChanged = await person("update_project", { projectId: madeId, name: "Agent 改过的项目", folder: "app", approvalEnabled: true });
    const projectCopied = await person("copy_project", { projectId: "mcp-proj", name: "Agent 复制的项目" });
    const copyId = projectCopied.data && projectCopied.data.project && projectCopied.data.project.id;
    const copyDesigns = await person("list_designs", { projectId: copyId });
    const starred = await person("star_project", { projectId: madeId });
    const unstarred = await person("unstar_project", { projectId: madeId });
    const projectRemoved = await person("delete_project", { projectId: copyId });
    const goneAfter = await person("get_project", { projectId: copyId });
    const projectTokenMakes = await as(manageToken)("create_project", { name: "不该成功" });
    const readerChanges = await as(apiToken)("update_project", { name: "不该成功" });
    const writerRemoves = await as(writeToken)("delete_project", {});
    const nameless = await person("create_project", {});
    const v1PersonList = await request("GET", "/api/v1/projects", personToken);
    const v1ProjectTokenMakes = await request("POST", "/api/v1/projects", manageToken, { name: "不该成功" });
    const v1ProjectTokenChanges = await request("PATCH", "/api/v1/projects/mcp-proj", manageToken, { name: "项目管理员改的名字" });
    const v1ReaderChanges = await request("PATCH", "/api/v1/projects/mcp-proj", apiToken, { name: "不该成功" });
    const v1WriterRemoves = await request("DELETE", "/api/v1/projects/mcp-proj", writeToken);
    const v1BadCover = await request("POST", "/api/v1/projects", personToken, { name: "坏封面", cover: "https://example.com/a.png" });
    const v1Nameless = await request("POST", "/api/v1/projects", personToken, { name: "  " });
    await request("PATCH", "/api/projects/mcp-proj", session, { name: "MCP 项目" });
    const pageList = await request("GET", "/api/projects", session);
    const pageAudit = await request("GET", "/api/teams/" + owner.json.team.id + "/audit?limit=200", session);

    results.projectLife = {
      made: { isError: projectMade.isError, text: projectMade.isError ? projectMade.text : "" },
      changed: projectChanged.isError ? projectChanged.text : "",
      copied: projectCopied.isError ? projectCopied.text : "",
      removed: projectRemoved.isError ? projectRemoved.text : "",
      projectTokenMakes: projectTokenMakes.text,
      readerChanges: readerChanges.text,
      writerRemoves: writerRemoves.text,
      nameless: nameless.text,
      v1: {
        personList: v1PersonList.status,
        projectTokenMakes: v1ProjectTokenMakes.status,
        projectTokenChanges: v1ProjectTokenChanges.status,
        readerChanges: v1ReaderChanges.status,
        writerRemoves: v1WriterRemoves.status,
        badCover: v1BadCover.status,
        nameless: v1Nameless.status
      }
    };

    /* An account token made in the page, used through the tools as an agent would: it makes a project, sees and
       makes tokens of the account, and what it made works until it is revoked by a tool. */
    const accountMade = await request("POST", "/api/me/tokens", session, { name: "Agent 的账号令牌", scopes: ["read", "write", "manage"] });
    const accountToken = accountMade.json && accountMade.json.token;
    const agent = as(accountToken);
    const agentProject = await agent("create_project", { name: "Agent 用账号令牌建的项目" });
    const agentProjectId = agentProject.data && agentProject.data.project && agentProject.data.project.id;
    const accountTokens = await agent("list_account_tokens");
    const agentChild = await agent("create_account_token", { name: "给 CI 的", scopes: ["read", "write"] });
    const agentTooMuch = await agent("create_account_token", { name: "不该拿到下载", scopes: ["read", "download"] });
    const agentChildId = agentChild.data && agentChild.data.record && agentChild.data.record.id;
    const agentChildRevoked = await agent("revoke_account_token", { tokenId: agentChildId });
    const projectTokenLists = await as(manageToken)("list_account_tokens");

    results.accountTokens = {
      project: agentProject.isError ? agentProject.text : "",
      listed: accountTokens.isError ? accountTokens.text : "",
      child: agentChild.isError ? agentChild.text : "",
      tooMuch: agentTooMuch.isError ? agentTooMuch.text : "",
      revoked: agentChildRevoked.isError ? agentChildRevoked.text : "",
      projectTokenLists: projectTokenLists.text
    };

    /* Folders, the bin, search and resources through the tools: a folder made, one inside it, renamed; a folder
       cannot go into its own child and needs a name; a folder removed leaves its project, which moves up. The
       copy removed earlier comes back from the bin, then is cleared out for good. A search from the account, from
       one project, and by a token made for one project; the resources of the designs. */
    const foldersEmpty = await person("list_folders");
    const folderA = await person("create_folder", { name: "Agent 的文件夹" });
    const folderAId = folderA.data && folderA.data.folder && folderA.data.folder.id;
    await person("update_project", { projectId: madeId, folder: folderAId });
    const folderB = await person("create_folder", { name: "子文件夹", parentId: folderAId });
    const folderBId = folderB.data && folderB.data.folder && folderB.data.folder.id;
    const folderRenamed = await person("update_folder", { folderId: folderBId, name: "改名的子文件夹" });
    const folderCycle = await person("update_folder", { folderId: folderAId, parentId: folderBId });
    const folderNameless = await person("create_folder", { name: "   " });
    const v1FolderNameless = await request("POST", "/api/v1/folders", accountToken, { name: "   " });
    const foldersNow = await person("list_folders");
    const folderDeleted = await person("delete_folder", { folderId: folderAId });
    const foldersAfter = await person("list_folders");
    const projectAfterFolder = await person("get_project", { projectId: madeId });

    const trashListed = await person("list_trash");
    const restored = await person("restore_project", { projectId: copyId });
    const restoredRead = await person("list_designs", { projectId: copyId });
    const trashWithout = await person("list_trash");
    const removedAgain = await person("delete_project", { projectId: copyId });
    const purged = await person("purge_project", { projectId: copyId });
    const purgedAgain = await person("purge_project", { projectId: copyId });
    const projectTokenBins = await as(manageToken)("list_trash");
    const v1Trash = await request("GET", "/api/v1/trash", accountToken);
    const v1FolderByProjectToken = await request("GET", "/api/v1/folders", manageToken);

    const searchAll = await person("search", { query: "MCP" });
    const searchInProject = await person("search", { query: "首页", projectId: "mcp-proj" });
    const searchByProjectToken = await as(apiToken)("search", { query: "蓝兔" });
    const searchOtherProject = await as(apiToken)("search", { query: "蓝兔", projectId: madeId });
    const v1SearchPage = await request("GET", "/api/v1/search?q=MCP&limit=1", accountToken);
    const resources = await person("get_resources");
    const v1Resources = await request("GET", "/api/v1/resources", accountToken);

    results.accountWork = {
      foldersEmpty: foldersEmpty.isError ? foldersEmpty.text : "",
      folderA: folderA.isError ? folderA.text : "",
      folderB: folderB.isError ? folderB.text : "",
      folderRenamed: folderRenamed.isError ? folderRenamed.text : "",
      folderCycle: folderCycle.isError ? folderCycle.text : "",
      folderNameless: folderNameless.isError ? folderNameless.text : "",
      folderDeleted: folderDeleted.isError ? folderDeleted.text : "",
      trashListed: trashListed.isError ? trashListed.text : "",
      restored: restored.isError ? restored.text : "",
      purged: purged.isError ? purged.text : "",
      purgedAgain: purgedAgain.isError ? purgedAgain.text : "",
      projectTokenBins: projectTokenBins.text,
      searchAll: searchAll.isError ? searchAll.text : "",
      searchInProject: searchInProject.isError ? searchInProject.text : "",
      searchByProjectToken: searchByProjectToken.isError ? searchByProjectToken.text : "",
      searchOtherProject: searchOtherProject.isError ? searchOtherProject.text : "",
      resources: resources.isError ? resources.text : "",
      v1: { trash: v1Trash.status, foldersByProjectToken: v1FolderByProjectToken.status, folderNameless: v1FolderNameless.status, searchPage: v1SearchPage.status, resources: v1Resources.status }
    };

    /* Teams through the tools: an account token with team scope lists and makes a team, changes its settings,
       its members, groups, invitations, join links, join requests, reads the access matrix and audit and passes
       ownership on. A token without team scope, a project token and a plain member are refused; a revoked join
       link stops working. The same v1 routes behave the same. */
    const teamTokenMade = await request("POST", "/api/me/tokens", session, { name: "Agent 团队令牌", scopes: ["read", "write", "manage", "team"] });
    const teamToken = teamTokenMade.json && teamTokenMade.json.token;
    const secondTeamTokenMade = await request("POST", "/api/me/tokens", secondSession, { name: "第二位成员团队令牌", scopes: ["read", "team"] });
    const secondTeamToken = secondTeamTokenMade.json && secondTeamTokenMade.json.token;
    const thirdTeamTokenMade = await request("POST", "/api/me/tokens", thirdSession, { name: "第三位成员团队令牌", scopes: ["read", "team"] });
    const thirdTeamToken = thirdTeamTokenMade.json && thirdTeamTokenMade.json.token;
    const teamAgent = as(teamToken);
    const teamListed = await teamAgent("list_teams");
    const teamNeedsScope = await as(personToken)("create_team", { name: "不该成功" });
    const teamByProjectToken = await as(manageToken)("list_teams");
    const v1TeamsByProjectToken = await request("GET", "/api/v1/teams", manageToken);
    const v1TeamsByAccount = await request("GET", "/api/v1/teams", accountToken);
    const teamCreated = await teamAgent("create_team", { name: "Agent 新建团队" });
    const newTeamId = teamCreated.data && teamCreated.data.team && teamCreated.data.team.id;
    const newTeam = await teamAgent("get_team", { teamId: newTeamId });
    const teamUpdated = await teamAgent("update_team", { teamId: newTeamId, name: "Agent 改名的团队", joinApproval: true });
    const teamInvited = await teamAgent("invite_team_member", { teamId: newTeamId, account: "second@example.com", role: "viewer" });
    const memberRoleChanged = await teamAgent("update_team_member_role", { teamId: newTeamId, userId: secondId, role: "member" });
    const memberCannotUpdate = await as(secondTeamToken)("update_team", { teamId: newTeamId, name: "成员不能改" });
    const groupOne = await teamAgent("create_team_group", { teamId: newTeamId, name: "设计组" });
    const groupTwo = await teamAgent("create_team_group", { teamId: newTeamId, name: "研发组" });
    const g1 = groupOne.data && groupOne.data.group && groupOne.data.group.id;
    const g2 = groupTwo.data && groupTwo.data.group && groupTwo.data.group.id;
    const groupRenamed = await teamAgent("rename_team_group", { teamId: newTeamId, groupId: g2, name: "研发二组" });
    const groupsSet = await teamAgent("set_team_member_groups", { teamId: newTeamId, userId: secondId, groupIds: [g1, g2] });
    const groupsNow = await teamAgent("list_team_groups", { teamId: newTeamId });
    const membersNow = await teamAgent("list_team_members", { teamId: newTeamId });
    const groupDeleted = await teamAgent("delete_team_group", { teamId: newTeamId, groupId: g2 });
    const pendingInvite = await teamAgent("invite_team_member", { teamId: newTeamId, account: "future@example.com", role: "viewer" });
    const invitesNow = await teamAgent("list_team_invites", { teamId: newTeamId });
    const inviteCancelled = await teamAgent("cancel_team_invite", { teamId: newTeamId, inviteId: pendingInvite.data && pendingInvite.data.invite && pendingInvite.data.invite.id });
    const linkMade = await teamAgent("create_team_join_link", { teamId: newTeamId, role: "viewer", expiresInDays: 3 });
    const linkId = linkMade.data && linkMade.data.link && linkMade.data.link.id;
    const linkToken = linkMade.data && linkMade.data.link && linkMade.data.link.token;
    const linksNow = await teamAgent("list_team_join_links", { teamId: newTeamId });
    const previewed = await teamAgent("preview_join_link", { token: linkToken });
    const thirdAccepted = await as(thirdTeamToken)("accept_join_link", { token: linkToken });
    const joinRequestId = thirdAccepted.data && thirdAccepted.data.requestId;
    const requestsNow = await teamAgent("list_team_join_requests", { teamId: newTeamId });
    const approvedJoin = await teamAgent("approve_team_join_request", { teamId: newTeamId, requestId: joinRequestId });
    const afterApproveMembers = await teamAgent("list_team_members", { teamId: newTeamId });
    const removedThird = await teamAgent("remove_team_member", { teamId: newTeamId, userId: third.json.user.id });
    const joinedDirect = await as(thirdTeamToken)("join_team", { teamId: newTeamId });
    const joinedRequestId = joinedDirect.data && joinedDirect.data.requestId;
    const rejectedJoin = await teamAgent("reject_team_join_request", { teamId: newTeamId, requestId: joinedRequestId });
    const linkRevoked = await teamAgent("revoke_team_join_link", { teamId: newTeamId, linkId });
    const stalePreview = await teamAgent("preview_join_link", { token: linkToken });
    const access = await teamAgent("get_team_access", { teamId: newTeamId });
    const teamAudit = await teamAgent("get_team_audit", { teamId: newTeamId, limit: 200 });
    const teamAuditKinds = await teamAgent("get_team_audit", { teamId: newTeamId, kind: "team.created" });
    const transferred = await teamAgent("transfer_team_owner", { teamId: newTeamId, userId: secondId });
    const afterTransfer = await as(secondTeamToken)("get_team", { teamId: newTeamId });
    const teamAuditNoScope = await as(personToken)("get_team_audit", { teamId: newTeamId });
    const v1Team = await request("GET", "/api/v1/teams/" + encodeURIComponent(newTeamId || ""), teamToken);
    const v1TeamPatch = await request("PATCH", "/api/v1/teams/" + encodeURIComponent(newTeamId || ""), teamToken, { name: "Agent 改名的团队" });
    const v1TeamForbidden = await request("PATCH", "/api/v1/teams/" + encodeURIComponent(newTeamId || ""), personToken, { name: "越权" });
    const v1TeamProjectToken = await request("GET", "/api/v1/teams/" + encodeURIComponent(newTeamId || ""), manageToken);

    results.teamWork = {
      listed: teamListed.isError ? teamListed.text : "",
      needsScope: teamNeedsScope.text,
      byProjectToken: teamByProjectToken.text,
      created: teamCreated.isError ? teamCreated.text : "",
      updated: teamUpdated.isError ? teamUpdated.text : "",
      memberCannotUpdate: memberCannotUpdate.text,
      groupsNow: groupsNow.isError ? groupsNow.text : "",
      membersNow: membersNow.isError ? membersNow.text : "",
      join: {
        accepted: thirdAccepted.isError ? thirdAccepted.text : "",
        direct: joinedDirect.isError ? joinedDirect.text : "",
        stale: stalePreview.text
      },
      auditTotal: teamAudit.data && teamAudit.data.total,
      v1: {
        byProjectToken: v1TeamsByProjectToken.status,
        byAccount: v1TeamsByAccount.status,
        team: v1Team.status,
        patch: v1TeamPatch.status,
        forbidden: v1TeamForbidden.status,
        projectToken: v1TeamProjectToken.status
      }
    };

    /* The inbox through the tools: list with unread count, mark one read, mark the rest read with no ids;
       a read-only account token may watch but not mark, a project token may not look at an account's inbox. */
    const readOnlyAccountMade = await request("POST", "/api/me/tokens", session, { name: "只读账号令牌", scopes: ["read"] });
    const readOnlyAccountToken = readOnlyAccountMade.json && readOnlyAccountMade.json.token;
    const inbox = await person("list_notifications");
    const inboxData = inbox.data || {};
    const unreadBefore = Number(inboxData.unread || 0);
    const noteId = Array.isArray(inboxData.notifications) && inboxData.notifications[0] && inboxData.notifications[0].id;
    const markedOne = await person("mark_notifications_read", { ids: [noteId] });
    const inboxAfterOne = await person("list_notifications");
    const markedAll = await person("mark_notifications_read", {});
    const inboxAfterAll = await person("list_notifications");
    const readOnlyList = await as(readOnlyAccountToken)("list_notifications");
    const readOnlyMark = await as(readOnlyAccountToken)("mark_notifications_read", {});
    const projectTokenInbox = await as(manageToken)("list_notifications");
    const v1Inbox = await request("GET", "/api/v1/notifications", accountToken);
    const v1InboxMark = await request("POST", "/api/v1/notifications/read", accountToken, { ids: [] });

    results.notifications = {
      list: inbox.isError ? inbox.text : "",
      markOne: markedOne.isError ? markedOne.text : "",
      markAll: markedAll.isError ? markedAll.text : "",
      readOnlyMark: readOnlyMark.text,
      projectToken: projectTokenInbox.text,
      v1: { list: v1Inbox.status, mark: v1InboxMark.status }
    };

    /* Project members through the tools: list with roles, add by id and by account, batch add and remove, change
       a role, leave on one's own with a write-scoped token, refuse a write-only token adding someone, keep the
       creator protected; the same v1 routes answer the same. */
    const secondAgentMade = await request("POST", "/api/me/tokens", secondSession, { name: "第二位成员写令牌", scopes: ["read", "write"] });
    const secondWriteToken = secondAgentMade.json && secondAgentMade.json.token;
    const membersBefore = await person("list_project_members", { projectId: "mcp-proj" });
    const memberAdd = await person("add_project_member", { projectId: "mcp-proj", userId: secondId, role: "viewer" });
    const memberRole = await person("update_project_member_role", { projectId: "mcp-proj", userId: secondId, role: "editor" });
    const memberBatchAdd = await person("add_project_members", { projectId: "mcp-proj", userIds: [secondId, "user_missing"], role: "editor" });
    const memberAddByAccount = await person("add_project_member", { projectId: "mcp-proj", account: "third@example.com", role: "viewer" });
    const memberBadRole = await person("update_project_member_role", { projectId: "mcp-proj", userId: secondId, role: "owner" });
    const memberWriteTokenDenied = await as(writeToken)("add_project_member", { projectId: "mcp-proj", userId: secondId, role: "editor" });
    const memberReadOnlyList = await as(apiToken)("list_project_members", { projectId: "mcp-proj" });
    const memberCreatorRemove = await person("remove_project_member", { projectId: "mcp-proj", userId: ownerId });
    const memberLeave = await as(secondWriteToken)("remove_project_member", { projectId: "mcp-proj", userId: secondId });
    const membersAfterLeave = await person("list_project_members", { projectId: "mcp-proj" });
    const memberBatchRemove = await person("remove_project_members", { projectId: "mcp-proj", userIds: [third.json.user.id, "user_missing"] });
    const membersAfterBatchRemove = await person("list_project_members", { projectId: "mcp-proj" });
    const memberReadd = await person("add_project_member", { projectId: "mcp-proj", account: "second@example.com", role: "editor" });
    const memberReaddThird = await person("add_project_member", { projectId: "mcp-proj", account: "third@example.com", role: "editor" });
    const v1Members = await request("GET", "/api/v1/projects/mcp-proj/members", apiToken);
    const v1MemberDenied = await request("POST", "/api/v1/projects/mcp-proj/members", apiToken, { userId: secondId, role: "editor" });
    const v1MemberBadRole = await request("PATCH", "/api/v1/projects/mcp-proj/members/" + secondId, manageToken, { role: "boss" });
    const v1MemberLeave = await request("DELETE", "/api/v1/projects/mcp-proj/members/" + secondId, secondWriteToken);
    const v1MemberRejoin = await request("POST", "/api/v1/projects/mcp-proj/members", manageToken, { account: "second@example.com", role: "editor" });
    const secondManageMade = await request("POST", "/api/me/tokens", secondSession, { name: "第二位成员管理令牌", scopes: ["read", "manage"] });
    const secondManageToken = secondManageMade.json && secondManageMade.json.token;
    const v1MemberLeaveManage = await request("DELETE", "/api/v1/projects/mcp-proj/members/" + secondId, secondManageToken);
    const v1MemberRejoinAgain = await request("POST", "/api/v1/projects/mcp-proj/members", manageToken, { account: "second@example.com", role: "editor" });

    results.projectMembers = {
      list: membersBefore.isError ? membersBefore.text : "",
      add: memberAdd.isError ? memberAdd.text : "",
      role: memberRole.isError ? memberRole.text : "",
      batchAdd: memberBatchAdd.isError ? memberBatchAdd.text : "",
      addByAccount: memberAddByAccount.isError ? memberAddByAccount.text : "",
      badRole: memberBadRole.text,
      writeTokenDenied: memberWriteTokenDenied.text,
      readOnlyList: memberReadOnlyList.isError ? memberReadOnlyList.text : "",
      creatorRemove: memberCreatorRemove.text,
      leave: memberLeave.isError ? memberLeave.text : "",
      batchRemove: memberBatchRemove.isError ? memberBatchRemove.text : "",
      v1: {
        members: v1Members.status,
        denied: v1MemberDenied.status,
        badRole: v1MemberBadRole.status,
        leave: v1MemberLeave.status,
        rejoin: v1MemberRejoin.status,
        leaveManage: v1MemberLeaveManage.status,
        rejoinAgain: v1MemberRejoinAgain.status
      }
    };

    /* Designs, audit, slice downloads and webhook delivery controls through the tools: delete a design with a
       write token, read a project's audit (managers only), read slice cache and download slices as base64
       (download scope), test a webhook, list and resend a delivery, then clear the history. */
    const projectAudit = await as(manageToken)("get_project_audit", { limit: 10, kind: "project.created" });
    const projectAuditScopeDenied = await as(apiToken)("get_project_audit", { limit: 10 });
    const projectAuditDenied = await as(secondWriteToken)("get_project_audit", { projectId: "mcp-proj" });
    const designDeleted = await as(writeToken)("delete_design", { designId: "mcp-design-2" });
    const designDeleteDenied = await as(apiToken)("delete_design", { designId: "mcp-design-2" });
    const designsAfterDelete = await as(apiToken)("list_designs");
    const sliceCache = await as(apiToken)("get_slice_cache");
    let sliceJob = null;
    for (let i = 0; i < 50; i += 1) {
      const got = await as(manageToken)("get_slice_job", { jobId: sliceStartData && sliceStartData.jobId });
      if (!got.isError && got.data && got.data.status !== "pending" && got.data.status !== "running") { sliceJob = got.data; break; }
      await sleep(100);
    }
    const slicesArchived = sliceJob && sliceJob.status === "done"
      ? await as(manageToken)("download_slices", { jobId: sliceJob.jobId })
      : null;
    const firstSlice = sliceJob && sliceJob.manifest && Array.isArray(sliceJob.manifest.slices) ? sliceJob.manifest.slices[0] : null;
    const oneSlice = firstSlice
      ? await as(manageToken)("download_slice", { jobId: sliceJob.jobId, sliceId: firstSlice.id, scale: firstSlice.scale })
      : null;
    const slicesDenied = await as(plainToken)("download_slices", { jobId: sliceStartData.jobId });
    const v1SliceBase64 = await request("GET", "/api/v1/slice-jobs/" + encodeURIComponent(sliceStartData.jobId) + "/download?as=base64", manageToken);

    const hookSaved = await as(manageToken)("save_webhook", { url: "http://127.0.0.1:9/hook2", events: ["comment.created"], enabled: true });
    const hookTested = await as(manageToken)("test_webhook", {});
    const hookDeliveries = await as(manageToken)("list_webhook_deliveries", { limit: 5 });
    const hookDeliveryId = hookDeliveries.data && hookDeliveries.data.deliveries && hookDeliveries.data.deliveries[0] && hookDeliveries.data.deliveries[0].id;
    const hookResent = hookDeliveryId ? await as(manageToken)("resend_webhook_delivery", { deliveryId: hookDeliveryId }) : null;
    const hookCleared = await as(manageToken)("clear_webhook_deliveries", {});
    const hookDeliveriesAfter = await as(manageToken)("list_webhook_deliveries", { limit: 5 });
    const hookResendDenied = hookDeliveryId ? await as(apiToken)("resend_webhook_delivery", { deliveryId: hookDeliveryId }) : null;
    const hookDeletedAgain = await as(manageToken)("delete_webhook", {});

    results.designAndSlices = {
      audit: projectAudit.isError ? projectAudit.text : "",
      auditScopeDenied: projectAuditScopeDenied.text,
      auditDenied: projectAuditDenied.text,
      designDeleted: designDeleted.isError ? designDeleted.text : "",
      designDeleteDenied: designDeleteDenied.text,
      sliceCache: sliceCache.isError ? sliceCache.text : "",
      sliceJobStatus: sliceJob && sliceJob.status,
      slicesArchived: slicesArchived && (slicesArchived.isError ? slicesArchived.text : {
        fileName: slicesArchived.data && slicesArchived.data.fileName,
        contentPath: slicesArchived.data && slicesArchived.data.contentPath,
        first: String(slicesArchived.data && slicesArchived.data.contentBase64 || "").slice(0, 6)
      }),
      oneSlice: oneSlice && (oneSlice.isError ? oneSlice.text : {
        mime: oneSlice.data && oneSlice.data.mime,
        first: String(oneSlice.data && oneSlice.data.contentBase64 || "").slice(0, 8)
      }),
      slicesDenied: slicesDenied.text,
      v1SliceBase64: v1SliceBase64.status,
      hooks: {
        saved: hookSaved.isError ? hookSaved.text : "",
        tested: hookTested.isError ? hookTested.text : "",
        delivery: hookDeliveryId,
        resent: hookResent && (hookResent.isError ? hookResent.text : hookResent.data && hookResent.data.result && hookResent.data.result.event),
        cleared: hookCleared.isError ? hookCleared.text : "",
        denied: hookResendDenied && hookResendDenied.text,
        deleted: hookDeletedAgain.isError ? hookDeletedAgain.text : ""
      }
    };

    results.commentLife = {
      made: { isError: made.isError, text: made.isError ? made.text : "", status: mine && mine.status },
      editTheirs: editTheirs.text,
      readOnly: readOnly.text,
      approveOff: approveOff.text,
      reviewerOff: reviewerOff.text,
      missing: missing.text,
      v1: { get: v1Get.status, patchByReader: v1PatchByReader.status, badStatus: v1BadStatus.status, editTheirs: v1EditTheirs.status }
    };

    results.checks = {
      initialize: init.result && init.result.serverInfo && init.result.serverInfo.name === "lantu" &&
        init.result.protocolVersion === "2024-11-05" &&
        init.result.capabilities && init.result.capabilities.prompts && init.result.capabilities.tools,
      prompts: promptNames.includes("review_design_changes") && promptNames.includes("implement_design") &&
        promptNames.includes("sync_design_tokens") && promptNames.includes("triage_comments") &&
        promptText.result && promptText.result.messages && promptText.result.messages[0] &&
        promptText.result.messages[0].content && promptText.result.messages[0].content.text.includes("compare_screenshot") &&
        promptText.result.messages[0].content.text.includes("mcp-design") &&
        promptUnknown.error && promptUnknown.error.code === -32602 &&
        remotePrompts.status === 200 && remotePrompts.json && remotePrompts.json.result && remotePrompts.json.result.prompts.length === 4,
      toolList: ["list_projects", "get_project", "create_project", "update_project", "delete_project", "copy_project", "star_project", "unstar_project", "list_designs", "get_project_overview", "get_design_summary", "get_design", "get_delivery", "list_comments", "get_components", "list_files", "get_file", "upload_file", "download_file", "delete_file", "get_slice_job", "import_design", "create_slice_job", "create_comment",
        "get_comment", "update_comment", "resolve_comment", "reopen_comment", "approve_comment", "assign_reviewer",
        "render_region", "check_design_qa",
        "list_account_tokens", "create_account_token", "revoke_account_token",
        "list_folders", "create_folder", "update_folder", "delete_folder", "list_trash", "restore_project", "purge_project", "search", "get_resources",
        "list_project_members", "add_project_member", "add_project_members", "update_project_member_role",
        "remove_project_member", "remove_project_members",
        "get_project_audit", "delete_design", "get_slice_cache", "download_slices", "download_slice",
        "clear_webhook_deliveries", "resend_webhook_delivery",
        "list_notifications", "mark_notifications_read",
        "list_teams", "create_team", "get_team", "update_team", "transfer_team_owner",
        "list_team_members", "invite_team_member", "update_team_member_role", "remove_team_member", "set_team_member_groups",
        "list_team_groups", "create_team_group", "rename_team_group", "delete_team_group",
        "list_team_invites", "cancel_team_invite", "list_team_join_links", "create_team_join_link", "revoke_team_join_link",
        "preview_join_link", "accept_join_link", "join_team", "list_team_join_requests",
        "approve_team_join_request", "reject_team_join_request", "get_team_access", "get_team_audit"]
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
        String(remoteReadDenied.json.result.content[0].text).includes("写入权限") &&
        remoteReadDenied.json.result.content[1] &&
        JSON.parse(remoteReadDenied.json.result.content[1].text).code === "forbidden" &&
        JSON.parse(remoteReadDenied.json.result.content[1].text).status === 403,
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
        webhookDeleteData && webhookDeleteData.removed === true,
      fileTools: !fileUpload.isError && Boolean(fileId) && fileUploadData.file.name === "原始文件.txt" &&
        fileUploadData.file.kind === "doc" && fileUploadData.file.meta && fileUploadData.file.meta.note === "测试" &&
        !fileDuplicate.isError && fileDuplicate.data.file.id === fileId && fileDuplicate.data.duplicate === true &&
        !fileGet.isError && fileGet.data.file.id === fileId && fileGet.data.file.size === Buffer.byteLength(fileText) &&
        !fileList.isError && fileList.data.files.some((item) => item.id === fileId) &&
        !fileDownload.isError && fileDownload.data.contentBase64 === fileBase64 && fileDownload.data.file.id === fileId,
      fileRulesKept: uploadDenied.isError && uploadDenied.text.includes("写入权限") &&
        downloadDenied.isError && downloadDenied.text.includes("下载权限") &&
        deleteDenied.isError && deleteDenied.text.includes("管理权限") &&
        v1Base64.status === 200 && v1Base64.json.contentBase64 === fileBase64 &&
        v1BadContent.status === 400 && v1BadContent.json.error.code === "bad_content",
      fileUploadWays: rawUpload.status === 201 && Boolean(rawFileId) &&
        rawUpload.json.file.name === "接口上传.txt" && rawUpload.json.file.meta.from === "api" &&
        rawDownload.status === 200 && rawDownload.text === "来自接口的字节" &&
        String(rawDownload.headers["content-disposition"] || "").includes("attachment"),
      fileFromUrl: urlUpload && !urlUpload.isError && urlUpload.data.file &&
        urlUpload.data.file.name === "remote-file.txt" && urlUpload.data.file.size === Buffer.byteLength("来自地址的内容"),
      fileDeleted: !fileDelete.isError && fileDelete.data.ok === true && fileDelete.data.removedBlob === true &&
        afterDelete.isError && afterDelete.text.includes("文件不存在"),
      commentMade: !made.isError && Boolean(mine) && mine.status === "open" && mine.userName === "MCP 测试" &&
        Array.isArray(mine.mentions) && mine.mentions.join() === "第二位成员",
      commentRead: !got.isError && Boolean(got.data) && got.data.body === "Agent 留言" && got.data.userId === ownerId &&
        got.data.designId === "mcp-design",
      commentsByStatusAndDesign: Boolean(mineId) && openOnDesign.data.comments.some((item) => item.id === mineId) &&
        openOnDesign.data.comments.every((item) => item.status === "open" && item.designId === "mcp-design") &&
        !resolvedNow.data.comments.some((item) => item.id === mineId),
      newestComments: newestTwo.data.total >= 5 && newestTwo.data.comments.length === 2 &&
        newestTwo.data.comments[0].id === theirsId && newestTwo.data.comments[1].id === mineId,
      commentEdited: !edited.isError && edited.data.body === "Agent 改过的留言",
      othersWordsKept: editTheirs.isError && editTheirs.text.includes("只能修改自己的评论") &&
        v1EditTheirs.status === 403 && v1EditTheirs.json.error.code === "forbidden",
      readOnlyRefused: readOnly.isError && readOnly.text.includes("写入权限") && v1PatchByReader.status === 403,
      commentResolvedAndReopened: resolved.data.status === "resolved" && reopened.data.status === "open",
      approvalOffRefused: approveOff.isError && approveOff.text.includes("还没有启用评论验收") &&
        reviewerOff.isError && reviewerOff.text.includes("还没有启用评论验收"),
      reviewerNamed: !reviewerSet.isError && reviewerSet.data.reviewerId === secondId && reviewerSet.data.reviewerName === "第二位成员",
      commentApproved: !approved.isError && approved.data.status === "approved" && approved.data.approvedBy === ownerId,
      missingComment: missing.isError && missing.text.includes("评论不存在"),
      v1Comments: v1Get.status === 200 && v1Get.json.comment.status === "approved" && v1BadStatus.status === 400 &&
        v1BadStatus.json.error.code === "bad_status",
      toldAsFromThePage: Boolean(projectTold.json) && projectTold.json.notifications.some((item) =>
        item.kind === "comment.created" && item.payload && item.payload.commentId === mineId && item.payload.by === "MCP 测试") &&
        Boolean(reviewerTold.json) &&
        reviewerTold.json.notifications.some((item) => item.kind === "comment.mentioned" && item.payload.commentId === mineId) &&
        !reviewerTold.json.notifications.some((item) => item.kind === "comment.created" && item.payload && item.payload.commentId === mineId) &&
        reviewerTold.json.notifications.some((item) => item.kind === "comment.review" && item.payload.commentId === mineId),
      projectMade: !projectMade.isError && Boolean(madeId) && madeId !== "mcp-proj" &&
        projectMade.data.project.name === "Agent 新建的项目" && projectMade.data.project.category === "web" &&
        projectMade.data.project.cover === "web" && projectMade.data.project.teamId === owner.json.team.id &&
        projectMade.data.project.approvalEnabled === false,
      projectRead: !projectRead.isError && projectRead.data.project.id === madeId && projectRead.data.project.name === "Agent 新建的项目" &&
        Array.isArray(projectRead.data.project.canvas.groups),
      projectChanged: !projectChanged.isError && projectChanged.data.project.name === "Agent 改过的项目" &&
        projectChanged.data.project.folder === "app" && projectChanged.data.project.approvalEnabled === true &&
        projectChanged.data.project.category === "web",
      projectCopied: !projectCopied.isError && Boolean(copyId) && copyId !== "mcp-proj" &&
        projectCopied.data.project.name === "Agent 复制的项目" && projectCopied.data.copied.designs === 2 &&
        copyDesigns.data && copyDesigns.data.designs.length === 2,
      projectStarred: !starred.isError && starred.data.starred === true && !unstarred.isError && unstarred.data.starred === false,
      projectRemoved: !projectRemoved.isError && projectRemoved.data.ok === true && projectRemoved.data.retentionDays === 30 &&
        goneAfter.isError && goneAfter.text.includes("项目不存在"),
      onlyAPersonMakes: projectTokenMakes.isError && projectTokenMakes.text.includes("账号级") &&
        v1ProjectTokenMakes.status === 403 && v1ProjectTokenMakes.json.error.code === "project_token",
      projectKeptFromOthers: readerChanges.isError && readerChanges.text.includes("管理权限") &&
        writerRemoves.isError && writerRemoves.text.includes("管理权限") &&
        v1ReaderChanges.status === 403 && v1WriterRemoves.status === 403 &&
        v1ProjectTokenChanges.status === 200 && v1ProjectTokenChanges.json.project.name === "项目管理员改的名字",
      namelessRefused: nameless.isError && nameless.text.includes("name") &&
        v1Nameless.status === 400 && v1Nameless.json.error.code === "bad_name" &&
        v1BadCover.status === 400 && v1BadCover.json.error.code === "bad_cover",
      projectListedForAPerson: v1PersonList.status === 200 &&
        v1PersonList.json.projects.some((item) => item.id === madeId && item.teamId === owner.json.team.id) &&
        v1PersonList.json.projects.some((item) => item.id === "mcp-proj"),
      projectToolsToldThePage: pageList.json.projects.some((item) => item.id === madeId && item.name === "Agent 改过的项目" && item.approvalEnabled === true) &&
        !pageList.json.projects.some((item) => item.id === copyId) &&
        Boolean(pageAudit.json) && pageAudit.json.events.some((item) => item.kind === "project.created" && item.projectId === madeId) &&
        pageAudit.json.events.some((item) => item.kind === "project.copied" && item.projectId === copyId && item.payload.source === "mcp-proj") &&
        pageAudit.json.events.some((item) => item.kind === "project.deleted" && item.projectId === copyId),
      accountTokenMakes: !agentProject.isError && Boolean(agentProjectId) && agentProject.data.project.name === "Agent 用账号令牌建的项目",
      accountTokenLists: !accountTokens.isError && accountTokens.data.tokens.some((item) => item.id === accountMade.json.record.id && item.scopes.join() === "read,write,manage") &&
        accountTokens.data.tokens.some((item) => item.kind === "oauth"),
      accountTokenGrants: !agentChild.isError && agentChild.data.token && agentChild.data.record.scopes.join() === "read,write" &&
        !agentChildRevoked.isError && agentChildRevoked.data.ok === true,
      accountTokenGrantsNoMore: agentTooMuch.isError && agentTooMuch.text.includes("download"),
      accountToolsNeedAnAccount: projectTokenLists.isError && projectTokenLists.text.includes("账号级"),
      folderMade: !foldersEmpty.isError && foldersEmpty.data.folders.length === 0 && foldersEmpty.data.team.id === owner.json.team.id &&
        !folderA.isError && Boolean(folderAId) && folderA.data.folder.parentId === "" &&
        !folderB.isError && folderB.data.folder.parentId === folderAId,
      folderRenamed: !folderRenamed.isError && folderRenamed.data.folder.name === "改名的子文件夹" &&
        foldersNow.data.folders.length === 2 && foldersNow.data.folders.filter((item) => item.id === folderAId)[0].count === 1,
      folderRulesKept: folderCycle.isError && folderCycle.text.includes("不能移动到自身或子文件夹") &&
        folderNameless.isError && folderNameless.text.includes("name") &&
        v1FolderNameless.status === 400 && v1FolderNameless.json.error.code === "bad_name",
      folderDeletedKeepsProjects: !folderDeleted.isError && foldersAfter.data.folders.length === 1 &&
        foldersAfter.data.folders[0].id === folderBId && foldersAfter.data.folders[0].parentId === "" &&
        projectAfterFolder.data.project.folder === "all",
      binLife: !trashListed.isError && trashListed.data.retentionDays === 30 &&
        trashListed.data.projects.some((item) => item.id === copyId && item.daysLeft === 30 && item.deletedBy === "MCP 测试") &&
        !restored.isError && restored.data.project.id === copyId && restoredRead.data.designs.length === 2 &&
        !trashWithout.isError && !trashWithout.data.projects.some((item) => item.id === copyId) &&
        !removedAgain.isError && !purged.isError && purged.data.ok === true &&
        purgedAgain.isError && purgedAgain.text.includes("回收站里没有这个项目"),
      binNeedsAnAccount: projectTokenBins.isError && projectTokenBins.text.includes("账号级") &&
        v1Trash.status === 200 && v1FolderByProjectToken.status === 403,
      searchFromTheAccount: !searchAll.isError && searchAll.data.projects.some((item) => item.id === "mcp-proj") &&
        searchAll.data.designs.length >= 2 && Array.isArray(searchAll.data.designs[0].matches) &&
        v1SearchPage.status === 200 && v1SearchPage.json.designs.length === 1 && v1SearchPage.json.designHasMore === true,
      searchInOneProject: !searchInProject.isError && searchInProject.data.designs.length === 2 &&
        searchInProject.data.designs.every((item) => item.matches.length >= 1) &&
        !searchByProjectToken.isError && searchByProjectToken.data.designs.length >= 1 && searchByProjectToken.data.designs.every((item) => !item.projectId || item.projectId === "mcp-proj"),
      searchStaysInTheProject: searchOtherProject.isError && searchOtherProject.text.includes("不属于该项目"),
      resourcesCollected: !resources.isError && Boolean(resources.data.tokens) && Array.isArray(resources.data.tokens.colors) &&
        resources.data.projects.some((item) => item.id === "mcp-proj") && v1Resources.status === 200,
      teamTools: !teamListed.isError && teamListed.data.teams.some((item) => item.id === owner.json.team.id && item.role === "owner") &&
        !teamCreated.isError && Boolean(newTeamId) && newTeam.data.team.role === "owner" &&
        teamUpdated.data.team.name === "Agent 改名的团队" && teamUpdated.data.team.joinApproval === true &&
        !teamInvited.isError && teamInvited.data.member && teamInvited.data.member.role === "viewer" &&
        !memberRoleChanged.isError && memberRoleChanged.data.role === "member" &&
        !groupOne.isError && Boolean(g1) && Boolean(g2) && groupRenamed.data.name === "研发二组" &&
        !groupsSet.isError && groupsSet.data.groupIds.length === 2 &&
        !groupsNow.isError && groupsNow.data.groups.some((item) => item.id === g1 && item.members === 1) &&
        !membersNow.isError && membersNow.data.members.some((item) => item.userId === secondId && item.groups.includes("设计组") && item.groups.includes("研发二组")) &&
        !groupDeleted.isError && groupDeleted.data.ok === true &&
        !pendingInvite.isError && pendingInvite.data.invite && pendingInvite.data.invite.account === "future@example.com" &&
        !invitesNow.isError && invitesNow.data.invites.some((item) => item.account === "future@example.com") &&
        !inviteCancelled.isError && inviteCancelled.data.ok === true,
      teamJoinFlow: !linkMade.isError && Boolean(linkId) && Boolean(linkToken) && linkMade.data.link.role === "viewer" &&
        !linksNow.isError && linksNow.data.links.some((item) => item.id === linkId && item.active === true) &&
        !previewed.isError && previewed.data.team.id === newTeamId && previewed.data.role === "viewer" && previewed.data.requiresApproval === true &&
        !thirdAccepted.isError && thirdAccepted.data.pending === true && Boolean(joinRequestId) &&
        !requestsNow.isError && requestsNow.data.requests.some((item) => item.id === joinRequestId && item.status === "pending") &&
        !approvedJoin.isError && approvedJoin.data.status === "approved" &&
        !afterApproveMembers.isError && afterApproveMembers.data.members.some((item) => item.userId === third.json.user.id) &&
        !removedThird.isError && removedThird.data.ok === true &&
        !joinedDirect.isError && joinedDirect.data.pending === true && Boolean(joinedRequestId) &&
        !rejectedJoin.isError && rejectedJoin.data.status === "rejected" &&
        !linkRevoked.isError && linkRevoked.data.revoked === true &&
        stalePreview.isError && stalePreview.text.includes("邀请链接已失效"),
      teamAccessAndAudit: !access.isError && access.data.members.some((item) => item.userId === secondId) && Array.isArray(access.data.projects) &&
        !teamAudit.isError && teamAudit.data.total > 0 && teamAudit.data.events.some((item) => item.kind === "team.join.approved") &&
        !teamAuditKinds.isError && teamAuditKinds.data.events.length >= 1 && teamAuditKinds.data.events.every((item) => item.kind === "team.created") &&
        !transferred.isError && transferred.data.ownerId === secondId &&
        !afterTransfer.isError && afterTransfer.data.team.role === "owner" && afterTransfer.data.team.ownerId === secondId,
      projectMemberTools: !membersBefore.isError && membersBefore.data.me &&
        membersBefore.data.me.role === "manager" && membersBefore.data.me.canManage === true &&
        membersBefore.data.members.some((item) => item.userId === secondId && item.role === "editor") &&
        !memberAdd.isError && memberAdd.data.member.role === "viewer" &&
        !memberRole.isError && memberRole.data.role === "editor" &&
        !memberBatchAdd.isError && memberBatchAdd.data.added === 1 && memberBatchAdd.data.skipped === 1 &&
        !memberAddByAccount.isError && memberAddByAccount.data.member.account === "third@example.com" && memberAddByAccount.data.member.role === "viewer" &&
        memberBadRole.isError && memberBadRole.text.includes("角色只能是") &&
        memberWriteTokenDenied.isError && memberWriteTokenDenied.text.includes("项目管理权限") &&
        !memberReadOnlyList.isError && memberReadOnlyList.data.members.length >= 2 &&
        memberCreatorRemove.isError && memberCreatorRemove.text.includes("不能移除项目创建者") &&
        !memberLeave.isError && memberLeave.data.ok === true &&
        !membersAfterLeave.isError && !membersAfterLeave.data.members.some((item) => item.userId === secondId) &&
        !memberBatchRemove.isError && memberBatchRemove.data.removed === 1 && memberBatchRemove.data.skipped === 1 &&
        !membersAfterBatchRemove.isError && !membersAfterBatchRemove.data.members.some((item) => item.userId === third.json.user.id) &&
        !memberReadd.isError && memberReadd.data.member.role === "editor" &&
        !memberReaddThird.isError && memberReaddThird.data.member.role === "editor" &&
        v1Members.status === 200 && v1MemberDenied.status === 403 && v1MemberDenied.json.error.code === "forbidden" &&
        v1MemberBadRole.status === 400 && v1MemberBadRole.json.error.code === "bad_role" &&
        v1MemberLeave.status === 200 && v1MemberRejoin.status === 201 &&
        v1MemberRejoin.json.member && v1MemberRejoin.json.member.role === "editor" &&
        v1MemberLeaveManage.status === 200 && v1MemberRejoinAgain.status === 201,
      designAndSliceTools: !projectAudit.isError && projectAudit.data.total >= 1 &&
        projectAudit.data.events.length >= 1 && projectAudit.data.events.every((item) => item.kind === "project.created") &&
        projectAuditScopeDenied.isError && projectAuditScopeDenied.text.includes("项目管理权限") &&
        projectAuditDenied.isError && projectAuditDenied.text.includes("只有项目管理员") &&
        !designDeleted.isError && designDeleted.data.ok === true && designDeleted.data.removed === true &&
        designDeleteDenied.isError && designDeleteDenied.text.includes("写入权限") &&
        !designsAfterDelete.isError && !designsAfterDelete.data.designs.some((item) => item.id === "mcp-design-2") &&
        !sliceCache.isError && sliceCache.data.cache && typeof sliceCache.data.cache.bytes === "number" &&
        (!sliceJob || (sliceJob.status === "done"
          ? (slicesArchived && !slicesArchived.isError && String(slicesArchived.data.contentBase64 || "").slice(0, 4) === "UEsD" &&
             String(slicesArchived.data.contentPath || "").includes("/download") &&
             oneSlice && !oneSlice.isError && oneSlice.data.mime === "image/png" &&
             String(oneSlice.data.contentBase64 || "").slice(0, 8) === "iVBORw0K" &&
             v1SliceBase64.status === 200 && String(v1SliceBase64.json.contentBase64 || "").slice(0, 4) === "UEsD")
          : true)) &&
        slicesDenied.isError && slicesDenied.text.includes("下载权限") &&
        !hookSaved.isError && !hookTested.isError && Boolean(hookDeliveryId) &&
        hookResent && !hookResent.isError && hookResent.data.result && hookResent.data.result.event === "webhook.test" &&
        !hookCleared.isError && hookCleared.data.ok === true &&
        !hookDeliveriesAfter.isError && hookDeliveriesAfter.data.deliveries.length === 0 &&
        hookResendDenied && hookResendDenied.isError && hookResendDenied.text.includes("管理权限") &&
        !hookDeletedAgain.isError,
      notificationsWork: !inbox.isError && Array.isArray(inboxData.notifications) && inboxData.notifications.length > 0 &&
        unreadBefore > 0 && Boolean(noteId) &&
        !markedOne.isError && markedOne.data.changed === 1 && markedOne.data.unread === unreadBefore - 1 &&
        !inboxAfterOne.isError && inboxAfterOne.data.unread === unreadBefore - 1 &&
        !markedAll.isError && markedAll.data.ok === true &&
        !inboxAfterAll.isError && inboxAfterAll.data.unread === 0 &&
        markedAll.data.changed >= 0 &&
        readOnlyMark.isError && readOnlyMark.text.includes("写入权限") &&
        projectTokenInbox.isError && projectTokenInbox.text.includes("账号级") &&
        v1Inbox.status === 200 && v1Inbox.json.unread === 0 && v1InboxMark.status === 200 &&
        v1InboxMark.json.ok === true,
      teamPermissions: teamNeedsScope.isError && teamNeedsScope.text.includes("团队管理权限") &&
        teamAuditNoScope.isError && teamAuditNoScope.text.includes("团队管理权限") &&
        teamByProjectToken.isError && teamByProjectToken.text.includes("账号级") &&
        memberCannotUpdate.isError && memberCannotUpdate.text.includes("只有管理员可以修改团队设置") &&
        v1TeamsByProjectToken.status === 403 && v1TeamsByProjectToken.json.error.code === "project_token" &&
        v1TeamsByAccount.status === 200 && v1Team.status === 200 && v1Team.json.team.role === "admin" &&
        v1TeamPatch.status === 200 && v1TeamForbidden.status === 403 && v1TeamForbidden.json.error.code === "forbidden" &&
        v1TeamProjectToken.status === 403 && v1TeamProjectToken.json.error.code === "project_token"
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
