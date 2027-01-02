import { now } from "../db";
import { normalizeTokenAlias, colorTokenKey, typographyTokenKey, radiusTokenKey, shadowTokenKey } from "./token-formats";
import type { DesignTokens } from "./design-tokens";
import type { TokenAliasesRepo, TokenAliasRow } from "../repositories/token-aliases";
import type { eventsRepo } from "../repositories/collab";

/* Per-project custom token names. A token key is its category plus real value (for example color:#2878FF|1), so
   aliases stay attached to the token itself rather than to its usage rank. Aliases are unique per project. */

export type TokenAliasFailure = { status: number; code: string; message: string };
export type TokenAliasResult<T> = ({ ok: true; value: T } | { ok: false; failure: TokenAliasFailure });

const MAX_ALIASES = 500;
const TOKEN_KEY_PATTERN = /^(?:color|typography|radius|shadow):.+/;

function refused<T = never>(status: number, code: string, message: string): TokenAliasResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function viewOf(row: TokenAliasRow) {
  return {
    tokenKey: row.token_key,
    alias: row.alias,
    updatedAt: row.updated_at,
    updatedBy: { id: row.updated_by, name: row.updated_by_name || "" }
  };
}

export function createTokenAliasService(deps: {
  repo: TokenAliasesRepo;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
}) {
  async function list(projectId: string): Promise<TokenAliasResult<{ aliases: ReturnType<typeof viewOf>[] }>> {
    const rows = await deps.repo.list(projectId);
    return { ok: true, value: { aliases: rows.map(viewOf) } };
  }

  async function mapForProject(projectId: string): Promise<Record<string, string>> {
    return deps.repo.mapForProject(projectId);
  }

  async function describe(projectId: string, tokens: DesignTokens): Promise<TokenAliasResult<{
    aliases: ReturnType<typeof viewOf>[];
    tokens: Array<{ key: string; category: string; value: string; alias: string | null }>;
  }>> {
    const rows = await deps.repo.list(projectId);
    const aliases: Record<string, string> = {};
    for (const row of rows) aliases[row.token_key] = row.alias;
    const entries: Array<{ key: string; category: string; value: string; alias: string | null }> = [];
    for (const row of tokens.colors) {
      const key = colorTokenKey(row);
      entries.push({ key, category: "color", value: row.hex + (row.alpha < 1 ? " · " + Math.round(row.alpha * 100) + "%" : ""), alias: aliases[key] || null });
    }
    for (const row of tokens.typography) {
      const key = typographyTokenKey(row);
      entries.push({ key, category: "typography", value: row.family + " " + row.size + "px / " + row.weight + (row.color ? " · " + row.color : ""), alias: aliases[key] || null });
    }
    for (const row of tokens.radii) {
      const key = radiusTokenKey(row);
      entries.push({ key, category: "radius", value: row.value, alias: aliases[key] || null });
    }
    for (const row of tokens.shadows) {
      const key = shadowTokenKey(row);
      entries.push({ key, category: "shadow", value: row.value, alias: aliases[key] || null });
    }
    return { ok: true, value: { aliases: rows.map(viewOf), tokens: entries } };
  }

  async function update(
    projectId: string,
    rawAliases: unknown,
    actorId: string,
    meta?: { ip?: string; userAgent?: string }
  ): Promise<TokenAliasResult<{ aliases: ReturnType<typeof viewOf>[] }>> {
    if (!rawAliases || typeof rawAliases !== "object" || Array.isArray(rawAliases)) {
      return refused(400, "bad_aliases", "aliases 必须是「tokenKey → 别名」的对象；传 null 或空串可删除别名");
    }
    const entries = Object.entries(rawAliases as Record<string, unknown>);
    if (entries.length > MAX_ALIASES) return refused(400, "too_many_aliases", "一次最多修改 " + MAX_ALIASES + " 个 token 别名");
    const existing = await deps.repo.mapForProject(projectId);
    const finalMap: Record<string, string> = { ...existing };
    const changed: string[] = [];
    for (const [rawKey, rawValue] of entries) {
      const tokenKey = String(rawKey || "").trim();
      if (!tokenKey || tokenKey.length > 600 || !TOKEN_KEY_PATTERN.test(tokenKey)) {
        return refused(400, "bad_token_key", "tokenKey 必须以 color:、typography:、radius: 或 shadow: 开头");
      }
      if (rawValue === null || rawValue === undefined || String(rawValue).trim() === "") {
        if (finalMap[tokenKey] !== undefined) {
          delete finalMap[tokenKey];
          changed.push(tokenKey);
        }
        continue;
      }
      const checked = normalizeTokenAlias(rawValue);
      if (!checked.ok) return refused(400, "bad_alias", checked.message);
      if (finalMap[tokenKey] !== checked.value) {
        finalMap[tokenKey] = checked.value;
        changed.push(tokenKey);
      }
    }
    const seen = new Map<string, string>();
    for (const [key, alias] of Object.entries(finalMap)) {
      const owner = seen.get(alias);
      if (owner && owner !== key) return refused(400, "alias_conflict", "别名「" + alias + "」同时用于多个 token");
      seen.set(alias, key);
    }
    const at = now();
    if (changed.length) {
      const sorted = Object.entries(finalMap).map(([tokenKey, alias]) => ({ tokenKey, alias })).sort((a, b) => a.tokenKey.localeCompare(b.tokenKey));
      await deps.repo.replace(projectId, sorted, actorId || null, at);
      try {
        await deps.events.record(actorId || null, "design_tokens.aliases_updated", {
          project: projectId,
          count: sorted.length,
          keys: changed.slice(0, 20)
        }, at, projectId, meta);
      } catch (error) {
        /* The aliases are saved; an audit write failure must not undo them. */
      }
    }
    const rows = await deps.repo.list(projectId);
    return { ok: true, value: { aliases: rows.map(viewOf) } };
  }

  return { list, mapForProject, describe, update };
}

export type TokenAliasService = ReturnType<typeof createTokenAliasService>;
