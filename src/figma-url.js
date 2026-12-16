/* Figma link import.
 *
 * Reads a Figma file straight from its project address through Figma's
 * official REST API, so the person never has to export a .fig file or run a
 * plugin. Figma itself does not expose layer data on the public link, so a
 * personal access token is required once and kept on this computer only.
 *
 * The converter turns the REST node tree into the same flat layer list the
 * local importers already render: absolute positions from the node boxes,
 * native text, native rectangles/ellipses, and Figma-rendered PNGs for the
 * vector artwork (icons keep their true shape instead of a guessed box).
 */
(function () {
  "use strict";

  var API = "https://api.figma.com/v1";
  var PARSER_VERSION = 7;
  var RASTER_TYPES = { VECTOR: 1, BOOLEAN_OPERATION: 1, LINE: 1, POLYGON: 1, REGULAR_POLYGON: 1, STAR: 1 };
  var GROUP_TYPES = { FRAME: 1, GROUP: 1, INSTANCE: 1, COMPONENT: 1, COMPONENT_SET: 1, SECTION: 1 };
  var MAX_RASTERS = 3000;
  var RASTER_BATCH = 40;
  var MAX_TEXT_RASTERS = 1500;
  var MAX_BOARD_RENDERS = 120;
  var MAX_EMBED_BYTES = 48 * 1024 * 1024;
  var MAX_IMAGE_DIM = 1600;
  var MAX_LAYERS = 30000;
  var MAX_BOARDS = 200;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function colorOf(color) {
    if (!color) return null;
    var r = clamp(Math.round((Number(color.r) || 0) * 255), 0, 255);
    var g = clamp(Math.round((Number(color.g) || 0) * 255), 0, 255);
    var b = clamp(Math.round((Number(color.b) || 0) * 255), 0, 255);
    return {
      hex: "#" + [r, g, b].map(function (part) {
        var h = part.toString(16);
        return h.length === 1 ? "0" + h : h;
      }).join("").toUpperCase(),
      alpha: color.a == null ? 1 : Number(color.a)
    };
  }

  function cssColor(color) {
    if (!color) return "transparent";
    if (color.alpha < 1) {
      var n = parseInt(color.hex.slice(1), 16);
      return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + Math.round(color.alpha * 1000) / 1000 + ")";
    }
    return color.hex;
  }

  function visiblePaints(paints) {
    if (!paints || !paints.length) return [];
    return paints.filter(function (paint) {
      return paint && paint.visible !== false && (paint.opacity == null || paint.opacity > 0);
    });
  }

  function solidPaint(paints) {
    var list = visiblePaints(paints);
    for (var i = list.length - 1; i >= 0; i -= 1) {
      var paint = list[i];
      if (paint.type === "SOLID" && paint.color) {
        var color = colorOf(paint.color);
        if (!color) continue;
        color.alpha = color.alpha * (paint.opacity == null ? 1 : Number(paint.opacity));
        return color;
      }
    }
    return null;
  }

  function stopList(paint) {
    return (paint.stops || []).filter(function (stop) {
      return stop && stop.color;
    }).map(function (stop) {
      var color = colorOf(stop.color);
      var alpha = (color.alpha == null ? 1 : color.alpha) * (paint.opacity == null ? 1 : Number(paint.opacity));
      return {
        offset: Math.round(clamp(Number(stop.position) || 0, 0, 1) * 1000) / 10,
        css: cssColor({ hex: color.hex, alpha: alpha })
      };
    });
  }

  /* Figma's gradient handles are three points in 0..1 object space. For the
     usual two-handle linear gradient the angle comes from the first handle
     to the second; radial/angular fills use the first handle as the centre. */
  function gradientCssFor(paint, width, height) {
    var stops = stopList(paint);
    if (!stops.length) return "";
    var body = stops.map(function (stop) { return stop.css + " " + stop.offset + "%"; }).join(", ");
    var handles = paint.gradientHandlePositions || [];
    var a = handles[0] || { x: 0.5, y: 0 };
    var b = handles[1] || { x: 0.5, y: 1 };
    var ax = (Number(a.x) || 0) * (width || 1);
    var ay = (Number(a.y) || 0) * (height || 1);
    var bx = (Number(b.x) || 0) * (width || 1);
    var by = (Number(b.y) || 0) * (height || 1);
    if (paint.type === "GRADIENT_LINEAR") {
      var angle = Math.round((Math.atan2(by - ay, bx - ax) * 180) / Math.PI + 90);
      return "linear-gradient(" + angle + "deg, " + body + ")";
    }
    var cx = Math.round((Number(a.x) || 0.5) * 1000) / 10;
    var cy = Math.round((Number(a.y) || 0.5) * 1000) / 10;
    var radius = Math.max(1, Math.round(Math.sqrt(Math.pow(bx - ax, 2) + Math.pow(by - ay, 2))));
    if (paint.type === "GRADIENT_ANGULAR") {
      return "conic-gradient(from 90deg at " + cx + "% " + cy + "%, " + body + ")";
    }
    if (paint.type === "GRADIENT_RADIAL" || paint.type === "GRADIENT_DIAMOND") {
      return "radial-gradient(circle " + radius + "px at " + cx + "% " + cy + "%, " + body + ")";
    }
    return "";
  }

  function gradientCss(paints, width, height) {
    var list = visiblePaints(paints);
    for (var i = 0; i < list.length; i += 1) {
      var paint = list[i];
      if (!paint.type || paint.type.indexOf("GRADIENT") !== 0) continue;
      var css = gradientCssFor(paint, width, height);
      if (css) return css;
    }
    return "";
  }


  function imagePaint(paints) {
    var list = visiblePaints(paints);
    for (var i = list.length - 1; i >= 0; i -= 1) {
      var paint = list[i];
      if (paint.type === "IMAGE" && paint.imageRef) {
        return {
          ref: paint.imageRef,
          scaleMode: paint.scaleMode || "FILL",
          transform: paint.imageTransform || null
        };
      }
    }
    return null;
  }

  function fitOf(scaleMode) {
    if (scaleMode === "FIT") return "contain";
    if (scaleMode === "STRETCH") return "fill";
    return "cover";
  }

  /* Every visible fill of a node, bottom to top. A Figma layer can stack a
     photo, a tint and a gradient on top of each other; keeping the list lets
     the canvas paint all of them instead of only the last solid colour. */
  function fillList(node, width, height) {
    var list = visiblePaints(node && node.fills);
    var out = [];
    list.forEach(function (paint) {
      if (paint.type === "SOLID") {
        var color = colorOf(paint.color);
        if (!color) return;
        color.alpha = color.alpha * (paint.opacity == null ? 1 : Number(paint.opacity));
        out.push({ solid: color });
      } else if (paint.type && paint.type.indexOf("GRADIENT") === 0) {
        var css = gradientCssFor(paint, width || 1, height || 1);
        if (css) out.push({ gradient: css });
      } else if (paint.type === "IMAGE" && paint.imageRef) {
        out.push({ image: {
          ref: paint.imageRef,
          fit: fitOf(paint.scaleMode),
          transform: paint.imageTransform || null
        } });
      }
    });
    return out.slice(-4);
  }


  function shadowCss(effects) {
    if (!effects || !effects.length) return "";
    return effects.filter(function (effect) {
      return effect && effect.visible !== false && (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW");
    }).map(function (effect) {
      var color = colorOf(effect.color) || { hex: "#000000", alpha: 0.25 };
      var n = parseInt(color.hex.slice(1), 16);
      return (effect.type === "INNER_SHADOW" ? "inset " : "") +
        Math.round((effect.offset && effect.offset.x) || 0) + "px " +
        Math.round((effect.offset && effect.offset.y) || 0) + "px " +
        Math.round(effect.radius || 0) + "px " +
        Math.round(effect.spread || 0) + "px rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," +
        Math.round(color.alpha * 1000) / 1000 + ")";
    }).join(", ");
  }

  function blurCss(effects) {
    if (!effects || !effects.length) return "";
    for (var i = 0; i < effects.length; i += 1) {
      var effect = effects[i];
      if (effect && effect.visible !== false && effect.type === "LAYER_BLUR" && effect.radius) {
        return "blur(" + (Math.round(Number(effect.radius) * 10) / 10) + "px)";
      }
    }
    return "";
  }

  /* A Figma "background blur" frosts whatever is painted behind the layer,
     which CSS draws with backdrop-filter. */
  function backdropCss(effects) {
    if (!effects || !effects.length) return "";
    for (var i = 0; i < effects.length; i += 1) {
      var effect = effects[i];
      if (effect && effect.visible !== false && effect.type === "BACKGROUND_BLUR" && effect.radius) {
        return "blur(" + (Math.round(Number(effect.radius) * 10) / 10) + "px)";
      }
    }
    return "";
  }


  function blendCss(mode) {
    if (!mode || mode === "PASS_THROUGH" || mode === "NORMAL") return "";
    return String(mode).toLowerCase().replace(/_/g, "-");
  }

  function radiusOf(node) {
    if (!node || node.type === "ELLIPSE") return "50%";
    var radii = node.rectangleCornerRadii;
    if (radii && radii.length === 4) {
      var numbers = radii.map(function (value) { return Math.round((Number(value) || 0) * 10) / 10; });
      if (numbers[0] === numbers[1] && numbers[1] === numbers[2] && numbers[2] === numbers[3]) return numbers[0];
      return numbers.map(function (value) { return value + "px"; }).join(" ");
    }
    var radius = Number(node.cornerRadius);
    if (!isFinite(radius) || radius <= 0) return 0;
    return Math.round(radius * 10) / 10;
  }

  /* Artwork our flat renderer cannot draw from numbers alone: vectors,
     boolean shapes, lines, polygons, stars and elliptical arcs. Figma
     renders those to a picture, so the shape stays true. */
  /* Some Figma nodes never come back from the image endpoint: the boolean
     operations in this file (a simple plus icon among them) return null, and
     the full-board picture leaves the same hole. Their child vectors do carry
     fillGeometry, so the outline is rebuilt as inline SVG. UNION is the
     common case; SUBTRACT and INTERSECT use a mask so icons do not turn into
     solid blobs. */
  var svgSeq = 0;

  function affineOf(node) {
    var m = node && node.relativeTransform;
    if (m && m.length >= 2 && m[0] && m[1]) {
      return [
        [Number(m[0][0]) || 0, Number(m[0][1]) || 0, Number(m[0][2]) || 0],
        [Number(m[1][0]) || 0, Number(m[1][1]) || 0, Number(m[1][2]) || 0]
      ];
    }
    return [[1, 0, 0], [0, 1, 0]];
  }

  function affineMultiply(a, b) {
    return [
      [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1],
        a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2]],
      [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1],
        a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2]]
    ];
  }

  function matrixAttr(m) {
    return "matrix(" + [m[0][0], m[1][0], m[0][1], m[1][1], m[0][2], m[1][2]]
      .map(function (value) { return Math.round(value * 10000) / 10000; }).join(" ") + ")";
  }

  function geometrySvg(node) {
    var items = [];
    var fallback = solidPaint(node.fills);
    var rootId = node.id;
    function visit(current, matrix) {
      if (!current || current.visible === false) return;
      /* The root's own relativeTransform positions it in the parent; the
         layer box already does that. Applying it again would shift the
         artwork by the node's offset inside the frame. */
      var m = current.id === rootId ? matrix : affineMultiply(matrix, affineOf(current));
      var geoms = current.fillGeometry || [];
      if (geoms.length) {
        var d = geoms.map(function (g) { return String((g && g.path) || ""); }).filter(Boolean).join(" ");
        if (d) {
          var paint = solidPaint(current.fills) || fallback;
          items.push({
            d: d,
            matrix: m,
            fill: paint ? paint.hex : "#000000",
            rule: geoms[0] && geoms[0].windingRule === "EVENODD" ? "evenodd" : "nonzero"
          });
        }
      }
      (current.children || []).forEach(function (child) { visit(child, m); });
    }
    visit(node, [[1, 0, 0], [0, 1, 0]]);
    if (!items.length) return "";

    var color = fallback ? fallback.hex : items[0].fill;
    function paths(list, fill) {
      return list.map(function (item) {
        return '<path d="' + item.d + '" transform="' + matrixAttr(item.matrix) +
          '" fill="' + fill + '" fill-rule="' + item.rule + '"/>';
      }).join("");
    }
    var op = String(node.booleanOperation || "");
    if ((op === "SUBTRACT" || op === "INTERSECT") && items.length > 1) {
      var id = "yuntu-mask-" + (++svgSeq);
      var base = items[0];
      var rest = items.slice(1);
      if (op === "SUBTRACT") {
        return '<defs><mask id="' + id + '" maskUnits="userSpaceOnUse" x="-9999" y="-9999" width="99999" height="99999">' +
          '<rect x="-9999" y="-9999" width="99999" height="99999" fill="#FFFFFF"/>' +
          paths(rest, "#000000") + "</mask></defs>" +
          '<g mask="url(#' + id + ')">' + paths([base], color) + "</g>";
      }
      return '<defs><mask id="' + id + '" maskUnits="userSpaceOnUse" x="-9999" y="-9999" width="99999" height="99999">' +
        '<rect x="-9999" y="-9999" width="99999" height="99999" fill="#000000"/>' +
        paths(rest, "#FFFFFF") + "</mask></defs>" +
        '<g mask="url(#' + id + ')">' + paths([base], color) + "</g>";
    }
    return '<g fill="' + color + '">' + paths(items, color) + "</g>";
  }

  function isRasterNode(node) {
    if (!node) return false;
    if (RASTER_TYPES[node.type]) return true;
    if (node.type === "ELLIPSE" && node.arcData) {
      var sweep = Math.abs((Number(node.arcData.endingAngle) || 0) - (Number(node.arcData.startingAngle) || 0));
      return sweep > 0.001 && sweep < Math.PI * 2 - 0.001;
    }
    return false;
  }

  function borderOf(node) {
    var list = visiblePaints(node.strokes);
    var stop = null;
    for (var i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].type === "SOLID" && list[i].color) { stop = list[i]; break; }
    }
    if (!stop) return null;
    var color = colorOf(stop.color);
    if (!color) return null;
    if (stop.opacity != null) color.alpha *= Number(stop.opacity);
    var width = Number(node.strokeWeight) || 0;
    var style = node.strokeDashes && node.strokeDashes.length ? "dashed" : "solid";
    var sides = node.individualStrokeWeights;
    var sideValues = sides ? [Number(sides.top) || 0, Number(sides.right) || 0, Number(sides.bottom) || 0, Number(sides.left) || 0] : null;
    var uneven = sideValues && (sideValues[0] !== sideValues[1] || sideValues[1] !== sideValues[2] || sideValues[2] !== sideValues[3]);
    if (uneven) {
      return {
        width: 0,
        color: color,
        style: style,
        align: "center",
        sides: {
          top: Math.round(sideValues[0] * 10) / 10,
          right: Math.round(sideValues[1] * 10) / 10,
          bottom: Math.round(sideValues[2] * 10) / 10,
          left: Math.round(sideValues[3] * 10) / 10
        }
      };
    }
    if (!(width > 0) && sideValues && sideValues[0] > 0) width = sideValues[0];
    if (!(width > 0)) return null;
    return {
      width: Math.round(width * 10) / 10,
      color: color,
      style: style,
      /* Figma draws most strokes inside the shape, while a CSS border sits
         half in and half out of the box. */
      align: String(node.strokeAlign || "CENTER").toLowerCase()
    };
  }


  function textCaseCss(value) {
    if (value === "UPPER") return "uppercase";
    if (value === "LOWER") return "lowercase";
    if (value === "TITLE") return "capitalize";
    if (value === "SMALL_CAPS" || value === "SMALL_CAPS_FORCED") return "uppercase";
    return "";
  }

  function textDecorationCss(value) {
    if (value === "UNDERLINE") return "underline";
    if (value === "STRIKETHROUGH") return "line-through";
    return "";
  }

  function lineHeightOf(style, size) {
    var lineHeight = Number(style.lineHeightPx);
    if (!isFinite(lineHeight) || lineHeight <= 0) {
      var percent = Number(style.lineHeightPercent);
      if (isFinite(percent) && percent > 0) lineHeight = size * (percent / 100);
    }
    if (!isFinite(lineHeight) || lineHeight <= 0) lineHeight = Math.round(size * 1.4 * 10) / 10;
    return Math.round(lineHeight * 10) / 10;
  }

  function letterOf(style, size) {
    var letter = 0;
    if (style.letterSpacing != null) letter = Number(style.letterSpacing) || 0;
    else if (style.letterSpacingPercent != null) letter = size * (Number(style.letterSpacingPercent) / 100);
    return Math.round(letter * 10) / 10;
  }

  /* Text can mix styles inside one layer ("Get 50% off" with a bold number).
     Figma sends one base style plus per-character style ids, so the canvas
     can draw each run with its own weight, size or colour instead of forcing
     the whole line into the base style. */
  function textRuns(node, base) {
    var table = node.styleOverrideTable;
    var ids = node.characterStyleOverrides;
    if (!table || !ids || !ids.length) return null;
    var chars = String(node.characters || "").replace(/\r/g, "\n").split("");
    if (chars.length !== ids.length) return null;
    var used = {};
    ids.forEach(function (id) { used[Number(id) || 0] = true; });
    var distinct = Object.keys(used).filter(function (id) { return id !== "0"; });
    if (!distinct.length) return null;
    var out = [];
    var current = null;
    var buffer = "";
    var flush = function () {
      if (!buffer) return;
      out.push(Object.assign({ t: buffer }, current));
      buffer = "";
    };
    for (var i = 0; i < chars.length; i += 1) {
      var id = Number(ids[i]) || 0;
      if (!current || current.id !== id) {
        flush();
        current = runStyle(id, table[id], base);
      }
      buffer += chars[i];
    }
    flush();
    return out.length > 1 ? out : null;
  }

  function runStyle(id, override, base) {
    var style = override || {};
    var size = Number(style.fontSize) || base.size;
    return {
      id: id,
      size: Math.round(size * 10) / 10,
      weight: Number(style.fontWeight) || base.weight,
      family: style.fontFamily || base.family,
      lineHeight: lineHeightOf(style, size),
      letterSpacing: style.letterSpacing != null || style.letterSpacingPercent != null ? letterOf(style, size) : base.letterSpacing,
      textCase: textCaseCss(style.textCase) || base.textCase,
      decoration: textDecorationCss(style.textDecoration) || base.decoration,
      italic: style.fontStyle ? /italic/i.test(String(style.fontStyle)) : base.italic,
      color: base.color
    };
  }

  /* Figma only sends the font's name, not its bytes. A browser without that
     font silently substitutes another one, so text width/wrapping differs.
     Latin and CJK are probed apart, so a Latin-only font used on Chinese text
     also counts as missing (the CJK glyphs would come from the browser's own
     fallback, not from Figma's). Measuring widths cannot tell Chinese fonts
     apart - every Han glyph is one em wide, so SimSun, YaHei and a missing
     font all measure the same - so the sample is drawn twice instead, once
     with the named family and once with a family that cannot exist, and the
     pixels are compared through a few very different reference faces.
     Identical pixels through every reference mean the named family never took
     part in the drawing. */
  var fontCanvas = null;
  var fontProbeCache = {};
  var CJK_TEXT = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF\u3000-\u303F]/;
  var LATIN_TEXT = /[A-Za-z0-9]/;
  var PROBE_REFS = {
    latin: ["monospace", "serif", '"Times New Roman"'],
    cjk: ["monospace", '"SimSun"', '"Microsoft YaHei"', '"Songti SC"', '"Hiragino Sans"', '"Noto Sans CJK SC"']
  };
  var ABSENT_FAMILY = '"__yuntu_absent_font__"';

  function paintProbe(font, sample) {
    if (!fontCanvas) {
      fontCanvas = document.createElement("canvas");
      fontCanvas.width = 300;
      fontCanvas.height = 64;
    }
    var ctx = fontCanvas.getContext("2d");
    ctx.clearRect(0, 0, fontCanvas.width, fontCanvas.height);
    ctx.font = font;
    ctx.fillStyle = "#000";
    ctx.fillText(sample, 4, 52);
    return ctx.getImageData(0, 0, fontCanvas.width, fontCanvas.height).data;
  }

  function samePixels(a, b) {
    for (var i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function familyMissing(name, script) {
    if (!name || typeof document === "undefined") return false;
    var family = String(name).trim().replace(/^["']+|["']+$/g, "");
    if (!family) return false;
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|-apple-system|inherit)$/i.test(family)) return false;
    var key = family + "|" + script;
    if (Object.prototype.hasOwnProperty.call(fontProbeCache, key)) return fontProbeCache[key];
    try {
      var sample = script === "cjk" ? "云图设计字体" : "MWQ@#Rg0123";
      var refs = PROBE_REFS[script] || PROBE_REFS.latin;
      var used = false;
      for (var i = 0; i < refs.length; i += 1) {
        var withFamily = paintProbe('400 40px "' + family.replace(/"/g, "") + '", ' + refs[i], sample);
        var without = paintProbe("400 40px " + ABSENT_FAMILY + ", " + refs[i], sample);
        if (!samePixels(withFamily, without)) { used = true; break; }
      }
      fontProbeCache[key] = !used;
      return fontProbeCache[key];
    } catch (error) {
      return false;
    }
  }

  function styleMissingFont(style, content) {
    if (!style || !style.fontFamily) return false;
    if (CJK_TEXT.test(content) && familyMissing(style.fontFamily, "cjk")) return true;
    if (LATIN_TEXT.test(content) && familyMissing(style.fontFamily, "latin")) return true;
    return false;
  }

  /* A text node can mix styles; Figma reports the mixed runs through
     characterStyleOverrides. Any run whose font is absent makes the whole
     node worth replacing with Figma's own rendering. */
  function nodeNeedsTextImage(node) {
    var content = String(node.characters || "");
    if (!content.trim()) return false;
    /* Figma renders the node picture at its box; a shadow or blur can make
       the picture larger than the box, which would shift the glyphs. Those
       few layers keep the native (substituted) text instead. */
    var effects = node.effects;
    if (effects && effects.length) {
      for (var e = 0; e < effects.length; e += 1) {
        if (effects[e] && effects[e].visible !== false) return false;
      }
    }
    var base = node.style || {};
    if (styleMissingFont(base, content)) return true;
    var ids = node.characterStyleOverrides;
    var table = node.styleOverrideTable;
    if (!ids || !table) return false;
    var seen = {};
    for (var i = 0; i < ids.length; i += 1) {
      var id = Number(ids[i]) || 0;
      if (!id || seen[id]) continue;
      seen[id] = true;
      var override = table[id];
      if (override && override.fontFamily && override.fontFamily !== base.fontFamily &&
        styleMissingFont(override, content)) return true;
    }
    return false;
  }

  /* Which families the file actually uses, and whether they appear in Latin
     or Chinese text. The import report uses this to list fonts this computer
     does not have, so the handoff CSS can carry a usable fallback. */
  function collectFontUsage(node, out) {
    if (!node || node.visible === false) return;
    if (node.type === "TEXT" && node.style && node.style.fontFamily) {
      var family = String(node.style.fontFamily).trim();
      if (family) {
        var usage = out[family] || (out[family] = { cjk: false, latin: false });
        var content = String(node.characters || "");
        if (CJK_TEXT.test(content)) usage.cjk = true;
        if (LATIN_TEXT.test(content)) usage.latin = true;
      }
    }
    (node.children || []).forEach(function (child) { collectFontUsage(child, out); });
  }

  function textLayer(node, box) {
    if (!node || !node.characters) return null;
    var content = String(node.characters).replace(/\r/g, "\n");
    if (!content.trim()) return null;
    var style = node.style || {};
    var size = Number(style.fontSize) || 14;
    var lineHeight = lineHeightOf(style, size);
    var weight = Number(style.fontWeight) || 400;
    if (!isFinite(weight)) weight = 400;
    var color = solidPaint(node.fills) || { hex: "#1F2126", alpha: 1 };
    var alignMap = { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" };
    var alignVMap = { TOP: "top", CENTER: "center", BOTTOM: "bottom" };
    var base = {
      content: content,
      family: style.fontFamily || "PingFang SC",
      size: Math.round(size * 10) / 10,
      weight: weight,
      lineHeight: lineHeight,
      letterSpacing: letterOf(style, size),
      color: color,
      align: alignMap[style.textAlignHorizontal] || "left",
      alignV: alignVMap[style.textAlignVertical] || "top",
      textCase: textCaseCss(style.textCase),
      decoration: textDecorationCss(style.textDecoration),
      nowrap: node.textAutoResize === "WIDTH_AND_HEIGHT",
      italic: /italic/i.test(String(style.fontStyle || ""))
    };
    var runs = textRuns(node, base);
    if (runs) base.runs = runs;
    if (node.textTruncation === "ENDING") base.clamp = Math.max(1, Number(node.maxLines) || 1);
    return base;
  }


  function parseLink(raw) {
    var text = String(raw == null ? "" : raw).trim();
    if (!text) throw new Error("请先粘贴 Figma 文件链接");
    if (/^(www\.)?figma\.com\//i.test(text)) text = "https://" + text;
    var url;
    try {
      url = new URL(text);
    } catch (error) {
      throw new Error("这不是一个完整的链接，请粘贴以 https://www.figma.com/ 开头的地址");
    }
    if (!/(^|\.)figma\.com$/i.test(url.hostname)) {
      throw new Error("请粘贴 Figma 文件链接（www.figma.com/design/… 或 /file/…）");
    }
    var parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "files" && (parts[1] === "project" || parts[1] === "team")) {
      throw new Error("这是 Figma 的项目／团队地址：请先打开具体文件，再复制 /design/ 开头的文件地址");
    }
    var kindIndex = -1;
    var kinds = ["design", "file", "proto", "board", "slides"];
    for (var i = 0; i < parts.length; i += 1) {
      if (kinds.indexOf(parts[i]) > -1) { kindIndex = i; break; }
    }
    if (kindIndex < 0) {
      throw new Error("链接里没有文件标识，请打开具体文件后复制地址");
    }
    var key = parts[kindIndex + 1] || "";
    if (!/^[A-Za-z0-9]{8,}$/.test(key)) {
      throw new Error("链接里的文件标识不完整，请重新复制 Figma 地址");
    }
    var nodeId = url.searchParams.get("node-id") || "";
    if (nodeId.indexOf("%3A") > -1) nodeId = decodeURIComponent(nodeId);
    if (nodeId) nodeId = nodeId.replace("-", ":");
    /* Figma puts node-id=0:1 on file links when a page (not a frame) is
       selected. Figma pages are not boards: importing one used to produce
       zero artboards, so a page selection means "the whole file". */
    var nodeIdPage = /^0:\d+$/.test(nodeId);
    /* Branch links put the branch key in the path:
       /design/FILEKEY/branch/BRANCHKEY/File-Name */
    var branch = url.searchParams.get("branch-id") || "";
    if (!branch && parts[kindIndex + 2] === "branch" && parts[kindIndex + 3]) {
      branch = parts[kindIndex + 3];
    }
    return {
      key: key,
      nodeId: nodeId,
      nodeIdPage: nodeIdPage,
      branch: branch,
      origin: url.origin + url.pathname,
      url: url.toString()
    };
  }

  async function apiGet(path, token, what, timeoutMs) {
    if (!token) {
      throw new Error("缺少 Figma 访问令牌。Figma 只允许用令牌读取文件数据，请在下方填写一次，之后会记住。");
    }
    var response;
    var controller = timeoutMs ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs) : 0;
    try {
      response = await fetch(API + path, {
        method: "GET",
        headers: { "X-Figma-Token": token },
        signal: controller ? controller.signal : undefined
      });
    } catch (error) {
      if (controller && controller.signal.aborted) throw new Error((what || "Figma 数据") + "读取超时，请稍后重试");
      throw new Error("连接不上 Figma，请检查网络后重试");
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (response.status === 403) {
      throw new Error((what || "这个文件") + "无法读取：请确认文件已分享给令牌所属账号，且令牌有 file_content:read 权限");
    }
    if (response.status === 404) {
      throw new Error("Figma 找不到这个文件：链接可能已失效，或令牌所属账号没有权限");
    }
    if (response.status === 429) {
      throw new Error("Figma 暂时限制了请求频率，请等一分钟再试");
    }
    if (!response.ok) {
      throw new Error("Figma 返回 " + response.status + "，暂时无法读取这个文件");
    }
    try {
      return await response.json();
    } catch (error) {
      throw new Error("Figma 返回的数据无法解析，请稍后重试");
    }
  }

  function nodeBox(node) {
    var box = node && (node.absoluteBoundingBox || node.absoluteRenderBounds);
    if (!box || !isFinite(box.x) || !isFinite(box.y)) return null;
    return {
      x: Number(box.x) || 0,
      y: Number(box.y) || 0,
      w: Math.max(1, Number(box.width) || 1),
      h: Math.max(1, Number(box.height) || 1)
    };
  }

  /* Rotation relative to the parent, read from the node's own transform so
     the sign matches CSS. Figma's bounding box of a rotated layer is the
     axis-aligned box around it, not the layer itself. */
  function localAngle(node) {
    var matrix = node && node.relativeTransform;
    if (matrix && matrix.length >= 2 && matrix[0] && matrix[1]) {
      var a = Number(matrix[0][0]);
      var b = Number(matrix[1][0]);
      var c = Number(matrix[0][1]);
      var d = Number(matrix[1][1]);
      /* A mirrored layer has a negative determinant; turning it would be
         worse than leaving it as the axis-aligned box. */
      if (isFinite(a) && isFinite(b) && (Math.abs(a) > 0.0001 || Math.abs(b) > 0.0001) && (a * d - b * c) > 0) {
        return Math.atan2(b, a) * 180 / Math.PI;
      }
      return 0;
    }
    var rotation = Number(node && node.rotation);
    return isFinite(rotation) ? rotation : 0;
  }

  function unrotatedSize(node, angle, box) {
    var size = node && node.size;
    if (size && isFinite(size.x) && isFinite(size.y) && size.x > 0.5 && size.y > 0.5) {
      return { w: Number(size.x), h: Number(size.y) };
    }
    var rad = Math.abs(angle) * Math.PI / 180;
    var c = Math.abs(Math.cos(rad));
    var s = Math.abs(Math.sin(rad));
    var den = c * c - s * s;
    if (Math.abs(den) < 0.08) return null;
    var w = Math.abs((box.w * c - box.h * s) / den);
    var h = Math.abs((box.h * c - box.w * s) / den);
    if (!isFinite(w) || !isFinite(h) || w < 0.5 || h < 0.5) return null;
    return { w: w, h: h };
  }

  /* Board-relative box plus rotation. A layer turned 12° keeps its true
     unrotated size and turns around its centre, so badges, stickers and
     slanted labels land where Figma draws them. */
  function geomOf(node, ctx, angle) {
    var box = nodeBox(node);
    if (!box) return null;
    var total = (angle || 0) + localAngle(node);
    var geometry = {
      x: box.x - ctx.frame.x,
      y: box.y - ctx.frame.y,
      w: box.w,
      h: box.h,
      angle: total,
      rotate: 0
    };
    if (Math.abs(total) % 360 > 0.2) {
      var size = unrotatedSize(node, total, box);
      if (size) {
        geometry.w = size.w;
        geometry.h = size.h;
        geometry.x = box.x + box.w / 2 - size.w / 2 - ctx.frame.x;
        geometry.y = box.y + box.h / 2 - size.h / 2 - ctx.frame.y;
        geometry.rotate = Math.round(total * 100) / 100;
      }
    }
    return geometry;
  }


  function addFrames(list, pageName, boards) {
    (list || []).forEach(function (node) {
      if (!node || node.visible === false) return;
      if (node.type === "FRAME" && !node.isComponentSet) {
        boards.push({ node: node, page: pageName });
      } else if (node.type === "COMPONENT" || node.type === "INSTANCE") {
        boards.push({ node: node, page: pageName });
      } else if (node.type === "SECTION" || node.type === "GROUP") {
        addFrames(node.children, pageName, boards);
      }
    });
  }

  function collectBoardNodes(root, wantedNodeId) {
    var boards = [];
    var pages = root && root.document && root.document.children ? root.document.children : [];
    if (wantedNodeId) {
      pages.forEach(function (page) {
        if (page.id === wantedNodeId) addFrames(page.children, page.name, boards);
      });
      return boards;
    }
    pages.forEach(function (page) {
      if (!page || page.type !== "CANVAS") return;
      if (/^internal/i.test(String(page.name || ""))) return;
      addFrames(page.children, page.name, boards);
    });
    if (!boards.length) {
      pages.forEach(function (page) {
        (page.children || []).forEach(function (node) {
          if (!node || node.visible === false) return;
          if (["COMPONENT", "COMPONENT_SET", "GROUP", "INSTANCE"].indexOf(node.type) > -1) {
            boards.push({ node: node, page: page.name });
          }
        });
      });
    }
    return boards;
  }

  function pageOfNode(root, nodeId) {
    var pages = root && root.document && root.document.children ? root.document.children : [];
    for (var i = 0; i < pages.length; i += 1) {
      if (pages[i].id === nodeId) return pages[i];
    }
    return null;
  }

  function depthList(node, depth, parent, alpha, out, ctx, angle) {
    if (!node || node.visible === false) return;
    if (ctx.count >= ctx.max) { ctx.truncated = true; return; }
    if (node.type === "SLICE") return;
    var geometry = geomOf(node, ctx, angle);
    if (!geometry) return;

    var x = Math.round(geometry.x * 100) / 100;
    var y = Math.round(geometry.y * 100) / 100;
    var w = Math.round(geometry.w * 100) / 100;
    var h = Math.round(geometry.h * 100) / 100;
    if (w <= 0 || h <= 0) return;
    var ownAlpha = node.opacity == null ? 1 : Number(node.opacity);
    if (!isFinite(ownAlpha)) ownAlpha = 1;
    var nextAngle = geometry.angle;

    /* A Figma mask clips the following siblings in its parent. The flat
       renderer wraps everything deeper than a clip layer, so the clip goes
       half a level above the mask and the mask stays visible inside it. */
    if (node.isMask && parent != null) {
      var maskId = node.id;
      var maskRasterId = "";
      if (!ctx.rasterIds.has(maskId) && ctx.rasterIds.size < MAX_RASTERS) ctx.rasterIds.add(maskId);
      if (ctx.rasterIds.has(maskId)) maskRasterId = maskId;
      out.push({
        kind: "clip",
        clipId: "mask-" + maskId,
        clipBox: { x: x, y: y, w: w, h: h, radius: radiusOf(node) },
        x: x,
        y: y,
        w: w,
        h: h,
        radius: radiusOf(node),
        depth: depth - 0.5,
        parent: parent,
        maskSrc: "",
        rasterId: maskRasterId
      });
      ctx.count += 1;
    }

    var common = {
      x: x,
      y: y,
      w: w,
      h: h,
      depth: depth,
      parent: parent,
      figmaId: node.id || "",
      clipId: null,
      clipBox: null,
      opacity: Math.round(ownAlpha * alpha * 1000) / 1000,
      blend: blendCss(node.blendMode)
    };
    if (geometry.rotate) common.rotate = geometry.rotate;
    var type = String(node.type || "");
    var paints = fillList(node, w, h);
    var image = imagePaint(node.fills);
    var fill = solidPaint(node.fills);
    var gradient = gradientCss(node.fills, w, h);
    var shadow = shadowCss(node.effects);
    var filter = blurCss(node.effects);
    var backdrop = backdropCss(node.effects);
    var border = borderOf(node);
    var radius = radiusOf(node);
    var text = type === "TEXT" ? textLayer(node, nodeBox(node)) : null;
    var isRaster = isRasterNode(node);
    var stack = paints.length > 1 ? paints : null;

    if (text) {
      out.push(Object.assign({
        name: node.name || "文本",
        kind: "text",
        text: text,
        textSrc: ctx.textImages && ctx.textImages.get(node.id) ? ctx.textImages.get(node.id) : "",
        fixed: !text.nowrap,
        fill: null
      }, common));
      ctx.count += 1;
      return;
    }

    if (isRaster) {
      var id = node.id;
      var art = geometrySvg(node);
      var artSize = node.size || {};
      if (!ctx.rasterIds.has(id) && ctx.rasterIds.size < MAX_RASTERS) ctx.rasterIds.add(id);
      out.push(Object.assign({
        name: node.name || "矢量",
        kind: "vector",
        src: "",
        rasterId: ctx.rasterIds.has(id) ? id : "",
        svg: art,
        vw: Number(artSize.x) || w,
        vh: Number(artSize.y) || h,
        overlay: type === "BOOLEAN_OPERATION" && Boolean(art),
        fit: "fill",
        radius: 0,
        fill: null,
        border: null,
        shadow: shadow || null,
        filter: filter || ""
      }, common));
      ctx.count += 1;
      return;
    }

    var children = node.children || [];
    var isGroup = !!GROUP_TYPES[type];
    var isShape = type === "RECTANGLE" || type === "ROUNDED_RECTANGLE" || type === "ELLIPSE" || type === "REGULAR_POLYGON";

    if (isGroup) {
      var groupIndex = parent;
      if (type !== "SECTION") {
        out.push(Object.assign({
          name: node.name || "分组",
          kind: "group",
          fill: fill,
          gradient: gradient,
          fills: stack,
          src: "",
          imageRef: image ? image.ref : "",
          fit: image ? fitOf(image.scaleMode) : "cover",
          img: null,
          radius: radius,
          border: border,
          shadow: shadow || null,
          filter: filter || "",
          backdrop: backdrop || "",
          clipContent: !!node.clipsContent
        }, common));
        groupIndex = out.length - 1;
        ctx.count += 1;
      }
      /* Frames in Figma clip their content by default. The flat renderer
         needs a clip wrapper of its own, placed after the frame so only its
         children fall inside it and its siblings stay on top. */
      if (node.clipsContent && type !== "SECTION" && children.length) {
        out.push({
          kind: "clip",
          clipId: "frame-" + node.id,
          clipBox: { x: x, y: y, w: w, h: h, radius: radius },
          x: x,
          y: y,
          w: w,
          h: h,
          radius: radius,
          rotate: geometry.rotate,
          depth: depth,
          parent: groupIndex,
          maskSrc: "",
          rasterId: ""
        });
        ctx.count += 1;
      }
      children.forEach(function (child) {
        depthList(child, depth + 1, groupIndex, alpha * ownAlpha, out, ctx, nextAngle);
      });
      return;
    }

    if (isShape || children.length === 0) {
      if (!fill && !gradient && !image && !border && !shadow && !backdrop) return;
      out.push(Object.assign({
        name: node.name || (isShape ? "形状" : "图层"),
        kind: image && children.length === 0 ? "image" : "shape",
        fill: fill,
        gradient: gradient,
        fills: stack,
        src: "",
        imageRef: image ? image.ref : "",
        fit: image ? fitOf(image.scaleMode) : "cover",
        img: image && image.transform ? matrixOf(image.transform) : null,
        radius: radius,
        border: border,
        shadow: shadow || null,
        filter: filter || "",
        backdrop: backdrop || ""
      }, common));
      ctx.count += 1;
      parent = out.length - 1;
    }
    if (children.length) {
      children.forEach(function (child) {
        depthList(child, depth + 1, parent, alpha * ownAlpha, out, ctx, nextAngle);
      });
    }
  }

  function matrixOf(transform) {
    if (!transform) return null;
    if (Array.isArray(transform) && transform.length >= 6) {
      return { m00: transform[0], m01: transform[1], m02: transform[2], m10: transform[3], m11: transform[4], m12: transform[5] };
    }
    if (transform.length >= 2) {
      return {
        m00: Number(transform[0][0]) || 1,
        m01: Number(transform[0][1]) || 0,
        m02: Number(transform[0][2]) || 0,
        m10: Number(transform[1][0]) || 0,
        m11: Number(transform[1][1]) || 1,
        m12: Number(transform[1][2]) || 0
      };
    }
    return null;
  }

  function collectImageRefs(node, out) {
    if (!node) return;
    visiblePaints(node.fills).forEach(function (paint) {
      if (paint.type === "IMAGE" && paint.imageRef) out.add(paint.imageRef);
    });
    (node.children || []).forEach(function (child) { collectImageRefs(child, out); });
  }

  function toDesign(file, entryNodes, options) {
    options = options || {};
    var rasterMap = options.raster || new Map();
    var imageMap = options.images || new Map();
    var previews = options.previews || new Map();
    var artboards = [];
    var truncatedBoards = 0;
    var layerTotal = 0;
    var textTotal = 0;

    entryNodes.forEach(function (entry) {
      var frame = entry.node;
      var box = nodeBox(frame);
      if (!box) return;
      var bgFill = solidPaint(frame.fills);
      var bgGradient = gradientCss(frame.fills, box.w, box.h);
      var bgImage = imagePaint(frame.fills);
      var bgStack = fillList(frame, box.w, box.h);
      var layers = [{
        name: (frame.name || "画板") + " 背景",
        kind: "shape",
        x: 0,
        y: 0,
        w: Math.round(box.w * 100) / 100,
        h: Math.round(box.h * 100) / 100,
        depth: 1,
        parent: null,
        clipId: null,
        clipBox: null,
        fill: bgFill || { hex: "#FFFFFF", alpha: 1 },
        gradient: bgGradient,
        fills: bgStack.length > 1 ? bgStack : null,
        src: "",
        imageRef: bgImage ? bgImage.ref : "",
        fit: bgImage ? fitOf(bgImage.scaleMode) : "cover",
        radius: radiusOf(frame),
        border: borderOf(frame),
        shadow: shadowCss(frame.effects) || null,
        opacity: 1
      }];
      var ctx = {
        frame: box,
        count: 0,
        max: MAX_LAYERS,
        rasterIds: new Set(),
        imageRefs: new Set(),
        textImages: options.textImages || new Map(),
        truncated: false
      };
      (frame.children || []).forEach(function (child) {
        depthList(child, 2, 0, 1, layers, ctx, 0);
      });
      if (ctx.truncated) truncatedBoards += 1;

      /* A board whose figures could not all be fetched is completed with a
         Figma-rendered picture behind its native layers, so the person never
         sees half a design with silent holes in it. */
      var incomplete = ctx.truncated;
      layers.forEach(function (layer) {
        if (layer.kind === "clip") {
          if (layer.rasterId && rasterMap.has(layer.rasterId)) layer.maskSrc = rasterMap.get(layer.rasterId);
          else if (layer.rasterId) incomplete = true;
          delete layer.imageRef;
          delete layer.rasterId;
          return;
        }
        if (layer.fills) {
          layer.fills.forEach(function (fill) {
            if (!fill.image) return;
            var url = imageMap.get(fill.image.ref);
            if (url) fill.image.src = url;
            else incomplete = true;
            fill.image.ref = "";
          });
        }
        if (layer.src || layer.imageRef) {
          var ref = layer.imageRef ? imageMap.get(layer.imageRef) : "";
          if (ref) layer.src = ref;
          else if (layer.imageRef && !layer.fill && !layer.gradient && layer.kind === "image") {
            /* keep the layer selectable even when the fill cannot be fetched */
            layer.fill = { hex: "#F3F5F9", alpha: 1 };
            incomplete = true;
          } else if (layer.imageRef) {
            incomplete = true;
          }
        }
        if (layer.rasterId && rasterMap.has(layer.rasterId)) {
          layer.src = rasterMap.get(layer.rasterId);
          /* The picture already has this artwork, so an SVG copy on top of
             it would paint the same icon twice. */
          if (layer.overlay) layer.overlay = false;
        } else if (layer.rasterId) {
          if (!layer.svg) incomplete = true;
        }
        if (layer.kind === "vector" && !layer.src && !layer.svg) incomplete = true;
        delete layer.imageRef;
        delete layer.rasterId;
        if (layer.kind === "text") textTotal += 1;
      });
      layerTotal += layers.length;
      var preview = previews.get(frame.id) || "";
      var previewScale = preview ? Math.min(1, 2600 / Math.max(box.w, box.h)) : 0;
      if (preview && layers[0] && layers[0].kind === "shape") {
        /* The picture already contains the frame background. */
        layers[0].fill = null;
        layers[0].gradient = "";
        layers[0].src = "";
        layers[0].opacity = 0;
      }
      artboards.push({
        name: frame.name || "Figma 画板",
        page: entry.page || "",
        figmaId: frame.id || "",
        incomplete: Boolean(incomplete) && !preview,
        previewSrc: preview,
        previewWidth: preview ? Math.max(1, Math.round(box.w * previewScale)) : 0,
        previewHeight: preview ? Math.max(1, Math.round(box.h * previewScale)) : 0,
        width: Math.max(1, Math.round(box.w)),
        height: Math.max(1, Math.round(box.h)),
        background: bgFill ? bgFill.hex : "#FFFFFF",
        backgroundImage: bgGradient || "",
        imageSrc: "",
        layers: layers,
        palette: []
      });
    });

    var withPreview = artboards.filter(function (board) { return board.previewSrc; }).length;
    var notes = [
      artboards.length + " 张画板，" + layerTotal + " 个图层" + (textTotal ? "，" + textTotal + " 个文字层" : ""),
      "颜色、字体、圆角、描边与阴影取自 Figma 文件数据"
    ];
    if (withPreview) {
      notes.push(withPreview + " 张画板以 Figma 原图铺底，和 Figma 显示一致；图层仍可选中、测量、切图");
    }
    if (withPreview < artboards.length) {
      notes.push((artboards.length - withPreview) + " 张画板没取到原图，按图层重绘");
    }
    if (truncatedBoards) notes.push(truncatedBoards + " 张超长画板只保留了前面一部分图层");
    if (options.skippedBoards) notes.push("文件里还有 " + options.skippedBoards + " 张画板未导入，可用画板链接单独导入");

    return {
      name: options.name || "Figma 文件",
      format: "figma",
      render: "layers",
      imageSrc: "",
      sourceUrl: options.url || "",
      warnings: notes.join("；"),
      artboards: artboards
    };
  }

  function encodedIds(ids) {
    return ids.map(function (id) { return encodeURIComponent(id); }).join(",");
  }

  function withBranch(path, branch) {
    if (!branch) return path;
    return path + (path.indexOf("?") > -1 ? "&" : "?") + "branch_id=" + encodeURIComponent(branch);
  }

  async function fetchBoardNodes(link, candidates, token, onStep, skipped) {
    var entryNodes = [];
    var chunks = [];
    for (var i = 0; i < candidates.length; i += 24) chunks.push(candidates.slice(i, i + 24));
    for (var c = 0; c < chunks.length; c += 1) {
      if (onStep) onStep("正在读取画板 " + (c + 1) + " / " + chunks.length, 0.12 + (c / chunks.length) * 0.3);
      var ids = chunks[c].map(function (entry) { return entry.node.id; });
      var response = await apiGet(withBranch("/files/" + link.key + "/nodes?ids=" + encodedIds(ids) + "&geometry=paths", link.branch), token, "画板");
      chunks[c].forEach(function (entry) {
        var hit = response && response.nodes && response.nodes[entry.node.id];
        if (hit && hit.document) entryNodes.push({ node: hit.document, page: entry.page });
      });
    }
    return { entries: entryNodes, skipped: skipped || 0 };
  }

  function uniqueCandidates(candidates) {
    var seen = {};
    return (candidates || []).filter(function (entry) {
      if (!entry || !entry.node || seen[entry.node.id]) return false;
      seen[entry.node.id] = true;
      return true;
    });
  }

  async function fetchBoards(link, token, onStep) {
    var name = "Figma 文件";
    var entryNodes = [];
    var skipped = 0;
    var importedPage = false;
    var fileMeta = await apiGet(withBranch("/files/" + link.key + "?depth=2", link.branch), token, "Figma 文件");
    if (fileMeta && fileMeta.name) name = fileMeta.name;
    if (onStep) onStep("已读取文件信息", 0.08);

    var pageForNode = pageOfNode(fileMeta, link.nodeId);
    var pageName = pageForNode ? pageForNode.name : "";

    /* No node-id, or a page selected, means the whole file. A node id that
       merely looks like "0:123" is not enough: this file's boards start at
       0:1048, so the real node type decides below. */
    if (!link.nodeId || pageForNode) {
      var all = [];
      if (pageForNode) {
        importedPage = true;
        addFrames(pageForNode.children, pageName, all);
        if (!all.length) all = collectBoardNodes(fileMeta, "");
      } else {
        all = collectBoardNodes(fileMeta, "");
      }
      all = uniqueCandidates(all);
      if (!all.length) throw new Error("这个 Figma 文件里还没有画板，请先在 Figma 里建一个画板");
      skipped = Math.max(0, all.length - MAX_BOARDS);
      if (skipped) all = all.slice(0, MAX_BOARDS);
      entryNodes = (await fetchBoardNodes(link, all, token, onStep, skipped)).entries;
    } else {
      if (onStep) onStep("正在读取选中的画板", 0.12);
      var single = await apiGet(withBranch("/files/" + link.key + "/nodes?ids=" + encodedIds([link.nodeId]) + "&geometry=paths", link.branch), token, "选中的画板");
      var found = single && single.nodes && single.nodes[link.nodeId];
      if (!found || !found.document) throw new Error("链接里的画板不存在，可能已被删除或移动");
      var doc = found.document;
      var types = String(doc.type || "");

      if (types === "CANVAS" || types === "DOCUMENT") {
        /* A page: import the boards inside it, or the rest of the file. */
        importedPage = true;
        var inPage = [];
        addFrames(doc.children, doc.name || pageName, inPage);
        if (!inPage.length) inPage = collectBoardNodes(fileMeta, "");
        inPage = uniqueCandidates(inPage);
        if (!inPage.length) throw new Error("这个 Figma 页面里还没有画板，请选中一张画板后再复制链接");
        skipped = Math.max(0, inPage.length - MAX_BOARDS);
        if (skipped) inPage = inPage.slice(0, MAX_BOARDS);
        entryNodes = (await fetchBoardNodes(link, inPage, token, onStep, skipped)).entries;
      } else if (types === "SECTION" || types === "GROUP") {
        /* A selected section/group holds boards: take each board instead of
           flattening all of them into one oversized artboard. */
        var inner = [];
        addFrames(doc.children, pageName, inner);
        inner = uniqueCandidates(inner);
        if (inner.length) {
          entryNodes = inner;
        } else if (nodeBox(doc)) {
          entryNodes = [{ node: doc, page: pageName }];
        }
        if (!entryNodes.length) {
          entryNodes = (await fetchBoardNodes(link, uniqueCandidates(collectBoardNodes(fileMeta, "")), token, onStep, 0)).entries;
        }
      } else if (types === "FRAME" || types === "COMPONENT" || types === "INSTANCE" || types === "COMPONENT_SET") {
        entryNodes = [{ node: doc, page: pageName }];
      } else {
        /* A text/shape layer was selected when the address was copied:
           show the file's boards instead of one floating layer. */
        var fallback = uniqueCandidates(collectBoardNodes(fileMeta, ""));
        if (!fallback.length && nodeBox(doc)) fallback = [{ node: doc, page: pageName }];
        if (!fallback.length) throw new Error("链接选中了一个图层，但文件里没有可显示的画板");
        skipped = Math.max(0, fallback.length - MAX_BOARDS);
        if (skipped) fallback = fallback.slice(0, MAX_BOARDS);
        entryNodes = (await fetchBoardNodes(link, fallback, token, onStep, skipped)).entries;
      }
    }
    return { name: name, entries: entryNodes, fileMeta: fileMeta, skipped: skipped, page: importedPage };
  }

  async function fetchImages(link, refs, token, onStep) {
    var map = new Map();
    if (!refs.size) return map;
    if (onStep) onStep("正在取回 " + refs.size + " 张图片", 0.5);
    var response = await apiGet(withBranch("/files/" + link.key + "/images", link.branch), token, "图片");
    var table = (response && response.meta && response.meta.images) || {};
    refs.forEach(function (ref) {
      if (table[ref]) map.set(ref, table[ref]);
    });
    return map;
  }

  async function fetchRasters(link, ids, token, onStep, phase) {
    var map = new Map();
    if (!ids.length) return map;
    var start = phase && isFinite(phase.start) ? phase.start : 0.55;
    var span = phase && isFinite(phase.span) ? phase.span : 0.35;
    var label = (phase && phase.label) || "图标";
    var batches = [];
    for (var i = 0; i < ids.length; i += RASTER_BATCH) batches.push(ids.slice(i, i + RASTER_BATCH));
    for (var b = 0; b < batches.length; b += 1) {
      if (onStep) onStep("正在渲染" + label + " " + (b + 1) + " / " + batches.length, start + (b / batches.length) * span);
      try {
        var response = await apiGet(withBranch("/images/" + link.key + "?format=png&scale=2&ids=" + encodedIds(batches[b]), link.branch), token, label);
        var table = (response && response.images) || {};
        Object.keys(table).forEach(function (id) {
          if (table[id]) map.set(id, table[id]);
        });
      } catch (error) {
        /* A raster batch failing should not throw away the whole import. */
        if (b === 0 && onStep) onStep(label + "渲染失败，改用可测量的矢量图层", start + span);
      }
    }
    return map;
  }

  async function fetchBoardRenders(link, ids, token, onStep, phase) {
    var map = new Map();
    if (!ids.length) return map;
    var start = phase && isFinite(phase.start) ? phase.start : 0.44;
    var span = phase && isFinite(phase.span) ? phase.span : 0.22;
    var batches = [];
    for (var i = 0; i < ids.length; i += 24) batches.push(ids.slice(i, i + 24));
    for (var b = 0; b < batches.length; b += 1) {
      if (onStep) onStep("正在渲染画板原图 " + (b + 1) + " / " + batches.length, start + (b / batches.length) * span);
      try {
        var response = await apiGet(withBranch("/images/" + link.key + "?format=png&scale=1&ids=" + encodedIds(batches[b]), link.branch), token, "画板原图");
        var table = (response && response.images) || {};
        Object.keys(table).forEach(function (id) {
          if (table[id]) map.set(id, table[id]);
        });
      } catch (error) {
        /* A failed batch leaves those boards on the native layer fallback. */
      }
    }
    return map;
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsDataURL(blob);
    });
  }

  async function shrink(blob, maxDim, mime, quality) {
    try {
      var bitmap = await createImageBitmap(blob);
      var scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      var context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (bitmap.close) bitmap.close();
      var type = mime || (blob.type === "image/png" ? "image/png" : "image/webp");
      return canvas.toDataURL(type, quality == null ? 0.92 : quality);
    } catch (error) {
      return null;
    }
  }

  /* Downloads run a few at a time: a big Figma file can need thousands of
     pictures, and one-after-another made the import wait minutes. The budget
     is now a ceiling shared by every call (see `spent`), so images, vector
     artwork and text pictures together still fit the 48 MB a design may be. */
  async function embed(urls, budget, spent, options) {
    var out = new Map();
    var used = spent ? spent.used : 0;
    var maxDim = (options && options.maxDim) || MAX_IMAGE_DIM;
    var mime = options && options.mime;
    var quality = options && options.quality;
    var concurrency = options && options.concurrency ? options.concurrency : 4;
    var timeout = options && options.timeout ? options.timeout : 30000;
    var list = Array.from(urls.keys());
    var cursor = 0;
    var done = 0;
    async function worker() {
      while (cursor < list.length) {
        var key = list[cursor];
        cursor += 1;
        var url = urls.get(key);
        if (!url) continue;
        var value = url;
        if (used < budget && /^https?:/i.test(url)) {
          var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
          var timer = controller ? setTimeout(function () { controller.abort(); }, timeout) : 0;
          try {
            var response = await fetch(url, { mode: "cors", signal: controller ? controller.signal : undefined });
            if (response.ok) {
              var blob = await response.blob();
              if (used + blob.size < budget) {
                var smaller = await shrink(blob, maxDim, mime, quality);
                if (smaller && (smaller.length < blob.size * 1.6 || mime)) {
                  value = smaller;
                  used += smaller.length;
                }
              }
            }
          } catch (error) {
            /* Keep the signed URL; it renders even if it cannot be read back. */
          } finally {
            if (timer) clearTimeout(timer);
          }
        }
        out.set(key, value);
        done += 1;
        if (options && options.onProgress) options.onProgress(done, list.length);
      }
    }
    var workers = Math.min(concurrency, list.length);
    var running = [];
    for (var w = 0; w < workers; w += 1) running.push(worker());
    await Promise.all(running);
    if (spent) spent.used = used;
    return out;
  }

  async function parse(rawLink, token, onStep) {
    var link = parseLink(rawLink);
    if (!token) {
      throw new Error("Figma 需要一次访问令牌才能读取文件数据。请在「Figma 访问令牌」里粘贴令牌，只保存在本机。");
    }
    if (onStep) onStep("正在连接 Figma", 0.02);
    var fetched = await fetchBoards(link, token, onStep);
    if (!fetched.entries.length) throw new Error("没有读到可导入的画板");
    var fontUsage = {};
    fetched.entries.forEach(function (entry) { collectFontUsage(entry.node, fontUsage); });
    var spent = { used: 0 };

    /* Every board is shown as Figma's own render, the way the original
       product does it. The REST layer tree cannot describe everything (the
       image endpoint returns null for boolean nodes, fonts are only names),
       so a picture is the only faithful reference; the layers stay in the
       DOM for selection, measuring and slicing. Boards whose render fails
       fall back to the native layer pipeline below. */
    if (onStep) onStep("正在渲染画板原图", 0.44);
    var boardIds = fetched.entries.map(function (entry) { return entry.node.id; }).filter(Boolean);
    var boardRenders = await fetchBoardRenders(link, boardIds, token, onStep, { start: 0.44, span: 0.2 });
    var boardImages = await embed(boardRenders, MAX_EMBED_BYTES * 0.62, spent, {
      maxDim: 2600,
      mime: "image/webp",
      quality: 0.92,
      concurrency: 16,
      timeout: 120000,
      onProgress: function (done, total) {
        if (onStep) onStep("正在下载画板原图 " + done + " / " + total, 0.64 + (done / Math.max(1, total)) * 0.1);
      }
    });
    /* A slow connection can abort a picture mid-download; try those once more
       before giving up on the board. */
    var retry = new Map();
    boardImages.forEach(function (value, id) {
      if (value && /^https?:/i.test(value)) retry.set(id, value);
    });
    if (retry.size) {
      if (onStep) onStep("正在重试 " + retry.size + " 张画板原图", 0.74);
      var retried = await embed(retry, MAX_EMBED_BYTES * 0.62, spent, {
        maxDim: 2600,
        mime: "image/webp",
        quality: 0.92,
        concurrency: 8,
        timeout: 120000
      });
      retried.forEach(function (value, id) { boardImages.set(id, value); });
    }
    var previews = new Map();
    var remotePreviews = 0;
    boardImages.forEach(function (value, id) {
      if (!value) return;
      if (value.indexOf("data:") === 0) {
        previews.set(id, value);
      } else if (/^https?:/i.test(value)) {
        /* Better a temporary signed address than a broken native redraw. */
        previews.set(id, value);
        remotePreviews += 1;
      }
    });
    var nativeEntries = fetched.entries.filter(function (entry) {
      return !previews.has(entry.node.id);
    });

    if (onStep) onStep("正在整理图层", 0.76);
    var refs = new Set();
    nativeEntries.forEach(function (entry) { collectImageRefs(entry.node, refs); });
    var imageUrls = await fetchImages(link, refs, token, onStep);
    var imageMap = await embed(imageUrls, MAX_EMBED_BYTES * 0.78, spent, { concurrency: 6 });

    var rasterIds = [];
    var walk = function (node) {
      if (!node || node.visible === false) return;
      if (isRasterNode(node) || node.isMask) rasterIds.push(node.id);
      (node.children || []).forEach(walk);
    };
    nativeEntries.forEach(function (entry) { walk(entry.node); });
    rasterIds = Array.from(new Set(rasterIds)).slice(0, MAX_RASTERS);
    var rasterUrls = await fetchRasters(link, rasterIds, token, onStep, { start: 0.78, span: 0.04, label: "图标" });
    var rasterMap = await embed(rasterUrls, MAX_EMBED_BYTES * 0.88, spent, { concurrency: 6 });

    /* Text whose font is not installed would be wrapped and measured with a
       different face. Render just those text nodes through Figma and overlay
       the exact glyphs (the native layer stays for selection/annotation).
       Repeated labels ("确定", a button caption) share one picture, which
       keeps a large file from asking Figma for the same glyphs hundreds of
       times. Only boards without a full render need this. */
    var textGroups = new Map();
    var textWalk = function (node) {
      if (!node || node.visible === false) return;
      if (node.type === "TEXT" && nodeNeedsTextImage(node)) {
        var style = node.style || {};
        var box = nodeBox(node) || {};
        var fill = solidPaint(node.fills);
        var groupKey = [
          String(node.characters || ""),
          style.fontFamily || "",
          style.fontSize || "",
          style.fontWeight || "",
          style.fontStyle || "",
          style.lineHeightPx || "",
          style.letterSpacing || "",
          style.textAlignHorizontal || "",
          style.textAlignVertical || "",
          style.textCase || "",
          style.textDecoration || "",
          fill ? fill.hex + "/" + fill.alpha : "",
          node.opacity == null ? 1 : node.opacity,
          node.blendMode || "",
          Math.round((box.w || 0) * 10),
          Math.round((box.h || 0) * 10)
        ].join("|");
        if (!textGroups.has(groupKey)) textGroups.set(groupKey, []);
        textGroups.get(groupKey).push(node.id);
      }
      (node.children || []).forEach(textWalk);
    };
    nativeEntries.forEach(function (entry) { textWalk(entry.node); });
    var textImages = new Map();
    var textShown = 0;
    if (textGroups.size) {
      var groups = Array.from(textGroups.values()).slice(0, MAX_TEXT_RASTERS);
      var wanted = groups.map(function (ids) { return ids[0]; });
      if (onStep) onStep("正在校准文字", 0.86);
      var textUrls = await fetchRasters(link, wanted, token, onStep, { start: 0.86, span: 0.06, label: "文字" });
      var textPictures = await embed(textUrls, MAX_EMBED_BYTES * 0.95, spent);
      groups.forEach(function (ids) {
        var picture = textPictures.get(ids[0]);
        /* A signed URL expires; text drawn only from it would disappear, so
           the picture must be part of the design itself. */
        if (!picture || picture.indexOf("data:") !== 0) return;
        ids.forEach(function (id) { textImages.set(id, picture); });
        textShown += ids.length;
      });
    }

    if (onStep) onStep("正在生成可标注的画板", 0.94);
    var design = toDesign(fetched.fileMeta, fetched.entries, {
      name: fetched.name,
      url: link.origin,
      images: imageMap,
      raster: rasterMap,
      textImages: textImages,
      previews: previews,
      skippedBoards: fetched.skipped
    });
    if (!design.artboards.length) {
      throw new Error("没有生成可显示的画板：请打开具体画板后复制地址，或粘贴文件首页地址");
    }
    if (textShown) {
      design.warnings = (design.warnings ? design.warnings + "；" : "") +
        textShown + " 个缺少字体的文字层已用 Figma 原图显示";
    }
    var stillNative = design.artboards.filter(function (board) { return !board.previewSrc; }).length;
    if (stillNative) {
      design.warnings = (design.warnings ? design.warnings + "；" : "") +
        stillNative + " 张画板没取到 Figma 原图，按图层重绘";
    }
    if (remotePreviews) {
      design.warnings = (design.warnings ? design.warnings + "；" : "") +
        remotePreviews + " 张画板原图暂时使用 Figma 临时地址，过期后请重新导入";
    }
    var missingFonts = [];
    Object.keys(fontUsage).forEach(function (family) {
      var usage = fontUsage[family];
      if ((usage.cjk && familyMissing(family, "cjk")) || (usage.latin && familyMissing(family, "latin"))) {
        missingFonts.push(family);
      }
    });
    if (missingFonts.length) {
      design.warnings = (design.warnings ? design.warnings + "；" : "") +
        "本机缺少字体：" + missingFonts.slice(0, 6).join("、") +
        (missingFonts.length > 6 ? " 等 " + missingFonts.length + " 款" : "") +
        "（画布按 Figma 原图显示；复制 CSS 会附带可用回退字体）";
    }

    design.fileName = fetched.name + "（Figma 链接）";
    design.figma = {
      key: link.key,
      /* A page link and a file link import the same thing, so they also
         replace each other instead of duplicating the group. A board link,
         even one whose id starts with "0:", keeps its own node id. */
      nodeId: fetched.page ? "" : link.nodeId,
      branch: link.branch,
      url: link.origin,
      parserVersion: PARSER_VERSION
    };
    if (onStep) onStep("完成", 1);
    return design;
  }

  /* A design imported before the picture fix has most boards covered but a
     few without a render (usually a download that timed out). Fill only the
     missing ones instead of re-reading the whole 200-board file. */
  async function fillMissingPreviews(design, token, onStep) {
    if (!design || !design.figma || !design.figma.key) return 0;
    if (!token) throw new Error("需要 Figma 访问令牌才能补齐画板原图");
    var link = {
      key: design.figma.key,
      branch: design.figma.branch || "",
      nodeId: design.figma.nodeId || ""
    };
    var boards = (design.artboards || []).filter(function (board) {
      return board.figmaId && !board.previewSrc;
    });
    if (!boards.length) return 0;
    var ids = boards.map(function (board) { return board.figmaId; });
    var renders = await fetchBoardRenders(link, ids, token, onStep, { start: 0.05, span: 0.3 });
    var images = await embed(renders, MAX_EMBED_BYTES * 0.62, null, {
      maxDim: 2600,
      mime: "image/webp",
      quality: 0.92,
      concurrency: 16,
      timeout: 120000,
      onProgress: function (done, total) {
        if (onStep) onStep("正在下载画板原图 " + done + " / " + total, 0.36 + (done / Math.max(1, total)) * 0.55);
      }
    });
    var retry = new Map();
    images.forEach(function (value, id) {
      if (value && /^https?:/i.test(value)) retry.set(id, value);
    });
    if (retry.size) {
      var again = await embed(retry, MAX_EMBED_BYTES * 0.62, null, {
        maxDim: 2600,
        mime: "image/webp",
        quality: 0.92,
        concurrency: 8,
        timeout: 120000
      });
      again.forEach(function (value, id) { images.set(id, value); });
    }
    var got = 0;
    boards.forEach(function (board) {
      var picture = images.get(board.figmaId);
      if (!picture) return;
      if (picture.indexOf("data:") !== 0 && !/^https?:/i.test(picture)) return;
      board.previewSrc = picture;
      board.incomplete = false;
      got += 1;
      var backgroundLayer = board.layers && board.layers[0];
      if (backgroundLayer && backgroundLayer.kind === "shape") {
        backgroundLayer.fill = null;
        backgroundLayer.gradient = "";
        backgroundLayer.src = "";
        backgroundLayer.opacity = 0;
      }
    });
    if (onStep && got) onStep("补图完成", 1);
    return got;
  }

  async function fetchWithTimeout(url, timeoutMs) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs) : 0;
    try {
      return await fetch(url, { mode: "cors", signal: controller ? controller.signal : undefined });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function svgDataUrl(svg) {
    var bytes = new TextEncoder().encode(String(svg || ""));
    var binary = "";
    for (var i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return "data:image/svg+xml;base64," + btoa(binary);
  }

  /* Figma's own viewer draws vectors and outlined text, not a bitmap. The
     image API can return the same board as SVG, which stays sharp at every
     zoom and does not depend on the fonts installed on this machine. */
  /* Ask our server to fetch and cache a Figma image. The server answers 202
     while its download runs; poll until the bytes are ready. Returns null when
     the server is unavailable so the direct Figma path can still be used. */
  async function proxyFigmaBlob(key, nodeId, scale, format, token, timeoutMs, onProgress) {
    if (!window.YTCloud || typeof window.YTCloud.figmaImage !== "function") return null;
    var deadline = Date.now() + (timeoutMs || 15 * 60 * 1000);
    var first = true;
    while (Date.now() < deadline) {
      var result;
      try {
        result = await window.YTCloud.figmaImage(key, nodeId, scale, format, token);
      } catch (error) {
        if (first) return null;
        throw error;
      }
      if (result && result.blob) return result.blob;
      if (!result || !result.pending) return null;
      if (onProgress) {
        try { onProgress(result); } catch (error) { /* progress must not stop the fetch */ }
      }
      first = false;
      await new Promise(function (resolve) { setTimeout(resolve, 1500); });
    }
    return null;
  }

  async function renderBoardSvg(link, nodeId, token, options) {
    if (!link || !link.key || !nodeId) return null;
    if (!token) throw new Error("需要 Figma 访问令牌才能加载矢量画板");
    var svg = "";
    var proxied = null;
    try {
      proxied = await proxyFigmaBlob(link.key, nodeId, 1, "svg", token);
    } catch (error) {
      proxied = null;
    }
    if (proxied) svg = await proxied.text();
    if (!svg) {
      var response = await apiGet(
        withBranch("/images/" + link.key + "?format=svg&ids=" + encodedIds([nodeId]), link.branch),
        token, "矢量画板", 180000
      );
      var url = response && response.images && response.images[nodeId];
      if (!url) return null;
      var res = await fetchWithTimeout(url, 600000);
      if (!res.ok) return null;
      svg = await res.text();
    }
    if (!svg || svg.indexOf("<svg") < 0) return null;
    var blob = new Blob([svg], { type: "image/svg+xml" });
    var src = typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(blob) : svgDataUrl(svg);
    return {
      src: src,
      width: Math.max(1, Number(options && options.width) || 0),
      height: Math.max(1, Number(options && options.height) || 0),
      vector: true,
      revoke: src.indexOf("blob:") === 0 ? function () { URL.revokeObjectURL(src); } : null
    };
  }

  /* One board rendered at a higher scale, used when the person zooms in.
     Board previews stay at 1x during import so a 200-board file stays small;
     this fills in the detail only for the board actually being inspected. */
  async function renderBoardImage(link, nodeId, token, options) {
    if (!link || !link.key || !nodeId) return null;
    if (!token) throw new Error("需要 Figma 访问令牌才能加载高清画板");
    var scale = Math.min(4, Math.max(1, Number(options && options.scale) || 4));
    var maxDim = Number(options && options.maxDim) || 4200;
    var onProgress = options && options.onProgress;
    var blob = null;
    try {
      blob = await proxyFigmaBlob(link.key, nodeId, scale, "png", token, 15 * 60 * 1000, onProgress);
    } catch (error) {
      blob = null;
    }
    if (!blob) {
      var response = await apiGet(
        withBranch("/images/" + link.key + "?format=png&scale=" + scale + "&ids=" + encodedIds([nodeId]), link.branch),
        token, "高清画板", 180000
      );
      var url = response && response.images && response.images[nodeId];
      if (!url) return null;
      var res = await fetchWithTimeout(url, 600000);
      if (!res.ok) return null;
      blob = await res.blob();
    }
    var bitmap = await createImageBitmap(blob);
    var ratio = Math.min(1, maxDim / Math.max(1, bitmap.width, bitmap.height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    var context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    var outBlob = null;
    if (canvas.toBlob) {
      outBlob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/png"); });
    }
    if (outBlob && typeof URL !== "undefined" && URL.createObjectURL) {
      var outUrl = URL.createObjectURL(outBlob);
      return {
        src: outUrl,
        width: canvas.width,
        height: canvas.height,
        revoke: function () { URL.revokeObjectURL(outUrl); }
      };
    }
    return {
      src: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height
    };
  }

  var api = {
    version: PARSER_VERSION,
    parseLink: parseLink,
    parse: parse,
    fillMissingPreviews: fillMissingPreviews,
    renderBoardSvg: renderBoardSvg,
    renderBoardImage: renderBoardImage,
    toDesign: toDesign,
    __test: { gradientCss: gradientCss, radiusOf: radiusOf, colorOf: colorOf, textLayer: textLayer, shadowCss: shadowCss, collectBoardNodes: collectBoardNodes, pageOfNode: pageOfNode, familyMissing: familyMissing, nodeNeedsTextImage: nodeNeedsTextImage }
  };
  if (typeof window !== "undefined") window.FIGURL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
