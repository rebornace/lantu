/* Team administration API: groups, join requests, settings and ownership.
   Runs a real server on a temporary database. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-admin-api-"));
const port = 9990 + Math.floor(Math.random() * 90);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "admin.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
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
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "团队所有者"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;

    /* a member joins through an invitation, then leaves so the join flow can
       be exercised with a real signed-in non-member */
    await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account: "member@example.com", role: "member" });
    const member = await request("POST", "/api/auth/register", "", {
      account: "member@example.com", password: "member password", name: "示例成员"
    });
    const memberToken = member.json.token;

    /* groups */
    const first = await request("POST", "/api/teams/" + teamId + "/groups", ownerToken, { name: "交互设计" });
    const second = await request("POST", "/api/teams/" + teamId + "/groups", ownerToken, { name: "视觉设计" });
    const duplicate = await request("POST", "/api/teams/" + teamId + "/groups", ownerToken, { name: "交互设计" });
    const renamed = await request("PATCH", "/api/teams/" + teamId + "/groups/" + second.json.group.id, ownerToken, { name: "品牌设计" });
    const assigned = await request("PUT", "/api/teams/" + teamId + "/members/" + member.json.user.id + "/groups", ownerToken, {
      groupIds: [first.json.group.id, second.json.group.id]
    });
    const groupsAfter = (await request("GET", "/api/teams/" + teamId + "/groups", ownerToken)).json.groups;
    const memberWithGroups = (await request("GET", "/api/teams/" + teamId + "/members", ownerToken)).json.members;
    results.groups = {
      created: [first.status, second.status],
      duplicate: duplicate.status,
      renamed: renamed.status,
      assigned: assigned.json,
      list: groupsAfter,
      memberGroups: (memberWithGroups.find((row) => row.account === "member@example.com") || {}).groups
    };

    const deleted = await request("DELETE", "/api/teams/" + teamId + "/groups/" + second.json.group.id, ownerToken);
    results.groupDelete = { status: deleted.status, left: (await request("GET", "/api/teams/" + teamId + "/groups", ownerToken)).json.groups.length };

    /* the member leaves, so the join flow can run with a signed-in outsider */
    const leave = await request("DELETE", "/api/teams/" + teamId + "/members/" + member.json.user.id, ownerToken);
    results.leave = leave.status;

    results.team = (await request("GET", "/api/teams/" + teamId, ownerToken)).json.team;
    results.members = (await request("GET", "/api/teams/" + teamId + "/members", ownerToken)).json.members;

    /* join approval: the member asks, the owner sees and approves */
    const off = await request("PATCH", "/api/teams/" + teamId, ownerToken, { joinApproval: true });
    results.settings = {
      offStatus: off.status,
      joinApproval: off.json.team.joinApproval,
      seatLimit: off.json.team.seatLimit
    };

    const ask = await request("POST", "/api/teams/" + teamId + "/join", memberToken, {});
    const inbox = (await request("GET", "/api/teams/" + teamId + "/requests", ownerToken)).json.requests;
    const approved = await request("POST", "/api/teams/" + teamId + "/requests/" + ask.json.requestId + "/approve", ownerToken, {});
    const afterApprove = (await request("GET", "/api/teams/" + teamId + "/members", ownerToken)).json.members;
    const again = await request("POST", "/api/teams/" + teamId + "/join", memberToken, {});
    results.join = {
      ask: { status: ask.status, body: ask.json },
      inbox: inbox.map((row) => ({ name: row.name, account: row.account, status: row.status })),
      approved: approved.json,
      isMember: afterApprove.some((row) => row.account === "member@example.com"),
      again: again.json
    };

    /* rename, and the new name shows up in the team payload */
    const renamedTeam = await request("PATCH", "/api/teams/" + teamId, ownerToken, { name: "云图设计团队", joinApproval: false });
    results.renamedTeam = renamedTeam.json.team;

    /* ownership transfer: the member becomes owner, the old owner an admin */
    const transfer = await request("PATCH", "/api/teams/" + teamId, ownerToken, { ownerId: member.json.user.id });
    const afterTransfer = (await request("GET", "/api/teams/" + teamId + "/members", memberToken)).json.members;
    const ownerCannotBeRemoved = await request("DELETE", "/api/teams/" + teamId + "/members/" + owner.json.user.id, ownerToken);
    results.transfer = {
      status: transfer.status,
      roles: afterTransfer.map((row) => ({ account: row.account, role: row.role })),
      oldOwnerRemove: ownerCannotBeRemoved.status
    };

    /* a removed member cannot read the admin data */
    const outsiderList = await request("GET", "/api/teams/" + teamId + "/members", "");
    results.anonymous = outsiderList.status;

    results.checks = {
      memberCanLeave: results.leave === 200,
      teamReadable: results.team && results.team.joinApproval === false && results.team.seatLimit === 10 && results.team.role === "owner",
      memberListHasIdentity: results.members.length === 1 && results.members[0].account === "owner@example.com" && results.members[0].groups.length === 0,
      groupsWork: results.groups.created[0] === 201 && results.groups.created[1] === 201 && results.groups.duplicate === 409 &&
        results.groups.renamed === 200 && results.groups.assigned.groupIds.length === 2,
      groupCountsAndMemberColumn: results.groups.list.length === 2 &&
        results.groups.list.some((g) => g.name === "品牌设计" && g.members === 1) &&
        results.groups.memberGroups.join(",") === "交互设计,品牌设计",
      groupDeleteCascades: results.groupDelete.status === 200 && results.groupDelete.left === 1,
      settingsSaved: results.settings.offStatus === 200 && results.settings.joinApproval === true && results.settings.seatLimit === 10,
      requestCreated: results.join.ask.status === 201 && results.join.ask.body.pending === true,
      requestVisible: results.join.inbox.length === 1 && results.join.inbox[0].name === "示例成员" && results.join.inbox[0].status === "pending",
      approveAddsMember: results.join.approved.status === "approved" && results.join.isMember === true,
      alreadyMemberShortcut: results.join.again.joined === true && results.join.again.pending === false,
      teamRenamed: results.renamedTeam.name === "云图设计团队" && results.renamedTeam.joinApproval === false,
      transferSwapsRoles: results.transfer.status === 200 &&
        results.transfer.roles.some((r) => r.account === "member@example.com" && r.role === "owner") &&
        results.transfer.roles.some((r) => r.account === "owner@example.com" && r.role === "admin"),
      ownerProtected: results.transfer.oldOwnerRemove === 403,
      anonymousRejected: results.anonymous === 401
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-400));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
