/* The Lantu → GitHub Actions relay: verify HMAC, allowlist event/project,
   call repository_dispatch, surface GitHub failures as 502 (so Lantu retries). */
const { spawn } = require("child_process");
const crypto = require("crypto");
const http = require("http");
const path = require("path");

const appDir = path.join(__dirname, "..");
const secret = "relay-test-secret";
const relayPort = 9740 + Math.floor(Math.random() * 80);
const mockPort = relayPort + 120;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const received = [];
let failNext = false;

const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch (error) { body = null; }
    received.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (failNext) {
      failNext = false;
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("boom");
      return;
    }
    res.writeHead(204).end();
  });
});

let relay = null;
let relayOutput = "";

function sign(body) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

/* The path the guide shows is the default. */
async function relayPost(payload, signature, pathname = "/lantu") {
  const body = JSON.stringify(payload);
  const response = await fetch("http://127.0.0.1:" + relayPort + pathname, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lantu-signature": signature },
    body
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (error) { json = null; }
  return { status: response.status, json, text };
}

async function waitForRelay() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch("http://127.0.0.1:" + relayPort + "/health");
      if (response.ok) return;
    } catch (error) { /* retry */ }
    await sleep(100);
  }
  throw new Error("relay did not start: " + relayOutput.slice(-400));
}

(async () => {
  const results = {};
  try {
    await new Promise((resolve) => mock.listen(mockPort, "127.0.0.1", resolve));
    relay = spawn(process.execPath, [path.join(appDir, "ci", "relay-github.js")], {
      cwd: appDir,
      env: Object.assign({}, process.env, {
        PORT: String(relayPort),
        HOST: "127.0.0.1",
        LANTU_WEBHOOK_SECRET: secret,
        GITHUB_TOKEN: "test-token",
        GITHUB_REPO: "org/repo",
        GITHUB_EVENT_TYPE: "lantu-design",
        GITHUB_API_BASE: "http://127.0.0.1:" + mockPort,
        ALLOW_EVENTS: "design.saved,design.restored",
        LANTU_PROJECT: "proj-1"
      }),
      stdio: ["ignore", "pipe", "pipe"]
    });
    relay.stdout.on("data", (chunk) => { relayOutput += chunk.toString(); });
    relay.stderr.on("data", (chunk) => { relayOutput += chunk.toString(); });
    await waitForRelay();

    const health = await fetch("http://127.0.0.1:" + relayPort + "/health");
    results.health = { status: health.status };

    const payload = {
      id: "wh_test",
      event: "design.saved",
      project: { id: "proj-1", name: "App 改版" },
      data: { designId: "design-1", name: "首页", layers: 12 },
      at: new Date().toISOString()
    };
    const body = JSON.stringify(payload);
    const first = await relayPost(payload, sign(body));
    results.first = { status: first.status, json: first.json };
    results.dispatch = {
      count: received.length,
      url: received[0] && received[0].url,
      auth: received[0] && received[0].headers.authorization,
      eventType: received[0] && received[0].body && received[0].body.event_type,
      designId: received[0] && received[0].body && received[0].body.client_payload && received[0].body.client_payload.designId,
      name: received[0] && received[0].body && received[0].body.client_payload && received[0].body.client_payload.name,
      project: received[0] && received[0].body && received[0].body.client_payload && received[0].body.client_payload.project && received[0].body.client_payload.project.id
    };

    const bad = await relayPost(payload, "sha256=deadbeef");
    results.badSignature = { status: bad.status, count: received.length };

    const ignoredEvent = await relayPost(Object.assign({}, payload, { event: "comment.created" }), sign(JSON.stringify(Object.assign({}, payload, { event: "comment.created" }))));
    results.ignoredEvent = { status: ignoredEvent.status, json: ignoredEvent.json, count: received.length };

    const otherProject = Object.assign({}, payload, { project: { id: "proj-2", name: "Other" } });
    const ignoredProject = await relayPost(otherProject, sign(JSON.stringify(otherProject)));
    results.ignoredProject = { status: ignoredProject.status, json: ignoredProject.json, count: received.length };

    failNext = true;
    const restore = Object.assign({}, payload, { event: "design.restored", data: { designId: "design-1", version: 3 } });
    const failure = await relayPost(restore, sign(JSON.stringify(restore)));
    results.githubFailure = { status: failure.status, count: received.length };

    const retry = await relayPost(restore, sign(JSON.stringify(restore)));
    results.retry = { status: retry.status, count: received.length };

    /* The root and the path from before the rename still take a webhook; a
       stranger is refused. */
    const root = await relayPost(restore, sign(JSON.stringify(restore)), "/");
    const legacy = await relayPost(restore, sign(JSON.stringify(restore)), "/yuntu");
    const stranger = await relayPost(restore, sign(JSON.stringify(restore)), "/elsewhere");
    results.paths = { root: root.status, legacy: legacy.status, stranger: stranger.status, count: received.length };

    const failures = [];
    if (results.health.status !== 200) failures.push("health");
    if (results.first.status !== 202 || results.dispatch.count !== 1) failures.push("dispatch");
    if (results.dispatch.url !== "/repos/org/repo/dispatches") failures.push("dispatch url");
    if (results.dispatch.auth !== "Bearer test-token") failures.push("dispatch auth");
    if (results.dispatch.eventType !== "lantu-design") failures.push("event type");
    if (results.dispatch.designId !== "design-1" || results.dispatch.name !== "首页" || results.dispatch.project !== "proj-1") failures.push("payload");
    if (results.badSignature.status !== 401 || results.badSignature.count !== 1) failures.push("bad signature");
    if (results.ignoredEvent.status !== 202 || !results.ignoredEvent.json || results.ignoredEvent.json.ignored !== "event" || results.ignoredEvent.count !== 1) failures.push("ignored event");
    if (results.ignoredProject.status !== 202 || !results.ignoredProject.json || results.ignoredProject.json.ignored !== "project" || results.ignoredProject.count !== 1) failures.push("ignored project");
    if (results.githubFailure.status !== 502 || results.githubFailure.count !== 2) failures.push("github failure");
    if (results.retry.status !== 202 || results.retry.count !== 3) failures.push("retry");
    if (results.paths.root !== 202 || results.paths.legacy !== 202 || results.paths.stranger !== 404 || results.paths.count !== 5) failures.push("paths");
    results.failures = failures;

    console.log(JSON.stringify(results, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (error) {
    console.error("ci relay test failed:", error && error.stack || error);
    console.error(relayOutput.slice(-800));
    process.exitCode = 1;
  } finally {
    try { if (relay) relay.kill(); } catch (error) { /* ignore */ }
    try { mock.close(); } catch (error) { /* ignore */ }
    await sleep(200);
  }
})();
