/* Screenshots the original's WeChat / DingTalk / SSO views after the form is replaced. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = Number(process.env.PORT || 9811);
const url = process.argv[2] || "https://lanhuapp.com/sso/";
const tag = process.argv[3] || "orig";
const outDir = path.join(__dirname, "out", "live");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-third-${Date.now()}`,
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
  async function shot(name) {
    const response = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, `${tag}-${name}.png`), Buffer.from(response.result.data, "base64"));
  }

  try {
    for (const [selector, name] of [[".wx-box", "30-wechat"], [".dingding-box", "31-dingtalk"], [".sso-box", "32-sso"]]) {
      await send("Page.navigate", { url });
      await sleep(3200);
      const clicked = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
      await sleep(1800);
      await shot(name);
      results[name] = {
        clicked,
        text: await evaluate("document.body.innerText"),
        heading: await evaluate(`(() => { const el = document.querySelector('.loginTitle'); return el ? el.innerText : null; })()`),
        box: await evaluate(`(() => {
          const els = Array.from(document.querySelectorAll('div')).filter((el) => el.offsetWidth > 100 && el.offsetHeight > 60);
          return els.slice(0, 8).map((el) => { const r = el.getBoundingClientRect(); return { cls: el.className && el.className.toString(), x: r.x, y: r.y, w: r.width, h: r.height }; });
        })()`)
      };
    }
  } catch (error) {
    results.error = String(error);
    await shot("99-error").catch(() => {});
  }

  fs.writeFileSync(path.join(outDir, `${tag}-third.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2).slice(0, 4000));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
