/* Redis multi-instance support: shared rate limits and cross-replica live
   events between two server processes sharing one SQLite database and Redis.
   Uses TEST_REDIS_URL when provided, otherwise starts a temporary redis-server.
   Skips cleanly when neither is available. */
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-redis-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findRedisServer() {
  const candidates = [
    process.env.REDIS_SERVER,
    "/opt/homebrew/bin/redis-server",
    "/usr/local/bin/redis-server",
    "/usr/bin/redis-server"
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function request(baseUrl, method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const target = new URL(pathname, baseUrl);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: target.hostname, port: target.port, path: target.pathname + target.search, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
        resolve({ status: res.statusCode, json, text, headers: res.headers });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function openSse(baseUrl, token) {
  const target = new URL("/api/events", baseUrl);
  const events = [];
  let buffer = "";
  let closed = false;
  const req = http.request({
    hostname: target.hostname,
    port: target.port,
    path: target.pathname,
    method: "GET",
    headers: { authorization: "Bearer " + token, accept: "text/event-stream" }
  }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf("\n\n");
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = "message";
        let raw = "";
        block.split("\n").forEach((line) => {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) raw += line.slice(5).trim();
        });
        let data = raw;
        try { data = raw ? JSON.parse(raw) : null; } catch (error) { /* keep raw */ }
        events.push({ event, data });
        index = buffer.indexOf("\n\n");
      }
    });
  });
  req.on("error", () => { /* closed by the test */ });
  req.end();
  return {
    events,
    async waitFor(predicate, timeout = 15000) {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (events.some(predicate)) return true;
        await sleep(60);
      }
      throw new Error("timed out waiting for SSE event; got " + JSON.stringify(events).slice(0, 500));
    },
    close() {
      if (closed) return;
      closed = true;
      try { req.destroy(); } catch (error) { /* ignore */ }
    }
  };
}

const servers = [];
function startServer(port, shared, redis) {
  const proc = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: path.join(shared, "shared.sqlite"),
      DATA_DIR: path.join(shared, "data"),
      STORAGE_DIR: path.join(shared, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0",
      OPEN_REGISTRATION: "1",
      REDIS_URL: redis.url,
      REDIS_PREFIX: redis.prefix
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  proc.stdout.on("data", (chunk) => { output += chunk.toString(); });
  proc.stderr.on("data", (chunk) => { output += chunk.toString(); });
  const item = { proc, port, base: "http://127.0.0.1:" + port, output: () => output };
  servers.push(item);
  return item;
}

async function waitForServer(server) {
  for (let i = 0; i < 160; i += 1) {
    try {
      const health = await request(server.base, "GET", "/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + server.output().slice(-500));
}

async function waitForPort(port) {
  for (let i = 0; i < 80; i += 1) {
    const ok = await new Promise((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port }, () => {
        socket.end();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (ok) return;
    await sleep(100);
  }
  throw new Error("redis did not listen on " + port);
}

(async () => {
  let redisProc = null;
  let redisUrl = String(process.env.TEST_REDIS_URL || "").trim();
  const prefix = "lantu-test-" + Date.now().toString(36) + ":";
  const streams = [];
  const results = {};
  try {
    if (!redisUrl) {
      const binary = findRedisServer();
      if (!binary) {
        console.log("skip - Redis test (set TEST_REDIS_URL or install redis-server)");
        return;
      }
      const port = await freePort();
      redisProc = spawn(binary, [
        "--port", String(port), "--bind", "127.0.0.1", "--protected-mode", "no",
        "--save", "", "--appendonly", "no", "--dir", temp
      ], { stdio: "ignore" });
      await waitForPort(port);
      redisUrl = "redis://127.0.0.1:" + port + "/0";
    }

    const shared = path.join(temp, "shared");
    fs.mkdirSync(shared, { recursive: true });
    const serverA = startServer(await freePort(), shared, { url: redisUrl, prefix });
    await waitForServer(serverA);
    const serverB = startServer(await freePort(), shared, { url: redisUrl, prefix });
    await waitForServer(serverB);
    results.redisConnected = /Redis（多实例共享限流与事件）/.test(serverA.output());

    const register = await request(serverA.base, "POST", "/api/auth/register", "", {
      account: "redis-owner@example.com", password: "redis owner password", name: "Redis 负责人"
    });
    const token = register.json && register.json.token;
    const teamId = register.json && register.json.team && register.json.team.id;
    results.register = register.status;

    const member = await request(serverB.base, "POST", "/api/auth/register", "", {
      account: "redis-member@example.com", password: "redis member password", name: "Redis 成员"
    });
    const memberToken = member.json && member.json.token;
    results.memberRegister = member.status;
    const teamMember = await request(serverA.base, "POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", token, {
      account: "redis-member@example.com", role: "member"
    });
    results.teamMember = teamMember.status;

    const project = await request(serverA.base, "POST", "/api/projects", token, {
      id: "redis-proj", name: "Redis 项目"
    });
    results.project = project.status;
    const projectMember = await request(serverA.base, "POST", "/api/projects/redis-proj/members", token, {
      account: "redis-member@example.com", role: "editor"
    });
    results.projectMember = projectMember.status;

    const sseA = openSse(serverA.base, token);
    const sseB = openSse(serverB.base, token);
    streams.push(sseA, sseB);
    await sseA.waitFor((item) => item.event === "hello");
    await sseB.waitFor((item) => item.event === "hello");

    const firstComment = await request(serverA.base, "POST", "/api/projects/redis-proj/comments", memberToken, {
      body: "来自 A 的评论", designId: "redis-design", boardIndex: 0, x: 10, y: 10
    });
    results.firstComment = firstComment.status;
    await sseA.waitFor((item) => item.event === "notification" && item.data && item.data.kind === "comment.created");
    await sseB.waitFor((item) => item.event === "notification" && item.data && item.data.kind === "comment.created");
    await sleep(400);
    results.afterFirst = {
      local: sseA.events.filter((item) => item.event === "notification").length,
      remote: sseB.events.filter((item) => item.event === "notification").length
    };

    const secondComment = await request(serverB.base, "POST", "/api/projects/redis-proj/comments", memberToken, {
      body: "来自 B 的评论", designId: "redis-design", boardIndex: 0, x: 30, y: 30
    });
    results.secondComment = secondComment.status;
    await sseA.waitFor((item) => item.event === "notification" && item.data && item.data.payload && item.data.payload.excerpt === "来自 B 的评论");
    await sseB.waitFor((item) => item.event === "notification" && item.data && item.data.payload && item.data.payload.excerpt === "来自 B 的评论");
    await sleep(400);
    results.afterSecond = {
      local: sseA.events.filter((item) => item.event === "notification").length,
      remote: sseB.events.filter((item) => item.event === "notification").length
    };

    /* Two registrations above already used two auth-bucket slots. Split the
       rest across both replicas: only a shared counter blocks the 21st request. */
    let notLimited = 0;
    let limitedEarly = false;
    for (let i = 0; i < 8; i += 1) {
      const reply = await request(serverA.base, "POST", "/api/auth/login", "", {
        account: "nobody-a-" + i + "@example.com", password: "wrong password"
      });
      if (reply.status === 429) limitedEarly = true;
      else notLimited += 1;
    }
    for (let i = 0; i < 10; i += 1) {
      const reply = await request(serverB.base, "POST", "/api/auth/login", "", {
        account: "nobody-b-" + i + "@example.com", password: "wrong password"
      });
      if (reply.status === 429) limitedEarly = true;
      else notLimited += 1;
    }
    const blockedA = await request(serverA.base, "POST", "/api/auth/login", "", { account: "nobody-c@example.com", password: "wrong password" });
    const blockedB = await request(serverB.base, "POST", "/api/auth/login", "", { account: "nobody-d@example.com", password: "wrong password" });
    results.rateLimit = {
      notLimited,
      limitedEarly,
      blockedA: blockedA.status,
      blockedB: blockedB.status,
      retryAfter: Number(blockedA.headers["retry-after"] || 0)
    };

    const checks = [
      [results.redisConnected, "server logs Redis mode"],
      [results.register === 201 && results.memberRegister === 201,
        "register through replica A and replica B"],
      [results.teamMember === 201 && results.project === 201 && results.projectMember === 201,
        "team and project membership across replicas"],
      [results.firstComment === 201 && results.afterFirst.local === 1 && results.afterFirst.remote === 1, "comment from A reaches SSE on A and B exactly once"],
      [results.secondComment === 201 && results.afterSecond.local === 2 && results.afterSecond.remote === 2, "comment from B reaches SSE on A and B without duplicates"],
      [results.rateLimit.notLimited === 18 && !results.rateLimit.limitedEarly &&
        results.rateLimit.blockedA === 429 && results.rateLimit.blockedB === 429 && results.rateLimit.retryAfter > 0,
        "rate-limit window is shared across replicas"]
    ];
    let failed = 0;
    checks.forEach(([ok, label]) => {
      console.log((ok ? "ok   - " : "FAIL - ") + label);
      if (!ok) failed += 1;
    });
    if (failed) {
      console.log(JSON.stringify(results, null, 2));
      process.exitCode = 1;
    }
  } catch (error) {
    console.log("FAIL - " + String((error && error.stack) || error));
    console.log(JSON.stringify({ results, servers: servers.map((item) => item.output().slice(-500)) }, null, 2));
    process.exitCode = 1;
  } finally {
    streams.forEach((stream) => stream.close());
    servers.forEach((item) => { try { item.proc.kill(); } catch (error) { /* ignore */ } });
    if (redisProc) { try { redisProc.kill(); } catch (error) { /* ignore */ } }
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
})();
