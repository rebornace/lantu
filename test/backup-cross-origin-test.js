/* The whole point of the backup feature: data made at one preview address comes
   back at another. One browser profile, two ports (two origins), a real export
   and a real restore through the UI. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const browser = process.env.BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const root = path.join(__dirname, "..", "dist");
const outDir = path.join(__dirname, "out");
const downloads = path.join(os.tmpdir(), "lantu-backup-dl-" + Date.now());
const profile = path.join(os.tmpdir(), "chrome-backup-" + Date.now());
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(downloads, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon", ".webp": "image/webp" };

function serve(port) {
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent((req.url || "/").split("?")[0].split("#")[0]);
    let file = path.join(root, clean === "/" ? "index.html" : clean);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html");
    const body = fs.readFileSync(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

const crcTable = (() => { const t = []; for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const body = Buffer.concat([Buffer.from(type, "ascii"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0); return Buffer.concat([len, body, crc]); };
function makePng(w, h) {
  const stride = w * 3 + 1; const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y += 1) { raw[y * stride] = 0; for (let x = 0; x < w; x += 1) { const o = y * stride + 1 + x * 3; raw[o] = 0x21; raw[o + 1] = 0x6b; raw[o + 2] = 0xee; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const pngPath = path.join(os.tmpdir(), "lantu-backup-png-" + Date.now() + ".png");
fs.writeFileSync(pngPath, makePng(200, 140));

const debugPort = 9801;
const A = 55401;
const B = 55402;
const child = spawn(browser, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${debugPort}`, "--window-size=1440,900", `--user-data-dir=${profile}`,
  `http://127.0.0.1:${A}/#/item`
], { stdio: "ignore" });

const getJson = (port, p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

(async () => {
  const serverA = await serve(A);
  const serverB = await serve(B);
  const results = {};
  try {
    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson(debugPort, "/json/list")).find((p) => p.type === "page" && p.url.indexOf("127.0.0.1") > -1); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(r.result.data, "base64")); };
    const setFiles = async (selector, files) => {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(300);
    };
    const login = async () => {
      await sleep(1600);
      await ev(`(() => {
        const account = document.getElementById('account');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(account, 'backup@example.com');
        account.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('agreeBox').click();
        document.getElementById('submitAccount').click();
      })()`);
      await sleep(500);
      await ev(`(() => {
        const pwd = document.getElementById('password');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(pwd, 'demo-pass');
        pwd.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('submitPassword').click();
      })()`);
      await sleep(1500);
    };

    await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, eventsEnabled: true }).catch(() => null);

    /* --- 1. make data at address A -------------------------------------- */
    await login();
    await ev(`document.querySelector('[data-add="project"]').click()`);
    await sleep(300);
    await ev(`(() => {
      const el = document.getElementById('wbCreateName');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '备份测试项目');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wbCreateConfirm').click();
    })()`);
    await sleep(1000);
    await ev(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(300);
    await setFiles("#pjFileInput", [pngPath]);
    await ev(`document.getElementById('pjUploadStart').click()`);
    for (let i = 0; i < 120; i += 1) { await sleep(500); if (await ev(`document.getElementById('pjUploadDialog').hidden`)) break; }
    await sleep(1000);
    results.madeAtA = await ev(`({
      origin: location.origin,
      projects: JSON.parse(localStorage.getItem('yt_projects') || '[]').map(p => p.name),
      designKeys: Object.keys(localStorage).filter(k => k.indexOf('yt_designs_') === 0)
    })`);

    /* --- 2. export through the account menu ----------------------------- */
    await ev(`location.hash = '#/item'`);
    await sleep(1200);
    await ev(`document.getElementById('wbAvatar').click()`);
    await sleep(300);
    await ev(`document.getElementById('wbCloudRow').click()`);
    await sleep(800);
    await shot("backup-01-dialog-A");
    await ev(`document.getElementById('wbBackupExport').click()`);
    let file = null;
    for (let i = 0; i < 60 && !file; i += 1) {
      await sleep(300);
      const names = fs.readdirSync(downloads).filter((n) => n.endsWith(".json"));
      if (names.length) file = path.join(downloads, names[0]);
    }
    if (!file) throw new Error("no backup file downloaded");
    await sleep(600);
    const backup = JSON.parse(fs.readFileSync(file, "utf8"));
    results.backupFile = {
      name: path.basename(file),
      bytes: fs.statSync(file).size,
      format: backup.format,
      version: backup.version,
      origin: backup.origin,
      projects: (backup.projects || []).map((p) => p.name),
      designPids: Object.keys(backup.designs || {}),
      designs: Object.keys(backup.designs || {}).reduce((n, k) => n + backup.designs[k].length, 0)
    };
    results.exportStatus = await ev(`document.getElementById('wbBackupStatus').textContent`);
    await shot("backup-02-exported-A");

    /* --- 3. open the same build at a different port --------------------- */
    await send("Page.navigate", { url: `http://127.0.0.1:${B}/#/item` });
    await sleep(2200);
    await login();
    results.atB_before = await ev(`({
      origin: location.origin,
      projects: JSON.parse(localStorage.getItem('yt_projects') || '[]').map(p => p.name),
      cards: Array.from(document.querySelectorAll('.wb-card')).map(c => (c.textContent || '').trim()).filter(t => t.indexOf('备份测试项目') > -1)
    })`);
    await shot("backup-03-empty-B");

    /* --- 4. restore at B through the UI -------------------------------- */
    await ev(`document.getElementById('wbAvatar').click()`);
    await sleep(300);
    await ev(`document.getElementById('wbCloudRow').click()`);
    await sleep(800);
    await setFiles("#wbBackupFile", [file]);
    await sleep(1200);
    results.restoreStatus = await ev(`document.getElementById('wbBackupStatus').textContent`).catch(() => "");
    for (let i = 0; i < 40; i += 1) {
      await sleep(500);
      const ready = await ev(`Boolean(window.LHBackup)`).catch(() => false);
      if (ready && (await ev(`JSON.parse(localStorage.getItem('yt_projects') || '[]').some(p => p.name === '备份测试项目')`))) break;
    }
    results.atB_after = await ev(`({
      origin: location.origin,
      projects: JSON.parse(localStorage.getItem('yt_projects') || '[]').map(p => p.name),
      cards: Array.from(document.querySelectorAll('.wb-card')).map(c => (c.textContent || '').trim()).filter(t => t.indexOf('备份测试项目') > -1),
      designKeys: Object.keys(localStorage).filter(k => k.indexOf('yt_designs_') === 0)
    })`);
    await shot("backup-04-restored-B");

    /* --- 5. the restored project really opens --------------------------- */
    await ev(`(() => { const card = Array.from(document.querySelectorAll('.wb-card')).find(c => (c.textContent || '').indexOf('备份测试项目') > -1); if (card) card.click(); })()`);
    await sleep(2000);
    results.openedAtB = await ev(`({
      page: document.getElementById('projectPage').classList.contains('pj-spec-page') ? 'spec' : 'stage',
      boards: document.querySelectorAll('.pj-screen').length,
      hasImage: Boolean(document.querySelector('.pj-screen img, .pj-screen [data-di-bg], .pj-screen [data-di-asset]'))
    })`);
    await shot("backup-05-opened-B");

    /* --- 6. a file written before the rename still loads; other tags do not */
    results.formatTags = await ev(`(async () => {
      const out = {};
      const cases = [["old", "lanhu-craft-backup"], ["current", "lantu-backup"], ["other", "something-else"]];
      for (const [name, format] of cases) {
        try { await window.LHBackup.merge({ format: format, projects: [] }); out[name] = "merged"; }
        catch (error) { out[name] = error.message; }
      }
      return out;
    })()`);

    results.checks = {
      backupWritten: results.backupFile.format === "lantu-backup" && results.backupFile.designs >= 1 &&
        results.backupFile.projects.indexOf("备份测试项目") > -1,
      formatTags: results.formatTags.old === "merged" && results.formatTags.current === "merged" &&
        results.formatTags.other === "这不是项目备份文件",
      newOriginStartsEmpty: results.atB_before.cards.length === 0 &&
        results.atB_before.projects.indexOf("备份测试项目") === -1,
      restoredProject: results.atB_after.projects.indexOf("备份测试项目") > -1,
      restoredDesign: results.atB_after.designKeys.length >= 1,
      restoredProjectOpens: results.openedAtB.boards >= 1 && results.openedAtB.hasImage
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    serverA.close();
    serverB.close();
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 400);
  }
})();
