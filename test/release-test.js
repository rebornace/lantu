/* Release readiness tooling: .env.production preflight (without leaking secret values) and the deployment smoke checker. */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const net = require("net");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-release-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function runNode(script, args, timeout) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(appDir, script)].concat(args || []), { cwd: appDir, env: process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => { try { child.kill(); } catch (error) { /* ignore */ } }, timeout || 30000);
    child.on("close", (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
}

function preflight(file, extra) {
  return spawnSync(process.execPath, [path.join(appDir, "server", "preflight.js"), "--env", file].concat(extra || []), {
    cwd: appDir, encoding: "utf8"
  });
}

(async () => {
  let server = null;
  let redirectServer = null;
  const checks = [];
  try {
    const validFile = path.join(temp, "valid.env");
    const secretValue = "my-real-secret-value-12345";
    fs.writeFileSync(validFile, [
      "DOMAIN=design.corp.test",
      "PUBLIC_BASE_URL=https://design.corp.test",
      "OPEN_REGISTRATION=0",
      "WEBHOOK_ALLOW_PRIVATE=0",
      "ACCESS_LOG=1",
      "BACKUP_ENCRYPTION_KEY=a-long-backup-passphrase-123",
      "METRICS_TOKEN=metrics-token-long-enough-123",
      "SSO_ISSUER=https://id.corp.test/realms/main",
      "SSO_CLIENT_ID=lantu",
      "SSO_CLIENT_SECRET=" + secretValue,
      "SSO_SCOPES=openid email profile",
      "SSO_ALLOWED_DOMAINS=corp.test",
      "SSO_TEAM_ID=team_1",
      "SSO_ROLE=member",
      "SCIM_TOKEN=scim-token-long-enough-123456",
      "SCIM_TEAM_ID=team_1",
      "SCIM_ROLE=member",
      "DATABASE_URL=postgres://lantu:db-password-123@db.corp.test:5432/lantu",
      "REDIS_URL=redis://:redis-password-123@redis.corp.test:6379/0",
      "REDIS_PREFIX=lantu:",
      "STORAGE_DRIVER=local"
    ].join("\n") + "\n");
    fs.chmodSync(validFile, 0o600);
    const validRun = preflight(validFile);
    const validOutput = (validRun.stdout || "") + (validRun.stderr || "");
    const validOk = validRun.status === 0 && validOutput.includes("0 个错误") &&
      !validOutput.includes(secretValue) && !validOutput.includes("db-password-123");

    const invalidFile = path.join(temp, "invalid.env");
    fs.writeFileSync(invalidFile, [
      "DOMAIN=design.example.com",
      "PUBLIC_BASE_URL=http://design.example.com",
      "OPEN_REGISTRATION=1",
      "WEBHOOK_ALLOW_PRIVATE=0",
      "BACKUP_ENCRYPTION_KEY=change-me",
      "METRICS_TOKEN=change-me-metrics-token",
      "SSO_ISSUER=https://id.example.com/realms/main",
      "SSO_CLIENT_ID=lantu",
      "SSO_CLIENT_SECRET=change-me",
      "SSO_SCOPES=email profile",
      "SSO_ROLE=owner",
      "SCIM_TOKEN=short",
      "SCIM_TEAM_ID=team_1",
      "DATABASE_URL=postgres://user:change-me@db.example.com/lantu",
      "REDIS_URL=mysql://localhost/0",
      "STORAGE_DRIVER=s3"
    ].join("\n") + "\n");
    const invalidRun = preflight(invalidFile);
    const invalidOutput = (invalidRun.stdout || "") + (invalidRun.stderr || "");
    const invalidOkFixed = invalidRun.status === 1 &&
      ["DOMAIN", "OPEN_REGISTRATION", "BACKUP_ENCRYPTION_KEY", "SSO_SCOPES", "SSO_ROLE", "SCIM_TOKEN", "DATABASE_URL", "REDIS_URL", "S3_BUCKET"]
        .every((key) => invalidOutput.includes("FAIL - " + key));

    const strictRun = preflight(validFile, ["--strict"]);
    checks.push(["preflight accepts a complete secure env without printing secrets", validOk]);
    checks.push(["preflight rejects placeholders, open registration, weak tokens and bad URLs", invalidOkFixed]);
    checks.push(["preflight strict mode accepts complete env", strictRun.status === 0]);

    const port = await freePort();
    server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
      cwd: appDir,
      env: Object.assign({}, process.env, {
        PORT: String(port), HOST: "127.0.0.1",
        DB_PATH: path.join(temp, "release.sqlite"),
        STORAGE_DIR: path.join(temp, "files"),
        STORAGE_DRIVER: "local",
        PUBLIC_DIR: path.join(appDir, "dist"),
        ACCESS_LOG: "0",
        OPEN_REGISTRATION: "0"
      }),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let serverOutput = "";
    server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
    server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
    for (let i = 0; i < 120; i += 1) {
      try {
        const response = await fetch("http://127.0.0.1:" + port + "/api/health");
        if (response.status === 200) break;
      } catch (error) { /* retry */ }
      await sleep(150);
    }
    const redirectTarget = "https://example.test/landing/";
    const redirectPort = await freePort();
    redirectServer = http.createServer((req, res) => {
      res.writeHead(301, { location: redirectTarget });
      res.end();
    });
    await new Promise((resolve) => redirectServer.listen(redirectPort, "127.0.0.1", resolve));

    const smoke = await runNode("server/smoke.js", [
      "--base", "http://127.0.0.1:" + port,
      "--redirect", "http://127.0.0.1:" + redirectPort + "/=" + redirectTarget
    ]);
    const smokeOutput = smoke.stdout + smoke.stderr;
    checks.push(["smoke check passes a running server and 301 redirect", smoke.status === 0 &&
      smokeOutput.includes("健康检查") && smokeOutput.includes("SSO 状态接口") && smokeOutput.includes("SCIM 门禁") &&
      smokeOutput.includes("静态脚本 /project.js") && smokeOutput.includes("跳转 http://127.0.0.1:" + redirectPort + "/") &&
      smokeOutput.includes("8/8 通过")]);

    const metricsResponse = await fetch("http://127.0.0.1:" + port + "/metrics");
    const metricsText = await metricsResponse.text();
    checks.push(["metrics expose HTTP request counters and 5xx total", metricsResponse.status === 200 &&
      metricsText.includes('lantu_http_requests_total{method="GET",status="2xx"}') &&
      /^lantu_http_5xx_total 0$/m.test(metricsText)]);
    checks.push(["smoke requests produce no server error logs", !serverOutput.includes('"level":"error"')]);

    const monitoringFiles = ["prometheus.yml", "alerts.yml", "alertmanager.yml", "docker-compose.yml"]
      .map((name) => path.join(appDir, "deploy", "monitoring", name));
    const alertsText = fs.existsSync(monitoringFiles[1]) ? fs.readFileSync(monitoringFiles[1], "utf8") : "";
    const prometheusText = fs.existsSync(monitoringFiles[0]) ? fs.readFileSync(monitoringFiles[0], "utf8") : "";
    const drillSyntax = spawnSync("sh", ["-n", path.join(appDir, "deploy", "backup-drill.sh")], { encoding: "utf8" });
    checks.push(["monitoring stack configs and backup drill script are valid", monitoringFiles.every((file) => fs.existsSync(file)) &&
      prometheusText.includes("lantu:8787") && prometheusText.includes("alerts.yml") &&
      ["LantuDown", "LantuHttp5xx", "LantuBackupFailed", "LantuBackupStale", "LantuRendererUnavailable"].every((name) => alertsText.includes(name)) &&
      drillSyntax.status === 0]);

    const badRedirect = await runNode("server/smoke.js", [
      "--base", "http://127.0.0.1:" + port,
      "--redirect", "http://127.0.0.1:" + redirectPort + "/=https://wrong.test/"
    ]);
    checks.push(["smoke check fails on a wrong redirect target", badRedirect.status === 1]);

    let failed = 0;
    for (const [label, ok] of checks) {
      console.log((ok ? "ok   - " : "FAIL - ") + label);
      if (!ok) failed += 1;
    }
    if (failed) {
      console.log(JSON.stringify({ checks, metricsStatus: metricsResponse && metricsResponse.status, metricsText: metricsText && metricsText.slice(0, 300), server: serverOutput.slice(-2000) }, null, 2));
      process.exitCode = 1;
    }
  } catch (error) {
    console.log("FAIL - " + String((error && error.stack) || error));
    process.exitCode = 1;
  } finally {
    if (redirectServer) { try { await new Promise((resolve) => redirectServer.close(resolve)); } catch (error) { /* ignore */ } }
    if (server) server.kill();
    await sleep(100);
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
})();
