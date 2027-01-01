/* A project in the recycle bin must be fully unavailable, then regain its
   files, design, comments, share link, API token, webhook and favourite after
   restore. A permanent delete removes all of them. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-restore-"));
const port = 12320 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "restore.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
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
      headers["content-type"] = Buffer.isBuffer(body) ? "application/octet-stream" : "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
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
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

const design = {
  id: "restore-design",
  name: "恢复测试稿",
  format: "sketch",
  parserVersion: 7,
  artboards: [{
    name: "首页",
    width: 375,
    height: 812,
    background: "#FFFFFF",
    layers: [{
      name: "标题",
      kind: "text",
      x: 24,
      y: 40,
      w: 220,
      h: 30,
      text: { content: "恢复测试", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
    }]
  }]
};

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "恢复测试"
    });
    const token = owner.json.token;
    const ownerId = owner.json.user.id;
    const project = await request("POST", "/api/projects", token, { id: "restore-proj", name: "恢复一致性" });
    const approval = await request("PATCH", "/api/projects/restore-proj", token, { approvalEnabled: true });
    await request("PUT", "/api/projects/restore-proj/designs/restore-design", token, design);
    const pendingComment = await request("POST", "/api/projects/restore-proj/comments", token, {
      body: "恢复后仍应存在", designId: "restore-design", boardIndex: 0, x: 10, y: 10, reviewerId: ownerId
    });
    const approvedComment = await request("POST", "/api/projects/restore-proj/comments", token, {
      body: "恢复后仍是已通过", designId: "restore-design", boardIndex: 0, x: 40, y: 20, reviewerId: ownerId
    });
    await request("PATCH", "/api/projects/restore-proj/comments/" + encodeURIComponent(approvedComment.json.comment.id), token, { status: "approved" });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");
    const uploaded = await request("POST", "/api/projects/restore-proj/files", token, png, {
      "x-file-name": b64("restore.sketch"),
      "x-file-ext": "sketch",
      "x-file-kind": "sketch",
      "x-file-boards": "1",
      "x-file-meta": b64("{}")
    });
    await request("PUT", "/api/projects/restore-proj/star", token);
    const share = await request("POST", "/api/projects/restore-proj/share", token, { expiresInDays: 14, allowDownload: true });
    const shareToken = share.json && share.json.token;
    const apiToken = await request("POST", "/api/projects/restore-proj/tokens", token, { name: "恢复测试", download: true });
    const rawToken = apiToken.json && apiToken.json.token;
    const webhook = await request("PUT", "/api/projects/restore-proj/webhook", token, {
      url: "http://127.0.0.1:1/hook", secret: "restore-secret", events: ["design.saved"], enabled: true
    });

    results.created = {
      project: project.status,
      approval: approval.json && approval.json.project && approval.json.project.approvalEnabled,
      uploaded: uploaded.status,
      share: share.status,
      apiToken: apiToken.status,
      webhook: webhook.status
    };
    const beforeResources = await request("GET", "/api/resources", token);
    const beforeDelivery = await request("GET", "/api/v1/projects/restore-proj/designs/restore-design/delivery", rawToken);
    results.before = {
      colors: beforeResources.json.tokens.totals.colors,
      projects: beforeResources.json.projects.map((item) => item.id),
      checklistOk: beforeDelivery.json.delivery.checklist.ok,
      deliveryComments: beforeDelivery.json.delivery.comments.length
    };

    await request("DELETE", "/api/projects/restore-proj", token);
    const deletedProject = await request("GET", "/api/projects/restore-proj", token);
    const deletedDesign = await request("GET", "/api/projects/restore-proj/designs/restore-design", token);
    const deletedShare = await request("GET", "/api/share/" + encodeURIComponent(shareToken), "");
    const deletedToken = await request("GET", "/api/v1/token", rawToken);
    const deletedSearch = await request("GET", "/api/search?q=" + encodeURIComponent("恢复测试"), token);
    const deletedTrash = await request("GET", "/api/trash", token);
    const deletedResources = await request("GET", "/api/resources", token);
    const deletedDelivery = await request("GET", "/api/v1/projects/restore-proj/designs/restore-design/delivery", rawToken);
    results.deleted = {
      project: deletedProject.status,
      design: deletedDesign.status,
      share: deletedShare.status,
      token: deletedToken.status,
      search: deletedSearch.json.designs.length,
      trash: deletedTrash.json.projects.length,
      resources: deletedResources.json.projects.map((item) => item.id),
      delivery: deletedDelivery.status
    };

    await request("POST", "/api/trash/restore-proj/restore", token);
    const restoredProject = await request("GET", "/api/projects/restore-proj", token);
    const restoredDesign = await request("GET", "/api/projects/restore-proj/designs/restore-design", token);
    const restoredComments = await request("GET", "/api/projects/restore-proj/comments", token);
    const restoredFiles = await request("GET", "/api/projects/restore-proj/files", token);
    const restoredShare = await request("GET", "/api/share/" + encodeURIComponent(shareToken), "");
    const restoredToken = await request("GET", "/api/v1/token", rawToken);
    const restoredWebhook = await request("GET", "/api/projects/restore-proj/webhook", token);
    const restoredSearch = await request("GET", "/api/search?q=" + encodeURIComponent("恢复测试"), token);
    const restoredResources = await request("GET", "/api/resources", token);
    const restoredDelivery = await request("GET", "/api/v1/projects/restore-proj/designs/restore-design/delivery", rawToken);
    results.restored = {
      project: restoredProject.status,
      approval: restoredProject.json.project.approvalEnabled,
      starred: restoredProject.json.project.starred,
      design: restoredDesign.status,
      comments: restoredComments.json.comments.length,
      commentStatuses: restoredComments.json.comments.map((row) => row.status).sort(),
      files: restoredFiles.json.files.length,
      share: restoredShare.status,
      token: restoredToken.status,
      webhook: restoredWebhook.status,
      webhookEnabled: restoredWebhook.json.webhook.enabled,
      search: restoredSearch.json.designs.length,
      resources: restoredResources.json.projects.map((item) => item.id),
      colors: restoredResources.json.tokens.totals.colors,
      deliveryStatus: restoredDelivery.status,
      deliveryChecklist: restoredDelivery.json.delivery.checklist.ok,
      deliveryComments: restoredDelivery.json.delivery.comments.length
    };

    await request("DELETE", "/api/projects/restore-proj", token);
    await request("DELETE", "/api/trash/restore-proj", token);
    const purgedProject = await request("GET", "/api/projects/restore-proj", token);
    const purgedShare = await request("GET", "/api/share/" + encodeURIComponent(shareToken), "");
    const purgedToken = await request("GET", "/api/v1/token", rawToken);
    const purgedSearch = await request("GET", "/api/search?q=" + encodeURIComponent("恢复测试"), token);
    const purgedResources = await request("GET", "/api/resources", token);
    results.purged = {
      project: purgedProject.status,
      share: purgedShare.status,
      token: purgedToken.status,
      search: purgedSearch.json.designs.length,
      resources: purgedResources.json.projects.map((item) => item.id)
    };

    const checks = [
      [results.created.project === 201 && results.created.uploaded === 201 &&
        results.created.share === 200 && results.created.apiToken === 201 &&
        results.created.webhook === 200 && results.created.approval === true, "seed project resources"],
      [results.before.projects.indexOf("restore-proj") > -1 && results.before.colors > 0 &&
        results.before.checklistOk === true && results.before.deliveryComments === 2, "seed resources and delivery"],
      [results.deleted.project === 404 && results.deleted.design === 404 &&
        results.deleted.share === 404 && results.deleted.token === 401 &&
        results.deleted.search === 0 && results.deleted.trash === 1, "deleted project is fully unavailable"],
      [results.deleted.resources.indexOf("restore-proj") === -1 &&
        (results.deleted.delivery === 401 || results.deleted.delivery === 404),
        "bin hides resources and delivery"],
      [results.restored.project === 200 && results.restored.starred === true &&
        results.restored.design === 200 && results.restored.comments === 2 &&
        results.restored.files === 1, "restore brings back content, comment and favourite"],
      [results.restored.approval === true &&
        results.restored.commentStatuses.join(",") === "approved,open", "restore keeps approval and comment state"],
      [results.restored.share === 200 && results.restored.token === 200 &&
        results.restored.webhook === 200 && results.restored.webhookEnabled === true &&
        results.restored.search === 1, "restore re-enables share, token, webhook and search"],
      [results.restored.resources.indexOf("restore-proj") > -1 &&
        results.restored.colors === results.before.colors &&
        results.restored.deliveryStatus === 200 && results.restored.deliveryChecklist === true &&
        results.restored.deliveryComments === 2, "restore brings resources and delivery back"],
      [results.purged.project === 404 && results.purged.share === 404 &&
        results.purged.token === 401 && results.purged.search === 0 &&
        results.purged.resources.indexOf("restore-proj") === -1, "purge removes every access path"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-500) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
