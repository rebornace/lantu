import type { Db } from "../db";
import type { ApiTokenRow } from "../types";

export function tokensRepo(db: Db) {
  function byId(id: string) {
    return db.selectFrom("api_tokens").selectAll().where("id", "=", id).executeTakeFirst();
  }

  return {
    byId,
    byHash(hash: string) {
      return db.selectFrom("api_tokens").selectAll().where("token_hash", "=", hash).executeTakeFirst();
    },
    listForProject(projectId: string) {
      return db
        .selectFrom("api_tokens")
        .where("project_id", "=", projectId)
        .orderBy("created_at", "desc")
        .selectAll()
        .execute();
    },
    async create(row: ApiTokenRow): Promise<ApiTokenRow> {
      await db.insertInto("api_tokens").values(row).execute();
      return (await byId(row.id)) as ApiTokenRow;
    },
    async touch(id: string, at: string) {
      await db.updateTable("api_tokens").set({ last_used_at: at }).where("id", "=", id).execute();
    },
    async revoke(id: string, at: string) {
      await db.updateTable("api_tokens").set({ revoked_at: at }).where("id", "=", id).execute();
    }
  };
}
