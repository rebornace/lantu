/* First-run onboarding on an empty server account: create a sample project
   (with parsed sample design and comment), open it, and persist the dismiss
   choice per account. Runs the real server and headless Chrome/Edge. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-onboarding-"));
const port = 16620 + Math.floor(Math.random() * 60);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "onboarding.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    OPEN_REGISTRATION: "1"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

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
    const first = await request("POST", "/api/auth/register", "", {
      account: "onboard1@example.com", password: "onboard password", name: "首次使用"
    });
    const token = first.json.token;
    const second = await request("POST", "/api/auth/register", "", {
      account: "onboard2@example.com", password: "onboard password", name: "第二位"
    });
    results.register = { first: first.status, second: second.status };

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
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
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
    const waitFor = async (expression, timeout = 20000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return true; } catch (error) { /* retry */ }
        await sleep(150);
      }
      throw new Error("timed out: " + expression + " state=" + JSON.stringify(await ev("({ hash: location.hash })")));
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(900);

    const signInAs = async (account, session) => {
      await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(session) +
        "); localStorage.setItem('yt_cloud_account', " + JSON.stringify(account) +
        "); localStorage.setItem('yt_account', " + JSON.stringify(account) + "); true");
      await send("Page.navigate", { url: base + "/#/item" });
      await send("Page.reload", { ignoreCache: true });
      await sleep(900);
    };

    await signInAs("onboard1@example.com", token);
    await waitFor("!document.getElementById('workbench').hidden && !document.getElementById('wbOnboard').hidden");
    results.onboard = await ev(`({
      visible: !document.getElementById('wbOnboard').hidden,
      title: document.querySelector('#wbOnboard h2').textContent,
      steps: document.querySelectorAll('#wbOnboard .wb-onboard-steps li').length,
      sampleLabel: document.getElementById('wbOnboardSample').textContent,
      emptyHidden: document.getElementById('wbEmpty').hidden
    })`);

    await ev("document.getElementById('wbOnboardNew').click(); true");
    await waitFor("!document.getElementById('wbCreateModal').hidden");
    results.newProjectModal = await ev("document.getElementById('wbCreateTitle').textContent");
    await ev("document.querySelector('#wbCreateModal [data-close=\"create\"]').click(); true");
    await waitFor("document.getElementById('wbCreateModal').hidden");

    await ev("document.getElementById('wbOnboardSample').click(); true");
    await waitFor("location.hash.indexOf('pid=sample-') > -1 && !document.getElementById('projectPage').hidden", 25000);
    await waitFor("document.querySelectorAll('.pj-board-item').length >= 1", 25000);
    await waitFor("document.querySelectorAll('.pj-comment-pin').length >= 1", 25000);
    results.projectPage = await ev(`({
      hash: location.hash,
      boards: document.querySelectorAll('.pj-board-item').length,
      pins: document.querySelectorAll('.pj-comment-pin').length,
      pageVisible: !document.getElementById('projectPage').hidden,
      onboardingHidden: document.getElementById('wbOnboard').hidden
    })`);

    const projects = await request("GET", "/api/projects", token);
    const sample = (projects.json && projects.json.projects || []).find((item) => String(item.name).indexOf("示例项目") === 0);
    const designs = sample ? await request("GET", "/api/projects/" + encodeURIComponent(sample.id) + "/designs", token) : null;
    const comments = sample ? await request("GET", "/api/projects/" + encodeURIComponent(sample.id) + "/comments", token) : null;
    results.server = {
      sampleId: sample && sample.id,
      sampleName: sample && sample.name,
      designs: designs && designs.json && designs.json.designs && designs.json.designs.length,
      designName: designs && designs.json && designs.json.designs && designs.json.designs[0] && designs.json.designs[0].name,
      comments: comments && comments.json && comments.json.comments && comments.json.comments.length,
      commentBody: comments && comments.json && comments.json.comments && comments.json.comments[0] && comments.json.comments[0].body
    };

    await send("Page.navigate", { url: base + "/#/item" });
    await sleep(600);
    await waitFor("!document.getElementById('workbench').hidden");
    await sleep(500);
    results.afterCreate = await ev(`({
      onboardingHidden: document.getElementById('wbOnboard').hidden,
      cards: document.querySelectorAll('#wbCards .wb-card').length,
      emptyHidden: document.getElementById('wbEmpty').hidden
    })`);

    await signInAs("onboard2@example.com", second.json.token);
    await waitFor("!document.getElementById('workbench').hidden && !document.getElementById('wbOnboard').hidden");
    await ev("document.getElementById('wbOnboardDismiss').click(); true");
    await sleep(250);
    results.dismiss = await ev(`({
      hidden: document.getElementById('wbOnboard').hidden,
      stored: localStorage.getItem('yt_onboard_dismissed_onboard2@example.com')
    })`);
    await send("Page.reload", { ignoreCache: true });
    await sleep(900);
    await waitFor("!document.getElementById('workbench').hidden");
    await sleep(500);
    results.afterReload = await ev("document.getElementById('wbOnboard').hidden");

    const checks = [
      [results.register.first === 201 && results.register.second === 201, "two empty accounts registered"],
      [results.onboard.visible && results.onboard.title.includes("第一次用蓝兔") && results.onboard.steps === 3, "onboarding shows on an empty cloud account"],
      [results.onboard.sampleLabel === "创建示例项目" && results.newProjectModal === "新建设计项目", "onboarding actions are wired"],
      [results.projectPage.pageVisible && results.projectPage.boards >= 1 && results.projectPage.pins >= 1 && results.projectPage.hash.indexOf("pid=sample-") > -1, "sample project opens with design and comment"],
      [results.server.designs === 1 && results.server.comments === 1 && String(results.server.commentBody || "").includes("示例评论"), "sample design and comment are persisted"],
      [results.afterCreate.onboardingHidden && results.afterCreate.cards === 1 && results.afterCreate.emptyHidden, "onboarding hides once a project exists"],
      [results.dismiss.hidden && results.dismiss.stored === "1" && results.afterReload === true, "dismiss choice is remembered per account"],
      [errors.length === 0, "no uncaught page errors: " + errors.join(" | ")]
    ];
    let failed = 0;
    for (const [ok, label] of checks) {
      console.log((ok ? "ok   - " : "FAIL - ") + label);
      if (!ok) failed += 1;
    }
    if (failed) console.log(JSON.stringify(results, null, 2));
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
