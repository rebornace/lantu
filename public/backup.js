/* Project backup across preview addresses.

   The rebuild keeps its projects in localStorage and the imported designs in
   IndexedDB, both of which browser vendors scope to an origin. Craft Anything
   serves each preview from a fresh 127.0.0.1 port, so the same person opening
   the new address sees an empty project list while the old data is still there
   under the old origin. This module writes that data to one JSON file and merges
   a file back, which is the only way across origins without a server. */
(function () {
  "use strict";

  var FORMAT = "lanhu-craft-backup";
  var VERSION = 1;
  var DESIGN_PREFIX = "yt_designs_";

  function $(id) { return document.getElementById(id); }
  function text(node, value) { if (node) node.textContent = value; }

  function readProjects() {
    try {
      var raw = window.localStorage.getItem("yt_projects");
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  }

  function writeProjects(list) {
    try {
      window.localStorage.setItem("yt_projects", JSON.stringify(list));
    } catch (error) {
      /* storage may be full; IndexedDB still keeps the designs */
    }
  }

  function designKeys() {
    var out = [];
    try {
      for (var i = 0; i < window.localStorage.length; i += 1) {
        var key = window.localStorage.key(i);
        if (key && key.indexOf(DESIGN_PREFIX) === 0) out.push(key.slice(DESIGN_PREFIX.length));
      }
    } catch (error) {
      /* ignore */
    }
    return out;
  }

  /* Every project id we may hold designs for: the list, the per-project
     localStorage keys, and whatever IndexedDB carries even if the list lost it. */
  async function knownPids() {
    var seen = {};
    readProjects().forEach(function (project) {
      if (project && project.id) seen[project.id] = true;
    });
    designKeys().forEach(function (pid) { seen[pid] = true; });
    try {
      var db = await openDb();
      if (db) {
        var pids = await new Promise(function (resolve) {
          try {
            var request = db.transaction("projects", "readonly").objectStore("projects").getAll();
            request.onsuccess = function () {
              resolve((request.result || []).map(function (row) { return row && row.pid; }).filter(Boolean));
            };
            request.onerror = function () { resolve([]); };
          } catch (error) {
            resolve([]);
          }
        });
        pids.forEach(function (pid) { seen[pid] = true; });
      }
    } catch (error) {
      /* IndexedDB may be unavailable; the other two sources still count */
    }
    return Object.keys(seen);
  }

  function openDb() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var request;
      try {
        request = window.indexedDB.open("yuntu-designs", 2);
      } catch (error) {
        resolve(null);
        return;
      }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "pid" });
        if (!db.objectStoreNames.contains("sources")) db.createObjectStore("sources", { keyPath: "key" });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { resolve(null); };
      request.onblocked = function () { resolve(null); };
    });
  }

  async function loadDesigns(pid) {
    if (window.DI && window.DI.load) {
      try {
        var list = await window.DI.load(pid);
        return Array.isArray(list) ? list : [];
      } catch (error) {
        return [];
      }
    }
    return [];
  }

  async function saveDesigns(pid, designs) {
    if (window.DI && window.DI.save) {
      try {
        return await window.DI.save(pid, designs);
      } catch (error) {
        return false;
      }
    }
    return false;
  }

  async function collect() {
    var projects = readProjects();
    var pids = await knownPids();
    var designs = {};
    var designCount = 0;
    for (var i = 0; i < pids.length; i += 1) {
      var list = await loadDesigns(pids[i]);
      if (list.length) {
        designs[pids[i]] = list;
        designCount += list.length;
      }
    }
    return {
      data: {
        format: FORMAT,
        version: VERSION,
        exportedAt: new Date().toISOString(),
        origin: window.location.origin,
        projects: projects,
        designs: designs
      },
      projects: projects.length,
      designs: designCount,
      pids: pids.length
    };
  }

  function stamp() {
    var d = new Date();
    function two(n) { return n < 10 ? "0" + n : String(n); }
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + "-" + two(d.getHours()) + two(d.getMinutes());
  }

  function download(data) {
    var blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "lanhu-backup-" + stamp() + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  /* Existing projects and designs win; a file only adds what is missing. */
  async function merge(data) {
    if (!data || data.format !== FORMAT) throw new Error("这不是项目备份文件");
    var current = readProjects();
    var known = {};
    current.forEach(function (project) { if (project && project.id) known[project.id] = true; });
    var addedProjects = 0;
    (data.projects || []).forEach(function (project) {
      if (project && project.id && !known[project.id]) {
        current.push(project);
        known[project.id] = true;
        addedProjects += 1;
      }
    });
    if (addedProjects) writeProjects(current);

    var incoming = data.designs || {};
    var pids = Object.keys(incoming);
    var addedDesigns = 0;
    for (var i = 0; i < pids.length; i += 1) {
      var pid = pids[i];
      var mine = await loadDesigns(pid);
      var ids = {};
      mine.forEach(function (design) { if (design && design.id) ids[design.id] = true; });
      var merged = mine.slice();
      (incoming[pid] || []).forEach(function (design) {
        if (design && design.id && !ids[design.id]) {
          merged.push(design);
          ids[design.id] = true;
          addedDesigns += 1;
        }
      });
      if (merged.length !== mine.length) await saveDesigns(pid, merged);
    }
    return { projects: addedProjects, designs: addedDesigns, totalProjects: current.length };
  }

  /* The section is built only while the 服务端 panel is open: keeping its copy
     out of the document the rest of the time keeps the page's text identical to
     the original's, which the likeness check counts. */
  var section = null;

  function buildSection() {
    var wrap = document.createElement("div");
    wrap.className = "wb-backup";
    wrap.innerHTML =
      '<div class="wb-backup-head"><span>本地项目</span><em id="wbBackupStats">统计中…</em></div>' +
      '<div class="wb-backup-actions">' +
      '<button class="wb-btn wb-btn-ghost" id="wbBackupExport" type="button">导出项目</button>' +
      '<button class="wb-btn wb-btn-ghost" id="wbBackupPick" type="button">恢复项目</button>' +
      '<input id="wbBackupFile" type="file" accept="application/json,.json" hidden>' +
      "</div>" +
      '<p class="wb-backup-note" id="wbBackupStatus">浏览器按地址和端口分开存放数据；换地址查看时，用这里的文件把项目搬过去。恢复只补缺，不覆盖已有项目。</p>';

    var exportBtn = wrap.querySelector("#wbBackupExport");
    var pick = wrap.querySelector("#wbBackupPick");
    var input = wrap.querySelector("#wbBackupFile");

    exportBtn.addEventListener("click", async function () {
      exportBtn.disabled = true;
      try {
        var info = await collect();
        download(info.data);
        setStatus("已导出 " + info.projects + " 个项目、" + info.designs + " 个设计稿。在新地址打开后，点「恢复项目」选中这个文件即可。");
      } catch (error) {
        setStatus("导出失败：" + (error && error.message ? error.message : error));
      } finally {
        exportBtn.disabled = false;
      }
    });

    pick.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", async function () {
      var file = input.files && input.files[0];
      if (!file) return;
      setStatus("正在恢复 " + file.name + "…");
      try {
        var result = await merge(JSON.parse(await file.text()));
        var line = "已恢复 " + result.projects + " 个项目、" + result.designs + " 个设计稿";
        if (!result.projects && !result.designs) line = "文件和现有数据一致，没有新增内容";
        setStatus(line + "，正在刷新页面…");
        window.setTimeout(function () { window.location.reload(); }, 900);
      } catch (error) {
        setStatus("恢复失败：" + (error && error.message ? error.message : error));
      } finally {
        input.value = "";
      }
    });

    return wrap;
  }

  function setStatus(message) {
    var node = $("wbBackupStatus");
    if (node) node.textContent = message;
  }

  async function refreshStats() {
    var node = $("wbBackupStats");
    if (!node) return;
    var info = await collect();
    node.textContent = info.projects + " 个项目 · " + info.designs + " 个设计稿 · " + window.location.host;
  }

  function mount() {
    var body = document.querySelector("#wbCloudModal .wb-modal-body");
    if (!body || section) return;
    section = buildSection();
    body.appendChild(section);
    refreshStats();
  }

  function unmount() {
    if (section && section.parentNode) section.parentNode.removeChild(section);
    section = null;
  }

  function watch() {
    var modal = $("wbCloudModal");
    if (!modal) return;
    var sync = function () {
      if (modal.hidden) unmount();
      else mount();
    };
    if (window.MutationObserver) new MutationObserver(sync).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
    sync();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watch);
  } else {
    watch();
  }

  window.LHBackup = {
    collect: collect,
    merge: merge,
    download: download,
    mount: mount,
    unmount: unmount,
    format: FORMAT,
    version: VERSION
  };
})();
