/* Checks the import dialog after the switch to Figma links:
   link + Lanhu + local tabs, link validation, token guidance, 390 px layout,
   sample import, and that a dropped .fig points the person at the link. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9798;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const child = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
  "--window-size=1440,900", `--user-data-dir=./AppData/Local\\Temp\\edge-import-${Date.now()}`,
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
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  async function shot(name) { const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(r.result.data, "base64")); }
  await send("Runtime.enable");
  await send("Page.enable");
  await send("DOM.enable");
  await new Promise((r) => setTimeout(r, 1100));
  await ev(`document.querySelector('[data-tool="image"]').click()`);
  await new Promise((r) => setTimeout(r, 250));
  const initial = await ev(`(() => ({
    dialog: !document.getElementById('pjUploadDialog').hidden,
    linkVisible: document.getElementById('pjLinkPanel').getBoundingClientRect().height > 0,
    dropHidden: document.getElementById('pjFilePanel').hidden,
    acceptsFig: (document.getElementById('pjFileInput').getAttribute('accept') || '').indexOf('.fig') > -1,
    startLabel: document.getElementById('pjUploadStart').textContent,
    startDisabled: document.getElementById('pjUploadStart').disabled,
    tabs: document.querySelectorAll('[data-import-mode]').length,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: innerWidth
  }))()`);
  await shot("import-link-dialog");
  await ev(`(() => {
    const input = document.getElementById('pjFigmaUrl');
    input.value = 'https://www.figma.com/design/abcdEFGH1234/Demo?node-id=12-345';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 200));
  const linkState = await ev(`(() => ({
    hint: document.getElementById('pjLinkHint').textContent,
    startDisabled: document.getElementById('pjUploadStart').disabled
  }))()`);
  await ev(`document.getElementById('pjUploadStart').click()`);
  await new Promise((r) => setTimeout(r, 200));
  const tokenError = await ev(`(() => ({
    hidden: document.getElementById('pjUploadError').hidden,
    text: document.getElementById('pjUploadError').textContent
  }))()`);
  await ev(`document.getElementById('pjFigHelp').click()`);
  await new Promise((r) => setTimeout(r, 200));
  const help = await ev(`(() => ({
    expanded: document.getElementById('pjFigHelp').getAttribute('aria-expanded'),
    bodyVisible: !document.getElementById('pjFigHelpBody').hidden,
    text: document.getElementById('pjFigHelpBody').textContent.replace(/\\s+/g, ' ').trim()
  }))()`);
  await shot("import-link-help");
  await ev(`document.querySelector('[data-import-mode="file"]').click()`);
  await new Promise((r) => setTimeout(r, 200));
  const fileMode = await ev(`(() => ({
    dropVisible: document.getElementById('pjFilePanel').getBoundingClientRect().height > 0,
    startLabel: document.getElementById('pjUploadStart').textContent,
    sampleVisible: !document.getElementById('pjUploadSample').hidden,
    text: document.getElementById('pjUploadSub').textContent
  }))()`);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise((r) => setTimeout(r, 350));
  const phone = await ev(`(() => ({
    dialogW: document.querySelector('.pj-upload-dialog .pj-dialog-card').getBoundingClientRect().width,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: innerWidth
  }))()`);
  await shot("import-dialog-390");
  await send("Emulation.clearDeviceMetricsOverride");
  await new Promise((r) => setTimeout(r, 300));
  await ev(`document.getElementById('pjUploadSample').click()`);
  await new Promise((r) => setTimeout(r, 2600));
  const sample = await ev(`(() => ({
    dialogHidden: document.getElementById('pjUploadDialog').hidden,
    toast: (document.getElementById('pjToast') || {}).textContent || '',
    screens: document.querySelectorAll('.pj-imported').length,
    scrollWidth: document.documentElement.scrollWidth
  }))()`);
  await shot("import-sample-after");
  await ev(`document.querySelector('[data-tool="image"]').click()`);
  await new Promise((r) => setTimeout(r, 200));
  const doc = await send("DOM.getDocument", { depth: -1 });
  const input = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
  await send("DOM.setFileInputFiles", { nodeId: input.result.nodeId, files: [path.join(__dirname, "fixtures", "medium-complex.fig")] });
  await new Promise((r) => setTimeout(r, 600));
  const figRejected = await ev(`(() => ({
    rows: Array.from(document.querySelectorAll('.pj-upload-row-state')).map((el) => el.textContent),
    error: document.getElementById('pjUploadError').textContent,
    startDisabled: document.getElementById('pjUploadStart').disabled
  }))()`);
  const out = { initial, linkState, tokenError, help, fileMode, phone, sample, figRejected };
  const failed = !initial.dialog || !initial.linkVisible || !initial.dropHidden || initial.acceptsFig ||
    initial.startLabel.indexOf('从链接导入') === -1 || !initial.startDisabled || initial.tabs !== 3 ||
    initial.scrollWidth > initial.innerWidth + 1 ||
    linkState.startDisabled || linkState.hint.indexOf('12:345') === -1 ||
    tokenError.hidden || tokenError.text.indexOf('令牌') === -1 ||
    help.expanded !== 'true' || !help.bodyVisible || help.text.indexOf('令牌') === -1 ||
    !fileMode.dropVisible || fileMode.startLabel !== '开始解析' || !fileMode.sampleVisible ||
    phone.scrollWidth > phone.innerWidth + 1 || phone.dialogW > phone.innerWidth ||
    !sample.dialogHidden || sample.toast.indexOf('画板') === -1 || sample.screens < 1 ||
    figRejected.error.indexOf('链接') === -1 || !figRejected.startDisabled;
  out.passed = !failed;
  fs.writeFileSync(path.join(outDir, "import-dialog.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  child.kill();
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
})();
