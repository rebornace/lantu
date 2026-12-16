/* A design imported by an older Figma-link parser must be read again from
   the same address on the next visit (when a token is remembered), so the
   improved rendering shows up without pasting the link a second time. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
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

const key = "UpgradeFigKey42";
const white = { r: 1, g: 1, b: 1, a: 1 };
const ink = { r: 0.12, g: 0.13, b: 0.15, a: 1 };
const board = {
  id: "1:1", type: "FRAME", name: "旧版画板",
  absoluteBoundingBox: { x: 0, y: 0, width: 375, height: 300 },
  fills: [{ type: "SOLID", color: white }],
  children: [{
    id: "1:2", type: "TEXT", name: "标题",
    absoluteBoundingBox: { x: 24, y: 40, width: 200, height: 30 },
    characters: "旧版", fills: [{ type: "SOLID", color: ink }],
    style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 24, lineHeightPx: 30 }
  }]
};
const fileMeta = {
  name: "升级测试",
  document: { id: "0:0", type: "DOCUMENT", children: [{ id: "0:1", type: "CANVAS", name: "页面 1", children: [board] }] }
};
const mockSource = `(() => {
  const key = ${JSON.stringify(key)};
  const fileMeta = ${JSON.stringify(fileMeta)};
  const board = ${JSON.stringify(board)};
  window.__figCalls = [];
  window.fetch = function (url) {
    const u = String(url);
    window.__figCalls.push(u);
    const respond = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    if (u.indexOf('/v1/files/' + key + '?depth=2') > -1) return respond(fileMeta);
    if (u.indexOf('/nodes') > -1) return respond({ nodes: { '1:1': { document: board } } });
    if (u.indexOf('/files/' + key + '/images') > -1) return respond({ meta: { images: {} } });
    if (u.indexOf('/images/' + key) > -1) return respond({ images: {} });
    return respond({ error: true });
  };
})();`;

(async () => {
  const port = 9700 + Math.floor(Math.random() * 200);
  const child = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
    "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\chrome-upgrade-${Date.now()}`,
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
    await new Promise((r) => setTimeout(r, 1400));
    await send("Page.addScriptToEvaluateOnNewDocument", { source: mockSource });

    /* First visit: import through the dialog, then pretend the stored copy
       came from the old parser. */
    await ev(mockSource);
    await ev(`document.querySelector('[data-tool="image"]').click()`);
    await new Promise((r) => setTimeout(r, 250));
    await ev(`(() => {
      document.getElementById('pjFigmaToken').value = 'figd_mocktoken';
      const input = document.getElementById('pjFigmaUrl');
      input.value = 'https://www.figma.com/design/${key}/Demo';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjUploadStart').click();
    })()`);
    await new Promise((r) => setTimeout(r, 2600));
    const imported = await ev(`(() => {
      const designs = Object.values(window.__DI_DESIGNS || {});
      return {
        designs: designs.map((d) => ({ id: d.id, boards: d.artboards.length, version: d.figma && d.figma.parserVersion, name: d.fileName })),
        expected: window.FIGURL && window.FIGURL.version
      };
    })()`);
    await ev(`(async () => {
      const designs = Object.values(window.__DI_DESIGNS || {});
      designs.forEach((d) => { if (d.figma) d.figma.parserVersion = 1; });
      await window.DI.save('demo-project', designs);
      return designs.length;
    })()`);

    /* Second visit: the upgrade must re-read the file by itself. */
    await send("Page.reload", { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 6000));
    const after = await ev(`(() => {
      const designs = Object.values(window.__DI_DESIGNS || {});
      return {
        designs: designs.map((d) => ({ boards: d.artboards.length, version: d.figma && d.figma.parserVersion, name: d.fileName })),
        calls: (window.__figCalls || []).filter((u) => u.indexOf('/nodes') > -1).length,
        screens: document.querySelectorAll('.pj-imported').length,
        text: Array.from(document.querySelectorAll('.pj-di-text')).map((el) => el.textContent),
        errors: Array.from(document.querySelectorAll('.pj-toast')).map((el) => el.textContent)
      };
    })()`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "figma-upgrade.png"), Buffer.from(shot.result.data, "base64"));
    const out = { imported, after };
    fs.writeFileSync(path.join(outDir, "figma-upgrade.json"), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));

    const ok = imported.designs.length === 1 && imported.designs[0].version === imported.expected &&
      after.designs.length === 1 && after.designs[0].version === imported.expected &&
      after.designs[0].boards === 1 && after.calls > 0 && after.screens === 1;
    console.log(ok ? "ok - old Figma-link design was upgraded in place" : "FAIL - upgrade did not happen");
    if (!ok) process.exit(1);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
})();
