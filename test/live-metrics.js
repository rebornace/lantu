/* Numeric metrics of the sign-in dialog, password page and checkbox, for both the original and the rebuild. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = Number(process.env.PORT || 9805);
const url = process.argv[2] || "https://lanhuapp.com/sso/";
const tag = process.argv[3] || "orig";
const outDir = path.join(__dirname, "out", "live");
fs.mkdirSync(outDir, { recursive: true });

const child = spawn(edge, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=./AppData/Local\\Temp\\edge-metrics-${Date.now()}`,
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
      throw new Error(JSON.stringify(response.result.exceptionDetails).slice(0, 300));
    }
    return response.result.result.value;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function shot(name) {
    await sleep(300);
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
  const metrics = (selector) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return { tag: el.tagName, cls: el.className && el.className.toString(), x: +r.x.toFixed(1), y: +r.y.toFixed(1),
      w: +r.width.toFixed(1), h: +r.height.toFixed(1), font: s.fontSize + '/' + s.lineHeight + ' ' + s.fontWeight,
      color: s.color, bg: s.backgroundColor, pad: s.padding, margin: s.margin, border: s.border, radius: s.borderRadius,
      html: el.outerHTML.slice(0, 220) };
  })()`);

  try {
    await sleep(3200);
    results.home = {
      title: await metrics(".loginTitle"),
      label: await metrics(".inputTitle"),
      input: await metrics("input.phoneView"),
      button: await metrics(".loginButton"),
      agree: await metrics(".agreement"),
      box: await metrics(".agreement .checkBox"),
      boxImg: await metrics(".agreement .checkBox img"),
      third: await metrics(".thirdLogin"),
      row: await metrics(".open_wx_btn"),
      wx: await metrics(".wx-box"),
      ding: await metrics(".dingding-box"),
      sso: await metrics(".sso-box")
    };

    await fill("input.phoneView", "test@example.com");
    await click(".loginButton.registerButton");
    await sleep(500);
    results.dialog = {
      overlay: await metrics(".dialogContent"),
      card: await metrics(".dialogContent .dialog"),
      title: await metrics(".dialogContent .dialog .title"),
      titleFirst: await metrics(".dialogContent .dialog .title span"),
      content: await metrics(".dialogContent .dialog .content"),
      buttons: await metrics(".dialogContent .dialog .butttonContent"),
      cancel: await metrics(".dialogContent .dialog .butttonContent .cancle"),
      sure: await metrics(".dialogContent .dialog .butttonContent .sure"),
      closeCandidates: await evaluate(`(() => {
        const d = document.querySelector('.dialogContent .dialog');
        if (!d) return null;
        return Array.from(d.querySelectorAll('*')).slice(0, 12).map((el) => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName, cls: el.className && el.className.toString(), x: +r.x.toFixed(1), y: +r.y.toFixed(1),
            w: +r.width.toFixed(1), h: +r.height.toFixed(1), html: el.outerHTML.slice(0, 160) };
        });
      })()`)
    };
    await shot("20-dialog");

    // does a close control dismiss it?
    results.dialogClose = await evaluate(`(() => {
      const d = document.querySelector('.dialogContent .dialog');
      if (!d) return 'no dialog';
      const cand = d.querySelector('img, .close, [class*="close"]');
      if (!cand) return 'none';
      cand.click();
      return { clicked: cand.outerHTML.slice(0, 120), stillOpen: !!document.querySelector('.dialogContent') && getComputedStyle(document.querySelector('.dialogContent')).display !== 'none' };
    })()`);
    await sleep(500);
    results.dialogAfterClose = await evaluate(`(() => { const d = document.querySelector('.dialogContent'); return d ? getComputedStyle(d).display : 'gone'; })()`);

    // reopen if needed and agree
    if (results.dialogAfterClose === 'none' || results.dialogAfterClose === 'gone') {
      await click(".loginButton.registerButton");
      await sleep(400);
    }
    await click(".dialogContent .butttonContent .sure");
    await sleep(1800);
    results.password = {
      url: await evaluate("location.href"),
      back: await metrics(".loginTitle .back, .loginView .back, .back"),
      title: await metrics(".loginView .loginTitle"),
      chip: await metrics(".accountInput"),
      label: await metrics(".loginView .inputTitle"),
      input: await metrics(".loginView input.phoneView"),
      eye: await metrics(".passView .eye, .passView .check"),
      button: await metrics(".loginButton"),
      tip: await metrics(".loginTip"),
      tipLeft: await metrics(".loginTip > div"),
      tipRight: await metrics(".loginTip .blue:last-child")
    };
    await shot("21-password");

    // checkbox on the first screen
    await evaluate("location.replace(location.href.split('?')[0].split('#')[0])");
    await sleep(3200);
    results.beforeCheck = await evaluate(`(() => Array.from(document.querySelectorAll('.agreement .checkBox img')).map(i => ({ src: i.getAttribute('src'), display: getComputedStyle(i).display })))()`);
    await click(".agreement .checkBox");
    results.afterCheck = await evaluate(`(() => Array.from(document.querySelectorAll('.agreement .checkBox img')).map(i => ({ src: i.getAttribute('src'), display: getComputedStyle(i).display })))()`);
    await shot("22-checked");
  } catch (error) {
    results.error = String(error);
    await shot("99-error").catch(() => {});
  }

  fs.writeFileSync(path.join(outDir, `${tag}-metrics.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
  setTimeout(() => process.exit(0), 500);
})();
