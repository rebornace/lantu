import crypto from "node:crypto";
import { now, uid } from "../db";
import type { notificationsRepo } from "../repositories/notifications";
import { redisChannel, type RedisHub } from "../redis";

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
   right now. Without Redis the hub is in process memory. With Redis each
   instance publishes for the others and skips its own origin id, so a client
   gets one copy no matter which replica handled the write. The database is
   what a reconnecting client reads back, so a missed publish is recoverable. */
export function createNotifier(notifications: ReturnType<typeof notificationsRepo>, redis?: RedisHub | null) {
  const listeners = new Map<string, Set<Listener>>();
  const origin = crypto.randomBytes(8).toString("hex");
  const channel = redis ? redisChannel(redis, "events") : "";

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
    rows.forEach((row, index) => deliver(row.userId, events[index]));
    if (redis && channel) {
      try {
        await redis.publish(channel, JSON.stringify({
          origin,
          deliveries: rows.map((row, index) => ({ userId: row.userId, event: events[index] }))
        }));
      } catch (error) {
        /* The rows are already in the database; remote replicas will not get a
           live push this time, and reconnecting clients reload from the API. */
      }
    }
    return events;
  }

  function deliver(userId: string, event: LiveEvent) {
    const set = listeners.get(userId);
    if (!set) return;
    set.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        /* a dead connection shouldn't stop the others */
      }
    });
  }

  const ready = redis && channel
    ? redis.subscribe(channel, (message) => {
        try {
          const envelope = JSON.parse(message) as {
            origin?: string;
            deliveries?: Array<{ userId: string; event: LiveEvent }>;
          };
          if (!envelope || envelope.origin === origin || !Array.isArray(envelope.deliveries)) return;
          envelope.deliveries.forEach((item) => deliver(item.userId, item.event));
        } catch (error) {
          /* ignore messages from another producer or a truncated payload */
        }
      }).catch((error) => {
        process.stderr.write("Redis 订阅失败，实时事件仅在本进程内推送: " + ((error && (error as Error).message) || error) + "\n");
      })
    : Promise.resolve();

  return {
    subscribe,
    notify,
    ready,
    close: () => { listeners.clear(); },
    connectionCount: () => Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0)
  };
}
