import crypto from "node:crypto";
import type { Db } from "../db";
import type { UserRow } from "../types";

/* Every SQL statement about users and sessions lives here. Routes and services
   never build queries, so moving to Postgres means editing this folder only. */
export function usersRepo(db: Db) {
  function byId(id: string) {
    return db.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirst();
  }

  return {
    byAccount(account: string) {
      return db.selectFrom("users").selectAll().where("account", "=", account).executeTakeFirst();
    },
    byId,
    async count() {
      const row = await db
        .selectFrom("users")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirst();
      return Number(row?.n || 0);
    },
    async create(input: {
      id: string;
      account: string;
      name: string;
      createdAt: string;
      salt: string;
      hash: string;
    }): Promise<UserRow> {
      await db
        .insertInto("users")
        .values({
          id: input.id,
          account: input.account,
          name: input.name,
          created_at: input.createdAt,
          last_seen_at: input.createdAt,
          password_salt: input.salt,
          password_hash: input.hash,
          password_at: input.createdAt
        })
        .execute();
      return (await byId(input.id)) as UserRow;
    },
    async updateProfile(id: string, patch: { name?: string; account?: string }) {
      const update: { name?: string; account?: string } = {};
      if (patch.name !== undefined) update.name = patch.name;
      if (patch.account !== undefined) update.account = patch.account;
      if (!Object.keys(update).length) return;
      await db.updateTable("users").set(update).where("id", "=", id).execute();
    },
    async setPassword(id: string, salt: string, hash: string, at: string) {
      await db
        .updateTable("users")
        .set({ password_salt: salt, password_hash: hash, password_at: at })
        .where("id", "=", id)
        .execute();
    },
    async touch(id: string, at: string) {
      await db.updateTable("users").set({ last_seen_at: at }).where("id", "=", id).execute();
    }
  };
}

/* A session token is kept as its hash and never as it was given out, so that
   a copy of the database is no way in as its users. It is looked up the same
   way; the callers go on handing over the token itself. */
function sessionKey(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function sessionsRepo(db: Db) {
  return {
    async create(input: { token: string; userId: string; createdAt: string; expiresAt: string; ip?: string | null; userAgent?: string | null }) {
      await db
        .insertInto("sessions")
        .values({
          token: sessionKey(input.token),
          user_id: input.userId,
          created_at: input.createdAt,
          expires_at: input.expiresAt,
          ip: input.ip ? String(input.ip).slice(0, 80) : null,
          user_agent: input.userAgent ? String(input.userAgent).slice(0, 300) : null
        })
        .execute();
    },
    /* Active web sessions for the account menu. The public id is a short prefix
       of the stored hash; the token itself is never read out of the database. */
    async listForUser(userId: string, currentToken?: string) {
      const cutoff = new Date().toISOString();
      const rows = await db
        .selectFrom("sessions")
        .where("user_id", "=", userId)
        .where("expires_at", ">", cutoff)
        .orderBy("created_at", "desc")
        .select(["token", "created_at", "expires_at", "ip", "user_agent"])
        .execute();
      const current = currentToken ? sessionKey(currentToken) : "";
      return rows.map((row) => ({
        id: row.token.slice(0, 16),
        current: Boolean(current && row.token === current),
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        ip: row.ip || "",
        userAgent: row.user_agent || ""
      }));
    },
    async removeById(userId: string, id: string) {
      const wanted = String(id || "");
      if (!/^[0-9a-f]{16}$/i.test(wanted)) return false;
      const rows = await db.selectFrom("sessions").where("user_id", "=", userId).select("token").execute();
      const hit = rows.find((row) => row.token.toLowerCase().startsWith(wanted.toLowerCase()));
      if (!hit) return false;
      const result = await db
        .deleteFrom("sessions")
        .where("user_id", "=", userId)
        .where("token", "=", hit.token)
        .executeTakeFirst();
      return Number(result?.numDeletedRows || 0) > 0;
    },
    async userByToken(token: string) {
      const stored = sessionKey(token);
      const row = await db
        .selectFrom("sessions")
        .innerJoin("users", "users.id", "sessions.user_id")
        .where("sessions.token", "=", stored)
        .select([
          "users.id as id",
          "users.account as account",
          "users.name as name",
          "users.created_at as created_at",
          "users.last_seen_at as last_seen_at",
          "users.password_hash as password_hash",
          "users.password_salt as password_salt",
          "users.password_at as password_at",
          "sessions.expires_at as session_expires_at"
        ])
        .executeTakeFirst();
      if (!row) return null;
      if (String(row.session_expires_at) < new Date().toISOString()) {
        await db.deleteFrom("sessions").where("token", "=", stored).execute();
        return null;
      }
      return row as UserRow & { session_expires_at: string };
    },
    async remove(token: string) {
      await db.deleteFrom("sessions").where("token", "=", sessionKey(token)).execute();
    },
    async removeOthers(userId: string, keepToken: string) {
      const result = await db
        .deleteFrom("sessions")
        .where("user_id", "=", userId)
        .where("token", "!=", sessionKey(keepToken))
        .executeTakeFirst();
      return Number(result?.numDeletedRows || 0);
    },
    async removeAll(userId: string) {
      await db.deleteFrom("sessions").where("user_id", "=", userId).execute();
    },
    async removeExpired(at: string) {
      await db.deleteFrom("sessions").where("expires_at", "<", at).execute();
    }
  };
}
