/* What the picture a design tool left for a shape actually shows. Lanhu hands
   every shape with a PNG of itself, a plain rectangle included, and names tell
   nothing: an arrow icon can be called "矩形". Only the pixels can say whether
   CSS can draw the shape (a filled or outlined box) or whether it has to stay a
   picture. The decoder is small and synchronous so the same code runs in the
   server and in the browser: 8-bit PNG, not interlaced. */

export type RasterKind = "rect" | "rounded" | "ellipse" | "outline" | "picture" | "empty" | "unknown";

export interface RasterShape {
  kind: RasterKind;
  /* the colour the picture shows: the fill of a filled box, the stroke of an outline */
  colour: { hex: string; alpha: number } | null;
}

export interface Raster {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/* A canonical Huffman table read bit by bit, the way every deflate stream is
   written: shorter codes first. */
class Codes {
  private count = new Uint16Array(16);
  private symbol: Uint16Array;

  constructor(lengths: Uint8Array) {
    this.symbol = new Uint16Array(lengths.length);
    for (let i = 0; i < lengths.length; i += 1) this.count[lengths[i]] += 1;
    this.count[0] = 0;
    const offsets = new Uint16Array(16);
    for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1] + this.count[i - 1];
    for (let symbol = 0; symbol < lengths.length; symbol += 1) {
      if (lengths[symbol]) this.symbol[offsets[lengths[symbol]]++] = symbol;
    }
  }

  decode(take: (count: number) => number): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length += 1) {
      code |= take(1);
      const count = this.count[length];
      if (code - count < first) return this.symbol[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  }
}

let fixed: Codes[] | null = null;

function fixedCodes(): Codes[] {
  if (!fixed) {
    const lengths = new Uint8Array(288);
    for (let i = 0; i < 144; i += 1) lengths[i] = 8;
    for (let i = 144; i < 256; i += 1) lengths[i] = 9;
    for (let i = 256; i < 280; i += 1) lengths[i] = 7;
    for (let i = 280; i < 288; i += 1) lengths[i] = 8;
    fixed = [new Codes(lengths), new Codes(new Uint8Array(30).fill(5))];
  }
  return fixed;
}

function inflate(data: Uint8Array): Uint8Array {
  if (data.length < 6 || (data[0] & 15) !== 8 || (((data[0] << 8) | data[1]) % 31) !== 0) throw new Error("not a zlib stream");
  if (data[1] & 32) throw new Error("zlib dictionaries are not supported");
  let at = 2;
  let buffer = 0;
  let held = 0;
  const take = (count: number): number => {
    while (held < count) {
      if (at >= data.length) throw new Error("truncated stream");
      buffer |= data[at] << held;
      at += 1;
      held += 8;
    }
    const value = buffer & ((1 << count) - 1);
    buffer >>>= count;
    held -= count;
    return value;
  };
  let out = new Uint8Array(Math.max(1024, data.length * 4));
  let size = 0;
  let last = 0;
  do {
    last = take(1);
    const kind = take(2);
    if (kind === 0) {
      /* stored: skip to the byte boundary, then raw bytes with their complement */
      buffer = 0;
      held = 0;
      const length = data[at] | (data[at + 1] << 8);
      const inverse = data[at + 2] | (data[at + 3] << 8);
      at += 4;
      if ((length ^ 0xffff) !== inverse) throw new Error("corrupt stored block");
      if (size + length > out.length) {
        const bigger = new Uint8Array(Math.max(out.length * 2, size + length));
        bigger.set(out.subarray(0, size));
        out = bigger;
      }
      out.set(data.subarray(at, at + length), size);
      size += length;
      at += length;
      continue;
    }
    let literals: Codes;
    let distances: Codes;
    if (kind === 1) {
      [literals, distances] = fixedCodes();
    } else if (kind === 2) {
      const literalCount = take(5) + 257;
      const distanceCount = take(5) + 1;
      const codeCount = take(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < codeCount; i += 1) codeLengths[CODE_ORDER[i]] = take(3);
      const codes = new Codes(codeLengths);
      const lengths = new Uint8Array(literalCount + distanceCount);
      let index = 0;
      while (index < lengths.length) {
        let symbol = codes.decode(take);
        if (symbol < 0) throw new Error("corrupt code lengths");
        if (symbol < 16) {
          lengths[index] = symbol;
          index += 1;
          continue;
        }
        let repeat = 0;
        if (symbol === 16) {
          if (index === 0) throw new Error("corrupt repeat");
          repeat = 3 + take(2);
          symbol = lengths[index - 1];
        } else if (symbol === 17) {
          repeat = 3 + take(3);
          symbol = 0;
        } else {
          repeat = 11 + take(7);
          symbol = 0;
        }
        if (index + repeat > lengths.length) throw new Error("corrupt repeat");
        while (repeat > 0) {
          lengths[index] = symbol;
          index += 1;
          repeat -= 1;
        }
      }
      literals = new Codes(lengths.subarray(0, literalCount));
      distances = new Codes(lengths.subarray(literalCount));
    } else {
      throw new Error("unknown block type");
    }
    for (;;) {
      const symbol = literals.decode(take);
      if (symbol < 0) throw new Error("corrupt symbol");
      if (symbol < 256) {
        if (size === out.length) {
          const bigger = new Uint8Array(out.length * 2);
          bigger.set(out);
          out = bigger;
        }
        out[size] = symbol;
        size += 1;
        continue;
      }
      if (symbol === 256) break;
      const code = symbol - 257;
      if (code >= 29) throw new Error("corrupt length");
      const length = LENGTH_BASE[code] + take(LENGTH_EXTRA[code]);
      const distanceCode = distances.decode(take);
      if (distanceCode < 0 || distanceCode > 29) throw new Error("corrupt distance");
      const distance = DISTANCE_BASE[distanceCode] + take(DISTANCE_EXTRA[distanceCode]);
      if (distance > size || distance > 32768) throw new Error("corrupt match");
      if (size + length > out.length) {
        let capacity = out.length * 2;
        while (capacity < size + length) capacity *= 2;
        const bigger = new Uint8Array(capacity);
        bigger.set(out.subarray(0, size));
        out = bigger;
      }
      /* a match may reach into the bytes it is just writing */
      for (let i = 0; i < length; i += 1) {
        out[size] = out[size - distance];
        size += 1;
      }
    }
  } while (!last);
  return out.subarray(0, size);
}

function base64Bytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, "");
  const native = (globalThis as any).atob;
  if (typeof native === "function") {
    const binary: string = native(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let size = 0;
  let group = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean.charAt(i);
    const value = ch === "=" ? 0 : ch >= "a" ? ch.charCodeAt(0) - 71 : ch >= "A" ? ch.charCodeAt(0) - 65 : ch >= "0" ? ch.charCodeAt(0) + 4 : ch === "+" ? 62 : ch === "/" ? 63 : -1;
    if (value < 0) continue;
    group = (group << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[size] = (group >> bits) & 255;
      size += 1;
    }
  }
  return out.subarray(0, size);
}

function uint32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(src: string): Raster | null {
  if (typeof src !== "string" || src.length > 4000000) return null;
  const comma = src.indexOf(",");
  /* the stated type says nothing: a server may answer "octet-stream"; the signature does */
  if (comma < 0) return null;
  const bytes = base64Bytes(src.slice(comma + 1));
  if (bytes.length < 8 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colour = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const parts: Uint8Array[] = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = uint32(bytes, at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = uint32(body, 0);
      height = uint32(body, 4);
      depth = body[8];
      colour = body[9];
      if (body[12]) return null;
    } else if (type === "PLTE") {
      palette = body;
    } else if (type === "tRNS") {
      transparency = body;
    } else if (type === "IDAT") {
      parts.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  const channels = CHANNELS[colour];
  if (!(width > 0) || !(height > 0) || depth !== 8 || !channels || !parts.length || width * height > 6000000) return null;
  let packed = parts[0];
  if (parts.length > 1) {
    let total = 0;
    for (const part of parts) total += part.length;
    packed = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      packed.set(part, offset);
      offset += part.length;
    }
  }
  const raw = inflate(packed);
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) return null;
  const rgba = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const line = raw.subarray(start + 1, start + 1 + stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? current[i - channels] : 0;
      const up = previous[i];
      const corner = i >= channels ? previous[i - channels] : 0;
      if (filter === 0) current[i] = line[i];
      else if (filter === 1) current[i] = line[i] + left;
      else if (filter === 2) current[i] = line[i] + up;
      else if (filter === 3) current[i] = line[i] + ((left + up) >> 1);
      else if (filter === 4) current[i] = line[i] + paeth(left, up, corner);
      else return null;
    }
    const target = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const i = x * channels;
      const o = target + x * 4;
      if (channels === 1 && palette) {
        const entry = current[i] * 3;
        rgba[o] = palette[entry];
        rgba[o + 1] = palette[entry + 1];
        rgba[o + 2] = palette[entry + 2];
        rgba[o + 3] = transparency && current[i] < transparency.length ? transparency[current[i]] : 255;
      } else if (channels === 1) {
        rgba[o] = current[i];
        rgba[o + 1] = current[i];
        rgba[o + 2] = current[i];
        rgba[o + 3] = 255;
      } else if (channels === 3) {
        rgba[o] = current[i];
        rgba[o + 1] = current[i + 1];
        rgba[o + 2] = current[i + 2];
        rgba[o + 3] = 255;
      } else if (channels === 2) {
        rgba[o] = current[i];
        rgba[o + 1] = current[i];
        rgba[o + 2] = current[i];
        rgba[o + 3] = current[i + 1];
      } else {
        rgba[o] = current[i];
        rgba[o + 1] = current[i + 1];
        rgba[o + 2] = current[i + 2];
        rgba[o + 3] = current[i + 3];
      }
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return { width, height, rgba };
}

/* True when the set pixels of every line form one run that only grows towards
   the middle line and never shrinks there: a box, a rounded box, an ellipse. */
function oneBlock(firsts: Int32Array, lasts: Int32Array, extent: number): boolean {
  const lines = firsts.length;
  const middle = lines >> 1;
  const slack = Math.max(4, extent * 0.05);
  if (firsts[0] < 0 || firsts[lines - 1] < 0) return false;
  if (firsts[middle] > 1 || lasts[middle] < extent - 2) return false;
  for (let i = 1; i <= middle; i += 1) {
    if (firsts[i] > firsts[i - 1] + slack || lasts[i] < lasts[i - 1] - slack) return false;
  }
  for (let i = middle + 1; i < lines; i += 1) {
    if (firsts[i] < firsts[i - 1] - slack || lasts[i] > lasts[i - 1] + slack) return false;
  }
  return true;
}

/* True when the middle band of the picture shows nothing: a box with a stroke
   around it and nothing inside. The stroke and the rounded corners never reach
   that band. */
function hollow(raster: Raster, threshold: number): boolean {
  const { width, height, rgba } = raster;
  /* the middle third of the short side is clear of any stroke and corner */
  const clear = Math.floor(Math.min(width, height) / 3);
  if (clear < 1 || width - clear * 2 < 1 || height - clear * 2 < 1) return false;
  const row = height >> 1;
  const column = width >> 1;
  for (let x = clear; x < width - clear; x += 1) {
    if (rgba[(row * width + x) * 4 + 3] >= threshold) return false;
  }
  for (let y = clear; y < height - clear; y += 1) {
    if (rgba[(y * width + column) * 4 + 3] >= threshold) return false;
  }
  return true;
}

/* the radius a box has at each of its corners, in the order CSS writes them */
function cornersOf(radius: unknown): number[] {
  if (typeof radius === "number") return [radius, radius, radius, radius];
  const values = (String(radius == null ? "" : radius).match(/\d*\.?\d+/g) || []).slice(0, 4).map(Number);
  if (values.length === 1) return [values[0], values[0], values[0], values[0]];
  if (values.length === 2) return [values[0], values[1], values[0], values[1]];
  if (values.length === 3) return [values[0], values[1], values[2], values[1]];
  return values.length === 4 ? values : [0, 0, 0, 0];
}

/* how much a corner of the picture holds, the corners numbered as CSS does */
function cornerInk(raster: Raster, corner: number, size: number, threshold: number): number {
  const { width, height, rgba } = raster;
  let count = 0;
  for (let y = 0; y < Math.min(size, height); y += 1) {
    for (let x = 0; x < Math.min(size, width); x += 1) {
      const px = corner === 0 || corner === 3 ? x : width - 1 - x;
      const py = corner === 0 || corner === 1 ? y : height - 1 - y;
      if (rgba[(py * width + px) * 4 + 3] >= threshold) count += 1;
    }
  }
  return count;
}

/* whether the stroke runs along all four sides, seen a quarter, half and three
   quarters of the way along each of them */
function sidesClosed(raster: Raster, depth: number, threshold: number): boolean {
  const { width, height, rgba } = raster;
  const run = (horizontal: boolean, near: boolean): boolean => {
    const span = horizontal ? width : height;
    const band = horizontal ? height : width;
    return [0.25, 0.5, 0.75].every((share) => {
      const at = Math.min(span - 1, Math.floor(span * share));
      for (let d = 0; d < depth && d < band; d += 1) {
        const across = near ? d : band - 1 - d;
        const x = horizontal ? at : across;
        const y = horizontal ? across : at;
        if (rgba[(y * width + x) * 4 + 3] >= threshold) return true;
      }
      return false;
    });
  };
  return run(true, true) && run(true, false) && run(false, true) && run(false, false);
}

/* Colours seen so far, bucketed coarsely: sub-pixel rendering makes one colour
   arrive as a few neighbouring ones. */
class Tally {
  private counts = new Map<number, number[]>();
  total = 0;

  add(red: number, green: number, blue: number): void {
    const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
    const bucket = this.counts.get(key);
    if (bucket) {
      bucket[0] += 1;
      bucket[1] += red;
      bucket[2] += green;
      bucket[3] += blue;
    } else {
      this.counts.set(key, [1, red, green, blue]);
    }
    this.total += 1;
  }

  /* the colour most pixels have, with the share of pixels having it or a close one */
  centre(): { red: number; green: number; blue: number; share: number } {
    let best = 0;
    let top = 0;
    this.counts.forEach((bucket, key) => {
      if (bucket[0] > best) {
        best = bucket[0];
        top = key;
      }
    });
    let count = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dg = -1; dg <= 1; dg += 1) {
        for (let db = -1; db <= 1; db += 1) {
          const key = ((((top >> 10) + dr) & 31) << 10) | (((((top >> 5) & 31) + dg) & 31) << 5) | (((top & 31) + db) & 31);
          const bucket = this.counts.get(key);
          if (!bucket) continue;
          count += bucket[0];
          red += bucket[1];
          green += bucket[2];
          blue += bucket[3];
        }
      }
    }
    return { red: Math.round(red / count), green: Math.round(green / count), blue: Math.round(blue / count), share: count / this.total };
  }
}

/* Alphas in bands of sixteen; the fullest band and the one beside it should
   hold nearly all pixels of a box in one colour. */
class Alphas {
  private bands = new Uint32Array(17);
  private exact = new Uint32Array(256);
  total = 0;

  add(alpha: number): void {
    this.bands[alpha >> 4] += 1;
    this.exact[alpha] += 1;
    this.total += 1;
  }

  /* the alpha most pixels have, exactly */
  peak(): number {
    let best = 0;
    for (let i = 1; i < this.exact.length; i += 1) if (this.exact[i] > this.exact[best]) best = i;
    return best;
  }

  band(): number {
    let best = 0;
    for (let i = 1; i < this.bands.length; i += 1) if (this.bands[i] > this.bands[best]) best = i;
    return best;
  }

  share(): number {
    const band = this.band();
    let count = this.bands[band];
    if (band > 0) count += this.bands[band - 1];
    if (band < this.bands.length - 1) count += this.bands[band + 1];
    return this.total ? count / this.total : 0;
  }
}

function colourOf(red: number, green: number, blue: number, alpha: number): { hex: string; alpha: number } {
  let hex = "#";
  for (const part of [red, green, blue]) hex += Math.max(0, Math.min(255, part)).toString(16).padStart(2, "0");
  return { hex: hex.toUpperCase(), alpha: Math.round(alpha * 100) / 100 };
}

const PICTURE: RasterShape = { kind: "picture", colour: null };

function classify(raster: Raster, layer: any): RasterShape {
  const { width, height, rgba } = raster;
  const total = width * height;
  const border = layer && layer.border ? layer.border : null;
  const stroke = border ? Number(border.width) || 0 : 0;
  const outlined = Boolean(border && stroke > 0 && (!border.style || border.style === "solid"));
  const shortest = Math.min(width, height);
  /* the rim a stroke and its antialiasing take; the rest is the inside */
  const inset = Math.min(Math.floor(shortest / 2), Math.max(1, Math.ceil(stroke) + 1));

  /* what the picture shows at all, and how solid that colour is */
  const seen = new Alphas();
  for (let i = 0; i < total; i += 1) {
    const alpha = rgba[i * 4 + 3];
    if (alpha) seen.add(alpha);
  }
  if (!seen.total || seen.total / total < 0.01) return { kind: "empty", colour: null };
  /* a box in a uniform translucent colour counts its pixels from half that alpha */
  const full = seen.peak();
  const threshold = Math.max(1, full >> 1);

  const rowFirst = new Int32Array(height).fill(-1);
  const rowLast = new Int32Array(height).fill(-1);
  const columnFirst = new Int32Array(width).fill(-1);
  const columnLast = new Int32Array(width).fill(-1);
  const colours = new Tally();
  const innerColours = new Tally();
  const edgeColours = new Tally();
  const solidAlphas = new Alphas();
  let solid = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const alpha = rgba[at + 3];
      if (alpha < threshold) continue;
      solid += 1;
      if (rowFirst[y] < 0) rowFirst[y] = x;
      rowLast[y] = x;
      if (columnFirst[x] < 0) columnFirst[x] = y;
      columnLast[x] = y;
      solidAlphas.add(alpha);
      /* antialiased edges carry some of the colour behind them: only nearly
         full pixels say which colour the shape has */
      if (alpha < full - 24) continue;
      colours.add(rgba[at], rgba[at + 1], rgba[at + 2]);
      if (x >= inset && x < width - inset && y >= inset && y < height - inset) {
        innerColours.add(rgba[at], rgba[at + 1], rgba[at + 2]);
      } else {
        edgeColours.add(rgba[at], rgba[at + 1], rgba[at + 2]);
      }
    }
  }
  if (!solid) return PICTURE;
  /* anything that is not one block growing towards its middle is artwork */
  if (!oneBlock(rowFirst, rowLast, width) || !oneBlock(columnFirst, columnLast, height)) return PICTURE;

  /* a box with nothing inside is its outline */
  if (hollow(raster, threshold)) {
    if (!outlined) return PICTURE;
    /* a stroke shows every corner that is square and runs along all four sides:
       an icon drawn as a line leaves one of them empty and is artwork */
    const depth = Math.ceil(stroke) + 2;
    const corners = cornersOf(layer && layer.radius);
    for (let corner = 0; corner < 4; corner += 1) {
      if (corners[corner] > 1) continue;
      if (cornerInk(raster, corner, depth, threshold) < 2) return PICTURE;
    }
    if (!sidesClosed(raster, depth, threshold)) return PICTURE;
    const ring = edgeColours.centre();
    return ring.share >= 0.7 ? { kind: "outline", colour: colourOf(ring.red, ring.green, ring.blue, 1) } : PICTURE;
  }

  /* the share of the box that a box of the layer's radius fills */
  const cover = solid / total;
  const radius = Math.max(0, Math.min(Number((layer && layer.radius) || 0), shortest / 2));
  const tolerance = Math.max(0.035, 24 / total);
  const expected = 1 - ((4 - Math.PI) * radius * radius) / total;
  let kind: RasterKind = "rounded";
  if (Math.abs(cover - expected) > tolerance) {
    /* an oval is a box whose radius is half of it in every direction */
    if (Math.abs(cover - Math.PI / 4) <= tolerance && radius >= shortest / 2 - 0.5 && width !== height) kind = "ellipse";
    else return PICTURE;
  }

  if (!outlined) {
    /* one colour everywhere, antialiasing aside */
    const whole = colours.centre();
    if (whole.share < 0.9 || solidAlphas.share() < 0.75) return PICTURE;
    return { kind, colour: colourOf(whole.red, whole.green, whole.blue, full / 255) };
  }
  /* a box with a stroke: one colour inside, one on the rim */
  const inside = innerColours.centre();
  if (innerColours.total && inside.share < 0.9) return PICTURE;
  if (edgeColours.centre().share < 0.6) return PICTURE;
  if (!innerColours.total) return { kind, colour: null };
  return { kind, colour: colourOf(inside.red, inside.green, inside.blue, solidAlphas.peak() / 255) };
}

const cache = new Map<string, RasterShape>();
/* the remote addresses whose picture has been read, whatever it turned out to be */
const read = new Set<string>();
const LINE: RasterShape = { kind: "rect", colour: null };
const UNKNOWN: RasterShape = { kind: "unknown", colour: null };

/* What the picture of a shape shows, with the colour it shows. A line has no
   room for a shape of its own; a picture that cannot be read is "unknown" and
   callers fall back to showing it. */
export function classifyRaster(layer: any): RasterShape {
  if (!layer || typeof layer.src !== "string" || !layer.src) return UNKNOWN;
  if (Math.min(Number(layer.w) || 0, Number(layer.h) || 0) <= 1.5) return LINE;
  const known = cache.get(layer.src);
  if (known) return known;
  let shape: RasterShape = UNKNOWN;
  try {
    const raster = decodePng(layer.src);
    if (raster) shape = classify(raster, layer);
  } catch (error) {
    shape = UNKNOWN;
  }
  if (cache.size > 6000) {
    cache.clear();
    read.clear();
  }
  cache.set(layer.src, shape);
  return shape;
}

/* Design tools often leave the picture of a shape at a remote address, which
   cannot be read here and now. The page fetches such a picture, has it
   classified from its data address and remembers the answer under the address;
   from then on the synchronous call above knows it. */
export function rasterOf(dataUrl: string, layer: any): RasterShape {
  if (typeof dataUrl !== "string" || dataUrl.indexOf("data:") !== 0) return UNKNOWN;
  try {
    const raster = decodePng(dataUrl);
    return raster ? classify(raster, layer) : UNKNOWN;
  } catch (error) {
    return UNKNOWN;
  }
}

export function primeRaster(src: string, shape: RasterShape): void {
  if (typeof src !== "string" || !src || !shape) return;
  if (shape.kind !== "unknown") cache.set(src, shape);
  read.add(src);
}

/* whether the picture at this address has been read; an address that was only
   seen, and could not be read on the spot, is not known */
export function knownRaster(src: string): boolean {
  return typeof src === "string" && read.has(src);
}
