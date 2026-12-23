/* Rebuilds a layer's inline SVG from an allow-list. The markup is written by the
   importers, which join path data of an imported file into attribute values
   without escaping it, and it is put into the page as HTML — so a file whose
   path data closes its own quote runs script in the browser of everyone who
   opens the project. Everything is rebuilt here: only the elements and
   attributes a drawing needs, values escaped again on the way out, no scripts,
   no event handlers, no style sheets, and no address other than a reference
   inside the same drawing or a raster picture carried as data.

   With a prefix, ids and the references to them are rewritten under it, so a
   drawing can't put an element into the page that answers to an id of the
   app's own, and two drawings never share a gradient by accident.

   The server does this when a design is saved and when it writes code; the
   page does it again when it draws, which also covers what was stored before. */

const ELEMENTS = new Set((
  "svg g defs symbol use path rect circle ellipse line polyline polygon " +
  "linearGradient radialGradient stop pattern mask clipPath marker " +
  "filter feBlend feColorMatrix feComponentTransfer feComposite feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR " +
  "feGaussianBlur feMerge feMergeNode feOffset image title desc text tspan textPath"
).split(" "));

/* Elements whose whole content is dropped. */
const OPAQUE = new Set("script style noscript foreignObject metadata annotation handler iframe object embed audio video canvas".split(" "));

/* The elements whose text is kept. Elsewhere text is dropped: the whitespace
   between tags, and markup a lenient source left as text. */
const TEXTUAL = new Set(["title", "desc", "text", "tspan", "textPath"]);

/* SVG spells these in camel case; a name read in the input may be all lower
   case, as an HTML parser lowercases every tag and attribute it reads. */
const CAMEL: Record<string, string> = {
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  clippath: "clipPath",
  feblend: "feBlend",
  fecolormatrix: "feColorMatrix",
  fecomponenttransfer: "feComponentTransfer",
  fecomposite: "feComposite",
  fedropshadow: "feDropShadow",
  feflood: "feFlood",
  fefunca: "feFuncA",
  fefuncb: "feFuncB",
  fefuncg: "feFuncG",
  fefuncr: "feFuncR",
  fegaussianblur: "feGaussianBlur",
  femerge: "feMerge",
  femergenode: "feMergeNode",
  feoffset: "feOffset",
  foreignobject: "foreignObject",
  textpath: "textPath",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  gradientunits: "gradientUnits",
  gradienttransform: "gradientTransform",
  clippathunits: "clipPathUnits",
  maskunits: "maskUnits",
  maskcontentunits: "maskContentUnits",
  patternunits: "patternUnits",
  patterncontentunits: "patternContentUnits",
  primitiveunits: "primitiveUnits",
  markerwidth: "markerWidth",
  markerheight: "markerHeight",
  markerunits: "markerUnits",
  textlength: "textLength",
  lengthadjust: "lengthAdjust",
  stddeviation: "stdDeviation",
  surfacescale: "surfaceScale",
  specularconstant: "specularConstant",
  specularexponent: "specularExponent",
  diffuseconstant: "diffuseConstant",
  xchannelselector: "xChannelSelector",
  ychannelselector: "yChannelSelector",
  preservealpha: "preserveAlpha",
  edgemode: "edgeMode",
  kernelmatrix: "kernelMatrix",
  kernelunitlength: "kernelUnitLength",
  targetx: "targetX",
  targety: "targetY",
  basefrequency: "baseFrequency",
  numoctaves: "numOctaves",
  stitchtiles: "stitchTiles",
  startoffset: "startOffset"
};

const ATTRIBUTES = new Set((
  /* geometry and structure */
  "id x y x1 y1 x2 y2 cx cy r rx ry fx fy fr d points width height transform viewBox preserveAspectRatio overflow " +
  "xmlns xmlns:xlink " +
  /* paint */
  "fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-miterlimit " +
  "stroke-dasharray stroke-dashoffset opacity display visibility color mix-blend-mode isolation clip-path clip-rule " +
  "mask filter paint-order vector-effect style " +
  /* gradients, patterns, masks, clips, markers */
  "offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits " +
  "patternTransform maskUnits maskContentUnits clipPathUnits markerWidth markerHeight markerUnits orient refX refY " +
  /* references */
  "href xlink:href " +
  /* text */
  "font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline letter-spacing " +
  "word-spacing text-decoration textLength lengthAdjust dx dy rotate writing-mode direction startOffset method spacing " +
  /* filters */
  "in in2 result type values tableValues slope intercept amplitude exponent offset k1 k2 k3 k4 operator mode radius " +
  "stdDeviation surfaceScale specularConstant specularExponent diffuseConstant lighting-color xChannelSelector " +
  "yChannelSelector preserveAlpha edgeMode kernelMatrix order divisor bias targetX targetY baseFrequency numOctaves stitchTiles"
).split(" "));

const NAMESPACES: Record<string, string> = {
  xmlns: "http://www.w3.org/2000/svg",
  "xmlns:xlink": "http://www.w3.org/1999/xlink"
};

const ID = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const PREFIX = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const RASTER = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;
const SCHEME = /\b(?:javascript|vbscript|livescript|mocha|data|https?|s?ftp|file|blob|filesystem|about|chrome|resource|jar|mailto|wss?|view-source)\s*:/i;
const URL_FUNCTION = /url\(\s*(['"]?)\s*([^)\s'"]*)\s*\1\s*\)/gi;
const LOCAL_URL = /url\(#[^)\s]*\)/gi;
/* What a style attribute may not carry: anything that names an address, an
   escape that could hide one, or an at-rule. The rest of CSS cannot run. */
const UNSAFE_STYLE = /url\s*\(|image-set\s*\(|element\s*\(|attr\s*\(|paint\s*\(|cross-fade\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|binding\s*:|@|\\|<|>/i;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

function decodeEntities(text: string): string {
  /* Only well-formed references are decoded. One that isn't stays as it is and
     is escaped on the way out, so it is read once and never twice. */
  return text.replace(/&(#[0-9]+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (whole, body: string) => {
    if (body.charAt(0) !== "#") return NAMED[body.toLowerCase()] || whole;
    const code = body.charAt(1).toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    const allowed = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) &&
      !(code < 0x20 && code !== 0x9 && code !== 0xa && code !== 0xd);
    return allowed ? String.fromCodePoint(code) : "";
  });
}

function escapeValue(value: string): string {
  return value.replace(/[&"<>]/g, (ch) => ({ "&": "&amp;", "\"": "&quot;", "<": "&lt;", ">": "&gt;" } as Record<string, string>)[ch]);
}

function escapeText(value: string): string {
  return value.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" } as Record<string, string>)[ch]);
}

function safeStyle(value: string): string | null {
  const flat = value.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
  return flat && !UNSAFE_STYLE.test(flat) ? flat : null;
}

/* The value an attribute is written out with, or null to leave it out. */
function attributeValue(tag: string, name: string, raw: string, prefix: string): string | null {
  const value = decodeEntities(raw).replace(CONTROL, "");
  if (NAMESPACES[name]) return value === NAMESPACES[name] ? value : null;
  if (name === "style") return safeStyle(value);
  if (name === "id") return ID.test(value) ? prefix + value : null;
  if (name === "href" || name === "xlink:href") {
    if (tag === "image" && RASTER.test(value)) return value.replace(/\s+/g, "");
    return value.charAt(0) === "#" && ID.test(value.slice(1)) ? "#" + prefix + value.slice(1) : null;
  }
  /* url(#id) — a paint, a mask or a filter of this drawing — takes the prefix.
     Any other url(), and any scheme, drops the whole attribute. */
  const addressed = value.replace(URL_FUNCTION, (whole: string, _quote: string, target: string) =>
    target.charAt(0) === "#" && ID.test(target.slice(1)) ? "url(#" + prefix + target.slice(1) + ")" : whole);
  if (/url/i.test(addressed.replace(LOCAL_URL, ""))) return null;
  if (SCHEME.test(addressed)) return null;
  return addressed;
}

interface Open {
  name: string;
  written: boolean;
  opaque: boolean;
}

export function sanitizeSvg(markup: unknown, prefix = ""): string {
  const source = String(markup == null ? "" : markup);
  if (!source) return "";
  if (prefix && !PREFIX.test(prefix)) throw new Error("SVG id 前缀只能是字母、数字、下划线、点和横线");

  const out: string[] = [];
  /* elements open in the output; the last one is where text goes */
  const written: string[] = [];
  /* elements open in the input, written or not, so a close tag closes what was
     left open after it too */
  const opened: Open[] = [];
  /* the element whose whole content is dropped, while one is open */
  let opaque = "";

  const text = (raw: string) => {
    if (opaque || !raw) return;
    const host = written[written.length - 1];
    if (!host || !TEXTUAL.has(host)) return;
    out.push(escapeText(decodeEntities(raw)));
  };

  const closeOne = (item: Open) => {
    if (item.opaque) opaque = "";
    if (item.written) {
      written.pop();
      out.push("</" + item.name + ">");
    }
  };

  const start = (rawName: string, attrs: Array<[string, string]>, selfClosing: boolean) => {
    const lower = rawName.toLowerCase();
    const name = CAMEL[lower] || lower;
    if (OPAQUE.has(name)) {
      opaque = name;
      opened.push({ name, written: false, opaque: true });
      return;
    }
    if (!ELEMENTS.has(name)) {
      opened.push({ name, written: false, opaque: false });
      return;
    }
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const [rawAttr, rawValue] of attrs) {
      const attrLower = rawAttr.toLowerCase();
      const attrName = CAMEL[attrLower] || attrLower;
      /* as an HTML parser does with a repeated attribute: the first one counts */
      if (seen.has(attrName)) continue;
      seen.add(attrName);
      if (!ATTRIBUTES.has(attrName)) continue;
      const value = attributeValue(name, attrName, rawValue, prefix);
      if (value !== null) kept.push(attrName + '="' + escapeValue(value) + '"');
    }
    out.push("<" + name + (kept.length ? " " + kept.join(" ") : "") + ">");
    if (selfClosing) out.push("</" + name + ">");
    else {
      written.push(name);
      opened.push({ name, written: true, opaque: false });
    }
  };

  const end = (rawName: string) => {
    const lower = rawName.toLowerCase();
    const name = CAMEL[lower] || lower;
    let at = -1;
    for (let i = opened.length - 1; i >= 0; i -= 1) {
      if (opened[i].name === name) {
        at = i;
        break;
      }
    }
    /* a close tag with nothing of its own to close is ignored */
    if (at < 0) return;
    for (let i = opened.length - 1; i >= at; i -= 1) closeOne(opened.pop() as Open);
  };

  const startAt = /<[A-Za-z][\w:.-]*/y;
  const closeTagAt = /<\/\s*[A-Za-z][\w:.-]*\s*>/y;
  const attrNameAt = /[^\s"'>\/=]+/y;
  const unquotedAt = /[^\s>]*/y;
  const space = /\s/;

  let i = 0;
  while (i < source.length) {
    if (opaque) {
      /* raw text to the matching end tag, as a browser reads script and style;
         the end tag itself is read like any other below */
      const until = new RegExp("</\\s*" + opaque + "(?=[\\s/>])", "gi");
      until.lastIndex = i;
      const found = until.exec(source);
      if (!found) break;
      i = found.index;
      opaque = "";
    }
    const lt = source.indexOf("<", i);
    if (lt < 0) {
      text(source.slice(i));
      break;
    }
    if (lt > i) text(source.slice(i, lt));
    i = lt;
    const next = source.charAt(i + 1);
    if (source.startsWith("<!--", i)) {
      const stop = source.indexOf("-->", i + 4);
      i = stop < 0 ? source.length : stop + 3;
    } else if (/^<!\[CDATA\[/i.test(source.slice(i, i + 9))) {
      const stop = source.indexOf("]]>", i + 9);
      text(source.slice(i + 9, stop < 0 ? source.length : stop));
      i = stop < 0 ? source.length : stop + 3;
    } else if (next === "!" || next === "?") {
      const stop = source.indexOf(">", i);
      i = stop < 0 ? source.length : stop + 1;
    } else if (next === "/") {
      closeTagAt.lastIndex = i;
      const match = closeTagAt.exec(source);
      if (!match) {
        /* "</" before anything else: a browser reads it as a bogus comment */
        const stop = source.indexOf(">", i);
        i = stop < 0 ? source.length : stop + 1;
        continue;
      }
      end(match[0].replace(/^<\/\s*/, "").replace(/\s*>$/, ""));
      i += match[0].length;
    } else if (/[A-Za-z]/.test(next)) {
      startAt.lastIndex = i;
      const match = startAt.exec(source) as RegExpExecArray;
      const name = match[0].slice(1);
      /* attributes to the closing bracket, quoted as an HTML parser quotes them */
      let p = i + match[0].length;
      const attrs: Array<[string, string]> = [];
      let selfClosing = false;
      let closed = false;
      while (p < source.length) {
        const ch = source.charAt(p);
        if (ch === ">") {
          p += 1;
          closed = true;
          break;
        }
        if (space.test(ch)) {
          p += 1;
          continue;
        }
        if (ch === "/") {
          if (source.charAt(p + 1) === ">") {
            selfClosing = true;
            p += 2;
            closed = true;
            break;
          }
          p += 1;
          continue;
        }
        attrNameAt.lastIndex = p;
        const attrName = attrNameAt.exec(source);
        if (!attrName) {
          p += 1;
          continue;
        }
        p = attrNameAt.lastIndex;
        let value = "";
        let q = p;
        while (q < source.length && space.test(source.charAt(q))) q += 1;
        if (source.charAt(q) === "=") {
          q += 1;
          while (q < source.length && space.test(source.charAt(q))) q += 1;
          const quote = source.charAt(q);
          if (quote === "\"" || quote === "'") {
            const stopQuote = source.indexOf(quote, q + 1);
            if (stopQuote < 0) {
              /* never closed: the tag runs to the end and none of it is kept */
              p = source.length;
              break;
            }
            value = source.slice(q + 1, stopQuote);
            p = stopQuote + 1;
          } else {
            unquotedAt.lastIndex = q;
            const unquoted = unquotedAt.exec(source) as RegExpExecArray;
            value = unquoted[0];
            p = unquotedAt.lastIndex;
          }
        }
        attrs.push([attrName[0], value]);
      }
      if (!closed) break;
      i = p;
      start(name, attrs, selfClosing);
    } else {
      /* a "<" before anything else is a "<" */
      text("<");
      i += 1;
    }
  }
  while (opened.length) closeOne(opened.pop() as Open);
  return out.join("");
}

/* Rebuilds every vector of a design where it is stored. Only layers carry
   markup; anything else in the body is left as it is. */
export function sanitizeDesignVectors(body: unknown): unknown {
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const record = node as { svg?: unknown };
    if (typeof record.svg === "string" && record.svg) record.svg = sanitizeSvg(record.svg);
    for (const key of Object.keys(node)) {
      const value = (node as Record<string, unknown>)[key];
      if (value && typeof value === "object") walk(value);
    }
  };
  walk(body);
  return body;
}
