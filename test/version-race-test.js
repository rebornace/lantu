/* Concurrent version saves/restores: all requests succeed, version numbers stay
   unique, no saved version is lost, and the current design is one of the inputs. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-version-race-"));
const port = 11720 + Math.floor(Math.random() * 60);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "race.sqlite"),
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

function design(text) {
  return {
    id: "race-design",
    name: "并发版本",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 24, y: 88, w: 240, h: 30, depth: 1,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

function textOf(designBody) {
  return designBody.artboards[0].layers[0].text.content;
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "race@example.com", password: "race password", name: "并发验收"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "race-proj", name: "并发版本" });
    await request("PUT", "/api/projects/race-proj/designs/race-design", token, design("版本一"));
    await request("PUT", "/api/projects/race-proj/designs/race-design", token, design("版本二"));
    await request("PUT", "/api/projects/race-proj/designs/race-design", token, design("版本三"));
    await request("PUT", "/api/projects/race-proj/designs/race-design", token, design("版本四"));

    const restores = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      request("POST", "/api/projects/race-proj/designs/race-design/versions/" + ((index % 3) + 1) + "/restore", token)
    ));
    const afterRestore = await request("GET", "/api/projects/race-proj/designs/race-design/versions", token);
    const currentAfterRestore = await request("GET", "/api/projects/race-proj/designs/race-design", token);
    const restoreNumbers = afterRestore.json.versions.map((version) => version.versionNo).sort((a, b) => a - b);

    const contents = [];
    for (const version of afterRestore.json.versions) {
      const payload = await request("GET", "/api/projects/race-proj/designs/race-design/versions/" + version.versionNo, token);
      contents.push(textOf(payload.json));
    }
    results.restore = {
      statuses: restores.map((item) => item.status),
      numbers: restoreNumbers,
      unique: restoreNumbers.every((number, index) => number === index + 1),
      current: textOf(currentAfterRestore.json),
      contents: Array.from(new Set(contents)).sort()
    };

    const payloads = Array.from({ length: 20 }, (_, index) => "并发版本 " + (index + 1));
    const saves = await Promise.all(payloads.map((text) =>
      request("PUT", "/api/projects/race-proj/designs/race-design", token, design(text))
    ));
    const afterSave = await request("GET", "/api/projects/race-proj/designs/race-design/versions", token);
    const currentAfterSave = await request("GET", "/api/projects/race-proj/designs/race-design", token);
    const saveNumbers = afterSave.json.versions.map((version) => version.versionNo).sort((a, b) => a - b);
    const allTexts = [textOf(currentAfterSave.json)];
    for (const version of afterSave.json.versions) {
      const payload = await request("GET", "/api/projects/race-proj/designs/race-design/versions/" + version.versionNo, token);
      allTexts.push(textOf(payload.json));
    }
    results.saves = {
      statuses: saves.map((item) => item.status),
      unique: saveNumbers.every((number, index) => number === index + 1),
      numbers: saveNumbers.length,
      missing: payloads.filter((text) => allTexts.indexOf(text) === -1),
      current: textOf(currentAfterSave.json)
    };

    const checks = [
      [results.restore.statuses.every((status) => status === 200), "concurrent restores succeed"],
      [results.restore.unique === true && results.restore.numbers.length >= 3 &&
        results.restore.numbers.length <= 15, "restore version numbers unique"],
      [["版本一", "版本二", "版本三", "版本四"].indexOf(results.restore.current) > -1, "restore current is an input"],
      [results.saves.statuses.every((status) => status === 200), "concurrent saves succeed"],
      [results.saves.unique === true && results.saves.numbers === results.restore.numbers.length + 20, "save version numbers unique"],
      [results.saves.missing.length === 0, "no saved version lost"],
      [payloads.indexOf(results.saves.current) > -1, "save current is one of the writes"]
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
