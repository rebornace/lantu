/* PostgreSQL backend: migrations (including two servers starting at once),
   binary design payloads, search, versions, comments, health and metrics.
   Uses TEST_POSTGRES_URL when provided, otherwise starts a temporary local
   cluster with initdb/pg_ctl. Skips cleanly when neither is available. */
"use strict";

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-postgres-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBin() {
  const candidates = [
    process.env.POSTGRES_BIN,
    "/opt/homebrew/opt/postgresql@16/bin",
    "/opt/homebrew/opt/postgresql@17/bin",
    "/opt/homebrew/opt/postgresql@15/bin",
    "/usr/lib/postgresql/16/bin",
    "/usr/lib/postgresql/17/bin",
    "/usr/lib/postgresql/15/bin"
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "initdb")) && fs.existsSync(path.join(dir, "pg_ctl"))) return dir;
  }
  return "";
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

function request(baseUrl, method, pathname, token, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const target = new URL(pathname, baseUrl);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = Object.assign({}, extraHeaders || {});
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

function designWithText(text) {
  return {
    id: "pg-design",
    name: "PostgreSQL 设计",
    format: "sketch",
    parserVersion: 7,
    artboards: [{
      name: "首页",
      width: 375,
      height: 812,
      background: "#FFFFFF",
      layers: [{
        name: "标题", kind: "text", x: 24, y: 88, w: 240, h: 28, depth: 1,
        text: { content: text, size: 22, weight: "600", family: "PingFang SC", lineHeight: 30, color: { hex: "#1F2126", alpha: 1 } }
      }]
    }]
  };
}

const servers = [];
function startServer(port, databaseUrl) {
  const proc = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
    cwd: appDir,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      HOST: "127.0.0.1",
      DATABASE_URL: databaseUrl,
      DB_PATH: path.join(temp, "sqlite-guard.sqlite"),
      DATA_DIR: path.join(temp, "data"),
      STORAGE_DIR: path.join(temp, "files"),
      STORAGE_DRIVER: "local",
      PUBLIC_DIR: path.join(appDir, "dist"),
      ACCESS_LOG: "0",
      OPEN_REGISTRATION: "1",
      METRICS_TOKEN: "pg-metrics-token"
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
      if (health.status === 200) return health;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + server.output().slice(-500));
}

function runTool(bin, args, options) {
  const result = spawnSync(bin, args, Object.assign({ encoding: "utf8" }, options || {}));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(bin + " failed: " + String(result.stderr || result.stdout || "").trim().slice(0, 400));
  return result;
}

(async () => {
  let bin = "";
  let localCluster = false;
  let pgPort = 0;
  let adminUrl = String(process.env.TEST_POSTGRES_URL || "").trim();
  let testUrl = "";
  let dbName = "";
  let restoreDbName = "";
  let adminClient = null;
  let clusterDir = path.join(temp, "pg");
  const results = {};
  try {
    if (!adminUrl) {
      bin = findBin();
      if (!bin) {
        console.log("skip - PostgreSQL test (set TEST_POSTGRES_URL or install PostgreSQL)");
        return;
      }
      localCluster = true;
      pgPort = await freePort();
      const socketDir = path.join(temp, "pgsock");
      fs.mkdirSync(socketDir, { recursive: true });
      runTool(path.join(bin, "initdb"), ["-D", clusterDir, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"]);
      runTool(path.join(bin, "pg_ctl"), [
        "-D", clusterDir,
        "-o", "-p " + pgPort + " -k " + socketDir + " -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off",
        "-l", path.join(temp, "pg.log"),
        "-w", "start"
      ]);
      adminUrl = "postgres://postgres@127.0.0.1:" + pgPort + "/postgres";
    }
    const { Client } = require("pg");
    const parsedAdmin = new URL(adminUrl);
    if (!parsedAdmin.pathname || parsedAdmin.pathname === "/") parsedAdmin.pathname = "/postgres";
    adminClient = new Client({ connectionString: parsedAdmin.toString() });
    await adminClient.connect();
    dbName = "lantu_test_" + Date.now().toString(36) + "_" + Math.floor(Math.random() * 1e6).toString(36);
    await adminClient.query('CREATE DATABASE "' + dbName + '"');
    const parsedTest = new URL(parsedAdmin.toString());
    parsedTest.pathname = "/" + dbName;
    testUrl = parsedTest.toString();

    /* Two replicas on a brand-new database exercise the advisory migration lock. */
    const portA = await freePort();
    const portB = await freePort();
    const serverA = startServer(portA, testUrl);
    const serverB = startServer(portB, testUrl);
    const [healthA, healthB] = await Promise.all([waitForServer(serverA), waitForServer(serverB)]);
    results.healthA = healthA.json && healthA.json.database;
    results.healthB = healthB.json && healthB.json.database;

    const register = await request(serverA.base, "POST", "/api/auth/register", "", {
      account: "pg-owner@example.com", password: "postgres owner password", name: "PG 负责人"
    });
    const token = register.json && register.json.token;
    const teamId = register.json && register.json.team && register.json.team.id;
    results.register = { status: register.status, hasToken: Boolean(token), teamId: Boolean(teamId) };

    const project = await request(serverA.base, "POST", "/api/projects", token, {
      id: "pg-proj", name: "PostgreSQL 项目"
    });
    results.project = project.status;

    const firstSave = await request(serverB.base, "PUT", "/api/projects/pg-proj/designs/pg-design", token, designWithText("PostgreSQL 搜索关键字"));
    results.firstSave = firstSave.status;

    const search = await request(serverA.base, "GET", "/api/search?q=" + encodeURIComponent("搜索关键字") + "&teamId=" + encodeURIComponent(teamId), token);
    results.search = {
      status: search.status,
      found: search.status === 200 && search.text.includes("pg-design")
    };

    const secondSave = await request(serverA.base, "PUT", "/api/projects/pg-proj/designs/pg-design", token, designWithText("第二版内容"));
    results.secondSave = secondSave.status;
    const restored = await request(serverB.base, "POST", "/api/projects/pg-proj/designs/pg-design/versions/1/restore", token);
    results.restore = restored.status;
    const versionList = await request(serverA.base, "GET", "/api/projects/pg-proj/designs/pg-design/versions", token);
    results.versions = versionList.status;
    const designGet = await request(serverB.base, "GET", "/api/projects/pg-proj/designs/pg-design", token);
    results.restoredText = designGet.status === 200 && designGet.text.includes("PostgreSQL 搜索关键字");

    const comment = await request(serverB.base, "POST", "/api/projects/pg-proj/comments", token, {
      body: "来自第二实例的评论", designId: "pg-design", boardIndex: 0, x: 20, y: 30
    });
    results.comment = { status: comment.status, id: comment.json && comment.json.comment && comment.json.comment.id };
    const edit = results.comment.id ? await request(serverA.base, "PATCH", "/api/projects/pg-proj/comments/" + encodeURIComponent(results.comment.id), token, { body: "已更新评论" }) : null;
    results.commentEdit = edit && edit.status;
    const comments = await request(serverA.base, "GET", "/api/projects/pg-proj/comments", token);
    results.commentList = comments.status === 200 && comments.text.includes("已更新评论");
    const audit = await request(serverA.base, "GET", "/api/teams/" + encodeURIComponent(teamId) + "/audit?limit=20", token);
    results.audit = { status: audit.status, hasEvents: audit.status === 200 && audit.text.includes("comment.created") };

    /* Concurrent saves on both replicas must serialise per design: unique
       version numbers and no lost payloads across instances. */
    const before = await request(serverA.base, "GET", "/api/projects/pg-proj/designs/pg-design/versions", token);
    const beforeCount = (before.json && before.json.versions && before.json.versions.length) || 0;
    const concurrentTexts = Array.from({ length: 8 }, (_, index) => "并发写入 " + (index + 1));
    const concurrentSaves = await Promise.all(concurrentTexts.map((text, index) =>
      request(index % 2 ? serverB.base : serverA.base, "PUT", "/api/projects/pg-proj/designs/pg-design", token, designWithText(text))
    ));
    const afterConcurrent = await request(serverB.base, "GET", "/api/projects/pg-proj/designs/pg-design/versions", token);
    const numbers = ((afterConcurrent.json && afterConcurrent.json.versions) || []).map((item) => item.versionNo).sort((a, b) => a - b);
    const currentDesign = await request(serverA.base, "GET", "/api/projects/pg-proj/designs/pg-design", token);
    const seenTexts = new Set();
    if (currentDesign.status === 200 && currentDesign.json && currentDesign.json.artboards) {
      seenTexts.add(currentDesign.json.artboards[0].layers[0].text.content);
    }
    for (const number of numbers) {
      const version = await request(serverA.base, "GET", "/api/projects/pg-proj/designs/pg-design/versions/" + number, token);
      if (version.status === 200 && version.json && version.json.artboards) {
        seenTexts.add(version.json.artboards[0].layers[0].text.content);
      }
    }
    results.concurrent = {
      statuses: concurrentSaves.map((item) => item.status),
      beforeCount,
      afterCount: numbers.length,
      uniqueConsecutive: numbers.length > 0 && numbers.every((value, index) => value === index + 1),
      missing: concurrentTexts.filter((text) => !seenTexts.has(text))
    };

    /* PostgreSQL backup + encrypted restore into a second database. */
    const toolEnv = Object.assign({}, process.env, {
      PATH: (bin ? bin + ":" : "") + String(process.env.PATH || ""),
      DATABASE_URL: testUrl,
      DATA_DIR: path.join(temp, "backup-data"),
      STORAGE_DIR: path.join(temp, "files"),
      STORAGE_DRIVER: "local",
      BACKUP_ENCRYPTION_KEY: "postgres backup passphrase"
    });
    const havePgDump = spawnSync("pg_dump", ["--version"], { encoding: "utf8", env: toolEnv }).status === 0 &&
      spawnSync("pg_restore", ["--version"], { encoding: "utf8", env: toolEnv }).status === 0;
    if (!havePgDump) {
      results.backup = { skipped: true, reason: "pg_dump/pg_restore not found" };
    } else {
      const backupDir = path.join(temp, "backup");
      const backupRun = spawnSync(process.execPath, [path.join(appDir, "server", "backup.js"), backupDir], { encoding: "utf8", env: toolEnv });
      let manifest = null;
      try { manifest = JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8")); } catch (error) { manifest = null; }
      restoreDbName = dbName + "_restore";
      await adminClient.query('CREATE DATABASE "' + restoreDbName + '"');
      const restoreUrl = new URL(testUrl);
      restoreUrl.pathname = "/" + restoreDbName;
      const restoreEnv = Object.assign({}, toolEnv, {
        DATABASE_URL: restoreUrl.toString(),
        DATA_DIR: path.join(temp, "restore-data"),
        STORAGE_DIR: path.join(temp, "restore-files")
      });
      const restoreRun = spawnSync(process.execPath, [path.join(appDir, "server", "restore.js"), backupDir, "--yes"], { encoding: "utf8", env: restoreEnv });
      const { Client } = require("pg");
      const restored = new Client({ connectionString: restoreUrl.toString() });
      await restored.connect();
      let restoredData = null;
      try {
        const users = await restored.query("select account from users");
        const projects = await restored.query("select id from projects");
        const comments = await restored.query("select body from comments");
        const designs = await restored.query("select id from designs");
        restoredData = {
          users: users.rows.map((row) => row.account),
          projects: projects.rows.map((row) => row.id),
          comments: comments.rows.map((row) => row.body),
          designs: designs.rows.map((row) => row.id)
        };
      } finally {
        await restored.end();
      }
      results.backup = {
        status: backupRun.status,
        manifest: manifest && { database: manifest.database, databaseDriver: manifest.databaseDriver, encrypted: manifest.encrypted },
        hasDump: fs.existsSync(path.join(backupDir, "lantu.dump")),
        restoreStatus: restoreRun.status,
        restoreSaidPostgres: (restoreRun.stdout || "").includes("PostgreSQL 数据库已恢复"),
        restoredData,
        backupError: backupRun.status === 0 ? "" : String(backupRun.stderr || backupRun.stdout || "").slice(0, 300),
        restoreError: restoreRun.status === 0 ? "" : String(restoreRun.stderr || restoreRun.stdout || "").slice(0, 300)
      };
    }

    const healthAfter = await request(serverB.base, "GET", "/api/health");
    results.healthAfter = healthAfter.json && healthAfter.json.database;
    const metrics = await request(serverA.base, "GET", "/metrics", "", undefined, { authorization: "Bearer pg-metrics-token" });
    results.metrics = {
      status: metrics.status,
      up: /^lantu_up 1$/m.test(metrics.text),
      size: /^lantu_database_size_bytes ([1-9]\d*)$/m.test(metrics.text),
      users: /^lantu_users 1$/m.test(metrics.text)
    };
    results.sqliteNotCreated = !fs.existsSync(path.join(temp, "sqlite-guard.sqlite"));

    const checks = [
      [results.healthA && results.healthA.driver === "postgresql" && results.healthA.database === dbName, "health reports PostgreSQL"],
      [results.healthB && results.healthB.driver === "postgresql" && results.healthB.database === dbName, "second replica starts on the same database"],
      [results.register.status === 201 && results.register.hasToken && results.register.teamId, "register creates account and team"],
      [results.project === 201, "project creation"],
      [results.firstSave === 200 && results.secondSave === 200, "design binary payloads save on both replicas"],
      [results.search.status === 200 && results.search.found, "literal search uses PostgreSQL strpos"],
      [results.restore === 200 && results.versions === 200 && results.restoredText, "version archive and restore keep bytea payloads"],
      [results.comment.status === 201 && results.commentEdit === 200 && results.commentList, "comments work across replicas"],
      [results.audit.status === 200 && results.audit.hasEvents, "event audit rows get serial ids"],
      [results.concurrent.statuses.every((status) => status === 200) &&
        results.concurrent.afterCount === results.concurrent.beforeCount + 8 &&
        results.concurrent.uniqueConsecutive && results.concurrent.missing.length === 0,
        "concurrent saves across replicas keep unique version numbers and lose nothing"],
      [results.healthAfter && results.healthAfter.counts && results.healthAfter.counts.users === 1 &&
        results.healthAfter.counts.projects === 1 && results.healthAfter.counts.comments === 1, "health counts reflect shared data"],
      [results.metrics.status === 200 && results.metrics.up && results.metrics.size && results.metrics.users, "metrics report database size and counts"],
      [results.backup.skipped === true || (
        results.backup.status === 0 && results.backup.hasDump &&
        results.backup.manifest && results.backup.manifest.database === "lantu.dump" &&
        results.backup.manifest.databaseDriver === "postgresql" && results.backup.manifest.encrypted === true &&
        results.backup.restoreStatus === 0 && results.backup.restoreSaidPostgres &&
        results.backup.restoredData && results.backup.restoredData.users.includes("pg-owner@example.com") &&
        results.backup.restoredData.projects.includes("pg-proj") &&
        results.backup.restoredData.comments.includes("已更新评论") &&
        results.backup.restoredData.designs.includes("pg-design")
      ), "PostgreSQL backup and encrypted restore into a new database"],
      [results.sqliteNotCreated, "DATABASE_URL does not touch the SQLite path"]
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
    servers.forEach((item) => { try { item.proc.kill(); } catch (error) { /* ignore */ } });
    if (adminClient) {
      try {
        if (restoreDbName) await adminClient.query('DROP DATABASE IF EXISTS "' + restoreDbName + '" WITH (FORCE)');
      } catch (error) { /* best effort */ }
      try {
        if (dbName) await adminClient.query('DROP DATABASE IF EXISTS "' + dbName + '" WITH (FORCE)');
      } catch (error) { /* best effort */ }
      try { await adminClient.end(); } catch (error) { /* ignore */ }
    }
    if (localCluster) {
      try { runTool(path.join(bin, "pg_ctl"), ["-D", clusterDir, "-m", "immediate", "stop"]); } catch (error) { /* ignore */ }
    }
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
})();
