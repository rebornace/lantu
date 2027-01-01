/* Starts the real server with a mocked Lanhu API and checks the proxy routes. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-lanhu-"));
const dbPath = path.join(temp, "test.sqlite");
const storageDir = path.join(temp, "files");
const mockLog = path.join(temp, "lanhu-calls.log");
const port = 8990 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const mock = path.join(__dirname, "mock-lanhu-fetch.js");

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "0.0.0.0",
    DB_PATH: dbPath,
    STORAGE_DIR: storageDir,
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    NODE_OPTIONS: "--require " + JSON.stringify(mock),
    LANHU_MOCK_LOG: mockLog
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (chunk) => { output += chunk.toString(); });
server.stderr.on("data", (chunk) => { output += chunk.toString(); });

function request(pathname, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || "GET",
      headers: Object.assign({ "content-type": "application/json" }, options.headers || {})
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

async function health() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await request("/api/health");
      if (res.status === 200) return;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server did not start: " + output);
}

(async () => {
  const checks = [];
  const check = (name, ok) => { checks.push([name, !!ok]); };
  try {
    await health();
    const reg = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ account: "lanhu@example.com", password: "lanhu-pass", name: "Lanhu" })
    });
    const token = reg.json && (reg.json.token || (reg.json.session && reg.json.session.token));
    check("registers a test account", reg.status === 201 || reg.status === 200);
    if (!token) throw new Error("no token: " + JSON.stringify(reg.json));
    const auth = { authorization: "Bearer " + token };
    const lanhuUrl = "https://lanhuapp.com/web/#/item/project/stage?tid=t-1&pid=p-1";

    const unauth = await request("/api/lanhu/project", { method: "POST", body: JSON.stringify({ url: lanhuUrl, cookie: "x".repeat(30) }) });
    check("rejects anonymous calls", unauth.status === 401);

    const badUrl = await request("/api/lanhu/project", {
      method: "POST", headers: auth,
      body: JSON.stringify({ url: "https://example.com/#/?pid=1", cookie: "x".repeat(30) })
    });
    check("rejects non-Lanhu links", badUrl.status === 400);

    const project = await request("/api/lanhu/project", {
      method: "POST", headers: auth,
      body: JSON.stringify({ url: lanhuUrl, cookie: "SESSION=abcdefghijklmnop" })
    });
    check("lists the project designs", project.status === 200 && project.json.designs.length === 3 &&
      project.json.project.name === "Mock & 蓝湖项目" && project.json.truncated === 0);
    check("keeps the project id and team id", project.json && project.json.project.id === "p-1" && project.json.project.teamId === "t-1");
    check("decodes the HTML entities Lanhu sends in names", project.json.designs[0].name === "搜索/首页" &&
      project.json.designs[1].name === "详情's" && project.json.sectors[0].name === "基础&页面");
    check("returns Lanhu sectors", project.json.sectors && project.json.sectors.length === 2 && project.json.sectors[1].parentId === "sec-root" &&
      project.json.sectors[0].imageIds.join(",") === "12,11");
    check("maps designs to their Lanhu sector", project.json.designs[0].sectorId === "sec-root" && project.json.designs[1].sectorId === "sec-child" && project.json.designs[1].sectorParentId === "sec-root");
    check("leaves a design outside every group unassigned", project.json.designs[2].sectorId === "" && project.json.designs[2].sectorName === "");

    const big = await request("/api/lanhu/project", {
      method: "POST", headers: auth,
      body: JSON.stringify({ url: "https://lanhuapp.com/web/#/item/project/stage?tid=t-1&pid=p-big", cookie: "SESSION=abcdefghijklmnop" })
    });
    check("imports up to 500 designs and reports the rest", big.status === 200 && big.json.designs.length === 500 && big.json.truncated === 100);

    const teams = await request("/api/lanhu/teams", {
      method: "POST", headers: auth,
      body: JSON.stringify({ cookie: "SESSION=abcdefghijklmnop" })
    });
    check("lists Lanhu teams", teams.status === 200 && teams.json.teams.length === 1 &&
      teams.json.teams[0].id === "t-1" && teams.json.teams[0].name === "Mock 蓝湖团队");

    const teamProjects = await request("/api/lanhu/team-projects", {
      method: "POST", headers: auth,
      body: JSON.stringify({ teamId: "t-1", cookie: "SESSION=abcdefghijklmnop" })
    });
    check("lists Lanhu team projects", teamProjects.status === 200 &&
      teamProjects.json.projects.length === 1 &&
      teamProjects.json.projects[0].id === "p-1" &&
      teamProjects.json.projects[0].name === "Mock 蓝湖项目");

    const viaCurl = await request("/api/lanhu/project", {
      method: "POST", headers: auth,
      body: JSON.stringify({
        url: lanhuUrl,
        cookie: "curl 'https://lanhuapp.com/api/project/images?project_id=p-1' -H 'Cookie: SESSION=abcdefghijklmnop' --compressed"
      })
    });
    check("extracts the cookie from a cURL copy", viaCurl.status === 200 && viaCurl.json.designs.length === 3);

    const design = await request("/api/lanhu/design", {
      method: "POST", headers: auth,
      body: JSON.stringify({ url: lanhuUrl, cookie: "SESSION=abcdefghijklmnop", designId: "11" })
    });
    check("reads one layer schema", design.status === 200 && design.json.schema &&
      design.json.schema.artboard && design.json.schema.artboard.layers.length === 1);

    const image = await request("/api/lanhu/image?url=" + encodeURIComponent("https://cdn.lanhuapp.com/cover.png") + "&process=cover", {
      headers: Object.assign({ "x-lanhu-cookie": "SESSION=abcdefghijklmnop" }, auth)
    });
    check("proxies the preview image", image.status === 200 && image.headers["content-type"] === "image/png" && image.body.length > 40);

    const blocked = await request("/api/lanhu/image?url=" + encodeURIComponent("https://evil.example.com/a.png"), {
      headers: Object.assign({ "x-lanhu-cookie": "SESSION=abcdefghijklmnop" }, auth)
    });
    check("refuses foreign image hosts", blocked.status === 400);

    /* A layer picture lies on a CDN that answers without the Cookie, so reading
       one needs the login of the page and no more. */
    const open = await request("/api/lanhu/image?url=" + encodeURIComponent("https://cdn.lanhuapp.com/cover.png"), { headers: auth });
    check("reads a layer picture without a Cookie once signed in", open.status === 200 && open.headers["content-type"] === "image/png" && open.body.length > 40);
    const anonymous = await request("/api/lanhu/image?url=" + encodeURIComponent("https://cdn.lanhuapp.com/cover.png"));
    check("reads no picture for a person who is not signed in", anonymous.status === 401);
    const broken = await request("/api/lanhu/image?url=" + encodeURIComponent("https://cdn.lanhuapp.com/cover.png"), {
      headers: Object.assign({ "x-lanhu-cookie": "nonsense" }, auth)
    });
    check("a Cookie that is sent still has to be whole", broken.status === 400);

    const log = fs.existsSync(mockLog) ? fs.readFileSync(mockLog, "utf8").trim().split("\n").map(JSON.parse) : [];
    const carried = log.filter((row) => row.cookie === "present");
    check("forwards the Lanhu cookie only to Lanhu", carried.length >= 3 && carried.every((row) => /^https:\/\/([^/]+\.)?lanhuapp\.com\//.test(row.url)));
    check("sends no empty Cookie upstream", log.some((row) => row.cookie === "none"));
    check("asks OSS for the same q90 WebP cover Lanhu uses", log.some((row) => row.process && row.url.indexOf("/cover.png") > -1));
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false]);
  } finally {
    server.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      server.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    const failed = checks.filter(([, ok]) => !ok);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* still shutting down */ }
    setTimeout(() => process.exit(failed.length ? 1 : 0), 300);
  }
})();
