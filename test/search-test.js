/* Team-wide search: project names and design names across projects, then
   jumping straight to the matching design. Real server + headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-search-"));
const port = 11820 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "search.sqlite"),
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

function design(id, name, boardName, layerName, content, fill) {
  return {
    id,
    name,
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: boardName,
      width: 375,
      height: 812,
      background: "#F5F7FB",
      layers: [
        {
          name: "标题",
          kind: "text",
          x: 24,
          y: 40,
          w: 220,
          h: 30,
          text: { content, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
        },
        { name: layerName, kind: "shape", x: 24, y: 90, w: 120, h: 44, fill: { hex: fill, alpha: 1 } }
      ]
    }]
  };
}

let browser = null;

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "搜索测试"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "search-a", name: "搜索项目 A", category: "mobile" });
    await request("POST", "/api/projects", token, { id: "search-b", name: "搜索项目 B", category: "web" });
    await request("POST", "/api/projects", token, { id: "search-c", name: "重复项目 C", category: "mobile" });
    await request("PUT", "/api/projects/search-a/designs/login-design", token,
      design("login-design", "登录页 设计稿", "登录流程", "提交按钮", "立即登录", "#2878FF"));
    await request("PUT", "/api/projects/search-b/designs/login-flow", token,
      design("login-flow", "Login Flow", "Login", "Submit", "Sign in", "#1D9E63"));
    await request("PUT", "/api/projects/search-b/designs/pay-design", token,
      design("pay-design", "支付页 设计稿", "支付流程", "确认支付", "确认支付", "#FF6B35"));
    /* Same local id in another project: joins must include project_id too. */
    await request("PUT", "/api/projects/search-c/designs/login-design", token,
      design("login-design", "重复 ID 稿", "重复画板", "重复图层", "重复文字", "#7B61FF"));
    /* A separate set for paging; it must not contain the word 设计稿 so the
       existing assertions above stay stable. */
    for (let i = 1; i <= 23; i += 1) {
      const no = String(i).padStart(2, "0");
      await request("PUT", "/api/projects/search-a/designs/page-" + no, token,
        design("page-" + no, "翻页样例 " + no, "翻页", "翻页层 " + no, "翻页内容 " + no, "#00A1B2"));
    }

    const q = (value) => "/api/search?q=" + encodeURIComponent(value);
    const login = await request("GET", q("登录"), token);
    const latin = await request("GET", q("Login"), token);
    const projectQuery = await request("GET", q("搜索项目"), token);
    const nothing = await request("GET", q("zzz-no-match"), token);
    const limited = await request("GET", q("设计稿") + "&limit=1", token);
    const content = await request("GET", q("提交按钮"), token);
    const text = await request("GET", q("立即登录"), token);
    const color = await request("GET", q("2878ff"), token);
    const duplicate = await request("GET", q("重复"), token);
    const unfilteredDesigns = await request("GET", q("设计稿"), token);
    await request("PUT", "/api/projects/search-a/star", token);
    const filteredDesigns = await request("GET", q("设计稿") + "&starred=1", token);
    const filteredProjects = await request("GET", q("搜索项目") + "&starred=1", token);
    const filteredOther = await request("GET", q("Login") + "&starred=1", token);
    const pageOne = await request("GET", q("翻页") + "&limit=10&offset=0", token);
    const pageTwo = await request("GET", q("翻页") + "&limit=10&offset=10", token);
    const pageThree = await request("GET", q("翻页") + "&limit=10&offset=20", token);
    const projectPageOne = await request("GET", q("搜索项目") + "&projectLimit=1&projectOffset=0", token);
    const projectPageTwo = await request("GET", q("搜索项目") + "&projectLimit=1&projectOffset=1", token);
    const unauth = await request("GET", q("登录"), "");
    await request("PUT", "/api/projects/search-a/designs/login-design", token,
      design("login-design", "登录页 设计稿", "登录流程", "提交按钮", "重新登录", "#2878FF"));
    const oldText = await request("GET", q("立即登录"), token);
    const newText = await request("GET", q("重新登录"), token);
    const removedPut = await request("DELETE", "/api/projects/search-b/designs/pay-design", token);
    const removedSearch = await request("GET", q("确认支付"), token);
    /* Put the second matching design back so the browser can test the filter. */
    await request("PUT", "/api/projects/search-b/designs/pay-design", token,
      design("pay-design", "支付页 设计稿", "支付流程", "确认支付", "确认支付", "#FF6B35"));
    results.api = {
      login: login.status,
      loginDesigns: login.json.designs.map((item) => item.designId),
      loginProject: login.json.designs[0] && login.json.designs[0].projectId,
      latin: latin.json.designs.map((item) => item.designId),
      projects: projectQuery.json.projects.map((item) => item.id),
      projectFiles: projectQuery.json.projects[0] && projectQuery.json.projects[0].files,
      nothing: { designs: nothing.json.designs.length, projects: nothing.json.projects.length },
      limit: limited.json.designs.length,
      content: content.json.designs.map((item) => ({ id: item.designId, matches: item.matches })),
      text: text.json.designs.map((item) => item.designId),
      color: color.json.designs.map((item) => item.designId),
      duplicate: duplicate.json.designs.map((item) => ({ id: item.designId, project: item.projectId })),
      oldText: oldText.json.designs.length,
      newText: newText.json.designs.map((item) => item.designId),
      removed: { put: removedPut.status, hits: removedSearch.json.designs.length },
      starred: {
        unfiltered: unfilteredDesigns.json.designs.map((item) => item.designId).sort(),
        designs: filteredDesigns.json.designs.map((item) => item.designId),
        projects: filteredProjects.json.projects.map((item) => item.id),
        other: filteredOther.json.designs.length
      },
      pagination: {
        pageOne: pageOne.json.designs.map((item) => item.designId),
        pageOneHasMore: pageOne.json.designHasMore,
        pageTwo: pageTwo.json.designs.map((item) => item.designId),
        pageTwoHasMore: pageTwo.json.designHasMore,
        pageThree: pageThree.json.designs.map((item) => item.designId),
        pageThreeHasMore: pageThree.json.designHasMore,
        projectsOne: projectPageOne.json.projects.map((item) => item.id),
        projectsOneHasMore: projectPageOne.json.projectHasMore,
        projectsOneTotal: projectPageOne.json.projectTotal,
        projectsTwo: projectPageTwo.json.projects.map((item) => item.id),
        projectsTwoHasMore: projectPageTwo.json.projectHasMore
      },
      unauth: unauth.status
    };

    browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${path.join(os.tmpdir(), "chrome-search-" + Date.now())}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    const waitFor = async (expression, timeout = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out waiting for: " + expression);
    };
    const typeSearch = (value) => ev(`(() => {
      const input = document.getElementById('wbSearchInput');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(token)}); localStorage.setItem('yt_account', 'owner@example.com'); localStorage.setItem('yt_cloud_account', 'owner@example.com'); true`);
    await send("Page.reload");
    await waitFor(`Boolean(window.YTCloud && window.YTCloud.status().online && window.YTCloud.status().user)`);
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 2`);

    await typeSearch("重新登录");
    await waitFor(`!document.getElementById('wbSearchPanel').hidden && Boolean(document.querySelector('#wbSearchPanel [data-search-design="login-design"]'))`);
    results.panel = await ev(`({
      text: document.getElementById('wbSearchPanel').textContent,
      hits: Array.from(document.querySelectorAll('#wbSearchPanel .wb-search-hit')).map((el) => el.textContent),
      designs: document.querySelectorAll('#wbSearchPanel [data-search-design]').length,
      projects: document.querySelectorAll('#wbSearchPanel [data-search-project]').length
    })`);

    await ev(`(() => {
      const input = document.getElementById('wbSearchInput');
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor(`Boolean(document.querySelector('#wbSearchPanel .wb-search-row.is-active'))`);
    results.keyboard = await ev(`({
      design: document.querySelector('#wbSearchPanel .wb-search-row.is-active').getAttribute('data-search-design'),
      selected: document.querySelector('#wbSearchPanel .wb-search-row.is-active').getAttribute('aria-selected'),
      activeDescendant: document.getElementById('wbSearchInput').getAttribute('aria-activedescendant'),
      expanded: document.getElementById('wbSearchInput').getAttribute('aria-expanded')
    })`);
    await ev(`document.getElementById('wbSearchInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    await waitFor(`location.hash.indexOf('pid=search-a') > -1 && location.hash.indexOf('design=login-design') > -1`);
    await waitFor(`!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-screen').length > 0`);
    results.designJump = {
      hash: await ev(`location.hash`),
      project: await ev(`!document.getElementById('projectPage').hidden`),
      screens: await ev(`document.querySelectorAll('.pj-screen').length`),
      panelHidden: await ev(`document.getElementById('wbSearchPanel').hidden`)
    };

    await ev(`location.hash = '#/item'`);
    await waitFor(`!document.getElementById('workbench').hidden`);
    await typeSearch("");
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 2`);

    await typeSearch("设计稿");
    await waitFor(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length === 2`);
    results.filter = { before: await ev(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length`) };
    await ev(`document.querySelector('#wbSearchPanel [data-search-starred]').click()`);
    await waitFor(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length === 1`);
    results.filter.after = await ev(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length`);
    results.filter.designs = await ev(`Array.from(document.querySelectorAll('#wbSearchPanel [data-search-design]')).map((row) => row.getAttribute('data-search-design'))`);
    results.filter.pressed = await ev(`document.querySelector('#wbSearchPanel [data-search-starred]').getAttribute('aria-pressed')`);
    await ev(`document.querySelector('#wbSearchPanel [data-search-starred]').click()`);
    await waitFor(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length === 2`);
    results.filter.restored = await ev(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length`);

    const key = (name) => ev(`document.getElementById('wbSearchInput').dispatchEvent(new KeyboardEvent('keydown', { key: '${name}', bubbles: true, cancelable: true }))`);
    await key("ArrowDown");
    await sleep(100);
    results.filter.first = await ev(`(() => {
      const row = document.querySelector('#wbSearchPanel .wb-search-row.is-active');
      return row ? row.getAttribute('data-search-design') : '';
    })()`);
    await key("ArrowDown");
    await sleep(100);
    results.filter.second = await ev(`document.querySelector('#wbSearchPanel .wb-search-row.is-active').getAttribute('data-search-design')`);
    await key("ArrowUp");
    await sleep(100);
    results.filter.back = await ev(`document.querySelector('#wbSearchPanel .wb-search-row.is-active').getAttribute('data-search-design')`);

    await typeSearch("搜索项目");
    await waitFor(`Boolean(document.querySelector('#wbSearchPanel [data-search-project="search-b"]'))`);
    results.projectPanel = await ev(`({
      projects: Array.from(document.querySelectorAll('#wbSearchPanel [data-search-project]')).map((row) => row.getAttribute('data-search-project')),
      text: document.getElementById('wbSearchPanel').textContent
    })`);

    await ev(`document.querySelector('#wbSearchPanel [data-search-project="search-b"]').click()`);
    await waitFor(`location.hash.indexOf('pid=search-b') > -1`);
    results.projectJump = await ev(`location.hash`);

    await ev(`location.hash = '#/item'`);
    await waitFor(`!document.getElementById('workbench').hidden`);
    await typeSearch("翻页");
    await waitFor(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length === 20`);
    results.pagination = {
      initial: await ev(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length`),
      moreVisible: await ev(`Boolean(document.querySelector('#wbSearchPanel [data-search-more]'))`)
    };
    await ev(`document.querySelector('#wbSearchPanel [data-search-more]').click()`);
    await waitFor(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length === 23`);
    results.pagination.after = await ev(`document.querySelectorAll('#wbSearchPanel [data-search-design]').length`);
    results.pagination.buttonGone = await ev(`!document.querySelector('#wbSearchPanel [data-search-more]')`);
    results.pagination.unique = await ev(`new Set(Array.from(document.querySelectorAll('#wbSearchPanel [data-search-design]')).map((row) => row.getAttribute('data-search-design'))).size`);

    await typeSearch("登录");
    await waitFor(`!document.getElementById('wbSearchPanel').hidden`);
    await ev(`document.getElementById('wbSearchInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await waitFor(`document.getElementById('wbSearchPanel').hidden`);
    results.escape = true;
    await typeSearch("登录");
    await waitFor(`!document.getElementById('wbSearchPanel').hidden`);
    await typeSearch("");
    await waitFor(`document.getElementById('wbSearchPanel').hidden`);
    results.cleared = true;

    const checks = [
      [results.api.login === 200 && results.api.loginDesigns.length === 1 && results.api.loginDesigns[0] === "login-design", "search designs by Chinese name"],
      [results.api.loginProject === "search-a", "design result carries its project"],
      [results.api.latin.length === 1 && results.api.latin[0] === "login-flow", "search is case-insensitive"],
      [results.api.projects.length === 2 && results.api.projects.indexOf("search-a") > -1 && results.api.projects.indexOf("search-b") > -1, "search projects by name"],
      [typeof results.api.projectFiles === "number", "project result includes file count"],
      [results.api.nothing.designs === 0 && results.api.nothing.projects === 0, "no false matches"],
      [results.api.limit === 1, "limit is respected"],
      [results.api.content.length === 1 && results.api.content[0].id === "login-design" &&
        results.api.content[0].matches.some((line) => line.indexOf("图层 提交按钮") > -1), "search layer names"],
      [results.api.text.length === 1 && results.api.text[0] === "login-design", "search text content"],
      [results.api.color.length === 1 && results.api.color[0] === "login-design", "search colour hex"],
      [results.api.duplicate.length === 1 && results.api.duplicate[0].id === "login-design" &&
        results.api.duplicate[0].project === "search-c", "same design id in another project stays separate"],
      [results.api.oldText === 0 && results.api.newText.length === 1 && results.api.newText[0] === "login-design", "saving a design refreshes the index"],
      [results.api.removed.put === 200 && results.api.removed.hits === 0, "deleting a design removes its index"],
      [results.api.starred.unfiltered.length === 2 && results.api.starred.unfiltered.indexOf("pay-design") > -1 &&
        results.api.starred.designs.length === 1 && results.api.starred.designs[0] === "login-design", "starred filter limits designs"],
      [results.api.starred.projects.length === 1 && results.api.starred.projects[0] === "search-a" &&
        results.api.starred.other === 0, "starred filter limits projects"],
      [results.api.pagination.pageOne.length === 10 && results.api.pagination.pageOneHasMore === true &&
        results.api.pagination.pageTwo.length === 10 && results.api.pagination.pageTwoHasMore === true &&
        results.api.pagination.pageThree.length === 3 && results.api.pagination.pageThreeHasMore === false &&
        new Set(results.api.pagination.pageOne.concat(results.api.pagination.pageTwo, results.api.pagination.pageThree)).size === 23,
        "design paging returns every row once"],
      [results.api.pagination.projectsOne.length === 1 && results.api.pagination.projectsOneHasMore === true &&
        results.api.pagination.projectsOneTotal === 2 && results.api.pagination.projectsTwo.length === 1 &&
        results.api.pagination.projectsTwoHasMore === false &&
        results.api.pagination.projectsOne[0] !== results.api.pagination.projectsTwo[0],
        "project paging is independent"],
      [results.api.unauth === 401, "anonymous search rejected"],
      [results.panel.designs === 1 && results.panel.projects === 0 &&
        results.panel.hits.some((line) => line.indexOf("文字 重新登录") > -1), "panel shows matching text"],
      [results.keyboard.design === "login-design" && results.keyboard.selected === "true" &&
        results.keyboard.expanded === "true" && results.keyboard.activeDescendant, "arrow key selects a result"],
      [results.designJump.project && results.designJump.screens > 0 && results.designJump.hash.indexOf("design=login-design") > -1, "Enter opens the selected design"],
      [results.designJump.panelHidden, "search panel closes after opening"],
      [results.filter.before === 2 && results.filter.after === 1 &&
        results.filter.designs.length === 1 && results.filter.designs[0] === "login-design" &&
        results.filter.pressed === "true" && results.filter.restored === 2, "only-starred filter toggles"],
      [results.filter.first && results.filter.second && results.filter.first !== results.filter.second &&
        results.filter.back === results.filter.first, "arrow keys move through results"],
      [results.escape, "Escape closes the search panel"],
      [results.projectPanel.projects.length === 2 && results.projectPanel.text.indexOf("搜索项目 A") > -1, "panel lists matching projects"],
      [results.projectJump.indexOf("pid=search-b") > -1, "project result opens the project"],
      [results.pagination.initial === 20 && results.pagination.moreVisible === true &&
        results.pagination.after === 23 && results.pagination.buttonGone === true &&
        results.pagination.unique === 23, "panel loads more results in place"],
      [results.cleared, "clearing the query hides the panel"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
  }
})();
