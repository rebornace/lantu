/* End-to-end check of the Figma link import with a mocked Figma REST API.
   Proves the dialog -> fetch -> converter -> board/layer rendering path works
   without needing a real token. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9799;
const key = "MockFigKey123";
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-figurl-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });
function getJson(p) { return new Promise((res, rej) => { http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej); }); }
(async () => {
  let page;
  for (let i = 0; i < 60; i += 1) { try { const pages = await getJson("/json/list"); page = pages.find((x) => x.type === "page"); if (page) break; } catch (e) {} await new Promise((r) => setTimeout(r, 200)); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };
  async function shot(name) { const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(r.result.data, "base64")); }
  await send("Runtime.enable");
  await send("Page.enable");
  await new Promise((r) => setTimeout(r, 1200));

  const white = { r: 1, g: 1, b: 1, a: 1 };
  const blue = { r: 0x28 / 255, g: 0x78 / 255, b: 1, a: 1 };
  const frame = {
    id: "1:1", type: "FRAME", name: "登录页", absoluteBoundingBox: { x: 0, y: 0, width: 375, height: 812 },
    fills: [{ type: "SOLID", color: white }], clipsContent: true,
    children: [{
      id: "1:2", type: "RECTANGLE", name: "主按钮", absoluteBoundingBox: { x: 24, y: 600, width: 327, height: 50 },
      fills: [{ type: "SOLID", color: blue }], cornerRadius: 25,
      effects: [{ type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.15 }, offset: { x: 0, y: 6 }, radius: 12, spread: 0 }]
    }, {
      id: "1:3", type: "TEXT", name: "标题", absoluteBoundingBox: { x: 24, y: 96, width: 327, height: 44 },
      characters: "欢迎回来", fills: [{ type: "SOLID", color: { r: 0x1f / 255, g: 0x21 / 255, b: 0x26 / 255, a: 1 } }],
      style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 32, lineHeightPx: 44, textAlignHorizontal: "LEFT" }
    }, {
      id: "1:4", type: "VECTOR", name: "返回图标", absoluteBoundingBox: { x: 24, y: 24, width: 24, height: 24 }, fills: []
    }, {
      id: "1:5", type: "RECTANGLE", name: "头像", absoluteBoundingBox: { x: 24, y: 200, width: 80, height: 80 },
      fills: [{ type: "IMAGE", imageRef: "img-ref-1", scaleMode: "FILL", imageTransform: [[1, 0, 0], [0, 1, 0]] }]
    }, {
      id: "1:6", type: "TEXT", name: "雅黑正文", absoluteBoundingBox: { x: 24, y: 380, width: 327, height: 24 },
      characters: "微软雅黑",
      fills: [{ type: "SOLID", color: { r: 0x1f / 255, g: 0x21 / 255, b: 0x26 / 255, a: 1 } }],
      style: { fontFamily: "Microsoft YaHei", fontWeight: 400, fontSize: 16, lineHeightPx: 24, textAlignHorizontal: "LEFT" }
    }, {
      id: "1:7", type: "TEXT", name: "重复标题", absoluteBoundingBox: { x: 24, y: 430, width: 327, height: 44 },
      characters: "欢迎回来",
      fills: [{ type: "SOLID", color: { r: 0x1f / 255, g: 0x21 / 255, b: 0x26 / 255, a: 1 } }],
      style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 32, lineHeightPx: 44, textAlignHorizontal: "LEFT" }
    }]
  };
  const fileMeta = {
    name: "演示 Figma 文件",
    document: { id: "0:0", type: "DOCUMENT", children: [{
      id: "0:1", type: "CANVAS", name: "页面 1",
      children: [{ id: "1:1", type: "FRAME", name: "登录页", absoluteBoundingBox: frame.absoluteBoundingBox }]
    }] }
  };
  const imageData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const rasterData = imageData;

  const mock = `(() => {
    const key = ${JSON.stringify(key)};
    const fileMeta = ${JSON.stringify(fileMeta)};
    const frame = ${JSON.stringify(frame)};
    const image = ${JSON.stringify(imageData)};
    const raster = ${JSON.stringify(rasterData)};
    window.__figCalls = [];
    window.fetch = function (url, options) {
      const u = String(url);
      window.__figCalls.push(u);
      const respond = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      if (u.indexOf('/v1/files/' + key + '?depth=2') > -1) return respond(fileMeta);
      if (u.indexOf('/v1/files/' + key + '/nodes') > -1) return respond({ nodes: { '1:1': { document: frame } } });
      if (u.indexOf('/v1/files/' + key + '/images') > -1) return respond({ meta: { images: { 'img-ref-1': image } } });
      if (u.indexOf('/v1/images/' + key) > -1) return respond({ images: { '1:4': raster, '1:3': raster, '1:6': raster, '1:7': raster } });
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
    input.value = 'https://www.figma.com/design/${key}/Demo-File';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('pjUploadStart').click();
  })()`);
  await new Promise((r) => setTimeout(r, 2600));
  const result = await ev(`(() => {
    const screens = Array.from(document.querySelectorAll('.pj-imported'));
    const screen = screens[screens.length - 1];
    const textLayer = screen && screen.querySelector('.pj-di-text');
    const vector = screen && screen.querySelector('.pj-di-vector, [data-spec-kind="vector"]');
    const images = screen ? screen.querySelectorAll('.pj-di-image img').length : 0;
    const byName = (name) => screen ? Array.from(screen.querySelectorAll('.pj-di-layer')).find((el) => el.getAttribute('data-spec-name') === name) : null;
    const title = byName('标题');
    const yahei = byName('雅黑正文');
    const repeat = byName('重复标题');
    return {
      dialogHidden: document.getElementById('pjUploadDialog').hidden,
      toast: (document.getElementById('pjToast') || {}).textContent || '',
      screens: screens.length,
      boardW: screen ? Math.round(screen.getBoundingClientRect().width) : 0,
      text: textLayer ? textLayer.textContent : '',
      textSize: textLayer ? getComputedStyle(textLayer).fontSize : '',
      textColor: textLayer ? getComputedStyle(textLayer).color : '',
      titlePicture: title ? title.querySelectorAll('img.pj-di-text-image').length : 0,
      titleData: title && title.__diLayer ? title.__diLayer.text.content : '',
      repeatPicture: repeat ? repeat.querySelectorAll('img.pj-di-text-image').length : 0,
      repeatSharesPicture: Boolean(title && repeat && title.__diLayer && repeat.__diLayer &&
        title.__diLayer.textSrc && title.__diLayer.textSrc === repeat.__diLayer.textSrc),
      yaheiText: yahei ? yahei.textContent : '',
      yaheiPicture: yahei ? yahei.querySelectorAll('img.pj-di-text-image').length : 0,
      hasVector: !!vector,
      images: images,
      calls: window.__figCalls,
      textIds: window.__figCalls.filter((u) => u.indexOf('/images/' + ${JSON.stringify(key)}) > -1)
        .map((u) => (u.match(/ids=([^&]+)/) || [])[1] || '').filter(Boolean),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: innerWidth,
      error: document.getElementById('pjUploadError').textContent
    };
  })()`);
  await shot("figma-link-flow");
  const out = { result };
  const failed = !result.dialogHidden || result.toast.indexOf('画板') === -1 || result.screens < 1 ||
    result.titleData !== '欢迎回来' || result.titlePicture !== 1 || result.repeatPicture !== 1 ||
    !result.repeatSharesPicture || result.yaheiText !== '微软雅黑' || result.yaheiPicture !== 0 ||
    !result.textIds.some((v) => v.indexOf('1%3A3') > -1) ||
    result.textIds.some((v) => v.indexOf('1%3A6') > -1 || v.indexOf('1%3A7') > -1) ||
    result.textSize !== '32px' || result.textColor !== 'rgb(31, 33, 38)' ||
    !result.hasVector || result.images < 1 ||
    !result.calls.some((u) => u.indexOf('/nodes') > -1) ||
    !result.calls.some((u) => u.indexOf('/images/' + key) > -1) ||
    result.scrollWidth > result.innerWidth + 1 || result.error;
  out.passed = !failed;
  fs.writeFileSync(path.join(outDir, "figma-link-flow.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  child.kill();
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
})();
