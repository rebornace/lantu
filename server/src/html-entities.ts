/* Lanhu's API returns names with HTML entities in them ("移动&#x2F;web 活动",
   "制品&amp;心愿单", "搜索&#x2F;粮坑-活动"); its own web client decodes them before it
   shows anything. One pass only, so a name that still contains an entity after
   decoding really owns that text and is left alone. */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0",
  hellip: "…", mdash: "—", ndash: "–", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", copy: "©", reg: "®", trade: "™",
  times: "×", divide: "÷", middot: "·", bull: "•", deg: "°", plusmn: "±", para: "¶", sect: "§",
  euro: "€", pound: "£", yen: "¥", cent: "¢", sup2: "²", sup3: "³", frac12: "½", micro: "µ"
};

const ENTITY = /&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z][a-z0-9]+));/gi;
/* the global pattern is stateful with .test(), so detection gets its own */
const ENTITY_TEST = /&(?:#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]+);/i;

function codePoint(hex: string | undefined, decimal: string | undefined): number {
  const raw = hex || decimal || "";
  if (!raw) return NaN;
  const value = parseInt(raw, hex ? 16 : 10);
  /* lone surrogates and out-of-range codes cannot be written as text */
  if (!Number.isFinite(value) || value <= 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return NaN;
  return value;
}

export function hasEntities(value: unknown): boolean {
  return ENTITY_TEST.test(value == null ? "" : String(value));
}

export function decodeEntities(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (!hasEntities(text)) return text;
  return text.replace(ENTITY, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (hex || decimal) {
      const point = codePoint(hex, decimal);
      return Number.isNaN(point) ? whole : String.fromCodePoint(point);
    }
    const named = NAMED[String(name || "")];
    return named === undefined ? whole : named;
  });
}
