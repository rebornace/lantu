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
      deliveries: runs.deliveries.status === 0 && runs.deliveries.out.includes("webhook.test")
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
