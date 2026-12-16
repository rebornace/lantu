/* Importing ONE Lanhu project from the workbench 批量导入 dialog: the pasted-link box and the
   team-directory list each queue on their own, queueing reports what it did, and a finished
   project can be imported again. Lanhu is stubbed at the YTCloud boundary. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const appDir = path.join(__dirname, "..");
const port = 9950 + Math.floor(Math.random() * 9);
const dist = path.join(appDir, "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,1100", "--user-data-dir=" + path.join(require("os").tmpdir(), "edge-lanhu-single-" + Date.now()),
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
  const results = {}, checks = [], errors = [];
  const check = (name, ok) => checks.push([Boolean(ok), name]);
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
      if (message.method === "Runtime.exceptionThrown") errors.push((message.params.exceptionDetails.exception || {}).description || "exception");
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
        try { if (await ev(expression)) return true; } catch (error) { /* keep waiting */ }
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1300);

    /* Lanhu is never contacted: the team, its projects and one project's designs are fixtures. */
    await ev(`(() => {
      const projects = ["首页", "详情页", "个人中心", "设置", "登录注册"].map((name, index) => ({ id: "pid-" + index, name: name, folderPath: "", updatedAt: "" }));
      window.YTCloud.lanhuTeamTree = async function () { return { projects: projects, folders: [], truncated: false }; };
      window.YTCloud.lanhuProject = async function () { return { project: { id: "pid-2", teamId: "team-123", name: "个人中心" }, designs: [{ id: "d2", name: "画板", width: 800, height: 600 }], sectors: [] }; };
      window.YTCloud.lanhuDesign = async function () { return { schema: null }; };
      window.YTCloud.lanhuImage = async function () { return null; };
      window.LANHU.toDesign = function (project) { return { id: "design-" + project.id, name: project.name, artboards: [{ name: "画板", width: 800, height: 600, layers: [] }], warnings: [] }; };
      window.YTCloud.status = function () { return { online: true }; };
      window.YTCloud.saveProject = async function (project) { return project; };
      window.YTCloud.createFolder = async function () { return { folder: { id: "folder-1", name: "", parentId: "" } }; };
      window.YTCloud.listFolders = async function () { return { folders: [] }; };
      window.YTCloud.pullProjects = async function () { return []; };
      window.YTCloud.putDesigns = async function () {};
      return true;
    })()`);
    const snapshot = () => ev(`(() => {
      const item = document.querySelector("#wbImportError");
      const head = document.getElementById("wbImportProjectAdd");
      const all = document.getElementById("wbImportProjectAll");
      return {
        queue: Array.from(document.querySelectorAll("#wbImportQueue .wb-import-item")).map(function (row) {
          return row.querySelector("b").textContent + ":" + (row.classList.contains("is-done") ? "done" : row.classList.contains("is-error") ? "error" : "pending");
        }),
        urls: document.getElementById("wbImportUrls").value,
        teamUrl: document.getElementById("wbImportTeamUrl").value,
        note: document.getElementById("wbImportUrlHint").textContent,
        error: item.hidden ? "" : item.textContent,
        startDisabled: document.getElementById("wbImportStart").disabled,
        head: head ? head.textContent + (head.disabled ? " (off)" : "") : "",
        all: all ? (all.indeterminate ? "mixed" : all.checked ? "on" : "off") : "",
        ticked: Array.from(document.querySelectorAll("[data-import-project]")).map(function (box) { return box.checked ? "1" : "0"; }).join(""),
        rows: Array.from(document.querySelectorAll("[data-import-project-add]")).map(function (button) { return button.textContent + (button.disabled ? "(off)" : ""); }).join("/")
      };
    })()`);
    const open = async () => { await ev("document.getElementById('wbBulkImport').click(); true"); await sleep(250); };
    const close = async () => { await ev("document.getElementById('wbImportClose').click(); true"); await sleep(150); };
    const paste = async (text) => { await ev("document.getElementById('wbImportUrls').value = " + JSON.stringify(text) + "; true"); };
    const addLinks = async () => { await ev("document.getElementById('wbImportUrlAdd').click(); true"); await sleep(250); };
    const single = "https://lanhuapp.com/web/#/item/project/stage?tid=team-123&pid=pid-2";

    /* 1. paste one project link → one queue entry → it imports */
    await open();
    results.empty = await snapshot();
    check("nothing to start on an empty queue", results.empty.startDisabled === true && results.empty.queue.length === 0);
    await ev("document.getElementById('wbImportCookie').value = 'SESSION=abcdefghijklmnopqrstuvwxyz'; true");
    await paste(single);
    await addLinks();
    results.added = await snapshot();
    check("one pasted link queues exactly one project", results.added.queue.join() === "蓝湖项目 pid-2:pending" && results.added.urls === "");
    check("queueing a link says so and enables 开始导入", results.added.note.indexOf("已加入 1 个项目") > -1 && results.added.startDisabled === false);
    await ev("document.getElementById('wbImportStart').click(); true");
    await waitFor("document.querySelector('#wbImportQueue .wb-import-item.is-done')", 15000);
    results.imported = await snapshot();
    check("the single project imports", results.imported.queue.join() === "蓝湖项目 pid-2:done" && results.imported.startDisabled === true);
    await close();

    /* 2. the finished entry does not block queueing the same project again */
    await open();
    results.reopened = await snapshot();
    check("reopening the dialog drops finished entries", results.reopened.queue.length === 0);
    await paste(single);
    await addLinks();
    results.requeued = await snapshot();
    check("the same project can be queued and imported again", results.requeued.queue.join() === "蓝湖项目 pid-2:pending");

    /* 3. the team list is fully ticked, but a pasted link still queues only the link */
    await ev("document.getElementById('wbImportTeamUrl').value = 'https://lanhuapp.com/dashboard/#/item?fid=all&tid=team-123'; document.getElementById('wbImportTeamUrlLoad').click(); true");
    await waitFor("document.querySelectorAll('[data-import-project]').length === 5");
    results.directory = await snapshot();
    check("the team list starts fully ticked and shows which rows are already queued",
      results.directory.ticked === "11111" && results.directory.all === "on" && results.directory.head === "加入选中的 5 项" &&
      results.directory.rows === "加入队列/加入队列/已加入(off)/加入队列/加入队列");
    await ev("document.getElementById('wbImportClear').click(); true");
    await paste(single);
    await addLinks();
    results.pastedWithList = await snapshot();
    check("a pasted link never drags in the ticked team projects", results.pastedWithList.queue.join() === "蓝湖项目 pid-2:pending");

    /* 4. the list's own button takes the ticked rows only */
    await ev("document.getElementById('wbImportProjectAll').click(); true");
    results.cleared = await snapshot();
    check("select-all off clears every row and disables the list's add button", results.cleared.ticked === "00000" && results.cleared.all === "off" && results.cleared.head === "加入选中项 (off)");
    await ev("document.querySelectorAll('[data-import-project]')[0].click(); document.querySelectorAll('[data-import-project]')[3].click(); true");
    results.ticked = await snapshot();
    check("ticking two rows shows a mixed select-all and the count", results.ticked.ticked === "10010" && results.ticked.all === "mixed" && results.ticked.head === "加入选中的 2 项");
    await ev("document.getElementById('wbImportProjectAdd').click(); true");
    await sleep(200);
    results.listAdded = await snapshot();
    check("the list's button queues the two ticked rows, nothing else",
      results.listAdded.queue.join() === "蓝湖项目 pid-2:pending,首页:pending,设置:pending" && results.listAdded.ticked === "00000" &&
      results.listAdded.rows === "已加入(off)/加入队列/已加入(off)/已加入(off)/加入队列");

    /* 5. one row through its own button, without touching the checkboxes */
    await ev("document.querySelector('[data-import-project-add=\"4\"]').click(); true");
    await sleep(200);
    results.rowAdded = await snapshot();
    check("a row's own button queues just that project", results.rowAdded.queue.join() === "蓝湖项目 pid-2:pending,首页:pending,设置:pending,登录注册:pending" && results.rowAdded.ticked === "00000");
    check("every queued row turns into a disabled 已加入, the untouched one stays addable",
      results.rowAdded.rows === "已加入(off)/加入队列/已加入(off)/已加入(off)/已加入(off)");
    await ev("document.getElementById('wbImportClear').click(); true");

    /* 6. a project link pasted into the team-directory field is not mistaken for a whole team */
    await ev("document.getElementById('wbImportTeamUrl').value = " + JSON.stringify(single) + "; document.getElementById('wbImportTeamUrlLoad').click(); true");
    await sleep(400);
    results.wrongField = await snapshot();
    check("a project link in the team field queues that one project and says so",
      results.wrongField.queue.join() === "蓝湖项目 pid-2:pending" && results.wrongField.teamUrl === "" &&
      results.wrongField.note.indexOf("单个项目") > -1 && results.wrongField.note.indexOf("整个团队") > -1);

    /* 7. messy input: good lines are taken, bad lines stay with a reason each */
    await ev("document.getElementById('wbImportClear').click(); true");
    await paste([
      "lanhuapp.com/web/#/item/project/stage?tid=team-123&pid=2",
      "https://lanhuapp.com/url/AbCdEf",
      "https://lanhuapp.com/dashboard/#/item?fid=all&tid=team-123",
      "https://lanhuapp.com/web/#/item/project/stage?tid=team-123&pid=pid-9&design=lanhu-abc&artboard=7"
    ].join("\n"));
    await addLinks();
    results.mixed = await snapshot();
    check("valid lines are queued and removed, invalid ones are kept",
      results.mixed.queue.join() === "蓝湖项目 pid-9:pending" && results.mixed.urls.split("\n").length === 3);
    check("every kept line gets its reason",
      results.mixed.note.indexOf("第 1 行不是蓝湖项目链接") > -1 && results.mixed.note.indexOf("第 3 行") > -1 && results.mixed.note.indexOf("团队目录链接") > -1);

    /* 8. Enter queues the pasted links */
    await paste(single);
    await ev("document.getElementById('wbImportUrls').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); true");
    await sleep(250);
    results.enter = await snapshot();
    check("Enter queues the pasted link", results.enter.urls === "" && results.enter.queue.join() === "蓝湖项目 pid-9:pending,蓝湖项目 pid-2:pending");
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    checks.push([false, "test completes"]);
  } finally {
    checks.forEach(([ok, name]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "lanhu-single-import.json"), JSON.stringify({ results, errors, checks }, null, 2));
    child.kill();
    setTimeout(() => process.exit(checks.every(([ok]) => ok) ? 0 : 1), 300);
  }
})();
