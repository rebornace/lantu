/* Template boundary: exporting a design JSON into another project copies the
   boards/layers only. Comments, versions, shares, webhooks and stars do not
   follow, and the source project stays untouched. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-template-"));
const port = 12220 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "template.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    WEBHOOK_ALLOW_PRIVATE: "1"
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

function design(text, colour) {
  return {
    id: "source-design",
    name: "模板源稿",
    format: "sketch",
    parserVersion: 7,
    artboards: [
      {
        name: "首页", width: 375, height: 812, background: "#FFFFFF",
        layers: [
          {
            name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1,
            text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
          },
          { name: "按钮", kind: "shape", x: 24, y: 100, w: 160, h: 44, depth: 1, fill: { hex: colour, alpha: 1 }, radius: 10 }
        ]
      },
      { name: "详情", width: 375, height: 812, background: "#F7F8FA", layers: [] }
    ]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "template@example.com", password: "template password", name: "模板验收"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "source-proj", name: "模板源项目" });
    await request("POST", "/api/projects", token, { id: "target-proj", name: "模板目标项目" });
    await request("PUT", "/api/projects/source-proj/designs/source-design", token, design("源标题", "#112233"));
    await request("PUT", "/api/projects/source-proj/designs/source-design", token, design("源标题二版", "#112233"));
    await request("POST", "/api/projects/source-proj/comments", token, {
      body: "源项目评论", designId: "source-design", boardIndex: 0, x: 10, y: 10
    });
    await request("POST", "/api/projects/source-proj/share", token, { expiresInDays: 7 });
    await request("PUT", "/api/projects/source-proj/star", token);
    await request("PUT", "/api/projects/source-proj/webhook", token, {
      url: "http://127.0.0.1:1/hook", secret: "template-secret", events: ["design.saved"], enabled: true
    });

    const exported = await request("GET", "/api/projects/source-proj/designs/source-design", token);
    const template = JSON.parse(JSON.stringify(exported.json));
    template.id = "target-design";
    template.name = "模板目标稿";
    const targetToken = await request("POST", "/api/projects/target-proj/tokens", token, { name: "模板导入", write: true });
    const imported = await request("POST", "/api/v1/projects/target-proj/designs", targetToken.json.token, template);
    const targetDesign = await request("GET", "/api/projects/target-proj/designs/target-design", token);
    const targetVersions = await request("GET", "/api/projects/target-proj/designs/target-design/versions", token);
    const targetComments = await request("GET", "/api/projects/target-proj/comments", token);
    const targetShare = await request("GET", "/api/projects/target-proj/share", token);
    const targetWebhook = await request("GET", "/api/projects/target-proj/webhook", token);
    const targetProject = await request("GET", "/api/projects/target-proj", token);
    const targetResources = await request("GET", "/api/resources", token);
    const targetSearch = await request("GET", "/api/search?q=" + encodeURIComponent("模板目标稿"), token);

    results.target = {
      import: imported.status,
      boards: targetDesign.json.artboards.length,
      layers: targetDesign.json.artboards.reduce((sum, board) => sum + board.layers.length, 0),
      text: targetDesign.json.artboards[0].layers[0].text.content,
      colour: targetDesign.json.artboards[0].layers[1].fill.hex,
      versions: targetVersions.json.versions.length,
      comments: targetComments.json.comments.length,
      share: targetShare.json.share,
      webhook: targetWebhook.json.webhook,
      starred: targetProject.json.project.starred,
      resourceColour: targetResources.json.tokens.colors.some((color) =>
        color.hex === "#112233" && (color.sources || []).some((source) => source.projectId === "target-proj" && source.designId === "target-design")),
      searchHits: targetSearch.json.designs.length
    };

    const sourceDesign = await request("GET", "/api/projects/source-proj/designs/source-design", token);
    const sourceVersions = await request("GET", "/api/projects/source-proj/designs/source-design/versions", token);
    const sourceComments = await request("GET", "/api/projects/source-proj/comments", token);
    const sourceShare = await request("GET", "/api/projects/source-proj/share", token);
    const sourceWebhook = await request("GET", "/api/projects/source-proj/webhook", token);
    const sourceProject = await request("GET", "/api/projects/source-proj", token);
    results.source = {
      text: sourceDesign.json.artboards[0].layers[0].text.content,
      versions: sourceVersions.json.versions.length,
      comments: sourceComments.json.comments.length,
      share: Boolean(sourceShare.json.share),
      webhook: sourceWebhook.json.webhook.enabled,
      starred: sourceProject.json.project.starred
    };

    /* Editing the copy must not touch the source. */
    targetDesign.json.artboards[0].layers[0].text.content = "目标稿单独修改";
    await request("PUT", "/api/projects/target-proj/designs/target-design", token, targetDesign.json);
    const sourceAfter = await request("GET", "/api/projects/source-proj/designs/source-design", token);
    results.isolated = sourceAfter.json.artboards[0].layers[0].text.content;

    results.checks = {
      designCopied: results.target.import === 201 && results.target.boards === 2 &&
        results.target.layers === 2 && results.target.text === "源标题二版" && results.target.colour === "#112233",
      collaborationNotCopied: results.target.versions === 0 && results.target.comments === 0 &&
        results.target.share === null && results.target.webhook === null && results.target.starred === false,
      resourcesAndSearch: results.target.resourceColour === true && results.target.searchHits === 1,
      sourceUntouched: results.source.text === "源标题二版" && results.source.versions === 1 &&
        results.source.comments === 1 && results.source.share === true &&
        results.source.webhook === true && results.source.starred === true,
      copiesIndependent: results.isolated === "源标题二版"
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
