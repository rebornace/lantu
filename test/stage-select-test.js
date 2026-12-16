/* Verifies the stage canvas behaves like the signed-in original: a board can be
   selected directly, shift-click adds, right-drag box-selects, double-click
   opens the annotation page and right-click opens the board menu. */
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
  `--user-data-dir=./AppData/Local\\Temp\\edge-stage-${Date.now()}`,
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
  const results = {};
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
    async function shot(name) {
      const response = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(response.result.data, "base64"));
    }
    async function pointAt(selector) {
      return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; })()`);
    }
    async function clickAt(point, modifiers) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, modifiers: modifiers || 0 });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1, modifiers: modifiers || 0 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1, modifiers: modifiers || 0 });
      await sleep(240);
    }
    async function clickSelector(selector, modifiers) {
      const point = await pointAt(selector);
      await clickAt(point, modifiers);
    }
    async function key(key, modifiers) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key === "Escape" ? "Escape" : key, windowsVirtualKeyCode: key === "Escape" ? 27 : 0, modifiers: modifiers || 0 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key === "Escape" ? "Escape" : key, windowsVirtualKeyCode: key === "Escape" ? 27 : 0, modifiers: modifiers || 0 });
      await sleep(200);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1600);

    results.initial = await evaluate(`({
      open: !document.getElementById('projectPage').hidden,
      boards: document.querySelectorAll('.pj-artboard').length,
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      hint: document.getElementById('pjShiftTip').textContent.trim(),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth
    })`);

    await clickSelector(".pj-group-row[data-group-name=\"交易\"]");
    results.folderSelect = await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.getAttribute('data-group-name') === '交易'); const group = row && row.closest('.pj-group');
      return {
        isCurrent: group.querySelector('.pj-group-row').classList.contains('is-current'),
        bg: getComputedStyle(group.querySelector('.pj-group-row')).backgroundColor,
        staysCollapsed: !group.classList.contains('is-open'),
        canvasBoards: document.querySelectorAll('.pj-artboard').length,
        frameLabel: document.querySelector('.pj-group-label').textContent.replace(/\\s+/g, ' ').trim(),
        selectedBoards: document.querySelectorAll('.pj-artboard.is-selected').length,
        treeSelected: document.querySelectorAll('.pj-board-item.is-active').length
      };
    })()`);
    await shot("20a-stage-folder-select");

    await clickSelector(".pj-artboard .pj-screen-wrap");
    results.folderCanvasPick = await evaluate(`({
      selectedBoards: document.querySelectorAll('.pj-artboard.is-selected').length,
      treeSelected: document.querySelectorAll('.pj-board-item.is-active').length,
      folderCurrent: document.querySelectorAll('.pj-group-row.is-current').length,
      canvasBoards: document.querySelectorAll('.pj-artboard').length
    })`);

    await clickSelector(".pj-group-row[data-group-name=\"交易\"]");
    results.folderReselect = await evaluate(`document.querySelectorAll('.pj-artboard.is-selected').length`);

    await clickSelector(".pj-group-row[data-group-name=\"交易\"] [data-group-caret]");
    results.folderCaret = await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('.pj-group-row')).find(r => r.getAttribute('data-group-name') === '交易'); const group = row && row.closest('.pj-group');
      return {
        expanded: group.classList.contains('is-open'),
        stillCurrent: group.querySelector('.pj-group-row').classList.contains('is-current'),
        canvasBoards: document.querySelectorAll('.pj-artboard').length,
        frameLabel: document.querySelector('.pj-group-label').textContent.replace(/\\s+/g, ' ').trim()
      };
    })()`);

    await clickSelector(".pj-group-row[data-group-name=\"交易\"] + .pj-group-items .pj-board-item");
    results.folderBoard = await evaluate(`({
      canvasBoards: document.querySelectorAll('.pj-artboard').length,
      selectedBoards: document.querySelectorAll('.pj-artboard.is-selected').length,
      treeActive: document.querySelectorAll('.pj-board-item.is-active').length,
      folderCurrent: document.querySelectorAll('.pj-group-row.is-current').length
    })`);

    await clickSelector(".pj-group-row[data-group-name=\"首页\"]");
    results.folderBack = await evaluate(`({
      canvasBoards: document.querySelectorAll('.pj-artboard').length,
      frameLabel: document.querySelector('.pj-group-label').textContent.replace(/\\s+/g, ' ').trim()
    })`);

    await key("0");
    await sleep(350);
    await clickSelector(".pj-artboard .pj-screen-wrap");
    results.single = await evaluate(`(() => {
      const board = document.querySelector('.pj-artboard');
      const wrap = board.querySelector('.pj-screen-wrap');
      return {
        selected: document.querySelectorAll('.pj-artboard.is-selected').length,
        border: getComputedStyle(wrap, '::after').borderTopColor,
        nameColor: getComputedStyle(board.querySelector('.pj-artboard-name')).color,
        treeActive: document.querySelectorAll('.pj-board-item.is-active').length,
        treeBg: document.querySelector('.pj-board-item.is-active') ? getComputedStyle(document.querySelector('.pj-board-item.is-active')).backgroundColor : null
      };
    })()`);
    await shot("20-stage-selected");

    const second = await pointAt('.pj-artboard[data-sel-key="1-1"] .pj-screen-wrap');
    await clickAt(second, 8);
    results.multi = await evaluate(`({
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      treeActive: document.querySelectorAll('.pj-board-item.is-active').length
    })`);
    await shot("21-stage-multi");

    await key("Escape");
    results.afterEscape = await evaluate(`document.querySelectorAll('.pj-artboard.is-selected').length`);

    const first = await pointAt(".pj-artboard .pj-screen-wrap");
    const empty = await evaluate(`(() => { const r = document.getElementById('pjCanvas').getBoundingClientRect(); return { x: r.left + 18, y: r.top + 18 }; })()`);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: empty.x, y: empty.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: empty.x, y: empty.y, button: "right", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: second.right - 20, y: second.bottom - 20, button: "right", buttons: 2 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: second.right - 20, y: second.bottom - 20, button: "right", clickCount: 1 });
    await sleep(350);
    results.boxSelect = await evaluate(`({
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      marqueeHidden: document.querySelector('.pj-marquee').hidden
    })`);
    await shot("22-stage-box-select");

    await clickSelector(".pj-artboard .pj-screen-wrap");
    results.singleAfterBox = await evaluate(`document.querySelectorAll('.pj-artboard.is-selected').length`);
    const ctxPoint = await pointAt(".pj-artboard .pj-screen-wrap");
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ctxPoint.x, y: ctxPoint.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: ctxPoint.x, y: ctxPoint.y, button: "right", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: ctxPoint.x, y: ctxPoint.y, button: "right", clickCount: 1 });
    await sleep(250);
    const realMenuOpen = await evaluate(`!document.getElementById('pjContext').hidden`);
    if (!realMenuOpen) {
      await evaluate(`(() => { const el = document.querySelector('.pj-artboard .pj-screen-wrap'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 40, button: 2 })); })()`);
      await sleep(250);
    }
    results.realRightClick = realMenuOpen;
    results.context = await evaluate(`({
      open: !document.getElementById('pjContext').hidden,
      items: Array.from(document.querySelectorAll('#pjContextBody [data-pjctx]')).map(function (b) { return b.textContent.trim(); })
    })`);
    await shot("23-stage-context");

    await evaluate(`document.querySelector('[data-pjctx="rename"]').click()`);
    await sleep(200);
    results.renameOpen = await evaluate(`Boolean(document.querySelector('.pj-artboard-title[contenteditable="true"]'))`);
    await evaluate(`(() => { const el = document.querySelector('.pj-artboard-title[contenteditable="true"]'); el.textContent = '新的设计图'; el.dispatchEvent(new FocusEvent('blur')); })()`);
    await sleep(250);
    results.renamed = await evaluate(`document.querySelector('.pj-artboard-title').textContent`);

    await evaluate(`(() => { const el = document.querySelector('.pj-artboard .pj-screen-wrap'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 40, button: 2 })); })()`);
    await sleep(200);
    await evaluate(`document.querySelector('[data-pjctx="delete"]').click()`);
    await sleep(300);
    results.deleted = await evaluate(`({ boards: document.querySelectorAll('.pj-artboard').length, toast: document.getElementById('pjToast').textContent })`);
    await key("z", 2);
    results.undo = await evaluate(`({ boards: document.querySelectorAll('.pj-artboard').length, toast: document.getElementById('pjToast').textContent })`);

    const panBefore = await evaluate(`document.getElementById('pjWorld').style.transform`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: empty.x, y: empty.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: empty.x, y: empty.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: empty.x + 120, y: empty.y + 70, button: "left", buttons: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: empty.x + 120, y: empty.y + 70, button: "left", clickCount: 1 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await sleep(250);
    const panAfter = await evaluate(`document.getElementById('pjWorld').style.transform`);
    results.spacePan = { moved: panBefore !== panAfter, before: panBefore, after: panAfter };
    await key("0");

    const dbl = await pointAt(".pj-artboard .pj-screen-wrap");
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dbl.x, y: dbl.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: dbl.x, y: dbl.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dbl.x, y: dbl.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: dbl.x, y: dbl.y, button: "left", clickCount: 2 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dbl.x, y: dbl.y, button: "left", clickCount: 2 });
    await sleep(500);
    results.doubleClick = await evaluate(`({
      specOpen: document.getElementById('projectPage').classList.contains('pj-spec-page'),
      panel: !document.getElementById('pjSpec').hidden
    })`);
    await shot("24-stage-double-click");
    await key("Escape");

    await send("Emulation.setDeviceMetricsOverride", { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(900);
    const tablet = await pointAt(".pj-screen-wrap");
    if (tablet) await clickAt(tablet);
    results.tablet = await evaluate(`({
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      hint: getComputedStyle(document.getElementById('pjShiftTip')).display
    })`);
    await shot("24b-stage-768");

    await evaluate(`document.getElementById('pjTreeFab').click()`);
    await sleep(500);
    await clickSelector(".pj-group-row[data-group-name=\"交易\"]");
    results.tabletFolder = await evaluate(`({
      canvasBoards: document.querySelectorAll('.pj-artboard').length,
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      drawerOpen: document.getElementById('pjTree').classList.contains('is-open'),
      folderCurrent: document.querySelectorAll('.pj-group-row.is-current').length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth
    })`);
    await shot("24c-stage-768-folder");

    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(900);
    const phone = await pointAt(".pj-screen-wrap");
    if (phone) await clickAt(phone);
    results.phone = await evaluate(`({
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      hint: getComputedStyle(document.getElementById('pjShiftTip')).display
    })`);
    await shot("25-stage-phone");

    await evaluate(`document.getElementById('pjTreeFab').click()`);
    await sleep(500);
    await clickSelector(".pj-group-row[data-group-name=\"交易\"]");
    results.phoneFolder = await evaluate(`({
      canvasBoards: document.querySelectorAll('.pj-artboard').length,
      selected: document.querySelectorAll('.pj-artboard.is-selected').length,
      drawerOpen: document.getElementById('pjTree').classList.contains('is-open'),
      folderCurrent: document.querySelectorAll('.pj-group-row.is-current').length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth
    })`);
    await shot("25b-stage-phone-folder");

    results.errors = errors;
    console.log(JSON.stringify(results, null, 2));
    if (errors.length) process.exitCode = 1;
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    results.errors = errors;
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
