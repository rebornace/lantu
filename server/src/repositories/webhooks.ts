import type { Db } from "../db";
import type { WebhookDeliveryRow, WebhookRow } from "../types";

export function webhooksRepo(db: Db) {
  return {
    byProject(projectId: string) {
      return db.selectFrom("webhooks").selectAll().where("project_id", "=", projectId).executeTakeFirst();
    },

    async save(row: WebhookRow): Promise<WebhookRow> {
      await db
        .insertInto("webhooks")
        .values(row)
        .onConflict((oc) => oc.column("project_id").doUpdateSet({
          url: row.url,
          secret: row.secret,
          events: row.events,
          format: row.format,
          enabled: row.enabled,
          notify_failures: row.notify_failures,
          updated_at: row.updated_at
        }))
        .execute();
      return (await db.selectFrom("webhooks").selectAll().where("project_id", "=", row.project_id).executeTakeFirst()) as WebhookRow;
    },

    async result(projectId: string, status: number, error: string, at: string) {
      await db
        .updateTable("webhooks")
        .set({ last_status: status, last_error: error.slice(0, 300), last_at: at })
        .where("project_id", "=", projectId)
        .execute();
    },

    async remove(projectId: string) {
      const result = await db.deleteFrom("webhooks").where("project_id", "=", projectId).executeTakeFirst();
      return Number(result.numDeletedRows || 0) > 0;
    },

    async recordDelivery(row: WebhookDeliveryRow) {
      await db.insertInto("webhook_deliveries").values(row).execute();
      /* Keep the newest 100 per project; older rows are only debug history. */
      const old = await db
        .selectFrom("webhook_deliveries")
        .where("project_id", "=", row.project_id)
        .orderBy("created_at", "desc")
        .limit(500)
        .offset(100)
        .select("id")
        .execute();
      if (old.length) {
        await db
          .deleteFrom("webhook_deliveries")
          .where("id", "in", old.map((item) => item.id))
          .execute();
      }
    },

    listDeliveries(projectId: string, limit: number, filters?: { event?: string; ok?: number }): Promise<WebhookDeliveryRow[]> {
      let query = db
        .selectFrom("webhook_deliveries")
        .where("project_id", "=", projectId);
      if (filters && filters.event) query = query.where("event", "=", filters.event);
      if (filters && filters.ok !== undefined) query = query.where("ok", "=", filters.ok);
      return query
        .orderBy("created_at", "desc")
        .limit(limit)
        .selectAll()
        .execute() as Promise<WebhookDeliveryRow[]>;
    },

    async clearDeliveries(projectId: string): Promise<number> {
      const result = await db
        .deleteFrom("webhook_deliveries")
        .where("project_id", "=", projectId)
        .executeTakeFirst();
      return Number(result.numDeletedRows || 0);
    },

    deliveryById(projectId: string, id: string) {
      return db
        .selectFrom("webhook_deliveries")
        .where("project_id", "=", projectId)
        .where("id", "=", id)
        .selectAll()
        .executeTakeFirst();
    }
  };
}
