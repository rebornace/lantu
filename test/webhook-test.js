/* Project webhooks: save config, send a test, emit design/comment events,
   verify HMAC, retry a 500, honour the event filter, switch to Feishu format,
   reject non-http URLs, and refuse a loopback target when private webhooks
   are disabled. */
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const appDir = path.join(__dirname, "..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const secret = "test-secret";

const records = [];
let receiver = null;
let receiverPort = 0;

function client(base) {
  return function request(pathname, options = {}) {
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
  };
}

async function waitForServer(request, output) {
  for (let i = 0; i < 160; i += 1) {
    try {
      const health = await request("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + output().slice(-400));
}

function startServer(extraEnv) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-webhook-"));
  const port = 9700 + Math.floor(Math.random() * 120);
  const base = "http://127.0.0.1:" + port;
  let output = "";
  const proc = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      DB_PATH: path.join(dir, "webhook.sqlite"),
      STORAGE_DIR: path.join(dir, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0",
      WEBHOOK_RETRY_MS: "100",
      WEBHOOK_TIMEOUT_MS: "2000"
    }, extraEnv || {}),
    stdio: ["ignore", "pipe", "pipe"]
  });
  proc.stdout.on("data", (c) => { output += c.toString(); });
  proc.stderr.on("data", (c) => { output += c.toString(); });
  return { proc, dir, base, output: () => output, request: client(base) };
}

async function waitForEvent(event, count, timeout) {
  const started = Date.now();
  const limit = timeout || 8000;
  while (Date.now() - started < limit) {
    if (records.filter((item) => item.event === event).length >= count) return;
    await sleep(50);
  }
  throw new Error("timeout waiting for " + event + " x" + count);
}

(async () => {
  const results = {};
  let server = null;
  let second = null;
  try {
    receiver = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch (error) { body = null; }
        const event = String(req.headers["x-yuntu-event"] || "");
        const delivery = String(req.headers["x-yuntu-delivery"] || "");
        const signature = String(req.headers["x-yuntu-signature"] || "");
        const expected = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
        const record = { event, delivery, signature, expected, valid: signature === expected, body, raw, path: req.url, status: 200 };
        records.push(record);
        if (req.url === "/fail") {
          record.status = 500;
          res.writeHead(500, { "content-type": "text/plain" });
          res.end("always fails");
          return;
        }
        if (event === "design.saved" && records.filter((item) => item.event === "design.saved").length === 1) {
          record.status = 500;
          res.writeHead(500, { "content-type": "text/plain" });
          res.end("retry");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
    receiverPort = receiver.address().port;
    const hookUrl = "http://127.0.0.1:" + receiverPort + "/hook";

    server = startServer({ WEBHOOK_ALLOW_PRIVATE: "1" });
    await waitForServer(server.request, server.output);

    const registered = await server.request("/api/auth/register", {
      method: "POST",
      body: { account: "hook@example.com", password: "webhook test password" }
    });
    const session = { authorization: "Bearer " + registered.json.token, "content-type": "application/json" };
    await server.request("/api/projects", {
      method: "POST",
      headers: session,
      body: { id: "proj-hook", name: "Webhook 测试" }
    });

    const savedHook = await server.request("/api/projects/proj-hook/webhook", {
      method: "PUT",
      headers: session,
      body: { url: hookUrl, secret, events: ["comment.created", "design.saved", "design.restored"], format: "generic", enabled: true }
    });
    results.save = {
      status: savedHook.status,
      enabled: savedHook.json && savedHook.json.webhook && savedHook.json.webhook.enabled,
      events: savedHook.json && savedHook.json.webhook && savedHook.json.webhook.events
    };

    const testHook = await server.request("/api/projects/proj-hook/webhook/test", { method: "POST", headers: session, body: {} });
    results.test = { status: testHook.status, result: testHook.json && testHook.json.result };
    await waitForEvent("webhook.test", 1);
    const testRecord = records.find((item) => item.event === "webhook.test");
    results.testSignature = testRecord && testRecord.valid;
    const deliveriesAfterTest = await server.request("/api/projects/proj-hook/webhook/deliveries?limit=20", { headers: session });
    results.deliveryList = {
      status: deliveriesAfterTest.status,
      count: deliveriesAfterTest.json && deliveriesAfterTest.json.deliveries ? deliveriesAfterTest.json.deliveries.length : 0,
      first: deliveriesAfterTest.json && deliveriesAfterTest.json.deliveries ? deliveriesAfterTest.json.deliveries[0] : null
    };

    const design = {
      id: "hook-design",
      name: "Webhook 设计稿",
      format: "sketch",
      parserVersion: 7,
      artboards: [{ name: "首页", width: 375, height: 812, layers: [{ name: "标题", kind: "text", x: 0, y: 0, w: 100, h: 20, text: { content: "Hook" } }] }]
    };
    await server.request("/api/projects/proj-hook/designs/hook-design", { method: "PUT", headers: session, body: design });
    await waitForEvent("design.saved", 2);
    const designRecords = records.filter((item) => item.event === "design.saved");
    results.designEvent = {
      attempts: designRecords.length,
      statuses: designRecords.map((item) => item.status),
      valid: designRecords.every((item) => item.valid),
      designId: designRecords[designRecords.length - 1].body && designRecords[designRecords.length - 1].body.data && designRecords[designRecords.length - 1].body.data.designId,
      source: designRecords[designRecords.length - 1].body && designRecords[designRecords.length - 1].body.data && designRecords[designRecords.length - 1].body.data.source
    };

    let lastStatus = 0;
    for (let i = 0; i < 30; i += 1) {
      const config = await server.request("/api/projects/proj-hook/webhook", { headers: session });
      lastStatus = config.json && config.json.webhook ? config.json.webhook.lastStatus : 0;
      if (lastStatus === 200) break;
      await sleep(100);
    }
    results.retryStatus = lastStatus;
    const designDeliveries = await server.request("/api/projects/proj-hook/webhook/deliveries?limit=20", { headers: session });
    const designDelivery = (designDeliveries.json.deliveries || []).find((item) => item.event === "design.saved");
    results.designDelivery = designDelivery || null;

    const createdComment = await server.request("/api/projects/proj-hook/comments", {
      method: "POST",
      headers: session,
      body: { body: "webhook 测试评论", designId: "hook-design", boardIndex: 0, x: 10, y: 10 }
    });
    const commentId = createdComment.json && createdComment.json.comment && createdComment.json.comment.id;
    await waitForEvent("comment.created", 1);
    const commentRecord = records.find((item) => item.event === "comment.created");
    results.commentEvent = {
      valid: commentRecord && commentRecord.valid,
      excerpt: commentRecord && commentRecord.body && commentRecord.body.data && commentRecord.body.data.excerpt
    };

    await server.request("/api/projects/proj-hook/webhook", {
      method: "PUT",
      headers: session,
      body: { url: hookUrl, secret, events: ["comment.resolved", "comment.reopened"], format: "generic", enabled: true }
    });
    await server.request("/api/projects/proj-hook/comments/" + commentId, {
      method: "PATCH",
      headers: session,
      body: { status: "resolved" }
    });
    await waitForEvent("comment.resolved", 1);
    await server.request("/api/projects/proj-hook/comments/" + commentId, {
      method: "PATCH",
      headers: session,
      body: { status: "open" }
    });
    await waitForEvent("comment.reopened", 1);
    const resolvedRecord = records.find((item) => item.event === "comment.resolved");
    const reopenedRecord = records.find((item) => item.event === "comment.reopened");
    results.statusEvents = {
      resolvedValid: resolvedRecord && resolvedRecord.valid,
      reopenedValid: reopenedRecord && reopenedRecord.valid,
      resolvedStatus: resolvedRecord && resolvedRecord.body && resolvedRecord.body.data && resolvedRecord.body.data.status,
      reopenedStatus: reopenedRecord && reopenedRecord.body && reopenedRecord.body.data && reopenedRecord.body.data.status
    };

    const disabled = await server.request("/api/projects/proj-hook/webhook", {
      method: "PUT",
      headers: session,
      body: { url: hookUrl, secret, events: ["comment.created", "design.saved"], format: "generic", enabled: false }
    });
    const beforeDisabled = records.filter((item) => item.event === "design.saved").length;
    await server.request("/api/projects/proj-hook/designs/hook-design", { method: "PUT", headers: session, body: Object.assign({}, design, { name: "Webhook 设计稿 v2" }) });
    await sleep(700);
    results.disabled = {
      status: disabled.status,
      noNewDelivery: records.filter((item) => item.event === "design.saved").length === beforeDisabled
    };

    /* Explicit resend still works while the automatic hook is disabled. */
    if (!results.designDelivery || !results.designDelivery.id) throw new Error("design delivery record missing");
    const beforeResend = records.filter((item) => item.event === "design.saved").length;
    const resend = await server.request("/api/projects/proj-hook/webhook/deliveries/" +
      encodeURIComponent(results.designDelivery.id) + "/resend", { method: "POST", headers: session, body: {} });
    if (resend.status !== 200) throw new Error("resend failed: " + resend.status + " " + resend.text.slice(0, 300));
    await waitForEvent("design.saved", beforeResend + 1);
    const resendRecord = records.filter((item) => item.event === "design.saved").pop();
    const afterResend = await server.request("/api/projects/proj-hook/webhook/deliveries?limit=20", { headers: session });
    const resentDelivery = (afterResend.json.deliveries || []).find((item) => item.id === (resend.json.result || {}).deliveryId);
    const resentAudit = await server.request("/api/projects/proj-hook/audit?kind=webhook.resent&limit=20", { headers: session });
    results.resend = {
      status: resend.status,
      ok: resend.json && resend.json.result && resend.json.result.ok,
      event: resend.json && resend.json.result && resend.json.result.event,
      newId: resend.json && resend.json.result && resend.json.result.deliveryId,
      valid: resendRecord && resendRecord.valid,
      bodyId: resendRecord && resendRecord.body && resendRecord.body.id,
      recordAttempts: resentDelivery && resentDelivery.attempts,
      recordStatus: resentDelivery && resentDelivery.status,
      audit: resentAudit.json && resentAudit.json.events ? resentAudit.json.events.length : 0
    };

    const feishu = await server.request("/api/projects/proj-hook/webhook", {
      method: "PUT",
      headers: session,
      body: { url: hookUrl, secret, events: ["design.saved"], format: "feishu", enabled: true }
    });
    await server.request("/api/projects/proj-hook/webhook/test", { method: "POST", headers: session, body: {} });
    await waitForEvent("webhook.test", 2);
    const feishuRecord = records.filter((item) => item.event === "webhook.test").pop();
    results.feishu = {
      status: feishu.status,
      msgType: feishuRecord && feishuRecord.body && feishuRecord.body.msg_type,
      hasText: Boolean(feishuRecord && feishuRecord.body && feishuRecord.body.content && /云图/.test(feishuRecord.body.content.text || ""))
    };

    const badScheme = await server.request("/api/projects/proj-hook/webhook", {
      method: "PUT",
      headers: session,
      body: { url: "ftp://example.com/hook", secret, events: ["design.saved"] }
    });
    results.badScheme = { status: badScheme.status, code: badScheme.json && badScheme.json.error && badScheme.json.error.code };

    const audit = await server.request("/api/projects/proj-hook/audit?kind=webhook.updated&limit=20", { headers: session });
    const auditTested = await server.request("/api/projects/proj-hook/audit?kind=webhook.tested&limit=20", { headers: session });
    results.audit = {
      updated: audit.json && audit.json.events ? audit.json.events.length : 0,
      tested: auditTested.json && auditTested.json.events ? auditTested.json.events.length : 0
    };

    /* A delivery that exhausts retries notifies project managers. */
    await server.request("/api/projects", {
      method: "POST",
      headers: session,
      body: { id: "proj-fail", name: "失败通知项目" }
    });
    await server.request("/api/projects/proj-fail/webhook", {
      method: "PUT",
      headers: session,
      body: {
        url: hookUrl.replace(/\/hook$/, "/fail"),
        secret,
        events: ["design.saved"],
        format: "generic",
        enabled: true
      }
    });
    await server.request("/api/projects/proj-fail/designs/fail-design", {
      method: "PUT",
      headers: session,
      body: Object.assign({}, design, { id: "fail-design", name: "失败通知稿" })
    });
    for (let i = 0; i < 80; i += 1) {
      const failedAttempts = records.filter((item) => item.path === "/fail" && item.event === "design.saved").length;
      if (failedAttempts >= 3) break;
      await sleep(100);
    }
    let failureNote = null;
    for (let i = 0; i < 40; i += 1) {
      const notifications = await server.request("/api/notifications", { headers: session });
      const all = notifications.json && notifications.json.notifications ? notifications.json.notifications : [];
      failureNote = all.find((item) => item.kind === "webhook.failed" && item.projectId === "proj-fail");
      if (failureNote) break;
      await sleep(100);
    }
    const failDeliveries = await server.request("/api/projects/proj-fail/webhook/deliveries?limit=20", { headers: session });
    const failedDelivery = (failDeliveries.json.deliveries || []).find((item) => item.event === "design.saved");
    results.failureNotice = {
      found: Boolean(failureNote),
      unread: failureNote ? !failureNote.readAt : false,
      event: failureNote && failureNote.payload && failureNote.payload.event,
      status: failureNote && failureNote.payload && failureNote.payload.status,
      attempts: failureNote && failureNote.payload && failureNote.payload.attempts,
      deliveryId: failureNote && failureNote.payload && failureNote.payload.deliveryId,
      recordedId: failedDelivery && failedDelivery.id,
      recordedOk: failedDelivery && failedDelivery.ok
    };

    const failedOnly = await server.request("/api/projects/proj-fail/webhook/deliveries?event=design.saved&ok=0", { headers: session });
    const successOnly = await server.request("/api/projects/proj-fail/webhook/deliveries?event=design.saved&ok=1", { headers: session });
    const cleared = await server.request("/api/projects/proj-fail/webhook/deliveries", {
      method: "DELETE",
      headers: { authorization: session.authorization }
    });
    const afterClear = await server.request("/api/projects/proj-fail/webhook/deliveries", { headers: session });
    results.deliveryFilters = {
      failed: failedOnly.json.deliveries.length,
      failedStatus: failedOnly.json.deliveries[0] && failedOnly.json.deliveries[0].status,
      success: successOnly.json.deliveries.length,
      cleared: cleared.json && cleared.json.removed,
      afterClear: afterClear.json.deliveries.length
    };

    /* Disabling failure alerts keeps delivery history but sends no notice. */
    await server.request("/api/projects", {
      method: "POST",
      headers: session,
      body: { id: "proj-silent", name: "静默失败项目" }
    });
    const silentHook = await server.request("/api/projects/proj-silent/webhook", {
      method: "PUT",
      headers: session,
      body: {
        url: hookUrl.replace(/\/hook$/, "/fail"),
        secret,
        events: ["design.saved"],
        format: "generic",
        enabled: true,
        notifyFailures: false
      }
    });
    await server.request("/api/projects/proj-silent/designs/silent-design", {
      method: "PUT",
      headers: session,
      body: Object.assign({}, design, { id: "silent-design", name: "静默失败稿" })
    });
    for (let i = 0; i < 80; i += 1) {
      const failedAttempts = records.filter((item) =>
        item.path === "/fail" && item.event === "design.saved" &&
        item.body && item.body.project && item.body.project.id === "proj-silent").length;
      if (failedAttempts >= 3) break;
      await sleep(100);
    }
    let silentNote = null;
    for (let i = 0; i < 20; i += 1) {
      const inbox = await server.request("/api/notifications", { headers: session });
      const all = inbox.json && inbox.json.notifications ? inbox.json.notifications : [];
      silentNote = all.find((item) => item.kind === "webhook.failed" && item.projectId === "proj-silent");
      if (silentNote) break;
      await sleep(100);
    }
    results.silent = {
      notifyFailures: silentHook.json && silentHook.json.webhook && silentHook.json.webhook.notifyFailures,
      notification: Boolean(silentNote),
      records: (await server.request("/api/projects/proj-silent/webhook/deliveries", { headers: session })).json.deliveries.length
    };

    /* A second server with private webhooks disabled must refuse loopback. */
    second = startServer({ WEBHOOK_ALLOW_PRIVATE: "0" });
    await waitForServer(second.request, second.output);
    const reg2 = await second.request("/api/auth/register", {
      method: "POST",
      body: { account: "hook2@example.com", password: "webhook test password" }
    });
    const session2 = { authorization: "Bearer " + reg2.json.token, "content-type": "application/json" };
    await second.request("/api/projects", { method: "POST", headers: session2, body: { id: "proj-hook2", name: "SSRF" } });
    const ssrf = await second.request("/api/projects/proj-hook2/webhook", {
      method: "PUT",
      headers: session2,
      body: { url: hookUrl, secret, events: ["design.saved"], format: "generic", enabled: true }
    });
    results.ssrf = {
      status: ssrf.status,
      code: ssrf.json && ssrf.json.error && ssrf.json.error.code,
      mentionsPrivate: /WEBHOOK_ALLOW_PRIVATE/.test((ssrf.json && ssrf.json.error && ssrf.json.error.message) || "")
    };

    const failures = [];
    if (results.save.status !== 200 || !results.save.enabled) failures.push("save");
    if (!results.test.result || !results.test.result.ok) failures.push("test");
    if (!results.testSignature) failures.push("test signature");
    if (results.deliveryList.status !== 200 || results.deliveryList.count < 1 ||
      !results.deliveryList.first || !results.deliveryList.first.ok ||
      results.deliveryList.first.event !== "webhook.test" ||
      typeof results.deliveryList.first.durationMs !== "number") failures.push("delivery list");
    if (results.designEvent.attempts !== 2 || results.designEvent.statuses[0] !== 500 || results.designEvent.statuses[1] !== 200) failures.push("retry");
    if (!results.designDelivery || results.designDelivery.attempts !== 2 ||
      results.designDelivery.status !== 200 || !results.designDelivery.ok) failures.push("design delivery record");
    if (!results.designEvent.valid || results.designEvent.designId !== "hook-design" || results.designEvent.source !== "web") failures.push("design event");
    if (results.retryStatus !== 200) failures.push("last status");
    if (!results.commentEvent.valid || !results.commentEvent.excerpt) failures.push("comment event");
    if (!results.statusEvents.resolvedValid || results.statusEvents.resolvedStatus !== "resolved") failures.push("comment resolved event");
    if (!results.statusEvents.reopenedValid || results.statusEvents.reopenedStatus !== "open") failures.push("comment reopened event");
    if (!results.disabled.noNewDelivery) failures.push("disabled");
    if (results.resend.status !== 200 || !results.resend.ok || results.resend.event !== "design.saved" ||
      !results.resend.newId || results.resend.bodyId !== results.resend.newId ||
      !results.resend.valid || results.resend.recordAttempts !== 1 ||
      results.resend.recordStatus !== 200 || results.resend.audit < 1) failures.push("resend");
    if (results.feishu.msgType !== "text" || !results.feishu.hasText) failures.push("feishu");
    if (results.badScheme.status !== 400 || results.badScheme.code !== "bad_webhook") failures.push("bad scheme");
    if (results.audit.updated < 3 || results.audit.tested < 2) failures.push("audit");
    if (!results.failureNotice.found || !results.failureNotice.unread ||
      results.failureNotice.event !== "design.saved" ||
      results.failureNotice.status !== 500 ||
      results.failureNotice.attempts !== 3 ||
      results.failureNotice.deliveryId !== results.failureNotice.recordedId ||
      results.failureNotice.recordedOk !== false) failures.push("failure notification");
    if (results.deliveryFilters.failed < 1 || results.deliveryFilters.failedStatus !== 500 ||
      results.deliveryFilters.success !== 0 || results.deliveryFilters.cleared < 1 ||
      results.deliveryFilters.afterClear !== 0) failures.push("delivery filters");
    if (results.silent.notifyFailures !== false || results.silent.notification ||
      results.silent.records < 1) failures.push("silent failure alerts");
    if (results.ssrf.status !== 400 || results.ssrf.code !== "bad_webhook" || !results.ssrf.mentionsPrivate) failures.push("ssrf");
    results.failures = failures;

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.error("webhook test failed:", error && error.stack || error);
    console.error(server ? server.output().slice(-800) : "");
    process.exitCode = 1;
  } finally {
    if (receiver) {
      try { receiver.close(); } catch (error) { /* ignore */ }
    }
    if (server) {
      try { server.proc.kill(); } catch (error) { /* ignore */ }
      await sleep(300);
      try { fs.rmSync(server.dir, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
    }
    if (second) {
      try { second.proc.kill(); } catch (error) { /* ignore */ }
      await sleep(300);
      try { fs.rmSync(second.dir, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
    }
  }
})();
