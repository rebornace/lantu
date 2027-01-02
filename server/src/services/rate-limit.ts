/* Small in-process limiter for the expensive write endpoints, and for the one
   read an anonymous visitor makes that costs a database lookup. One instance
   means the team deployment does not need Redis; if the app is ever run as
   several processes, each process keeps its own window. */

const RULES: Array<{ bucket: string; limit: number; windowMs: number; test: (path: string) => boolean }> = [
  { bucket: "auth", limit: 20, windowMs: 60_000, test: (path) => path === "/api/auth/login" || path === "/api/auth/register" },
  { bucket: "comment", limit: 60, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/comments$/.test(path) },
  { bucket: "upload", limit: 30, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/files$/.test(path) },
  { bucket: "share", limit: 30, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/share$/.test(path) },
  { bucket: "project", limit: 30, windowMs: 60_000, test: (path) => path === "/api/projects" },
  { bucket: "design", limit: 120, windowMs: 60_000, test: (path) => /^\/api\/projects\/[^/]+\/designs/.test(path) },
  { bucket: "notify", limit: 120, windowMs: 60_000, test: (path) => path === "/api/notifications/read" },
  { bucket: "verify", limit: 60, windowMs: 60_000, test: (path) => /^\/api\/v1\/projects\/[^/]+\/designs\/[^/]+\/verify$/.test(path) },
  { bucket: "scim", limit: 120, windowMs: 60_000, test: (path) => path.startsWith("/scim/") },
  { bucket: "write", limit: 180, windowMs: 60_000, test: (path) => path.startsWith("/api/") }
];

/* A share page is read without an account — its link, each board, each file —
   so without a limit of its own those reads, and the guesses at its password,
   would be unbounded. Opening a page is two requests and every board after that
   is one, so a visitor never meets this; a script meets it quickly. */
const READ_RULES: Array<{ bucket: string; limit: number; windowMs: number; test: (path: string) => boolean }> = [
  { bucket: "share-read", limit: 120, windowMs: 60_000, test: (path) => path.startsWith("/api/share/") },
  { bucket: "render", limit: 120, windowMs: 60_000, test: (path) => /^\/api\/v1\/projects\/[^/]+\/designs\/[^/]+\/render$/.test(path) },
  { bucket: "sso", limit: 60, windowMs: 60_000, test: (path) => path.startsWith("/api/auth/sso/") },
  { bucket: "scim", limit: 120, windowMs: 60_000, test: (path) => path.startsWith("/scim/") }
];

interface Entry {
  count: number;
  reset: number;
}

export function createRateLimiter() {
  const entries = new Map<string, Entry>();
  let sweptAt = 0;

  function bucketFor(method: string, path: string): { bucket: string; limit: number; windowMs: number } | null {
    const rules = /^(POST|PUT|PATCH|DELETE)$/i.test(method) ? RULES : READ_RULES;
    const rule = rules.find((item) => item.test(path));
    return rule || null;
  }

  function hit(ip: string, method: string, path: string): { ok: boolean; retry: number } {
    const rule = bucketFor(method, path);
    if (!rule) return { ok: true, retry: 0 };
    const now = Date.now();
    /* A burst from many addresses must not turn every request into a sweep. */
    if (entries.size > 5000 && now - sweptAt > 1000) {
      sweptAt = now;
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
