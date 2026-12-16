/* Walks the sign-in states of the live original and of the rebuild for side-by-side review. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = Number(process.env.PORT || 9803);
const outDir = path.join(__dirname, "out", "live");
fs.mkdirSync(outDir, { recursive: true });

const url = process.argv[2] || "https://lanhuapp.com/sso/";
const tag = process.argv[3] || "orig2";

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-live2-${Date.now()}`,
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
  const results = { states: {} };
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
      throw new Error(JSON.stringify(response.result.exceptionDetails).slice(0, 300));
    }
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function shot(name) {
    await sleep(400);
    const response = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, `${tag}-${name}.png`), Buffer.from(response.result.data, "base64"));
  }
  async function click(selector) {
    const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    await sleep(700);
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
  async function visible(selector) {
    return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const s = getComputedStyle(el); const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; })()`);
  }
  async function text() {
    return evaluate("document.querySelector('#app').innerText");
  }

  try {
    await sleep(3200);
    await fill("input.phoneView", "test@example.com");
    await click(".loginButton.registerButton");
    await shot("11-agree-dialog");
    results.states.dialogText = await text();
    results.states.dialogClose = await visible("#agreeDialog .title .close");

    // agree, then the original should move on to the password page
    const agreed = await click("#agreeDialog .sure, .dialogContent .sure");
    results.states.agreed = agreed;
    await sleep(1800);
    await shot("12-after-agree");
    results.states.afterAgreeText = await text();
    results.states.afterAgreeUrl = await evaluate("location.href");

    // back to the first screen (reload is reliable for both builds)
    await evaluate("location.replace(location.href.split('?')[0].split('#')[0])");
    await sleep(3200);
    await shot("13-back");

    // checkbox
    results.states.checkClick = await click(".agreement .checkBox");
    await shot("14-checked");
    results.states.checkbox = await evaluate(`(() => { const img = document.querySelector('.agreement .checkBox img:not([style*="display: none"])'); return img ? img.getAttribute('src') : null; })()`);

    // focus state
    await evaluate(`document.querySelector('input.phoneView').focus()`);
    await shot("15-focus");
    results.states.focusBorder = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('input.phoneView')); return { border: s.border, margin: s.margin, bg: s.backgroundColor }; })()`);
    await evaluate(`document.querySelector('input.phoneView').blur()`);

    // third-party panels
    if (await click(".wx-box")) {
      await shot("16-wechat");
      results.states.wechatText = await text();
      for (const sel of [".wx_close", ".wx_login_registry .wx_close", ".loginView .back", ".back"]) {
        if (await visible(sel)) { await click(sel); break; }
      }
      await sleep(700);
      await shot("17-wechat-closed");
    }
    if (await click(".dingding-box")) {
      await shot("18-dingtalk");
      results.states.dingtalkText = await text();
      for (const sel of [".dd-close", ".loginView .back", ".back"]) {
        if (await visible(sel)) { await click(sel); break; }
      }
      await sleep(700);
    }
    if (await click(".sso-box")) {
      await shot("19-sso");
      results.states.ssoText = await text();
    }
  } catch (error) {
    results.error = String(error);
    await shot("99-error").catch(() => {});
  }

  fs.writeFileSync(path.join(outDir, `${tag}-states2.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
