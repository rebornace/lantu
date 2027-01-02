#!/usr/bin/env node
/* 蓝兔 CLI for CI, delivery export and common management writes.

   Usage:
     node cli/lantu.js login --base https://design.example.com --token ytk_...
     node cli/lantu.js whoami
     node cli/lantu.js projects
     LANTU_TOKEN=ytk_... node cli/lantu.js designs --project <pid>
     LANTU_TOKEN=ytk_... node cli/lantu.js pull --project <pid> --out ./lantu-export
     LANTU_TOKEN=ytk_... node cli/lantu.js export --project <pid> --design <designId>
     LANTU_TOKEN=ytk_... node cli/lantu.js import --project <pid> --file ./design.json
     LANTU_TOKEN=ytk_... node cli/lantu.js comments --project <pid>
     LANTU_TOKEN=ytk_... node cli/lantu.js components --project <pid> [--json]
     LANTU_TOKEN=ytk_... node cli/lantu.js slices --project <pid> --design <designId> --out ./slices

   Tokens are created in 项目设置 → 开发者 / API Token. The token needs
   "download" permission when --files or slices is used. `login` stores it in
   ~/.lantu/config.json (override with LANTU_CONFIG). */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function args(argv) {
  const out = { files: false, delivery: false, assets: false, marked: false };
  const words = [];
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === "--files") out.files = true;
    else if (value === "--delivery") out.delivery = true;
    else if (value === "--assets") out.assets = true;
    else if (value === "--marked") out.marked = true;
    else if (value.startsWith("--")) {
      const key = value.slice(2);
      const next = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      if (key === "box") {
        if (!Array.isArray(out.box)) out.box = [];
        out.box.push(next);
      } else {
        out[key] = next;
      }
    } else words.push(value);
  }
  out.command = words[0] || "help";
  out.extra = words.slice(1);
  return out;
}

function configPath() {
  return process.env.LANTU_CONFIG || path.join(os.homedir(), ".lantu", "config.json");
}

function loadConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {};
  }
}

function saveConfig(value) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (error) { /* Windows may ignore it */ }
  return file;
}

function config(input) {
  const saved = loadConfig();
  const base = String(input.base || process.env.LANTU_BASE || saved.base || "http://127.0.0.1:8790").replace(/\/+$/, "");
  const token = String(input.token || process.env.LANTU_TOKEN || saved.token || "").trim();
  const project = String(input.project || process.env.LANTU_PROJECT || saved.project || "").trim();
  return { base, token, project };
}

async function request(cfg, pathname, options) {
  if (!cfg.token) throw new Error("缺少 LANTU_TOKEN（在项目设置 → 开发者里创建）");
  const method = (options && options.method) || "GET";
  const headers = { authorization: "Bearer " + cfg.token, accept: "application/json" };
  let body;
  if (options && options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(cfg.base + pathname, { method, headers, body });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
  if (!response.ok) {
    const message = payload && payload.error && payload.error.message ? payload.error.message : "HTTP " + response.status;
    throw new Error(message);
  }
  return payload;
}

function safeName(value) {
  return String(value || "file").replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 120);
}

function csv(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}

function flag(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  return !/^(0|false|off|no)$/i.test(String(value).trim());
}

function numberOption(value) {
  if (value === undefined || value === "") return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error("数值参数无效：" + value);
  return number;
}

async function download(cfg, pathname, file) {
  const response = await fetch(cfg.base + pathname, {
    headers: { authorization: "Bearer " + cfg.token }
  });
  if (!response.ok) throw new Error("下载失败 HTTP " + response.status + "：" + pathname);
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return bytes.length;
}

async function projectId(cfg, input) {
  if (cfg.project) return cfg.project;
  const payload = await request(cfg, "/api/v1/projects");
  const project = payload.projects && payload.projects[0];
  if (!project) throw new Error("这个 Token 没有项目，或项目不存在");
  return project.id;
}

async function teamId(cfg, input) {
  const explicit = String(input.team || "").trim();
  if (explicit) return explicit;
  const payload = await request(cfg, "/api/v1/teams");
  const team = payload.teams && payload.teams[0];
  if (!team) throw new Error("这个账号还没有加入团队");
  return team.id;
}

function ensureOut(input) {
  const dir = path.resolve(input.out || "lantu-export");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBox(text) {
  const raw = String(text || "");
  const cut = raw.indexOf(":");
  const name = cut > -1 ? raw.slice(0, cut) : "";
  const nums = (cut > -1 ? raw.slice(cut + 1) : raw).split(",").map((value) => Number(value.trim()));
  if (nums.length !== 4 || nums.some((value) => !Number.isFinite(value))) {
    throw new Error("--box 格式：name:x,y,w,h，例如 cover:20,100,374,220");
  }
  return { name: name || undefined, x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
}

async function main() {
  const input = args(process.argv.slice(2));
  const cfg = config(input);
  if (input.command === "help") {
    console.log([
      "蓝兔 CLI",
      "",
      "环境变量：LANTU_BASE、LANTU_TOKEN、LANTU_PROJECT",
      "",
      "  node cli/lantu.js login --base <url> --token ytk_xxx [--project <pid>]",
      "  node cli/lantu.js whoami",
      "  node cli/lantu.js logout",
      "  node cli/lantu.js projects [create --name <name> [--team <tid>] [--folder <id>] [--category mobile|web]]",
      "  node cli/lantu.js projects update --project <pid> [--name <name>] [--folder <id>] [--category mobile|web] [--approval on|off]",
      "  node cli/lantu.js projects delete --project <pid> | projects restore --project <pid>",
      "  node cli/lantu.js teams",
      "  node cli/lantu.js team-members [--team <tid>]",
      "  node cli/lantu.js team-invites [--team <tid>]",
      "  node cli/lantu.js notifications [--read] [--ids id1,id2]",
      "  node cli/lantu.js designs --project <pid>",
      "  node cli/lantu.js comments --project <pid>",
      "  node cli/lantu.js comments add --project <pid> --body <text> [--design <id>] [--board 0] [--x 0] [--y 0]",
      "  node cli/lantu.js comments resolve|reopen|approve --project <pid> --comment <commentId>",
      "  node cli/lantu.js components --project <pid> [--out dir] [--json]",
      "  node cli/lantu.js export --project <pid> --design <designId> [--out dir]",
      "  node cli/lantu.js delivery --project <pid> --design <designId> [--out dir]",
      "  node cli/lantu.js qa --project <pid> --design <designId> [--board 0] [--category contrast,touch,overflow,consistency]",
      "      [--severity error|warning] [--min-touch 44] [--format text|json|markdown|csv] [--out dir]",
      "  node cli/lantu.js render --project <pid> --design <designId> [--board 0] [--layer <index>] [--box x,y,w,h]",
      "      [--scale 1] [--padding 0] [--out dir]",
      "  node cli/lantu.js pack --project <pid> --design <designId> [--files] [--assets] [--out dir]",
      "  node cli/lantu.js import --project <pid> --file <design.json> [--design <id>] [--name <name>]",
      "  node cli/lantu.js import --project <pid> --dir <designs 目录>",
      "  node cli/lantu.js slices --project <pid> --design <designId> [--board 0] [--mode auto|board|manual|marked] [--marked]",
      "      [--render auto|plate|full] [--scales 1,2,3] [--box name:x,y,w,h ...] [--timeout 180] [--out dir]",
      "  node cli/lantu.js pull --project <pid> [--out dir] [--files] [--delivery]",
      "  node cli/lantu.js project-members --project <pid>",
      "  node cli/lantu.js project-tokens [create --name <name> --scopes <scopes> | revoke --id <tokenId>] --project <pid>",
      "  node cli/lantu.js tokens [list | create --name <name> [--scopes read,write,manage,team] [--expires-days N] | revoke --id <tokenId>]",
      "  node cli/lantu.js webhook --project <pid>",
      "  node cli/lantu.js webhook set --project <pid> --url <url> [--secret <secret>] [--events a,b] [--format json] [--enabled on|off]",
      "  node cli/lantu.js webhook test|delete --project <pid>",
      "  node cli/lantu.js folders [list | create --name <name> [--parent <id>] | update --id <id> [--name <name>] [--parent <id>] | delete --id <id>]",
      "  node cli/lantu.js webhook-deliveries --project <pid> [--limit 20] [--event design.saved] [--ok 1|0]"
    ].join("\n"));
    return;
  }

  if (input.command === "login") {
    const base = String(input.base || process.env.LANTU_BASE || "http://127.0.0.1:8790").replace(/\/+$/, "");
    const token = String(input.token || process.env.LANTU_TOKEN || "").trim();
    if (!token) throw new Error("请用 --token ytk_xxx 指定项目 API Token");
    const payload = await request({ base, token, project: "" }, "/api/v1/token");
    const first = payload.project;
    const project = String(input.project || (first && first.id) || "");
    const file = saveConfig({ base, token, project });
    console.log("已登录 " + base);
    if (first) console.log("项目 " + first.id + "\t" + first.name);
    console.log("配置已写入 " + file);
    return;
  }

  if (input.command === "logout") {
    const file = configPath();
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    console.log("已退出，本地 Token 已删除");
    return;
  }

  if (input.command === "whoami") {
    const current = config(input);
    if (!current.token) throw new Error("还没有登录，先运行 node cli/lantu.js login --token ytk_xxx");
    const payload = await request(current, "/api/v1/token");
    const project = payload.project;
    const token = payload.token || {};
    const scopes = Array.isArray(token.scopes) ? token.scopes : [token.scopes || "read"];
    console.log("服务端 " + current.base);
    console.log("Token  " + (token.name || "CLI") + " (" + current.token.slice(0, 8) + "…" + current.token.slice(-4) + ")");
    console.log("权限   " + scopes.join(",") + (token.expiresAt ? " · 到期 " + String(token.expiresAt).slice(0, 10) : " · 永久"));
    if (project) console.log("项目   " + project.id + "\t" + project.name);
    return;
  }

  if (input.command === "projects") {
    const sub = input.extra[0] || "list";
    if (sub === "list") {
      const payload = await request(cfg, "/api/v1/projects");
      (payload.projects || []).forEach((project) => console.log(project.id + "\t" + project.name));
      return;
    }
    if (sub === "create") {
      if (!input.name) throw new Error("请用 --name <name> 指定项目名称");
      const body = { name: input.name };
      if (input.team) body.teamId = input.team;
      if (input.folder) body.folder = input.folder;
      if (input.category) body.category = input.category;
      if (input.cover) body.cover = input.cover;
      const created = await request(cfg, "/api/v1/projects", { method: "POST", body });
      const project = created.project || {};
      console.log("已创建项目 " + project.id + "\t" + project.name);
      return;
    }
    if (sub === "update") {
      const target = await projectId(cfg, input);
      const body = {};
      ["name", "folder", "category", "cover"].forEach((key) => {
        if (input[key] !== undefined) body[key] = input[key];
      });
      if (input.approval !== undefined) body.approvalEnabled = flag(input.approval, false);
      if (!Object.keys(body).length) throw new Error("请至少指定 --name、--folder、--category、--cover 或 --approval");
      const updated = await request(cfg, "/api/v1/projects/" + encodeURIComponent(target), { method: "PATCH", body });
      const project = updated.project || {};
      console.log("已更新项目 " + project.id + "\t" + project.name + "\t" + (project.category || "") + (project.approvalEnabled ? "\t评论验收开启" : ""));
      return;
    }
    if (sub === "delete") {
      const target = await projectId(cfg, input);
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(target), { method: "DELETE" });
      console.log("已移入回收站 " + target + "，保留 " + (result.retentionDays || 30) + " 天");
      return;
    }
    if (sub === "restore") {
      const target = String(input.project || cfg.project || "").trim();
      if (!target) throw new Error("请用 --project <pid> 指定要恢复的项目");
      const result = await request(cfg, "/api/v1/trash/" + encodeURIComponent(target) + "/restore", { method: "POST" });
      const project = result.project || {};
      console.log("已恢复项目 " + project.id + "\t" + project.name);
      return;
    }
    throw new Error("未知 projects 子命令：" + sub + "（可用 list / create / update / delete / restore）");
  }

  if (input.command === "tokens") {
    const sub = input.extra[0] || "list";
    if (sub === "list") {
      const payload = await request(cfg, "/api/v1/tokens");
      (payload.tokens || []).forEach((token) => {
        const scopes = Array.isArray(token.scopes) ? token.scopes.join(",") : String(token.scopes || "");
        console.log(token.id + "\t" + token.name + "\t" + scopes + "\t" + (token.expiresAt ? token.expiresAt.slice(0, 10) : "永久") + (token.revokedAt ? "\t已撤销" : ""));
      });
      return;
    }
    if (sub === "create") {
      const body = { name: input.name || "CLI", scopes: csv(input.scopes || "read") };
      const days = numberOption(input["expires-days"]);
      if (days !== undefined) body.expiresInDays = days;
      const result = await request(cfg, "/api/v1/tokens", { method: "POST", body });
      const record = result.record || {};
      console.log("Token\t" + record.id);
      console.log("名称\t" + (record.name || body.name));
      console.log("权限\t" + (Array.isArray(record.scopes) ? record.scopes.join(",") : body.scopes.join(",")));
      console.log("密钥\t" + result.token);
      return;
    }
    if (sub === "revoke") {
      const id = String(input.id || input.extra[1] || "").trim();
      if (!id) throw new Error("请用 --id <tokenId> 指定要撤销的 Token");
      await request(cfg, "/api/v1/tokens/" + encodeURIComponent(id), { method: "DELETE" });
      console.log("已撤销 Token " + id);
      return;
    }
    throw new Error("未知 tokens 子命令：" + sub + "（可用 list / create / revoke）");
  }

  if (input.command === "folders") {
    const sub = input.extra[0] || "list";
    const team = String(input.team || "").trim();
    if (sub === "list") {
      const payload = await request(cfg, "/api/v1/folders" + (team ? "?teamId=" + encodeURIComponent(team) : ""));
      (payload.folders || []).forEach((folder) => {
        console.log(folder.id + "\t" + folder.name + "\t" + (folder.parentId || "-") + "\t" + Number(folder.projectCount || 0));
      });
      return;
    }
    if (sub === "create") {
      if (!input.name) throw new Error("请用 --name <name> 指定文件夹名称");
      const body = { name: input.name };
      if (team) body.teamId = team;
      if (input.parent) body.parentId = input.parent;
      const result = await request(cfg, "/api/v1/folders", { method: "POST", body });
      const folder = result.folder || {};
      console.log("已创建文件夹 " + folder.id + "\t" + folder.name);
      return;
    }
    if (sub === "update") {
      const id = String(input.id || input.extra[1] || "").trim();
      if (!id) throw new Error("请用 --id <folderId> 指定文件夹");
      const body = {};
      if (input.name !== undefined) body.name = input.name;
      if (input.parent !== undefined) body.parentId = input.parent;
      if (!Object.keys(body).length) throw new Error("请至少指定 --name 或 --parent");
      const result = await request(cfg, "/api/v1/folders/" + encodeURIComponent(id), { method: "PATCH", body });
      const folder = result.folder || {};
      console.log("已更新文件夹 " + folder.id + "\t" + folder.name);
      return;
    }
    if (sub === "delete" || sub === "remove") {
      const id = String(input.id || input.extra[1] || "").trim();
      if (!id) throw new Error("请用 --id <folderId> 指定文件夹");
      await request(cfg, "/api/v1/folders/" + encodeURIComponent(id), { method: "DELETE" });
      console.log("已删除文件夹 " + id);
      return;
    }
    throw new Error("未知 folders 子命令：" + sub + "（可用 list / create / update / delete）");
  }

  if (input.command === "teams") {
    const payload = await request(cfg, "/api/v1/teams");
    (payload.teams || []).forEach((team) => console.log(team.id + "\t" + team.role + "\t" + team.name));
    return;
  }

  if (input.command === "team-members") {
    const team = await teamId(cfg, input);
    const payload = await request(cfg, "/api/v1/teams/" + encodeURIComponent(team) + "/members");
    (payload.members || []).forEach((member) => {
      console.log(member.userId + "\t" + member.role + "\t" + member.name + "\t" + member.account +
        (Array.isArray(member.groups) && member.groups.length ? "\t" + member.groups.join(",") : ""));
    });
    return;
  }

  if (input.command === "team-invites") {
    const team = await teamId(cfg, input);
    const payload = await request(cfg, "/api/v1/teams/" + encodeURIComponent(team) + "/invites");
    const invites = payload.invites || [];
    if (!invites.length) console.log("没有待接受的邀请");
    invites.forEach((invite) => console.log(invite.id + "\t" + invite.role + "\t" + invite.account + "\t" + invite.createdAt));
    return;
  }

  if (input.command === "notifications") {
    if (input.read) {
      const body = {};
      if (input.ids) body.ids = String(input.ids).split(",").map((id) => id.trim()).filter(Boolean);
      const result = await request(cfg, "/api/v1/notifications/read", { method: "POST", body });
      console.log("已读 " + (result.changed || 0) + " 条，未读 " + (result.unread || 0) + " 条");
      return;
    }
    const payload = await request(cfg, "/api/v1/notifications");
    console.log("未读 " + (payload.unread || 0) + " 条");
    (payload.notifications || []).forEach((note) => {
      console.log(note.id + "\t" + (note.readAt ? "已读" : "未读") + "\t" + note.kind + "\t" + note.createdAt);
    });
    return;
  }

  const pid = await projectId(cfg, input);

  if (input.command === "project-members") {
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/members");
    (payload.members || []).forEach((member) => {
      console.log(member.userId + "\t" + member.role + "\t" + member.name + "\t" + member.account);
    });
    if (payload.me) console.log("我\t" + (payload.me.role || "-") + "\t" + (payload.me.canManage ? "可管理" : "仅查看"));
    return;
  }

  if (input.command === "project-tokens") {
    const sub = input.extra[0] || "list";
    if (sub === "list") {
      const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/tokens");
      (payload.tokens || []).forEach((token) => {
        const scopes = Array.isArray(token.scopes) ? token.scopes.join(",") : "";
        const expiry = token.expiresAt ? token.expiresAt.slice(0, 10) : "永久";
        const revoked = token.revokedAt ? "\t已撤销" : "";
        console.log(token.id + "\t" + token.name + "\t" + scopes + "\t" + expiry + revoked);
      });
      return;
    }
    if (sub === "create") {
      const body = { name: input.name || "CLI", scopes: csv(input.scopes || "read") };
      const days = numberOption(input["expires-days"]);
      if (days !== undefined) body.expiresInDays = days;
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/tokens", { method: "POST", body });
      const record = result.record || {};
      console.log("Token\t" + record.id);
      console.log("名称\t" + (record.name || body.name));
      console.log("权限\t" + (Array.isArray(record.scopes) ? record.scopes.join(",") : body.scopes.join(",")));
      console.log("密钥\t" + result.token);
      return;
    }
    if (sub === "revoke") {
      const id = String(input.id || input.extra[1] || "").trim();
      if (!id) throw new Error("请用 --id <tokenId> 指定要撤销的 Token");
      await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/tokens/" + encodeURIComponent(id), { method: "DELETE" });
      console.log("已撤销项目 Token " + id);
      return;
    }
    throw new Error("未知 project-tokens 子命令：" + sub + "（可用 list / create / revoke）");
  }

  if (input.command === "webhook") {
    const sub = input.extra[0] || "show";
    if (sub === "show" || sub === "get") {
      const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/webhook");
      const hook = payload.webhook;
      if (!hook) {
        console.log("尚未配置 Webhook");
        return;
      }
      console.log("地址\t" + hook.url);
      console.log("状态\t" + (hook.enabled ? "已启用" : "已停用") + "\t格式 " + hook.format);
      console.log("事件\t" + (Array.isArray(hook.events) ? hook.events.join(",") : ""));
      return;
    }
    if (sub === "set") {
      if (!input.url) throw new Error("请用 --url <url> 指定 Webhook 地址");
      const body = { url: input.url };
      if (input.secret !== undefined) body.secret = input.secret;
      if (input.events !== undefined) body.events = csv(input.events);
      if (input.format !== undefined) body.format = input.format;
      if (input.enabled !== undefined) body.enabled = flag(input.enabled, true);
      if (input["notify-failures"] !== undefined) body.notifyFailures = flag(input["notify-failures"], true);
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/webhook", { method: "PUT", body });
      const hook = result.webhook || {};
      console.log("已保存 Webhook\t" + hook.url + "\t" + (hook.enabled ? "已启用" : "已停用") + "\t" + hook.format);
      return;
    }
    if (sub === "delete" || sub === "remove") {
      await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/webhook", { method: "DELETE" });
      console.log("已删除 Webhook");
      return;
    }
    if (sub === "test") {
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/webhook/test", { method: "POST" });
      const sent = result.result || {};
      if (!sent.ok) throw new Error("Webhook 测试失败：" + (sent.error || ("HTTP " + (sent.status || 0))));
      console.log("Webhook 测试成功\tHTTP " + sent.status);
      return;
    }
    throw new Error("未知 webhook 子命令：" + sub + "（可用 show / set / delete / test）");
  }

  if (input.command === "webhook-deliveries") {
    const params = new URLSearchParams();
    for (const key of ["limit", "event", "ok"]) {
      if (input[key] !== undefined && input[key] !== "true" && input[key] !== "") params.set(key, String(input[key]));
    }
    const query = params.toString();
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/webhook/deliveries" + (query ? "?" + query : ""));
    const rows = payload.deliveries || [];
    if (!rows.length) console.log("暂无投递记录");
    rows.forEach((row) => {
      console.log(row.id + "\t" + (row.ok ? "成功" : "失败") + "\t" + row.status + "\t" + row.event + "\t" + row.at);
    });
    return;
  }

  if (input.command === "designs") {
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs");
    (payload.designs || []).forEach((design) => {
      console.log(design.id + "\t" + design.artboards + " boards\t" + design.layers + " layers\t" + design.name);
    });
    return;
  }

  if (input.command === "comments") {
    const sub = input.extra[0] || "list";
    if (sub === "list") {
      const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/comments");
      (payload.comments || []).forEach((comment) => {
        console.log(comment.createdAt + "\t" + (comment.userName || "成员") + "\t" + comment.body);
      });
      return;
    }
    if (sub === "add" || sub === "create") {
      if (!input.body) throw new Error("请用 --body <text> 指定评论内容");
      const body = { body: input.body };
      if (input.design) body.designId = input.design;
      if (input.board !== undefined) body.boardIndex = numberOption(input.board);
      if (input.x !== undefined) body.x = numberOption(input.x);
      if (input.y !== undefined) body.y = numberOption(input.y);
      if (input.parent) body.parentId = input.parent;
      if (input.reviewer) body.reviewerId = input.reviewer;
      if (input.mentions !== undefined) body.mentions = csv(input.mentions);
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/comments", { method: "POST", body });
      const comment = result.comment || {};
      console.log("已创建评论\t" + comment.id + "\t" + (comment.status || "open"));
      return;
    }
    if (sub === "resolve" || sub === "reopen" || sub === "approve") {
      const commentId = String(input.comment || input.id || input.extra[1] || "").trim();
      if (!commentId) throw new Error("请用 --comment <commentId> 指定评论");
      const status = sub === "resolve" ? "resolved" : sub === "approve" ? "approved" : "open";
      const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/comments/" + encodeURIComponent(commentId), { method: "PATCH", body: { status } });
      const comment = result.comment || {};
      console.log("已更新评论\t" + comment.id + "\t" + (comment.status || status));
      return;
    }
    throw new Error("未知 comments 子命令：" + sub + "（可用 list / add / resolve / reopen / approve）");
  }

  if (input.command === "components") {
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/components");
    const list = payload.components || [];
    if (input.json) {
      const out = ensureOut(input);
      const file = path.join(out, "components.json");
      fs.writeFileSync(file, JSON.stringify(payload, null, 2), "utf8");
      console.log("已写入 " + file + "（" + list.length + " 个组件）");
      return;
    }
    console.log("已确认组件 " + list.length + " 个");
    list.forEach((component) => {
      const size = component.size || {};
      console.log(component.name + "\t" + (size.w || 0) + "×" + (size.h || 0) + "\t" +
        component.confidence + "\t" + (component.source || "单件"));
    });
    return;
  }

  if (input.command === "export") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId));
    const out = ensureOut(input);
    const file = path.join(out, safeName(designId) + ".json");
    fs.writeFileSync(file, JSON.stringify(payload.design, null, 2), "utf8");
    console.log("已导出 " + file);
    return;
  }

  if (input.command === "pack") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const out = ensureOut(input);
    const query = [];
    if (input.files) query.push("files=1");
    if (input.assets) query.push("assets=1");
    const suffix = query.length ? "?" + query.join("&") : "";
    const file = path.join(out, safeName(designId) + "-delivery.zip");
    const bytes = await download(cfg,
      "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/package" + suffix,
      file);
    console.log("已导出交付 ZIP " + file + " (" + bytes + " bytes)");
    return;
  }

  if (input.command === "import") {
    const file = input.file || "";
    const dir = input.dir || "";
    if (!file && !dir) throw new Error("请用 --file <design.json> 或 --dir <designs 目录> 指定要导入的设计稿");
    const files = [];
    if (file) files.push(path.resolve(file));
    if (dir) {
      const target = path.resolve(dir);
      fs.readdirSync(target)
        .filter((name) => name.toLowerCase().endsWith(".json"))
        .sort()
        .forEach((name) => files.push(path.join(target, name)));
    }
    if (!files.length) throw new Error("目录里没有 JSON 文件");
    const failures = [];
    let imported = 0;
    for (const source of files) {
      try {
        let record = JSON.parse(fs.readFileSync(source, "utf8"));
        if (record && record.design && typeof record.design === "object") record = record.design;
        if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("不是设计稿 JSON 对象");
        const single = files.length === 1;
        const fallback = path.basename(source, path.extname(source))
          .replace(/[^A-Za-z0-9._:-]+/g, "-")
          .replace(/^-+|-+$/g, "") || "imported";
        const designId = String((single && input.design) || record.id || fallback).slice(0, 120);
        const name = String((single && input.name) || record.name || designId).slice(0, 200);
        const payload = Object.assign({}, record, { id: designId, name: name });
        const result = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs", {
          method: "POST",
          body: payload
        });
        imported += 1;
        const meta = result && result.design ? result.design : null;
        console.log("设计稿 " + designId + "\t" + name + "\t" +
          (meta ? meta.artboards + " 板 / " + meta.layers + " 图层" : "已导入"));
      } catch (error) {
        failures.push(path.basename(source) + "：" + ((error && error.message) || error));
      }
    }
    if (failures.length) {
      failures.forEach((line) => console.error("失败 " + line));
      throw new Error("导入完成 " + imported + " 个，失败 " + failures.length + " 个");
    }
    console.log("导入完成 " + imported + " 个设计稿");
    return;
  }

  if (input.command === "delivery") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/delivery");
    const out = ensureOut(input);
    const file = path.join(out, "delivery", safeName(designId) + "-delivery.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(payload.delivery, null, 2), "utf8");
    console.log("已导出交付 JSON " + file);
    const checklist = payload.delivery && payload.delivery.checklist;
    if (checklist) {
      console.log("交付检查：" + (checklist.ok ? "可以交付" : checklist.totals.errors + " 处必须处理") +
        " · 提醒 " + checklist.totals.warnings + " 条");
      (checklist.global || []).concat(checklist.boards.reduce((all, board) => all.concat(board.issues || []), []))
        .filter((issue) => issue.severity === "error")
        .slice(0, 5)
        .forEach((issue) => console.log("  错误 · " + (issue.layerName || "整体") + "：" + issue.message));
    }
    if (payload.delivery && Array.isArray(payload.delivery.components)) {
      console.log("已确认组件：" + payload.delivery.components.length + " 个");
    }
    return;
  }

  if (input.command === "qa") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const format = String(input.format || "text").toLowerCase();
    if (["text", "json", "markdown", "csv"].indexOf(format) < 0) {
      throw new Error("--format 只能是 text、json、markdown 或 csv");
    }
    const query = new URLSearchParams();
    if (input.board !== undefined && input.board !== "") query.set("boardIndex", String(input.board));
    if (input.category !== undefined && input.category !== "") query.set("category", String(input.category));
    if (input.severity !== undefined && input.severity !== "") query.set("severity", String(input.severity));
    if (input["min-touch"] !== undefined && input["min-touch"] !== "") query.set("minTouchSize", String(input["min-touch"]));
    if (format !== "text") query.set("format", format);
    const suffix = query.toString();
    const endpoint = "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/qa" + (suffix ? "?" + suffix : "");
    const payload = await request(cfg, endpoint);
    const report = format === "json" ? payload : null;
    const content = format === "text" ? "" : (format === "json" ? JSON.stringify(payload, null, 2) + "\n" : String(payload && payload.content || ""));
    if (format !== "text" && input.out) {
      const out = ensureOut(input);
      const extension = format === "markdown" ? "md" : format;
      const file = path.join(out, "qa", safeName(designId) + "-qa." + extension);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf8");
      const totals = report ? report.totals : payload && payload.totals;
      console.log("已导出 QA 报告 " + file + " · 错误 " + ((totals && totals.errors) || 0) + " · 提醒 " + ((totals && totals.warnings) || 0));
      return;
    }
    if (format !== "text") {
      process.stdout.write(content);
      return;
    }
    const labels = { contrast: "对比度", touch: "触控尺寸", overflow: "文字溢出", consistency: "样式一致性" };
    const categories = payload.categories || {};
    console.log((payload.ok ? "QA 通过" : "QA 发现 " + payload.totals.errors + " 处错误") +
      " · 提醒 " + payload.totals.warnings + " · 总计 " + payload.totals.issues);
    console.log("范围：" + payload.totals.boards + " 张画板 · " + payload.totals.layers + " 个图层");
    console.log("对比度 " + ((categories.contrast && categories.contrast.total) || 0) +
      " · 触控尺寸 " + ((categories.touch && categories.touch.total) || 0) +
      " · 文字溢出 " + ((categories.overflow && categories.overflow.total) || 0) +
      " · 样式一致性 " + ((categories.consistency && categories.consistency.total) || 0));
    const issues = payload.issues || [];
    issues.slice(0, 12).forEach((issue) => {
      console.log((issue.severity === "error" ? "错误" : "提醒") + " · " + (labels[issue.category] || issue.category) +
        " · " + issue.boardName + " / " + issue.layerName + "：" + issue.message);
    });
    if (issues.length > 12) console.log("… 其余 " + (issues.length - 12) + " 条，用 --format markdown 或 --format json 查看全部");
    return;
  }

  if (input.command === "render") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const query = new URLSearchParams();
    const board = input.board === undefined ? 0 : Number(input.board);
    if (!Number.isInteger(board) || board < 0) throw new Error("--board 必须是非负整数");
    query.set("boardIndex", String(board));
    if (input.layer !== undefined && input.layer !== "") {
      query.set("layerIndex", String(input.layer));
    } else if (input.box !== undefined) {
      const rawBox = Array.isArray(input.box) ? input.box[input.box.length - 1] : input.box;
      const box = parseBox(rawBox);
      query.set("x", String(box.x));
      query.set("y", String(box.y));
      query.set("w", String(box.w));
      query.set("h", String(box.h));
    }
    if (input.scale !== undefined && input.scale !== "") query.set("scale", String(input.scale));
    if (input.padding !== undefined && input.padding !== "") query.set("padding", String(input.padding));
    const out = ensureOut(input);
    const suffix = input.layer !== undefined && input.layer !== "" ? "-layer-" + safeName(input.layer)
      : input.box !== undefined ? "-region" : "-board-" + board;
    const file = path.join(out, "render", safeName(designId) + suffix + ".png");
    const bytes = await download(cfg,
      "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/render?" + query.toString(),
      file);
    console.log("已导出渲染图 " + file + " (" + bytes + " bytes)");
    return;
  }

  if (input.command === "slices") {
    const designId = input.design || input.extra[0];
    if (!designId) throw new Error("请用 --design <designId> 指定设计稿");
    const boxes = Array.isArray(input.box) ? input.box.map(parseBox) : [];
    const scales = String(input.scales || "1,2")
      .split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isFinite(value) && value > 0);
    const body = {
      boardIndex: Number(input.board || 0),
      mode: input.marked ? "marked" : boxes.length ? "manual" : String(input.mode || "auto"),
      renderMode: String(input.render || "auto"),
      scales: scales.length ? scales : [1, 2]
    };
    if (boxes.length) body.boxes = boxes;
    const created = await request(cfg,
      "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/slices",
      { method: "POST", body });
    const jobId = created.jobId;
    let job = created;
    const started = Date.now();
    const timeoutMs = Math.max(10, Number(input.timeout || 180)) * 1000;
    while (job.status === "pending" || job.status === "running") {
      if (Date.now() - started > timeoutMs) throw new Error("切图超时，任务 " + jobId + " 仍在后台运行");
      await sleep(500);
      job = (await request(cfg, "/api/v1/slice-jobs/" + encodeURIComponent(jobId))).job;
      if (job.status === "running") process.stdout.write("\r切图中 " + Math.round((job.progress || 0) * 100) + "%   ");
    }
    if (job.status !== "done") throw new Error(job.error || "切图失败");
    const out = ensureOut(input);
    const file = path.join(out, safeName(designId) + "-slices.zip");
    const bytes = await download(cfg, "/api/v1/slice-jobs/" + encodeURIComponent(jobId) + "/download", file);
    const manifest = job.manifest || { slices: [], sourceRatio: 0, renderMode: "plate" };
    const ratioText = manifest.renderMode === "full" ? "Headless 渲染" : "源图倍率 " + manifest.sourceRatio + "x";
    console.log((job.cached ? "命中缓存，" : "") + "切图完成：" + manifest.slices.length + " 张，" + ratioText +
      "，ZIP " + bytes + " bytes");
    manifest.slices.forEach((slice) => {
      console.log(slice.path + "\t" + slice.width + "x" + slice.height + "\t" + (slice.upscaled ? "放大" : "原生"));
    });
    console.log("已导出 " + file);
    return;
  }

  if (input.command === "pull") {
    const out = ensureOut(input);
    const designsPayload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs");
    const commentsPayload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/comments");
    const filesPayload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/files");
    const designs = designsPayload.designs || [];
    fs.mkdirSync(path.join(out, "designs"), { recursive: true });
    const manifest = {
      project: pid,
      base: cfg.base,
      pulledAt: new Date().toISOString(),
      designs: designs.map((design) => ({ id: design.id, name: design.name, artboards: design.artboards, layers: design.layers })),
      comments: commentsPayload.comments || [],
      files: filesPayload.files || []
    };
    for (const design of designs) {
      const payload = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(design.id));
      fs.writeFileSync(path.join(out, "designs", safeName(design.id) + ".json"), JSON.stringify(payload.design, null, 2), "utf8");
      console.log("设计稿 " + design.name + " → designs/" + safeName(design.id) + ".json");
      if (input.delivery) {
        const delivery = await request(cfg, "/api/v1/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(design.id) + "/delivery");
        const target = path.join(out, "delivery", safeName(design.id) + "-delivery.json");
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(delivery.delivery, null, 2), "utf8");
        console.log("交付 JSON " + design.name + " → delivery/" + safeName(design.id) + "-delivery.json");
      }
    }
    if (input.files) {
      for (const file of manifest.files) {
        const bytes = await download(cfg,
          "/api/v1/projects/" + encodeURIComponent(pid) + "/files/" + encodeURIComponent(file.id) + "/content",
          path.join(out, "files", safeName(file.name)));
        console.log("文件 " + file.name + " → files/" + safeName(file.name) + " (" + bytes + " bytes)");
      }
    }
    fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    console.log("已导出到 " + out);
    return;
  }

  throw new Error("未知命令：" + input.command);
}

main().catch((error) => {
  console.error("蓝兔 CLI 失败：" + ((error && error.message) || error));
  process.exitCode = 1;
});
