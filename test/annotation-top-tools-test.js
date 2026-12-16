/* Annotation top tools: slice download, eyedropper, shortcuts and settings. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-annotation-tools-"));
const port = 12420 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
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
  const checks = [], results = {}, errors = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "annotation-tools-proj", name: "顶部工具项目", teamId, canvas: { groups: [{ id: "grp-root", name: "标注工具", parentId: "" }], designGroups: { "solid-design": "grp-root" }, elements: [] } });
    await request("PUT", "/api/projects/annotation-tools-proj/designs/solid-design", token, { id: "solid-design", name: "纯色设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, background: "#2878FF", layers: [] }] });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) {} await sleep(120); } throw new Error("timed out: " + expression); };
    await send("Page.enable"); await send("Runtime.enable"); await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=annotation-tools-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-artboard').length === 1");
    await ev("document.querySelector('.pj-artboard').dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); true");
    await waitFor("!document.getElementById('pjSpec').hidden && !!document.querySelector('.pj-screen')");

    results.toolOrder = await ev("Array.from(document.querySelectorAll('.pj-sp-tools [data-sp-tool]')).map(n=>n.getAttribute('data-sp-tool'))");
    check("top tools include knife and eyedropper in order", results.toolOrder.indexOf("slice") > results.toolOrder.indexOf("measure") && results.toolOrder.indexOf("eyedropper") > results.toolOrder.indexOf("slice"));
    check("knife and eyedropper icons are distinct", await ev("document.getElementById('pj-knife').innerHTML !== document.getElementById('pj-eyedropper').innerHTML"));
    await ev("document.querySelector('[data-sp-tool=slice]').click(); true");
    await waitFor("!document.getElementById('pjSlicePop').hidden");
    results.sliceOpen = true;
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await waitFor("document.getElementById('pjSlicePop').hidden");

    await ev("document.querySelector('[data-sp-tool=eyedropper]').click(); true");
    await waitFor("document.getElementById('projectPage').classList.contains('is-eyedropper-ready')");
    const pick = await ev("(() => { const s=document.querySelector('.pj-screen'),world=document.getElementById('pjWorld'),z=parseFloat(document.getElementById('pjZoom').style.zoom)||1,v=world.style.transform.replace('translate3d(','').replaceAll('px','').split(','),panX=Number(v[0]),panY=Number(v[1]); let x=0,y=0,n=s; while(n&&n!==world){x+=n.offsetLeft;y+=n.offsetTop;n=n.offsetParent;} const c=document.getElementById('pjCanvas').getBoundingClientRect(); return {x:c.left+panX+(x+s.offsetWidth/2)*z,y:c.top+panY+(y+s.offsetHeight/2)*z}; })()");
    await send("Input.dispatchMouseEvent", { type:"mouseMoved", x:pick.x, y:pick.y });
    await waitFor("!document.getElementById('pjEyedropperLoupe').hidden");
    results.loupeHex = await ev("document.getElementById('pjEyedropperLoupeHex').textContent");
    check("eyedropper shows a live pixel loupe", results.loupeHex === "#2878FF");
    await send("Input.dispatchMouseEvent", { type:"mousePressed", x:pick.x, y:pick.y, button:"left", clickCount:1 });
    await send("Input.dispatchMouseEvent", { type:"mouseReleased", x:pick.x, y:pick.y, button:"left", clickCount:1 });
    await waitFor("!document.getElementById('pjEyedropperPop').hidden");
    results.pickedHex = await ev("document.getElementById('pjEyedropperHex').textContent");
    results.pickedRgb = await ev("document.getElementById('pjEyedropperRgb').textContent");
    check("eyedropper samples the real rendered color", results.pickedHex === "#2878FF" && results.pickedRgb === "RGB 40, 120, 255");
    check("eyedropper exits after one pick", await ev("!document.getElementById('projectPage').classList.contains('is-eyedropper')"));

    await ev("document.querySelector('[data-sp-tool=more]').click(); true");
    await waitFor("!document.getElementById('pjSpMoreMenu').hidden");
    results.moreItems = await ev("Array.from(document.querySelectorAll('#pjSpMoreMenu [data-sp-more]')).map(n=>n.getAttribute('data-sp-more'))");
    check("annotation more contains shortcuts and settings", results.moreItems.join(",") === "shortcuts,settings");
    await ev("document.querySelector('[data-sp-more=shortcuts]').click(); true");
    await waitFor("!document.getElementById('pjShortcutsPop').hidden");
    check("shortcuts panel lists real canvas actions", await ev("document.getElementById('pjShortcutsPop').textContent.indexOf('Ctrl') > -1"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await ev("document.querySelector('[data-sp-tool=more]').click(); true");
    await waitFor("!document.getElementById('pjSpMoreMenu').hidden");
    await ev("document.querySelector('[data-sp-more=settings]').click(); true");
    await waitFor("!document.getElementById('pjSpecSettingsPop').hidden");
    results.defaultSliceGuides = await ev("document.getElementById('pjSpecHideSliceGuides').checked");
    results.defaultKeepDecimals = await ev("document.getElementById('pjSpecKeepDecimals').checked");
    check("slice guides are shown and decimals kept by default", results.defaultSliceGuides === false && results.defaultKeepDecimals === true);
    await ev("(() => { const k=document.getElementById('pjSpecKeepDecimals'); k.checked=false; k.dispatchEvent(new Event('change',{bubbles:true})); const c=document.getElementById('pjSpecColorMode'); c.value='hex'; c.dispatchEvent(new Event('change',{bubbles:true})); const s=document.getElementById('pjSpecHideSliceGuides'); s.checked=false; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    results.settings = await ev("JSON.parse(localStorage.getItem('yt_spec_settings')||'{}')");
    check("annotation settings persist locally", results.settings.keepDecimals === false && results.settings.colorMode === "hex" && results.settings.hideSliceGuides === false);
    await ev("document.getElementById('pjSpecSettingsClose').click(); true");
    await waitFor("document.getElementById('pjSpecSettingsPop').hidden");
    await send("Page.reload", { ignoreCache: true });
    await waitFor("document.getElementById('projectPage') && !document.getElementById('projectPage').hidden && document.getElementById('pjName') && document.getElementById('pjName').textContent === '顶部工具项目'");
    results.settingsAfterReload = await ev("JSON.parse(localStorage.getItem('yt_spec_settings')||'{}')");
    check("annotation settings survive reload", results.settingsAfterReload.keepDecimals === false && results.settingsAfterReload.colorMode === "hex" && results.settingsAfterReload.hideSliceGuides === false);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "annotation-top-tools.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();