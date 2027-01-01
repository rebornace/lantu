/* Deleting a design must also remove its comments and archived versions,
   without touching the other designs in the same project. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-design-delete-"));
const port = 12120 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "delete.sqlite"),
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
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function design(id, text) {
  return {
    id,
    name: "删除测试 " + id,
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#FFFFFF",
      layers: [{
        name: "标题",
        kind: "text",
        x: 24,
        y: 40,
        w: 220,
        h: 30,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "删除测试"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "delete-proj", name: "删除设计稿测试" });
    await request("PUT", "/api/projects/delete-proj/designs/design-a", token, design("design-a", "第一版"));
    await request("PUT", "/api/projects/delete-proj/designs/design-a", token, design("design-a", "第二版"));
    await request("PUT", "/api/projects/delete-proj/designs/design-b", token, design("design-b", "保留"));
    await request("POST", "/api/projects/delete-proj/comments", token, {
      body: "A 的评论", designId: "design-a", boardIndex: 0, x: 10, y: 10
    });
    await request("POST", "/api/projects/delete-proj/comments", token, {
      body: "B 的评论", designId: "design-b", boardIndex: 0, x: 20, y: 20
    });

    const beforeComments = await request("GET", "/api/projects/delete-proj/comments", token);
    const beforeVersions = await request("GET", "/api/projects/delete-proj/designs/design-a/versions", token);
    const removed = await request("DELETE", "/api/projects/delete-proj/designs/design-a", token);
    const afterComments = await request("GET", "/api/projects/delete-proj/comments", token);
    const afterVersions = await request("GET", "/api/projects/delete-proj/designs/design-a/versions", token);
    const afterDesign = await request("GET", "/api/projects/delete-proj/designs/design-a", token);
    const keptDesign = await request("GET", "/api/projects/delete-proj/designs/design-b", token);
    const list = await request("GET", "/api/projects/delete-proj/designs", token);

    results.before = {
      comments: beforeComments.json.comments.length,
      versions: beforeVersions.json.versions.length
    };
    results.remove = { status: removed.status, removed: removed.json && removed.json.removed };
    results.after = {
      comments: afterComments.json.comments.map((item) => item.designId),
      versions: afterVersions.json.versions.length,
      designStatus: afterDesign.status,
      keptStatus: keptDesign.status,
      designs: list.json.designs.map((item) => item.id)
    };

    const checks = [
      [results.before.comments === 2 && results.before.versions === 1, "seed comments and version"],
      [results.remove.status === 200 && results.remove.removed === true, "delete design"],
      [results.after.comments.length === 1 && results.after.comments[0] === "design-b", "only the deleted design's comments are removed"],
      [results.after.versions === 0, "deleted design has no versions"],
      [results.after.designStatus === 404 && results.after.keptStatus === 200, "deleted design is gone, other design remains"],
      [results.after.designs.length === 1 && results.after.designs[0] === "design-b", "design list only has the survivor"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-500) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
