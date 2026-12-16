
/* Workbench create/import actions respect the selected team folder. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-wb-location-"));
const port = 10620 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "wb.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (c) => { output += c.toString(); });
server.stderr.on("data", (c) => { output += c.toString(); });
function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = String(payload.length); }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); let json = null; try { json = JSON.parse(text); } catch (error) {} resolve({ status: res.statusCode, json, text }); });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
function getJson(p) { return new Promise((resolve, reject) => { http.get({ host: "127.0.0.1", port: debugPort, path: p }, (res) => { let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => { try { resolve(JSON.parse(d)); } catch (error) { reject(error); } }); }).on("error", reject); }); }
async function health() { for (let i = 0; i < 100; i++) { try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) {} await sleep(150); } throw new Error("server did not start: " + output); }
let browser = null;
(async () => {
  const results = {};
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    const folder = await request("POST", "/api/folders", token, { name: "目标文件夹" });
    const folderId = folder.json.folder.id;
    const moveTarget = await request("POST", "/api/folders", token, { name: "移动目标", parentId: folderId });
    await request("POST", "/api/projects", token, { id: "legacy-project", name: "旧目录项目", folder: "app" });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 100 && !page; i++) { try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (error) {} if (!page) await sleep(200); }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (event) => { const message = JSON.parse(event.data); if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); } };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => { const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails)); return response.result.result.value; };
    const shot = async (name) => {
      const response = await send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
      fs.writeFileSync(path.join(__dirname, "out", name), Buffer.from(response.result.data, "base64"));
    };
    const waitFor = async (expression, timeout = 8000) => { const started = Date.now(); while (Date.now() - started < timeout) { if (await ev(expression)) return true; await sleep(150); } throw new Error("timed out: " + expression); };
    await send("Page.enable"); await sleep(1300);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account', 'owner@example.com'); localStorage.setItem('yt_account', 'owner@example.com'); location.reload(); true");
    await waitFor("!!document.querySelector('[data-folder=\"" + folderId + "\"]')");
    results.initial = await ev("({ spaceAdd: !!document.getElementById('wbSpaceAdd'), spaceRoot: !!document.getElementById('wbSpaceRoot'), folderCard: !!document.querySelector('[data-add=folder]'), legacyTree: !!document.querySelector('[data-tree-project=\"legacy-project\"]'), location: document.getElementById('wbCreateLocation') && document.getElementById('wbCreateLocation').textContent })");
    await ev("document.getElementById('wbSpaceRoot').click(); true");
    results.root = await ev("({ location: document.getElementById('wbCreateLocation').textContent, active: document.getElementById('wbSpaceRoot').classList.contains('is-active') })");
    await ev("document.querySelector('[data-folder=\"" + folderId + "\"]').click(); true");
    await sleep(300);
    results.selected = await ev("({ location: document.getElementById('wbCreateLocation') && document.getElementById('wbCreateLocation').textContent, active: document.querySelector('[data-folder=\"" + folderId + "\"]').classList.contains('is-active') })");
    await ev("document.getElementById('wbSpaceAdd').click(); true");
    await waitFor("!document.getElementById('wbSpaceCreateMenu').hidden");
    results.menu = await ev("Array.from(document.querySelectorAll('#wbSpaceCreateMenu [data-space-create]')).map(n => n.textContent.trim())");
    results.menuVisible = await ev("!document.getElementById('workbench').hidden && document.getElementById('wbSpaceCreateMenu').getBoundingClientRect().width > 0");
    await shot("workbench-create-location.png");
    await ev("document.querySelector('[data-space-create=\"folder\"]').click(); true");
    await waitFor("!document.getElementById('wbCreateModal').hidden");
    await ev("(() => { const input = document.getElementById('wbCreateName'); input.value = '子文件夹'; input.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('wbCreateConfirm').click(); return true; })()");
    await sleep(500);
    const foldersAfter = await request("GET", "/api/folders", token);
    const childRow = foldersAfter.json.folders.find((item) => item.name === "子文件夹") || {};
    results.childFolder = childRow.name || "";
    results.childParent = childRow.parentId || "";
    results.childFolderId = childRow.id || "";
    await shot("workbench-folder-tree.png");
    results.folderControls = await ev("(() => { const row = document.querySelector('[data-folder=\"" + results.childFolderId + "\"]'); return { add: !!row.querySelector('[data-folder-add]'), more: !!row.querySelector('[data-folder-more]') }; })()");
    results.folderAddItems = [];
    results.folderMoreItems = [];
    if (results.folderControls.add) {
      await ev("document.querySelector('[data-folder=\"" + results.childFolderId + "\"] [data-folder-add]').click(); true");
      await waitFor("!document.getElementById('wbFolderCreateMenu').hidden");
      results.folderAddItems = await ev("Array.from(document.querySelectorAll('#wbFolderCreateMenu [data-folder-create]')).map(n => n.textContent.trim())");
      await ev("document.getElementById('wbFolderCreateMenu').setAttribute('hidden',''); true");
    }
    if (results.folderControls.more) {
      await ev("document.querySelector('[data-folder=\"" + results.childFolderId + "\"] [data-folder-more]').click(); true");
      await waitFor("!document.getElementById('wbFolderMenu').hidden");
      results.folderMoreItems = await ev("Array.from(document.querySelectorAll('#wbFolderMenu [data-wb-folder-action]')).map(n => n.textContent.trim())");
      await ev("document.getElementById('wbFolderMenu').setAttribute('hidden',''); true");
    }
    await ev("document.querySelector('[data-folder=\"" + results.childFolderId + "\"] [data-folder-more]').click(); true");
    await waitFor("!document.getElementById('wbFolderMenu').hidden");
    await ev("document.querySelector('[data-wb-folder-action=\"move\"]').click(); true");
    await waitFor("!!document.getElementById('wbFolderMoveTarget')");
    await ev("(() => { const select = document.getElementById('wbFolderMoveTarget'); select.value = " + JSON.stringify(moveTarget.json.folder.id) + "; document.querySelector('[data-wb-dialog-ok]').click(); return true; })()");
    await sleep(500);
    let foldersMoved = await request("GET", "/api/folders", token);
    results.movedParent = (foldersMoved.json.folders.find((item) => item.id === results.childFolderId) || {}).parentId || "";
    await ev("document.querySelector('[data-folder=\"" + moveTarget.json.folder.id + "\"] [data-folder-more]').click(); true");
    await waitFor("!document.getElementById('wbFolderMenu').hidden");
    await ev("document.querySelector('[data-wb-folder-action=\"delete\"]').click(); true");
    await waitFor("!!document.querySelector('.wb-dialog-layer')");
    await ev("document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click(); true");
    await sleep(500);
    foldersMoved = await request("GET", "/api/folders", token);
    results.promotedParent = (foldersMoved.json.folders.find((item) => item.id === results.childFolderId) || {}).parentId || "";
    await ev("document.querySelector('[data-folder=\"" + results.childFolderId + "\"]').click(); true");
    await ev("document.querySelector('[data-add=project]').click(); true");
    await sleep(250);
    await ev("(() => { const input = document.getElementById('wbCreateName'); input.value = '文件夹内项目'; input.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('wbCreateConfirm').click(); return true; })()");
    await waitFor("Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('文件夹内项目') > -1)");
    const projects = await request("GET", "/api/projects", token);
    const createdProject = projects.json.projects.find((p) => p.name === "文件夹内项目");
    results.createdFolder = createdProject.folder;
    results.treeNesting = await ev("(() => { const row = Array.from(document.querySelectorAll('[data-tree-project]')).find(n => n.textContent.indexOf('文件夹内项目') > -1); const branch = row && row.closest('.wb-tree-branch'); return !!branch && branch.getAttribute('data-folder-id') === " + JSON.stringify(results.childFolderId) + "; })()");
    results.folderToggle = await ev("(() => { const row = document.querySelector('[data-folder=\"" + results.childFolderId + "\"]'); const caret = row.querySelector('[data-folder-caret]'); const branch = row.closest('.wb-tree-branch'); const visible = getComputedStyle(caret).visibility !== 'hidden'; caret.click(); const branchAfter = document.querySelector('[data-folder=\"" + results.childFolderId + "\"]').closest('.wb-tree-branch'); const collapsed = branchAfter.querySelector('.wb-tree-children').hidden; const caretAfter = branchAfter.querySelector('[data-folder-caret]'); caretAfter.click(); const branchFinal = document.querySelector('[data-folder=\"" + results.childFolderId + "\"]').closest('.wb-tree-branch'); const expanded = !branchFinal.querySelector('.wb-tree-children').hidden; return { visible: visible, collapsed: collapsed, expanded: expanded }; })()");
    const checks = [
      [results.initial.spaceAdd && results.initial.spaceRoot && results.initial.folderCard && results.initial.location.indexOf("团队空间") > -1, "team-space root, add control and three top create cards are visible"],
      [results.initial.legacyTree, "projects with legacy folder ids remain visible in the team-space tree"],
      [results.root.active && results.root.location.indexOf("团队空间") > -1, "team-space header selects the root location"],
      [results.selected.active && results.selected.location.indexOf("目标文件夹") > -1, "selecting a folder updates the create/import location"],
      [results.childFolder === "子文件夹" && results.childParent === folderId, "new folder is a real child of the selected folder"],
      [results.createdFolder === results.childFolderId && results.treeNesting, "new project is created and displayed inside the selected child folder"],
      [results.folderToggle.visible && results.folderToggle.collapsed && results.folderToggle.expanded, "folders containing only projects expose working expand and collapse controls"],
      [results.folderControls.add && results.folderAddItems.join(",") === "新建设计项目,新建文件夹", "folder add menu offers project and folder"],
      [results.folderControls.more && results.folderMoreItems.join(",") === "新建设计项目,新建文件夹,重命名,移动至文件夹,删除", "folder more menu exposes the complete action set"],
      [results.movedParent === moveTarget.json.folder.id, "folder move updates the real parent"],
      [results.promotedParent === folderId, "deleting a parent promotes its child folder"],
      [results.menu.join(",") === "新建设计项目,新建文件夹" && results.menuVisible, "team-space add menu is visible and only offers project and folder"]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "workbench-location.json"), JSON.stringify({ results, checks }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) {}
    setTimeout(() => process.exit(process.exitCode || 0), 250);
  }
})();
