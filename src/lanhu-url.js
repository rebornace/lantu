/* Lanhu link import.
 *
 * Lanhu's web app keeps a parsed layer tree per design (Sketch/Figma uploads)
 * and a rendered preview image on its CDN. The server proxy reads the same
 * endpoints the web app uses; this module turns the returned schema into the
 * flat board/layer model the canvas already renders, with the preview image as
 * the visual and the layers for selection, measuring and text copy. */
(function () {
  "use strict";

  var VERSION = 4;
  /* One design has to stay small enough to save: the server takes at most 128 MB per
     design and the preview pictures are nearly all of it, so an import stops adding
     pictures past this budget even when the project still has more designs. */
  var IMPORT_BUDGET = 96 * 1024 * 1024;
  var SKIP_TYPES = { artboard: 1, page: 1, symbolmaster: 1, slice: 1, hotspot: 1, mshottable: 1 };
  var PS_FAMILY = {
    PingFangSC: "PingFang SC", PingFangTC: "PingFang TC", PingFangHK: "PingFang HK",
    NotoSansSC: "Noto Sans SC", NotoSansTC: "Noto Sans TC", SourceHanSansSC: "Source Han Sans SC",
    SFProText: "SF Pro Text", SFProDisplay: "SF Pro Display", HelveticaNeue: "Helvetica Neue",
    ArialMT: "Arial"
  };

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : (fallback == null ? 0 : fallback);
  }

  function round(value) {
    return Math.round(num(value) * 100) / 100;
  }

  function parseLink(raw) {
    var text = String(raw == null ? "" : raw).trim();
    if (!text) throw new Error("请先粘贴蓝湖项目链接");
    var url;
    try {
      url = new URL(text);
    } catch (error) {
      throw new Error("这不是一个有效的网址，请粘贴 https://lanhuapp.com/web/#/… 开头的项目地址");
    }
    if (!/(^|\.)lanhuapp\.com$/i.test(url.hostname)) {
      throw new Error("请粘贴蓝湖项目链接（lanhuapp.com/web/#/item/project/…）");
    }
    var fragment = url.hash ? url.hash.replace(/^#/, "") : "";
    var q = fragment.indexOf("?") > -1 ? fragment.slice(fragment.indexOf("?") + 1) : fragment;
    var params = new URLSearchParams(q);
    var projectId = params.get("pid") || params.get("project_id") || "";
    var teamId = params.get("tid") || params.get("team_id") || "";
    if (!projectId) throw new Error("链接里没有项目 id（pid），请打开具体项目后再复制地址");
    return { url: text, projectId: projectId, teamId: teamId };
  }

  function colorOf(value) {
    if (!value) return null;
    if (typeof value === "object") {
      if (value.value) return colorOf(value.value);
      var r = num(value.r != null ? value.r : value.red, NaN);
      var g = num(value.g != null ? value.g : value.green, NaN);
      var b = num(value.b != null ? value.b : value.blue, NaN);
      if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return null;
      if (r <= 1 && g <= 1 && b <= 1) { r *= 255; g *= 255; b *= 255; }
      var alpha = value.a != null ? value.a : (value.alpha != null ? value.alpha : 1);
      return { hex: hex(r, g, b), alpha: Math.max(0, Math.min(1, num(alpha, 1))) };
    }
    var text = String(value).trim();
    var match = text.match(/rgba?\(([^)]+)\)/i);
    if (match) {
      var parts = match[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
      if (parts.length < 3) return null;
      return { hex: hex(parts[0], parts[1], parts[2]), alpha: parts.length > 3 ? Math.max(0, Math.min(1, parts[3])) : 1 };
    }
    if (/^#[0-9a-f]{3,8}$/i.test(text)) {
      var raw = text.slice(1);
      if (raw.length === 3) raw = raw.split("").map(function (c) { return c + c; }).join("");
      return { hex: ("#" + raw.slice(0, 6)).toUpperCase(), alpha: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1 };
    }
    return null;
  }

  function hex(r, g, b) {
    function part(n) {
      var v = Math.max(0, Math.min(255, Math.round(num(n))));
      return (v < 16 ? "0" : "") + v.toString(16).toUpperCase();
    }
    return "#" + part(r) + part(g) + part(b);
  }

  function gradientOf(fill) {
    var gradient = fill && (fill.gradient || fill.gradients);
    if (!gradient) return "";
    var stops = (gradient.stops || []).filter(function (stop) { return stop && stop.color; }).map(function (stop) {
      var color = colorOf(stop.color);
      if (!color) return null;
      return cssColor(color) + " " + Math.round(num(stop.position) * 1000) / 10 + "%";
    }).filter(Boolean);
    if (stops.length < 2) return "";
    var deg = 180;
    if (gradient.from && gradient.to) {
      var dx = num(gradient.to.x) - num(gradient.from.x);
      var dy = num(gradient.to.y) - num(gradient.from.y);
      deg = Math.round(Math.atan2(dy, dx) * 180 / Math.PI + 90);
      deg = ((deg % 360) + 360) % 360;
    } else if (gradient.rotation != null) {
      deg = Math.round(num(gradient.rotation));
    }
    return "linear-gradient(" + deg + "deg, " + stops.join(", ") + ")";
  }

  function fillOf(layer) {
    var fills = (layer.style && layer.style.fills) || layer.fills || [];
    var list = (Array.isArray(fills) ? fills : []).filter(function (fill) { return fill && fill.isEnabled !== false; });
    for (var i = list.length - 1; i >= 0; i -= 1) {
      var fill = list[i];
      var type = String(fill.type || fill.fillType || "");
      if (type === "image" || type === "2") continue;
      if (type === "gradient" || type === "1" || fill.gradient) {
        var gradient = gradientOf(fill);
        if (gradient) return { gradient: gradient };
        continue;
      }
      var color = colorOf(fill.color);
      if (color) return { fill: color };
    }
    return null;
  }

  function imageFillOf(layer) {
    var fills = (layer.style && layer.style.fills) || layer.fills || [];
    for (var i = 0; i < fills.length; i += 1) {
      var fill = fills[i];
      if (!fill || fill.isEnabled === false) continue;
      var type = String(fill.type || fill.fillType || "");
      if (type !== "image" && type !== "2") continue;
      var src = fill.imageUrl || fill.url || (fill.image && (fill.image.imageUrl || fill.image.svgUrl)) || "";
      if (src) return src;
    }
    return "";
  }

  function borderOf(layer) {
    var borders = (layer.style && layer.style.borders) || layer.borders || layer.strokes || [];
    var list = (Array.isArray(borders) ? borders : []).filter(function (border) { return border && border.isEnabled !== false; });
    if (!list.length) return null;
    var border = list[0];
    var color = colorOf(border.color) || { hex: "#D9D9D9", alpha: 1 };
    return {
      width: round(border.thickness != null ? border.thickness : border.width) || 1,
      style: "solid",
      color: color,
      css: (round(border.thickness != null ? border.thickness : border.width) || 1) + "px solid " + cssColor(color)
    };
  }

  function radiusOf(layer) {
    var radius = layer.radius;
    if ((radius == null || radius === 0) && layer.cornerRadius != null) radius = layer.cornerRadius;
    if ((radius == null || radius === 0) && Array.isArray(layer.paths)) {
      for (var i = 0; i < layer.paths.length; i += 1) {
        if (layer.paths[i] && layer.paths[i].radius) { radius = layer.paths[i].radius; break; }
      }
    }
    if (radius == null) return 0;
    if (typeof radius === "number") return round(radius);
    if (Array.isArray(radius)) {
      if (new Set(radius.map(function (r) { return round(r); })).size === 1) return round(radius[0]);
      return radius.map(round).join("px ") + "px";
    }
    if (typeof radius === "object") {
      var values = [radius.topLeft, radius.topRight, radius.bottomRight, radius.bottomLeft].map(function (r) { return round(r); });
      if (new Set(values).size === 1) return values[0];
      return values.join("px ") + "px";
    }
    return 0;
  }

  function shadowOf(layer) {
    var shadows = (layer.style && layer.style.shadows) || layer.shadows || layer.shadow || [];
    var list = (Array.isArray(shadows) ? shadows : (shadows ? [shadows] : []))
      .filter(function (shadow) { return shadow && shadow.isEnabled !== false; });
    if (!list.length) return "";
    return list.map(function (shadow) {
      var color = colorOf(shadow.color) || { hex: "#000000", alpha: 0.18 };
      var alpha = color.alpha == null ? 1 : color.alpha;
      var opacity = shadow.opacity == null ? 1 : num(shadow.opacity, 1);
      if (opacity > 1) opacity /= 100;
      var type = String(shadow.type || "");
      var inset = shadow.inset || shadow.inner || /内|inner/i.test(type) ? "inset " : "";
      return inset + round(shadow.offsetX != null ? shadow.offsetX : shadow.x) + "px " +
        round(shadow.offsetY != null ? shadow.offsetY : shadow.y) + "px " +
        round(shadow.blurRadius != null ? shadow.blurRadius : shadow.blur) + "px " +
        round(shadow.spread) + "px " + cssColor({ hex: color.hex, alpha: alpha * opacity });
    }).join(", ");
  }

  function opacityOf(layer) {
    var value = layer.opacity != null ? layer.opacity : (layer.style && layer.style.opacity);
    if (value == null) return 1;
    value = num(value, 1);
    return value > 1 ? value / 100 : value;
  }

  /* Sketch stores blend modes as an enum; Lanhu's expanded schema keeps the
     same numbers. CSS has a name for every mode except the two "plus" ones. */
  var BLEND_CSS = {
    0: "", 1: "darken", 2: "multiply", 3: "color-burn", 4: "lighten",
    5: "screen", 6: "color-dodge", 7: "overlay", 8: "soft-light", 9: "hard-light",
    10: "difference", 11: "exclusion", 12: "hue", 13: "saturation", 14: "color",
    15: "luminosity", 16: "darken", 17: "plus-lighter"
  };

  function blendOf(layer) {
    var mode = layer.blendMode != null ? layer.blendMode : (layer.style && layer.style.blendMode);
    if (mode == null || mode === "") return "";
    if (typeof mode === "string") {
      var name = mode.toLowerCase();
      return name === "normal" || name === "pass through" ? "" : name.replace(/\s+/g, "-");
    }
    return BLEND_CSS[Number(mode)] || "";
  }

  function cssColor(color) {
    if (!color) return "transparent";
    if (color.alpha == null || color.alpha >= 1) return color.hex;
    return "rgba(" + parseInt(color.hex.slice(1, 3), 16) + ", " + parseInt(color.hex.slice(3, 5), 16) + ", " +
      parseInt(color.hex.slice(5, 7), 16) + ", " + round(color.alpha) + ")";
  }

  function fontOf(layer) {
    var text = layer.text || {};
    var style = text.style || {};
    var font = style.font || {};
    var legacy = layer.textStyle || (layer.style && layer.style.textStyle) || {};
    var size = num(font.size != null ? font.size : legacy.fontSize, 14) || 14;
    var lineHeight = font.lineHeight && font.lineHeight.value != null
      ? num(font.lineHeight.value)
      : num(legacy.lineHeight, Math.round(size * 1.4));
    var weight = font.fontWeight != null ? font.fontWeight : legacy.fontWeight;
    var family = font.name || legacy.fontFamily || "PingFang SC";
    var alignMap = { left: "left", right: "right", center: "center", justify: "justify" };
    var align = alignMap[font.align] || alignMap[legacy.textAlignment] || "left";
    var letterSpacing = font.letterSpacing && font.letterSpacing.value != null
      ? num(font.letterSpacing.value)
      : num(legacy.letterSpacing);
    var color = colorOf(style.color) || colorOf(legacy.color) || { hex: "#1F2126", alpha: 1 };
    return {
      content: String(text.value != null ? text.value : (layer.content != null ? layer.content : (layer.name || ""))),
      family: String(family),
      size: round(size),
      weight: Number(weight) || 400,
      lineHeight: round(lineHeight || size * 1.4),
      letterSpacing: round(letterSpacing),
      color: color,
      align: align
    };
  }

  function layerType(layer) {
    var type = String(layer.type || layer.ddsType || "").toLowerCase();
    if (type === "textlayer" || type === "lanhutext" || type === "text") return "text";
    if (type === "bitmaplayer" || type === "bitmap" || type === "imagelayer" || type === "lanhuimage" || type === "image") return "image";
    if (type === "grouplayer" || type === "group" || type === "lanhubutton") return "group";
    return "shape";
  }

  function frameOf(layer) {
    var frame = layer.frame || layer.realFrame || {};
    return {
      x: num(layer.left != null ? layer.left : frame.left),
      y: num(layer.top != null ? layer.top : frame.top),
      w: num(layer.width != null ? layer.width : frame.width),
      h: num(layer.height != null ? layer.height : frame.height)
    };
  }

  function imageSrcOf(layer) {
    var image = layer.image;
    if (image && typeof image === "object") return image.imageUrl || image.svgUrl || "";
    return layer.imageUrl || layer.svgUrl || imageFillOf(layer) || "";
  }

  function detectScale(schema, design) {
    var device = String((schema.meta && schema.meta.device) || schema.device || "");
    if (/@3x/i.test(device)) return 3;
    if (/@2x/i.test(device)) return 2;
    if (/@1x/i.test(device)) return 1;
    var declared = Number(schema.sliceScale || schema.exportScale || (schema.meta && schema.meta.sliceScale));
    if (isFinite(declared) && declared > 0) return declared;
    var root = schema.artboard || schema.board || (schema.info && schema.info[0]);
    var origin = String((root && root.origin) || (schema.artboard && schema.artboard.origin) || "").toLowerCase();
    if (origin === "figma") return 1;
    var rootWidth = root ? frameOf(root).w : 0;
    if (design && design.width && rootWidth && rootWidth > design.width * 1.5) {
      return Math.max(1, Math.round(rootWidth / design.width));
    }
    return (design && design.width > 750) || rootWidth > 750 ? 2 : 1;
  }

  function walkSketch(layers, scale, depth, parent, out, alpha) {
    if (alpha == null) alpha = 1;
    (layers || []).forEach(function (layer) {
      if (!layer || layer.visible === false || layer.isVisible === false) return;
      var type = String(layer.type || layer.ddsType || "").toLowerCase();
      var ownAlpha = opacityOf(layer);
      if (SKIP_TYPES[type]) {
        walkSketch(layer.layers, scale, depth, parent, out, alpha * ownAlpha);
        return;
      }
      var frame = frameOf(layer);
      var x = round(frame.x / scale);
      var y = round(frame.y / scale);
      var w = round(frame.w / scale);
      var h = round(frame.h / scale);
      if (w < 0.5 || h < 0.5) return;
      var kind = layerType(layer);
      var common = {
        x: x, y: y, w: w, h: h, depth: depth, parent: parent,
        opacity: round(ownAlpha * alpha),
        blend: blendOf(layer),
        radius: radiusOf(layer),
        border: borderOf(layer),
        shadow: shadowOf(layer) || null
      };
      var imageSrc = imageSrcOf(layer);
      if (kind === "text") {
        out.push(Object.assign({ name: layer.name || "文本", kind: "text", text: fontOf(layer), fixed: true, fill: null }, common));
        return;
      }
      if (kind === "image" || (imageSrc && kind !== "group")) {
        out.push(Object.assign({ name: layer.name || "图片", kind: "image", src: imageSrc, fit: "contain", fill: null }, common));
        return;
      }
      if (kind === "group") {
        var index = out.length;
        out.push(Object.assign({ name: layer.name || "分组", kind: "group", fill: null, clipContent: false }, common));
        walkSketch(layer.layers, scale, depth + 1, index, out, alpha * ownAlpha);
        return;
      }
      var paint = fillOf(layer) || {};
      out.push(Object.assign({
        name: layer.name || "形状",
        kind: "shape",
        fill: paint.fill || null,
        gradient: paint.gradient || "",
        src: "",
        fit: "cover"
      }, common));
      walkSketch(layer.layers, scale, depth + 1, parent, out, alpha * ownAlpha);
    });
  }

  function styleNumber(style, key) {
    var value = style && style[key];
    if (value == null) return 0;
    if (typeof value === "number") return value;
    var n = parseFloat(String(value));
    return isFinite(n) ? n : 0;
  }

  function walkDdsNodes(nodes, depth, parent, out) {
    (nodes || []).forEach(function (node) {
      if (!node || node.visible === false) return;
      var style = (node.props && node.props.style) || node.style || {};
      var type = String(node.type || "");
      var frame = frameOf(node);
      var x = style.left != null ? styleNumber(style, "left") : frame.x;
      var y = style.top != null ? styleNumber(style, "top") : frame.y;
      var w = style.width != null ? styleNumber(style, "width") : frame.w;
      var h = style.height != null ? styleNumber(style, "height") : frame.h;
      if (w < 0.5 || h < 0.5) {
        walkDdsNodes(node.children, depth, parent, out);
        return;
      }
      if (type === "lanhutext" || type === "text") {
        var font = {
          content: String((node.data && node.data.value) || node.text || ""),
          family: String(style.fontFamily || "PingFang SC").replace(/["']/g, "").split(",")[0].trim(),
          size: styleNumber(style, "fontSize") || 14,
          weight: Number(style.fontWeight) || 400,
          lineHeight: styleNumber(style, "lineHeight") || Math.round((styleNumber(style, "fontSize") || 14) * 1.4),
          letterSpacing: styleNumber(style, "letterSpacing"),
          color: colorOf(style.color) || { hex: "#1F2126", alpha: 1 },
          align: style.textAlign || "left"
        };
        out.push({
          name: (node.props && node.props.name) || font.content.slice(0, 16) || "文本",
          kind: "text", x: x, y: y, w: w, h: h, depth: depth, parent: parent,
          text: font, fixed: true, fill: null, opacity: 1
        });
        return;
      }
      if (type === "lanhuimage" || type === "image") {
        out.push({
          name: (node.props && node.props.name) || "图片", kind: "image",
          x: x, y: y, w: w, h: h, depth: depth, parent: parent,
          src: String((node.data && node.data.value) || ""), fit: "cover", fill: null, opacity: 1
        });
        return;
      }
      var radius = style.borderRadius != null ? style.borderRadius : 0;
      var fill = style.backgroundColor || style.background || "";
      var solid = colorOf(fill);
      var gradient = /gradient\(/i.test(String(fill)) ? fill : "";
      var border = null;
      if (style.border) {
        var bw = parseFloat(style.border) || 1;
        border = { width: bw, style: "solid", color: { hex: "#D9D9D9", alpha: 1 }, css: bw + "px solid #D9D9D9" };
      }
      var hasChildren = Array.isArray(node.children) && node.children.length;
      out.push({
        name: (node.props && node.props.name) || (node.props && node.props.className) || "图层",
        kind: hasChildren ? "group" : "shape",
        x: x, y: y, w: w, h: h, depth: depth, parent: parent,
        fill: solid || null, gradient: gradient,
        radius: typeof radius === "number" ? radius : 0,
        border: border, shadow: style.boxShadow || null,
        opacity: opacityOf(layer), blend: blendOf(layer), clipContent: style.overflow === "hidden"
      });
      if (hasChildren) walkDdsNodes(node.children, depth + 1, out.length - 1, out);
    });
  }

  function infoType(layer) {
    return String((layer && (layer.type || layer.ddsType)) || "").toLowerCase();
  }

  function ddsImageOf(layer) {
    var image = layer && layer.ddsImage;
    var url = image && (image.imageUrl || image.svgUrl);
    return url ? String(url) : "";
  }

  function infoContent(layer) {
    var font = (layer && layer.font) || {};
    return String(font.content != null ? font.content :
      (layer && layer.text != null ? layer.text : ((layer && layer.name) || "")));
  }

  /* Lanhu stores one expanded tree per Sketch symbol: the same icon often
     appears as a symbol instance, a layer group and a slice in the same place.
     Painting all of them draws the artwork two or three times, so keep the
     expanded copy (it holds the real text and shapes) and drop the stand-ins. */
  function infoNodeFrom(layer, childrenByParent, visited) {
    if (!layer || visited[layer.id]) return null;
    visited[layer.id] = true;
    var children = [];
    (childrenByParent[layer.id] || []).forEach(function (child) {
      var node = infoNodeFrom(child, childrenByParent, visited);
      if (node) children.push(node);
    });
    return { layer: layer, children: children };
  }

  function infoHasText(node) {
    if (!node) return false;
    if (infoType(node.layer) === "text") return true;
    for (var i = 0; i < node.children.length; i += 1) {
      if (infoHasText(node.children[i])) return true;
    }
    return false;
  }

  function infoArea(node) {
    return Math.abs(num(node.layer.width)) * Math.abs(num(node.layer.height));
  }

  function sameFrame(a, b, tolerance) {
    var t = tolerance == null ? 1.5 : tolerance;
    return Math.abs(num(a.left) - num(b.left)) <= t &&
      Math.abs(num(a.top) - num(b.top)) <= t &&
      Math.abs(num(a.width) - num(b.width)) <= t &&
      Math.abs(num(a.height) - num(b.height)) <= t;
  }

  function infoKind(node) {
    var layer = node.layer;
    var type = infoType(layer);
    var image = ddsImageOf(layer);
    if (type === "text" || type === "lanhutext") return "text";
    if (type === "bitmap" || type === "image" || type === "lanhuimage") return "image";
    if (type === "layer-group" || type === "group" || type === "symbol" ||
      type === "artboard" || type === "artboard-group") {
      /* A symbol instance is already rendered to one picture by Lanhu; when
         it has no text inside, that picture is the cleanest single layer. */
      if (image && !infoHasText(node)) return "image";
      return "group";
    }
    return "shape";
  }

  function infoTextStyle(layer) {
    var font = layer.font || {};
    var runs = Array.isArray(font.styles) ? font.styles : [];
    var run = runs[0] || {};
    var color = colorOf(run.color) || colorOf(font.color) || { hex: "#1F2126", alpha: 1 };
    var size = num(run.size != null ? run.size : font.size, 14) || 14;
    var line = num(font.line != null ? font.line : (run.line != null ? run.line : size * 1.4)) || size * 1.4;
    var psName = String(font.font || run.font || "");
    var psBase = psName.split("-")[0];
    var family = psBase ? (PS_FAMILY[psBase] || psBase.replace(/_/g, " ")) : "";
    if (!family) family = font.fontName || font.family || font.name || "PingFang SC";
    var weight = Number(run.fontWeight || font.fontWeight) || (/bold/i.test(psName) ? 700 :
      /semibold/i.test(psName) ? 600 : /medium/i.test(psName) ? 500 : 400);
    var align = font.align || ({ 0: "left", 1: "right", 2: "center", 3: "justify" }[font.textAlignment]) || "left";
    var text = {
      content: infoContent(layer),
      family: String(family),
      size: round(size),
      weight: weight,
      lineHeight: round(line),
      letterSpacing: round(num(font.kerning, 0) || num(font.spacing, 0) || num(run.kern, 0)),
      color: color,
      align: align,
      alignV: ({ 0: "top", 1: "middle", 2: "bottom" }[font.verticalAlignment]) || "top"
    };
    if (runs.length > 1) {
      var textRuns = [];
      runs.forEach(function (part) {
        var runText = String(part && part.content != null ? part.content : "");
        if (!runText) return;
        var runFont = String((part && part.font) || psName);
        var runFamily = PS_FAMILY[runFont.split("-")[0]] || family;
        var runWeight = /semibold/i.test(runFont) ? 600 : /medium/i.test(runFont) ? 500 : /bold/i.test(runFont) ? 700 : 400;
        textRuns.push({
          t: runText,
          size: round(num(part && part.size, size) || size),
          weight: runWeight,
          family: runFamily,
          color: colorOf(part && part.color) || color,
          decoration: /underline/i.test(String((part && part.decorationLine) || "")) ? "underline" : "",
          italic: false
        });
      });
      if (textRuns.length > 1) text.runs = textRuns;
    }
    return text;
  }

  function infoLayerFrom(node) {
    var layer = node.layer;
    var x = round(num(layer.left));
    var y = round(num(layer.top));
    var w = round(num(layer.width));
    var h = round(num(layer.height));
    if (w < 0.5 || h < 0.5) return null;
    var kind = infoKind(node);
    var image = ddsImageOf(layer);
    var paint = fillOf(layer) || {};
    var common = {
      x: x, y: y, w: w, h: h,
      opacity: round(opacityOf(layer)),
      blend: blendOf(layer),
      radius: radiusOf(layer) || num(layer.cornerRadius, 0),
      border: borderOf(layer),
      shadow: shadowOf(layer) || null,
      rotate: -num(layer.rotation, 0) || undefined
    };
    if (kind === "text") {
      return Object.assign({
        name: layer.name || infoContent(layer).slice(0, 16) || "文本",
        kind: "text", fixed: true, fill: null, text: infoTextStyle(layer), parent: null
      }, common);
    }
    if (kind === "image") {
      return Object.assign({
        name: layer.name || "图片", kind: "image", src: image || imageSrcOf(layer),
        fit: "fill", fill: null, parent: null
      }, common);
    }
    if (kind === "group") {
      return Object.assign({
        name: layer.name || "分组", kind: "group", fill: paint.fill || null,
        gradient: paint.gradient || "", src: "", fit: "cover", parent: null
      }, common);
    }
    /* Lanhu also rasterizes every vector with effects. Keeping that picture on
       the shape gives a faithful board even when the whole-board preview is
       missing, while fill/border still feed the colour and size specs. */
    return Object.assign({
      name: layer.name || "形状", kind: "shape", fill: paint.fill || null,
      gradient: paint.gradient || "", src: image, fit: "fill", parent: null
    }, common);
  }

  function isMaskLayer(layer) {
    return Boolean(layer) && (layer.hasClippingMask === true || layer.isMask === true);
  }

  function maskBoxOf(layer) {
    var x = round(num(layer.left));
    var y = round(num(layer.top));
    var w = round(num(layer.width));
    var h = round(num(layer.height));
    if (w < 0.5 || h < 0.5) return null;
    return { x: x, y: y, w: w, h: h, radius: radiusOf(layer) };
  }

  function pruneInfoNodes(nodes) {
    var kept = [];
    nodes.forEach(function (node) {
      var type = infoType(node.layer);
      if (type === "slice" || type === "hotspot" || type === "mshottable") return;
      if (node.layer.isVisible === false) return;

      /* A Sketch mask is not painted: it clips the siblings that follow it
         inside the same group. Keeping it out of the layer list also stops a
         white mask rectangle from covering the card it is supposed to crop. */
      if (isMaskLayer(node.layer)) {
        var maskBox = maskBoxOf(node.layer);
        if (maskBox) {
          node.out = null;
          node.isMask = true;
          node.maskBox = maskBox;
          node.children = [];
          kept.push(node);
        }
        return;
      }
      if (type === "symbol") {
        var covered = nodes.some(function (other) {
          if (other === node) return false;
          var otherType = infoType(other.layer);
          if (otherType !== "layer-group" && otherType !== "group" && otherType !== "artboard-group") return false;
          if (!other.children.length && !ddsImageOf(other.layer)) return false;
          return sameFrame(node.layer, other.layer, 2);
        });
        /* The instance the expanded group already renders is redundant. A
           symbol with nothing inside and no picture cannot paint anything. */
        if (covered) return;
        if (!node.children.length && !ddsImageOf(node.layer)) return;
      }
      var converted = infoLayerFrom(node);
      if (!converted) return;
      var layer = converted;
      node.out = layer;
      /* The picture already contains everything the icon group held, so its
         vector children would only duplicate the same strokes. */
      node.children = layer.kind === "image" ? [] : pruneInfoNodes(node.children);
      var wrapper = layer.kind === "group" && !layer.fill && !layer.gradient &&
        !layer.border && !layer.shadow && layer.opacity >= 0.999 &&
        node.children.length === 1 && node.children[0].out &&
        sameFrame(node.layer, node.children[0].layer, 2);
      node.wrapper = wrapper;
      kept.push(node);
    });
    /* Same picture twice at the same spot (symbol copy, duplicated export)
       adds no information and makes the spec list confusing. */
    var seen = {};
    kept = kept.filter(function (node) {
      var layer = node.out;
      if (!layer) return true;
      var signature = [layer.kind, Math.round(layer.x), Math.round(layer.y),
        Math.round(layer.w), Math.round(layer.h), layer.name,
        layer.text ? layer.text.content : "", layer.src || ""].join("|");
      if (seen[signature]) return false;
      seen[signature] = true;
      return true;
    });
    /* Sketch lists artboards bottom-up, but the flat export is unordered.
       Painting the largest sibling first puts backgrounds behind the details.
       A mask chain must stay in source order, because everything after the
       mask is clipped by it. */
    if (!kept.some(function (node) { return node.isMask; })) {
      kept.sort(function (a, b) { return infoArea(b) - infoArea(a); });
    }
    return kept;
  }

  function flattenInfoNodes(nodes, depth, parentIndex, out, alpha) {
    if (alpha == null) alpha = 1;
    var i = 0;
    while (i < nodes.length) {
      var node = nodes[i];
      if (!node) {
        i += 1;
        continue;
      }
      if (node.isMask) {
        /* Clip the following siblings up to a mask-chain break (or the end
           of this group) into the mask's box. The renderer already knows how
           to wrap a flat range of layers in a clip box. */
        var end = i + 1;
        var broken = false;
        while (end < nodes.length) {
          var next = nodes[end];
          if (next && next.layer && next.layer.shouldBreakMaskChain === true) {
            broken = true;
            break;
          }
          end += 1;
        }
        if (!broken && end > i + 1) {
          var box = node.maskBox;
          out.push({
            kind: "clip",
            clipId: "lanhu-mask-" + (node.layer.id || (depth + "-" + i)),
            clipBox: { x: box.x, y: box.y, w: box.w, h: box.h, radius: box.radius },
            x: box.x, y: box.y, w: box.w, h: box.h,
            depth: depth - 0.5,
            parent: parentIndex
          });
          for (var k = i + 1; k < end; k += 1) {
            flattenInfoNodes([nodes[k]], depth, parentIndex, out, alpha);
          }
          i = end;
          continue;
        }
        /* A chain that explicitly breaks (or clips nothing) falls back to the
           old flat render rather than cropping the wrong layers. */
        i += 1;
        continue;
      }
      if (!node.out) {
        i += 1;
        continue;
      }
      if (node.wrapper) {
        flattenInfoNodes(node.children, depth, parentIndex, out, alpha);
        i += 1;
        continue;
      }
      var layer = node.out;
      var ownAlpha = layer.opacity == null ? 1 : Number(layer.opacity);
      var index = out.length;
      layer.depth = depth;
      layer.parent = parentIndex;
      layer.opacity = round(ownAlpha * alpha);
      out.push(layer);
      flattenInfoNodes(node.children, depth + 1, layer.kind === "group" ? index : parentIndex, out, alpha * ownAlpha);
      i += 1;
    }
  }

  function layersFromInfo(schema) {
    var info = Array.isArray(schema.info) ? schema.info : [];
    if (!info.length) return { layers: [], source: "none" };
    var root = null;
    for (var r = 0; r < info.length; r += 1) {
      var item = info[r];
      if (item && (item.id === schema.ArtboardID || item.ddsType === "artboard-group" || item.type === "artboard-group")) {
        root = item;
        break;
      }
    }
    if (!root) root = info[0];
    var width = Math.max(1, Math.round(num(root.width, 0) || num(schema.width, 0) || 375));
    var height = Math.max(1, Math.round(num(root.height, 0) || num(schema.height, 0) || 812));
    var byId = {};
    info.forEach(function (layer) { if (layer && layer.id != null) byId[layer.id] = layer; });
    var childrenByParent = {};
    info.forEach(function (layer) {
      if (!layer || layer === root || layer.id === root.id) return;
      var parentId = layer.parentID;
      if (parentId == null || !byId[parentId] || parentId === layer.id) parentId = root.id;
      (childrenByParent[parentId] = childrenByParent[parentId] || []).push(layer);
    });
    var visited = {};
    var top = (childrenByParent[root.id] || []).map(function (layer) {
      return infoNodeFrom(layer, childrenByParent, visited);
    }).filter(Boolean);
    top = pruneInfoNodes(top);
    var out = [];
    flattenInfoNodes(top, 1, null, out);
    var background = "#FFFFFF";
    var rootFill = fillOf(root);
    if (rootFill && rootFill.fill && rootFill.fill.alpha >= 1) background = rootFill.fill.hex;
    return {
      layers: out, source: "lanhu", scale: 1,
      width: width, height: height, background: background
    };
  }

  function layersOf(schema, design) {
    if (!schema || typeof schema !== "object") return { layers: [], source: "none" };
    if (Array.isArray(schema.info) && schema.info.length) return layersFromInfo(schema);
    var root = schema.artboard || schema.board || (schema.info && schema.info[0]);
    if (root && Array.isArray(root.layers)) {
      var out = [];
      var scale = detectScale(schema, design);
      walkSketch(root.layers, scale, 1, null, out);
      return { layers: out, source: "sketch", scale: scale };
    }
    if (Array.isArray(schema.children)) {
      var dds = [];
      walkDdsNodes(schema.children, 1, null, dds);
      return { layers: dds, source: "dds", scale: 1 };
    }
    return { layers: [], source: "none" };
  }

  function toDesign(project, designs, options) {
    options = options || {};
    var designId = "lanhu-" + Date.now().toString(36);
    var artboards = [];
    var warnings = [];
    var pages = {};
    (designs || []).forEach(function (item, index) {
      var meta = item.meta || {};
      var parsed = layersOf(item.schema, meta);
      var width = Math.max(1, Math.round(num(parsed.width, 0) || num(meta.width, 0) || 375));
      var height = Math.max(1, Math.round(num(parsed.height, 0) || num(meta.height, 0) || 812));
      if (parsed.source === "none") warnings.push("「" + (meta.name || "未命名") + "」没有图层数据，只能按图片显示");
      if (parsed.source === "dds") warnings.push("「" + (meta.name || "未命名") + "」使用蓝湖新版图层数据，样式以图片为准");
      pages[meta.page || ""] = true;
      artboards.push({
        id: designId + "-a" + index,
        name: meta.name || "设计图 " + (index + 1),
        page: meta.page || project.name || "蓝湖项目",
        figmaId: "",
        lanhuId: meta.id || "",
        lanhuUpdatedAt: meta.updatedAt || "",
        lanhuSectorId: meta.sectorId || "",
        lanhuSectorName: meta.sectorName || "",
        lanhuSectorParentId: meta.sectorParentId || "",
        lanhuSectorOrder: Number(meta.sectorOrder || 0),
        incomplete: false,
        previewSrc: item.image || "",
        previewUrl: item.previewUrl || "",
        previewWidth: Math.max(0, num(item.imageWidth, 0) || 0),
        previewHeight: Math.max(0, num(item.imageHeight, 0) || 0),
        width: width,
        height: height,
        background: parsed.background || "#FFFFFF",
        backgroundImage: "",
        imageSrc: "",
        layers: parsed.layers,
        palette: []
      });
    });
    var name = (project && project.name) || "蓝湖项目";
    var withPreview = artboards.filter(function (board) { return Boolean(board.previewSrc); }).length;
    var withLayers = artboards.filter(function (board) { return board.layers.length; }).length;
    warnings.unshift(artboards.length + " 张设计图，来自蓝湖项目「" + name + "」" +
      (withPreview ? "；" + withPreview + " 张以蓝湖原图铺底，和蓝湖显示一致" : "") +
      (withLayers ? "；" + withLayers + " 张保留了可选中、可测量的文字与形状图层" : ""));
    return {
      id: designId,
      name: name + "（蓝湖）",
      fileName: name + "（蓝湖项目）",
      format: "lanhu",
      render: "layers",
      imageSrc: "",
      sourceUrl: options.url || "",
      warnings: warnings.join("；"),
      artboards: artboards,
      lanhu: {
        projectId: project && project.id || "",
        teamId: project && project.teamId || "",
        parserVersion: VERSION,
        /* Lanhu's own group list. The ids of a group's designs are in the order Lanhu
           shows them: its server keeps that list sorted by name for projects that sort
           by name, so the order never has to be worked out here. */
        sectors: (options.sectors || []).map(function (sector) {
          return {
            id: String(sector.id || ""),
            name: String(sector.name || "未命名分组"),
            parentId: String(sector.parentId || ""),
            order: Number(sector.order || 0),
            imageIds: (Array.isArray(sector.imageIds) ? sector.imageIds : []).map(String)
          };
        }).filter(function (sector) { return sector.id; })
      }
    };
  }

  function blobDataUrl(blob) {
    if (!blob) return Promise.resolve("");
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { resolve(""); };
      reader.readAsDataURL(blob);
    });
  }

  function imageDataUrl(blob, maxDim) {
    if (!blob) return Promise.resolve("");
    var limit = maxDim || 4096;
    var maxPixels = 6000000;
    return createImageBitmap(blob).then(function (bitmap) {
      var scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height),
        Math.sqrt(maxPixels / Math.max(1, bitmap.width * bitmap.height)));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (bitmap.close) bitmap.close();
      /* 0.9 keeps text sharp while roughly halving the base64 that every
         board stores; 120 boards otherwise blow past the server's design
         limit. Only used when the OSS WebP conversion is unavailable. */
      return canvas.toDataURL("image/webp", 0.9);
    }).catch(function () { return ""; });
  }

  /* Compare a Lanhu project list with artboards already imported into Lantu.
     `existing` is [{ designId, designName, board }]; a board is matched by
     lanhuId first, then by name. A changed Lanhu update time wins over size. */
  function diffProject(project, designs, existing) {
    var list = Array.isArray(designs) ? designs : [];
    var have = Array.isArray(existing) ? existing : [];
    var byId = {};
    var byName = {};
    have.forEach(function (item) {
      var board = item && item.board;
      if (!board) return;
      if (board.lanhuId) byId[String(board.lanhuId)] = item;
      if (board.name) byName[String(board.name)] = item;
    });
    var items = list.map(function (item) {
      var found = byId[String(item.id)] || byName[String(item.name)] || null;
      var status = "new";
      if (found) {
        var board = found.board || {};
        var oldUpdated = String(board.lanhuUpdatedAt || "");
        var newUpdated = String(item.updatedAt || "");
        if (oldUpdated && newUpdated && oldUpdated !== newUpdated) status = "changed";
        else if (Number(item.width) !== Number(board.width) ||
          Number(item.height) !== Number(board.height) ||
          String(item.name || "") !== String(board.name || "")) status = "changed";
        else status = "same";
      }
      return {
        id: String(item.id || ""),
        name: String(item.name || ""),
        width: Number(item.width) || 0,
        height: Number(item.height) || 0,
        updatedAt: String(item.updatedAt || ""),
        status: status,
        existing: found ? {
          designId: String(found.designId || ""),
          designName: String(found.designName || ""),
          name: String((found.board && found.board.name) || ""),
          width: Number(found.board && found.board.width) || 0,
          height: Number(found.board && found.board.height) || 0
        } : null
      };
    });
    var lanhuIds = {};
    var lanhuNames = {};
    list.forEach(function (item) {
      lanhuIds[String(item.id)] = true;
      lanhuNames[String(item.name)] = true;
    });
    var seen = {};
    var missing = [];
    have.forEach(function (item) {
      var board = item && item.board;
      if (!board) return;
      var key = String(board.lanhuId || board.name || "");
      if (!key || seen[key]) return;
      var matched = (board.lanhuId && lanhuIds[String(board.lanhuId)]) || lanhuNames[String(board.name)];
      if (matched) return;
      seen[key] = true;
      missing.push({
        name: String(board.name || ""),
        width: Number(board.width) || 0,
        height: Number(board.height) || 0,
        designName: String(item.designName || "")
      });
    });
    var counts = { new: 0, changed: 0, same: 0, missing: missing.length };
    items.forEach(function (item) { counts[item.status] += 1; });
    return {
      project: project || null,
      items: items,
      missing: missing,
      counts: counts
    };
  }

  /* Characters of preview pictures one imported design may carry. */
  function importBudget() {
    return IMPORT_BUDGET;
  }

  var api = {
    version: VERSION,
    parseLink: parseLink,
    toDesign: toDesign,
    diffProject: diffProject,
    layersOf: layersOf,
    importBudget: importBudget,
    blobDataUrl: blobDataUrl,
    imageDataUrl: imageDataUrl,
    __test: { colorOf: colorOf, fillOf: fillOf, fontOf: fontOf, detectScale: detectScale }
  };
  if (typeof window !== "undefined") window.LANHU = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
