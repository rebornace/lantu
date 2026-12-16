
/* Shared Lanhu-like typography and control metrics across full-page surfaces. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9908 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-style-consistency-" + Date.now(),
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
    const read = async (selectors) => ev("(() => { const sels=" + JSON.stringify(selectors) + "; const out={}; for(const [key,sel] of Object.entries(sels)){const el=document.querySelector(sel); if(!el){out[key]=null;continue} const s=getComputedStyle(el); out[key]={font:s.fontFamily,size:s.fontSize,height:s.height,radius:s.borderRadius,bg:s.backgroundColor,color:s.color,borderWidth:s.borderWidth,shadow:s.boxShadow};} return out; })()");
    await send("Page.enable");
    await sleep(1300);
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item" });
    await sleep(900);
    results.workbench = await read({ shell: ".workbench", title: ".wb-title", button: ".wb-create" });
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/resources" });
    await sleep(700);
    results.resources = await read({ shell: ".wb-res-modal", title: ".wb-res-head h2", button: ".wb-res-tools button" });
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item/trash" });
    await sleep(700);
    results.trash = await read({ shell: ".wb-trash", title: ".trash-title", button: ".wb-empty-btn", back: ".trash-back", action: ".trash-action" });
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/admin/members" });
    await sleep(700);
    results.admin = await read({ shell: ".adm", title: ".adm .page-title", button: ".adm .btn-primary" });
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item/project/settings?pid=demo-project&tab=members" });
    await sleep(700);
    results.settings = await read({ shell: ".ps", title: ".ps-bar h1", button: ".ps-btn-primary" });
    await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project" });
    await sleep(900);
    results.project = await read({ shell: ".pj", title: ".pj-name", button: ".pj-share" });

    const font = (item) => item && item.shell && item.shell.font;
    const checks = [
      [font(results.workbench) === font(results.resources) && font(results.resources) === font(results.trash) && font(results.resources) === font(results.admin) && font(results.resources) === font(results.settings) && font(results.resources) === font(results.project), "all product surfaces share one UI font stack"],
      [results.resources.title.size === "18px" && results.trash.title.size === "18px" && results.admin.title.size === "18px", "full-page titles use one type scale"],
      [results.resources.button.height === "32px" && results.resources.button.radius === "4px" && results.admin.button.height === "32px" && results.admin.button.radius === "4px", "primary controls share height and radius"],
      [results.resources.shell.bg === "rgb(255, 255, 255)" && results.trash.shell.bg === "rgb(255, 255, 255)", "secondary pages use the same white page surface"],
      [results.trash.back.borderWidth === "0px" && results.trash.back.shadow === "none" && results.trash.button.borderWidth === "0px" && results.trash.button.shadow === "none", "trash buttons have no native black border or shadow"]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "style-consistency.json"), JSON.stringify({ results, checks }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
