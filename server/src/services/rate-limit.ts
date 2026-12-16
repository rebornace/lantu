/* Small in-process limiter for the expensive write endpoints. One instance
   means the team deployment does not need Redis; if the app is ever run as
   several processes, each process keeps its own window. */

const RULES: Array<{ bucket: string; limit: number; windowMs: number; test: (path: string) => boolean }> = [
  { bucket: "auth", limit: 20, windowMs: 60_000, test: (path) => path === "/api/auth/login" || path === "/api/auth/register" || path === "/api/auth/device" },
  { bucket: "comment", limit: 60, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/comments$/.test(path) },
  { bucket: "upload", limit: 30, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/files$/.test(path) },
  { bucket: "share", limit: 30, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/share$/.test(path) },
  { bucket: "project", limit: 30, windowMs: 60_000, test: (path) => path === "/api/projects" },
  { bucket: "design", limit: 120, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/designs/.test(path) },
  { bucket: "notify", limit: 120, windowMs: 60_000, test: (path) => path === "/api/notifications/read" },
  { bucket: "write", limit: 180, windowMs: 60_000, test: (path) => path.startsWith("/api/") }
];

interface Entry {
  count: number;
  reset: number;
}

export function createRateLimiter() {
  const entries = new Map<string, Entry>();

  function bucketFor(method: string, path: string): { bucket: string; limit: number; windowMs: number } | null {
    if (!/^(POST|PUT|PATCH|DELETE)$/i.test(method)) return null;
    const rule = RULES.find((item) => item.test(path));
    return rule || null;
  }

  function hit(ip: string, method: string, path: string): { ok: boolean; retry: number } {
    const rule = bucketFor(method, path);
    if (!rule) return { ok: true, retry: 0 };
    const now = Date.now();
    if (entries.size > 5000) {
      for (const [key, entry] of entries) {
        if (entry.reset <= now) entries.delete(key);
      }
    }
    const key = (ip || "unknown") + "|" + rule.bucket;
    const current = entries.get(key);
    if (!current || current.reset <= now) {
      entries.set(key, { count: 1, reset: now + rule.windowMs });
      return { ok: true, retry: 0 };
    }
    current.count += 1;
    if (current.count > rule.limit) {
      return { ok: false, retry: Math.max(1, Math.ceil((current.reset - now) / 1000)) };
    }
    return { ok: true, retry: 0 };
  }

  return { hit };
}
