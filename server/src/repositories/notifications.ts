import type { Db } from "../db";
import type { NotificationRow } from "../types";

export interface NotificationInput {
  id: string;
  userId: string;
  kind: string;
  projectId: string | null;
  designId: string | null;
  payload: unknown;
  createdAt: string;
}

export function notificationsRepo(db: Db) {
  return {
    async createMany(rows: NotificationInput[]) {
      if (!rows.length) return;
      await db
        .insertInto("notifications")
        .values(
          rows.map((row) => ({
            id: row.id,
            user_id: row.userId,
            kind: row.kind,
            project_id: row.projectId,
            design_id: row.designId,
            payload: JSON.stringify(row.payload || {}),
            read_at: null,
            created_at: row.createdAt
          }))
        )
        .execute();
    },
    list(userId: string, limit = 50) {
      return db
        .selectFrom("notifications")
        .leftJoin("projects", "projects.id", "notifications.project_id")
        .leftJoin("team_members", (join) =>
          join
            .onRef("team_members.team_id", "=", "projects.team_id")
            .onRef("team_members.user_id", "=", "notifications.user_id")
        )
        .leftJoin("project_members", (join) =>
          join
            .onRef("project_members.project_id", "=", "projects.id")
            .onRef("project_members.user_id", "=", "notifications.user_id")
        )
        .where("notifications.user_id", "=", userId)
        /* Project notifications disappear while the project is in the bin, and
           when the recipient no longer has access (removed from the project or
           team); restore/re-add brings them back. Global notifications stay. */
        .where((eb) => eb.or([
          eb("notifications.project_id", "is", null),
          eb.and([
            eb("projects.id", "is not", null),
            eb("projects.deleted_at", "is", null),
            eb.or([
              eb("team_members.role", "in", ["owner", "admin"]),
              eb("project_members.user_id", "is not", null)
            ])
          ])
        ]))
        .orderBy("notifications.created_at", "desc")
        .limit(limit)
        .selectAll("notifications")
        .execute();
    },
    async unreadCount(userId: string) {
      const row = await db
        .selectFrom("notifications")
        .leftJoin("projects", "projects.id", "notifications.project_id")
        .leftJoin("team_members", (join) =>
          join
            .onRef("team_members.team_id", "=", "projects.team_id")
            .onRef("team_members.user_id", "=", "notifications.user_id")
        )
        .leftJoin("project_members", (join) =>
          join
            .onRef("project_members.project_id", "=", "projects.id")
            .onRef("project_members.user_id", "=", "notifications.user_id")
        )
        .where("notifications.user_id", "=", userId)
        .where("notifications.read_at", "is", null)
        .where((eb) => eb.or([
          eb("notifications.project_id", "is", null),
          eb.and([
            eb("projects.id", "is not", null),
            eb("projects.deleted_at", "is", null),
            eb.or([
              eb("team_members.role", "in", ["owner", "admin"]),
              eb("project_members.user_id", "is not", null)
            ])
          ])
        ]))
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirst();
      return Number(row?.n || 0);
    },
    async markRead(userId: string, ids: string[] | null, at: string) {
      let query = db.updateTable("notifications").set({ read_at: at }).where("user_id", "=", userId).where("read_at", "is", null);
      if (ids && ids.length) query = query.where("id", "in", ids);
      const result = await query.executeTakeFirst();
      return Number(result?.numUpdatedRows || 0);
    },
    toPublic(row: NotificationRow) {
      let payload: unknown = {};
      try {
        payload = JSON.parse(row.payload || "{}");
      } catch (error) {
        payload = {};
      }
      return {
        id: row.id,
        kind: row.kind,
        projectId: row.project_id,
        designId: row.design_id,
        payload,
        readAt: row.read_at,
        createdAt: row.created_at
      };
    }
  };
}
