/* Permission tightening: removing or downgrading a project member must also
   limit their project API token, resource visibility and delivery access, while
   the public share and owner webhook stay as configured. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-token-perm-"));
const port = 12120 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "perm.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    OPEN_REGISTRATION: "1",
    WEBHOOK_ALLOW_PRIVATE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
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

function design(text) {
  return {
    id: "perm-design",
    name: "权限测试稿",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

(async () => {
  const results = {};
  const hookReceived = [];
  const hookServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString(); });
    req.on("end", () => {
      let parsed = null;
      try { parsed = JSON.parse(body || "{}"); } catch (error) { parsed = { raw: body }; }
      hookReceived.push({ event: String(req.headers["x-lantu-event"] || ""), body: parsed });
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
  });
  const hookPort = port + 400;
  await new Promise((resolve) => hookServer.listen(hookPort, "127.0.0.1", resolve));
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "perm-owner@example.com", password: "perm owner password", name: "权限负责人"
    });
    const member = await request("POST", "/api/auth/register", "", {
      account: "perm-member@example.com", password: "perm member password", name: "权限成员"
    });
    const ownerToken = owner.json.token;
    const memberToken = member.json.token;
    const memberId = member.json.user.id;
    await request("POST", "/api/projects", ownerToken, { id: "perm-proj", name: "权限验收" });
    await request("PUT", "/api/projects/perm-proj/designs/perm-design", ownerToken, design("第一版"));
    const project = await request("GET", "/api/projects/perm-proj", ownerToken);
    const teamId = project.json.project.teamId;
    await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", ownerToken, {
      account: "perm-member@example.com", role: "member"
    });
    await request("POST", "/api/projects/perm-proj/members", ownerToken, { userId: memberId, role: "manager" });

    const memberApi = await request("POST", "/api/projects/perm-proj/tokens", memberToken, { name: "成员 Token", write: true });
    const memberApiToken = memberApi.json.token;
    const ownerApi = await request("POST", "/api/projects/perm-proj/tokens", ownerToken, { name: "负责人 Token", write: true });
    const ownerApiToken = ownerApi.json.token;

    const share = await request("POST", "/api/projects/perm-proj/share", ownerToken, { expiresInDays: 7 });
    const shareToken = share.json.token;
    await request("PUT", "/api/projects/perm-proj/webhook", ownerToken, {
      url: "http://127.0.0.1:" + hookPort + "/hook", secret: "perm-secret",
      events: ["comment.created", "comment.approved", "design.saved"], enabled: true
    });
    await request("PATCH", "/api/projects/perm-proj", ownerToken, { approvalEnabled: true });
    const mentionComment = await request("POST", "/api/projects/perm-proj/comments", ownerToken, {
      body: "@perm-member@example.com 请确认这一条", designId: "perm-design", boardIndex: 0, x: 30, y: 20,
      mentions: ["perm-member@example.com"], reviewerId: memberId
    });
    const reviewCommentId = mentionComment.json.comment.id;

    results.before = {
      project: (await request("GET", "/api/projects/perm-proj", memberToken)).status,
      tokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", memberApiToken)).status,
      tokenWrite: (await request("POST", "/api/v1/projects/perm-proj/designs", memberApiToken, design("成员写入"))).status,
      resources: (await request("GET", "/api/resources", memberToken)).json.projects.some((row) => row.id === "perm-proj"),
      delivery: (await request("GET", "/api/v1/projects/perm-proj/designs/perm-design/delivery", memberApiToken)).status,
      notifications: (await request("GET", "/api/notifications", memberToken)).json.notifications.map((row) => row.kind),
      search: (await request("GET", "/api/search?q=" + encodeURIComponent("权限测试稿"), memberToken)).json.designs.length
    };

    /* Downgrade to viewer: read stays, write and plugin import stop. */
    await request("PATCH", "/api/projects/perm-proj/members/" + memberId, ownerToken, { role: "viewer" });
    results.viewer = {
      project: (await request("GET", "/api/projects/perm-proj", memberToken)).status,
      tokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", memberApiToken)).status,
      tokenWrite: (await request("POST", "/api/v1/projects/perm-proj/designs", memberApiToken, design("降权后写入"))).status,
      pluginWrite: (await request("POST", "/api/plugin/designs", memberApiToken, design("插件降权"))).status,
      resources: (await request("GET", "/api/resources", memberToken)).json.projects.some((row) => row.id === "perm-proj")
    };

    /* Batch remove: project/token/resource access go away; public share and
       owner webhook stay. */
    const batchRemove = await request("POST", "/api/projects/perm-proj/members/remove", ownerToken, { userIds: [memberId] });
    results.removed = {
      batch: batchRemove.status,
      project: (await request("GET", "/api/projects/perm-proj", memberToken)).status,
      tokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", memberApiToken)).status,
      tokenDelivery: (await request("GET", "/api/v1/projects/perm-proj/designs/perm-design/delivery", memberApiToken)).status,
      resources: (await request("GET", "/api/resources", memberToken)).json.projects.some((row) => row.id === "perm-proj"),
      search: (await request("GET", "/api/search?q=" + encodeURIComponent("权限测试稿"), memberToken)).json.designs.length,
      share: (await request("GET", "/api/share/" + shareToken)).status,
      ownerWebhook: (await request("GET", "/api/projects/perm-proj/webhook", ownerToken)).json.webhook.enabled,
      ownerTokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", ownerApiToken)).status,
      ownerDelivery: (await request("GET", "/api/v1/projects/perm-proj/designs/perm-design/delivery", ownerApiToken)).status
    };

    /* Removed member: no new mention notification, cannot approve a comment
       assigned earlier, while the owner can still approve and webhooks keep
       delivering project events. */
    await request("POST", "/api/projects/perm-proj/comments", ownerToken, {
      body: "@perm-member@example.com 移除后不应该再收到", designId: "perm-design", boardIndex: 0, x: 70, y: 60,
      mentions: ["perm-member@example.com"]
    });
    const memberNotesAfter = await request("GET", "/api/notifications", memberToken);
    const blockedApprove = await request("PATCH", "/api/projects/perm-proj/comments/" + encodeURIComponent(reviewCommentId), memberToken, { status: "approved" });
    const ownerApprove = await request("PATCH", "/api/projects/perm-proj/comments/" + encodeURIComponent(reviewCommentId), ownerToken, { status: "approved" });
    for (let i = 0; i < 40; i += 1) {
      if (hookReceived.some((item) => item.event === "comment.created") &&
        hookReceived.some((item) => item.event === "comment.approved")) break;
      await sleep(200);
    }
    const deliveries = await request("GET", "/api/projects/perm-proj/webhook/deliveries?limit=20", ownerToken);
    results.afterRemoval = {
      notifications: memberNotesAfter.json.notifications.length,
      notificationKinds: memberNotesAfter.json.notifications.map((row) => row.kind),
      memberApprove: blockedApprove.status,
      ownerApprove: ownerApprove.status,
      webhookEvents: hookReceived.map((item) => item.event),
      deliveries: deliveries.json.deliveries ? deliveries.json.deliveries.length : 0,
      deliveriesOk: deliveries.json.deliveries ? deliveries.json.deliveries.every((row) => row.ok) : false
    };

    /* Batch re-add as viewer: read comes back, write does not. */
    const batchAdd = await request("POST", "/api/projects/perm-proj/members/batch", ownerToken, { userIds: [memberId], role: "viewer" });
    results.readded = {
      batch: batchAdd.status,
      project: (await request("GET", "/api/projects/perm-proj", memberToken)).status,
      tokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", memberApiToken)).status,
      tokenWrite: (await request("POST", "/api/v1/projects/perm-proj/designs", memberApiToken, design("重新加入后写入"))).status,
      resources: (await request("GET", "/api/resources", memberToken)).json.projects.some((row) => row.id === "perm-proj"),
      search: (await request("GET", "/api/search?q=" + encodeURIComponent("权限测试稿"), memberToken)).json.designs.length
    };

    /* Remove from the team entirely: even a project row cannot help. */
    await request("DELETE", "/api/teams/" + encodeURIComponent(teamId) + "/members/" + memberId, ownerToken);
    results.teamRemoved = {
      project: (await request("GET", "/api/projects/perm-proj", memberToken)).status,
      tokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", memberApiToken)).status,
      resources: (await request("GET", "/api/resources", memberToken)).json.projects.some((row) => row.id === "perm-proj"),
      search: (await request("GET", "/api/search?q=" + encodeURIComponent("权限测试稿"), memberToken)).json.designs.length,
      ownerTokenRead: (await request("GET", "/api/v1/projects/perm-proj/designs", ownerApiToken)).status
    };

    const checks = [
      [results.before.project === 200 && results.before.tokenRead === 200 &&
        results.before.tokenWrite === 201 && results.before.resources === true && results.before.delivery === 200 &&
        results.before.search === 1,
        "member starts with read, write, resources, delivery and search"],
      [results.before.notifications.indexOf("comment.mentioned") > -1 &&
        results.before.notifications.indexOf("comment.review") > -1,
        "mention and review notifications reach the member"],
      [results.afterRemoval.notifications === 0 && results.afterRemoval.memberApprove === 403 &&
        results.afterRemoval.ownerApprove === 200, "removed member gets no notifications and cannot approve"],
      [results.afterRemoval.webhookEvents.indexOf("comment.created") > -1 &&
        results.afterRemoval.webhookEvents.indexOf("comment.approved") > -1 &&
        results.afterRemoval.deliveries > 0 && results.afterRemoval.deliveriesOk,
        "webhook deliveries survive member removal"],
      [results.viewer.project === 200 && results.viewer.tokenRead === 200 &&
        results.viewer.tokenWrite === 403 && results.viewer.pluginWrite === 403 && results.viewer.resources === true,
        "downgrade to viewer blocks token writes"],
      [results.removed.batch === 200 && results.removed.project === 403 &&
        results.removed.tokenRead === 401 && results.removed.tokenDelivery === 401 &&
        results.removed.resources === false && results.removed.search === 0,
        "removal revokes token, resources and search"],
      [results.removed.share === 200 && results.removed.ownerWebhook === true &&
        results.removed.ownerTokenRead === 200 && results.removed.ownerDelivery === 200,
        "public share and owner access survive"],
      [results.readded.batch === 200 && results.readded.project === 200 &&
        results.readded.tokenRead === 200 && results.readded.tokenWrite === 403 &&
        results.readded.resources === true && results.readded.search === 1, "batch re-add restores read only"],
      [results.teamRemoved.project === 404 && results.teamRemoved.tokenRead === 401 &&
        results.teamRemoved.resources === false && results.teamRemoved.search === 0 &&
        results.teamRemoved.ownerTokenRead === 200,
        "team removal invalidates the token"]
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
    try { hookServer.close(); } catch (error) { /* ignore */ }
  }
})();
