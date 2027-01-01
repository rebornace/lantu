/* 蓝兔 Figma 插件主线程：读取选中的画板，导出 2x/3x PNG，生成蓝兔设计稿 JSON，
   再交给 UI 通过 /api/plugin/designs 发送。Token 只保存在 Figma clientStorage。 */
(function () {
  "use strict";

  var GROUP_TYPES = ["FRAME", "GROUP", "SECTION", "COMPONENT", "COMPONENT_SET", "INSTANCE"];
  var MAX_FRAMES = 20;
  var MAX_LAYERS = 500;

  function isFrame(node) {
    return Boolean(node) && ["FRAME", "COMPONENT", "INSTANCE"].indexOf(node.type) > -1;
  }

  function selectedFrames() {
    var out = [];
    var selection = (figma.currentPage && figma.currentPage.selection) || [];
    for (var i = 0; i < selection.length; i += 1) {
      var node = selection[i];
      if (node.type === "SECTION") {
        for (var j = 0; j < (node.children || []).length; j += 1) {
          if (isFrame(node.children[j])) out.push(node.children[j]);
        }
      } else if (isFrame(node)) {
        out.push(node);
      }
    }
    return out;
  }

  function channel(value) {
    return Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 255);
  }

  function hex(color) {
    return "#" + [channel(color.r), channel(color.g), channel(color.b)]
      .map(function (value) { return ("0" + value.toString(16)).slice(-2); })
      .join("")
      .toUpperCase();
  }

  function colorOf(fills) {
    if (!Array.isArray(fills)) return null;
    for (var i = 0; i < fills.length; i += 1) {
      var fill = fills[i];
      if (!fill || fill.visible === false) continue;
      if (fill.type === "SOLID" && fill.color) {
        return { hex: hex(fill.color), alpha: fill.opacity == null ? 1 : fill.opacity };
      }
    }
    return null;
  }

  function weightOf(style) {
    var text = String(style || "").toLowerCase();
    if (text.indexOf("thin") > -1) return "200";
    if (text.indexOf("light") > -1) return "300";
    if (text.indexOf("medium") > -1) return "500";
    if (text.indexOf("semi") > -1) return "600";
    if (text.indexOf("bold") > -1) return "700";
    if (text.indexOf("black") > -1 || text.indexOf("heavy") > -1) return "800";
    return "400";
  }

  function textOf(node) {
    var color = colorOf(node.fills) || { hex: "#1F2126", alpha: 1 };
    var font = node.fontName && node.fontName !== figma.mixed ? node.fontName : { family: "Inter", style: "Regular" };
    var size = node.fontSize === figma.mixed ? 14 : (node.fontSize || 14);
    var lineHeight = node.lineHeight && node.lineHeight !== figma.mixed && node.lineHeight.unit === "PIXELS"
      ? node.lineHeight.value
      : size * 1.4;
    var letterSpacing = node.letterSpacing && node.letterSpacing !== figma.mixed && node.letterSpacing.unit === "PIXELS"
      ? node.letterSpacing.value
      : 0;
    return {
      content: node.characters || "",
      size: size,
      weight: weightOf(font.style),
      family: font.family || "Inter",
      lineHeight: Math.round(lineHeight),
      color: color,
      align: String(node.textAlignHorizontal || "LEFT").toLowerCase(),
      letterSpacing: letterSpacing
    };
  }

  function borderOf(node) {
    var strokes = Array.isArray(node.strokes) ? node.strokes : [];
    for (var i = 0; i < strokes.length; i += 1) {
      var stroke = strokes[i];
      if (!stroke || stroke.visible === false || stroke.type !== "SOLID") continue;
      var color = colorOf([stroke]);
      if (!color) continue;
      return { width: node.strokeWeight || 1, color: color, style: "solid" };
    }
    return null;
  }

  function shadowOf(node) {
    var effects = Array.isArray(node.effects) ? node.effects : [];
    for (var i = 0; i < effects.length; i += 1) {
      var effect = effects[i];
      if (!effect || effect.visible === false || effect.type !== "DROP_SHADOW") continue;
      var color = effect.color || { r: 0, g: 0, b: 0, a: 0.2 };
      var offset = effect.offset || { x: 0, y: 0 };
      return offset.x + "px " + offset.y + "px " + (effect.radius || 0) + "px " + (effect.spread || 0) + "px rgba(" +
        channel(color.r) + "," + channel(color.g) + "," + channel(color.b) + "," +
        (color.a == null ? 0.2 : color.a) + ")";
    }
    return null;
  }

  function collectLayers(frame, frameBox) {
    var out = [];
    function walk(node, depth) {
      if (out.length >= MAX_LAYERS || !node || node.visible === false) return;
      var box = node.absoluteBoundingBox;
      if (!box) return;
      var isGroup = GROUP_TYPES.indexOf(node.type) > -1;
      if (isGroup) {
        out.push({
          name: node.name || "分组",
          kind: "group",
          x: Math.round(box.x - frameBox.x),
          y: Math.round(box.y - frameBox.y),
          w: Math.round(box.width),
          h: Math.round(box.height),
          depth: depth,
          opacity: node.opacity == null ? 1 : node.opacity
        });
      } else {
        var isText = node.type === "TEXT";
        var layer = {
          name: node.name || (isText ? "文本" : "图层"),
          kind: isText ? "text" : "shape",
          x: Math.round(box.x - frameBox.x),
          y: Math.round(box.y - frameBox.y),
          w: Math.round(box.width),
          h: Math.round(box.height),
          depth: depth,
          opacity: node.opacity == null ? 1 : node.opacity,
          radius: typeof node.cornerRadius === "number" ? node.cornerRadius : 0
        };
        if (isText) {
          layer.text = textOf(node);
          layer.fill = layer.text.color;
        } else {
          layer.fill = colorOf(node.fills);
          layer.border = borderOf(node);
          layer.shadow = shadowOf(node);
        }
        out.push(layer);
      }
      if (node.children && (isGroup || node.type === "FRAME")) {
        for (var i = 0; i < node.children.length; i += 1) walk(node.children[i], depth + 1);
      }
    }
    var children = frame.children || [];
    for (var i = 0; i < children.length; i += 1) walk(children[i], 1);
    return out;
  }

  async function buildDesign(frames, options) {
    var scale = Math.max(1, Math.min(4, Number(options.scale) || 2));
    var artboards = [];
    for (var i = 0; i < frames.length; i += 1) {
      var frame = frames[i];
      var box = frame.absoluteBoundingBox;
      if (!box || box.width < 1 || box.height < 1) continue;
      var bytes = await frame.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } });
      var base64 = figma.base64Encode(bytes);
      artboards.push({
        name: frame.name || "Figma 画板",
        width: Math.round(box.width),
        height: Math.round(box.height),
        background: (colorOf(frame.fills) || { hex: "#FFFFFF" }).hex,
        previewSrc: "data:image/png;base64," + base64,
        previewWidth: Math.round(box.width * scale),
        previewHeight: Math.round(box.height * scale),
        layers: collectLayers(frame, box)
      });
      figma.ui.postMessage({ type: "progress", done: i + 1, total: frames.length, label: frame.name || "" });
    }
    if (!artboards.length) throw new Error("选中的画板没有有效尺寸");
    var baseName = String(options.name || "").trim();
    return {
      id: "figma-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
      name: (baseName || ((figma.root.name || "figma") + (artboards.length > 1 ? " · " + artboards.length + " 张画板" : " · " + artboards[0].name))).slice(0, 200),
      format: "figma-plugin",
      parserVersion: 1,
      fileName: (figma.root.name || "figma") + ".fig",
      source: "figma-plugin",
      artboards: artboards
    };
  }

  figma.showUI(__html__, { width: 380, height: 600, themeColors: true });

  figma.ui.onmessage = async function (msg) {
    if (!msg || !msg.type) return;
    if (msg.type === "load-settings") {
      var saved = await figma.clientStorage.getAsync("lantu-settings");
      figma.ui.postMessage({ type: "settings", settings: saved || {}, count: selectedFrames().length });
      return;
    }
    if (msg.type === "save-settings") {
      await figma.clientStorage.setAsync("lantu-settings", msg.settings || {});
      return;
    }
    if (msg.type === "close") {
      figma.closePlugin();
      return;
    }
    if (msg.type === "open") {
      if (figma.openExternal) figma.openExternal(String(msg.url || ""));
      return;
    }
    if (msg.type === "export") {
      try {
        var frames = selectedFrames();
        if (!frames.length) {
          figma.ui.postMessage({ type: "error", message: "请先选择至少一个画板（Frame / Component / Instance）" });
          return;
        }
        if (frames.length > MAX_FRAMES) {
          figma.ui.postMessage({ type: "error", message: "一次最多发送 " + MAX_FRAMES + " 张画板" });
          return;
        }
        figma.ui.postMessage({ type: "progress", done: 0, total: frames.length, label: "准备导出" });
        var design = await buildDesign(frames, { scale: msg.scale, name: msg.name });
        figma.ui.postMessage({ type: "design", design: design, count: design.artboards.length });
      } catch (error) {
        figma.ui.postMessage({ type: "error", message: (error && error.message) || "读取画板失败" });
      }
    }
  };

  figma.on("selectionchange", function () {
    figma.ui.postMessage({ type: "selection", count: selectedFrames().length });
  });
})();
