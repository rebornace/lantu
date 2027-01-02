/* CLI management views: teams, team members, notifications, project members, project tokens and webhooks, run
   against a real server on a temporary database. */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-cli-"));
const port = 16320 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "cli.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    OPEN_REGISTRATION: "1",
    WEBHOOK_ALLOW_PRIVATE: "1",
    ACCESS_LOG: "0"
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
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (error) { /* ignore */ }
        resolve({ status: res.statusCode, json });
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

function cli(token, args) {
  const result = spawnSync(process.execPath, [path.join(appDir, "cli", "lantu.js")].concat(args), {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      LANTU_BASE: base,
      LANTU_TOKEN: token,
      LANTU_CONFIG: path.join(temp, "no-config.json")
    }),
    encoding: "utf8"
  });
  return { status: result.status, out: result.stdout || "", err: result.stderr || "" };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "cli-owner@example.com", password: "cli owner password", name: "CLI 所有者"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;
    await request("PATCH", "/api/teams/" + encodeURIComponent(teamId), ownerToken, { joinApproval: true });
    const second = await request("POST", "/api/auth/register", "", {
      account: "cli-second@example.com", password: "cli second password", name: "CLI 成员"
    });
    await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/join", second.json.token);

    const accountTokenRes = await request("POST", "/api/me/tokens", ownerToken, {
      name: "CLI", scopes: ["read", "write", "manage", "team"]
    });
    const accountToken = accountTokenRes.json.token;
    await request("POST", "/api/projects", ownerToken, { id: "cli-proj", name: "CLI 项目" });
    await request("POST", "/api/projects/cli-proj/tokens", ownerToken, { name: "CLI Token", scopes: ["read"] });
    await request("PUT", "/api/projects/cli-proj/webhook", ownerToken, {
      url: "http://127.0.0.1:9/hook", events: ["comment.created"], enabled: true
    });
    await request("POST", "/api/projects/cli-proj/webhook/test", ownerToken);

    const runs = {
      teams: cli(accountToken, ["teams"]),
      teamMembers: cli(accountToken, ["team-members", "--team", teamId]),
      teamInvites: cli(accountToken, ["team-invites", "--team", teamId]),
      notifications: cli(accountToken, ["notifications"]),
      notificationsRead: cli(accountToken, ["notifications", "--read"]),
      notificationsAfter: cli(accountToken, ["notifications"]),
      projectMembers: cli(accountToken, ["project-members", "--project", "cli-proj"]),
      projectTokens: cli(accountToken, ["project-tokens", "--project", "cli-proj"]),
      webhook: cli(accountToken, ["webhook", "--project", "cli-proj"]),
      deliveries: cli(accountToken, ["webhook-deliveries", "--project", "cli-proj", "--limit", "5"])
    };
    results.runs = Object.keys(runs).reduce((out, key) => {
      out[key] = { status: runs[key].status, out: runs[key].out.trim().split("\n").slice(0, 4) };
      return out;
    }, {});

    /* ---- write commands ---- */
    const projectsCreate = cli(accountToken, ["projects", "create", "--name", "CLI 新项目", "--category", "web"]);
    const newProjectId = (projectsCreate.out.match(/已创建项目 (\S+)/) || [])[1] || "";
    const projectsUpdate = cli(accountToken, ["projects", "update", "--project", newProjectId, "--name", "CLI 改名项目", "--approval", "on"]);
    const updatedProject = await request("GET", "/api/v1/projects/" + encodeURIComponent(newProjectId), accountToken);
    const projectsDelete = cli(accountToken, ["projects", "delete", "--project", newProjectId]);
    const trash = await request("GET", "/api/v1/trash", accountToken);
    const projectsRestore = cli(accountToken, ["projects", "restore", "--project", newProjectId]);
    const restoredProject = await request("GET", "/api/v1/projects/" + encodeURIComponent(newProjectId), accountToken);

    const commentsAdd = cli(accountToken, ["comments", "add", "--project", "cli-proj", "--body", "CLI 新评论", "--x", "12", "--y", "34"]);
    const commentId = (commentsAdd.out.match(/cmt_[A-Za-z0-9_-]+/) || [])[0] || "";
    const commentsResolve = cli(accountToken, ["comments", "resolve", "--project", "cli-proj", "--comment", commentId]);
    const commentsReopen = cli(accountToken, ["comments", "reopen", "--project", "cli-proj", "--comment", commentId]);
    const commentsAfter = await request("GET", "/api/v1/projects/cli-proj/comments", accountToken);
    const cliComment = (commentsAfter.json.comments || []).filter((item) => item.id === commentId)[0];

    const tokensCreate = cli(accountToken, ["tokens", "create", "--name", "CLI 子令牌", "--scopes", "read,write"]);
    const childToken = (tokensCreate.out.match(/ytk_[A-Za-z0-9_-]+/) || [])[0] || "";
    const childTokenId = (tokensCreate.out.match(/Token\s+(\S+)/) || [])[1] || "";
    const tokensList = cli(accountToken, ["tokens"]);
    const childWhoami = cli(childToken, ["whoami"]);
    const tokensRevoke = cli(accountToken, ["tokens", "revoke", "--id", childTokenId]);
    const childAfterRevoke = cli(childToken, ["whoami"]);

    const projectTokensCreate = cli(accountToken, ["project-tokens", "create", "--project", "cli-proj", "--name", "CLI 写入令牌", "--scopes", "read,write"]);
    const projectChildToken = (projectTokensCreate.out.match(/ytk_[A-Za-z0-9_-]+/) || [])[0] || "";
    const projectChildId = (projectTokensCreate.out.match(/Token\s+(\S+)/) || [])[1] || "";
    const projectTokenWhoami = await request("GET", "/api/v1/token", projectChildToken);
    const projectTokensRevoke = cli(accountToken, ["project-tokens", "revoke", "--project", "cli-proj", "--id", projectChildId]);

    const webhookSet = cli(accountToken, ["webhook", "set", "--project", "cli-proj", "--url", "http://127.0.0.1:9/hook2", "--events", "comment.created,design.saved", "--format", "json", "--enabled", "off"]);
    const webhookAfterSet = cli(accountToken, ["webhook", "--project", "cli-proj"]);
    const webhookTest = cli(accountToken, ["webhook", "test", "--project", "cli-proj"]);
    const webhookDelete = cli(accountToken, ["webhook", "delete", "--project", "cli-proj"]);
    const webhookAfterDelete = cli(accountToken, ["webhook", "--project", "cli-proj"]);

    const foldersCreate = cli(accountToken, ["folders", "create", "--name", "CLI 文件夹", "--team", teamId]);
    const folderId = (foldersCreate.out.match(/已创建文件夹 (\S+)/) || [])[1] || "";
    const foldersList = cli(accountToken, ["folders", "--team", teamId]);
    const foldersUpdate = cli(accountToken, ["folders", "update", "--id", folderId, "--name", "CLI 文件夹二"]);
    const foldersDelete = cli(accountToken, ["folders", "delete", "--id", folderId]);
    const foldersAfter = cli(accountToken, ["folders", "--team", teamId]);

    results.write = {
      projectsCreate: { status: projectsCreate.status, out: projectsCreate.out.trim(), id: newProjectId },
      projectsUpdate: { status: projectsUpdate.status, out: projectsUpdate.out.trim(), name: updatedProject.json && updatedProject.json.project && updatedProject.json.project.name, approval: updatedProject.json && updatedProject.json.project && updatedProject.json.project.approvalEnabled },
      projectsDelete: { status: projectsDelete.status, out: projectsDelete.out.trim(), inTrash: Boolean((trash.json.projects || []).find((item) => item.id === newProjectId)) },
      projectsRestore: { status: projectsRestore.status, out: projectsRestore.out.trim(), name: restoredProject.json && restoredProject.json.project && restoredProject.json.project.name },
      commentsAdd: { status: commentsAdd.status, out: commentsAdd.out.trim(), id: commentId },
      commentsResolve: { status: commentsResolve.status, out: commentsResolve.out.trim() },
      commentsReopen: { status: commentsReopen.status, out: commentsReopen.out.trim(), statusAfter: cliComment && cliComment.status, body: cliComment && cliComment.body },
      tokensCreate: { status: tokensCreate.status, out: tokensCreate.out.trim(), id: childTokenId, secret: Boolean(childToken) },
      tokensList: { status: tokensList.status, out: tokensList.out.trim() },
      childWhoami: { status: childWhoami.status },
      tokensRevoke: { status: tokensRevoke.status, out: tokensRevoke.out.trim() },
      childAfterRevoke: { status: childAfterRevoke.status, err: childAfterRevoke.err.trim() },
      projectTokensCreate: { status: projectTokensCreate.status, out: projectTokensCreate.out.trim(), id: projectChildId, secret: Boolean(projectChildToken) },
      projectTokenWhoami: { status: projectTokenWhoami.status, scopes: projectTokenWhoami.json && projectTokenWhoami.json.token && projectTokenWhoami.json.token.scopes },
      projectTokensRevoke: { status: projectTokensRevoke.status, out: projectTokensRevoke.out.trim() },
      webhookSet: { status: webhookSet.status, out: webhookSet.out.trim() },
      webhookAfterSet: { status: webhookAfterSet.status, out: webhookAfterSet.out.trim() },
      webhookTest: { status: webhookTest.status, err: webhookTest.err.trim() },
      webhookDelete: { status: webhookDelete.status, out: webhookDelete.out.trim() },
      webhookAfterDelete: { status: webhookAfterDelete.status, out: webhookAfterDelete.out.trim() },
      foldersCreate: { status: foldersCreate.status, out: foldersCreate.out.trim(), id: folderId },
      foldersList: { status: foldersList.status, out: foldersList.out.trim() },
      foldersUpdate: { status: foldersUpdate.status, out: foldersUpdate.out.trim() },
      foldersDelete: { status: foldersDelete.status, out: foldersDelete.out.trim() },
      foldersAfter: { status: foldersAfter.status, out: foldersAfter.out.trim() }
    };

    results.checks = {
      teams: runs.teams.status === 0 && runs.teams.out.includes(teamId) && runs.teams.out.includes("owner") && runs.teams.out.includes("蓝兔团队"),
      teamMembers: runs.teamMembers.status === 0 && runs.teamMembers.out.includes("cli-owner@example.com"),
      teamInvites: runs.teamInvites.status === 0 && runs.teamInvites.out.includes("没有待接受的邀请"),
      notifications: runs.notifications.status === 0 && runs.notifications.out.includes("未读 1 条") && runs.notifications.out.includes("team.join.requested"),
      notificationsRead: runs.notificationsRead.status === 0 && runs.notificationsRead.out.includes("已读 1 条") && runs.notificationsRead.out.includes("未读 0 条"),
      notificationsAfter: runs.notificationsAfter.status === 0 && runs.notificationsAfter.out.includes("未读 0 条"),
      projectMembers: runs.projectMembers.status === 0 && runs.projectMembers.out.includes("cli-owner@example.com") && runs.projectMembers.out.includes("可管理"),
      projectTokens: runs.projectTokens.status === 0 && runs.projectTokens.out.includes("CLI Token") && runs.projectTokens.out.includes("read"),
      webhook: runs.webhook.status === 0 && runs.webhook.out.includes("http://127.0.0.1:9/hook") && runs.webhook.out.includes("已启用"),
      deliveries: runs.deliveries.status === 0 && runs.deliveries.out.includes("webhook.test"),
      writeProjects: projectsCreate.status === 0 && Boolean(newProjectId) && projectsCreate.out.includes("CLI 新项目") &&
        projectsUpdate.status === 0 && results.write.projectsUpdate.name === "CLI 改名项目" && results.write.projectsUpdate.approval === true &&
        projectsDelete.status === 0 && results.write.projectsDelete.inTrash === true &&
        projectsRestore.status === 0 && results.write.projectsRestore.name === "CLI 改名项目",
      writeComments: commentsAdd.status === 0 && Boolean(commentId) && commentsResolve.status === 0 &&
        commentsResolve.out.includes("resolved") && commentsReopen.status === 0 &&
        results.write.commentsReopen.statusAfter === "open" && results.write.commentsReopen.body === "CLI 新评论",
      writeTokens: tokensCreate.status === 0 && Boolean(childToken) && Boolean(childTokenId) &&
        results.write.tokensList.out.includes("CLI 子令牌") && results.write.tokensList.out.includes("read,write") &&
        childWhoami.status === 0 && tokensRevoke.status === 0 && childAfterRevoke.status !== 0,
      writeProjectTokens: projectTokensCreate.status === 0 && Boolean(projectChildToken) && Boolean(projectChildId) &&
        results.write.projectTokenWhoami.status === 200 &&
        (results.write.projectTokenWhoami.scopes || []).includes("write") &&
        projectTokensRevoke.status === 0 && projectTokensRevoke.out.includes("已撤销项目 Token"),
      writeWebhooks: webhookSet.status === 0 && webhookSet.out.includes("已保存 Webhook") &&
        results.write.webhookAfterSet.out.includes("http://127.0.0.1:9/hook2") &&
        results.write.webhookAfterSet.out.includes("已停用") &&
        results.write.webhookTest.status !== 0 && results.write.webhookTest.err.includes("Webhook 测试失败") &&
        webhookDelete.status === 0 && results.write.webhookAfterDelete.out.includes("尚未配置 Webhook"),
      writeFolders: foldersCreate.status === 0 && Boolean(folderId) &&
        results.write.foldersList.out.includes("CLI 文件夹") && foldersUpdate.status === 0 &&
        results.write.foldersUpdate.out.includes("CLI 文件夹二") && foldersDelete.status === 0 &&
        results.write.foldersAfter.out.indexOf("CLI 文件夹二") < 0
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
