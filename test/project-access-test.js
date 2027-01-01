/* Project-level access: a project is only visible to its members, while team
   owners/admins see every project; project roles decide read/write/manage. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-project-access-"));
const port = 10620 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "access.sqlite"),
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

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const isBinary = Buffer.isBuffer(body);
    const payload = body === undefined ? null : isBinary ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = isBinary ? "application/octet-stream" : "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, buffer });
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

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

(async () => {
  const results = {};
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "团队所有者"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;

    const people = {};
    for (const [key, account, role, name] of [
      ["editor", "editor@example.com", "member", "编辑者"],
      ["viewer", "viewer@example.com", "member", "查看者"],
      ["outsider", "outsider@example.com", "member", "局外人"]
    ]) {
      await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account, role });
      const reg = await request("POST", "/api/auth/register", "", { account, password: "member password", name });
      people[key] = reg.json;
    }

    const createA = await request("POST", "/api/projects", ownerToken, { id: "proj-a", name: "项目 A" });
    const createB = await request("POST", "/api/projects", ownerToken, { id: "proj-b", name: "项目 B" });
    if (!createA.json || !createA.json.project) throw new Error("create A failed: " + createA.status + " " + createA.text);
    if (!createB.json || !createB.json.project) throw new Error("create B failed: " + createB.status + " " + createB.text);
    await request("POST", "/api/projects/proj-a/members", ownerToken, { userId: people.editor.user.id, role: "editor" });
    await request("POST", "/api/projects/proj-a/members", ownerToken, { userId: people.viewer.user.id, role: "viewer" });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 3, 4, 5, 6]);
    const editorPng = Buffer.from(png);
    editorPng[10] = 9;
    const upload = await request("POST", "/api/projects/proj-a/files", ownerToken, png, {
      "x-file-name": b64("封面.png"),
      "x-file-ext": "png",
      "x-file-kind": "image",
      "x-file-boards": "1",
      "x-file-meta": b64("{}")
    });
    if (!upload.json || !upload.json.file) throw new Error("upload failed: " + upload.status + " " + upload.text);
    const fileId = upload.json.file.id;

    const design = {
      id: "design-access",
      name: "画板",
      format: "sketch",
      parserVersion: 7,
      artboards: [{ name: "首页", width: 375, height: 812, layers: [] }]
    };
    await request("PUT", "/api/projects/proj-a/designs/design-access", ownerToken, design);
    await request("POST", "/api/projects/proj-a/comments", ownerToken, { body: "先看这个", x: 10, y: 20 });

    async function list(account) {
      return (await request("GET", "/api/projects", people[account].token)).json.projects.map((p) => p.id).sort();
    }

    results.lists = {
      owner: (await request("GET", "/api/projects", ownerToken)).json.projects.map((p) => p.id).sort(),
      editor: await list("editor"),
      viewer: await list("viewer"),
      outsider: await list("outsider")
    };

    results.read = {
      editorA: (await request("GET", "/api/projects/proj-a", people.editor.token)).status,
      viewerA: (await request("GET", "/api/projects/proj-a", people.viewer.token)).status,
      outsiderA: (await request("GET", "/api/projects/proj-a", people.outsider.token)).status,
      editorB: (await request("GET", "/api/projects/proj-b", people.editor.token)).status,
      outsiderMembers: (await request("GET", "/api/projects/proj-a/members", people.outsider.token)).status,
      editorMembers: (await request("GET", "/api/projects/proj-a/members", people.editor.token)).status
    };

    results.write = {
      editorFile: (await request("POST", "/api/projects/proj-a/files", people.editor.token, editorPng, {
        "x-file-name": b64("编辑.png"), "x-file-ext": "png", "x-file-kind": "image", "x-file-boards": "1", "x-file-meta": b64("{}")
      })).status,
      viewerFile: (await request("POST", "/api/projects/proj-a/files", people.viewer.token, png, {
        "x-file-name": b64("查看.png"), "x-file-ext": "png", "x-file-kind": "image", "x-file-boards": "1", "x-file-meta": b64("{}")
      })).status,
      editorDesign: (await request("PUT", "/api/projects/proj-a/designs/design-editor", people.editor.token, Object.assign({}, design, { id: "design-editor" }))).status,
      viewerDesign: (await request("PUT", "/api/projects/proj-a/designs/design-viewer", people.viewer.token, Object.assign({}, design, { id: "design-viewer" }))).status,
      editorComment: (await request("POST", "/api/projects/proj-a/comments", people.editor.token, { body: "编辑者评论" })).status,
      viewerComment: (await request("POST", "/api/projects/proj-a/comments", people.viewer.token, { body: "查看者评论" })).status
    };

    results.manage = {
      editorRename: (await request("PATCH", "/api/projects/proj-a", people.editor.token, { name: "改名" })).status,
      viewerShare: (await request("GET", "/api/projects/proj-a/share", people.viewer.token)).status,
      editorShare: (await request("GET", "/api/projects/proj-a/share", people.editor.token)).status,
      editorAddMember: (await request("POST", "/api/projects/proj-a/members", people.editor.token, { userId: people.outsider.user.id, role: "viewer" })).status,
      editorDelete: (await request("DELETE", "/api/projects/proj-a", people.editor.token)).status,
      ownerRename: (await request("PATCH", "/api/projects/proj-a", ownerToken, { name: "项目 A" })).status
    };

    results.files = {
      editorContent: (await request("GET", "/api/projects/proj-a/files/" + fileId + "/content", people.editor.token)).status,
      viewerContent: (await request("GET", "/api/projects/proj-a/files/" + fileId + "/content", people.viewer.token)).status,
      outsiderContent: (await request("GET", "/api/projects/proj-a/files/" + fileId + "/content", people.outsider.token)).status,
      viewerDirect: (await request("GET", "/api/files/" + fileId + "/content", people.viewer.token)).status,
      outsiderDirect: (await request("GET", "/api/files/" + fileId + "/content", people.outsider.token)).status
    };

    results.batch = {
      add: (await request("POST", "/api/projects/proj-b/members/batch", ownerToken, {
        userIds: [people.editor.user.id, people.viewer.user.id], role: "viewer"
      })).json,
      editorCannotBatch: (await request("POST", "/api/projects/proj-b/members/batch", people.editor.token, {
        userIds: [people.viewer.user.id], role: "viewer"
      })).status,
      remove: (await request("POST", "/api/projects/proj-b/members/remove", ownerToken, {
        userIds: [people.editor.user.id]
      })).json
    };
    const auditOwner = await request("GET", "/api/teams/" + teamId + "/access", ownerToken);
    const auditEditor = await request("GET", "/api/teams/" + teamId + "/access", people.editor.token);
    results.audit = {
      ownerStatus: auditOwner.status,
      editorStatus: auditEditor.status,
      projectB: (auditOwner.json.projects || []).filter((p) => p.id === "proj-b")[0],
      memberCount: (auditOwner.json.members || []).length
    };

    /* a member can create their own project and is its manager */
    const editorProject = await request("POST", "/api/projects", people.editor.token, { id: "proj-editor", name: "编辑者项目" });
    results.created = {
      status: editorProject.status,
      ownerList: (await request("GET", "/api/projects", ownerToken)).json.projects.map((p) => p.id).sort(),
      editorList: (await request("GET", "/api/projects", people.editor.token)).json.projects.map((p) => p.id).sort(),
      ownerReads: (await request("GET", "/api/projects/proj-editor", ownerToken)).status
    };

    /* adding the outsider as a viewer gives them access; removing it takes it away */
    const addOutsider = await request("POST", "/api/projects/proj-a/members", ownerToken, { userId: people.outsider.user.id, role: "viewer" });
    results.addOutsider = {
      add: addOutsider.status,
      read: (await request("GET", "/api/projects/proj-a", people.outsider.token)).status,
      list: await list("outsider")
    };
    const removeOutsider = await request("DELETE", "/api/projects/proj-a/members/" + people.outsider.user.id, ownerToken);
    results.removeOutsider = {
      remove: removeOutsider.status,
      read: (await request("GET", "/api/projects/proj-a", people.outsider.token)).status,
      list: await list("outsider")
    };

    /* promoting the editor to team admin opens every team project */
    const promote = await request("PATCH", "/api/teams/" + teamId + "/members/" + people.editor.user.id, ownerToken, { role: "admin" });
    const auditAfter = await request("GET", "/api/teams/" + teamId + "/access", people.editor.token);
    results.teamAdmin = {
      promote: promote.status,
      readB: (await request("GET", "/api/projects/proj-b", people.editor.token)).status,
      readOutsiderEmpty: (await request("GET", "/api/projects/proj-a", people.outsider.token)).status,
      audit: auditAfter.status,
      list: (await request("GET", "/api/projects", people.editor.token)).json.projects.map((p) => p.id).sort()
    };

    results.checks = {
      listsFollowMembership: results.lists.owner.join(",") === "proj-a,proj-b" &&
        results.lists.editor.join(",") === "proj-a" &&
        results.lists.viewer.join(",") === "proj-a" &&
        results.lists.outsider.length === 0,
      readNeedsMembership: results.read.editorA === 200 && results.read.viewerA === 200 &&
        results.read.outsiderA === 403 && results.read.editorB === 403 &&
        results.read.outsiderMembers === 403 && results.read.editorMembers === 200,
      editorsWriteViewersRead: results.write.editorFile === 201 && results.write.viewerFile === 403 &&
        results.write.editorDesign === 200 && results.write.viewerDesign === 403 &&
        results.write.editorComment === 201 && results.write.viewerComment === 403,
      onlyManagersManage: results.manage.editorRename === 403 && results.manage.viewerShare === 403 &&
        results.manage.editorShare === 403 && results.manage.editorAddMember === 403 &&
        results.manage.editorDelete === 403 && results.manage.ownerRename === 200,
      filesFollowProjectAccess: results.files.editorContent === 200 && results.files.viewerContent === 200 &&
        results.files.outsiderContent === 403 && results.files.viewerDirect === 200 &&
        results.files.outsiderDirect === 404,
      batchMembersWork: results.batch.add.added === 2 &&
        results.batch.editorCannotBatch === 403 &&
        results.batch.remove.removed === 1,
      auditRespectsRole: results.audit.ownerStatus === 200 && results.audit.editorStatus === 403 &&
        results.audit.memberCount === 4 &&
        results.audit.projectB && results.audit.projectB.members.length === 2 &&
        results.audit.projectB.members.some((entry) => entry.userId === people.viewer.user.id && entry.role === "viewer") &&
        results.audit.projectB.members.some((entry) => entry.role === "manager"),
      memberCanCreateOwn: results.created.status === 201 &&
        results.created.ownerList.join(",") === "proj-a,proj-b,proj-editor" &&
        results.created.editorList.join(",") === "proj-a,proj-editor" &&
        results.created.ownerReads === 200,
      addingAndRemovingWorks: results.addOutsider.add === 201 && results.addOutsider.read === 200 &&
        results.addOutsider.list.join(",") === "proj-a" &&
        results.removeOutsider.remove === 200 && results.removeOutsider.read === 403 &&
        results.removeOutsider.list.length === 0,
      teamAdminSeesAll: results.teamAdmin.promote === 200 && results.teamAdmin.readB === 200 &&
        results.teamAdmin.readOutsiderEmpty === 403 && results.teamAdmin.audit === 200 &&
        results.teamAdmin.list.join(",") === "proj-a,proj-b,proj-editor"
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
