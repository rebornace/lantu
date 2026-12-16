/* Screenshots the live original's sign-in states so the rebuild can be compared. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9802;
const outDir = path.join(__dirname, "out", "live");
fs.mkdirSync(outDir, { recursive: true });

const url = process.argv[2] || "https://lanhuapp.com/sso/";
const tag = process.argv[3] || "orig";

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-live-${Date.now()}`,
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
    if (response.result && response.result.exceptionDetails) {
      throw new Error(JSON.stringify(response.result.exceptionDetails).slice(0, 400));
    }
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function shot(name) {
    await sleep(350);
    const response = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, `${tag}-${name}.png`), Buffer.from(response.result.data, "base64"));
  }
  async function click(selector) {
    const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    await sleep(600);
    return ok;
  }
  async function fill(selector, value) {
    return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true; })()`);
  }

  try {
    await sleep(3000);
    await shot("01-home");

    results.emptyClick = await click(".loginButton.registerButton");
    await shot("02-empty-submit");
    results.emptyError = await evaluate(`(() => { const e = document.querySelector('.inputError'); return e ? { text: e.textContent.trim(), hidden: e.hidden, display: getComputedStyle(e).display, box: e.getBoundingClientRect().toJSON() } : null; })()`);
    results.emptyInput = await evaluate(`(() => { const i = document.querySelector('input.phoneView'); const s = getComputedStyle(i); return { border: s.border, bg: s.backgroundColor, cls: i.className }; })()`);

    await fill("input.phoneView", "abc");
    await click(".loginButton.registerButton");
    await shot("03-bad-submit");
    results.badError = await evaluate(`(() => { const e = document.querySelector('.inputError'); return e ? e.textContent.trim() : null; })()`);

    await fill("input.phoneView", "test@example.com");
    await click(".loginButton.registerButton");
    await sleep(1500);
    await shot("04-password");
    results.passwordUrl = await evaluate("location.href");
    results.passwordText = await evaluate(`document.querySelector('#app').innerText`);

    await click(".loginView .back");
    await sleep(500);
    await shot("05-back-home");

    results.agreeClick = await click(".agreement .checkBox");
    await shot("06-checked");

    await click(".wx-box");
    await shot("07-wechat");
    results.wechatText = await evaluate(`document.querySelector('#app').innerText`);
    const closeSelectors = [".wx_close", ".wx_close_img", ".dd-close", ".loginView .back"];
    for (const sel of closeSelectors) {
      if (await evaluate(`!!document.querySelector(${JSON.stringify(sel)})`)) {
        await click(sel);
        break;
      }
    }
    await sleep(600);
    await shot("08-after-wechat");

    await click(".dingding-box");
    await shot("09-dingtalk");
    results.dingtalkText = await evaluate(`document.querySelector('#app').innerText`);

    await evaluate(`(() => { const b = document.querySelector('.dd-close'); if (b) b.click(); return true; })()`);
    await sleep(700);
    await click(".sso-box");
    await shot("10-sso");
    results.ssoText = await evaluate(`document.querySelector('#app').innerText`);
  } catch (error) {
    results.error = String(error);
    await shot("99-error").catch(() => {});
  }

  results.outDir = outDir;
  fs.writeFileSync(path.join(outDir, `${tag}-states.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
