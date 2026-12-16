/* Persistent nested canvas groups and design assignments, using the real server. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-project-groups-ui-"));
const port = 10720 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "groups-ui.sqlite"),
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
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: debugPort, path: p }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}
async function health() {
  for (let i = 0; i < 100; i += 1) {
    try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-500));
}
function board(name) {
  return {
    name, width: 375, height: 812, background: "#FFFFFF",
    layers: [{ name: name + "标题", kind: "text", x: 24, y: 48, w: 220, h: 32, text: name }]
  };
}

let browser = null;
(async () => {
  const checks = [];
  const results = {};
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "Owner"
    });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "groups-proj", name: "分组测试项目", teamId });
    await request("PUT", "/api/projects/groups-proj/designs/design-a", token, {
      id: "design-a", name: "移动端设计", format: "lanhu", parserVersion: 6,
      artboards: [board("首页"), board("详情")]
    });

    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge"),
      base + "/#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=groups-proj"
    ], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no browser page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") console.log("PAGE ERROR", JSON.stringify(message.params.exceptionDetails));
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const shot = async (name) => {
      const response = await send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
      fs.writeFileSync(path.join(__dirname, "out", name), Buffer.from(response.result.data, "base64"));
    };
    const waitFor = async (expression, timeout = 10000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* navigation can temporarily remove nodes */ }
        await sleep(150);
      }
      throw new Error("timed out: " + expression);
    };
    const rowExpr = (name) => "Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.querySelector('.pj-group-name') && r.querySelector('.pj-group-name').textContent === " + JSON.stringify(name) + ")";
    const createGroup = async (name, parentName) => {
      if (parentName) {
        await ev("(() => { const row = " + rowExpr(parentName) + "; row.querySelector('[data-group-more]').click(); return true; })()");
        await waitFor("!document.getElementById('pjGroupContext').hidden");
        await ev("document.querySelector('[data-pjgroupctx=\"child\"]').click(); true");
      } else {
        await ev("document.getElementById('pjTreeNewGroup').click(); true");
      }
      await waitFor("!document.getElementById('pjGroupDialog').hidden");
      await ev("(() => { const input = document.getElementById('pjGroupName'); input.value = " + JSON.stringify(name) + "; input.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('pjGroupConfirm').click(); return true; })()");
      await waitFor("!!(" + rowExpr(name) + ")");
    };
    const groupMenu = async (name, action) => {
      await ev("(() => { const row = " + rowExpr(name) + "; row.querySelector('[data-group-more]').click(); return true; })()");
      await waitFor("!document.getElementById('pjGroupContext').hidden");
      await ev("document.querySelector('[data-pjgroupctx=" + JSON.stringify(action) + "]').click(); true");
    };
    const moveDesign = async (targetName) => {
      await ev("document.querySelector('.pj-board-item').click(); true");
      await ev("document.querySelector('.pj-board-item [data-board-more]').click(); true");
      await waitFor("!document.getElementById('pjContext').hidden");
      await ev("document.querySelector('[data-pjctx=\"move\"]').click(); true");
      await waitFor("document.querySelectorAll('[data-pjctx-group], [data-pjctx-custom-group]').length > 0");
      await ev("(() => { const buttons = Array.from(document.querySelectorAll('[data-pjctx-group], [data-pjctx-custom-group]')); const target = buttons.find(b => b.textContent.indexOf(" + JSON.stringify(targetName) + ") === 0); if (!target) throw new Error('missing move target ' + " + JSON.stringify(targetName) + "); target.click(); return true; })()");
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1200);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account', 'owner@example.com'); location.reload(); true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-board-item').length === 2");
    results.initial = await ev("({ upload: !!document.getElementById('pjTreeUpload'), newGroup: !!document.getElementById('pjTreeNewGroup'), sort: !!document.getElementById('pjTreeSortBtn'), more: !!document.getElementById('pjTreeMoreBtn'), searchIcon: !!document.getElementById('pjSpBlSearchBtn') && document.getElementById('pjSpBlSearchBtn').getBoundingClientRect().width > 0, names: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent), ungrouped: Array.from(document.querySelectorAll('.pj-group-name')).some(n => n.textContent === '未分组'), groupAdd: !!document.querySelector('[data-group-add]'), autoAddDisabled: (() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.querySelector('.pj-group-name') && r.querySelector('.pj-group-name').textContent === '移动端设计'); return !!row && row.querySelector('[data-group-add]').classList.contains('is-disabled'); })(), ungroupedAdd: (() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.querySelector('.pj-group-name') && r.querySelector('.pj-group-name').textContent === '未分组'); return !!row && !row.querySelector('[data-group-add]').classList.contains('is-disabled'); })(), legacyLanhuTop: (() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.querySelector('.pj-group-name') && r.querySelector('.pj-group-name').textContent === '移动端设计'); const group = row && row.closest('.pj-group'); return !!group && group.parentElement.id === 'pjTreeScroll'; })(), emptyDefault: Array.from(document.querySelectorAll('.pj-group')).some(g => g.querySelector('.pj-group-name').textContent === '设计稿' && g.querySelectorAll('.pj-board-item').length === 0) })");
    check("canvas tree removes the upload entry", !results.initial.upload);
    check("empty imported project has no default 设计稿 group", !results.initial.emptyDefault);
    check("canvas tree exposes a new-group action", results.initial.newGroup);
    check("canvas tree header exposes sort and more", results.initial.sort && results.initial.more);
    check("search is removed from the primary header", !results.initial.searchIcon);
    check("virtual ungrouped group is visible", results.initial.ungrouped);
    check("legacy Lanhu projects are top-level instead of ungrouped", results.initial.legacyLanhuTop);
    check("group rows expose add actions", results.initial.groupAdd);
    check("automatic groups keep add disabled", results.initial.autoAddDisabled);
    check("ungrouped group exposes upload add", results.initial.ungroupedAdd);
    results.moreItems = [];
    results.sortToast = "";
    results.collapseWorked = false;
    if (results.initial.more) {
      await ev("document.getElementById('pjTreeMoreBtn').click(); true");
      await waitFor("!document.getElementById('pjTreeMoreMenu').hidden");
      results.moreItems = await ev("Array.from(document.querySelectorAll('#pjTreeMoreMenu [data-tree-action]')).map(n => n.textContent.trim())");
      await ev("document.getElementById('pjTreeMoreBtn').click(); true");
      await ev("document.querySelector('.pj-group-row[data-group-name=\"移动端设计\"] [data-group-more]').click(); true");
      await waitFor("!document.getElementById('pjGroupContext').hidden");
      await ev("document.querySelector('[data-pjgroupctx=\"search\"]').click(); true");
      await waitFor("!document.getElementById('pjSpBlSearchBox').hidden");
      await ev("document.getElementById('pjSpBlSearchBox').setAttribute('hidden',''); true");
      await ev("document.getElementById('pjTreeSortBtn').click(); true");
      await waitFor("!document.getElementById('pjTreeSortPopover').hidden");
      await ev("document.querySelector('[data-tree-sort=\"name\"]').click(); true");
      results.sortToast = await ev("document.getElementById('pjToast').textContent");
      await ev("document.getElementById('pjTreeSortBtn').click(); document.querySelector('[data-tree-sort=\"custom\"]').click(); true");
      await ev("document.getElementById('pjTreeAllCaret').click(); true");
      results.collapseWorked = await ev("document.getElementById('pjTree').classList.contains('is-mini')");
      if (results.collapseWorked) await ev("document.getElementById('pjTreeExpand').click(); true");
    }
    check("tree more menu only contains project-level actions", results.moreItems.join(",") === "下载图片,全选设计图,分享设计稿");
    check("tree sort and collapse controls work", results.sortToast.indexOf("名称") > -1 && results.collapseWorked);
    await ev("document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'N', shiftKey: true })); true");
    results.shortcut = await ev("!document.getElementById('pjGroupDialog').hidden");
    if (results.shortcut) await ev("document.getElementById('pjGroupCancel').click(); true");
    check("Shift+N opens new group", results.shortcut);
    await shot("canvas-tree-ungrouped.png");

    await createGroup("客户交付");
    await createGroup("首页", "客户交付");
    let detail = await request("GET", "/api/projects/groups-proj", token);
    const root = detail.json.project.canvas.groups.find((g) => g.name === "客户交付");
    const child = detail.json.project.canvas.groups.find((g) => g.name === "首页");
    check("nested group creation persists parentId", !!root && !!child && child.parentId === root.id);
    await ev("window.YTCloud.saveProject({ id: 'groups-proj', name: '分组测试项目', type: 'project', folder: 'all' }).then(() => true)");
    detail = await request("GET", "/api/projects/groups-proj", token);
    check("partial project saves do not erase canvas groups", detail.json.project.canvas.groups.length === 2);

    await moveDesign("客户交付 / 首页");
    await waitFor("(() => { const row = " + rowExpr("首页") + "; return !!row && row.closest('.pj-group').querySelectorAll('.pj-board-item').length === 2; })()");
    results.afterMove = await ev("({ names: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent), childBoards: " + rowExpr("首页") + ".closest('.pj-group').querySelectorAll('.pj-board-item').length })");
    check("moving a design places all its artboards in the custom group", results.afterMove.childBoards === 2 && results.afterMove.names.indexOf("移动端设计") < 0);
    results.designDrag = await ev("(() => { const group = Array.from(document.querySelectorAll('.pj-group')).find(g => g.querySelector('.pj-group-name') && g.querySelector('.pj-group-name').textContent === '首页'); const rows = Array.from(group.querySelectorAll('.pj-board-item')); const source = rows.find(r => r.querySelector('.pj-board-name').textContent === '详情'); const target = rows.find(r => r.querySelector('.pj-board-name').textContent === '首页'); const dt = new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); const fresh = Array.from(document.querySelectorAll('.pj-group')).find(g => g.querySelector('.pj-group-name') && g.querySelector('.pj-group-name').textContent === '首页'); return Array.from(fresh.querySelectorAll('.pj-board-name')).map(n => n.textContent); })()");
    check("design rows support drag sorting inside custom groups", results.designDrag.join(",") === "详情,首页");
    await shot("project-groups-tree.png");

    await send("Page.reload", { ignoreCache: true });
    await waitFor("!!(" + rowExpr("首页") + ") && document.querySelectorAll('.pj-board-item').length === 2");
    detail = await request("GET", "/api/projects/groups-proj", token);
    check("design assignment survives a full reload", detail.json.project.canvas.designGroups["design-a"] === child.id);
    results.designDragReload = await ev("Array.from(" + rowExpr("首页") + ".closest('.pj-group').querySelectorAll('.pj-board-name')).map(n => n.textContent)");
    check("design drag order survives reload", results.designDragReload.join(",") === "详情,首页");
    results.local = await ev("JSON.parse(localStorage.getItem('yt_project_canvas_groups-proj') || 'null')");
    check("canvas metadata is also cached locally", !!results.local && results.local.designGroups["design-a"] === child.id);

    await groupMenu("首页", "rename");
    await waitFor("!!document.querySelector('[data-group-rename]')");
    await ev("(() => { const input = document.querySelector('[data-group-rename]'); input.value = '首页交付'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })); return true; })()");
    await waitFor("!!(" + rowExpr("首页交付") + ")");
    await groupMenu("首页交付", "delete");
    await sleep(250);
    check("non-empty groups cannot be deleted", await ev("!!(" + rowExpr("首页交付") + ")"));

    await moveDesign("未分组");
    await waitFor("Array.from(document.querySelectorAll('.pj-group-name')).some(n => n.textContent === '移动端设计')");
    await groupMenu("首页交付", "delete");
    await waitFor("!document.getElementById('pjGroupDialog').hidden");
    await ev("document.getElementById('pjGroupConfirm').click(); true");
    await waitFor("!(" + rowExpr("首页交付") + ")");
    check("empty custom groups can be deleted", true);

    await createGroup("归档");
    await groupMenu("归档", "up");
    await waitFor("document.querySelector('.pj-group-row .pj-group-name').textContent === '归档'");
    detail = await request("GET", "/api/projects/groups-proj", token);
    check("sibling group reordering persists", detail.json.project.canvas.groups[0].name === "归档");
    await groupMenu("客户交付", "move");
    await waitFor("!document.getElementById('pjGroupDialog').hidden");
    await ev("(() => { const select = document.getElementById('pjGroupParent'); select.value = " + JSON.stringify(detail.json.project.canvas.groups.find((g) => g.name === "归档").id) + "; select.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('pjGroupConfirm').click(); return true; })()");
    await waitFor("(() => { const row = " + rowExpr("客户交付") + "; return !!row && !!row.closest('.pj-group').parentElement.closest('.pj-group'); })()");
    await send("Page.reload", { ignoreCache: true });
    await waitFor("!!(" + rowExpr("客户交付") + ")");
    check("moving a custom group preserves its nesting after reload", await ev("(() => { const row = " + rowExpr("客户交付") + "; return !!row.closest('.pj-group').parentElement.closest('.pj-group'); })()"));
    await shot("project-groups-nested.png");
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "project-groups-ui.json"), JSON.stringify({ results, checks }, null, 2));
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1200);
      server.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
