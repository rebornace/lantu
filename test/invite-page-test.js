/* An invite link opens the sign-in form with the inviter above it; a plain visit
   keeps the welcome title. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const browser = process.env.BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9815;
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(browser, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, "--window-size=1440,900",
  `--user-data-dir=${path.join(os.tmpdir(), "chrome-invite-" + Date.now())}`,
  "file:///" + dist.replace(/\\/g, "/") + "?invite=inviter@example.com&team=" + encodeURIComponent("自用")
], { stdio: "ignore" });

const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

(async () => {
  const results = {};
  try {
    let page;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((p) => p.type === "page"); } catch (e) { /* retry */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("no page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(r.result.data, "base64")); };

    await send("Page.enable"); await send("Runtime.enable");
    await sleep(1800);
    await shot("invite-01-landing");

    results.invited = await ev(`(() => {
      const head = document.getElementById('inviteHead');
      const title = document.querySelector('.loginView .loginTitle');
      const box = head.getBoundingClientRect();
      const avatar = document.getElementById('inviteAvatar').getBoundingClientRect();
      return {
        headVisible: !head.hidden && box.height > 0,
        titleHidden: title.hidden,
        name: document.getElementById('inviteName').textContent,
        team: document.getElementById('inviteTeamName').textContent,
        avatar: { w: Math.round(avatar.width), h: Math.round(avatar.height) },
        formWidth: Math.round(document.querySelector('.loginView .passView').getBoundingClientRect().width)
      };
    })()`);

    /* the plain page keeps the welcome title */
    await ev(`location.href = location.href.split('?')[0]; true`);
    await sleep(1500);
    results.plain = await ev(`(() => {
      const head = document.getElementById('inviteHead');
      const title = document.querySelector('.loginView .loginTitle');
      return { headHidden: head.hidden, titleVisible: !title.hidden };
    })()`);

    results.checks = {
      inviteShown: results.invited.headVisible === true && results.invited.titleHidden === true,
      inviteText: results.invited.name === 'inviter@example.com' && results.invited.team === '自用',
      avatarForty: results.invited.avatar.w === 40 && results.invited.avatar.h === 40,
      plainKeepsTitle: results.plain.headHidden === true && results.plain.titleVisible === true
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
