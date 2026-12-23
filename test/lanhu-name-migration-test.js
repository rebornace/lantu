/* Designs imported from Lanhu before names were decoded carry Lanhu's HTML entities
   ("移动&#x2F;web 活动", "制品&amp;心愿单"). The migration that ships with the decoding
   fixes what is already saved: design, board and group names, the Lantu project's own
   name, and the search text. Runs the server three times on one database. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-lanhu-names-"));
const dbPath = path.join(temp, "test.sqlite");
const port = 9290 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const MIGRATION = "040_lanhu_name_entities";

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = payload.length; }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (error) { json = null; }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const searchPath = (query, team) => "/api/search?q=" + encodeURIComponent(query) + "&teamId=" + encodeURIComponent(team);

let server = null;
let output = "";
async function startServer() {
  output = "";
  server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STORAGE_DIR: path.join(temp, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0"
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", (chunk) => { output += chunk.toString(); });
  server.stderr.on("data", (chunk) => { output += chunk.toString(); });
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(200);
  }
  throw new Error("server did not start: " + output);
}

async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  child.kill();
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

/* What the database holds for the seeded designs; read while no server is running. */
function rows() {
  const Database = require(path.join(appDir, "node_modules", "better-sqlite3"));
  const db = new Database(dbPath);
  const out = {};
  db.prepare("select id, project_id, name, revision, updated_at, bytes from designs order by id").all().forEach((row) => {
    out[row.id] = row;
  });
  out.__search = db.prepare("select design_id, text from design_search order by design_id").all();
  out.__migrations = db.prepare("select id from schema_migrations order by id").all().map((row) => row.id);
  out.__projects = db.prepare("select id, name from projects order by id").all();
  db.close();
  return out;
}

(async () => {
  const checks = [];
  /* a failing check prints what the server answered */
  const check = (name, ok, detail) => { checks.push([name, !!ok]); if (!ok && detail) console.log("        " + detail); };
  let token = "";
  let teamId = "";
  try {
    /* 1. A database as an older build left it. */
    await startServer();
    const owner = await request("POST", "/api/auth/register", "", { account: "names@example.com", password: "names password", name: "Names" });
    token = owner.json.token;
    teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "p-names", name: "制品&amp;心愿单", teamId });
    const board = (name) => ({
      id: "b" + name.length + Math.floor(Math.random() * 1e6), name, page: "页面", width: 375, height: 812, layers: [], previewSrc: ""
    });
    const escaped = {
      id: "lanhu-escaped", name: "移动&#x2F;web 活动（蓝湖）", fileName: "移动&#x2F;web 活动（蓝湖项目）",
      format: "lanhu", render: "layers", imageSrc: "", sourceUrl: "https://lanhuapp.com/web/#/item/project/stage?tid=t&pid=p1",
      warnings: "", artboards: [
        Object.assign(board("搜索&#x2F;粮坑-活动"), { lanhuId: "1", lanhuSectorId: "s1", lanhuSectorName: "基础&amp;页面" }),
        Object.assign(board("制品&amp;心愿单页"), { lanhuId: "2", lanhuSectorId: "s1", lanhuSectorName: "基础&amp;页面" }),
        board("首页")
      ],
      lanhu: { projectId: "p1", teamId: "t", parserVersion: 4, sectors: [{ id: "s1", name: "基础&amp;页面", parentId: "", order: 4, imageIds: ["1", "2"] }] }
    };
    const plain = {
      id: "lanhu-plain", name: "普通项目（蓝湖）", fileName: "普通项目（蓝湖项目）", format: "lanhu", render: "layers",
      imageSrc: "", sourceUrl: "", warnings: "", artboards: [board("首页 & 尾页")], lanhu: { projectId: "p2", teamId: "t", parserVersion: 4, sectors: [] }
    };
    const sketch = {
      id: "sketch-escaped", name: "sketch&#x2F;名字（Sketch）", fileName: "sketch&#x2F;名字.sketch", format: "sketch", render: "layers",
      imageSrc: "", sourceUrl: "", warnings: "", artboards: [board("搜索&#x2F;粮坑-活动")]
    };
    for (const design of [escaped, plain, sketch]) {
      const saved = await request("PUT", "/api/projects/p-names/designs/" + design.id, token, design);
      if (saved.status >= 400) throw new Error("design not saved: " + JSON.stringify(saved.json));
    }
    await request("GET", searchPath("粮坑", teamId), token);
    const before = rows();
    check("the database starts the way an older build left it", before["lanhu-escaped"].name === "移动&#x2F;web 活动（蓝湖）" &&
      before.__projects[0].name === "制品&amp;心愿单" && before.__migrations.indexOf(MIGRATION) > -1);
    await stopServer();

    /* 2. The migration has not run on this database yet. */
    const Database = require(path.join(appDir, "node_modules", "better-sqlite3"));
    const db = new Database(dbPath);
    db.prepare("delete from schema_migrations where id = ?").run(MIGRATION);
    db.close();
    await startServer();

    const project = await request("GET", "/api/projects/p-names", token);
    check("the project name is decoded", project.status === 200 && project.json.project.name === "制品&心愿单");

    const design = await request("GET", "/api/projects/p-names/designs/lanhu-escaped", token);
    check("the design and file names are decoded", design.status === 200 && design.json.name === "移动/web 活动（蓝湖）" &&
      design.json.fileName === "移动/web 活动（蓝湖项目）");
    check("the board and group names are decoded, a plain name is left alone",
      design.json.artboards.map((item) => item.name).join("|") === "搜索/粮坑-活动|制品&心愿单页|首页" &&
      design.json.artboards[0].lanhuSectorName === "基础&页面" && design.json.lanhu.sectors[0].name === "基础&页面");
    check("everything else in the design is kept", design.json.format === "lanhu" && design.json.artboards[0].lanhuId === "1" &&
      design.json.lanhu.projectId === "p1" && design.json.sourceUrl === escaped.sourceUrl);

    const meta = await request("GET", "/api/projects/p-names/designs", token);
    const metaOf = (id) => meta.json.designs.find((item) => item.id === id) || {};
    check("the design list shows the decoded names and a fresh update time",
      metaOf("lanhu-escaped").name === "移动/web 活动（蓝湖）" && metaOf("lanhu-escaped").updatedAt > before["lanhu-escaped"].updated_at);

    const untouched = await request("GET", "/api/projects/p-names/designs/sketch-escaped", token);
    const plainDesign = await request("GET", "/api/projects/p-names/designs/lanhu-plain", token);
    check("designs that did not come from Lanhu are not touched", untouched.json.name === "sketch&#x2F;名字（Sketch）" &&
      untouched.json.artboards[0].name === "搜索&#x2F;粮坑-活动");
    check("a Lanhu design with nothing to decode keeps its revision and time",
      plainDesign.json.artboards[0].name === "首页 & 尾页" && metaOf("lanhu-plain").updatedAt === before["lanhu-plain"].updated_at);

    const search = await request("GET", searchPath("粮坑", teamId), token);
    const hit = search.json.designs.find((item) => item.designId === "lanhu-escaped");
    check("search finds the decoded board name", !!hit && hit.matches.join("|").indexOf("搜索/粮坑-活动") > -1 &&
      hit.matches.join("|").indexOf("&#x2F;") === -1, JSON.stringify(search.json).slice(0, 700));
    const entity = await request("GET", searchPath("&#x2F;", teamId), token);
    check("nothing searches for the entity itself in a Lanhu design",
      entity.json.designs.map((item) => item.designId).join(",") === "sketch-escaped", JSON.stringify(entity.json).slice(0, 700));

    const after = rows();
    await stopServer();
    check("only the changed design gets a new revision", after["lanhu-escaped"].revision === before["lanhu-escaped"].revision + 1 &&
      after["lanhu-plain"].revision === before["lanhu-plain"].revision && after["sketch-escaped"].revision === before["sketch-escaped"].revision);
    check("the migration is recorded and the search text was rebuilt from the decoded design",
      after.__migrations.indexOf(MIGRATION) > -1 &&
      (after.__search.find((row) => row.design_id === "lanhu-escaped") || {}).text.indexOf("搜索/粮坑-活动") > -1);

    /* 3. Restarting again changes nothing. */
    await startServer();
    const again = await request("GET", "/api/projects/p-names/designs", token);
    await stopServer();
    const final = rows();
    check("a restart leaves the decoded designs as they are", final["lanhu-escaped"].revision === after["lanhu-escaped"].revision &&
      final.__projects[0].name === "制品&心愿单" && final["lanhu-escaped"].name === "移动/web 活动（蓝湖）");
    const againMeta = again.json.designs.find((item) => item.id === "lanhu-escaped") || {};
    check("the design is still served", again.status === 200 && againMeta.name === "移动/web 活动（蓝湖）" &&
      againMeta.bytes === after["lanhu-escaped"].bytes);
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false]);
  } finally {
    await stopServer();
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    const failed = checks.filter(([, ok]) => !ok);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* still shutting down */ }
    setTimeout(() => process.exit(failed.length ? 1 : 0), 300);
  }
})();
