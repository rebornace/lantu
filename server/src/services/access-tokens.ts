import crypto from "node:crypto";

export const PROJECT_SCOPES = ["read", "download", "write", "manage"] as const;
export const OAUTH_SCOPES = ["read", "download", "write", "manage", "team"] as const;
export const ALL_SCOPES = ["read", "download", "write", "manage", "team", "admin"] as const;

export function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))];
  }
  const raw = String(value || "").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return [...new Set(parsed.map((item) => String(item || "").trim()).filter(Boolean))];
      }
    } catch (error) {
      /* fall back to comma/space separated */
    }
  }
  return [...new Set(raw.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean))];
}

export function normalizeScopes(value: unknown, allowed: readonly string[] = ALL_SCOPES, includeRead = true): string[] {
  const allowedSet = new Set(allowed);
  const scopes = parseScopes(value).filter((scope) => allowedSet.has(scope));
  if (includeRead && allowedSet.has("read") && scopes.indexOf("read") < 0) scopes.unshift("read");
  return [...new Set(scopes)];
}

export function scopeString(value: unknown): string {
  return JSON.stringify(parseScopes(value));
}

export function hasScope(token: { scopes?: string | null }, scope: string): boolean {
  return parseScopes(token.scopes).indexOf(scope) > -1;
}

export function tokenHash(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function newToken(): string {
  return "ytk_" + crypto.randomBytes(24).toString("base64url");
}
