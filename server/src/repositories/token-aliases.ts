import type { Db } from "../db";
import type { DesignTokenAliasRow } from "../types";

export interface TokenAliasRow extends DesignTokenAliasRow {
  updated_by_name?: string | null;
}

/* Custom token names per project. Keys are the canonical token identities (category plus value), so aliases follow
   the real token inventory rather than its usage rank. */
export function tokenAliasesRepo(db: Db) {
  return {
    list(projectId: string): Promise<TokenAliasRow[]> {
      return db
        .selectFrom("design_token_aliases")
        .leftJoin("users", "users.id", "design_token_aliases.updated_by")
        .where("design_token_aliases.project_id", "=", projectId)
        .orderBy("design_token_aliases.token_key", "asc")
        .selectAll("design_token_aliases")
        .select("users.name as updated_by_name")
        .execute();
    },
    async mapForProject(projectId: string): Promise<Record<string, string>> {
      const rows = await db
        .selectFrom("design_token_aliases")
        .where("project_id", "=", projectId)
        .select(["token_key", "alias"])
        .execute();
      const map: Record<string, string> = {};
      for (const row of rows) map[row.token_key] = row.alias;
      return map;
    },
    async replace(projectId: string, entries: Array<{ tokenKey: string; alias: string }>, actorId: string | null, at: string): Promise<void> {
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("design_token_aliases").where("project_id", "=", projectId).execute();
        if (entries.length) {
          await trx
            .insertInto("design_token_aliases")
            .values(entries.map((entry) => ({
              project_id: projectId,
              token_key: entry.tokenKey,
              alias: entry.alias,
              updated_by: actorId,
              updated_at: at
            })))
            .execute();
        }
      });
    }
  };
}

export type TokenAliasesRepo = ReturnType<typeof tokenAliasesRepo>;
