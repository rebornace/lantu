import { sql } from "kysely";
import type { Db } from "../db";

/* Aggregate counts for /api/health; kept here so no route writes SQL. */
export function statsRepo(db: Db) {
  return {
    async counts() {
      const result = await sql<{ users: number; projects: number; files: number; comments: number }>`
        SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL) AS projects,
          (SELECT COUNT(*) FROM files) AS files,
          (SELECT COUNT(*) FROM comments) AS comments
      `.execute(db);
      const row = result.rows[0];
      return {
        users: Number(row?.users || 0),
        projects: Number(row?.projects || 0),
        files: Number(row?.files || 0),
        comments: Number(row?.comments || 0)
      };
    }
  };
}
