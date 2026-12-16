
/* Sidebar navigation uses full-page routes and exposes team management directly. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9888 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-sidebar-routes-" + Date.now(),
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
    const waitFor = async (expression, timeout = 7000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await ev(expression)) return true;
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1400);

    results.nav = await ev("({ more: !!document.querySelector('[data-more]'), admin: !!document.querySelector('.wb-nav-item[data-admin]') })");
    await ev("document.querySelector('[data-resource]').click(); true");
    await waitFor("location.hash === '#/resources'");
    await sleep(300);
    results.resources = await ev("(() => { const el = document.getElementById('wbResourceModal'); const r = el.getBoundingClientRect(); return { hash: location.hash, workbenchHidden: document.getElementById('workbench').hidden, page: !el.hidden && el.classList.contains('is-page'), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' }; })()");
    await ev("document.getElementById('wbResClose').click(); true");
    await waitFor("location.hash === '#/item' && !document.getElementById('workbench').hidden");

    await ev("document.querySelector('[data-components]').click(); true");
    await waitFor("location.hash === '#/components'");
    await sleep(300);
    results.components = await ev("(() => { const el = document.getElementById('wbComponentModal'); const r = el.getBoundingClientRect(); return { hash: location.hash, workbenchHidden: document.getElementById('workbench').hidden, page: !el.hidden && el.classList.contains('is-page'), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' }; })()");
    await ev("document.getElementById('wbComponentClose').click(); true");
    await waitFor("location.hash === '#/item' && !document.getElementById('workbench').hidden");

    await ev("document.querySelector('.wb-nav-item[data-admin]').click(); true");
    await waitFor("location.hash.indexOf('#/admin/') === 0");
    await sleep(300);
    results.admin = await ev("({ hash: location.hash, adminVisible: !document.getElementById('adminPage').hidden, workbenchHidden: document.getElementById('workbench').hidden })");

    await ev("location.hash = '#/item'; true");
    await waitFor("!document.getElementById('workbench').hidden");
    await ev("document.querySelector('[data-page=trash]').click(); true");
    await waitFor("location.hash === '#/item/trash'");
    await sleep(300);
    results.trash = await ev("(() => { const el = document.getElementById('wbTrash'); const r = el.getBoundingClientRect(); return { hash: location.hash, workbenchHidden: document.getElementById('workbench').hidden, page: !el.hidden && el.classList.contains('is-page'), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' }; })()");
    await ev("document.querySelector('#wbTrash [data-page=home]').click(); true");
    await waitFor("location.hash === '#/item' && !document.getElementById('workbench').hidden");

    const checks = [
      [!results.nav.more && results.nav.admin, "more is removed and team management is a flat nav item"],
      [results.resources.hash === "#/resources" && results.resources.workbenchHidden && results.resources.page && results.resources.visible, "team resources opens as a visible full-page route"],
      [results.components.hash === "#/components" && results.components.workbenchHidden && results.components.page && results.components.visible, "component library opens as a visible full-page route"],
      [results.admin.hash.indexOf("#/admin/") === 0 && results.admin.adminVisible && results.admin.workbenchHidden, "team management keeps the same full-page navigation style"],
      [results.trash.hash === "#/item/trash" && results.trash.workbenchHidden && results.trash.page && results.trash.visible, "recycle bin opens as a visible full-page route"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((check) => console.log((check[0] ? "ok   - " : "FAIL - ") + check[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "sidebar-routes.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((check) => check[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
