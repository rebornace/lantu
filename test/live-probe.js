/* Small probes: divider geometry and whether a real mouse click checks the agreement box. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = Number(process.env.PORT || 9807);
const url = process.argv[2] || "https://lanhuapp.com/sso/";
const tag = process.argv[3] || "orig";
const outDir = path.join(__dirname, "out", "live");

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-probe-${Date.now()}`,
  url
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
  for (let i = 0; i < 120; i += 1) {
    try {
      const pages = await getJson("/json/list");
      const page = pages.find((item) => item.type === "page" && !item.url.startsWith("devtools"));
      if (page) return page;
    } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("no page");
}

(async () => {
  const results = {};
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
    if (response.result && response.result.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails).slice(0, 300));
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const metrics = (selector) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return { tag: el.tagName, cls: el.className && el.className.toString(), x: +r.x.toFixed(1), y: +r.y.toFixed(1),
      w: +r.width.toFixed(1), h: +r.height.toFixed(1), font: s.fontSize + '/' + s.lineHeight + ' ' + s.fontWeight,
      color: s.color, bg: s.backgroundColor, pad: s.padding, margin: s.margin, border: s.border, radius: s.borderRadius, html: el.outerHTML.slice(0, 180) };
  })()`);

  try {
    await sleep(3200);
    results.line = await metrics(".thirdLogin .line");
    results.or = await metrics(".thirdLogin .text");
    results.third = await metrics(".thirdLogin");
    results.thirdInner = await metrics(".thirdLogin > div");
    results.boxImgs = await evaluate(`(() => Array.from(document.querySelectorAll('.agreement .checkBox img')).map(i => ({ src: i.getAttribute('src'), display: getComputedStyle(i).display })))()`);

    const box = await evaluate(`(() => { const r = document.querySelector('.agreement .checkBox').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await sleep(500);
    results.boxImgsAfterRealClick = await evaluate(`(() => Array.from(document.querySelectorAll('.agreement .checkBox img')).map(i => ({ src: i.getAttribute('src'), display: getComputedStyle(i).display })))()`);
    const response = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, `${tag}-23-real-check.png`), Buffer.from(response.result.data, "base64"));

    // and the label text
    const label = await evaluate(`(() => { const r = document.querySelector('.agreement .lanhuParent').getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2 }; })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: label.x, y: label.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: label.x, y: label.y, button: "left", clickCount: 1 });
    await sleep(400);
    results.boxImgsAfterLabelClick = await evaluate(`(() => Array.from(document.querySelectorAll('.agreement .checkBox img')).map(i => ({ src: i.getAttribute('src'), display: getComputedStyle(i).display })))()`);
  } catch (error) {
    results.error = String(error);
  }

  fs.writeFileSync(path.join(outDir, `${tag}-probe.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
