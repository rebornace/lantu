/* The canvas page shows an imported Lanhu project the way Lanhu's own project page does:
   the folders at the top of the tree, newest on top, the designs outside every folder
   listed right in "未分组", and inside a folder the designs in the order of Lanhu's own
   list for it. Several Lanhu designs in one project keep a folder each. Also checks that
   a folder closes, also when it sits inside an open one. Seeds a throwaway server and
   reads the left tree. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const LANHU = require("../src/lanhu-url.js");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-lanhu-tree-"));
const port = 9140 + Math.floor(Math.random() * 150);
const debugPort = port + 400;
const base = "http://127.0.0.1:" + port;

/* Lanhu's project-wide list, in the order its API returns it: neither the display order
   of the groups nor the order inside them. */
const rows = [
  { id: "3", name: "登录", sectorId: "sec-account", sectorName: "账号" },
  { id: "2", name: "首页", sectorId: "sec-base", sectorName: "基础页面" },
  { id: "1", name: "注册", sectorId: "sec-account", sectorName: "账号" },
  { id: "4", name: "散图", sectorId: "", sectorName: "" },
  { id: "5", name: "启动页", sectorId: "sec-base", sectorName: "基础页面" },
  { id: "6", name: "新版首页", sectorId: "sec-new", sectorName: "新版" },
  { id: "7", name: "循环组页面", sectorId: "sec-loop-a", sectorName: "循环组A" }
].map((row) => ({
  meta: Object.assign({ width: 375, height: 812 }, row),
  schema: { children: [{ type: "lanhutext", props: { style: { left: 0, top: 0, width: 50, height: 20, fontSize: 12 } }, data: { value: row.name } }] },
  image: ""
}));

const sectors = [
  /* Lanhu's own group list; the display order is the highest "order" on top */
  { id: "sec-old", name: "旧版", parentId: "", order: 4, imageIds: [] },
  { id: "sec-base", name: "基础页面", parentId: "", order: 10004, imageIds: ["2", "5"] },
  { id: "sec-account", name: "账号", parentId: "", order: 20004, imageIds: ["1", "3"] },
  { id: "sec-new", name: "新版", parentId: "", order: 40004, imageIds: ["6"] },
  /* a group that only holds sub-groups, the way Lanhu builds nested groups */
  { id: "sec-account-sub", name: "注册流程", parentId: "sec-account", order: 30004, imageIds: [] },
  /* two groups with the same order keep the order of Lanhu's list */
  { id: "sec-tie-first", name: "并列一", parentId: "", order: 50004, imageIds: [] },
  { id: "sec-tie-second", name: "并列二", parentId: "", order: 50004, imageIds: [] },
  /* a parent chain that loops must not hang the page */
  { id: "sec-loop-a", name: "循环组A", parentId: "sec-loop-b", order: 1, imageIds: ["7"] },
  { id: "sec-loop-b", name: "循环组B", parentId: "sec-loop-a", order: 1, imageIds: [] }
];

const design = LANHU.toDesign(
  { id: "p-tree", teamId: "t-1", name: "层级项目" },
  rows,
  { url: "https://lanhuapp.com/web/#/item/project/stage?tid=t-1&pid=p-tree", sectors }
);

/* toDesign names a design by the current millisecond, and Lanhu's group ids are unique
   per project: give the other two designs their own, as separate imports would have. */
let stamp = Date.now();
const unique = (item) => {
  item.id = "lanhu-" + (stamp += 1).toString(36);
  item.artboards.forEach((board, index) => { board.id = item.id + "-a" + index; });
  return item;
};

/* Imported while Lanhu's group list failed to load: the boards still name their group. */
const noList = unique(LANHU.toDesign({ id: "p-nolist", teamId: "t-1", name: "缺分组列表" }, [rows[2], rows[1]], {}));
delete noList.lanhu.sectors;
noList.artboards.forEach((board) => { board.lanhuSectorId = "nolist-" + board.lanhuSectorId; });

/* Imported before groups were read at all: nothing to separate. */
const early = unique(LANHU.toDesign({ id: "p-early", teamId: "t-1", name: "早期导入" }, [rows[2], rows[1]], {}));
delete early.lanhu.sectors;
early.artboards.forEach((board) => {
  ["lanhuSectorId", "lanhuSectorName", "lanhuSectorParentId", "lanhuSectorOrder"].forEach((key) => { delete board[key]; });
});

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "test.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (chunk) => { output += chunk.toString(); });
server.stderr.on("data", (chunk) => { output += chunk.toString(); });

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

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const checks = [];
  const check = (name, ok) => { checks.push([name, !!ok]); };
  let browser = null;
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i += 1) {
      try { up = (await request("GET", "/api/health")).status === 200; } catch (error) { /* retry */ }
      if (!up) await sleep(200);
    }
    if (!up) throw new Error("server did not start: " + output);
    const owner = await request("POST", "/api/auth/register", "", { account: "tree@example.com", password: "tree password", name: "Tree" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    /* p1 holds the one Lanhu import a project usually holds; p2 three of them */
    for (const [pid, name] of [["p1", "层级检查"], ["p2", "多份蓝湖设计"]]) {
      const created = await request("POST", "/api/projects", token, { id: pid, name, teamId });
      if (created.status >= 400) throw new Error("project not created: " + JSON.stringify(created.json));
    }
    for (const [pid, items] of [["p1", [design]], ["p2", [design, noList, early]]]) {
      for (const item of items) {
        const saved = await request("PUT", "/api/projects/" + pid + "/designs/" + encodeURIComponent(item.id), token, item);
        if (saved.status >= 400) throw new Error("design not saved: " + JSON.stringify(saved.json));
      }
    }

    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
      "--remote-debugging-port=" + debugPort, "--window-size=1600,1000",
      "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page = null;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("browser did not start");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let next = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        errors.push((message.params.exceptionDetails.exception || {}).description || "exception");
      }
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const id = ++next;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const ev = async (expression) => {
      const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (reply.result.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails));
      return reply.result.result.value;
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(800);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + ");" +
      "localStorage.setItem('yt_cloud_account','tree@example.com');localStorage.setItem('yt_account','tree@example.com');" +
      "location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=p1'; location.reload(); true");
    const stage = (pid) => "'#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=" + pid + "'";

    /* wait until the tree of the project shows a folder only that project has */
    const openProject = async (pid, marker, reload) => {
      await ev("location.hash = " + stage(pid) + (reload ? "; location.reload()" : "") + "; true");
      let ready = false;
      for (let i = 0; i < 120 && !ready; i += 1) {
        ready = await ev("document.querySelectorAll('.pj-artboard').length > 0 && Array.from(document.querySelectorAll('#pjTreeScroll .pj-group-row')).some((row) => row.getAttribute('data-group-name') === " +
          JSON.stringify(marker) + ")").catch(() => false);
        if (!ready) await sleep(250);
      }
      if (!ready) throw new Error("the canvas page of " + pid + " did not load");
      await sleep(1200);
    };

    /* one line per tree row in display order: folder depth, kind and name */
    const readTree = () => ev(`(() => {
      const out = [];
      const root = document.getElementById('pjTreeScroll');
      /* the depth of a row is the number of folders around its own folder, so the
         designs of a folder are listed at the same depth as the folder itself */
      const depthOf = (el) => {
        let depth = 0;
        for (let node = el.closest('.pj-group').parentElement; node && node !== root; node = node.parentElement) {
          if (node.classList.contains('pj-group')) depth += 1;
        }
        return depth;
      };
      const walk = (node) => {
        Array.from(node.children).forEach((child) => {
          if (child.classList.contains('pj-group-row')) out.push(depthOf(child) + ' > ' + child.getAttribute('data-group-name'));
          else if (child.classList.contains('pj-board-item')) out.push(depthOf(child) + ' . ' + child.getAttribute('title'));
          else walk(child);
        });
      };
      walk(root);
      return out;
    })()`);
    /* the rows of one design in a project that keeps a folder per design */
    const block = (tree, name) => {
      const start = tree.findIndex((line) => line === "0 > " + name);
      if (start < 0) return [];
      let end = start + 1;
      while (end < tree.length && !/^0 > /.test(tree[end])) end += 1;
      return tree.slice(start, end);
    };

    /* ---------------- one Lanhu import in the project ---------------- */
    await openProject("p1", "并列一", false);
    const flat = await readTree();
    console.log(flat.join("\n"));
    const pos = (line) => flat.indexOf(line);
    const before = (a, b) => pos(a) > -1 && pos(a) < pos(b);

    const expected = [
      "0 > 未分组", "0 . 散图",
      "0 > 并列一",
      "0 > 并列二",
      "0 > 新版", "0 . 新版首页",
      "0 > 账号", "0 . 注册", "0 . 登录", "1 > 注册流程",
      "0 > 基础页面", "0 . 首页", "0 . 启动页",
      "0 > 旧版",
      "0 > 循环组A", "0 . 循环组页面", "1 > 循环组B"
    ];
    check("the Lanhu folders sit at the top of the tree, without a folder repeating the project's name",
      flat.length === expected.length && expected.every((line) => pos(line) > -1) && pos("0 > 层级项目（蓝湖）") === -1);
    check("未分组 opens the tree and lists the designs outside every folder right in it",
      pos("0 > 未分组") === 0 && pos("0 . 散图") === 1);
    check("the folders follow Lanhu's order: the newest on top",
      before("0 > 并列二", "0 > 新版") && before("0 > 新版", "0 > 账号") && before("0 > 账号", "0 > 基础页面") &&
      before("0 > 基础页面", "0 > 旧版") && before("0 > 旧版", "0 > 循环组A"));
    check("folders with the same order keep the order of Lanhu's list", before("0 > 并列一", "0 > 并列二"));
    check("inside a folder the designs follow Lanhu's own list for that folder, " +
      "not the project-wide list and not a name sort",
      before("0 . 注册", "0 . 登录") && before("0 . 首页", "0 . 启动页"));
    check("a folder's designs come before its sub-folders, which sit one level down",
      before("0 . 登录", "1 > 注册流程"));
    check("a parent chain that loops is broken once, so every folder stays reachable", pos("1 > 循环组B") > pos("0 > 循环组A"));

    /* picking a design listed in 未分组 shows that folder's designs on the canvas */
    const picked = await ev(`(async () => {
      const row = Array.from(document.querySelectorAll('#pjTreeScroll .pj-board-item')).find((item) => item.getAttribute('title') === '散图');
      row.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        active: row.classList.contains('is-active') || document.querySelector('#pjTreeScroll .pj-board-item[title="散图"]').classList.contains('is-active'),
        label: document.querySelector('#pjZoom .pj-group-label').textContent
      };
    })()`);
    check("a design listed in 未分组 is selected and shown with the rest of that folder", picked.active &&
      picked.label.indexOf("未分组") === 0);

    /* searching keeps the folder that lists a matching design */
    const search = await ev(`(async () => {
      document.getElementById('pjSpBlSearchBox').hidden = false;
      const input = document.getElementById('pjSpBlSearch');
      input.value = '散图';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const rows = Array.from(document.querySelectorAll('#pjTreeScroll .pj-group-row'));
      const shown = rows.filter((row) => row.closest('.pj-group').style.display !== 'none').map((row) => row.getAttribute('data-group-name'));
      const loose = Array.from(document.querySelectorAll('#pjTreeScroll .pj-board-item')).filter((row) => row.style.display !== 'none').map((row) => row.getAttribute('title'));
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjSpBlSearchBox').hidden = true;
      return { shown: shown, loose: loose };
    })()`);
    check("a search shows 未分组 with the matching design in it and hides the other folders",
      search.shown.join("|") === "未分组" && search.loose.join("|") === "散图");

    /* a folder closes, also inside an open one: the tree re-renders on every click */
    const folderState = (name) => ev(`(() => {
      const row = Array.from(document.querySelectorAll('#pjTreeScroll .pj-group-row')).find((item) => item.getAttribute('data-group-name') === ${JSON.stringify(name)});
      const group = row && row.closest('.pj-group');
      if (!group) return null;
      return {
        open: group.classList.contains('is-open'),
        items: getComputedStyle(group.querySelector(':scope > .pj-group-items')).display,
        arrow: getComputedStyle(row.querySelector('.pj-group-caret')).transform
      };
    })()`);
    const clickCaret = async (name) => {
      await ev(`(() => {
        const row = Array.from(document.querySelectorAll('#pjTreeScroll .pj-group-row')).find((item) => item.getAttribute('data-group-name') === ${JSON.stringify(name)});
        row.querySelector('.pj-group-caret').click();
        return true;
      })()`);
      await sleep(350);
    };
    let account = await folderState("账号");
    if (account && !account.open) {
      await clickCaret("账号");
      account = await folderState("账号");
    }
    let sub = await folderState("注册流程");
    check("a closed folder inside an open one keeps its rows hidden and its arrow pointing right",
      account.open && sub.open === false && sub.items === "none" && sub.arrow === "none");
    await clickCaret("注册流程");
    sub = await folderState("注册流程");
    check("clicking its arrow opens it", sub.open && sub.items === "block" && sub.arrow !== "none");
    await clickCaret("注册流程");
    sub = await folderState("注册流程");
    check("clicking again closes it, while its parent stays open", sub.open === false && sub.items === "none" && sub.arrow === "none" &&
      (await folderState("账号")).open);
    await clickCaret("账号");
    account = await folderState("账号");
    check("the parent folder closes as well", account.open === false && account.items === "none" && account.arrow === "none");

    /* ---------------- several Lanhu imports in one project ---------------- */
    await openProject("p2", "缺分组列表（蓝湖）", false);
    const nested = await readTree();
    console.log(nested.join("\n"));
    const main = block(nested, "层级项目（蓝湖）");
    const at = (line) => main.indexOf(line);
    const first = (a, b) => at(a) > -1 && at(a) < at(b);
    const nestedExpected = [
      "0 > 层级项目（蓝湖）",
      "1 > 未分组", "1 . 散图",
      "1 > 并列一",
      "1 > 并列二",
      "1 > 新版", "1 . 新版首页",
      "1 > 账号", "1 . 注册", "1 . 登录", "2 > 注册流程",
      "1 > 基础页面", "1 . 首页", "1 . 启动页",
      "1 > 旧版",
      "1 > 循环组A", "1 . 循环组页面", "2 > 循环组B"
    ];
    check("several Lanhu designs in one project keep a folder each, in the same order inside",
      main.length === nestedExpected.length && nestedExpected.every((line) => at(line) > -1) &&
      first("1 > 未分组", "1 > 并列一") && first("1 > 并列二", "1 > 新版") && first("1 . 注册", "1 . 登录"));
    check("a design whose group list failed to load gets its folders back from the boards",
      block(nested, "缺分组列表（蓝湖）").join("|") === "0 > 缺分组列表（蓝湖）|1 > 账号|1 . 注册|1 > 基础页面|1 . 首页");
    check("a design imported before folders were read keeps its designs directly under its own folder",
      block(nested, "早期导入（蓝湖）").join("|") === "0 > 早期导入（蓝湖）|0 . 注册|0 . 首页");
    check("no page errors", errors.length === 0);
    if (errors.length) console.log(errors.join("\n"));
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false]);
  } finally {
    if (browser) browser.kill();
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
