/* Small colour helpers shared by design QA and visual verification.
   Parses the colour shapes that already live in design JSON (hex strings, {hex, alpha} objects and rgb/rgba
   strings) and computes WCAG relative luminance and contrast without guessing. */

export interface ParsedColor {
  r: number;
  g: number;
  b: number;
  a: number;
  /* Uppercase #RRGGBB, the canonical form used by design token keys. */
  hex: string;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function hex2(value: number): string {
  return ("0" + Math.round(value).toString(16)).slice(-2).toUpperCase();
}

function fromBytes(r: number, g: number, b: number, a: number): ParsedColor {
  const red = clamp(Math.round(r), 0, 255);
  const green = clamp(Math.round(g), 0, 255);
  const blue = clamp(Math.round(b), 0, 255);
  return { r: red, g: green, b: blue, a: clamp(a, 0, 1), hex: "#" + hex2(red) + hex2(green) + hex2(blue) };
}

export function parseColorString(raw: string): ParsedColor | null {
  const value = String(raw == null ? "" : raw).trim();
  if (!value) return null;
  if (value.toLowerCase() === "transparent") return fromBytes(0, 0, 0, 0);
  if (value.toLowerCase() === "white") return fromBytes(255, 255, 255, 1);
  if (value.toLowerCase() === "black") return fromBytes(0, 0, 0, 1);
  const rgb = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(value);
  if (rgb) {
    let alpha = 1;
    if (rgb[4] != null) {
      const text = rgb[4];
      const parsed = text.endsWith("%") ? Number(text.slice(0, -1)) / 100 : Number(text);
      if (!Number.isFinite(parsed)) return null;
      alpha = parsed;
    }
    const r = Number(rgb[1]);
    const g = Number(rgb[2]);
    const b = Number(rgb[3]);
    if (![r, g, b].every(Number.isFinite)) return null;
    return fromBytes(r, g, b, alpha);
  }
  const match = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((part) => part + part).join("");
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return fromBytes(r, g, b, a);
}

export function parseColor(value: unknown): ParsedColor | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return parseColorString(value);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const raw = record.hex ?? record.color ?? record.value;
    const parsed = raw != null ? parseColorString(String(raw)) : null;
    if (!parsed) return null;
    if (record.alpha !== undefined && record.alpha !== null && record.alpha !== "") {
      const alpha = Number(record.alpha);
      if (Number.isFinite(alpha)) parsed.a = clamp(alpha, 0, 1);
    }
    return parsed;
  }
  return null;
}

export function colorRef(value: ParsedColor | null): { hex: string; alpha: number } | null {
  return value ? { hex: value.hex, alpha: Math.round(value.a * 100) / 100 } : null;
}

/* Source-over compositing: `top` over an opaque or translucent `bottom`. */
export function compositeColor(top: ParsedColor, bottom: ParsedColor): ParsedColor {
  const outA = top.a + bottom.a * (1 - top.a);
  if (outA <= 0) return fromBytes(0, 0, 0, 0);
  const r = (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / outA;
  const g = (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / outA;
  const b = (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / outA;
  return fromBytes(r, g, b, outA);
}

export function withAlpha(color: ParsedColor, alpha: number): ParsedColor {
  return { ...color, a: clamp(alpha, 0, 1) };
}

function channel(value: number): number {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color: ParsedColor): number {
  return channel(color.r) * 0.2126 + channel(color.g) * 0.7152 + channel(color.b) * 0.0722;
}

/* WCAG 2.1 contrast ratio, rounded to two decimals. */
export function contrastRatio(a: ParsedColor, b: ParsedColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
}
