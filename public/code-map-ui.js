/* Shared editor for component-to-code mappings. The component library and the
   code page both render it, so the form and the Code Connect preview never
   drift apart. */
(function () {
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  var FRAMEWORKS = [{ id: "react", label: "React" }, { id: "vue", label: "Vue" }];

  function empty(hash, name) {
    return {
      structureHash: hash || "",
      componentName: name || "",
      figmaUrl: "",
      targets: { react: { component: "", importPath: "", importKind: "default" } },
      props: [{ source: "text", prop: "", figmaName: "" }],
      codeConnect: {}
    };
  }

  function targetOf(map, framework) {
    return (map.targets && map.targets[framework]) || { component: "", importPath: "", importKind: "default" };
  }

  function propRowHtml(rule, index, canEdit) {
    var source = rule.source || "text";
    var locked = canEdit === false ? " disabled" : "";
    return '<div class="cm-prop" data-cm-prop>' +
      '<select data-cm-prop-field="source" aria-label="来源"' + locked + ">" +
        ["text", "image", "const"].map(function (id) {
          var label = id === "text" ? "文本" : id === "image" ? "图片" : "常量";
          return '<option value="' + id + '"' + (source === id ? " selected" : "") + ">" + label + "</option>";
        }).join("") +
      "</select>" +
      '<input data-cm-prop-field="prop" value="' + esc(rule.prop || "") + '" placeholder="prop 名（留空用默认）"' + locked + " />" +
      '<input data-cm-prop-field="figmaName" value="' + esc(rule.figmaName || "") + '" placeholder="Figma 属性名"' + locked + " />" +
      '<input data-cm-prop-field="value" value="' + esc(rule.value || "") + '" placeholder="常量值"' + (source === "const" ? "" : " hidden") + locked + " />" +
      (canEdit === false ? "" : '<button type="button" class="cm-icon" data-cm-remove-prop="' + index + '" aria-label="删除这条 prop">×</button>') +
      "</div>";
  }

  function previewFor(map, framework) {
    if (!window.DESIGN_CODE || !window.DESIGN_CODE.codeConnectFile) return "/* 代码生成器未加载 */";
    return window.DESIGN_CODE.codeConnectFile(map, framework) || "// 先填写 " + framework + " 的组件名和导入路径";
  }

  function render(host, map, options) {
    if (!host) return;
    var opts = options || {};
    var current = map || empty("", "");
    var framework = host.getAttribute("data-cm-framework-active") || "react";
    var canEdit = opts.canEdit !== false;
    var props = Array.isArray(current.props) ? current.props : [];
    host._cmHash = current.structureHash || "";
    host.innerHTML =
      '<div class="cm-editor">' +
        '<div class="cm-head">' +
          '<label>组件名<input data-cm-field="componentName" value="' + esc(current.componentName || "") + '"' + (canEdit ? "" : " disabled") + " /></label>" +
          '<label>Figma 地址<input data-cm-field="figmaUrl" value="' + esc(current.figmaUrl || "") + '" placeholder="https://www.figma.com/design/…"' + (canEdit ? "" : " disabled") + " /></label>" +
        "</div>" +
        '<div class="cm-tabs" role="tablist">' + FRAMEWORKS.map(function (item) {
          return '<button type="button" role="tab" data-cm-framework="' + item.id + '" class="' + (item.id === framework ? "is-active" : "") + '">' + item.label + "</button>";
        }).join("") + "</div>" +
        FRAMEWORKS.map(function (item) {
          var target = targetOf(current, item.id);
          return '<div class="cm-target" data-cm-target="' + item.id + '"' + (item.id === framework ? "" : " hidden") + ">" +
            '<input data-cm-field="component" value="' + esc(target.component || "") + '" placeholder="组件名，如 Button"' + (canEdit ? "" : " disabled") + " />" +
            '<input data-cm-field="importPath" value="' + esc(target.importPath || "") + '" placeholder="导入路径，如 ./Button"' + (canEdit ? "" : " disabled") + " />" +
            '<select data-cm-field="importKind"' + (canEdit ? "" : " disabled") + ">" +
              '<option value="default"' + (target.importKind !== "named" ? " selected" : "") + ">默认导入</option>" +
              '<option value="named"' + (target.importKind === "named" ? " selected" : "") + ">具名导入</option>" +
            "</select></div>";
        }).join("") +
        '<div class="cm-props-head"><b>Props</b>' + (canEdit ? '<button type="button" class="cm-action" data-cm-add-prop>添加 prop</button>' : "") + "</div>" +
        '<div class="cm-props">' + props.map(function (rule, index) { return propRowHtml(rule, index, canEdit); }).join("") + "</div>" +
        '<div class="cm-preview-head"><b>Code Connect</b><span>' +
          '<button type="button" class="cm-action" data-cm-copy>复制</button>' +
          '<button type="button" class="cm-action" data-cm-download>下载</button>' +
          (canEdit && opts.onImport ? '<button type="button" class="cm-action" data-cm-import-trigger>导入</button><input type="file" data-cm-import accept=".ts,.tsx,.js,.jsx" hidden />' : "") +
        "</span></div>" +
        '<pre class="cm-preview" data-cm-preview></pre>' +
        '<p class="cm-error" data-cm-error hidden></p>' +
        /* a mapping not saved yet has nothing to delete: it is given up, not removed */
        (canEdit ? '<div class="cm-actions"><button type="button" class="cm-primary" data-cm-save>保存映射</button>' + (opts.isNew ? '<button type="button" class="cm-cancel" data-cm-cancel>取消</button>' : '<button type="button" class="cm-danger" data-cm-delete>删除映射</button>') + "</div>" : "") +
      "</div>";
    var refresh = function () {
      var draft = read(host);
      var active = host.getAttribute("data-cm-framework-active") || "react";
      var preview = host.querySelector("[data-cm-preview]");
      if (preview) preview.textContent = previewFor(draft, active);
      Array.prototype.forEach.call(host.querySelectorAll("[data-cm-prop]"), function (row) {
        var source = row.querySelector('[data-cm-prop-field="source"]');
        var value = row.querySelector('[data-cm-prop-field="value"]');
        if (source && value) value.hidden = source.value !== "const";
      });
    };
    if (host._cmListener) host.removeEventListener("click", host._cmListener);
    if (host._cmInput) host.removeEventListener("input", host._cmInput);
    if (host._cmChange) host.removeEventListener("change", host._cmChange);
    host._cmListener = function (event) {
      var tab = event.target.closest("[data-cm-framework]");
      if (tab) {
        host.setAttribute("data-cm-framework-active", tab.getAttribute("data-cm-framework"));
        Array.prototype.forEach.call(host.querySelectorAll("[data-cm-framework]"), function (button) { button.classList.toggle("is-active", button === tab); });
        Array.prototype.forEach.call(host.querySelectorAll("[data-cm-target]"), function (panel) { panel.hidden = panel.getAttribute("data-cm-target") !== tab.getAttribute("data-cm-framework"); });
        refresh();
        return;
      }
      if (event.target.closest("[data-cm-add-prop]")) {
        var list = host.querySelector(".cm-props");
        if (list) list.insertAdjacentHTML("beforeend", propRowHtml({ source: "const", prop: "", value: "" }, list.children.length, canEdit));
        refresh();
        return;
      }
      var remove = event.target.closest("[data-cm-remove-prop]");
      if (remove) {
        var row = remove.closest("[data-cm-prop]");
        if (row) row.remove();
        refresh();
        return;
      }
      if (event.target.closest("[data-cm-copy]")) {
        var text = previewFor(read(host), host.getAttribute("data-cm-framework-active") || "react");
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
        return;
      }
      if (event.target.closest("[data-cm-download]")) {
        var frameworkId = host.getAttribute("data-cm-framework-active") || "react";
        var draft = read(host);
        var blob = new Blob([previewFor(draft, frameworkId)], { type: "text/typescript" });
        var link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = (draft.componentName || "Component") + "." + frameworkId + ".figma.ts";
        link.click();
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 800);
        return;
      }
      if (event.target.closest("[data-cm-import-trigger]")) {
        var input = host.querySelector("[data-cm-import]");
        if (input) input.click();
        return;
      }
      if (event.target.closest("[data-cm-save]")) {
        var error = host.querySelector("[data-cm-error]");
        if (error) error.hidden = true;
        var result = opts.onSave ? opts.onSave(read(host)) : null;
        if (result && typeof result.catch === "function") result.catch(function (failure) {
          if (error) { error.hidden = false; error.textContent = (failure && failure.message) || "保存失败"; }
        });
        return;
      }
      if (event.target.closest("[data-cm-cancel]") && opts.onCancel) opts.onCancel();
      if (event.target.closest("[data-cm-delete]") && opts.onDelete) {
        var removal = opts.onDelete(host._cmHash);
        if (removal && typeof removal.catch === "function") removal.catch(function (failure) {
          var error = host.querySelector("[data-cm-error]");
          if (error) { error.hidden = false; error.textContent = (failure && failure.message) || "删除失败"; }
        });
      }
    };
    host._cmInput = refresh;
    host._cmChange = function (event) {
      if (event.target.matches("[data-cm-import]") && event.target.files && event.target.files[0] && opts.onImport) {
        var file = event.target.files[0];
        var reader = new FileReader();
        reader.onload = function () {
          var result = opts.onImport(String(reader.result || ""), file.name);
          if (result && typeof result.catch === "function") result.catch(function (failure) {
            var error = host.querySelector("[data-cm-error]");
            if (error) { error.hidden = false; error.textContent = (failure && failure.message) || "导入失败"; }
          });
        };
        reader.readAsText(file);
        return;
      }
      refresh();
    };
    host.addEventListener("click", host._cmListener);
    host.addEventListener("input", host._cmInput);
    host.addEventListener("change", host._cmChange);
    refresh();
  }

  function read(host) {
    var get = function (selector) { var el = host.querySelector(selector); return el ? String(el.value || "").trim() : ""; };
    var targets = {};
    FRAMEWORKS.forEach(function (item) {
      var panel = host.querySelector('[data-cm-target="' + item.id + '"]');
      if (!panel) return;
      var component = panel.querySelector('[data-cm-field="component"]');
      var importPath = panel.querySelector('[data-cm-field="importPath"]');
      var importKind = panel.querySelector('[data-cm-field="importKind"]');
      if (component && importPath && component.value.trim() && importPath.value.trim()) {
        targets[item.id] = {
          component: component.value.trim(),
          importPath: importPath.value.trim(),
          importKind: importKind && importKind.value === "named" ? "named" : "default"
        };
      }
    });
    var props = [];
    Array.prototype.forEach.call(host.querySelectorAll("[data-cm-prop]"), function (row) {
      var source = row.querySelector('[data-cm-prop-field="source"]');
      var prop = row.querySelector('[data-cm-prop-field="prop"]');
      var figmaName = row.querySelector('[data-cm-prop-field="figmaName"]');
      var value = row.querySelector('[data-cm-prop-field="value"]');
      var rule = { source: source ? source.value : "text", prop: prop ? prop.value.trim() : "" };
      if (figmaName && figmaName.value.trim()) rule.figmaName = figmaName.value.trim();
      if (rule.source === "const") rule.value = value ? value.value : "";
      props.push(rule);
    });
    return {
      structureHash: host._cmHash || "",
      componentName: get('[data-cm-field="componentName"]'),
      figmaUrl: get('[data-cm-field="figmaUrl"]'),
      targets: targets,
      props: props
    };
  }

  window.CODE_MAP_UI = { empty: empty, render: render, read: read, previewFor: previewFor };
})();
