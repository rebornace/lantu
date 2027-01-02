import crypto from "node:crypto";
import type { Config } from "../config";
import type { Auth, SessionResult } from "./auth";
import { normalizeAccount, displayName } from "./auth";

/* OIDC single sign-on: authorization code flow with PKCE, discovery, JWKS signature verification and ID token claim
   checks. Users are matched by email; invitations and SSO_TEAM_ID decide who may join a private server. */

export type SsoFailure = { status: number; code: string; message: string };
export type SsoResult<T> = ({ ok: true; value: T } | { ok: false; failure: SsoFailure });

interface OidcMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
}

interface PendingLogin {
  nonce: string;
  verifier: string;
  createdAt: number;
}

export interface SsoSession {
  token: string;
  expiresAt: string;
  user: SessionResult["user"];
  team: SessionResult["team"];
}

const PENDING_TTL = 10 * 60 * 1000;
const CACHE_TTL = 5 * 60 * 1000;
const MAX_PENDING = 500;

function failure<T = never>(status: number, code: string, message: string): SsoResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function httpUrl(raw: unknown): string | null {
  try {
    const url = new URL(String(raw || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch (error) {
    return null;
  }
}

function sameIssuer(a: string, b: string): boolean {
  return String(a).replace(/\/+$/, "") === String(b).replace(/\/+$/, "");
}

function decodePart(part: string): any {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch (error) {
    throw new Error("令牌格式无效");
  }
}

function verifySignature(algorithm: string, data: Buffer, jwk: Record<string, unknown>, signature: Buffer): boolean {
  const key = crypto.createPublicKey({ key: jwk as any, format: "jwk" });
  const hash = algorithm.slice(2) === "256" ? "sha256" : algorithm.slice(2) === "384" ? "sha384" : "sha512";
  if (algorithm.startsWith("RS")) return crypto.verify(hash, data, key, signature);
  if (algorithm.startsWith("PS")) {
    return crypto.verify(hash, data, {
      key,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST
    }, signature);
  }
  if (algorithm.startsWith("ES")) {
    return crypto.verify(hash, data, { key, dsaEncoding: "ieee-p1363" }, signature);
  }
  return false;
}

export function createSsoService(deps: { config: Config; auth: Auth }) {
  const { config, auth } = deps;
  const pending = new Map<string, PendingLogin>();
  let metadataCache: { issuer: string; metadata: OidcMetadata; expiresAt: number } | null = null;
  let jwksCache: { uri: string; keys: Array<Record<string, unknown>>; expiresAt: number } | null = null;

  function enabled(): boolean {
    return Boolean(config.ssoIssuer && config.ssoClientId);
  }

  function status() {
    return { enabled: enabled(), providerName: enabled() ? (config.ssoProviderName || "SSO") : "" };
  }

  async function fetchJson(url: string, init?: RequestInit, timeoutMs = 12000): Promise<{ ok: boolean; status: number; data: any }> {
    const response = await fetch(url, Object.assign({}, init || {}, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error"
    }));
    const text = await response.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
    return { ok: response.ok, status: response.status, data };
  }

  async function metadata(): Promise<OidcMetadata> {
    if (!enabled()) throw new Error("SSO 未配置");
    if (metadataCache && metadataCache.issuer === config.ssoIssuer && metadataCache.expiresAt > Date.now()) return metadataCache.metadata;
    const response = await fetchJson(config.ssoIssuer + "/.well-known/openid-configuration");
    if (!response.ok || !response.data || typeof response.data !== "object") throw new Error("发现文档不可用");
    const authEndpoint = httpUrl(response.data.authorization_endpoint);
    const tokenEndpoint = httpUrl(response.data.token_endpoint);
    const jwksUri = httpUrl(response.data.jwks_uri);
    const issuer = String(response.data.issuer || "").replace(/\/+$/, "");
    if (!authEndpoint || !tokenEndpoint || !jwksUri || !issuer) throw new Error("发现文档缺少必要字段");
    if (!sameIssuer(issuer, config.ssoIssuer)) throw new Error("发现文档的 issuer 与配置不一致");
    const value: OidcMetadata = {
      issuer,
      authorization_endpoint: authEndpoint,
      token_endpoint: tokenEndpoint,
      jwks_uri: jwksUri,
      userinfo_endpoint: httpUrl(response.data.userinfo_endpoint) || undefined
    };
    metadataCache = { issuer: config.ssoIssuer, metadata: value, expiresAt: Date.now() + CACHE_TTL };
    return value;
  }

  async function jwks(uri: string, kid: string, force = false): Promise<Array<Record<string, unknown>>> {
    if (!force && jwksCache && jwksCache.uri === uri && jwksCache.expiresAt > Date.now()) {
      const found = jwksCache.keys.filter((key) => !kid || String(key.kid || "") === kid);
      if (found.length) return found;
    }
    const response = await fetchJson(uri);
    if (!response.ok || !response.data || !Array.isArray(response.data.keys)) throw new Error("JWKS 不可用");
    const keys: Array<Record<string, unknown>> = response.data.keys.filter((key: unknown) => key && typeof key === "object" && (String((key as any).kty) === "RSA" || String((key as any).kty) === "EC"));
    jwksCache = { uri, keys, expiresAt: Date.now() + CACHE_TTL };
    return keys.filter((key) => !kid || String(key.kid || "") === kid);
  }

  async function verifyIdToken(idToken: string, meta: OidcMetadata, expectedNonce: string): Promise<Record<string, any>> {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) throw new Error("ID token 格式无效");
    const header = decodePart(parts[0]);
    const claims = decodePart(parts[1]);
    if (!header || typeof header !== "object" || !claims || typeof claims !== "object") throw new Error("ID token 格式无效");
    const algorithm = String(header.alg || "");
    if (!/^(?:RS|PS|ES)(?:256|384|512)$/.test(algorithm)) throw new Error("不支持的签名算法");
    const kid = String(header.kid || "");
    let keys = await jwks(meta.jwks_uri, kid);
    if (!keys.length) keys = await jwks(meta.jwks_uri, kid, true);
    if (!keys.length) throw new Error("找不到匹配的签名密钥");
    const signed = Buffer.from(parts[0] + "." + parts[1], "utf8");
    const signature = Buffer.from(parts[2], "base64url");
    let valid = false;
    for (const key of keys) {
      try {
        if (verifySignature(algorithm, signed, key, signature)) {
          valid = true;
          break;
        }
      } catch (error) {
        /* try the next key */
      }
    }
    if (!valid) throw new Error("ID token 签名无效");
    if (!sameIssuer(String(claims.iss || ""), meta.issuer)) throw new Error("issuer 不匹配");
    const audience = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud || "")];
    if (audience.indexOf(config.ssoClientId) < 0) throw new Error("audience 不匹配");
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) < nowSeconds - 60) throw new Error("ID token 已过期");
    if (claims.nbf !== undefined && Number(claims.nbf) > nowSeconds + 300) throw new Error("ID token 尚未生效");
    if (claims.iat !== undefined && Number(claims.iat) > nowSeconds + 300) throw new Error("ID token 时间无效");
    if (!claims.nonce || String(claims.nonce) !== expectedNonce) throw new Error("nonce 不匹配");
    if (!claims.sub || typeof claims.sub !== "string") throw new Error("缺少 subject");
    return claims;
  }

  function remember(state: string, value: PendingLogin): void {
    const now = Date.now();
    for (const [key, item] of pending) {
      if (now - item.createdAt > PENDING_TTL) pending.delete(key);
    }
    while (pending.size >= MAX_PENDING) {
      const oldest = pending.keys().next().value;
      if (!oldest) break;
      pending.delete(oldest);
    }
    pending.set(state, value);
  }

  async function begin(callbackUrl: string): Promise<SsoResult<{ url: string }>> {
    if (!enabled()) return failure(404, "sso_disabled", "没有配置 SSO 登录");
    if (!httpUrl(callbackUrl)) return failure(500, "bad_callback", "SSO 回调地址无效");
    let meta: OidcMetadata;
    try {
      meta = await metadata();
    } catch (error) {
      return failure(502, "sso_unavailable", "无法读取 SSO 提供方配置：" + ((error as Error).message || "网络错误"));
    }
    const state = crypto.randomBytes(24).toString("base64url");
    const nonce = crypto.randomBytes(24).toString("base64url");
    const verifier = crypto.randomBytes(48).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    remember(state, { nonce, verifier, createdAt: Date.now() });
    const url = new URL(meta.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.ssoClientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("scope", config.ssoScopes || "openid email profile");
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { ok: true, value: { url: url.toString() } };
  }

  async function complete(
    params: { code?: unknown; state?: unknown; error?: unknown; error_description?: unknown },
    callbackUrl: string
  ): Promise<SsoResult<SsoSession>> {
    if (!enabled()) return failure(404, "sso_disabled", "没有配置 SSO 登录");
    if (params.error) return failure(400, "sso_denied", "SSO 提供方拒绝登录：" + String(params.error_description || params.error).slice(0, 200));
    const state = String(params.state || "");
    const code = String(params.code || "");
    if (!state || !code) return failure(400, "bad_request", "SSO 回调缺少 code 或 state");
    const entry = pending.get(state);
    pending.delete(state);
    if (!entry || Date.now() - entry.createdAt > PENDING_TTL) return failure(400, "bad_state", "SSO 登录状态无效或已过期，请重新发起登录");
    let meta: OidcMetadata;
    try {
      meta = await metadata();
    } catch (error) {
      return failure(502, "sso_unavailable", "无法读取 SSO 提供方配置");
    }
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl,
      client_id: config.ssoClientId,
      code_verifier: entry.verifier
    });
    if (config.ssoClientSecret) form.set("client_secret", config.ssoClientSecret);
    let tokenResponse: { ok: boolean; status: number; data: any };
    try {
      tokenResponse = await fetchJson(meta.token_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: form.toString()
      });
    } catch (error) {
      return failure(502, "sso_unavailable", "无法连接 SSO 令牌接口");
    }
    if (!tokenResponse.ok || !tokenResponse.data) return failure(502, "token_exchange_failed", "SSO 令牌交换失败（HTTP " + tokenResponse.status + "）");
    if (!tokenResponse.data.id_token) return failure(502, "no_id_token", "SSO 没有返回 ID token");
    let claims: Record<string, any>;
    try {
      claims = await verifyIdToken(String(tokenResponse.data.id_token), meta, entry.nonce);
    } catch (error) {
      return failure(401, "invalid_token", "SSO 身份令牌校验失败：" + ((error as Error).message || "无效令牌"));
    }
    let accountRaw = typeof claims.email === "string" ? claims.email : "";
    let name = typeof claims.name === "string" ? claims.name : "";
    if (claims.email_verified === false) return failure(403, "email_unverified", "SSO 邮箱尚未验证");
    if ((!accountRaw || !name) && tokenResponse.data.access_token && meta.userinfo_endpoint) {
      try {
        const info = await fetchJson(meta.userinfo_endpoint, {
          headers: { authorization: "Bearer " + String(tokenResponse.data.access_token), accept: "application/json" }
        });
        if (info.ok && info.data && typeof info.data === "object") {
          if (!accountRaw && typeof info.data.email === "string") accountRaw = info.data.email;
          if (!name && typeof info.data.name === "string") name = info.data.name;
          if (info.data.email_verified === false) return failure(403, "email_unverified", "SSO 邮箱尚未验证");
        }
      } catch (error) {
        /* The ID token may already carry everything needed. */
      }
    }
    if (!accountRaw && typeof claims.preferred_username === "string") accountRaw = claims.preferred_username;
    if (!accountRaw && typeof claims.upn === "string") accountRaw = claims.upn;
    if (!accountRaw) return failure(400, "no_account", "SSO 没有返回邮箱或用户名");
    const account = normalizeAccount(accountRaw);
    const allowed = String(config.ssoAllowedDomains || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (allowed.length) {
      const at = account.lastIndexOf("@");
      const domain = at > 0 ? account.slice(at + 1) : "";
      if (!domain || allowed.indexOf(domain) < 0) return failure(403, "domain_not_allowed", "这个邮箱域名不在 SSO 允许的范围内");
    }
    const result = await auth.loginExternal({
      account,
      name: name || displayName(account),
      provider: config.ssoProviderName || "SSO",
      subject: String(claims.sub || "")
    });
    if (auth.isFailure(result)) {
      const status = result.error === "not_invited" ? 403 : result.error === "sso_team_missing" ? 503 : 400;
      return failure(status, result.error, result.message);
    }
    return { ok: true, value: { token: result.token, expiresAt: result.expiresAt, user: result.user, team: result.team } };
  }

  return { enabled, status, begin, complete };
}

export type SsoService = ReturnType<typeof createSsoService>;
