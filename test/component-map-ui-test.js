/* Component library mapping editor: save a code mapping from the detail
   panel, check the API, and read it back after a reload. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-component-map-ui-"));
const port = 14420 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "component-map.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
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
    const owner = await request("POST", "/api/auth/register", "", { account: "components@example.com", password: "components password", name: "Components" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "map-proj", name: "映射项目", teamId, canvas: { groups: [{ id: "grp-root", name: "映射分组", parentId: "" }], designGroups: { "map-design": "grp-root" }, elements: [] } });
    await request("PUT", "/api/projects/map-proj/designs/map-design", token, { id: "map-design", name: "映射设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, layers: [
      { name: "Button/Primary", kind: "group", x: 20, y: 100, w: 160, h: 44, depth: 1 },
      { name: "背景", kind: "shape", x: 20, y: 100, w: 160, h: 44, depth: 2, parent: 0, radius: 8, fill: { hex: "#2878FF", alpha: 1 } },
      { name: "文字", kind: "text", x: 40, y: 112, w: 60, h: 20, depth: 2, parent: 0, text: { content: "按钮", size: 14, family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } }
    ] }] });
    const libraryBefore = await request("GET", "/api/components", token);
    const buttonCandidate = (libraryBefore.json && libraryBefore.json.candidates || []).find((item) => item.name === "Button/Primary") || (libraryBefore.json && libraryBefore.json.candidates || [])[0];
    if (buttonCandidate) await request("POST", "/api/components/confirm", token, { key: buttonCandidate.key, confirmed: true });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) {} await sleep(120); } throw new Error("timed out: " + expression); };
    await send("Page.enable"); await send("Runtime.enable");
    await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev("document.querySelector('[data-components]').click(); true");
    await ev("(() => { const select=document.getElementById('wbComponentConfidence'); select.value='all'; select.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.querySelector('.wb-comp-card')");
    await waitFor("document.getElementById('wbComponentSummary').textContent.indexOf('覆盖率') > -1");
    const coverageBefore = await ev("document.getElementById('wbComponentSummary').textContent");
    await ev("(() => { const card=Array.from(document.querySelectorAll('.wb-comp-card')).find(n=>n.textContent.indexOf('Button/Primary')>-1) || document.querySelector('.wb-comp-card'); card.querySelector('[data-component-open]').click(); return true; })()");
    await waitFor("document.getElementById('wbComponentCodeMap') && document.querySelector('[data-cm-field=\"componentName\"]')");
    await ev("(() => { const set=(sel,val)=>{const el=document.querySelector(sel); el.value=val; el.dispatchEvent(new Event('input',{bubbles:true}));}; set('[data-cm-field=\"componentName\"]','主按钮'); set('[data-cm-target=\"react\"] [data-cm-field=\"component\"]','Button'); set('[data-cm-target=\"react\"] [data-cm-field=\"importPath\"]','./Button'); return true; })()");
    await ev("document.querySelector('[data-cm-save]').click(); true");
    await waitFor("document.querySelector('.wb-comp-mapped')");
    await waitFor("document.getElementById('wbComponentSummary').textContent.indexOf('已映射 1/1') > -1");
    const coverageAfter = await ev("document.getElementById('wbComponentSummary').textContent");
    results.coverage = { before: coverageBefore, after: coverageAfter };
    check("the component library shows coverage and updates it after mapping", coverageBefore.indexOf("覆盖率 0%") > -1 && coverageAfter.indexOf("覆盖率 100%") > -1 && coverageAfter.indexOf("按使用 100%") > -1 && coverageAfter.indexOf("已映射 1/1") > -1);
    check("the component library saves a code mapping", true);
    const saved = await request("GET", "/api/components/code-maps", token);
    check("the mapping is stored for the team", (saved.json.maps || []).some((map) => map.componentName === "主按钮" && map.targets.react.component === "Button"));
    await ev("window.__mapReloadMarker = 1; location.hash = '#/item'; location.reload(); true");
    await waitFor("!window.__mapReloadMarker");
    await waitFor("window.YTCloud && YTCloud.status().online && YTCloud.status().teamId");
    await ev("document.querySelector('[data-components]').click(); true");
    await ev("(() => { const select=document.getElementById('wbComponentConfidence'); select.value='all'; select.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
    await waitFor("document.querySelector('.wb-comp-card')");
    await ev("(() => { const card=Array.from(document.querySelectorAll('.wb-comp-card')).find(n=>n.textContent.indexOf('Button/Primary')>-1) || document.querySelector('.wb-comp-card'); card.querySelector('[data-component-open]').click(); return true; })()");
    await waitFor("document.querySelector('[data-cm-field=\"componentName\"]') && document.querySelector('[data-cm-field=\"componentName\"]').value === '主按钮'");
    check("the mapping survives a reload", true);
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "component-map-ui.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
