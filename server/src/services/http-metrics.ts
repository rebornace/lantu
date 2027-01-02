/* In-process HTTP counters for /metrics. Kept deliberately small: method and
   status class totals plus a 5xx counter that alert rules can watch. */
export interface HttpMetricEntry {
  method: string;
  status: string;
  count: number;
}

export interface HttpMetricSnapshot {
  total: number;
  errors5xx: number;
  entries: HttpMetricEntry[];
}

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export function createHttpMetrics() {
  const counts = new Map<string, number>();
  let total = 0;
  let errors5xx = 0;

  function record(methodRaw: string, statusCode: number): void {
    const method = METHODS.has(String(methodRaw || "").toUpperCase()) ? String(methodRaw).toUpperCase() : "OTHER";
    const code = Number(statusCode) || 0;
    const status = code >= 500 ? "5xx" : code >= 400 ? "4xx" : code >= 300 ? "3xx" : "2xx";
    const key = method + "|" + status;
    counts.set(key, (counts.get(key) || 0) + 1);
    total += 1;
    if (code >= 500) errors5xx += 1;
  }

  function snapshot(): HttpMetricSnapshot {
    const order = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "OTHER"];
    const statusOrder = ["2xx", "3xx", "4xx", "5xx"];
    const entries: HttpMetricEntry[] = [];
    order.forEach((method) => {
      statusOrder.forEach((status) => {
        const count = counts.get(method + "|" + status) || 0;
        if (count > 0) entries.push({ method, status, count });
      });
    });
    return { total, errors5xx, entries };
  }

  return { record, snapshot };
}

export type HttpMetrics = ReturnType<typeof createHttpMetrics>;
