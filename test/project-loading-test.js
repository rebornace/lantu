
/* Project detail must show a loading state instead of the empty upload screen. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = require("./browser").executable;
const port = 9808 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", `--user-data-dir=${require("./browser").profileDir("edge-project-loading-")}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item"], { stdio: "ignore" });

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

(async () => {
  const results = {};
  const errors = [];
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
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails || {};
        errors.push((detail.exception && detail.exception.description) || detail.text || "exception");
      }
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
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1300);
    await ev("window.__resolveDesigns = null; window.DI.load = function () { return new Promise(function (resolve) { window.__resolveDesigns = resolve; }); }; true");
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=empty-project'; true");
    await sleep(250);
    results.pending = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");
    await ev("window.__resolveDesigns([]); true");
    await sleep(500);
    results.empty = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");

    /* The same while the first check of the server connection is still on its
       way: the designs are read from the server once it is over, so until then
       the page keeps waiting and does not show the project as empty. */
    await ev("window.__realStatus = YTCloud.status; YTCloud.status = function () { return Object.assign({}, window.__realStatus(), { checking: true }); }; true");
    await ev("location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=empty-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([]); true");
    await sleep(500);
    results.checking = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");
    await ev("YTCloud.status = window.__realStatus; window.dispatchEvent(new CustomEvent('yt-cloud', { detail: window.__realStatus() })); true");
    await sleep(500);
    results.checked = await ev("(() => { const loading = document.getElementById('pjLoading'); return { loading: !!loading && !loading.hidden, empty: !document.getElementById('pjEmpty').hidden, world: document.getElementById('pjWorld').style.display }; })()");

    /* A project opened while the server is out of reach shows what this browser
       kept and says so; once the server answers, it reads the designs again. */
    const waitFor = async (expression, timeout = 6000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* the page is changing */ }
        await sleep(100);
      }
      return false;
    };
    const state = "(() => ({ loading: !document.getElementById('pjLoading').hidden, empty: !document.getElementById('pjEmpty').hidden, note: !document.getElementById('pjOffline').hidden, designs: Object.keys(window.__DI_DESIGNS || {}).sort(), boards: document.querySelectorAll('#pjTreeScroll .pj-board-item').length, listCalls: window.__listCalls }))()";
    const cloudDesign = { id: "cloud-design-1", name: "云端设计稿", format: "sketch", parserVersion: 6, artboards: [{ name: "画板", width: 800, height: 600, layers: [] }] };
    const localDesign = { id: "local-design-1", name: "本机设计稿", format: "sketch", parserVersion: 6, artboards: [{ name: "本机画板", width: 800, height: 600, layers: [] }] };
    const outOfReach = "{ online: false, checking: false, base: 'http://127.0.0.1:9', user: null, error: 'Failed to fetch', lastCheck: 0 }";
    const answered = "{ online: true, checking: false, base: 'http://127.0.0.1:9', user: { account: 'owner@example.com' }, error: '', lastCheck: 0 }";
    const setStatus = (value) => "YTCloud.status = function () { return " + value + "; };";
    /* the page's own checks of the server report the stood-in status too, as they would the real one */
    const eventsTellOfTheStub = "window.__dispatch = window.dispatchEvent.bind(window); window.dispatchEvent = function (event) {" +
      " return event.type === 'yt-cloud' ? window.__dispatch(new CustomEvent('yt-cloud', { detail: YTCloud.status() })) : window.__dispatch(event); };";
    const cloudAnswers = "window.__listCalls = 0; window.__realSave = DI.save; window.__saved = [];" +
      "DI.save = function (pid, list) { window.__saved.push(list.map(function (design) { return design.id; }).sort()); return Promise.resolve(); };" +
      "YTCloud.listDesigns = function () { window.__listCalls += 1; return Promise.resolve([{ id: 'cloud-design-1', name: '云端设计稿', format: 'sketch', parserVersion: 6, updatedAt: '2026-01-02T03:04:05.000Z' }]); };" +
      "YTCloud.getDesign = function () { return Promise.resolve(" + JSON.stringify(cloudDesign) + "); };";
    const theServerAnswers = "window.dispatchEvent(new CustomEvent('yt-cloud')); true";
    await ev("window.__realStatus = YTCloud.status; " + setStatus(outOfReach) + eventsTellOfTheStub + cloudAnswers + "true");
    await ev("location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=offline-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([]); true");
    await waitFor("!document.getElementById('pjLoading').hidden");
    await sleep(200);
    results.outOfReach = await ev(state);
    await ev(setStatus(answered) + theServerAnswers);
    results.reached = await waitFor("!!(window.__DI_DESIGNS && window.__DI_DESIGNS['cloud-design-1'])");
    await sleep(400);
    results.back = await ev(state);
    results.saved = await ev("window.__saved");
    await ev(theServerAnswers);
    await ev(theServerAnswers);
    await sleep(400);
    results.again = await ev(state);

    /* What was kept here while the server was out of reach is not the server's to drop. */
    await ev(setStatus(outOfReach) + "location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=mixed-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([" + JSON.stringify(localDesign) + "]); true");
    await waitFor("!!(window.__DI_DESIGNS && window.__DI_DESIGNS['local-design-1'])");
    await ev(setStatus(answered) + theServerAnswers);
    await waitFor("!!(window.__DI_DESIGNS && window.__DI_DESIGNS['cloud-design-1'] && !!window.__DI_DESIGNS['local-design-1'])");
    await sleep(300);
    results.mixed = await ev(state);

    /* A project read from the server in the first place is not read again on
       every later change of the connection. */
    await ev(setStatus(answered) + "window.__listCalls = 0; location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=online-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([]); true");
    await waitFor("!!(window.__DI_DESIGNS && window.__DI_DESIGNS['cloud-design-1'])");
    await sleep(300);
    await ev(theServerAnswers);
    await sleep(300);
    results.inStep = await ev(state);

    /* The name and the folder of an open project are what the list of the
       workbench says of it, and the sign-in brings that list in only once the
       server answered. A page opened before that shows the stand-in project;
       when the workbench tells of the list, the page follows it, and keeps
       what it shows for a project the list does not have. The list and the
       telling are stood in for; the listener is the real one. */
    const identity = "(() => ({ name: document.getElementById('pjName').textContent, title: document.title, folder: document.getElementById('pjMenuFolderTitle').textContent, menu: Array.from(document.querySelectorAll('#pjMenuProjects .pj-menu-project')).map((node) => node.dataset.project).sort() }))()";
    const lateList = [{ id: "late-project", name: "迟到的项目", type: "project", folder: "brand" }, { id: "other-project", name: "另一个项目", type: "project", folder: "all" }];
    const tellOfTheList = (list) => "window.WB_PROJECTS = " + JSON.stringify(list) + "; document.dispatchEvent(new CustomEvent('yt-projects')); true";
    await ev("window.__realProjects = window.WB_PROJECTS; " + tellOfTheList([]).replace(/; true$/, ";") + " location.hash = '#/item'; true");
    await sleep(300);
    await ev("location.hash = '#/item/project/stage?tid=demo-team&pid=late-project'; true");
    await sleep(250);
    await ev("window.__resolveDesigns([]); true");
    await waitFor("!!(window.__DI_DESIGNS && window.__DI_DESIGNS['cloud-design-1'])");
    await sleep(300);
    results.beforeTheList = await ev(identity);
    await ev(tellOfTheList(lateList));
    await sleep(200);
    results.afterTheList = await ev(identity);
    await ev(tellOfTheList(lateList.slice(1)));
    await sleep(200);
    results.goneFromTheList = await ev(identity);
    await ev("window.WB_PROJECTS = window.__realProjects; true");

    /* Coming back to the tab or to the network asks the server again: for a
       browser that signed in, only while the server is out of reach. A stretch
       out of reach is asked again by itself a few seconds on. The status and
       the probe are stood in for; the listener is the real one. */
    const far = "Object.assign({}, window.__realStatus(), { base: 'http://127.0.0.1:9', checking: false, lastCheck: 0, online: ";
    await ev("localStorage.setItem('yt_account', 'owner@example.com'); YTCloud.status = window.__realStatus; window.__realProbe = YTCloud.probe; YTCloud.setBase('http://127.0.0.1:9'); true");
    const since = Date.now();
    await ev("window.__probes = 0; YTCloud.probe = function () { window.__probes += 1; return Promise.resolve(false); };" +
      "YTCloud.status = function () { return " + far + "false }); }; true");
    await ev("document.dispatchEvent(new Event('visibilitychange')); true");
    await sleep(150);
    const onTab = await ev("window.__probes");
    await ev("window.dispatchEvent(new Event('online')); true");
    await sleep(150);
    const onNetwork = await ev("window.__probes");
    await ev("localStorage.removeItem('yt_account'); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('online')); true");
    await sleep(150);
    const signedOut = await ev("window.__probes");
    await ev("localStorage.setItem('yt_account', 'owner@example.com'); " + setStatus(far + "true })") + "document.dispatchEvent(new Event('visibilitychange')); true");
    await sleep(150);
    const whileOnline = await ev("window.__probes");
    await ev(setStatus(far + "false })"));
    await sleep(Math.max(0, 3800 - (Date.now() - since)));
    const timed = await ev("window.__probes");
    results.asked = { onTab, onNetwork, signedOut, whileOnline, timed };
    await ev("YTCloud.status = window.__realStatus; YTCloud.setBase(''); YTCloud.probe = window.__realProbe; localStorage.removeItem('yt_account'); DI.save = window.__realSave; true");

    /* An ask for the account that comes to nothing while the page is on its
       way out, as it does when a refresh cuts it off, is no answer about the
       saved session: the sign-in stays for the page that comes. One that comes
       to nothing while the page stays goes as a start goes with a session the
       server does not know. The health check is answered in the page, and the
       sign-in and the sign-out are stood in for; the rest is the real thing. */
    const saved = "({ account: localStorage.getItem('yt_account'), token: localStorage.getItem('yt_cloud_token'), signedOut: window.__signedOut, hash: location.hash })";
    const standIn = "window.__realSignIn = YTCloud.signIn; window.__realSignOut = YTCloud.signOut; window.__realFetch = window.fetch;" +
      "window.fetch = function (input) { var url = typeof input === 'string' ? input : (input && input.url) || ''; return /\\/api\\/health/.test(url)" +
      " ? Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })) : window.__realFetch.apply(this, arguments); };" +
      "YTCloud.signOut = function () { window.__signedOut += 1; localStorage.removeItem('yt_cloud_token'); localStorage.removeItem('yt_cloud_account'); };" +
      "YTCloud.signIn = function () { return Promise.resolve(null); };";
    const keepThePage = "localStorage.setItem('yt_account', 'owner@example.com'); localStorage.setItem('yt_cloud_token', 'saved-session'); window.__signedOut = 0;";
    const before = await ev("location.hash");
    await ev(standIn + "YTCloud.setBase('http://127.0.0.1:9'); " + keepThePage + "window.dispatchEvent(new Event('pagehide')); YTCloud.probe(); true");
    await sleep(700);
    results.leaving = await ev(saved);
    await ev("window.dispatchEvent(new Event('pageshow')); YTCloud.probe(); true");
    await sleep(700);
    results.staying = await ev(saved);
    /* the start's own check of the session, made when the workbench opens */
    await ev(keepThePage + "window.dispatchEvent(new Event('pagehide')); location.hash = '#/item'; true");
    await sleep(700);
    results.leavingAtStart = await ev(saved);
    await ev("window.dispatchEvent(new Event('pageshow')); window.fetch = window.__realFetch; YTCloud.setBase(''); localStorage.removeItem('yt_account'); true");

    const checks = [
      [results.pending.loading && !results.pending.empty && results.pending.world === "none", "project detail shows loading instead of the upload empty state"],
      [!results.empty.loading && results.empty.empty, "a genuinely empty project shows the upload state after loading"],
      [results.checking.loading && !results.checking.empty, "while the server connection is still being checked, the project waits in the loading state"],
      [!results.checked.loading && results.checked.empty, "once the check is over without a server, an empty project shows the upload state"],
      [results.outOfReach.empty && results.outOfReach.note && results.outOfReach.designs.length === 0, "a project opened while the server is out of reach shows what this browser kept, and says so"],
      [results.reached && results.back.designs.join() === "cloud-design-1" && results.back.boards >= 1 && !results.back.empty && !results.back.note, "once the server answers, the open project reads its designs and the note goes"],
      [results.back.listCalls === 1 && results.again.listCalls === 1 && results.again.designs.join() === "cloud-design-1", "the designs are read once, and not again on every later change of the connection"],
      [results.saved.some((ids) => ids.join() === "cloud-design-1"), "what came from the server is kept in this browser"],
      [results.mixed.designs.join() === "cloud-design-1,local-design-1", "what was kept here while the server was out of reach stays when its designs arrive"],
      [results.inStep.designs.join() === "cloud-design-1" && results.inStep.listCalls === 1, "a project read from the server in the first place is not read again"],
      [results.beforeTheList.name !== "迟到的项目" && results.afterTheList.name === "迟到的项目" && results.afterTheList.title === "迟到的项目 - 蓝兔" && results.afterTheList.folder === "品牌资产" && results.afterTheList.menu.join() === "late-project,other-project", "a project opened before the sign-in brought in the list of projects shows the stand-in name, and its name, its folder and its switcher follow the list once it is in"],
      [results.goneFromTheList.name === "迟到的项目", "a project the list does not have keeps what the page shows of it"],
      [onTab === 1 && onNetwork === 2 && signedOut === 2 && whileOnline === 2, "coming back to the tab or to the network asks again, for a browser that signed in and only while out of reach"],
      [timed === 3, "a stretch out of reach is asked again by itself a few seconds on"],
      [results.leaving.account === "owner@example.com" && results.leaving.token === "saved-session" && results.leaving.signedOut === 0 && results.leaving.hash === before, "an ask for the account that comes to nothing while the page is on its way out does not throw the saved sign-in away"],
      [!results.staying.account && !results.staying.token && results.staying.signedOut === 1 && /^#\/main\/home\?scene=password/.test(results.staying.hash), "one that comes to nothing while the page stays clears it and goes to the password step, as a start does"],
      [results.leavingAtStart.account === "owner@example.com" && results.leavingAtStart.token === "saved-session" && results.leavingAtStart.signedOut === 0 && results.leavingAtStart.hash === "#/item", "the start's own check of the session keeps it the same way"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "project-loading.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
