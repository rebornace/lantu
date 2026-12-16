/* Comment review workflow: assign a reviewer, approve (reviewer or manager),
   reopen, resolve, reject a non-reviewer editor, reassign/clear, audit and
   notifications. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-approval-"));
const port = 9880 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: temp,
    DB_PATH: path.join(temp, "approval.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    OPEN_REGISTRATION: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (data) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(data.length);
    }
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { json = null; }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 160; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner-approval@example.com", password: "approval password", name: "项目负责人"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;
    const reviewer = await request("POST", "/api/auth/register", "", {
      account: "reviewer@example.com", password: "approval password", name: "审核员"
    });
    const reviewerToken = reviewer.json.token;
    const reviewerId = reviewer.json.user.id;
    const other = await request("POST", "/api/auth/register", "", {
      account: "editor@example.com", password: "approval password", name: "其他编辑"
    });
    const otherToken = other.json.token;
    const otherId = other.json.user.id;

    await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account: "reviewer@example.com", role: "member" });
    await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account: "editor@example.com", role: "member" });
    await request("POST", "/api/projects", ownerToken, { id: "approval", name: "审批测试" });
    await request("POST", "/api/projects/approval/members", ownerToken, { userId: reviewerId, role: "editor" });
    await request("POST", "/api/projects/approval/members", ownerToken, { userId: otherId, role: "editor" });

    const disabledReview = await request("POST", "/api/projects/approval/comments", ownerToken, {
      body: "未启用验收时不应指派",
      designId: "design-1",
      boardIndex: 0,
      x: 1,
      y: 2,
      reviewerId
    });
    results.disabled = {
      status: disabledReview.status,
      code: disabledReview.json && disabledReview.json.error && disabledReview.json.error.code
    };
    const enabledProject = await request("PATCH", "/api/projects/approval", ownerToken, { approvalEnabled: true });
    results.enabled = enabledProject.json && enabledProject.json.project && enabledProject.json.project.approvalEnabled;

    const created = await request("POST", "/api/projects/approval/comments", ownerToken, {
      body: "按钮需要再大一点",
      designId: "design-1",
      boardIndex: 0,
      x: 12,
      y: 34,
      reviewerId
    });
    results.create = {
      status: created.status,
      statusValue: created.json && created.json.comment && created.json.comment.status,
      reviewerId: created.json && created.json.comment && created.json.comment.reviewerId,
      reviewerName: created.json && created.json.comment && created.json.comment.reviewerName
    };
    const commentId = created.json && created.json.comment && created.json.comment.id;

    const approved = await request("PATCH", "/api/projects/approval/comments/" + commentId, reviewerToken, { status: "approved" });
    results.approve = {
      status: approved.status,
      statusValue: approved.json && approved.json.comment && approved.json.comment.status,
      approvedBy: approved.json && approved.json.comment && approved.json.comment.approvedBy,
      resolvedAt: Boolean(approved.json && approved.json.comment && approved.json.comment.resolvedAt)
    };

    const listed = await request("GET", "/api/projects/approval/comments", ownerToken);
    const listedRow = listed.json && listed.json.comments && listed.json.comments.filter((row) => row.id === commentId)[0];
    results.list = {
      status: listedRow && listedRow.status,
      reviewerName: listedRow && listedRow.reviewerName,
      approvedAt: Boolean(listedRow && listedRow.approvedAt)
    };

    const reopened = await request("PATCH", "/api/projects/approval/comments/" + commentId, reviewerToken, { status: "open" });
    results.reopen = {
      status: reopened.json && reopened.json.comment && reopened.json.comment.status,
      approvedAt: reopened.json && reopened.json.comment && reopened.json.comment.approvedAt,
      resolvedAt: reopened.json && reopened.json.comment && reopened.json.comment.resolvedAt
    };

    const resolved = await request("PATCH", "/api/projects/approval/comments/" + commentId, reviewerToken, { status: "resolved" });
    results.resolve = { status: resolved.json && resolved.json.comment && resolved.json.comment.status };

    const second = await request("POST", "/api/projects/approval/comments", ownerToken, {
      body: "这条只有验收人能通过",
      designId: "design-1",
      boardIndex: 0,
      x: 40,
      y: 50,
      reviewerId
    });
    const secondId = second.json && second.json.comment && second.json.comment.id;
    const denied = await request("PATCH", "/api/projects/approval/comments/" + secondId, otherToken, { status: "approved" });
    results.nonReviewer = { status: denied.status, code: denied.json && denied.json.error && denied.json.error.code };

    const ownerApprove = await request("PATCH", "/api/projects/approval/comments/" + secondId, ownerToken, { status: "approved" });
    results.managerApprove = { status: ownerApprove.status, value: ownerApprove.json && ownerApprove.json.comment && ownerApprove.json.comment.status };

    const reassigned = await request("PATCH", "/api/projects/approval/comments/" + secondId, ownerToken, { reviewerId: otherId });
    results.reassign = {
      status: reassigned.json && reassigned.json.comment && reassigned.json.comment.reviewerId,
      name: reassigned.json && reassigned.json.comment && reassigned.json.comment.reviewerName
    };
    const cleared = await request("PATCH", "/api/projects/approval/comments/" + secondId, ownerToken, { reviewerId: "" });
    results.clear = { status: cleared.json && cleared.json.comment && cleared.json.comment.reviewerId };

    const auditApproved = await request("GET", "/api/projects/approval/audit?kind=comment.approved&limit=20", ownerToken);
    const auditReviewer = await request("GET", "/api/projects/approval/audit?kind=comment.reviewer&limit=20", ownerToken);
    results.audit = {
      approved: auditApproved.json && auditApproved.json.events ? auditApproved.json.events.length : 0,
      reviewer: auditReviewer.json && auditReviewer.json.events ? auditReviewer.json.events.length : 0
    };

    const reviewerNotes = await request("GET", "/api/notifications", reviewerToken);
    const ownerNotes = await request("GET", "/api/notifications", ownerToken);
    const otherNotes = await request("GET", "/api/notifications", otherToken);
    results.notifications = {
      reviewerReview: (reviewerNotes.json && reviewerNotes.json.notifications || []).some((item) => item.kind === "comment.review"),
      ownerApproved: (ownerNotes.json && ownerNotes.json.notifications || []).some((item) => item.kind === "comment.approved"),
      otherReview: (otherNotes.json && otherNotes.json.notifications || []).some((item) => item.kind === "comment.review")
    };

    const failures = [];
    if (results.disabled.status !== 400 || results.disabled.code !== "approval_disabled") failures.push("disabled approval");
    if (results.enabled !== true) failures.push("enable approval");
    if (results.create.status !== 201 || results.create.statusValue !== "open" || results.create.reviewerId !== reviewerId || results.create.reviewerName !== "审核员") failures.push("create");
    if (results.approve.status !== 200 || results.approve.statusValue !== "approved" || results.approve.approvedBy !== reviewerId || !results.approve.resolvedAt) failures.push("approve");
    if (results.list.status !== "approved" || results.list.reviewerName !== "审核员" || !results.list.approvedAt) failures.push("list");
    if (results.reopen.status !== "open" || results.reopen.approvedAt || results.reopen.resolvedAt) failures.push("reopen");
    if (results.resolve.status !== "resolved") failures.push("resolve");
    if (results.nonReviewer.status !== 403 || results.nonReviewer.code !== "forbidden") failures.push("non reviewer");
    if (results.managerApprove.status !== 200 || results.managerApprove.value !== "approved") failures.push("manager approve");
    if (results.reassign.status !== otherId || results.reassign.name !== "其他编辑") failures.push("reassign");
    if (results.clear.status) failures.push("clear reviewer");
    if (results.audit.approved < 2 || results.audit.reviewer < 1) failures.push("audit");
    if (!results.notifications.reviewerReview || !results.notifications.ownerApproved || !results.notifications.otherReview) failures.push("notifications");
    results.failures = failures;

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.error("approval test failed:", error && error.stack || error);
    console.error(serverOutput.slice(-800));
    process.exitCode = 1;
  } finally {
    server.kill();
    await sleep(300);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* windows lock */ }
  }
})();
