import net from "node:net";

/* Which peers may speak for the client. Fastify believes X-Forwarded-For only
   from a peer this function says yes to, and stops at the first address it
   doesn't: so with "private" (the default) the client is the address the proxy
   itself wrote — the last one in the header — and whatever the client wrote to
   the left of it is never read.
 *
 * TRUST_PROXY is a comma-separated list of
 *   loopback, private, linklocal     a whole class of addresses
 *   10.0.0.0/8, fd00::/8             a block
 *   192.168.1.4                      one address
 * Unset means "private". "never" trusts no peer, for a server that faces the
 * network by itself. "always" is the old behaviour, and is only right behind a
 * proxy that overwrites the header. Anything else stops the server at startup. */

type Block = { version: 4 | 6; bytes: number[]; bits: number };

/* An address as the bytes of its address family. An IPv4 address written inside
   IPv6 (::ffff:127.0.0.1, which is how a dual-stack listener shows a local
   client) is the IPv4 address it stands for. */
export function parseAddress(address: string): { version: 4 | 6; bytes: number[] } | null {
  const text = String(address || "").trim().toLowerCase().replace(/%.*$/, "");
  if (net.isIP(text) === 4) return { version: 4, bytes: text.split(".").map(Number) };
  if (net.isIP(text) !== 6) return null;
  const halves = text.split("::");
  /* an IPv4 address at the end is two groups */
  const toGroups = (part: string) => part ? part.split(":").flatMap((group) => {
    if (group.indexOf(".") < 0) return [parseInt(group, 16)];
    const [a, b, c, d] = group.split(".").map(Number);
    return [a * 256 + b, c * 256 + d];
  }) : [];
  const left = toGroups(halves[0]);
  const right = halves.length === 2 ? toGroups(halves[1]) : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const bytes: number[] = [];
  for (const group of left.concat(new Array(missing).fill(0), right)) bytes.push(group >> 8, group & 255);
  const mapped = bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 255 && bytes[11] === 255;
  return mapped ? { version: 4, bytes: bytes.slice(12) } : { version: 6, bytes };
}

const block = (text: string, bits: number): Block => {
  const parsed = parseAddress(text) as { version: 4 | 6; bytes: number[] };
  return { version: parsed.version, bytes: parsed.bytes, bits };
};

/* The addresses that are not public: what a request to them reaches is the
   server's own network. The same table says which peers are proxies and which
   targets a webhook may not be sent to. */
const PRIVATE_BLOCKS: Block[] = [
  block("0.0.0.0", 8), block("10.0.0.0", 8), block("127.0.0.0", 8), block("100.64.0.0", 10), block("169.254.0.0", 16),
  block("172.16.0.0", 12), block("192.0.0.0", 24), block("192.168.0.0", 16), block("198.18.0.0", 15), block("224.0.0.0", 3),
  block("::", 128), block("::1", 128), block("fc00::", 7), block("fe80::", 10), block("2001:db8::", 32)
];

const LOOPBACK_BLOCKS: Block[] = [block("127.0.0.0", 8), block("::1", 128)];

const LINK_LOCAL_BLOCKS: Block[] = [block("169.254.0.0", 16), block("fe80::", 10)];

const KEYWORDS: Record<string, Block[]> = {
  loopback: LOOPBACK_BLOCKS,
  private: PRIVATE_BLOCKS,
  linklocal: LINK_LOCAL_BLOCKS
};

function inBlock(address: { version: 4 | 6; bytes: number[] }, rule: Block): boolean {
  if (address.version !== rule.version) return false;
  const whole = Math.floor(rule.bits / 8);
  for (let i = 0; i < whole; i += 1) {
    if (address.bytes[i] !== rule.bytes[i]) return false;
  }
  const rest = rule.bits % 8;
  return !rest || (address.bytes[whole] >> (8 - rest)) === (rule.bytes[whole] >> (8 - rest));
}

function inAny(address: string, rules: Block[]): boolean {
  const parsed = parseAddress(address);
  return !!parsed && rules.some((rule) => inBlock(parsed, rule));
}

/* True for an address that is not public, and for one that is not an address. */
export function isPrivateAddress(address: string): boolean {
  return !parseAddress(address) || inAny(address, PRIVATE_BLOCKS);
}

export function isLoopback(address: string): boolean {
  return inAny(address, LOOPBACK_BLOCKS);
}

export type TrustFunction = (address: string, hop: number) => boolean;

export function trustProxyFrom(setting: string | undefined): TrustFunction {
  const text = String(setting || "").trim().toLowerCase();
  if (/^(never|false|0|off)$/.test(text)) return () => false;
  if (/^(always|true|1|on)$/.test(text)) return () => true;
  const rules: Block[] = [];
  for (const item of (text || "private").split(",").map((part) => part.trim()).filter(Boolean)) {
    if (KEYWORDS[item]) {
      rules.push(...KEYWORDS[item]);
      continue;
    }
    const [rawAddress, rawBits] = item.split("/");
    const parsed = parseAddress(rawAddress);
    const bits = rawBits === undefined ? (parsed ? (parsed.version === 4 ? 32 : 128) : 0) : Number(rawBits);
    const widest = parsed ? (parsed.version === 4 ? 32 : 128) : -1;
    if (!parsed || rawBits === "" || !Number.isInteger(bits) || bits < 0 || bits > widest) {
      throw new Error(
        "TRUST_PROXY 里有不认识的写法：" + item + "。可以写 loopback、private、linklocal，地址或网段（如 10.0.0.0/8, 192.168.1.4），或 never。"
      );
    }
    rules.push({ version: parsed.version, bytes: parsed.bytes, bits });
  }
  return rules.length ? (address) => inAny(address, rules) : () => false;
}
