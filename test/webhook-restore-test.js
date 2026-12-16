/* Webhook delivery history across trash and restore: records stay in the bin,
   come back with the project, and are removed on permanent delete. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-webhook-restore-"));
const port = 12520 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "hook.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1",
    WEBHOOK_RETRY_MS: "80",
    WEBHOOK_TIMEOUT_MS: "2000"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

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
  id: "hook-restore-design",
  name: "Webhook 恢复稿",
  format: "sketch",
  parserVersion: 7,
  artboards: [{
    name: "首页", width: 375, height: 812,
    layers: [{ name: "标题", kind: "text", x: 0, y: 0, w: 100, h: 20, text: { content: "Hook" } }]
  }]
};

(async () => {
  const results = {};
  const events = [];
  const hits = {};
  const receiver = http.createServer((req, res) => {
    const pathName = String(req.url || "/");
    hits[pathName] = (hits[pathName] || 0) + 1;
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString(); });
    req.on("end", () => {
      events.push(String(req.headers["x-yuntu-event"] || ""));
      const status = pathName === "/fail" ? 500 : pathName === "/retry" && hits[pathName] === 1 ? 500 : 200;
      res.writeHead(status, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  const receiverPort = receiver.address().port;
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "hook-restore@example.com", password: "hook restore password", name: "Hook 恢复"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "hook-restore", name: "Hook 恢复" });
    await request("PUT", "/api/projects/hook-restore/designs/hook-restore-design", token, design);
    const hook = await request("PUT", "/api/projects/hook-restore/webhook", token, {
      url: "http://127.0.0.1:" + receiverPort + "/hook",
      secret: "hook-restore-secret",
      events: ["comment.created", "webhook.test"],
      enabled: true
    });
    await request("POST", "/api/projects/hook-restore/webhook/test", token, {});
    await request("POST", "/api/projects/hook-restore/comments", token, {
      body: "恢复前投递", designId: "hook-restore-design", boardIndex: 0, x: 10, y: 10
    });
    for (let i = 0; i < 40 && events.length < 2; i += 1) await sleep(100);
    const before = await request("GET", "/api/projects/hook-restore/webhook/deliveries?limit=20", token);
    const beforeIds = (before.json.deliveries || []).map((row) => row.id).sort();
    results.before = {
      hook: hook.status,
      deliveries: beforeIds.length,
      events: events.slice()
    };

    await request("DELETE", "/api/projects/hook-restore", token);
    results.trashed = {
      hook: (await request("GET", "/api/projects/hook-restore/webhook", token)).status,
      deliveries: (await request("GET", "/api/projects/hook-restore/webhook/deliveries", token)).status,
      audit: (await request("GET", "/api/projects/hook-restore/audit", token)).status
    };

    await request("POST", "/api/trash/hook-restore/restore", token);
    const restoredHook = await request("GET", "/api/projects/hook-restore/webhook", token);
    const restored = await request("GET", "/api/projects/hook-restore/webhook/deliveries?limit=20", token);
    const restoredIds = (restored.json.deliveries || []).map((row) => row.id).sort();
    const audit = await request("GET", "/api/projects/hook-restore/audit?kind=webhook.tested&limit=20", token);
    await request("POST", "/api/projects/hook-restore/webhook/test", token, {});
    for (let i = 0; i < 40; i += 1) {
      const now = await request("GET", "/api/projects/hook-restore/webhook/deliveries?limit=20", token);
      if ((now.json.deliveries || []).length > restoredIds.length) break;
      await sleep(100);
    }
    const after = await request("GET", "/api/projects/hook-restore/webhook/deliveries?limit=20", token);
    results.restored = {
      enabled: restoredHook.json.webhook && restoredHook.json.webhook.enabled,
      sameRecords: JSON.stringify(restoredIds) === JSON.stringify(beforeIds),
      count: (after.json.deliveries || []).length,
      audit: audit.json.events ? audit.json.events.length : 0,
      events: events.slice()
    };

    /* Failed delivery + failure notification survive the bin and resend works. */
    await request("POST", "/api/projects", token, { id: "hook-fail-restore", name: "Hook 失败恢复" });
    await request("PUT", "/api/projects/hook-fail-restore/designs/fail-restore-design", token, Object.assign({}, design, { id: "fail-restore-design" }));
    await request("PUT", "/api/projects/hook-fail-restore/webhook", token, {
      url: "http://127.0.0.1:" + receiverPort + "/fail",
      secret: "fail-restore-secret",
      events: ["design.saved"],
      enabled: true,
      notifyFailures: true
    });
    await request("PUT", "/api/projects/hook-fail-restore/designs/fail-restore-design", token,
      Object.assign({}, design, { id: "fail-restore-design", name: "失败通知二版" }));
    for (let i = 0; i < 80 && (hits["/fail"] || 0) < 3; i += 1) await sleep(100);
    const failedDeliveries = await request("GET", "/api/projects/hook-fail-restore/webhook/deliveries?limit=20", token);
    const failedRecord = (failedDeliveries.json.deliveries || []).filter((row) => !row.ok)[0];
    const notesBeforeTrash = await request("GET", "/api/notifications", token);
    await request("DELETE", "/api/projects/hook-fail-restore", token);
    const notesInTrash = await request("GET", "/api/notifications", token);
    await request("POST", "/api/trash/hook-fail-restore/restore", token);
    const failureHook = await request("GET", "/api/projects/hook-fail-restore/webhook", token);
    const notesAfterRestore = await request("GET", "/api/notifications", token);
    await request("PUT", "/api/projects/hook-fail-restore/webhook", token, { url: "http://127.0.0.1:" + receiverPort + "/hook" });
    const hookHitsBefore = hits["/hook"] || 0;
    const resend = failedRecord
      ? await request("POST", "/api/projects/hook-fail-restore/webhook/deliveries/" + encodeURIComponent(failedRecord.id) + "/resend", token, {})
      : { status: 0, json: null };
    for (let i = 0; i < 40 && (hits["/hook"] || 0) <= hookHitsBefore; i += 1) await sleep(100);
    results.failure = {
      failedAttempts: hits["/fail"] || 0,
      notificationBefore: notesBeforeTrash.json.notifications.some((row) => row.kind === "webhook.failed"),
      notificationTrash: notesInTrash.json.notifications.some((row) => row.kind === "webhook.failed"),
      notificationRestored: notesAfterRestore.json.notifications.some((row) => row.kind === "webhook.failed"),
      notifyFailures: failureHook.json.webhook && failureHook.json.webhook.notifyFailures,
      resendStatus: resend.status,
      resendOk: resend.json && resend.json.result && resend.json.result.ok,
      resendHit: (hits["/hook"] || 0) > hookHitsBefore
    };

    /* A retry that is already scheduled must finish even if the project is
       moved to the bin while the retry is waiting. */
    await request("POST", "/api/projects", token, { id: "hook-retry-restore", name: "Hook 重试恢复" });
    await request("PUT", "/api/projects/hook-retry-restore/designs/retry-design", token, Object.assign({}, design, { id: "retry-design" }));
    await request("PUT", "/api/projects/hook-retry-restore/webhook", token, {
      url: "http://127.0.0.1:" + receiverPort + "/retry",
      secret: "retry-secret",
      events: ["design.saved"],
      enabled: true
    });
    await request("PUT", "/api/projects/hook-retry-restore/designs/retry-design", token,
      Object.assign({}, design, { id: "retry-design", name: "重试二版" }));
    await request("DELETE", "/api/projects/hook-retry-restore", token);
    for (let i = 0; i < 60 && (hits["/retry"] || 0) < 2; i += 1) await sleep(100);
    await request("POST", "/api/trash/hook-retry-restore/restore", token);
    if (token) { /* keep the restore response flow explicit */ }
    const retryDeliveries = await request("GET", "/api/projects/hook-retry-restore/webhook/deliveries?limit=20", token);
    const retryRecord = (retryDeliveries.json.deliveries || []).filter((row) => row.event === "design.saved")[0];
    results.retry = {
      attempts: hits["/retry"] || 0,
      ok: Boolean(retryRecord && retryRecord.ok),
      recordAttempts: retryRecord && retryRecord.attempts,
      enabled: (await request("GET", "/api/projects/hook-retry-restore/webhook", token)).json.webhook.enabled
    };

    await request("DELETE", "/api/projects/hook-restore", token);
    await request("DELETE", "/api/trash/hook-restore", token);
    results.purged = {
      project: (await request("GET", "/api/projects/hook-restore", token)).status,
      deliveries: (await request("GET", "/api/projects/hook-restore/webhook/deliveries", token)).status
    };

    results.checks = {
      deliveriesBefore: results.before.hook === 200 && results.before.deliveries === 2,
      trashHidesHistory: results.trashed.hook === 404 && results.trashed.deliveries === 404 && results.trashed.audit === 404,
      restoreKeepsHistory: results.restored.enabled === true && results.restored.sameRecords === true &&
        results.restored.audit > 0,
      restoreContinuesDelivery: results.restored.count === results.before.deliveries + 1 &&
        results.restored.events.filter((event) => event === "webhook.test").length >= 2,
      purgeRemovesHistory: results.purged.project === 404 && results.purged.deliveries === 404,
      failureNotification: results.failure.failedAttempts >= 3 &&
        results.failure.notificationBefore === true && results.failure.notificationTrash === false &&
        results.failure.notificationRestored === true && results.failure.notifyFailures === true &&
        results.failure.resendStatus === 200 && results.failure.resendOk === true && results.failure.resendHit === true,
      retrySurvivesTrash: results.retry.attempts >= 2 && results.retry.ok === true &&
        results.retry.recordAttempts >= 2 && results.retry.enabled === true
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    try { receiver.close(); } catch (error) { /* ignore */ }
    server.kill();
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
