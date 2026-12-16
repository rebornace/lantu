/* Scene graph conversion for the Adobe XD plugin. No XD APIs are required
   here, so the same functions are unit-tested in Node with mock nodes. */
"use strict";

const MAX_LAYERS = 800;

function round(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function colorOf(color) {
  if (!color || typeof color.toHex !== "function") return null;
  var hex = String(color.toHex(true) || "").toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(hex)) return null;
  var alpha = typeof color.a === "number" ? Math.max(0, Math.min(255, color.a)) / 255 : 1;
  return { hex: hex, alpha: Math.round(alpha * 100) / 100 };
}

function weightOf(style) {
  var text = String(style || "").toLowerCase();
  if (text.indexOf("thin") > -1 || text.indexOf("hairline") > -1) return "200";
  if (text.indexOf("light") > -1) return "300";
  if (text.indexOf("medium") > -1) return "500";
  if (text.indexOf("semi") > -1 || text.indexOf("demi") > -1) return "600";
  if (text.indexOf("bold") > -1) return "700";
  if (text.indexOf("black") > -1 || text.indexOf("heavy") > -1) return "800";
  return "400";
}

function shadowCss(shadow) {
  if (!shadow || shadow.visible === false) return null;
  var color = colorOf(shadow.color);
  if (!color) return null;
  var raw = color.hex.replace("#", "");
  var r = parseInt(raw.slice(0, 2), 16);
  var g = parseInt(raw.slice(2, 4), 16);
  var b = parseInt(raw.slice(4, 6), 16);
  return round(shadow.x) + "px " + round(shadow.y) + "px " + round(shadow.blur) + "px rgba(" +
    r + ", " + g + ", " + b + ", " + color.alpha + ")";
}

function textStyle(node) {
  var size = Number(node.fontSize) || 0;
  var color = colorOf(node.fill) || { hex: "#1F2126", alpha: 1 };
  var lineHeight = Number(node.lineSpacing) > 0 ? Number(node.lineSpacing) : Math.round(size * 1.4);
  var letterSpacing = Number(node.charSpacing) ? Math.round((Number(node.charSpacing) / 1000) * size * 100) / 100 : 0;
  return {
    content: String(node.text == null ? "" : node.text),
    size: size,
    weight: weightOf(node.fontStyle),
    family: String(node.fontFamily || "PingFang SC"),
    lineHeight: Math.round(lineHeight),
    color: color,
    align: String(node.textAlign || "left").toLowerCase(),
    letterSpacing: letterSpacing
  };
}

function borderOf(node) {
  if (node.strokeEnabled === false || !node.stroke || typeof node.stroke.toHex !== "function") return null;
  var color = colorOf(node.stroke);
  if (!color) return null;
  return { width: Number(node.strokeWidth) || 1, color: color, style: "solid" };
}

function radiusOf(node) {
  if (node.effectiveCornerRadii) {
    var radii = node.effectiveCornerRadii;
    return Math.max(Number(radii.topLeft) || 0, Number(radii.topRight) || 0,
      Number(radii.bottomRight) || 0, Number(radii.bottomLeft) || 0);
  }
  return Number(node.cornerRadius) || 0;
}

function isImageFill(fill) {
  return Boolean(fill && fill.constructor && /ImageFill/i.test(fill.constructor.name));
}

function artboardMeta(artboard) {
  var box = artboard && artboard.globalBounds ? artboard.globalBounds : null;
  if (!box) return null;
  var background = nodeBackground(artboard);
  return {
    name: String(artboard.name || "XD 画板"),
    width: Math.max(1, round(box.width)),
    height: Math.max(1, round(box.height)),
    background: background
  };
}

function nodeBackground(node) {
  var color = node && node.fillEnabled !== false ? colorOf(node.fill) : null;
  return color ? color.hex : "#FFFFFF";
}

function collectLayers(artboard) {
  var origin = artboard && artboard.globalBounds ? artboard.globalBounds : { x: 0, y: 0 };
  var out = [];

  function walk(node, depth) {
    if (!node || out.length >= MAX_LAYERS || node.visible === false) return;
    var box = node.globalBounds;
    if (!box || box.width < 0.5 || box.height < 0.5) return;
    var isText = typeof node.text === "string";
    var isGroup = !isText && Array.isArray(node.children);
    var x = round(box.x - origin.x);
    var y = round(box.y - origin.y);
    var layer = {
      name: String(node.name || (isText ? "文本" : isGroup ? "分组" : "图层")),
      kind: isText ? "text" : isGroup ? "group" : "shape",
      x: x,
      y: y,
      w: round(box.width),
      h: round(box.height),
      depth: depth,
      opacity: node.opacity == null ? 1 : Math.max(0, Math.min(1, Number(node.opacity)))
    };
    if (node.rotation) layer.rotate = round(node.rotation);
    if (isText) {
      layer.text = textStyle(node);
      layer.fill = layer.text.color;
    } else if (!isGroup) {
      layer.fill = isImageFill(node.fill) ? null : colorOf(node.fill);
      layer.border = borderOf(node);
      layer.shadow = shadowCss(node.shadow);
      layer.radius = radiusOf(node);
    }
    out.push(layer);
    if (isGroup) {
      for (var i = 0; i < node.children.length; i += 1) walk(node.children[i], depth + 1);
    }
  }

  if (artboard && Array.isArray(artboard.children)) {
    for (var i = 0; i < artboard.children.length; i += 1) walk(artboard.children[i], 1);
  }
  return out;
}

module.exports = {
  MAX_LAYERS: MAX_LAYERS,
  colorOf: colorOf,
  shadowCss: shadowCss,
  textStyle: textStyle,
  artboardMeta: artboardMeta,
  collectLayers: collectLayers
};
