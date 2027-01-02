import type { Db } from "../db";

/* OIDC login state is kept in the database rather than process memory so a
   callback may land on any replica. Taking a state deletes it atomically:
   the DELETE ... RETURNING is a single statement in both SQLite and Postgres,
   so a replayed callback can never redeem the same state twice. */
export function ssoStatesRepo(db: Db) {
  return {
    async put(input: { state: string; nonce: string; verifier: string; createdAt: string; expiresAt: string }) {
      await db.deleteFrom("sso_login_states").where("expires_at", "<=", input.createdAt).execute();
      await db.insertInto("sso_login_states").values({
        state: input.state,
        nonce: input.nonce,
        verifier: input.verifier,
        created_at: input.createdAt,
        expires_at: input.expiresAt
      }).execute();
    },
    async take(state: string) {
      return db
        .deleteFrom("sso_login_states")
        .where("state", "=", state)
        .returningAll()
        .executeTakeFirst();
    }
  };
}
