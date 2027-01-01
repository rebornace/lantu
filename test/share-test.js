/* Share links: a password gate, an expiry, visit counting, and downloads that
   can be switched off. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-share-"));
const port = 9550 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "share.sqlite"),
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
    const url = new URL(base + pathname);
    const isBinary = Buffer.isBuffer(body);
    const payload = body === undefined ? null : isBinary ? body : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (payload) {
      headers["content-type"] = isBinary ? "application/octet-stream" : "application/json";
      headers["content-length"] = String(payload.length);
    }
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary or not json */ }
        resolve({ status: res.statusCode, json, text, buffer, headers: res.headers });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64url");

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

    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "示例所有者" });
    results.register = { status: owner.status, body: owner.text.slice(0, 160) };
    const token = owner.json && owner.json.token;
    await request("POST", "/api/projects", token, { id: "proj-share", name: "分享演示" });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const uploaded = await request("POST", "/api/projects/proj-share/files", token, png, {
      "x-file-name": b64("design.sketch"),
      "x-file-ext": "sketch",
      "x-file-kind": "sketch",
      "x-file-boards": "1",
      "x-file-meta": b64("{}")
    });
    results.upload = uploaded.status;

    const created = await request("POST", "/api/projects/proj-share/share", token, {
      expiresInDays: 7, password: "s3cret", allowDownload: false
    });
    const share = created.json;
    results.created = { status: created.status, staysSevenDays: Boolean(share.expiresAt), hasPassword: share.hasPassword, allowDownload: share.allowDownload, visits: share.visits };

    const noPassword = await request("GET", "/api/share/" + share.token);
    const wrong = await request("GET", "/api/share/" + share.token, "", undefined, { "x-share-password": "nope" });
    const right = await request("GET", "/api/share/" + share.token, "", undefined, { "x-share-password": "s3cret" });
    results.gate = {
      noPassword: noPassword.status, noPasswordCode: noPassword.json && noPassword.json.error && noPassword.json.error.code,
      wrong: wrong.status, wrongCode: wrong.json && wrong.json.error && wrong.json.error.code,
      right: right.status,
      visits: right.json && right.json.share && right.json.share.visits,
      files: right.json && right.json.files && right.json.files.length
    };

    const second = await request("GET", "/api/share/" + share.token + "?password=s3cret");
    results.secondVisit = { status: second.status, visits: second.json.share.visits };

    const fileId = right.json.files[0].id;
    const blockedDownload = await request("GET", "/api/share/" + share.token + "/files/" + fileId, "", undefined, { "x-share-password": "s3cret" });
    results.blockedDownload = { status: blockedDownload.status, code: blockedDownload.json && blockedDownload.json.error && blockedDownload.json.error.code };

    const enabled = await request("POST", "/api/projects/proj-share/share", token, { allowDownload: true });
    const download = await request("GET", "/api/share/" + share.token + "/files/" + fileId, "", undefined, { "x-share-password": "s3cret" });
    results.download = {
      allowDownload: enabled.json.allowDownload,
      status: download.status,
      sameBytes: Buffer.compare(download.buffer, png) === 0
    };

    const ownerView = await request("GET", "/api/projects/proj-share/share", token);
    results.ownerView = ownerView.json.share;

    const rateStatuses = [];
    for (let i = 0; i < 6; i += 1) {
      const attempt = await request("GET", "/api/share/" + share.token, "", undefined, { "x-share-password": "wrong-" + i });
      rateStatuses.push(attempt.status);
    }
    results.rateLimit = { statuses: rateStatuses, lastCode: (await request("GET", "/api/share/" + share.token, "", undefined, { "x-share-password": "s3cret" })).status };

    const unlocked = await request("POST", "/api/projects/proj-share/share", token, { password: "" });
    const afterUnlock = await request("GET", "/api/share/" + share.token);
    results.unlocked = { hasPassword: unlocked.json.hasPassword, openStatus: afterUnlock.status };

    results.checks = {
      linkCreatedWithOptions: results.created.status === 200 && results.created.staysSevenDays === true &&
        results.created.hasPassword === true && results.created.allowDownload === false && results.created.visits === 0,
      passwordGate: results.gate.noPassword === 401 && results.gate.noPasswordCode === "password_required" &&
        results.gate.wrong === 401 && results.gate.wrongCode === "password_wrong" && results.gate.right === 200,
      paysTheContent: results.gate.files === 1 && results.gate.visits === 1,
      countsVisits: results.secondVisit.status === 200 && results.secondVisit.visits === 2,
      downloadCanBeBlocked: results.blockedDownload.status === 403 && results.blockedDownload.code === "download_disabled",
      downloadWorksWhenAllowed: results.download.allowDownload === true && results.download.status === 200 && results.download.sameBytes === true,
      ownerSeesStats: results.ownerView.visits === 2 && results.ownerView.allowDownload === true && results.ownerView.hasPassword === true,
      passwordCanBeRemoved: results.unlocked.hasPassword === false && results.unlocked.openStatus === 200,
      passwordRateLimited: results.rateLimit.statuses.includes(429) && results.rateLimit.lastCode === 429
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
