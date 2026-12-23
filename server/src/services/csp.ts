import type { Config } from "../config";

/* The rules every page of the app is held to (Content-Security-Policy). The
   page loads no script of its own writing and no script from elsewhere, so
   only scripts of this origin may run: markup that slipped through a sink can
   then not run as script, whatever it carries. Styles stay inline, because
   every layer is placed and painted by its own style attribute.
 *
 * The server sends this header with each of its HTML pages. index.html carries
 * the same rules in a meta tag (META_CSP) for a copy that is opened without
 * the server, from disk or hosted statically; where both apply, the stricter
   of the two holds, so the meta lets pictures and requests come from anywhere
   and the header says which.
 *
 * Pictures: those of this origin, carried in the page (data:) and made on the
 * fly (blob:); those on the hosts the importers take designs from (see
 * IMPORT_HOSTS); and with the S3 storage the bucket's. CSP_IMG_SOURCES adds
 * more. A design may name a picture on any other site — such an address would
 * make every visitor's browser ask that site for it, telling it who is
 * looking — and those are not loaded.
 *
 * The one call the page makes to another host is Figma's API, when a Figma
 * token is pasted into the import. */

const DIRECTIVES = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' https://api.figma.com; object-src 'none'; base-uri 'self'; form-action 'self'";

/* The hosts a design keeps its pictures on when it is imported from Lanhu or
   Figma — the same the Lanhu and Figma proxies allow (routes/lanhu.ts,
   routes/figma.ts). The page loads such a picture from its host itself and
   not through the proxy: a visitor of a share link is not signed in, and
   could not ask the proxy for it. hardening-test keeps this list to theirs. */
export const IMPORT_HOSTS = ["lanhuapp.com", "aliyuncs.com", "lhcdn.com", "lanhu.com", "figma.com", "figma-alpha-api.com", "amazonaws.com"];

/* What may be added by hand to the picture sources: this origin, a web
   scheme, or a web origin with optionally a wildcard at the start of its host. */
const SOURCE = /^('self'|data:|blob:|https?:|https?:\/\/(?:\*\.)?[a-z0-9.\-_\[\]:*]+)$/i;

function originOf(address: string): string {
  try {
    return new URL(address).origin;
  } catch (error) {
    return "";
  }
}

/* The origins the S3 storage answers a picture from: the public base when the
   deployment names one, otherwise the endpoint — a bucket of its own there
   (path style) or a host under it (bucket.endpoint). With neither it is AWS,
   whose bucket hosts carry the region, so any https address will do. */
function storageImageSources(config: Config): string[] {
  if (config.storage.driver !== "s3") return [];
  const base = originOf(config.storage.publicBase);
  if (base) return [base];
  let endpoint: URL;
  try {
    endpoint = new URL(config.storage.endpoint);
  } catch (error) {
    return ["https:"];
  }
  const port = endpoint.port ? ":" + endpoint.port : "";
  return [endpoint.protocol + "//" + endpoint.hostname + port, endpoint.protocol + "//*." + endpoint.hostname + port];
}

export function imageSources(config: Config): string[] {
  const sources = ["'self'", "data:", "blob:"];
  for (const host of IMPORT_HOSTS) {
    sources.push("https://" + host, "https://*." + host);
  }
  for (const item of storageImageSources(config)) {
    if (sources.indexOf(item) < 0) sources.push(item);
  }
  for (const item of String(config.cspImageSources || "").split(/[\s,]+/).map((part) => part.trim()).filter(Boolean)) {
    if (!SOURCE.test(item)) {
      throw new Error("CSP_IMG_SOURCES 里有不认识的写法：" + item + "。可以写一个来源（如 https://cdn.example.com、http://*.example.com、https:），多个用逗号隔开。");
    }
    if (sources.indexOf(item) < 0) sources.push(item);
  }
  return sources;
}

export function contentSecurityPolicy(config: Config): string {
  return DIRECTIVES + "; img-src " + imageSources(config).join(" ") + "; frame-ancestors 'self'";
}

/* The meta tag of index.html, kept here so the build can be checked against
   it. It is the only policy for a copy opened without the server — from disk,
   or hosted statically — and such a page may be told to talk to a server on
   another origin (window.YT_API_BASE, or an address typed into the page) and
   shows pictures from there. So pictures and requests are left open here;
   where the server sends its header too, the stricter of the two holds.
   frame-ancestors has no place in a meta tag. */
export const META_CSP = DIRECTIVES.replace("connect-src 'self' https://api.figma.com", "connect-src 'self' https: http:") +
  "; img-src 'self' data: blob: https: http:";
