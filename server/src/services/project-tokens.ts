import { grantedScopes, publicToken } from "./tokens";
import { normalizeScopes, PROJECT_SCOPES } from "./access-tokens";
import type { AccessTokenRow } from "../types";
import type { tokensRepo } from "../repositories/tokens";
import type { createTokenService } from "./tokens";

/* Project API tokens: issued by the page (the signed-in manager) or by an API token that may only hand out what it
   itself holds, and revoked in one place. Both paths run through here so scopes, naming and audit stay the same. */

export type ProjectTokenFailure = { status: number; code: string; message: string };
export type ProjectTokenResult<T> = ({ ok: true; value: T } | { ok: false; failure: ProjectTokenFailure });

interface TokenMeta {
  ip: string;
  userAgent: string;
}

function refused<T = never>(status: number, code: string, message: string): ProjectTokenResult<T> {
  return { ok: false, failure: { status, code, message } };
}

export function createProjectTokenService(deps: {
  tokens: ReturnType<typeof tokensRepo>;
  tokenService: Pick<ReturnType<typeof createTokenService>, "issue" | "revoke">;
}) {
  async function list(projectId: string): Promise<ProjectTokenResult<{ tokens: ReturnType<typeof publicToken>[] }>> {
    const rows = await deps.tokens.listForProject(projectId);
    return { ok: true, value: { tokens: rows.map(publicToken) } };
  }

  async function createFromPage(input: {
    actorId: string;
    projectId: string;
    body: Record<string, unknown>;
    meta?: TokenMeta;
  }): Promise<ProjectTokenResult<{ token: string; record: ReturnType<typeof publicToken> }>> {
    const body = input.body || {};
    const name = String(body.name || "CLI").trim().slice(0, 60) || "CLI";
    const legacyPermissions = String(body.permissions || "");
    const requested = Array.isArray(body.scopes)
      ? body.scopes
      : [
          "read",
          body.download || legacyPermissions.indexOf("download") > -1 ? "download" : "",
          body.write || legacyPermissions.indexOf("write") > -1 ? "write" : "",
          body.manage || legacyPermissions.indexOf("manage") > -1 ? "manage" : ""
        ].filter(Boolean);
    const issued = await deps.tokenService.issue({
      user: input.actorId,
      project: input.projectId,
      name,
      scopes: normalizeScopes(requested, PROJECT_SCOPES),
      expiresInDays: Number(body.expiresInDays),
      meta: input.meta
    });
    return { ok: true, value: { token: issued.token, record: publicToken(issued.record) } };
  }

  /* A token made through the API cannot hand out what it has not got itself. */
  async function createFromApi(input: {
    maker: AccessTokenRow;
    projectId: string;
    body: Record<string, unknown>;
    meta?: TokenMeta;
  }): Promise<ProjectTokenResult<{ token: string; record: ReturnType<typeof publicToken> }>> {
    const body = input.body || {};
    const granted = grantedScopes(input.maker, body.scopes, PROJECT_SCOPES);
    if (!granted.ok) {
      return refused(403, "forbidden", "这个 Token 自己没有 " + granted.missing.join("、") + " 权限，不能授予");
    }
    const name = String(body.name || "API Token").trim().slice(0, 60) || "API Token";
    const issued = await deps.tokenService.issue({
      user: input.maker.user_id,
      project: input.projectId,
      name,
      scopes: granted.scopes,
      expiresInDays: Number(body.expiresInDays),
      meta: input.meta
    });
    return { ok: true, value: { token: issued.token, record: publicToken(issued.record) } };
  }

  async function revoke(input: {
    actorId: string;
    projectId: string;
    tokenId: string;
    meta?: TokenMeta;
  }): Promise<ProjectTokenResult<{ ok: true }>> {
    const row = await deps.tokens.byId(input.tokenId);
    if (!row || row.project_id !== input.projectId) return refused(404, "not_found", "Token 不存在");
    await deps.tokenService.revoke(row, input.actorId, input.meta);
    return { ok: true, value: { ok: true } };
  }

  return { list, createFromPage, createFromApi, revoke };
}

export type ProjectTokenService = ReturnType<typeof createProjectTokenService>;
