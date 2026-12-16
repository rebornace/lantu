/* Project copy: content + files only. Collaboration history and access paths
   (comments, versions, shares, tokens, webhooks, stars, approval) stay behind. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-project-copy-"));
const storageDir = path.join(temp, "files");
const port = 12720 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "copy.sqlite"),
    STORAGE_DIR: storageDir,
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = headers["content-type"] || (Buffer.isBuffer(body) ? "application/octet-stream" : "application/json");
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try { json = raw.length ? JSON.parse(raw.toString("utf8")) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, raw });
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

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

function design(id, name, text, colour) {
  return {
    id,
    name,
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [
        {
          name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1,
          text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
        },
        { name: "按钮", kind: "shape", x: 24, y: 100, w: 160, h: 44, depth: 1, fill: { hex: colour, alpha: 1 }, radius: 10 }
      ]
    }, { name: "详情", width: 375, height: 812, background: "#F7F8FA", layers: [] }]
  };
}

function countBlobs() {
  if (!fs.existsSync(storageDir)) return 0;
  let count = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else count += 1;
    }
  };
  walk(storageDir);
  return count;
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "copy@example.com", password: "copy password", name: "复制验收"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "copy-src", name: "复制源项目" });
    await request("PATCH", "/api/projects/copy-src", token, { approvalEnabled: true });
    await request("PUT", "/api/projects/copy-src/designs/design-one", token, design("design-one", "设计一", "设计一标题", "#AA0001"));
    await request("PUT", "/api/projects/copy-src/designs/design-two", token, design("design-two", "设计二", "设计二标题", "#BB0002"));
    await request("PUT", "/api/projects/copy-src/designs/design-one", token, design("design-one", "设计一", "设计一第二版", "#AA0001"));
    await request("POST", "/api/projects/copy-src/comments", token, {
      body: "源项目评论", designId: "design-one", boardIndex: 0, x: 20, y: 20
    });
    await request("POST", "/api/projects/copy-src/share", token, { expiresInDays: 7 });
    await request("PUT", "/api/projects/copy-src/star", token);
    await request("PUT", "/api/projects/copy-src/webhook", token, {
      url: "http://127.0.0.1:1/hook", secret: "copy-secret", events: ["design.saved"], enabled: true
    });
    await request("POST", "/api/projects/copy-src/tokens", token, { name: "复制源 Token", write: true });
    const fileBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    await request("POST", "/api/projects/copy-src/files", token, fileBytes, {
      "x-file-name": b64("copy.sketch"), "x-file-ext": "sketch", "x-file-kind": "sketch",
      "x-file-boards": "2", "x-file-meta": b64("{}")
    });
    const beforeBlobs = countBlobs();

    const copied = await request("POST", "/api/projects/copy-src/copy", token, { includeFiles: true });
    const targetId = copied.json && copied.json.project && copied.json.project.id;
    const targetDesigns = await request("GET", "/api/projects/" + targetId + "/designs", token);
    const targetFiles = await request("GET", "/api/projects/" + targetId + "/files", token);
    const targetComments = await request("GET", "/api/projects/" + targetId + "/comments", token);
    const targetShare = await request("GET", "/api/projects/" + targetId + "/share", token);
    const targetWebhook = await request("GET", "/api/projects/" + targetId + "/webhook", token);
    const targetProject = await request("GET", "/api/projects/" + targetId, token);
    const targetTokens = await request("GET", "/api/projects/" + targetId + "/tokens", token);
    const targetOne = await request("GET", "/api/projects/" + targetId + "/designs/" + encodeURIComponent(targetDesigns.json.designs[0].id), token);
    const targetResources = await request("GET", "/api/resources", token);
    const targetSearch = await request("GET", "/api/search?q=" + encodeURIComponent("设计一第二版"), token);
    const targetMembers = await request("GET", "/api/projects/" + targetId + "/members", token);
    const targetFileDownload = await request("GET", "/api/projects/" + targetId + "/files/" + encodeURIComponent(targetFiles.json.files[0].id) + "/content", token);
    const sourceDesigns = await request("GET", "/api/projects/copy-src/designs", token);

    results.copy = {
      status: copied.status,
      id: targetId,
      name: copied.json && copied.json.project && copied.json.project.name,
      counts: copied.json && copied.json.copied,
      designs: targetDesigns.json.designs.length,
      files: targetFiles.json.files.length,
      comments: targetComments.json.comments.length,
      share: targetShare.json.share,
      webhook: targetWebhook.json.webhook,
      approval: targetProject.json.project.approvalEnabled,
      starred: targetProject.json.project.starred,
      tokens: targetTokens.json.tokens.length,
      newDesignIds: targetDesigns.json.designs.map((row) => row.id),
      sourceDesignIds: sourceDesigns.json.designs.map((row) => row.id),
      targetText: targetOne.json.artboards[0].layers[0].text.content,
      targetBoards: targetOne.json.artboards.length,
      targetLayers: targetOne.json.artboards.reduce((sum, board) => sum + board.layers.length, 0),
      resources: targetResources.json.tokens.colors.some((color) =>
        color.hex === "#AA0001" && (color.sources || []).some((source) => source.projectId === targetId)),
      searchCopied: targetSearch.json.designs.some((row) => row.projectId === targetId),
      searchSources: targetSearch.json.designs.length,
      members: targetMembers.json.members.map((member) => member.userId),
      fileSame: targetFileDownload.raw.equals(fileBytes),
      blobs: countBlobs(),
      blobsBefore: beforeBlobs
    };

    /* Source copy without files. */
    const noFiles = await request("POST", "/api/projects/copy-src/copy", token, { name: "无文件副本", includeFiles: false });
    const noFilesList = await request("GET", "/api/projects/" + noFiles.json.project.id + "/files", token);
    results.noFiles = {
      status: noFiles.status,
      files: noFilesList.json.files.length,
      designs: (await request("GET", "/api/projects/" + noFiles.json.project.id + "/designs", token)).json.designs.length
    };

    /* Source purge must not break the copied file (shared content-addressed blob). */
    await request("DELETE", "/api/projects/copy-src", token);
    await request("DELETE", "/api/trash/copy-src", token);
    const afterSourcePurge = await request("GET", "/api/projects/" + targetId + "/files/" + encodeURIComponent(targetFiles.json.files[0].id) + "/content", token);
    const sourceGone = await request("GET", "/api/projects/copy-src", token);
    results.afterSourcePurge = {
      source: sourceGone.status,
      file: afterSourcePurge.status,
      same: afterSourcePurge.raw.equals(fileBytes),
      blobs: countBlobs()
    };

    await request("DELETE", "/api/projects/" + targetId, token);
    await request("DELETE", "/api/trash/" + targetId, token);
    results.afterTargetPurge = { blobs: countBlobs() };

    results.checks = {
      copyCreated: results.copy.status === 201 && results.copy.id && results.copy.name === "复制源项目 副本",
      contentCopied: results.copy.designs === 2 && results.copy.files === 1 &&
        results.copy.targetText === "设计一第二版" && results.copy.targetBoards === 2 && results.copy.targetLayers === 2,
      newIds: results.copy.newDesignIds.length === 2 &&
        results.copy.newDesignIds.every((id) => results.copy.sourceDesignIds.indexOf(id) === -1),
      historyNotCopied: results.copy.comments === 0 && results.copy.share === null &&
        results.copy.webhook === null && results.copy.approval === false && results.copy.starred === false &&
        results.copy.tokens === 0,
      resourcesAndSearch: results.copy.resources === true && results.copy.searchCopied === true,
      membersOnlyCreator: results.copy.members.length === 1 && results.copy.members[0] === owner.json.user.id,
      fileCopied: results.copy.fileSame === true && results.copy.blobs === results.copy.blobsBefore,
      noFilesOption: results.noFiles.status === 201 && results.noFiles.files === 0 && results.noFiles.designs === 2,
      sourcePurgeKeepsCopy: results.afterSourcePurge.source === 404 && results.afterSourcePurge.file === 200 &&
        results.afterSourcePurge.same === true && results.afterSourcePurge.blobs === 1,
      targetPurgeCleansBlob: results.afterTargetPurge.blobs === 0
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    server.kill();
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
