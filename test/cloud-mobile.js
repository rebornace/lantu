/* 390 / 768 sanity after adding the cloud chip: no sideways scroll, header fits. */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
const port = 9666;
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=./AppData/Local\\Temp\\edge-mobile-${Date.now()}`,
  "file:///" + dist.replace(/\\/g, "/") + "#/item"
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
    if (message.method === "Runtime.exceptionThrown") errors.push("exception");
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") errors.push("console error");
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
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await send("Page.enable");
  await send("Runtime.enable");
  await sleep(900);

  for (const width of [390, 768]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
    await sleep(700);
    results[width] = await evaluate(`(() => {
      const chip = document.getElementById('wbCloudChip');
      const header = document.querySelector('.wb-top');
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: innerWidth,
        chipWidth: chip ? Math.round(chip.getBoundingClientRect().width) : null,
        chipText: chip ? chip.textContent.trim() : null,
        headerWidth: header ? Math.round(header.getBoundingClientRect().width) : null
      };
    })()`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "cloud-mobile-" + width + ".png"), Buffer.from(shot.result.data, "base64"));
  }
  results.errors = errors;
  console.log(JSON.stringify(results, null, 2));
  child.kill();
  setTimeout(() => process.exit(0), 250);
})();
