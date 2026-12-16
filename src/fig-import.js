/* Figma .fig import, bundled into dist/vendor/fig-import.js.
   openfig-core decodes the archive and kiwi tree in the browser; this adapter
   rebuilds frames, text, image fills and vector geometry as annotation layers. */
import {
  parseFig, parseFigBinary, nodeId,
  getBlobBytes, parseVectorNetworkBlob, geometryBlobToSVGPath
} from "openfig-core";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function rgbHex(color) {
  if (!color) return null;
  var r = clamp(Math.round(color.r * 255), 0, 255);
  var g = clamp(Math.round(color.g * 255), 0, 255);
  var b = clamp(Math.round(color.b * 255), 0, 255);
  return "#" + [r, g, b].map(function (part) {
    var h = part.toString(16);
    return h.length === 1 ? "0" + h : h;
  }).join("").toUpperCase();
}

function figmaColor(color) {
  if (!color) return null;
  return { hex: rgbHex(color), alpha: color.a == null ? 1 : color.a };
}

function firstVisiblePaints(paints) {
  if (!paints || !paints.length) return [];
  return paints.filter(function (paint) {
    return paint && paint.visible !== false && (paint.opacity == null || paint.opacity > 0);
  });
}

function solidFill(paints) {
  var list = firstVisiblePaints(paints);
  for (var i = 0; i < list.length; i += 1) {
    if (list[i].type === "SOLID" && list[i].color) {
      var color = figmaColor(list[i].color);
      if (color) {
        color.alpha = color.alpha * (list[i].opacity == null ? 1 : list[i].opacity);
        return color;
      }
    }
  }
  return null;
}

function gradientFill(paints, width, height) {
  var list = firstVisiblePaints(paints);
  for (var i = 0; i < list.length; i += 1) {
    var paint = list[i];
    if (!paint.type || paint.type.indexOf("GRADIENT") !== 0 || !paint.stops || !paint.stops.length) continue;
    var stops = paint.stops.filter(function (stop) { return stop && stop.color; }).map(function (stop) {
      var color = figmaColor(stop.color);
      return color.hex + " " + Math.round(clamp(stop.position, 0, 1) * 1000) / 10 + "%";
    });
    if (!stops.length) continue;
    var angle = 135;
    var t = paint.transform || paint.gradientTransform;
    if (t) {
      angle = Math.round(Math.atan2(t.m10 || 0, t.m00 || 1) * (180 / Math.PI));
      if (angle < 0) angle += 180;
    }
    if (paint.type === "GRADIENT_RADIAL" || paint.type === "GRADIENT_ANGULAR" || paint.type === "GRADIENT_DIAMOND") {
      return "radial-gradient(circle at 50% 50%, " + stops.join(", ") + ")";
    }
    return "linear-gradient(" + (angle + 90) + "deg, " + stops.join(", ") + ")";
  }
  return "";
}

/* SVG gradients for vector artwork. Figma stores the gradient handles as a
   matrix in 0..1 object space, which maps directly onto SVG's objectBoundingBox
   units. Without this a gradient-only icon has no solid fallback and vanishes. */
var svgPaintSeq = 0;

function figmaRgba(color) {
  if (!color) return { hex: "#000000", alpha: 1 };
  return figmaColor(color);
}

function svgGradientDef(paint, id) {
  var stops = (paint.stops || []).filter(function (stop) { return stop && stop.color; });
  if (!stops.length) return "";
  var body = stops.map(function (stop) {
    var color = figmaRgba(stop.color);
    return '<stop offset="' + Math.round(clamp(stop.position, 0, 1) * 10000) / 10000 +
      '" stop-color="' + color.hex + '" stop-opacity="' + (color.alpha == null ? 1 : color.alpha) + '"/>';
  }).join("");
  var t = paint.transform || paint.gradientTransform || { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  var x1 = Number(t.m02) || 0;
  var y1 = Number(t.m12) || 0;
  var dx = Number(t.m00);
  var dy = Number(t.m10);
  if (!isFinite(dx) || !isFinite(dy) || (!dx && !dy)) { dx = 1; dy = 0; }
  var gradient = "";
  if (paint.type === "GRADIENT_RADIAL" || paint.type === "GRADIENT_DIAMOND" || paint.type === "GRADIENT_ANGULAR") {
    var radius = Math.sqrt(dx * dx + dy * dy) || 1;
    gradient = '<radialGradient id="' + id + '" gradientUnits="objectBoundingBox" cx="' + x1 + '" cy="' + y1 +
      '" r="' + radius + '">' + body + "</radialGradient>";
  } else {
    gradient = '<linearGradient id="' + id + '" gradientUnits="objectBoundingBox" x1="' + x1 + '" y1="' + y1 +
      '" x2="' + (x1 + dx) + '" y2="' + (y1 + dy) + '">' + body + "</linearGradient>";
  }
  return gradient;
}

/* One entry per visible paint, in painting order. A solid stays a colour; a
   gradient gets its own def. Several paints stack like Figma's fill list. */
function vectorPaints(paints, defs, palette) {
  var list = firstVisiblePaints(paints);
  var out = [];
  list.forEach(function (paint) {
    if (paint.type === "SOLID" && paint.color) {
      var color = figmaRgba(paint.color);
      var alpha = color.alpha * (paint.opacity == null ? 1 : paint.opacity);
      out.push({ solid: color.hex, alpha: alpha });
      if (palette) palette.push(color.hex);
      return;
    }
    if (paint.type && String(paint.type).indexOf("GRADIENT") === 0 && paint.stops && paint.stops.length) {
      svgPaintSeq += 1;
      var id = "figpaint" + svgPaintSeq;
      var def = svgGradientDef(paint, id);
      if (!def) return;
      defs.push(def);
      out.push({ url: id, alpha: paint.opacity == null ? 1 : paint.opacity });
      if (palette) {
        paint.stops.forEach(function (stop) {
          if (stop && stop.color) palette.push(figmaRgba(stop.color).hex);
        });
      }
    }
  });
  return out;
}

function paintAttr(entry, kind) {
  if (!entry) return "";
  if (entry.solid) return kind + '="' + entry.solid + '" ' + kind + '-opacity="' + entry.alpha + '"';
  return kind + '="url(#' + entry.url + ')" ' + kind + '-opacity="' + entry.alpha + '"';
}

function dropShadowFilter(effects) {
  if (!effects || !effects.length) return "";
  return effects.filter(function (effect) {
    return effect && effect.visible !== false && effect.type === "DROP_SHADOW";
  }).map(function (effect) {
    var color = figmaColor(effect.color) || { hex: "#000000", alpha: 0.25 };
    var rgb = color.hex.slice(1);
    var r = parseInt(rgb.slice(0, 2), 16);
    var g = parseInt(rgb.slice(2, 4), 16);
    var b = parseInt(rgb.slice(4, 6), 16);
    var alpha = color.alpha * (effect.opacity == null ? 1 : effect.opacity);
    return "drop-shadow(" +
      Math.round((effect.offset && effect.offset.x) || 0) + "px " +
      Math.round((effect.offset && effect.offset.y) || 0) + "px " +
      Math.round(effect.radius || 0) + "px rgba(" + r + "," + g + "," + b + "," + alpha + "))";
  }).join(" ");
}

function hashHex(hash) {
  if (!hash || !hash.length) return "";
  return Array.prototype.map.call(hash, function (byte) {
    var h = Number(byte).toString(16);
    return h.length === 1 ? "0" + h : h;
  }).join("").toLowerCase();
}

function imageHashOf(paints) {
  var list = firstVisiblePaints(paints);
  for (var i = 0; i < list.length; i += 1) {
    if (list[i].type === "IMAGE" && list[i].image) {
      var hex = hashHex(list[i].image.hash);
      if (hex) return hex;
    }
  }
  return "";
}

function imagePaintUrl(paints, ctx) {
  var hex = imageHashOf(paints);
  if (!hex) return "";
  return (ctx && ctx.src && ctx.src.get(hex)) || "";
}

/* Figma stores a picture's crop/zoom as a normalized 2x3 transform and a
   scale mode. Ignoring it made portrait photos render as a different crop
   from the Figma canvas, so carry both into the layer. */
function imagePaintInfo(paints, ctx) {
  var list = firstVisiblePaints(paints);
  for (var i = 0; i < list.length; i += 1) {
    var paint = list[i];
    if (paint.type !== "IMAGE" || !paint.image) continue;
    var hex = hashHex(paint.image.hash);
    var src = (ctx && ctx.src && ctx.src.get(hex)) || "";
    if (!src) continue;
    var t = paint.imageTransform;
    var hasTransform = t && [t.m00, t.m01, t.m02, t.m10, t.m11, t.m12].some(function (value) {
      return value != null && Math.abs(Number(value)) > 0.0001;
    }) && (Math.abs((t.m00 == null ? 1 : t.m00) - 1) > 0.0001 || Math.abs((t.m11 == null ? 1 : t.m11) - 1) > 0.0001 ||
      Math.abs(t.m02 || 0) > 0.0001 || Math.abs(t.m12 || 0) > 0.0001 || Math.abs(t.m01 || 0) > 0.0001 || Math.abs(t.m10 || 0) > 0.0001);
    var mode = paint.scaleMode || "FILL";
    return {
      src: src,
      fit: mode === "FIT" ? "contain" : mode === "STRETCH" ? "fill" : "cover",
      img: hasTransform ? {
        m00: t.m00 == null ? 1 : Number(t.m00),
        m01: Number(t.m01) || 0,
        m02: Number(t.m02) || 0,
        m10: Number(t.m10) || 0,
        m11: t.m11 == null ? 1 : Number(t.m11),
        m12: Number(t.m12) || 0
      } : null,
      tile: mode === "TILE"
    };
  }
  return null;
}

function imageMime(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  if (bytes[0] === 0x3c) return "image/svg+xml";
  return "image/png";
}

function bytesToDataUrl(bytes, mime) {
  var binary = "";
  var chunk = 0x8000;
  for (var k = 0; k < bytes.length; k += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(k, Math.min(bytes.length, k + chunk)));
  }
  return "data:" + mime + ";base64," + btoa(binary);
}

function blobToDataUrl(blob) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || "")); };
    reader.onerror = function () { reject(reader.error); };
    reader.readAsDataURL(blob);
  });
}

function decodeImage(blob) {
  if (window.createImageBitmap) {
    return window.createImageBitmap(blob).catch(function () { return decodeWithImage(blob); });
  }
  return decodeWithImage(blob);
}

function decodeWithImage(blob) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error("image decode failed"));
    };
    img.src = url;
  });
}

/* Large exports keep 180 MB of original PNGs. Re-encoding them at a sensible
   size makes the board render in a moment instead of blowing up the page. */
var IMAGE_MAX_DIM = 1280;
async function compactImage(bytes) {
  var mime = imageMime(bytes);
  if (mime === "image/svg+xml" || mime === "image/gif") return bytesToDataUrl(bytes, mime);
  var blob = new Blob([bytes], { type: mime });
  var image = null;
  try {
    image = await decodeImage(blob);
  } catch (error) {
    return bytesToDataUrl(bytes, mime);
  }
  var width = image.width || image.naturalWidth || 0;
  var height = image.height || image.naturalHeight || 0;
  if (!width || !height) {
    if (image.close) image.close();
    return bytesToDataUrl(bytes, mime);
  }
  var scale = Math.min(1, IMAGE_MAX_DIM / Math.max(width, height));
  if (scale > 0.999 && bytes.length < 260 * 1024) {
    if (image.close) image.close();
    return bytesToDataUrl(bytes, mime);
  }
  try {
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var context = canvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (image.close) image.close();
    var out = await new Promise(function (resolve) {
      canvas.toBlob(resolve, "image/webp", 0.9);
    });
    if (out) return await blobToDataUrl(out);
  } catch (error) {
    /* fall back to the original bytes below */
  }
  return bytesToDataUrl(bytes, mime);
}

function imageIndex(images) {
  var index = new Map();
  images.forEach(function (bytes, key) {
    var clean = String(key).replace(/^images\//, "").replace(/\.[^.]+$/, "").toLowerCase();
    index.set(clean, bytes);
    index.set(String(key).toLowerCase(), bytes);
  });
  return index;
}

function collectImageHashes(doc) {
  var hashes = new Set();
  doc.nodes.forEach(function (node) {
    var hex = imageHashOf(node.fillPaints);
    if (hex) hashes.add(hex);
  });
  return hashes;
}

async function prepareImages(doc, onStep) {
  var index = imageIndex(doc.images || new Map());
  var hashes = Array.from(collectImageHashes(doc));
  var src = new Map();
  var keys = Array.from(index.keys());
  function lookup(hex) {
    if (index.has(hex)) return index.get(hex);
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      if (key.indexOf(hex) > -1 || hex.indexOf(key) > -1) return index.get(key);
    }
    return null;
  }
  for (var i = 0; i < hashes.length; i += 1) {
    var bytes = lookup(hashes[i]);
    if (bytes) src.set(hashes[i], await compactImage(bytes));
    if (onStep && (i % 6 === 5 || i === hashes.length - 1)) {
      onStep("准备图片 " + (i + 1) + " / " + hashes.length, hashes.length ? ((i + 1) / hashes.length) * 0.6 : 0.6);
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
  }
  return src;
}

function shadowCss(effects) {
  if (!effects || !effects.length) return "";
  return effects.filter(function (effect) {
    return effect && effect.visible !== false && (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW");
  }).map(function (effect) {
    var color = figmaColor(effect.color) || { hex: "#000000", alpha: 0.25 };
    var rgb = color.hex.slice(1);
    var r = parseInt(rgb.slice(0, 2), 16);
    var g = parseInt(rgb.slice(2, 4), 16);
    var b = parseInt(rgb.slice(4, 6), 16);
    var alpha = color.alpha * (effect.opacity == null ? 1 : effect.opacity);
    return (effect.type === "INNER_SHADOW" ? "inset " : "") +
      Math.round((effect.offset && effect.offset.x) || 0) + "px " +
      Math.round((effect.offset && effect.offset.y) || 0) + "px " +
      Math.round(effect.radius || 0) + "px " +
      Math.round(effect.spread || 0) + "px rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }).join(", ");
}

function fontWeight(name, style) {
  var text = String(name || "") + " " + String(style || "");
  if (/black|heavy/i.test(text)) return 800;
  if (/bold/i.test(text)) return 700;
  if (/semibold|demi/i.test(text)) return 600;
  if (/medium/i.test(text)) return 500;
  if (/light|thin/i.test(text)) return 300;
  return 400;
}

function lineHeightFor(node, size) {
  var lh = node.lineHeight;
  if (lh && typeof lh === "object") {
    if (lh.units === "PIXELS") return Math.round(Number(lh.value) * 10) / 10;
    if (lh.units === "RAW") return Math.round(size * Number(lh.value) * 10) / 10;
    return Math.round(size * (Number(lh.value) / 100) * 10) / 10;
  }
  if (typeof lh === "number") return Math.round(lh * 10) / 10;
  return Math.round(size * 1.4);
}

function textLayer(node, prop, scale) {
  prop = prop || {};
  var data = prop.textData || node.textData;
  if (!data || !data.characters) return null;
  var content = String(data.characters).replace(/\r/g, "\n").trim();
  if (!content) return null;
  var size = (Number(prop.fontSize || node.fontSize) || 14) * ((scale && scale.x) || 1);
  var font = prop.fontName || node.fontName;
  var letter = 0;
  var spacing = prop.letterSpacing !== undefined ? prop.letterSpacing : node.letterSpacing;
  if (spacing && typeof spacing === "object") {
    if (spacing.units === "PERCENT") letter = size * (Number(spacing.value) / 100);
    else letter = Number(spacing.value) || 0;
  } else if (typeof spacing === "number") {
    letter = spacing;
  } else if (typeof node.textTracking === "number") {
    letter = size * node.textTracking;
  }
  var paints = prop.fillPaints !== undefined ? prop.fillPaints : node.fillPaints;
  var color = solidFill(paints) || { hex: "#1F2126", alpha: 1 };
  var alignMap = { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" };
  var lineHeight = lineHeightFor(node, size);
  if (scale && scale.x !== 1 && node.lineHeight && node.lineHeight.units === "PIXELS") lineHeight *= scale.x;
  return {
    content: content,
    family: (font && font.family) || "PingFang SC",
    size: Math.round(size * 10) / 10,
    weight: fontWeight(font && font.style, font && font.style),
    lineHeight: Math.round(lineHeight * 10) / 10,
    letterSpacing: Math.round(letter * 10) / 10,
    color: color,
    align: alignMap[node.textAlignHorizontal] || "left",
    textCase: textCaseCss(node.textCase),
    decoration: textDecorationCss(node.textDecoration),
    nowrap: node.textAutoResize === "WIDTH_AND_HEIGHT"
  };
}

function guidKey(guid) {
  if (!guid) return "";
  return guid.sessionID + ":" + guid.localID;
}

function overridePathKey(entry) {
  var guids = entry && entry.guidPath && entry.guidPath.guids;
  if (!guids || !guids.length) return "";
  return guids.map(guidKey).join("/");
}

function scaledTransform(transform, scale) {
  if (!transform || !scale || (scale.x === 1 && scale.y === 1)) return transform || identity();
  return {
    m00: (transform.m00 == null ? 1 : transform.m00) * scale.x,
    m01: (transform.m01 || 0) * scale.x,
    m02: (transform.m02 || 0) * scale.x,
    m10: (transform.m10 || 0) * scale.y,
    m11: (transform.m11 == null ? 1 : transform.m11) * scale.y,
    m12: (transform.m12 || 0) * scale.y
  };
}

function scaledSize(size, scale) {
  var base = size || { x: 1, y: 1 };
  if (!scale || (scale.x === 1 && scale.y === 1)) return { w: Math.max(1, Number(base.x) || 1), h: Math.max(1, Number(base.y) || 1) };
  return {
    w: Math.max(1, (Number(base.x) || 1) * scale.x),
    h: Math.max(1, (Number(base.y) || 1) * scale.y)
  };
}

function componentSymbol(doc, node, prop) {
  var override = prop && prop.overriddenSymbolID;
  if (override) {
    var chosen = doc.nodeMap.get(guidKey(override));
    if (chosen) return chosen;
  }
  var data = node.symbolData || {};
  var target = data.symbolID || node.componentId || (node.componentId && node.componentId.guid);
  var source = target ? doc.nodeMap.get(guidKey(target)) : null;
  var own = (data.symbolOverrides || []).filter(function (entry) {
    if (!entry || !entry.overriddenSymbolID) return false;
    var guids = entry.guidPath && entry.guidPath.guids;
    return guids && guids.length === 1 && source && source.overrideKey &&
      guidKey(guids[0]) === guidKey(source.overrideKey);
  })[0];
  if (own) {
    var ownSymbol = doc.nodeMap.get(guidKey(own.overriddenSymbolID));
    if (ownSymbol) return ownSymbol;
  }
  return source || null;
}

function matrixMultiply(a, b) {
  return {
    m00: a.m00 * b.m00 + a.m01 * b.m10,
    m01: a.m00 * b.m01 + a.m01 * b.m11,
    m02: a.m00 * b.m02 + a.m01 * b.m12 + a.m02,
    m10: a.m10 * b.m00 + a.m11 * b.m10,
    m11: a.m10 * b.m01 + a.m11 * b.m11,
    m12: a.m10 * b.m02 + a.m11 * b.m12 + a.m12
  };
}

function identity() {
  return { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
}

function nodeRotation(t) {
  if (!t) return 0;
  var angle = Math.atan2(t.m10, t.m00) * (180 / Math.PI);
  return Math.abs(angle) < 0.05 ? 0 : Math.round(angle * 100) / 100;
}

/* A CSS rotation turns around the element's centre, while a Figma matrix
   places the element's local origin. Offset the box so its centre lands on
   the transformed local centre; otherwise rotated icons drift sideways. */
function layerPosition(abs, localW, localH, w, h, baseX, baseY, rotate) {
  if (!rotate) return { x: Math.round((abs.m02 - baseX) * 10) / 10, y: Math.round((abs.m12 - baseY) * 10) / 10 };
  var cx = (abs.m00 * localW + abs.m01 * localH) / 2 + abs.m02;
  var cy = (abs.m10 * localW + abs.m11 * localH) / 2 + abs.m12;
  return {
    x: Math.round((cx - w / 2 - baseX) * 10) / 10,
    y: Math.round((cy - h / 2 - baseY) * 10) / 10
  };
}

function nodeSize(node) {
  var size = node.size || {};
  return {
    w: Math.max(1, Number(size.x) || 1),
    h: Math.max(1, Number(size.y) || 1)
  };
}

function pathNumber(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/* Vector networks in a real .fig store their geometry as a binary blob, not
   as decoded fillGeometry. Rebuild a path from its vertices, segments and
   region loops. Vertices are in the vector's own coordinate space; some files
   keep them normalised to 0..1 and scale them with normalizedSize. */
function networkPaths(net, node) {
  if (!net || !net.vertices || !net.vertices.length) return [];
  var norm = node.vectorData && node.vectorData.normalizedSize;
  var sx = 1;
  var sy = 1;
  if (norm && norm.x && norm.y) {
    var largest = 0;
    net.vertices.forEach(function (vertex) {
      largest = Math.max(largest, Math.abs(vertex.x), Math.abs(vertex.y));
    });
    if (largest <= 1.0001) {
      sx = Number(norm.x) || 1;
      sy = Number(norm.y) || 1;
    }
  }
  var out = [];
  function vertexPath(vertex) {
    var v = net.vertices[vertex];
    if (!v) return "";
    return pathNumber(v.x * sx) + " " + pathNumber(v.y * sy);
  }
  function loopPath(loop) {
    if (!loop || !loop.length) return "";
    var first = net.segments[loop[0]];
    if (!first || !first.start) return "";
    var d = "M" + vertexPath(first.start.vertex);
    loop.forEach(function (index) {
      var segment = net.segments[index];
      if (!segment || !segment.start || !segment.end) return;
      var end = net.vertices[segment.end.vertex];
      var start = net.vertices[segment.start.vertex];
      if (!end || !start) return;
      if (segment.isStraight) {
        d += "L" + vertexPath(segment.end.vertex);
      } else {
        d += "C" +
          pathNumber((start.x + segment.start.dx) * sx) + " " + pathNumber((start.y + segment.start.dy) * sy) + " " +
          pathNumber((end.x + segment.end.dx) * sx) + " " + pathNumber((end.y + segment.end.dy) * sy) + " " +
          vertexPath(segment.end.vertex);
      }
    });
    return d + "Z";
  }
  (net.regions || []).forEach(function (region) {
    var d = "";
    (region.loops || []).forEach(function (loop) {
      d += loopPath(loop);
    });
    if (d) out.push({ d: d, windingRule: region.windingRule || "NONZERO", styleID: region.styleID || 0 });
  });
  if (!out.length) {
    /* An open stroke has no region; follow its segment chain. */
    var d = "";
    var previous = -1;
    net.segments.forEach(function (segment) {
      if (!segment || !segment.start || !segment.end) return;
      if (segment.start.vertex !== previous) {
        if (d) d += "M" + vertexPath(segment.start.vertex);
        else d = "M" + vertexPath(segment.start.vertex);
      }
      var end = net.vertices[segment.end.vertex];
      var start = net.vertices[segment.start.vertex];
      if (segment.isStraight) {
        d += "L" + vertexPath(segment.end.vertex);
      } else {
        d += "C" +
          pathNumber((start.x + segment.start.dx) * sx) + " " + pathNumber((start.y + segment.start.dy) * sy) + " " +
          pathNumber((end.x + segment.end.dx) * sx) + " " + pathNumber((end.y + segment.end.dy) * sy) + " " +
          vertexPath(segment.end.vertex);
      }
      previous = segment.end.vertex;
    });
    if (d) out.push({ d: d, windingRule: "NONZERO", styleID: 0 });
  }
  return out;
}

function geometryPaths(doc, entries) {
  var out = [];
  (entries || []).forEach(function (entry) {
    if (!entry || typeof entry.commandsBlob !== "number") return;
    var bytes = getBlobBytes(doc, entry.commandsBlob);
    if (!bytes) return;
    var d = "";
    try {
      d = geometryBlobToSVGPath(bytes);
    } catch (error) {
      d = "";
    }
    if (!d) return;
    out.push({ d: d, windingRule: entry.windingRule || "NONZERO", styleID: entry.styleID || 0 });
  });
  return out;
}

function strokeCss(value, fallback) {
  var map = { ROUND: "round", BEVEL: "bevel", MITER: "miter", SQUARE: "square", BUTT: "butt" };
  return map[String(value || "").toUpperCase()] || fallback;
}

function blendCss(value) {
  var map = {
    NORMAL: "", PASS_THROUGH: "",
    MULTIPLY: "multiply", SCREEN: "screen", OVERLAY: "overlay",
    DARKEN: "darken", LIGHTEN: "lighten",
    COLOR_DODGE: "color-dodge", COLOR_BURN: "color-burn",
    HARD_LIGHT: "hard-light", SOFT_LIGHT: "soft-light",
    DIFFERENCE: "difference", EXCLUSION: "exclusion",
    HUE: "hue", SATURATION: "saturation", COLOR: "color", LUMINOSITY: "luminosity",
    PLUS_LIGHTER: "plus-lighter"
  };
  return map[String(value || "").toUpperCase()] || "";
}

function textCaseCss(value) {
  var map = { UPPER: "uppercase", LOWER: "lowercase", TITLE: "capitalize" };
  return map[String(value || "").toUpperCase()] || "";
}

function textDecorationCss(value) {
  var map = { UNDERLINE: "underline", STRIKETHROUGH: "line-through" };
  return map[String(value || "").toUpperCase()] || "";
}

function vectorMarkup(doc, node, width, height, derived) {
  derived = derived || {};
  /* A component instance stores the already-scaled geometry in
     derivedSymbolData; a plain node keeps it on itself. Without the node
     fallback, boolean arrows and many real icons were dropped entirely. */
  var derivedFills = derived.fillGeometry && derived.fillGeometry.length;
  var derivedStrokes = derived.strokeGeometry && derived.strokeGeometry.length;
  var fills = geometryPaths(doc, derivedFills ? derived.fillGeometry : node.fillGeometry);
  var strokes = geometryPaths(doc, derivedStrokes ? derived.strokeGeometry : node.strokeGeometry);
  var geometryIsScaled = !!(derivedFills || derivedStrokes);
  var network = [];
  if (!fills.length && !strokes.length) {
    var blobIndex = node.vectorData && node.vectorData.vectorNetworkBlob;
    if (blobIndex != null) {
      try {
        var bytes = getBlobBytes(doc, blobIndex);
        var net = bytes && parseVectorNetworkBlob(bytes);
        if (net) network = networkPaths(net, node);
      } catch (error) {
        network = [];
      }
    }
  }
  var hasFill = firstVisiblePaints(node.fillPaints).length > 0;
  var hasStroke = firstVisiblePaints(node.strokePaints).length > 0;
  if (network.length) {
    if (hasFill) fills = fills.concat(network);
    if (hasStroke) strokes = strokes.concat(network);
    if (!hasFill && !hasStroke) fills = network;
  }
  if (!fills.length && !strokes.length) return { svg: "", colors: [] };
  var colors = [];
  var defs = [];
  var table = (derived.styleOverrideTable || (node.vectorData && node.vectorData.styleOverrideTable) || []);
  function paintsFor(kind, styleID) {
    if (styleID) {
      for (var i = 0; i < table.length; i += 1) {
        var entry = table[i];
        if (!entry || entry.styleID !== styleID) continue;
        var key = kind === "stroke" ? "strokePaints" : "fillPaints";
        if (entry[key] !== undefined) return entry[key];
      }
    }
    return kind === "stroke" ? node.strokePaints : node.fillPaints;
  }
  function paintList(kind, styleID) {
    var list = vectorPaints(paintsFor(kind, styleID), defs, colors);
    if (!list.length) list = vectorPaints(kind === "stroke" ? node.strokePaints : node.fillPaints, defs, colors);
    return list;
  }
  var markup = "";
  fills.forEach(function (path) {
    if (!path.d) return;
    var list = paintList("fill", path.styleID);
    list.forEach(function (paint) {
      markup += '<path d="' + path.d + '" ' + paintAttr(paint, "fill") +
        ' fill-rule="' + (String(path.windingRule || "NONZERO").toUpperCase() === "ODD" ? "evenodd" : "nonzero") + '"/>';
    });
  });
  var strokeWidth = Number(node.strokeWeight) || 1;
  var linecap = strokeCss(node.strokeCap, "butt");
  var linejoin = strokeCss(node.strokeJoin, "round");
  var dash = "";
  if (node.strokeDashes && node.strokeDashes.length) {
    dash = ' stroke-dasharray="' + node.strokeDashes.join(" ") + '"';
    if (node.strokeDashOffset) dash += ' stroke-dashoffset="' + node.strokeDashOffset + '"';
  }
  strokes.forEach(function (path) {
    if (!path.d) return;
    var list = paintList("stroke", path.styleID);
    list.forEach(function (paint) {
      markup += '<path d="' + path.d + '" fill="none" ' + paintAttr(paint, "stroke") +
        ' stroke-width="' + strokeWidth + '" stroke-linecap="' + linecap + '" stroke-linejoin="' + linejoin + '"' + dash + '/>';
    });
  });
  /* A vector may carry an outline but no fill (line icons); trace its fill
     geometry when the file supplies no separate stroke geometry. */
  if (hasStroke && !strokes.length) {
    var outlines = paintList("stroke", 0);
    fills.forEach(function (path) {
      outlines.forEach(function (paint) {
        markup += '<path d="' + path.d + '" fill="none" ' + paintAttr(paint, "stroke") +
          ' stroke-width="' + strokeWidth + '" stroke-linecap="' + linecap + '" stroke-linejoin="' + linejoin + '"' + dash + '/>';
      });
    });
  }
  if (defs.length) markup = "<defs>" + defs.join("") + "</defs>" + markup;
  return { svg: markup, colors: colors, filter: dropShadowFilter(node.effects), scaledGeometry: geometryIsScaled };
}

function instanceMaps(node) {
  var derived = new Map();
  (node.derivedSymbolData || []).forEach(function (entry) {
    var key = overridePathKey(entry);
    if (key) derived.set(key, entry);
  });
  var props = new Map();
  var data = node.symbolData || {};
  (data.symbolOverrides || []).forEach(function (entry) {
    var key = overridePathKey(entry);
    if (key) props.set(key, entry);
  });
  return { derived: derived, props: props };
}

function pathFor(opts, child) {
  var base = (opts && opts.path) || [];
  return base.concat([child && child.overrideKey]);
}

function pathKeyOf(path) {
  return path.map(guidKey).filter(Boolean).join("/");
}

function maskBoxFor(node, prop, parentMatrix, baseX, baseY, scale, derived) {
  var local = derived && derived.transform ? derived.transform : scaledTransform(node.transform || identity(), scale);
  var abs = matrixMultiply(parentMatrix, local);
  var size = derived && derived.size
    ? { w: Math.max(1, Number(derived.size.x) || 1), h: Math.max(1, Number(derived.size.y) || 1) }
    : scaledSize(node.size, scale);
  var type = String(node.type || "");
  var radius = type === "ELLIPSE" ? "50%" : (Number(node.cornerRadius) || Number(node.rectangleCornerRadius) || Number(node.rectangleTopLeftRadius) || 0);
  return {
    x: Math.round((abs.m02 - baseX) * 10) / 10,
    y: Math.round((abs.m12 - baseY) * 10) / 10,
    w: Math.round(size.w * 10) / 10,
    h: Math.round(size.h * 10) / 10,
    radius: radius
  };
}

function svgDataUrl(viewW, viewH, body) {
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + viewW + " " + viewH +
    '" preserveAspectRatio="none">' + body + "</svg>";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

/* A Figma mask can be a plain shape, not only an image. Rounded-rectangle and
   vector masks were previously dropped (the layer vanished and its siblings
   were not clipped at all), which showed up as squared-off cards and icons
   painted over their neighbours. Build an alpha mask from the shape itself. */
function maskShapeUrl(doc, node, prop, box, derived) {
  var size = nodeSize(node);
  var drawW = size.w;
  var drawH = size.h;
  var type = String(node.type || "");
  var body = "";
  var radius = Number(node.cornerRadius) || Number(node.rectangleCornerRadius) || 0;
  if (type === "ELLIPSE") {
    body = '<ellipse cx="' + size.w / 2 + '" cy="' + size.h / 2 + '" rx="' + size.w / 2 + '" ry="' + size.h / 2 + '" fill="#fff"/>';
  } else if (type === "VECTOR" || type === "BOOLEAN_OPERATION") {
    var derivedPaths = derived && derived.fillGeometry && derived.fillGeometry.length;
    var paths = geometryPaths(doc, derivedPaths ? derived.fillGeometry : node.fillGeometry);
    if (paths.length && derivedPaths) {
      /* Derived geometry is already in the instance's scaled space. */
      drawW = box.w;
      drawH = box.h;
    }
    if (!paths.length && node.vectorData && node.vectorData.vectorNetworkBlob != null) {
      try {
        var bytes = getBlobBytes(doc, node.vectorData.vectorNetworkBlob);
        var net = bytes && parseVectorNetworkBlob(bytes);
        if (net) paths = networkPaths(net, node);
      } catch (error) {
        paths = [];
      }
    }
    if (paths.length) {
      body = paths.map(function (path) {
        return '<path d="' + path.d + '" fill="#fff" fill-rule="' +
          (String(path.windingRule || "NONZERO").toUpperCase() === "ODD" ? "evenodd" : "nonzero") + '"/>';
      }).join("");
    }
  }
  if (!body) {
    var strokePaints = prop && prop.strokePaints !== undefined ? prop.strokePaints : node.strokePaints;
    var weight = Number(prop && prop.strokeWeight) || Number(node.strokeWeight) || 0;
    var visibleStroke = firstVisiblePaints(strokePaints).length > 0 && weight > 0;
    var fillPaints = prop && prop.fillPaints !== undefined ? prop.fillPaints : node.fillPaints;
    var hasFill = firstVisiblePaints(fillPaints).length > 0;
    var common = 'x="0" y="0" width="' + size.w + '" height="' + size.h + '"' + (radius ? ' rx="' + radius + '" ry="' + radius + '"' : "");
    if (node.maskType === "OUTLINE" && visibleStroke && !hasFill) {
      body = '<rect ' + common + ' fill="none" stroke="#fff" stroke-width="' + weight + '"/>';
    } else {
      body = '<rect ' + common + ' fill="#fff"' +
        (visibleStroke && node.maskType === "OUTLINE" ? ' stroke="#fff" stroke-width="' + weight + '"' : "") + "/>";
    }
  }
  if (!body) return "";
  return svgDataUrl(Math.max(1, drawW), Math.max(1, drawH), body);
}

function buildLayers(doc, node, parentMatrix, baseX, baseY, depth, out, ctx, opts) {
  opts = opts || {};
  if (!node || node.phase === "REMOVED") return;
  if (ctx.maxLayers && ctx.layerCount >= ctx.maxLayers) {
    ctx.truncated = true;
    return;
  }
  var prop = opts.prop || {};
  var derived = opts.derived || null;
  if (prop.visible === false || node.visible === false) return;
  var type = String(node.type || "");
  if (type === "DOCUMENT" || type === "CANVAS") return;
  var scale = opts.scale || { x: 1, y: 1 };
  var local = derived && derived.transform ? derived.transform : scaledTransform(node.transform || identity(), scale);
  var abs = matrixMultiply(parentMatrix, local);
  var size = derived && derived.size ? { w: Math.max(1, Number(derived.size.x) || 1), h: Math.max(1, Number(derived.size.y) || 1) } : scaledSize(node.size, scale);
  var w = size.w;
  var h = size.h;
  var rotate = nodeRotation(abs);
  var localSize = nodeSize(node);
  var start = layerPosition(abs, localSize.w, localSize.h, w, h, baseX, baseY, rotate);
  var x = start.x;
  var y = start.y;

  var paints = prop.fillPaints !== undefined ? prop.fillPaints : node.fillPaints;
  var strokePaints = prop.strokePaints !== undefined ? prop.strokePaints : node.strokePaints;
  var effects = prop.effects !== undefined ? prop.effects : (derived && derived.effects !== undefined ? derived.effects : node.effects);
  var isGroup = type === "FRAME" || type === "GROUP" || type === "INSTANCE" || type === "SYMBOL" ||
    type === "COMPONENT" || type === "COMPONENT_SET" || type === "SECTION";
  var text = type === "TEXT" ? textLayer(node, prop, scale) : null;
  var fill = solidFill(paints);
  var gradient = gradientFill(paints, w, h);
  var imageInfo = imagePaintInfo(paints, ctx);
  var image = imageInfo ? imageInfo.src : imagePaintUrl(paints, ctx);
  var imageFit = imageInfo ? imageInfo.fit : "cover";
  var imageTransform = imageInfo ? imageInfo.img : null;
  var shadow = shadowCss(effects);
  var stroke = solidFill(strokePaints);
  var strokeWidth = Number(node.strokeWeight) || 0;
  var radius = Number(node.cornerRadius) || Number(node.rectangleCornerRadius) || 0;
  if (type === "ELLIPSE") radius = Math.min(w, h) / 2;
  if (Number(node.rectangleTopLeftRadius)) radius = Number(node.rectangleTopLeftRadius);
  var opacity = prop.opacity != null ? prop.opacity : (node.opacity == null ? 1 : node.opacity);
  var common = {
    parent: opts.parent == null ? null : opts.parent,
    clipId: opts.clip ? opts.clip.id : null,
    clipBox: opts.clip ? opts.clip.box : null,
    blend: blendCss(prop.blendMode !== undefined ? prop.blendMode : node.blendMode)
  };

  if (type === "INSTANCE") {
    var rootKey = guidKey(node.overrideKey);
    var rootDerived = opts.maps && rootKey ? opts.maps.derived.get(rootKey) : null;
    var rootProp = opts.maps && rootKey ? opts.maps.props.get(rootKey) : null;
    if (rootDerived) {
      local = rootDerived.transform || local;
      abs = matrixMultiply(parentMatrix, local);
      if (rootDerived.size) {
        w = Math.max(1, Number(rootDerived.size.x) || 1);
        h = Math.max(1, Number(rootDerived.size.y) || 1);
      }
      var rootLocal = rootDerived.size ? { w: w, h: h } : nodeSize(node);
      rotate = nodeRotation(abs);
      var rootStart = layerPosition(abs, rootLocal.w, rootLocal.h, w, h, baseX, baseY, rotate);
      x = rootStart.x;
      y = rootStart.y;
    }
    var instProp = rootProp || prop;
    if (rootProp) {
      var instPaints = rootProp.fillPaints !== undefined ? rootProp.fillPaints : node.fillPaints;
      var instInfo = imagePaintInfo(instPaints, ctx);
      fill = solidFill(instPaints);
      gradient = gradientFill(instPaints, w, h);
      image = instInfo ? instInfo.src : imagePaintUrl(instPaints, ctx);
      imageFit = instInfo ? instInfo.fit : "cover";
      imageTransform = instInfo ? instInfo.img : null;
      shadow = shadowCss(rootProp.effects !== undefined ? rootProp.effects : effects);
      stroke = solidFill(rootProp.strokePaints !== undefined ? rootProp.strokePaints : node.strokePaints);
      opacity = rootProp.opacity != null ? rootProp.opacity : opacity;
    }
    var symbol = componentSymbol(doc, node, instProp);
    if (!symbol) {
      ctx.missing = (ctx.missing || 0) + 1;
      out.push(Object.assign({
        name: (node.name || "组件实例") + " · 缺失组件", kind: "group", x: x, y: y, w: w, h: h, depth: depth,
        fill: { hex: "#F3F5F9", alpha: 1 }, border: { width: 1, color: { hex: "#B9C2D0", alpha: 1 }, style: "dashed" },
        opacity: opacity, rotate: rotate
      }, common));
      ctx.layerCount += 1;
      return;
    }
    var nested = opts.maps || instanceMaps(node);
    var childPath = opts.maps ? (node.overrideKey ? [node.overrideKey] : []) : [];
    var symSize = nodeSize(symbol);
    var instScale = {
      x: Math.abs(w / symSize.w) || 1,
      y: Math.abs(h / symSize.h) || 1
    };
    if (propsScale(instScale)) instScale = { x: 1, y: 1 };
    var groupFill = fill || solidFill(symbol.fillPaints);
    var groupGradient = gradient || gradientFill(symbol.fillPaints, w, h);
    var groupImage = image || imagePaintUrl(symbol.fillPaints, ctx);
    out.push(Object.assign({
      name: node.name || symbol.name || "组件实例", kind: "group", x: x, y: y, w: w, h: h, depth: depth,
      fill: groupFill, gradient: groupGradient, src: groupImage, fit: imageFit, img: imageTransform, radius: radius,
      opacity: opacity, rotate: rotate,
      border: stroke && strokeWidth ? { width: strokeWidth, color: stroke, style: "solid" } : null,
      shadow: shadow || null
    }, common));
    var selfIndex = out.length - 1;
    ctx.layerCount += 1;
    ctx.instances = (ctx.instances || 0) + 1;
    var symbolId = nodeId(symbol);
    var children = doc.childrenMap.get(symbolId) || [];
    emitChildren(children, {
      maps: nested,
      path: childPath,
      derivedMap: nested.derived,
      propMap: nested.props,
      scale: instScale,
      parent: selfIndex,
      clip: opts.clip
    });
    return;
  }

  if (text) {
    out.push(Object.assign({
      name: prop.name || node.name || "文本", kind: "text", x: x, y: y, w: w, h: h, depth: depth,
      text: text, opacity: opacity, rotate: rotate, fill: null
    }, common));
    ctx.layerCount += 1;
    return;
  }

  if (type === "VECTOR" || type === "BOOLEAN_OPERATION") {
    var vector = vectorMarkup(doc, node, w, h, derived);
    if (vector.svg) {
      var sourceSize = vector.scaledGeometry ? { w: w, h: h } : nodeSize(node);
      out.push(Object.assign({
        name: prop.name || node.name || "矢量", kind: "vector", x: x, y: y, w: w, h: h, depth: depth,
        svg: vector.svg, vw: sourceSize.w, vh: sourceSize.h, vectorColors: vector.colors,
        opacity: opacity, rotate: rotate,
        filter: dropShadowFilter(effects),
        fill: fill, border: stroke && strokeWidth ? { width: strokeWidth, color: stroke, style: "solid" } : null
      }, common));
      ctx.layerCount += 1;
      return;
    }
    if (type === "BOOLEAN_OPERATION") {
      var boolChildren = doc.childrenMap.get(nodeId(node)) || [];
      if (boolChildren.length) {
        out.push(Object.assign({
          name: prop.name || node.name || "布尔图形", kind: "group", x: x, y: y, w: w, h: h, depth: depth,
          opacity: opacity, rotate: rotate
        }, common));
        var boolIndex = out.length - 1;
        ctx.layerCount += 1;
        emitChildren(boolChildren, {
          maps: opts.maps,
          path: opts.maps ? opts.path : null,
          derivedMap: opts.maps ? opts.maps.derived : null,
          propMap: opts.maps ? opts.maps.props : null,
          scale: scale,
          parent: boolIndex,
          clip: opts.clip
        });
      }
      return;
    }
    /* An unsupported vector must not paint its bounding box. */
    return;
  }

  var children = doc.childrenMap.get(nodeId(node)) || [];
  if (isGroup) {
    var groupIndex = opts.parent == null ? null : opts.parent;
    if (type !== "SECTION") {
      out.push(Object.assign({
        name: prop.name || node.name || "分组", kind: "group", x: x, y: y, w: w, h: h, depth: depth,
        fill: fill, gradient: gradient, src: image, fit: imageFit, img: imageTransform, radius: radius,
        opacity: opacity, rotate: rotate,
        border: stroke && strokeWidth ? { width: strokeWidth, color: stroke, style: "solid" } : null,
        shadow: shadow || null
      }, common));
      groupIndex = out.length - 1;
      ctx.layerCount += 1;
    }
    emitChildren(children, {
      maps: opts.maps,
      path: opts.maps ? opts.path : null,
      derivedMap: opts.maps ? opts.maps.derived : null,
      propMap: opts.maps ? opts.maps.props : null,
      scale: scale,
      parent: groupIndex,
      clip: opts.clip
    });
    return;
  }

  var kind = image ? "image" : "shape";
  var border = stroke && strokeWidth ? { width: strokeWidth, color: stroke, style: "solid" } : null;
  if (type === "LINE") {
    out.push(Object.assign({
      name: prop.name || node.name || "线条", kind: "shape", x: x, y: y, w: w, h: Math.max(1, strokeWidth), depth: depth,
      fill: stroke || fill, opacity: opacity, rotate: rotate
    }, common));
    ctx.layerCount += 1;
    return;
  }
  if (!fill && !gradient && !image && !border && children.length === 0) return;
  out.push(Object.assign({
    name: prop.name || node.name || "图层", kind: kind, x: x, y: y, w: w, h: h, depth: depth,
    fill: fill, gradient: gradient, src: image, fit: imageFit, img: imageTransform, radius: radius,
    border: border, shadow: shadow || null, opacity: opacity, rotate: rotate
  }, common));
  var shapeIndex = out.length - 1;
  ctx.layerCount += 1;
  if (children.length) {
    emitChildren(children, {
      maps: opts.maps,
      path: opts.maps ? opts.path : null,
      derivedMap: opts.maps ? opts.maps.derived : null,
      propMap: opts.maps ? opts.maps.props : null,
      scale: scale,
      parent: shapeIndex,
      clip: opts.clip
    });
  }

  function emitChildren(list, info) {
    var activeClip = info.clip || null;
    list.forEach(function (child) {
      if (!child || child.phase === "REMOVED" || child.visible === false) return;
      if (child.mask) {
        var childPaths = info.maps ? pathFor(info, child) : null;
        var childKey = childPaths ? pathKeyOf(childPaths) : "";
        var maskProps = info.maps ? info.propMap.get(childKey) || {} : {};
        var maskDerived = info.maps ? info.derivedMap.get(childKey) || null : null;
        var maskBox = maskBoxFor(
          child,
          maskProps,
          abs, baseX, baseY, info.scale,
          maskDerived
        );
        ctx.clipSeq = (ctx.clipSeq || 0) + 1;
        var maskPaints = maskProps.fillPaints !== undefined ? maskProps.fillPaints : child.fillPaints;
        var maskSrc = imagePaintUrl(maskPaints, ctx);
        if (!maskSrc) maskSrc = maskShapeUrl(doc, child, maskProps, maskBox, maskDerived);
        var clip = { id: "c" + ctx.clipSeq, box: maskBox, src: maskSrc };
        out.push({
          kind: "clip", clipId: clip.id, clipBox: clip.box, maskSrc: maskSrc,
          x: maskBox.x, y: maskBox.y, w: maskBox.w, h: maskBox.h,
          radius: maskBox.radius, depth: depth + 1, parent: info.parent
        });
        activeClip = clip;
      }
      var childPaths = info.maps ? pathFor(info, child) : null;
      var key = childPaths ? pathKeyOf(childPaths) : "";
      buildLayers(doc, child, abs, baseX, baseY, depth + 1, out, ctx, {
        maps: info.maps,
        path: childPaths || info.path,
        derived: info.maps ? info.derivedMap.get(key) || null : null,
        prop: info.maps ? info.propMap.get(key) || null : null,
        scale: info.scale,
        parent: info.parent,
        clip: activeClip
      });
    });
  }
}

function propsScale(scale) {
  return !scale || !isFinite(scale.x) || !isFinite(scale.y) || scale.x <= 0 || scale.y <= 0;
}

function boardCandidates(doc) {
  var pages = doc.nodes.filter(function (node) {
    return node.type === "CANVAS" && node.phase !== "REMOVED" && String(node.name || "").indexOf("Internal") !== 0;
  });
  var boards = [];
  pages.forEach(function (page) {
    var tops = doc.childrenMap.get(nodeId(page)) || [];
    var pageBoards = [];
    function collectFrames(node) {
      if (!node || node.phase === "REMOVED" || node.visible === false) return;
      if (node.type === "FRAME" && !node.resizeToFit) {
        pageBoards.push({ node: node, page: page.name });
        return;
      }
      if (node.type === "SECTION") {
        (doc.childrenMap.get(nodeId(node)) || []).forEach(collectFrames);
      }
    }
    tops.forEach(collectFrames);
    if (!pageBoards.length) {
      tops.forEach(function (node) {
        if (node.phase === "REMOVED" || node.visible === false) return;
        if (node.type === "FRAME" || node.type === "GROUP" || node.type === "TEXT" ||
            node.type === "RECTANGLE" || node.type === "ROUNDED_RECTANGLE" || node.type === "ELLIPSE" ||
            node.type === "VECTOR" || node.type === "INSTANCE" || node.type === "BOOLEAN_OPERATION") {
          pageBoards.push({ node: node, page: page.name, loose: true });
        }
      });
    }
    boards = boards.concat(pageBoards);
  });
  if (!boards.length) {
    pages.forEach(function (page) {
      (doc.childrenMap.get(nodeId(page)) || []).forEach(function (node) {
        if (node.phase === "REMOVED" || node.visible === false) return;
        if (node.type === "SYMBOL" || node.type === "COMPONENT" || node.type === "COMPONENT_SET") {
          boards.push({ node: node, page: page.name, loose: true });
        }
      });
    });
  }
  return boards;
}

function openFigDoc(bytes) {
  var doc;
  try {
    doc = parseFig(bytes);
  } catch (error) {
    /* Some tools save the raw "fig-" binary without the ZIP wrapper. */
    var head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (head !== "fig-") throw error;
    doc = parseFigBinary(bytes);
  }
  return doc;
}

async function parseFigFile(buffer, onStep) {
  var doc = openFigDoc(new Uint8Array(buffer));
  var candidates = boardCandidates(doc);
  if (onStep) onStep("读取 Figma 图层");
  var src = await prepareImages(doc, onStep);
  var ctx = { src: src, maxLayers: 24000, layerCount: 0, clipSeq: 0 };
  var artboards = [];
  var truncatedBoards = 0;

  for (var index = 0; index < candidates.length; index += 1) {
    var entry = candidates[index];
    var node = entry.node;
    var base = node.transform || identity();
    var size = nodeSize(node);
    var name = String(node.name || entry.page || "Figma 画板");
    var layers = [];
    var boardFill = solidFill(node.fillPaints);
    var boardGradient = gradientFill(node.fillPaints, size.w, size.h);
    var boardImage = imagePaintUrl(node.fillPaints, ctx);
    ctx.layerCount = 0;
    ctx.truncated = false;

    if (entry.loose) {
      /* A loose top-level node becomes the board itself, moved to 0,0. */
      buildLayers(doc, node, identity(), base.m02 || 0, base.m12 || 0, 1, layers, ctx);
    } else {
      layers.push({
        name: name + " 背景", kind: "shape", x: 0, y: 0, w: size.w, h: size.h, depth: 1,
        fill: boardFill || { hex: "#FFFFFF", alpha: 1 }, gradient: boardGradient, src: boardImage || "",
        radius: Number(node.cornerRadius) || 0, opacity: 1, parent: null, clipId: null, clipBox: null
      });
      var children = doc.childrenMap.get(nodeId(node)) || [];
      children.forEach(function (child) {
        buildLayers(doc, child, identity(), 0, 0, 2, layers, ctx, { parent: 0, clip: null, scale: { x: 1, y: 1 } });
      });
    }
    if (ctx.truncated) truncatedBoards += 1;
    artboards.push({
      name: name,
      page: entry.page || "",
      width: Math.max(1, Math.round(size.w)),
      height: Math.max(1, Math.round(size.h)),
      background: boardFill ? boardFill.hex : "#FFFFFF",
      backgroundImage: boardGradient || "",
      imageSrc: boardImage || "",
      layers: layers,
      palette: []
    });

    if (onStep && (index % 3 === 2 || index === candidates.length - 1)) {
      onStep("整理画板 " + (index + 1) + " / " + candidates.length, 0.6 + 0.4 * ((index + 1) / Math.max(1, candidates.length)));
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
  }

  if (!artboards.length && doc.thumbnail) {
    var binary = "";
    for (var i = 0; i < doc.thumbnail.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, doc.thumbnail.subarray(i, Math.min(doc.thumbnail.length, i + 0x8000)));
    }
    var thumbSrc = "data:image/png;base64," + btoa(binary);
    artboards.push({
      name: "Figma 预览",
      width: 1200,
      height: 800,
      background: "#FFFFFF",
      layers: [{ name: "缩略图", kind: "image", x: 0, y: 0, w: 1200, h: 800, depth: 1, src: thumbSrc, fit: "contain" }],
      palette: []
    });
  }

  var layerCount = artboards.reduce(function (sum, board) { return sum + board.layers.length; }, 0);
  var textCount = artboards.reduce(function (sum, board) {
    return sum + board.layers.filter(function (layer) { return layer.kind === "text"; }).length;
  }, 0);
  var imageCount = artboards.reduce(function (sum, board) {
    return sum + board.layers.filter(function (layer) { return layer.src; }).length;
  }, 0);
  var maskCount = artboards.reduce(function (sum, board) {
    return sum + board.layers.filter(function (layer) { return layer.kind === "clip"; }).length;
  }, 0);
  var notes = [
    artboards.length + " 张画板，" + layerCount + " 个图层" + (textCount ? "，" + textCount + " 个文字层" : ""),
    imageCount ? imageCount + " 张图片填充已还原" : "文件内没有图片填充",
    (ctx.instances || 0) + " 个组件实例已按源组件展开" + (ctx.missing ? "，其中 " + ctx.missing + " 个找不到源组件" : ""),
    maskCount ? maskCount + " 个蒙版已裁剪" : "文件内没有蒙版"
  ];
  if (truncatedBoards) notes.push(truncatedBoards + " 张超长画板只保留了前 " + ctx.maxLayers + " 个图层");

  return {
    name: "Figma 文件",
    format: "fig",
    render: "layers",
    imageSrc: "",
    warnings: notes.join("；"),
    artboards: artboards
  };
}

window.FIGImport = {
  parse: async function (file, onStep) {
    var buffer = await file.arrayBuffer();
    if (!buffer || buffer.byteLength < 32) throw new Error("Figma 文件为空或已损坏");
    return parseFigFile(buffer, onStep);
  }
};
