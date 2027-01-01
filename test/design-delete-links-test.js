/* Deleting one design must clean its comments, versions, search row, resource
   tokens, share entries and delivery endpoint, without touching sibling designs
   or the same design name in another project. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-design-links-"));
const port = 12320 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "links.sqlite"),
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
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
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

function design(id, name, text, colour) {
  return {
    id,
    name,
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页", width: 375, height: 812, background: "#FFFFFF",
      layers: [
        {
          name: "标题", kind: "text", x: 24, y: 40, w: 240, h: 30, depth: 1,
          text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
        },
        { name: "按钮", kind: "shape", x: 24, y: 100, w: 160, h: 44, depth: 1, fill: { hex: colour, alpha: 1 }, radius: 10 }
      ]
    }]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "delete-links@example.com", password: "delete links password", name: "删除联动"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "links-a", name: "删除联动甲" });
    await request("POST", "/api/projects", token, { id: "links-b", name: "删除联动乙" });
    await request("PUT", "/api/projects/links-a/designs/design-a", token, design("design-a", "同名设计稿", "A-UNIQUE 文字", "#AA0001"));
    await request("PUT", "/api/projects/links-a/designs/design-b", token, design("design-b", "第二设计稿", "B-UNIQUE 文字", "#BB0001"));
    await request("PUT", "/api/projects/links-b/designs/design-c", token, design("design-c", "同名设计稿", "C-UNIQUE 文字", "#CC0001"));
    await request("PUT", "/api/projects/links-a/designs/design-a", token, design("design-a", "同名设计稿", "A-UNIQUE 二版", "#AA0001"));
    await request("POST", "/api/projects/links-a/comments", token, {
      body: "A 的评论", designId: "design-a", boardIndex: 0, x: 10, y: 10
    });
    await request("POST", "/api/projects/links-a/comments", token, {
      body: "B 的评论", designId: "design-b", boardIndex: 0, x: 20, y: 20
    });
    await request("POST", "/api/projects/links-a/share", token, { expiresInDays: 7, allowVersions: true });
    const share = (await request("GET", "/api/projects/links-a/share", token)).json.share;
    const apiToken = (await request("POST", "/api/projects/links-a/tokens", token, { name: "删除联动" })).json.token;

    const searchSame = await request("GET", "/api/search?q=" + encodeURIComponent("同名设计稿"), token);
    const resourcesBefore = await request("GET", "/api/resources", token);
    const shareBefore = await request("GET", "/api/share/" + share.token);

    results.before = {
      searchNames: searchSame.json.designs.map((row) => [row.projectId, row.designId, row.name]).sort(),
      shareDesigns: shareBefore.json.designs.map((row) => row.id).sort(),
      colors: ["#AA0001", "#BB0001", "#CC0001"].filter((hex) =>
        resourcesBefore.json.tokens.colors.some((color) => color.hex === hex))
    };

    const removed = await request("DELETE", "/api/projects/links-a/designs/design-a", token);
    const afterDesign = await request("GET", "/api/projects/links-a/designs/design-a", token);
    const afterVersions = await request("GET", "/api/projects/links-a/designs/design-a/versions", token);
    const comments = await request("GET", "/api/projects/links-a/comments", token);
    const searchAfter = await request("GET", "/api/search?q=" + encodeURIComponent("A-UNIQUE"), token);
    const searchSameAfter = await request("GET", "/api/search?q=" + encodeURIComponent("同名设计稿"), token);
    const resourcesAfter = await request("GET", "/api/resources", token);
    const shareAfter = await request("GET", "/api/share/" + share.token);
    const shareDesignA = await request("GET", "/api/share/" + share.token + "/designs/design-a");
    const shareDesignAVersions = await request("GET", "/api/share/" + share.token + "/designs/design-a/versions");
    const deliveryA = await request("GET", "/api/v1/projects/links-a/designs/design-a/delivery", apiToken);
    const deliveryB = await request("GET", "/api/v1/projects/links-a/designs/design-b/delivery", apiToken);

    results.afterA = {
      delete: removed.status,
      design: afterDesign.status,
      versions: afterVersions.status,
      versionCount: afterVersions.json && afterVersions.json.versions ? afterVersions.json.versions.length : null,
      comments: comments.json.comments.map((row) => row.designId).sort(),
      searchUnique: searchAfter.json.designs.length,
      searchSame: searchSameAfter.json.designs.map((row) => [row.projectId, row.designId]).sort(),
      colors: ["#AA0001", "#BB0001", "#CC0001"].filter((hex) =>
        resourcesAfter.json.tokens.colors.some((color) => color.hex === hex)),
      sourceColors: resourcesAfter.json.tokens.colors
        .filter((color) => ["#AA0001", "#BB0001"].indexOf(color.hex) > -1)
        .map((color) => [color.hex, color.sources.map((source) => source.designId).sort()]),
      shareDesigns: shareAfter.json.designs ? shareAfter.json.designs.map((row) => row.id).sort() : [],
      shareDesignA: shareDesignA.status,
      shareVersionsA: shareDesignAVersions.status,
      deliveryA: deliveryA.status,
      deliveryB: deliveryB.status
    };

    /* Delete the sibling too: the project remains but has no searchable design,
       no resource tokens and an empty public design list. */
    await request("DELETE", "/api/projects/links-a/designs/design-b", token);
    const searchB = await request("GET", "/api/search?q=" + encodeURIComponent("B-UNIQUE"), token);
    const resourcesB = await request("GET", "/api/resources", token);
    const shareB = await request("GET", "/api/share/" + share.token);
    const deliveryB2 = await request("GET", "/api/v1/projects/links-a/designs/design-b/delivery", apiToken);
    results.afterB = {
      search: searchB.json.designs.length,
      colors: ["#AA0001", "#BB0001", "#CC0001"].filter((hex) =>
        resourcesB.json.tokens.colors.some((color) => color.hex === hex)),
      shareStatus: shareB.status,
      shareDesigns: shareB.json.designs ? shareB.json.designs.length : null,
      delivery: deliveryB2.status,
      project: (await request("GET", "/api/projects/links-a", token)).status
    };

    results.checks = {
      sameNameDistinct: results.before.searchNames.length === 2 &&
        results.before.searchNames.some((row) => row[0] === "links-a" && row[1] === "design-a") &&
        results.before.searchNames.some((row) => row[0] === "links-b" && row[1] === "design-c"),
      resourcesDistinct: results.before.colors.join(",") === "#AA0001,#BB0001,#CC0001" &&
        results.before.shareDesigns.join(",") === "design-a,design-b",
      deleteRemovesDesign: results.afterA.delete === 200 && results.afterA.design === 404 &&
        results.afterA.versionCount === 0,
      commentsScoped: results.afterA.comments.join(",") === "design-b",
      searchCleaned: results.afterA.searchUnique === 0 && results.afterA.searchSame.length === 1 &&
        results.afterA.searchSame[0][0] === "links-b" && results.afterA.searchSame[0][1] === "design-c",
      resourcesCleaned: results.afterA.colors.join(",") === "#BB0001,#CC0001" &&
        results.afterA.sourceColors.length === 1 &&
        results.afterA.sourceColors[0][0] === "#BB0001" &&
        results.afterA.sourceColors[0][1].join(",") === "design-b",
      shareCleaned: results.afterA.shareDesigns.join(",") === "design-b" &&
        results.afterA.shareDesignA === 404 && results.afterA.shareVersionsA === 404,
      deliveryCleaned: results.afterA.deliveryA === 404 && results.afterA.deliveryB === 200,
      emptyProjectClean: results.afterB.search === 0 && results.afterB.colors.join(",") === "#CC0001" &&
        results.afterB.shareStatus === 200 && results.afterB.shareDesigns === 0 &&
        results.afterB.delivery === 404 && results.afterB.project === 200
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
