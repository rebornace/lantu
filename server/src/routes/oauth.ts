import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { bearerToken, publicOrigin, requestMeta } from "../http";
import { now, uid } from "../db";
import { OAUTH_SCOPES, newToken, normalizeScopes, scopeString, tokenHash } from "../services/access-tokens";
import type { Context } from "../context";

interface OAuthClient {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  created_at: string;
}

interface AuthCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  userId: string;
  clientName: string;
  scopes: string[];
  expiresAt: number;
}

function escapeHtml(value: unknown) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function validRedirectUri(raw: string) {
  try {
    const url = new URL(raw);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch (error) {
    return false;
  }
}

function page(title: string, body: string, script: string) {
  return "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<title>" + escapeHtml(title) + "</title><style>" +
    "body{font:15px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:64px auto;padding:0 20px;color:#1f2126;background:#f7f9fc}" +
    "main{background:#fff;border:1px solid #e6ebf3;border-radius:12px;padding:28px;box-shadow:0 8px 30px rgba(20,40,80,.06)}" +
    "h1{font-size:20px;margin:0 0 12px}p{color:#5d6678}label{display:block;margin:16px 0 6px;font-weight:600}" +
    "input,select{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d8e0ec;border-radius:8px;font:inherit}" +
    "button{margin-top:20px;width:100%;padding:11px;border:0;border-radius:8px;background:#2878ff;color:#fff;font:inherit;font-weight:600;cursor:pointer}" +
    "button:disabled{opacity:.6}.error{color:#c0392b;min-height:22px}.muted{font-size:13px}" +
    "</style></head><body><main>" + body + "</main><script>" + script + "</script></body></html>";
}

function htmlReply(reply: any, status: number, html: string) {
  return reply
    .code(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("cache-control", "no-store")
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    .send(html);
}

export async function oauthRoutes(app: FastifyInstance, ctx: Context) {
  const { config, auth, tokens, events } = ctx;
  const clients = new Map<string, OAuthClient>();
  const codes = new Map<string, AuthCode>();
  for (const row of await ctx.oauthClients.list()) {
    try {
      clients.set(row.client_id, {
        client_id: row.client_id,
        client_name: row.client_name,
        redirect_uris: JSON.parse(row.redirect_uris) as string[],
        created_at: row.created_at
      });
    } catch (error) {
      /* ignore a malformed legacy row */
    }
  }

  function titleFor(message: string) {
    return "<h1>" + escapeHtml(message) + "</h1>";
  }

  function readAuthorizeParams(source: Record<string, unknown>) {
    const responseType = String(source.response_type || "").trim();
    const clientId = String(source.client_id || "").trim();
    const redirectUri = String(source.redirect_uri || "").trim();
    const codeChallenge = String(source.code_challenge || "").trim();
    const codeChallengeMethod = String(source.code_challenge_method || "").trim();
    const state = String(source.state || "");
    const scopes = normalizeScopes(source.scope || "read", OAUTH_SCOPES);
    const client = clients.get(clientId);
    let problem = "";
    if (responseType !== "code") problem = "response_type 必须是 code";
    else if (!client) problem = "未知的 client_id";
    else if (!client.redirect_uris.includes(redirectUri)) problem = "redirect_uri 不在客户端登记列表中";
    else if (!codeChallenge || codeChallengeMethod !== "S256") problem = "必须使用 PKCE S256";
    return { responseType, clientId, redirectUri, codeChallenge, codeChallengeMethod, state, scopes, client, problem };
  }

  function loginHtml(queryUrl: string, error = "") {
    const body = titleFor("登录蓝兔") +
      "<p>连接 MCP 客户端前，需要先登录这个蓝兔实例。</p>" +
      "<label for=\"account\">账号</label><input id=\"account\" autocomplete=\"username\" placeholder=\"邮箱或手机号\">" +
      "<label for=\"password\">密码</label><input id=\"password\" type=\"password\" autocomplete=\"current-password\">" +
      "<div class=\"error\" id=\"error\">" + escapeHtml(error) + "</div>" +
      "<button id=\"submit\" type=\"button\">登录</button>";
    const script = "const errorEl=document.getElementById('error');" +
      "document.getElementById('submit').addEventListener('click',async function(){" +
      "const btn=this;btn.disabled=true;errorEl.textContent='';" +
      "try{const res=await fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account:document.getElementById('account').value,password:document.getElementById('password').value})});" +
      "const data=await res.json().catch(function(){return null});" +
      "if(!res.ok){errorEl.textContent=(data&&data.error&&data.error.message)||'登录失败';return;}" +
      "location.reload();}catch(error){errorEl.textContent='网络错误，请重试';}finally{btn.disabled=false;}});";
    return page("登录蓝兔", body, script);
  }

  const SCOPE_LABELS: Record<string, string> = {
    read: "读取项目、设计稿、评论和交付数据",
    download: "下载原始文件、切图和交付包",
    write: "导入设计稿、创建评论和修改交付数据",
    manage: "管理项目分享、Webhook、Token 和项目设置",
    team: "管理团队成员、用户组、席位和团队设置"
  };

  function consentHtml(params: ReturnType<typeof readAuthorizeParams>, user: { id: string; account: string; name: string }) {
    const body = titleFor("授权 MCP 客户端") +
      "<p><b>" + escapeHtml(params.client!.client_name) + "</b> 请求以你的身份访问蓝兔。</p>" +
      "<p class=\"muted\">当前账号：" + escapeHtml(user.name || user.account) + "</p>" +
      "<label>授予权限</label>" +
      params.scopes.map((scope) =>
        "<label style=\"display:flex;gap:8px;align-items:center;font-weight:400;margin:8px 0\">" +
        "<input type=\"checkbox\" name=\"scope\" value=\"" + escapeHtml(scope) + "\" checked style=\"width:auto\">" +
        "<span><b>" + escapeHtml(scope) + "</b> · " + escapeHtml(SCOPE_LABELS[scope] || scope) + "</span></label>"
      ).join("") +
      "<p class=\"muted\">授权后可在「项目设置 → 开发者」或团队管理里撤销对应 Token。</p>" +
      "<div class=\"error\" id=\"error\"></div>" +
      "<button id=\"approve\" type=\"button\">授权</button>";
    const payload = {
      response_type: params.responseType,
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
      code_challenge: params.codeChallenge,
      code_challenge_method: params.codeChallengeMethod,
      state: params.state,
      scope: params.scopes.join(" ")
    };
    const script = "const oauth=" + safeJson(payload) + ";" +
      "const errorEl=document.getElementById('error');" +
      "document.getElementById('approve').addEventListener('click',async function(){" +
      "const btn=this;btn.disabled=true;errorEl.textContent='';" +
      "const scopes=Array.from(document.querySelectorAll('input[name=scope]:checked')).map(function(el){return el.value;});" +
      "try{const res=await fetch('/oauth/authorize/approve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.assign({},oauth,{scopes:scopes}))});" +
      "const data=await res.json().catch(function(){return null});" +
      "if(!res.ok||!data||!data.redirect){errorEl.textContent=(data&&data.error_description)||(data&&data.error)||'授权失败';return;}" +
      "location.href=data.redirect;}catch(error){errorEl.textContent='网络错误，请重试';}finally{btn.disabled=false;}});";
    return page("授权 MCP 客户端", body, script);
  }

  app.get("/.well-known/oauth-protected-resource", async (req, reply) => {
    const origin = publicOrigin(req, config);
    return reply.header("cache-control", "public, max-age=300").send({
      resource: origin + "/mcp",
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [...OAUTH_SCOPES]
    });
  });

  app.get("/.well-known/oauth-protected-resource/mcp", async (req, reply) => {
    const origin = publicOrigin(req, config);
    return reply.header("cache-control", "public, max-age=300").send({
      resource: origin + "/mcp",
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [...OAUTH_SCOPES]
    });
  });

  function authorizationServerMetadata(origin: string) {
    return {
      issuer: origin,
      authorization_endpoint: origin + "/oauth/authorize",
      token_endpoint: origin + "/oauth/token",
      registration_endpoint: origin + "/oauth/register",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [...OAUTH_SCOPES]
    };
  }

  app.get("/.well-known/oauth-authorization-server", async (req, reply) => {
    return reply.header("cache-control", "public, max-age=300").send(authorizationServerMetadata(publicOrigin(req, config)));
  });

  app.get("/.well-known/oauth-authorization-server/mcp", async (req, reply) => {
    return reply.header("cache-control", "public, max-age=300").send(authorizationServerMetadata(publicOrigin(req, config)));
  });

  app.get("/.well-known/openid-configuration", async (req, reply) => {
    return reply.header("cache-control", "public, max-age=300").send(authorizationServerMetadata(publicOrigin(req, config)));
  });

  app.post<{ Body: Record<string, unknown> }>("/oauth/register", async (req, reply) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const name = String(body.client_name || "MCP client").trim().slice(0, 120) || "MCP client";
    const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const redirectUris = rawUris.map((item) => String(item || "").trim()).filter(Boolean);
    if (!redirectUris.length || redirectUris.length > 10 || redirectUris.some((uri) => !validRedirectUri(uri))) {
      return reply.code(400).send({ error: "invalid_redirect_uri", error_description: "需要 1-10 个有效的 HTTPS 或 localhost redirect_uri" });
    }
    const client: OAuthClient = {
      client_id: "mcpc_" + crypto.randomBytes(18).toString("base64url"),
      client_name: name,
      redirect_uris: redirectUris,
      created_at: now()
    };
    await ctx.oauthClients.create({
      client_id: client.client_id,
      client_name: client.client_name,
      redirect_uris: JSON.stringify(client.redirect_uris),
      created_at: client.created_at
    });
    clients.set(client.client_id, client);
    return reply.code(201).send({
      client_id: client.client_id,
      client_name: client.client_name,
      redirect_uris: client.redirect_uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: OAUTH_SCOPES.join(" ")
    });
  });

  app.get("/oauth/authorize", async (req, reply) => {
    const params = readAuthorizeParams((req.query || {}) as Record<string, unknown>);
    if (!params.client) return htmlReply(reply, 400, page("授权请求无效", titleFor("授权请求无效") + "<p>" + escapeHtml(params.problem) + "</p>", ""));
    if (params.problem) return htmlReply(reply, 400, page("授权请求无效", titleFor("授权请求无效") + "<p>" + escapeHtml(params.problem) + "</p>", ""));
    const token = bearerToken(req);
    const user = token ? await auth.userFromToken(token) : null;
    if (!user) return htmlReply(reply, 200, loginHtml(req.url));
    return htmlReply(reply, 200, consentHtml(params, user));
  });

  app.post<{ Body: Record<string, unknown> }>("/oauth/authorize/approve", async (req, reply) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const params = readAuthorizeParams(body);
    if (params.problem || !params.client) {
      return reply.code(400).send({ error: "invalid_request", error_description: params.problem || "无效的授权请求" });
    }
    const token = bearerToken(req);
    const user = token ? await auth.userFromToken(token) : null;
    if (!user) return reply.code(401).send({ error: "login_required", error_description: "请先登录" });
    const requested = new Set(params.scopes);
    const approved = normalizeScopes(body.scopes === undefined ? params.scopes : body.scopes, OAUTH_SCOPES)
      .filter((scope) => requested.has(scope));
    if (approved.indexOf("read") < 0) {
      return reply.code(400).send({ error: "invalid_scope", error_description: "必须保留 read 权限" });
    }
    const code = crypto.randomBytes(32).toString("base64url");
    codes.set(code, {
      clientId: params.clientId,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      userId: user.id,
      clientName: params.client.client_name,
      scopes: approved,
      expiresAt: Date.now() + 5 * 60 * 1000
    });
    const target = new URL(params.redirectUri);
    target.searchParams.set("code", code);
    if (params.state) target.searchParams.set("state", params.state);
    return reply.header("cache-control", "no-store").send({ redirect: target.toString() });
  });

  app.post<{ Body: Record<string, unknown> }>("/oauth/token", async (req, reply) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const grantType = String(body.grant_type || "");
    const code = String(body.code || "");
    const clientId = String(body.client_id || "");
    const redirectUri = String(body.redirect_uri || "");
    const verifier = String(body.code_verifier || "");
    if (grantType !== "authorization_code") {
      return reply.code(400).send({ error: "unsupported_grant_type", error_description: "只支持 authorization_code" });
    }
    const client = clients.get(clientId);
    const record = codes.get(code);
    if (!client || !record || record.clientId !== clientId || record.redirectUri !== redirectUri) {
      return reply.code(400).send({ error: "invalid_grant", error_description: "授权码无效或已过期" });
    }
    codes.delete(code);
    if (record.expiresAt < Date.now()) {
      return reply.code(400).send({ error: "invalid_grant", error_description: "授权码已过期" });
    }
    const expected = crypto.createHash("sha256").update(verifier).digest("base64url");
    if (!verifier || expected !== record.codeChallenge) {
      return reply.code(400).send({ error: "invalid_grant", error_description: "PKCE 校验失败" });
    }
    const raw = newToken();
    const row = await tokens.create({
      id: uid("tok"),
      user_id: record.userId,
      project_id: null,
      kind: "oauth",
      client_id: clientId,
      name: ("MCP: " + record.clientName).slice(0, 60),
      token_hash: tokenHash(raw),
      scopes: scopeString(record.scopes),
      expires_at: null,
      created_at: now(),
      last_used_at: null,
      revoked_at: null
    });
    try {
      await events.record(record.userId, "api.token.created", {
        tokenId: row.id,
        name: row.name,
        scopes: record.scopes,
        expiresAt: null,
        oauth: true
      }, now(), null, requestMeta(req));
    } catch (error) {
      /* token creation succeeded; audit must not break the OAuth response */
    }
    return reply
      .header("cache-control", "no-store")
      .send({ access_token: raw, token_type: "Bearer", scope: record.scopes.join(" ") });
  });
}
