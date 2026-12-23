
/* Team switcher, team-scoped folder tree and team creation. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-team-switch-"));
const port = 10220 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "team.sqlite"),
    STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0"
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
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = String(payload.length); }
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
  for (let i = 0; i < 120; i++) {
    try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: debugPort, path: p }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

let browser = null;
(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "所有者" });
    const token = owner.json.token;
    const team1 = owner.json.team.id;
    const created = await request("POST", "/api/teams", token, { name: "第二团队" });
    results.createStatus = created.status;
    if (created.status !== 201) throw new Error("create team failed: " + created.text);
    const team2 = created.json.team.id;

    const folder1 = (await request("POST", "/api/folders?teamId=" + encodeURIComponent(team1), token, { name: "团队一文件夹" })).json.folder;
    const folder2 = (await request("POST", "/api/folders?teamId=" + encodeURIComponent(team2), token, { name: "团队二文件夹" })).json.folder;
    await request("POST", "/api/projects", token, { id: "team-one-project", name: "团队一项目", teamId: team1, folder: folder1.id });
    await request("POST", "/api/projects", token, { id: "team-two-project", name: "团队二项目", teamId: team2, folder: folder2.id });
    const resources2 = await request("GET", "/api/resources?teamId=" + encodeURIComponent(team2), token);
    const components2 = await request("GET", "/api/components?teamId=" + encodeURIComponent(team2), token);
    results.resourceProjects = (resources2.json.projects || []).map((project) => project.id);
    results.componentProjects = (components2.json.projects || []).map((project) => project.id);

    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge-profile"), base + "/#/item"], { stdio: "ignore" });

    let page;
    for (let i = 0; i < 100 && !page; i++) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(200);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return; }
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails || {};
        errors.push((detail.exception && detail.exception.description) || detail.text || "exception");
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const waitFor = async (expression, timeout = 8000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await ev(expression)) return true;
        await sleep(150);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1200);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account', 'owner@example.com'); localStorage.setItem('yt_account', 'owner@example.com'); true");
    const stale = { id: "stale-cache", name: "过期缓存项目", type: "project", folder: "all", teamId: team1, cloud: true, created: true };
    await ev("localStorage.setItem('yt_projects', " + JSON.stringify(JSON.stringify([stale])) + "); true");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__staleSeen=false;document.addEventListener('DOMContentLoaded',function(){function check(){if(Array.from(document.querySelectorAll('.wb-card-name')).some(function(n){return n.textContent.trim()==='过期缓存项目';}))window.__staleSeen=true;}check();new MutationObserver(check).observe(document.body,{childList:true,subtree:true});});" });
    await send("Page.reload", { ignoreCache: true });
    await sleep(1400);
    await waitFor("document.getElementById('wbTeamName') && document.getElementById('wbTeamName').textContent === '蓝兔团队'");
    results.staleSeen = await ev("window.__staleSeen === true");
    results.allNode = await ev("!!document.querySelector('#wbTree [data-folder=all]')");
    await ev("(() => { const row = document.querySelector('[data-tree-project=team-one-project]'); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 260, clientY: 320 })); return true; })()");
    await sleep(200);
    results.treeMenu = await ev("Array.from(document.querySelectorAll('#wbCardMenu [data-wb-card-action]')).map(n => n.textContent.trim())");
    await ev("document.body.click(); true");
    await ev("document.querySelector('[data-tree-project-more=team-one-project]').click(); true");
    await sleep(200);
    results.treeMoreMenu = await ev("Array.from(document.querySelectorAll('#wbCardMenu [data-wb-card-action]')).map(n => n.textContent.trim())");
    await ev("document.body.click(); true");
    await ev("(() => { const card = Array.from(document.querySelectorAll('.wb-card')).find(c => c.textContent.indexOf('团队一项目') > -1); card.querySelector('[data-card-more]').click(); return true; })()");
    await sleep(200);
    results.cardMenuItems = await ev("Array.from(document.querySelectorAll('#wbCardMenu [data-wb-card-action]')).map(n => n.textContent.trim())");
    await ev("document.body.click(); true");

    results.first = await ev("({ team: document.getElementById('wbTeamName').textContent, tree: document.getElementById('wbTree').textContent.replace(/\\s+/g, ' ').trim(), cards: Array.from(document.querySelectorAll('.wb-card-name')).map(n => n.textContent.trim()) })");
    await ev("document.getElementById('wbTeam').click(); true");
    await waitFor("!document.getElementById('wbTeamMenu').hidden");
    await ev("(() => { const input = document.getElementById('wbTeamSearch'); input.value = '第二'; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
    await sleep(150);
    results.searchCount = await ev("document.querySelectorAll('[data-wb-team]').length");
    const menuShot = await send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "team-menu.png"), Buffer.from(menuShot.result.data, "base64"));
    await ev("document.querySelector('[data-wb-team=\"" + team2 + "\"]').click(); true");
    await waitFor("document.getElementById('wbTeamName').textContent === '第二团队'");
    await sleep(500);
    const switchedShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(__dirname, "out", "team-switched.png"), Buffer.from(switchedShot.result.data, "base64"));
    results.second = await ev("({ team: document.getElementById('wbTeamName').textContent, tree: document.getElementById('wbTree').textContent.replace(/\\s+/g, ' ').trim(), cards: Array.from(document.querySelectorAll('.wb-card-name')).map(n => n.textContent.trim()) })");

    await ev("document.getElementById('wbTeam').click(); document.getElementById('wbTeamCreate').click(); true");
    await sleep(250);
    await ev("(() => { const input = document.getElementById('wbTeamCreateInput'); input.value = '第三团队'; document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click(); return true; })()");
    await waitFor("document.getElementById('wbTeamName').textContent === '第三团队'");
    const me = await request("GET", "/api/me", token);
    results.teams = me.json.teams.map((team) => team.name);
    results.errors = errors;

    const checks = [
      [results.createStatus === 201, "team creation API works"],
      [results.first.team === "蓝兔团队" && results.first.tree.indexOf("团队一项目") > -1 && results.first.tree.indexOf("团队二项目") < 0, "first team shows only its own tree"],
      [results.treeMoreMenu.join(",") === results.cardMenuItems.join(",") && results.treeMoreMenu.indexOf("重命名") > -1 && results.treeMoreMenu.indexOf("复制项目") > -1 && results.treeMoreMenu.indexOf("移动至文件夹") > -1 && results.treeMoreMenu.indexOf("删除") > -1, "team-space and card project menus expose the same full action set"],
      [!results.allNode, "team space has no misleading All files node"],
      [!results.staleSeen, "cached cloud projects never flash before the server list arrives"],
      [results.treeMenu.join(",") === results.cardMenuItems.join(","), "right-click opens the full project action menu"],
      [results.treeMoreMenu.join(",") === results.cardMenuItems.join(","), "the tree more button opens the same full action menu"],
      [results.searchCount === 1, "team search filters the menu"],
      [results.second.team === "第二团队" && results.second.tree.indexOf("团队二项目") > -1 && results.second.tree.indexOf("团队一项目") < 0, "switching team reloads folders and projects"],
      [results.second.cards.length === 1 && results.second.cards[0] === "团队二项目", "project cards are scoped to the selected team"],
      [results.resourceProjects.join(",") === "team-two-project" && results.componentProjects.join(",") === "team-two-project", "team resources and components are scoped to the selected team"],
      [results.teams.join(",") === "蓝兔团队,第二团队,第三团队", "creating a team from the menu persists it"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "team-switch.json"), JSON.stringify({ results, checks }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
