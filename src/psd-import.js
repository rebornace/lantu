/* Photoshop import, bundled into dist/vendor/psd-import.js.
   ag-psd decodes the file in the browser; this adapter turns its layer tree
   into the same artboard/layer model the Sketch importer produces. */
import { readPsd } from "ag-psd";

var MAX_LAYER_PIXELS = 1600000;
var MAX_TOTAL_PIXELS = 36000000;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function colorHex(color) {
  if (!color) return null;
  var r = clamp(Math.round(color.r == null ? 0 : color.r), 0, 255);
  var g = clamp(Math.round(color.g == null ? 0 : color.g), 0, 255);
  var b = clamp(Math.round(color.b == null ? 0 : color.b), 0, 255);
  var hex = "#" + [r, g, b].map(function (part) {
    var h = part.toString(16);
    return h.length === 1 ? "0" + h : h;
  }).join("").toUpperCase();
  return { hex: hex, alpha: color.a == null ? 1 : color.a };
}

function canvasUrl(canvas) {
  if (!canvas) return "";
  try {
    return canvas.toDataURL("image/png");
  } catch (error) {
    return "";
  }
}

function scaledCanvas(canvas, maxSide) {
  var w = canvas.width;
  var h = canvas.height;
  var scale = Math.min(1, maxSide / Math.max(w, h));
  if (scale >= 1) return canvas;
  var out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(w * scale));
  out.height = Math.max(1, Math.round(h * scale));
  var ctx = out.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

function shadowCss(list, inset) {
  if (!list || !list.length) return "";
  return list.map(function (shadow) {
    var color = colorHex(shadow.color) || { hex: "#000000", alpha: 0.35 };
    var rgb = color.hex.slice(1);
    var r = parseInt(rgb.slice(0, 2), 16);
    var g = parseInt(rgb.slice(2, 4), 16);
    var b = parseInt(rgb.slice(4, 6), 16);
    var alpha = color.alpha == null ? 0.35 : color.alpha;
    return (inset ? "inset " : "") + Math.round(shadow.offsetX || 0) + "px " +
      Math.round(shadow.offsetY || 0) + "px " + Math.round(shadow.blur || 0) + "px " +
      Math.round(shadow.spread || 0) + "px rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }).join(", ");
}

function textLayer(layer) {
  var data = layer.text;
  if (!data || !data.text) return null;
  var style = data.style || {};
  var font = style.font && style.font.name ? style.font.name : "PingFang SC";
  var size = Number(style.fontSize) || 14;
  var content = String(data.text).replace(/\r/g, "\n").replace(/\u0003/g, "").trim();
  if (!content) return null;
  var lineHeight = Number(style.leading);
  if (!lineHeight || lineHeight <= 0) lineHeight = Math.round(size * 1.35);
  var color = colorHex(style.fillColor) || { hex: "#1F2126", alpha: 1 };
  var justification = (data.paragraphStyle && data.paragraphStyle.justification) || "left";
  var align = justification === "center" || justification === "justify-center" ? "center" :
    justification === "right" || justification === "justify-right" ? "right" : "left";
  return {
    content: content,
    family: font.split("-")[0].replace(/\+/g, " "),
    size: Math.round(size * 10) / 10,
    weight: /bold|black|heavy|semibold/i.test(font) ? 700 : /medium/i.test(font) ? 500 : 400,
    lineHeight: Math.round(lineHeight * 10) / 10,
    letterSpacing: style.tracking ? Math.round(style.tracking) / 1000 : 0,
    color: color,
    align: align
  };
}

function effectsFor(layer) {
  var effects = layer.effects || {};
  var css = [];
  var outer = shadowCss(effects.dropShadow, false);
  var inner = shadowCss(effects.innerShadow, true);
  if (outer) css.push(outer);
  if (inner) css.push(inner);
  if (effects.stroke && effects.stroke.length) {
    var stroke = effects.stroke[0];
    var color = colorHex(stroke.color);
    if (color) {
      css.push("0 0 0 " + Math.max(1, Math.round(stroke.size || 1)) + "px " + color.hex);
    }
  }
  return css.join(", ");
}

function layerFill(layer) {
  var solid = layer.solidColor;
  if (!solid) {
    var effects = layer.effects || {};
    if (effects.solidFill && effects.solidFill.length) solid = effects.solidFill[0].color;
  }
  if (!solid && layer.fillColor) solid = layer.fillColor;
  return colorHex(solid);
}

function flatten(nodes, out, depth, ctx) {
  if (!nodes) return;
  nodes.forEach(function (layer) {
    if (!layer || layer.hidden) return;
    if (layer.sectionDivider && layer.sectionDivider.type === 3) return;
    var left = Number(layer.left);
    var top = Number(layer.top);
    var right = Number(layer.right);
    var bottom = Number(layer.bottom);
    var width = right - left;
    var height = bottom - top;
    var name = String(layer.name || "图层").replace(/\u0000/g, "").trim() || "图层";

    if (layer.children && layer.children.length) {
      out.push({
        name: name,
        kind: "group",
        x: ctx.round(left),
        y: ctx.round(top),
        w: ctx.round(width),
        h: ctx.round(height),
        depth: depth,
        fill: layerFill(layer),
        opacity: layer.opacity == null ? 1 : layer.opacity
      });
      flatten(layer.children, out, depth + 1, ctx);
      return;
    }

    var text = textLayer(layer);
    var kind = text ? "text" : "shape";
    var fill = layerFill(layer);
    var src = "";
    var canvas = layer.canvas;
    var pixels = canvas ? canvas.width * canvas.height : 0;
    var fullBleed = canvas && ctx.docPixels > 0 && pixels > ctx.docPixels * 0.82;
    if (!text && canvas && pixels && !fullBleed && ctx.pixelBudget > 0) {
      var use = Math.min(pixels, MAX_LAYER_PIXELS);
      var outCanvas = pixels > MAX_LAYER_PIXELS ? scaledCanvas(canvas, 1265) : canvas;
      var url = canvasUrl(outCanvas);
      if (url) {
        src = url;
        kind = "image";
        ctx.pixelBudget -= use;
      }
    }
    if (!text && !src && layer.placedLayer) kind = "image";

    var radius = 0;
    if (layer.vectorStroke && layer.vectorStroke.content) {
      /* vector strokes are kept in the metadata, not painted over the composite */
    }
    if (layer.artboard) {
      radius = 0;
    }

    out.push({
      name: name,
      kind: kind,
      x: ctx.round(left),
      y: ctx.round(top),
      w: Math.max(1, ctx.round(width)),
      h: Math.max(1, ctx.round(height)),
      depth: depth,
      fill: fill,
      opacity: layer.opacity == null ? 1 : layer.opacity,
      radius: radius,
      border: null,
      shadow: effectsFor(layer) || null,
      src: src,
      fit: "fill",
      text: text,
      sourceLayer: true
    });
  });
}

function groupLookup(nodes, byName, depth) {
  if (!nodes) return;
  nodes.forEach(function (layer) {
    if (!layer || layer.hidden) return;
    if (layer.children) {
      byName.push({ layer: layer, depth: depth });
      groupLookup(layer.children, byName, depth + 1);
    }
  });
}

function artboardsFor(psd) {
  if (!psd.artboards || !psd.artboards.count || psd.artboards.count < 2) return [];
  var found = [];
  (psd.children || []).forEach(function (layer) {
    if (layer.artboard) found.push(layer);
  });
  return found;
}

function parsePsd(buffer) {
  var psd = readPsd(buffer, {
    skipThumbnail: true,
    logMissingFeatures: false,
    totalMemoryLimit: 1200 * 1024 * 1024
  });
  var width = psd.width;
  var height = psd.height;
  var composite = canvasUrl(psd.canvas);
  var boards = artboardsFor(psd);
  var ctx = {
    docPixels: width * height,
    pixelBudget: MAX_TOTAL_PIXELS,
    round: function (value) { return Math.round((Number(value) || 0) * 10) / 10; }
  };

  function makeBoard(name, w, h, nodes, bg, offsetX, offsetY) {
    var layers = [];
    var localCtx = {
      docPixels: w * h,
      pixelBudget: ctx.pixelBudget,
      round: function (value) { return Math.round((Number(value) || 0) * 10) / 10; }
    };
    flatten(nodes, layers, 1, localCtx);
    ctx.pixelBudget = localCtx.pixelBudget;
    if (offsetX || offsetY) {
      layers.forEach(function (layer) {
        layer.x = Math.round((layer.x - offsetX) * 10) / 10;
        layer.y = Math.round((layer.y - offsetY) * 10) / 10;
      });
    }
    return {
      name: name,
      width: Math.max(1, Math.round(w)),
      height: Math.max(1, Math.round(h)),
      background: bg || "#FFFFFF",
      layers: layers,
      palette: []
    };
  }

  var artboards;
  if (boards.length) {
    artboards = boards.map(function (layer) {
      var r = layer.artboard.rect;
      var boardW = r.right - r.left;
      var boardH = r.bottom - r.top;
      var boardName = String(layer.name || "画板").replace(/\u0000/g, "").trim();
      var children = layer.children || [];
      var board = makeBoard(boardName, boardW, boardH, children, "#FFFFFF", r.left, r.top);
      return board;
    });
  } else {
    var allLayers = [];
    var localCtx = {
      docPixels: ctx.docPixels,
      pixelBudget: ctx.pixelBudget,
      round: ctx.round
    };
    flatten(psd.children, allLayers, 1, localCtx);
    artboards = [{
      name: "Photoshop 画板",
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      background: "#FFFFFF",
      layers: allLayers,
      palette: []
    }];
  }

  var layerCount = artboards.reduce(function (sum, board) { return sum + board.layers.length; }, 0);
  var textCount = artboards.reduce(function (sum, board) {
    return sum + board.layers.filter(function (layer) { return layer.kind === "text"; }).length;
  }, 0);

  return {
    name: "Photoshop 文件",
    format: "psd",
    render: composite ? "image" : "layers",
    imageSrc: composite,
    warnings: [
      composite ? "PSD 以 Photoshop 合成图显示，图层可点选标注与切图" : "PSD 没有合成预览，已按图层重绘",
      layerCount + " 个图层" + (textCount ? "，" + textCount + " 个文字层" : ""),
      "文字仍以位图呈现；智能对象与图层样式保持合成效果"
    ].join("；"),
    artboards: artboards
  };
}

window.PSDImport = {
  parse: async function (file) {
    var buffer = await file.arrayBuffer();
    if (!buffer || buffer.byteLength < 64) throw new Error("PSD 文件为空或已损坏");
    return parsePsd(buffer);
  }
};
