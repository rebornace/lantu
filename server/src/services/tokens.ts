import { now, uid } from "../db";
import { requestMeta } from "../http";
import type { AccessTokenRow } from "../types";
import { newToken, normalizeScopes, parseScopes, scopeString, tokenHash } from "./access-tokens";
import type { tokensRepo } from "../repositories/tokens";
import type { eventsRepo } from "../repositories/collab";

/* One token, made once for every way in — the page, the v1 API and, through it, MCP — whether it belongs to one
   project or to the whole account. Its value is handed out the one time it is made; only the hash is kept, and
   every token made or revoked is in the audit trail. */

export type TokenMeta = ReturnType<typeof requestMeta>;

/* A token as it is shown: what it may do and when, never its value. */
export function publicToken(row: AccessTokenRow) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    projectId: row.project_id,
    clientId: row.client_id,
    scopes: parseScopes(row.scopes),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at
  };
}

export interface TokenIssue {
  /* whose token it is: it can never do more than this person can */
  user: string;
  /* the one project it is for, or nothing for a token of the whole account */
  project?: string | null;
  kind?: "pat" | "oauth";
  clientId?: string | null;
  name: string;
  scopes: readonly string[];
  expiresInDays?: number;
  meta?: TokenMeta;
}

export function createTokenService(deps: {
  tokens: ReturnType<typeof tokensRepo>;
  events: ReturnType<typeof eventsRepo>;
}) {
  async function issue(input: TokenIssue): Promise<{ token: string; record: AccessTokenRow }> {
    const raw = newToken();
    const days = Number(input.expiresInDays);
    const record = await deps.tokens.create({
      id: uid("tok"),
      user_id: input.user,
      project_id: input.project || null,
      kind: input.kind || "pat",
      client_id: input.clientId || null,
      name: input.name,
      token_hash: tokenHash(raw),
      scopes: scopeString(input.scopes as unknown),
      expires_at: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
      created_at: now(),
      last_used_at: null,
      revoked_at: null
    });
    await deps.events.record(input.user, "api.token.created", {
      project: input.project || null,
      tokenId: record.id,
      name: record.name,
      scopes: [...input.scopes],
      expiresAt: record.expires_at
    }, now(), input.project || undefined, input.meta);
    return { token: raw, record };
  }

  async function revoke(record: AccessTokenRow, by: string, meta?: TokenMeta) {
    await deps.tokens.revoke(record.id, now());
    await deps.events.record(by, "api.token.revoked", {
      project: record.project_id || null,
      tokenId: record.id,
      name: record.name
    }, now(), record.project_id || undefined, meta);
  }

  return { issue, revoke };
}

export type TokenService = ReturnType<typeof createTokenService>;

/* The scopes of a token made through the API: it cannot hand out what it has not got itself. What is asked and
   not held is named, so the caller is told rather than quietly given less. */
export function grantedScopes(
  maker: { scopes?: string | null },
  asked: unknown,
  allowed: readonly string[]
): { ok: true; scopes: string[] } | { ok: false; missing: string[] } {
  const owned = new Set(parseScopes(maker.scopes));
  const wanted = normalizeScopes(asked === undefined ? ["read"] : asked, allowed);
  const missing = wanted.filter((scope) => !owned.has(scope));
  return missing.length ? { ok: false, missing } : { ok: true, scopes: wanted };
}
