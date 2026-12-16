/* Reproduces the case the person reported: a Figma file link whose
   node-id points at a page (0:1). The old importer asked Figma for that
   page, got a CANVAS node with no box, made zero artboards, closed the
   dialog and left the previous design on the canvas. It must now import
   the page's boards. Also covers a selected section and a selected layer. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const key = "PageFigKey123";
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

function getJson(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path: p }, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}

const white = { r: 1, g: 1, b: 1, a: 1 };
const blue = { r: 0x28 / 255, g: 0x78 / 255, b: 1, a: 1 };
const ink = { r: 0x1f / 255, g: 0x21 / 255, b: 0x26 / 255, a: 1 };

function frame(id, name, x, title) {
  return {
    id, type: "FRAME", name, absoluteBoundingBox: { x, y: 0, width: 375, height: 812 },
    fills: [{ type: "SOLID", color: white }], clipsContent: true,
    children: [
      {
        id: id + "1", type: "RECTANGLE", name: "主按钮",
        absoluteBoundingBox: { x: x + 24, y: 600, width: 327, height: 50 },
        fills: [{ type: "SOLID", color: blue }], cornerRadius: 25
      },
      {
        id: id + "2", type: "TEXT", name: "标题",
        absoluteBoundingBox: { x: x + 24, y: 96, width: 327, height: 44 },
        characters: title, fills: [{ type: "SOLID", color: ink }],
        style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 32, lineHeightPx: 44, textAlignHorizontal: "LEFT" }
      },
      {
        /* The mocked renderer never returns this one, so the board must
           fall back to a full-board picture instead of showing a hole. */
        id: id + "4", type: "VECTOR", name: "图标",
        absoluteBoundingBox: { x: x + 24, y: 200, width: 24, height: 24 }, fills: []
      }
    ]
  };
}

const login = frame("1:1", "登录页", 0, "欢迎回来");
const feed = frame("1:2", "首页 - 推荐", 480, "今日推荐");
const section = {
  id: "5:5", type: "SECTION", name: "整组画板", absoluteBoundingBox: { x: -20, y: -20, width: 900, height: 880 },
  children: [login, feed]
};
const text = {
  id: "1:3", type: "TEXT", name: "一段文字", absoluteBoundingBox: { x: 10, y: 10, width: 100, height: 20 },
  characters: "图层", fills: [{ type: "SOLID", color: ink }],
  style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 14, lineHeightPx: 20 }
};
const page = {
  id: "0:1", type: "CANVAS", name: "页面 1",
  children: [login, feed]
};
const fileMeta = {
  name: "页面链接测试",
  document: {
    id: "0:0", type: "DOCUMENT", children: [{
      id: "0:1", type: "CANVAS", name: "页面 1",
      children: [
        { id: "1:1", type: "FRAME", name: "登录页", absoluteBoundingBox: login.absoluteBoundingBox },
        { id: "1:2", type: "FRAME", name: "首页 - 推荐", absoluteBoundingBox: feed.absoluteBoundingBox }
      ]
    }]
  }
};
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
/* 1x1 transparent PNG used as the "full board picture" fallback. */
const clearPng = png;

async function runCase(name, link, nodeId, nodeDocument, expectBoards) {
  const port = 9800 + Math.floor(Math.random() * 500);
  const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
    "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-figpage-${Date.now()}-${Math.random()}`,
    "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });
  try {
    let target;
    for (let i = 0; i < 60; i += 1) {
      try { target = (await getJson(port, "/json/list")).find((x) => x.type === "page"); if (target) break; } catch (e) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expr) => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await new Promise((r) => setTimeout(r, 1200));

    const mock = `(() => {
      const key = ${JSON.stringify(key)};
      const fileMeta = ${JSON.stringify(fileMeta)};
      const login = ${JSON.stringify(login)};
      const feed = ${JSON.stringify(feed)};
      const section = ${JSON.stringify(section)};
      const text = ${JSON.stringify(text)};
      const page = ${JSON.stringify(page)};
      const nodeDoc = ${JSON.stringify(nodeDocument || null)};
      const png = ${JSON.stringify(png)};
      const clearPng = ${JSON.stringify(clearPng)};
      window.__figCalls = [];
      window.fetch = function (url) {
        const u = String(url);
        window.__figCalls.push(u);
        const respond = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        if (u.indexOf('/v1/files/' + key + '?depth=2') > -1) return respond(fileMeta);
        if (u.indexOf('/nodes') > -1) {
          const ids = decodeURIComponent((u.match(/ids=([^&]+)/) || [])[1] || '').split(',');
          const nodes = {};
          ids.forEach((nid) => {
            if (nid === '0:1') nodes[nid] = { document: page };
            else if (nid === '5:5') nodes[nid] = { document: section };
            else if (nid === '1:3') nodes[nid] = { document: text };
            else if (nid === '1:1') nodes[nid] = { document: login };
            else if (nid === '1:2') nodes[nid] = { document: feed };
          });
          if (nodeDoc) nodes[${JSON.stringify(nodeId)}] = { document: nodeDoc };
          return respond({ nodes });
        }
        if (u.indexOf('/files/' + key + '/images') > -1) return respond({ meta: { images: {} } });
        if (u.indexOf('/images/' + key) > -1) {
          const ids = decodeURIComponent((u.match(/ids=([^&]+)/) || [])[1] || '').split(',');
          const images = {};
          if (ids.indexOf('1:1') > -1) images['1:1'] = clearPng;
          if (ids.indexOf('1:2') > -1) images['1:2'] = clearPng;
          return respond({ images });
        }
        return respond({ error: true });
      };
      return true;
    })()`;
    await ev(mock);
    await ev(`document.querySelector('[data-tool="image"]').click()`);
    await new Promise((r) => setTimeout(r, 250));
    await ev(`(() => {
      document.getElementById('pjFigmaToken').value = 'figd_mocktoken';
      const input = document.getElementById('pjFigmaUrl');
      input.value = ${JSON.stringify(link)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjUploadStart').click();
    })()`);
    await new Promise((r) => setTimeout(r, 2600));
    const result = await ev(`(() => {
      const screens = Array.from(document.querySelectorAll('.pj-imported'));
      const designs = Object.values(window.__DI_DESIGNS || {});
      const latest = designs[designs.length - 1] || {};
      const boards = (latest.artboards || []).map((b) => b.name);
      const first = screens[0];
      const backdrop = first ? first.querySelector('[data-di-index="0"]') : null;
      return {
        dialogHidden: document.getElementById('pjUploadDialog').hidden,
        toast: (document.getElementById('pjToast') || {}).textContent || '',
        screens: (latest.artboards || []).length,
        visible: screens.length,
        names: boards,
        titles: screens.map((s) => (s.querySelector('.pj-di-text') || {}).textContent || ''),
        preview: !!(latest.artboards && latest.artboards[0] && latest.artboards[0].previewSrc),
        previewBg: first ? getComputedStyle(first).backgroundImage : '',
        backdropOpacity: backdrop ? getComputedStyle(backdrop).opacity : '',
        specOpen: !document.getElementById('pjSpec').hidden,
        stageVisible: document.getElementById('pjWorld').style.display !== 'none',
        calls: window.__figCalls,
        error: document.getElementById('pjUploadError').textContent
      };
    })()`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "figma-page-" + name + ".png"), Buffer.from(shot.result.data, "base64"));

    let reload = null;
    if (name === "page") {
      await send("Page.reload", { ignoreCache: true });
      await new Promise((r) => setTimeout(r, 2200));
      reload = await ev(`(() => {
        const designs = Object.values(window.__DI_DESIGNS || {});
        const latest = designs[designs.length - 1] || {};
        const screens = Array.from(document.querySelectorAll('.pj-imported'));
        const r = screens[0] ? screens[0].getBoundingClientRect() : null;
        return {
          boards: (latest.artboards || []).length,
          names: (latest.artboards || []).map((b) => b.name),
          screens: screens.length,
          visible: !!(r && r.width > 20 && r.height > 20),
          specOpen: !document.getElementById('pjSpec').hidden
        };
      })()`);
    }

    let phone = null;
    if (name === "page") {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await new Promise((r) => setTimeout(r, 900));
      phone = await ev(`(() => {
        const screen = document.querySelector('.pj-imported');
        const r = screen ? screen.getBoundingClientRect() : null;
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: innerWidth,
          specOpen: !document.getElementById('pjSpec').hidden,
          screenVisible: !!(r && r.width > 20 && r.height > 20),
          screenW: r ? Math.round(r.width) : 0
        };
      })()`);
      const phoneShot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(outDir, "figma-page-page-390.png"), Buffer.from(phoneShot.result.data, "base64"));
    }
    const out = { name, link, expectBoards, result, reload, phone };
    const desktopOk = result.dialogHidden && result.screens === expectBoards &&
      result.visible === expectBoards && result.specOpen === false && result.stageVisible &&
      result.toast.indexOf(expectBoards + " 张画板") > -1 && !result.error &&
      result.names.length === expectBoards &&
      result.preview && result.previewBg.indexOf("data:image") > -1 && result.backdropOpacity === "0";
    const reloadOk = !reload || (reload.boards === expectBoards && reload.visible && reload.screens > 0);
    const phoneOk = !phone || (phone.scrollWidth <= phone.innerWidth + 1 && phone.screenVisible);
    out.passed = desktopOk && reloadOk && phoneOk;
    return out;
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
}

(async () => {
  const results = [];
  results.push(await runCase("page", `https://www.figma.com/design/${key}/Demo?node-id=0-1`, "0:1", null, 2));
  results.push(await runCase("section", `https://www.figma.com/design/${key}/Demo?node-id=5-5`, "5:5", section, 2));
  results.push(await runCase("layer", `https://www.figma.com/design/${key}/Demo?node-id=1-3`, "1:3", text, 2));
  const failed = results.filter((r) => !r.passed);
  fs.writeFileSync(path.join(outDir, "figma-page-link.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.map((r) => ({ name: r.name, passed: r.passed, screens: r.result.screens, toast: r.result.toast, error: r.result.error, names: r.result.names })), null, 2));
  if (failed.length) process.exit(1);
})();
