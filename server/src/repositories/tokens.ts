import type { Db } from "../db";
import type { AccessTokenRow } from "../types";

export function tokensRepo(db: Db) {
  function byId(id: string) {
    return db.selectFrom("access_tokens").selectAll().where("id", "=", id).executeTakeFirst();
  }

  return {
    byId,
    byHash(hash: string) {
      return db.selectFrom("access_tokens").selectAll().where("token_hash", "=", hash).executeTakeFirst();
    },
    listForProject(projectId: string) {
      return db
        .selectFrom("access_tokens")
        .where("project_id", "=", projectId)
        .orderBy("created_at", "desc")
        .selectAll()
        .execute();
    },
    listForUser(userId: string) {
      return db
        .selectFrom("access_tokens")
        .where("user_id", "=", userId)
        .orderBy("created_at", "desc")
        .selectAll()
        .execute();
    },
    async create(row: AccessTokenRow): Promise<AccessTokenRow> {
      await db.insertInto("access_tokens").values(row).execute();
      return (await byId(row.id)) as AccessTokenRow;
    },
    async touch(id: string, at: string) {
      await db.updateTable("access_tokens").set({ last_used_at: at }).where("id", "=", id).execute();
    },
    async revoke(id: string, at: string) {
      await db.updateTable("access_tokens").set({ revoked_at: at }).where("id", "=", id).execute();
    }
  };
}
