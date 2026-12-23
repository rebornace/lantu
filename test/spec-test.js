/* Drives the rebuilt annotation page and real PSD / Figma / Sketch uploads. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9796;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-spec-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"
], { stdio: "ignore" });

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function waitForPage() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const pages = await getJson("/json/list");
      const page = pages.find((item) => item.type === "page");
      if (page) return page;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("no page");
}

(async () => {
  const results = { uploads: {} };
  const errors = [];
  try {
    const page = await waitForPage();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception &&
          message.params.exceptionDetails.exception.description || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map((arg) => arg.value || arg.description).join(" "));
      }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    function send(method, params) {
      return new Promise((resolve) => {
        const messageId = ++id;
        pending.set(messageId, resolve);
        ws.send(JSON.stringify({ id: messageId, method, params }));
      });
    }
    async function evaluate(expression) {
      const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (response.result && response.result.exceptionDetails) {
        throw new Error(JSON.stringify(response.result.exceptionDetails));
      }
      return response.result.result.value;
    }
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function shot(name) {
      const response = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(response.result.data, "base64"));
    }
    async function setFiles(files) {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(400);
    }
    async function viewport(width, height) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      await evaluate(`window.dispatchEvent(new Event('resize'))`);
      await sleep(900);
    }
    async function upload(file, pid) {
      await send("Page.navigate", { url: "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=" + pid });
      await sleep(1800);
      await evaluate(`document.querySelector('[data-tool="image"]').click()`);
      await sleep(300);
      await setFiles([file]);
      const started = Date.now();
      await evaluate(`document.getElementById('pjUploadStart').click()`);
      let last = null;
      for (let i = 0; i < 180; i += 1) {
        await sleep(1000);
        last = await evaluate(`({
          dialog: !document.getElementById('pjUploadDialog').hidden,
          status: document.getElementById('pjUploadStatus').textContent,
          error: document.getElementById('pjUploadError').hidden ? '' : document.getElementById('pjUploadError').textContent,
          boards: document.querySelectorAll('.pj-imported').length,
          specOpen: document.getElementById('projectPage').classList.contains('pj-spec-page')
        })`);
        if (!last.dialog) break;
      }
      const info = await evaluate(`(() => {
        const designs = window.__DI_DESIGNS || {};
        const design = Object.keys(designs).map(k => designs[k])[0] || null;
        return {
          boards: document.querySelectorAll('.pj-imported').length,
          designBoards: design ? design.artboards.length : 0,
          layers: design ? design.artboards.reduce((n,a) => n + a.layers.length, 0) : 0,
          texts: design ? design.artboards.reduce((n,a) => n + a.layers.filter(l => l.kind === 'text').length, 0) : 0,
          images: design ? design.artboards.reduce((n,a) => n + a.layers.filter(l => l.src).length, 0) : 0,
          format: design ? design.format : '',
          warnings: design ? design.warnings : '',
          specOpen: document.getElementById('projectPage').classList.contains('pj-spec-page'),
          specText: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 260),
          boardName: document.getElementById('pjSpCrumbText').textContent,
          panelDevice: document.getElementById('pjSpecDevice').textContent,
          panelSize: document.getElementById('pjSpecDeviceSize').textContent,
          quick: document.getElementById('pjSpecQuick').textContent.replace(/\\s+/g,' ').trim()
        };
      })()`);
      info.parseMs = Date.now() - started;
      info.last = last;
      return info;
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1600);

    /* annotation page */
    await evaluate(`document.getElementById('pjSpecBtn').click()`);
    await sleep(900);
    results.specEntered = await evaluate(`({
      page: document.getElementById('projectPage').className,
      head: !document.getElementById('pjSpHead').hidden,
      header: document.getElementById('pjSpHead').getBoundingClientRect().height,
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
      canvas: (() => { const r = document.getElementById('pjCanvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
      crumb: document.getElementById('pjSpCrumbText').textContent,
      device: document.getElementById('pjSpecDevice').textContent,
      size: document.getElementById('pjSpecDeviceSize').textContent,
      body: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 500),
      hasOldChrome: (() => { const h = document.getElementById('pjHead'); return !!h && getComputedStyle(h).display !== 'none'; })()
    })`);
    await shot("spec-01-empty-1440");

    /* The title of the open board sits at the board's top-left corner and travels with it
       through a real pan and a zoom. Where the zoomed board is on screen comes from offsets
       times the zoom, as the page's own visualRect() does. */
    const titleFacts = () => evaluate(`(() => {
      const world = document.getElementById('pjWorld');
      const zoomLayer = document.getElementById('pjZoom');
      const screen = document.querySelector('.pj-screen');
      const crumb = document.getElementById('pjSpCrumb');
      if (!screen || !crumb || crumb.hidden) return null;
      let node = screen, x = 0, y = 0;
      while (node && node !== world) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent; }
      const pan = /translate3d\\((-?[\\d.]+)px, (-?[\\d.]+)px/.exec(world.style.transform) || [0, 0, 0];
      const zoom = parseFloat(zoomLayer.style.zoom) || 1;
      const canvas = document.getElementById('pjCanvas').getBoundingClientRect();
      const c = crumb.getBoundingClientRect();
      return { boardLeft: canvas.left + Number(pan[1]) + x * zoom, boardTop: canvas.top + Number(pan[2]) + y * zoom, zoom: zoom,
        left: c.left, top: c.top, bottom: c.bottom, height: c.height, text: document.getElementById('pjSpCrumbText').textContent };
    })()`);
    results.title = { open: await titleFacts() };
    /* an empty point of the canvas to drag from, with a drag that stays well inside the window */
    const blankPoint = await evaluate(`(() => {
      const c = document.getElementById('pjCanvas').getBoundingClientRect();
      const candidates = [
        { x: c.left + 40, y: c.bottom - 40, dx: 80, dy: -50 },
        { x: c.right - 470, y: c.bottom - 40, dx: -80, dy: -50 },
        { x: c.left + 40, y: c.top + 170, dx: 80, dy: 50 }
      ];
      for (const point of candidates) {
        /* only the canvas's own background pans: the page's list and drawer float over the canvas */
        const hit = document.elementFromPoint(point.x, point.y);
        if (hit && hit.matches('#pjCanvas, #pjWorld, #pjZoom, .pj-group-frame, .pj-boards')) return { x: Math.round(point.x), y: Math.round(point.y), dx: point.dx, dy: point.dy };
      }
      return null;
    })()`);
    async function dragCanvas(from) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y, button: "none" });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", clickCount: 1 });
      for (let step = 1; step <= 4; step += 1) {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(from.x + from.dx * step / 4), y: Math.round(from.y + from.dy * step / 4), button: "left", buttons: 1 });
        await sleep(40);
      }
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: from.x + from.dx, y: from.y + from.dy, button: "left", clickCount: 1 });
      await sleep(250);
    }
    if (blankPoint) {
      await dragCanvas(blankPoint);
      results.title.panned = await titleFacts();
      await shot("spec-01b-panned-1440");
      await dragCanvas({ x: blankPoint.x + blankPoint.dx, y: blankPoint.y + blankPoint.dy, dx: -blankPoint.dx, dy: -blankPoint.dy });
      results.title.back = await titleFacts();
    }
    await evaluate(`document.querySelector('.pj-spec-page [data-sp-zoom="out"]').click()`);
    await sleep(500);
    results.title.zoomed = await titleFacts();
    await evaluate(`document.querySelector('.pj-spec-page [data-sp-zoom="in"]').click()`);
    await sleep(500);
    results.title.zoomBack = await titleFacts();

    await evaluate(`(() => {
      const el = document.querySelector('.pj-screen [data-spec-name], .pj-screen [data-spec-kind]');
      if (el) el.click();
    })()`);
    await sleep(600);
    results.selected = await evaluate(`({
      panel: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 600),
      selected: !!document.querySelector('.pj-spec-box.pj-spec-selected:not([hidden])'),
      measures: document.querySelectorAll('.pj-spec-mlabel').length,
      sizes: document.querySelectorAll('.pj-sp-size').length,
      selectedBox: (() => { const b = document.querySelector('.pj-spec-box.pj-spec-selected'); return b ? { w: b.style.width, h: b.style.height } : null; })(),
      fields: document.querySelectorAll('#pjSpecBody [data-copy]').length
    })`);
    await shot("spec-02-selected-1440");

    const hoverPoint = await evaluate(`(() => {
      const selected = document.querySelector('.pj-spec-box.pj-spec-selected');
      const els = Array.from(document.querySelectorAll('.pj-screen [data-spec-name]'));
      const target = els.find(el => {
        const r = el.getBoundingClientRect();
        if (!selected) return r.width > 20 && r.height > 10;
        const s = selected.getBoundingClientRect();
        return r.width > 20 && r.height > 10 && (r.top > s.bottom + 4 || r.bottom < s.top - 4);
      });
      if (!target) return null;
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 30)), y: Math.round(r.top + Math.min(r.height / 2, 20)) };
    })()`);
    if (hoverPoint) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hoverPoint.x, y: hoverPoint.y, button: "none" });
    await sleep(600);
    results.hover = await evaluate(`({
      hover: !!document.querySelector('.pj-spec-box.pj-spec-hover:not([hidden])'),
      labels: Array.from(document.querySelectorAll('.pj-spec-mlabel')).map(n => n.textContent)
    })`);
    await shot("spec-03-measure-1440");

    await evaluate(`(() => {
      const copy = document.querySelector('#pjSpecBody [data-copy]');
      if (copy) copy.click();
    })()`);
    await sleep(1200);
    results.copyToast = await evaluate(`document.getElementById('pjToast').textContent`);
    await evaluate(`(() => {
      const pill = document.querySelector('.pj-sp-size, .pj-spec-mlabel');
      if (pill) pill.click();
    })()`);
    await sleep(1200);
    results.pillToast = await evaluate(`document.getElementById('pjToast').textContent`);

    await evaluate(`document.querySelector('[data-spec-tab-switch="layers"]').click()`);
    await sleep(400);
    results.layersTab = await evaluate(`({
      rows: document.querySelectorAll('#pjSpecBody .pj-sp-layer-row').length,
      back: !!document.querySelector('#pjSpecBody .pj-sp-return')
    })`);
    await evaluate(`document.querySelector('#pjSpecBody .pj-sp-layer-row:nth-child(5)')?.click()`);
    await sleep(500);
    results.layerPick = await evaluate(`document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 200)`);
    await shot("spec-04-layers-1440");

    /* the code tab: the ten languages of a layer's snippet, behind the same chip as the workbench */
    await evaluate(`document.querySelector('[data-spec-tab-switch="code"]').click()`);
    await sleep(600);
    results.codeTab = await evaluate(`({
      chip: (document.getElementById('pjSpecLangBtn') || {}).textContent || '',
      css: document.querySelector('.pj-spec-pre').textContent.slice(0, 160),
      note: document.querySelector('.pj-spec-codebar span').textContent,
      segments: document.querySelectorAll('.pj-spec-langs').length
    })`);
    await shot("spec-04c-code-1440");
    await evaluate(`document.getElementById('pjSpecLangBtn').click()`);
    await sleep(350);
    results.codeMenu = await evaluate(`({
      groups: Array.from(document.querySelectorAll('#pjSpecLangPop .pj-code-menu-title')).map(n => n.textContent),
      items: Array.from(document.querySelectorAll('#pjSpecLangPop [data-code-lang]')).map(n => n.textContent),
      checked: (document.querySelector('#pjSpecLangPop [aria-checked="true"]') || {}).textContent,
      box: (() => {
        const m = document.getElementById('pjSpecLangPop').getBoundingClientRect();
        return { left: Math.round(m.left), right: Math.round(m.right), top: Math.round(m.top), bottom: Math.round(m.bottom), inner: window.innerWidth, height: window.innerHeight };
      })(),
      expanded: document.getElementById('pjSpecLangBtn').getAttribute('aria-expanded')
    })`);
    await shot("spec-04d-code-menu-1440");
    /* the arrows walk the menu; Escape closes it and nothing else. Down from the chip is the
       first language, which is the one on show; the second step is the next one */
    await evaluate(`document.getElementById('pjSpecLangBtn').focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))`);
    results.codeMenuArrow = await evaluate(`document.activeElement.getAttribute('data-code-lang') || document.activeElement.id`);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await sleep(300);
    results.codeMenuEscape = await evaluate(`({
      open: !document.getElementById('pjSpecLangPop').hidden,
      expanded: document.getElementById('pjSpecLangBtn').getAttribute('aria-expanded'),
      specMode: document.getElementById('projectPage').classList.contains('pj-spec-page'),
      selected: !!document.querySelector('.pj-spec-box.pj-spec-selected:not([hidden])'),
      focus: document.activeElement.id
    })`);
    const pickCodeLang = async (lang) => {
      await evaluate(`document.getElementById('pjSpecLangBtn').click()`);
      await sleep(250);
      await evaluate(`document.querySelector('#pjSpecLangPop [data-code-lang="${lang}"]').click()`);
      await sleep(500);
    };
    results.codeLangs = {};
    for (const lang of ["tailwind", "html", "vue", "react", "swift", "android", "compose", "flutter", "css"]) {
      await pickCodeLang(lang);
      results.codeLangs[lang] = await evaluate(`({
        chip: document.getElementById('pjSpecLangText').textContent,
        text: document.querySelector('.pj-spec-pre').textContent.slice(0, 240),
        note: document.querySelector('.pj-spec-codebar span').textContent,
        open: !document.getElementById('pjSpecLangPop').hidden
      })`);
      if (lang === "tailwind") await shot("spec-04e-code-tailwind-1440");
    }
    /* back in 样式信息: the same ten in the dropdown, in their two groups */
    await evaluate(`document.querySelector('#pjSpecBody .pj-sp-return').click()`);
    await sleep(600);
    results.codeSelect = await evaluate(`({
      groups: Array.from(document.querySelectorAll('[data-spec-lang-select] optgroup')).map(n => n.label + ':' + n.querySelectorAll('option').length),
      selected: document.querySelector('[data-spec-lang-select]').value
    })`);
    await evaluate(`(() => { const s = document.querySelector('[data-spec-lang-select]'); s.value = 'tailwind'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(600);
    results.codeSelectTailwind = await evaluate(`({
      selected: document.querySelector('[data-spec-lang-select]').value,
      text: document.querySelector('.pj-sp-codeblock').textContent.slice(0, 160)
    })`);
    await shot("spec-04f-props-tailwind-1440");
    /* the longest name must be read whole in the closed dropdown, beside its button */
    await evaluate(`(() => { const s = document.querySelector('[data-spec-lang-select]'); s.value = 'compose'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(500);
    results.codeSelectLongest = await evaluate(`(() => {
      const s = document.querySelector('[data-spec-lang-select]');
      const cs = getComputedStyle(s);
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
      probe.style.fontFamily = cs.fontFamily; probe.style.fontSize = cs.fontSize; probe.style.fontWeight = cs.fontWeight;
      probe.textContent = s.options[s.selectedIndex].textContent;
      document.body.appendChild(probe);
      const text = probe.getBoundingClientRect().width;
      probe.remove();
      const button = document.querySelector('.pj-sp-copycode').getBoundingClientRect();
      return {
        label: s.options[s.selectedIndex].textContent,
        text: Math.round(text),
        room: Math.round(s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)),
        buttonH: Math.round(button.height)
      };
    })()`);
    await shot("spec-04g-props-compose-1440");
    await evaluate(`(() => { const s = document.querySelector('[data-spec-lang-select]'); s.value = 'css'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(400);

    await viewport(768, 900);
    await shot("spec-05-768");
    results.at768 = await evaluate(`({
      head: document.getElementById('pjSpHead').getBoundingClientRect().height,
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height }; })(),
      canvas: (() => { const c = document.getElementById('pjCanvas'); return { w: c.clientWidth, h: c.clientHeight }; })(),
      frame: (() => { const f = document.getElementById('pjWorld').firstElementChild; return f ? { w: f.offsetWidth, h: f.offsetHeight } : null; })(),
      board: (() => { const b = document.querySelector('.pj-screen'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
      transform: document.getElementById('pjWorld').style.transform,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth
    })`);
    await viewport(390, 900);
    await shot("spec-06-390");
    results.at390 = await evaluate(`({
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })(),
      collapsed: document.getElementById('pjSpec').classList.contains('is-collapsed'),
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth
    })`);
    await evaluate(`document.getElementById('pjSpecGrab').click()`);
    await sleep(500);
    results.at390Collapsed = await evaluate(`({
      panel: (() => { const r = document.getElementById('pjSpec').getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })(),
      collapsed: document.getElementById('pjSpec').classList.contains('is-collapsed'),
      boardScale: document.getElementById('pjWorld').style.transform
    })`);
    await shot("spec-06b-390-collapsed");
    await viewport(1440, 900);

    /* real files */
    const fixtures = path.join(__dirname, "fixtures");
    results.uploads.sketch = await upload(path.join(fixtures, "training-cases.sketch"), "qa-training");
    await shot("spec-07-training");
    const trainingPoint = await evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('.pj-imported [data-spec-name]')).find(n => n.getBoundingClientRect().width > 8 && n.getBoundingClientRect().height > 8);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (trainingPoint) await send("Input.dispatchMouseEvent", { type: "mousePressed", x: trainingPoint.x, y: trainingPoint.y, button: "left", clickCount: 1 });
    if (trainingPoint) await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: trainingPoint.x, y: trainingPoint.y, button: "left", clickCount: 1 });
    await sleep(700);
    results.trainingSelected = await evaluate(`({
      panel: document.getElementById('pjSpecBody').textContent.replace(/\\s+/g,' ').slice(0, 260),
      selected: !!document.querySelector('.pj-spec-box.pj-spec-selected:not([hidden])'),
      measures: document.querySelectorAll('.pj-spec-mlabel').length
    })`);
    await shot("spec-07b-training-selected");
    /* on a design with real layers the web languages are the generator's snippets, and so is
       the CSS; the demo board above has no layer information to generate from. The import
       leaves the canvas overview on show, so a board is opened as a person would */
    results.codeReal = {};
    await evaluate(`(() => { const b = document.querySelectorAll('.pj-artboard'); if (b[2]) b[2].dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })); })()`);
    for (let i = 0; i < 60; i += 1) {
      results.codeReal.opened = await evaluate(`!document.getElementById('pjSpec').hidden && !!document.querySelector('.pj-screen')`);
      if (results.codeReal.opened) break;
      await sleep(250);
    }
    if (results.codeReal.opened) {
      await sleep(900);
      results.codeReal.picked = await evaluate(`(() => {
        const el = Array.from(document.querySelectorAll('.pj-screen [data-spec-name]')).find(n => (n.getAttribute('data-spec-kind') || '') === 'text' && n.getAttribute('data-di-index') != null && n.textContent.trim().length > 1);
        if (!el) return false;
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
      })()`);
      await sleep(800);
      await evaluate(`document.querySelector('[data-spec-tab-switch="code"]').click()`);
      await sleep(700);
      for (const lang of ["css", "tailwind", "html", "vue", "react"]) {
        await pickCodeLang(lang);
        results.codeReal[lang] = await evaluate(`document.querySelector('.pj-spec-pre').textContent.slice(0, 300)`);
        if (lang === "tailwind") await shot("spec-07c-training-code-tailwind");
      }
      await evaluate(`document.querySelector('#pjSpecBody .pj-sp-return').click()`);
      await sleep(700);
      await evaluate(`(() => { const s = document.querySelector('[data-spec-lang-select]'); s.value = 'react'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await sleep(700);
      results.codeReal.selectReact = await evaluate(`document.querySelector('.pj-sp-codeblock').textContent.slice(0, 200)`);
      await shot("spec-07d-training-props-react");
      await evaluate(`(() => { const s = document.querySelector('[data-spec-lang-select]'); s.value = 'css'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await sleep(400);
    }
    const design = await evaluate(`(() => {
      const d = Object.keys(window.__DI_DESIGNS || {}).map(k => window.__DI_DESIGNS[k])[0];
      return d ? d.artboards.slice(0, 8).map(a => ({ name: a.name, size: [a.width, a.height], layers: a.layers.length, texts: a.layers.filter(l => l.kind === 'text').length })) : [];
    })()`);
    results.trainingBoards = design;

    results.uploads.psd = await upload(path.join(fixtures, "text-test.psd"), "qa-psd");
    await shot("spec-08-psd");
    results.uploads.psdVector = await upload(path.join(fixtures, "vector-test.psd"), "qa-psd-vector");
    await shot("spec-09-psd-vector");

    results.uploads.fig = await upload(path.join(fixtures, "circle.fig"), "qa-fig");
    await shot("spec-10-fig");
    results.uploads.figBoard = await evaluate(`(() => {
      const d = Object.keys(window.__DI_DESIGNS || {}).map(k => window.__DI_DESIGNS[k])[0];
      return d ? d.artboards.map(a => ({ name: a.name, size: [a.width, a.height], layers: a.layers.map(l => ({ name: l.name, kind: l.kind, fill: l.fill && l.fill.hex, text: l.text && l.text.content })) })) : [];
    })()`);

    results.errors = errors;
    const problems = [];
    if (!results.specEntered || !results.specEntered.head) problems.push("annotation header did not appear");
    if (results.specEntered && results.specEntered.hasOldChrome) problems.push("project header still visible in annotation page");
    if (!results.selected || !results.selected.selected) problems.push("no layer could be selected");
    if (!results.hover || !results.hover.hover) problems.push("hover measurement box did not appear");
    if (results.copyToast && results.copyToast.indexOf("复制") === -1) problems.push("copy toast missing");
    if (results.pillToast && results.pillToast.indexOf("复制") === -1) problems.push("measurement pill did not copy its number");
    if (results.at390 && results.at390.scrollW > results.at390.innerW + 1) problems.push("sideways scroll at 390px");
    /* the annotation panel's code, in the ten languages agreed for a layer */
    const codeTab = results.codeTab || {};
    const ten = ["CSS", "Tailwind", "HTML", "Vue", "React", "Objective-C", "Swift", "Android XML", "Jetpack Compose", "Flutter"];
    if (codeTab.segments) problems.push("annotation code tab still has a row of language segments");
    if (codeTab.chip && codeTab.chip.indexOf("CSS") < 0) problems.push("annotation code chip does not name the language on show");
    const codeMenu = results.codeMenu || {};
    if (!codeMenu.items || codeMenu.items.join("|") !== ten.join("|")) problems.push("annotation code menu does not list the ten languages");
    if (!codeMenu.groups || codeMenu.groups.join("|") !== "网页|移动端") problems.push("annotation code menu is not in its two groups");
    if (codeMenu.expanded !== "true") problems.push("annotation code chip does not say its menu is open");
    if (codeMenu.box && (codeMenu.box.left < 0 || codeMenu.box.right > codeMenu.box.inner || codeMenu.box.top < 0 || codeMenu.box.bottom > codeMenu.box.height)) problems.push("annotation code menu leaves the window");
    if (results.codeMenuArrow !== "tailwind") problems.push("arrow key in the annotation code menu did not move to the next language: " + results.codeMenuArrow);
    const escaped = results.codeMenuEscape || {};
    if (escaped.open || escaped.expanded !== "false" || !escaped.specMode || !escaped.selected) problems.push("Escape on the annotation code menu closed more than the menu");
    if (escaped.focus !== "pjSpecLangBtn") problems.push("focus did not come back to the code chip on Escape: " + escaped.focus);
    const codeLangs = results.codeLangs || {};
    const text = (lang) => String((codeLangs[lang] || {}).text || "");
    /* the demo board carries no layer information: the styles are still written, the markup says why it is not */
    ["tailwind", "html", "vue", "react"].forEach((lang) => {
      if (!/没有图层信息/.test(text(lang))) problems.push("a web language on the demo board does not say the board has no layer information: " + lang);
    });
    if (!/^\/\* .* \*\/\nwidth: 375px;/m.test(text("css").replace(/\s+$/, ""))) problems.push("no CSS snippet in the annotation panel");
    if (!/let view = /.test(text("swift"))) problems.push("no Swift snippet in the annotation panel");
    if (!/<[A-Za-z]/.test(text("android"))) problems.push("no Android XML snippet in the annotation panel");
    if (!/Modifier/.test(text("compose"))) problems.push("no Jetpack Compose snippet in the annotation panel");
    if (!/Container\(|Text\(|SizedBox\(/.test(text("flutter"))) problems.push("no Flutter snippet in the annotation panel");
    ten.forEach((label, index) => {
      const entry = codeLangs[["css", "tailwind", "html", "vue", "react", "objc", "swift", "android", "compose", "flutter"][index]];
      if (entry && entry.open) problems.push("annotation code menu stayed open after picking " + label);
    });
    ["tailwind", "html", "vue", "react", "swift", "android", "compose", "flutter", "css"].forEach((lang) => {
      const entry = codeLangs[lang];
      if (entry && entry.chip !== ten[["css", "tailwind", "html", "vue", "react", "objc", "swift", "android", "compose", "flutter"].indexOf(lang)]) problems.push("annotation code chip did not follow " + lang + ": " + entry.chip);
    });
    if (codeLangs.flutter && codeLangs.flutter.note && codeLangs.flutter.note.indexOf("px") >= 0) problems.push("a mobile snippet is described as being in px");
    const codeSelect = results.codeSelect || {};
    if (!codeSelect.groups || codeSelect.groups.join("|") !== "网页:5|移动端:5") problems.push("annotation code dropdown does not have the ten languages in two groups");
    if (!/没有图层信息/.test(String((results.codeSelectTailwind || {}).text || ""))) problems.push("the 样式信息 code block did not follow the dropdown to Tailwind");
    const longest = results.codeSelectLongest || {};
    if (longest.label !== "Jetpack Compose") problems.push("the 样式信息 dropdown did not take Jetpack Compose: " + longest.label);
    if (longest.text && longest.text > longest.room) problems.push("the longest language name is cut off in the 样式信息 dropdown: " + longest.text + "px of text in " + longest.room + "px");
    if (longest.buttonH > 34) problems.push("the copy button beside the dropdown wraps onto two lines: " + longest.buttonH + "px");
    const codeReal = results.codeReal || {};
    if (!codeReal.opened || !codeReal.picked) problems.push("a board of the imported sketch could not be opened and picked, so its snippets were not checked");
    const real = (lang) => String(codeReal[lang] || "");
    if (codeReal.picked && !/^\.[\w-]+ \{/m.test(real("css"))) problems.push("the CSS of a real layer is not the generator's rule");
    if (codeReal.picked && !/class="/.test(real("tailwind"))) problems.push("no Tailwind snippet for a real layer in the annotation panel");
    if (codeReal.picked && !/^\s*</.test(real("html"))) problems.push("no HTML snippet for a real layer in the annotation panel");
    if (codeReal.picked && !/^\s*</.test(real("vue"))) problems.push("no Vue snippet for a real layer in the annotation panel");
    if (codeReal.picked && !/className=/.test(real("react"))) problems.push("no React snippet for a real layer in the annotation panel");
    if (codeReal.picked && !/className=/.test(String(codeReal.selectReact || ""))) problems.push("the 样式信息 code block did not give the React snippet of a real layer");
    if (!results.uploads.sketch || !results.uploads.sketch.designBoards) problems.push("training sketch did not import");
    if (!results.uploads.psd || !results.uploads.psd.designBoards) problems.push("psd did not import");
    const figUpload = results.uploads.fig || {};
    const figLinkHint = Boolean(figUpload.last && /Figma 链接/.test(figUpload.last.error || "") && /\.fig/.test(figUpload.last.error || ""));
    if (!figUpload.designBoards && !figLinkHint) problems.push("figma did not import");
    /* the title of the open board: at its top-left corner, and staying there through a pan and a zoom */
    const title = results.title || {};
    const glued = (facts) => Boolean(facts) && Math.abs(facts.left - facts.boardLeft) <= 1 && facts.bottom <= facts.boardTop + 0.5;
    if (!glued(title.open)) problems.push("the title does not sit at the top-left corner of the open board");
    if (!title.panned) problems.push("no empty point of the canvas could be dragged to pan");
    if (title.panned && title.open && (!glued(title.panned) || Math.abs((title.panned.left - title.open.left) - (title.panned.boardLeft - title.open.boardLeft)) > 1)) problems.push("the title does not travel with the board when the canvas is panned");
    if (title.back && title.open && (Math.abs(title.back.left - title.open.left) > 1 || Math.abs(title.back.boardLeft - title.open.boardLeft) > 1)) problems.push("dragging back does not bring the board and its title home");
    if (title.zoomed && title.open && (!glued(title.zoomed) || Math.abs(title.zoomed.height - title.open.height) > 0.5)) problems.push("the title leaves the board's corner or changes size when zooming");
    if (title.zoomBack && title.open && Math.abs(title.zoomBack.zoom - title.open.zoom) > 0.001) problems.push("zooming out and in again does not return to the same zoom");
    if (errors.length) problems.push("console errors: " + errors.join(" | "));
    results.problems = problems;
    fs.writeFileSync(path.join(outDir, "spec-results.json"), JSON.stringify(results, null, 2));
    if (problems.length) {
      console.error("SPEC CHECK FAILED: " + problems.join("; "));
      process.exitCode = 1;
    }
    console.log("done: " + path.join(outDir, "spec-results.json"));
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
