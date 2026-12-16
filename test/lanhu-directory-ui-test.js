
/* Direct Lanhu team-directory URL parsing, recursive list selection and queueing. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9928 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-lanhu-directory-" + Date.now(),
  "file:///" + dist.replace(/\\/g, "/") + "#/item"], { stdio: "ignore" });

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

(async () => {
  const results = {};
  try {
    let page;
    for (let i = 0; i < 80 && !page; i++) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) {}
      if (!page) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const waitFor = async (expression, timeout = 7000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await ev(expression)) return true;
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Page.enable");
    await sleep(1300);
    await ev("document.getElementById('wbBulkImport').click(); true");
    await sleep(300);
    await ev("(() => { window.YTCloud.lanhuTeamTree = async function (teamId, cookie, folderId) { window.__treeArgs = { teamId: teamId, cookie: cookie, folderId: folderId }; return { projects: [{ id: 'p1', name: '根项目', folderPath: '' }, { id: 'p2', name: '子项目', folderPath: '父 / 子' }], folders: [{ id: 'f1', name: '父', path: '' }], truncated: false }; }; const cookie = document.getElementById('wbImportCookie'); cookie.value = 'SESSION=abcdefghijklmnopqrstuvwxyz'; const url = document.getElementById('wbImportTeamUrl'); url.value = 'https://lanhuapp.com/dashboard/#/item?fid=all&tid=team-123'; return true; })()");
    await ev("document.getElementById('wbImportTeamUrlLoad').click(); true");
    await waitFor("document.querySelectorAll('[data-import-project]').length === 2");
    results.parsed = await ev("({ args: window.__treeArgs, checked: Array.from(document.querySelectorAll('[data-import-project]')).map(b => b.checked), text: document.getElementById('wbImportProjectList').textContent.replace(/\\s+/g, ' ').trim(), team: document.getElementById('wbImportTeam').value })");
    await ev("document.getElementById('wbImportProjectAll').click(); true");
    results.afterClear = await ev("Array.from(document.querySelectorAll('[data-import-project]')).map(b => b.checked)");
    await ev("document.getElementById('wbImportProjectAll').click(); document.getElementById('wbImportProjectAdd').click(); true");
    await sleep(400);
    results.queue = await ev("({ count: document.querySelectorAll('#wbImportQueue .wb-import-item').length, text: document.getElementById('wbImportQueue').textContent.replace(/\\s+/g, ' ').trim() })");
    await ev("(() => { window.__createdFolders = []; window.__savedProjects = []; window.YTCloud.status = function () { return { online: true }; }; window.YTCloud.createFolder = async function (name, teamId, parentId) { const item = { name: name, parentId: parentId || '' }; window.__createdFolders.push(item); const id = 'folder-' + window.__createdFolders.length; return { folder: { id: id, name: name, parentId: parentId || '' } }; }; window.YTCloud.listFolders = async function () { return { folders: window.__createdFolders.map((item, index) => Object.assign({ id: 'folder-' + (index + 1), count: 0 }, item)) }; }; window.YTCloud.saveProject = async function (project) { window.__savedProjects.push(project); return project; }; window.YTCloud.pullProjects = async function () { return []; }; window.YTCloud.putDesigns = async function () {}; window.YTCloud.lanhuProject = async function () { return { project: { id: 'p2', name: '子项目' }, designs: [{ id: 'd2', name: '画板', width: 800, height: 600 }] }; }; window.YTCloud.lanhuDesign = async function () { return { schema: null }; }; window.LANHU.toDesign = function () { return { id: 'design-2', name: '子项目', artboards: [{ name: '画板', width: 800, height: 600, layers: [] }], warnings: [] }; }; return true; })()");
    await ev("document.getElementById('wbImportStart').click(); true");
    await waitFor("Array.from(document.querySelectorAll('#wbImportQueue .wb-import-item')).every(el => el.classList.contains('is-done'))", 12000);
    results.folderMapping = await ev("({ folders: window.__createdFolders, projects: window.__savedProjects.map(p => ({ name: p.name, folder: p.folder })) })");
    const checks = [
      [results.parsed.args.teamId === "team-123" && results.parsed.args.folderId === "all", "team directory URL supplies team and folder ids"],
      [results.parsed.checked.every(Boolean) && results.parsed.text.indexOf("父 / 子") > -1, "recursive projects are selected by default and show source paths"],
      [results.afterClear.every((value) => value === false), "select all can clear the directory selection"],
      [results.queue.count === 2 && results.queue.text.indexOf("子项目") > -1, "selected directory projects enter the import queue"],
      [results.folderMapping.folders.length === 2 && results.folderMapping.folders[0].name === "父" && results.folderMapping.folders[0].parentId === "" && results.folderMapping.folders[1].name === "子" && results.folderMapping.folders[1].parentId === "folder-1" && results.folderMapping.projects.some(p => p.name === "子项目" && p.folder === "folder-2"), "import creates a real parent-child source-path hierarchy"]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "lanhu-directory-ui.json"), JSON.stringify({ results, checks }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
