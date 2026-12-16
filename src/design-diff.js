/* Pure design version diff. Used by the visual compare dialog and tested in
   Node. Boards are matched by index; layers by index, with text/image details. */
(function () {
  "use strict";

  function round(value) {
    return Math.round((Number(value) || 0) * 10) / 10;
  }

  function textOf(layer) {
    return layer && layer.text && layer.text.content ? String(layer.text.content) : "";
  }

  function imageSig(layer) {
    var src = String(layer && layer.src || "");
    if (!src) return "";
    return src.length + ":" + src.slice(0, 64) + ":" + src.slice(-64);
  }

  function fillOf(layer) {
    return layer && layer.fill && layer.fill.hex ? String(layer.fill.hex) : "";
  }

  function compareLayers(oldLayers, newLayers) {
    var max = Math.max(oldLayers.length, newLayers.length);
    var added = 0;
    var removed = 0;
    var changed = 0;
    var changes = [];
    var textChanges = [];
    var imageChanges = [];
    for (var i = 0; i < max; i += 1) {
      var before = oldLayers[i];
      var after = newLayers[i];
      if (!before && after) {
        added += 1;
        changes.push({ index: i, name: after.name || "", kind: after.kind || "", status: "added" });
        if (after.kind === "image") imageChanges.push({ index: i, name: after.name || "", status: "added" });
        continue;
      }
      if (before && !after) {
        removed += 1;
        changes.push({ index: i, name: before.name || "", kind: before.kind || "", status: "removed" });
        if (before.kind === "image") imageChanges.push({ index: i, name: before.name || "", status: "removed" });
        continue;
      }
      if (!before || !after) continue;
      var fields = [];
      if (before.name !== after.name) fields.push("名称");
      if (before.kind !== after.kind) fields.push("类型");
      if (round(before.x) !== round(after.x) || round(before.y) !== round(after.y)) fields.push("位置");
      if (round(before.w) !== round(after.w) || round(before.h) !== round(after.h)) fields.push("尺寸");
      if (fillOf(before) !== fillOf(after)) fields.push("颜色");
      if (round(before.radius) !== round(after.radius)) fields.push("圆角");
      if (before.kind === "text" && textOf(before) !== textOf(after)) fields.push("文字");
      if (imageSig(before) !== imageSig(after)) fields.push("图片");
      if (fields.length) {
        changed += 1;
        changes.push({
          index: i,
          name: after.name || before.name || "",
          kind: after.kind || before.kind || "",
          status: "changed",
          fields: fields
        });
        if (fields.indexOf("文字") > -1) {
          textChanges.push({
            index: i,
            name: after.name || before.name || "",
            oldText: textOf(before),
            newText: textOf(after)
          });
        }
        if (fields.indexOf("图片") > -1) {
          imageChanges.push({ index: i, name: after.name || before.name || "", status: "changed" });
        }
      }
    }
    return { added: added, removed: removed, changed: changed, changes: changes, textChanges: textChanges, imageChanges: imageChanges };
  }

  function compareDesigns(oldDesign, newDesign) {
    var oldBoards = oldDesign && oldDesign.artboards ? oldDesign.artboards : [];
    var newBoards = newDesign && newDesign.artboards ? newDesign.artboards : [];
    var oldByName = {};
    var usedOld = {};
    var usedNew = {};
    var pairs = [];
    oldBoards.forEach(function (board, index) {
      if (board && board.name && oldByName[board.name] === undefined) oldByName[board.name] = index;
    });
    newBoards.forEach(function (board, index) {
      if (!board || !board.name) return;
      var oldIndex = oldByName[board.name];
      if (oldIndex === undefined || usedOld[oldIndex]) return;
      usedOld[oldIndex] = true;
      usedNew[index] = true;
      pairs.push({ oldIndex: oldIndex, newIndex: index });
    });
    /* Unnamed boards can only be matched by position. */
    oldBoards.forEach(function (board, index) {
      if (usedOld[index]) return;
      if (newBoards[index] && !usedNew[index] && !board.name && !newBoards[index].name) {
        usedOld[index] = true;
        usedNew[index] = true;
        pairs.push({ oldIndex: index, newIndex: index });
      }
    });
    oldBoards.forEach(function (board, index) {
      if (!usedOld[index]) pairs.push({ oldIndex: index, newIndex: -1 });
    });
    newBoards.forEach(function (board, index) {
      if (!usedNew[index]) pairs.push({ oldIndex: -1, newIndex: index });
    });
    pairs.sort(function (a, b) {
      var left = a.newIndex >= 0 ? a.newIndex : a.oldIndex;
      var right = b.newIndex >= 0 ? b.newIndex : b.oldIndex;
      return left - right;
    });

    var boards = [];
    var totals = {
      boards: 0,
      added: 0,
      removed: 0,
      changed: 0,
      layersAdded: 0,
      layersRemoved: 0,
      layersChanged: 0,
      textChanges: 0,
      imageChanges: 0
    };
    pairs.forEach(function (pair, index) {
      var before = pair.oldIndex >= 0 ? oldBoards[pair.oldIndex] : null;
      var after = pair.newIndex >= 0 ? newBoards[pair.newIndex] : null;
      var entry = {
        index: index,
        oldIndex: pair.oldIndex,
        newIndex: pair.newIndex,
        name: (after && after.name) || (before && before.name) || ("画板 " + (index + 1)),
        status: "same",
        oldSize: before ? { width: before.width, height: before.height } : null,
        newSize: after ? { width: after.width, height: after.height } : null,
        layers: { added: 0, removed: 0, changed: 0, changes: [], textChanges: [], imageChanges: [] },
        textChanges: [],
        imageChanges: []
      };
      if (!before && after) {
        entry.status = "added";
        entry.layers = { added: (after.layers || []).length, removed: 0, changed: 0, changes: [], textChanges: [], imageChanges: [] };
        totals.added += 1;
        totals.layersAdded += (after.layers || []).length;
        (after.layers || []).forEach(function (layer, layerIndex) {
          if (layer.kind === "image") entry.imageChanges.push({ index: layerIndex, name: layer.name || "", status: "added" });
        });
      } else if (before && !after) {
        entry.status = "removed";
        entry.layers = { added: 0, removed: (before.layers || []).length, changed: 0, changes: [], textChanges: [], imageChanges: [] };
        totals.removed += 1;
        totals.layersRemoved += (before.layers || []).length;
        (before.layers || []).forEach(function (layer, layerIndex) {
          if (layer.kind === "image") entry.imageChanges.push({ index: layerIndex, name: layer.name || "", status: "removed" });
        });
      } else if (before && after) {
        entry.layers = compareLayers(before.layers || [], after.layers || []);
        entry.textChanges = entry.layers.textChanges;
        entry.imageChanges = entry.layers.imageChanges;
        totals.layersAdded += entry.layers.added;
        totals.layersRemoved += entry.layers.removed;
        totals.layersChanged += entry.layers.changed;
        totals.textChanges += entry.textChanges.length;
        totals.imageChanges += entry.imageChanges.length;
        var sizeChanged = Number(before.width) !== Number(after.width) ||
          Number(before.height) !== Number(after.height) ||
          String(before.name || "") !== String(after.name || "") ||
          String(before.background || "") !== String(after.background || "");
        if (sizeChanged || entry.layers.added || entry.layers.removed || entry.layers.changed) {
          entry.status = "changed";
          totals.changed += 1;
        }
      }
      boards.push(entry);
    });
    totals.boards = boards.length;
    return {
      boards: boards,
      totals: totals,
      same: totals.added + totals.removed + totals.changed === 0
    };
  }

  var api = { compareDesigns: compareDesigns };
  if (typeof window !== "undefined") window.DESIGN_DIFF = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
