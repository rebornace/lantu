/* Starts the real server on a temporary database and storage folder, exercises
   accounts / projects / uploads / comments / shares, then stops it again. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-server-"));
const dbPath = path.join(temp, "test.sqlite");
const storageDir = path.join(temp, "files");
const port = 8899 + Math.floor(Math.random() * 200);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STORAGE_DIR: storageDir,
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

function request(pathname, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || "GET",
      headers: options.headers || {}
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(body.toString("utf8")); } catch (error) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function waitForHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await request("/api/health");
      if (res.status === 200) return res.json;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server did not start: " + serverOutput);
}

function b64(value) {
  return Buffer.from(String(value), "utf8").toString("base64url");
}

(async () => {
  const results = {};
  const failures = [];
  function check(name, condition, detail) {
    results[name] = condition ? "pass" : "FAIL" + (detail ? " · " + detail : "");
    if (!condition) failures.push(name + (detail ? " (" + detail + ")" : ""));
  }

  try {
    const health = await waitForHealth();
    check("health", health && health.ok === true, JSON.stringify(health).slice(0, 120));
    check("database driver", health.database && health.database.driver === "sqlite");
    check("storage driver", health.storage && health.storage.driver === "local");

    const login = await request("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: "designer@example.com", password: "server test password" })
    });
    check("first account registration", login.status === 201 && login.json && login.json.token, "status " + login.status);
    const token = login.json && login.json.token;
    const authHeaders = { authorization: "Bearer " + token };

    const me = await request("/api/me", { headers: authHeaders });
    check("me", me.status === 200 && me.json.user.account === "designer@example.com");

    const created = await request("/api/projects", {
      method: "POST",
      headers: Object.assign({ "content-type": "application/json" }, authHeaders),
      body: JSON.stringify({ id: "proj-subscribe", name: "订阅备份 2", folder: "app", cover: "phone" })
    });
    check("create project", created.status === 201 && created.json.project.id === "proj-subscribe");

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const upload = await request("/api/projects/proj-subscribe/files", {
      method: "POST",
      headers: Object.assign({
        "content-type": "application/octet-stream",
        "x-file-name": b64("订阅备份 2.png"),
        "x-file-ext": "png",
        "x-file-kind": "image",
        "x-file-boards": "1",
        "x-file-meta": b64(JSON.stringify({ boards: [{ name: "订阅备份 2", width: 414, height: 896 }] }))
      }, authHeaders),
      body: png
    });
    check("upload file", upload.status === 201 && upload.json.file.size === png.length, "status " + upload.status);
    const file = upload.json && upload.json.file;
    check("content addressed", file && fs.existsSync(path.join(storageDir, "blobs", file.sha256.slice(0, 2), file.sha256.slice(2, 4), file.sha256 + ".png")));

    const list = await request("/api/projects/proj-subscribe/files", { headers: authHeaders });
    check("list files", list.status === 200 && list.json.files.length === 1);

    const content = await request(file.contentPath, { headers: authHeaders });
    check("download file", content.status === 200 && content.body.equals(png), "got " + content.body.length + " bytes");

    const comment = await request("/api/projects/proj-subscribe/comments", {
      method: "POST",
      headers: Object.assign({ "content-type": "application/json" }, authHeaders),
      body: JSON.stringify({ body: "这里的字号再大一点", x: 32, y: 48, designId: "g0-b0" })
    });
    check("add comment", comment.status === 201 && comment.json.comment.body.indexOf("字号") >= 0);
    const commentId = comment.json.comment.id;

    const reply = await request("/api/projects/proj-subscribe/comments", {
      method: "POST",
      headers: Object.assign({ "content-type": "application/json" }, authHeaders),
      body: JSON.stringify({ body: "已经调大了", x: 32, y: 48, designId: "g0-b0", parentId: commentId })
    });
    check("reply to comment", reply.status === 201 && reply.json.comment.parentId === commentId);

    const edited = await request("/api/projects/proj-subscribe/comments/" + reply.json.comment.id, {
      method: "PATCH",
      headers: Object.assign({ "content-type": "application/json" }, authHeaders),
      body: JSON.stringify({ body: "已经调大，请复查" })
    });
    check("edit own reply", edited.status === 200 && edited.json.comment.body.indexOf("复查") >= 0);

    const resolved = await request("/api/projects/proj-subscribe/comments/" + commentId, {
      method: "PATCH",
      headers: Object.assign({ "content-type": "application/json" }, authHeaders),
      body: JSON.stringify({ resolved: true })
    });
    check("resolve comment", resolved.status === 200 && Boolean(resolved.json.comment.resolvedAt));

    const thread = await request("/api/projects/proj-subscribe/comments", { headers: authHeaders });
    check("list comment thread", thread.status === 200 && thread.json.comments.length === 2 &&
      thread.json.comments.some((row) => row.id === commentId && row.resolvedAt) &&
      thread.json.comments.some((row) => row.parentId === commentId));

    const share = await request("/api/projects/proj-subscribe/share", { method: "POST", headers: authHeaders });
    check("create share", share.status === 200 && share.json.token);
    const publicShare = await request(share.json.path);
    check("public share reads project", publicShare.status === 200 && publicShare.json.files.length === 1 && publicShare.json.comments.length === 2);

    const noAuth = await request("/api/projects");
    check("api needs a session", noAuth.status === 401);

    const shell = await request("/");
    check("serves the built site", shell.status === 200 && shell.body.toString("utf8").indexOf("欢迎来到") >= 0);

    /* /api/v1/openapi.json names every route of the API module with its methods, describes each parameter of a
       path, and documents no route that does not exist; the two addresses of the document itself are left out. */
    const openapi = await request("/api/v1/openapi.json");
    const apiRouteDir = path.join(appDir, "server", "src", "routes");
    const apiSource = [path.join(apiRouteDir, "api.ts")]
      .concat(fs.readdirSync(path.join(apiRouteDir, "api")).filter((name) => name.endsWith(".ts")).sort().map((name) => path.join(apiRouteDir, "api", name)))
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    const apiRoutes = new Set();
    for (const match of apiSource.matchAll(/app\.(get|post|put|patch|delete)(?:<[^>]*(?:<[^>]*>[^>]*)?>)?\(\s*(?:\{[^}]*\},\s*)?"(\/api\/v1[^"]*)"/g)) {
      apiRoutes.add(match[1].toUpperCase() + " " + match[2].replace(/:([A-Za-z]+)/g, "{$1}"));
    }
    const documented = new Set();
    const openapiProblems = [];
    for (const [route, item] of Object.entries((openapi.json && openapi.json.paths) || {})) {
      for (const method of ["get", "post", "put", "patch", "delete"]) {
        const operation = item[method];
        if (!operation) continue;
        documented.add(method.toUpperCase() + " " + route);
        const pathParams = Array.from(route.matchAll(/\{([A-Za-z]+)\}/g)).map((one) => one[1]);
        for (const name of pathParams) {
          if (!(operation.parameters || []).some((one) => one && one.in === "path" && one.name === name)) {
            openapiProblems.push(method + " " + route + " leaves " + name + " undescribed");
          }
        }
        for (const one of operation.parameters || []) {
          if (!one || typeof one.name !== "string" || ["path", "query"].indexOf(one.in) < 0) {
            openapiProblems.push(method + " " + route + " has a parameter that is not one: " + JSON.stringify(one).slice(0, 60));
          }
        }
      }
    }
    const itself = (route) => /\/api\/v1\/(openapi\.json|docs)$/.test(route);
    for (const route of apiRoutes) if (!itself(route) && !documented.has(route)) openapiProblems.push("not in the document: " + route);
    for (const route of documented) if (!apiRoutes.has(route)) openapiProblems.push("in the document, but no such route: " + route);
    results.openapi = { routes: apiRoutes.size, documented: documented.size, problems: openapiProblems };
    check("openapi names every v1 route", openapi.status === 200 && openapiProblems.length === 0, openapiProblems.slice(0, 4).join("; "));

    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(dbPath);
    const counts = db.prepare("SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM projects) p, (SELECT COUNT(*) FROM files) f, (SELECT COUNT(*) FROM comments) c").get();
    db.close();
    check("sqlite rows", counts.u === 1 && counts.p === 1 && counts.f === 1 && counts.c === 2, JSON.stringify(counts));

    results.temp = temp;
  } catch (error) {
    failures.push(error && error.stack || String(error));
  } finally {
    server.kill();
  }

  const output = { results, failures, serverLogTail: serverOutput.trim().split(/\r?\n/).slice(-6) };
  console.log(JSON.stringify(output, null, 2));
  if (failures.length) process.exitCode = 1;
  setTimeout(() => {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    process.exit(process.exitCode || 0);
  }, 300);
})();
