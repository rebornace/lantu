/* Drives the built stage in headless Edge: imports a real-world .fig file,
   verifies component-instance expansion and board positions, then exercises the
   left file menu's right-click menus for folders and design boards. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9799;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const fixtureDir = path.join(__dirname, "fixtures");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-fig-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=qa-import"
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
  const results = {};
  const errors = [];
  let exitCode = 0;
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
        errors.push((message.params.exceptionDetails.exception && message.params.exceptionDetails.exception.description) || "exception");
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
      if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
      return response.result.result.value;
    }
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function shot(name, clip, scale) {
      const params = { format: "png", captureBeyondViewport: false };
      if (clip) params.clip = { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: scale || 1 };
      const response = await send("Page.captureScreenshot", params);
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(response.result.data, "base64"));
    }
    async function setFiles(files) {
      const doc = await send("DOM.getDocument", { depth: -1 });
      const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#pjFileInput" });
      await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files });
      await sleep(500);
    }
    async function rightClickSelector(selector) {
      const rect = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; let parent = el.closest('.pj-group'); while (parent) { parent.classList.add('is-open'); parent = parent.parentElement.closest('.pj-group'); } el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + 24, y: r.top + r.height / 2 }; })()`);
      if (!rect) throw new Error("missing " + selector);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "right", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "right", clickCount: 1 });
      await sleep(450);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("DOM.enable");
    await sleep(1500);

    await evaluate(`document.querySelector('[data-tool="image"]').click()`);
    await sleep(300);
    await setFiles([path.join(fixtureDir, "medium-complex.fig")]);
    await evaluate(`document.getElementById('pjUploadStart').click()`);
    await sleep(2600);

    results.import = await evaluate(`(() => {
      const groups = Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim());
      const boards = Array.from(document.querySelectorAll('.pj-board-name')).map(n => n.textContent.trim());
      const screens = Array.from(document.querySelectorAll('.pj-imported'));
      return {
        dialogHidden: document.getElementById('pjUploadDialog').hidden,
        groups, boards,
        screens: screens.length,
        layers: screens.map(s => s.querySelectorAll('.pj-di-layer').length),
        texts: screens.map(s => s.querySelectorAll('.pj-di-text').length),
        vectors: screens.map(s => s.querySelectorAll('.pj-di-vector').length),
        warning: document.querySelector('.pj-handoff .pj-upload-error') ? document.querySelector('.pj-handoff .pj-upload-error').textContent.trim() : '',
        toast: document.getElementById('pjToast').textContent
      };
    })()`);
    await shot("fig-01-import");

    /* Leave the annotation view, then select the imported group on the stage. */
    await evaluate(`document.getElementById('pjSpExit').click()`);
    await sleep(500);
    await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('medium-complex') > -1);
      if (row) row.click();
    })()`);
    await sleep(700);
    results.stage = await evaluate(`({
      artboards: document.querySelectorAll('.pj-artboard').length,
      groups: Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim()),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth
    })`);
    await shot("fig-02-stage");

    results.importArtboards = await evaluate(`(() => {
      const screen = Array.from(document.querySelectorAll('.pj-imported')).find(s => s.getAttribute('data-spec-name') === 'how-to');
      if (!screen) return null;
      const layers = Array.from(screen.querySelectorAll('.pj-di-layer')).map(l => {
        const r = l.getBoundingClientRect();
        return { name: l.getAttribute('data-spec-name'), cls: l.className, x: parseFloat(l.style.left), y: parseFloat(l.style.top), w: parseFloat(l.style.width), h: parseFloat(l.style.height), screenX: r.left, screenY: r.top };
      });
      const person = layers.filter(l => /Person|BODY|HEAD|FACE|FACIAL|MASK|ACCESS/i.test(l.name || ''));
      return {
        boardSize: [screen.style.width, screen.style.height],
        layerCount: layers.length,
        personLayers: person.length,
        personNames: person.slice(0, 14).map(l => l.name),
        textStyles: Array.from(screen.querySelectorAll('.pj-di-text')).slice(0, 6).map(el => ({ text: el.textContent.slice(0, 30), ws: getComputedStyle(el).whiteSpace, overflow: getComputedStyle(el).overflow, style: el.getAttribute('style') })),
        textOverflow: Array.from(screen.querySelectorAll('.pj-di-text')).filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.textContent.slice(0, 20)),
        outside: layers.filter(l => !/背景/.test(l.name || '') && (l.x < -2 || l.y < -2 || l.x + l.w > parseFloat(screen.style.width) + 2 || l.y + l.h > parseFloat(screen.style.height) + 2)).map(l => ({ name: l.name, x: l.x, y: l.y, w: l.w, h: l.h })).slice(0, 8)
      };
    })()`);

    /* Open the how-to board in annotation mode at a fit zoom for a visual check. */
    await evaluate(`(() => {
      const board = Array.from(document.querySelectorAll('.pj-artboard')).find(a => {
        const screen = a.querySelector('.pj-imported');
        return screen && screen.getAttribute('data-spec-name') === 'how-to';
      });
      if (!board) return;
      const screen = board.querySelector('.pj-screen-wrap');
      const r = screen.getBoundingClientRect();
      screen.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.left + 10, clientY: r.top + 10 }));
    })()`);
    await sleep(900);
    results.howToRect = await evaluate(`(() => { const screen = Array.from(document.querySelectorAll('.pj-imported')).find(s => s.getAttribute('data-spec-name') === 'how-to'); if (!screen) return null; const r = screen.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await shot("fig-02-howto");
    if (results.howToRect) await shot("fig-02-howto-clip", results.howToRect, 3960 / results.howToRect.width);

    for (const boardName of ["Lady", "User Bio"]) {
      await evaluate(`(() => { const row = Array.from(document.querySelectorAll('.pj-board-item')).find(b => b.textContent.indexOf(${JSON.stringify(boardName)}) > -1); if (row) row.click(); })()`);
      await sleep(700);
      await shot("fig-02-" + boardName.toLowerCase().replace(/\\s+/g, "-"));
    }

    await evaluate(`document.getElementById('pjSpExit').click()`);
    await sleep(600);
    await evaluate(`(() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.textContent.indexOf('medium-complex') > -1); if (row) row.click(); })()`);
    await sleep(500);

    /* Left file menu: right-click the imported folder. */
    await rightClickSelector('.pj-group-row[data-group-name="medium-complex · Page 2"]');
    results.groupMenu = await evaluate(`(() => {
      const menu = document.getElementById('pjGroupContext');
      return {
        open: !menu.hidden,
        rect: menu.getBoundingClientRect().toJSON(),
        items: Array.from(menu.querySelectorAll('button')).map(b => ({ text: b.textContent.trim(), disabled: b.classList.contains('is-disabled') })),
        radius: getComputedStyle(menu).borderRadius,
        font: getComputedStyle(menu.querySelector('button')).fontSize,
        rowHeight: menu.querySelector('button').getBoundingClientRect().height
      };
    })()`);
    await shot("fig-03-group-menu");

    await evaluate(`Array.from(document.querySelectorAll('#pjGroupContext button')).find(b => b.textContent.trim() === '选中设计图').click()`);
    await sleep(400);
    results.groupSelect = await evaluate(`({
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      current: Boolean(document.querySelector('.pj-group-row.is-current')),
      menuClosed: document.getElementById('pjGroupContext').hidden
    })`);

    await rightClickSelector('.pj-group-row[data-group-name="medium-complex · Page 2"]');
    results.groupMenuReopen = await evaluate(`!document.getElementById('pjGroupContext').hidden`);
    await evaluate(`Array.from(document.querySelectorAll('#pjGroupContext button')).find(b => b.textContent.trim() === '重命名').click()`);
    await sleep(300);
    results.rename = await evaluate(`(() => {
      const input = document.querySelector('[data-group-rename]');
      return { hasInput: Boolean(input), value: input ? input.value : '', focused: input ? document.activeElement === input : false };
    })()`);
    if (results.rename.hasInput) {
      await evaluate(`(() => { const input = document.querySelector('[data-group-rename]'); input.value = '重命名后的分组'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
      await sleep(300);
    }
    results.renamed = await evaluate(`Array.from(document.querySelectorAll('.pj-group-name')).map(n => n.textContent.trim())`);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(150);

    /* Right-click a design board row. */
    await evaluate(`(() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.getAttribute('data-group-name') === 'medium-complex · Page 2'); const group = row && row.closest('.pj-group'); if (group && !group.classList.contains('is-open')) group.querySelector('[data-group-caret]').click(); })()`);
    await sleep(500);
    results.boardRows = await evaluate(`Array.from(document.querySelectorAll('.pj-board-item')).filter(b => b.getBoundingClientRect().height > 0).length`);
    await rightClickSelector('.pj-group-row[data-group-name="medium-complex · Page 2"] + .pj-group-items .pj-board-item');
    results.boardMenu = await evaluate(`(() => {
      const menu = document.getElementById('pjContext');
      return {
        open: !menu.hidden,
        rect: menu.getBoundingClientRect().toJSON(),
        items: Array.from(menu.querySelectorAll('button')).map(b => b.textContent.replace(/\\s+/g, ' ').trim()),
        radius: getComputedStyle(menu).borderRadius,
        font: getComputedStyle(menu.querySelector('button')).fontSize,
        rowHeight: menu.querySelector('button').getBoundingClientRect().height
      };
    })()`);
    await shot("fig-04-board-menu");

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    await evaluate(`document.getElementById('pjTreeFab').click()`);
    await sleep(500);
    await rightClickSelector('.pj-group-row[data-group-name="medium-complex · Page 2"]');
    results.mobileMenu = await evaluate(`(() => {
      const menu = document.getElementById('pjGroupContext');
      const r = menu.getBoundingClientRect();
      return {
        open: !menu.hidden,
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth,
        inViewport: r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
      };
    })()`);
    await shot("fig-05-mobile-group-menu");

    /* Real 390px annotation: the phone toolbar must expose comments, and the
       popover must fit with a 16px textarea and a large send target. */
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(250);
    await evaluate(`document.getElementById('pjSpecFab').click()`);
    await sleep(700);
    results.mobileAnnotation = await evaluate(`(() => {
      const add = document.querySelector('#pjSpHead [data-sp-tool="add-comment"]');
      const layers = document.querySelector('#pjSpHead [data-sp-tool="layers"]');
      const head = document.getElementById('pjSpHead').getBoundingClientRect();
      return {
        head: { right: head.right, bottom: head.bottom, width: head.width },
        addComment: add ? getComputedStyle(add).display : 'missing',
        layers: layers ? getComputedStyle(layers).display : 'missing',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth
      };
    })()`);
    await evaluate(`(() => {
      const add = document.querySelector('#pjSpHead [data-sp-tool="add-comment"]');
      if (add) add.click();
      return true;
    })()`);
    await sleep(250);
    results.mobileAnnotation.mode = await evaluate(`({
      active: document.querySelector('#pjSpHead [data-sp-tool="add-comment"]').classList.contains('is-active'),
      commentable: document.querySelectorAll('.pj-screen.is-commentable').length
    })`);
    const commentPoint = await evaluate(`(() => {
      const points = [
        [innerWidth / 2, innerHeight * 0.35],
        [innerWidth / 2, innerHeight * 0.55],
        [innerWidth * 0.35, innerHeight * 0.4],
        [innerWidth * 0.65, innerHeight * 0.4]
      ];
      for (const [x, y] of points) {
        const el = document.elementFromPoint(x, y);
        if (el && el.closest('.pj-screen')) return { x: Math.round(x), y: Math.round(y) };
      }
      return null;
    })()`);
    if (commentPoint) {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: commentPoint.x, y: commentPoint.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: commentPoint.x, y: commentPoint.y, button: "left", clickCount: 1 });
    }
    await sleep(500);
    results.mobileAnnotation.popover = await evaluate(`(() => {
      const pop = document.getElementById('pjCommentPop');
      const text = document.getElementById('pjCommentText');
      const sendButton = document.getElementById('pjCommentSend');
      const r = pop.getBoundingClientRect();
      const s = sendButton.getBoundingClientRect();
      return {
        open: !pop.hidden,
        rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        textareaFont: getComputedStyle(text).fontSize,
        send: { width: s.width, height: s.height },
        scrollWidth: document.documentElement.scrollWidth
      };
    })()`);
    await evaluate(`(() => {
      const text = document.getElementById('pjCommentText');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(text, '手机标注验收评论');
      text.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pjCommentSend').click();
      return true;
    })()`);
    await sleep(500);
    results.mobileAnnotation.sent = await evaluate(`({
      popHidden: document.getElementById('pjCommentPop').hidden,
      pins: document.querySelectorAll('.pj-comment-pin').length,
      modeActive: document.querySelector('#pjSpHead [data-sp-tool="add-comment"]').classList.contains('is-active')
    })`);
    await shot("fig-06-mobile-comment");

    results.errors = errors;
    fs.writeFileSync(path.join(outDir, "fig-menu-results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
    /* Imported Figma files are grouped by Figma page, so one group holds only
       its own boards (Page 2 holds Lady and User Bio); the import step above
       already checks that all five boards arrived. */
    const failed = !results.import || !results.stage || results.stage.artboards < 2 || results.import.layers.some(n => n < 8) ||
      !results.importArtboards || results.importArtboards.personLayers < 6 || results.importArtboards.outside.length > 0 ||
      !results.groupMenu.open || !results.boardMenu.open || results.rename.hasInput ||
      !results.groupSelect || results.groupSelect.selected < 2 || !results.groupSelect.menuClosed ||
      !results.groupMenuReopen || !results.mobileMenu || !results.mobileMenu.open ||
      !results.mobileMenu.inViewport || results.mobileMenu.scrollWidth > results.mobileMenu.innerWidth + 1 ||
      !results.mobileAnnotation || results.mobileAnnotation.addComment === "none" ||
      results.mobileAnnotation.addComment === "missing" || results.mobileAnnotation.layers === "none" ||
      results.mobileAnnotation.scrollWidth > results.mobileAnnotation.innerWidth + 1 ||
      !results.mobileAnnotation.mode || results.mobileAnnotation.mode.active !== true ||
      results.mobileAnnotation.mode.commentable < 1 ||
      !results.mobileAnnotation.popover || !results.mobileAnnotation.popover.open ||
      parseFloat(results.mobileAnnotation.popover.textareaFont) < 16 ||
      !results.mobileAnnotation.popover.send || results.mobileAnnotation.popover.send.height < 40 ||
      results.mobileAnnotation.popover.rect.left < -1 ||
      results.mobileAnnotation.popover.rect.right > results.mobileMenu.innerWidth + 1 ||
      !results.mobileAnnotation.sent || !results.mobileAnnotation.sent.popHidden ||
      results.mobileAnnotation.sent.pins < 1 || results.mobileAnnotation.sent.modeActive !== false ||
      errors.length;
    if (failed) exitCode = 2;
  } catch (error) {
    console.error("TEST FAILED", error && error.stack || error);
    exitCode = 1;
  } finally {
    try { child.kill(); } catch (error) { /* ignore */ }
    process.exit(exitCode);
  }
})();
