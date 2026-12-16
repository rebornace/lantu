/* 云图 Adobe XD 插件：把选中的画板导出 PNG + 图层树，通过
   /api/plugin/designs 发送到自己的云图服务器。Token 只保存在本机 XD 插件里。 */
"use strict";

const application = require("application");
const scenegraph = require("scenegraph");
const uxp = require("uxp");
const fs = uxp.storage.localFileSystem;
const formats = uxp.storage.formats;
const convert = require("./convert");

const SETTINGS_KEY = "yuntu-xd-settings";
const MAX_ARTBOARDS = 20;
const DEFAULT_BASE = "http://127.0.0.1:8790";

let panel = null;
let busy = false;

function settings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return {
      base: String(saved.base || DEFAULT_BASE),
      token: String(saved.token || ""),
      name: String(saved.name || ""),
      scale: Math.max(1, Math.min(3, Number(saved.scale) || 2)),
      target: String(saved.target || "")
    };
  } catch (error) {
    return { base: DEFAULT_BASE, token: "", name: "", scale: 2, target: "" };
  }
}

function saveSettings(values) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(values));
  } catch (error) {
    /* XD may clear localStorage; the form still works this session. */
  }
}

let designNames = {};

async function loadDesigns() {
  if (!panel) return;
  const base = String(panel.querySelector("#yuntuBase").value || "").trim().replace(/\/+$/, "");
  const token = String(panel.querySelector("#yuntuToken").value || "").trim();
  if (!base || !token) return;
  try {
    const response = await fetch(base + "/api/plugin/designs", {
      headers: { "Authorization": "Bearer " + token }
    });
    const body = await response.json().catch(function () { return null; });
    if (!response.ok) return;
    const rows = (body && body.designs) || [];
    const select = panel.querySelector("#yuntuTarget");
    designNames = {};
    const options = ['<option value="">新建设计稿</option>'].concat(rows.map(function (row) {
      designNames[row.id] = row.name || row.id;
      return '<option value="' + String(row.id).replace(/"/g, "&quot;") + '">覆盖：' +
        String(row.name || row.id).replace(/</g, "&lt;").replace(/"/g, "&quot;") +
        "（" + (row.artboards || 0) + " 板）</option>";
    }));
    const wanted = select.value || settings().target;
    select.innerHTML = options.join("");
    select.value = designNames[wanted] ? wanted : "";
  } catch (error) {
    /* listing is optional */
  }
}

function base64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += table[a >> 2];
    out += table[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? table[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? table[c & 63] : "=";
  }
  return out;
}

function selectedArtboards(selection, root, all) {
  const seen = new Set();
  const out = [];
  function add(node) {
    if (!node || !(node instanceof scenegraph.Artboard) || seen.has(node.guid || node.name + out.length)) return;
    seen.add(node.guid || node.name + out.length);
    out.push(node);
  }
  if (all) {
    (root.children || []).forEach(add);
    return out;
  }
  (selection.items || []).forEach(function (item) {
    let node = item;
    while (node && !(node instanceof scenegraph.Artboard)) node = node.parent;
    add(node);
  });
  return out;
}

async function exportArtboard(artboard, scale) {
  const folder = await fs.getTemporaryFolder();
  const name = "yuntu-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7) + ".png";
  const file = await folder.createFile(name, { overwrite: true });
  await application.createRenditions([{
    node: artboard,
    outputFile: file,
    type: application.RenditionType.PNG,
    scale: scale
  }]);
  const data = await file.read({ format: formats.binary });
  try {
    await file.delete();
  } catch (error) {
    /* temporary file cleanup is best effort */
  }
  return base64(data);
}

async function buildDesign(artboards, values) {
  const result = [];
  for (let i = 0; i < artboards.length; i += 1) {
    const artboard = artboards[i];
    const meta = convert.artboardMeta(artboard);
    if (!meta) continue;
    setStatus("正在导出 " + (i + 1) + "/" + artboards.length + " · " + meta.name);
    const png = await exportArtboard(artboard, values.scale);
    result.push({
      name: meta.name,
      width: meta.width,
      height: meta.height,
      background: meta.background,
      previewSrc: "data:image/png;base64," + png,
      previewWidth: Math.round(meta.width * values.scale),
      previewHeight: Math.round(meta.height * values.scale),
      layers: convert.collectLayers(artboard)
    });
  }
  if (!result.length) throw new Error("选中的画板没有有效尺寸");
  const docName = (scenegraph.root && scenegraph.root.name) || "Adobe XD";
  const prefix = String(values.name || "").trim();
  return {
    id: "xd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
    name: (prefix || (docName + (result.length > 1 ? " · " + result.length + " 张画板" : " · " + result[0].name))).slice(0, 200),
    format: "xd-plugin",
    parserVersion: 1,
    fileName: docName + ".xd",
    source: "xd-plugin",
    artboards: result
  };
}

function setStatus(text, isError) {
  const el = panel && panel.querySelector("#yuntuStatus");
  if (!el) return;
  el.textContent = text || "";
  el.className = isError ? "is-error" : "";
}

async function send(useAll) {
  if (busy) return;
  const baseInput = panel.querySelector("#yuntuBase");
  const tokenInput = panel.querySelector("#yuntuToken");
  const nameInput = panel.querySelector("#yuntuName");
  const scaleInput = panel.querySelector("#yuntuScale");
  const targetInput = panel.querySelector("#yuntuTarget");
  const values = {
    base: String(baseInput.value || "").trim().replace(/\/+$/, ""),
    token: String(tokenInput.value || "").trim(),
    name: String(nameInput.value || "").trim(),
    scale: Math.max(1, Math.min(3, Number(scaleInput.value) || 2)),
    target: String(targetInput.value || "")
  };
  saveSettings(values);
  if (!values.base) return setStatus("请先填写云图服务器地址", true);
  if (!values.token) return setStatus("请先在项目设置 → 开发者创建写入 Token", true);
  const artboards = selectedArtboards(scenegraph.selection, scenegraph.root, useAll);
  if (!artboards.length) return setStatus(useAll ? "当前文档没有画板" : "请先选择至少一个画板", true);
  if (artboards.length > MAX_ARTBOARDS) return setStatus("一次最多发送 " + MAX_ARTBOARDS + " 张画板", true);
  busy = true;
  const buttons = panel.querySelectorAll("button");
  Array.prototype.forEach.call(buttons, function (button) { button.disabled = true; });
  try {
    setStatus("准备导出…");
    const design = await buildDesign(artboards, values);
    if (values.target) {
      design.id = values.target;
      if (!values.name) design.name = designNames[values.target] || design.name;
    }
    setStatus("正在发送到 " + values.base + " …");
    const response = await fetch(values.base + "/api/plugin/designs", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + values.token,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(design)
    });
    const body = await response.json().catch(function () { return null; });
    if (!response.ok) {
      const message = body && body.error && body.error.message;
      throw new Error(message || ("服务端返回 " + response.status));
    }
    setStatus("已发送「" + design.name + "」，共 " + design.artboards.length + " 张画板");
    if (body && body.design && body.design.id) {
      values.target = body.design.id;
      saveSettings(values);
      await loadDesigns();
      if (panel.querySelector("#yuntuTarget")) panel.querySelector("#yuntuTarget").value = values.target;
    }
  } catch (error) {
    setStatus((error && error.message) || String(error), true);
  } finally {
    busy = false;
    Array.prototype.forEach.call(buttons, function (button) { button.disabled = false; });
  }
}

function createPanel() {
  const values = settings();
  const root = document.createElement("div");
  root.className = "yuntu-panel";
  root.innerHTML = `
    <style>
      .yuntu-panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; font-size: 12px; color: #2f2e3f; }
      .yuntu-title { font-size: 14px; font-weight: 700; }
      .yuntu-sub { color: #8a8f99; line-height: 1.5; font-size: 11px; }
      .yuntu-field { display: flex; flex-direction: column; gap: 4px; }
      .yuntu-field span { color: #5f6b7a; font-size: 11px; }
      .yuntu-field input, .yuntu-field select { height: 28px; padding: 0 7px; border: 1px solid #d9dde5; border-radius: 5px; background: #fff; color: #2f2e3f; font-size: 12px; }
      .yuntu-row { display: flex; gap: 6px; }
      .yuntu-row button { flex: 1 1 0; min-height: 30px; border: 1px solid #2878ff; border-radius: 6px; background: #2878ff; color: #fff; font-size: 12px; }
      .yuntu-row button.secondary { background: #fff; color: #2878ff; }
      .yuntu-row button:disabled { opacity: .5; }
      .yuntu-status { min-height: 18px; color: #1d9e63; font-size: 11px; line-height: 1.5; }
      .yuntu-status.is-error { color: #c0392b; }
      .yuntu-select { display: flex; gap: 8px; align-items: center; }
      .yuntu-select select { flex: 1 1 auto; }
    </style>
    <div class="yuntu-title">云图 · 发送到云图</div>
    <div class="yuntu-sub">选中画板后发送 PNG 和文字/形状图层。图片填充保留在画板预览里，原型交互不导入。</div>
    <label class="yuntu-field"><span>服务器</span><input id="yuntuBase" type="url" value="${values.base.replace(/"/g, "&quot;")}" placeholder="https://design.example.com"></label>
    <label class="yuntu-field"><span>写入 Token</span><input id="yuntuToken" type="password" value="${values.token.replace(/"/g, "&quot;")}" placeholder="ytk_..."></label>
    <label class="yuntu-field"><span>设计稿名称（可选）</span><input id="yuntuName" type="text" value="${values.name.replace(/"/g, "&quot;")}" placeholder="留空使用 XD 文档名"></label>
    <label class="yuntu-field"><span>目标设计稿</span><select id="yuntuTarget"><option value="">新建设计稿</option></select></label>
    <div class="yuntu-select"><span class="yuntu-field"><span>导出倍率</span></span><select id="yuntuScale"><option value="1">1x</option><option value="2">2x</option><option value="3">3x</option></select></div>
    <div class="yuntu-row">
      <button id="yuntuSend" type="button">发送选中的画板</button>
      <button id="yuntuAll" type="button" class="secondary">发送全部画板</button>
    </div>
    <div class="yuntu-status" id="yuntuStatus"></div>
    <div class="yuntu-sub">Token 只保存在本机插件设置，不写入设计稿。一次最多 20 张画板。</div>
  `;
  root.querySelector("#yuntuScale").value = String(values.scale);
  root.querySelector("#yuntuSend").addEventListener("click", function () { send(false); });
  root.querySelector("#yuntuAll").addEventListener("click", function () { send(true); });
  ["yuntuBase", "yuntuToken", "yuntuName", "yuntuScale", "yuntuTarget"].forEach(function (id) {
    root.querySelector("#" + id).addEventListener("change", function () {
      saveSettings({
        base: String(root.querySelector("#yuntuBase").value || "").trim(),
        token: String(root.querySelector("#yuntuToken").value || "").trim(),
        name: String(root.querySelector("#yuntuName").value || "").trim(),
        scale: Number(root.querySelector("#yuntuScale").value) || 2,
        target: String(root.querySelector("#yuntuTarget").value || "")
      });
      if (id === "yuntuBase" || id === "yuntuToken") loadDesigns();
    });
  });
  return root;
}

function show(event) {
  if (!panel) {
    panel = createPanel();
    event.node.appendChild(panel);
    loadDesigns();
  }
}

function hide() {
  /* panel state stays in memory */
}

function update(selection) {
  if (!panel) return;
  const artboards = selectedArtboards(selection, scenegraph.root, false);
  if (busy) return;
  if (!artboards.length) {
    setStatus("选中画板后点发送；也可以直接发送全部画板。");
  } else {
    setStatus("已选中 " + artboards.length + " 张画板");
  }
}

module.exports = {
  panels: {
    yuntuPanel: { show: show, hide: hide, update: update }
  }
};
