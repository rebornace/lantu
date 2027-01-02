import type { Db } from "../db";
import type { VerificationRow } from "../types";

export interface VerificationRecordRow extends VerificationRow {
  created_by_name?: string | null;
}

export interface VerificationListFilter {
  designId?: string;
  boardIndex?: number;
  limit?: number | string;
  offset?: number | string;
}

/* Saved implementation checks: each row points at the baseline, screenshot and highlighted diff in storage. */
export function verificationsRepo(db: Db) {
  function keysOf(row: Pick<VerificationRow, "baseline_key" | "screenshot_key" | "diff_key">): string[] {
    return [row.baseline_key, row.screenshot_key, row.diff_key].filter(Boolean);
  }

  function filtered(projectId: string, options: VerificationListFilter = {}) {
    let query = db.selectFrom("verifications").where("verifications.project_id", "=", projectId);
    if (options.designId) query = query.where("verifications.design_id", "=", options.designId);
    if (options.boardIndex !== undefined) query = query.where("verifications.board_index", "=", options.boardIndex);
    return query;
  }

  async function byId(projectId: string, id: string): Promise<VerificationRecordRow | undefined> {
    return db
      .selectFrom("verifications")
      .leftJoin("users", "users.id", "verifications.created_by")
      .where("verifications.project_id", "=", projectId)
      .where("verifications.id", "=", id)
      .selectAll("verifications")
      .select("users.name as created_by_name")
      .executeTakeFirst();
  }

  return {
    byId,
    async create(row: VerificationRow): Promise<VerificationRecordRow> {
      await db.insertInto("verifications").values(row).execute();
      return (await byId(row.project_id, row.id)) as VerificationRecordRow;
    },
    async list(projectId: string, options: VerificationListFilter = {}): Promise<VerificationRecordRow[]> {
      const limit = Math.max(1, Math.min(100, Number(options.limit) || 20));
      const offset = Math.max(0, Number(options.offset) || 0);
      return filtered(projectId, options)
        .leftJoin("users", "users.id", "verifications.created_by")
        .orderBy("verifications.created_at", "desc")
        .orderBy("verifications.id", "desc")
        .selectAll("verifications")
        .select("users.name as created_by_name")
        .limit(limit)
        .offset(offset)
        .execute();
    },
    async count(projectId: string, options: VerificationListFilter = {}): Promise<number> {
      const row = await filtered(projectId, options)
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirst();
      return Number(row?.n || 0);
    },
    async storageKeysForProject(projectId: string): Promise<string[]> {
      const rows = await db
        .selectFrom("verifications")
        .where("project_id", "=", projectId)
        .select(["baseline_key", "screenshot_key", "diff_key"])
        .execute();
      return rows.flatMap((row) => keysOf(row));
    },
    async storageKeysForDesign(projectId: string, designId: string): Promise<string[]> {
      const rows = await db
        .selectFrom("verifications")
        .where("project_id", "=", projectId)
        .where("design_id", "=", designId)
        .select(["baseline_key", "screenshot_key", "diff_key"])
        .execute();
      return rows.flatMap((row) => keysOf(row));
    },
    /* Keep the newest `keep` checks for one design; older rows are removed and their keys returned for blob cleanup. */
    async prune(projectId: string, designId: string, keep: number): Promise<string[]> {
      const cutoff = Math.max(1, Number(keep) || 1);
      const stale = await db
        .selectFrom("verifications")
        .where("project_id", "=", projectId)
        .where("design_id", "=", designId)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .select(["id", "baseline_key", "screenshot_key", "diff_key"])
        .offset(cutoff)
        .execute();
      if (!stale.length) return [];
      await db.deleteFrom("verifications").where("id", "in", stale.map((row) => row.id)).execute();
      return stale.flatMap((row) => keysOf(row));
    }
  };
}

export type VerificationsRepo = ReturnType<typeof verificationsRepo>;
