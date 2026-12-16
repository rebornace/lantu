
/* Regression checks for the private-deployment UI cleanup and route overlays. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9798 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port,
  "--window-size=1440,900", "--user-data-dir=./AppData/Local\\Temp\\edge-ui-cleanup-" + Date.now(),
  "file:///" + dist.replace(/\\/g, "/") + "#/item"], { stdio: "ignore" });

function getJson(p) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path: p }, (r) => {
      let d = "";
      r.on("data", (c) => { d += c; });
      r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}

(async () => {
  const results = {};
  const errors = [];
  try {
    let page;
    for (let i = 0; i < 80 && !page; i++) {
      try { page = (await getJson("/json/list")).find((x) => x.type === "page"); } catch (e) {}
      if (!page) await new Promise((r) => setTimeout(r, 200));
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.exceptionThrown") {
        const d = m.params.exceptionDetails || {};
        errors.push((d.exception && d.exception.description) || d.text || "exception");
      }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expr) => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1400);

    results.cleanup = await ev("({ syncScript: !!document.querySelector('script[src*=\"vendor/sync.js\"]'), liveShare: !!document.getElementById('pjLive'), editTool: !!document.querySelector('[data-sp-tool=\"edit\"]'), upgradeTool: !!document.querySelector('[data-sp-tool=\"upgrade\"]'), newGroup: !!document.getElementById('pjTreeNew'), orgView: !!document.querySelector('[data-adm-action=\"org-view\"]'), groupOrder: !!document.querySelector('[data-adm-action=\"group-order\"]'), seatBatch: !!document.querySelector('[data-adm-action=\"seat-batch\"]'), teamCard: !!document.querySelector('[data-adm-action=\"card\"]'), mergeTeam: !!document.querySelector('[data-adm-action=\"merge\"]'), dissolveTeam: !!document.querySelector('[data-adm-action=\"dissolve\"]') })");

    await ev("document.getElementById('wbBulkImport').click(); true");
    await sleep(250);
    results.overlayBefore = await ev("!document.getElementById('wbImportModal').hidden");
    await ev("location.hash = '#/item/trash'; true");
    await sleep(450);
    results.overlayAfter = await ev("({ importHidden: document.getElementById('wbImportModal').hidden, trashVisible: !document.getElementById('wbTrash').hidden, hash: location.hash })");

    await ev("location.hash = '#/admin/seats'; true");
    await sleep(350);
    await ev("document.querySelector('[data-adm-action=\"seat-help\"]').click(); true");
    await sleep(250);
    results.seatHelpHash = await ev("location.hash");

    await ev("location.hash = '#/item/project/stage?pid=demo-project'; true");
    await sleep(1800);
    await ev("document.getElementById('pjSpecBtn').click(); true");
    await sleep(900);
    const before = await ev("(() => { const b = document.querySelector('[data-sp-tool=\"show-comments\"]'); return { pressed: b && b.getAttribute('aria-pressed'), pins: document.querySelectorAll('.pj-comment-pin').length }; })()");
    await ev("document.querySelector('[data-sp-tool=\"show-comments\"]').click(); true");
    await sleep(350);
    const after = await ev("(() => { const b = document.querySelector('[data-sp-tool=\"show-comments\"]'); return { pressed: b && b.getAttribute('aria-pressed'), pins: document.querySelectorAll('.pj-comment-pin').length, toast: document.getElementById('pjToast').textContent }; })()");
    results.comments = { before, after };
    await ev("document.querySelector('[data-sp-tool=\"help\"]').click(); true");
    await sleep(250);
    results.helpToast = await ev("document.getElementById('pjToast').textContent");

    const checks = [
      [!results.cleanup.syncScript, "public collaboration bundle is not loaded"],
      [!results.cleanup.liveShare, "real-time collaboration share panel is removed"],
      [!results.cleanup.editTool && !results.cleanup.upgradeTool, "out-of-scope edit and upgrade tools are removed"],
      [!results.cleanup.newGroup, "non-functional new-group button is removed"],
      [!results.cleanup.orgView && !results.cleanup.groupOrder && !results.cleanup.seatBatch, "toast-only admin controls are removed"],
      [!results.cleanup.teamCard && !results.cleanup.mergeTeam && !results.cleanup.dissolveTeam, "single-team deployment has no merge/dissolve/card controls"],
      [results.overlayBefore && results.overlayAfter.importHidden && results.overlayAfter.trashVisible, "route changes close workbench overlays"],
      [results.seatHelpHash === "#/admin/seats", "seat help does not navigate away from the admin route"],
      [results.comments.before.pressed === "true" && results.comments.after.pressed === "false", "show-comments toggles a real pressed state"],
      [results.comments.after.toast.indexOf("团队权益") < 0, "show-comments does not fall through to a placeholder toast"],
      [results.helpToast.indexOf("标注") > -1 && results.helpToast.indexOf("团队权益") < 0, "help opens annotation guidance"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    checks.forEach((c) => console.log((c[0] ? "ok   - " : "FAIL - ") + c[1]));
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "ui-cleanup.json"), JSON.stringify({ results, checks, errors }, null, 2));
    process.exitCode = checks.every((c) => c[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
