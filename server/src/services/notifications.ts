import { now } from "../db";
import type { notificationsRepo } from "../repositories/notifications";

/* A person's notifications: what they were told about, and marking it read. The page, the v1 API and, through
   it, the CLI and MCP all read and update the same inbox here. */

export type NotificationFailure = { status: number; code: string; message: string };
export type NotificationResult<T> = ({ ok: true; value: T } | { ok: false; failure: NotificationFailure });

function refused<T = never>(status: number, code: string, message: string): NotificationResult<T> {
  return { ok: false, failure: { status, code, message } };
}

export function createNotificationService(deps: { notifications: ReturnType<typeof notificationsRepo> }) {
  /* The inbox, newest first, with how many are still unread. */
  async function list(actorId: string): Promise<NotificationResult<{ notifications: ReturnType<ReturnType<typeof notificationsRepo>["toPublic"]>[]; unread: number }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const rows = await deps.notifications.list(actorId);
    return {
      ok: true,
      value: {
        notifications: rows.map((row) => deps.notifications.toPublic(row)),
        unread: await deps.notifications.unreadCount(actorId)
      }
    };
  }

  /* Marks the given ids read, or everything when no list is given. */
  async function markRead(actorId: string, rawIds: unknown): Promise<NotificationResult<{ ok: true; changed: number; unread: number }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const ids = Array.isArray(rawIds) ? rawIds.map(String).slice(0, 200) : null;
    const changed = await deps.notifications.markRead(actorId, ids, now());
    return { ok: true, value: { ok: true, changed, unread: await deps.notifications.unreadCount(actorId) } };
  }

  return { list, markRead };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
