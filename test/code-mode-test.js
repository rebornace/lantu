/* Whole-page code mode: tab, live preview, targets, options, pick and package. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const zlib = require("zlib");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-code-mode-"));
const port = 14020 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "code.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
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
function zipNames(file) {
  const data = fs.readFileSync(file);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) return [];
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) break;
    const nameLength = data.readUInt16LE(offset + 28);
    names.push(data.slice(offset + 46, offset + 46 + nameLength).toString("utf8"));
    offset += 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
  }
  return names;
}
/* every file of a stored zip by name */
function zipEntries(file) {
  const data = fs.readFileSync(file);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) return {};
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) break;
    const nameLength = data.readUInt16LE(offset + 28), extraLength = data.readUInt16LE(offset + 30), commentLength = data.readUInt16LE(offset + 32);
    const name = data.slice(offset + 46, offset + 46 + nameLength).toString("utf8");
    const size = data.readUInt32LE(offset + 20);
    const local = data.readUInt32LE(offset + 42);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    out[name] = data.slice(start, start + size);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}
/* a PNG of one solid colour, as a design tool leaves it for a plain box */
function solidPng(width, height, rgb) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) raw.set([rgb[0], rgb[1], rgb[2], 255], y * (width * 4 + 1) + 1 + x * 4);
  }
  const table = new Int32Array(256).map((_value, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = buf => { let c = -1; for (const byte of buf) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "ascii"), body])));
    return Buffer.concat([len, Buffer.from(type, "ascii"), body, sum]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
/* Pictures at addresses that resolve nowhere: the page asks its own proxy for them, never the network. */
const REMOTE = "https://lanhu-code-test.invalid.aliyuncs.com/";
const CARD = REMOTE + "SketchPngRemoteCard";
const PHOTO = REMOTE + "SketchPngCardPhoto";
const MISSING = REMOTE + "SketchPngMissingPhoto";
let browser = null;
(async () => {
  const checks = [], results = {}, errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "code-proj", name: "代码项目", teamId, canvas: { groups: [{ id: "grp-root", name: "代码分组", parentId: "" }], designGroups: { "code-design": "grp-root", "image-design": "grp-root" }, elements: [] } });
    await request("PUT", "/api/projects/code-proj/designs/code-design", token, { id: "code-design", name: "代码设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, background: "#F5F7FA", layers: [
      { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1, text: { content: "首页标题", size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } } },
      { name: "按钮", kind: "shape", x: 24, y: 120, w: 160, h: 44, depth: 1, radius: 8, fill: { hex: "#2878FF", alpha: 1 } },
      { name: "图标", kind: "image", x: 200, y: 120, w: 24, h: 24, depth: 1, src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" },
      /* a box whose picture lies at a remote address: CSS can draw it once the picture has been read */
      { name: "卡片底", kind: "shape", x: 24, y: 280, w: 160, h: 60, depth: 1, radius: 0, fill: { hex: "#FFAA00", alpha: 1 }, fit: "fill", src: CARD },
      { name: "Card Photo", kind: "image", x: 24, y: 360, w: 80, h: 80, depth: 1, fit: "cover", src: PHOTO },
      { name: "Missing Photo", kind: "image", x: 120, y: 360, w: 80, h: 80, depth: 1, fit: "cover", src: MISSING },
      { name: "按钮组", kind: "group", x: 24, y: 480, w: 160, h: 44, depth: 1 },
      { name: "按钮底", kind: "shape", x: 24, y: 480, w: 160, h: 44, depth: 2, parent: 6, radius: 8, fill: { hex: "#2878FF", alpha: 1 } },
      { name: "按钮字", kind: "text", x: 40, y: 492, w: 60, h: 20, depth: 2, parent: 6, text: { content: "提交", size: 14, weight: "500", family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } }
    ] }, { name: "第二页", width: 375, height: 400, background: "#FFFFFF", layers: [
      { name: "第二页标题", kind: "text", x: 24, y: 40, w: 220, h: 30, depth: 1, text: { content: "第二页内容", size: 18, weight: "600", family: "PingFang SC", lineHeight: 26, color: { hex: "#1F2126", alpha: 1 } } }
    ] }] });
    await request("PUT", "/api/projects/code-proj/designs/image-design", token, { id: "image-design", name: "纯图片设计稿", format: "image", parserVersion: 6, artboards: [{ name: "图片", width: 375, height: 812, layers: [] }] });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) {} await sleep(120); } throw new Error("timed out: " + expression); };
    const openBoard = async designId => {
      await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=code-proj'; true");
      await waitFor("!document.getElementById('projectPage').hidden && document.getElementById('pjName') && document.getElementById('pjName').textContent === '代码项目' && document.getElementById('pjLoading') && document.getElementById('pjLoading').hidden");
      await ev("(() => { const row=Array.from(document.querySelectorAll('.pj-group-row')).find(n=>n.textContent.indexOf('代码分组')>-1); if(row) row.click(); return true; })()");
      await sleep(300);
      await ev("(() => { const d=document.querySelectorAll('.pj-artboard'); const target=Array.from(d).find(a=>a.textContent.indexOf(" + JSON.stringify(designId === "code-design" ? "首页" : "图片") + ")>-1); (target||d[0]).dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); return true; })()");
      await waitFor("!document.getElementById('pjSpec').hidden && !!document.querySelector('.pj-screen')");
    };
    await send("Page.enable"); await send("Runtime.enable"); await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: path.join(temp, "downloads") });
    await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await openBoard("code-design");

    /* The page reads a remote picture through its own proxy. The answers are
       made here and held back until the test has seen the code made without them. */
    await ev("(() => { const real = window.fetch.bind(window); window.__pictureCalls = []; window.__pictureGate = new Promise(resolve => { window.__pictureRelease = resolve; }); const prefix = '/api/lanhu/image?url='; window.fetch = function (url, options) { url = String(url); const at = url.indexOf(prefix); if (at < 0) return real(url, options); const target = decodeURIComponent(url.slice(at + prefix.length).replace(/&process=.*/, '')); window.__pictureCalls.push(target); const answer = () => { if (target.indexOf('Missing') > -1) return new Response('denied', { status: 403 }); const binary = atob(" + JSON.stringify(solidPng(32, 12, [255, 170, 0])) + "); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i); return new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } }); }; return window.__pictureGate.then(answer); }; return true; })()");

    /* The workbench has one editor with file tabs: these switch the file on show and read it. */
    const tab = id => ev("(() => { const el=document.querySelector('[data-code-tab=" + JSON.stringify(id) + "]'); if(!el) return false; el.click(); return true; })()");
    const body = () => ev("document.getElementById('pjCodeBody').textContent");
    const activeTab = () => ev("(() => { const el=document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name'); return el ? el.textContent : ''; })()");
    const tabLabels = () => ev("Array.from(document.querySelectorAll('.pj-code-tab-name')).map(n=>n.textContent)");
    const click = sel => ev("(() => { const el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return false; el.click(); return true; })()");
    const clickLayer = name => ev("(() => { const all=Array.from(document.querySelectorAll('.pj-screen [data-spec-name]')); const layer=all.find(n=>n.getAttribute('data-spec-name')===" + JSON.stringify(name) + ") || all.find(n=>n.textContent.trim()===" + JSON.stringify(name) + "); if(layer) layer.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); return Boolean(layer); })()");
    const pane = sel => ev("(() => { const r=document.querySelector(" + JSON.stringify(sel) + ").getBoundingClientRect(); return {x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)}; })()");
    const choose = async sel => { await click("#pjCodeOptBtn"); await sleep(80); await click(sel); };
    /* the language is one chip in both modes: its menu holds the eight languages of a page */
    const pick = async id => { await click("#pjCodeLangBtn"); await sleep(120); await click('#pjCodeLangPop [data-code-lang="' + id + '"]'); await sleep(200); };

    await ev("document.querySelector('[data-sp-tab=code]').click(); true");
    await waitFor("document.getElementById('projectPage').classList.contains('pj-code-view') && !document.getElementById('pjCodeStage').hidden");
    check("code tab enters the code workbench", true);
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('首页标题') > -1");

    results.panes = { ref: await pane(".pj-code-ref"), main: await pane(".pj-code-main"), side: await pane("#pjCodeSide") };
    check("the design, the code and the overview sit side by side", results.panes.ref.w === 300 && results.panes.main.x === 300 && results.panes.side.x + results.panes.side.w === (await ev("window.innerWidth")) && results.panes.side.w === 280);
    results.tabs = await tabLabels();
    check("the files are tabs of one editor", JSON.stringify(results.tabs) === JSON.stringify(["index.html", "index.css", "tokens.css", "组件映射"]) && await activeTab() === "index.html");
    results.head = await ev("({ chip: document.getElementById('pjCodeOptText').textContent, board: document.getElementById('pjCodeBoardName').textContent, pos: document.getElementById('pjCodeBoardPos').textContent, lang: document.getElementById('pjCodeLangText').textContent, chipShown: !document.getElementById('pjCodeLangBtn').hidden, noRow: !document.getElementById('pjCodeLangSeg') })");
    check("the header names the board, the target and the options", results.head.board === "首页" && results.head.chip === "px · 自动布局" && results.head.lang === "HTML" && results.head.chipShown && results.head.noRow && results.head.pos === "1 / 3");
    /* the name and the count keep one baseline and sit on the line of the icons beside them */
    results.boardAlign = await ev(`(() => {
      const centre = (el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return b.top + b.height / 2; };
      const icon = document.querySelector('#pjCodeTreeBtn svg').getBoundingClientRect();
      return { name: +(centre(document.getElementById('pjCodeBoardName')) - (icon.top + icon.height / 2)).toFixed(1), pos: +(centre(document.getElementById('pjCodeBoardPos')) - (icon.top + icon.height / 2)).toFixed(1) };
    })()`);
    check("the board name and its count sit on the line of the icons", Math.abs(results.boardAlign.name) <= 1.5 && Math.abs(results.boardAlign.pos) <= 1.5);

    /* The page reads a remote picture through its own proxy. */
    await tab("style");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf(" + JSON.stringify(CARD) + ") > -1");
    check("a remote picture that was not read yet is shown as a picture", true);
    results.stats = await ev("document.getElementById('pjCodeSide').textContent");
    check("the overview says what the layout found", results.stats.indexOf("元素") > -1 && results.stats.indexOf("绝对定位") > -1);
    await ev("window.__pictureRelease(); true");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf(" + JSON.stringify(CARD) + ") === -1");
    results.readCard = await body();
    check("a remote box read through the proxy is drawn with css", /var\(--color-ffaa00\)|#FFAA00/i.test(results.readCard));
    results.pictureCalls = await ev("window.__pictureCalls.slice()");
    check("each remote shape picture is asked for once", results.pictureCalls.filter(call => call === CARD).length === 1 && results.pictureCalls.indexOf(PHOTO) < 0);
    await sleep(900);
    results.rasterCache = await ev("localStorage.getItem('yt_code_rasters')");
    check("what a remote picture shows is remembered", Boolean(results.rasterCache) && results.rasterCache.indexOf(JSON.stringify(CARD).slice(1, -1) + "\":{\"kind\":\"rounded\",\"colour\":{\"hex\":\"#FFAA00\"") > -1);

    /* unit and layout live behind one chip */
    await click("#pjCodeOptBtn"); await sleep(80);
    results.optOpen = await ev("({ shown: !document.getElementById('pjCodeOptPop').hidden, expanded: document.getElementById('pjCodeOptBtn').getAttribute('aria-expanded'), units: Array.from(document.querySelectorAll('#pjCodeUnitSeg button')).map(n=>n.textContent), layouts: Array.from(document.querySelectorAll('#pjCodeLayoutSeg button')).map(n=>n.textContent) })");
    check("the options chip opens unit and layout", results.optOpen.shown && results.optOpen.expanded === "true" && results.optOpen.units.join() === "px,rem,vw,rpx" && results.optOpen.layouts.join() === "自动布局,绝对定位");
    await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true"); await sleep(80);
    check("Escape closes the options", await ev("document.getElementById('pjCodeOptPop').hidden"));

    await choose('[data-code-layout="absolute"]');
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('left: 24px') > -1");
    check("absolute layout places each layer by its position", true);
    results.chipAbsolute = await ev("document.getElementById('pjCodeOptText').textContent");
    check("the chip names the layout in force and closes after a choice", results.chipAbsolute === "px · 绝对定位" && await ev("document.getElementById('pjCodeOptPop').hidden"));
    await choose('[data-code-layout="auto"]');
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('left: 24px') === -1");
    check("automatic layout is chosen again", true);

    /* the board navigator walks the page list in its order */
    await click("#pjCodeNext");
    await waitFor("document.getElementById('pjCodeBoardName').textContent === '第二页'");
    await tab("markup");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('第二页内容') > -1");
    results.switched = await body();
    check("the next button opens the next board with code of its own", results.switched.indexOf("首页标题") === -1);
    results.nav = await ev("({ prev: document.getElementById('pjCodePrev').disabled, next: document.getElementById('pjCodeNext').disabled, pos: document.getElementById('pjCodeBoardPos').textContent })");
    check("the navigator knows both ends of the list", results.nav.prev === false && results.nav.next === false && results.nav.pos.indexOf("2") === 0);
    await click("#pjCodePrev");
    await waitFor("document.getElementById('pjCodeBoardName').textContent === '首页'");

    /* the page list is an overlay of the workbench */
    await click("#pjCodeTreeBtn"); await sleep(150);
    results.tree = await ev("({ open: document.getElementById('projectPage').classList.contains('pj-code-tree'), shown: getComputedStyle(document.getElementById('pjTree')).display !== 'none', boards: Array.from(document.querySelectorAll('#pjTreeScroll .pj-board-item')).map(n=>n.textContent.trim()) })");
    check("the page list opens over the workbench and lists every board", results.tree.open && results.tree.shown && results.tree.boards.some(name => name.indexOf("第二页") > -1));
    await ev("(() => { const row=Array.from(document.querySelectorAll('#pjTreeScroll .pj-board-item')).find(n=>n.textContent.indexOf('第二页')>-1); row.click(); return true; })()");
    await waitFor("document.getElementById('pjCodeBoardName').textContent === '第二页'");
    check("choosing a board in the list opens it and closes the list", !(await ev("document.getElementById('projectPage').classList.contains('pj-code-tree')")));
    await click("#pjCodePrev");
    await waitFor("document.getElementById('pjCodeBoardName').textContent === '首页'");
    await tab("markup");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('首页标题') > -1");
    results.defaultTarget = await ev("document.getElementById('pjCodeLangText').textContent");
    check("html is the default target", results.defaultTarget === "HTML");
    await tab("style");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('.board') > -1");
    check("the editor names the file on show", (await activeTab()) === "index.css");
    await tab("markup");

    await pick("vue");
    results.vue = { title: await activeTab(), body: await body() };
    check("vue target is a single file component", results.vue.title.endsWith(".vue") && results.vue.body.indexOf("<template>") > -1 && results.vue.body.indexOf("<style scoped>") > -1);
    await pick("react");
    results.react = { title: await activeTab(), body: await body() };
    check("react target imports its css", results.react.title.endsWith(".jsx") && results.react.body.indexOf('import "./') > -1 && results.react.body.indexOf("export default function") > -1);
    await pick("html");

    await choose('[data-code-unit="rem"]');
    await tab("style");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('rem') > -1");
    check("unit option changes the code", true);
    await choose('[data-code-unit="px"]');
    await sleep(150);
    await tab("markup"); await sleep(100);

    /* the design and the code answer each other */
    results.picked = await ev("(() => { const layer=Array.from(document.querySelectorAll('.pj-screen [data-spec-name]')).find(n=>n.textContent.trim()==='首页标题'); if(layer) layer.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); return layer ? layer.getAttribute('data-spec-name') : ''; })()");
    await waitFor("document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length > 0");
    results.hit = await ev("({ count: document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length, text: document.querySelector('#pjCodeBody .pj-code-line.is-hit').textContent.trim().slice(0,80), badge: (document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-count')||{}).textContent, bar: document.getElementById('pjCodeSel').textContent })");
    check("clicking a design layer highlights its code", results.hit.count > 0 && results.hit.text.length > 0);
    check("the tab counts the layer's lines", results.hit.badge === String(results.hit.count));
    check("the status bar names the selected layer", results.picked.length > 0 && results.hit.bar.indexOf(results.picked) > -1);
    await tab("style");
    await waitFor("document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length > 0");
    results.hitRule = await ev("document.querySelector('#pjCodeBody .pj-code-line.is-hit').textContent");
    results.hitScroll = await ev("(() => { const pre=document.getElementById('pjCodeBody'), line=pre.querySelector('.pj-code-line.is-hit'); const a=pre.getBoundingClientRect(), b=line.getBoundingClientRect(); return b.top >= a.top && b.bottom <= a.bottom; })()");
    check("the layer's rule is found in the stylesheet", results.hitRule.indexOf("{") > -1 && results.hitScroll);

    /* code made again for another target has the layer on other lines: it is brought into view.
       A short window leaves the editor a dozen lines, not enough to hold the file. */
    await clickLayer("按钮字"); await sleep(300);
    await tab("markup"); await sleep(100);
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 420, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    await ev("document.getElementById('pjCodeBody').scrollTop = 0; true");
    await pick("react"); await sleep(100);
    results.hitAgain = await ev("(() => { const pre=document.getElementById('pjCodeBody'), line=pre.querySelector('.pj-code-line.is-hit'); if(!line) return null; const a=pre.getBoundingClientRect(), b=line.getBoundingClientRect(); return { inView: b.top >= a.top && b.bottom <= a.bottom, scrollTop: pre.scrollTop, tab: document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name').textContent, scrollable: pre.scrollHeight > pre.clientHeight }; })()");
    check("code made again keeps the picked layer in view", Boolean(results.hitAgain) && results.hitAgain.scrollable && results.hitAgain.inView && results.hitAgain.scrollTop > 0 && results.hitAgain.tab.endsWith(".jsx"));
    await pick("html");
    await send("Emulation.clearDeviceMetricsOverride"); await sleep(700);
    /* the board is drawn again when the window is resized: the layer picked on it stays picked */
    await send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(900);
    check("a resized window keeps the layer picked", await ev("document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length > 0 && !document.getElementById('pjCodeSel').hidden && Array.from(document.querySelectorAll('.pj-spec-selected')).some(function (b) { return !b.hidden; })"));
    /* a window made smaller pushes the line out of sight: it comes back, because the reader had it on show */
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 430, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    results.hitSmall = await ev("(() => { const pre=document.getElementById('pjCodeBody'), line=pre.querySelector('.pj-code-line.is-hit'); if(!line) return null; const a=pre.getBoundingClientRect(), b=line.getBoundingClientRect(); return { inView: b.top >= a.top && b.bottom <= a.bottom, scrollable: pre.scrollHeight > pre.clientHeight, editorH: Math.round(a.height) }; })()");
    check("a smaller window keeps the picked layer's line on show", Boolean(results.hitSmall) && results.hitSmall.scrollable && results.hitSmall.editorH < 400 && results.hitSmall.inView);
    /* a reader who went to the top of the file on purpose keeps that place */
    await ev("document.getElementById('pjCodeBody').scrollTop = 0; true"); await sleep(300);
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 480, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    check("a place gone to on purpose is kept through a resize", await ev("document.getElementById('pjCodeBody').scrollTop") === 0 && await ev("document.getElementById('pjCodeSel').textContent.indexOf('按钮字') > -1"));
    await send("Emulation.clearDeviceMetricsOverride"); await sleep(700);
    await ev("(async () => { const line=Array.from(document.querySelectorAll('#pjCodeBody .pj-code-line[data-layer]'))[0]; line.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); await new Promise(r=>setTimeout(r,150)); return true; })()");
    check("hovering a code line boxes its layer on the design", (await ev("document.querySelectorAll('.pj-screen .is-code-target').length")) === 1);
    await ev("document.getElementById('pjCodeBody').dispatchEvent(new MouseEvent('mouseleave')); true"); await sleep(80);
    check("the box leaves with the pointer", (await ev("document.querySelectorAll('.pj-screen .is-code-target').length")) === 0);
    await click("[data-code-unselect]");
    await sleep(120);
    check("the selection can be put away", (await ev("document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length")) === 0 && await ev("document.getElementById('pjCodeSel').hidden"));

    await clickLayer("首页标题");
    await click('[data-code-mode="layer"]'); await sleep(200);
    await waitFor("document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name').textContent.slice(-4) === '.css' && document.getElementById('pjCodeBody').textContent.indexOf('color') > -1");
    results.layerCss = { title: await activeTab(), body: await body() };
    check("layer mode shows the selected layer's CSS", results.layerCss.title.indexOf(results.picked) > -1 && results.layerCss.body.indexOf("font-size") > -1 && results.layerCss.body.indexOf("color") > -1);
    results.layerSide = await ev("({ headings: Array.from(document.querySelectorAll('#pjCodeSide h2')).map(n=>n.textContent), text: document.getElementById('pjCodeSide').textContent, download: document.getElementById('pjCodeDownloadText').textContent, chip: document.getElementById('pjCodeLangBtn').hidden ? '' : document.getElementById('pjCodeLangBtn').textContent, style: getComputedStyle(document.getElementById('pjCodeStyleSeg')).display })");
    check("the overview describes the selected layer", results.layerSide.headings.join() === "选中图层,组件映射" && results.layerSide.text.indexOf(results.picked) > -1 && results.layerSide.text.indexOf("文本") > -1);
    check("layer mode names its language on a chip and has its own download", results.layerSide.chip === "语言CSS" && results.layerSide.style === "none" && results.layerSide.download === "下载片段");
    results.layerFoot = await ev("({ tabs: Array.from(document.querySelectorAll('.pj-code-tab-name')).map(n=>n.textContent), foot: document.getElementById('pjCodeRefHint').textContent })");
    check("a layer without children has no mapping tab, and the design column names the layer", results.layerFoot.tabs.join() === results.picked + ".css" && results.layerFoot.foot.indexOf(results.picked) > -1 && results.layerFoot.foot.indexOf("取消选中") > -1);

    /* ten languages do not fit a row of segments: the chip opens a menu of two groups */
    await click("#pjCodeLangBtn"); await sleep(150);
    results.langMenu = await ev("({ items: Array.from(document.querySelectorAll('#pjCodeLangPop [data-code-lang]')).map(n=>n.textContent), groups: Array.from(document.querySelectorAll('#pjCodeLangPop .pj-code-menu-title')).map(n=>n.textContent), checked: (document.querySelector('#pjCodeLangPop [aria-checked=\"true\"]')||{}).textContent, open: !document.getElementById('pjCodeLangPop').hidden, expanded: document.getElementById('pjCodeLangBtn').getAttribute('aria-expanded'), role: document.getElementById('pjCodeLangPop').getAttribute('role'), focus: document.activeElement.getAttribute('data-code-lang'), box: (()=>{ const m=document.getElementById('pjCodeLangPop').getBoundingClientRect(), c=document.getElementById('pjCodeLangBtn').getBoundingClientRect(); return [Math.round(m.left), Math.round(m.top), Math.round(m.width), Math.round(c.top + c.height)]; })() })");
    check("the language menu lists the ten languages in two groups", results.langMenu.open && results.langMenu.expanded === "true" && results.langMenu.role === "menu" && results.langMenu.items.join() === "CSS,Tailwind,HTML,Vue,React,Objective-C,Swift,Android XML,Jetpack Compose,Flutter" && results.langMenu.groups.join() === "网页,移动端" && results.langMenu.checked === "CSS");
    check("the menu opens under its chip, inside the window, on the language in use", results.langMenu.focus === "css" && results.langMenu.box[1] > results.langMenu.box[3] && results.langMenu.box[0] >= 12 && results.langMenu.box[0] + results.langMenu.box[2] <= (await ev("window.innerWidth")) - 12);
    results.langKeys = await ev("(async () => { const press=async key=>{ document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})); await new Promise(r=>setTimeout(r,40)); return document.activeElement.getAttribute('data-code-lang'); }; const out={}; out.down=await press('ArrowDown'); out.down2=await press('ArrowDown'); out.up=await press('ArrowUp'); out.end=await press('End'); out.home=await press('Home'); return out; })()");
    check("the arrow keys walk the language menu", results.langKeys.down === "tailwind" && results.langKeys.down2 === "html" && results.langKeys.up === "tailwind" && results.langKeys.end === "flutter" && results.langKeys.home === "css");
    await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); true"); await sleep(150);
    check("Escape closes the menu, hands the focus back and stays in the code view", await ev("document.getElementById('pjCodeLangPop').hidden && document.activeElement.id === 'pjCodeLangBtn' && document.getElementById('projectPage').classList.contains('pj-code-view') && !document.getElementById('pjSpec').hidden"));
    await click("#pjCodeLangBtn"); await sleep(120);
    await click("#pjCodeBody"); await sleep(150);
    check("a click elsewhere puts the menu away", await ev("document.getElementById('pjCodeLangPop').hidden && document.getElementById('pjCodeLangBtn').getAttribute('aria-expanded') === 'false'"));

    /* the mobile languages are written for the picked layer, each in a file of its own */
    results.native = {};
    for (const [lang, label, ext, mark] of [["objc", "Objective-C", ".m", "[[UILabel alloc] init];"], ["swift", "Swift", ".swift", "let label = UILabel()"], ["android", "Android XML", ".xml", "<TextView"], ["compose", "Jetpack Compose", ".kt", "fontSize = 22.sp"], ["flutter", "Flutter", ".dart", "fontSize: 22,"]]) {
      await click("#pjCodeLangBtn"); await sleep(120);
      await click('#pjCodeLangPop [data-code-lang="' + lang + '"]'); await sleep(250);
      results.native[lang] = await ev("({ title: document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name').textContent, body: document.getElementById('pjCodeBody').textContent, chip: document.getElementById('pjCodeLangBtn').textContent, menuHidden: document.getElementById('pjCodeLangPop').hidden, unit: Array.from(document.querySelectorAll('#pjCodeUnitSeg button')).map(function (b) { return b.disabled; }), download: document.getElementById('pjCodeDownload').disabled, saved: JSON.parse(localStorage.getItem('yt_code_prefs') || '{}').layerLang, chipOff: document.getElementById('pjCodeOptBtn').classList.contains('is-off') })");
      check("layer mode writes " + label, results.native[lang].title === results.picked + ext && results.native[lang].body.indexOf(mark) > -1 && results.native[lang].body.indexOf("首页标题") > -1 && results.native[lang].chip === "语言" + label && results.native[lang].menuHidden && results.native[lang].unit.every(Boolean) && results.native[lang].chipOff && !results.native[lang].download && results.native[lang].saved === lang);
    }
    await click("#pjCodeDownload"); await sleep(700);
    check("the snippet downloads under its own name", fs.existsSync(path.join(temp, "downloads", "标题.dart")) && fs.readFileSync(path.join(temp, "downloads", "标题.dart"), "utf8").indexOf("TextStyle(") > -1);

    /* a mobile snippet goes by the design's own numbers: the unit and the layout do not reach it */
    await click("#pjCodeOptBtn"); await sleep(150);
    results.nativeOpt = await ev("({ note: document.getElementById('pjCodeOptNote').textContent, unit: document.querySelector('#pjCodeUnitSeg [aria-pressed=\"true\"]').getAttribute('data-code-unit'), shown: !document.getElementById('pjCodeOptPop').hidden })");
    await click('[data-code-unit="rem"]'); await sleep(150);
    check("a mobile snippet takes neither the unit nor the layout", results.nativeOpt.shown && results.nativeOpt.note.indexOf("不随单位和布局变化") > -1 && results.nativeOpt.unit === "px" && (await ev("JSON.parse(localStorage.getItem('yt_code_prefs') || '{}').unit")) === "px");
    await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); true"); await sleep(150);

    await click("#pjCodeLangBtn"); await sleep(120);
    await click('#pjCodeLangPop [data-code-lang="css"]'); await sleep(250);
    check("CSS is chosen again and the unit is back within reach", (await activeTab()) === results.picked + ".css" && await ev("!Array.from(document.querySelectorAll('#pjCodeUnitSeg button')).some(function (b) { return b.disabled; }) && !document.getElementById('pjCodeOptBtn').classList.contains('is-off')"));

    await click("#pjCodeLangBtn"); await sleep(120);
    await click('#pjCodeLangPop [data-code-lang="tailwind"]'); await sleep(250);
    results.layerTailwind = { title: await activeTab(), body: await body() };
    check("layer mode supports Tailwind", results.layerTailwind.title.endsWith(".html") && results.layerTailwind.body.indexOf('class="') > -1 && results.layerTailwind.body.indexOf("text-[22px]") > -1);

    await click('[data-code-mode="page"]'); await sleep(150);
    await click('[data-code-style="tailwind"]'); await sleep(150);
    results.tailwindPage = { title: await activeTab(), body: await body(), pressed: await ev("document.querySelector('#pjCodeStyleSeg [aria-pressed=\"true\"]').getAttribute('data-code-style')") };
    check("page mode supports Tailwind", results.tailwindPage.title === "index.html" && results.tailwindPage.body.indexOf('class="') > -1 && results.tailwindPage.pressed === "tailwind");
    /* long lines wrap at the edge of the editor; a reader can turn it off in the options, and it is remembered */
    results.wrap = await ev("({ nowrap: document.getElementById('pjCodeBody').classList.contains('is-nowrap'), whiteSpace: getComputedStyle(document.querySelector('#pjCodeBody .pj-code-line code')).whiteSpace, overflow: document.getElementById('pjCodeBody').scrollWidth > document.getElementById('pjCodeBody').clientWidth + 1 })");
    check("long lines wrap by default", !results.wrap.nowrap && results.wrap.whiteSpace === "pre-wrap" && !results.wrap.overflow);
    await click("#pjCodeOptBtn"); await sleep(120);
    results.wrapOpt = await ev("({ rows: Array.from(document.querySelectorAll('#pjCodeOptPop .pj-code-pop-label')).map(n=>n.textContent), pressed: (document.querySelector('#pjCodeWrapSeg [aria-pressed=\"true\"]')||{}).textContent })");
    check("the options offer the line break", results.wrapOpt.rows.join() === "单位,布局,换行" && results.wrapOpt.pressed === "自动换行");
    await click('[data-code-wrap="nowrap"]'); await sleep(250);
    results.wrapOff = await ev("({ nowrap: document.getElementById('pjCodeBody').classList.contains('is-nowrap'), whiteSpace: getComputedStyle(document.querySelector('#pjCodeBody .pj-code-line code')).whiteSpace, saved: JSON.parse(localStorage.getItem('yt_code_prefs') || '{}').wrap, open: !document.getElementById('pjCodeOptPop').hidden })");
    check("lines can be kept on one line, and the choice is remembered", results.wrapOff.nowrap && results.wrapOff.whiteSpace === "pre" && results.wrapOff.saved === false && results.wrapOff.open);
    await click('[data-code-wrap="wrap"]'); await sleep(150);
    await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); true"); await sleep(150);
    check("the primary action is drawn in the darker shade of the brand", await ev("getComputedStyle(document.getElementById('pjCodeDownload')).backgroundColor") === "rgb(25, 87, 210)");
    await tab("style");
    check("the style file follows the choice", (await activeTab()) === "tailwind.config.js");
    await tab("tokens");
    results.tokens = await body();
    check("design tokens are a file of their own", results.tokens.indexOf(":root") > -1 && results.tokens.indexOf("--color-") > -1);
    await click('[data-code-style="css"]'); await sleep(150);
    await tab("markup");

    /* with nothing mapped, the page's mapping tab offers the way forward instead of a dead end */
    await tab("map"); await sleep(150);
    check("the page's mapping tab offers a way forward when nothing is mapped", (await ev("document.getElementById('pjCodeCardMapBody').textContent")).indexOf("去选一个编组") > -1);
    await ev("document.querySelector('#pjCodeCardMapBody [data-code-mode]').click(); true"); await sleep(300);
    check("it leads into the layer mode", await ev("document.querySelector('[data-code-mode].is-active').getAttribute('data-code-mode')") === "layer");
    await click('[data-code-mode="page"]'); await sleep(200);
    await tab("markup"); await sleep(100);

    /* a mapping is made from the overview of the selected group */
    await clickLayer("按钮组");
    await click('[data-code-mode="layer"]'); await sleep(200);
    await click("[data-code-map-create]");
    await waitFor("document.querySelector('[data-cm-field=\"componentName\"]')");
    check("the overview leads into the mapping editor", (await ev("document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name').textContent")) === "组件映射");
    /* a mapping not saved yet is given up, not deleted */
    check("a mapping not yet saved offers a cancel, not a delete", (await ev("Boolean(document.querySelector('[data-cm-cancel]'))")) && !(await ev("Boolean(document.querySelector('[data-cm-delete]'))")));
    await ev("(() => { const el=document.querySelector('[data-cm-field=\"componentName\"]'); el.value='不会留下'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
    await sleep(150);
    await ev("document.querySelector('[data-cm-cancel]').click(); true");
    await waitFor("document.getElementById('pjCodeMapCreate')");
    check("a mapping given up leaves the way in again", (await ev("document.getElementById('pjCodeMapCreate').textContent")).indexOf("建立组件映射") > -1);
    await click("#pjCodeMapCreate");
    await waitFor("document.querySelector('[data-cm-field=\"componentName\"]')");
    check("and its draft is not kept", (await ev("document.querySelector('[data-cm-field=\"componentName\"]').value")) !== "不会留下");
    await ev("(() => { const el=document.querySelector('[data-cm-field=\"componentName\"]'); el.value='提交按钮'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
    await choose('[data-code-unit="rem"]');
    await choose('[data-code-unit="px"]');
    await sleep(150);
    results.mapDraft = await ev("document.querySelector('[data-cm-field=\"componentName\"]').value");
    check("typed mapping fields survive a re-render", results.mapDraft === "提交按钮");
    await ev("(() => { const set=(sel,val)=>{const el=document.querySelector(sel); el.value=val; el.dispatchEvent(new Event('input',{bubbles:true}));}; set('[data-cm-field=\"componentName\"]','提交按钮'); set('[data-cm-target=\"react\"] [data-cm-field=\"component\"]','Button'); set('[data-cm-target=\"react\"] [data-cm-field=\"importPath\"]','./Button'); return true; })()");
    await ev("document.querySelector('[data-cm-save]').click(); true");
    await waitFor("document.getElementById('pjCodeSide').textContent.indexOf('提交按钮') > -1");
    check("the workbench creates a component mapping", true);

    await click('[data-code-mode="page"]'); await sleep(150);
    await pick("react");
    await waitFor("document.getElementById('pjCodeBody').textContent.indexOf('<Button') > -1");
    results.mappedPage = { body: await body(), side: await ev("({ text: document.getElementById('pjCodeSide').textContent, hits: document.querySelector('#pjCodeSide .pj-code-kv b') ? Array.from(document.querySelectorAll('#pjCodeSide .pj-code-kv')).map(n=>n.textContent).join('|') : '' })") };
    check("page code uses the mapped component", results.mappedPage.body.indexOf('import Button from "./Button";') > -1 && results.mappedPage.body.indexOf("<Button") > -1);
    check("the overview counts the replaced components", results.mappedPage.side.text.indexOf("已换成代码组件") > -1 && results.mappedPage.side.text.indexOf("1 处") > -1);
    await tab("map");
    await waitFor("document.getElementById('pjCodeCardMapBody').textContent.indexOf('提交按钮') > -1");
    check("the mapping tab lists the replaced components", (await ev("document.getElementById('pjCodeCardMapBody').textContent")).indexOf("1 处") > -1 && await ev("document.getElementById('pjCodeCardMapBody').hidden === false && document.getElementById('pjCodeBody').hidden"));

    await pick("html");
    await tab("markup"); await sleep(100);
    results.mappedHtml = await body();
    check("html stays raw", results.mappedHtml.indexOf("<Button") === -1 && results.mappedHtml.indexOf("提交") > -1);

    await clickLayer("按钮组");
    await click('[data-code-mode="layer"]'); await sleep(200);
    await tab("map");
    await waitFor("document.querySelector('[data-cm-delete]')");
    await ev("document.querySelector('[data-cm-delete]').click(); true");
    await waitFor("document.getElementById('pjCodeMapCreate')");
    check("deleting the mapping restores the raw code", true);
    await click('[data-code-mode="page"]'); await sleep(150);

    await click("#pjCodeDownload");
    await sleep(1200);

    const downloads = fs.readdirSync(path.join(temp, "downloads")).filter(name => name.endsWith(".zip"));
    results.zip = downloads;
    check("the code package downloads", downloads.length === 1);
    if (downloads.length) {
      const names = zipNames(path.join(temp, "downloads", downloads[0]));
      results.zipNames = names;
      check("the package holds every target and the assets", names.indexOf("index.html") > -1 && names.indexOf("index.css") > -1 && names.some(n => n.endsWith(".vue")) && names.some(n => n.endsWith(".jsx")) && names.some(n => n.startsWith("assets/")) && names.indexOf("README.md") > -1);
      const entries = zipEntries(path.join(temp, "downloads", downloads[0]));
      results.package = { names, html: String(entries["index.html"]) };
      check("a remote picture read for the package travels inside it", Boolean(entries["assets/card-photo.png"]) && results.package.html.indexOf("./assets/card-photo.png") > -1 && results.package.html.indexOf(PHOTO) === -1);
      check("a remote picture that cannot be read keeps its address", !entries["assets/missing-photo.png"] && results.package.html.indexOf(MISSING) > -1);
    }

    /* a whole page in a mobile language: the same chip, its eight languages in two columns */
    results.pageMenu = await ev("(async () => { document.getElementById('pjCodeLangBtn').click(); await new Promise(r=>setTimeout(r,150)); const out = { items: Array.from(document.querySelectorAll('#pjCodeLangPop [data-code-lang]')).map(n=>n.textContent), groups: Array.from(document.querySelectorAll('#pjCodeLangPop .pj-code-menu-title')).map(n=>n.textContent), checked: (document.querySelector('#pjCodeLangPop [aria-checked=\"true\"]')||{}).getAttribute('data-code-lang'), open: !document.getElementById('pjCodeLangPop').hidden }; document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); await new Promise(r=>setTimeout(r,100)); out.closed = document.getElementById('pjCodeLangPop').hidden; return out; })()");
    check("page mode offers its eight languages in two groups from the same chip", results.pageMenu.open && results.pageMenu.closed && results.pageMenu.items.join() === "HTML,Vue,React,Objective-C,Swift,Android XML,Jetpack Compose,Flutter" && results.pageMenu.groups.join() === "网页,移动端" && results.pageMenu.checked === "html");
    results.pageNative = {};
    for (const [lang, label, name, mark] of [["objc", "Objective-C", "Board.m", "@implementation Board"], ["swift", "Swift", "Board.swift", "final class Board: UIView"], ["android", "Android XML", "board.xml", "xmlns:android=\"http://schemas.android.com/apk/res/android\""], ["compose", "Jetpack Compose", "Board.kt", "@Composable"], ["flutter", "Flutter", "board.dart", "class Board extends StatelessWidget"]]) {
      await pick(lang); await sleep(200);
      results.pageNative[lang] = await ev("({ file: document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-name').textContent, tabs: Array.from(document.querySelectorAll('.pj-code-tab-name')).map(n=>n.textContent), body: document.getElementById('pjCodeBody').textContent, bar: document.getElementById('pjCodeFileInfo').textContent, chip: document.getElementById('pjCodeLangText').textContent, styleHidden: document.getElementById('pjCodeStyleSeg').hidden, unit: Array.from(document.querySelectorAll('#pjCodeUnitSeg button')).map(function (b) { return b.disabled; }), layout: Array.from(document.querySelectorAll('#pjCodeLayoutSeg button')).map(function (b) { return b.disabled; }), opt: document.getElementById('pjCodeOptText').textContent, download: document.getElementById('pjCodeDownloadText').textContent, saved: JSON.parse(localStorage.getItem('yt_code_prefs') || '{}').target, side: Array.from(document.querySelectorAll('#pjCodeSide h2')).map(n=>n.textContent), notes: document.getElementById('pjCodeSide').textContent })");
      const got = results.pageNative[lang];
      check("page mode writes " + label + " for the whole board", got.file === name && got.tabs.indexOf("组件映射") < 0 && got.tabs.indexOf("index.css") < 0 && got.body.indexOf(mark) > -1 && got.body.indexOf("首页标题") > -1 && got.bar.indexOf(name) > -1 && got.chip === label && got.styleHidden && got.unit.every(Boolean) && !got.layout.some(Boolean) && got.opt === "自动布局" && got.download === "下载代码包" && got.saved === lang && got.side.join() === "布局统计,要留意" && got.notes.indexOf("网络图片") > -1);
    }

    /* the design and the mobile code answer each other: the generator says which lines are the layer's */
    results.nativeHit = await ev("(async () => { const layer=Array.from(document.querySelectorAll('.pj-screen [data-spec-name]')).find(n=>n.getAttribute('data-spec-name')==='按钮字'); const index=layer.getAttribute('data-di-index'); layer.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); await new Promise(r=>setTimeout(r,300)); const lines=Array.from(document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit')); return { index: index, count: lines.length, words: lines.map(n=>n.textContent).join(' ').indexOf('提交') > -1, layers: lines.map(n=>n.getAttribute('data-layer')), badge: (document.querySelector('.pj-code-tab[aria-selected=\"true\"] .pj-code-tab-count')||{}).textContent, bar: document.getElementById('pjCodeSel').textContent, foot: document.getElementById('pjCodeRefHint').textContent }; })()");
    check("clicking a layer on the design bands its lines in the mobile code", results.nativeHit.count > 0 && results.nativeHit.words && results.nativeHit.layers.every(function (v) { return v === results.nativeHit.index; }) && results.nativeHit.badge === String(results.nativeHit.count) && results.nativeHit.bar.indexOf("按钮字") > -1 && results.nativeHit.foot.indexOf("按钮字") > -1);
    results.nativeBefore = await body();
    await choose('[data-code-layout="absolute"]'); await sleep(250);
    results.nativeAbsolute = { body: await body(), opt: await ev("document.getElementById('pjCodeOptText').textContent") };
    check("the layout choice reaches the mobile code", /Column\(|Row\(/.test(results.nativeBefore) && !/Column\(|Row\(/.test(results.nativeAbsolute.body) && results.nativeAbsolute.body.indexOf("Positioned(") > -1 && results.nativeAbsolute.body.indexOf("全部按坐标摆放") > -1 && results.nativeAbsolute.opt === "绝对定位");
    check("a layer picked before the layout changed is still banded after it", await ev("document.querySelectorAll('#pjCodeBody .pj-code-line.is-hit').length > 0"));
    await choose('[data-code-layout="auto"]'); await sleep(250);

    /* Android reads XML: every file of the tab strip is one the parser takes whole */
    await pick("android"); await sleep(250);
    results.androidXml = await ev("(async () => { const out = { tabs: Array.from(document.querySelectorAll('.pj-code-tab-name')).map(n=>n.textContent), files: {} }; const ids=Array.from(document.querySelectorAll('[data-code-tab]')).map(n=>n.getAttribute('data-code-tab')); for (const id of ids) { document.querySelector('[data-code-tab=\"' + id + '\"]').click(); await new Promise(r=>setTimeout(r,100)); const text=Array.from(document.querySelectorAll('#pjCodeBody .pj-code-line code')).map(n=>n.textContent).join('\
'); const doc=new DOMParser().parseFromString(text,'application/xml'); out.files[id] = doc.querySelector('parsererror') ? 'bad: ' + doc.querySelector('parsererror').textContent.slice(0,160) : 'ok'; } return out; })()");
    check("the Android layout and its drawables are well-formed XML", Object.keys(results.androidXml.files).length >= 2 && results.androidXml.tabs[0] === "board.xml" && results.androidXml.tabs.slice(1).every(function (name, at) { return /_bg\.xml$/.test(name) && results.androidXml.files[Object.keys(results.androidXml.files)[at + 1]] === "ok"; }) && results.androidXml.files.native === "ok");

    /* the package is laid out the way each platform keeps its files */
    await click("#pjCodeDownload"); await sleep(900);
    const androidZip = path.join(temp, "downloads", "Board-android.zip");
    results.androidZip = fs.existsSync(androidZip) ? zipNames(androidZip) : [];
    check("the Android package holds the layout, its drawables, its pictures and a readme", results.androidZip.indexOf("res/layout/board.xml") > -1 && results.androidZip.some(n => /^res\/drawable\/.+_bg\.xml$/.test(n)) && results.androidZip.indexOf("res/drawable/image.png") > -1 && results.androidZip.indexOf("README.md") > -1);
    if (fs.existsSync(androidZip)) {
      results.androidReadme = String(zipEntries(androidZip)["README.md"]);
      check("the readme says where the pictures go and what stayed out", results.androidReadme.indexOf("res/drawable/") > -1 && results.androidReadme.indexOf("网络图片") > -1);
    }
    await pick("swift"); await sleep(200);
    await click("#pjCodeDownload"); await sleep(900);
    results.swiftZip = fs.existsSync(path.join(temp, "downloads", "Board-swift.zip")) ? zipNames(path.join(temp, "downloads", "Board-swift.zip")) : [];
    check("the iOS package holds the file and its pictures beside it", results.swiftZip.indexOf("Board.swift") > -1 && results.swiftZip.indexOf("image.png") > -1 && results.swiftZip.indexOf("README.md") > -1);
    await pick("html"); await sleep(200);
    check("the web targets are back with their stylesheet choice", (await activeTab()) === "index.html" && await ev("!document.getElementById('pjCodeStyleSeg').hidden && !Array.from(document.querySelectorAll('#pjCodeUnitSeg button')).some(function (b) { return b.disabled; })"));

    /* on narrower screens the overview leaves the row and opens on request */
    await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    results.narrow = await pane(".pj-code-head");
    check("the header wraps on a narrow screen", results.narrow.h > 49 && await ev("document.documentElement.scrollWidth <= 900"));
    await click("#pjCodeSideBtn"); await sleep(300);
    results.sidePane = await pane("#pjCodeSide");
    check("the overview opens over the editor when asked for", await ev("document.getElementById('projectPage').classList.contains('pj-code-side-open')") && results.sidePane.x + results.sidePane.w === 900);
    await ev("document.getElementById('pjCodeBody').click(); true"); await sleep(300);
    check("a click elsewhere puts it away", !(await ev("document.getElementById('projectPage').classList.contains('pj-code-side-open')")));
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    check("a phone keeps the header inside the page", (await pane(".pj-code-head")).h > 49 && await ev("document.documentElement.scrollWidth <= 390 && document.querySelector('.pj-code-head').scrollWidth <= document.querySelector('.pj-code-head').clientWidth"));
    /* the strip of file tabs scrolls without a bar: an edge fades where more files wait */
    results.tabs390 = await ev("(() => { const t=document.getElementById('pjCodeTabs'); return { more: t.scrollWidth > t.clientWidth + 1, right: t.classList.contains('is-more-right'), left: t.classList.contains('is-more-left'), names: Array.from(t.querySelectorAll('.pj-code-tab-name')).map(n=>n.textContent) }; })()");
    check("on a phone the file tabs say that more wait past the right edge", results.tabs390.more && results.tabs390.right && !results.tabs390.left);
    await ev("(() => { const t=document.getElementById('pjCodeTabs'); t.scrollLeft = t.scrollWidth; t.dispatchEvent(new Event('scroll')); return true; })()"); await sleep(250);
    check("and stop saying so at the end of the strip", await ev("!document.getElementById('pjCodeTabs').classList.contains('is-more-right') && document.getElementById('pjCodeTabs').classList.contains('is-more-left')"));
    /* the language chip sits with the segments, where they scroll; its menu is placed on the screen and stays whole */
    await click('[data-code-mode="layer"]'); await sleep(400);
    await click("#pjCodeLangBtn"); await sleep(250);
    results.menu390 = await ev("(() => { const m=document.getElementById('pjCodeLangPop').getBoundingClientRect(), c=document.getElementById('pjCodeLangBtn').getBoundingClientRect(); return { open: !document.getElementById('pjCodeLangPop').hidden, x: Math.round(m.left), right: Math.round(m.right), top: Math.round(m.top), chipBottom: Math.round(c.bottom), w: Math.round(m.width), inner: window.innerWidth, page: document.documentElement.scrollWidth }; })()");
    check("the language menu fits a phone and stays under its chip", results.menu390.open && results.menu390.x >= 12 && results.menu390.right <= results.menu390.inner - 12 && results.menu390.top >= results.menu390.chipBottom && results.menu390.w <= results.menu390.inner - 24 && results.menu390.page <= 390);
    await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); true"); await sleep(200);
    check("Escape with the menu open on a phone stays in the code view", await ev("document.getElementById('pjCodeLangPop').hidden && document.getElementById('projectPage').classList.contains('pj-code-view')"));
    await send("Emulation.clearDeviceMetricsOverride");
    await sleep(700);
    check("a wide window shows every file tab whole, with no faded edge", await ev("document.getElementById('pjCodeTabs').scrollWidth <= document.getElementById('pjCodeTabs').clientWidth + 1 && !document.getElementById('pjCodeTabs').classList.contains('is-more-right') && !document.getElementById('pjCodeTabs').classList.contains('is-more-left')"));

    await openBoard("image-design");
    await ev("document.querySelector('[data-sp-tab=code]').click(); true");
    await waitFor("document.getElementById('projectPage').classList.contains('pj-code-view')");
    results.imageEmpty = await ev("(() => { const empty=document.querySelector('.pj-code-empty'); return empty ? empty.textContent : ''; })()");
    check("a picture-only design explains why there is no code", results.imageEmpty.indexOf("图层") > -1 && results.imageEmpty.indexOf("重新导入") > -1);
    check("the empty state keeps the design and drops the old code", (await ev("document.querySelectorAll('#pjCodeBody .pj-code-line').length")) === 0 && (await pane(".pj-code-ref")).w === 300);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "code-mode.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();