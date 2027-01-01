/* Account tokens: a token that stands for a person rather than for one project, for agents that work across
   projects. Through the API — making one, what it may do, what a token may hand out, revoking — and through the
   page's account menu, with a real server and headless Chrome. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { executable: chrome, profileDir } = require("./browser");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-account-token-"));
const port = 12640 + Math.floor(Math.random() * 60);
const debugPort = port + 200;
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "account-token.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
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

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

let browser = null;

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "账号令牌测试"
    });
    const session = owner.json.token;
    await request("POST", "/api/projects", session, { id: "acct-a", name: "账号令牌项目" });

    /* ---- the API ---- */
    const made = await request("POST", "/api/me/tokens", session, { name: "Claude Code", scopes: ["read", "write", "manage"], expiresInDays: 30 });
    const accountToken = made.json && made.json.token;
    const accountRecord = made.json && made.json.record;
    const flags = await request("POST", "/api/me/tokens", session, { name: "带团队", team: true, download: true });
    const teamToken = flags.json && flags.json.token;
    const adminMade = await request("POST", "/api/me/tokens", session, { name: "管理员", scopes: ["read", "manage"] });
    const adminToken = adminMade.json && adminMade.json.token;
    const projectMade = await request("POST", "/api/projects/acct-a/tokens", session, { name: "项目 Token", manage: true });
    const projectToken = projectMade.json && projectMade.json.token;

    const listed = await request("GET", "/api/me/tokens", session);
    const anonymous = await request("GET", "/api/me/tokens", "");
    const withAccountToken = {
      projects: await request("GET", "/api/v1/projects", accountToken),
      created: await request("POST", "/api/v1/projects", accountToken, { name: "令牌新建的项目" }),
      tokens: await request("GET", "/api/v1/tokens", accountToken)
    };
    const withProjectToken = {
      projects: await request("GET", "/api/v1/projects", projectToken),
      create: await request("POST", "/api/v1/projects", projectToken, { name: "不该成功" }),
      tokens: await request("GET", "/api/v1/tokens", projectToken)
    };
    /* a token hands out only what it has: the account token has no team scope */
    const child = await request("POST", "/api/v1/tokens", accountToken, { name: "子令牌", scopes: ["read", "write"] });
    const childToken = child.json && child.json.token;
    const childTooMuch = await request("POST", "/api/v1/tokens", accountToken, { name: "越权", scopes: ["read", "team"] });
    const projectChild = await request("POST", "/api/v1/projects/acct-a/tokens", projectToken, { name: "越权的项目令牌", scopes: ["read", "download"] });
    const revokeChild = await request("DELETE", "/api/v1/tokens/" + encodeURIComponent((child.json && child.json.record && child.json.record.id) || ""), accountToken);
    const childAfterRevoke = await request("GET", "/api/v1/projects", childToken);
    const projectRecordId = (projectMade.json && projectMade.json.record && projectMade.json.record.id) || "";
    const revokeProjectTokenFromAccount = await request("DELETE", "/api/me/tokens/" + encodeURIComponent(projectRecordId), session);
    /* where a project token is revoked: with its project */
    const revokeProjectToken = await request("DELETE", "/api/projects/acct-a/tokens/" + encodeURIComponent(projectRecordId), session);
    const projectTokenAfterRevoke = await request("GET", "/api/v1/projects", projectToken);
    const revokeWithoutManage = await request("DELETE", "/api/v1/tokens/" + encodeURIComponent((accountRecord && accountRecord.id) || ""), teamToken);
    const revokeAccountToken = await request("DELETE", "/api/v1/tokens/" + encodeURIComponent((accountRecord && accountRecord.id) || ""), adminToken);
    const accountTokenAfterRevoke = await request("GET", "/api/v1/projects", accountToken);
    const audit = await request("GET", "/api/teams/" + owner.json.team.id + "/audit?limit=200", session);

    results.api = {
      made: { status: made.status, raw: String(accountToken || "").slice(0, 4), record: accountRecord },
      flags: flags.json && flags.json.record && flags.json.record.scopes,
      listed: listed.json && listed.json.tokens.map((row) => ({ name: row.name, kind: row.kind, scopes: row.scopes })),
      accountToken: {
        projects: withAccountToken.projects.status,
        created: withAccountToken.created.status,
        tokens: withAccountToken.tokens.status
      },
      projectToken: {
        projects: withProjectToken.projects.status,
        create: withProjectToken.create.status,
        tokens: withProjectToken.tokens.status
      },
      child: { status: child.status, scopes: child.json && child.json.record && child.json.record.scopes },
      childTooMuch: { status: childTooMuch.status, body: childTooMuch.json },
      projectChild: { status: projectChild.status, scopes: projectChild.json && projectChild.json.record && projectChild.json.record.scopes },
      revokeChild: revokeChild.status,
      childAfterRevoke: childAfterRevoke.status,
      revokeProjectTokenFromAccount: revokeProjectTokenFromAccount.status,
      revokeProjectToken: revokeProjectToken.status,
      projectTokenAfterRevoke: projectTokenAfterRevoke.status,
      revokeWithoutManage: revokeWithoutManage.status,
      revokeAccountToken: revokeAccountToken.status,
      accountTokenAfterRevoke: accountTokenAfterRevoke.status
    };

    /* ---- the page ---- */
    browser = spawn(chrome, [
      "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`, "--window-size=1440,900",
      `--user-data-dir=${profileDir("chrome-account-token-")}`,
      base + "/#/item"
    ], { stdio: "ignore" });

    const getJson = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: debugPort, path: p }, (r) => { let d = ""; r.on("data", (c) => { d += c; }); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on("error", rej));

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
    const waitFor = async (expression, timeout = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await ev(expression)) return true;
        await sleep(180);
      }
      throw new Error("timed out waiting for: " + expression);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await sleep(1000);
    await ev(`localStorage.setItem('yt_cloud_token', ${JSON.stringify(session)}); localStorage.setItem('yt_account', 'owner@example.com'); localStorage.setItem('yt_cloud_account', 'owner@example.com'); true`);
    await send("Page.reload");
    await waitFor(`document.querySelectorAll('#wbCards .wb-card').length >= 1`);
    await waitFor(`Boolean(document.querySelector('#wbAvatar'))`);

    await ev(`document.getElementById('wbAvatar').click()`);
    await waitFor(`!document.getElementById('wbUserMenu').hasAttribute('hidden')`);
    await ev(`document.getElementById('wbTokensRow').click()`);
    await waitFor(`!document.getElementById('wbTokensModal').hasAttribute('hidden')`);
    await waitFor(`document.querySelectorAll('#wbTokenList .ps-token-row').length >= 4`);
    results.page = {
      opened: await ev(`({
        menuClosed: document.getElementById('wbUserMenu').hasAttribute('hidden'),
        rows: Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).map((row) => row.textContent),
        empty: !document.getElementById('wbTokenEmpty').hidden
      })`)
    };

    await ev(`document.getElementById('wbTokenName').value = 'Codex'; document.getElementById('wbTokenWrite').checked = true; true`);
    await ev(`document.getElementById('wbTokenCreate').click()`);
    await waitFor(`!document.getElementById('wbTokenNew').hasAttribute('hidden')`);
    results.page.created = await ev(`({
      raw: document.getElementById('wbTokenValue').textContent.slice(0, 4),
      rows: document.querySelectorAll('#wbTokenList .ps-token-row').length,
      lastRow: Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).map((row) => row.textContent).find((text) => text.indexOf('Codex') > -1),
      toast: document.getElementById('wbToast').textContent,
      nameCleared: document.getElementById('wbTokenName').value === '',
      writeCleared: document.getElementById('wbTokenWrite').checked === false
    })`);

    const createdToken = await ev(`document.getElementById('wbTokenValue').textContent`);
    const createdWorks = await request("GET", "/api/v1/projects", createdToken);
    const createdDenied = await request("POST", "/api/v1/projects", createdToken, { name: "写令牌不能建项目" });

    await ev(`Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).find((row) => row.textContent.indexOf('Codex') > -1).querySelector('button').click()`);
    await waitFor(`Boolean(document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]'))`);
    await ev(`document.querySelector('.wb-dialog-layer [data-wb-dialog-ok]').click()`);
    await waitFor(`Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).find((row) => row.textContent.indexOf('Codex') > -1).textContent.indexOf('已撤销') > -1`);
    results.page.revoked = {
      row: await ev(`Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).find((row) => row.textContent.indexOf('Codex') > -1).textContent`),
      buttons: await ev(`Array.from(document.querySelectorAll('#wbTokenList .ps-token-row')).find((row) => row.textContent.indexOf('Codex') > -1).querySelectorAll('button').length`)
    };
    const createdAfterRevoke = await request("GET", "/api/v1/projects", createdToken);

    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await waitFor(`document.getElementById('wbTokensModal').hasAttribute('hidden')`);
    results.page.escapeClosed = true;

    results.audit = (audit.json && audit.json.events || [])
      .filter((event) => event.kind.indexOf("api.token.") === 0)
      .map((event) => event.kind + (event.payload && event.payload.project ? " (project)" : " (account)"));

    const checks = [
      [made.status === 201 && String(accountToken || "").startsWith("ytk_") && accountRecord && accountRecord.scopes.join() === "read,write,manage" && accountRecord.kind === "pat" && accountRecord.projectId === null, "an account token is made with the scopes asked for"],
      [results.api.flags && results.api.flags.join() === "read,download,team", "scope flags work, team included"],
      [Boolean(listed.json) && listed.json.tokens.some((row) => row.name === "Claude Code") && !listed.json.tokens.some((row) => row.name === "项目 Token") && !("token" in (listed.json.tokens[0] || {})), "the account lists its own tokens, without project tokens and without values"],
      [anonymous.status === 401, "listing needs a session"],
      [withAccountToken.projects.status === 200 && withAccountToken.projects.json.projects.some((row) => row.id === "acct-a") && withAccountToken.created.status === 201 && withAccountToken.tokens.status === 200, "an account token lists, makes and manages across projects"],
      [withProjectToken.projects.status === 200 && withProjectToken.create.status === 403 && withProjectToken.create.json.error.code === "project_token" && withProjectToken.tokens.status === 403, "a project token stays in its project"],
      [child.status === 201 && child.json.record.scopes.join() === "read,write" && childToken && revokeChild.status === 200 && childAfterRevoke.status === 401, "a token made by a token works until it is revoked"],
      [childTooMuch.status === 403 && (childTooMuch.json.error.message || "").indexOf("team") > -1, "a token cannot hand out a scope it has not got"],
      [projectChild.status === 403, "nor can a project token, for the download scope"],
      [revokeProjectTokenFromAccount.status === 404, "a project token is not revoked from the account"],
      [revokeProjectToken.status === 200 && projectTokenAfterRevoke.status === 401, "it is revoked with its project, and stops working"],
      [revokeWithoutManage.status === 403, "revoking takes the manage scope"],
      [revokeAccountToken.status === 200 && accountTokenAfterRevoke.status === 401, "an account token revokes another, which then stops working"],
      [results.page.opened.menuClosed && results.page.opened.rows.length === 4 && results.page.opened.rows.filter((text) => text.indexOf("已撤销") > -1).length === 2 && !results.page.opened.empty, "the account menu opens the tokens with the tokens made through the API"],
      [results.page.created.raw === "ytk_" && results.page.created.rows === 5 && results.page.created.lastRow.indexOf("写入") > -1 && results.page.created.lastRow.indexOf("管理") < 0 && results.page.created.toast.indexOf("已创建") > -1 && results.page.created.nameCleared && results.page.created.writeCleared, "the page makes a token, shows it once and lists it with its scopes"],
      [createdWorks.status === 200 && createdDenied.status === 403, "the token made in the page works, within its scopes"],
      [results.page.revoked.row.indexOf("已撤销") > -1 && results.page.revoked.buttons === 0 && createdAfterRevoke.status === 401, "revoking in the page stops the token"],
      [results.page.escapeClosed === true, "Escape closes the dialog"],
      [["api.token.created (project)", "api.token.created (account)", "api.token.revoked (project)", "api.token.revoked (account)"].every((kind) => results.audit.indexOf(kind) > -1), "every token made or revoked is in the audit"]
    ];
    results.checks = checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1]);
    results.failures = checks.filter((item) => !item[0]).map((item) => item[1]);
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = results.failures.length ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ error: String(error && error.stack || error), results, server: serverOutput.slice(-600) }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) browser.kill();
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* left behind */ }
  }
})();
