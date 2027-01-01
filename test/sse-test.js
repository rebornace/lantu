/* Live updates: a signed-in member keeps an event stream open and receives what
   teammates do (a comment, a new design version) without asking; the same facts
   are in /api/notifications and can be marked read. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-sse-"));
const port = 9350 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "sse.sqlite"),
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
    const url = new URL(base + pathname);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method, headers }, (res) => {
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

/* Minimal event-stream reader: resolves when an event of the wanted kind/name
   arrives, or rejects after the timeout. */
function stream(token) {
  const events = [];
  const waiters = [];
  let buffer = "";
  const req = http.get({ hostname: "127.0.0.1", port, path: "/api/events", headers: { authorization: "Bearer " + token } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf("\n\n");
      while (index > -1) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const nameMatch = raw.match(/^event:\s*(.+)$/m);
        const dataMatch = raw.match(/^data:\s*(.+)$/m);
        if (dataMatch) {
          const event = { event: nameMatch ? nameMatch[1].trim() : "message", data: JSON.parse(dataMatch[1]) };
          events.push(event);
          waiters.forEach((waiter, i) => {
            if (waiter.match(event)) {
              waiters.splice(i, 1);
              waiter.resolve(event);
            }
          });
        }
        index = buffer.indexOf("\n\n");
      }
    });
  });
  req.on("error", () => { /* closed */ });

  return {
    events,
    waitFor(match, timeoutMs = 6000) {
      const existing = events.find(match);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { match, resolve };
        waiters.push(waiter);
        setTimeout(() => {
          const at = waiters.indexOf(waiter);
          if (at > -1) {
            waiters.splice(at, 1);
            reject(new Error("timed out waiting for an event; got " + JSON.stringify(events)));
          }
        }, timeoutMs).unref();
      });
    },
    close() {
      req.destroy();
    }
  };
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

(async () => {
  const results = {};
  let memberStream = null;
  try {
    await waitForServer();

    const owner = await request("POST", "/api/auth/register", "", {
      account: "owner@example.com", password: "owner password", name: "示例所有者"
    });
    const ownerToken = owner.json.token;
    const teamId = owner.json.team.id;

    await request("POST", "/api/teams/" + teamId + "/members", ownerToken, { account: "member@example.com", role: "member" });
    const member = await request("POST", "/api/auth/register", "", {
      account: "member@example.com", password: "member password", name: "示例成员"
    });
    const memberToken = member.json.token;

    memberStream = stream(memberToken);
    const hello = await memberStream.waitFor((event) => event.event === "hello");
    results.hello = { ok: true, unread: hello.data.unread };

    await request("POST", "/api/projects", ownerToken, { id: "proj-sse", name: "协作演示" });
    await request("POST", "/api/projects/proj-sse/members", ownerToken, {
      userId: member.json.user.id, role: "viewer"
    });
    await request("POST", "/api/projects/proj-sse/comments", ownerToken, { body: "这里要改成蓝色", x: 12, y: 34 });

    const commentEvent = await memberStream.waitFor((event) => event.event === "notification" && event.data.kind === "comment.created");
    results.commentEvent = commentEvent.data;

    const design = {
      id: "design-sse",
      name: "协作演示稿",
      format: "sketch",
      parserVersion: 7,
      artboards: [{ name: "画板", width: 375, height: 812, layers: [{ name: "标题", kind: "text", x: 0, y: 0, w: 100, h: 20, depth: 1, text: "标题" }] }]
    };
    await request("PUT", "/api/projects/proj-sse/designs/design-sse", ownerToken, design);
    const designEvent = await memberStream.waitFor((event) => event.event === "notification" && event.data.kind === "design.saved");
    results.designEvent = designEvent.data;

    const memberInbox = await request("GET", "/api/notifications", memberToken);
    const ownerInbox = await request("GET", "/api/notifications", ownerToken);
    results.inbox = {
      member: memberInbox.json.notifications.length,
      memberUnread: memberInbox.json.unread,
      owner: ownerInbox.json.notifications.length,
      kinds: memberInbox.json.notifications.map((n) => n.kind)
    };

    const read = await request("POST", "/api/notifications/read", memberToken, {});
    results.markRead = read.json;
    const afterRead = await request("GET", "/api/notifications", memberToken);
    results.unreadAfterRead = afterRead.json.unread;

    const anonymous = await new Promise((resolve) => {
      http.get({ hostname: "127.0.0.1", port, path: "/api/events" }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on("error", () => resolve(0));
    });
    results.anonymousStatus = anonymous;

    results.checks = {
      streamAcceptsMember: results.hello.ok === true,
      commentPushedLive: results.commentEvent.kind === "comment.created" &&
        results.commentEvent.payload.projectName === "协作演示" &&
        results.commentEvent.payload.by === "示例所有者",
      designPushedLive: results.designEvent.kind === "design.saved" && results.designEvent.payload.layers === 1,
      authorNotNotified: results.inbox.owner === 0,
      memberInboxHasBoth: results.inbox.member === 2 && results.inbox.memberUnread === 2 &&
        results.inbox.kinds.indexOf("comment.created") > -1 && results.inbox.kinds.indexOf("design.saved") > -1,
      markReadClearsUnread: results.unreadAfterRead === 0 && results.markRead.changed === 2,
      streamNeedsSignIn: results.anonymousStatus === 401
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-400));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (memberStream) memberStream.close();
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
