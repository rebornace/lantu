#!/usr/bin/env node
/* Smoke check for a running Lantu deployment (HTTP or HTTPS). */
"use strict";

function usage() {
  console.log([
    "用法: node server/smoke.js [--base http://127.0.0.1:8787] [--redirect URL=预期 Location]... [--timeout 10000]",
    "",
    "检查健康接口、SSO 状态、SCIM 门禁、静态页面与脚本；可选检查域名 301 跳转。",
    "示例: node server/smoke.js --base https://design.example.com --redirect http://www.raai.cloud/=https://rebornace.github.io/baize/"
  ].join("\n"));
}

function parseArgs(argv) {
  const args = { base: "http://127.0.0.1:8787", redirects: [], timeout: 10000, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === "--help" || item === "-h") args.help = true;
    else if (item === "--base") args.base = argv[++i] || "";
    else if (item.startsWith("--base=")) args.base = item.slice(7);
    else if (item === "--timeout") args.timeout = Number(argv[++i] || 10000);
    else if (item === "--redirect") {
      const raw = argv[++i] || "";
      const at = raw.indexOf("=");
      if (at < 1) throw new Error("--redirect 需要 URL=预期Location");
      args.redirects.push({ from: raw.slice(0, at), expected: raw.slice(at + 1) });
    } else throw new Error("未知参数: " + item);
  }
  return args;
}

async function fetchWithTimeout(url, options, timeout) {
  const init = Object.assign({}, options || {});
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) init.signal = AbortSignal.timeout(timeout);
  return fetch(url, init);
}

function redirectMatches(actual, expected) {
  if (expected.endsWith("/")) return actual === expected;
  return actual === expected || actual.startsWith(expected + "?") || actual.startsWith(expected + "/");
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message || error));
    process.exit(2);
  }
  if (args.help) {
    usage();
    return;
  }
  const base = String(args.base || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) {
    console.error("FAIL - base 必须是 http:// 或 https:// 地址");
    process.exit(2);
  }
  const checks = [];
  const check = (ok, label, detail) => {
    checks.push({ ok: Boolean(ok), label, detail: detail || "" });
    console.log((ok ? "ok   - " : "FAIL - ") + label + (detail ? " (" + detail + ")" : ""));
  };

  try {
    const health = await fetchWithTimeout(base + "/api/health", { headers: { accept: "application/json" } }, args.timeout);
    let healthJson = null;
    try { healthJson = await health.json(); } catch (error) { healthJson = null; }
    check(health.status === 200 && healthJson && healthJson.ok === true && healthJson.service === "lantu-server" && Boolean(healthJson.version),
      "健康检查", "HTTP " + health.status + " v" + (healthJson && healthJson.version || "?"));

    const sso = await fetchWithTimeout(base + "/api/auth/sso/status", { headers: { accept: "application/json" } }, args.timeout);
    let ssoJson = null;
    try { ssoJson = await sso.json(); } catch (error) { ssoJson = null; }
    check(sso.status === 200 && ssoJson && typeof ssoJson.enabled === "boolean" &&
      (!ssoJson.enabled || typeof ssoJson.providerName === "string"),
      "SSO 状态接口", "enabled=" + (ssoJson && ssoJson.enabled));

    const scim = await fetchWithTimeout(base + "/scim/v2/Users", { headers: { accept: "application/scim+json" } }, args.timeout);
    let scimJson = null;
    try { scimJson = await scim.json(); } catch (error) { scimJson = null; }
    const scimSchema = scimJson && Array.isArray(scimJson.schemas) && scimJson.schemas.includes("urn:ietf:params:scim:api:messages:2.0:Error");
    check([401, 404].includes(scim.status) && Boolean(scimSchema), "SCIM 门禁",
      "HTTP " + scim.status + (scim.status === 404 ? " 未启用" : " 需要认证"));

    const index = await fetchWithTimeout(base + "/", { headers: { accept: "text/html" } }, args.timeout);
    const html = await index.text();
    check(index.status === 200 && String(index.headers.get("content-type") || "").includes("text/html") &&
      html.toLowerCase().includes("<!doctype html") && html.includes("app.js"),
      "页面入口", "HTTP " + index.status);

    for (const asset of ["/app.js", "/project.js", "/cloud.js"]) {
      const response = await fetchWithTimeout(base + asset, { headers: { accept: "text/javascript" } }, args.timeout);
      const body = await response.text();
      const ok = response.status === 200 && String(response.headers.get("content-type") || "").includes("javascript") &&
        (asset === "/app.js" ? body.includes("YTCloud") : asset === "/project.js" ? body.includes("projectPage") : body.includes("YTCloud"));
      check(ok, "静态脚本 " + asset, "HTTP " + response.status);
    }

    for (const redirect of args.redirects) {
      const response = await fetchWithTimeout(redirect.from, { headers: { accept: "*/*" }, redirect: "manual" }, args.timeout);
      const location = String(response.headers.get("location") || "");
      check([301, 308].includes(response.status) && redirectMatches(location, redirect.expected),
        "跳转 " + redirect.from, "HTTP " + response.status + " → " + location.slice(0, 120));
    }
  } catch (error) {
    check(false, "请求失败", String((error && error.message) || error));
  }

  const failed = checks.filter((item) => !item.ok).length;
  console.log("");
  console.log("冒烟检查完成: " + (checks.length - failed) + "/" + checks.length + " 通过");
  if (failed) process.exit(1);
}

main();
