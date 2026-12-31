import type { Db } from "../db";
import type { OAuthClientRow } from "../types";

export function oauthClientsRepo(db: Db) {
  return {
    list(): Promise<OAuthClientRow[]> {
      return db.selectFrom("oauth_clients").selectAll().orderBy("created_at", "desc").execute();
    },
    async create(row: OAuthClientRow): Promise<OAuthClientRow> {
      await db.insertInto("oauth_clients").values(row).execute();
      return row;
    }
  };
}
