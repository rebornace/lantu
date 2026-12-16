/* Real team-folder hierarchy: parentage, moves, cycle guards and delete promotion. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-folder-hierarchy-"));
const port = 10820 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "folders.sqlite"),
    STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (c) => { output += c.toString(); });
server.stderr.on("data", (c) => { output += c.toString(); });
function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = String(payload.length); }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
async function health() {
  for (let i = 0; i < 100; i += 1) {
    try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not start: " + output.slice(-500));
}
(async () => {
  const checks = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    const parent = await request("POST", "/api/folders", token, { name: "父目录" });
    const child = await request("POST", "/api/folders", token, { name: "子目录", parentId: parent.json.folder.id });
    check("create child folder stores parentId", child.status === 201 && child.json.folder.parentId === parent.json.folder.id);
    const list = await request("GET", "/api/folders", token);
    check("folder list exposes parentId", list.json.folders.find((f) => f.id === child.json.folder.id).parentId === parent.json.folder.id);
    await request("POST", "/api/projects", token, { id: "child-project", name: "子目录项目", folder: child.json.folder.id });
    await request("POST", "/api/projects", token, { id: "parent-project", name: "父目录项目", folder: parent.json.folder.id });
    const project = await request("GET", "/api/projects/child-project", token);
    check("project keeps child folder id", project.json.project.folder === child.json.folder.id);
    const cycle = await request("PATCH", "/api/folders/" + parent.json.folder.id, token, { parentId: child.json.folder.id });
    check("moving a folder into its descendant is rejected", cycle.status === 400);
    const otherTeam = await request("POST", "/api/teams", token, { name: "其他团队" });
    const otherFolder = await request("POST", "/api/folders?teamId=" + encodeURIComponent(otherTeam.json.team.id), token, { name: "其他团队文件夹" });
    const crossTeam = await request("POST", "/api/folders", token, { name: "跨团队子目录", parentId: otherFolder.json.folder.id });
    check("cross-team parent is rejected", crossTeam.status === 400);
    await request("POST", "/api/teams/" + teamId + "/members", token, { account: "viewer@example.com", role: "viewer" });
    const viewer = await request("POST", "/api/auth/register", "", { account: "viewer@example.com", password: "member password", name: "Viewer" });
    const forbidden = await request("POST", "/api/folders", viewer.json.token, { name: "无权限目录" });
    check("viewer cannot create folders", forbidden.status === 403);
    const removed = await request("DELETE", "/api/folders/" + parent.json.folder.id, token);
    const afterDelete = await request("GET", "/api/folders", token);
    const promotedProject = await request("GET", "/api/projects/parent-project", token);
    const nestedProject = await request("GET", "/api/projects/child-project", token);
    check("delete promotes direct child folders", removed.status === 200 && afterDelete.json.folders.find((f) => f.id === child.json.folder.id).parentId === "");
    check("delete promotes direct projects", promotedProject.json.project.folder === "all");
    check("nested projects stay with their promoted folder", nestedProject.json.project.folder === child.json.folder.id);
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false]);
  } finally {
    server.kill();
    await new Promise((resolve) => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
