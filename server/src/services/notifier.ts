import { now, uid } from "../db";
import type { notificationsRepo } from "../repositories/notifications";

export interface LiveEvent {
  id: string;
  kind: string;
  projectId: string | null;
  designId: string | null;
  payload: unknown;
  createdAt: string;
}

type Listener = (event: LiveEvent) => void;

/* Notifications are written to the database and pushed to whoever is connected
   right now. One process, so an in-memory hub is enough; the database is what a
   reconnecting client reads back. */
export function createNotifier(notifications: ReturnType<typeof notificationsRepo>) {
  const listeners = new Map<string, Set<Listener>>();

  function subscribe(userId: string, listener: Listener) {
    let set = listeners.get(userId);
    if (!set) {
      set = new Set();
      listeners.set(userId, set);
    }
    set.add(listener);
    return () => {
      const current = listeners.get(userId);
      if (!current) return;
      current.delete(listener);
      if (!current.size) listeners.delete(userId);
    };
  }

  async function notify(userIds: string[], input: {
    kind: string;
    projectId?: string | null;
    designId?: string | null;
    payload?: unknown;
    exceptUserId?: string | null;
  }) {
    const targets = Array.from(new Set(userIds)).filter((id) => id && id !== input.exceptUserId);
    if (!targets.length) return [];
    const createdAt = now();
    const rows = targets.map((userId) => ({
      id: uid("ntf"),
      userId,
      kind: input.kind,
      projectId: input.projectId || null,
      designId: input.designId || null,
      payload: input.payload || {},
      createdAt
    }));
    await notifications.createMany(rows);
    const events: LiveEvent[] = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      projectId: row.projectId,
      designId: row.designId,
      payload: row.payload,
      createdAt
    }));
    rows.forEach((row, index) => {
      const set = listeners.get(row.userId);
      if (!set) return;
      set.forEach((listener) => {
        try {
          listener(events[index]);
        } catch (error) {
          /* a dead connection shouldn't stop the others */
        }
      });
    });
    return events;
  }

  return { subscribe, notify, connectionCount: () => Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0) };
}
