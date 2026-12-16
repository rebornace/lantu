
/* Recursive Lanhu team directory proxy: folders, paths, pagination and auth. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-lanhu-tree-"));
const port = 9040 + Math.floor(Math.random() * 120);
const base = "http://127.0.0.1:" + port;
const mock = path.join(__dirname, "mock-lanhu-fetch.js");
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "0.0.0.0", DB_PATH: path.join(temp, "tree.sqlite"),
    STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0",
    NODE_OPTIONS: "--require " + JSON.stringify(mock)
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (chunk) => { output += chunk.toString(); });
server.stderr.on("data", (chunk) => { output += chunk.toString(); });

function request(pathname, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method: options.method || "GET", headers: Object.assign({ "content-type": "application/json" }, options.headers || {}) }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (error) { json = null; }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function health() {
  for (let i = 0; i < 100; i++) {
    try { if ((await request("/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not start: " + output);
}

(async () => {
  const checks = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const reg = await request("/api/auth/register", { method: "POST", body: JSON.stringify({ account: "tree@example.com", password: "tree-pass", name: "Tree" }) });
    const token = reg.json.token;
    const auth = { authorization: "Bearer " + token };
    const cookie = "SESSION=abcdefghijklmnopqrstuvwxyz";

    const anonymous = await request("/api/lanhu/team-tree", { method: "POST", body: JSON.stringify({ teamId: "t-1", cookie }) });
    check("requires a cloud session", anonymous.status === 401);

    const missingTeam = await request("/api/lanhu/team-tree", { method: "POST", headers: auth, body: JSON.stringify({ cookie }) });
    check("requires a team id", missingTeam.status === 400);

    const tree = await request("/api/lanhu/team-tree", { method: "POST", headers: auth, body: JSON.stringify({ teamId: "t-1", cookie, folderId: "all" }) });
    check("returns the recursive team tree", tree.status === 200 && tree.json.projects.length === 2);
    check("keeps the source folder path", tree.json.projects.some((p) => p.id === "p-2" && p.folderPath === "文件夹") && tree.json.projects.some((p) => p.id === "p-1" && p.folderPath === ""));
    check("returns folders and truncation state", Array.isArray(tree.json.folders) && tree.json.truncated === false);

    const paged = await request("/api/lanhu/team-tree", { method: "POST", headers: auth, body: JSON.stringify({ teamId: "page-team", cookie, folderId: "all" }) });
    check("reads every directory page", paged.status === 200 && paged.json.projects.length === 101 && paged.json.projects[100].id === "page-100");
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
