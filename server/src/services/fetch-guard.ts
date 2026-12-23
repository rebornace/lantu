/* An outbound fetch that stays where its caller allows it. A redirect is a
   second request to an address the first response names, so the allow-list is
   asked again for every hop, the headers are built again for it (a Cookie or a
   token belongs to one host and does not travel), and the chain is cut after
   three. A refused target throws before anything is sent. */

export class FetchRefused extends Error {
  code: "target_denied" | "redirect_denied" | "too_many_redirects";
  url: string;
  hops: number;

  constructor(code: "target_denied" | "redirect_denied" | "too_many_redirects", url: string, hops: number) {
    super(code === "target_denied" || code === "redirect_denied"
      ? "地址不在允许的范围内，已拒绝请求"
      : "重定向次数过多，已停止跟进");
    this.name = "FetchRefused";
    this.code = code;
    this.url = url;
    this.hops = hops;
  }
}

export interface GuardedRequest {
  /* said yes to before the request is sent, and again for every hop */
  allow: (url: URL) => boolean;
  /* of the first request; a function is asked again for every hop */
  headers: Record<string, string> | ((url: URL) => Record<string, string>);
  method?: string;
  body?: string | Buffer | Uint8Array | null;
  signal?: AbortSignal;
  maxHops?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export async function fetchChecked(target: string, request: GuardedRequest): Promise<Response> {
  let url = new URL(target);
  let method = String(request.method || "GET").toUpperCase();
  let body = request.body == null ? null : request.body;
  const maxHops = request.maxHops == null ? 3 : request.maxHops;

  for (let hops = 0; ; hops += 1) {
    if (!request.allow(url)) throw new FetchRefused(hops ? "redirect_denied" : "target_denied", url.toString(), hops);
    const headers = typeof request.headers === "function" ? request.headers(url) : { ...request.headers };
    const init: RequestInit = { method, headers, redirect: "manual", signal: request.signal };
    if (method !== "GET" && method !== "HEAD") init.body = body;
    const response = await fetch(url, init);
    if (!REDIRECTS.has(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    if (hops >= maxHops) throw new FetchRefused("too_many_redirects", url.toString(), hops);

    /* as fetch follows them: a 303, or a 301/302 answering a POST, goes on as a
       GET without the body; 307/308 keep both */
    const next = new URL(location, url);
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      method = "GET";
      body = null;
    }
    url = next;
  }
}
