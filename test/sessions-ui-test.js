/* Account menu > Sign-in devices: lists active sessions with current badge,
   revokes one other device and signs out all other devices while keeping the
   current browser signed in. Runs the real server and headless Chrome/Edge. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-sessions-ui-"));
const port = 16820 + Math.floor(Math.random() * 60);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "sessions-ui.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

function request(method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

let browser = null;

(async () => {
  const results = {};
  const errors = [];
  try {
    await waitForServer();
    const account = "sessions@example.com";
    const password = "session manager password";
    const registered = await request("POST", "/api/auth/register", "", {
      account, password, name: "会话测试"
    }, { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36" });
    const sessionA = registered.json.token;
    const loginB = await request("POST", "/api/auth/login", "", { account, password }, {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120.0 Safari/537.36"
    });
    const sessionB = loginB.json.token;
    const loginC = await request("POST", "/api/auth/login", "", { account, password }, {
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1"
    });
    const sessionC = loginC.json.token;
    results.setup = { register: registered.status, loginB: loginB.status, loginC: loginC.status };

    browser = spawn(edge, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      "--remote-debugging-port=" + debugPort, "--window-size=1440,900",
      "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"
    ], { stdio: "ignore" });
    let page = null;
    for (let i = 0; i < 100 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(150);
    }
    if (!page) throw new Error("no browser page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails || {};
        errors.push((detail.exception && detail.exception.description) || detail.text || "exception");
      }
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params: params || {} }));
    });
    const ev = async (expression) => {
      const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (reply.result.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails));
      return reply.result.result.value;
    };
    const waitFor = async (expression, timeout = 15000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* retry */ }
        await sleep(150);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(800);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(sessionA) +
      "); localStorage.setItem('yt_cloud_account', " + JSON.stringify(account) +
      "); localStorage.setItem('yt_account', " + JSON.stringify(account) + "); true");
    await send("Page.reload", { ignoreCache: true });
    await sleep(700);
    await waitFor("!document.getElementById('workbench').hidden");

    await ev("document.getElementById('wbAvatar').click(); true");
    await waitFor("!document.getElementById('wbUserMenu').hidden");
    await ev("document.getElementById('wbSessionsRow').click(); true");
    await waitFor("!document.getElementById('wbSessionsModal').hidden && document.querySelectorAll('#wbSessionList .ps-token-row').length === 3");
    results.modal = await ev(`({
      rows: document.querySelectorAll('#wbSessionList .ps-token-row').length,
      current: document.querySelectorAll('#wbSessionList .wb-session-current').length,
      revokeButtons: document.querySelectorAll('#wbSessionList [data-session-revoke]').length,
      text: document.getElementById('wbSessionList').innerText.replace(/\\s+/g, ' ').trim(),
      emptyHidden: document.getElementById('wbSessionEmpty').hidden
    })`);

    const firstRevoke = await ev("document.querySelector('#wbSessionList [data-session-revoke]').getAttribute('data-session-revoke')");
    await ev("document.querySelector('#wbSessionList [data-session-revoke]').click(); true");
    await waitFor("document.querySelectorAll('#wbSessionList .ps-token-row').length === 2");
    results.afterOne = await ev(`({
      rows: document.querySelectorAll('#wbSessionList .ps-token-row').length,
      current: document.querySelectorAll('#wbSessionList .wb-session-current').length,
      revokeButtons: document.querySelectorAll('#wbSessionList [data-session-revoke]').length
    })`);
    const apiAfterOne = await request("GET", "/api/me/sessions", sessionA);
    results.apiAfterOne = (apiAfterOne.json && apiAfterOne.json.sessions || []).length;

    await ev("document.getElementById('wbSessionsRevokeOthers').click(); true");
    await waitFor("document.querySelectorAll('#wbSessionList .ps-token-row').length === 1");
    await sleep(250);
    results.afterOthers = await ev(`({
      rows: document.querySelectorAll('#wbSessionList .ps-token-row').length,
      current: document.querySelectorAll('#wbSessionList .wb-session-current').length,
      revokeButtons: document.querySelectorAll('#wbSessionList [data-session-revoke]').length,
      toast: document.getElementById('wbToast').textContent
    })`);
    const meA = await request("GET", "/api/me", sessionA);
    const meB = await request("GET", "/api/me", sessionB);
    const meC = await request("GET", "/api/me", sessionC);
    results.tokens = { a: meA.status, b: meB.status, c: meC.status };
    await ev("document.getElementById('wbSessionsCancel').click(); true");
    await waitFor("document.getElementById('wbSessionsModal').hidden");
    results.closed = await ev("document.getElementById('wbSessionsModal').hidden");

    const checks = [
      [results.setup.register === 201 && results.setup.loginB === 200 && results.setup.loginC === 200, "three sessions created"],
      [results.modal.rows === 3 && results.modal.current === 1 && results.modal.revokeButtons === 2 && results.modal.emptyHidden, "modal lists sessions with current badge and actions"],
      [results.modal.text.includes("Chrome") && results.modal.text.includes("Edge") && results.modal.text.includes("Safari") &&
        results.modal.text.includes("macOS") && results.modal.text.includes("Windows") && results.modal.text.includes("iOS") &&
        results.modal.text.includes("当前设备") && results.modal.text.includes("IP 127.0.0.1"), "device labels and metadata are readable"],
      [Boolean(firstRevoke) && results.afterOne.rows === 2 && results.afterOne.current === 1 && results.afterOne.revokeButtons === 1 && results.apiAfterOne === 2, "revoking one other session updates the list"],
      [results.afterOthers.rows === 1 && results.afterOthers.current === 1 && results.afterOthers.revokeButtons === 0 && results.afterOthers.toast.includes("其他设备"), "revoking others keeps only the current session"],
      [results.tokens.a === 200 && results.tokens.b === 401 && results.tokens.c === 401, "revoked sessions can no longer call the server"],
      [results.closed === true && errors.length === 0, "modal closes cleanly with no page errors"]
    ];
    let failed = 0;
    for (const [ok, label] of checks) {
      console.log((ok ? "ok   - " : "FAIL - ") + label);
      if (!ok) failed += 1;
    }
    if (failed) console.log(JSON.stringify({ results, errors }, null, 2));
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.log("FAIL - " + String((error && error.stack) || error));
    console.log(JSON.stringify({ results, errors, server: serverOutput.slice(-400) }, null, 2));
    process.exitCode = 1;
  } finally {
    try { if (browser) browser.kill(); } catch (error) { /* ignore */ }
    try { server.kill(); } catch (error) { /* ignore */ }
    await sleep(100);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
})();
