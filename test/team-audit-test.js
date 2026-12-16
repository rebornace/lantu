/* Team-level audit: admins see every project event in their team (including
   projects that were purged), other members do not, and another team's events
   never leak in. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-team-audit-"));
const port = 12820 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "audit.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    OPEN_REGISTRATION: "1",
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

function design(id, text) {
  return {
    id,
    name: "审计设计稿",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 20, y: 20, w: 200, h: 30, depth: 1,
        text: { content: text, size: 20, weight: "500", family: "PingFang SC", lineHeight: 28, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

function auditQuery(options) {
  const query = new URLSearchParams();
  Object.keys(options || {}).forEach((key) => {
    if (options[key] !== undefined && options[key] !== "") query.set(key, String(options[key]));
  });
  return query.toString() ? "?" + query.toString() : "";
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "audit-owner@example.com", password: "audit password", name: "审计管理员"
    });
    const member = await request("POST", "/api/auth/register", "", {
      account: "audit-member@example.com", password: "audit password", name: "审计成员"
    });
    const ownerToken = owner.json.token;
    const memberToken = member.json.token;
    const teamId = owner.json.team.id;
    const otherTeamId = member.json.team.id;

    await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", ownerToken, {
      account: "audit-member@example.com", role: "member"
    });

    /* Another team's project must never show in this team's audit. */
    const otherProject = await request("POST", "/api/projects", memberToken, {
      id: "audit-other-project", name: "另一个团队的项目", teamId: otherTeamId
    });
    await request("PUT", "/api/projects/audit-other-project/designs/other-design", memberToken, design("other-design", "另一个团队"));

    const project = await request("POST", "/api/projects", ownerToken, {
      id: "audit-source", name: "审计源项目"
    });
    await request("PUT", "/api/projects/audit-source/designs/audit-design", ownerToken, design("audit-design", "审计标题"));
    await request("POST", "/api/projects/audit-source/comments", ownerToken, {
      body: "审计评论", designId: "audit-design", boardIndex: 0, x: 10, y: 10
    });
    const copied = await request("POST", "/api/projects/audit-source/copy", ownerToken, {
      name: "审计副本", includeFiles: false
    });

    const allBeforePurge = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({ limit: 500 }), ownerToken);
    const kindsBeforePurge = (allBeforePurge.json.events || []).map((event) => event.kind);
    const otherLeakBefore = (allBeforePurge.json.events || []).some((event) =>
      event.projectId === "audit-other-project" || (event.payload && event.payload.team === otherTeamId));

    await request("DELETE", "/api/projects/audit-source", ownerToken);
    await request("DELETE", "/api/trash/audit-source", ownerToken);

    const all = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({ limit: 500 }), ownerToken);
    const rows = all.json.events || [];
    const purged = rows.filter((event) => event.kind === "project.purged");
    const sourceRows = rows.filter((event) => event.projectId === "audit-source");
    const otherLeakAfter = rows.some((event) => event.projectId === "audit-other-project");

    const purgedFilter = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      kind: "project.purged", limit: 50
    }), ownerToken);
    const projectFilter = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      project: "audit-source", limit: 50
    }), ownerToken);
    const actorFilter = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      actor: owner.json.user.id, limit: 50
    }), ownerToken);
    const future = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      from: "2999-01-01T00:00:00.000Z", limit: 50
    }), ownerToken);
    const pageOne = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      limit: 2, offset: 0
    }), ownerToken);
    const pageTwo = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit" + auditQuery({
      limit: 2, offset: 2
    }), ownerToken);

    const memberDenied = await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit", memberToken);
    const otherTeamDenied = await request("GET", "/api/teams/" + encodeURIComponent(otherTeamId) + "/audit", ownerToken);
    const foreignCreate = await request("POST", "/api/projects", ownerToken, {
      id: "audit-foreign-project", name: "越权项目", teamId: otherTeamId
    });

    results.team = { id: teamId, otherTeamId };
    results.copy = { status: copied.status, id: copied.json && copied.json.project && copied.json.project.id };
    results.beforePurge = {
      total: allBeforePurge.json.total,
      kinds: [...new Set(kindsBeforePurge)],
      otherLeak: otherLeakBefore
    };
    results.afterPurge = {
      total: all.json.total,
      sourceRows: sourceRows.length,
      purged: purged.length,
      purgedTeam: purged.map((event) => event.payload && event.payload.name),
      eventProjectName: purged[0] && purged[0].projectName,
      otherLeak: otherLeakAfter
    };
    results.filters = {
      purgedTotal: purgedFilter.json.total,
      purgedProjectIds: [...new Set((purgedFilter.json.events || []).map((event) => event.projectId))],
      projectTotal: projectFilter.json.total,
      projectOnlySource: (projectFilter.json.events || []).every((event) => event.projectId === "audit-source"),
      actorTotal: actorFilter.json.total,
      actorOnlyOwner: (actorFilter.json.events || []).every((event) => event.userId === owner.json.user.id),
      futureTotal: future.json.total,
      pageOne: (pageOne.json.events || []).map((event) => event.id),
      pageTwo: (pageTwo.json.events || []).map((event) => event.id),
      pageOneHasMore: pageOne.json.hasMore,
      pageOneTotal: pageOne.json.total
    };
    results.access = {
      member: memberDenied.status,
      otherTeam: otherTeamDenied.status,
      foreignCreate: foreignCreate.status,
      unauthenticated: (await request("GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit")).status
    };
    results.checks = {
      beforePurgeHasContent: results.beforePurge.total > 0 &&
        results.beforePurge.kinds.indexOf("project.created") > -1 &&
        results.beforePurge.kinds.indexOf("project.copied") > -1 &&
        results.beforePurge.kinds.indexOf("comment.created") > -1,
      noCrossTeamLeak: results.beforePurge.otherLeak === false && results.afterPurge.otherLeak === false,
      purgedEventKept: results.afterPurge.purged === 1 &&
        results.afterPurge.purgedTeam[0] === "审计源项目" &&
        results.afterPurge.sourceRows > 0,
      purgedFilter: results.filters.purgedTotal === 1 &&
        results.filters.purgedProjectIds.length === 1 &&
        results.filters.purgedProjectIds[0] === "audit-source",
      projectFilter: results.filters.projectTotal > 0 && results.filters.projectOnlySource === true,
      actorFilter: results.filters.actorTotal > 0 && results.filters.actorOnlyOwner === true,
      dateFilter: results.filters.futureTotal === 0,
      pagination: results.filters.pageOne.length === 2 &&
        results.filters.pageTwo.length === 2 &&
        results.filters.pageOne[0] !== results.filters.pageTwo[0] &&
        results.filters.pageOneHasMore === true,
      permissions: results.access.member === 403 &&
        results.access.otherTeam === 404 &&
        results.access.foreignCreate === 403 &&
        results.access.unauthenticated === 401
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
