/* Canvas text, link and connector elements persist through the real server. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-canvas-tools-"));
const port = 10920 + Math.floor(Math.random() * 80);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "tools.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", c => { serverOutput += c.toString(); });
server.stderr.on("data", c => { serverOutput += c.toString(); });
function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = payload.length; }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, res => {
      const chunks = []; res.on("data", c => chunks.push(c)); res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); let json = null; try { json = JSON.parse(text); } catch (e) {} resolve({ status: res.statusCode, json }); });
    });
    req.on("error", reject); if (payload) req.write(payload); req.end();
  });
}
function getJson(p) { return new Promise((resolve, reject) => http.get({ hostname: "127.0.0.1", port: debugPort, path: p }, res => { let d = ""; res.on("data", c => d += c); res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on("error", reject)); }
async function health() { for (let i = 0; i < 100; i++) { try { if ((await request("GET", "/api/health")).status === 200) return; } catch (e) {} await sleep(150); } throw new Error("server did not start: " + serverOutput); }
let browser = null;
(async () => {
  const checks = []; const results = {}; const errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token; const teamId = owner.json.team.id;
    const canvas = {
      groups: [{ id: "grp-root", name: "画布元素", parentId: "" }],
      designGroups: { "design-a": "grp-root", "design-b": "grp-root" },
      elements: [
        { id: "elm-text", type: "text", groupId: "grp-root", x: 80, y: 80, width: 220, height: 64, text: "初始文字", url: "", points: [], color: "#2878FF", strokeWidth: 4 },
        { id: "elm-link", type: "link", groupId: "grp-root", x: 360, y: 140, width: 240, height: 52, text: "设计链接", url: "https://example.com/design", points: [], color: "#2878FF", strokeWidth: 4 },
        { id: "elm-connector", type: "connector", groupId: "grp-root", sourceBoardKey: "design-a:0", targetBoardKey: "design-b:0", x: 0, y: 0, width: 700, height: 420, text: "", url: "", points: [], color: "#2878FF", strokeWidth: 3 }
      ]
    };
    await request("POST", "/api/projects", token, { id: "tools-proj", name: "工具项目", teamId, canvas });
    await request("PUT", "/api/projects/tools-proj/designs/design-a", token, { id: "design-a", name: "测试设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, background: "#FFFFFF", layers: [] }] });
    await request("PUT", "/api/projects/tools-proj/designs/design-b", token, { id: "design-b", name: "目标设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "详情", width: 375, height: 812, background: "#FFFFFF", layers: [] }] });
    await request("POST", "/api/projects/tools-proj/comments", token, { body: "评论显隐测试", designId: "design-a", boardIndex: 0, x: 40, y: 30 });
    await request("POST", "/api/projects", token, { id: "empty-tools-proj", name: "空工具项目", teamId, canvas: { groups: [{ id: "grp-empty", name: "空分组", parentId: "" }], designGroups: {}, elements: [] } });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 10000) => { const started = Date.now(); while (Date.now() - started < timeout) { if (await ev(expression)) return true; await sleep(120); } throw new Error("timed out: " + expression); };
    const reloadProject = async () => {
      await send("Page.reload", { ignoreCache: true });
      await waitFor("document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.getElementById('pjName') && document.getElementById('pjName').textContent === '工具项目' && document.getElementById('pjLoading') && document.getElementById('pjLoading').hidden");
      await waitFor("Array.from(document.querySelectorAll('.pj-group-row')).some(n => n.textContent.indexOf('画布元素') > -1)");
      await ev("(() => { const row=Array.from(document.querySelectorAll('.pj-group-row')).find(n => n.textContent.indexOf('画布元素') > -1); if(row) row.click(); return true; })()");
      await waitFor("document.querySelector('.pj-group-label') && document.querySelector('.pj-group-label').textContent.indexOf('画布元素') > -1");
    };
    const visualCenter = async key => ev("(() => { const wrap=document.querySelector('.pj-artboard[data-sel-key=\"" + key + "\"] .pj-screen-wrap'); const world=document.getElementById('pjWorld'); const zoom=parseFloat(document.getElementById('pjZoom').style.zoom)||1; const values=world.style.transform.replace('translate3d(','').replaceAll('px','').split(','); const panX=Number(values[0]),panY=Number(values[1]); let x=0,y=0,node=wrap; while(node&&node!==world){x+=node.offsetLeft;y+=node.offsetTop;node=node.offsetParent;} const canvas=document.getElementById('pjCanvas').getBoundingClientRect(); const tree=document.getElementById('pjTree').getBoundingClientRect(); return { x:panX+(x+wrap.offsetWidth/2)*zoom, y:panY+(y+wrap.offsetHeight/2)*zoom, targetX:tree.width+(canvas.width-tree.width)/2, targetY:canvas.height/2, zoom, offsetX:x, offsetY:y, panX, panY }; })()");
    const dragConnector = async cancel => {
      const points = await ev("(() => { const source=document.querySelectorAll('.pj-artboard')[0]; const target=document.querySelectorAll('.pj-artboard')[1]; const handle=source.querySelector('[data-connector-handle][data-side=right]'); const frame=document.querySelector('#pjZoom .pj-group-frame'); const a=handle.getBoundingClientRect(), b=target.getBoundingClientRect(), f=frame.getBoundingClientRect(); return { from:{x:a.left+a.width/2,y:a.top+a.height/2}, to:" + JSON.stringify(cancel) + "?{x:f.left+16,y:f.top+16}:{x:b.left+24,y:b.top+b.height/2} }; })()");
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: points.from.x, y: points.from.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: points.to.x, y: points.to.y, button: "left", buttons: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: points.to.x, y: points.to.y, button: "left", clickCount: 1 });
    };
    await send("Page.enable"); await send("Runtime.enable"); await sleep(1200);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=tools-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-canvas-element').length === 3");
    results.initial = await ev("({ text: document.querySelector('[data-element-type=\"text\"] .pj-element-text').textContent.trim(), href: document.querySelector('[data-element-type=\"link\"] a').href, connector: !!document.querySelector('[data-element-type=\"connector\"] path'), source: document.querySelector('[data-connector-id]').getAttribute('data-source-key'), target: document.querySelector('[data-connector-id]').getAttribute('data-target-key') })");
    await ev("document.querySelector('[data-element-type=\"text\"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
    await waitFor("!document.getElementById('pjElementDialog').hidden");
    await ev("(() => { const input=document.getElementById('pjElementInput'); input.value='更新后的文字'; document.getElementById('pjElementConfirm').click(); return true; })()");
    await waitFor("document.querySelector('[data-element-type=\"text\"] .pj-element-text').textContent.indexOf('更新后的文字') > -1");
    await ev("document.querySelector('[data-element-type=\"link\"] [data-element-delete]').click(); true");
    await waitFor("document.querySelectorAll('.pj-canvas-element').length === 2");
    let afterDeleteServer=null;
    for (let attempt=0; attempt<50; attempt++) { const current=await request("GET", "/api/projects/tools-proj", token); afterDeleteServer=current.json.project.canvas.elements; if (afterDeleteServer.length === 2) break; await sleep(100); }
    await reloadProject();
    await waitFor("document.querySelectorAll('.pj-canvas-element').length === 2");
    results.afterReload = await ev("({ text: document.querySelector('[data-element-type=\"text\"] .pj-element-text').textContent.trim(), link: !!document.querySelector('[data-element-type=\"link\"]'), connector: !!document.querySelector('[data-element-type=\"connector\"] path') })");
    const detail = await request("GET", "/api/projects/tools-proj", token);
    results.server = detail.json.project.canvas.elements.map(e => ({ id: e.id, type: e.type }));
    check("text, link and connector elements render", results.initial.text === "初始文字" && results.initial.href === "https://example.com/design" && results.initial.connector);
    check("connector stores stable directed endpoints", results.initial.source === "design-a:0" && results.initial.target === "design-b:0");
    check("text elements are editable", results.afterReload.text === "更新后的文字");
    check("elements can be deleted", !results.afterReload.link && results.server.length === 2);
    check("connectors survive reload", results.afterReload.connector);

    await ev("window.__treeChildMutations=0; window.__treeObserver=new MutationObserver(()=>window.__treeChildMutations++); window.__treeObserver.observe(document.getElementById('pjTreeScroll'),{childList:true,subtree:true}); true");
    const beforeTreeZoom = await ev("parseFloat(document.getElementById('pjZoom').style.zoom)||1");
    await ev("window.__treeCanvasEvents={click:0,pointerdown:0}; const c=document.getElementById('pjCanvas'); c.addEventListener('click',()=>window.__treeCanvasEvents.click++,{once:true,capture:true}); c.addEventListener('pointerdown',()=>window.__treeCanvasEvents.pointerdown++,{once:true,capture:true}); true");
    const treeClickPoint = await ev("(() => { const r=document.querySelector('.pj-board-item[data-gi=\"0\"][data-bi=\"1\"]').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    await send("Input.dispatchMouseEvent", { type:"mousePressed", x:treeClickPoint.x, y:treeClickPoint.y, button:"left", clickCount:1 });
    await send("Input.dispatchMouseEvent", { type:"mouseReleased", x:treeClickPoint.x, y:treeClickPoint.y, button:"left", clickCount:1 });
    await waitFor("document.querySelector('.pj-artboard.is-selected')");
    await sleep(180);
    results.treeCanvasEvents = await ev("window.__treeCanvasEvents");
    results.treeChildMutations = await ev("window.__treeChildMutations");
    await ev("window.__treeObserver.disconnect(); true");
    const treeCenter = await visualCenter("0-1");
    results.treeFocusZoom = { zoom: treeCenter.zoom, dx: treeCenter.x-treeCenter.targetX, dy: treeCenter.y-treeCenter.targetY };
    const panPoint = await ev("(() => { const r=document.getElementById('pjCanvas').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height-40}; })()");
    await send("Input.dispatchMouseEvent", { type:"mousePressed", x:panPoint.x, y:panPoint.y, button:"middle", clickCount:1 });
    await send("Input.dispatchMouseEvent", { type:"mouseMoved", x:panPoint.x+900, y:panPoint.y, button:"middle", buttons:4 });
    await send("Input.dispatchMouseEvent", { type:"mouseReleased", x:panPoint.x+900, y:panPoint.y, button:"middle", clickCount:1 });
    await sleep(180);
    await ev("document.querySelector('.pj-board-item[data-gi=\"0\"][data-bi=\"1\"]').dispatchEvent(new MouseEvent('click',{bubbles:true})); true");
    await sleep(220);
    const offscreenCenter = await visualCenter("0-1");
    results.offscreenTreeFocus = Math.abs(offscreenCenter.x-offscreenCenter.targetX)<3 && Math.abs(offscreenCenter.y-offscreenCenter.targetY)<3;
    const beforeCtrlPan = await ev("document.getElementById('pjWorld').style.transform");
    const beforeCtrlZoom = await ev("document.getElementById('pjZoom').style.zoom");
    await ev("document.querySelector('.pj-board-item[data-gi=\"0\"][data-bi=\"0\"]').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true})); true");
    results.ctrlKeepsView = await ev("document.getElementById('pjWorld').style.transform === " + JSON.stringify(beforeCtrlPan) + " && document.getElementById('pjZoom').style.zoom === " + JSON.stringify(beforeCtrlZoom));

    await ev("document.getElementById('pjSearchBtn').click(); true");
    results.searchOpen = await ev("!document.getElementById('pjSpBlSearchBox').hidden");
    await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
    results.searchEscClosed = await ev("document.getElementById('pjSpBlSearchBox').hidden");
    await ev("document.getElementById('pjSearchBtn').click(); true");
    await ev("document.getElementById('pjSearchBtn').click(); true");
    results.searchClosed = await ev("document.getElementById('pjSpBlSearchBox').hidden");
    await ev("document.querySelector('[data-tool=\"image\"]').click(); true");
    results.uploadOpen = await ev("!document.getElementById('pjUploadDialog').hidden");
    await ev("document.getElementById('pjUploadCancel').click(); true");
    results.toolOrder = await ev("Array.from(document.querySelectorAll('.pj-toolstrip .pj-tool')).map(b => b.getAttribute('data-tool'))");
    results.brushRemoved = await ev("!document.querySelector('[data-tool=\"brush\"]')");
    await ev("document.querySelector('.pj-toolstrip [data-tool=comment]').click(); true");
    results.commentModeOn = await ev("document.querySelector('.pj-toolstrip [data-tool=comment]').classList.contains('is-active')");
    await ev("document.querySelector('.pj-toolstrip [data-tool=comment]').click(); true");
    results.commentModeOff = await ev("!document.querySelector('.pj-toolstrip [data-tool=comment]').classList.contains('is-active')");

    await ev("document.querySelector('[data-tool=\"text\"]').click(); true");
    await ev("(() => { const r=document.getElementById('pjCanvas').getBoundingClientRect(); document.getElementById('pjCanvas').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX:r.left+180, clientY:r.top+160 })); return true; })()");
    await waitFor("!document.getElementById('pjElementDialog').hidden");
    await ev("(() => { document.getElementById('pjElementInput').value='工具文字'; document.getElementById('pjElementConfirm').click(); return true; })()");
    await waitFor("document.querySelectorAll('.pj-canvas-element').length === 3");
    await ev("document.querySelector('[data-tool=\"link\"]').click(); true");
    await waitFor("!document.getElementById('pjElementDialog').hidden");
    results.linkDialogTitle = await ev("document.getElementById('pjElementDialogTitle').textContent");
    await ev("(() => { document.getElementById('pjElementInput').value='https://lanhuapp.com/web/#/item/project/stage?tid=demo'; document.getElementById('pjElementConfirm').click(); return true; })()");
    await waitFor("document.querySelectorAll('.pj-canvas-element').length === 4");
    results.linkCard = await ev("({ title: document.querySelector('.pj-element-link-card h3').textContent.trim(), text: document.querySelector('.pj-element-link-card .pj-element-url').textContent.trim(), href: document.querySelector('.pj-element-link-card a').href })");
    results.linkCardInsideFrame = await ev("(() => { const c=document.querySelector('.pj-element-link-card').getBoundingClientRect(), f=document.querySelector('#pjZoom .pj-group-frame').getBoundingClientRect(); return c.left>=f.left && c.right<=f.right && c.top>=f.top && c.bottom<=f.bottom; })()");
    await ev("document.querySelector('.pj-element-link-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
    await waitFor("!document.getElementById('pjElementDialog').hidden");
    await ev("(() => { document.getElementById('pjElementInput').value='javascript:alert(1)'; document.getElementById('pjElementConfirm').click(); return true; })()");
    results.unsafeLinkOpen = await ev("!document.getElementById('pjElementDialog').hidden");
    await ev("(() => { document.getElementById('pjElementInput').value='https://lanhuapp.com/web/#/item/project/stage?tid=edited'; document.getElementById('pjElementConfirm').click(); return true; })()");
    await waitFor("document.querySelector('.pj-element-link-card a').href.indexOf('tid=edited') > -1");
    results.linkModeExited = await ev("!document.getElementById('pjCanvas').classList.contains('is-link-tool')");
    await ev("(() => { const r=document.getElementById('pjCanvas').getBoundingClientRect(); document.getElementById('pjCanvas').dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+80,clientY:r.top+80})); return true; })()");
    results.canvasDoesNotReopenLink = await ev("document.getElementById('pjElementDialog').hidden");
    const beforeLinkCancel = await ev("document.querySelectorAll('.pj-canvas-element').length");
    await ev("document.querySelector('[data-tool=\"link\"]').click(); true");
    await waitFor("!document.getElementById('pjElementDialog').hidden");
    await ev("document.getElementById('pjElementDialog').dispatchEvent(new MouseEvent('click',{bubbles:true})); true");
    results.backdropKeepsOpen = await ev("!document.getElementById('pjElementDialog').hidden");
    await ev("document.getElementById('pjElementCancel').click(); true");
    results.linkCancelNoCard = await ev("document.querySelectorAll('.pj-canvas-element').length === " + beforeLinkCancel);
    results.cancelExitsLink = await ev("!document.getElementById('pjCanvas').classList.contains('is-link-tool')");

    await ev("document.querySelector('.pj-toolstrip [data-tool=connector]').click(); true");
    await dragConnector(false);
    await waitFor("document.querySelectorAll('[data-element-type=\"connector\"]').length === 2");
    results.createdConnector = await ev("(() => { const paths=Array.from(document.querySelectorAll('[data-connector-id]')); const p=paths[paths.length-1]; return { source:p.getAttribute('data-source-key'), target:p.getAttribute('data-target-key'), d:p.getAttribute('d'), marker:p.getAttribute('marker-end'), curved:(() => { const parts=p.getAttribute('d').split(' '); return Math.abs(Number(parts[3])-Number(parts[1]))>5 || Math.abs(Number(parts[5])-Number(parts[1]))>5; })() }; })()");
    await dragConnector(true);
    await sleep(250);
    results.cancelKeepsCount = await ev("document.querySelectorAll('[data-element-type=\"connector\"]').length === 2");
    results.createdElementCount = await ev("document.querySelectorAll('.pj-canvas-element').length");
    let persistedTools = null;
    for (let attempt=0; attempt<50; attempt++) {
      const current = await request("GET", "/api/projects/tools-proj", token);
      if (current.json && current.json.project && current.json.project.canvas && current.json.project.canvas.elements.length === 5) { persistedTools = current.json.project.canvas.elements; break; }
      await sleep(100);
    }
    await reloadProject();
    await waitFor("document.querySelectorAll('.pj-canvas-element').length === 5");
    results.toolPersistence = await ev("({ text: Array.from(document.querySelectorAll('.pj-element-text')).some(n => n.textContent === '工具文字'), linkTitle: document.querySelector('.pj-element-link-card h3').textContent.trim(), connectors: document.querySelectorAll('[data-element-type=\"connector\"]').length })");

    const moved = await request("PATCH", "/api/projects/tools-proj", token, { canvas: { groups: canvas.groups, designGroups: { "design-a": "grp-root", "design-b": "" }, elements: persistedTools } });
    await reloadProject();
    results.hiddenAfterMove = await ev("document.querySelectorAll('[data-element-type=\"connector\"]').length === 0");
    await request("PATCH", "/api/projects/tools-proj", token, { canvas: { groups: canvas.groups, designGroups: { "design-a": "grp-root", "design-b": "grp-root" }, elements: persistedTools } });
    await reloadProject();
    await waitFor("document.querySelectorAll('[data-element-type=\"connector\"]').length === 2");
    results.restoredAfterMove = true;
    await ev("(() => { const paths=Array.from(document.querySelectorAll('[data-connector-id]')); paths[paths.length-1].dispatchEvent(new MouseEvent('click',{bubbles:true})); return true; })()");
    await waitFor("!!document.querySelector('[data-connector-delete]')");
    await ev("document.querySelector('[data-connector-delete]').dispatchEvent(new MouseEvent('click',{bubbles:true})); true");
    await waitFor("document.querySelectorAll('[data-element-type=\"connector\"]').length === 1");
    results.connectorDeleted = await ev("document.querySelectorAll('[data-element-type=\"connector\"]').length === 1");

    await ev("document.querySelector('.pj-artboard').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
    await waitFor("!document.getElementById('pjSpec').hidden && document.querySelectorAll('.pj-comment-pin').length === 1");
    await ev("document.querySelector('[data-sp-tool=\"comment\"]').click(); true");
    results.specCommentOn = await ev("document.querySelector('.pj-toolstrip [data-tool=comment]').classList.contains('is-active')");
    await ev("document.querySelector('.pj-toolstrip [data-tool=comment]').click(); true");
    results.specCommentOff = await ev("!document.querySelector('.pj-toolstrip [data-tool=comment]').classList.contains('is-active')");
    await ev("document.querySelector('.pj-toolstrip [data-tool=\"eye\"]').click(); true");
    results.commentsHidden = await ev("document.querySelectorAll('.pj-comment-pin').length === 0 && document.querySelector('.pj-toolstrip [data-tool=\"eye\"]').getAttribute('aria-pressed') === 'false' && document.querySelector('[data-sp-tool=\"show-comments\"]').getAttribute('aria-pressed') === 'false'");
    await ev("document.querySelector('[data-sp-tool=\"show-comments\"]').click(); true");
    results.commentsShown = await ev("document.querySelectorAll('.pj-comment-pin').length === 1");

    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=empty-tools-proj'; true");
    await waitFor("document.getElementById('pjName').textContent === '空工具项目'");
    await waitFor("document.getElementById('pjLoading').hidden");
    await ev("document.querySelector('.pj-toolstrip [data-tool=\"text\"]').click(); true");
    await ev("(() => { const r=document.getElementById('pjCanvas').getBoundingClientRect(); document.getElementById('pjCanvas').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX:r.left+180, clientY:r.top+160 })); return true; })()");
    await sleep(250);
    results.emptyPlacementOpened = await ev("!document.getElementById('pjElementDialog').hidden");
    if (results.emptyPlacementOpened) {
      await ev("(() => { document.getElementById('pjElementInput').value='空分组文字'; document.getElementById('pjElementConfirm').click(); return true; })()");
      await waitFor("document.querySelectorAll('.pj-canvas-element').length === 1");
    }

    check("top search opens and closes the existing search box", results.searchOpen && results.searchClosed && results.searchEscClosed);
    check("square plus opens the real upload dialog", results.uploadOpen);
    check("top tools follow the Blue Lake order", results.toolOrder.join(",") === "image,text,connector,link,comment,eye");
    check("brush tool is removed", results.brushRemoved);
    check("text and link tools create real elements", results.createdElementCount === 5);
    check("link dialog and Blue Lake card match the reference", results.linkDialogTitle === "添加链接" && results.linkCard.title === "蓝湖" && results.linkCard.href.indexOf("lanhuapp.com") > -1);
    check("link card stays inside the group frame", results.linkCardInsideFrame);
    check("unsafe link keeps the dialog open", results.unsafeLinkOpen);
    check("dragging creates a directed curved connector", results.createdConnector.source === "design-a:0" && results.createdConnector.target === "design-b:0" && results.createdConnector.d.indexOf("C") > -1 && results.createdConnector.curved && results.createdConnector.marker.indexOf("arrow") > -1);
    check("cancelled drag does not create a connector", results.cancelKeepsCount);
    check("tool-created elements persist after reload", persistedTools && persistedTools.length === 5 && results.toolPersistence.text && results.toolPersistence.linkTitle === "蓝湖" && results.toolPersistence.connectors === 2);
    check("connector hides when an endpoint leaves the group", results.hiddenAfterMove && results.restoredAfterMove);
    check("connectors can be selected and deleted", results.connectorDeleted);
    check("tree click zooms and centers the design", results.treeFocusZoom.zoom > beforeTreeZoom && Math.abs(results.treeFocusZoom.dx)<3 && Math.abs(results.treeFocusZoom.dy)<3);
    check("tree click does not reach canvas", results.treeCanvasEvents.click === 0 && results.treeCanvasEvents.pointerdown === 0);
    check("tree selection does not rebuild menu DOM", results.treeChildMutations === 0);
    check("offscreen tree selection centers the design", results.offscreenTreeFocus);
    check("ctrl tree selection keeps canvas position and zoom", results.ctrlKeepsView);
    check("cancelled link dialog creates no card", results.linkCancelNoCard);
    check("link tool exits after adding", results.linkModeExited);
    check("canvas click does not reopen link dialog", results.canvasDoesNotReopenLink);
    check("link dialog backdrop keeps it open", results.backdropKeepsOpen);
    check("link tool exits after cancel", results.cancelExitsLink);
    check("comment tool enters and exits comment mode", results.commentModeOn && results.commentModeOff);
    check("empty groups can place their first element", results.emptyPlacementOpened);
    check("annotation and top comment controls stay synchronized", results.specCommentOn && results.specCommentOff);
    check("comment visibility tool toggles real pins", results.commentsHidden && results.commentsShown);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "canvas-tools.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();