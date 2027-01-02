(function () {
  "use strict";

  /* The optional server that turns this prototype into a real product:
     accounts, projects, original design files, comments and share links live
     in SQLite + object storage instead of one browser. When no server answers
     the site keeps working from IndexedDB, exactly as before. */

  var TOKEN_KEY = "yt_cloud_token";
  var ACCOUNT_KEY = "yt_cloud_account";
  var BASE_KEY = "yt_api_base";
  var CACHE_KEY = "yt_cloud_projects";
  var TIMEOUT = 2500;

  var state = {
    online: false,
    checking: false,
    base: "",
    user: null,
    error: "",
    lastCheck: 0,
    health: null,
    joinPending: false,
    teamId: "",
    listeners: []
  };

  function storageGet(key) {
    try { return window.localStorage.getItem(key) || ""; } catch (error) { return ""; }
  }
  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* ignore */ }
  }
  function storageDel(key) {
    try { window.localStorage.removeItem(key); } catch (error) { /* ignore */ }
  }

  function configuredBase() {
    var saved = storageGet(BASE_KEY).trim();
    if (saved) return saved.replace(/\/+$/, "");
    if (window.YT_API_BASE) return String(window.YT_API_BASE).replace(/\/+$/, "");
    if (/^https?:$/.test(window.location.protocol)) return window.location.origin;
    return "";
  }

  function emit() {
    state.base = configuredBase();
    state.listeners.forEach(function (fn) {
      try { fn(status()); } catch (error) { /* a listener must not break sync */ }
    });
    try {
      window.dispatchEvent(new CustomEvent("yt-cloud", { detail: status() }));
    } catch (error) { /* older engines */ }
  }

  function status() {
    return {
      online: state.online,
      checking: state.checking,
      base: state.base,
      user: state.user,
      health: state.health,
      error: state.error,
      joinPending: Boolean(state.joinPending),
      teamId: state.teamId,
      lastCheck: state.lastCheck
    };
  }

  function token() {
    return storageGet(TOKEN_KEY);
  }

  function b64(value) {
    var bytes = new TextEncoder().encode(String(value));
    var binary = "";
    for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function request(path, options) {
    options = options || {};
    var base = state.base || configuredBase();
    if (!base) throw new Error("没有配置服务端地址");
    var headers = Object.assign({}, options.headers || {});
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body !== undefined) {
      if (options.raw) {
        init.body = options.body;
      } else {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(options.body);
      }
    }
    if (options.auth !== false) {
      var saved = token();
      if (saved) headers.authorization = "Bearer " + saved;
    }
    if (options.signal) init.signal = options.signal;
    var response = await fetch(base + path, init);
    var text = await response.text();
    var payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
    if (!response.ok) {
      var message = payload && payload.error && payload.error.message ? payload.error.message : "请求失败（" + response.status + "）";
      var failure = new Error(message);
      failure.status = response.status;
      throw failure;
    }
    return payload;
  }

  async function requestBlob(path, headers) {
    var base = state.base || configuredBase();
    if (!base) throw new Error("没有配置服务端地址");
    var init = { headers: Object.assign({}, headers || {}), cache: "no-store" };
    var saved = token();
    if (saved) init.headers.authorization = "Bearer " + saved;
    var response = await fetch(base + path, init);
    if (!response.ok) {
      var text = await response.text();
      var payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
      var message = payload && payload.error && payload.error.message ? payload.error.message : "请求失败（" + response.status + "）";
      throw new Error(message);
    }
    return response.blob();
  }

  /* Lanhu migration: the project list and layer schema come through this
     server so the Lanhu Cookie never has to appear in a cross-site request. */
  async function lanhuProject(url, cookie) {
    if (!state.online) throw new Error("连接服务端后才能导入蓝湖项目");
    return request("/api/lanhu/project", { method: "POST", body: { url: url, cookie: cookie } });
  }

  async function lanhuTeams(cookie) {
    if (!state.online) throw new Error("连接服务端后才能读取蓝湖团队");
    return request("/api/lanhu/teams", { method: "POST", body: { cookie: cookie } });
  }

  async function lanhuTeamProjects(teamId, cookie) {
    if (!state.online) throw new Error("连接服务端后才能读取蓝湖项目");
    return request("/api/lanhu/team-projects", { method: "POST", body: { teamId: teamId, cookie: cookie } });
  }

  async function lanhuTeamTree(teamId, cookie, folderId) {
    if (!state.online) throw new Error("连接服务端后才能读取蓝湖团队目录");
    return request("/api/lanhu/team-tree", { method: "POST", body: { teamId: teamId, cookie: cookie, folderId: folderId || "all" } });
  }

  async function lanhuDesign(url, cookie, designId) {
    if (!state.online) throw new Error("连接服务端后才能导入蓝湖项目");
    return request("/api/lanhu/design", { method: "POST", body: { url: url, cookie: cookie, designId: designId } });
  }

  async function lanhuImage(url, cookie, process) {
    if (!state.online) throw new Error("连接服务端后才能导入蓝湖项目");
    var path = "/api/lanhu/image?url=" + encodeURIComponent(url);
    if (process) path += "&process=" + encodeURIComponent(process);
    return requestBlob(path, { "x-lanhu-cookie": cookie });
  }

  /* Figma's image CDN is slow from China. The server fetches the picture once,
     writes it to disk and answers 202 while it is working; the browser polls
     this endpoint and receives the bytes locally afterwards. */
  async function metrics() {
    if (!state.online) throw new Error("连接服务端后才能查看运行监控");
    return request("/api/metrics");
  }

  async function figmaCache() {
    if (!state.online) return null;
    return request("/api/figma/cache");
  }

  async function clearFigmaCache() {
    if (!state.online) throw new Error("连接服务端后才能清理缓存");
    return request("/api/figma/cache", { method: "DELETE" });
  }

  async function figmaImage(key, node, scale, format, figmaToken) {
    var base = state.base || configuredBase();
    var path = "/api/figma/image?key=" + encodeURIComponent(key) +
      "&node=" + encodeURIComponent(node) +
      "&scale=" + encodeURIComponent(scale) +
      "&format=" + encodeURIComponent(format);
    var headers = { "x-figma-token": figmaToken };
    var saved = token();
    if (saved) headers.authorization = "Bearer " + saved;
    var response = await fetch(base + path, { headers: headers, cache: "no-store" });
    if (response.status === 202) {
      var payload = null;
      try { payload = await response.json(); } catch (error) { payload = null; }
      return {
        pending: true,
        phase: payload && payload.phase,
        downloaded: payload && payload.downloaded,
        total: payload && payload.total
      };
    }
    if (!response.ok) {
      var text = await response.text();
      var payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
      var message = payload && payload.error && payload.error.message ? payload.error.message : "Figma 高清图读取失败（" + response.status + "）";
      throw new Error(message);
    }
    return { blob: await response.blob() };
  }

  async function probe(options) {
    options = options || {};
    var base = configuredBase();
    state.base = base;
    if (!base) {
      state.online = false;
      state.health = null;
      state.error = "未配置服务端";
      emit();
      return false;
    }
    if (state.checking && !options.force) return state.online;
    state.checking = true;
    emit();
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = window.setTimeout(function () { if (controller) controller.abort(); }, options.timeout || TIMEOUT);
    try {
      var response = await fetch(base + "/api/health", {
        method: "GET",
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      window.clearTimeout(timer);
      if (!response.ok) throw new Error("服务端返回 " + response.status);
      var payload = await response.json();
      state.health = payload;
      state.online = Boolean(payload && payload.ok);
      state.error = state.online ? "" : "服务端响应异常";
    } catch (error) {
      window.clearTimeout(timer);
      state.online = false;
      state.health = null;
      state.error = error && error.name === "AbortError" ? "连接超时" : (error && error.message) || "无法连接";
    } finally {
      state.checking = false;
      state.lastCheck = Date.now();
      emit();
    }
    return state.online;
  }

  async function signIn(account, password) {
    if (!account) return null;
    if (!state.online && !(await probe())) return null;
    var savedToken = token();
    var savedAccount = storageGet(ACCOUNT_KEY);
    if (savedToken && (!savedAccount || savedAccount === account)) {
      storageSet(ACCOUNT_KEY, account);
      try {
        var me = await request("/api/me");
        state.user = me.user;
        emit();
        return me.user;
      } catch (error) {
        if (error.status !== 401) {
          state.error = error.message;
          emit();
          return null;
        }
        storageDel(TOKEN_KEY);
      }
    }
    if (!password) {
      state.error = "这台服务器要账号和密码登录";
      emit();
      return null;
    }
    try {
      var session = await request("/api/auth/login", { method: "POST", body: { account: account, password: password }, auth: false });
      storageSet(TOKEN_KEY, session.token);
      storageSet(ACCOUNT_KEY, account);
      state.user = session.user;
      state.joinPending = Boolean(session.joinPending);
      state.error = "";
      emit();
      return session.user;
    } catch (error) {
      state.error = error.message;
      emit();
      throw error;
    }
  }

  /* Only the first account on a fresh server may do this; afterwards the server
     answers 403 and the team has to invite you. */
  async function register(account, password, name, joinToken) {
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    var session = await request("/api/auth/register", {
      method: "POST",
      body: { account: account, password: password, name: name || "", joinToken: joinToken || "" },
      auth: false
    });
    storageSet(TOKEN_KEY, session.token);
    storageSet(ACCOUNT_KEY, account);
    state.user = session.user;
    state.joinPending = Boolean(session.joinPending);
    state.error = "";
    emit();
    return session.user;
  }

  async function changePassword(currentPassword, nextPassword) {
    if (!state.online && !(await probe())) throw new Error("连接服务端后才能修改密码");
    return request("/api/auth/password", {
      method: "POST",
      body: { currentPassword: currentPassword, nextPassword: nextPassword }
    });
  }

  async function listSessions() {
    if (!state.online) return [];
    var payload = await request("/api/me/sessions");
    return payload.sessions || [];
  }

  async function revokeSession(id) {
    if (!state.online) throw new Error("连接服务端后才能管理登录设备");
    return request("/api/me/sessions/" + encodeURIComponent(id), { method: "DELETE" });
  }

  async function revokeOtherSessions() {
    if (!state.online) throw new Error("连接服务端后才能管理登录设备");
    return request("/api/me/sessions/revoke-others", { method: "POST" });
  }

  function signOut() {
    if (state.online) request("/api/auth/logout", { method: "POST" }).catch(function () { /* best effort */ });
    storageDel(TOKEN_KEY);
    storageDel(ACCOUNT_KEY);
    state.user = null;
    state.joinPending = false;
    state.teamId = "";
    emit();
  }

  async function pullProjects() {
    if (!state.online && !(await probe())) {
      var cached = storageGet(CACHE_KEY);
      try { return cached ? JSON.parse(cached) : []; } catch (error) { return []; }
    }
    var payload = await request("/api/projects");
    var list = payload.projects || [];
    storageSet(CACHE_KEY, JSON.stringify(list));
    return list;
  }

  function cachedProjects() {
    try {
      var raw = storageGet(CACHE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (error) {
      return [];
    }
  }

  async function saveProject(project) {
    if (!project) return null;
    if (!state.online && !(await probe())) return null;
    var payload = await request("/api/projects", {
      method: "POST",
      body: {
        id: project.id,
        name: project.name,
        type: project.type || "project",
        folder: project.folder || "all",
        cover: project.cover || "phone",
        canvas: project.canvas,
        teamId: project.teamId || state.teamId || ""
      }
    });
    return payload.project;
  }

  async function ensureProject(pid, name, folder, teamId) {
    if (!pid) return null;
    if (!state.online && !(await probe())) return null;
    try {
      return await request("/api/projects/" + encodeURIComponent(pid));
    } catch (error) {
      if (error.status !== 404 && error.status !== 401) throw error;
    }
    return saveProject({ id: pid, name: name || "项目", folder: folder || "all", teamId: teamId || state.teamId || "" });
  }

  async function copyProject(pid, options) {
    if (!state.online) throw new Error("需要连接服务端");
    var payload = await request(
      "/api/projects/" + encodeURIComponent(pid) + "/copy",
      { method: "POST", body: options || {} }
    );
    return payload || null;
  }

  async function deleteProject(pid) {
    if (!state.online) return null;
    return request("/api/projects/" + encodeURIComponent(pid), { method: "DELETE" });
  }

  async function starProject(pid, starred) {
    if (!pid) return null;
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    return request("/api/projects/" + encodeURIComponent(pid) + "/star", {
      method: starred ? "PUT" : "DELETE"
    });
  }

  async function search(query, options) {
    var q = String(query || "").trim();
    if (!q) return { query: "", projects: [], designs: [] };
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    var params = new URLSearchParams();
    params.set("q", q);
    if (state.teamId) params.set("teamId", state.teamId);
    if (options && options.starred) params.set("starred", "1");
    if (options && options.limit) params.set("limit", String(options.limit));
    if (options && options.offset) params.set("offset", String(options.offset));
    if (options && options.projectLimit) params.set("projectLimit", String(options.projectLimit));
    if (options && options.projectOffset) params.set("projectOffset", String(options.projectOffset));
    return request("/api/search?" + params.toString());
  }

  async function uploadFile(pid, file, design) {
    if (!pid || !file) return null;
    if (!state.online && !(await probe())) return null;
    var meta = {
      boards: design && design.artboards ? design.artboards.map(function (board) {
        return { name: board.name, width: board.width, height: board.height };
      }) : [],
      parserVersion: design && design.parserVersion,
      pages: design && design.pages ? design.pages : undefined
    };
    var response = await request("/api/projects/" + encodeURIComponent(pid) + "/files", {
      method: "POST",
      raw: true,
      body: file,
      headers: {
        "x-file-name": b64(file.name || "design"),
        "x-file-ext": (file.name || "").split(".").pop() || "",
        "x-file-kind": (design && design.format) || "file",
        "x-file-boards": String(design && design.artboards ? design.artboards.length : 0),
        "x-file-meta": b64(JSON.stringify(meta))
      }
    });
    return response && response.file;
  }

  async function listFiles(pid) {
    if (!state.online) return [];
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/files");
    return payload.files || [];
  }

  async function downloadFile(file) {
    if (!file || !file.contentPath) throw new Error("云端文件缺少地址");
    var base = state.base || configuredBase();
    var saved = token();
    var response = await fetch(base + file.contentPath, {
      headers: saved ? { authorization: "Bearer " + saved } : {},
      cache: "no-store"
    });
    if (!response.ok) throw new Error("云端文件下载失败（" + response.status + "）");
    var blob = await response.blob();
    return new File([blob], file.name || "design.fig", { type: blob.type || "application/octet-stream" });
  }

  async function uploadStatus(pid) {
    if (!state.online) return { online: false, files: 0 };
    var files = await listFiles(pid);
    return { online: true, files: files.length, list: files };
  }

  /* Parsed designs: the artboards and layer tree, so another machine opens the
     project without uploading or parsing the file again. */
  async function listDesigns(pid) {
    if (!state.online) return [];
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/designs");
    return payload.designs || [];
  }

  async function getDesign(pid, designId) {
    if (!state.online) return null;
    return request(
      "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId)
    );
  }

  async function putDesign(pid, design) {
    if (!state.online || !design || !design.id) return null;
    var payload = await request(
      "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(design.id),
      { method: "PUT", body: design }
    );
    var meta = payload.design || null;
    /* Keep the local copy's server timestamp so the next project open does not
       mistake this upload for a stale local version. */
    if (meta && meta.updatedAt) design.updatedAt = meta.updatedAt;
    return meta;
  }

  async function putDesigns(pid, designs, onProgress) {
    if (!state.online || !designs || !designs.length) return { saved: 0, failed: 0, error: "" };
    var saved = 0;
    var failed = 0;
    var firstError = "";
    for (var i = 0; i < designs.length; i += 1) {
      try {
        await putDesign(pid, designs[i]);
        saved += 1;
      } catch (error) {
        failed += 1;
        if (!firstError) firstError = (error && error.message) || "保存失败";
      }
      if (onProgress) {
        try { onProgress(i + 1, designs.length); } catch (error) { /* ignore */ }
      }
    }
    return { saved: saved, failed: failed, error: firstError };
  }

  async function deleteDesign(pid, designId) {
    if (!state.online || !designId) return false;
    var payload = await request(
      "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId),
      { method: "DELETE" }
    );
    return Boolean(payload && payload.removed);
  }

  /* Delivery package for the signed-in UI: the same ZIP the token API builds. */
  async function designPackage(pid, designId, options) {
    if (!state.online) throw new Error("连接服务端后才能导出交付包");
    var query = [];
    if (options && options.files) query.push("files=1");
    if (options && options.assets) query.push("assets=1");
    var path = "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/package" +
      (query.length ? "?" + query.join("&") : "");
    return requestBlob(path);
  }

  /* Version history of one design: the copies kept when it was replaced. */
  async function listVersions(pid, designId) {
    if (!state.online || !designId) return [];
    var payload = await request(
      "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/versions"
    );
    return payload.versions || [];
  }

  async function getVersion(pid, designId, versionNo) {
    if (!state.online) return null;
    return request("/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) +
      "/versions/" + encodeURIComponent(versionNo));
  }

  async function restoreVersion(pid, designId, versionNo) {
    if (!state.online || !designId) return null;
    var payload = await request(
      "/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) +
        "/versions/" + encodeURIComponent(versionNo) + "/restore",
      { method: "POST" }
    );
    return payload || null;
  }

  /* Live channel: teammates' comments and new versions arrive without polling.
     EventSource can't send headers; same-origin uses the HttpOnly cookie so the
     token never appears in a URL. A separately hosted API still needs ?token=. */
  var live = null;

  var eventsOpenedOnce = false;

  function openEvents(onEvent) {
    if (!state.online || typeof window.EventSource !== "function") return null;
    closeEvents();
    var base = state.base || configuredBase();
    var saved = token();
    var sameOrigin = !base || base === window.location.origin;
    var url = base + "/api/events" + (!sameOrigin && saved ? "?token=" + encodeURIComponent(saved) : "");
    try {
      live = new window.EventSource(url);
    } catch (error) {
      live = null;
      return null;
    }
    live.addEventListener("open", function () {
      /* The browser reconnects an EventSource by itself, but events sent while
         the socket was down are gone. Tell pages to resync from the API. */
      var reconnected = eventsOpenedOnce;
      eventsOpenedOnce = true;
      try {
        window.dispatchEvent(new CustomEvent("yt-events-open", { detail: { reconnected: reconnected } }));
      } catch (error) { /* older engines */ }
    });
    live.addEventListener("notification", function (message) {
      try {
        onEvent(JSON.parse(message.data));
      } catch (error) {
        /* a malformed event shouldn't close the channel */
      }
    });
    return live;
  }

  function closeEvents() {
    if (live) {
      try {
        live.close();
      } catch (error) {
        /* already closed */
      }
    }
    live = null;
  }

  function eventsState() {
    return { connected: Boolean(live && live.readyState === 1), readyState: live ? live.readyState : -1 };
  }

  async function listNotifications() {
    if (!state.online) return { notifications: [], unread: 0 };
    return request("/api/notifications");
  }

  async function markNotificationsRead(ids) {
    if (!state.online) return null;
    return request("/api/notifications/read", { method: "POST", body: { ids: ids || [] } });
  }

  async function addComment(pid, comment) {
    if (!state.online) return null;
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/comments", {
      method: "POST",
      body: comment
    });
    return payload.comment;
  }

  async function listTokens(pid) {
    if (!state.online) return [];
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/tokens");
    return payload.tokens || [];
  }

  async function createToken(pid, options) {
    if (!state.online) throw new Error("连接服务端后才能创建 API Token");
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/tokens", {
      method: "POST",
      body: options || {}
    });
    return payload;
  }

  async function revokeToken(pid, tokenId) {
    if (!state.online) throw new Error("连接服务端后才能撤销 API Token");
    return request("/api/projects/" + encodeURIComponent(pid) + "/tokens/" + encodeURIComponent(tokenId), {
      method: "DELETE"
    });
  }

  /* Tokens of the whole account: for agents and CLIs that work across projects. */
  async function listAccountTokens() {
    if (!state.online) return [];
    var payload = await request("/api/me/tokens");
    return payload.tokens || [];
  }

  async function createAccountToken(options) {
    if (!state.online) throw new Error("连接服务端后才能创建 API Token");
    return request("/api/me/tokens", { method: "POST", body: options || {} });
  }

  async function revokeAccountToken(tokenId) {
    if (!state.online) throw new Error("连接服务端后才能撤销 API Token");
    return request("/api/me/tokens/" + encodeURIComponent(tokenId), { method: "DELETE" });
  }

  async function getWebhook(pid) {
    if (!state.online) return null;
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/webhook");
    return payload.webhook || null;
  }

  async function saveWebhook(pid, options) {
    if (!state.online) throw new Error("连接服务端后才能保存 Webhook");
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/webhook", {
      method: "PUT",
      body: options || {}
    });
    return payload.webhook;
  }

  async function deleteWebhook(pid) {
    if (!state.online) throw new Error("连接服务端后才能删除 Webhook");
    return request("/api/projects/" + encodeURIComponent(pid) + "/webhook", { method: "DELETE" });
  }

  async function testWebhook(pid) {
    if (!state.online) throw new Error("连接服务端后才能测试 Webhook");
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/webhook/test", { method: "POST" });
    return payload.result;
  }

  async function teamResources() {
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    return request("/api/resources" + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""));
  }

  /* Project folders (team-scoped). */
  async function listFolders(teamId) {
    if (!state.online) return { team: null, folders: [] };
    var selected = teamId || state.teamId;
    return request("/api/folders" + (selected ? "?teamId=" + encodeURIComponent(selected) : ""));
  }

  async function createFolder(name, teamId, parentId) {
    if (!state.online && !(await probe())) throw new Error("连接服务端后才能新建文件夹");
    var selected = teamId || state.teamId;
    return request("/api/folders" + (selected ? "?teamId=" + encodeURIComponent(selected) : ""), { method: "POST", body: { name: name, parentId: parentId || "" } });
  }

  async function moveFolder(id, parentId) {
    if (!state.online) throw new Error("连接服务端后才能移动文件夹");
    return request("/api/folders/" + encodeURIComponent(id), { method: "PATCH", body: { parentId: parentId || "" } });
  }

  async function renameFolder(id, name) {
    if (!state.online) throw new Error("连接服务端后才能修改文件夹");
    return request("/api/folders/" + encodeURIComponent(id), { method: "PATCH", body: { name: name } });
  }

  async function deleteFolder(id) {
    if (!state.online) throw new Error("连接服务端后才能删除文件夹");
    return request("/api/folders/" + encodeURIComponent(id), { method: "DELETE" });
  }

  /* Shareable team invite links. */
  async function createJoinLink(teamId, options) {
    if (!state.online) throw new Error("连接服务端后才能创建邀请链接");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/join-links", {
      method: "POST",
      body: options || {}
    });
  }

  async function listJoinLinks(teamId) {
    if (!state.online) return { links: [] };
    return request("/api/teams/" + encodeURIComponent(teamId) + "/join-links");
  }

  async function revokeJoinLink(teamId, linkId) {
    if (!state.online) throw new Error("连接服务端后才能撤销邀请链接");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/join-links/" + encodeURIComponent(linkId), {
      method: "DELETE"
    });
  }

  async function joinPreview(token) {
    return request("/api/join/" + encodeURIComponent(token), { auth: false });
  }

  async function joinTeamByToken(token) {
    if (!state.online && !(await probe())) throw new Error("连接服务端后才能加入团队");
    return request("/api/join/" + encodeURIComponent(token), { method: "POST" });
  }

  async function componentCandidates() {
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    return request("/api/components" + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""));
  }

  async function componentUsage(options) {
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    options = options || {};
    var query = new URLSearchParams();
    if (state.teamId) query.set("teamId", state.teamId);
    if (options.projectId) query.set("projectId", String(options.projectId));
    if (options.designId) query.set("designId", String(options.designId));
    var text = query.toString();
    return request("/api/components/usage" + (text ? "?" + text : ""));
  }

  async function componentFeedback(key, ignored) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/feedback", { method: "POST", body: { key, ignored: ignored !== false, teamId: state.teamId } });
  }

  async function componentGroup(keys, name) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/groups", { method: "POST", body: { keys: keys || [], name: name || "", teamId: state.teamId } });
  }

  async function componentConfirm(key, confirmed) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/confirm", { method: "POST", body: { key, confirmed: confirmed !== false, teamId: state.teamId } });
  }

  async function componentDeleteGroup(key) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/groups/" + encodeURIComponent(key) + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""), { method: "DELETE" });
  }

  async function componentApplySuggested(confidence) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/groups/suggested", { method: "POST", body: { confidence: confidence || "high", teamId: state.teamId } });
  }

  async function componentCodeMaps() {
    if (!state.online && !(await probe())) throw new Error("服务端未连接");
    return request("/api/components/code-maps" + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""));
  }

  async function componentCodeMapSave(hash, map, codeConnect) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/code-maps/" + encodeURIComponent(hash), {
      method: "PUT",
      body: { map, codeConnect: codeConnect || undefined, teamId: state.teamId }
    });
  }

  async function componentCodeMapDelete(hash) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/code-maps/" + encodeURIComponent(hash) + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""), { method: "DELETE" });
  }

  async function componentCodeMapsExport() {
    if (!state.online) throw new Error("服务端未连接");
    return requestBlob("/api/components/code-maps/export" + (state.teamId ? "?teamId=" + encodeURIComponent(state.teamId) : ""));
  }

  async function componentCodeMapImport(files) {
    if (!state.online) throw new Error("服务端未连接");
    return request("/api/components/code-maps/import", { method: "POST", body: { files: files || [] } });
  }

  async function getWebhookDeliveries(pid, limit, filters) {
    if (!state.online) return [];
    var query = ["limit=" + encodeURIComponent(String(limit || 20))];
    if (filters && filters.event) query.push("event=" + encodeURIComponent(filters.event));
    if (filters && filters.ok !== undefined && filters.ok !== "") query.push("ok=" + encodeURIComponent(String(filters.ok)));
    var payload = await request("/api/projects/" + encodeURIComponent(pid) +
      "/webhook/deliveries?" + query.join("&"));
    return payload.deliveries || [];
  }

  async function clearWebhookDeliveries(pid) {
    if (!state.online) throw new Error("连接服务端后才能清空投递记录");
    return request("/api/projects/" + encodeURIComponent(pid) + "/webhook/deliveries", { method: "DELETE" });
  }

  async function resendWebhookDelivery(pid, deliveryId) {
    if (!state.online) throw new Error("连接服务端后才能重发 Webhook");
    var payload = await request("/api/projects/" + encodeURIComponent(pid) +
      "/webhook/deliveries/" + encodeURIComponent(deliveryId) + "/resend", { method: "POST" });
    return payload.result;
  }

  async function projectAudit(pid, options) {
    if (!state.online) return { events: [], actors: [] };
    var query = new URLSearchParams();
    if (options && options.actor) query.set("actor", options.actor);
    if (options && options.kind) query.set("kind", options.kind);
    if (options && options.from) query.set("from", options.from);
    if (options && options.to) query.set("to", options.to);
    if (options && options.limit) query.set("limit", String(options.limit));
    if (options && options.offset) query.set("offset", String(options.offset));
    var suffix = query.toString() ? "?" + query.toString() : "";
    return request("/api/projects/" + encodeURIComponent(pid) + "/audit" + suffix);
  }

  async function teamAudit(teamId, options) {
    if (!state.online) return { events: [], actors: [], projects: [] };
    var query = new URLSearchParams();
    if (options && options.actor) query.set("actor", options.actor);
    if (options && options.kind) query.set("kind", options.kind);
    if (options && options.project) query.set("project", options.project);
    if (options && options.from) query.set("from", options.from);
    if (options && options.to) query.set("to", options.to);
    if (options && options.limit) query.set("limit", String(options.limit));
    if (options && options.offset) query.set("offset", String(options.offset));
    var suffix = query.toString() ? "?" + query.toString() : "";
    return request("/api/teams/" + encodeURIComponent(teamId) + "/audit" + suffix);
  }

  async function recordProjectVisit(pid) {
    if (!state.online && !(await probe())) return null;
    return request("/api/projects/" + encodeURIComponent(pid) + "/visit", { method: "POST", body: {} }).catch(function () {
      return null;
    });
  }

  async function listComments(pid) {
    if (!state.online) return [];
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/comments");
    return payload.comments || [];
  }

  async function updateComment(pid, commentId, patch) {
    if (!state.online) return null;
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/comments/" + encodeURIComponent(commentId), {
      method: "PATCH",
      body: patch || {}
    });
    return payload.comment;
  }

  /* Creates the link or changes its options: expiry in days (0 = none), a
     password ("" removes it) and whether visitors may download files. */
  async function shareProject(pid, options) {
    if (!state.online) throw new Error("分享链接需要连接服务端");
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/share", {
      method: "POST",
      body: options || {}
    });
    var base = state.base || configuredBase();
    return Object.assign({}, payload, { url: base + (payload.webPath || payload.path) });
  }

  async function getProject(pid) {
    if (!state.online) return null;
    var payload = await request("/api/projects/" + encodeURIComponent(pid));
    return payload.project;
  }

  async function updateProject(pid, patch) {
    if (!state.online) throw new Error("修改项目需要连接服务端");
    var payload = await request("/api/projects/" + encodeURIComponent(pid), { method: "PATCH", body: patch || {} });
    return payload.project;
  }

  async function projectMembers(pid) {
    if (!state.online) return { members: [], me: { role: null, canManage: false } };
    return request("/api/projects/" + encodeURIComponent(pid) + "/members");
  }

  async function addProjectMember(pid, input) {
    if (!state.online) throw new Error("添加项目成员需要连接服务端");
    return request("/api/projects/" + encodeURIComponent(pid) + "/members", { method: "POST", body: input });
  }

  async function setProjectMemberRole(pid, userId, role) {
    if (!state.online) throw new Error("修改项目角色需要连接服务端");
    return request("/api/projects/" + encodeURIComponent(pid) + "/members/" + encodeURIComponent(userId), {
      method: "PATCH",
      body: { role }
    });
  }

  async function removeProjectMember(pid, userId) {
    if (!state.online) throw new Error("移除项目成员需要连接服务端");
    return request("/api/projects/" + encodeURIComponent(pid) + "/members/" + encodeURIComponent(userId), { method: "DELETE" });
  }

  async function batchAddProjectMembers(pid, userIds, role) {
    if (!state.online) throw new Error("批量添加项目成员需要连接服务端");
    return request("/api/projects/" + encodeURIComponent(pid) + "/members/batch", {
      method: "POST",
      body: { userIds: userIds || [], role: role || "viewer" }
    });
  }

  async function batchRemoveProjectMembers(pid, userIds) {
    if (!state.online) throw new Error("批量移出项目成员需要连接服务端");
    return request("/api/projects/" + encodeURIComponent(pid) + "/members/remove", {
      method: "POST",
      body: { userIds: userIds || [] }
    });
  }

  async function teamAccess(teamId) {
    if (!state.online) return { members: [], projects: [] };
    return request("/api/teams/" + encodeURIComponent(teamId) + "/access");
  }

  async function shareSettings(pid) {
    if (!state.online) return null;
    var payload = await request("/api/projects/" + encodeURIComponent(pid) + "/share");
    return payload.share || null;
  }

  /* Deleted projects: listed with how long they have left, restored back to the
     workbench, or removed for good together with their stored files. */
  async function listTrash() {
    if (!state.online) return null;
    return request("/api/trash");
  }

  async function restoreProject(pid) {
    if (!state.online) throw new Error("恢复需要连接服务端");
    return request("/api/trash/" + encodeURIComponent(pid) + "/restore", { method: "POST" });
  }

  async function purgeProject(pid) {
    if (!state.online) throw new Error("彻底删除需要连接服务端");
    return request("/api/trash/" + encodeURIComponent(pid), { method: "DELETE" });
  }

  /* Team administration: members, invitations, groups, join requests and the
     team's own settings. */
  async function me() {
    if (!state.online) return null;
    return request("/api/me");
  }

  async function team(teamId) {
    if (!state.online) return null;
    var payload = await request("/api/teams/" + encodeURIComponent(teamId));
    return payload.team;
  }

  async function createTeam(name) {
    if (!state.online) throw new Error("创建团队需要连接服务端");
    return request("/api/teams", { method: "POST", body: { name: name } });
  }

  async function updateTeam(teamId, patch) {
    if (!state.online) throw new Error("修改团队设置需要连接服务端");
    var payload = await request("/api/teams/" + encodeURIComponent(teamId), { method: "PATCH", body: patch || {} });
    return payload.team;
  }

  async function teamMembers(teamId) {
    if (!state.online) return [];
    var payload = await request("/api/teams/" + encodeURIComponent(teamId) + "/members");
    return payload.members || [];
  }

  async function inviteMember(teamId, account, role) {
    if (!state.online) throw new Error("邀请成员需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/members", {
      method: "POST",
      body: { account, role }
    });
  }

  async function teamInvites(teamId) {
    if (!state.online) return [];
    var payload = await request("/api/teams/" + encodeURIComponent(teamId) + "/invites");
    return payload.invites || [];
  }

  async function revokeInvite(teamId, inviteId) {
    if (!state.online) throw new Error("撤销邀请需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/invites/" + encodeURIComponent(inviteId), { method: "DELETE" });
  }

  async function setMemberRole(teamId, userId, role) {
    if (!state.online) throw new Error("修改角色需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/members/" + encodeURIComponent(userId), {
      method: "PATCH",
      body: { role }
    });
  }

  async function removeMember(teamId, userId) {
    if (!state.online) throw new Error("移除成员需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/members/" + encodeURIComponent(userId), { method: "DELETE" });
  }

  async function listGroups(teamId) {
    if (!state.online) return [];
    var payload = await request("/api/teams/" + encodeURIComponent(teamId) + "/groups");
    return payload.groups || [];
  }

  async function createGroup(teamId, name) {
    if (!state.online) throw new Error("新建用户组需要连接服务端");
    var payload = await request("/api/teams/" + encodeURIComponent(teamId) + "/groups", { method: "POST", body: { name } });
    return payload.group;
  }

  async function renameGroup(teamId, groupId, name) {
    if (!state.online) throw new Error("重命名用户组需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/groups/" + encodeURIComponent(groupId), {
      method: "PATCH",
      body: { name }
    });
  }

  async function deleteGroup(teamId, groupId) {
    if (!state.online) throw new Error("删除用户组需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/groups/" + encodeURIComponent(groupId), { method: "DELETE" });
  }

  async function setMemberGroups(teamId, userId, groupIds) {
    if (!state.online) throw new Error("调整用户组需要连接服务端");
    return request("/api/teams/" + encodeURIComponent(teamId) + "/members/" + encodeURIComponent(userId) + "/groups", {
      method: "PUT",
      body: { groupIds: groupIds || [] }
    });
  }

  async function joinRequests(teamId, status) {
    if (!state.online) return [];
    var payload = await request(
      "/api/teams/" + encodeURIComponent(teamId) + "/requests?status=" + encodeURIComponent(status || "pending")
    );
    return payload.requests || [];
  }

  async function decideJoinRequest(teamId, requestId, approve) {
    if (!state.online) throw new Error("处理加入申请需要连接服务端");
    return request(
      "/api/teams/" + encodeURIComponent(teamId) + "/requests/" + encodeURIComponent(requestId) + (approve ? "/approve" : "/reject"),
      { method: "POST" }
    );
  }

  function setTeam(teamId) {
    state.teamId = String(teamId || "");
  }

  function setBase(value) {
    var cleaned = String(value || "").trim().replace(/\/+$/, "");
    if (cleaned) storageSet(BASE_KEY, cleaned);
    else storageDel(BASE_KEY);
    state.base = cleaned;
    state.online = false;
    state.health = null;
    state.user = null;
    storageDel(TOKEN_KEY);
    emit();
  }

  function onChange(fn) {
    if (typeof fn === "function") state.listeners.push(fn);
  }

  async function listTokenAliases(projectId) {
    if (!state.online) throw new Error("连接服务端并登录后才能编辑 Token 别名");
    return request("/api/projects/" + encodeURIComponent(projectId) + "/design-tokens/aliases");
  }

  async function setTokenAliases(projectId, aliases) {
    if (!state.online) throw new Error("连接服务端并登录后才能保存 Token 别名");
    return request("/api/projects/" + encodeURIComponent(projectId) + "/design-tokens/aliases", {
      method: "PUT",
      body: { aliases: aliases || {} }
    });
  }

  async function exportProjectTokens(projectId, format, prefix) {
    if (!state.online) throw new Error("连接服务端并登录后才能导出 Token");
    var query = new URLSearchParams();
    query.set("format", format || "css");
    query.set("download", "1");
    if (prefix) query.set("prefix", String(prefix));
    return requestBlob("/api/projects/" + encodeURIComponent(projectId) + "/design-tokens/export?" + query.toString());
  }

  /* Implementation verification in the project page: the legacy page routes use the
     signed-in session and the same service as the v1 API. Images are fetched as blobs
     so the Authorization header works even when the session lives in localStorage. */
  async function verifyDesign(pid, designId, body) {
    if (!state.online) throw new Error("连接服务端并登录后才能实现验证");
    return request("/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/verifications", {
      method: "POST",
      body: body || {}
    });
  }

  async function listVerifications(pid, designId, options) {
    if (!state.online) throw new Error("连接服务端并登录后才能查看验证记录");
    options = options || {};
    var query = new URLSearchParams();
    ["boardIndex", "limit", "offset"].forEach(function (key) {
      if (options[key] !== undefined && options[key] !== null && options[key] !== "") query.set(key, String(options[key]));
    });
    var text = query.toString();
    return request("/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/verifications" + (text ? "?" + text : ""));
  }

  async function getVerification(pid, verificationId) {
    if (!state.online) throw new Error("连接服务端并登录后才能查看验证记录");
    return request("/api/projects/" + encodeURIComponent(pid) + "/verifications/" + encodeURIComponent(verificationId));
  }

  async function verificationImage(pid, verificationId, kind) {
    if (!state.online) throw new Error("连接服务端并登录后才能读取验证图片");
    return requestBlob("/api/projects/" + encodeURIComponent(pid) + "/verifications/" + encodeURIComponent(verificationId) + "/images/" + encodeURIComponent(kind || "diff"));
  }

  /* Deterministic design QA from the project page: same service and query options as the v1 API. */
  async function designQa(pid, designId, options) {
    if (!state.online) throw new Error("连接服务端并登录后才能运行设计 QA");
    options = options || {};
    var query = new URLSearchParams();
    ["boardIndex", "category", "severity", "minTouchSize", "format"].forEach(function (key) {
      if (options[key] !== undefined && options[key] !== null && options[key] !== "") query.set(key, String(options[key]));
    });
    var text = query.toString();
    return request("/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/qa" + (text ? "?" + text : ""));
  }

  async function exportDesignQa(pid, designId, format, options) {
    if (!state.online) throw new Error("连接服务端并登录后才能导出设计 QA");
    options = options || {};
    var query = new URLSearchParams();
    ["boardIndex", "category", "severity", "minTouchSize"].forEach(function (key) {
      if (options[key] !== undefined && options[key] !== null && options[key] !== "") query.set(key, String(options[key]));
    });
    query.set("format", format || "markdown");
    query.set("download", "1");
    return requestBlob("/api/projects/" + encodeURIComponent(pid) + "/designs/" + encodeURIComponent(designId) + "/qa?" + query.toString());
  }

  window.YTCloud = {
    status: status,
    probe: probe,
    signIn: signIn,
    register: register,
    changePassword: changePassword,
    listSessions: listSessions,
    revokeSession: revokeSession,
    revokeOtherSessions: revokeOtherSessions,
    signOut: signOut,
    pullProjects: pullProjects,
    cachedProjects: cachedProjects,
    saveProject: saveProject,
    ensureProject: ensureProject,
    copyProject: copyProject,
    lanhuProject: lanhuProject,
    lanhuTeams: lanhuTeams,
    lanhuTeamProjects: lanhuTeamProjects,
    lanhuTeamTree: lanhuTeamTree,
    lanhuDesign: lanhuDesign,
    lanhuImage: lanhuImage,
    figmaImage: figmaImage,
    figmaCache: figmaCache,
    metrics: metrics,
    clearFigmaCache: clearFigmaCache,
    deleteProject: deleteProject,
    starProject: starProject,
    search: search,
    getProject: getProject,
    updateProject: updateProject,
    projectMembers: projectMembers,
    addProjectMember: addProjectMember,
    setProjectMemberRole: setProjectMemberRole,
    removeProjectMember: removeProjectMember,
    batchAddProjectMembers: batchAddProjectMembers,
    batchRemoveProjectMembers: batchRemoveProjectMembers,
    teamAccess: teamAccess,
    uploadFile: uploadFile,
    listFiles: listFiles,
    downloadFile: downloadFile,
    uploadStatus: uploadStatus,
    listDesigns: listDesigns,
    getDesign: getDesign,
    putDesign: putDesign,
    putDesigns: putDesigns,
    deleteDesign: deleteDesign,
    designPackage: designPackage,
    listVersions: listVersions,
    getVersion: getVersion,
    restoreVersion: restoreVersion,
    verifyDesign: verifyDesign,
    listVerifications: listVerifications,
    getVerification: getVerification,
    verificationImage: verificationImage,
    designQa: designQa,
    exportDesignQa: exportDesignQa,
    exportProjectTokens: exportProjectTokens,
    listTokenAliases: listTokenAliases,
    setTokenAliases: setTokenAliases,
    openEvents: openEvents,
    closeEvents: closeEvents,
    eventsState: eventsState,
    listNotifications: listNotifications,
    markNotificationsRead: markNotificationsRead,
    addComment: addComment,
    listComments: listComments,
    updateComment: updateComment,
    projectAudit: projectAudit,
    teamAudit: teamAudit,
    recordProjectVisit: recordProjectVisit,
    listTokens: listTokens,
    createToken: createToken,
    revokeToken: revokeToken,
    listAccountTokens: listAccountTokens,
    createAccountToken: createAccountToken,
    revokeAccountToken: revokeAccountToken,
    getWebhook: getWebhook,
    saveWebhook: saveWebhook,
    deleteWebhook: deleteWebhook,
    testWebhook: testWebhook,
    teamResources: teamResources,
    listFolders: listFolders,
    createFolder: createFolder,
    moveFolder: moveFolder,
    renameFolder: renameFolder,
    deleteFolder: deleteFolder,
    createJoinLink: createJoinLink,
    listJoinLinks: listJoinLinks,
    revokeJoinLink: revokeJoinLink,
    joinPreview: joinPreview,
    joinTeamByToken: joinTeamByToken,
    componentCandidates: componentCandidates,
    componentUsage: componentUsage,
    componentFeedback: componentFeedback,
    componentGroup: componentGroup,
    componentConfirm: componentConfirm,
    componentApplySuggested: componentApplySuggested,
    componentCodeMaps: componentCodeMaps,
    componentCodeMapSave: componentCodeMapSave,
    componentCodeMapDelete: componentCodeMapDelete,
    componentCodeMapImport: componentCodeMapImport,
    componentCodeMapsExport: componentCodeMapsExport,
    componentDeleteGroup: componentDeleteGroup,
    getWebhookDeliveries: getWebhookDeliveries,
    clearWebhookDeliveries: clearWebhookDeliveries,
    resendWebhookDelivery: resendWebhookDelivery,
    shareProject: shareProject,
    shareSettings: shareSettings,
    listTrash: listTrash,
    restoreProject: restoreProject,
    purgeProject: purgeProject,
    me: me,
    team: team,
    createTeam: createTeam,
    updateTeam: updateTeam,
    teamMembers: teamMembers,
    inviteMember: inviteMember,
    teamInvites: teamInvites,
    revokeInvite: revokeInvite,
    setMemberRole: setMemberRole,
    removeMember: removeMember,
    listGroups: listGroups,
    createGroup: createGroup,
    renameGroup: renameGroup,
    deleteGroup: deleteGroup,
    setMemberGroups: setMemberGroups,
    joinRequests: joinRequests,
    decideJoinRequest: decideJoinRequest,
    setTeam: setTeam,
    setBase: setBase,
    onChange: onChange,
    base: configuredBase
  };
})();
