/* Structural signature shared by the component miner and the code generator.
   A mapping saved for a mined candidate must match the same layers in the
   browser, so both sides build this tree and hash it with the same rules.
   The hash is a plain sha1 implementation: the browser bundle cannot import
   node:crypto, and the hex must stay identical to the old server hashes. */

export interface SignatureLayer {
  kind?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  parent?: unknown;
  depth?: unknown;
  text?: unknown;
  [key: string]: unknown;
}

export interface SignatureNode<T extends SignatureLayer = SignatureLayer> {
  layer: T;
  index: number;
  depth: number;
  children: SignatureNode<T>[];
}

const MAX_TREE_DEPTH = 24;

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function quantize(value: number): number {
  return Math.round(value * 20) / 20;
}

/* UTF-8 bytes without TextEncoder: the server tsconfig has no DOM lib. */
function utf8Bytes(input: string): number[] {
  const out: number[] = [];
  for (const char of input) {
    const code = char.codePointAt(0) || 0;
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return out;
}

function sha1Hex(input: string): string {
  const bytes = utf8Bytes(input);
  const length = bytes.length;
  const blockCount = ((length + 8) >> 6) + 1;
  const words = new Uint32Array(blockCount * 16);
  for (let i = 0; i < length; i += 1) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  words[length >> 2] |= 0x80 << (24 - (length % 4) * 8);
  const bitLength = length * 8;
  words[words.length - 2] = Math.floor(bitLength / 0x100000000);
  words[words.length - 1] = bitLength >>> 0;

  const rotl = (value: number, bits: number) => (value << bits) | (value >>> (32 - bits));
  const w = new Uint32Array(80);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  for (let offset = 0; offset < words.length; offset += 16) {
    for (let i = 0; i < 16; i += 1) w[i] = words[offset + i];
    for (let i = 16; i < 80; i += 1) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f = 0;
      let k = 0;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  const hex = (value: number) => (value >>> 0).toString(16).padStart(8, "0");
  return hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4);
}

export function buildSignatureTrees<T extends SignatureLayer>(layers: T[]): Array<SignatureNode<T>> {
  const nodes: Array<SignatureNode<T>> = layers.map((layer, index) => ({
    layer,
    index,
    depth: num(layer.depth, 0),
    children: []
  }));
  const roots: Array<SignatureNode<T>> = [];
  nodes.forEach((node) => {
    const parent = node.layer.parent;
    if (typeof parent === "number" && nodes[parent] && parent !== node.index) {
      nodes[parent].children.push(node);
    } else {
      roots.push(node);
    }
  });
  return roots;
}

function structureOf(node: SignatureNode, rootX: number, rootY: number, rootW: number, rootH: number, depth: number): string {
  if (depth > MAX_TREE_DEPTH) return "…";
  const layer = node.layer;
  const kind = String(layer.kind == null ? "" : layer.kind);
  const hasText = layer.text && typeof layer.text === "object" ? "T" : "";
  const x = quantize((num(layer.x) - rootX) / Math.max(1, rootW));
  const y = quantize((num(layer.y) - rootY) / Math.max(1, rootH));
  /* Text content changes with copy and makes otherwise identical buttons split
     into different components. Keep text position, ignore its measured width. */
  const w = kind === "text" ? 0 : quantize(num(layer.w) / Math.max(1, rootW));
  const h = kind === "text" ? 0 : quantize(num(layer.h) / Math.max(1, rootH));
  const children = node.children
    .slice()
    .sort((a, b) => num(a.layer.x) - num(b.layer.x) || num(a.layer.y) - num(b.layer.y) || a.index - b.index)
    .map((child) => structureOf(child, rootX, rootY, rootW, rootH, depth + 1))
    .join("");
  return "(" + kind + "|" + x + "|" + y + "|" + w + "|" + h + "|" + hasText + "|" + children + ")";
}

/* One node's structure, normalised against its own box. */
export function signatureOf(node: SignatureNode): string {
  const layer = node.layer;
  return structureOf(node, num(layer.x), num(layer.y), num(layer.w), num(layer.h), 0);
}

export function signatureHash(structure: string): string {
  return sha1Hex(structure).slice(0, 16);
}

/* Hash for every layer that has children, keyed by layer index. */
export function boardSignatures(layers: SignatureLayer[]): Map<number, string> {
  const out = new Map<number, string>();
  const walk = (node: SignatureNode): void => {
    if (node.children.length) out.set(node.index, signatureHash(signatureOf(node)));
    for (const child of node.children) walk(child);
  };
  for (const root of buildSignatureTrees(layers)) walk(root);
  return out;
}
