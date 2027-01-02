import { createClient, type RedisClientType } from "redis";

/* Optional Redis support. With no REDIS_URL the server keeps everything in
   process memory as before. With one, rate-limit counters and live events are
   shared between replicas; if the connection is down the caller falls back to
   its local path instead of failing requests. */
export interface RedisHub {
  prefix: string;
  client: RedisClientType;
  subscriber: RedisClientType;
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: (message: string) => void): Promise<void>;
  close(): Promise<void>;
}

function withPrefix(prefix: string, name: string): string {
  const head = prefix.endsWith(":") ? prefix : prefix + ":";
  return head + name;
}

export function redisChannel(hub: RedisHub, name: string): string {
  return withPrefix(hub.prefix, name);
}

export async function connectRedis(url: string, prefix: string): Promise<RedisHub | null> {
  if (!url) return null;
  const options = {
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 3000,
      reconnectStrategy: (retries: number) => (retries >= 2 ? new Error("redis reconnect limit reached") : Math.min(100 + retries * 100, 500))
    }
  } as Parameters<typeof createClient>[0];
  const client = createClient(options) as RedisClientType;
  const subscriber = client.duplicate() as RedisClientType;
  client.on("error", () => { /* reconnect is handled by the client; fall back locally meanwhile */ });
  subscriber.on("error", () => { /* same */ });
  try {
    await client.connect();
    await subscriber.connect();
    await client.ping();
  } catch (error) {
    await Promise.allSettled([subscriber.close().catch(() => undefined), client.close().catch(() => undefined)]);
    process.stderr.write("Redis 连接失败，将使用单进程模式: " + ((error as Error).message || "unknown") + "\n");
    return null;
  }
  const hub: RedisHub = {
    prefix,
    client,
    subscriber,
    async eval(script, keys, args) {
      if (!client.isReady) throw new Error("redis_not_ready");
      return client.eval(script, { keys, arguments: args });
    },
    async publish(channel, message) {
      if (!client.isReady) throw new Error("redis_not_ready");
      await client.publish(channel, message);
    },
    async subscribe(channel, handler) {
      if (!subscriber.isReady) throw new Error("redis_not_ready");
      await subscriber.subscribe(channel, (message) => handler(String(message)));
    },
    async close() {
      await Promise.allSettled([subscriber.close().catch(() => undefined), client.close().catch(() => undefined)]);
    }
  };
  return hub;
}
