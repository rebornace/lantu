/* ================================================================== *
 *  Design import — real file parsing for the rebuilt workbench.       *
 *                                                                     *
 *  Reads Sketch documents (zipped JSON), SVG drawings and plain       *
 *  bitmaps in the browser, turns them into artboards with a layer     *
 *  tree, and derives the tokens a developer needs (colours, type,     *
 *  radii, spacing, assets). Nothing is uploaded anywhere.             *
 * ================================================================== */
(function () {
  "use strict";

  var FONT_STACK = '"PingFang SC", "PingFangSC-Medium", "Microsoft YaHei", Arial, sans-serif';

  /* Figma files name the font they use. A Latin family such as Inter should
     fall back to Windows' own Latin UI font, not to a Chinese one (whose
     letter widths differ and push the line into a different wrap). */
  var LATIN_FONTS = /^(Inter|Roboto|Helvetica|Helvetica Neue|Arial|SF Pro|SFPro|Lato|Poppins|Montserrat|Open Sans|Manrope|DM Sans|Public Sans|Geist|Nunito|Rubik|Work Sans|IBM Plex Sans|Futura|Avenir|Avenir Next|Proxima Nova|Circular|Graphik|Gilroy|Sofia Pro|Barlow|Mulish|Karla|Space Grotesk|Plus Jakarta Sans|Figtree|Onest|Instrument Sans|Söhne|Suisse)\b/i;

  function fontStackFor(family) {
    var name = String(family == null ? "" : family).trim().replace(/^["']+|["']+$/g, "");
    if (!name) return FONT_STACK;
    var quoted = '"' + name.replace(/"/g, "") + '"';
    if (LATIN_FONTS.test(name)) {
      return quoted + ', "Inter", "Segoe UI", "Helvetica Neue", Arial, "Microsoft YaHei", sans-serif';
    }
    return quoted + ", " + FONT_STACK;
  }
  var SKIP_TAGS = {
    defs: 1, style: 1, title: 1, desc: 1, metadata: 1, clippath: 1, mask: 1,
    lineargradient: 1, radialgradient: 1, pattern: 1, filter: 1, symbol: 1,
    marker: 1, script: 1, noscript: 1, foreignobject: 1
  };
  var SHAPE_NAMES = {
    rect: "矩形", circle: "圆形", ellipse: "椭圆", line: "直线", path: "路径",
    polygon: "多边形", polyline: "折线", use: "图标", text: "文本", image: "图片",
    g: "分组", a: "分组"
  };
  var memoryStore = {};
  var PARSER_VERSION = 6;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function uid(prefix) {
    return (prefix || "d") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : (fallback == null ? 0 : fallback);
  }

  function r1(value) {
    return Math.round(num(value) * 10) / 10;
  }

  function toHexPart(value) {
    var h = Math.max(0, Math.min(255, Math.round(value))).toString(16);
    return h.length === 1 ? "0" + h : h;
  }

  function rgbHex(r, g, b) {
    return ("#" + toHexPart(r) + toHexPart(g) + toHexPart(b)).toUpperCase();
  }

  function normColor(value) {
    if (!value) return null;
    if (typeof value === "object") {
      if (value.hex) return { hex: value.hex.toUpperCase(), alpha: value.alpha == null ? 1 : num(value.alpha, 1) };
      if (value.red != null) {
        var a = value.alpha == null ? 1 : num(value.alpha, 1);
        if (a <= 0) return null;
        return { hex: rgbHex(value.red * 255, value.green * 255, value.blue * 255), alpha: a };
      }
      return null;
    }
    var text = String(value).trim();
    if (!text || text === "none" || text === "transparent") return null;
    if (/^#[0-9a-f]{3,8}$/i.test(text)) {
      var hex = text.slice(1);
      if (hex.length === 3) hex = hex.split("").map(function (ch) { return ch + ch; }).join("");
      if (hex.length === 8) {
        var alpha = parseInt(hex.slice(6, 8), 16) / 255;
        if (alpha <= 0) return null;
        return { hex: ("#" + hex.slice(0, 6)).toUpperCase(), alpha: alpha };
      }
      return { hex: ("#" + hex.slice(0, 6)).toUpperCase(), alpha: 1 };
    }
    var m = text.match(/rgba?\(([^)]+)\)/);
    if (m) {
      var parts = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      var alpha2 = parts.length > 3 ? parts[3] : 1;
      if (!(alpha2 > 0)) return null;
      return { hex: rgbHex(parts[0], parts[1], parts[2]), alpha: alpha2 };
    }
    return null;
  }

  function cssColor(color) {
    if (!color) return "transparent";
    if (color.alpha < 1) {
      var n = parseInt(color.hex.slice(1), 16);
      return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + Math.round(color.alpha * 100) / 100 + ")";
    }
    return color.hex;
  }

  function sketchColor(color) {
    if (!color) return null;
    if (color.hex) return normColor(color);
    if (color.red == null) return null;
    return normColor(color);
  }

  function fontFamily(name) {
    if (!name) return "PingFang SC";
    var base = String(name).split("-")[0];
    if (/^PingFangSC/.test(base)) return "PingFang SC";
    if (/^PingFang(HK|TC)/.test(base)) return "PingFang " + base.slice(7, 9);
    if (/^SFPro(Text|Display)/.test(base)) return "SF Pro " + base.slice(5);
    if (/^SFPro/.test(base)) return "SF Pro Text";
    if (/^HelveticaNeue/.test(base)) return "Helvetica Neue";
    if (/^SourceHanSans/.test(base)) return "Source Han Sans SC";
    if (/^NotoSans/.test(base)) return "Noto Sans";
    return base;
  }

  function fontNameWeight(name) {
    var text = String(name || "").toLowerCase();
    if (text.indexOf("black") > -1 || text.indexOf("heavy") > -1) return "800";
    if (text.indexOf("semibold") > -1 || text.indexOf("demibold") > -1) return "600";
    if (text.indexOf("bold") > -1) return "700";
    if (text.indexOf("medium") > -1) return "500";
    if (text.indexOf("ultralight") > -1 || text.indexOf("thin") > -1) return "200";
    if (text.indexOf("light") > -1) return "300";
    return "400";
  }

  function fileBase(name) {
    return String(name || "设计稿").replace(/\.[^.]+$/, "") || "设计稿";
  }

  function fileKind(file) {
    var name = String(file.name || "").toLowerCase();
    if (/\.sketch$/.test(name)) return "sketch";
    if (/\.psd$/.test(name) || /\.psb$/.test(name)) return "psd";
    if (/\.fig$/.test(name)) return "fig";
    if (/\.svg$/.test(name)) return "svg";
    if (/\.(png|jpe?g|webp|gif|bmp)$/.test(name)) return "image";
    return "";
  }

  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("无法读取文件")); };
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("图片无法解码")); };
      img.src = src;
    });
  }

  /* ---------------------------- zip reader ---------------------------- */

  function readZip(buffer) {
    var bytes = new Uint8Array(buffer);
    var view = new DataView(buffer);
    var eocd = -1;
    var floor = Math.max(0, bytes.length - 66000);
    for (var i = bytes.length - 22; i >= floor; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("不是有效的 Sketch 文件（缺少压缩目录）");
    var total = view.getUint16(eocd + 10, true);
    var cdOffset = view.getUint32(eocd + 16, true);
    var entries = {};
    var cursor = cdOffset;
    var decoder = new TextDecoder("utf-8");
    for (var n = 0; n < total; n += 1) {
      if (view.getUint32(cursor, true) !== 0x02014b50) break;
      var flags = view.getUint16(cursor + 8, true);
      var method = view.getUint16(cursor + 10, true);
      var compSize = view.getUint32(cursor + 20, true);
      var uncompSize = view.getUint32(cursor + 24, true);
      var nameLen = view.getUint16(cursor + 28, true);
      var extraLen = view.getUint16(cursor + 30, true);
      var commentLen = view.getUint16(cursor + 32, true);
      var localOffset = view.getUint32(cursor + 42, true);
      var nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
      var name = decoder.decode(nameBytes);
      var localNameLen = view.getUint16(localOffset + 26, true);
      var localExtraLen = view.getUint16(localOffset + 28, true);
      var dataStart = localOffset + 30 + localNameLen + localExtraLen;
      entries[name] = {
        name: name,
        method: method,
        compSize: compSize,
        uncompSize: uncompSize,
        dataStart: dataStart,
        utf8: (flags & 0x800) !== 0
      };
      cursor += 46 + nameLen + extraLen + commentLen;
    }

    function read(name) {
      var entry = entries[name];
      if (!entry) return null;
      var slice = bytes.subarray(entry.dataStart, entry.dataStart + entry.compSize);
      if (entry.method === 0) return Promise.resolve(slice);
      if (entry.method !== 8) return Promise.reject(new Error("不支持的压缩方式"));
      if (typeof DecompressionStream !== "function") {
        return Promise.reject(new Error("当前浏览器不支持解压 Sketch 文件，请使用新版 Chrome 或 Edge"));
      }
      try {
        var stream = new Blob([slice]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Response(stream).arrayBuffer().then(function (out) { return new Uint8Array(out); });
      } catch (error) {
        return Promise.reject(new Error("Sketch 文件解压失败"));
      }
    }

    return { entries: entries, bytes: bytes, read: read, view: view, decoder: decoder };
  }

  function zipText(zip, name) {
    return zip.read(name).then(function (data) {
      if (!data) return null;
      return new TextDecoder("utf-8").decode(data);
    });
  }

  /* ---------------------------- svg parser ---------------------------- */

  function gradientCss(doc, value) {
    var match = String(value || "").match(/url\(["']?#([^"')]+)["']?\)/);
    if (!match) return null;
    var paint = doc.getElementById(match[1]);
    if (!paint) return null;
    var stops = paint.querySelectorAll("stop");
    if (!stops.length) return null;
    var list = [];
    for (var i = 0; i < stops.length; i += 1) {
      var color = normColor(stops[i].getAttribute("stop-color") || window.getComputedStyle(stops[i]).stopColor);
      var offset = stops[i].getAttribute("offset") || "0";
      if (offset.indexOf("%") < 0) offset = Math.round(parseFloat(offset) * 100) + "%";
      if (color) list.push(cssColor(color) + " " + offset);
    }
    if (!list.length) return null;
    var angle = "135deg";
    if (paint.tagName.toLowerCase() === "lineargradient") {
      angle = "90deg";
    }
    return "linear-gradient(" + angle + ", " + list.join(", ") + ")";
  }

  function svgLabel(el, tag) {
    var friendly = el.getAttribute("data-name") || el.getAttribute("data-layer") || el.getAttribute("inkscape:label");
    if (friendly) return friendly;
    var id = el.getAttribute("id");
    if (id && !/^(paint|clip|mask|filter|pattern|gradient|svg|defs)/i.test(id)) return id;
    return SHAPE_NAMES[tag] || "图层";
  }

  async function parseSvg(file) {
    var text = await file.text();
    var doc = new DOMParser().parseFromString(text, "image/svg+xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("SVG 文件无法解析");
    var svg = doc.documentElement;
    var vb = String(svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    var hasVb = vb.length === 4 && vb.every(function (v) { return isFinite(v); }) && vb[2] > 0 && vb[3] > 0;
    var width = hasVb ? vb[2] : num(svg.getAttribute("width"));
    var height = hasVb ? vb[3] : num(svg.getAttribute("height"));
    if (!(width > 0) || !(height > 0)) throw new Error("SVG 缺少尺寸信息");
    var minX = hasVb ? vb[0] : 0;
    var minY = hasVb ? vb[1] : 0;

    var host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;left:-20000px;top:0;width:" + width + "px;height:" + height +
      "px;overflow:visible;pointer-events:none;visibility:hidden;";
    var live = document.importNode(svg, true);
    live.setAttribute("width", String(width));
    live.setAttribute("height", String(height));
    host.appendChild(live);
    document.body.appendChild(host);
    var hostRect = host.getBoundingClientRect();
    var layers = [];
    var warnings = 0;

    function addLayer(layer) {
      layer.x = r1(layer.x);
      layer.y = r1(layer.y);
      layer.w = Math.max(0.4, r1(layer.w));
      layer.h = Math.max(0.4, r1(layer.h));
      layers.push(layer);
    }

    function walk(parent, depth) {
      Array.prototype.forEach.call(parent.children, function (el) {
        var tag = el.tagName.toLowerCase();
        if (SKIP_TAGS[tag]) return;
        var rect = el.getBoundingClientRect();
        var box = {
          x: rect.left - hostRect.left + minX,
          y: rect.top - hostRect.top + minY,
          w: rect.width,
          h: rect.height
        };
        if (!(box.w > 0.4) || !(box.h > 0.4)) {
          if (tag === "g" || tag === "a") walk(el, depth);
          return;
        }
        var cs = window.getComputedStyle(el);
        var name = svgLabel(el, tag);
        if (tag === "g" || tag === "a") {
          if (el.getAttribute("id") || el.getAttribute("data-name")) {
            addLayer({ name: name, kind: "group", x: box.x, y: box.y, w: box.w, h: box.h, depth: depth + 1, opacity: 1 });
          }
          walk(el, depth + 1);
          return;
        }
        if (tag === "text") {
          var content = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!content) return;
          var size = parseFloat(cs.fontSize) || 14;
          var lineHeight = cs.lineHeight && cs.lineHeight !== "normal" ? parseFloat(cs.lineHeight) : Math.round(size * 1.4);
          addLayer({
            name: name === "文本" ? content.slice(0, 18) : name,
            kind: "text",
            x: box.x, y: box.y, w: box.w, h: box.h, depth: depth + 1,
            text: {
              content: content,
              size: r1(size),
              weight: cs.fontWeight || "400",
              family: fontFamily((cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim()),
              lineHeight: r1(lineHeight),
              color: normColor(cs.fill) || { hex: "#1F2126", alpha: 1 },
              align: cs.textAlign || "left",
              letterSpacing: cs.letterSpacing && cs.letterSpacing !== "normal" ? parseFloat(cs.letterSpacing) : 0
            },
            fill: normColor(cs.fill)
          });
          return;
        }
        if (tag === "image") {
          var href = el.getAttribute("href") || el.getAttribute("xlink:href") || "";
          if (!href || href.charAt(0) !== "d") {
            warnings += 1;
            return;
          }
          addLayer({
            name: name, kind: "image", x: box.x, y: box.y, w: box.w, h: box.h, depth: depth + 1,
            src: href, fit: "cover"
          });
          return;
        }
        var fill = cs.fill && cs.fill !== "none" ? cs.fill : "";
        var gradient = fill ? gradientCss(doc, fill) : null;
        var solid = fill && fill.indexOf("url(") !== 0 ? normColor(fill) : null;
        var stroke = cs.stroke && cs.stroke !== "none" ? normColor(cs.stroke) : null;
        var strokeWidth = parseFloat(cs.strokeWidth) || 0;
        if (!gradient && !solid && !(stroke && strokeWidth > 0)) return;
        var radius = tag === "rect" ? num(el.getAttribute("rx") || el.getAttribute("ry")) : 0;
        if (tag === "circle" || tag === "ellipse") radius = Math.min(box.w, box.h) / 2;
        addLayer({
          name: name, kind: "shape",
          x: box.x, y: box.y, w: box.w, h: box.h, depth: depth + 1,
          fill: solid,
          gradient: gradient,
          radius: r1(radius),
          border: stroke && strokeWidth > 0 ? { width: r1(strokeWidth), color: stroke, style: "solid" } : null,
          opacity: num(cs.opacity, 1)
        });
      });
    }

    try {
      walk(live, 0);
    } finally {
      host.parentNode.removeChild(host);
    }

    var palette = {};
    layers.forEach(function (layer) {
      var colors = [];
      if (layer.fill && layer.kind !== "text") colors.push(layer.fill.hex);
      if (layer.text && layer.text.color) colors.push(layer.text.color.hex);
      if (layer.border && layer.border.color) colors.push(layer.border.color.hex);
      colors.forEach(function (hex) { palette[hex] = (palette[hex] || 0) + 1; });
    });

    var background = "#FFFFFF";
    var rootFill = normColor(window.getComputedStyle(svg).backgroundColor);
    if (rootFill) background = rootFill.hex;

    return {
      name: fileBase(file.name),
      format: "svg",
      render: "image",
      imageSrc: await fileToDataUrl(file),
      warnings: warnings ? "有 " + warnings + " 个外部图片未能读取" : "",
      artboards: [{
        name: fileBase(file.name),
        width: Math.round(width),
        height: Math.round(height),
        background: background,
        layers: layers,
        palette: Object.keys(palette).map(function (hex) { return { hex: hex, count: palette[hex] }; })
      }]
    };
  }

  /* --------------------------- sketch parser -------------------------- */

  function sketchGradient(gradient) {
    var stops = (gradient.stops || []).filter(function (stop) { return stop && stop.color; }).map(function (stop) {
      var color = sketchColor(stop.color) || { hex: "#FFFFFF", alpha: 1 };
      var offset = Math.max(0, Math.min(100, Math.round(num(stop.position, 0) * 100)));
      return cssColor(color) + " " + offset + "%";
    });
    if (!stops.length) return "";
    if (gradient.gradientType === 1) {
      return "radial-gradient(circle at 50% 50%, " + stops.join(", ") + ")";
    }
    var from = sketchCoord(gradient.from) || { x: 0.5, y: 0 };
    var to = sketchCoord(gradient.to) || { x: 0.5, y: 1 };
    var dx = num(to.x, 0.5) - num(from.x, 0.5);
    var dy = num(to.y, 1) - num(from.y, 0);
    var angle = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
    if (angle < 0) angle += 360;
    return "linear-gradient(" + angle + "deg, " + stops.join(", ") + ")";
  }

  function sketchFill(fills) {
    if (!fills || !fills.length) return {};
    for (var i = fills.length - 1; i >= 0; i -= 1) {
      var fill = fills[i];
      if (fill.isEnabled === false) continue;
      if (fill.fillType === 1 && fill.gradient && fill.gradient.stops && fill.gradient.stops.length) {
        var gradient = sketchGradient(fill.gradient);
        if (gradient) return { gradient: gradient };
      }
      var color = sketchColor(fill.color);
      if (color) return { color: color };
    }
    return {};
  }

  /* Shared styles live in document.json and are referenced by layers via
     sharedStyleID. A real file often stores only the reference, so resolve
     the values here before turning a layer into CSS. */
  function styleContainerObjects(container) {
    if (!container) return [];
    if (Array.isArray(container)) return container;
    if (Array.isArray(container.objects)) return container.objects;
    return [];
  }

  function mergeSketchStyle(sharedStyle, ownStyle) {
    var base = (sharedStyle && (sharedStyle.value || sharedStyle)) || {};
    var own = ownStyle || {};
    var merged = {};
    ["fills", "borders", "shadows", "innerShadows", "contextSettings", "blur", "borderOptions"].forEach(function (key) {
      if (own[key] && (!Array.isArray(own[key]) || own[key].length)) merged[key] = own[key];
      else if (base[key]) merged[key] = base[key];
    });
    var baseText = (base.textStyle && base.textStyle.encodedAttributes) || {};
    var ownText = (own.textStyle && own.textStyle.encodedAttributes) || {};
    merged.textStyle = {
      encodedAttributes: Object.assign({}, baseText, ownText)
    };
    return merged;
  }

  function sketchOverrideMap(instance) {
    var map = {};
    (instance.overrideValues || []).forEach(function (entry) {
      var name = String(entry.overrideName || "");
      if (!name) return;
      var path = name.split("/");
      var tail = path[path.length - 1];
      var cut = tail.indexOf("_");
      if (cut < 0) return;
      var id = tail.slice(0, cut);
      var key = tail.slice(cut + 1);
      var bucket = map[id] || (map[id] = {});
      bucket[key] = entry.value;
    });
    return map;
  }

  function sketchBorder(borders) {
    if (!borders || !borders.length) return null;
    for (var i = 0; i < borders.length; i += 1) {
      var border = borders[i];
      if (border.isEnabled === false) continue;
      var color = sketchColor(border.color);
      var width = num(border.thickness, 1);
      if (color && width > 0) return { width: r1(width), color: color, style: "solid" };
    }
    return null;
  }

  function sketchShadow(shadows) {
    if (!shadows || !shadows.length) return null;
    for (var i = 0; i < shadows.length; i += 1) {
      var s = shadows[i];
      if (s.isEnabled === false) continue;
      var color = sketchColor(s.color);
      if (!color) continue;
      return r1(s.offsetX || 0) + "px " + r1(s.offsetY || 0) + "px " + r1(s.blurRadius || 0) + "px " +
        r1(s.spread || 0) + "px " + cssColor(color);
    }
    return null;
  }

  /* Vector artwork: Sketch keeps icons and compound shapes as shapeGroup /
     shapePath layers. Drawing their bounding box (as a plain shape) loses
     the icon, so rebuild the actual path geometry as inline SVG. */
  function sketchPoint(value, scale) {
    return num(value) * scale;
  }

  /* Sketch writes coordinates as "{x, y}" strings in most versions (and as
     objects in a few), so accept both before doing any geometry. */
  function sketchCoord(value) {
    if (value == null) return null;
    if (typeof value === "object") {
      if (value.x == null && value.y == null) return null;
      return { x: num(value.x), y: num(value.y) };
    }
    var match = String(value).match(/\{?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\}?/);
    return match ? { x: num(match[1]), y: num(match[2]) } : null;
  }

  function sketchPathData(layer, ox, oy) {
    var frame = layer.frame || {};
    var w = num(frame.width);
    var h = num(frame.height);
    var points = layer.points || [];
    if (!points.length) return "";
    var coords = points.map(function (point) {
      var at = sketchCoord(point.point) || { x: 0, y: 0 };
      var from = sketchCoord(point.curveFrom);
      var to = sketchCoord(point.curveTo);
      return {
        x: ox + sketchPoint(at.x, w),
        y: oy + sketchPoint(at.y, h),
        from: from ? { x: ox + sketchPoint(from.x, w), y: oy + sketchPoint(from.y, h) } : null,
        to: to ? { x: ox + sketchPoint(to.x, w), y: oy + sketchPoint(to.y, h) } : null,
        hasFrom: !!point.hasCurveFrom,
        hasTo: !!point.hasCurveTo
      };
    });
    function r(v) { return Math.round(v * 100) / 100; }
    var first = coords[0];
    var d = "M " + r(first.x) + " " + r(first.y);
    function segment(a, b) {
      if (a.hasFrom && b.hasTo && a.from && b.to) {
        return " C " + r(a.from.x) + " " + r(a.from.y) + " " + r(b.to.x) + " " + r(b.to.y) + " " + r(b.x) + " " + r(b.y);
      }
      if (a.hasFrom && a.from) {
        return " C " + r(a.from.x) + " " + r(a.from.y) + " " + r(a.from.x) + " " + r(a.from.y) + " " + r(b.x) + " " + r(b.y);
      }
      if (b.hasTo && b.to) {
        return " C " + r(a.x) + " " + r(a.y) + " " + r(b.to.x) + " " + r(b.to.y) + " " + r(b.x) + " " + r(b.y);
      }
      return " L " + r(b.x) + " " + r(b.y);
    }
    for (var i = 1; i < coords.length; i += 1) d += segment(coords[i - 1], coords[i]);
    if (layer.isClosed !== false) {
      d += segment(coords[coords.length - 1], first);
      d += " Z";
    }
    return d;
  }

  function sketchGradientDef(gradient, id, boxW, boxH) {
    var stops = (gradient.stops || []).filter(function (stop) { return stop && stop.color; }).map(function (stop) {
      var color = sketchColor(stop.color) || { hex: "#FFFFFF", alpha: 1 };
      return '<stop offset="' + Math.max(0, Math.min(100, Math.round(num(stop.position, 0) * 100))) +
        '%" stop-color="' + color.hex + '" stop-opacity="' + color.alpha + '"/>';
    }).join("");
    if (!stops) return "";
    var w = num(boxW, 1) || 1;
    var h = num(boxH, 1) || 1;
    if (gradient.gradientType === 1) {
      return '<radialGradient id="' + id + '" gradientUnits="userSpaceOnUse" cx="' + w / 2 +
        '" cy="' + h / 2 + '" r="' + Math.max(w, h) / 2 + '">' + stops + "</radialGradient>";
    }
    var from = sketchCoord(gradient.from) || { x: 0.5, y: 0 };
    var to = sketchCoord(gradient.to) || { x: 0.5, y: 1 };
    return '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + num(from.x, 0.5) * w +
      '" y1="' + num(from.y, 0) * h + '" x2="' + num(to.x, 0.5) * w + '" y2="' + num(to.y, 1) * h +
      '">' + stops + "</linearGradient>";
  }

  function sketchSvgPaint(style, id, boxW, boxH) {
    var fills = style && style.fills;
    if (!fills || !fills.length) return { fill: "none", defs: "" };
    for (var i = fills.length - 1; i >= 0; i -= 1) {
      var fill = fills[i];
      if (fill.isEnabled === false) continue;
      if (fill.fillType === 1 && fill.gradient && fill.gradient.stops && fill.gradient.stops.length) {
        var def = sketchGradientDef(fill.gradient, id, boxW, boxH);
        if (def) return { fill: "url(#" + id + ")", defs: "<defs>" + def + "</defs>" };
      }
      var color = sketchColor(fill.color);
      if (color) return { fill: cssColor(color), defs: "" };
    }
    return { fill: "none", defs: "" };
  }

  function sketchStrokeAttrs(style) {
    var border = sketchBorder(style && style.borders);
    if (!border) return "";
    return ' stroke="' + cssColor(border.color) + '" stroke-width="' + border.width + '"';
  }

  function sketchShapeMarkup(layer, style, ox, oy, id, useFrame, paintOverride, boxW, boxH) {
    var frame = layer.frame || {};
    var w = num(frame.width);
    var h = num(frame.height);
    var x = num(ox) + (useFrame ? num(frame.x) : 0);
    var y = num(oy) + (useFrame ? num(frame.y) : 0);
    var paint = paintOverride || sketchSvgPaint(style, id, boxW, boxH);
    var stroke = sketchStrokeAttrs(style);
    var attrs = ' fill="' + paint.fill + '"' + stroke;
    var inner = paintOverride ? "" : paint.defs;
    var cls = layer._class;
    if (layer.hasClippingMask) return { inner: "", defs: "" };
    /* A subtract/difference child is a hole cut from the shapes below. Painting
       it as a filled shape turns icons into solid blobs, so skip the paint. */
    if (layer.booleanOperation === 1 || layer.booleanOperation === 3) return { inner: "", defs: "" };
    if (cls === "shapePath") {
      var d = sketchPathData(layer, x, y);
      if (d) inner += '<path d="' + d + '"' + attrs + ' fill-rule="evenodd"/>';
    } else if (cls === "rectangle") {
      var radius = sketchRadius(layer);
      inner += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' +
        (radius ? ' rx="' + radius + '" ry="' + radius + '"' : "") + attrs + "/>";
    } else if (cls === "oval") {
      inner += '<ellipse cx="' + (x + w / 2) + '" cy="' + (y + h / 2) + '" rx="' + (w / 2) + '" ry="' + (h / 2) + '"' + attrs + "/>";
    } else if (cls === "polygon" || cls === "star" || cls === "triangle") {
      var count = Math.max(3, num(layer.pointCount, 3));
      var cx = x + w / 2;
      var cy = y + h / 2;
      var pts = [];
      var pointCount = cls === "triangle" ? 3 : count;
      for (var p = 0; p < pointCount; p += 1) {
        var angle = -Math.PI / 2 + (p * Math.PI * 2) / pointCount;
        pts.push((cx + Math.cos(angle) * w / 2) + "," + (cy + Math.sin(angle) * h / 2));
      }
      if (cls === "star") {
        for (var s = 0; s < pointCount; s += 1) {
          var ia = -Math.PI / 2 + ((s + 0.5) * Math.PI * 2) / pointCount;
          pts.push((cx + Math.cos(ia) * w / 4) + "," + (cy + Math.sin(ia) * h / 4));
        }
      }
      inner += '<polygon points="' + pts.join(" ") + '"' + attrs + "/>";
    }
    return { inner: inner, defs: paint.defs };
  }

  function vectorHasPaint(style) {
    return !!(style && ((style.fills && style.fills.length) || (style.borders && style.borders.length)));
  }

  function vectorNodeMarkup(node, inheritedStyle, ctx, offsetX, offsetY, seed, isRoot, paintOverride, boxW, boxH) {
    if (!node || node.isVisible === false || node.hasClippingMask) return "";
    var resolved = sketchStyleFor(node, ctx);
    var nodeStyle = vectorHasPaint(resolved) ? resolved : inheritedStyle;
    var cls = node._class;
    if (cls === "shapeGroup" || cls === "group" || cls === "artboard" || cls === "symbolMaster") {
      var ownPaint = vectorHasPaint(resolved) ? sketchSvgPaint(nodeStyle, seed, boxW, boxH) : null;
      var paint = ownPaint || paintOverride;
      var defs = ownPaint ? ownPaint.defs : "";
      var childX = isRoot ? 0 : offsetX + num(node.frame && node.frame.x);
      var childY = isRoot ? 0 : offsetY + num(node.frame && node.frame.y);
      var out = defs;
      (node.layers || []).forEach(function (child, index) {
        out += vectorNodeMarkup(child, nodeStyle, ctx, childX, childY, seed + "-" + index, false, paint, boxW, boxH);
      });
      return out;
    }
    var leafPaint = paintOverride;
    var leafDefs = "";
    if (vectorHasPaint(resolved)) {
      leafPaint = sketchSvgPaint(nodeStyle, seed, boxW, boxH);
      leafDefs = leafPaint.defs;
    }
    var leafX = isRoot ? 0 : offsetX + num(node.frame && node.frame.x);
    var leafY = isRoot ? 0 : offsetY + num(node.frame && node.frame.y);
    var markup = sketchShapeMarkup(node, nodeStyle, leafX, leafY, seed, false, leafPaint, boxW, boxH);
    return leafDefs + markup.inner;
  }

  function sketchVectorLayer(layer, style, ctx, seed) {
    var frame = layer.frame || {};
    var boxW = Math.max(1, num(frame.width));
    var boxH = Math.max(1, num(frame.height));
    return { inner: vectorNodeMarkup(layer, style, ctx, 0, 0, seed, true, null, boxW, boxH) };
  }

  function sketchRadius(layer) {
    if (layer._class === "oval") {
      return Math.min(num(layer.frame && layer.frame.width), num(layer.frame && layer.frame.height)) / 2;
    }
    if (layer.fixedRadius != null) return num(layer.fixedRadius);
    var points = layer.points;
    if (points && points.length && points[0].cornerRadius != null) return num(points[0].cornerRadius);
    var inner = layer.layers && layer.layers[0];
    if (inner && inner.points && inner.points.length && inner.points[0].cornerRadius != null) {
      return num(inner.points[0].cornerRadius);
    }
    if (inner && inner._class === "oval") return Math.min(num(layer.frame && layer.frame.width), num(layer.frame && layer.frame.height)) / 2;
    return 0;
  }

  function sketchText(layer, style, overrideText) {
    var content = layer.attributedString && layer.attributedString.string;
    if (overrideText != null) content = overrideText;
    if (content == null) return null;
    content = String(content);
    if (!content.trim()) return null;
    var attrs = (layer.attributedString.attributes && layer.attributedString.attributes[0] &&
      layer.attributedString.attributes[0].attributes) || {};
    var encoded = (style && style.textStyle && style.textStyle.encodedAttributes) || {};
    var font = encoded.MSAttributedStringFontAttribute || attrs.MSAttributedStringFontAttribute || {};
    var fontAttrs = font.attributes || {};
    var color = sketchColor(encoded.MSAttributedStringColorAttribute || attrs.MSAttributedStringColorAttribute) ||
      { hex: "#1F2126", alpha: 1 };
    var paragraph = encoded.paragraphStyle || attrs.paragraphStyle || {};
    var size = num(fontAttrs.size, 14);
    var lineHeight = num(paragraph.maximumLineHeight, num(paragraph.minimumLineHeight, Math.round(size * 1.4)));
    var align = paragraph.alignment === 1 ? "right" : paragraph.alignment === 2 ? "center" : "left";
    var weight = fontNameWeight(fontAttrs.name);
    return {
      content: content,
      size: r1(size),
      weight: weight,
      family: fontFamily(fontAttrs.name),
      lineHeight: r1(lineHeight),
      color: color,
      align: align,
      letterSpacing: num(encoded.kerning, 0)
    };
  }

  function sketchStyleFor(layer, ctx) {
    var shared = layer.sharedStyleID && ctx.shared ? ctx.shared[layer.sharedStyleID] : null;
    return mergeSketchStyle(shared, layer.style);
  }

  function buildSketchLayers(node, offsetX, offsetY, depth, out, ctx, overrides) {
    var sx = ctx.scaleX == null ? 1 : ctx.scaleX;
    var sy = ctx.scaleY == null ? 1 : ctx.scaleY;
    var children = node.layers || [];
    children.forEach(function (layer) {
      if (layer.isVisible === false) return;
      if (layer.hasClippingMask) return;
      var ov = overrides && layer.do_objectID ? overrides[layer.do_objectID] : null;
      if (ov && (ov.isVisible === "0" || ov.isVisible === 0 || ov.isVisible === false)) return;
      var frame = layer.frame || {};
      var x = offsetX + num(frame.x) * sx;
      var y = offsetY + num(frame.y) * sy;
      var w = Math.max(1, num(frame.width) * sx);
      var h = Math.max(1, num(frame.height) * sy);
      var cls = layer._class;
      var name = layer.name || SHAPE_NAMES[cls] || "图层";

      if (cls === "group" || cls === "artboard" || cls === "symbolMaster" || cls === "page") {
        buildSketchLayers(layer, x, y, depth + 1, out, ctx, overrides);
        return;
      }
      if (cls === "text") {
        var text = sketchText(layer, sketchStyleFor(layer, ctx), ov && ov.stringValue);
        if (!text) return;
        var textStyle = sketchStyleFor(layer, ctx);
        out.push({
          name: name, kind: "text", x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
          depth: depth + 1, text: text, fill: text.color,
          opacity: num(textStyle.contextSettings && textStyle.contextSettings.opacity, 1),
          fixed: layer.textBehaviour === 1,
          rotate: num(layer.rotation, 0) || undefined
        });
        return;
      }
      if (cls === "bitmap") {
        var ref = layer.image && layer.image._ref;
        var src = ref ? ctx.zipImages.lookup(ref) : "";
        var bitmapStyle = sketchStyleFor(layer, ctx);
        if (src) {
          out.push({
            name: name, kind: "image", x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
            depth: depth + 1, src: src, fit: "cover", radius: r1(sketchRadius(layer)),
            opacity: num(bitmapStyle.contextSettings && bitmapStyle.contextSettings.opacity, 1),
            rotate: num(layer.rotation, 0) || undefined
          });
        } else {
          ctx.stats.missing += 1;
          out.push({
            name: name, kind: "shape", x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
            depth: depth + 1, fill: { hex: "#F2F4F7", alpha: 1 }, radius: r1(sketchRadius(layer)),
            border: { width: 1, color: { hex: "#C9CFDA", alpha: 1 }, style: "dashed" },
            opacity: 0.85, placeholder: true, note: "位图缺失"
          });
        }
        return;
      }
      if (cls === "slice") return;

      if (cls === "symbolInstance") {
        var masterId = (ov && ov.symbolID) || layer.symbolID;
        var master = masterId ? ctx.masters[masterId] : null;
        if (master && !ctx.visiting[masterId]) {
          ctx.stats.resolvedSymbols += 1;
          var masterFrame = master.frame || {};
          var masterW = Math.max(1, num(masterFrame.width, w));
          var masterH = Math.max(1, num(masterFrame.height, h));
          ctx.visiting[masterId] = true;
          buildSketchLayers(master, x, y, depth + 2, out, {
            scaleX: w / masterW,
            scaleY: h / masterH,
            stats: ctx.stats,
            shared: ctx.shared,
            masters: ctx.masters,
            zipImages: ctx.zipImages,
            visiting: ctx.visiting
          }, Object.assign({}, overrides, sketchOverrideMap(layer)));
          delete ctx.visiting[masterId];
          return;
        }
        ctx.stats.symbols += 1;
        var instanceStyle = sketchStyleFor(layer, ctx);
        out.push({
          name: name, kind: "shape", x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
          depth: depth + 1, fill: { hex: "#F2F4F7", alpha: 1 }, radius: 4,
          border: { width: 1, color: { hex: "#C9CFDA", alpha: 1 }, style: "dashed" },
          opacity: num(instanceStyle.contextSettings && instanceStyle.contextSettings.opacity, 1) * 0.85,
          placeholder: true, note: "组件实例（未解析）"
        });
        return;
      }

      var style = sketchStyleFor(layer, ctx);
      if (ov && ov.layerStyle) {
        try {
          var overrideStyle = typeof ov.layerStyle === "string" ? JSON.parse(ov.layerStyle) : ov.layerStyle;
          style = mergeSketchStyle(null, overrideStyle);
        } catch (error) { /* keep the original style */ }
      }

      if (cls === "shapeGroup" || cls === "shapePath" || cls === "polygon" ||
          cls === "star" || cls === "triangle") {
        var vector = sketchVectorLayer(layer, style, ctx,
          "v" + String(layer.do_objectID || (out.length + "-" + depth)).replace(/[^A-Za-z0-9_-]/g, ""));
        if (!vector.inner) return;
        var vectorColors = String(vector.inner).match(/#[0-9A-Fa-f]{6}/g) || [];
        var vectorFill = sketchFill(style.fills);
        out.push({
          name: name, kind: "vector", x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
          depth: depth + 1, svg: vector.inner,
          vw: Math.max(1, r1(num(frame.width))), vh: Math.max(1, r1(num(frame.height))),
          vectorColors: vectorColors.map(function (hex) { return hex.toUpperCase(); }),
          fill: vectorFill.color || null, gradient: vectorFill.gradient || null,
          border: sketchBorder(style.borders), shadow: sketchShadow(style.shadows),
          radius: r1(sketchRadius(layer)),
          opacity: num(style.contextSettings && style.contextSettings.opacity, 1),
          rotate: num(layer.rotation, 0) || undefined
        });
        return;
      }

      var created = sketchFill(style.fills);
      var radius = sketchRadius(layer);
      out.push({
        name: name,
        kind: "shape",
        x: r1(x), y: r1(y), w: Math.max(1, r1(w)), h: Math.max(1, r1(h)),
        depth: depth + 1,
        fill: created.color || null,
        gradient: created.gradient || null,
        radius: r1(radius),
        border: sketchBorder(style.borders),
        shadow: sketchShadow(style.shadows),
        opacity: num(style.contextSettings && style.contextSettings.opacity, 1),
        rotate: num(layer.rotation, 0) || undefined
      });
    });
  }

  async function parseSketch(file) {
    var buffer = await file.arrayBuffer();
    var zip = readZip(buffer);
    var documentText = await zipText(zip, "document.json");
    if (!documentText) throw new Error("Sketch 文件缺少 document.json");
    var documentJson;
    try {
      documentJson = JSON.parse(documentText);
    } catch (error) {
      throw new Error("Sketch 文档内容无法解析");
    }

    var imageEntries = Object.keys(zip.entries).filter(function (name) {
      return /^images\/.+\.(png|jpe?g|gif|webp)$/i.test(name);
    });
    var images = {};
    for (var i = 0; i < imageEntries.length; i += 1) {
      var entryName = imageEntries[i];
      var data = await zip.read(entryName);
      if (!data) continue;
      var base = entryName.replace(/^images\//, "").replace(/\.[^.]+$/, "");
      var type = /\.jpe?g$/i.test(entryName) ? "image/jpeg" : /\.gif$/i.test(entryName) ? "image/gif" : "image/png";
      var blob = new Blob([data], { type: type });
      var dataUrl = await new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || "")); };
        reader.onerror = function () { resolve(""); };
        reader.readAsDataURL(blob);
      });
      if (dataUrl) images[base] = dataUrl;
    }

    var zipImages = {
      lookup: function (ref) {
        var clean = String(ref || "").replace(/^images\//, "").replace(/\.[^.]+$/, "");
        return images[clean] || "";
      }
    };

    var pageRefs = (documentJson.pages || []).map(function (page) { return page._ref; }).filter(Boolean);
    var pages = [];
    for (var p = 0; p < pageRefs.length; p += 1) {
      var ref = pageRefs[p];
      var pageName = /\.json$/.test(ref) ? ref : ref + ".json";
      var pageText = await zipText(zip, pageName);
      if (!pageText) pageText = await zipText(zip, ref);
      if (!pageText) continue;
      var page;
      try { page = JSON.parse(pageText); } catch (error) { continue; }
      pages.push(page);
    }

    var shared = {};
    var containers = [
      documentJson.layerStyles, documentJson.sharedLayerStyles,
      documentJson.layerTextStyles, documentJson.sharedTextStyles
    ];
    containers.forEach(function (container) {
      styleContainerObjects(container).forEach(function (item) {
        if (item && item.do_objectID) shared[item.do_objectID] = item;
      });
    });
    (documentJson.foreignLayerStyles || []).forEach(function (item) {
      var local = item && (item.localSharedStyle || item.localSharedTextStyle);
      if (local && local.do_objectID) shared[local.do_objectID] = local;
    });
    (documentJson.foreignTextStyles || []).forEach(function (item) {
      var local = item && (item.localSharedTextStyle || item.localSharedStyle);
      if (local && local.do_objectID) shared[local.do_objectID] = local;
    });

    var masters = {};
    function collectSymbols(layers) {
      (layers || []).forEach(function (layer) {
        if (layer._class === "symbolMaster" && layer.symbolID) masters[layer.symbolID] = layer;
        if (layer.layers && layer.layers.length) collectSymbols(layer.layers);
      });
    }
    pages.forEach(function (page) { collectSymbols(page.layers); });
    (documentJson.foreignSymbols || []).forEach(function (item) {
      [item && item.originalMaster, item && item.localSharedSymbol, item && item.symbolMaster].forEach(function (master) {
        if (master && master._class === "symbolMaster" && master.symbolID) masters[master.symbolID] = master;
        if (master && master.layers) collectSymbols(master.layers);
      });
    });
    styleContainerObjects(documentJson.layerSymbols).forEach(function (symbol) {
      if (symbol && symbol.symbolID && symbol._class === "symbolMaster") masters[symbol.symbolID] = symbol;
    });

    var artboards = [];
    var stats = { missing: 0, symbols: 0, resolvedSymbols: 0 };
    pages.forEach(function (page) {
      var pageLayers = page.layers || [];
      pageLayers.forEach(function (layer) {
        if (layer._class !== "artboard") return;
        if (layer.isVisible === false) return;
        var frame = layer.frame || {};
        var layers = [];
        buildSketchLayers(layer, 0, 0, 0, layers, {
          scaleX: 1, scaleY: 1, stats: stats, shared: shared,
          masters: masters, zipImages: zipImages, visiting: {}
        }, null);
        var bgColor = sketchColor(layer.backgroundColor);
        var artboard = {
          name: layer.name || page.name || "画板",
          page: page.name || "",
          width: Math.round(num(frame.width, 375)),
          height: Math.round(num(frame.height, 812)),
          background: bgColor ? bgColor.hex : "#FFFFFF",
          layers: layers
        };
        artboards.push(artboard);
      });
    });

    if (!artboards.length) {
      /* Some Sketch documents (component libraries, scratch pages) have no
         artboard. Show their top-level layers as one board instead of
         refusing the file. */
      pages.forEach(function (page) {
        var top = (page.layers || []).filter(function (layer) {
          return layer.isVisible !== false && layer.frame;
        });
        if (!top.length) return;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        top.forEach(function (layer) {
          var frame = layer.frame || {};
          minX = Math.min(minX, num(frame.x));
          minY = Math.min(minY, num(frame.y));
          maxX = Math.max(maxX, num(frame.x) + num(frame.width));
          maxY = Math.max(maxY, num(frame.y) + num(frame.height));
        });
        if (!isFinite(minX)) return;
        var layers = [];
        buildSketchLayers(page, -minX, -minY, 0, layers, {
          scaleX: 1, scaleY: 1, stats: stats, shared: shared,
          masters: masters, zipImages: zipImages, visiting: {}
        }, null);
        artboards.push({
          name: page.name || "画板",
          page: page.name || "",
          width: Math.max(1, Math.round(maxX - minX)),
          height: Math.max(1, Math.round(maxY - minY)),
          background: "#FFFFFF",
          layers: layers
        });
      });
    }

    if (!artboards.length) throw new Error("这个 Sketch 文件里没有找到画板");
    return {
      name: fileBase(file.name),
      format: "sketch",
      render: "layers",
      warnings: [
        stats.missing ? stats.missing + " 张位图缺失" : "",
        stats.symbols ? stats.symbols + " 个组件实例没有找到源组件，已按占位处理" : "",
        stats.resolvedSymbols ? stats.resolvedSymbols + " 个组件实例已展开" : ""
      ].filter(Boolean).join("，"),
      artboards: artboards
    };
  }

  /* --------------------------- raster parser -------------------------- */

  function extractPalette(img) {
    var max = 160;
    var scale = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    var w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    var h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, w, h);
    var data;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (error) {
      return [];
    }
    var buckets = {};
    var total = 0;
    for (var i = 0; i < data.length; i += 4) {
      var a = data[i + 3];
      if (a < 180) continue;
      var r = data[i], g = data[i + 1], b = data[i + 2];
      var key = (r >> 4) + "-" + (g >> 4) + "-" + (b >> 4);
      var bucket = buckets[key] || (buckets[key] = { r: 0, g: 0, b: 0, n: 0 });
      bucket.r += r; bucket.g += g; bucket.b += b; bucket.n += 1;
      total += 1;
    }
    var list = Object.keys(buckets).map(function (key) {
      var bucket = buckets[key];
      return {
        hex: rgbHex(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n),
        count: bucket.n
      };
    }).sort(function (a, b) { return b.count - a.count; });

    var picked = [];
    list.forEach(function (item) {
      if (picked.length >= 8) return;
      var n = parseInt(item.hex.slice(1), 16);
      var pr = n >> 16, pg = (n >> 8) & 255, pb = n & 255;
      var close = picked.some(function (other) {
        var m = parseInt(other.hex.slice(1), 16);
        return Math.abs((m >> 16) - pr) + Math.abs(((m >> 8) & 255) - pg) + Math.abs((m & 255) - pb) < 42;
      });
      if (!close) picked.push({ hex: item.hex, count: item.count, percent: total ? Math.round((item.count / total) * 1000) / 10 : 0 });
    });
    return picked;
  }

  async function parseRaster(file) {
    var dataUrl = await fileToDataUrl(file);
    var img = await loadImage(dataUrl);
    var width = img.naturalWidth || img.width;
    var height = img.naturalHeight || img.height;
    var palette = extractPalette(img);
    return {
      name: fileBase(file.name),
      format: "image",
      render: "image",
      imageSrc: dataUrl,
      warnings: "位图没有可读取的图层结构，已按画板图片展示；颜色、尺寸、切图与测量仍可用于交付。",
      artboards: [{
        name: fileBase(file.name),
        width: width,
        height: height,
        background: "#FFFFFF",
        palette: palette,
        layers: [{
          name: "设计稿图片", kind: "image", x: 0, y: 0, w: width, h: height, depth: 1, src: dataUrl, fit: "fill"
        }]
      }]
    };
  }

  /* ----------------------------- parsing ------------------------------ */

  /* Imported layers are stored as a flat list in painting order. Their real
     parent is the nearest earlier layer that contains them, which the depth
     numbers already describe. Keeping it lets the annotation page measure a
     layer against its parent instead of against the whole board. */
  function assignParents(artboard) {
    var stack = [];
    (artboard.layers || []).forEach(function (layer, index) {
      if (layer.kind === "clip") {
        stack.push({ depth: layer.depth || 1, index: -1, clip: true });
        return;
      }
      var depth = Number(layer.depth) || 1;
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      if (layer.parent == null) {
        var parent = null;
        for (var i = stack.length - 1; i >= 0; i -= 1) {
          if (!stack[i].clip && stack[i].index >= 0) { parent = stack[i].index; break; }
        }
        layer.parent = parent;
      }
      stack.push({ depth: depth, index: index });
    });
  }

  async function parseFile(file, onStep) {
    var kind = fileKind(file);
    if (!kind) throw new Error("暂不支持这种格式，请上传 Sketch、PSD、Figma、SVG、PNG、JPG 或 WebP");
    if (file.size > 1024 * 1024 * 1024) throw new Error("文件超过 1GB，无法处理");
    if (onStep) onStep(kind === "psd" ? "读取 Photoshop 图层" : kind === "fig" ? "读取 Figma 图层" : "读取文件");
    var design;
    if (kind === "sketch") design = await parseSketch(file);
    else if (kind === "psd") {
      if (!window.PSDImport) throw new Error("PSD 解析组件没有加载，请刷新页面后重试");
      design = await window.PSDImport.parse(file);
      design.name = fileBase(file.name);
    } else if (kind === "fig") {
      if (!window.FIGImport) throw new Error("Figma 解析组件没有加载，请刷新页面后重试");
      design = await window.FIGImport.parse(file, onStep);
      design.name = fileBase(file.name);
      design.artboards.forEach(function (board) {
        if (board.name === "Figma 文件") board.name = fileBase(file.name);
      });
    } else if (kind === "svg") design = await parseSvg(file);
    else design = await parseRaster(file);
    if (kind === "psd" || kind === "fig") {
      var baseName = fileBase(file.name);
      design.artboards.forEach(function (board, index) {
        if (!board.name || board.name === "Photoshop 画板") {
          board.name = design.artboards.length > 1 ? baseName + " · " + (index + 1) : baseName;
        }
      });
    }
    design.id = uid("design");
    design.fileName = file.name;
    design.createdAt = Date.now();
    design.size = file.size;
    design.parserVersion = PARSER_VERSION;
    design.artboards.forEach(function (artboard, index) {
      artboard.id = design.id + "-a" + index;
      assignParents(artboard);
    });
    if (onStep) onStep("完成");
    return design;
  }

  function parseFigmaUrl(url, token, onStep) {
    if (!window.FIGURL) throw new Error("Figma 链接导入组件没有加载，请刷新页面后重试");
    return window.FIGURL.parse(url, token, onStep).then(function (design) {
      design.id = uid("design");
      design.fileName = design.fileName || design.name + "（Figma 链接）";
      design.createdAt = Date.now();
      design.size = 0;
      design.parserVersion = PARSER_VERSION;
      design.artboards.forEach(function (artboard, index) {
        artboard.id = design.id + "-a" + index;
        assignParents(artboard);
      });
      return design;
    });
  }

  /* ---------------------------- rendering ----------------------------- */

  /* Layers keep their own picture, but the HTML only carries a short key:
     inlining hundreds of megabytes of base64 in one string froze the page. */
  var assetUrls = window.__DI_ASSET_URLS || (window.__DI_ASSET_URLS = {});
  var assetKeys = window.__DI_ASSET_KEYS || (window.__DI_ASSET_KEYS = {});
  var assetSeq = window.__DI_ASSET_SEQ || 0;

  function assetKey(src) {
    if (!src) return "";
    if (assetKeys[src]) return assetKeys[src];
    assetSeq += 1;
    window.__DI_ASSET_SEQ = assetSeq;
    var key = "a" + assetSeq;
    assetKeys[src] = key;
    assetUrls[key] = src;
    return key;
  }

  function hydrateAssets(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll("img[data-di-asset]"), function (img) {
      var src = assetUrls[img.getAttribute("data-di-asset")];
      if (src && img.getAttribute("src") !== src) img.setAttribute("src", src);
    });
    /* A layer can stack a photo, a tint and a gradient. The recipe lists them
       top first, which is also the order CSS paints background layers in. */
    var filled = [];
    if (root.nodeType === 1 && root.hasAttribute("data-di-fills")) filled.push(root);
    filled = filled.concat(Array.prototype.slice.call(root.querySelectorAll("[data-di-fills]")));
    filled.forEach(function (el) {
      var recipe;
      try { recipe = JSON.parse(el.getAttribute("data-di-fills") || "[]"); } catch (error) { return; }
      var images = [];
      var sizes = [];
      recipe.forEach(function (item) {
        if (item.k) {
          var src = assetUrls[item.k];
          if (!src) return;
          images.push('url("' + src + '")');
          sizes.push(item.s === "fill" ? "100% 100%" : item.s === "contain" ? "contain" : "cover");
        } else if (item.g) {
          images.push(item.g);
          sizes.push("auto");
        } else if (item.c) {
          images.push("linear-gradient(" + item.c + ", " + item.c + ")");
          sizes.push("auto");
        }
      });
      if (!images.length) return;
      el.style.backgroundImage = images.join(", ");
      el.style.backgroundSize = sizes.join(", ");
      el.style.backgroundPosition = "center";
      el.style.backgroundRepeat = "no-repeat";
    });
    /* A picture board (and a board using Figma's whole-board fallback)
       carries its background on the screen element itself, which is not
       part of querySelectorAll's results. */
    var backgrounds = [];
    if (root.nodeType === 1 && root.hasAttribute("data-di-bg")) backgrounds.push(root);
    backgrounds = backgrounds.concat(Array.prototype.slice.call(root.querySelectorAll("[data-di-bg]")));
    backgrounds.forEach(function (el) {
      var src = assetUrls[el.getAttribute("data-di-bg")];
      if (src && el.style.backgroundImage.indexOf("data:") === -1) {
        el.style.backgroundImage = "url(\"" + src + "\")";
        el.style.backgroundSize = el.getAttribute("data-di-bg-size") || "cover";
        el.style.backgroundPosition = "center";
      }
    });
  }

  function layerStyle(layer, transparent) {
    var parts = [
      "left:" + layer.x + "px",
      "top:" + layer.y + "px",
      "width:" + layer.w + "px",
      "height:" + layer.h + "px"
    ];
    var radius = typeof layer.radius === "number"
      ? (layer.radius ? layer.radius + "px" : "")
      : (layer.radius || "");
    if (radius) parts.push("border-radius:" + radius);
    if (layer.rotate) parts.push("transform:rotate(" + layer.rotate + "deg)");
    if (layer.opacity != null && layer.opacity < 1) parts.push("opacity:" + layer.opacity);
    if (transparent && !layer.overlay) {
      parts.push("color:transparent");
      parts.push("-webkit-text-fill-color:transparent");
      parts.push("background:transparent");
      return parts.join(";");
    }

    if (layer.kind === "vector") {
      /* The artwork is in the inline SVG; a background here would paint its
         bounding box (for example a solid bar behind a wordmark). */
      if (layer.filter) parts.push("filter:" + layer.filter);
      parts.push("overflow:visible");
      return parts.join(";");
    }

    if (layer.kind === "text" && layer.text) {
      var t = layer.text;
      parts.push("font-family:" + fontStackFor(t.family));
      parts.push("font-size:" + t.size + "px");
      parts.push("font-weight:" + t.weight);
      if (t.italic) parts.push("font-style:italic");
      parts.push("line-height:" + t.lineHeight + "px");
      parts.push("color:" + cssColor(t.color));
      parts.push("text-align:" + t.align);
      parts.push("overflow:visible");
      if (t.letterSpacing) parts.push("letter-spacing:" + t.letterSpacing + "px");
      if (t.textCase) parts.push("text-transform:" + t.textCase);
      if (t.decoration) parts.push("text-decoration:" + t.decoration);
      if (layer.blend) parts.push("mix-blend-mode:" + layer.blend);
      if (t.nowrap) parts.push("white-space:pre");
      else if (layer.fixed) parts.push("white-space:pre-wrap");
      return parts.join(";");
    }
    var shadows = [];
    if (layer.shadow) shadows.push(layer.shadow);
    if (layer.fills && layer.fills.length) {
      /* Stacked fills are painted by hydrateAssets, which knows the picture
         addresses; a solid at the bottom still gives a stable base colour. */
      for (var f = 0; f < layer.fills.length; f += 1) {
        if (layer.fills[f].solid) { parts.push("background-color:" + cssColor(layer.fills[f].solid)); break; }
      }
    } else if (layer.gradient) parts.push("background:" + layer.gradient);
    else if (layer.fill) parts.push("background:" + cssColor(layer.fill));
    if (layer.border) {
      var border = layer.border;
      var borderColor = cssColor(border.color);
      if (border.sides) {
        /* Different weights per side cannot come from one box-shadow. */
        parts.push("border-style:" + border.style);
        parts.push("border-color:" + borderColor);
        parts.push("border-width:" + [border.sides.top, border.sides.right, border.sides.bottom, border.sides.left]
          .map(function (value) { return (Number(value) || 0) + "px"; }).join(" "));
      } else if (border.width) {
        if (border.style === "solid" && border.align === "inside") {
          shadows.push("inset 0 0 0 " + border.width + "px " + borderColor);
        } else if (border.style === "solid" && border.align === "outside") {
          shadows.push("0 0 0 " + border.width + "px " + borderColor);
        } else {
          parts.push("border:" + border.width + "px " + border.style + " " + borderColor);
        }
      }
    }
    if (shadows.length) parts.push("box-shadow:" + shadows.join(", "));
    if (layer.filter) parts.push("filter:" + layer.filter);
    if (layer.backdrop) parts.push("backdrop-filter:" + layer.backdrop + ";-webkit-backdrop-filter:" + layer.backdrop);
    if (layer.kind === "group" && layer.clipContent) parts.push("overflow:hidden");
    if (layer.blend) parts.push("mix-blend-mode:" + layer.blend);
    return parts.join(";");
  }

  function runsHtml(text, transparent) {
    return text.runs.map(function (run) {
      var style = "font-size:" + run.size + "px;font-weight:" + run.weight + ";font-family:" + fontStackFor(run.family);
      if (run.italic) style += ";font-style:italic";
      if (run.letterSpacing) style += ";letter-spacing:" + run.letterSpacing + "px";
      if (run.textCase) style += ";text-transform:" + run.textCase;
      if (run.decoration) style += ";text-decoration:" + run.decoration;
      if (run.color && !transparent) style += ";color:" + cssColor(run.color);
      return '<span style="' + esc(style) + '">' + esc(run.t) + "</span>";
    }).join("");
  }

  function textInner(layer, transparent) {
    if (layer.textSrc && !transparent) {
      return '<img class="pj-di-text-image" data-di-asset="' + assetKey(layer.textSrc) + '" alt="" draggable="false">';
    }
    var text = layer.text;
    var body = text.runs && text.runs.length ? runsHtml(text, transparent) : esc(text.content);
    if (text.clamp) {
      return '<div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:' + text.clamp +
        ';overflow:hidden;width:100%">' + body + "</div>";
    }
    if (text.alignV && text.alignV !== "top" && layer.fixed) {
      return '<div style="display:flex;flex-direction:column;justify-content:' +
        (text.alignV === "center" ? "center" : "flex-end") + ';height:100%;width:100%">' + body + "</div>";
    }
    return body;
  }

  /* The picture addresses a stacked fill needs are not known until the
     assets are hydrated, so the layer carries a short recipe instead. */
  function fillsRecipe(layer) {
    if (!layer.fills || !layer.fills.length) return "";
    var recipe = [];
    for (var i = layer.fills.length - 1; i >= 0; i -= 1) {
      var fill = layer.fills[i];
      if (fill.image && fill.image.src) recipe.push({ k: assetKey(fill.image.src), s: fill.image.fit || "cover" });
      else if (fill.gradient) recipe.push({ g: fill.gradient });
      else if (fill.solid) recipe.push({ c: cssColor(fill.solid) });
    }
    return recipe.length ? JSON.stringify(recipe) : "";
  }

  function layerHtml(layer, index, transparent) {
    /* A text layer can keep the board picture as its background and still be
       drawn as real text: the sampled fill hides the picture's own letters,
       then the browser renders this one crisply. Layers whose background is
       not a single colour stay transparent so the picture's text is kept. */
    var sharpText = Boolean(textSharpRender && transparent && layer.kind === "text" &&
      layer.text && layer.textBg && !layer.textSrc);
    var shown = sharpText ? false : transparent;
    var cls = "pj-di-layer pj-di-" + layer.kind;
    var recipe = shown ? "" : fillsRecipe(layer);
    var attrs = ' class="' + cls + '" data-di-index="' + index +
      '" data-spec-keep="1" data-spec-name="' + esc(layer.name) + '" data-spec-kind="' + esc(layer.kind) + '" data-spec-depth="' + (layer.depth || 1) + '"' +
      (layer.parent != null ? ' data-spec-parent="' + layer.parent + '"' : "") +
      (recipe ? ' data-di-fills="' + esc(recipe) + '"' : "") +
      (layer.src && layer.kind !== "image" && !shown && !recipe
        ? ' data-di-bg="' + assetKey(layer.src) + '" data-di-bg-size="' + (layer.fit === "fill" ? "100% 100%" : "cover") + '"'
        : "");
    var style = "position:absolute;" + layerStyle(layer, shown);
    if (sharpText) {
      style += ";background:" + layer.textBg + ";box-shadow:0 0 0 calc(2px * var(--sp-inv, 1)) " + layer.textBg + ";white-space:";
      style += layer.text.size && layer.h <= layer.text.size * 1.9 &&
        String(layer.text.content || "").indexOf("\n") === -1 ? "nowrap" : "pre-wrap";
      attrs += ' data-di-sharp="1"';
    }
    var inner = "";
    if (layer.kind === "text" && layer.text) {
      inner = textInner(layer, shown);
    }
    if (layer.kind === "image" && layer.src && !transparent && !recipe) {
      var imgStyle = "width:100%;height:100%;display:block;object-fit:" +
        (layer.fit === "fill" ? "fill" : layer.fit === "contain" ? "contain" : "cover");
      if (layer.img) {
        var m = layer.img;
        var shearX = (Number(m.m01) || 0) * (layer.h / (layer.w || 1));
        var shearY = (Number(m.m10) || 0) * (layer.w / (layer.h || 1));
        imgStyle = "width:100%;height:100%;display:block;max-width:none;object-fit:fill;transform-origin:0 0;transform:matrix(" +
          [m.m00, shearY, shearX, m.m11, (Number(m.m02) || 0) * layer.w, (Number(m.m12) || 0) * layer.h]
            .map(function (value) { return Math.round(value * 10000) / 10000; }).join(",") + ")";
      }
      inner = '<div style="position:absolute;inset:0;overflow:hidden;border-radius:inherit"><img data-di-asset="' + assetKey(layer.src) + '" alt="" draggable="false" style="' + imgStyle + '"></div>';
    }
    if (layer.kind === "vector" && layer.svg && (!transparent || layer.overlay)) {
      vectorSeq += 1;
      inner = '<svg class="pj-di-vector" viewBox="0 0 ' + (layer.vw || layer.w) + " " + (layer.vh || layer.h) +
        '" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true" ' +
        'style="display:block;overflow:visible">' + safeSvg(layer.svg, "dv" + vectorSeq + "-") + "</svg>";
    }
    if (layer.kind === "group") {
      style += ";pointer-events:none";
    }
    return "<div" + attrs + ' style="' + esc(style) + '">' + inner + "</div>";
  }

  /* A Figma mask clips the layers that follow it in the same group. The clip
     wrapper keeps those layers at their board coordinates. */
  function clipHtml(layers, start, end, transparent) {
    var layer = layers[start];
    var box = layer.clipBox || layer;
    var radius = box.radius;
    var radiusCss = typeof radius === "number" ? (radius ? radius + "px" : "") : (radius || "");
    var maskCss = "";
    if (layer.maskSrc && !transparent) {
      maskCss = ';mask-image:url("' + layer.maskSrc + '");-webkit-mask-image:url("' + layer.maskSrc +
        '");mask-size:100% 100%;-webkit-mask-size:100% 100%;mask-repeat:no-repeat;-webkit-mask-repeat:no-repeat;mask-position:center;-webkit-mask-position:center';
    }
    var html = '<div class="pj-di-clip" style="' + esc("position:absolute;left:" + box.x + "px;top:" + box.y +
      "px;width:" + box.w + "px;height:" + box.h + "px;overflow:hidden" +
      (radiusCss ? ";border-radius:" + radiusCss : "") + maskCss) + '">' +
      '<div class="pj-di-clip-inner" style="position:absolute;left:0;top:0;width:0;height:0;transform:translate(' +
      (-box.x) + "px," + (-box.y) + 'px)">';
    html += layersHtml(layers, start + 1, end, transparent);
    html += "</div></div>";
    return html;
  }

  function layersHtml(layers, start, end, transparent) {
    var html = "";
    var i = start;
    while (i < end) {
      var layer = layers[i];
      if (layer.kind === "clip") {
        var depth = layer.depth;
        var clipId = layer.clipId;
        var j = i + 1;
        while (j < end && (layers[j].depth > depth || (layers[j].depth === depth && layers[j].clipId === clipId))) {
          j += 1;
        }
        html += clipHtml(layers, i, j, transparent);
        i = j;
      } else {
        html += layerHtml(layer, i, transparent);
        i += 1;
      }
    }
    return html;
  }

  /* One board has one visual bottom layer: a raster board picture or an SVG.
     Everything else is an interactive overlay, so the viewer never needs a
     source-specific branch. */
  function visualOf(board) {
    if (!board) return null;
    if (board.visual && board.visual.src) return board.visual;
    if (board.previewSrc) {
      return {
        kind: board.previewVector ? "vector" : "image",
        src: board.previewSrc,
        width: board.previewWidth || board.width,
        height: board.previewHeight || board.height
      };
    }
    if (board.imageSrc) return { kind: "image", src: board.imageSrc, width: board.width, height: board.height };
    return null;
  }

  /* Lanhu's board picture is the only complete render (many designs bake
     photos and even icons into it), but its text turns soft once the picture
     is enlarged. In "sharp text" mode the picture stays and only the text
     layers are redrawn as real text on a sampled background, exactly like
     Lanhu's own annotation page: photos stay raster, letters stay vector. */
  var textSharpRender = false;

  function boardHtml(design, artboardIndex) {
    var artboard = design.artboards[artboardIndex] || design.artboards[0];
    if (!artboard) return '<div class="pj-screen"></div>';
    /* A board carrying a whole-board picture or SVG must not also paint its
       native layers on top: the two renders sit a fraction of a pixel apart
       and show doubled text, icons and borders. The layers stay in the DOM,
       transparent, so specs and distance measuring still work. */
    var visual = visualOf(artboard) ||
      (design.render === "image" && design.imageSrc ? { kind: "image", src: design.imageSrc } : null);
    var transparent = design.render === "image" || Boolean(visual);
    var boardStyle = "width:" + artboard.width + "px;height:" + artboard.height +
      "px;background:" + (artboard.background || "#FFFFFF");
    if (artboard.backgroundImage) boardStyle += ";background-image:" + artboard.backgroundImage;
    var html = '<div class="pj-screen pj-imported" style="' + esc(boardStyle) + '"' +
      ' data-spec-name="' + esc(artboard.name) + '" data-spec-kind="board" data-spec-depth="0"' +
      ' data-design="' + esc(design.id) + '" data-artboard="' + artboardIndex + '"' +
      ' data-format="' + esc(design.format) + '">';
    if (visual) {
      /* An <img> (not a CSS background) is the single visual path for both
         raster and SVG: Chrome re-rasterizes an SVG image at the zoomed
         resolution, so vector boards stay sharp at 800%. */
      html += '<img class="pj-di-base pj-di-visual" data-di-asset="' + assetKey(visual.src) +
        '" alt="" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none">';
    }
    textSharpRender = Boolean(transparent && artboard.textSharp);
    html += layersHtml(artboard.layers, 0, artboard.layers.length, transparent);
    textSharpRender = false;
    html += "</div>";
    return html;
  }

  var KIND_LABEL = { text: "文本", image: "图片", shape: "形状", vector: "矢量", group: "分组", board: "画板" };

  function checkSharpTextLayers(screen) {
    var nodes = screen.querySelectorAll(".pj-di-text[data-di-sharp]");
    Array.prototype.forEach.call(nodes, function (el) {
      var overH = el.scrollHeight - el.clientHeight;
      var overW = el.scrollWidth - el.clientWidth;
      if (overH > Math.max(4, el.clientHeight * 0.12) || overW > Math.max(4, el.clientWidth * 0.12)) {
        /* The fallback font wrapped this label differently from the design.
           Hide the repaint and let the picture's own text show through. */
        el.style.visibility = "hidden";
        el.style.background = "transparent";
        el.style.boxShadow = "none";
      }
    });
  }

  function attachBoard(screen) {
    var designId = screen.getAttribute("data-design");
    var artboardIndex = Number(screen.getAttribute("data-artboard") || 0);
    var design = designId ? window.__DI_DESIGNS && window.__DI_DESIGNS[designId] : null;
    if (!design) return;
    var artboard = design.artboards[artboardIndex];
    if (!artboard) return;
    var nodes = screen.querySelectorAll("[data-di-index]");
    Array.prototype.forEach.call(nodes, function (el) {
      el.__diLayer = artboard.layers[Number(el.getAttribute("data-di-index"))];
    });
    hydrateAssets(screen);
    checkSharpTextLayers(screen);
    screen.__diDesign = design;
    screen.__diArtboard = artboard;
  }

  /* ----------------------------- tokens ------------------------------- */

  function pushCount(map, key) {
    if (!key) return;
    map[key] = (map[key] || 0) + 1;
  }

  function tokensFor(design, artboardIndex) {
    var artboard = design.artboards[artboardIndex] || design.artboards[0];
    var colors = {};
    var texts = {};
    var radii = {};
    var shadows = {};
    var gaps = {};
    var images = [];
    var layerCount = 0;

    (artboard ? artboard.layers : []).forEach(function (layer) {
      if (layer.kind === "group" || layer.kind === "clip") return;
      layerCount += 1;
      if (layer.placeholder) return;
      if (layer.fill && layer.kind !== "text") pushCount(colors, layer.fill.hex);
      if (layer.vectorColors) layer.vectorColors.forEach(function (hex) { pushCount(colors, hex); });
      if (layer.gradient) {
        var found = String(layer.gradient).match(/#[0-9A-F]{6}/g) || [];
        found.forEach(function (hex) { pushCount(colors, hex.toUpperCase()); });
      }
      if (layer.border && layer.border.color) pushCount(colors, layer.border.color.hex);
      if (layer.text) {
        var textColor = layer.text.color && layer.text.color.hex ? layer.text.color.hex : "";
        var textContent = layer.text.content == null ? "" : String(layer.text.content);
        if (textColor) pushCount(colors, textColor);
        var key = [layer.text.size, layer.text.weight, layer.text.lineHeight, textColor, layer.text.family].join("|");
        texts[key] = texts[key] || {
          size: layer.text.size,
          weight: layer.text.weight,
          lineHeight: layer.text.lineHeight,
          color: { hex: textColor, alpha: layer.text.color && layer.text.color.alpha != null ? layer.text.color.alpha : 1 },
          family: layer.text.family,
          count: 0,
          sample: textContent.slice(0, 8)
        };
        texts[key].count += 1;
      }
      if (layer.radius) pushCount(radii, layer.radius + "px");
      if (layer.shadow) pushCount(shadows, layer.shadow);
      if (layer.kind === "image") {
        images.push({ name: layer.name, w: Math.round(layer.w), h: Math.round(layer.h), src: layer.src || "" });
      }
    });

    if (artboard && artboard.palette && artboard.palette.length) {
      artboard.palette.forEach(function (item) {
        pushCount(colors, item.hex);
      });
    }

    var leaves = (artboard ? artboard.layers : []).filter(function (layer) { return layer.kind !== "group" && layer.kind !== "clip"; });
    leaves.forEach(function (a) {
      leaves.forEach(function (b) {
        if (a === b) return;
        var overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        var overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (overlapX > Math.min(a.w, b.w) * 0.45 && b.y >= a.y + a.h - 1) {
          var gap = Math.round(b.y - (a.y + a.h));
          if (gap >= 2 && gap <= 160) pushCount(gaps, gap + "px");
        }
        if (overlapY > Math.min(a.h, b.h) * 0.45 && b.x >= a.x + a.w - 1) {
          var gapX = Math.round(b.x - (a.x + a.w));
          if (gapX >= 2 && gapX <= 160) pushCount(gaps, gapX + "px");
        }
      });
    });

    function list(map, limit) {
      return Object.keys(map).map(function (key) { return { key: key, count: map[key] }; })
        .sort(function (a, b) { return b.count - a.count; })
        .slice(0, limit || 10);
    }

    return {
      size: artboard ? { width: artboard.width, height: artboard.height } : { width: 0, height: 0 },
      background: artboard ? artboard.background : "#FFFFFF",
      format: design.format,
      fileName: design.fileName,
      warnings: design.warnings || "",
      layerCount: layerCount,
      colors: list(colors, 12).map(function (item) { return { hex: item.key, count: item.count }; }),
      texts: Object.keys(texts).map(function (key) { return texts[key]; }).sort(function (a, b) { return b.size - a.size; }).slice(0, 10),
      radii: list(radii, 8),
      shadows: list(shadows, 6),
      gaps: list(gaps, 8),
      images: images
    };
  }

  function cssVars(tokens) {
    var lines = [":root {"];
    tokens.colors.slice(0, 10).forEach(function (color, index) {
      lines.push("  --color-" + (index + 1) + ": " + color.hex + ";");
    });
    tokens.texts.slice(0, 8).forEach(function (text, index) {
      lines.push("  --text-" + (index + 1) + ": " + text.weight + " " + text.size + "px/" + text.lineHeight + 'px "' + text.family + '", "Noto Sans SC", "Microsoft YaHei", sans-serif;');
    });
    tokens.radii.slice(0, 6).forEach(function (radius, index) {
      lines.push("  --radius-" + (index + 1) + ": " + radius.key + ";");
    });
    tokens.gaps.slice(0, 8).forEach(function (gap, index) {
      lines.push("  --space-" + (index + 1) + ": " + gap.key + ";");
    });
    lines.push("}");
    return lines.join("\n");
  }

  function specJson(tokens, boardName) {
    return {
      board: boardName,
      size: tokens.size,
      format: tokens.format,
      fileName: tokens.fileName,
      layers: tokens.layerCount,
      colors: tokens.colors.map(function (c) { return c.hex; }),
      textStyles: tokens.texts.map(function (t) {
        return {
          size: t.size, weight: t.weight, lineHeight: t.lineHeight,
          color: t.color.hex, family: t.family, usage: t.count
        };
      }),
      radii: tokens.radii.map(function (r) { return r.key; }),
      shadows: tokens.shadows.map(function (s) { return s.key; }),
      spacing: tokens.gaps.map(function (g) { return g.key; }),
      assets: tokens.images.map(function (img, index) {
        return { name: img.name || "asset-" + (index + 1), width: img.w, height: img.h, format: "png" };
      })
    };
  }

  /* --------------------------- asset export --------------------------- */

  var CRC_TABLE = (function () {
    var table = [];
    for (var n = 0; n < 256; n += 1) {
      var c = n;
      for (var k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dataUrlBytes(src) {
    var comma = src.indexOf(",");
    var head = src.slice(0, comma);
    var body = src.slice(comma + 1);
    if (head.indexOf("base64") > -1) {
      var binary = atob(body);
      var out = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
      return out;
    }
    return new TextEncoder().encode(decodeURIComponent(body));
  }

  function zipFiles(files) {
    // Store-only zip: no compression, but every browser can open it.
    var encoder = new TextEncoder();
    var chunks = [];
    var central = [];
    var offset = 0;
    var now = new Date();
    var time = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() / 2)) & 0xffff;
    var date = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

    function u16(v) { return [v & 255, (v >>> 8) & 255]; }
    function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }

    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var crc = crc32(file.bytes);
      var local = [].concat([0x50, 0x4b, 0x03, 0x04], u16(20), u16(0x0800), u16(0), u16(time), u16(date),
        u32(crc), u32(file.bytes.length), u32(file.bytes.length), u16(nameBytes.length), u16(0));
      chunks.push(new Uint8Array(local), nameBytes, file.bytes);
      central.push([].concat([0x50, 0x4b, 0x01, 0x02], u16(20), u16(20), u16(0x0800), u16(0), u16(time), u16(date),
        u32(crc), u32(file.bytes.length), u32(file.bytes.length), u16(nameBytes.length), u16(0), u16(0),
        u16(0), u16(0), u32(0), u32(offset)));
      central[central.length - 1].name = nameBytes;
      offset += local.length + nameBytes.length + file.bytes.length;
    });

    var centralStart = offset;
    var centralSize = 0;
    central.forEach(function (entry) {
      var name = entry.name;
      delete entry.name;
      chunks.push(new Uint8Array(entry), name);
      centralSize += entry.length + name.length;
    });
    chunks.push(new Uint8Array([].concat([0x50, 0x4b, 0x05, 0x06], u16(0), u16(0),
      u16(files.length), u16(files.length), u32(centralSize), u32(centralStart), u16(0))));
    return new Blob(chunks, { type: "application/zip" });
  }

  async function assetsZip(design, artboardIndex) {
    var artboard = design.artboards[artboardIndex] || design.artboards[0];
    var files = [];
    var used = {};
    (artboard ? artboard.layers : []).forEach(function (layer) {
      if (layer.kind !== "image" || !layer.src || layer.src.indexOf("data:") !== 0) return;
      var base = String(layer.name || "asset").replace(/[\\/:*?"<>|\s]+/g, "-");
      if (!base || used[base]) base = base + "-" + (Object.keys(used).length + 1);
      used[base] = 1;
      var ext = layer.src.slice(5, layer.src.indexOf(";")).split("/")[1] || "png";
      if (ext === "jpeg") ext = "jpg";
      try {
        files.push({ name: base + "." + ext, bytes: dataUrlBytes(layer.src) });
      } catch (error) {
        /* skip unreadable asset */
      }
    });
    if (!files.length) return null;
    return zipFiles(files);
  }

  /* ----------------------------- storage ------------------------------ */

  /* The original file is kept so a later parser release can re-read it
     without asking the person to upload it again. */
  async function saveSource(pid, design, file) {
    if (!pid || !design || !file || !file.size) return false;
    if (file.size > 240 * 1024 * 1024) return false;
    var db = await dbOpen();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction("sources", "readwrite");
        tx.objectStore("sources").put({
          key: pid + "::" + design.id,
          pid: pid,
          designId: design.id,
          name: file.name,
          size: file.size,
          type: file.type || "",
          blob: file,
          parserVersion: PARSER_VERSION,
          savedAt: Date.now()
        });
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      } catch (error) {
        resolve(false);
      }
    });
  }

  async function loadSource(pid, designId) {
    var db = await dbOpen();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction("sources", "readonly");
        var request = tx.objectStore("sources").get(pid + "::" + designId);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () { resolve(null); };
      } catch (error) {
        resolve(null);
      }
    });
  }

  /* Every project id the database holds a record for, whichever store it is
     in. The local backup asks for this, to find designs whose project is no
     longer in the list. */
  async function storedProjects() {
    var seen = {};
    var db = await dbOpen();
    if (!db) return [];
    await new Promise(function (resolve) {
      var stores = ["projects", "uploads", "designs"].filter(function (name) {
        return db.objectStoreNames.contains(name);
      });
      if (!stores.length) { resolve(); return; }
      var left = stores.length;
      var done = function () { left -= 1; if (!left) resolve(); };
      try {
        var tx = db.transaction(stores, "readonly");
        stores.forEach(function (name) {
          var request = tx.objectStore(name).getAll();
          request.onsuccess = function () {
            (request.result || []).forEach(function (row) { if (row && row.pid) seen[row.pid] = true; });
            done();
          };
          request.onerror = done;
        });
      } catch (error) {
        resolve();
      }
    });
    return Object.keys(seen);
  }

  async function reparseSource(pid, design, onStep) {
    var source = await loadSource(pid, design.id);
    if (!source || !source.blob) return null;
    var file;
    try {
      file = new File([source.blob], source.name || design.fileName || "design.fig", {
        type: source.type || "",
        lastModified: source.savedAt || Date.now()
      });
    } catch (error) {
      return null;
    }
    var fresh = await parseFile(file, onStep);
    fresh.id = design.id;
    fresh.createdAt = design.createdAt || Date.now();
    fresh.parserVersion = PARSER_VERSION;
    return fresh;
  }

  function isStale(design) {
    return !design || !design.parserVersion || Number(design.parserVersion) < PARSER_VERSION;
  }

  function requestPersistence() {
    try {
      if (window.navigator && navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(function () { /* best effort */ });
      }
    } catch (error) {
      /* not available */
    }
  }

  var dbPromise = null;
  var openBlocked = false;

  /* The database keeps the name it was first given: everything a browser has
     stored for this site is filed under it, so another name would hide it all.
     This is the only place that opens it. */
  function dbOpen() {
    if (dbPromise) return dbPromise;
    /* An open that was blocked waits for a connection elsewhere to close, and
       every later request queues behind it without an event of its own. Asking
       again would only hang, so this page goes on without the database. */
    if (openBlocked) return Promise.resolve(null);
    dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { dbPromise = null; resolve(null); return; }
      var request;
      try {
        request = window.indexedDB.open("lantu-designs", 4);
      } catch (error) {
        dbPromise = null;
        resolve(null);
        return;
      }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "pid" });
        if (!db.objectStoreNames.contains("sources")) db.createObjectStore("sources", { keyPath: "key" });
        if (!db.objectStoreNames.contains("uploads")) db.createObjectStore("uploads", { keyPath: "pid" });
        if (!db.objectStoreNames.contains("designs")) {
          var designs = db.createObjectStore("designs", { keyPath: "key" });
          designs.createIndex("pid", "pid", { unique: false });
        }
      };
      request.onsuccess = function () {
        var db = request.result;
        /* Another tab upgrading the schema must not be blocked by this one. */
        db.onversionchange = function () {
          try { db.close(); } catch (error) { /* already closed */ }
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = function () { dbPromise = null; resolve(null); };
      request.onblocked = function () { openBlocked = true; dbPromise = null; resolve(null); };
    });
    return dbPromise;
  }

  function designKey(pid, designId) {
    return String(pid) + "|" + String(designId);
  }

  function sortDesignRecords(records) {
    return (records || []).slice().sort(function (a, b) {
      return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
  }

  async function loadProjects(pid) {
    if (memoryStore[pid]) return memoryStore[pid];
    var db = await dbOpen();
    if (db) {
      /* New layout: one record per design. */
      var records = await new Promise(function (resolve) {
        try {
          var tx = db.transaction("designs", "readonly");
          var request = tx.objectStore("designs").index("pid").getAll(pid);
          request.onsuccess = function () { resolve(request.result || []); };
          request.onerror = function () { resolve([]); };
        } catch (error) {
          resolve([]);
        }
      });
      if (records.length) {
        var list = sortDesignRecords(records).map(function (row) { return row.design; }).filter(Boolean);
        memoryStore[pid] = list;
        return list;
      }
      /* Old layout: one array for the whole project. Migrate on first read. */
      var stored = await new Promise(function (resolve) {
        try {
          var tx = db.transaction("projects", "readonly");
          var request = tx.objectStore("projects").get(pid);
          request.onsuccess = function () {
            resolve(request.result && request.result.designs ? request.result.designs : null);
          };
          request.onerror = function () { resolve(null); };
        } catch (error) {
          resolve(null);
        }
      });
      if (stored && stored.length) {
        memoryStore[pid] = stored;
        await saveProjects(pid, stored);
        try {
          var clean = db.transaction("projects", "readwrite");
          clean.objectStore("projects").delete(pid);
        } catch (error) {
          /* the per-design copy is already the truth */
        }
        return stored;
      }
    }
    try {
      var raw = window.localStorage.getItem("yt_designs_" + pid);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.length) {
          memoryStore[pid] = parsed;
          return parsed;
        }
      }
    } catch (error) {
      /* storage can be unavailable */
    }
    return [];
  }

  function mirrorLocal(pid, designs) {
    try {
      /* IndexedDB is the real store. Only mirror genuinely tiny projects to
         localStorage; serializing a 100-board project just to discover it is
         too large was taking tens of seconds on import. */
      var rough = 0;
      for (var i = 0; i < designs.length; i += 1) {
        var design = designs[i] || {};
        rough += Number(design.size) || 0;
        rough += design.previewSrc ? String(design.previewSrc).length : 0;
        if (rough > 900 * 1024) break;
      }
      if (designs.length <= 4 && rough <= 900 * 1024) {
        var raw = JSON.stringify(designs);
        if (raw.length < 1024 * 1024) window.localStorage.setItem("yt_designs_" + pid, raw);
        else window.localStorage.removeItem("yt_designs_" + pid);
      } else {
        window.localStorage.removeItem("yt_designs_" + pid);
      }
    } catch (error) {
      /* quota exceeded — IndexedDB still keeps it for this browser */
    }
  }

  async function saveProjects(pid, designs) {
    memoryStore[pid] = designs;
    requestPersistence();
    mirrorLocal(pid, designs);
    var db = await dbOpen();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction("designs", "readwrite");
        var store = tx.objectStore("designs");
        var index = store.index("pid");
        var keys = index.getAllKeys(pid);
        var keep = {};
        (designs || []).forEach(function (design, position) {
          if (design && design.id) keep[designKey(pid, design.id)] = true;
        });
        keys.onsuccess = function () {
          (keys.result || []).forEach(function (key) {
            if (!keep[key]) store.delete(key);
          });
          (designs || []).forEach(function (design, position) {
            if (!design || !design.id) return;
            store.put({ key: designKey(pid, design.id), pid: pid, design: design, order: position, savedAt: Date.now() });
          });
        };
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      } catch (error) {
        resolve(false);
      }
    });
  }

  /* One transaction, one record per incoming design. Two tabs importing at
     the same time no longer overwrite the other's whole project. */
  async function mergeProjects(pid, incoming, removeIds) {
    requestPersistence();
    var db = await dbOpen();
    var remove = {};
    (removeIds || []).forEach(function (id) { remove[id] = true; });
    var fresh = {};
    (incoming || []).forEach(function (design) { if (design && design.id) fresh[design.id] = true; });
    if (!db) {
      var current = (memoryStore[pid] || []).filter(function (design) { return !remove[design.id] && !fresh[design.id]; });
      var mergedMemory = current.concat(incoming || []);
      memoryStore[pid] = mergedMemory;
      mirrorLocal(pid, mergedMemory);
      return mergedMemory;
    }
    return new Promise(function (resolve) {
      var merged = null;
      try {
        var tx = db.transaction("designs", "readwrite");
        var store = tx.objectStore("designs");
        var index = store.index("pid");
        var request = index.getAll(pid);
        request.onsuccess = function () {
          var records = sortDesignRecords(request.result || []);
          var kept = records.filter(function (row) {
            var id = row.design && row.design.id;
            return id && !remove[id] && !fresh[id];
          });
          records.forEach(function (row) {
            var id = row.design && row.design.id;
            if (id && (remove[id] || fresh[id])) store.delete(row.key);
          });
          var order = kept.reduce(function (max, row) { return Math.max(max, Number(row.order) || 0); }, -1) + 1;
          (incoming || []).forEach(function (design) {
            if (!design || !design.id) return;
            store.put({ key: designKey(pid, design.id), pid: pid, design: design, order: order, savedAt: Date.now() });
            order += 1;
          });
          merged = kept.map(function (row) { return row.design; }).concat(incoming || []);
        };
        tx.oncomplete = function () {
          if (!merged) { resolve(null); return; }
          memoryStore[pid] = merged;
          mirrorLocal(pid, merged);
          resolve(merged);
        };
        tx.onerror = function () { resolve(null); };
        tx.onabort = function () { resolve(null); };
      } catch (error) {
        resolve(null);
      }
    });
  }

  async function saveUploads(pid, rows) {
    var db = await dbOpen();
    if (!db) return false;
    var clean = (rows || []).filter(function (row) {
      return row && row.file && row.status !== "done";
    }).map(function (row) {
      return {
        id: row.id,
        name: row.name,
        size: row.size,
        kind: row.kind,
        ext: row.ext,
        status: row.status === "parsing" ? "wait" : row.status,
        message: row.message || "",
        file: row.file
      };
    });
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction("uploads", "readwrite");
        var store = tx.objectStore("uploads");
        if (clean.length) store.put({ pid: pid, rows: clean, savedAt: Date.now() });
        else store.delete(pid);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      } catch (error) {
        resolve(false);
      }
    });
  }

  async function loadUploads(pid) {
    var db = await dbOpen();
    if (!db) return [];
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction("uploads", "readonly");
        var request = tx.objectStore("uploads").get(pid);
        request.onsuccess = function () {
          resolve(request.result && Array.isArray(request.result.rows) ? request.result.rows : []);
        };
        request.onerror = function () { resolve([]); };
      } catch (error) {
        resolve([]);
      }
    });
  }

  /* ------------------------------ sample ------------------------------ */

  function sampleSvg() {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="375" height="812" viewBox="0 0 375 812">' +
      '<defs>' +
      '<linearGradient id="hero" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2878FF"/><stop offset="1" stop-color="#5B9BFF"/></linearGradient>' +
      '<linearGradient id="lime" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#54C7A8"/><stop offset="1" stop-color="#B7EBDD"/></linearGradient>' +
      '</defs>' +
      '<rect id="screen-bg" data-name="页面背景" x="0" y="0" width="375" height="812" fill="#F6F7FB"/>' +
      '<rect id="hero-bg" data-name="顶部渐变" x="0" y="0" width="375" height="288" rx="0" fill="url(#hero)"/>' +
      '<text id="status" data-name="状态栏" x="24" y="34" font-family="PingFang SC" font-size="13" font-weight="600" fill="#FFFFFF">9:41</text>' +
      '<text id="signal" data-name="信号" x="330" y="34" font-family="PingFang SC" font-size="12" fill="#FFFFFF">5G</text>' +
      '<text id="title" data-name="主标题" x="24" y="132" font-family="PingFang SC" font-size="28" font-weight="600" fill="#FFFFFF">把灵感变成产品</text>' +
      '<text id="subtitle" data-name="副标题" x="24" y="160" font-family="PingFang SC" font-size="13" fill="#EBF2FF">设计协作 · 从想法到交付</text>' +
      '<rect id="card" data-name="任务卡片" x="24" y="196" width="327" height="132" rx="16" fill="#FFFFFF"/>' +
      '<text id="card-title" data-name="卡片标题" x="44" y="232" font-family="PingFang SC" font-size="13" font-weight="600" fill="#1F2126">今日任务</text>' +
      '<text id="card-sub" data-name="卡片说明" x="44" y="252" font-family="PingFang SC" font-size="12" fill="#2F2E3F99">3 个设计待评审</text>' +
      '<rect id="progress-track" data-name="进度背景" x="44" y="268" width="279" height="6" rx="3" fill="#EEF1F6"/>' +
      '<rect id="progress" data-name="进度条" x="44" y="268" width="186" height="6" rx="3" fill="#2878FF"/>' +
      '<rect id="cta" data-name="主按钮" x="44" y="290" width="104" height="32" rx="16" fill="#2878FF"/>' +
      '<text id="cta-label" data-name="按钮文字" x="96" y="311" text-anchor="middle" font-family="PingFang SC" font-size="12" font-weight="500" fill="#FFFFFF">开始评审</text>' +
      '<text id="section" data-name="区块标题" x="24" y="378" font-family="PingFang SC" font-size="16" font-weight="600" fill="#1F2126">为你推荐</text>' +
      '<rect id="rec-card-1" data-name="推荐卡片 1" x="24" y="400" width="156" height="148" rx="14" fill="#FFFFFF"/>' +
      '<rect id="rec-art-1" data-name="推荐封面 1" x="24" y="400" width="156" height="92" rx="14" fill="#E8F1FF"/>' +
      '<rect id="rec-block-1" data-name="封面色块 1" x="42" y="424" width="44" height="44" rx="10" fill="#2878FF"/>' +
      '<text id="rec-title-1" data-name="推荐标题 1" x="24" y="518" font-family="PingFang SC" font-size="14" font-weight="600" fill="#1F2126">品牌视觉规范</text>' +
      '<text id="rec-sub-1" data-name="推荐说明 1" x="24" y="536" font-family="PingFang SC" font-size="12" fill="#2F2E3F99">12 个页面 · 设计系统</text>' +
      '<rect id="rec-card-2" data-name="推荐卡片 2" x="195" y="400" width="156" height="148" rx="14" fill="#FFFFFF"/>' +
      '<rect id="rec-art-2" data-name="推荐封面 2" x="195" y="400" width="156" height="92" rx="14" fill="url(#lime)"/>' +
      '<circle id="rec-dot-2" data-name="封面色块 2" cx="273" cy="446" r="24" fill="#FFFFFF" fill-opacity="0.55"/>' +
      '<text id="rec-title-2" data-name="推荐标题 2" x="195" y="518" font-family="PingFang SC" font-size="14" font-weight="600" fill="#1F2126">移动端交互稿</text>' +
      '<text id="rec-sub-2" data-name="推荐说明 2" x="195" y="536" font-family="PingFang SC" font-size="12" fill="#2F2E3F99">8 个页面 · 产品设计</text>' +
      '<rect id="tabbar" data-name="底部标签栏" x="0" y="748" width="375" height="64" fill="#FFFFFF"/>' +
      '<text id="tab-1" data-name="标签 1" x="46" y="784" text-anchor="middle" font-family="PingFang SC" font-size="11" font-weight="500" fill="#2878FF">首页</text>' +
      '<text id="tab-2" data-name="标签 2" x="141" y="784" text-anchor="middle" font-family="PingFang SC" font-size="11" fill="#2F2E3F99">发现</text>' +
      '<text id="tab-3" data-name="标签 3" x="234" y="784" text-anchor="middle" font-family="PingFang SC" font-size="11" fill="#2F2E3F99">项目</text>' +
      '<text id="tab-4" data-name="标签 4" x="328" y="784" text-anchor="middle" font-family="PingFang SC" font-size="11" fill="#2F2E3F99">我的</text>' +
      '</svg>';
  }

  /* A vector's markup is rebuilt from an allow-list before it goes into the
     page (vendor/svg-sanitize.js, the same code the server saves a design
     with). Its ids go under a prefix of their own, so a vector can't put an
     element into the page that answers to an id of the app's own, and two
     vectors never share a gradient by accident. Without that script a vector
     draws nothing rather than something nobody looked at. */
  var vectorSeq = 0;
  function safeSvg(markup, prefix) {
    var sanitize = window.SVG_SAFE && window.SVG_SAFE.sanitizeSvg;
    return sanitize ? sanitize(markup, prefix || "") : "";
  }

  function sampleFile() {
    return new File([sampleSvg()], "示例设计稿.svg", { type: "image/svg+xml" });
  }

  window.DI = {
    parseFile: parseFile,
    parseFigmaUrl: parseFigmaUrl,
    fileKind: fileKind,
    fileToDataUrl: fileToDataUrl,
    boardHtml: boardHtml,
    /* the same rebuild, for markup that leaves the page as a file */
    sanitizeSvg: safeSvg,
    attachBoard: attachBoard,
    visualOf: visualOf,
    tokens: tokensFor,
    cssVars: cssVars,
    specJson: specJson,
    assetsZip: assetsZip,
    load: loadProjects,
    save: saveProjects,
    merge: mergeProjects,
    saveUploads: saveUploads,
    loadUploads: loadUploads,
    sampleFile: sampleFile,
    parserVersion: PARSER_VERSION,
    saveSource: saveSource,
    loadSource: loadSource,
    storedProjects: storedProjects,
    reparse: reparseSource,
    isStale: isStale,
    kindLabel: function (kind) { return KIND_LABEL[kind] || "图层"; }
  };
})();
