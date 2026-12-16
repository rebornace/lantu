/* Deployment behaviour: JSON request logs, request ids, HTTPS cookie flag and a
   fixed CORS origin. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-ops-"));
const port = 10820 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "ops.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "1",
    CORS_ORIGIN: "https://app.example.com",
    COOKIE_SECURE: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let stdout = "";
let stderr = "";
server.stdout.on("data", (c) => { stdout += c.toString(); });
server.stderr.on("data", (c) => { stderr += c.toString(); });

function request(method, pathname, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const all = Object.assign({}, headers || {});
    if (payload) {
      all["content-type"] = "application/json";
      all["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers: all }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text, headers: res.headers });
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
  throw new Error("server did not start: " + stderr.slice(-300));
}

(async () => {
  let results = {};
  try {
    await waitForServer();
    const allowed = await request("GET", "/api/health", undefined, { origin: "https://app.example.com" });
    const denied = await request("GET", "/api/health", undefined, { origin: "https://evil.example" });
    const registered = await request("POST", "/api/auth/register", {
      account: "owner@example.com", password: "owner password", name: "日志测试"
    }, { origin: "https://app.example.com" });
    await new Promise((r) => setTimeout(r, 400));

    const logLines = stdout.split(/\r?\n/).filter((line) => line.startsWith("{")).map((line) => {
      try { return JSON.parse(line); } catch (error) { return null; }
    }).filter(Boolean);
    const requestLogs = logLines.filter((line) => line.msg === "request");
    const registerLog = requestLogs.filter((line) => line.path === "/api/auth/register")[0];
    const setCookie = String(registered.headers["set-cookie"] || "");

    results = {
      cors: {
        allowed: allowed.headers["access-control-allow-origin"] || "",
        denied: denied.headers["access-control-allow-origin"] || ""
      },
      cookie: setCookie,
      requestId: allowed.headers["x-request-id"] || "",
      logs: requestLogs.slice(-3),
      checks: {}
    };
    results.checks = {
      fixedCorsOrigin: results.cors.allowed === "https://app.example.com" && results.cors.denied === "",
      secureCookie: setCookie.indexOf("Secure") > -1 && setCookie.indexOf("HttpOnly") > -1,
      requestIdHeader: results.requestId.length > 0,
      jsonRequestLogs: requestLogs.length >= 3 && registerLog && registerLog.status === 201 &&
        registerLog.method === "POST" && typeof registerLog.ms === "number" && registerLog.id.length > 0,
      noUnhandledErrors: !/Unhandled|TypeError/.test(stderr)
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(stderr.slice(-400));
    console.error(stdout.slice(-400));
    process.exitCode = 1;
  } finally {
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
