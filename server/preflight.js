#!/usr/bin/env node
/* Release preflight for a .env.production file. It never prints secret values;
   it only reports missing, weak, placeholder or inconsistent settings. */
"use strict";

const fs = require("fs");
const path = require("path");

function usage() {
  console.log([
    "用法: node server/preflight.js [--env .env.production] [--strict] [--allow-open-registration]",
    "",
    "检查生产环境变量里的占位符、弱密钥、SSO/SCIM、PostgreSQL/Redis 和备份配置。",
    "默认缺省值不打印到输出。"
  ].join("\n"));
}

function parseArgs(argv) {
  const args = { env: ".env.production", strict: false, allowOpenRegistration: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === "--help" || item === "-h") args.help = true;
    else if (item === "--strict") args.strict = true;
    else if (item === "--allow-open-registration") args.allowOpenRegistration = true;
    else if (item === "--env" || item === "--file") args.env = argv[++i] || "";
    else if (item.startsWith("--env=")) args.env = item.slice(6);
    else if (item.startsWith("--file=")) args.env = item.slice(7);
    else throw new Error("未知参数: " + item);
  }
  return args;
}

function parseEnv(text) {
  const values = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      const hash = value.indexOf(" #");
      if (hash > -1) value = value.slice(0, hash).trim();
    }
    values[match[1]] = value;
  }
  return values;
}

const PLACEHOLDER = /(?:change-me|change-to|replace-me|your-domain|design\.example\.com|id\.example\.com|example\.com|todo)/i;

function isPositiveInt(value) {
  return /^[1-9]\d*$/.test(String(value || "").trim());
}

function main() {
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
  const file = path.resolve(process.cwd(), args.env);
  if (!fs.existsSync(file)) {
    console.error("FAIL - 找不到环境文件: " + args.env);
    process.exit(1);
  }
  const env = parseEnv(fs.readFileSync(file, "utf8"));
  const results = [];
  const add = (level, key, message) => results.push({ level, key, message });
  const ok = (key, message) => add("ok", key, message);
  const warn = (key, message) => add("warn", key, message);
  const fail = (key, message) => add("fail", key, message);
  const has = (key) => Boolean(String(env[key] || "").trim());
  const value = (key) => String(env[key] || "").trim();

  try {
    const mode = fs.statSync(file).mode & 0o777;
    if (mode & 0o077) warn("env", "环境文件权限过宽，建议 chmod 600（当前 " + mode.toString(8) + "）");
    else ok("env", "环境文件权限受控");
  } catch (error) { /* ignore */ }

  /* Domain and public URL */
  const domain = value("DOMAIN").toLowerCase();
  if (!domain) fail("DOMAIN", "缺少 DOMAIN");
  else if (PLACEHOLDER.test(domain) || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domain) || domain.includes("/")) {
    fail("DOMAIN", "DOMAIN 仍是示例或不是合法域名");
  } else ok("DOMAIN", "域名已设置");

  if (!has("PUBLIC_BASE_URL")) {
    warn("PUBLIC_BASE_URL", "未显式设置 PUBLIC_BASE_URL；建议设为 https://" + (domain || "你的域名") + "（SSO 回调和链接使用）");
  } else {
    try {
      const url = new URL(value("PUBLIC_BASE_URL"));
      if (url.protocol !== "https:") fail("PUBLIC_BASE_URL", "必须是 https:// 地址");
      else if (PLACEHOLDER.test(url.hostname)) fail("PUBLIC_BASE_URL", "仍是示例域名");
      else if (domain && url.hostname.toLowerCase() !== domain) warn("PUBLIC_BASE_URL", "host 与 DOMAIN 不一致");
      else ok("PUBLIC_BASE_URL", "公开地址已设置");
    } catch (error) {
      fail("PUBLIC_BASE_URL", "不是合法 URL");
    }
  }

  /* Registration and external exposure */
  const openRegistration = value("OPEN_REGISTRATION") || "0";
  if (openRegistration === "1" && !args.allowOpenRegistration) fail("OPEN_REGISTRATION", "公网发布默认应关闭注册；确认需要开放时显式加 --allow-open-registration");
  else if (openRegistration !== "0" && openRegistration !== "1") fail("OPEN_REGISTRATION", "只能是 0 或 1");
  else if (openRegistration === "1") warn("OPEN_REGISTRATION", "已允许公开注册（参数覆盖）");
  else ok("OPEN_REGISTRATION", "注册已关闭");

  const webhookPrivate = value("WEBHOOK_ALLOW_PRIVATE") || "0";
  if (webhookPrivate === "1") warn("WEBHOOK_ALLOW_PRIVATE", "允许 Webhook 访问内网/回环地址，请确认确有内网接收器");
  else ok("WEBHOOK_ALLOW_PRIVATE", "Webhook 默认拒绝内网地址");

  if (value("ACCESS_LOG") === "0") warn("ACCESS_LOG", "生产环境建议保留访问日志");
  else ok("ACCESS_LOG", "访问日志开启");

  /* Backup */
  if (!has("BACKUP_ENCRYPTION_KEY")) {
    warn("BACKUP_ENCRYPTION_KEY", "未设置备份加密口令；请确保备份目录受控或设置 BACKUP_ENCRYPTION_KEY");
  } else if (PLACEHOLDER.test(value("BACKUP_ENCRYPTION_KEY"))) {
    fail("BACKUP_ENCRYPTION_KEY", "仍是示例口令");
  } else if (value("BACKUP_ENCRYPTION_KEY").length < 16) {
    fail("BACKUP_ENCRYPTION_KEY", "口令至少 16 个字符");
  } else {
    ok("BACKUP_ENCRYPTION_KEY", "备份加密已配置");
  }
  for (const key of ["BACKUP_KEEP", "BACKUP_REMOTE_KEEP"]) {
    if (has(key) && !isPositiveInt(value(key))) fail(key, "必须是正整数");
  }

  /* Metrics token */
  if (has("METRICS_TOKEN")) {
    if (PLACEHOLDER.test(value("METRICS_TOKEN"))) fail("METRICS_TOKEN", "仍是示例值");
    else if (value("METRICS_TOKEN").length < 16) fail("METRICS_TOKEN", "至少 16 个字符");
    else ok("METRICS_TOKEN", "指标 Token 已设置");
  } else {
    warn("METRICS_TOKEN", "未设置 METRICS_TOKEN；/metrics 只允许服务器本机访问");
  }

  /* OIDC SSO */
  const ssoKeys = ["SSO_ISSUER", "SSO_CLIENT_ID", "SSO_CLIENT_SECRET"].filter(has);
  if (ssoKeys.length) {
    if (!has("SSO_ISSUER") || !has("SSO_CLIENT_ID")) {
      fail("SSO", "SSO_ISSUER 和 SSO_CLIENT_ID 需要同时设置");
    } else {
      try {
        const issuer = new URL(value("SSO_ISSUER"));
        if (issuer.protocol !== "https:") fail("SSO_ISSUER", "生产环境应使用 https://");
        else if (PLACEHOLDER.test(issuer.hostname)) fail("SSO_ISSUER", "仍是示例地址");
        else ok("SSO_ISSUER", "OIDC Issuer 已设置");
      } catch (error) {
        fail("SSO_ISSUER", "不是合法 URL");
      }
      if (PLACEHOLDER.test(value("SSO_CLIENT_ID"))) fail("SSO_CLIENT_ID", "仍是示例值");
      else ok("SSO_CLIENT_ID", "SSO Client ID 已设置");
      if (has("SSO_CLIENT_SECRET") && PLACEHOLDER.test(value("SSO_CLIENT_SECRET"))) {
        fail("SSO_CLIENT_SECRET", "仍是示例值");
      }
      const scopes = (value("SSO_SCOPES") || "openid email profile").split(/\s+/);
      if (!scopes.includes("openid")) fail("SSO_SCOPES", "必须包含 openid");
      else ok("SSO_SCOPES", "SSO scope 包含 openid");
      const role = value("SSO_ROLE") || "member";
      if (!["admin", "member", "viewer"].includes(role)) fail("SSO_ROLE", "只能是 admin / member / viewer");
      else ok("SSO_ROLE", "SSO 默认角色有效");
      if (has("SSO_ALLOWED_DOMAINS")) {
        const bad = value("SSO_ALLOWED_DOMAINS").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean)
          .filter((item) => !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(item) || PLACEHOLDER.test(item));
        if (bad.length) fail("SSO_ALLOWED_DOMAINS", "包含无效或示例域名");
        else ok("SSO_ALLOWED_DOMAINS", "邮箱域名白名单有效");
      }
      if (!has("SSO_TEAM_ID")) warn("SSO_TEAM_ID", "未指定 SSO_TEAM_ID；新用户需要已有邀请、首个账号或 OPEN_REGISTRATION=1 才能加入");
    }
  } else {
    ok("SSO", "未启用 OIDC SSO");
  }

  /* SCIM */
  if (has("SCIM_TOKEN")) {
    if (PLACEHOLDER.test(value("SCIM_TOKEN"))) fail("SCIM_TOKEN", "仍是示例值");
    else if (value("SCIM_TOKEN").length < 24) fail("SCIM_TOKEN", "至少 24 个字符");
    else ok("SCIM_TOKEN", "SCIM Token 已设置");
    const role = value("SCIM_ROLE") || "member";
    if (!["admin", "member", "viewer"].includes(role)) fail("SCIM_ROLE", "只能是 admin / member / viewer");
    else ok("SCIM_ROLE", "SCIM 默认角色有效");
    if (!has("SCIM_TEAM_ID")) warn("SCIM_TEAM_ID", "未指定 SCIM_TEAM_ID；仅单团队时自动选择，多团队必须设置");
    else ok("SCIM_TEAM_ID", "SCIM 团队已指定");
  } else {
    if (has("SCIM_TEAM_ID")) fail("SCIM_TEAM_ID", "设置了 SCIM_TEAM_ID 但没有 SCIM_TOKEN，SCIM 不会启用");
    else ok("SCIM", "未启用 SCIM");
  }

  /* Database and Redis */
  if (has("DATABASE_URL")) {
    try {
      const url = new URL(value("DATABASE_URL"));
      if (!/^postgres(ql)?:$/.test(url.protocol)) fail("DATABASE_URL", "必须是 postgres:// 或 postgresql:// 地址");
      else if (PLACEHOLDER.test(decodeURIComponent(url.password || "")) || PLACEHOLDER.test(url.hostname)) fail("DATABASE_URL", "仍是示例地址或口令");
      else ok("DATABASE_URL", "PostgreSQL 已配置");
    } catch (error) {
      fail("DATABASE_URL", "不是合法 URL");
    }
    if (!has("REDIS_URL")) warn("REDIS_URL", "使用 PostgreSQL 多实例时建议同时配置 REDIS_URL（共享限流与实时事件）");
    else ok("REDIS_URL", "Redis 已配置");
  } else {
    ok("DATABASE_URL", "未设置 DATABASE_URL，使用 SQLite（单实例）");
    if (has("REDIS_URL")) warn("REDIS_URL", "单实例 SQLite 一般不需要 Redis");
  }
  if (has("REDIS_URL")) {
    try {
      const url = new URL(value("REDIS_URL"));
      if (!/^rediss?:$/.test(url.protocol)) fail("REDIS_URL", "必须是 redis:// 或 rediss:// 地址");
      else if (PLACEHOLDER.test(decodeURIComponent(url.password || ""))) fail("REDIS_URL", "口令仍是示例值");
      else ok("REDIS_URL", "Redis 地址有效");
    } catch (error) {
      fail("REDIS_URL", "不是合法 URL");
    }
  }
  if (has("REDIS_PREFIX") && !/^[A-Za-z0-9._:-]+$/.test(value("REDIS_PREFIX"))) fail("REDIS_PREFIX", "前缀只能包含字母、数字、点、下划线、冒号和连字符");

  /* Storage */
  const storage = (value("STORAGE_DRIVER") || "local").toLowerCase();
  if (!["local", "s3"].includes(storage)) fail("STORAGE_DRIVER", "只能是 local 或 s3");
  else if (storage === "s3") {
    if (!has("S3_BUCKET")) fail("S3_BUCKET", "S3 存储需要桶名");
    else ok("S3_BUCKET", "S3 存储桶已设置");
    if (!has("S3_ACCESS_KEY") !== !has("S3_SECRET_KEY")) fail("S3_ACCESS_KEY", "S3 访问密钥需要成对设置");
  } else {
    ok("STORAGE_DRIVER", "本地磁盘存储");
  }
  if (has("BACKUP_S3_BUCKET")) {
    if (!has("BACKUP_S3_ACCESS_KEY") !== !has("BACKUP_S3_SECRET_KEY")) {
      fail("BACKUP_S3_ACCESS_KEY", "备份 S3 访问密钥需要成对设置");
    } else {
      ok("BACKUP_S3_BUCKET", "异地备份桶已设置");
    }
  }

  /* Numeric bounds */
  for (const key of ["SESSION_DAYS", "MAX_UPLOAD_BYTES", "MAX_DESIGN_BYTES", "FIGMA_CACHE_BYTES", "SLICE_CACHE_BYTES"]) {
    if (has(key) && !isPositiveInt(value(key))) fail(key, "必须是正整数");
  }
  if (has("WITH_CHROMIUM") && !["0", "1"].includes(value("WITH_CHROMIUM"))) fail("WITH_CHROMIUM", "只能是 0 或 1");

  const errors = results.filter((item) => item.level === "fail");
  const warnings = results.filter((item) => item.level === "warn");
  for (const item of results) {
    console.log((item.level === "ok" ? "ok   - " : item.level === "warn" ? "warn - " : "FAIL - ") + item.key + ": " + item.message);
  }
  console.log("");
  console.log("发布检查完成: " + errors.length + " 个错误, " + warnings.length + " 个警告" + (args.strict ? "（strict 模式）" : ""));
  if (errors.length || (args.strict && warnings.length)) process.exit(1);
}

main();
