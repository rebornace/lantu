/* Team members and invitations: an invited account can register even though the
   server is closed, lands in the inviting team with the invited role, admins
   manage members below them, and the last owner can't be removed. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-members-"));
const port = 9450 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "members.sqlite"),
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
    const url = new URL(base + pathname);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method, headers }, (res) => {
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
      account: "owner@example.com", password: "owner password", name: "示例所有者"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;
    results.firstMember = { status: owner.status, team: owner.json.team.name, teamId };

    const list1 = await request("GET", "/api/teams/" + teamId + "/members", ownerToken);
    results.membersInitially = list1.json.members.length;

    /* invite someone who hasn't signed up */
    const invited = await request("POST", "/api/teams/" + teamId + "/members", ownerToken, {
      account: "member@example.com", role: "member"
    });
    results.invite = { status: invited.status, account: invited.json.invite && invited.json.invite.account };

    /* that invitation lets them register on a closed server and joins the team */
    const second = await request("POST", "/api/auth/register", "", {
      account: "member@example.com", password: "member password", name: "示例成员"
    });
    const memberToken = second.json.token;
    results.invitedRegister = {
      status: second.status,
      sameTeam: second.json.team.id === teamId,
      role: second.json.team && second.json.team.name
    };

    const list2 = await request("GET", "/api/teams/" + teamId + "/members", ownerToken);
    results.membersAfterInvite = list2.json.members.map((m) => m.account + ":" + m.role).sort();

    /* a member can look, but not invite or change roles */
    const memberList = await request("GET", "/api/teams/" + teamId + "/members", memberToken);
    const memberInvite = await request("POST", "/api/teams/" + teamId + "/members", memberToken, { account: "x@example.com" });
    results.memberCannotInvite = { list: memberList.status, invite: memberInvite.status, code: memberInvite.json && memberInvite.json.error && memberInvite.json.error.code };

    /* promote, then the new admin may invite */
    const promote = await request("PATCH", "/api/teams/" + teamId + "/members/" + second.json.user.id, ownerToken, { role: "admin" });
    const adminInvite = await request("POST", "/api/teams/" + teamId + "/members", memberToken, { account: "third@example.com", role: "viewer" });
    results.promote = { patch: promote.status, adminInvite: adminInvite.status };

    /* the owner can't be demoted or removed, and the last owner stays */
    const demoteOwner = await request("PATCH", "/api/teams/" + teamId + "/members/" + owner.json.user.id, ownerToken, { role: "member" });
    const removeOwner = await request("DELETE", "/api/teams/" + teamId + "/members/" + owner.json.user.id, ownerToken);
    results.ownerProtected = {
      demote: demoteOwner.status, demoteCode: demoteOwner.json && demoteOwner.json.error && demoteOwner.json.error.code,
      remove: removeOwner.status, removeCode: removeOwner.json && removeOwner.json.error && removeOwner.json.error.code
    };

    /* removing a member works, and they lose access */
    const removed = await request("DELETE", "/api/teams/" + teamId + "/members/" + second.json.user.id, ownerToken);
    const afterRemove = await request("GET", "/api/teams/" + teamId + "/members", ownerToken);
    const removedAccess = await request("GET", "/api/teams/" + teamId + "/members", memberToken);
    results.remove = {
      status: removed.status,
      left: afterRemove.json.members.length,
      removedUserStatus: removedAccess.status
    };

    /* a cancelled invitation doesn't let anyone register */
    const invite4 = await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account: "four@example.com" });
    const invitesList = await request("GET", "/api/teams/" + teamId + "/invites", ownerToken);
    const cancel = await request("DELETE", "/api/teams/" + teamId + "/invites/" + invite4.json.invite.id, ownerToken);
    const register4 = await request("POST", "/api/auth/register", "", { account: "four@example.com", password: "fourth password" });
    results.cancelInvite = {
      listed: invitesList.json.invites.length,
      cancel: cancel.status,
      register: register4.status,
      code: register4.json && register4.json.error && register4.json.error.code
    };

    results.checks = {
      firstAccountOwnsTeam: results.firstMember.status === 201 && results.membersInitially === 1,
      inviteStored: results.invite.status === 201 && results.invite.account === "member@example.com",
      invitedAccountJoinsTeam: results.invitedRegister.status === 201 && results.invitedRegister.sameTeam === true,
      memberListShowsBoth: results.membersAfterInvite.length === 2 &&
        results.membersAfterInvite.indexOf("owner@example.com:owner") > -1 &&
        results.membersAfterInvite.indexOf("member@example.com:member") > -1,
      memberCannotInvite: results.memberCannotInvite.list === 200 && results.memberCannotInvite.invite === 403 &&
        results.memberCannotInvite.code === "forbidden",
      promotedAdminCanInvite: results.promote.patch === 200 && results.promote.adminInvite === 201,
      ownerIsProtected: results.ownerProtected.demote === 403 &&
        (results.ownerProtected.remove === 409 || results.ownerProtected.remove === 403) &&
        (results.ownerProtected.removeCode === "last_owner" || results.ownerProtected.removeCode === "forbidden"),
      removalWorksAndRevokes: results.remove.status === 200 && results.remove.left === 1 && results.remove.removedUserStatus === 404,
      cancelledInviteBlocksRegistration: results.cancelInvite.listed === 2 && results.cancelInvite.cancel === 200 &&
        results.cancelInvite.register === 403 && results.cancelInvite.code === "registration_closed"
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-500));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
