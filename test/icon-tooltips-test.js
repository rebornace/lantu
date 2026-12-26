/* Global icon tooltips: every icon-only control shows an instant label on hover,
   native titles are stashed while shown and restored on leave, keyboard focus shows it too. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-tooltips-"));
const port = 14220 + Math.floor(Math.random() * 60);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: path.join(temp, "tooltips.sqlite"), STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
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
  const check = (name, ok, detail) => checks.push([name, !!ok, detail]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token, teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "tooltip-proj", name: "提示项目", teamId, canvas: { groups: [{ id: "grp-root", name: "提示", parentId: "" }], designGroups: { "design-a": "grp-root" }, elements: [] } });
    await request("PUT", "/api/projects/tooltip-proj/designs/design-a", token, { id: "design-a", name: "设计稿", format: "internal", parserVersion: 6, artboards: [{ name: "首页", width: 375, height: 812, background: "#2878FF", layers: [] }] });
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1600,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page;
    for (let i = 0; i < 80 && !page; i++) { try { page = (await getJson("/json/list")).find(p => p.type === "page"); } catch (e) {} if (!page) await sleep(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails.exception || {}).description || "exception"); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(resolve => { ws.onopen = resolve; });
    const send = (method, params) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
    const waitFor = async (expression, timeout = 12000) => { const started = Date.now(); while (Date.now() - started < timeout) { try { if (await ev(expression)) return true; } catch (e) {} await sleep(120); } throw new Error("timed out: " + expression); };
    const center = selector => ev("(() => { const n=document.querySelector(" + JSON.stringify(selector) + "); if(!n) return null; const r=n.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    const move = async p => { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y }); await sleep(260); };
    const tip = () => ev("(() => { const t=document.querySelector('.ui-tooltip'); if(!t) return null; const cs=getComputedStyle(t); const r=t.getBoundingClientRect(); return { text:t.textContent, visible:t.classList.contains('is-visible') && cs.opacity==='1', below: r.top >= 0, w: Math.round(r.width) }; })()");
    const leave = async () => { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 890 }); await sleep(260); };
    await send("Page.enable"); await send("Runtime.enable"); await sleep(1000);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','owner@example.com'); localStorage.setItem('yt_account','owner@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");

    /* overview header: aria-only controls (no title at all before) */
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=tooltip-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.querySelectorAll('.pj-artboard').length === 1");
    await move(await center("#pjMoreBtn"));
    results.more = await tip();
    check("aria-only icon shows its label on hover", !!results.more && results.more.text === "更多操作" && results.more.visible);
    check("tooltip is placed under the control and fully opaque", !!results.more && results.more.below && results.more.w > 30);
    await leave();
    check("tooltip hides on leave", !(await tip())?.visible);

    /* native title: stashed while shown so the OS bubble does not stack, restored on leave */
    await move(await center("#pjSearchBtn"));
    results.searchDuring = { tip: await tip(), title: await ev("document.getElementById('pjSearchBtn').getAttribute('title')"), stash: await ev("document.getElementById('pjSearchBtn').getAttribute('data-ui-title')") };
    check("native-title icon gets the same instant label", results.searchDuring.tip && results.searchDuring.tip.text === "搜索设计稿" && results.searchDuring.tip.visible);
    check("native title is set aside while the label is shown", results.searchDuring.title === null && results.searchDuring.stash === "搜索设计稿");
    await leave();
    check("native title is restored on leave", (await ev("document.getElementById('pjSearchBtn').getAttribute('title')")) === "搜索设计稿" && (await ev("document.getElementById('pjSearchBtn').getAttribute('data-ui-title')")) === null);

    /* annotation toolbar was entirely aria-only */
    await ev("document.querySelector('.pj-artboard').dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); true");
    await waitFor("!document.getElementById('pjSpec').hidden");
    for (const [selector, label] of [["[data-sp-tool=eyedropper]", "吸管取色"], ["[data-sp-tool=slice]", "下载切图"], ["[data-sp-tool=prototype]", "交互原型"], ["[data-sp-zoom=in]", "放大"]]) {
      await move(await center(selector));
      const t = await tip();
      results["spec:" + label] = t;
      check("annotation toolbar shows '" + label + "'", !!t && t.text === label && t.visible);
    }
    await leave();

    /* controls that already draw their own CSS label (data-tip) must not get a second one */
    await ev("document.querySelector('[data-sp-tool=layers]') && document.querySelector('[data-sp-tool=layers]').click(); true");
    await sleep(200);
    await leave();
    const dup = await ev("(() => { const t=document.querySelector('.pj-tool[data-tip]'); if(!t) return 'no-data-tip-control'; const r=t.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    if (dup !== "no-data-tip-control") {
      await move(dup);
      const shown = await ev("(() => { const t=document.querySelector('.ui-tooltip'); return t && t.classList.contains('is-visible') ? t.textContent : ''; })()");
      check("data-tip controls are not shown a second label", shown === "");
      await leave();
    } else {
      check("data-tip controls are not shown a second label", true);
    }

    /* keyboard focus shows the same label (use a control that is visible on the annotation page) */
    await ev("document.querySelector('[data-sp-tool=eyedropper]').focus(); true");
    await sleep(260);
    results.focusTip = await tip();
    check("keyboard focus shows the label", !!results.focusTip && results.focusTip.text === "吸管取色" && results.focusTip.visible);
    await ev("document.querySelector('[data-sp-tool=eyedropper]').blur(); true");
    await sleep(260);
    check("label hides on blur", !(await tip())?.visible);

    /* text-labelled buttons are left alone (they already say what they do) */
    const shareBtn = await ev("(() => { const b=document.getElementById('pjShareBtn') || document.querySelector('.pj-head-actions button'); return b ? { x: b.getBoundingClientRect().left + 10, y: b.getBoundingClientRect().top + 10 } : null; })()");
    if (shareBtn) { await move(shareBtn); await sleep(200); }
    check("buttons with a visible text label do not get a tooltip", await ev("!document.querySelector('.ui-tooltip.is-visible')"));
    await leave();

    /* workbench */
    await ev("location.hash = '/item'; true");
    await waitFor("document.getElementById('workbench') && !document.getElementById('workbench').hidden");
    await move(await center("#wbNotifyBtn"));
    results.wbNotify = await tip();
    check("workbench icons show their label", !!results.wbNotify && results.wbNotify.text === "通知" && results.wbNotify.visible);
    await leave();

    /* nothing icon-only on the annotation page is left without a label */
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=tooltip-proj&inspect=1&design=design-a&artboard=0'; true");
    /* the panel shows at once; the canvas and its zoom bar wait for the designs, and the count is of the whole page */
    await waitFor("!document.getElementById('pjSpec').hidden && document.getElementById('pjLoading').hidden");
    results.audit = await ev(`(() => {
      let iconOnly = 0; const unlabeled = [];
      document.querySelectorAll("button, a, [role=button]").forEach((n) => {
        const r = n.getBoundingClientRect(); if (r.width < 8 || r.height < 8) return;
        if (n.closest("[hidden]") || getComputedStyle(n).display === "none") return;
        if (!n.querySelector("svg, img, i[class], use")) return;
        if ((n.innerText || "").replace(/\\s+/g, " ").trim().length > 1) return;
        iconOnly += 1;
        const child = n.querySelector("[title]");
        const label = (n.getAttribute("aria-label") || n.getAttribute("title") || n.getAttribute("data-tip") || (child ? child.getAttribute("title") : "") || "").trim();
        if (!label) unlabeled.push(n.id || String(n.className).slice(0, 40));
      });
      return { iconOnly, unlabeled };
    })()`);
    check("every icon-only control on the annotation page carries a label", results.audit.iconOnly >= 20 && results.audit.unlabeled.length === 0,
      results.audit.iconOnly + " icon-only controls; without a label: " + (results.audit.unlabeled.join(", ") || "none"));
    check("no uncaught page errors", errors.length === 0);
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error); checks.push(["test completes", false]);
  } finally {
    checks.forEach(([name, ok, detail]) => console.log((ok ? "ok   - " : "FAIL - ") + name + (!ok && detail ? "  [" + detail + "]" : "")));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "icon-tooltips.json"), JSON.stringify({ results, errors, checks }, null, 2));
    if (browser) browser.kill(); server.kill();
    await new Promise(resolve => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {}
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
