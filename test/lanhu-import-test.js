/* End-to-end check of the Lanhu link import with a mocked server client:
   dialog -> project list -> schema/cover -> parsed design in the canvas. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9818;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-lanhu-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });

function getJson(p) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path: p }, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}

(async () => {
  try {
    let page;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((x) => x.type === "page"); } catch (e) {}
      if (!page) await new Promise((r) => setTimeout(r, 200));
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.exceptionThrown") {
        errors.push((m.params.exceptionDetails.exception || {}).description || "exception");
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
    await sleep(1500);

    const stubbed = await ev(`(() => {
      const png = atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
      const bytes = new Uint8Array(png.length);
      for (let i = 0; i < png.length; i++) bytes[i] = png.charCodeAt(i);
      const blob = new Blob([bytes], { type: "image/png" });
      window.__lanhuCalls = [];
      window.__lanhuAttempts = {};
      window.__lanhuProjectCalls = 0;
      window.YTCloud.status = function () { return { online: true }; };
      window.YTCloud.lanhuProject = function (url, cookie) {
        window.__lanhuCalls.push({ op: "project", url: url, cookie: cookie });
        window.__lanhuProjectCalls += 1;
        var second = window.__lanhuProjectCalls > 1;
        return Promise.resolve({
          project: { id: "lanhu-project", teamId: "t", name: "蓝湖测试项目" },
          designs: [
            { id: "11", name: "首页", width: 375, height: 812, url: "https://cdn.lanhuapp.com/a.png", sectorId: "sec-root", sectorName: "基础页面", sectorParentId: "", sectorOrder: 1 },
            { id: "12", name: "详情", width: 375, height: second ? 700 : 667, url: "https://cdn.lanhuapp.com/b.png", sectorId: "sec-child", sectorName: "详情页", sectorParentId: "sec-root", sectorOrder: 1 }
          ],
          truncated: 0
        });
      };
      window.YTCloud.lanhuDesign = function (url, cookie, designId) {
        window.__lanhuCalls.push({ op: "design", designId: designId });
        window.__lanhuAttempts[designId] = (window.__lanhuAttempts[designId] || 0) + 1;
        /* The first read of the second board is throttled, like Lanhu's WAF;
           the importer must keep the project and retry it at the end. */
        if (designId === "12" && window.__lanhuAttempts[designId] === 1) {
          return Promise.reject(new Error("蓝湖限制了请求频率（HTTP 418）"));
        }
        if (designId === "11") {
          return Promise.resolve({ schema: {
            meta: { device: "iOS @2x" },
            artboard: { frame: { left: 0, top: 0, width: 750, height: 1624 }, layers: [
              { name: "标题", type: "textLayer", frame: { left: 30, top: 80, width: 300, height: 44 },
                text: { value: "蓝湖标题", style: { color: { value: "rgba(31,33,38,1)" }, font: { name: "PingFang SC", size: 22, fontWeight: 600, lineHeight: { value: 30 } } } } }
            ] }
          } });
        }
        return Promise.resolve({ schema: { children: [
          { type: "lanhutext", props: { style: { left: 12, top: 20, width: 100, height: 20, fontSize: 14, color: "rgba(18,52,86,1)" } }, data: { value: "详情文字" } }
        ] } });
      };
      window.YTCloud.lanhuImage = function (url) {
        window.__lanhuCalls.push({ op: "image", url: url });
        return Promise.resolve(blob);
      };
      return { ready: true };
    })()`);

    await ev(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-import-mode="lanhu"]').click()`);
    await sleep(250);
    await ev(`(() => {
      const url = document.getElementById('pjLanhuUrl');
      url.value = 'https://lanhuapp.com/web/#/item/project/stage?tid=t&pid=p';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      const cookie = document.getElementById('pjLanhuCookie');
      cookie.value = 'SESSION=abcdefghijklmnop';
      cookie.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjUploadStart').click();
      return true;
    })()`);
    await sleep(5200);

    const result = await ev(`(() => {
      const designs = Object.values(window.__DI_DESIGNS || {});
      const design = designs.find((d) => d.format === "lanhu");
      const board = design && design.artboards[0];
      const text = board && board.layers.find((l) => l.kind === "text");
      return {
        stubbed: ${JSON.stringify(stubbed)},
        found: !!design,
        name: design && design.name,
        boards: design ? design.artboards.length : 0,
        boardNames: design ? design.artboards.map((a) => a.name) : [],
        preview: board ? !!board.previewSrc : false,
        previewType: board ? (board.previewSrc || "").slice(0, 22) : "",
        text: text && text.text ? text.text.content : "",
        textSize: text && text.text ? text.text.size : 0,
        dialogHidden: document.getElementById('pjUploadDialog').hidden,
        error: document.getElementById('pjUploadError').textContent,
        calls: (window.__lanhuCalls || []).map((c) => c.op),
        attempts: window.__lanhuAttempts || {},
        warnings: design ? design.warnings : "",
        sectorTree: (() => {
          const byName = (name) => Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.querySelector('.pj-group-name') && r.querySelector('.pj-group-name').textContent === name);
          const base = byName('基础页面');
          const sector = byName('详情页');
          return {
            designFolder: !!byName('蓝湖测试项目（蓝湖）'),
            baseTop: !!base && base.closest('.pj-group').parentElement.id === 'pjTreeScroll',
            sectorNested: !!sector && !!sector.closest('.pj-group').parentElement.closest('.pj-group'),
            sectorBoards: sector ? sector.closest('.pj-group').querySelectorAll('.pj-board-item').length : 0
          };
        })(),
        errors: ${JSON.stringify(errors)}
      };
    })()`);
    console.log(JSON.stringify(result, null, 2));

    /* Migration assistant: compare the Lanhu project with what is already in
       Lantu, select the changed board, and import only that one. */
    const migration = await ev(`(async () => {
      document.querySelector('[data-tool="image"]').click();
      await new Promise(function (r) { setTimeout(r, 300); });
      document.querySelector('[data-import-mode="lanhu"]').click();
      await new Promise(function (r) { setTimeout(r, 150); });
      const url = document.getElementById('pjLanhuUrl');
      url.value = 'https://lanhuapp.com/web/#/item/project/stage?tid=t&pid=p';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      const cookie = document.getElementById('pjLanhuCookie');
      cookie.value = 'SESSION=abcdefghijklmnop';
      cookie.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjLanhuDiffBtn').click();
      await new Promise(function (r) { setTimeout(r, 800); });
      const panel = document.getElementById('pjLanhuDiff');
      const summary = document.getElementById('pjLanhuDiffSummary').textContent;
      const rows = Array.from(document.querySelectorAll('.pj-lanhu-row')).map(function (row) {
        return {
          text: row.innerText.replace(/\\s+/g, ' ').trim(),
          checked: row.querySelector('input').checked,
          cls: row.className
        };
      });
      const start = document.getElementById('pjUploadStart');
      const beforeStart = { text: start.textContent, disabled: start.disabled };
      start.click();
      await new Promise(function (r) { setTimeout(r, 3200); });
      const designs = Object.values(window.__DI_DESIGNS || {}).filter(function (d) { return d.format === 'lanhu'; });
      const latest = designs[designs.length - 1];
      return {
        panelHidden: panel.hidden,
        summary: summary,
        rows: rows,
        beforeStart: beforeStart,
        afterBoards: latest ? latest.artboards.length : 0,
        afterNames: latest ? latest.artboards.map(function (a) { return a.name; }) : [],
        dialogHidden: document.getElementById('pjUploadDialog').hidden,
        errors: ${JSON.stringify(errors)}
      };
    })()`);
    console.log(JSON.stringify({ migration }, null, 2));

    /* Cancel a slow import: it must stop quickly, keep the already imported
       design untouched, and close the dialog with a clear message. */
    const canceled = await ev(`(async () => {
      window.__cancelCalls = 0;
      window.YTCloud.lanhuProject = function () {
        return Promise.resolve({
          project: { id: "lanhu-project", teamId: "t", name: "蓝湖测试项目" },
          designs: Array.from({ length: 8 }, (_, i) => ({ id: "c" + i, name: "慢图" + i, width: 375, height: 812, url: "https://cdn.lanhuapp.com/c" + i + ".png" })),
          truncated: 0
        });
      };
      window.YTCloud.lanhuDesign = function () {
        window.__cancelCalls += 1;
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve({ schema: { children: [
              { type: "lanhutext", props: { style: { left: 0, top: 0, width: 50, height: 20, fontSize: 12 } }, data: { value: "慢" } }
            ] } });
          }, 350);
        });
      };
      document.querySelector('[data-tool="image"]').click();
      await new Promise(function (r) { setTimeout(r, 300); });
      document.querySelector('[data-import-mode="lanhu"]').click();
      await new Promise(function (r) { setTimeout(r, 150); });
      const url = document.getElementById('pjLanhuUrl');
      url.value = 'https://lanhuapp.com/web/#/item/project/stage?tid=t&pid=p';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjUploadStart').click();
      await new Promise(function (r) { setTimeout(r, 900); });
      document.getElementById('pjUploadCancel').click();
      const labelDuring = document.getElementById('pjUploadCancel').textContent;
      await new Promise(function (r) { setTimeout(r, 1600); });
      const designs = Object.values(window.__DI_DESIGNS || {}).filter(function (d) { return d.format === "lanhu"; });
      return {
        hidden: document.getElementById('pjUploadDialog').hidden,
        labelDuring: labelDuring,
        labelAfter: document.getElementById('pjUploadCancel').textContent,
        calls: window.__cancelCalls,
        lanhuDesigns: designs.length,
        boards: designs[0] ? designs[0].artboards.length : 0,
        toast: document.getElementById('pjToast').textContent
      };
    })()`);
    console.log(JSON.stringify(canceled, null, 2));

    const checks = [
      [result.found, "a Lanhu design lands in the project"],
      [result.name === "蓝湖测试项目（蓝湖）", "the group carries the Lanhu project name"],
      [result.boards === 2 && result.boardNames.join(",") === "首页,详情", "every design becomes an artboard"],
      [result.preview && /^(data:image\/|blob:)/.test(result.previewType), "the preview image is embedded"],
      [result.text === "蓝湖标题" && result.textSize === 22, "text layers keep their content and size"],
      [result.calls.join(",").indexOf("project,design,image,design,image") === 0, "the import follows the Lanhu API order"],
      [result.boards === 2 && result.attempts["12"] === 2, "a throttled board is retried and kept"],
      [result.warnings.indexOf("读取失败") === -1, "a successful retry leaves no failure warning"],
      [!result.sectorTree.designFolder && result.sectorTree.baseTop && result.sectorTree.sectorNested && result.sectorTree.sectorBoards === 1, "the Lanhu folders form the left-tree hierarchy at the top, without a folder repeating the design's name"],
      [canceled.labelDuring.indexOf("正在停止") > -1, "the cancel button turns into a stopping state"],
      [canceled.hidden && canceled.calls < 8, "stopping ends the import early"],
      [canceled.lanhuDesigns === 1 && canceled.boards === 2, "a canceled import leaves the existing design untouched"],
      [canceled.toast.indexOf("已取消导入") > -1, "the dialog reports the cancel"],
      [migration.panelHidden === false && /变化 1/.test(migration.summary) && /未变 1/.test(migration.summary), "the migration diff counts changed and unchanged boards"],
      [migration.rows.length === 2 && migration.rows.some((row) => row.cls.indexOf("is-changed") > -1 && row.checked), "the changed board is selected by default"],
      [migration.beforeStart.text.indexOf("1") > -1 && migration.beforeStart.disabled === false, "the start button imports the selected board"],
      [migration.afterBoards === 2 && migration.afterNames.join(",") === "首页,详情", "the selected board is merged and the other board is kept"],
      [migration.errors.length === 0, "no page errors during migration"],
      [result.dialogHidden && !result.error, "the dialog closes without an error"],
      [result.errors.length === 0, "no page errors"]
    ];
    checks.forEach((c) => console.log((c[0] ? "ok   - " : "FAIL - ") + c[1]));
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "lanhu-import.png"), Buffer.from(shot.result.data, "base64"));
    fs.writeFileSync(path.join(outDir, "lanhu-import.json"), JSON.stringify({ result, migration, canceled, checks }, null, 2));
    process.exitCode = checks.every((c) => c[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
