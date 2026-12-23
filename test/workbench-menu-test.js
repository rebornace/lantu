/* Workbench project card menu: open, rename, move to a folder, delete, and
   the local edits surviving a reload. Runs against the built site in Edge. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9788 + Math.floor(Math.random() * 20);
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-wb-menu-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item"], { stdio: "ignore" });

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
  const results = {};
  try {
    let page;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((x) => x.type === "page"); } catch (e) {}
      if (!page) await new Promise((r) => setTimeout(r, 200));
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const pageErrors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.exceptionThrown") {
        const detail = m.params.exceptionDetails || {};
        pageErrors.push((detail.exception && detail.exception.description) || detail.text || "exception");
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
    await sleep(1300);

    const cardName = "蓝兔 App 6.0 设计";
    const findCard = `Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf(${JSON.stringify(cardName)}) > -1)`;

    results.before = await ev(`(() => {
      const card = ${findCard};
      return { found: !!card, name: card ? card.querySelector('.wb-card-name').textContent : '' };
    })()`);

    /* 1. The more button opens a real menu. */
    await ev(`(() => {
      const card = ${findCard};
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(250);
    results.menu = await ev(`(() => {
      const menu = document.getElementById('wbCardMenu');
      return {
        open: !!menu && !menu.hidden,
        items: menu ? Array.from(menu.querySelectorAll('[data-wb-card-action]')).map(b => b.textContent.trim()) : []
      };
    })()`);
    const menuShot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "workbench-menu-open.png"), Buffer.from(menuShot.result.data, "base64"));

    /* 2. Rename. */
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="rename"]').click()`);
    await sleep(250);
    results.renameDialog = await ev(`(() => {
      const input = document.getElementById('wbRenameInput');
      return { open: !!input, value: input ? input.value : '' };
    })()`);
    await ev(`(() => {
      const input = document.getElementById('wbRenameInput');
      input.value = '品牌组件库（改）';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-wb-dialog-ok]').click();
      return true;
    })()`);
    await sleep(400);
    results.renamed = await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('品牌组件库（改）') > -1);
      return {
        onScreen: !!card,
        stored: (JSON.parse(localStorage.getItem('yt_project_edits') || '{}')['app-design'] || {}).name || ''
      };
    })()`);

    /* 3. Move to All files; the local fallback has no server folder list. */
    await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('品牌组件库（改）') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="move"]').click()`);
    await sleep(200);
    await ev(`(() => {
      const select = document.getElementById('wbMoveSelect');
      select.value = 'all';
      document.querySelector('[data-wb-dialog-ok]').click();
      return true;
    })()`);
    await sleep(350);
    results.moved = await ev(`(() => {
      const edit = JSON.parse(localStorage.getItem('yt_project_edits') || '{}')['app-design'] || {};
      return { stored: edit.folder || '' };
    })()`);
    await sleep(250);
    results.inAll = await ev(`Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('品牌组件库（改）') > -1)`);

    /* 4. Rename survives a reload. */
    await send("Page.reload", { ignoreCache: true });
    await sleep(1800);
    results.afterReload = await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('品牌组件库（改）') > -1);
      const original = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf(${JSON.stringify(cardName)}) > -1);
      return { renamed: !!card, original: !!original };
    })()`);

    /* 5. Delete, then reload: the card stays gone. */
    await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('品牌组件库（改）') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="delete"]').click()`);
    await sleep(250);
    results.deleteDialog = await ev(`!!document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]')`);
    await ev(`document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click()`);
    await sleep(400);
    results.afterDelete = await ev(`!Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('品牌组件库（改）') > -1)`);
    await send("Page.reload", { ignoreCache: true });
    await sleep(1800);
    results.goneAfterReload = await ev(`!Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('品牌组件库（改）') > -1)`);

    /* 6. A cloud project gets the extra actions, and they call the server
       client instead of only changing the screen. */
    await ev(`(() => {
      window.__cloudCalls = [];
      var cloud = window.YTCloud;
      cloud.status = function () { return { online: true }; };
      cloud.updateProject = function (pid, patch) {
        window.__cloudCalls.push({ op: 'update', pid: pid, patch: patch });
        var project = window.WB_PROJECTS.find(function (p) { return p.id === pid; });
        if (project && patch.name) project.name = patch.name;
        return Promise.resolve(project || {});
      };
      cloud.deleteProject = function (pid) {
        window.__cloudCalls.push({ op: 'delete', pid: pid });
        return Promise.resolve({ ok: true });
      };
      var project = window.WB_PROJECTS.find(function (p) { return p.name.indexOf('官网 2.0 改版') > -1; });
      project.cloud = true;
      return true;
    })()`);
    await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('官网 2.0 改版') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(250);
    results.cloudMenu = await ev(`Array.from(document.querySelectorAll('#wbCardMenu [data-wb-card-action]')).map(b => b.textContent.trim())`);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="rename"]').click()`);
    await sleep(200);
    await ev(`(() => {
      document.getElementById('wbRenameInput').value = '官网 2.0 改版（云）';
      document.querySelector('[data-wb-dialog-ok]').click();
      return true;
    })()`);
    await sleep(350);
    results.cloudRename = await ev(`(() => {
      const call = (window.__cloudCalls || []).filter(c => c.op === 'update')[0] || {};
      return {
        called: (call.patch || {}).name || '',
        onScreen: Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('官网 2.0 改版（云）') > -1)
      };
    })()`);
    await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('官网 2.0 改版（云）') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="delete"]').click()`);
    await sleep(200);
    results.cloudDeleteDialog = await ev(`!!document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]')`);
    await ev(`document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click()`);
    await sleep(350);
    results.cloudDelete = await ev(`(() => ({
      called: (window.__cloudCalls || []).some(c => c.op === 'delete'),
      gone: !Array.from(document.querySelectorAll('.wb-card-name')).some(n => n.textContent.indexOf('官网 2.0 改版（云）') > -1)
    }))()`);

    /* 8. "Share project" lands on the project page with the share dialog open. */
    await ev(`(() => {
      window.WB_PROJECTS.forEach(function (project) { project.cloud = true; });
      document.querySelector('[data-tab="all"]').click();
      return true;
    })()`);
    await sleep(250);
    await ev(`(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('设计系统组件库') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="share"]').click()`);
    await sleep(1400);
    results.share = await ev(`(() => {
      const dialog = document.getElementById('pjShareDialog');
      return {
        hash: location.hash,
        project: !document.getElementById('projectPage').hidden,
        dialog: !!dialog && !dialog.hidden,
        workbench: !document.getElementById('workbench').hidden,
        body: document.body.className
      };
    })()`);
    await ev(`(() => {
      const close = document.querySelector('#pjShareDialog [data-share-close]');
      if (close) close.click();
      location.hash = '#/item';
      return true;
    })()`);
    await sleep(500);

    /* 9. Copy link and open in a new tab use the project address. */
    await ev(`(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: function (text) { window.__copied = String(text); return Promise.resolve(); } }
      });
      window.__opened = [];
      window.open = function (url) { window.__opened.push(String(url)); return null; };
      return true;
    })()`);
    const openCardMenu = `(() => {
      const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('设计系统组件库') > -1);
      card.querySelector('[data-card-more]').click();
      return true;
    })()`;
    await ev(openCardMenu);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="copy-link"]').click()`);
    await sleep(300);
    results.copy = await ev(`({ copied: window.__copied || '', toast: document.getElementById('wbToast').textContent })`);
    await ev(openCardMenu);
    await sleep(200);
    await ev(`document.querySelector('#wbCardMenu [data-wb-card-action="open-tab"]').click()`);
    await sleep(300);
    results.openTab = await ev(`(window.__opened || [])[0] || ''`);

    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "workbench-menu.png"), Buffer.from(shot.result.data, "base64"));

      const expected = ["新标签页打开", "收藏项目", "重命名", "复制项目", "项目设置", "分享项目", "复制链接", "移动至文件夹", "删除"];
      const checks = [
      [results.before.found, "the card is on the workbench"],
      [results.menu.open, "the more button opens a menu"],
      [JSON.stringify(results.menu.items) === JSON.stringify(expected), "the menu matches the original items and order"],
      [results.renameDialog.open && results.renameDialog.value === cardName, "rename dialog starts with the current name"],
      [results.renamed.onScreen && results.renamed.stored === "品牌组件库（改）", "rename applies and is remembered"],
      [results.moved.stored === "all", "move writes the new folder"],
      [results.inAll, "the card appears in All files"],
      [results.afterReload.renamed && !results.afterReload.original, "rename survives a reload"],
      [results.deleteDialog && results.afterDelete && results.goneAfterReload, "delete removes the card for good"],
      [results.cloudMenu.indexOf("分享项目") > -1 && results.cloudMenu.indexOf("项目设置") > -1, "a cloud project also offers share and settings"],
      [results.cloudRename.called === "官网 2.0 改版（云）" && results.cloudRename.onScreen, "cloud rename calls the server and updates the card"],
      [results.cloudDeleteDialog && results.cloudDelete.called && results.cloudDelete.gone, "cloud delete calls the server and removes the card"],
      [results.share.hash.indexOf("share=1") > -1 && results.share.project && results.share.dialog, "share opens the project share dialog"],
      [results.copy.copied.indexOf("#/item/project/stage") > -1 && results.copy.copied.indexOf("pid=design-system") > -1 && results.copy.toast.indexOf("链接已复制") > -1, "copy link copies the project address"],
      [results.openTab.indexOf("#/item/project/stage") > -1 && results.openTab.indexOf("pid=design-system") > -1, "open in a new tab targets the project"]
    ];
    checks.forEach((c) => console.log((c[0] ? "ok   - " : "FAIL - ") + c[1]));
    fs.writeFileSync(path.join(outDir, "workbench-menu.json"), JSON.stringify({ results, checks, pageErrors }, null, 2));
    process.exitCode = checks.every((c) => c[0]) ? 0 : 1;
  } catch (error) {
    console.error("TEST FAILED", error);
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
