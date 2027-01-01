/* Project prototype editor (Lanhu-style): draw hotspots, link by dragging to the page list,
   "return" links, home page, fixed areas, undo, persistence, demo transitions, public demo. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-prototype-"));
const port = 13220 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "prototype.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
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
  const checks = [], results = {}, errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "prototype-proj", name: "原型项目", teamId, canvas: { groups: [{ id: "grp-root", name: "原型分组", parentId: "" }], designGroups: { "design-a": "grp-root", "design-b": "grp-root" }, elements: [], prototype: { startBoardKey: "", hotspots: [] } } });
    await request("PUT", "/api/projects/prototype-proj/designs/design-a", token, { id: "design-a", name: "来源设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, background: "#2878FF", layers: [] }] });
    await request("PUT", "/api/projects/prototype-proj/designs/design-b", token, { id: "design-b", name: "目标设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "目标页", width: 375, height: 812, background: "#172B4D", layers: [] }] });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) {} await sleep(120); } throw new Error("timed out: " + expression); };
    const drag = async (from, to, steps) => {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", clickCount: 1 });
      for (let i = 1; i <= (steps || 1); i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (to.x - from.x) * i / (steps || 1), y: from.y + (to.y - from.y) * i / (steps || 1), button: "left", buttons: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", clickCount: 1 });
    };
    /* A point inside the editor's single board, in board units. Edge's getBoundingClientRect ignores
       CSS zoom, so walk offsets up to the world and scale by the editor zoom, like visualRect(). */
    const boardPoint = async (nx, ny) => ev("(() => { const b=document.getElementById('pjProtoBoard'),w=document.getElementById('pjProtoWorld'),z=parseFloat(document.getElementById('pjProtoStage').style.zoom)||1,ws=w.style.transform.replace('translate3d(','').replaceAll('px','').split(','),px=Number(ws[0])||0,py=Number(ws[1])||0; let x=0,y=0,n=b; while(n&&n!==w){x+=n.offsetLeft;y+=n.offsetTop;n=n.offsetParent;} const c=document.getElementById('pjProtoCanvas').getBoundingClientRect(); return {x:c.left+px+(x+b.offsetWidth*" + nx + ")*z,y:c.top+py+(y+b.offsetHeight*" + ny + ")*z}; })()");
    const centerOf = async selector => ev("(() => { const n=document.querySelector(" + JSON.stringify(selector) + "); if(!n) return null; const r=n.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    await send("Page.enable"); await send("Runtime.enable"); await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");

    /* 1. the lightning button on the stage page navigates to the standalone editor route */
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=prototype-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-artboard').length === 2");
    await ev("document.querySelectorAll('.pj-artboard')[0].dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); true");
    await waitFor("!document.getElementById('pjSpec').hidden");
    await ev("document.querySelector('[data-sp-tool=prototype]').click(); true");
    await waitFor("location.hash.indexOf('#/item/project/proto') === 0 && !document.getElementById('pjProtoEditor').hidden");
    check("lightning opens the standalone prototype editor on its own route", true);
    results.pageList = await ev("Array.from(document.querySelectorAll('#pjProtoList .pj-proto-item-name')).map(n=>n.textContent)");
    check("page list shows every board with the group", results.pageList.join(",") === "首页,目标页");
    check("editor starts on the board the stage was inspecting", await ev("document.getElementById('pjProtoName').textContent === '首页'"));

    /* 2. drag on the board to draw a hotspot (no tool needs picking first) */
    const p1 = await boardPoint(0.2, 0.7), p2 = await boardPoint(0.8, 0.8);
    await drag(p1, p2, 4);
    await waitFor("document.querySelectorAll('#pjProtoBoard .pj-proto-hotspot').length === 1");
    results.hotspot = await ev("(() => { const h=document.querySelector('#pjProtoBoard .pj-proto-hotspot'); return {left:h.style.left,top:h.style.top,width:h.style.width,height:h.style.height}; })()");
    check("dragging on the board draws a hotspot", results.hotspot.width !== "0%" && results.hotspot.height !== "0%" && parseFloat(results.hotspot.width) > 50);
    check("drawn hotspot is selected with handles and a link dot", await ev("!!document.querySelector('#pjProtoBoard .is-selected [data-proto-linkdot]') && document.querySelectorAll('#pjProtoBoard [data-proto-resize]').length === 4"));
    check("hotspot property panel opens", await ev("!document.getElementById('pjProtoPanel').hidden && document.getElementById('pjProtoPanelBody').textContent.indexOf('尚未连接') >= 0"));

    /* 3. drag the link dot onto the second page in the list */
    /* the link dot sits at the bottom-centre of the selected hotspot; list items are outside the zoom layer */
    const dot = await ev("(() => { const h=document.querySelector('#pjProtoBoard .is-selected'); return { nx:(parseFloat(h.style.left)+parseFloat(h.style.width)/2)/100, ny:(parseFloat(h.style.top)+parseFloat(h.style.height))/100 }; })()").then(p => boardPoint(p.nx, p.ny));
    const targetPage = await centerOf('[data-proto-page="design-b:0"]');
    await drag(dot, targetPage, 8);
    await waitFor("document.querySelector('#pjProtoBoard .pj-proto-hotspot.is-linked') && document.getElementById('pjProtoPanelBody').textContent.indexOf('目标页') >= 0");
    check("dragging the link dot to a page links the hotspot", true);
    check("linked page is marked in the list", await ev("document.querySelector('[data-proto-page=\"design-b:0\"]').classList.contains('is-linked')"));

    /* 4. switch to the target page and give it a "返回来源页面" hotspot (a back button on a detail page) */
    await ev("document.querySelector('[data-proto-page=\"design-b:0\"]').click(); true");
    await waitFor("document.getElementById('pjProtoName').textContent === '目标页' && document.querySelectorAll('#pjProtoBoard .pj-proto-hotspot').length === 0");
    check("clicking a page in the list switches the edited board", true);
    await drag(await boardPoint(0.05, 0.02), await boardPoint(0.5, 0.08), 3);
    await waitFor("document.querySelectorAll('#pjProtoBoard .pj-proto-hotspot').length === 1 && !!document.querySelector('[data-proto-linkdot]')");
    const dot2 = await ev("(() => { const h=document.querySelector('#pjProtoBoard .is-selected'); return { nx:(parseFloat(h.style.left)+parseFloat(h.style.width)/2)/100, ny:(parseFloat(h.style.top)+parseFloat(h.style.height))/100 }; })()").then(p => boardPoint(p.nx, p.ny));
    await drag(dot2, await centerOf("#pjProtoReturn"), 8);
    await waitFor("document.querySelector('#pjProtoBoard .pj-proto-return-flag') && document.getElementById('pjProtoReturn').classList.contains('is-on')");
    check("a hotspot can link to 返回来源页面", true);
    await ev("document.querySelector('[data-proto-page=\"design-a:0\"]').click(); true");
    await waitFor("document.getElementById('pjProtoName').textContent === '首页'");

    /* 5. home page + fixed area + undo/redo */
    await ev("document.getElementById('pjProtoHomeBtn').click(); true");
    check("top-bar home button sets the home page", await ev("!!document.querySelector('#pjProtoList .pj-proto-item.is-selected .pj-proto-item-home svg')"));
    await ev("(() => { const i=document.getElementById('pjProtoFixedTopInput'); i.value='88'; i.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    check("fixed top area accepts a value", await ev("document.getElementById('pjProtoFixedTop').style.height === '88px'"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true})); true");
    check("undo reverts the fixed area", await ev("document.getElementById('pjProtoFixedTopInput').value !== '88'"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,shiftKey:true,bubbles:true})); true");
    check("redo restores it", await ev("document.getElementById('pjProtoFixedTopInput').value === '88'"));

    /* 6. persistence on the server, including type/return/scroll */
    let serverCanvas = null;
    for (let i = 0; i < 60; i++) { const detail = await request("GET", "/api/projects/prototype-proj", token); serverCanvas = detail.json.project.canvas; if (serverCanvas.prototype.hotspots.length === 2 && serverCanvas.prototype.startBoardKey && serverCanvas.prototype.scroll && serverCanvas.prototype.scroll["design-a:0"]) break; await sleep(100); }
    results.server = serverCanvas.prototype;
    const linked = results.server.hotspots.filter(h => h.targetBoardKey === "design-b:0")[0];
    const back = results.server.hotspots.filter(h => h.targetBoardKey === "return")[0];
    check("hotspots, home page and fixed area persist on server", results.server.startBoardKey === "design-a:0" && !!linked && linked.type === "link" && !!back && back.type === "return" && results.server.scroll["design-a:0"].top === 88);

    /* 7. the editor survives a full reload straight from its URL */
    await send("Page.reload", { ignoreCache: true });
    await waitFor("!document.getElementById('pjProtoEditor').hidden && document.getElementById('pjProtoName').textContent === '首页' && document.querySelectorAll('#pjProtoBoard .pj-proto-hotspot').length === 1");
    check("editor reopens from its URL with the saved hotspots", await ev("!!document.querySelector('#pjProtoBoard .is-linked') && !!document.querySelector('#pjProtoList .pj-proto-item-home svg') && document.getElementById('pjProtoFixedTopInput').value === '88'"));

    const tapDemoHit = async () => ev("(() => { const hit=Array.from(document.querySelectorAll('#pjPrototypeDemoScreen [data-proto-hit]')).find(h=>{const p=h.closest('[data-proto-demo-page]'); return p && !p.classList.contains('is-leaving') && !h.closest('.is-leaving');}); if(!hit) return false; hit.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true; })()");
    /* 8. demo: the page link goes forward; the "return" hotspot on the target page comes back */
    await ev("document.getElementById('pjProtoPlayBtn').click(); true");
    await waitFor("!document.getElementById('pjPrototypeDemo').hidden && document.getElementById('pjPrototypeDemoCaption').textContent === '首页'");
    check("demo opens on the home page in a device frame", await ev("document.getElementById('pjPrototypeDevice').style.width !== '' && document.querySelector('[data-prototype-action=demo-back]').disabled"));
    await tapDemoHit();
    await waitFor("document.getElementById('pjPrototypeDemoCaption').textContent === '目标页'");
    check("tapping a linked hotspot navigates the demo", true);
    check("back button enables once there is history", await ev("!document.querySelector('[data-prototype-action=demo-back]').disabled"));
    /* the target page has one hotspot: the "return" one */
    await tapDemoHit();
    await waitFor("document.getElementById('pjPrototypeDemoCaption').textContent === '首页'");
    check("return-to-source hotspot pops back to the page you came from", true);
    /* and the toolbar back button from the home page: go forward again then back */
    await tapDemoHit();
    await waitFor("document.getElementById('pjPrototypeDemoCaption').textContent === '目标页'");
    await ev("document.querySelector('[data-prototype-action=demo-back]').click(); true");
    await waitFor("document.getElementById('pjPrototypeDemoCaption').textContent === '首页'");
    check("toolbar back button returns to the previous page", true);
    await ev("document.querySelector('[data-prototype-action=demo-close]').click(); true");
    await waitFor("document.getElementById('pjPrototypeDemo').hidden");
    check("demo closes back into the editor", true);

    /* 9. device picker — and the demo starts on the page the editor is showing */
    await ev("document.querySelector('[data-proto-page=\"design-b:0\"]').click(); true");
    await waitFor("document.getElementById('pjProtoName').textContent === '目标页'");
    await ev("document.getElementById('pjProtoPlayBtn').click(); true");
    await waitFor("!document.getElementById('pjPrototypeDemo').hidden");
    check("demo starts from the page you selected, without history", await ev("document.getElementById('pjPrototypeDemoCaption').textContent === '目标页' && document.querySelector('[data-prototype-action=demo-back]').disabled"));
    await ev("document.getElementById('pjPrototypeDemoDevice').click(); true");
    await ev("(() => { const item=document.querySelector('[data-proto-device=\"iphone\"][data-proto-device-name=\"iPhone X/XS\"]'); item.click(); return true; })()");
    /* the screen is the model's exact size inside its bezel; the system chrome lies over the page */
    check("device picker switches the demo frame", await ev("document.getElementById('pjPrototypeDemoDevice').textContent.trim() === 'iPhone X/XS' && document.querySelector('#pjPrototypeDemoScreen .pj-proto-screen').style.width === '375px' && document.querySelector('#pjPrototypeDemoScreen .pj-proto-screen').style.height === '812px' && parseInt(document.getElementById('pjPrototypeDevice').style.width) > 375"));
    check("notched iPhone draws notch, status bar and a thin home indicator", await ev("(() => { const q=(s)=>document.querySelector('#pjPrototypeDemoScreen '+s); const st=q('.pj-proto-status'); const bar=q('.pj-proto-home-bar'); return !!q('.pj-proto-notch') && st && st.style.height === '44px' && st.textContent.indexOf('9:41') >= 0 && bar && bar.offsetHeight <= 8 && q('.pj-proto-screen').style.getPropertyValue('--chrome-fg') === '#ffffff'; })()"));
    check("device picker closes and marks the chosen model", await ev("document.getElementById('pjProtoDeviceMenu').hidden && !!document.querySelector('#pjProtoDeviceMenu [data-proto-device-name=\"iPhone X/XS\"].is-active')"));
    /* 系统状态栏: a board that already draws one can drop the system bar */
    await ev("document.getElementById('pjPrototypeDemoDevice').click(); true");
    await ev("document.querySelector('#pjProtoDeviceMenu [data-proto-status-bar]').click(); true");
    check("the system status bar switch hides the chrome bar", await ev("!document.querySelector('#pjPrototypeDemoScreen .pj-proto-status') && !!document.querySelector('#pjProtoDeviceMenu [data-proto-status-bar].pj-proto-switch:not(.is-on)')"));
    let statusBarSaved = false;
    for (let i = 0; i < 50; i++) { const detail = await request("GET", "/api/projects/prototype-proj", token); if (detail.json.project.canvas.prototype.device.statusBar === false) { statusBarSaved = true; break; } await sleep(100); }
    check("the status bar switch persists on the server", statusBarSaved);
    await ev("document.querySelector('#pjProtoDeviceMenu [data-proto-status-bar]').click(); true");
    await ev("document.getElementById('pjProtoDeviceMenu').hidden = true; true");
    check("the switch restores the status bar", await ev("!!document.querySelector('#pjPrototypeDemoScreen .pj-proto-status')"));
    /* the Lanhu-style top bar: title, 从首页开始演示 · 上一页 | 设备型号 · 旋转, share */
    check("demo top bar is laid out like Lanhu's", await ev("(() => { const q=(s)=>document.querySelector('#pjPrototypeDemo '+s); return !!q('.pj-demo-title') && q('.pj-demo-title').textContent === '原型演示' && !!q('[data-prototype-action=demo-close].pj-demo-icon') && !!q('[data-prototype-action=demo-restart]') && !!q('[data-prototype-action=demo-back]') && !!q('#pjPrototypeDemoDevice[data-prototype-action=demo-device]') && !!q('#pjPrototypeDemoRotate[data-prototype-action=demo-rotate]') && !!q('.pj-demo-divider') && q('[data-prototype-action=demo-share]').textContent.trim() === '分享'; })()"));
    check("back button is disabled while on the home page", await ev("document.querySelector('[data-prototype-action=demo-back]').disabled"));
    /* 旋转: the device turns on its side, the screen's axes swap and the page re-fills the new
       width (the page itself is never turned, so its text stays upright) */
    const portrait = await ev("(() => { const s=document.querySelector('#pjPrototypeDemoScreen .pj-proto-screen'); return { w: parseInt(s.style.width), h: parseInt(s.style.height), orient: s.getAttribute('data-orient') }; })()");
    await ev("document.getElementById('pjPrototypeDemoRotate').click(); true");
    await sleep(500);
    const landscape = await ev("(() => { const s=document.querySelector('#pjPrototypeDemoScreen .pj-proto-screen'); const d=document.getElementById('pjPrototypeDevice'); return { w: parseInt(s.style.width), h: parseInt(s.style.height), orient: s.getAttribute('data-orient'), dw: parseInt(d.style.width), dh: parseInt(d.style.height), status: !!document.querySelector('#pjPrototypeDemoScreen .pj-proto-status'), pill: (document.querySelector('#pjPrototypeDemoScreen .pj-proto-pill') || {}).style || null, notch: !!document.querySelector('#pjPrototypeDemoScreen .pj-proto-notch'), on: document.getElementById('pjPrototypeDemoRotate').classList.contains('is-on') }; })()");
    check("rotate turns the device frame to landscape", landscape.orient === "landscape" && landscape.w === portrait.h && landscape.h === portrait.w && landscape.dw > landscape.dh && landscape.on);
    check("a notched iPhone shows no status bar on its side", landscape.status === false && (!!landscape.pill || !!landscape.notch));
    await ev("document.getElementById('pjPrototypeDemoRotate').click(); true");
    await sleep(400);
    check("rotate back returns to portrait", await ev("(() => { const s=document.querySelector('#pjPrototypeDemoScreen .pj-proto-screen'); return parseInt(s.style.height) > parseInt(s.style.width) && s.getAttribute('data-orient') === 'portrait' && !document.getElementById('pjPrototypeDemoRotate').classList.contains('is-on'); })()"));
    /* share: opens the same share dialog as the annotation page right over the running demo */
    await ev("document.querySelector('[data-prototype-action=demo-share]').click(); true");
    await waitFor("!document.getElementById('pjShareDialog').hidden");
    check("share opens the shared dialog on the prototype link", await ev("(() => { const a=document.querySelector('#pjShareMode [data-share-mode].is-active'); return !!a && a.getAttribute('data-share-mode') === 'prototype' && document.querySelector('#pjShareMode [data-share-mode=project]'); })()"));
    check("the share dialog sits over the still-running demo", await ev("!document.getElementById('pjPrototypeDemo').hidden"));
    /* the box first holds the address of the browser, then the link the server gave;
       the switch has to follow the latter, so that one is waited for */
    await waitFor("document.getElementById('pjShareLink').value.indexOf('/prototype') >= 0");
    await ev("document.querySelector('#pjShareMode [data-share-mode=project]').click(); true");
    check("share dialog switches back to the project link", await ev("document.querySelector('#pjShareMode [data-share-mode].is-active').getAttribute('data-share-mode') === 'project' && document.getElementById('pjShareLink').value.indexOf('/prototype') < 0"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await waitFor("document.getElementById('pjShareDialog').hidden");
    check("Escape closes the share dialog and the demo keeps running", await ev("!document.getElementById('pjPrototypeDemo').hidden"));
    /* Escape belonged to the dialog only: the editor underneath must stay open */
    check("closing the share dialog leaves the editor open", await ev("!document.getElementById('pjProtoEditor').hidden && document.getElementById('pjProtoName').textContent === '目标页'"));
    await ev("document.querySelector('[data-prototype-action=demo-close]').click(); true");

    /* 10. public share demo runs the same data */
    const share = await request("POST", "/api/projects/prototype-proj/share", token, {});
    const publicShare = await request("GET", "/api/share/" + share.json.token, "");
    results.share = { webPath: share.json.webPath, prototype: publicShare.json.project.canvas.prototype };
    check("public share exposes prototype metadata", results.share.webPath === "/#/share/" + share.json.token && results.share.prototype.hotspots.length === 2 && results.share.prototype.device.type === "iphone");
    const createdTarget = await send("Target.createTarget", { url: base + "/#/share/" + share.json.token + "/prototype" });
    let publicPage;
    for (let i = 0; i < 60 && !publicPage; i++) { try { publicPage = (await getJson("/json/list")).find(item => item.id === createdTarget.result.targetId); } catch (e) {} if (!publicPage) await sleep(100); }
    const pws = new WebSocket(publicPage.webSocketDebuggerUrl); let pid = 0; const ppending = new Map();
    pws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && ppending.has(m.id)) { ppending.get(m.id)(m); ppending.delete(m.id); } };
    await new Promise(resolve => { pws.onopen = resolve; });
    const psend = (method, params) => new Promise(resolve => { const n = ++pid; ppending.set(n, resolve); pws.send(JSON.stringify({ id: n, method, params })); });
    const pev = async expression => { const r = await psend("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const pwait = async expression => { for (let i = 0; i < 100; i++) { try { if (await pev(expression)) return; } catch (e) {} await sleep(100); } throw new Error("public prototype timeout: " + expression); };
    await pwait("!document.getElementById('shpPrototype').hidden && document.getElementById('shpProtoCaption').textContent === '首页'");
    check("public demo has the same top bar", await pev("(() => { const q=(s)=>document.querySelector('#shpPrototype '+s); return !!q('.pj-demo-title') && q('.pj-demo-title').textContent === '原型演示' && !!q('#shpProtoRestart') && !!q('#shpProtoBack') && !!q('#shpProtoRotate') && !!q('#shpProtoDeviceLabel') && q('#shpProtoShare').textContent.trim() === '复制链接'; })()"));
    check("public demo shows the author's device model with the system chrome", await pev("(() => { const q=(s)=>document.querySelector('#shpProtoScreen '+s); return document.getElementById('shpProtoDeviceLabel').textContent === 'iPhone X/XS' && q('.pj-proto-screen') && q('.pj-proto-screen').style.width === '375px' && !!q('.pj-proto-notch') && !!q('.pj-proto-status') && !!q('.pj-proto-home-bar'); })()"));
    const pubPortrait = await pev("(() => { const s=document.querySelector('#shpProtoScreen .pj-proto-screen'); return { w: parseInt(s.style.width), h: parseInt(s.style.height) }; })()");
    await pev("document.getElementById('shpProtoRotate').click(); true");
    await sleep(700);
    const pubLandscape = await pev("(() => { const s=document.querySelector('#shpProtoScreen .pj-proto-screen'); return { w: parseInt(s.style.width), h: parseInt(s.style.height), orient: s.getAttribute('data-orient') }; })()");
    check("public demo rotates to landscape", pubPortrait.h > pubPortrait.w && pubLandscape.w === pubPortrait.h && pubLandscape.h === pubPortrait.w && pubLandscape.orient === "landscape");
    await pev("document.querySelector('#shpProtoScreen [data-shp-hit]').dispatchEvent(new MouseEvent('click',{bubbles:true})); true");
    await pwait("document.getElementById('shpProtoCaption').textContent === '目标页'");
    check("public prototype link runs read-only demo", true);
    await pev("document.getElementById('shpProtoBack').click(); true");
    await pwait("document.getElementById('shpProtoCaption').textContent === '首页'");
    check("public demo goes back", true);
    /* 复制页面 link opens the public demo straight on that page */
    const pageLink = base + "/#/share/" + share.json.token + "/prototype?page=" + encodeURIComponent("design-b:0");
    const pageTarget = await send("Target.createTarget", { url: pageLink });
    let pageTab;
    for (let i = 0; i < 60 && !pageTab; i++) { try { pageTab = (await getJson("/json/list")).find(item => item.id === pageTarget.result.targetId); } catch (e) {} if (!pageTab) await sleep(100); }
    const tws = new WebSocket(pageTab.webSocketDebuggerUrl); let tid = 0; const tpending = new Map();
    tws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && tpending.has(m.id)) { tpending.get(m.id)(m); tpending.delete(m.id); } };
    await new Promise(resolve => { tws.onopen = resolve; });
    const tsend = (method, params) => new Promise(resolve => { const k = ++tid; tpending.set(k, resolve); tws.send(JSON.stringify({ id: k, method, params })); });
    const tev = async expression => { const r = await tsend("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    for (let i = 0; i < 100; i++) { try { if (await tev("document.getElementById('shpProtoCaption') && document.getElementById('shpProtoCaption').textContent === '目标页'")) break; } catch (e) {} await sleep(100); }
    check("a prototype link with ?page= opens the demo on that page", await tev("document.getElementById('shpProtoCaption').textContent === '目标页'"));
    tws.close(); await send("Target.closeTarget", { targetId: pageTarget.result.targetId });
    pws.close(); await send("Target.closeTarget", { targetId: createdTarget.result.targetId });

    /* 11. move, resize, delete */
    const beforeMove = await ev("document.querySelector('#pjProtoBoard .pj-proto-hotspot').style.left");
    const moveFrom = await ev("(() => { const h=document.querySelector('#pjProtoBoard .pj-proto-hotspot'); return { nx:(parseFloat(h.style.left)+parseFloat(h.style.width)/2)/100, ny:(parseFloat(h.style.top)+parseFloat(h.style.height)/2)/100 }; })()").then(p => boardPoint(p.nx, p.ny));
    await drag(moveFrom, { x: moveFrom.x + 24, y: moveFrom.y + 18 }, 3);
    await sleep(200);
    results.moved = await ev("document.querySelector('#pjProtoBoard .pj-proto-hotspot').style.left");
    check("hotspot can be moved", results.moved !== beforeMove);
    const beforeResize = await ev("document.querySelector('#pjProtoBoard .pj-proto-hotspot').style.width");
    const resizeFrom = await ev("(() => { const h=document.querySelector('#pjProtoBoard .pj-proto-hotspot'); return { nx:(parseFloat(h.style.left)+parseFloat(h.style.width))/100, ny:(parseFloat(h.style.top)+parseFloat(h.style.height))/100 }; })()").then(p => boardPoint(p.nx, p.ny));
    await drag(resizeFrom, { x: resizeFrom.x + 22, y: resizeFrom.y + 16 }, 3);
    await sleep(200);
    results.resized = await ev("document.querySelector('#pjProtoBoard .pj-proto-hotspot').style.width");
    check("hotspot can be resized", results.resized !== beforeResize);
    await ev("document.querySelector('[data-proto-action=delete-hotspot]').click(); true");
    await waitFor("document.querySelectorAll('#pjProtoBoard .pj-proto-hotspot').length === 0 && document.getElementById('pjProtoPanel').hidden");
    check("hotspot can be deleted", true);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "prototype-mode.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
