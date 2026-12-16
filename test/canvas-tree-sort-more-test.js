/* Blue Lake-style canvas tree sort and more menus. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9838 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=" + port, "--window-size=1440,900",
  "--user-data-dir=./AppData/Local\\Temp\\edge-tree-sort-" + Date.now(),
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });
function getJson(p) { return new Promise((resolve, reject) => http.get({ hostname: "127.0.0.1", port, path: p }, res => { let d = ""; res.on("data", c => d += c); res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on("error", reject)); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const results = {};
  const errors = [];
  const checks = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 10000) => { const started = Date.now(); while (Date.now() - started < timeout) { if (await ev(expression)) return true; await sleep(120); } throw new Error("timed out: " + expression); };
    await send("Page.enable"); await send("Runtime.enable"); await sleep(1300);
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-group-row').length > 0");

    await ev("document.getElementById('pjTreeSortBtn').click(); true");
    results.sort = await ev("({ open: !!document.getElementById('pjTreeSortPopover') && !document.getElementById('pjTreeSortPopover').hidden, items: document.getElementById('pjTreeSortPopover') ? Array.from(document.querySelectorAll('#pjTreeSortPopover [data-tree-sort]')).map(n => n.textContent.trim()) : [] })");
    await ev("document.getElementById('pjTreeMoreBtn').click(); true");
    results.more = await ev("({ open: !!document.getElementById('pjTreeMoreMenu') && !document.getElementById('pjTreeMoreMenu').hidden, sortClosed: !!document.getElementById('pjTreeSortPopover') && document.getElementById('pjTreeSortPopover').hidden, items: Array.from(document.querySelectorAll('#pjTreeMoreMenu [data-tree-action]')).map(n => n.textContent.trim()) })");
    await ev("document.getElementById('pjTreeMoreBtn').click(); true");
    await ev("document.querySelector('[data-group-more]').click(); true");
    results.groupSearch = await ev("Array.from(document.querySelectorAll('#pjGroupContextBody button')).some(n => n.textContent.trim() === '搜索设计稿')");

    check("sort popover has the three Blue Lake options", results.sort.open && results.sort.items.join(",") === "自定义拖拽排序,按名称自动排序 (A-Z, 0-9),按位置调整排序 (左上-右下)");
    check("more popover only has download, select all and share", results.more.open && results.more.sortClosed && results.more.items.join(",") === "下载图片,全选设计图,分享设计稿");
    check("search moves into the group more menu", results.groupSearch);
    await ev("document.getElementById('pjGroupContext').hidden = true; true");

    const createGroup = async (name) => {
      await ev("document.getElementById('pjTreeNewGroup').click(); true");
      await waitFor("!document.getElementById('pjGroupDialog').hidden");
      await ev("(() => { const input = document.getElementById('pjGroupName'); input.value = " + JSON.stringify(name) + "; document.getElementById('pjGroupConfirm').click(); return true; })()");
      await waitFor("!!document.querySelector('.pj-group-row[data-group-name=\"" + name + "\"]')");
    };
    const customNames = () => ev("Array.from(document.querySelectorAll('.pj-group[data-group-id^=\"grp_\"] > .pj-group-row .pj-group-name')).map(n => n.textContent)");
    await createGroup("Z分组");
    await createGroup("M分组");
    results.customDefault = await customNames();
    await ev("document.getElementById('pjTreeSortBtn').click(); document.querySelector('[data-tree-sort=\"name\"]').click(); true");
    await sleep(250);
    results.nameSort = await customNames();
    results.nameMode = await ev("JSON.parse(localStorage.getItem('yt_project_tree_sort_demo-project') || '{}').mode");
    await ev("document.getElementById('pjTreeSortBtn').click(); document.querySelector('[data-tree-sort=\"custom\"]').click(); true");
    await sleep(200);
    await ev("(() => { const source = document.querySelector('.pj-group-row[data-group-name=\"M分组\"]'); const target = document.querySelector('.pj-group-row[data-group-name=\"Z分组\"]'); const dt = new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true; })()");
    await sleep(350);
    results.dragSort = await customNames();
    results.autoDraggable = await ev("document.querySelector('.pj-group-row[data-group-name=\"首页\"]').draggable");
    await send("Page.reload", { ignoreCache: true });
    await waitFor("!!document.querySelector('.pj-group-row[data-group-name=\"Z分组\"]')");
    results.afterReload = await customNames();

    await ev("document.querySelector('.pj-group-row[data-group-name=\"首页\"]').click(); true");
    await sleep(250);
    await ev("(() => { Array.from(document.querySelectorAll('#pjZoom .pj-artboard')).forEach((el, i) => { el.style.order = String((i + 1) % 3); }); return true; })()");
    results.positionExpected = await ev("(() => { const rows = Array.from(document.querySelectorAll('#pjZoom .pj-artboard')).map(el => ({ name: el.querySelector('.pj-artboard-title').textContent, rect: el.getBoundingClientRect() })); rows.sort((a,b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top); return rows.map(r => r.name); })()");
    await ev("document.getElementById('pjTreeSortBtn').click(); document.querySelector('[data-tree-sort=\"position\"]').click(); true");
    await sleep(300);
    results.positionActual = await ev("Array.from(document.querySelectorAll('#pjZoom .pj-artboard-title')).map(n => n.textContent)");

    check("name sort orders custom groups", results.nameSort.join(",") === "M分组,Z分组" && results.nameMode === "name");
    check("custom groups support drag sorting", results.dragSort.join(",") === "M分组,Z分组");
    check("automatic groups stay read-only for dragging", results.autoDraggable === false);
    check("custom drag order survives reload", results.afterReload.join(",") === "M分组,Z分组");
    check("position sort uses current canvas coordinates", results.positionExpected.join(",") === results.positionActual.join(","));

    await ev("document.getElementById('pjTreeMoreBtn').click(); document.querySelector('[data-tree-action=\"select-all\"]').click(); true");
    await sleep(250);
    results.selectAll = await ev("({ selected: document.querySelectorAll('.pj-board-item.is-active').length, total: document.querySelectorAll('.pj-board-item').length })");
    await ev("document.getElementById('pjTreeMoreBtn').click(); document.querySelector('[data-tree-action=\"share\"]').click(); true");
    results.shareOpen = await ev("!document.getElementById('pjShareDialog').hidden");
    await ev("document.getElementById('pjShareDialog').hidden = true; true");

    const downloadDir = path.join(outDir, "downloads-tree");
    fs.rmSync(downloadDir, { recursive: true, force: true });
    fs.mkdirSync(downloadDir, { recursive: true });
    await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    await ev("document.getElementById('pjTreeMoreBtn').click(); document.querySelector('[data-tree-action=\"download-all\"]').click(); true");
    let downloaded = null;
    for (let i = 0; i < 400; i++) {
      const files = fs.readdirSync(downloadDir);
      if (files.length) { downloaded = files[0]; break; }
      await sleep(150);
    }
    results.download = { file: downloaded, bytes: downloaded ? fs.statSync(path.join(downloadDir, downloaded)).size : 0, toast: await ev("document.getElementById('pjToast').textContent") };

    check("select all covers every project design", results.selectAll.selected === results.selectAll.total && results.selectAll.total >= 8);
    check("share opens the real project share dialog", results.shareOpen === true);
    check("download images exports the whole project", !!results.download.file && results.download.bytes > 1000 && results.download.toast.indexOf("8/8") > -1);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.writeFileSync(path.join(outDir, "canvas-tree-sort-more.json"), JSON.stringify({ results, errors, checks }, null, 2));
    child.kill();
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 300);
  }
})();
