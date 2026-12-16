/* Delivery checklist: the API and the ZIP expose colour/font/slice/spec gaps,
   and a clean design passes. Runs the real server. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-delivery-check-"));
const port = 10820 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "delivery.sqlite"),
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
        const raw = Buffer.concat(chunks);
        const text = raw.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, raw, headers: res.headers });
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

function readZip(buffer) {
  const out = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extraLen;
    if (method !== 0) throw new Error("unexpected compression method " + method);
    out[name] = buffer.subarray(start, start + size);
    offset = start + size;
  }
  return out;
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function gapsDesign() {
  return {
    id: "check-design",
    name: "缺口设计稿",
    format: "internal",
    parserVersion: 6,
    artboards: [
      {
        name: "首页",
        width: 375,
        height: 812,
        background: "#FFFFFF",
        layers: [
          { name: "标题", kind: "text", x: 24, y: 40, w: 200, h: 30, text: { content: "下单" } },
          { name: "图标", kind: "image", x: 24, y: 100, w: 24, h: 24 },
          { name: "矩形 1", kind: "shape", x: 24, y: 140, w: 0, h: 20, fill: { hex: "#FFFFFF", alpha: 1 } },
          { name: "卡片", kind: "shape", x: 24, y: 180, w: 200, h: 80, fill: { hex: "not-a-color", alpha: 1 }, border: { width: 2 } },
          { name: "头像", kind: "image", x: 24, y: 280, w: 48, h: 48, src: PNG },
          { name: "头像", kind: "image", x: 90, y: 280, w: 48, h: 48, src: PNG }
        ]
      },
      { name: "空板", width: 375, height: 667, layers: [] },
      {
        name: "零尺寸",
        width: 0,
        height: 0,
        layers: [{ name: "底图", kind: "shape", x: 0, y: 0, w: 100, h: 100, fill: { hex: "#EEEEEE", alpha: 1 } }]
      }
    ]
  };
}

function cleanDesign() {
  return {
    id: "check-design",
    name: "缺口设计稿",
    format: "internal",
    parserVersion: 6,
    artboards: [
      {
        name: "首页",
        width: 375,
        height: 812,
        background: "#FFFFFF",
        layers: [
          {
            name: "标题", kind: "text", x: 24, y: 40, w: 200, h: 30,
            text: { content: "下单", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 }, align: "left", letterSpacing: 0 },
            fill: { hex: "#1F2126", alpha: 1 }
          },
          { name: "按钮", kind: "shape", x: 24, y: 100, w: 120, h: 40, fill: { hex: "#2878FF", alpha: 1 }, radius: 8 },
          { name: "头像", kind: "image", x: 24, y: 180, w: 48, h: 48, src: PNG }
        ]
      }
    ]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "项目负责人"
    });
    const session = owner.json.token;
    await request("POST", "/api/projects", session, { id: "check-proj", name: "交付检查测试" });
    await request("PUT", "/api/projects/check-proj/designs/check-design", session, gapsDesign());

    const token = await request("POST", "/api/projects/check-proj/tokens", session, { name: "CI" });
    const apiToken = token.json.token;
    const headersToken = apiToken;

    const delivery = await request("GET", "/api/v1/projects/check-proj/designs/check-design/delivery", headersToken);
    const checklist = delivery.json && delivery.json.delivery && delivery.json.delivery.checklist;
    results.gaps = {
      status: delivery.status,
      ok: checklist && checklist.ok,
      totals: checklist && checklist.totals,
      categories: checklist && checklist.categories,
      firstBoard: checklist && checklist.boards[0] && {
        name: checklist.boards[0].name,
        errors: checklist.boards[0].errors,
        warnings: checklist.boards[0].warnings,
        categories: Array.from(new Set((checklist.boards[0].issues || []).map((issue) => issue.category)))
      }
    };

    const packaged = await request("GET", "/api/v1/projects/check-proj/designs/check-design/package", headersToken);
    const files = readZip(packaged.raw);
    const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
    const checklistFile = JSON.parse(files["checklist.json"].toString("utf8"));
    results.package = {
      status: packaged.status,
      hasChecklist: Boolean(files["checklist.json"]),
      manifest: manifest.checklist,
      fileOk: checklistFile.ok,
      fileBoards: checklistFile.boards.length
    };

    await request("PUT", "/api/projects/check-proj/designs/check-design", session, cleanDesign());
    const clean = await request("GET", "/api/v1/projects/check-proj/designs/check-design/delivery", headersToken);
    const cleanCheck = clean.json && clean.json.delivery && clean.json.delivery.checklist;
    results.clean = {
      status: clean.status,
      ok: cleanCheck && cleanCheck.ok,
      totals: cleanCheck && cleanCheck.totals,
      issues: cleanCheck && cleanCheck.boards.reduce((sum, board) => sum + board.issues.length, 0)
    };

    /* CLI pull --delivery must contain the same design and checklist as the ZIP. */
    const cleanPack = await request("GET", "/api/v1/projects/check-proj/designs/check-design/package", headersToken);
    const cleanZipFiles = readZip(cleanPack.raw);
    const cleanZipDesign = JSON.parse(cleanZipFiles["design.json"].toString("utf8"));
    const cleanZipChecklist = JSON.parse(cleanZipFiles["checklist.json"].toString("utf8"));
    const cliOut = path.join(temp, "cli-export");
    const cliResult = await new Promise((resolve) => {
      const child = spawn(process.execPath, [
        path.join(appDir, "cli", "yuntu.js"), "pull", "--project", "check-proj", "--out", cliOut, "--delivery"
      ], {
        cwd: appDir,
        env: Object.assign({}, process.env, {
          YUNTU_BASE: base,
          YUNTU_TOKEN: apiToken,
          YUNTU_CONFIG: path.join(temp, "cli-config.json")
        }),
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("close", (code) => resolve({ code, stderr }));
    });
    const cliDesignPath = path.join(cliOut, "designs", "check-design.json");
    const cliDeliveryPath = path.join(cliOut, "delivery", "check-design-delivery.json");
    const cliManifestPath = path.join(cliOut, "manifest.json");
    const cliDesign = fs.existsSync(cliDesignPath) ? JSON.parse(fs.readFileSync(cliDesignPath, "utf8")) : null;
    const cliDelivery = fs.existsSync(cliDeliveryPath) ? JSON.parse(fs.readFileSync(cliDeliveryPath, "utf8")) : null;
    const cliManifest = fs.existsSync(cliManifestPath) ? JSON.parse(fs.readFileSync(cliManifestPath, "utf8")) : null;
    results.cli = {
      code: cliResult.code,
      stderr: cliResult.stderr.slice(-200),
      design: Boolean(cliDesign),
      delivery: Boolean(cliDelivery),
      manifest: Boolean(cliManifest),
      sameDesign: Boolean(cliDesign) && JSON.stringify(cliDesign) === JSON.stringify(cleanZipDesign),
      zipDesignLength: JSON.stringify(cleanZipDesign).length,
      cliDesignLength: cliDesign ? JSON.stringify(cliDesign).length : 0,
      zipKeys: Object.keys(cleanZipDesign),
      cliKeys: cliDesign ? Object.keys(cliDesign) : [],
      checklistOk: cliDelivery && cliDelivery.checklist ? cliDelivery.checklist.ok : null,
      zipChecklistOk: cleanZipChecklist.ok,
      boards: cliDesign ? cliDesign.artboards.length : 0,
      manifestDesigns: cliManifest ? cliManifest.designs.length : 0
    };

    const checks = [
      [results.gaps.status === 200, "delivery endpoint"],
      [results.gaps.ok === false, "gaps block delivery"],
      [results.gaps.totals.errors >= 3, "errors counted"],
      [results.gaps.totals.color > 0, "colour gaps"],
      [results.gaps.totals.font > 0, "font gaps"],
      [results.gaps.totals.slice > 0, "slice gaps"],
      [results.gaps.totals.spec > 0, "spec gaps"],
      [results.gaps.firstBoard.name === "首页" && results.gaps.firstBoard.categories.length >= 3, "per-board detail"],
      [results.package.status === 200 && results.package.hasChecklist, "checklist in zip"],
      [results.package.manifest && results.package.manifest.ok === false && results.package.manifest.errors >= 3, "manifest summary"],
      [results.package.fileOk === false && results.package.fileBoards === 3, "checklist.json"],
      [results.clean.status === 200 && results.clean.ok === true, "clean design passes"],
      [results.clean.totals.errors === 0 && results.clean.totals.warnings === 0 && results.clean.issues === 0, "clean totals"],
      [results.cli.code === 0 && results.cli.design && results.cli.delivery && results.cli.manifest, "cli pull"],
      [results.cli.sameDesign === true && results.cli.boards === 1, "cli design matches zip"],
      [results.cli.checklistOk === true && results.cli.zipChecklistOk === true, "cli checklist matches"],
      [results.cli.manifestDesigns === 1, "cli manifest"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
