import dns from "node:dns/promises";
import { isPrivateAddress } from "./trust-proxy";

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

export type TargetRefusal =
  | "invalid" | "scheme" | "credentials" | "host" | "metadata" | "unresolved" | "noAddress" | "private";

/* The cloud's own metadata service: never a target, whatever else is allowed. */
export function isMetadataAddress(address: string): boolean {
  const lower = address.toLowerCase();
  return lower === "169.254.169.254" ||
    lower === "169.254.170.2" ||
    lower === "fd00:ec2::254" ||
    lower === "metadata.google.internal";
}

/* Whether the server may ask this address for anything at all: http or https, no account in the URL, never the
   cloud's metadata service, and — unless private targets are allowed — nothing on a private or loopback address,
   judged on what the name resolves to rather than on the name. */
export async function checkTarget(
  raw: string,
  allowPrivate: boolean
): Promise<{ ok: true; url: URL } | { ok: false; refusal: TargetRefusal }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch (error) {
    return { ok: false, refusal: "invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, refusal: "scheme" };
  if (url.username || url.password) return { ok: false, refusal: "credentials" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return { ok: false, refusal: "host" };
  if (isMetadataAddress(host)) return { ok: false, refusal: "metadata" };
  let addresses: Array<{ address: string }> = [];
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch (error) {
    return { ok: false, refusal: "unresolved" };
  }
  if (!addresses.length) return { ok: false, refusal: "noAddress" };
  for (const item of addresses) {
    if (isMetadataAddress(item.address)) return { ok: false, refusal: "metadata" };
    if (!allowPrivate && isPrivateAddress(item.address)) return { ok: false, refusal: "private" };
  }
  return { ok: true, url };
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
