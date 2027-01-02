(function () {
  "use strict";

  /* ------------------------------------------------------------------ *
   * Small helpers                                                       *
   * ------------------------------------------------------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function isPhone(value) {
    return /^1[3-9]\d{9}$/.test(value);
  }

  function isEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
  }

  function isAccount(value) {
    return isPhone(value) || isEmail(value);
  }

  var state = {
    agreed: false,
    account: "",
    scene: "login",
    codeTimer: null,
    codeLeft: 60,
    signedIn: false,
    teamId: "",
    teams: [],
    cloudReady: true,
    sessionExpired: false,
    invite: { name: "", team: "" },
    joinToken: "",
    joinPreviewFor: "",
    joinPreviewText: ""
  };

  /* Keep the signed-in account on this computer so closing the tab or the
     browser does not send the person back to the login form. */
  var ACCOUNT_KEY = "yt_account";
  var TEAM_KEY = "yt_team_id";

  function readSavedAccount() {
    var account = "";
    try {
      account = window.localStorage.getItem(ACCOUNT_KEY) || "";
    } catch (error) {
      account = "";
    }
    if (!account) {
      try {
        account = window.sessionStorage.getItem(ACCOUNT_KEY) || "";
        if (account) window.localStorage.setItem(ACCOUNT_KEY, account);
      } catch (error) {
        account = "";
      }
    }
    return account;
  }

  function saveAccount(account) {
    if (!account) return;
    try {
      window.localStorage.setItem(ACCOUNT_KEY, account);
      window.sessionStorage.setItem(ACCOUNT_KEY, account);
    } catch (error) {
      /* storage can be unavailable in private modes */
    }
  }

  function clearSavedAccount() {
    try {
      window.localStorage.removeItem(ACCOUNT_KEY);
      window.sessionStorage.removeItem(ACCOUNT_KEY);
    } catch (error) {
      /* ignore */
    }
  }

  window.YT_SESSION = {
    account: readSavedAccount,
    save: saveAccount,
    clear: clearSavedAccount
  };

  /* ------------------------------------------------------------------ *
   * Views and routing                                                   *
   * ------------------------------------------------------------------ */

  var views = document.querySelectorAll("[data-view]");
  var root = $("root");

  function showView(name) {
    for (var i = 0; i < views.length; i += 1) {
      var view = views[i];
      if (view.getAttribute("data-view") === name) {
        view.removeAttribute("hidden");
      } else {
        view.setAttribute("hidden", "");
      }
    }
  }

  function parseRoute() {
    var raw = window.location.hash.replace(/^#/, "");
    if (!raw) {
      raw = "/main/home";
    }
    var split = raw.split("?");
    var params = {};
    if (split[1]) {
      split[1].split("&").forEach(function (pair) {
        var bits = pair.split("=");
        if (bits[0]) {
          params[decodeURIComponent(bits[0])] = decodeURIComponent(bits[1] || "");
        }
      });
    }
    return { path: split[0] || "/main/home", params: params };
  }

  function go(hash) {
    if (window.location.hash === hash) {
      render();
      return;
    }
    window.location.hash = hash;
  }

  function render() {
    hideResourcePages();
    hideTrashPage();
    closeWorkbenchOverlays();
    var route = parseRoute();
    var path = route.path;
    var params = route.params;

    var joinToken = joinFromUrl(params);
    if (joinToken) state.joinToken = joinToken;
    applyJoinInvite();

    if (path !== "/item" && path !== "/item/trash") wbHideGlobalSearch();
    if (path !== "/item/project/settings") hideProjectSettings();
    if (path.indexOf("/share/") !== 0) hideSharePage();

    /* Opening the site without a route goes straight back to the workbench
       when this computer has a saved sign-in, like the original site does. */
    if (!window.location.hash.replace(/^#/, "")) {
      var saved = readSavedAccount();
      if (saved) {
        if (!state.account) state.account = saved;
        try {
          window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/item");
          route = { path: "/item", params: {} };
          path = route.path;
          params = route.params;
        } catch (error) {
          window.location.hash = "/item";
          return;
        }
      }
    }

    if (path === "/item/project/stage") {
      showWorkbench();
      if (window.PJ) {
        window.PJ.show(params.pid || "demo-project", {
          inspect: params.inspect === "1",
          share: params.share === "1",
          designId: params.design || "",
          artboardIndex: params.artboard == null ? null : Number(params.artboard),
          gi: params.gi == null ? null : Number(params.gi),
          bi: params.bi == null ? null : Number(params.bi),
          commentId: params.comment || ""
        });
      }
      return;
    }

    /* Standalone prototype editor (Lanhu protoDetach/edit). Same project
       page underneath; the editor is a full-screen layer on top of it. */
    if (path === "/item/project/proto") {
      showWorkbench();
      if (window.PJ) {
        window.PJ.showPrototype(params.pid || "demo-project", {
          designId: params.design || "",
          artboardIndex: params.artboard == null ? null : Number(params.artboard)
        });
      }
      return;
    }

    if (path === "/item/project/settings") {
      showProjectSettings(params.pid || "demo-project", params.tab || "");
      return;
    }

    if (path === "/resources") {
      showResourcePage();
      return;
    }

    if (path === "/components") {
      showComponentPage();
      return;
    }

    if (path === "/admin" || path.indexOf("/admin/") === 0) {
      showAdmin(path.split("/")[2] || "members", params.tid || state.teamId);
      return;
    }

    if (path.indexOf("/share/") === 0) {
      var shareParts = path.slice("/share/".length).split("/");
      showSharePage(shareParts[0] || "", shareParts[1] || "");
      return;
    }

    if (path === "/item/trash") {
      showTrashPage();
      return;
    }

    if (path === "/item") {
      if (window.PJ) {
        window.PJ.hide();
      }
      showWorkbench();
      showHome();
      return;
    }

    if (window.PJ) {
      window.PJ.hide();
    }
    hideWorkbench();

    if (path === "/main/wx") {
      showView("wechat");
      return;
    }
    if (path === "/main/dd") {
      showView("dingtalk");
      return;
    }
    if (path === "/main/sso") {
      if (params.token) {
        completeSsoLogin(params);
        return;
      }
      if (params.error) {
        var ssoHint = $("ssoHint");
        if (ssoHint) {
          ssoHint.textContent = "SSO 登录失败：" + (params.message || params.error);
          ssoHint.hidden = false;
        }
      }
      showView("sso");
      if (!ssoState.checked) loadSsoStatus();
      return;
    }
    if (path === "/main/done") {
      $("doneAccount").textContent = state.account;
      showView("done");
      return;
    }
    if (path === "/main/set-password") {
      showView("setpassword");
      return;
    }

    /* /main/home */
    var account = params.account || state.account;
    if (params.scene === "password" && account) {
      state.account = account;
      $("passAccount").textContent = account;
      $("password").value = "";
      if (state.sessionExpired) {
        showPasswordError("登录已过期，请重新输入密码");
        state.sessionExpired = false;
      } else {
        clearPasswordError();
      }
      showView("password");
      return;
    }
    /* The code screen is only reachable through an explicit scene. A bare
       /main/home (for example the back arrow on the password step) must return
       to the account form instead of an unwired SMS screen. */
    if (account && params.scene && params.scene !== "login") {
      state.account = account;
      state.scene = params.scene;
      startCodeView(account, state.scene);
      return;
    }
    stopCodeTimer();
    if (account) {
      state.account = account;
      accountInput.value = account;
    }
    clearAccountError();
    var invite = inviteFromUrl(params);
    if (invite.name || invite.team) {
      state.invite = invite;
    } else if (state.invite && (state.invite.name || state.invite.team)) {
      invite = state.invite;
    }
    applyInvite(invite);
    showView("login");
  }

  /* An invite link carries who invited you and which team; the same form then
     shows them above it instead of the usual welcome title. */
  function inviteFromUrl(params) {
    var name = (params && params.invite) || "";
    var team = (params && params.team) || "";
    if (!name && !team) {
      try {
        var query = new URLSearchParams(window.location.search);
        name = query.get("invite") || "";
        team = query.get("team") || "";
      } catch (error) {
        /* older browsers: keep the plain title */
      }
    }
    return { name: name, team: team };
  }

  function joinFromUrl(params) {
    var token = (params && params.join) || "";
    if (!token) {
      try {
        token = new URLSearchParams(window.location.search).get("join") || "";
      } catch (error) {
        token = "";
      }
    }
    return token;
  }

  function showJoinBanner(text, error) {
    ["joinBanner", "joinBannerPass"].forEach(function (id) {
      var banner = $(id);
      if (!banner) return;
      banner.hidden = !text;
      banner.textContent = text || "";
      banner.classList.toggle("is-error", Boolean(error));
    });
  }

  function applyJoinInvite() {
    var token = state.joinToken;
    if (!token) {
      showJoinBanner("");
      return;
    }
    if (state.joinPreviewFor === token && state.joinPreviewText) {
      showJoinBanner(state.joinPreviewText);
      return;
    }
    showJoinBanner("正在验证团队邀请…");
    if (!window.YTCloud || !window.YTCloud.joinPreview) {
      showJoinBanner("连接服务端后可以加入团队", true);
      return;
    }
    if (/^https?:$/.test(window.location.protocol)) {
      window.YTCloud.setBase(window.location.origin);
    }
    Promise.resolve(window.YTCloud.joinPreview(token)).then(function (payload) {
      state.joinPreviewFor = token;
      state.joinPreviewText = "「" + payload.team.name + "」邀请你加入" +
        (payload.requiresApproval ? "，管理员审批后生效" : "");
      showJoinBanner(state.joinPreviewText);
    }).catch(function (error) {
      state.joinPreviewFor = token;
      state.joinPreviewText = "";
      var message = error && error.status === 404 ? "邀请链接已失效" : ((error && error.message) || "无法验证邀请链接");
      showJoinBanner(message, true);
    });
  }

  function joinTeamIfPending() {
    if (!state.joinToken || !window.YTCloud || !window.YTCloud.joinTeamByToken) return Promise.resolve(null);
    var token = state.joinToken;
    return window.YTCloud.joinTeamByToken(token).then(function (result) {
      state.joinToken = "";
      state.joinPreviewFor = "";
      state.joinPreviewText = "";
      showJoinBanner("");
      if (typeof showWbToast === "function") {
        showWbToast(result && result.pending ? "已提交加入申请，等待管理员通过" : "已加入团队");
      }
      return result;
    }).catch(function (error) {
      var message = (error && error.message) || "加入团队失败";
      showJoinBanner(message, true);
      return null;
    });
  }

  function applyInvite(invite) {
    var head = $("inviteHead");
    var title = document.querySelector(".loginView .loginTitle");
    if (!head || !title) return;
    if (!invite || (!invite.name && !invite.team)) {
      head.hidden = true;
      title.hidden = false;
      return;
    }
    var who = String(invite.name || "").trim();
    var team = String(invite.team || "").trim();
    head.hidden = false;
    title.hidden = true;
    $("inviteAvatar").textContent = (who || "邀").slice(0, 1);
    $("inviteName").textContent = who || "对方";
    $("inviteTeamName").textContent = team || "这个团队";
  }

  window.addEventListener("hashchange", render);

  /* ------------------------------------------------------------------ *
   * Workbench                                                           *
   * ------------------------------------------------------------------ */

  function enterWorkbench() {
    state.signedIn = true;
    state.sessionExpired = false;
    state.invite = { name: "", team: "" };
    if (state.account) {
      saveAccount(state.account);
    }
    if (window.location.hash === "#/item") {
      render();
    } else {
      go("/item");
    }
  }

  function showWorkbench() {
    hideAdmin();
    hideProjectSettings();
    var savedAccount = readSavedAccount();
    if (!state.account && savedAccount) {
      state.account = savedAccount;
    }

    document.body.classList.add("is-workbench");
    $("workbench").removeAttribute("hidden");
    if (!window.location.hash) {
      document.title = "主页 - 蓝兔";
    }
    if (typeof refreshWorkbenchIdentity === "function") {
      refreshWorkbenchIdentity();
    }
    if (typeof initCloud === "function") {
      initCloud();
    }
    renderWbTree();
    if (window.YTCloud && window.YTCloud.status().online) {
      window.setTimeout(wbLoadFolders, 200);
    }
  }

  /* The workbench shell holds two pages: the project list and the recycle bin.
     Only one of them is visible at a time. */
  function setWorkbenchPage(page) {
    var home = $("wbHome");
    var trash = $("wbTrash");
    if (home) home.hidden = page !== "home";
    if (trash) trash.hidden = page !== "trash";
    Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-nav-item"), function (button) {
      var target = button.getAttribute("data-page") || "";
      button.classList.toggle("is-active", target === page);
    });
    document.title = (page === "trash" ? "回收站" : "主页") + " - 蓝兔";
  }

  function showHome() {
    setWorkbenchPage("home");
  }

  function showTrash() {
    setWorkbenchPage("trash");
    loadTrash();
  }

  function hideTrashPage() {
    var trash = $("wbTrash");
    if (trash) {
      trash.hidden = true;
      trash.classList.remove("is-page");
    }
    document.body.classList.remove("is-trash-page");
  }

  function showTrashPage() {
    var trash = $("wbTrash");
    if (!trash) return;
    ensureSidebarPageLayers();
    if (trash.parentNode !== document.body) document.body.appendChild(trash);
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    hideResourcePages();
    hideTrashPage();
    document.body.classList.add("is-trash-page");
    trash.hidden = false;
    trash.classList.add("is-page");
    document.title = "回收站 - 蓝兔";
    loadTrash();
  }

  function hideResourcePages() {
    var resource = $("wbResourceModal");
    var components = $("wbComponentModal");
    if (resource) {
      resource.hidden = true;
      resource.classList.remove("is-page");
    }
    if (components) {
      components.hidden = true;
      components.classList.remove("is-page");
    }
    document.body.classList.remove("is-resource-page", "is-component-page");
  }

  function wbLoadSidebarPage(loader) {
    if (!window.YTCloud || !window.YTCloud.probe) {
      loader();
      return;
    }
    if (state.teamId && window.YTCloud.status().online) {
      loader();
      return;
    }
    window.YTCloud.probe().then(function (online) {
      if (!online) {
        loader();
        return null;
      }
      return wbLoadTeams().then(loader);
    }).catch(loader);
  }

  function ensureSidebarPageLayers() {
    ["wbResourceModal", "wbComponentModal", "wbComponentDetail", "wbToast", "wbCloudModal"].forEach(function (id) {
      var element = $(id);
      if (element && element.parentNode !== document.body) document.body.appendChild(element);
    });
  }

  function showResourcePage() {
    ensureSidebarPageLayers();
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    hideResourcePages();
    document.body.classList.add("is-resource-page");
    $("wbResourceModal").hidden = false;
    $("wbResourceModal").classList.add("is-page");
    document.title = "团队资源 - 蓝兔";
    wbLoadSidebarPage(wbLoadTeamResources);
  }

  function showComponentPage() {
    ensureSidebarPageLayers();
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    hideResourcePages();
    document.body.classList.add("is-component-page");
    $("wbComponentModal").hidden = false;
    $("wbComponentModal").classList.add("is-page");
    document.title = "组件库 - 蓝兔";
    wbLoadSidebarPage(wbLoadComponents);
  }

  function hideWorkbench() {
    hideAdmin();
    hideProjectSettings();
    hideSharePage();
    document.body.classList.remove("is-workbench");
    var workbench = $("workbench");
    if (workbench) {
      workbench.setAttribute("hidden", "");
    }
    document.title = "开始使用 - 蓝兔";
  }

  /* ------------------------------------------------------------------ *
   * Sign in / register                                                  *
   * ------------------------------------------------------------------ */

  var accountInput = $("account");
  var accountError = $("accountError");
  var passwordInput = $("password");
  var passwordError = $("passwordError");

  function showAccountError(message) {
    accountInput.classList.add("inputViewError");
    accountError.textContent = message;
    accountError.removeAttribute("hidden");
  }

  function clearAccountError() {
    accountInput.classList.remove("inputViewError");
    accountError.setAttribute("hidden", "");
  }

  function showPasswordError(message) {
    passwordInput.classList.add("inputViewError");
    passwordError.textContent = message;
    passwordError.removeAttribute("hidden");
  }

  function clearPasswordError() {
    passwordInput.classList.remove("inputViewError");
    passwordError.setAttribute("hidden", "");
  }

  function submitAccount() {
    var value = accountInput.value.trim();
    if (!value) {
      showAccountError("你需要输入一个手机号或邮件地址");
      return;
    }
    if (!isAccount(value)) {
      showAccountError("这看起来不是一个有效的手机号或邮件地址");
      return;
    }
    state.account = value;
    /* One account/password loop for the first admin and invited members.
       SMS and third-party login are intentionally not wired. */
    go("/main/home?scene=password&account=" + encodeURIComponent(value));
  }

  accountInput.addEventListener("input", clearAccountError);
  accountInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      submitAccount();
    }
  });
  $("submitAccount").addEventListener("click", submitAccount);

  $("submitPassword").addEventListener("click", function () {
    if (!passwordInput.value) {
      showPasswordError("你需要输入密码才可以进行登录");
      return;
    }
    if (!state.account && !readSavedAccount() && accountInput.value.trim()) {
      state.account = accountInput.value.trim();
    }
    var account = state.account || readSavedAccount();
    if (!account) {
      showPasswordError("请返回上一步输入账号");
      return;
    }
    var button = $("submitPassword");
    var original = button.textContent;
    button.disabled = true;
    button.textContent = "登录中…";
    function finish() {
      button.disabled = false;
      button.textContent = original;
    }
    if (!window.YTCloud) {
      enterWorkbench();
      finish();
      return;
    }
    /* The login page is the server login. Without this step the workbench opens
       in local-only mode, and team resources/components look "logged out". */
    if (/^https?:$/.test(window.location.protocol)) {
      window.YTCloud.setBase(window.location.origin);
    } else if (!window.YTCloud.status().base) {
      window.YTCloud.setBase(window.location.origin);
    }
    window.YTCloud.probe({ force: true }).then(function (online) {
      if (!online) {
        if (typeof showWbToast === "function") showWbToast("服务端未连接，已进入本地模式");
        enterWorkbench();
        return null;
      }
      return window.YTCloud.signIn(account, passwordInput.value).then(function () {
        return joinTeamIfPending();
      }).then(function (joinResult) {
        if (!joinResult && window.YTCloud.status().joinPending && typeof showWbToast === "function") {
          showWbToast("加入申请审核中，等待管理员通过");
        }
        return joinResult;
      }).then(function () {
        return pullCloudProjects().catch(function () { return []; });
      }).then(function () {
        enterWorkbench();
      });
    }).catch(function (failure) {
      showPasswordError((failure && failure.message) || "登录失败，请检查账号和密码");
    }).then(finish, finish);
  });

  function registerFromLogin() {
    var account = state.account || readSavedAccount();
    var password = passwordInput.value;
    if (!account) {
      showPasswordError("请返回上一步输入账号");
      return;
    }
    if (!password) {
      showPasswordError("请先输入密码，再创建管理员账号");
      return;
    }
    var link = $("loginRegister");
    var original = link ? link.textContent : "";
    if (link) link.textContent = "创建中…";
    function finish() {
      if (link) link.textContent = original;
    }
    if (!window.YTCloud) {
      showPasswordError("服务端未连接");
      finish();
      return;
    }
    if (/^https?:$/.test(window.location.protocol)) {
      window.YTCloud.setBase(window.location.origin);
    }
    window.YTCloud.probe({ force: true }).then(function (online) {
      if (!online) throw new Error("服务端未连接");
      return window.YTCloud.register(account, password, account, state.joinToken);
    }).then(function () {
      return joinTeamIfPending();
    }).then(function () {
      return pullCloudProjects().catch(function () { return []; });
    }).then(function () {
      enterWorkbench();
    }).catch(function (failure) {
      var message = (failure && failure.message) || "创建失败";
      if (failure && failure.code === "registration_closed") {
        message = "服务器已有管理员，请联系管理员邀请你加入";
      }
      showPasswordError(message);
    }).then(finish, finish);
  }

  if ($("loginRegister")) {
    $("loginRegister").addEventListener("click", registerFromLogin);
  }

  passwordInput.addEventListener("input", clearPasswordError);
  passwordInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      $("submitPassword").click();
    }
  });

  $("passBack").addEventListener("click", function () {
    accountInput.value = state.account;
    go("/main/home");
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-back]"), function (el) {
    el.addEventListener("click", function () {
      accountInput.value = state.account;
      go("/main/home");
    });
  });

  $("eyeToggle").addEventListener("click", function () {
    var showing = passwordInput.getAttribute("type") === "text";
    passwordInput.setAttribute("type", showing ? "password" : "text");
    $("eyeIcon").setAttribute("src", showing ? "assets/eye-off.svg" : "assets/eye.svg");
    $("eyeToggle").setAttribute("aria-label", showing ? "显示密码" : "隐藏密码");
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-action]"), function (el) {
    el.addEventListener("click", function () {
      var action = el.getAttribute("data-action");
      if (action === "tocode") {
        go("/main/home?account=" + encodeURIComponent(state.account) + "&scene=codelogin");
      } else if (action === "reset") {
        go("/main/home?account=" + encodeURIComponent(state.account) + "&scene=reset");
      }
    });
  });

  /* ------------------------------------------------------------------ *
   * Agreement checkbox and dialogs                                      *
   * ------------------------------------------------------------------ */

  var agreeBox = $("agreeBox");
  var checkImg = $("checkImg");

  function setAgreed(value) {
    state.agreed = value;
    agreeBox.setAttribute("aria-checked", value ? "true" : "false");
    checkImg.setAttribute("src", value ? "assets/checked.svg" : "assets/uncheck.svg");
  }

  agreeBox.addEventListener("click", function () {
    setAgreed(!state.agreed);
  });

  $("agreeLabel").addEventListener("click", function () {
    setAgreed(!state.agreed);
  });

  agreeBox.addEventListener("keydown", function (event) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setAgreed(!state.agreed);
    }
  });

  function openDialog(id) {
    $(id).removeAttribute("hidden");
  }

  function closeDialog(id) {
    $(id).setAttribute("hidden", "");
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (el) {
    el.addEventListener("click", function () {
      var which = el.getAttribute("data-close");
      closeDialog(which === "agree" ? "agreeDialog" : "docDialog");
    });
  });

  $("agreeOk").addEventListener("click", function () {
    setAgreed(true);
    closeDialog("agreeDialog");
    submitAccount();
  });

  var DOCS = {
    service: {
      title: "服务协议",
      body: [
        "这是示例文本，用于说明服务协议弹窗的样子。",
        "使用本页面代表你同意以演示为目的访问这个页面；页面不会收集、上传或保存你填写的手机号、邮箱与密码。",
        "所有登录流程都在浏览器内完成，不连接任何服务器。"
      ]
    },
    privacy: {
      title: "隐私协议",
      body: [
        "这是示例文本，用于说明隐私协议弹窗的样子。",
        "你输入的内容只保存在当前页面内存中，刷新后即消失，不会被发送到任何地方。"
      ]
    }
  };

  Array.prototype.forEach.call(document.querySelectorAll("[data-doc]"), function (el) {
    el.addEventListener("click", function () {
      var doc = DOCS[el.getAttribute("data-doc")];
      $("docTitle").textContent = doc.title;
      $("docContent").innerHTML = doc.body
        .map(function (line) {
          return "<p>" + line + "</p>";
        })
        .join("");
      openDialog("docDialog");
    });
  });

  /* ------------------------------------------------------------------ *
   * Third party buttons                                                 *
   * ------------------------------------------------------------------ */

  Array.prototype.forEach.call(document.querySelectorAll("[data-third]"), function (el) {
    el.addEventListener("click", function () {
      var which = el.getAttribute("data-third");
      if (which === "wechat") {
        go("/main/wx");
      } else if (which === "dingtalk") {
        go("/main/dd");
      } else if (which === "sso") {
        startSsoLogin();
      } else {
        go("/main/sso");
      }
    });
  });

  var ssoState = { enabled: false, providerName: "SSO", checked: false };

  function ssoBase() {
    if (/^https?:$/.test(window.location.protocol)) return window.location.origin;
    if (window.YTCloud && window.YTCloud.base) return String(window.YTCloud.base() || "").replace(/\/+$/, "");
    return "";
  }

  async function loadSsoStatus() {
    var base = ssoBase();
    if (!base) return;
    try {
      var response = await fetch(base + "/api/auth/sso/status", { cache: "no-store" });
      var data = response.ok ? await response.json() : null;
      ssoState.enabled = Boolean(data && data.enabled);
      ssoState.providerName = (data && data.providerName) || "SSO";
    } catch (error) {
      ssoState.enabled = false;
    }
    ssoState.checked = true;
    if (ssoState.enabled) {
      if ($("ssoLoginDivider")) $("ssoLoginDivider").hidden = false;
      if ($("ssoLoginRow")) $("ssoLoginRow").hidden = false;
      if ($("ssoProviderHint")) $("ssoProviderHint").textContent = "使用 " + ssoState.providerName + " 账号登录蓝兔";
      if ($("ssoGo")) {
        $("ssoGo").classList.remove("is-disabled");
        $("ssoGo").setAttribute("aria-disabled", "false");
        $("ssoGo").textContent = "使用 " + ssoState.providerName + " 登录";
      }
    } else {
      if ($("ssoProviderHint")) $("ssoProviderHint").textContent = "管理员还没有配置 SSO 登录";
      if ($("ssoGo")) {
        $("ssoGo").classList.add("is-disabled");
        $("ssoGo").setAttribute("aria-disabled", "true");
      }
    }
  }

  function startSsoLogin() {
    if (!ssoState.enabled) {
      if ($("ssoHint")) {
        $("ssoHint").textContent = "管理员还没有配置 SSO 登录";
        $("ssoHint").hidden = false;
      }
      return;
    }
    var base = ssoBase();
    if (!base) {
      if ($("ssoHint")) {
        $("ssoHint").textContent = "请先配置服务端地址";
        $("ssoHint").hidden = false;
      }
      return;
    }
    window.location.href = base + "/api/auth/sso/login";
  }

  function completeSsoLogin(params) {
    var token = String(params.token || "");
    var account = String(params.account || "");
    if (!token || !account) {
      go("/main/home");
      return;
    }
    try { window.history.replaceState(null, "", "#/main/sso"); } catch (error) { window.location.hash = "/main/sso"; }
    try {
      if (window.YTCloud && window.YTCloud.setBase) window.YTCloud.setBase(window.location.origin);
      window.localStorage.setItem("yt_cloud_token", token);
      window.localStorage.setItem("yt_cloud_account", account);
      window.localStorage.setItem("yt_account", account);
    } catch (error) { /* storage can be unavailable in private modes */ }
    state.account = account;
    saveAccount(account);
    if (!window.YTCloud) {
      enterWorkbench();
      return;
    }
    window.YTCloud.probe({ force: true }).then(function (online) {
      if (!online) throw new Error("服务端未连接");
      return window.YTCloud.signIn(account);
    }).then(function () {
      return joinTeamIfPending();
    }).then(function () {
      return pullCloudProjects().catch(function () { return []; });
    }).then(function () {
      enterWorkbench();
    }).catch(function (error) {
      if (/^https?:$/.test(window.location.protocol)) window.location.hash = "/main/home";
      if ($("ssoHint")) {
        $("ssoHint").textContent = "SSO 登录失败：" + ((error && error.message) || error);
        $("ssoHint").hidden = false;
      }
    });
  }

  if ($("ssoGo")) {
    $("ssoGo").addEventListener("click", startSsoLogin);
    $("ssoGo").addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        startSsoLogin();
      }
    });
  }

  loadSsoStatus();

  $("signOut").addEventListener("click", function () {
    state.account = "";
    state.invite = { name: "", team: "" };
    state.agreed = false;
    setAgreed(false);
    accountInput.value = "";
    passwordInput.value = "";
    go("/main/home");
  });

  /* ------------------------------------------------------------------ *
   * Verification code view                                              *
   * ------------------------------------------------------------------ */

  var codeInputs = Array.prototype.slice.call(
    document.querySelectorAll("#codeInputs .inputCodeView")
  );
  var codeCount = $("codeCount");
  var codeResend = $("codeResend");
  var verifyBox = $("verifyBox");
  var verifyPending = $("verifyPending");
  var verifyOk = $("verifyOk");
  var verifyFail = $("verifyFail");

  function stopCodeTimer() {
    if (state.codeTimer) {
      window.clearInterval(state.codeTimer);
      state.codeTimer = null;
    }
  }

  function runCodeTimer() {
    stopCodeTimer();
    state.codeLeft = 60;
    codeCount.removeAttribute("hidden");
    codeResend.setAttribute("hidden", "");
    codeCount.textContent = state.codeLeft + " 秒后尝试重新获取验证码";
    state.codeTimer = window.setInterval(function () {
      state.codeLeft -= 1;
      if (state.codeLeft <= 0) {
        stopCodeTimer();
        codeCount.setAttribute("hidden", "");
        codeResend.removeAttribute("hidden");
        return;
      }
      codeCount.textContent = state.codeLeft + " 秒后尝试重新获取验证码";
    }, 1000);
  }

  function resetCodeBoxes() {
    codeInputs.forEach(function (input) {
      input.value = "";
      input.classList.remove("inputDelet", "codeError");
    });
    verifyBox.setAttribute("hidden", "");
    verifyPending.setAttribute("hidden", "");
    verifyOk.setAttribute("hidden", "");
    verifyFail.setAttribute("hidden", "");
  }

  function startCodeView(account, scene) {
    $("codeAccount").textContent = account;
    $("codeTitle").textContent = scene === "register" ? "很高兴认识你" : "输入验证码";
    if (isEmail(account)) {
      $("mailBox").removeAttribute("hidden");
    } else {
      $("mailBox").setAttribute("hidden", "");
    }
    resetCodeBoxes();
    runCodeTimer();
    showView("code");
    window.setTimeout(function () {
      if (codeInputs[0]) {
        codeInputs[0].focus();
      }
    }, 30);
  }

  codeInputs.forEach(function (input, index) {
    input.addEventListener("input", function () {
      var digits = input.value.replace(/\D/g, "");
      input.value = digits.slice(0, 1);
      if (input.value) {
        input.classList.add("inputDelet");
      } else {
        input.classList.remove("inputDelet");
      }
      if (input.value && index < codeInputs.length - 1) {
        codeInputs[index + 1].focus();
      }
      checkCodeComplete();
    });

    input.addEventListener("keydown", function (event) {
      if (event.key === "Backspace" && !input.value && index > 0) {
        codeInputs[index - 1].focus();
      }
      if (event.key === "ArrowLeft" && index > 0) {
        codeInputs[index - 1].focus();
      }
      if (event.key === "ArrowRight" && index < codeInputs.length - 1) {
        codeInputs[index + 1].focus();
      }
    });

    input.addEventListener("paste", function (event) {
      var text = (event.clipboardData || window.clipboardData).getData("text") || "";
      var digits = text.replace(/\D/g, "").slice(0, 6);
      if (!digits) {
        return;
      }
      event.preventDefault();
      codeInputs.forEach(function (box, i) {
        box.value = digits[i] || "";
        box.classList.toggle("inputDelet", Boolean(box.value));
      });
      if (digits.length) {
        codeInputs[Math.min(digits.length, 6) - 1].focus();
      }
      checkCodeComplete();
    });
  });

  function codeValue() {
    return codeInputs
      .map(function (input) {
        return input.value;
      })
      .join("");
  }

  function checkCodeComplete() {
    if (codeValue().length !== 6) {
      return;
    }
    verifyBox.removeAttribute("hidden");
    verifyPending.removeAttribute("hidden");
    verifyOk.setAttribute("hidden", "");
    verifyFail.setAttribute("hidden", "");
    window.setTimeout(function () {
      verifyPending.setAttribute("hidden", "");
      verifyOk.removeAttribute("hidden");
      window.setTimeout(function () {
        if (state.scene === "reset") {
          go("/main/set-password");
        } else {
          enterWorkbench();
        }
      }, 700);
    }, 700);
  }

  codeResend.addEventListener("click", function () {
    runCodeTimer();
  });

  $("codeBack").addEventListener("click", function () {
    stopCodeTimer();
    accountInput.value = state.account;
    go("/main/home");
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-mail]"), function (el) {
    el.addEventListener("click", function () {
      el.blur();
    });
  });

  /* ------------------------------------------------------------------ *
   * Set a new password                                                  *
   * ------------------------------------------------------------------ */

  var newPassword = $("newPassword");
  var repeatPassword = $("repeatPassword");
  var setPasswordError = $("setPasswordError");

  function setPasswordMessage(message) {
    setPasswordError.textContent = message;
    setPasswordError.removeAttribute("hidden");
  }

  $("submitSetPassword").addEventListener("click", function () {
    var value = newPassword.value;
    if (value.length < 8) {
      setPasswordMessage("密码长度太短，至少需 8 个字符");
      return;
    }
    if (value !== repeatPassword.value) {
      setPasswordMessage("两次输入的密码需要一致");
      return;
    }
    setPasswordError.setAttribute("hidden", "");
    enterWorkbench();
  });

  /* ------------------------------------------------------------------ *
   * Workbench data and rendering                                        *
   * ------------------------------------------------------------------ */

  var WB_TYPE_LABEL = {
    project: "设计项目",
    doc: "超级文档",
    board: "思维蓝兔",
    folder: "文件夹"
  };

  var WB_FOLDER_LABEL = {
    all: "团队空间",
    demo: "演示项目",
    app: "移动端 App",
    web: "官网改版",
    brand: "品牌资产"
  };

  var WB_CREATE_TITLE = {
    project: "新建设计项目",
    doc: "新建超级文档",
    board: "新建思维蓝兔",
    folder: "新建文件夹"
  };

  var WB_CREATE_COVER = {
    project: "phone",
    doc: "doc",
    board: "flow",
    folder: "folder"
  };

  var wbProjects = [
    {
      id: "demo-project",
      name: "演示项目",
      type: "project",
      folder: "demo",
      cover: "phone",
      creator: "我",
      updated: "11月14日 18:20",
      updatedRank: 96,
      openedRank: 100,
      createdRank: 2,
      demo: true
    },
    {
      id: "app-design",
      name: "蓝兔 App 6.0 设计",
      type: "project",
      folder: "app",
      cover: "phone",
      creator: "林晓",
      updated: "11月13日 10:05",
      updatedRank: 92,
      openedRank: 95,
      createdRank: 20
    },
    {
      id: "website-redesign",
      name: "官网 2.0 改版",
      type: "project",
      folder: "web",
      cover: "web",
      creator: "周屿",
      updated: "11月12日 16:42",
      updatedRank: 88,
      openedRank: 90,
      createdRank: 18
    },
    {
      id: "design-system",
      name: "设计系统组件库",
      type: "project",
      folder: "brand",
      cover: "system",
      creator: "我",
      updated: "11月11日 09:18",
      updatedRank: 84,
      openedRank: 88,
      createdRank: 24
    },
    {
      id: "brand-book",
      name: "品牌视觉规范",
      type: "folder",
      folder: "brand",
      cover: "folder",
      creator: "陈默",
      updated: "11月09日 14:30",
      updatedRank: 78,
      openedRank: 70,
      createdRank: 12
    },
    {
      id: "mobile-prototype",
      name: "移动端交互原型",
      type: "board",
      folder: "app",
      cover: "flow",
      creator: "苏禾",
      updated: "11月08日 20:12",
      updatedRank: 74,
      openedRank: 82,
      createdRank: 16
    },
    {
      id: "product-doc",
      name: "产品需求文档",
      type: "doc",
      folder: "web",
      cover: "doc",
      creator: "我",
      updated: "11月07日 11:26",
      updatedRank: 68,
      openedRank: 76,
      createdRank: 10
    },
    {
      id: "campaign",
      name: "双十一活动专题",
      type: "project",
      folder: "web",
      cover: "brand",
      creator: "林晓",
      updated: "11月05日 18:02",
      updatedRank: 62,
      openedRank: 60,
      createdRank: 8
    }
  ];

  var WB_PROJECT_STORE = "yt_projects";
  var WB_EDIT_STORE = "yt_project_edits";
  var WB_STAR_STORE = "yt_starred_projects";
  var wbLocalEdits = {};

  function wbLoadLocalEdits() {
    try {
      wbLocalEdits = JSON.parse(window.localStorage.getItem(WB_EDIT_STORE) || "{}") || {};
    } catch (error) {
      wbLocalEdits = {};
    }
    if (!wbLocalEdits || typeof wbLocalEdits !== "object") wbLocalEdits = {};
    Object.keys(wbLocalEdits).forEach(function (id) {
      var edit = wbLocalEdits[id] || {};
      var project = wbProjects.filter(function (item) { return item.id === id; })[0];
      if (!project) return;
      if (edit.name) project.name = edit.name;
      if (edit.folder) project.folder = edit.folder;
      if (edit.hidden) project.hidden = true;
    });
  }

  function wbSaveLocalEdits() {
    try {
      window.localStorage.setItem(WB_EDIT_STORE, JSON.stringify(wbLocalEdits));
    } catch (error) {
      /* storage can be unavailable */
    }
  }

  function wbEditProject(id, patch) {
    if (!id) return;
    wbLocalEdits[id] = Object.assign({}, wbLocalEdits[id] || {}, patch);
    wbSaveLocalEdits();
  }

  function wbSaveStoredProjects() {
    try {
      var custom = wbProjects.filter(function (project) { return project.created || project.cloud; });
      window.localStorage.setItem(WB_PROJECT_STORE, JSON.stringify(custom));
    } catch (error) {
      /* storage can be unavailable */
    }
  }

  function wbLoadStoredProjects() {
    var stored = [];
    try {
      stored = JSON.parse(window.localStorage.getItem(WB_PROJECT_STORE) || "[]");
    } catch (error) {
      stored = [];
    }
    if (!Array.isArray(stored)) return;
    stored.forEach(function (project) {
      if (!project || !project.id) return;
      var exists = wbProjects.some(function (item) { return item.id === project.id; });
      if (!exists) {
        project.type = "project";
        project.created = true;
        wbProjects.push(project);
      }
    });
  }

  var wbLocalStars = {};

  function wbLoadLocalStars() {
    try {
      var ids = JSON.parse(window.localStorage.getItem(WB_STAR_STORE) || "[]");
      if (!Array.isArray(ids)) ids = [];
      ids.forEach(function (id) { wbLocalStars[id] = true; });
    } catch (error) {
      wbLocalStars = {};
    }
    wbProjects.forEach(function (project) {
      if (!project.cloud) project.starred = Boolean(wbLocalStars[project.id]);
    });
  }

  function wbRememberStar(id, starred) {
    if (!id) return;
    if (starred) wbLocalStars[id] = true;
    else delete wbLocalStars[id];
    try {
      window.localStorage.setItem(WB_STAR_STORE, JSON.stringify(Object.keys(wbLocalStars)));
    } catch (error) {
      /* storage can be unavailable */
    }
  }

  wbLoadStoredProjects();
  wbLoadLocalEdits();
  wbLoadLocalStars();
  window.WB_PROJECTS = wbProjects;

  var wbState = {
    tab: "all",
    type: "all",
    sort: "default",
    folder: "all",
    openFolders: {},
    view: "grid",
    query: "",
    newType: "project",
    toastTimer: null
  };

  var wbFolders = [];
  var wbFoldersLoaded = false;

  function wbCurrentTeam() {
    return state.teams.filter(function (team) { return team.id === state.teamId; })[0] || null;
  }

  function wbTeamInitial(name) {
    return String(name || "团").trim().charAt(0).toUpperCase() || "团";
  }

  function wbRenderTeamMenu() {
    var list = $("wbTeamList");
    if (!list) return;
    var query = String(($("wbTeamSearch") || {}).value || "").trim().toLowerCase();
    var teams = state.teams.filter(function (team) {
      return !query || String(team.name || "").toLowerCase().indexOf(query) > -1;
    });
    if (!teams.length) {
      list.innerHTML = '<div class="wb-team-empty">没有匹配的团队</div>';
      return;
    }
    list.innerHTML = teams.map(function (team) {
      var active = team.id === state.teamId;
      return '<button class="wb-team-option" type="button" role="menuitem" data-wb-team="' + wbEscape(team.id) + '">' +
        '<span class="wb-team-avatar">' + wbEscape(wbTeamInitial(team.name)) + "</span>" +
        "<span>" + wbEscape(team.name) + "</span>" +
        (active ? '<svg width="18" height="18" aria-hidden="true"><use href="#i-check"/></svg>' : "") +
      "</button>";
    }).join("");
  }

  async function wbLoadTeams() {
    if (!window.YTCloud || !window.YTCloud.me) return [];
    var payload = await window.YTCloud.me();
    state.teams = (payload && payload.teams) || [];
    var saved = "";
    try { saved = window.localStorage.getItem(TEAM_KEY) || ""; } catch (error) { saved = ""; }
    if (!state.teams.some(function (team) { return team.id === saved; })) {
      state.teamId = state.teams.length ? state.teams[0].id : "";
    } else {
      state.teamId = saved;
    }
    if (state.teamId) {
      try { window.localStorage.setItem(TEAM_KEY, state.teamId); } catch (error) { /* ignore */ }
    }
    if (window.YTCloud && window.YTCloud.setTeam) window.YTCloud.setTeam(state.teamId);
    var current = wbCurrentTeam();
    $("wbTeamName").textContent = current ? current.name : "未加入团队";
    wbRenderTeamMenu();
    renderWbTree();
    renderWbCards();
    return state.teams;
  }

  function wbSwitchTeam(teamId) {
    var team = state.teams.filter(function (item) { return item.id === teamId; })[0];
    if (!team) return Promise.resolve();
    state.teamId = team.id;
    try { window.localStorage.setItem(TEAM_KEY, team.id); } catch (error) { /* ignore */ }
    if (window.YTCloud && window.YTCloud.setTeam) window.YTCloud.setTeam(team.id);
    wbState.folder = "all";
    wbUpdateCreateLocation();
    wbFolders = [];
    $("wbTeamName").textContent = team.name;
    closeWbMenus();
    renderWbTree();
    renderWbCards();
    return wbLoadFolders();
  }

  function wbOpenTeamMenu() {
    var menu = $("wbTeamMenu");
    if (!menu) return;
    var opening = menu.hidden;
    closeWbMenus();
    if (!opening) return;
    menu.hidden = false;
    $("wbTeam").setAttribute("aria-expanded", "true");
    $("wbTeamSearch").value = "";
    wbRenderTeamMenu();
    window.setTimeout(function () { $("wbTeamSearch").focus(); }, 30);
    if (!state.teams.length) {
      wbLoadTeams().catch(function (error) {
        showWbToast((error && error.message) || "读取团队失败");
      });
    }
  }

  function wbCreateTeamDialog() {
    closeWbMenus();
    wbDialog({
      title: "创建新团队",
      body: '<label class="ps-field"><span>团队名称</span><input type="text" id="wbTeamCreateInput" maxlength="40" placeholder="输入团队名称"></label>',
      confirm: "创建",
      read: function () {
        var input = $("wbTeamCreateInput");
        var name = input ? input.value.trim() : "";
        if (!name) return { error: "请输入团队名称" };
        return { name: name };
      },
      onConfirm: function (value) {
        return window.YTCloud.createTeam(value.name).then(function (payload) {
          var team = payload && payload.team;
          if (!team) throw new Error("团队创建失败");
          return wbLoadTeams().then(function () { return wbSwitchTeam(team.id); }).then(function () {
            showWbToast("团队已创建");
          });
        });
      }
    });
  }

  function wbFolderName(id) {
    if (!id || id === "all") return "团队空间";
    var hit = wbFolders.filter(function (folder) { return folder.id === id; })[0];
    return hit ? hit.name : (WB_FOLDER_LABEL[id] || "团队空间");
  }

  function wbFolderRow(folder, depth, hasChildren) {
    var open = wbState.openFolders[folder.id] !== false;
    return '<button class="wb-tree-item wb-tree-folder-row' + (wbState.folder === folder.id ? " is-active" : "") +
      '" type="button" data-folder="' + wbEscape(folder.id) + '" title="' + wbEscape(folder.name) + '" aria-expanded="' + (open ? "true" : "false") + '" style="--wb-folder-depth:' + depth + '">' +
      '<span class="wb-tree-caret' + (hasChildren ? "" : " is-empty") + '" data-folder-caret="' + wbEscape(folder.id) + '" role="button" aria-label="' + (open ? "收起" : "展开") + wbEscape(folder.name) + '">' +
        '<svg width="16" height="16"><use href="#i-caret-right-sm"/></svg></span>' +
      '<svg class="wb-tree-folder" width="24" height="24"><use href="#i-folder"/></svg>' +
      '<span class="wb-tree-name">' + wbEscape(folder.name) + "</span>" +
      '<span class="wb-tree-count">' + Number(folder.count || 0) + "</span>" +
      '<span class="wb-folder-more" data-folder-more="' + wbEscape(folder.id) + '" role="button" aria-label="文件夹操作"><svg width="14" height="14"><use href="#i-more"/></svg></span>' +
      '<span class="wb-folder-add" data-folder-add="' + wbEscape(folder.id) + '" role="button" aria-label="在文件夹中新建"><svg width="14" height="14"><use href="#i-add"/></svg></span>' +
      "</button>";
  }

  function wbProjectTreeRow(project, depth) {
    var active = window.location.hash.indexOf("pid=" + encodeURIComponent(project.id)) > -1;
    return '<button class="wb-tree-item wb-tree-project' + (active ? " is-active" : "") + '" type="button" data-tree-project="' + wbEscape(project.id) + '" title="' + wbEscape(project.name) + '" style="--wb-folder-depth:' + Number(depth || 0) + '">' +
      '<svg class="wb-tree-caret" width="16" height="16" aria-hidden="true"></svg>' +
      '<svg class="wb-tree-folder" width="24" height="24" aria-hidden="true"><use href="#i-project"/></svg>' +
      '<span class="wb-tree-name">' + wbEscape(project.name) + "</span>" +
      '<span class="wb-tree-more" data-tree-project-more="' + wbEscape(project.id) + '" role="button" tabindex="0" aria-label="项目操作"><svg width="16" height="16" aria-hidden="true"><use href="#i-more"/></svg></span>' +
    "</button>";
  }

  function renderWbTree() {
    var tree = $("wbTree");
    if (!tree) return;
    var cloud = wbCloudOnline();
    var pending = wbCloudSession() && !state.cloudReady;
    var visibleProjects = wbProjects.filter(function (project) {
      if (project.hidden || project.type !== "project" || pending) return false;
      if (cloud && !project.cloud) return false;
      return !cloud || !state.teamId || project.teamId === state.teamId;
    });
    var projectsByFolder = {};
    visibleProjects.forEach(function (project) {
      var key = project.folder || "all";
      /* Older projects used labels such as "app" before real folder ids.
         If that folder no longer exists, keep the project visible at root. */
      if (key !== "all" && !wbFolders.some(function (folder) { return folder.id === key; })) key = "all";
      (projectsByFolder[key] || (projectsByFolder[key] = [])).push(project);
    });
    var childrenByParent = {};
    wbFolders.forEach(function (folder) {
      var key = folder.parentId || "";
      (childrenByParent[key] || (childrenByParent[key] = [])).push(folder);
    });
    function renderFolder(folder, depth) {
      var children = childrenByParent[folder.id] || [];
      var open = wbState.openFolders[folder.id] !== false;
      return '<div class="wb-tree-branch" data-parent-folder="' + wbEscape(folder.parentId || "") + '" data-folder-id="' + wbEscape(folder.id) + '">' +
        wbFolderRow(folder, depth, children.length > 0 || (projectsByFolder[folder.id] || []).length > 0) +
        '<div class="wb-tree-children"' + (open ? "" : " hidden") + '>' +
          children.map(function (child) { return renderFolder(child, depth + 1); }).join("") +
          (projectsByFolder[folder.id] || []).map(function (project) { return wbProjectTreeRow(project, depth + 1); }).join("") +
        "</div></div>";
    }
    tree.innerHTML = (childrenByParent[""] || []).map(function (folder) { return renderFolder(folder, 0); }).join("") +
      (projectsByFolder.all || []).map(function (project) { return wbProjectTreeRow(project, 0); }).join("");
  }

  async function wbLoadFolders() {
    if (!window.YTCloud || !window.YTCloud.listFolders) return;
    if (!window.YTCloud.status().online) {
      wbFolders = [];
      wbFoldersLoaded = false;
      renderWbTree();
      renderWbCards();
      return;
    }
    if (!state.teamId && window.YTCloud.me) {
      try { await wbLoadTeams(); } catch (error) { /* fall through to server default */ }
    }
    try {
      var payload = await window.YTCloud.listFolders(state.teamId);
      wbFolders = (payload && payload.folders) || [];
      wbFoldersLoaded = true;
      if (state.teamId) {
        try {
          var savedFolder = window.localStorage.getItem("yt_wb_folder_" + state.teamId) || "all";
          if (savedFolder === "all" || wbFolders.some(function (folder) { return folder.id === savedFolder; })) {
            wbState.folder = savedFolder;
            wbUpdateCreateLocation();
          }
        } catch (error) { /* private mode */ }
      }
    } catch (error) {
      wbFolders = [];
      wbFoldersLoaded = false;
    }
    renderWbTree();
    renderWbCards();
  }

  function wbEscape(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[character];
    });
  }

  function wbIcon(type, size) {
    var name = type === "doc" ? "i-doc" : type === "board" ? "i-board" : type === "folder" ? "i-folder" : "i-project";
    var px = size || 24;
    return '<svg width="' + px + '" height="' + px + '" aria-hidden="true"><use href="#' + name + '"/></svg>';
  }

  function wbCoverArt(project) {
    var cover = String((project && project.cover) || "");
    if (/^data:image\/(png|jpeg|webp);base64,/i.test(cover) || /^https?:\/\//i.test(cover)) {
      return '<img class="wb-cover-img" src="' + wbEscape(cover) + '" alt="" loading="lazy" />';
    }
    return wbCover(cover);
  }

  function wbCover(cover) {
    if (cover === "phone") {
      return '<div class="wb-art wb-art-phone">' +
        '<span class="wb-phone-orb"></span><span class="wb-phone-orb"></span>' +
        '<div class="wb-phone"><i></i><i></i><i></i><i></i></div>' +
        '</div>';
    }
    if (cover === "web") {
      return '<div class="wb-art wb-art-web">' +
        '<div class="wb-browser"><div class="wb-browser-hero"></div><div class="wb-browser-cards"><i></i><i></i><i></i></div></div>' +
        '</div>';
    }
    if (cover === "system") {
      return '<div class="wb-art wb-art-system">' +
        '<div class="wb-swatches"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
        '<div class="wb-type-specimen">Aa 蓝兔<i></i><i></i></div>' +
        '</div>';
    }
    if (cover === "brand") {
      return '<div class="wb-art wb-art-brand">' +
        '<div class="wb-brand-mark"></div><span class="wb-brand-type">LANTU</span>' +
        '</div>';
    }
    if (cover === "flow") {
      return '<div class="wb-art wb-art-flow">' +
        '<span class="wb-flow-line l1"></span><span class="wb-flow-line l2"></span>' +
        '<div class="wb-flow-node"></div><div class="wb-flow-node"></div><div class="wb-flow-node"></div>' +
        '</div>';
    }
    if (cover === "doc") {
      return '<div class="wb-art wb-art-doc">' +
        '<div class="wb-doc-edge"></div><div class="wb-doc-page"><i></i><i></i><i></i><i></i><i></i></div>' +
        '</div>';
    }
    return '<div class="wb-art wb-art-folder"><div class="wb-big-folder"></div></div>';
  }

  function wbVisibleProjects() {
    var query = wbState.query.trim().toLowerCase();
    var cloud = wbCloudOnline();
    var pending = wbCloudSession() && !state.cloudReady;
    var list = wbProjects.filter(function (project) {
      if (pending) return false;
      if (project.hidden) {
        return false;
      }
      /* Server mode is authoritative: browser-local demo/projects must not leak
         across accounts or bypass project permissions. */
      if (cloud && !project.cloud) {
        return false;
      }
      if (cloud && state.teamId && project.teamId !== state.teamId) {
        return false;
      }
      if (wbState.type !== "all" && project.type !== wbState.type) {
        return false;
      }
      if (wbState.folder !== "all" && project.folder !== wbState.folder) {
        return false;
      }
      if (query && project.name.toLowerCase().indexOf(query) === -1) {
        return false;
      }
      if (wbState.tab === "joined" && project.creator !== "我") {
        return false;
      }
      if (wbState.tab === "starred" && !project.starred) {
        return false;
      }
      return true;
    });

    if (wbState.tab === "updated" || wbState.sort === "updated") {
      list.sort(function (a, b) { return b.updatedRank - a.updatedRank; });
    } else if (wbState.tab === "opened" || wbState.sort === "open") {
      list.sort(function (a, b) { return b.openedRank - a.openedRank; });
    } else if (wbState.sort === "created") {
      list.sort(function (a, b) { return b.createdRank - a.createdRank; });
    } else if (wbState.sort === "name") {
      list.sort(function (a, b) { return a.name.localeCompare(b.name, "zh-CN"); });
    } else {
      list.sort(function (a, b) {
        if (Boolean(b.demo) !== Boolean(a.demo)) {
          return b.demo ? 1 : -1;
        }
        return b.updatedRank - a.updatedRank;
      });
    }

    return list;
  }

  function wbMoreButton(extraClass) {
    return '<button type="button" class="' + extraClass + '" aria-label="更多操作" data-card-more>' +
      '<svg width="18" height="18"><use href="#i-more"/></svg></button>';
  }

  window.WB_SET_COVER = function (pid, cover) {
    var item = wbProjects.filter(function (project) { return project.id === pid; })[0];
    if (!item) return false;
    item.cover = String(cover || "phone");
    wbSaveStoredProjects();
    renderWbCards();
    return true;
  };

  window.WB_SET_APPROVAL = function (pid, enabled) {
    try {
      localStorage.setItem("yt_project_approval_" + pid, enabled ? "1" : "0");
      return true;
    } catch (error) {
      return false;
    }
  };

  function renderWbCards() {
    var list = wbVisibleProjects();
    var cards = $("wbCards");
    var html = list.map(function (project) {
      var demoBadge = project.demo ? '<span class="wb-badge-demo">演示项目</span>' : "";
      var star = project.type === "project"
        ? '<button class="wb-card-star' + (project.starred ? " is-starred" : "") + '" type="button" data-card-star' +
          ' aria-pressed="' + (project.starred ? "true" : "false") + '" title="' +
          (project.starred ? "取消收藏" : "收藏项目") + '" aria-label="' +
          (project.starred ? "取消收藏" : "收藏项目") + '">' +
          '<svg width="18" height="18" aria-hidden="true"><use href="#i-star-fill"/></svg></button>'
        : "";
      return '<article class="wb-card" tabindex="0" role="button" aria-label="打开' + wbEscape(project.name) + '" data-id="' + wbEscape(project.id) + '">' +
        '<div class="wb-card-cover">' + demoBadge + star + wbCoverArt(project) + '</div>' +
        '<div class="wb-card-meta">' +
          '<span class="wb-card-ico">' + wbIcon(project.type, 24) + '</span>' +
          '<span class="wb-card-name">' + wbEscape(project.name) + '</span>' +
          wbMoreButton("wb-card-more") +
        '</div>' +
        '<div class="wb-list-info"><span class="wb-card-ico">' + wbIcon(project.type, 30) + '</span><span>' + wbEscape(project.name) + '</span></div>' +
        '<div class="wb-list-people">' + wbEscape(project.creator) + '</div>' +
        '<div class="wb-list-time">' + wbEscape(project.updated) + '</div>' +
        wbMoreButton("wb-list-more") +
      '</article>';
    }).join("");

    cards.innerHTML = html;
    cards.className = "wb-cards" + (wbState.view === "list" ? " is-list" : "");
    cards.hidden = list.length === 0;

    var empty = $("wbEmpty");
    empty.hidden = list.length > 0;
    $("wbEmptyName").textContent = wbState.tab === "starred" ? "收藏" : wbFolderName(wbState.folder);
    $("wbEmptyText").textContent = wbState.tab === "starred"
      ? "中还没有项目"
      : wbState.type === "all" ? "中没有内容" : "中没有" + WB_TYPE_LABEL[wbState.type];

    $("wbListHead").hidden = !(wbState.view === "list" && list.length > 0);
    renderWbOnboarding();
  }

  /* --------------------------- first-run onboarding ------------------- */

  var wbSampleBusy = false;

  function wbOnboardStorageKey() {
    var account = state.account || readSavedAccount() || "local";
    return "yt_onboard_dismissed_" + account;
  }

  function wbOnboardDismissed() {
    try {
      return window.localStorage.getItem(wbOnboardStorageKey()) === "1";
    } catch (error) {
      return false;
    }
  }

  function renderWbOnboarding() {
    var box = $("wbOnboard");
    if (!box) return;
    var online = Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online);
    var show = false;
    if (online && wbCloudSession() && state.cloudReady && !wbOnboardDismissed()) {
      var hasProject = wbProjects.some(function (project) {
        return project && project.cloud && !project.hidden &&
          (!state.teamId || !project.teamId || project.teamId === state.teamId);
      });
      show = !hasProject;
    }
    box.hidden = !show;
  }

  function wbDismissOnboarding() {
    try {
      window.localStorage.setItem(wbOnboardStorageKey(), "1");
    } catch (error) { /* storage can be unavailable */ }
    renderWbOnboarding();
    showWbToast("以后可以在「新建项目」里创建项目");
  }

  async function wbCreateSampleProject(button) {
    if (wbSampleBusy) return;
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      showWbToast("连接服务端后才能创建示例项目");
      return;
    }
    if (!window.DI || !window.DI.sampleFile || !window.DI.parseFile) {
      showWbToast("示例设计稿还没有准备好，请刷新页面后重试");
      return;
    }
    wbSampleBusy = true;
    var originalLabel = button ? button.textContent : "";
    if (button) {
      button.disabled = true;
      button.textContent = "正在准备示例项目…";
    }
    var project = null;
    var createdCloud = false;
    var succeeded = false;
    try {
      var file = window.DI.sampleFile();
      var design = await window.DI.parseFile(file, function (step) {
        if (button) button.textContent = (step || "正在解析") + "…";
      });
      var id = "sample-" + Date.now().toString(36);
      var folder = wbState.folder && wbState.folder !== "all" ? wbState.folder : "all";
      project = {
        id: id,
        name: "示例项目：设计评审",
        type: "project",
        folder: folder,
        cover: "phone",
        teamId: state.teamId || "",
        creator: "我",
        updated: "刚刚",
        updatedRank: 999,
        openedRank: 999,
        createdRank: 999,
        demo: false,
        created: true
      };
      var saved = await window.YTCloud.saveProject(project);
      if (!saved) throw new Error("项目创建失败，请重试");
      createdCloud = true;
      project.cloud = true;
      project.teamId = saved.teamId || project.teamId;
      design.projectId = id;
      if (button) button.textContent = "正在保存示例设计稿…";
      await window.YTCloud.putDesign(id, design);
      try {
        if (window.DI.save) await window.DI.save(id, [design]);
        if (window.DI.saveSource) window.DI.saveSource(id, design, file).catch(function () { /* optional source copy */ });
      } catch (error) { /* the server copy is enough */ }
      try {
        await window.YTCloud.addComment(id, {
          body: "示例评论：点击气泡可以查看评论、回复或标记解决。",
          designId: design.id,
          boardIndex: 0,
          x: 50,
          y: 24
        });
      } catch (error) { /* the sample project still works without the comment */ }
      wbProjects.unshift(project);
      window.WB_PROJECTS = wbProjects;
      wbSaveStoredProjects();
      renderWbTree();
      renderWbCards();
      showWbToast("示例项目已创建，正在打开…");
      succeeded = true;
      var target = "/item/project/stage?tid=" + encodeURIComponent(project.teamId || state.teamId || "demo-team") +
        "&pid=" + encodeURIComponent(id);
      window.setTimeout(function () { go(target); }, 300);
    } catch (error) {
      if (createdCloud && project) {
        try {
          await window.YTCloud.deleteProject(project.id);
          await pullCloudProjects();
        } catch (cleanupError) { /* leave the project for a manual retry */ }
      }
      showWbToast((error && error.message) || "创建示例项目失败");
    } finally {
      wbSampleBusy = false;
      if (!succeeded && button) {
        button.disabled = false;
        button.textContent = originalLabel;
      }
    }
  }

  /* --------------------------- project actions ------------------------ */

  var wbCardMenuState = { project: null };

  function wbCloudOnline() {
    return Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online);
  }

  function wbCloudSession() {
    if (!readSavedAccount()) return false;
    try { return Boolean(window.localStorage.getItem("yt_cloud_token")); } catch (error) { return false; }
  }

  function wbProjectById(id) {
    return wbProjects.filter(function (item) { return item.id === id; })[0] || null;
  }

  function wbCardMenuEl() {
    var menu = $("wbCardMenu");
    if (menu) return menu;
    menu = document.createElement("div");
    menu.id = "wbCardMenu";
    menu.className = "wb-card-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    document.body.appendChild(menu);
    menu.addEventListener("click", function (event) {
      var item = event.target.closest("[data-wb-card-action]");
      if (!item) return;
      var project = wbCardMenuState.project;
      var action = item.getAttribute("data-wb-card-action");
      wbHideCardMenu();
      if (project) wbCardAction(action, project);
    });
    return menu;
  }

  function wbHideCardMenu() {
    var menu = $("wbCardMenu");
    if (menu) {
      menu.hidden = true;
      menu.innerHTML = "";
    }
    wbCardMenuState.project = null;
  }

  function wbPlaceMenu(menu, anchor, point) {
    var rect = anchor.getBoundingClientRect();
    var box = menu.getBoundingClientRect();
    var left;
    var top;
    if (point) {
      left = point.x;
      top = point.y;
    } else {
      left = rect.right - box.width;
      top = rect.bottom + 6;
      if (top + box.height > window.innerHeight - 8) top = rect.top - box.height - 6;
    }
    left = Math.max(8, Math.min(window.innerWidth - box.width - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - box.height - 8, top));
    menu.style.left = Math.round(left) + "px";
    menu.style.top = Math.round(top) + "px";
    var first = menu.querySelector("button");
    if (first) window.setTimeout(function () { first.focus(); }, 20);
  }

  function wbShowCardMenu(project, anchor, point) {
    var menu = wbCardMenuEl();
    var items = [
      { action: "open-tab", label: "新标签页打开", icon: "i-open-tab" },
      { action: "star", label: project.starred ? "取消收藏" : "收藏项目", icon: "i-star" },
      { action: "rename", label: "重命名", icon: "pj-pencil" },
      { action: "copy", label: "复制项目", icon: "pj-copy" },
      { action: "settings", label: "项目设置", icon: "pj-settings" },
      { action: "share", label: "分享项目", icon: "pj-share-arrow" },
      { action: "copy-link", label: "复制链接", icon: "pj-link" },
      { action: "move", label: "移动至文件夹", icon: "i-folder-move" },
      { sep: true },
      { action: "delete", label: "删除", icon: "i-trash", danger: true }
    ];
    menu.innerHTML = items.map(function (item) {
      if (item.sep) return '<div class="wb-card-menu-sep" role="separator"></div>';
      return '<button type="button" role="menuitem" data-wb-card-action="' + item.action + '"' +
        (item.danger ? ' class="is-danger"' : "") + '>' +
        '<svg width="18" height="18" aria-hidden="true"><use href="#' + item.icon + '"/></svg>' +
        "<span>" + wbEscape(item.label) + "</span></button>";
    }).join("");
    menu.hidden = false;
    wbCardMenuState.project = project;
    wbHideCreateMenu();
    wbPlaceMenu(menu, anchor, point);
  }

  function wbShowTreeProjectMenu(project, anchor, point) {
    wbShowCardMenu(project, anchor, point);
  }

  var wbCreateMenu = null;

  function wbCreateMenuEl() {
    if (wbCreateMenu) return wbCreateMenu;
    wbCreateMenu = document.createElement("div");
    wbCreateMenu.id = "wbCreateMenu";
    wbCreateMenu.className = "wb-card-menu";
    wbCreateMenu.setAttribute("role", "menu");
    wbCreateMenu.hidden = true;
    wbCreateMenu.innerHTML =
      '<button type="button" role="menuitem" data-wb-create="project">新建设计项目</button>' +
      '<button type="button" role="menuitem" data-wb-create="folder">新建文件夹</button>';
    document.body.appendChild(wbCreateMenu);
    wbCreateMenu.addEventListener("click", function (event) {
      var item = event.target.closest("[data-wb-create]");
      if (!item) return;
      var type = item.getAttribute("data-wb-create");
      wbHideCreateMenu();
      openWbCreate(type);
    });
    return wbCreateMenu;
  }

  function wbHideCreateMenu() {
    if (wbCreateMenu) {
      wbCreateMenu.hidden = true;
      wbCreateMenu.innerHTML = "";
    }
  }

  function wbShowCreateMenu(anchor) {
    var menu = wbCreateMenuEl();
    menu.innerHTML =
      '<button type="button" role="menuitem" data-wb-create="project">新建设计项目</button>' +
      '<button type="button" role="menuitem" data-wb-create="folder">新建文件夹</button>';
    menu.hidden = false;
    wbHideCardMenu();
    wbPlaceMenu(menu, anchor);
  }


  function wbToggleStar(project) {
    if (!project) return;
    var next = !project.starred;
    project.starred = next;
    wbRememberStar(project.id, next);
    renderWbCards();
    showWbToast(next ? "已收藏「" + project.name + "」" : "已取消收藏");
    if (!project.cloud || !wbCloudOnline() || !window.YTCloud.starProject) return;
    window.YTCloud.starProject(project.id, next).catch(function (error) {
      project.starred = !next;
      wbRememberStar(project.id, !next);
      renderWbCards();
      showWbToast((error && error.message) || "收藏失败");
    });
  }

  function wbCardAction(action, project) {
    if (action === "open" || action === "open-tab") {
      wbOpenInNewTab(project);
      return;
    }
    if (action === "star") {
      wbToggleStar(project);
      return;
    }
    if (action === "rename") {
      wbRenameProject(project);
      return;
    }
    if (action === "copy") {
      wbCopyProject(project);
      return;
    }
    if (action === "move") {
      wbMoveProject(project);
      return;
    }
    if (action === "team") {
      wbMoveToTeam(project);
      return;
    }
    if (action === "share") {
      go("/item/project/stage?tid=" + encodeURIComponent(project.teamId || "demo-team") +
        "&pid=" + encodeURIComponent(project.id) + "&share=1");
      return;
    }
    if (action === "copy-link") {
      wbCopyProjectLink(project);
      return;
    }
    if (action === "members" || action === "settings") {
      go("/item/project/settings?pid=" + encodeURIComponent(project.id));
      return;
    }
    if (action === "delete") {
      wbDeleteProject(project);
    }
  }

  function wbProjectUrl(project) {
    return window.location.href.split("#")[0] + "#/item/project/stage?tid=" +
      encodeURIComponent(project.teamId || "demo-team") + "&pid=" + encodeURIComponent(project.id);
  }

  function wbOpenInNewTab(project) {
    if (!project) return;
    var opened = window.open(wbProjectUrl(project), "_blank");
    if (opened) opened.opener = null;
    wbHideCardMenu();
  }

  function wbCopyText(text) {
    if (window.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.left = "-1000px";
      area.style.top = "0";
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (error) {
        ok = false;
      }
      area.remove();
      if (ok) resolve();
      else reject(new Error("copy failed"));
    });
  }

  function wbCopyProjectLink(project) {
    wbCopyText(wbProjectUrl(project)).then(function () {
      showWbToast("链接已复制");
    }).catch(function () {
      showWbToast("复制失败，请手动复制地址");
    });
  }

  function wbMoveToTeam(project) {
    if (!wbCloudOnline()) {
      showWbToast("连接服务端后才能查看团队");
      return;
    }
    window.YTCloud.me().then(function (payload) {
      var teams = (payload && payload.teams) || [];
      var current = teams.filter(function (team) { return project.teamId && team.id === project.teamId; })[0] ||
        teams[0] || null;
      var others = teams.filter(function (team) { return !current || team.id !== current.id; });
      var body = '<p class="wb-team-note">' + (current
        ? "当前团队：<strong>" + wbEscape(current.name) + "</strong>"
        : "还没有加入团队") + "</p>";
      if (others.length) {
        body += '<p class="wb-team-note">你还在 ' + others.length +
          ' 个团队里；跨团队移动会改变谁能看到这个项目，需要在服务端单独开启。</p>';
      } else {
        body += '<p class="wb-team-note">当前部署只使用一个团队，项目不需要移动。</p>';
      }
      wbDialog({
        title: "移动至团队",
        body: body,
        confirm: "知道了",
        onConfirm: function () { return null; }
      });
    }).catch(function () {
      showWbToast("读取团队失败，请稍后再试");
    });
  }

  /* A small dialog built on the project-settings styles so the workbench and
     the settings page look like one product. */
  function wbDialog(options) {
    var layer = document.createElement("div");
    layer.className = "ps-dialog-layer wb-dialog-layer";
    layer.innerHTML = '<div class="ps-dialog" role="dialog" aria-modal="true">' +
      "<h2>" + wbEscape(options.title || "提示") + "</h2>" +
      (options.text ? "<p>" + wbEscape(options.text) + "</p>" : "") +
      (options.body || "") +
      '<div class="ps-dialog-error" hidden></div>' +
      '<div class="ps-dialog-actions">' +
        '<button class="ps-btn" type="button" data-wb-dialog-cancel>取消</button>' +
        '<button class="ps-btn ' + (options.danger ? "ps-btn-danger" : "ps-btn-primary") +
          '" type="button" data-wb-dialog-ok>' + wbEscape(options.confirm || "确定") + "</button>" +
      "</div></div>";
    document.body.appendChild(layer);
    var error = layer.querySelector(".ps-dialog-error");
    var ok = layer.querySelector("[data-wb-dialog-ok]");
    function close() {
      document.removeEventListener("keydown", onKey);
      layer.remove();
    }
    function onKey(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    }
    document.addEventListener("keydown", onKey);
    layer.querySelector("[data-wb-dialog-cancel]").onclick = close;
    layer.onclick = function (event) {
      if (event.target === layer) close();
    };
    ok.onclick = function () {
      var value = null;
      if (options.read) {
        value = options.read();
        if (value && value.error) {
          error.hidden = false;
          error.textContent = value.error;
          return;
        }
      }
      error.hidden = true;
      ok.disabled = true;
      Promise.resolve(options.onConfirm ? options.onConfirm(value) : null).then(close).catch(function (failure) {
        ok.disabled = false;
        error.hidden = false;
        error.textContent = (failure && failure.message) || "操作失败";
      });
    };
    var focus = layer.querySelector("input, select");
    if (focus) {
      window.setTimeout(function () {
        focus.focus();
        if (typeof focus.select === "function" && focus.tagName === "INPUT") focus.select();
      }, 40);
    }
    return layer;
  }

  function wbRenameProject(project) {
    if (!project) return;
    if (project.cloud && !wbCloudOnline()) {
      showWbToast("连接服务端后才能重命名项目");
      return;
    }
    wbDialog({
      title: "重命名项目",
      body: '<label class="ps-field"><span>项目名称</span><input type="text" id="wbRenameInput" maxlength="60" value="' +
        wbEscape(project.name) + '"></label>',
      confirm: "保存",
      read: function () {
        var input = $("wbRenameInput");
        var name = input ? input.value.trim() : "";
        if (!name) return { error: "项目名称不能为空" };
        if (name.length > 60) return { error: "项目名称最多 60 个字" };
        return { name: name };
      },
      onConfirm: function (value) {
        if (project.cloud) {
          return window.YTCloud.updateProject(project.id, { name: value.name }).then(function () {
            project.name = value.name;
            window.WB_PROJECTS = wbProjects;
            renderWbCards();
            showWbToast("项目名称已更新");
          });
        }
        project.name = value.name;
        wbEditProject(project.id, { name: value.name });
        renderWbCards();
        showWbToast("项目名称已更新");
      }
    });
  }

  var wbCopyingProject = false;

  function wbCopyProject(project) {
    if (!project) return;
    if (!project.cloud) {
      showWbToast("只有云端项目可以复制");
      return;
    }
    if (!wbCloudOnline()) {
      showWbToast("连接服务端后才能复制项目");
      return;
    }
    if (wbCopyingProject) return;
    wbCopyingProject = true;
    showWbToast("正在复制项目…");
    window.YTCloud.copyProject(project.id, { includeFiles: true }).then(function (result) {
      if (!result || !result.project) throw new Error("服务端没有返回新项目");
      return pullCloudProjects().then(function () {
        showWbToast("已复制为「" + result.project.name + "」");
      });
    }).catch(function (error) {
      showWbToast("复制失败：" + ((error && error.message) || error));
    }).then(function () {
      wbCopyingProject = false;
    });
  }

  function wbMoveProject(project) {
    if (!project) return;
    if (project.cloud && !wbCloudOnline()) {
      showWbToast("连接服务端后才能移动项目");
      return;
    }
    var options = [{ id: "all", name: "团队空间" }].concat(wbFolders.map(function (folder) {
      return { id: folder.id, name: wbFolderPath(folder.id) };
    }));
    var current = project.folder || "all";
    if (!options.some(function (item) { return item.id === current; })) {
      options.push({ id: current, name: wbFolderName(current) });
    }
    var body = '<label class="ps-field"><span>文件夹</span><select id="wbMoveSelect">' +
      options.map(function (item) {
        return '<option value="' + wbEscape(item.id) + '"' + (current === item.id ? " selected" : "") + ">" +
          wbEscape(item.name) + "</option>";
      }).join("") + "</select></label>";
    wbDialog({
      title: "移动到文件夹",
      body: body,
      confirm: "移动",
      read: function () {
        var select = $("wbMoveSelect");
        return { folder: select ? select.value : project.folder };
      },
      onConfirm: function (value) {
        if (value.folder === project.folder) return null;
        if (project.cloud) {
          return window.YTCloud.updateProject(project.id, { folder: value.folder }).then(function () {
            project.folder = value.folder;
            renderWbCards();
            renderWbTree();
            showWbToast("已移动到「" + wbFolderName(value.folder) + "」");
          });
        }
        project.folder = value.folder;
        wbEditProject(project.id, { folder: value.folder });
        renderWbCards();
        renderWbTree();
        showWbToast("已移动到「" + wbFolderName(value.folder) + "」");
      }
    });
  }

  var wbFolderMenu = null;
  var wbFolderCreateMenu = null;

  function wbFolderCreateMenuEl() {
    if (wbFolderCreateMenu) return wbFolderCreateMenu;
    wbFolderCreateMenu = document.createElement("div");
    wbFolderCreateMenu.id = "wbFolderCreateMenu";
    wbFolderCreateMenu.className = "wb-card-menu";
    wbFolderCreateMenu.setAttribute("role", "menu");
    wbFolderCreateMenu.hidden = true;
    document.body.appendChild(wbFolderCreateMenu);
    wbFolderCreateMenu.addEventListener("click", function (event) {
      var button = event.target.closest("[data-folder-create]");
      if (!button) return;
      var id = button.getAttribute("data-folder-id");
      wbHideFolderCreateMenu();
      setWbFolder(id);
      openWbCreate(button.getAttribute("data-folder-create"));
    });
    return wbFolderCreateMenu;
  }

  function wbHideFolderCreateMenu() {
    if (!wbFolderCreateMenu) return;
    wbFolderCreateMenu.hidden = true;
    wbFolderCreateMenu.innerHTML = "";
  }

  function wbShowFolderCreateMenu(folder, anchor) {
    if (!folder) return;
    var menu = wbFolderCreateMenuEl();
    menu.innerHTML =
      '<button type="button" role="menuitem" data-folder-create="project" data-folder-id="' + wbEscape(folder.id) + '"><svg width="18" height="18"><use href="#i-project"/></svg><span>新建设计项目</span></button>' +
      '<button type="button" role="menuitem" data-folder-create="folder" data-folder-id="' + wbEscape(folder.id) + '"><svg width="18" height="18"><use href="#i-folder"/></svg><span>新建文件夹</span></button>';
    menu.hidden = false;
    wbPlaceMenu(menu, anchor);
  }

  function wbFolderMenuEl() {
    if (wbFolderMenu) return wbFolderMenu;
    wbFolderMenu = document.createElement("div");
    wbFolderMenu.id = "wbFolderMenu";
    wbFolderMenu.className = "wb-card-menu";
    wbFolderMenu.setAttribute("role", "menu");
    wbFolderMenu.hidden = true;
    document.body.appendChild(wbFolderMenu);
    wbFolderMenu.addEventListener("click", function (event) {
      var button = event.target.closest("[data-wb-folder-action]");
      if (!button) return;
      var id = wbFolderMenu.getAttribute("data-folder-id");
      var folder = wbFolders.filter(function (item) { return item.id === id; })[0];
      var action = button.getAttribute("data-wb-folder-action");
      wbHideFolderMenu();
      if (!folder) return;
      if (action === "create-project" || action === "create-folder") {
        setWbFolder(id);
        openWbCreate(action === "create-project" ? "project" : "folder");
      }
      if (action === "rename") wbRenameFolder(folder);
      if (action === "move") wbMoveFolder(folder);
      if (action === "delete") wbDeleteFolder(folder);
    });
    return wbFolderMenu;
  }

  function wbHideFolderMenu() {
    if (!wbFolderMenu) return;
    wbFolderMenu.hidden = true;
    wbFolderMenu.innerHTML = "";
    wbFolderMenu.removeAttribute("data-folder-id");
  }

  function wbShowFolderMenu(folder, anchor) {
    if (!folder) return;
    var menu = wbFolderMenuEl();
    menu.innerHTML =
      '<button type="button" role="menuitem" data-wb-folder-action="create-project"><svg width="18" height="18"><use href="#i-project"/></svg><span>新建设计项目</span></button>' +
      '<button type="button" role="menuitem" data-wb-folder-action="create-folder"><svg width="18" height="18"><use href="#i-folder"/></svg><span>新建文件夹</span></button>' +
      '<div class="wb-card-menu-sep" role="separator"></div>' +
      '<button type="button" role="menuitem" data-wb-folder-action="rename"><svg width="18" height="18" aria-hidden="true"><use href="#pj-pencil"/></svg><span>重命名</span></button>' +
      '<button type="button" role="menuitem" data-wb-folder-action="move"><svg width="18" height="18" aria-hidden="true"><use href="#i-folder"/></svg><span>移动至文件夹</span></button>' +
      '<div class="wb-card-menu-sep" role="separator"></div>' +
      '<button type="button" role="menuitem" class="is-danger" data-wb-folder-action="delete"><svg width="18" height="18" aria-hidden="true"><use href="#i-trash"/></svg><span>删除</span></button>';
    menu.setAttribute("data-folder-id", folder.id);
    menu.hidden = false;
    wbPlaceMenu(menu, anchor);
  }

  function wbRenameFolder(folder) {
    wbDialog({
      title: "重命名文件夹",
      body: '<label class="wb-field-label" for="wbFolderNameInput">名称</label>' +
        '<input class="wb-input" id="wbFolderNameInput" maxlength="40" value="' + wbEscape(folder.name) + '">',
      confirm: "保存",
      read: function () {
        var input = $("wbFolderNameInput");
        var name = input ? input.value.trim() : "";
        return name ? { name: name } : { error: "文件夹名称不能为空" };
      },
      onConfirm: function (value) {
        return window.YTCloud.renameFolder(folder.id, value.name).then(function () {
          folder.name = value.name;
          renderWbTree();
          showWbToast("文件夹已重命名");
          return wbLoadFolders();
        });
      }
    });
  }

  function wbFolderPath(id) {
    var parts = [];
    var current = wbFolders.filter(function (folder) { return folder.id === id; })[0];
    var seen = {};
    while (current && !seen[current.id]) {
      seen[current.id] = true;
      parts.unshift(current.name);
      current = current.parentId ? wbFolders.filter(function (folder) { return folder.id === current.parentId; })[0] : null;
    }
    return parts.join(" / ");
  }

  function wbMoveFolder(folder) {
    var excluded = {};
    function markDescendants(id) {
      excluded[id] = true;
      wbFolders.filter(function (candidate) { return candidate.parentId === id; }).forEach(function (child) { markDescendants(child.id); });
    }
    markDescendants(folder.id);
    var options = '<option value="">团队空间根目录</option>' + wbFolders.filter(function (candidate) {
      return !excluded[candidate.id];
    }).map(function (candidate) {
      return '<option value="' + wbEscape(candidate.id) + '">' + wbEscape(wbFolderPath(candidate.id)) + "</option>";
    }).join("");
    wbDialog({
      title: "移动文件夹",
      body: '<label class="wb-field-label" for="wbFolderMoveTarget">移动到</label><select class="wb-input" id="wbFolderMoveTarget">' + options + "</select>",
      confirm: "移动",
      read: function () {
        var select = $("wbFolderMoveTarget");
        return { parentId: select ? select.value : "" };
      },
      onConfirm: function (value) {
        return window.YTCloud.moveFolder(folder.id, value.parentId).then(function () {
          folder.parentId = value.parentId;
          showWbToast("文件夹已移动");
          return wbLoadFolders();
        });
      }
    });
  }

  function wbDeleteFolder(folder) {
    wbDialog({
      title: "删除文件夹",
      text: "删除「" + folder.name + "」后，里面的项目和子文件夹会上移一层，内容不会被删除。",
      confirm: "删除",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.deleteFolder(folder.id).then(function () {
          var promotedTo = folder.parentId || "all";
          wbProjects.forEach(function (project) {
            if (project.folder === folder.id) project.folder = promotedTo;
          });
          wbFolders.forEach(function (child) {
            if (child.parentId === folder.id) child.parentId = folder.parentId || "";
          });
          wbSaveStoredProjects();
          if (wbState.folder === folder.id) setWbFolder(promotedTo);
          showWbToast("文件夹已删除");
          return wbLoadFolders();
        });
      }
    });
  }

  function wbRemoveFromWorkbench(id) {
    for (var i = wbProjects.length - 1; i >= 0; i -= 1) {
      if (wbProjects[i].id === id) wbProjects.splice(i, 1);
    }
    window.WB_PROJECTS = wbProjects;
    wbSaveStoredProjects();
    /* the left 团队空间 tree is built from the same list: drop it there too,
       or the deleted project stays in the menu until the page is reloaded */
    renderWbCards();
    renderWbTree();
  }

  function wbDeleteProject(project) {
    if (!project) return;
    if (project.cloud && !wbCloudOnline()) {
      showWbToast("连接服务端后才能删除项目");
      return;
    }
    wbDialog({
      title: project.cloud ? "删除项目" : "从工作台移除",
      text: project.cloud
        ? "「" + project.name + "」会移到回收站，30 天内可以恢复。"
        : "「" + project.name + "」只保存在当前浏览器，移除后无法恢复。",
      confirm: project.cloud ? "删除" : "移除",
      danger: true,
      onConfirm: function () {
        if (project.cloud) {
          return window.YTCloud.deleteProject(project.id).then(function () {
            wbRemoveFromWorkbench(project.id);
            showWbToast("已移到回收站");
          });
        }
        wbEditProject(project.id, { hidden: true });
        wbRemoveFromWorkbench(project.id);
        showWbToast("已从工作台移除");
      }
    });
  }

  function setWbTab(tab) {
    wbState.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-tab"), function (button) {
      var active = button.getAttribute("data-tab") === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    renderWbCards();
  }

  function setWbType(type) {
    wbState.type = type;
    $("wbTypeLabel").textContent = "文件类型";
    Array.prototype.forEach.call(document.querySelectorAll('#workbench [data-type]'), function (button) {
      button.classList.toggle("is-checked", button.getAttribute("data-type") === type);
    });
    renderWbCards();
  }

  function setWbSort(sort) {
    wbState.sort = sort;
    var labels = {
      "default": "默认",
      open: "打开时间",
      created: "创建时间",
      updated: "更新时间",
      name: "名称"
    };
    $("wbSortLabel").textContent = labels[sort] || labels["default"];
    Array.prototype.forEach.call(document.querySelectorAll('#workbench [data-sort]'), function (button) {
      button.classList.toggle("is-checked", button.getAttribute("data-sort") === sort);
    });
    renderWbCards();
  }

  function wbUpdateCreateLocation() {
    var location = $("wbCreateLocation");
    if (location) location.textContent = "新建到：" + wbFolderName(wbState.folder || "all");
  }

  function setWbFolder(folder) {
    wbState.folder = folder || "all";
    if (wbState.folder !== "all" && !wbFolders.some(function (item) { return item.id === wbState.folder; })) {
      wbState.folder = "all";
    }
    wbUpdateCreateLocation();
    if ($("wbSpaceRoot")) $("wbSpaceRoot").classList.toggle("is-active", wbState.folder === "all");
    if (state.teamId) {
      try { window.localStorage.setItem("yt_wb_folder_" + state.teamId, wbState.folder); } catch (error) { /* private mode */ }
    }
    Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-tree-item"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-folder") === wbState.folder);
    });
    renderWbCards();
  }

  function showWbToast(message) {
    var toast = $("wbToast");
    if (!toast) {
      return;
    }
    toast.textContent = message;
    toast.removeAttribute("hidden");
    window.clearTimeout(wbState.toastTimer);
    wbState.toastTimer = window.setTimeout(function () {
      toast.setAttribute("hidden", "");
    }, 2200);
  }

  function openWbModal(id) {
    var modal = $(id);
    if (!modal) {
      return;
    }
    closeWbMenus();
    modal.removeAttribute("hidden");
    if (id === "wbCreateModal") {
      window.setTimeout(function () { $("wbCreateName").focus(); }, 30);
    }
  }

  function closeWbModal(id) {
    var modal = $(id);
    if (modal) {
      modal.setAttribute("hidden", "");
    }
  }

  function closeWorkbenchOverlays() {
    ["wbNotifyModal", "wbCreateModal", "wbInviteModal", "wbImportModal", "wbResourceModal", "wbComponentModal", "wbComponentDetail", "wbSessionsModal"].forEach(function (id) {
      var modal = $(id);
      if (modal) modal.setAttribute("hidden", "");
    });
    closeWbMenus();
    if (typeof wbHideCardMenu === "function") wbHideCardMenu();
    if (typeof wbHideCreateMenu === "function") wbHideCreateMenu();
    if (typeof closeWbDrawer === "function") closeWbDrawer();
    var subnav = $("wbSubnav");
    if (subnav) subnav.setAttribute("hidden", "");
    Array.prototype.forEach.call(document.querySelectorAll(".wb-dialog-layer"), function (layer) {
      layer.remove();
    });
  }

  function closeWbMenus() {
    Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-select"), function (select) {
      select.classList.remove("is-open");
      var pop = select.querySelector(".wb-pop");
      if (pop) {
        pop.setAttribute("hidden", "");
      }
    });
    $("wbUserMenu").setAttribute("hidden", "");
    var spaceMenu = $("wbSpaceCreateMenu");
    if (spaceMenu) spaceMenu.setAttribute("hidden", "");
    var spaceAdd = $("wbSpaceAdd");
    if (spaceAdd) spaceAdd.setAttribute("aria-expanded", "false");
    var teamMenu = $("wbTeamMenu");
    if (teamMenu) teamMenu.setAttribute("hidden", "");
    var teamButton = $("wbTeam");
    if (teamButton) teamButton.setAttribute("aria-expanded", "false");
    if (typeof wbHideFolderMenu === "function") wbHideFolderMenu();
    if (typeof wbHideFolderCreateMenu === "function") wbHideFolderCreateMenu();
  }

  function openWbCreate(type) {
    wbState.newType = type;
    var isProject = type === "project";
    $("wbCreateTitle").textContent = WB_CREATE_TITLE[type] || "新建";
    $("wbCreateName").value = "";
    $("wbCreateName").placeholder = type === "folder" ? "输入文件夹名称" : "输入项目名称";
    $("wbCreateError").setAttribute("hidden", "");
    document.querySelector("#wbCreateModal .wb-modal-card").classList.toggle("is-simple", !isProject);
    Array.prototype.forEach.call(document.querySelectorAll("#wbCreateCategory .wb-chip"), function (button, index) {
      button.classList.toggle("is-active", index === 0);
    });
    openWbModal("wbCreateModal");
  }

  async function createWbItem() {
    var input = $("wbCreateName");
    var name = input.value.trim();
    if (!name) {
      $("wbCreateError").removeAttribute("hidden");
      input.focus();
      return;
    }

    var type = wbState.newType;
    if (type === "folder") {
      if (!window.YTCloud || !window.YTCloud.createFolder) {
        $("wbCreateError").textContent = "连接服务端后才能新建文件夹";
        $("wbCreateError").removeAttribute("hidden");
        return;
      }
      var createButton = $("wbCreateConfirm");
      if (createButton) createButton.disabled = true;
      try {
        var parentId = wbState.folder === "all" ? "" : wbState.folder;
        var created = await window.YTCloud.createFolder(name, state.teamId, parentId);
        var newFolder = created && created.folder;
        closeWbModal("wbCreateModal");
        await wbLoadFolders();
        if (newFolder) setWbFolder(newFolder.id);
        showWbToast("文件夹已创建");
      } catch (error) {
        $("wbCreateError").textContent = (error && error.message) || "新建文件夹失败";
        $("wbCreateError").removeAttribute("hidden");
      } finally {
        if (createButton) createButton.disabled = false;
      }
      return;
    }

    var folder = wbState.folder === "all" ? "all" : wbState.folder;
    var newId = "created-" + Date.now();
    var project = {
      id: newId,
      name: name,
      type: "project",
      folder: folder,
      cover: WB_CREATE_COVER[type] || "folder",
      teamId: state.teamId || "",
      creator: "我",
      updated: "刚刚",
      updatedRank: 999,
      openedRank: 999,
      createdRank: 999,
      demo: false,
      created: true
    };
    wbProjects.unshift(project);
    window.WB_PROJECTS = wbProjects;
    wbSaveStoredProjects();
    if (window.YTCloud && window.YTCloud.status().online) {
      try {
        var savedProject = await window.YTCloud.saveProject(project);
        if (!savedProject) throw new Error("项目创建失败，请重试");
        project.cloud = true;
        refreshCloudUi();
        renderWbTree();
      } catch (error) {
        wbProjects = wbProjects.filter(function (item) { return item.id !== project.id; });
        window.WB_PROJECTS = wbProjects;
        wbSaveStoredProjects();
        renderWbCards();
        $("wbCreateError").textContent = (error && error.message) || "项目创建失败，请重试";
        $("wbCreateError").removeAttribute("hidden");
        return;
      }
    }

    closeWbModal("wbCreateModal");
    setWbTab("all");
    setWbType("all");
    if (wbState.folder !== "all" && wbState.folder !== folder) {
      setWbFolder("all");
    }
    renderWbCards();
    showWbToast("创建成功");
    if (type === "project") {
      window.setTimeout(function () {
        go("/item/project/stage?tid=" + encodeURIComponent(state.teamId || "demo-team") + "&pid=" + encodeURIComponent(newId));
      }, 260);
    }
  }

  /* ---------------------------- bulk import ---------------------------- */

  var wbImportState = {
    queue: [], running: false, cookie: "", teams: [], projects: [], figmaToken: "", figmaFiles: [], figmaSkipped: 0,
    projectIds: {}, folderIds: {}, directoryTeamId: "", directoryFolderId: "all",
    projectChecked: [], figmaChecked: []
  };

  function wbImportError(message) {
    var error = $("wbImportError");
    if (!error) return;
    error.textContent = message || "";
    error.hidden = !message;
  }

  function wbImportQueueLabel(item) {
    return item.kind === "file"
      ? (item.file && item.file.name) || "文件"
      : item.name || "蓝湖项目";
  }

  function wbRenderImportQueue() {
    var list = $("wbImportQueue");
    var count = $("wbImportCount");
    if (!list) return;
    if (count) count.textContent = wbImportState.queue.length + " 项";
    var start = $("wbImportStart");
    if (start) start.disabled = wbImportState.running || !wbImportState.queue.some(function (item) {
      return item.status === "pending" || item.status === "error";
    });
    list.innerHTML = wbImportState.queue.map(function (item, index) {
      var status = item.status === "running" ? (item.message || "导入中…")
        : item.status === "done" ? (item.message || "完成")
          : item.status === "error" ? (item.message || "失败")
            : "等待导入";
      return '<div class="wb-import-item is-' + wbEscape(item.status) + '">' +
        "<b title=\"" + wbEscape(wbImportQueueLabel(item)) + "\">" + wbEscape(wbImportQueueLabel(item)) + "</b>" +
        "<em>" + wbEscape(status) + "</em>" +
        '<button type="button" data-import-remove="' + index + '" aria-label="移除">✕</button></div>';
    }).join("") || '<p class="wb-import-hint">还没有加入导入项。</p>';
  }

  function wbImportOpen() {
    var modal = $("wbImportModal");
    if (!modal) return;
    var cookie = $("wbImportCookie");
    if (cookie && !cookie.value) {
      try { cookie.value = window.localStorage.getItem("yt_lanhu_cookie") || ""; } catch (error) { /* ignore */ }
    }
    var figmaToken = $("wbFigmaToken");
    if (figmaToken && !figmaToken.value) {
      try { figmaToken.value = window.localStorage.getItem("yt_figma_token") || ""; } catch (error) { /* ignore */ }
    }
    wbImportError("");
    /* finished entries were only the last visit's log: drop them, so the same project
       can be queued again; waiting and failed ones stay for a retry */
    if (!wbImportState.running) {
      wbImportState.queue = wbImportState.queue.filter(function (item) { return item.status !== "done"; });
    }
    modal.hidden = false;
    wbRenderImportQueue();
  }

  function wbImportClose() {
    var modal = $("wbImportModal");
    if (modal) modal.hidden = true;
  }

  function wbNormalizeLanhuUrl(raw) {
    var value = String(raw || "").trim();
    if (!value) return "";
    try {
      var url = new URL(value);
      if (!/(^|\.)lanhuapp\.com$/i.test(url.hostname)) return "";
      var query = url.hash && url.hash.indexOf("?") > -1
        ? url.hash.slice(url.hash.indexOf("?") + 1)
        : url.search.replace(/^\?/, "");
      var params = new URLSearchParams(query);
      var pid = params.get("pid") || params.get("project_id") || "";
      var tid = params.get("tid") || params.get("team_id") || "";
      if (!pid) return "";
      return "https://lanhuapp.com/web/#/item/project/stage?tid=" + encodeURIComponent(tid) +
        "&pid=" + encodeURIComponent(pid);
    } catch (error) {
      return "";
    }
  }

  function wbParseLanhuTeamUrl(raw) {
    try {
      var url = new URL(String(raw || "").trim());
      if (!/(^|\.)lanhuapp\.com$/i.test(url.hostname)) return null;
      var query = url.hash && url.hash.indexOf("?") > -1
        ? url.hash.slice(url.hash.indexOf("?") + 1)
        : url.search.replace(/^\?/, "");
      var params = new URLSearchParams(query);
      var teamId = params.get("tid") || params.get("team_id") || "";
      if (!teamId) return null;
      return { teamId: teamId, folderId: params.get("fid") || "all" };
    } catch (error) {
      return null;
    }
  }

  /* Shared head for both pickers (Lanhu team directory / Figma files): select-all plus
     an add button that takes the checked rows only. */
  function wbImportListHead(kind, total) {
    return '<div class="wb-import-list-head">' +
      '<label class="wb-import-project-all"><input type="checkbox" id="wbImport' + kind + 'All" checked>全选（' + total + '）</label>' +
      '<button type="button" class="wb-btn wb-import-list-add" id="wbImport' + kind + 'Add">加入选中项</button></div>';
  }

  /* Keep a picker's select-all box and its add button in step with the row checkboxes. */
  function wbSyncImportListHead(kind, rowSelector) {
    var boxes = document.querySelectorAll(rowSelector);
    var checked = Array.prototype.filter.call(boxes, function (box) { return box.checked; }).length;
    var all = $("wbImport" + kind + "All");
    if (all) {
      all.checked = boxes.length > 0 && checked === boxes.length;
      all.indeterminate = checked > 0 && checked < boxes.length;
    }
    var add = $("wbImport" + kind + "Add");
    if (add) {
      add.disabled = !checked;
      add.textContent = checked ? "加入选中的 " + checked + " 项" : "加入选中项";
    }
  }

  /* A freshly loaded list starts fully ticked. */
  function wbResetProjectList(projects) {
    wbImportState.projects = projects || [];
    wbImportState.projectChecked = wbImportState.projects.map(function () { return true; });
    wbRenderLanhuProjectList();
  }

  function wbLanhuProjectUrl(project, teamId) {
    return "https://lanhuapp.com/web/#/item/project/stage?tid=" + encodeURIComponent(teamId) +
      "&pid=" + encodeURIComponent(project.id);
  }

  function wbLanhuProjectQueued(project) {
    if (!wbImportState.directoryTeamId) return false;
    var url = wbLanhuProjectUrl(project, wbImportState.directoryTeamId);
    return wbImportState.queue.some(function (item) { return item.kind === "lanhu" && item.url === url; });
  }

  function wbRenderLanhuProjectList() {
    var list = $("wbImportProjectList");
    if (!list) return;
    var projects = wbImportState.projects || [];
    if (!projects.length) {
      list.innerHTML = '<p class="wb-import-hint">该团队目录下没有设计项目。</p>';
      return;
    }
    var checked = wbImportState.projectChecked || [];
    list.innerHTML = wbImportListHead("Project", projects.length) +
      projects.map(function (project, index) {
        var queued = wbLanhuProjectQueued(project);
        return '<div class="wb-import-project' + (queued ? " is-queued" : "") + '">' +
          '<label class="wb-import-project-main">' +
            '<input type="checkbox" data-import-project="' + index + '"' + (checked[index] ? " checked" : "") + '>' +
            '<span class="wb-import-project-ico">项</span>' +
            '<span class="wb-import-project-name">' + wbEscape(project.name) + (project.folderPath ? "<small>" + wbEscape(project.folderPath) + "</small>" : "") + "</span>" +
          "</label>" +
          '<button type="button" class="wb-import-row-add" data-import-project-add="' + index + '"' + (queued ? " disabled" : "") + ">" +
            (queued ? "已加入" : "加入队列") + "</button>" +
          "</div>";
      }).join("");
    wbSyncImportListHead("Project", "[data-import-project]");
  }

  async function wbLoadLanhuDirectory() {
    var field = $("wbImportTeamUrl");
    var raw = (field && field.value) || "";
    var parsed = wbParseLanhuTeamUrl(raw);
    if (!parsed) {
      wbImportError("请粘贴有效的蓝湖团队目录链接");
      return;
    }
    /* A single project's link carries a team id too: queue that one project instead of
       listing (and pre-ticking) the whole team. */
    if (wbNormalizeLanhuUrl(raw)) {
      if (field) field.value = "";
      var single = wbQueueLanhuLinks([raw]);
      wbRenderImportQueue();
      wbImportUrlNote("这是单个项目的链接，" + (single.added ? "已按单个项目加入导入队列" : single.notes.join("；")) +
        "。要导入整个团队，请粘贴不含 pid 的团队目录链接。");
      wbImportError("");
      return;
    }
    var cookie = ($("wbImportCookie") && $("wbImportCookie").value || "").trim();
    if (!cookie) {
      wbImportError("请先填写蓝湖 Cookie");
      return;
    }
    try { window.localStorage.setItem("yt_lanhu_cookie", cookie); } catch (error) { /* ignore */ }
    var button = $("wbImportTeamUrlLoad");
    if (button) { button.disabled = true; button.textContent = "解析中…"; }
    wbImportError("");
    try {
      var payload = await window.YTCloud.lanhuTeamTree(parsed.teamId, cookie, parsed.folderId);
      wbImportState.cookie = cookie;
      wbImportState.directoryTeamId = parsed.teamId;
      wbImportState.directoryFolderId = parsed.folderId;
      var teams = wbImportState.teams.slice();
      if (!teams.some(function (team) { return team.id === parsed.teamId; })) {
        teams.unshift({ id: parsed.teamId, name: "蓝湖团队 " + parsed.teamId.slice(0, 8) });
        wbImportState.teams = teams;
      }
      var select = $("wbImportTeam");
      if (select) {
        select.innerHTML = teams.map(function (team) {
          return '<option value="' + wbEscape(team.id) + '">' + wbEscape(team.name) + "</option>";
        }).join("");
        select.value = parsed.teamId;
        select.hidden = false;
      }
      if ($("wbImportProjects")) $("wbImportProjects").hidden = false;
      wbResetProjectList((payload && payload.projects) || []);
      if (payload && payload.truncated) {
        wbImportError("目录过大，已读取前 500 个项目；请缩小 fid 范围后重试。");
      }
    } catch (error) {
      wbImportError((error && error.message) || "解析蓝湖团队目录失败");
    } finally {
      if (button) { button.disabled = false; button.textContent = "解析团队目录"; }
    }
  }

  function wbLanhuProjectName(url) {
    var match = /[?&]pid=([^&]+)/.exec(url);
    return "蓝湖项目 " + (match ? decodeURIComponent(match[1]) : "");
  }

  /* Queue one project link. "added", "refreshed" (a finished entry is queued again),
     "queued" (already waiting in the queue) or "invalid". */
  function wbAddLanhuUrl(raw, options) {
    var url = wbNormalizeLanhuUrl(raw);
    if (!url) return "invalid";
    options = options || {};
    var result = "added";
    for (var i = wbImportState.queue.length - 1; i >= 0; i -= 1) {
      var item = wbImportState.queue[i];
      if (item.kind !== "lanhu" || item.url !== url) continue;
      if (item.status !== "done") return "queued";
      wbImportState.queue.splice(i, 1);
      result = "refreshed";
    }
    wbImportState.queue.push({
      kind: "lanhu",
      url: url,
      name: options.name || wbLanhuProjectName(url),
      folderPath: options.folderPath || "",
      sourceTeamId: options.teamId || "",
      status: "pending",
      message: ""
    });
    return result;
  }

  /* Queue project links line by line. Lines that cannot be used are handed back so the
     user can fix them, each with a reason. */
  function wbQueueLanhuLinks(lines) {
    var report = { added: 0, kept: [], notes: [] };
    (lines || []).forEach(function (line, index) {
      if (!String(line).trim()) return;
      var result = wbAddLanhuUrl(line);
      if (result === "invalid") {
        report.kept.push(line);
        report.notes.push("第 " + (index + 1) + " 行不是蓝湖项目链接" +
          (wbParseLanhuTeamUrl(line) ? "（这是团队目录链接，请填到下方「蓝湖团队目录链接」里解析）" : ""));
      } else if (result === "queued") {
        report.notes.push("第 " + (index + 1) + " 行已在导入队列中");
      } else {
        report.added += 1;
      }
    });
    return report;
  }

  function wbImportUrlNote(message) {
    var hint = $("wbImportUrlHint");
    if (!hint) return;
    hint.textContent = message || "打开蓝湖项目后复制浏览器地址；按回车即可加入队列，Shift + 回车换行。";
    hint.classList.toggle("is-note", Boolean(message));
  }

  /* The single-project source has its own button: it takes the pasted links only and
     never the ticked rows of the team list. */
  function wbImportAddLinks() {
    var cookie = ($("wbImportCookie") && $("wbImportCookie").value || "").trim();
    if (cookie) wbImportState.cookie = cookie;
    var box = $("wbImportUrls");
    var report = wbQueueLanhuLinks(String((box && box.value) || "").split(/\r?\n/));
    if (box) box.value = report.kept.join("\n");
    wbRenderImportQueue();
    wbRenderLanhuProjectList();
    var message = report.notes.join("；");
    if (report.added) message = "已加入 " + report.added + " 个项目，点「开始导入」开始。" + (message ? message + "。" : "");
    else if (message) message += "。";
    wbImportUrlNote(message);
    wbImportError("");
  }

  function wbAddImportFiles(files) {
    Array.prototype.forEach.call(files || [], function (file) {
      var kind = window.DI && window.DI.fileKind ? window.DI.fileKind(file) : "";
      if (!kind && !/\.(fig|sketch|psd|psb|svg|png|jpe?g|webp|gif|bmp)$/i.test(file.name)) return;
      if (wbImportState.queue.some(function (item) {
        return item.kind === "file" && item.file && item.file.name === file.name && item.file.size === file.size;
      })) return;
      var name = file.name.replace(/\.[^.]+$/, "") || file.name;
      wbImportState.queue.push({
        kind: "file",
        file: file,
        name: name,
        projectName: name,
        status: "pending",
        message: ""
      });
    });
    wbRenderImportQueue();
  }

  async function wbLoadLanhuTeams() {
    var cookie = ($("wbImportCookie") && $("wbImportCookie").value || "").trim();
    if (!cookie) {
      wbImportError("请先粘贴蓝湖 Cookie");
      return;
    }
    wbImportState.cookie = cookie;
    var button = $("wbImportTeams");
    if (button) { button.disabled = true; button.textContent = "读取中…"; }
    wbImportError("");
    try {
      var payload = await window.YTCloud.lanhuTeams(cookie);
      wbImportState.teams = (payload && payload.teams) || [];
      var select = $("wbImportTeam");
      if (select) {
        select.innerHTML = wbImportState.teams.map(function (team) {
          return '<option value="' + wbEscape(team.id) + '">' + wbEscape(team.name) + "</option>";
        }).join("");
        select.hidden = !wbImportState.teams.length;
      }
      if ($("wbImportProjects")) $("wbImportProjects").hidden = !wbImportState.teams.length;
      if (!wbImportState.teams.length) {
        wbImportError("这个 Cookie 下没有可读取的蓝湖团队");
        return;
      }
      await wbLoadLanhuProjects();
    } catch (error) {
      wbImportError((error && error.message) || "读取蓝湖团队失败");
    } finally {
      if (button) { button.disabled = false; button.textContent = "读取团队"; }
    }
  }

  async function wbLoadLanhuProjects() {
    var teamId = $("wbImportTeam") && $("wbImportTeam").value;
    var cookie = ($("wbImportCookie") && $("wbImportCookie").value || "").trim() || wbImportState.cookie;
    if (!teamId || !cookie) return;
    var button = $("wbImportProjects");
    if (button) { button.disabled = true; button.textContent = "读取中…"; }
    wbImportError("");
    try {
      var payload = await window.YTCloud.lanhuTeamProjects(teamId, cookie);
      wbImportState.directoryTeamId = teamId;
      wbImportState.directoryFolderId = "all";
      wbResetProjectList((payload && payload.projects) || []);
    } catch (error) {
      wbImportError((error && error.message) || "读取蓝湖项目失败");
    } finally {
      if (button) { button.disabled = false; button.textContent = "读取项目"; }
    }
  }

  /* defer: the bulk caller queues every checked row first and renders once at the end */
  function wbQueueLanhuProject(index, defer) {
    var teamId = wbImportState.directoryTeamId;
    var project = wbImportState.projects[index];
    if (!teamId || !project) return "invalid";
    var result = wbAddLanhuUrl(wbLanhuProjectUrl(project, teamId), { name: project.name, folderPath: project.folderPath || "", teamId: teamId });
    if (result !== "queued") wbImportState.projectChecked[index] = false;
    if (!defer) {
      wbRenderImportQueue();
      wbRenderLanhuProjectList();
    }
    return result;
  }

  function wbAddSelectedLanhuProjects() {
    var added = 0;
    var already = 0;
    Array.prototype.forEach.call(document.querySelectorAll("[data-import-project]:checked"), function (box) {
      var result = wbQueueLanhuProject(Number(box.getAttribute("data-import-project")), true);
      if (result === "queued") already += 1;
      else if (result !== "invalid") added += 1;
    });
    wbRenderImportQueue();
    wbRenderLanhuProjectList();
    wbImportError(!added && already ? "选中的项目都已在导入队列中" : "");
  }

  function wbAddLanhuProjectAt(index) {
    var result = wbQueueLanhuProject(index);
    var project = wbImportState.projects[index];
    wbImportError(result === "queued" && project ? "「" + project.name + "」已在导入队列中" : "");
  }

  function wbParseFigmaScope(raw) {
    try {
      var url = new URL(String(raw || "").trim());
      if (!/(^|\.)figma\.com$/i.test(url.hostname)) return null;
      var parts = url.pathname.split("/").filter(Boolean);
      var teamIndex = parts.indexOf("team");
      var projectIndex = parts.indexOf("project");
      if (projectIndex > -1 && parts[projectIndex + 1]) {
        return { type: "project", id: parts[projectIndex + 1], teamId: teamIndex > -1 ? parts[teamIndex + 1] : "" };
      }
      if (teamIndex > -1 && parts[teamIndex + 1]) return { type: "team", id: parts[teamIndex + 1] };
      var fileIndex = parts.findIndex(function (part) { return part === "design" || part === "file"; });
      if (fileIndex > -1 && parts[fileIndex + 1]) return { type: "file", key: parts[fileIndex + 1] };
      return null;
    } catch (error) {
      return null;
    }
  }

  async function wbFigmaApi(pathname) {
    var token = ($("wbFigmaToken") && $("wbFigmaToken").value || "").trim() || wbImportState.figmaToken;
    if (!token) throw new Error("请先填写 Figma Token");
    wbImportState.figmaToken = token;
    var response = await fetch("https://api.figma.com/v1" + pathname, {
      headers: { "X-Figma-Token": token }
    });
    var payload = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      if (response.status === 403) throw new Error("无法读取：请确认令牌有 file_content:read、projects:read 权限，且能访问该团队或项目");
      if (response.status === 404) throw new Error("Figma 找不到这个团队或项目，链接可能已失效");
      throw new Error((payload && payload.message) || ("Figma API " + response.status));
    }
    return payload;
  }

  function wbFigmaItem(file, project) {
    return {
      kind: "figma",
      fileKey: file.key,
      name: file.name || file.key || "Figma 文件",
      projectKey: project ? "figma:" + project.id : "",
      projectName: project ? project.name : "",
      url: "https://www.figma.com/design/" + encodeURIComponent(file.key),
      status: "pending",
      message: ""
    };
  }

  async function wbLoadFigmaFiles() {
    var scope = wbParseFigmaScope($("wbFigmaUrl") && $("wbFigmaUrl").value);
    if (!scope) {
      wbImportError("请粘贴 Figma 团队、项目或文件链接");
      return;
    }
    var hint = $("wbFigmaHint");
    var button = $("wbFigmaLoad");
    wbImportState.figmaSkipped = 0;
    if (button) { button.disabled = true; button.textContent = "读取中…"; }
    wbImportError("");
    try {
      var files = [];
      var teamName = "";
      if (scope.type === "file") {
        files.push(wbFigmaItem({ key: scope.key, name: "Figma 文件 " + scope.key }, null));
      } else if (scope.type === "project") {
        var projectPayload = await wbFigmaApi("/projects/" + encodeURIComponent(scope.id) + "/files");
        files = (projectPayload.files || []).map(function (file) {
          return wbFigmaItem(file, { id: scope.id, name: projectPayload.name || ("Figma 项目 " + scope.id) });
        });
      } else {
        var teams = await wbFigmaApi("/teams/" + encodeURIComponent(scope.id) + "/projects");
        teamName = teams.name || "";
        var projects = teams.projects || [];
        var skipped = 0;
        for (var i = 0; i < projects.length; i += 1) {
          var project = projects[i];
          if (hint) hint.textContent = "读取项目 " + (i + 1) + " / " + projects.length + "：" + project.name;
          try {
            var payload = await wbFigmaApi("/projects/" + encodeURIComponent(project.id) + "/files");
            (payload.files || []).forEach(function (file) {
              files.push(wbFigmaItem(file, project));
            });
          } catch (error) {
            skipped += 1;
          }
          await new Promise(function (resolve) { setTimeout(resolve, 300); });
          if (files.length >= 200) break;
        }
        wbImportState.figmaSkipped = skipped;
      }
      wbImportState.figmaFiles = files.slice(0, 200);
      wbImportState.figmaChecked = wbImportState.figmaFiles.map(function () { return true; });
      wbRenderFigmaFileList();
      if (hint) {
        var summary = (teamName ? "「" + teamName + "」" : "") + "已读取 " + wbImportState.figmaFiles.length + " 个文件。";
        if (wbImportState.figmaSkipped) summary += " " + wbImportState.figmaSkipped + " 个项目无权访问，已跳过。";
        if (wbImportState.figmaFiles.length >= 200) summary += " 已达 200 个文件上限。";
        hint.textContent = summary;
      }
      if (wbImportState.figmaToken) {
        try { window.localStorage.setItem("yt_figma_token", wbImportState.figmaToken); } catch (error) { /* ignore */ }
      }
    } catch (error) {
      wbImportError((error && error.message) || "读取 Figma 文件失败");
    } finally {
      if (button) { button.disabled = false; button.textContent = "读取文件"; }
    }
  }

  function wbRenderFigmaFileList() {
    var list = $("wbFigmaFileList");
    if (!list) return;
    var files = wbImportState.figmaFiles;
    if (!files.length) {
      list.innerHTML = '<p class="wb-import-hint">没有读到可导入的 Figma 文件。</p>';
      return;
    }
    var checked = wbImportState.figmaChecked || [];
    list.innerHTML = wbImportListHead("Figma", files.length) +
      files.map(function (item, index) {
        var queued = wbImportState.queue.some(function (existing) {
          return existing.kind === "figma" && existing.fileKey === item.fileKey && existing.status !== "done";
        });
        return '<div class="wb-import-project' + (queued ? " is-queued" : "") + '">' +
          '<label class="wb-import-project-main">' +
            '<input type="checkbox" data-import-figma="' + index + '"' + (checked[index] ? " checked" : "") + '>' +
            '<span class="wb-import-project-ico">F</span>' +
            '<span class="wb-import-project-name">' + wbEscape(item.name) + (item.projectName ? " · " + wbEscape(item.projectName) : "") + "</span>" +
          "</label>" +
          '<button type="button" class="wb-import-row-add" data-import-figma-add="' + index + '"' + (queued ? " disabled" : "") + ">" +
            (queued ? "已加入" : "加入队列") + "</button>" +
          "</div>";
      }).join("");
    wbSyncImportListHead("Figma", "[data-import-figma]");
  }

  function wbQueueFigmaFile(index, defer) {
    var item = wbImportState.figmaFiles[index];
    if (!item) return "invalid";
    var result = "added";
    for (var i = wbImportState.queue.length - 1; i >= 0; i -= 1) {
      var existing = wbImportState.queue[i];
      if (existing.kind !== "figma" || existing.fileKey !== item.fileKey) continue;
      if (existing.status !== "done") return "queued";
      wbImportState.queue.splice(i, 1);
      result = "refreshed";
    }
    wbImportState.queue.push(Object.assign({}, item, { status: "pending", message: "" }));
    wbImportState.figmaChecked[index] = false;
    if (!defer) {
      wbRenderImportQueue();
      wbRenderFigmaFileList();
    }
    return result;
  }

  function wbAddSelectedFigmaFiles() {
    var added = 0;
    var already = 0;
    Array.prototype.forEach.call(document.querySelectorAll("[data-import-figma]:checked"), function (box) {
      var result = wbQueueFigmaFile(Number(box.getAttribute("data-import-figma")), true);
      if (result === "queued") already += 1;
      else if (result !== "invalid") added += 1;
    });
    wbRenderImportQueue();
    wbRenderFigmaFileList();
    wbImportError(!added && already ? "选中的文件都已在导入队列中" : "");
  }

  function wbAddFigmaFileAt(index) {
    wbQueueFigmaFile(index);
    wbImportError("");
  }

  async function wbEnsureImportProject(key, name, folderPath) {
    if (key && wbImportState.projectIds[key]) {
      var found = wbProjects.filter(function (project) { return project.id === wbImportState.projectIds[key]; })[0];
      if (found) return found;
    }
    var folder = wbState.folder === "all" ? "all" : wbState.folder;
    if (folderPath) {
      if (!wbImportState.folderIds) wbImportState.folderIds = {};
      var parentId = "";
      var created = false;
      var segments = String(folderPath).split(" / ").map(function (part) { return part.trim(); }).filter(Boolean);
      for (var i = 0; i < segments.length; i += 1) {
        var segment = segments[i].slice(0, 40);
        var key = (parentId || "root") + "::" + segment;
        if (!wbImportState.folderIds[key]) {
          var existing = wbFolders.filter(function (item) {
            return item.name === segment && (item.parentId || "") === parentId;
          })[0];
          if (existing) {
            wbImportState.folderIds[key] = existing.id;
          } else {
            var payload = await window.YTCloud.createFolder(segment, state.teamId, parentId);
            wbImportState.folderIds[key] = payload.folder.id;
            created = true;
          }
        }
        parentId = wbImportState.folderIds[key];
      }
      if (created) await wbLoadFolders();
      folder = parentId || folder;
    }
    var project = await wbCreateImportedProject(name, folder);
    if (key) wbImportState.projectIds[key] = project.id;
    return project;
  }

  async function wbSaveImportedDesign(pid, design) {
    try {
      if (window.DI && window.DI.merge) {
        await window.DI.merge(pid, [design], []);
      } else if (window.DI && window.DI.save) {
        var existing = null;
        try { existing = await window.DI.load(pid); } catch (error) { /* ignore */ }
        var list = Array.isArray(existing) ? existing : (existing && existing.designs) || [];
        list = list.filter(function (item) { return item && item.id !== design.id; }).concat([design]);
        await window.DI.save(pid, list);
      }
    } catch (error) { /* local cache is optional; the cloud copy still matters */ }
    if (window.YTCloud && window.YTCloud.status().online) {
      await window.YTCloud.putDesigns(pid, [design]);
    }
  }

  async function wbImportFigmaItem(item) {
    var token = ($("wbFigmaToken") && $("wbFigmaToken").value || "").trim() || wbImportState.figmaToken;
    if (!token) throw new Error("缺少 Figma Token");
    item.message = "解析 Figma 文件…";
    wbRenderImportQueue();
    var design = await window.DI.parseFigmaUrl(item.url, token, function (step) {
      item.message = step || "解析 Figma 文件…";
      wbRenderImportQueue();
    });
    var project = await wbEnsureImportProject(item.projectKey, item.projectName || item.name);
    design.projectId = project.id;
    item.message = "保存中…";
    wbRenderImportQueue();
    await wbSaveImportedDesign(project.id, design);
    project.cloud = true;
    item.message = "完成 · " + ((design.artboards || []).length) + " 个画板";
  }

  function wbImportProjectName(name) {
    var base = String(name || "导入项目").trim().slice(0, 60) || "导入项目";
    var used = {};
    wbProjects.forEach(function (project) { used[project.name] = true; });
    if (!used[base]) return base;
    var index = 2;
    while (used[base + " " + index]) index += 1;
    return base + " " + index;
  }

  async function wbCreateImportedProject(name, folder) {
    var online = Boolean(window.YTCloud && window.YTCloud.status().online);
    if (!online) throw new Error("批量导入需要先登录服务端");
    var id = "import-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    var project = {
      id: id,
      name: wbImportProjectName(name),
      type: "project",
      folder: folder || (wbState.folder !== "all" ? wbState.folder : "all"),
      cover: "phone",
      teamId: state.teamId || "",
      creator: "我",
      updated: "刚刚",
      updatedRank: 999,
      openedRank: 999,
      createdRank: 999,
      demo: false,
      created: true
    };
    wbProjects.unshift(project);
    window.WB_PROJECTS = wbProjects;
    renderWbCards();
    wbSaveStoredProjects();
    var saved = await window.YTCloud.saveProject(project);
    if (!saved) throw new Error("项目创建失败，可能没有权限或服务端未连接");
    project.cloud = true;
    return project;
  }

  function wbBlobDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function wbImageSize(src) {
    return new Promise(function (resolve) {
      var image = new Image();
      image.onload = function () { resolve({ width: image.naturalWidth || 0, height: image.naturalHeight || 0 }); };
      image.onerror = function () { resolve({ width: 0, height: 0 }); };
      image.src = src;
    });
  }

  async function wbLanhuPreview(imageUrl, cookie) {
    if (!imageUrl) return { src: "", width: 0, height: 0 };
    var blob = await window.YTCloud.lanhuImage(imageUrl, cookie, "cover");
    if (!blob || !/^image\//.test(blob.type || "")) throw new Error("预览图读取失败");
    var src = await wbBlobDataUrl(blob);
    var size = await wbImageSize(src);
    return { src: src, width: size.width, height: size.height };
  }

  async function wbReadLanhuProject(url, cookie, onProgress) {
    window.LANHU.parseLink(url);
    var payload = await window.YTCloud.lanhuProject(url, cookie);
    var designs = (payload && payload.designs || []);
    if (!designs.length) throw new Error("这个蓝湖项目里还没有设计图");
    var prepared = [];
    /* The preview pictures are nearly all of a design's size: stop before the design
     would grow past what can be saved, and say how many were left out. */
    var budget = window.LANHU.importBudget();
    var pictureChars = 0;
    var held = 0;
    for (var i = 0; i < designs.length; i += 1) {
      var meta = designs[i];
      if (pictureChars >= budget) {
        held = designs.length - i;
        break;
      }
      if (onProgress) onProgress(i, designs.length, "读取「" + (meta.name || "设计图") + "」");
      var detail = null;
      var failure = "";
      try {
        detail = await window.YTCloud.lanhuDesign(url, cookie, meta.id);
      } catch (error) {
        failure = (error && error.message) || "读取失败";
      }
      var image = "";
      var size = { width: 0, height: 0 };
      var imageUrl = meta.url || (detail && detail.imageUrl) || "";
      if (imageUrl) {
        try {
          var preview = await wbLanhuPreview(imageUrl, cookie);
          image = preview.src;
          size = { width: preview.width, height: preview.height };
        } catch (error) { /* keep the schema-only row */ }
      }
      prepared.push({
        meta: {
          id: meta.id,
          name: meta.name,
          width: meta.width,
          height: meta.height,
          page: payload.project && payload.project.name || "",
          updatedAt: meta.updatedAt || "",
          sectorId: meta.sectorId || "",
          sectorName: meta.sectorName || "",
          sectorParentId: meta.sectorParentId || "",
          sectorOrder: Number(meta.sectorOrder || 0)
        },
        schema: (detail && detail.schema) || null,
        image: image,
        previewUrl: imageUrl,
        imageWidth: size.width,
        imageHeight: size.height,
        error: failure
      });
      pictureChars += image.length;
      await new Promise(function (resolve) { setTimeout(resolve, 320); });
    }
    var failed = prepared.filter(function (item) { return item.error; });
    if (failed.length >= prepared.length) throw new Error("没有读到任何设计图图层：" + failed[0].error);
    var design = window.LANHU.toDesign(payload.project, prepared.map(function (item) {
      return {
        meta: item.meta,
        schema: item.schema,
        image: item.image,
        previewUrl: item.previewUrl,
        imageWidth: item.imageWidth,
        imageHeight: item.imageHeight
      };
    }), { url: url, sectors: payload.sectors || [] });
    if (payload.truncated) design.warnings += "；项目里还有 " + payload.truncated + " 张设计图，超出单次导入上限，本次只导入前 " + designs.length + " 张";
    if (held) design.warnings += "；设计稿体积已达上限，还有 " + held + " 张设计图未导入";
    if (failed.length) design.warnings += "；" + failed.length + " 张图层读取失败，只保留了预览";
    return { project: payload.project, design: design };
  }

  async function wbImportFileItem(item) {
    item.message = "解析文件…";
    wbRenderImportQueue();
    var design = await window.DI.parseFile(item.file, function (step) {
      item.message = step || "解析文件…";
      wbRenderImportQueue();
    });
    var project = await wbEnsureImportProject("", item.projectName);
    design.projectId = project.id;
    item.message = "保存中…";
    wbRenderImportQueue();
    await wbSaveImportedDesign(project.id, design);
    project.cloud = true;
    item.message = "完成 · " + ((design.artboards || []).length) + " 个画板";
  }

  async function wbImportLanhuItem(item) {
    var data = await wbReadLanhuProject(item.url, wbImportState.cookie, function (done, total, step) {
      item.message = step + " " + (done + 1) + " / " + total;
      wbRenderImportQueue();
    });
    var keyMatch = /[?&]pid=([^&]+)/.exec(item.url);
    var projectKey = "lanhu:" + (keyMatch ? decodeURIComponent(keyMatch[1]) : item.url);
    var project = await wbEnsureImportProject(projectKey, data.project && data.project.name || item.name, item.folderPath);
    data.design.projectId = project.id;
    item.message = "保存中…";
    wbRenderImportQueue();
    await wbSaveImportedDesign(project.id, data.design);
    project.cloud = true;
    item.message = "完成 · " + ((data.design.artboards || []).length) + " 个画板";
  }

  async function wbRunImportQueue() {
    if (wbImportState.running) return;
    var pending = wbImportState.queue.filter(function (item) {
      return item.status === "pending" || item.status === "error";
    });
    if (!pending.length) {
      wbImportError("队列里没有待导入项");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      wbImportError("批量导入需要先登录服务端");
      return;
    }
    var cookie = ($("wbImportCookie") && $("wbImportCookie").value || "").trim();
    if (cookie) wbImportState.cookie = cookie;
    var figmaToken = ($("wbFigmaToken") && $("wbFigmaToken").value || "").trim();
    if (figmaToken) wbImportState.figmaToken = figmaToken;
    var button = $("wbImportStart");
    if (button) { button.disabled = true; button.textContent = "导入中…"; }
    wbImportState.running = true;
    wbImportState.projectIds = {};
    wbImportState.folderIds = {};
    wbImportError("");
    var done = 0;
    var failed = 0;
    for (var i = 0; i < wbImportState.queue.length; i += 1) {
      var item = wbImportState.queue[i];
      if (item.status !== "pending" && item.status !== "error") continue;
      item.status = "running";
      item.message = "准备中…";
      wbRenderImportQueue();
      try {
        if (item.kind === "file") await wbImportFileItem(item);
        else if (item.kind === "figma") await wbImportFigmaItem(item);
        else await wbImportLanhuItem(item);
        item.status = "done";
        done += 1;
      } catch (error) {
        item.status = "error";
        item.message = (error && error.message) || "导入失败";
        failed += 1;
      }
      wbRenderImportQueue();
      await pullCloudProjects().catch(function () { /* the next import can retry */ });
    }
    wbImportState.running = false;
    if (button) button.textContent = "开始导入";
    wbRenderImportQueue();
    showWbToast("批量导入完成：成功 " + done + "，失败 " + failed);
  }

  function maskWbAccount(account) {
    if (!account) {
      return "demo@lantu.example";
    }
    if (/^1[3-9]\d{9}$/.test(account)) {
      return account.slice(0, 3) + "****" + account.slice(-4);
    }
    return account;
  }

  /* ------------------------------------------------------------------ *
   * Optional server: accounts, projects and source files in SQLite       *
   * ------------------------------------------------------------------ */

  var cloudInitStarted = false;
  var cloudLastStatus = { online: false, checking: false, base: "", user: null, health: null, error: "" };

  function cloudShortBase(base) {
    try {
      return new URL(base).host;
    } catch (error) {
      return base || "";
    }
  }

  function cloudByteLabel(bytes) {
    if (!bytes) return "0 B";
    if (bytes > 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + " GB";
    if (bytes > 1024 * 1024) return Math.round(bytes / (1024 * 1024)) + " MB";
    if (bytes > 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  function refreshCloudUi() {
    if (!window.YTCloud) return;
    var status = window.YTCloud.status();
    cloudLastStatus = status;

    var chip = $("wbCloudChip");
    if (chip) {
      chip.classList.toggle("is-online", status.online);
      chip.classList.toggle("is-checking", status.checking);
      var label = status.online ? "云端" : status.checking ? "连接中" : "本地";
      var span = chip.querySelector("span");
      if (span) span.textContent = label;
      chip.setAttribute("title", status.online
        ? "已连接服务端 " + cloudShortBase(status.base)
        : "本地模式：账号、项目和设计稿只保存在这台电脑");
    }

    var row = $("wbCloudRow");
    if (row) {
      row.classList.toggle("is-online", status.online);
      var rowText = row.querySelector(".wb-cloud-row-text");
      if (rowText) rowText.textContent = status.online ? "服务端 · 已连接" : "服务端 · 本地存储";
    }

    var stateBox = $("wbCloudState");
    if (stateBox) {
      stateBox.classList.toggle("is-online", status.online);
      var title = $("wbCloudStateTitle");
      var text = $("wbCloudStateText");
      if (title) title.textContent = status.online ? "已连接服务端" : status.checking ? "正在连接…" : "本地模式";
      if (text) {
        text.textContent = status.online
          ? "账号、项目、原始设计文件、评论和分享链接都保存在服务端（" + cloudShortBase(status.base) + "）。"
          : "账号、项目和设计稿只保存在这台电脑的浏览器里；填写地址连接服务端后可跨设备使用。";
      }
    }

    /* The server names its database, storage and counts only to a signed-in
       session; until then there is nothing true to show here. */
    var told = status.online && status.health && status.health.database;
    var facts = $("wbCloudFacts");
    if (facts) {
      facts.hidden = !told;
    }
    if (told) {
      var health = status.health;
      var counts = (health.database && health.database.counts) || {};
      $("wbCloudDb").textContent = "SQLite · " + ((health.database && health.database.path) || "lantu.sqlite");
      $("wbCloudStorage").textContent = health.storage
        ? (health.storage.driver === "s3"
          ? "S3 / OSS · " + (health.storage.bucket || "bucket")
          : "本机磁盘 · " + (health.storage.root ? health.storage.root.split(/[\\/]/).pop() : "files"))
        : "-";
      $("wbCloudProjects").textContent = String(counts.projects == null ? "-" : counts.projects) + " 个";
      $("wbCloudFiles").textContent = String(counts.files == null ? "-" : counts.files) + " 个";
    }

    var input = $("wbCloudUrl");
    if (input && document.activeElement !== input) {
      input.value = status.base || "";
    }
    var forget = $("wbCloudForget");
    if (forget) forget.hidden = !status.base;
    var error = $("wbCloudError");
    if (error) {
      var message = status.error && !status.online ? status.error : "";
      error.hidden = !message;
      error.textContent = message;
    }

    /* When the recycle bin is on screen, follow the connection state. */
    var trash = $("wbTrash");
    if (trash && !trash.hidden) {
      if (!status.online) {
        trashState.loaded = false;
        trashState.projects = [];
        renderTrash();
      } else if (!trashState.loaded && !trashState.loading) {
        loadTrash();
      }
    }
  }

  function wbMergeCloudProjects(list) {
    if (!Array.isArray(list)) return;
    var changed = false;
    var seen = {};
    list.forEach(function (project) {
      if (!project || !project.id) return;
      seen[project.id] = true;
      var folder = project.folder || "all";
      var existing = wbProjects.filter(function (item) { return item.id === project.id; })[0];
      if (existing) {
        existing.name = project.name || existing.name;
        existing.type = project.type || existing.type;
        existing.folder = folder;
        existing.cover = project.cover || existing.cover;
        existing.teamId = project.teamId || existing.teamId || "";
        existing.cloud = true;
        if (project.starred !== undefined) existing.starred = Boolean(project.starred);
        existing.serverFiles = project.files || 0;
        existing.serverBoards = project.boards || 0;
        existing.updated = "云端更新";
        changed = true;
      } else {
        wbProjects.unshift({
          id: project.id,
          name: project.name || "未命名项目",
          type: project.type || "project",
          folder: folder,
          cover: project.cover || "phone",
          creator: "云端",
          updated: "云端",
          updatedRank: 2,
          openedRank: 2,
          createdRank: 2,
          demo: false,
          starred: Boolean(project.starred),
          cloud: true,
          teamId: project.teamId || "",
          serverFiles: project.files || 0,
          serverBoards: project.boards || 0
        });
        changed = true;
      }
    });
    /* Losing access to a project (or it being deleted) removes it from the
       workbench; browser-only projects stay where they are. */
    for (var i = wbProjects.length - 1; i >= 0; i -= 1) {
      if (wbProjects[i].cloud && !seen[wbProjects[i].id]) {
        wbProjects.splice(i, 1);
        changed = true;
      }
    }
    window.WB_PROJECTS = wbProjects;
    state.cloudReady = true;
    if (changed) {
      wbSaveStoredProjects();
      renderWbCards();
      renderWbTree();
      /* an open project page takes its name and its folder from this list */
      document.dispatchEvent(new CustomEvent("yt-projects"));
    } else {
      renderWbOnboarding();
    }
  }

  function pullCloudProjects() {
    return window.YTCloud.pullProjects().then(function (list) {
      wbMergeCloudProjects(list);
      refreshCloudUi();
      return list;
    });
  }

  function initCloud() {
    if (!window.YTCloud) return;
    var account = state.account || readSavedAccount();
    if (!account) {
      state.cloudReady = true;
      window.YTCloud.probe().then(refreshCloudUi).catch(refreshCloudUi);
      return;
    }
    if (cloudInitStarted) return;
    cloudInitStarted = true;
    state.cloudReady = !wbCloudSession();
    renderWbCards();
    renderWbTree();
    window.YTCloud.onChange(refreshCloudUi);
    window.YTCloud.probe().then(function (online) {
      refreshCloudUi();
      if (!online) {
        state.cloudReady = true;
        renderWbCards();
        renderWbTree();
        return null;
      }
      return window.YTCloud.signIn(account).then(function (user) {
        if (!user) {
          if (cloudPageLeaving) return null;
          state.signedIn = false;
          state.sessionExpired = true;
          clearSavedAccount();
          state.account = "";
          if (window.YTCloud && window.YTCloud.signOut) window.YTCloud.signOut();
          cloudInitStarted = false;
          go("/main/home?scene=password&account=" + encodeURIComponent(account));
          return null;
        }
        return cloudSignedIn();
      });
    }).catch(function () {
      state.cloudReady = true;
      refreshCloudUi();
      renderWbCards();
      renderWbTree();
    });
  }

  /* What a start with the server within reach does once it has the account: the
     notifications, then the teams, the projects and the folders. A call while
     one is on its way is answered by that one. */
  var cloudSignedInRun = null;
  function cloudSignedIn() {
    if (cloudSignedInRun) return cloudSignedInRun;
    cloudSignedInRun = Promise.resolve().then(function () {
      startNotifications();
      return wbLoadTeams();
    }).then(function () {
      return pullCloudProjects();
    }).then(function () {
      return wbLoadFolders();
    }).then(function (result) {
      cloudSignedInRun = null;
      return result;
    }, function (error) {
      cloudSignedInRun = null;
      throw error;
    });
    return cloudSignedInRun;
  }

  /* The first check of the server at start can fail while the server is only
     busy; without another ask the app would stay in local mode until someone
     pressed connect. A stretch out of reach is asked again a few times, and
     coming back to the tab or to the network is another moment to ask. When the
     server answers at last, the sign-in that a failed start left out is made up;
     an open project page hears of it and reads its designs again. */
  var CLOUD_RETRY_AT = [3000, 13000, 43000];
  var cloudRetryTimer = 0;
  var cloudRetryNext = 0;
  var cloudOutageAt = 0;
  var cloudResumeTimer = 0;
  var cloudResuming = false;

  /* Set from the moment the page is on its way out (a refresh, a closing tab)
     until it is shown again. The asks it still has on their way come to
     nothing then, which is no answer about the saved session: to clear it for
     that would send the person back to the password step for a refresh made
     while the account was being checked again. */
  var cloudPageLeaving = false;

  /* An account that was signed in on this browser; the one typed on the
     password step is not saved, and nothing is to be made up for it. */
  function cloudAccountSaved() {
    return Boolean(readSavedAccount());
  }

  function retryCloud(minAge) {
    if (!window.YTCloud || !cloudAccountSaved()) return;
    var status = window.YTCloud.status();
    /* nothing to ask where no server is set, and none while a check is on its way */
    if (status.online || status.checking || !status.base) return;
    if (minAge && Date.now() - (status.lastCheck || 0) < minAge) return;
    window.YTCloud.probe().catch(function () { /* still out of reach */ });
  }

  /* The retries are set out from the moment the server went out of reach: a
     check that fails in between, as opening a project does, neither uses one up
     nor moves the next one. */
  function scheduleCloudRetry() {
    if (cloudRetryTimer || cloudRetryNext >= CLOUD_RETRY_AT.length) return;
    var wait = CLOUD_RETRY_AT[cloudRetryNext] - (Date.now() - cloudOutageAt);
    cloudRetryTimer = window.setTimeout(function () {
      cloudRetryTimer = 0;
      cloudRetryNext += 1;
      retryCloud(0);
    }, Math.max(0, wait));
  }

  function onCloudStatus(status) {
    if (status.online) {
      window.clearTimeout(cloudRetryTimer);
      cloudRetryTimer = 0;
      cloudRetryNext = 0;
      cloudOutageAt = 0;
      /* start and the connect button sign in right after a check of their own,
         and have the answer by now when the server is quick */
      window.clearTimeout(cloudResumeTimer);
      cloudResumeTimer = window.setTimeout(resumeCloud, 300);
      return;
    }
    if (status.checking) return;
    if (!cloudAccountSaved() || !status.base) return;
    if (!cloudOutageAt) {
      cloudOutageAt = Date.now();
      cloudRetryNext = 0;
    }
    scheduleCloudRetry();
  }

  function resumeCloud() {
    cloudResumeTimer = 0;
    if (cloudResuming || !window.YTCloud) return;
    var account = cloudAccountSaved() ? readSavedAccount() : "";
    var status = window.YTCloud.status();
    /* nothing saved, or someone has signed in already */
    if (!account || !status.online || status.checking || status.user) return;
    cloudResuming = true;
    window.YTCloud.signIn(account).then(function (user) {
      if (user) return cloudSignedIn();
      if (!window.YTCloud.status().online) return null;
      if (cloudPageLeaving) return null;
      /* the server is there and does not know the saved session: what a start
         does with it */
      state.signedIn = false;
      state.sessionExpired = true;
      clearSavedAccount();
      state.account = "";
      if (window.YTCloud.signOut) window.YTCloud.signOut();
      cloudInitStarted = false;
      go("/main/home?scene=password&account=" + encodeURIComponent(account));
      return null;
    }).catch(function () {
      /* the server went away again; the next check picks it up */
    }).then(function () {
      cloudResuming = false;
      state.cloudReady = true;
      refreshCloudUi();
      renderWbCards();
      renderWbTree();
    });
  }

  function initCloudRetry() {
    window.addEventListener("pagehide", function () { cloudPageLeaving = true; });
    window.addEventListener("pageshow", function () { cloudPageLeaving = false; });
    if (!window.YTCloud || !window.YTCloud.onChange) return;
    window.YTCloud.onChange(onCloudStatus);
    window.addEventListener("online", function () { retryCloud(5000); });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) retryCloud(5000);
    });
  }

  /* Teammates' comments and new versions are pushed over one event stream, shown
     as a toast; the workbench list refreshes itself the next time it is opened. */
  function liveMessage(event) {
    var payload = event && event.payload ? event.payload : {};
    var who = payload.by || "同事";
    if (event.kind === "comment.created") {
      return who + " 评论了「" + (payload.projectName || "项目") + "」：" + (payload.excerpt || "");
    }
    if (event.kind === "design.saved") {
      return who + " 在「" + (payload.projectName || "项目") + "」上传了新的设计稿";
    }
    if (event.kind === "version.restored") {
      return who + " 把「" + (payload.projectName || "项目") + "」恢复到版本 " + payload.version;
    }
    if (event.kind === "comment.status") {
      var statusAction = payload.status === "approved" ? "通过了" : payload.status === "resolved" ? "解决了" : "重新打开了";
      return who + " " + statusAction + "「" + (payload.projectName || "项目") + "」的评论";
    }
    return who + " 有新动态";
  }

  function startNotifications() {
    if (!window.YTCloud || !window.YTCloud.openEvents) return;
    window.YTCloud.openEvents(function (event) {
      showWbToast(liveMessage(event));
      try {
        document.dispatchEvent(new CustomEvent("yt-notification", { detail: event }));
      } catch (error) {
        /* the toast still carries the message */
      }
    });
    if (typeof wbLoadNotifications === "function") wbLoadNotifications();
  }

  function stopNotifications() {
    if (window.YTCloud && window.YTCloud.closeEvents) window.YTCloud.closeEvents();
  }

  /* ------------------------------------------------------------------ *
   * Recycle bin                                                         *
   * ------------------------------------------------------------------ */

  var trashState = {
    projects: [],
    retention: 30,
    query: "",
    from: "",
    to: "",
    loading: false,
    loaded: false
  };

  function trashPad(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function trashDay(value) {
    if (!value) return "-";
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value).slice(0, 10).replace(/-/g, "/");
    return date.getFullYear() + "/" + trashPad(date.getMonth() + 1) + "/" + trashPad(date.getDate());
  }

  function trashVisibleProjects() {
    var query = trashState.query.trim().toLowerCase();
    return trashState.projects.filter(function (project) {
      var deleted = project.deletedAt ? String(project.deletedAt).slice(0, 10) : "";
      if (trashState.from && deleted && deleted < trashState.from) return false;
      if (trashState.to && deleted && deleted > trashState.to) return false;
      if (query && String(project.name || "").toLowerCase().indexOf(query) === -1) return false;
      return true;
    });
  }

  function trashActions(project) {
    var id = wbEscape(project.id);
    return '<button type="button" class="trash-action" data-restore="' + id + '">恢复</button>' +
      '<button type="button" class="trash-action is-danger" data-purge="' + id + '">彻底删除</button>';
  }

  function trashRow(project) {
    var name = wbEscape(project.name || "未命名项目");
    var type = WB_TYPE_LABEL[project.type] || "设计项目";
    var remark = wbFolderName(project.folder);
    var deletedAt = trashDay(project.deletedAt);
    var days = Number(project.daysLeft == null ? trashState.retention : project.daysLeft);
    var operator = String(project.deletedBy || "团队");
    var initial = operator.slice(0, 1) || "团";
    var countdown = '<span class="trash-countdown' + (days <= 3 ? " is-urgent" : "") + '">' + days + "天</span>";
    return '<div class="trash-row" role="row" data-id="' + wbEscape(project.id) + '">' +
      '<div class="trash-td col-name" role="cell"><span class="trash-file-ico">' + wbIcon(project.type, 20) + '</span><span class="trash-file-name">' + name + "</span></div>" +
      '<div class="trash-td col-type" role="cell">' + type + "</div>" +
      '<div class="trash-td col-remark" role="cell">' + wbEscape(remark) + "</div>" +
      '<div class="trash-td col-time" role="cell">' + deletedAt + "</div>" +
      '<div class="trash-td col-count" role="cell">' + countdown + "</div>" +
      '<div class="trash-td col-operator" role="cell"><span class="trash-avatar" aria-hidden="true">' + wbEscape(initial) + '</span><span class="trash-operator-name">' + wbEscape(operator) + "</span></div>" +
      '<div class="trash-td col-actions" role="cell">' + trashActions(project) + "</div>" +
      '<div class="trash-mobile-meta" role="cell">' +
        "<span>" + type + '</span><span class="trash-meta-dot">·</span>' +
        "<span>" + wbEscape(remark) + '</span><span class="trash-meta-dot">·</span>' +
        "<span>" + deletedAt + "</span>" + countdown +
        '<span class="trash-meta-operator"><span class="trash-avatar trash-avatar-xs" aria-hidden="true">' + wbEscape(initial) + "</span>" + wbEscape(operator) + "</span>" +
        '<span class="trash-meta-actions">' + trashActions(project) + "</span>" +
      "</div>" +
    "</div>";
  }

  function renderTrash() {
    var rows = $("trashRows");
    var empty = $("trashEmpty");
    var offline = $("trashOffline");
    if (!rows) return;
    var status = window.YTCloud ? window.YTCloud.status() : { online: false };
    if (!status.online) {
      rows.innerHTML = "";
      if (empty) empty.hidden = true;
      if (offline) {
        offline.hidden = false;
        if ($("trashOfflineText")) $("trashOfflineText").textContent = "回收站需要连接服务端";
      }
      return;
    }
    if (offline) offline.hidden = true;
    var list = trashVisibleProjects();
    rows.innerHTML = list.map(trashRow).join("");
    if (empty) empty.hidden = list.length > 0 || trashState.loading;
  }

  function loadTrash() {
    var rows = $("trashRows");
    if (!rows) return;
    var status = window.YTCloud ? window.YTCloud.status() : { online: false };
    if (!status.online) {
      trashState.projects = [];
      renderTrash();
      return;
    }
    trashState.loading = true;
    if (!trashState.projects.length) {
      rows.innerHTML = '<div class="trash-loading">正在读取回收站…</div>';
    }
    window.YTCloud.listTrash().then(function (payload) {
      trashState.loading = false;
      trashState.loaded = true;
      trashState.projects = (payload && payload.projects) || [];
      trashState.retention = (payload && payload.retentionDays) || 30;
      if ($("trashRetention")) $("trashRetention").textContent = trashState.retention;
      renderTrash();
    }).catch(function (error) {
      trashState.loading = false;
      trashState.projects = [];
      renderTrash();
      showWbToast((error && error.message) || "回收站读取失败");
    });
  }

  function findTrashProject(id) {
    for (var i = 0; i < trashState.projects.length; i += 1) {
      if (trashState.projects[i].id === id) return trashState.projects[i];
    }
    return null;
  }

  function restoreTrashProject(id) {
    var project = findTrashProject(id);
    if (!window.YTCloud) return;
    window.YTCloud.restoreProject(id).then(function () {
      showWbToast("已恢复「" + ((project && project.name) || "项目") + "」");
      trashState.projects = trashState.projects.filter(function (item) { return item.id !== id; });
      renderTrash();
      pullCloudProjects();
    }).catch(function (error) {
      showWbToast((error && error.message) || "恢复失败");
    });
  }

  function purgeTrashProject(id) {
    var project = findTrashProject(id);
    var name = (project && project.name) || "项目";
    if (!window.confirm("彻底删除「" + name + "」？删除后无法恢复。")) return;
    window.YTCloud.purgeProject(id).then(function (payload) {
      showWbToast("已彻底删除「" + name + "」" + (payload && payload.removedBlobs ? "（清理 " + payload.removedBlobs + " 个文件）" : ""));
      trashState.projects = trashState.projects.filter(function (item) { return item.id !== id; });
      renderTrash();
    }).catch(function (error) {
      showWbToast((error && error.message) || "删除失败");
    });
  }

  /* ------------------------------------------------------------------ *
   * Team admin                                                          *
   * ------------------------------------------------------------------ */

  var ADMIN_TITLES = {
    members: "成员管理",
    groups: "用户组管理",
    seats: "席位管理",
    approvals: "成员加入审批",
    settings: "团队设置",
    access: "项目访问",
    audit: "系统审计",
    metrics: "运行监控"
  };
  var ADMIN_ROLE_LABEL = { owner: "所有者", admin: "管理员", member: "成员", viewer: "只读" };
  var ADMIN_ROLE_RANK = { owner: 3, admin: 2, member: 1, viewer: 0 };
  var ADMIN_PAGE_SIZE = 20;

  var adminState = {
    teamId: "",
    preferredTeamId: "",
    team: null,
    me: null,
    members: [],
    invites: [],
    joinLinks: [],
    groups: [],
    page: "members",
    loading: false,
    memberQuery: "",
    memberRole: "all",
    memberGroup: "all",
    memberPage: 1,
    selectedMembers: {},
    seatTab: "all",
    seatQuery: "",
    seatPage: 1,
    approvalTab: "pending",
    approvalQuery: "",
    approvals: [],
    selectedRequests: {},
    pendingCount: 0,
    groupQuery: "",
    groupPage: 1,
    access: { members: [], projects: [] },
    accessQuery: "",
    accessRole: "all",
    accessSelectMode: false,
    accessSelected: {},
    audit: [],
    auditActors: [],
    auditProjects: [],
    auditActor: "",
    auditProject: "",
    auditKind: "",
    auditFrom: "",
    auditTo: "",
    auditOffset: 0,
    auditTotal: 0,
    auditHasMore: false,
    auditLoading: false,
    auditLoaded: false,
    toastTimer: null
  };

  function admEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function admInitial(name) {
    var text = String(name || "").trim();
    return (text ? text.charAt(0) : "云").toUpperCase();
  }

  function admMask(account) {
    var text = String(account || "");
    if (/^1\d{10}$/.test(text)) return text.slice(0, 3) + "****" + text.slice(7);
    return text;
  }

  function admDate(value, short) {
    if (!value) return "-";
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value).slice(0, 10);
    var month = date.getMonth() + 1;
    var day = date.getDate();
    if (short) return (month < 10 ? "0" + month : month) + "-" + (day < 10 ? "0" + day : day);
    return date.getFullYear() + "-" + (month < 10 ? "0" + month : month) + "-" + (day < 10 ? "0" + day : day);
  }

  function admRole(role) {
    return ADMIN_ROLE_LABEL[role] || role || "-";
  }

  function admRank(role) {
    return ADMIN_ROLE_RANK[role] == null ? -1 : ADMIN_ROLE_RANK[role];
  }

  function admCanManage(member) {
    if (!adminState.team || !adminState.me || !member) return false;
    var myRole = adminState.team.role;
    if (myRole === "owner") return member.role !== "owner" && member.userId !== adminState.me.id;
    if (myRole === "admin") return admRank(member.role) > 0 && admRank(member.role) < admRank("admin");
    return false;
  }

  function admToast(message) {
    var toast = $("admToast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    if (adminState.toastTimer) window.clearTimeout(adminState.toastTimer);
    adminState.toastTimer = window.setTimeout(function () {
      toast.hidden = true;
    }, 3200);
  }

  function admShowOffline(message) {
    var offline = $("admOffline");
    var loading = $("admLoading");
    if (loading) loading.hidden = true;
    document.querySelectorAll("#adminPage [data-admin-view]").forEach(function (section) {
      section.hidden = true;
    });
    if (offline) {
      offline.hidden = false;
      $("admOfflineText").textContent = message;
    }
  }

  function admRenderNav() {
    var page = adminState.page;
    document.querySelectorAll("#adminPage [data-admin-page]").forEach(function (button) {
      var active = button.getAttribute("data-admin-page") === page;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("#adminPage [data-admin-view]").forEach(function (section) {
      section.hidden = section.getAttribute("data-admin-view") !== page;
    });
    $("admOffline").hidden = true;
    document.title = (ADMIN_TITLES[page] || "团队管理") + " - 团队管理";
  }

  function admRenderIdentity() {
    var team = adminState.team || { name: "蓝兔团队" };
    var me = adminState.me || {};
    $("admTeamName").textContent = team.name;
    $("admSettingsName").textContent = team.name;
    $("admAvatar").textContent = admInitial(me.name || me.account);
    $("admAvatar").setAttribute("title", me.account || "");
    var auditNav = document.querySelector('#adminPage [data-admin-page="audit"]');
    if (auditNav) auditNav.hidden = !(team.role === "owner" || team.role === "admin");
    if (auditNav && auditNav.hidden && adminState.page === "audit") adminState.page = "members";
    var metricsNav = document.querySelector('#adminPage [data-admin-page="metrics"]');
    if (metricsNav) metricsNav.hidden = !(team.role === "owner" || team.role === "admin");
    if (metricsNav && metricsNav.hidden && adminState.page === "metrics") adminState.page = "members";
  }

  function admOffline(message) {
    adminState.loading = false;
    admShowOffline(message || "管理后台需要连接服务端并登录。");
  }

  function admApplyData(results) {
    adminState.team = results[0];
    adminState.members = results[1] || [];
    adminState.invites = results[2] || [];
    adminState.groups = results[3] || [];
    adminState.joinLinks = results[4] || [];
    $("admLoading").hidden = true;
    $("admOffline").hidden = true;
    admRenderIdentity();
    admRenderPage();
  }

  function admReload() {
    var cloud = window.YTCloud;
    var teamId = adminState.teamId;
    return Promise.all([
      cloud.team(teamId),
      cloud.teamMembers(teamId),
      cloud.teamInvites(teamId),
      cloud.listGroups(teamId),
      cloud.listJoinLinks(teamId).then(function (payload) { return (payload && payload.links) || []; }).catch(function () { return []; })
    ]).then(admApplyData);
  }

  function ensureAdmin() {
    var cloud = window.YTCloud;
    var loading = $("admLoading");
    if (!cloud) {
      admOffline("云端脚本没有加载，刷新页面后再试。");
      return;
    }
    var token = "";
    try {
      token = window.localStorage.getItem("yt_cloud_token") || "";
    } catch (error) {
      token = "";
    }
    if (!token) {
      admOffline("请先在主页连接服务端并登录，再打开团队管理。");
      return;
    }
    if (adminState.loading) return;
    adminState.loading = true;
    if (loading) loading.hidden = false;
    admRenderNav();
    function reachable(retry) {
      return cloud.probe({ force: true }).then(function (online) {
        if (online) return true;
        if (retry) return false;
        return new Promise(function (resolve) {
          window.setTimeout(function () { resolve(reachable(true)); }, 500);
        });
      });
    }
    reachable(false).then(function (online) {
      if (!online) throw new Error("服务端没有响应，请检查地址与网络。");
      return cloud.me();
    }).then(function (payload) {
      var teams = (payload && payload.teams) || [];
      if (!teams.length) throw new Error("这个账号还没有加入团队。");
      var preferred = teams.filter(function (team) { return team.id === adminState.preferredTeamId; })[0];
      adminState.teamId = (preferred || teams[0]).id;
      adminState.me = payload.user;
      return admReload();
    }).then(function () {
      adminState.loading = false;
    }).catch(function (error) {
      adminState.loading = false;
      admShowOffline((error && error.message) || "读取团队信息失败。");
    });
  }

  function admRenderPage() {
    admRenderNav();
    if (adminState.page === "members") renderAdminMembers();
    else if (adminState.page === "groups") renderAdminGroups();
    else if (adminState.page === "seats") renderAdminSeats();
    else if (adminState.page === "approvals") loadAdminApprovals();
    else if (adminState.page === "settings") renderAdminSettings();
    else if (adminState.page === "access") loadAdminAccess();
    else if (adminState.page === "audit") admLoadAudit(false);
    else if (adminState.page === "metrics") admLoadMetrics();
  }

  function admPager(list, page, attr) {
    var pages = Math.max(1, Math.ceil(list.length / ADMIN_PAGE_SIZE));
    var current = Math.min(Math.max(1, page), pages);
    var start = (current - 1) * ADMIN_PAGE_SIZE;
    var items = list.slice(start, start + ADMIN_PAGE_SIZE);
    var buttons = ['<button class="page-btn" type="button" data-' + attr + '-prev aria-label="上一页"' + (current <= 1 ? " disabled" : "") + ">‹</button>"];
    var first = Math.max(1, current - 2);
    var last = Math.min(pages, first + 4);
    first = Math.max(1, last - 4);
    for (var n = first; n <= last; n += 1) {
      buttons.push('<button class="page-btn' + (n === current ? " is-current" : "") + '" type="button" data-' + attr + '-page="' + n + '"' + (n === current ? ' aria-current="page"' : "") + ">" + n + "</button>");
    }
    buttons.push('<button class="page-btn" type="button" data-' + attr + '-next aria-label="下一页"' + (current >= pages ? " disabled" : "") + ">›</button>");
    buttons.push('<button class="page-size" type="button" aria-label="每页条数"><span>20 条/页</span><svg width="10" height="7" aria-hidden="true"><use href="#i-adm-chevron"/></svg></button>');
    return {
      page: current,
      pages: pages,
      items: items,
      total: list.length,
      html: buttons.join(""),
      count: list.length
        ? "当前显示 " + (start + 1) + "-" + (start + items.length) + " 条数据，共 " + list.length + " 条"
        : "当前显示 0 条数据"
    };
  }

  function admFilteredMembers() {
    var query = adminState.memberQuery.trim().toLowerCase();
    var groupName = adminState.memberGroup;
    return adminState.members.filter(function (member) {
      if (query) {
        var haystack = String(member.name || "") + " " + String(member.account || "");
        if (haystack.toLowerCase().indexOf(query) === -1) return false;
      }
      if (adminState.memberRole !== "all" && member.role !== adminState.memberRole) return false;
      if (groupName !== "all") {
        if (groupName === "none") {
          if (member.groups && member.groups.length) return false;
        } else {
          var group = adminState.groups.filter(function (item) { return item.id === groupName; })[0];
          if (!group || (member.groups || []).indexOf(group.name) === -1) return false;
        }
      }
      return true;
    });
  }

  function admMemberRow(member) {
    var mine = adminState.me && member.userId === adminState.me.id;
    var groups = (member.groups || []).filter(Boolean);
    var actions = admCanManage(member)
      ? '<button class="dots-btn" type="button" aria-label="成员操作" data-adm-member-menu="' + admEsc(member.userId) + '"><svg width="18" height="18" aria-hidden="true"><use href="#i-adm-dots"/></svg></button>'
      : "";
    return '<tr data-admin-member="' + admEsc(member.userId) + '">' +
      '<td class="col-check"><div class="cell"><label class="check"><input type="checkbox" data-adm-select="' + admEsc(member.userId) + '"' + (adminState.selectedMembers[member.userId] ? " checked" : "") + ' aria-label="选择' + admEsc(member.name) + '"><span></span></label></div></td>' +
      '<td><div class="cell cell-name"><div class="person"><span class="person-avatar" aria-hidden="true">' + admEsc(admInitial(member.name)) + '</span><div class="person-text"><div class="person-name"><strong class="name-text">' + admEsc(member.name || member.account) + "</strong>" + (mine ? '<span class="me-badge">我</span>' : "") + '</div><div class="person-email">' + admEsc(admMask(member.account)) + "</div></div></div></div></td>" +
      '<td class="col-group"><div class="cell">' + (groups.length ? admEsc(groups.join("、")) : "未分组") + "</div></td>" +
      '<td class="col-time"><div class="cell">' + admEsc(admDate(member.lastSeenAt || member.joinedAt)) + "</div></td>" +
      '<td class="col-role"><div class="cell cell-role">' + admEsc(admRole(member.role)) + "</div></td>" +
      '<td class="col-actions"><div class="cell">' + actions + "</div></td>" +
    "</tr>";
  }

  function admGroupPanel() {
    var total = adminState.members.length;
    var ungrouped = adminState.members.filter(function (member) { return !(member.groups || []).length; }).length;
    var html = '<button class="group-row' + (adminState.memberGroup === "all" ? " is-active" : "") + '" type="button" data-adm-group-filter="all"><span>全部成员</span><span>' + total + "</span></button>" +
      '<button class="group-row' + (adminState.memberGroup === "none" ? " is-active" : "") + '" type="button" data-adm-group-filter="none"><span>未分组</span><span>' + ungrouped + "</span></button>";
    adminState.groups.forEach(function (group) {
      html += '<button class="group-row' + (adminState.memberGroup === group.id ? " is-active" : "") + '" type="button" data-adm-group-filter="' + admEsc(group.id) + '"><span>' + admEsc(group.name) + "</span><span>" + group.members + "</span></button>";
    });
    $("admGroupList").innerHTML = html;
  }

  function admJoinLinkUrl(token) {
    return window.location.origin + window.location.pathname + "#/main/home?join=" + encodeURIComponent(token);
  }

  function admUpdateInvites() {
    var strip = $("admInviteStrip");
    var rows = $("admInviteRows");
    var invites = adminState.invites || [];
    if (!strip || !rows) return;
    strip.hidden = invites.length === 0;
    $("admInviteCount").textContent = invites.length ? "· " + invites.length : "";
    rows.innerHTML = invites.map(function (invite) {
      return '<div class="invite-row" data-admin-invite="' + admEsc(invite.id) + '">' +
        "<strong>" + admEsc(invite.account) + "</strong>" +
        "<span>角色：" + admEsc(admRole(invite.role)) + "</span>" +
        "<span>邀请于 " + admEsc(admDate(invite.createdAt)) + "</span>" +
        '<button class="row-link is-danger" type="button" data-adm-revoke-invite="' + admEsc(invite.id) + '">撤回</button>' +
      "</div>";
    }).join("");
  }

  function admUpdateJoinLinks() {
    var strip = $("admLinkStrip");
    var rows = $("admLinkRows");
    var links = (adminState.joinLinks || []).filter(function (link) { return link.active; });
    if (!strip || !rows) return;
    strip.hidden = links.length === 0;
    $("admLinkCount").textContent = links.length ? "· " + links.length : "";
    rows.innerHTML = links.map(function (link) {
      return '<div class="invite-row" data-admin-link="' + admEsc(link.id) + '">' +
        "<strong>邀请链接</strong>" +
        "<span>角色：" + admEsc(admRole(link.role)) + "</span>" +
        "<span>有效期至 " + admEsc(admDate(link.expiresAt)) + "</span>" +
        '<button class="row-link" type="button" data-adm-link-copy="' + admEsc(link.token) + '">复制</button>' +
        '<button class="row-link is-danger" type="button" data-adm-link-revoke="' + admEsc(link.id) + '">撤销</button>' +
      "</div>";
    }).join("");
  }

  function admLoadJoinLinks() {
    if (!window.YTCloud || !window.YTCloud.listJoinLinks) return Promise.resolve();
    return window.YTCloud.listJoinLinks(adminState.teamId).then(function (payload) {
      adminState.joinLinks = (payload && payload.links) || [];
      admUpdateJoinLinks();
    });
  }

  function admCreateJoinLink() {
    window.YTCloud.createJoinLink(adminState.teamId, { expiresInDays: 7 }).then(function (payload) {
      var token = payload && payload.link && payload.link.token;
      if (!token) throw new Error("创建邀请链接失败");
      var url = admJoinLinkUrl(token);
      return admLoadJoinLinks().then(function () {
        admDialog({
          title: "邀请链接",
          text: "链接 7 天内有效；对方登录后打开即可加入团队。",
          body: '<label class="admin-field"><span>邀请链接</span><input id="admJoinLinkInput" readonly value="' + admEsc(url) + '"></label>',
          confirm: "复制链接",
          onConfirm: function () {
            return wbCopyText(url).then(function () {
              admToast("邀请链接已复制");
            });
          }
        });
      });
    }).catch(function (error) {
      admToast((error && error.message) || "创建邀请链接失败");
    });
  }

  function admUpdateBulk() {
    var count = Object.keys(adminState.selectedMembers).filter(function (key) { return adminState.selectedMembers[key]; }).length;
    ["bulk-groups", "bulk-role"].forEach(function (action) {
      var button = document.querySelector('#adminPage [data-adm-action="' + action + '"]');
      if (button) button.disabled = count === 0;
    });
  }

  function renderAdminMembers() {
    var list = admFilteredMembers();
    var paged = admPager(list, adminState.memberPage, "adm-member");
    adminState.memberPage = paged.page;
    $("admMemberRows").innerHTML = paged.items.map(admMemberRow).join("");
    $("admMemberCount").textContent = paged.count;
    $("admMemberPager").innerHTML = paged.html;
    var groupLabel = "全部成员";
    if (adminState.memberGroup === "none") groupLabel = "未分组";
    else if (adminState.memberGroup !== "all") {
      var selected = adminState.groups.filter(function (item) { return item.id === adminState.memberGroup; })[0];
      if (selected) groupLabel = selected.name;
    }
    if (adminState.memberRole !== "all") groupLabel += " · " + admRole(adminState.memberRole);
    $("admViewLabel").textContent = "当前视图：" + groupLabel;
    $("admFilterLabel").textContent = adminState.memberRole === "all" ? "筛选" : admRole(adminState.memberRole);
    admGroupPanel();
    admUpdateInvites();
    admUpdateJoinLinks();
    admUpdateBulk();
    var selectAll = $("admSelectAll");
    if (selectAll) {
      selectAll.checked = paged.items.length > 0 && paged.items.every(function (member) { return adminState.selectedMembers[member.userId]; });
    }
  }

  var ADM_GROUP_EMPTY = '<div class="empty-state groups-empty"><svg width="48" height="62" viewBox="0 0 48 62" aria-hidden="true">' +
    '<rect x="1" y="1" width="38" height="54" rx="4" fill="#ffffff" stroke="#e4e4e5" stroke-width="1.4"/>' +
    '<path d="M8 9h18M8 15h11" fill="none" stroke="#f0f0f1" stroke-width="1.4" stroke-linecap="round"/>' +
    '<circle cx="28" cy="34" r="10" fill="#ffffff" stroke="#e4e4e5" stroke-width="2"/>' +
    '<path d="m35.2 41.2 6.4 6.4" fill="none" stroke="#e4e4e5" stroke-width="2" stroke-linecap="round"/>' +
    "</svg><p>暂无搜索结果</p></div>";

  var ADM_APPROVAL_EMPTY = '<div class="empty-state approvals-empty"><svg width="66" height="50" viewBox="0 0 66 50" aria-hidden="true">' +
    '<circle cx="33" cy="11" r="7" fill="#ffffff" stroke="#e4e4e5" stroke-width="1.4"/>' +
    '<path d="M22 34v-3.4A7.6 7.6 0 0 1 29.6 23h6.8A7.6 7.6 0 0 1 44 30.6V34" fill="#ffffff" stroke="#e4e4e5" stroke-width="1.4" stroke-linecap="round"/>' +
    '<g fill="none" stroke="#e4e4e5" stroke-width="1.2" stroke-dasharray="3 2.6"><circle cx="9.5" cy="20" r="5.4"/><path d="M1.8 38v-2.2A6.4 6.4 0 0 1 8.2 29.4h2.6"/><circle cx="56.5" cy="20" r="5.4"/><path d="M64.2 38v-2.2a6.4 6.4 0 0 0-6.4-6.4h-2.6"/><path d="M3 42h60"/></g>' +
    "</svg><p>暂无成员</p></div>";

  function renderAdminGroups() {
    var query = adminState.groupQuery.trim().toLowerCase();
    var list = adminState.groups.filter(function (group) {
      return !query || group.name.toLowerCase().indexOf(query) > -1;
    });
    var holder = $("admGroupTable");
    if (!list.length) {
      holder.innerHTML = ADM_GROUP_EMPTY;
      return;
    }
    var rows = list.map(function (group) {
      return "<tr>" +
        "<td><div class=\"cell\"><strong class=\"name-text\">" + admEsc(group.name) + "</strong></div></td>" +
        "<td><div class=\"cell\">" + group.members + " 人</div></td>" +
        "<td><div class=\"cell\">" + admEsc(admDate(group.createdAt)) + "</div></td>" +
        '<td><div class="cell"><div class="row-actions"><button class="row-link" type="button" data-adm-rename-group="' + admEsc(group.id) + '">重命名</button><button class="row-link is-danger" type="button" data-adm-delete-group="' + admEsc(group.id) + '">删除</button></div></div></td>' +
      "</tr>";
    }).join("");
    holder.innerHTML = '<div class="table-wrap" style="margin-top:18px"><table class="data-table">' +
      "<colgroup><col style=\"width:40%\"><col style=\"width:18%\"><col style=\"width:22%\"><col style=\"width:20%\"></colgroup>" +
      '<thead><tr><th><div class="th-inner">用户组名称</div></th><th><div class="th-inner">成员数</div></th><th><div class="th-inner">创建时间</div></th><th><div class="th-inner">操作</div></th></tr></thead>' +
      "<tbody>" + rows + "</tbody></table></div>" +
      '<div class="table-footer"><span class="result-count">当前显示 ' + list.length + " 个用户组，共 " + adminState.members.length + " 位成员</span></div>";
  }

  function admFilteredSeats() {
    if (adminState.seatTab === "free") return [];
    var query = adminState.seatQuery.trim().toLowerCase();
    return adminState.members.filter(function (member) {
      if (!query) return true;
      return (String(member.name || "") + " " + String(member.account || "")).toLowerCase().indexOf(query) > -1;
    });
  }

  function admSeatRow(member) {
    var mine = adminState.me && member.userId === adminState.me.id;
    var groups = (member.groups || []).filter(Boolean);
    var actions = admCanManage(member)
      ? '<button class="dots-btn" type="button" aria-label="成员操作" data-adm-member-menu="' + admEsc(member.userId) + '"><svg width="18" height="18" aria-hidden="true"><use href="#i-adm-dots"/></svg></button>'
      : "";
    return "<tr data-admin-member=\"" + admEsc(member.userId) + "\">" +
      '<td><div class="cell"><div class="person"><span class="person-avatar" aria-hidden="true">' + admEsc(admInitial(member.name)) + '</span><div class="person-text"><div class="person-name"><span class="name-text">' + admEsc(member.name || member.account) + "</span>" + (mine ? '<span class="me-badge">我</span>' : "") + '</div><div class="person-email">' + admEsc(admMask(member.account)) + "</div></div></div></div></td>" +
      '<td class="col-role"><div class="cell">' + admEsc(admRole(member.role)) + "</div></td>" +
      '<td class="col-group"><div class="cell">' + (groups.length ? admEsc(groups.join("、")) : "-") + "</div></td>" +
      '<td class="col-time"><div class="cell">' + admEsc(admDate(member.lastSeenAt || member.joinedAt, true)) + "</div></td>" +
      '<td class="col-seat"><div class="cell">协作席位</div></td>' +
      '<td class="col-actions"><div class="cell">' + actions + "</div></td>" +
    "</tr>";
  }

  function renderAdminSeats() {
    var list = admFilteredSeats();
    var paged = admPager(list, adminState.seatPage, "adm-seat");
    adminState.seatPage = paged.page;
    $("admSeatRows").innerHTML = paged.items.map(admSeatRow).join("");
    $("admSeatCount").textContent = paged.count;
    $("admSeatPager").innerHTML = paged.html;
    var limit = adminState.team ? adminState.team.seatLimit : 0;
    var used = adminState.members.length;
    var left = Math.max(0, limit - used);
    $("admSeatInfo").textContent = "当前团队共 " + limit + " 个协作席位，已分配 " + used + " 个，还可分配 " + left + " 个。";
    document.querySelectorAll("#adminPage [data-adm-seat-tab]").forEach(function (button) {
      var active = button.getAttribute("data-adm-seat-tab") === adminState.seatTab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function loadAdminApprovals() {
    var tab = adminState.approvalTab;
    document.querySelectorAll("#adminPage [data-adm-approval-tab]").forEach(function (button) {
      var active = button.getAttribute("data-adm-approval-tab") === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (tab === "consent") {
      adminState.approvals = [];
      renderAdminApprovals();
      return;
    }
    var status = tab === "approved" ? "approved" : "pending";
    window.YTCloud.joinRequests(adminState.teamId, status).then(function (list) {
      if (adminState.approvalTab !== tab) return;
      adminState.approvals = list;
      if (status === "pending") {
        adminState.pendingCount = list.length;
        $("admPendingCount").textContent = list.length ? "（" + list.length + "）" : "";
      }
      renderAdminApprovals();
    }).catch(function (error) {
      admToast((error && error.message) || "读取加入申请失败");
    });
  }

  function adminApprovalRow(request, pending) {
    return '<tr data-admin-request="' + admEsc(request.id) + '">' +
      '<td class="col-check"><div class="cell"><label class="check"><input type="checkbox" data-adm-request-select="' + admEsc(request.id) + '"' + (adminState.selectedRequests[request.id] ? " checked" : "") + ' aria-label="选择' + admEsc(request.name) + '"><span></span></label></div></td>' +
      '<td><div class="cell"><div class="person"><span class="person-avatar" aria-hidden="true">' + admEsc(admInitial(request.name)) + '</span><div class="person-text"><div class="person-name"><span class="name-text">' + admEsc(request.name || request.account) + '</span></div><div class="person-email">' + admEsc(admMask(request.account)) + "</div></div></div></div></td>" +
      '<td class="col-time"><div class="cell">' + admEsc(admDate(request.createdAt)) + "</div></td>" +
      '<td class="col-role"><div class="cell">' + (pending
        ? '<div class="row-actions"><button class="row-link" type="button" data-adm-approve="' + admEsc(request.id) + '">同意</button><button class="row-link is-danger" type="button" data-adm-reject="' + admEsc(request.id) + '">拒绝</button></div>'
        : "已加入") + "</div></td>" +
    "</tr>";
  }

  function renderAdminApprovals() {
    var query = adminState.approvalQuery.trim().toLowerCase();
    var pending = adminState.approvalTab === "pending";
    var list = adminState.approvals.filter(function (request) {
      if (!query) return true;
      return (String(request.name || "") + " " + String(request.account || "")).toLowerCase().indexOf(query) > -1;
    });
    var holder = $("admApprovalList");
    if (!list.length) {
      holder.innerHTML = ADM_APPROVAL_EMPTY + (adminState.approvalTab === "consent"
        ? '<p class="admin-empty-note">邀请已发出、成员还没有确认时会显示在这里。</p>'
        : "");
    } else {
      holder.innerHTML = '<div class="table-wrap" style="margin-top:18px"><table class="data-table">' +
        '<colgroup><col style="width:72px"><col><col style="width:220px"><col style="width:160px"></colgroup>' +
        '<thead><tr><th class="col-check"><div class="th-inner"><label class="check"><input type="checkbox" id="admRequestAll" aria-label="全选申请"><span></span></label></div></th><th><div class="th-inner">姓名</div></th><th><div class="th-inner">申请时间</div></th><th><div class="th-inner">' + (pending ? "操作" : "状态") + "</div></th></tr></thead>" +
        "<tbody>" + list.map(function (request) { return adminApprovalRow(request, pending); }).join("") + "</tbody></table></div>" +
        '<div class="table-footer"><span class="result-count">当前显示 ' + list.length + " 条数据，共 " + list.length + " 条</span></div>";
      var all = $("admRequestAll");
      if (all) all.checked = list.length > 0 && list.every(function (request) { return adminState.selectedRequests[request.id]; });
    }
    var selected = adminState.approvals.filter(function (request) { return adminState.selectedRequests[request.id]; }).length;
    ["approve-selected", "reject-selected"].forEach(function (action) {
      var button = document.querySelector('#adminPage [data-adm-action="' + action + '"]');
      if (button) button.disabled = !pending || selected === 0;
    });
  }

  function renderAdminSettings() {
    if (!adminState.team) return;
    var team = adminState.team;
    $("admSettingsName").textContent = team.name;
    var toggle = $("admJoinToggle");
    var label = $("admJoinLabel");
    if (toggle) {
      toggle.checked = Boolean(team.joinApproval);
      toggle.disabled = admRank(team.role) < admRank("admin");
    }
    if (label) label.textContent = team.joinApproval ? "已开启" : "已关闭";
    var manage = admRank(team.role) >= admRank("admin");
    document.querySelectorAll('#adminPage [data-adm-action="rename-team"]').forEach(function (button) {
      button.disabled = !manage;
    });
    admLoadFigmaCache();
    admLoadServerInfo();
  }

  function admLoadServerInfo() {
    var text = $("admServerText");
    if (!text) return;
    fetch("/api/health", { cache: "no-store" }).then(function (response) {
      return response.json();
    }).then(function (health) {
      var counts = (health && health.database && health.database.counts) || {};
      var minutes = Math.max(0, Math.round(Number(health && health.uptimeSeconds || 0) / 60));
      text.textContent = "版本 " + (health && health.version || "-") +
        " · 在线 " + minutes + " 分钟" +
        " · 用户 " + (counts.users || 0) +
        " · 项目 " + (counts.projects || 0) +
        " · 文件 " + (counts.files || 0);
    }).catch(function () {
      text.textContent = "读取服务端状态失败";
    });
  }

  var adminMetrics = null;
  var adminMetricsBusy = false;

  function admDuration(seconds) {
    var value = Math.max(0, Number(seconds) || 0);
    var days = Math.floor(value / 86400);
    var hours = Math.floor((value % 86400) / 3600);
    var minutes = Math.floor((value % 3600) / 60);
    var parts = [];
    if (days) parts.push(days + " 天");
    if (hours) parts.push(hours + " 小时");
    if (minutes || !parts.length) parts.push(minutes + " 分钟");
    return parts.join(" ");
  }

  function admMetricCard(label, value, hint) {
    return '<div class="metrics-card"><span>' + admEsc(label) + "</span><strong>" + admEsc(value) +
      "</strong><em>" + admEsc(hint) + "</em></div>";
  }

  function admLoadMetrics() {
    var grid = $("admMetricsCards");
    var table = $("admMetricsTable");
    var info = $("admMetricsInfo");
    if (!window.YTCloud || !window.YTCloud.metrics || !grid || !table || !info) return;
    if (adminMetricsBusy) return;
    adminMetricsBusy = true;
    grid.innerHTML = '<div class="metrics-empty">正在读取运行指标…</div>';
    table.innerHTML = '<div class="metrics-empty">正在读取…</div>';
    window.YTCloud.metrics().then(function (data) {
      adminMetrics = data;
      var counts = data.counts || {};
      var backup = data.backup || {};
      var storageSize = Number(data.storageSize);
      var memory = data.memory || {};
      grid.innerHTML = [
        admMetricCard("注册用户", counts.users || 0, "团队与成员总数"),
        admMetricCard("活跃项目", counts.projects || 0, "未删除的设计项目"),
        admMetricCard("已存文件", counts.files || 0, "原始上传与设计资源"),
        admMetricCard("评论", counts.comments || 0, "所有项目累计"),
        admMetricCard("在线时长", admDuration(data.uptimeSeconds), "服务本次启动"),
        admMetricCard("数据库", cloudByteLabel(data.dbBytes || 0), "SQLite 主文件"),
        admMetricCard("对象存储", storageSize < 0 ? "外部存储" : cloudByteLabel(storageSize), "本地占用"),
        admMetricCard("进程内存", cloudByteLabel(memory.rss || 0), "V8 堆 " + cloudByteLabel(memory.heapUsed || 0))
      ].join("");
      var rows = data.rows || [];
      table.innerHTML = '<div class="metrics-table-head"><span>指标</span><span>数值</span><span>说明</span></div>' +
        rows.map(function (row) {
          return '<div class="metrics-table-row"><code>' + admEsc(row.name) + "</code><b>" + admEsc(String(row.value)) +
            "</b><span>" + admEsc(row.help) + "</span></div>";
        }).join("");
      var backupText = backup.ok
        ? "最近备份成功 · " + admDuration(backup.ageSeconds) + "前 · " + (backup.finishedAt || "")
        : "还没有成功备份" + (backup.error ? " · " + backup.error : "");
      info.innerHTML =
        '<div class="metrics-info-row"><span>服务端</span><b>' + admEsc(data.version || "-") + " · " + admEsc(data.metricsPath || "/metrics") + "</b></div>" +
        '<div class="metrics-info-row"><span>存储</span><b>' + admEsc(JSON.stringify(data.storage || {})) + "</b></div>" +
        '<div class="metrics-info-row"><span>渲染器</span><b>' + (data.rendererAvailable ? "可用" : "不可用") +
          (data.rendererReason ? " · " + admEsc(data.rendererReason) : "") + "</b></div>" +
        '<div class="metrics-info-row"><span>备份</span><b>' + admEsc(backupText) + "</b></div>";
    }).catch(function (error) {
      var message = (error && error.message) || "读取运行指标失败";
      grid.innerHTML = '<div class="metrics-empty">' + admEsc(message) + "</div>";
      table.innerHTML = "";
      info.innerHTML = "";
    }).then(function () {
      adminMetricsBusy = false;
    });
  }

  function admCopyMetrics() {
    if (!adminMetrics) {
      admToast("还没有读取到指标");
      return;
    }
    if (!navigator.clipboard) {
      admToast("当前浏览器不支持复制");
      return;
    }
    navigator.clipboard.writeText(adminMetrics.text || "").then(function () {
      admToast("Prometheus 文本已复制");
    }, function () {
      admToast("复制失败");
    });
  }

  var admFigmaCacheBusy = false;

  function admLoadFigmaCache() {
    var text = $("admFigmaCacheText");
    if (!text || admFigmaCacheBusy) return;
    if (!window.YTCloud || !window.YTCloud.figmaCache) {
      text.textContent = "当前页面没有加载云端脚本";
      return;
    }
    admFigmaCacheBusy = true;
    window.YTCloud.figmaCache().then(function (info) {
      if (!info) {
        text.textContent = "连接服务端后才能查看缓存";
        return;
      }
      text.textContent = info.files + " 个文件 · " + cloudByteLabel(info.bytes) +
        " · 上限 " + cloudByteLabel(info.limit) +
        (info.pending ? " · " + info.pending + " 个任务进行中" : "");
    }).catch(function (error) {
      text.textContent = (error && error.message) || "读取 Figma 缓存失败";
    }).then(function () {
      admFigmaCacheBusy = false;
    });
  }

  function admClearFigmaCache() {
    admDialog({
      title: "清理 Figma 缓存",
      text: "会删除服务端已经缓存的 Figma 高清图，下次打开会重新生成，不影响项目数据。",
      confirm: "清理",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.clearFigmaCache().then(function (result) {
          admToast("已清理 " + Number((result && result.removed) || 0) + " 个缓存文件");
          admFigmaCacheBusy = false;
          admLoadFigmaCache();
        });
      }
    });
  }

  function loadAdminAccess() {
    window.YTCloud.teamAccess(adminState.teamId).then(function (payload) {
      adminState.access = payload || { members: [], projects: [] };
      renderAdminAccess();
    }).catch(function (error) {
      admToast((error && error.message) || "读取项目访问失败");
    });
  }

  /* ------------------------- team audit ------------------------- */

  function admAuditFilters() {
    var range = {};
    if (adminState.auditFrom) range.from = new Date(adminState.auditFrom + "T00:00:00").toISOString();
    if (adminState.auditTo) range.to = new Date(adminState.auditTo + "T23:59:59.999").toISOString();
    return Object.assign({
      actor: adminState.auditActor,
      project: adminState.auditProject,
      kind: adminState.auditKind
    }, range);
  }

  function admAuditProjectLabel(event) {
    if (event.projectName) return event.projectName;
    var payload = event.payload || {};
    if (payload.name && event.kind.indexOf("project.") === 0) return payload.name;
    if (payload.projectName) return payload.projectName;
    if (event.projectId) return "已删除项目";
    return "团队";
  }

  function admRenderAudit() {
    var list = $("admAuditList");
    if (!list) return;
    var actorSelect = $("admAuditActor");
    if (actorSelect) {
      actorSelect.innerHTML = '<option value="">全部成员</option>' + (adminState.auditActors || []).map(function (member) {
        return '<option value="' + admEsc(member.userId) + '">' + admEsc(member.name || member.account) + "</option>";
      }).join("");
      actorSelect.value = adminState.auditActor;
    }
    var projectSelect = $("admAuditProject");
    if (projectSelect) {
      var projects = (adminState.auditProjects || []).slice();
      if (adminState.auditProject && !projects.some(function (project) { return project.id === adminState.auditProject; })) {
        projects.unshift({ id: adminState.auditProject, name: "已删除项目" });
      }
      projectSelect.innerHTML = '<option value="">全部项目</option>' + projects.map(function (project) {
        return '<option value="' + admEsc(project.id) + '">' + admEsc(project.name) + "</option>";
      }).join("");
      projectSelect.value = adminState.auditProject;
    }
    var kindSelect = $("admAuditKind");
    if (kindSelect) {
      var kinds = Object.keys(PS_AUDIT_KINDS).sort(function (a, b) {
        return PS_AUDIT_KINDS[a].localeCompare(PS_AUDIT_KINDS[b], "zh-CN");
      });
      kindSelect.innerHTML = '<option value="">全部操作</option>' + kinds.map(function (kind) {
        return '<option value="' + admEsc(kind) + '">' + admEsc(PS_AUDIT_KINDS[kind]) + "</option>";
      }).join("");
      kindSelect.value = adminState.auditKind;
    }
    if ($("admAuditFrom") && document.activeElement !== $("admAuditFrom")) $("admAuditFrom").value = adminState.auditFrom;
    if ($("admAuditTo") && document.activeElement !== $("admAuditTo")) $("admAuditTo").value = adminState.auditTo;

    var empty = $("admAuditEmpty");
    var foot = $("admAuditFoot");
    if (!adminState.audit.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = false;
      if (foot) foot.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (foot) {
      foot.hidden = false;
      $("admAuditSummary").textContent = "已显示 " + adminState.audit.length + " / " + adminState.auditTotal + " 条";
      $("admAuditLoadMore").hidden = !adminState.auditHasMore;
    }
    list.innerHTML = adminState.audit.map(function (event) {
      var name = event.userName || (event.userId ? "成员" : "访客");
      var project = admAuditProjectLabel(event);
      return '<div class="ps-audit-row">' +
        '<time>' + admEsc(psAuditTime(event.createdAt)) + "</time>" +
        '<span class="ps-audit-actor"><span class="ps-audit-avatar">' + admEsc(name.slice(0, 1)) + "</span><span>" + admEsc(name) + "</span></span>" +
        '<span class="ps-audit-kind">' + admEsc(PS_AUDIT_KINDS[event.kind] || event.kind) + "</span>" +
        '<span class="ps-audit-detail"><b>' + admEsc(project) + "</b> · " + admEsc(psAuditDetail(event)) + "</span>" +
        '<span class="ps-audit-meta"><b>' + admEsc(event.ip || "无 IP") + "</b><span>" +
        admEsc(psDevice(event.userAgent)) + "</span></span></div>";
    }).join("");
  }

  async function admLoadAudit(more) {
    if (!window.YTCloud || !window.YTCloud.teamAudit || !adminState.teamId) return;
    if (adminState.auditLoading) return;
    adminState.auditLoading = true;
    if (!more) {
      adminState.audit = [];
      adminState.auditOffset = 0;
    }
    try {
      var payload = await window.YTCloud.teamAudit(adminState.teamId, Object.assign(admAuditFilters(), {
        limit: 50,
        offset: adminState.auditOffset
      }));
      var rows = (payload && payload.events) || [];
      adminState.audit = more ? adminState.audit.concat(rows) : rows;
      adminState.auditActors = (payload && payload.actors) || adminState.auditActors;
      adminState.auditProjects = (payload && payload.projects) || adminState.auditProjects;
      adminState.auditTotal = Number(payload && payload.total) || adminState.audit.length;
      adminState.auditHasMore = Boolean(payload && payload.hasMore);
      adminState.auditOffset = adminState.audit.length;
      adminState.auditLoaded = true;
      admRenderAudit();
    } catch (error) {
      admToast((error && error.message) || "读取系统审计失败");
      if (!more) {
        adminState.audit = [];
        adminState.auditTotal = 0;
        adminState.auditHasMore = false;
        admRenderAudit();
      }
    } finally {
      adminState.auditLoading = false;
    }
  }

  function admAuditCsv(events) {
    var actors = {};
    (adminState.auditActors || []).forEach(function (member) {
      actors[member.userId] = member;
    });
    var rows = [["时间", "成员", "账号", "项目", "操作", "详情", "IP", "设备"]];
    (events || adminState.audit).forEach(function (event) {
      var member = actors[event.userId] || {};
      var date = new Date(event.createdAt);
      var time = isNaN(date.getTime()) ? String(event.createdAt || "") :
        date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate() + " " +
        (date.getHours() < 10 ? "0" : "") + date.getHours() + ":" +
        (date.getMinutes() < 10 ? "0" : "") + date.getMinutes() + ":" +
        (date.getSeconds() < 10 ? "0" : "") + date.getSeconds();
      rows.push([
        time,
        event.userName || member.name || (event.userId ? "成员" : "访客"),
        member.account || "",
        admAuditProjectLabel(event),
        PS_AUDIT_KINDS[event.kind] || event.kind,
        psAuditDetail(event),
        event.ip || "",
        psDevice(event.userAgent)
      ]);
    });
    return "\ufeff" + rows.map(function (row) {
      return row.map(function (cell) {
        var text = String(cell == null ? "" : cell);
        return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      }).join(",");
    }).join("\r\n");
  }

  async function admExportAudit() {
    if (!window.YTCloud || !window.YTCloud.teamAudit || !adminState.teamId) return;
    var button = $("admAuditExport");
    if (button) {
      button.disabled = true;
      button.textContent = "导出中…";
    }
    try {
      var all = [];
      var offset = 0;
      var hasMore = true;
      var guard = 0;
      while (hasMore && guard < 20) {
        var payload = await window.YTCloud.teamAudit(adminState.teamId, Object.assign(admAuditFilters(), {
          limit: 500,
          offset: offset
        }));
        var rows = (payload && payload.events) || [];
        all = all.concat(rows);
        offset += rows.length;
        hasMore = Boolean(payload && payload.hasMore);
        guard += 1;
      }
      if (!all.length) {
        admToast("当前筛选下没有可导出的审计记录");
        return;
      }
      var csv = admAuditCsv(all);
      var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      var date = new Date();
      var stamp = date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
      link.href = url;
      link.download = "团队系统审计-" + stamp + ".csv";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      admToast("已导出 " + all.length + " 条审计记录");
    } catch (error) {
      admToast((error && error.message) || "导出系统审计失败");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "导出 CSV";
      }
    }
  }

  function admAccessRole(role) {
    return { manager: "可管理", editor: "可编辑", viewer: "可查看" }[role] || role;
  }

  function admAccessFiltered() {
    var data = adminState.access || { members: [], projects: [] };
    var query = adminState.accessQuery.trim().toLowerCase();
    var projects = (data.projects || []).filter(function (project) {
      if (!query) return true;
      return String(project.name || "").toLowerCase().indexOf(query) > -1 ||
        (project.members || []).some(function (entry) {
          var member = (data.members || []).filter(function (m) { return m.userId === entry.userId; })[0];
          return member && (String(member.name || "") + " " + String(member.account || "")).toLowerCase().indexOf(query) > -1;
        });
    });
    var members = (data.members || []).filter(function (member) {
      if (!query) return true;
      return (String(member.name || "") + " " + String(member.account || "")).toLowerCase().indexOf(query) > -1;
    });
    var role = adminState.accessRole;
    if (role !== "all") {
      members = members.filter(function (member) {
        if (member.role === "owner" || member.role === "admin") return false;
        var entries = [];
        projects.forEach(function (project) {
          (project.members || []).forEach(function (entry) {
            if (entry.userId === member.userId) entries.push(entry);
          });
        });
        if (role === "none") return entries.length === 0;
        return entries.some(function (entry) { return entry.role === role; });
      });
    }
    return { data: data, members: members, projects: projects };
  }

  function renderAdminAccess() {
    var filtered = admAccessFiltered();
    var data = filtered.data;
    var members = filtered.members;
    var projects = filtered.projects;
    $("admAccessSummary").textContent = (data.projects || []).length + " 个项目 · " + (data.members || []).length + " 位成员";
    var batch = $("admAccessBatch");
    if (batch) {
      batch.hidden = !adminState.accessSelectMode;
      $("admAccessBatchToggle").textContent = adminState.accessSelectMode ? "退出批量" : "批量调整";
      $("admAccessSelectedCount").textContent = "已选 " + admAccessSelectionCount() + " 个单元格";
    }
    var holder = $("admAccessTable");
    if (!members.length || !projects.length) {
      holder.innerHTML = '<p class="adm-access-empty">' + (!data.projects || !data.projects.length ? "还没有项目。" : "没有匹配的成员或项目。") + "</p>";
      return;
    }
    var head = '<tr><th class="adm-access-name">成员</th>' + projects.map(function (project) {
      return '<th><span>' + admEsc(project.name) + "</span><small>" + (project.members || []).length + " 人</small></th>";
    }).join("") + "</tr>";
    var body = members.map(function (member) {
      var teamAdmin = member.role === "owner" || member.role === "admin";
      var cells = projects.map(function (project) {
        if (teamAdmin) return '<td><span class="adm-access-role is-all">全部</span></td>';
        var entry = (project.members || []).filter(function (item) { return item.userId === member.userId; })[0];
        var inner = entry
          ? '<span class="adm-access-role is-' + admEsc(entry.role) + '">' + admEsc(admAccessRole(entry.role)) + "</span>"
          : '<span class="adm-access-none">—</span>';
        var key = project.id + "|" + member.userId;
        var selected = adminState.accessSelectMode && adminState.accessSelected[key];
        var locked = adminState.accessSelectMode && project.creator === member.userId;
        return '<td><button class="adm-access-cell' + (selected ? " is-selected" : "") + (locked ? " is-locked" : "") +
          '" type="button" data-adm-access-cell data-project="' + admEsc(project.id) + '" data-user="' + admEsc(member.userId) + '">' + inner + "</button></td>";
      }).join("");
      return "<tr>" +
        '<td class="adm-access-name"><div class="adm-access-person"><strong>' + admEsc(member.name || member.account) + "</strong><small>" + admEsc(member.account || "") + "</small></div>" +
        '<span class="adm-access-team is-' + admEsc(member.role) + '">' + admEsc(admRole(member.role)) + "</span></td>" +
        cells + "</tr>";
    }).join("");
    holder.innerHTML = '<table class="adm-access-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table>";
  }

  function admAccessCsv() {
    var filtered = admAccessFiltered();
    var data = filtered.data;
    var projects = filtered.projects;
    var rows = [["成员", "账号", "团队角色"].concat(projects.map(function (project) { return project.name; }))];
    filtered.members.forEach(function (member) {
      var teamAdmin = member.role === "owner" || member.role === "admin";
      var row = [member.name || "", member.account || "", admRole(member.role)];
      projects.forEach(function (project) {
        if (teamAdmin) {
          row.push("全部");
          return;
        }
        var entry = (project.members || []).filter(function (item) { return item.userId === member.userId; })[0];
        row.push(entry ? admAccessRole(entry.role) : "");
      });
      rows.push(row);
    });
    return "\ufeff" + rows.map(function (row) {
      return row.map(function (cell) {
        var text = String(cell == null ? "" : cell);
        return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      }).join(",");
    }).join("\r\n");
  }

  function admExportAccess() {
    var csv = admAccessCsv();
    var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    var date = new Date();
    var stamp = date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
    link.href = url;
    link.download = "项目访问-" + stamp + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    admToast("已导出当前筛选结果");
  }

  function admSetProjectRole(projectId, userId, role, currentRole) {
    var cloud = window.YTCloud;
    var action;
    if (role === "none") {
      if (!currentRole) return Promise.resolve();
      action = cloud.removeProjectMember(projectId, userId);
    } else if (currentRole) {
      action = cloud.setProjectMemberRole(projectId, userId, role);
    } else {
      action = cloud.addProjectMember(projectId, { userId: userId, role: role });
    }
    return Promise.resolve(action).then(function () {
      admToast(role === "none" ? "已移出项目" : "项目角色已更新为「" + admAccessRole(role) + "」");
      return loadAdminAccess();
    }).catch(function (error) {
      admToast((error && error.message) || "修改项目权限失败");
    });
  }

  function admAccessCellMenu(cell) {
    var projectId = cell.getAttribute("data-project");
    var userId = cell.getAttribute("data-user");
    var project = (adminState.access.projects || []).filter(function (item) { return item.id === projectId; })[0];
    var entry = project && (project.members || []).filter(function (item) { return item.userId === userId; })[0];
    var current = entry ? entry.role : "";
    if (project && project.creator === userId) {
      admOpenMenu(cell, [{ label: "可管理（创建者）", run: function () { admToast("项目创建者需要保留可管理权限"); } }]);
      return;
    }
    var items = ["manager", "editor", "viewer"].map(function (role) {
      return {
        label: admAccessRole(role) + (current === role ? "（当前）" : ""),
        run: function () { admSetProjectRole(projectId, userId, role, current); }
      };
    });
    if (entry) {
      items.push({ label: "移出项目", danger: true, run: function () { admSetProjectRole(projectId, userId, "none", current); } });
    }
    admOpenMenu(cell, items);
  }

  function admAccessSelectionCount() {
    return Object.keys(adminState.accessSelected).filter(function (key) { return adminState.accessSelected[key]; }).length;
  }

  function admToggleAccessMode() {
    adminState.accessSelectMode = !adminState.accessSelectMode;
    adminState.accessSelected = {};
    renderAdminAccess();
  }

  function admAccessSelectAll() {
    var filtered = admAccessFiltered();
    filtered.members.forEach(function (member) {
      if (member.role === "owner" || member.role === "admin") return;
      filtered.projects.forEach(function (project) {
        if (project.creator === member.userId) return;
        adminState.accessSelected[project.id + "|" + member.userId] = true;
      });
    });
    renderAdminAccess();
  }

  function admApplyAccessBulk(role) {
    var keys = Object.keys(adminState.accessSelected).filter(function (key) { return adminState.accessSelected[key]; });
    if (!keys.length) {
      admToast("请先选择单元格");
      return;
    }
    var byProject = {};
    keys.forEach(function (key) {
      var parts = key.split("|");
      var projectId = parts[0];
      var userId = parts[1];
      var project = (adminState.access.projects || []).filter(function (item) { return item.id === projectId; })[0];
      if (!project || project.creator === userId) return;
      if (!byProject[projectId]) byProject[projectId] = [];
      byProject[projectId].push(userId);
    });
    var projectIds = Object.keys(byProject);
    if (!projectIds.length) {
      admToast("所选单元格不能修改");
      return;
    }
    var cloud = window.YTCloud;
    var chain = Promise.resolve();
    projectIds.forEach(function (projectId) {
      chain = chain.then(function () {
        return role === "none"
          ? cloud.batchRemoveProjectMembers(projectId, byProject[projectId])
          : cloud.batchAddProjectMembers(projectId, byProject[projectId], role);
      });
    });
    chain.then(function () {
      var count = keys.length;
      adminState.accessSelected = {};
      adminState.accessSelectMode = false;
      admToast((role === "none" ? "已移出 " : "已更新 ") + count + " 个单元格");
      return loadAdminAccess();
    }).catch(function (error) {
      admToast((error && error.message) || "批量调整失败");
    });
  }

  /* ------------------------- admin dialogs ------------------------- */

  function admMemberById(userId) {
    return adminState.members.filter(function (member) { return member.userId === userId; })[0] || null;
  }

  function admGroupById(groupId) {
    return adminState.groups.filter(function (group) { return group.id === groupId; })[0] || null;
  }

  function admDialog(options) {
    var layer = $("admDialogLayer");
    layer.innerHTML = '<div class="admin-dialog" role="dialog" aria-modal="true">' +
      "<h3>" + admEsc(options.title) + "</h3>" +
      (options.text ? "<p>" + admEsc(options.text) + "</p>" : "") +
      (options.body || "") +
      '<div class="admin-dialog-error" id="admDialogError" hidden></div>' +
      '<div class="admin-dialog-actions">' +
        '<button class="btn btn-outline" type="button" data-adm-dialog-cancel>取消</button>' +
        '<button class="btn ' + (options.danger ? "btn-danger" : "btn-primary") + '" type="button" data-adm-dialog-ok>' + admEsc(options.confirm || "确定") + "</button>" +
      "</div></div>";
    layer.hidden = false;
    var error = $("admDialogError");
    function close() {
      layer.hidden = true;
      layer.innerHTML = "";
    }
    layer.querySelector("[data-adm-dialog-cancel]").onclick = close;
    layer.onclick = function (event) {
      if (event.target === layer) close();
    };
    var ok = layer.querySelector("[data-adm-dialog-ok]");
    ok.onclick = function () {
      var value = null;
      if (options.read) {
        value = options.read();
        if (value && value.error) {
          error.hidden = false;
          error.textContent = value.error;
          return;
        }
      }
      error.hidden = true;
      ok.disabled = true;
      Promise.resolve(options.onConfirm ? options.onConfirm(value) : null).then(close).catch(function (failure) {
        ok.disabled = false;
        error.hidden = false;
        error.textContent = (failure && failure.message) || "操作失败";
      });
    };
    var focus = layer.querySelector("input, select");
    if (focus) window.setTimeout(function () { focus.focus(); }, 30);
  }

  function admOpenMenu(anchor, items) {
    var menu = $("admMenu");
    adminState.menuItems = items;
    menu.innerHTML = items.map(function (item, index) {
      return '<button type="button" data-adm-menu-item="' + index + '"' + (item.danger ? ' class="is-danger"' : "") + ">" + admEsc(item.label) + "</button>";
    }).join("");
    menu.hidden = false;
    var pageRect = $("adminPage").getBoundingClientRect();
    var rect = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rect.right - pageRect.left - 132, pageRect.width - 148)) + "px";
    menu.style.top = Math.max(8, rect.bottom - pageRect.top + 4) + "px";
  }

  function admOpenMemberMenu(anchor, member) {
    admOpenMenu(anchor, [
      { label: "修改角色", run: function () { admRoleDialog(member); } },
      { label: "调整用户组", run: function () { admGroupsDialog([member]); } },
      { label: "移除成员", danger: true, run: function () { admRemoveDialog(member); } }
    ]);
  }

  function admRoleDialog(member) {
    var roles = ["admin", "member", "viewer"];
    admDialog({
      title: "修改角色",
      text: (member.name || member.account) + " 当前是「" + admRole(member.role) + "」。",
      body: '<label class="admin-field"><span>角色</span><select id="admRoleSelect">' + roles.map(function (role) {
        return '<option value="' + role + '"' + (member.role === role ? " selected" : "") + ">" + admRole(role) + "</option>";
      }).join("") + "</select></label>",
      confirm: "保存",
      read: function () { return { role: $("admRoleSelect").value }; },
      onConfirm: function (value) {
        return window.YTCloud.setMemberRole(adminState.teamId, member.userId, value.role).then(function () {
          admToast("角色已更新为「" + admRole(value.role) + "」");
          return admReload();
        });
      }
    });
  }

  function admGroupsDialog(members) {
    var batch = members.length > 1;
    if (!adminState.groups.length) {
      admDialog({
        title: batch ? "添加至用户组" : "调整用户组",
        text: "还没有用户组，先新建一个再来分配。",
        confirm: "新建用户组",
        onConfirm: function () {
          window.setTimeout(admNewGroupDialog, 0);
          return Promise.resolve();
        }
      });
      return;
    }
    var body = '<div class="admin-field"><span>选择用户组' + (batch ? "（会添加到已选成员）" : "") + "</span>" +
      adminState.groups.map(function (group) {
        return '<label style="display:flex;align-items:center;gap:8px;height:30px;font-size:13px;color:#1f2126"><input type="checkbox" data-adm-group-pick="' + admEsc(group.id) + '">' + admEsc(group.name) + "</label>";
      }).join("") + "</div>";
    admDialog({
      title: batch ? "添加至用户组" : "调整用户组",
      text: batch ? "把选中的 " + members.length + " 位成员加入下面的用户组。" : "勾选这个人所属的用户组。",
      body: body,
      confirm: "保存",
      read: function () {
        var ids = Array.prototype.slice.call(document.querySelectorAll("[data-adm-group-pick]:checked")).map(function (input) {
          return input.getAttribute("data-adm-group-pick");
        });
        if (!ids.length) return { error: "请至少选择一个用户组" };
        return { ids: ids };
      },
      onConfirm: function (value) {
        var chain = Promise.resolve();
        members.forEach(function (member) {
          chain = chain.then(function () {
            var names = batch ? (member.groups || []).slice() : [];
            value.ids.forEach(function (id) {
              var group = admGroupById(id);
              if (group && names.indexOf(group.name) === -1) names.push(group.name);
            });
            var ids = names.map(function (name) {
              var group = adminState.groups.filter(function (item) { return item.name === name; })[0];
              return group ? group.id : "";
            }).filter(Boolean);
            return window.YTCloud.setMemberGroups(adminState.teamId, member.userId, ids);
          });
        });
        return chain.then(function () {
          admToast(batch ? "已添加至用户组" : "用户组已更新");
          return admReload();
        });
      }
    });
  }

  function admInviteDialog() {
    admDialog({
      title: "邀请成员",
      text: "输入对方的邮箱或手机号。已有账号会直接加入；未注册的会在注册后自动入队。",
      body: '<label class="admin-field"><span>邮箱或手机号</span><input type="text" id="admInviteAccount" placeholder="name@example.com"></label>' +
        '<label class="admin-field"><span>角色</span><select id="admInviteRole"><option value="member">成员</option><option value="admin">管理员</option><option value="viewer">只读</option></select></label>',
      confirm: "发送邀请",
      read: function () {
        var account = $("admInviteAccount").value.trim();
        if (!account) return { error: "请填写邮箱或手机号" };
        return { account: account, role: $("admInviteRole").value };
      },
      onConfirm: function (value) {
        return window.YTCloud.inviteMember(adminState.teamId, value.account, value.role).then(function (payload) {
          admToast(payload && payload.member ? "成员已加入团队" : "邀请已发送");
          return admReload();
        });
      }
    });
  }

  function admRemoveDialog(member) {
    admDialog({
      title: "移除成员",
      text: "确定把「" + (member.name || member.account) + "」移出团队？该账号还会保留，但不再能看到团队里的项目。",
      confirm: "移除",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.removeMember(adminState.teamId, member.userId).then(function () {
          delete adminState.selectedMembers[member.userId];
          admToast("已移除「" + (member.name || member.account) + "」");
          return admReload();
        });
      }
    });
  }

  function admNewGroupDialog() {
    admDialog({
      title: "新建用户组",
      text: "用户组用来给成员分类，便于按组查看和管理。",
      body: '<label class="admin-field"><span>用户组名称</span><input type="text" id="admGroupName" placeholder="例如：交互设计"></label>',
      confirm: "创建",
      read: function () {
        var name = $("admGroupName").value.trim();
        if (!name) return { error: "请填写用户组名称" };
        return { name: name };
      },
      onConfirm: function (value) {
        return window.YTCloud.createGroup(adminState.teamId, value.name).then(function () {
          admToast("已创建用户组「" + value.name + "」");
          return admReload();
        });
      }
    });
  }

  function admRenameGroupDialog(group) {
    admDialog({
      title: "重命名用户组",
      body: '<label class="admin-field"><span>用户组名称</span><input type="text" id="admGroupName" value="' + admEsc(group.name) + '"></label>',
      confirm: "保存",
      read: function () {
        var name = $("admGroupName").value.trim();
        if (!name) return { error: "请填写用户组名称" };
        return { name: name };
      },
      onConfirm: function (value) {
        return window.YTCloud.renameGroup(adminState.teamId, group.id, value.name).then(function () {
          admToast("用户组已重命名");
          return admReload();
        });
      }
    });
  }

  function admDeleteGroupDialog(group) {
    admDialog({
      title: "删除用户组",
      text: "删除「" + group.name + "」后，组内成员不会被移除，他们只会变成未分组。",
      confirm: "删除",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.deleteGroup(adminState.teamId, group.id).then(function () {
          if (adminState.memberGroup === group.id) adminState.memberGroup = "all";
          admToast("已删除用户组「" + group.name + "」");
          return admReload();
        });
      }
    });
  }

  function admRenameTeamDialog() {
    admDialog({
      title: "修改团队名称",
      body: '<label class="admin-field"><span>团队名称</span><input type="text" id="admTeamInput" value="' + admEsc(adminState.team.name) + '"></label>',
      confirm: "保存",
      read: function () {
        var name = $("admTeamInput").value.trim();
        if (!name) return { error: "团队名称不能为空" };
        return { name: name };
      },
      onConfirm: function (value) {
        return window.YTCloud.updateTeam(adminState.teamId, { name: value.name }).then(function (team) {
          adminState.team = team;
          admRenderIdentity();
          admToast("团队名称已更新");
          return admReload();
        });
      }
    });
  }

  function admTransferDialog() {
    var candidates = adminState.members.filter(function (member) { return member.role !== "owner"; });
    if (!candidates.length) {
      admToast("团队里还没有其他成员可以接收");
      return;
    }
    admDialog({
      title: "移交团队",
      text: "移交后你会变成管理员，新所有者拥有团队的最高权限。",
      body: '<label class="admin-field"><span>新的所有者</span><select id="admOwnerSelect">' + candidates.map(function (member) {
        return '<option value="' + admEsc(member.userId) + '">' + admEsc(member.name || member.account) + "（" + admRole(member.role) + "）</option>";
      }).join("") + "</select></label>",
      confirm: "移交",
      read: function () { return { ownerId: $("admOwnerSelect").value }; },
      onConfirm: function (value) {
        return window.YTCloud.updateTeam(adminState.teamId, { ownerId: value.ownerId }).then(function () {
          admToast("团队已移交");
          return admReload();
        });
      }
    });
  }

  function admBatchRoleDialog() {
    var members = admSelectedMemberIds().map(admMemberById).filter(Boolean);
    if (!members.length) {
      admToast("请先勾选成员");
      return;
    }
    admDialog({
      title: "批量修改团队角色",
      text: "把选中的 " + members.length + " 位成员改成同一个角色。",
      body: '<label class="admin-field"><span>角色</span><select id="admRoleSelect"><option value="member">成员</option><option value="admin">管理员</option><option value="viewer">只读</option></select></label>',
      confirm: "保存",
      read: function () { return { role: $("admRoleSelect").value }; },
      onConfirm: function (value) {
        var chain = Promise.resolve();
        members.forEach(function (member) {
          chain = chain.then(function () {
            return window.YTCloud.setMemberRole(adminState.teamId, member.userId, value.role);
          });
        });
        return chain.then(function () {
          admToast("已更新 " + members.length + " 位成员的角色");
          return admReload();
        });
      }
    });
  }

  function admSelectedMemberIds() {
    return Object.keys(adminState.selectedMembers).filter(function (key) { return adminState.selectedMembers[key]; });
  }

  function admSelectedRequestIds() {
    return Object.keys(adminState.selectedRequests).filter(function (key) { return adminState.selectedRequests[key]; });
  }

  function admDecideRequest(id, approve) {
    return window.YTCloud.decideJoinRequest(adminState.teamId, id, approve).then(function () {
      delete adminState.selectedRequests[id];
      admToast(approve ? "已同意加入" : "已拒绝申请");
      return admReload();
    }).catch(function (error) {
      admToast((error && error.message) || "处理申请失败");
    });
  }

  function admDecideSelected(approve) {
    var ids = admSelectedRequestIds();
    if (!ids.length) return;
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () { return window.YTCloud.decideJoinRequest(adminState.teamId, id, approve); });
    });
    chain.then(function () {
      adminState.selectedRequests = {};
      admToast((approve ? "已同意 " : "已拒绝 ") + ids.length + " 条申请");
      return admReload();
    }).catch(function (error) {
      admToast((error && error.message) || "批量处理失败");
    });
  }

  function admToggleJoinApproval(input) {
    var next = Boolean(input.checked);
    window.YTCloud.updateTeam(adminState.teamId, { joinApproval: next }).then(function (team) {
      adminState.team = team;
      renderAdminSettings();
      admToast(next ? "已开启加入审核" : "已关闭加入审核");
    }).catch(function (error) {
      input.checked = !next;
      admToast((error && error.message) || "修改失败");
    });
  }

  /* ---------------------- admin route + wiring --------------------- */

  function showAdmin(page, preferredTeamId) {
    var target = ADMIN_TITLES[page] ? page : "members";
    adminState.page = target;
    adminState.preferredTeamId = preferredTeamId || adminState.teamId || "";
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    $("adminPage").hidden = false;
    document.body.classList.add("is-admin");
    admRenderNav();
    ensureAdmin();
  }

  function hideAdmin() {
    var page = $("adminPage");
    if (!page || page.hidden) return;
    page.hidden = true;
    document.body.classList.remove("is-admin");
    var layer = $("admDialogLayer");
    if (layer) {
      layer.hidden = true;
      layer.innerHTML = "";
    }
    var menu = $("admMenu");
    if (menu) menu.hidden = true;
  }

  /* ------------------------------------------------------------------ *
   * Project settings                                                    *
   * ------------------------------------------------------------------ */

  var PS_ROLE_LABEL = { manager: "可管理", editor: "可编辑", viewer: "可查看" };

  var psState = {
    pid: "",
    project: null,
    members: [],
    me: null,
    tab: "members",
    query: "",
    selected: {},
    loading: false,
    toastTimer: null,
    audit: [],
    auditActors: [],
    auditActor: "",
    auditKind: "",
    auditFrom: "",
    auditTo: "",
    auditOffset: 0,
    auditTotal: 0,
    auditHasMore: false,
    auditLoading: false,
    auditLoaded: false,
    tokens: [],
    tokensLoaded: false,
    tokenRaw: "",
    packageDesigns: [],
    packageLoaded: false,
    packageBusy: false,
    webhook: null,
    webhookLoaded: false,
    webhookLoading: false,
    deliveries: [],
    deliveriesLoaded: false,
    deliveriesLoading: false,
    deliveriesEvent: "",
    deliveriesOk: "",
    deliveriesError: ""
  };

  function psEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function psToast(message) {
    var toast = $("psToast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    if (psState.toastTimer) window.clearTimeout(psState.toastTimer);
    psState.toastTimer = window.setTimeout(function () { toast.hidden = true; }, 3200);
  }

  function psDialog(options) {
    var layer = $("psDialog");
    layer.innerHTML = '<div class="ps-dialog" role="dialog" aria-modal="true">' +
      "<h2>" + psEsc(options.title) + "</h2>" +
      (options.text ? "<p>" + psEsc(options.text) + "</p>" : "") +
      (options.body || "") +
      '<div class="ps-dialog-error" id="psDialogError" hidden></div>' +
      '<div class="ps-dialog-actions">' +
        '<button class="ps-btn" type="button" data-ps-dialog-cancel>取消</button>' +
        '<button class="ps-btn ' + (options.danger ? "ps-btn-danger" : "ps-btn-primary") + '" type="button" data-ps-dialog-ok>' + psEsc(options.confirm || "确定") + "</button>" +
      "</div></div>";
    layer.hidden = false;
    var error = $("psDialogError");
    function close() {
      layer.hidden = true;
      layer.innerHTML = "";
    }
    layer.querySelector("[data-ps-dialog-cancel]").onclick = close;
    layer.onclick = function (event) {
      if (event.target === layer) close();
    };
    var ok = layer.querySelector("[data-ps-dialog-ok]");
    ok.onclick = function () {
      var value = null;
      if (options.read) {
        value = options.read();
        if (value && value.error) {
          error.hidden = false;
          error.textContent = value.error;
          return;
        }
      }
      error.hidden = true;
      ok.disabled = true;
      Promise.resolve(options.onConfirm ? options.onConfirm(value) : null).then(close).catch(function (failure) {
        ok.disabled = false;
        error.hidden = false;
        error.textContent = (failure && failure.message) || "操作失败";
      });
    };
    var focus = layer.querySelector("input, select");
    if (focus) window.setTimeout(function () { focus.focus(); }, 30);
  }

  function psOffline(message) {
    psState.loading = false;
    ["members", "other"].forEach(function (tab) {
      var section = document.querySelector('[data-ps-view="' + tab + '"]');
      if (section) section.hidden = true;
    });
    var offline = $("psOffline");
    if (offline) {
      offline.hidden = false;
      offline.textContent = message || "项目设置需要连接服务端并登录。";
    }
  }

  function psRenderTabs() {
    var canAudit = Boolean(psState.me && psState.me.canManage);
    var auditTab = document.querySelector('#projectSettings [data-ps-tab="audit"]');
    if (auditTab) auditTab.hidden = !canAudit;
    var devTab = document.querySelector('#projectSettings [data-ps-tab="developer"]');
    if (devTab) devTab.hidden = !canAudit;
    var integrationsTab = document.querySelector('#projectSettings [data-ps-tab="integrations"]');
    if (integrationsTab) integrationsTab.hidden = !canAudit;
    document.querySelectorAll("#projectSettings [data-ps-tab]").forEach(function (button) {
      var active = button.getAttribute("data-ps-tab") === psState.tab;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    ["members", "other", "audit", "developer", "integrations"].forEach(function (tab) {
      var section = document.querySelector('[data-ps-view="' + tab + '"]');
      if (section) section.hidden = tab !== psState.tab;
    });
  }

  var PS_AUDIT_KINDS = {
    "project.view": "查看项目",
    "file.downloaded": "下载文件",
    "file.uploaded": "上传文件",
    "share.created": "创建分享",
    "share.updated": "修改分享",
    "share.visited": "访问分享",
    "comment.created": "发表评论",
    "comment.resolved": "解决评论",
    "comment.reopened": "重新打开评论",
    "comment.approved": "通过评论",
    "comment.reviewer": "指定评论验收人",
    "design.saved": "更新设计稿",
    "design.deleted": "删除设计稿",
    "design.restored": "恢复版本",
    "component.confirmed": "确认组件",
    "component.unconfirmed": "取消确认组件",
    "component.grouped": "合并组件候选",
    "component.group_split": "拆分组件分组",
    "component.groups_suggested": "应用建议合并",
    "project.member.added": "添加成员",
    "project.member.removed": "移除成员",
    "project.member.left": "退出项目",
    "project.member.role": "调整角色",
    "project.member.batch": "批量添加成员",
    "project.member.batch_removed": "批量移除成员",
    "project.created": "创建项目",
    "project.copied": "复制项目",
    "project.deleted": "删除项目",
    "project.restored": "恢复项目",
    "project.purged": "彻底删除",
    "project.auto_purged": "到期自动清理",
    "api.token.created": "创建 API Token",
    "api.token.revoked": "撤销 API Token",
    "api.token.used": "使用 API Token",
    "api.design.imported": "API 导入设计稿",
    "webhook.updated": "修改 Webhook",
    "webhook.removed": "删除 Webhook",
    "webhook.tested": "测试 Webhook",
    "webhook.cleared": "清空投递记录",
    "webhook.resent": "重发 Webhook",
    "auth.login": "登录",
    "auth.device": "设备登录",
    "auth.password": "修改密码",
    "auth.reset": "重置密码",
    "user.created": "创建账号",
    "team.created": "创建团队",
    "team.updated": "修改团队",
    "team.transferred": "移交团队",
    "team.member.added": "添加团队成员",
    "team.member.joined": "成员加入团队",
    "team.member.removed": "移除团队成员",
    "team.member.role": "调整团队角色",
    "team.invite.created": "创建邀请",
    "team.invite.cancelled": "取消邀请",
    "team.join.requested": "申请加入团队",
    "team.join.approved": "通过加入申请",
    "team.join.rejected": "拒绝加入申请",
    "team.group.created": "创建用户组",
    "team.group.deleted": "删除用户组"
  };

  function psDevice(userAgent) {
    var ua = String(userAgent || "");
    if (!ua) return "未知设备";
    var browser = /Edg\//i.test(ua) ? "Edge" :
      /Firefox\//i.test(ua) ? "Firefox" :
        /Chrome\//i.test(ua) ? "Chrome" :
          /Safari\//i.test(ua) ? "Safari" : "浏览器";
    var system = /Windows/i.test(ua) ? "Windows" :
      /Android/i.test(ua) ? "Android" :
        /iPhone|iPad|iPod/i.test(ua) ? "iOS" :
          /Mac OS X|Macintosh/i.test(ua) ? "macOS" :
            /Linux/i.test(ua) ? "Linux" : "系统";
    return browser + " · " + system;
  }

  function psAuditTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value || "");
    function two(n) { return n < 10 ? "0" + n : "" + n; }
    return (date.getMonth() + 1) + "-" + two(date.getDate()) + " " + two(date.getHours()) + ":" + two(date.getMinutes());
  }

  function psAuditDetail(event) {
    var payload = event.payload || {};
    if (event.kind === "project.view") return "打开了项目";
    if (event.kind === "file.downloaded") return "下载了 " + (payload.name || "文件");
    if (event.kind === "file.uploaded") return "上传了 " + (payload.name || "文件");
    if (event.kind === "share.created") return "创建了分享链接";
    if (event.kind === "share.updated") return "修改了分享设置";
    if (event.kind === "share.visited") return "访问了分享链接";
    if (event.kind === "comment.created") return "评论：" + (payload.excerpt || "");
    if (event.kind === "comment.resolved") return "解决了评论";
    if (event.kind === "comment.reopened") return "重新打开了评论";
    if (event.kind === "comment.approved") return "通过了评论";
    if (event.kind === "comment.reviewer") return "指定了评论验收人";
    if (event.kind === "design.saved") return "更新了设计稿" + (payload.layers ? " · " + payload.layers + " 个图层" : "");
    if (event.kind === "design.deleted") return "删除了设计稿";
    if (event.kind === "design.restored") return "恢复到版本 " + (payload.version || "");
    if (event.kind === "component.confirmed") return "确认了组件" + (payload.name ? "「" + payload.name + "」" : "");
    if (event.kind === "component.unconfirmed") return "取消确认了组件" + (payload.name ? "「" + payload.name + "」" : "");
    if (event.kind === "component.grouped") {
      return "合并了组件候选" + (payload.name ? "「" + payload.name + "」" : "") +
        (payload.members ? "（" + payload.members + " 个）" : "");
    }
    if (event.kind === "component.group_split") return "拆分了一个组件分组";
    if (event.kind === "component.groups_suggested") return "持久化了 " + (payload.applied || 0) + " 组同名合并";
    if (event.kind === "project.member.added") return "添加了项目成员";
    if (event.kind === "project.member.removed") return "移除了项目成员";
    if (event.kind === "project.member.left") return "退出了项目";
    if (event.kind === "project.member.role") return "调整了成员角色";
    if (event.kind === "project.created") return "创建了项目「" + (payload.name || payload.id || "") + "」";
    if (event.kind === "project.copied") {
      return "复制了项目「" + (payload.name || payload.id || "") + "」" +
        (payload.designs ? " · " + payload.designs + " 稿" : "") +
        (payload.files ? " · " + payload.files + " 个文件" : "");
    }
    if (event.kind === "project.deleted") return "删除了项目「" + (payload.name || payload.id || "") + "」";
    if (event.kind === "project.restored") return "恢复了项目「" + (payload.name || payload.id || "") + "」";
    if (event.kind === "project.purged") return "彻底删除项目「" + (payload.name || payload.id || "") + "」";
    if (event.kind === "project.auto_purged") return "回收站到期自动清理「" + (payload.name || payload.id || "") + "」";
    if (event.kind === "api.token.created") {
      var scopes = Array.isArray(payload.scopes) ? payload.scopes : String(payload.permissions || "read").split(",");
      return "创建了 API Token「" + (payload.name || "CLI") + "」 · " + scopes.map(function (scope) {
        return scope === "download" ? "下载" : scope === "write" ? "写入" : scope === "manage" ? "管理" : "读取";
      }).join("/") + (payload.expiresAt ? " · 到期 " + psAuditTime(payload.expiresAt) : " · 永久");
    }
    if (event.kind === "api.token.revoked") return "撤销了 API Token「" + (payload.name || "CLI") + "」";
    if (event.kind === "api.token.used") {
      return "通过「" + (payload.name || "Token") + "」访问 " + (payload.method || "GET") + " " + (payload.path || "");
    }
    if (event.kind === "api.design.imported") {
      var via = payload.source === "figma" ? "Figma 插件" : "API";
      return "通过 " + via + " 导入设计稿「" + (payload.name || payload.id || "") + "」" +
        (payload.layers ? " · " + payload.layers + " 个图层" : "");
    }
    if (event.kind === "webhook.updated") {
      return "Webhook " + (payload.enabled ? "已启用" : "已停用") +
        (payload.host ? " · " + payload.host : "") +
        (payload.format ? " · " + payload.format : "");
    }
    if (event.kind === "webhook.removed") return "删除了 Webhook";
    if (event.kind === "webhook.tested") {
      return "测试 Webhook · " + (payload.ok ? "成功" : "失败") +
        (payload.status ? " · HTTP " + payload.status : "");
    }
    return PS_AUDIT_KINDS[event.kind] || event.kind;
  }

  function psRenderAudit() {
    var list = $("psAuditList");
    var empty = $("psAuditEmpty");
    var actorSelect = $("psAuditActor");
    if (!list) return;
    if (actorSelect) {
      var actors = psState.auditActors || [];
      actorSelect.innerHTML = '<option value="">全部成员</option>' + actors.map(function (member) {
        return '<option value="' + psEsc(member.userId) + '">' + psEsc(member.name || member.account) + "</option>";
      }).join("");
      actorSelect.value = psState.auditActor;
    }
    if ($("psAuditKind")) $("psAuditKind").value = psState.auditKind;
    if ($("psAuditFrom") && document.activeElement !== $("psAuditFrom")) $("psAuditFrom").value = psState.auditFrom;
    if ($("psAuditTo") && document.activeElement !== $("psAuditTo")) $("psAuditTo").value = psState.auditTo;
    var foot = $("psAuditFoot");
    if (!psState.audit.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = false;
      if (foot) foot.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (foot) {
      foot.hidden = false;
      $("psAuditSummary").textContent = "已显示 " + psState.audit.length + " / " + psState.auditTotal + " 条";
      $("psAuditLoadMore").hidden = !psState.auditHasMore;
    }
    list.innerHTML = psState.audit.map(function (event) {
      var name = event.userName || (event.userId ? "成员" : "访客");
      return '<div class="ps-audit-row">' +
        '<time>' + psEsc(psAuditTime(event.createdAt)) + "</time>" +
        '<span class="ps-audit-actor"><span class="ps-audit-avatar">' + psEsc(name.slice(0, 1)) + "</span><span>" + psEsc(name) + "</span></span>" +
        '<span class="ps-audit-kind">' + psEsc(PS_AUDIT_KINDS[event.kind] || event.kind) + "</span>" +
        '<span class="ps-audit-detail">' + psEsc(psAuditDetail(event)) + "</span>" +
        '<span class="ps-audit-meta"><b>' + psEsc(event.ip || "无 IP") + "</b><span>" +
        psEsc(psDevice(event.userAgent)) + "</span></span></div>";
    }).join("");
  }

  function psAuditCsv(events) {
    var actors = {};
    (psState.auditActors || []).forEach(function (member) {
      actors[member.userId] = member;
    });
    var rows = [["时间", "成员", "账号", "操作", "详情", "IP", "设备", "项目"]];
    (events || psState.audit).forEach(function (event) {
      var member = actors[event.userId] || {};
      var date = new Date(event.createdAt);
      var time = isNaN(date.getTime()) ? String(event.createdAt || "") :
        date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate() + " " +
        (date.getHours() < 10 ? "0" : "") + date.getHours() + ":" +
        (date.getMinutes() < 10 ? "0" : "") + date.getMinutes() + ":" +
        (date.getSeconds() < 10 ? "0" : "") + date.getSeconds();
      rows.push([
        time,
        event.userName || member.name || (event.userId ? "成员" : "访客"),
        member.account || "",
        PS_AUDIT_KINDS[event.kind] || event.kind,
        psAuditDetail(event),
        event.ip || "",
        psDevice(event.userAgent),
        (psState.project && psState.project.name) || ""
      ]);
    });
    return "\ufeff" + rows.map(function (row) {
      return row.map(function (cell) {
        var text = String(cell == null ? "" : cell);
        return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      }).join(",");
    }).join("\r\n");
  }

  function psAuditFilters() {
    var range = {};
    if (psState.auditFrom) range.from = new Date(psState.auditFrom + "T00:00:00").toISOString();
    if (psState.auditTo) range.to = new Date(psState.auditTo + "T23:59:59.999").toISOString();
    return Object.assign({
      actor: psState.auditActor,
      kind: psState.auditKind
    }, range);
  }

  async function psExportAudit() {
    if (!window.YTCloud || !window.YTCloud.projectAudit) return;
    if (psState.auditLoading) return;
    var button = $("psAuditExport");
    if (button) {
      button.disabled = true;
      button.textContent = "导出中…";
    }
    try {
      /* Export the whole filtered range, not only the page on screen. */
      var all = [];
      var offset = 0;
      var hasMore = true;
      var guard = 0;
      while (hasMore && guard < 20) {
        var payload = await window.YTCloud.projectAudit(psState.pid, Object.assign(psAuditFilters(), {
          limit: 500,
          offset: offset
        }));
        all = all.concat((payload && payload.events) || []);
        offset += ((payload && payload.events) || []).length;
        hasMore = Boolean(payload && payload.hasMore);
        guard += 1;
      }
      if (!all.length) {
        psToast("当前筛选下没有可导出的访问记录");
        return;
      }
      var csv = psAuditCsv(all);
      var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      var date = new Date();
      var stamp = date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
      link.href = url;
      link.download = ((psState.project && psState.project.name) || "项目") + "-访问审计-" + stamp + ".csv";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      psToast("已导出 " + all.length + " 条访问记录");
    } catch (error) {
      psToast((error && error.message) || "导出访问审计失败");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "导出 CSV";
      }
    }
  }

  async function psLoadAudit(more) {
    if (!window.YTCloud || !window.YTCloud.projectAudit) return;
    if (psState.auditLoading) return;
    psState.auditLoading = true;
    if (!more) {
      psState.audit = [];
      psState.auditOffset = 0;
    }
    try {
      var payload = await window.YTCloud.projectAudit(psState.pid, Object.assign(psAuditFilters(), {
        limit: 50,
        offset: psState.auditOffset
      }));
      var rows = (payload && payload.events) || [];
      psState.audit = more ? psState.audit.concat(rows) : rows;
      psState.auditActors = (payload && payload.actors) || psState.auditActors;
      psState.auditTotal = Number(payload && payload.total) || psState.audit.length;
      psState.auditHasMore = Boolean(payload && payload.hasMore);
      psState.auditOffset = psState.audit.length;
      psState.auditLoaded = true;
      psRenderAudit();
    } finally {
      psState.auditLoading = false;
    }
  }

  function psTokenTime(value) {
    if (!value) return "从未使用";
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
  }

  /* One token as a row: its name, what kind it is, what it may do, until when, when it was last used. */
  function tokenRowHtml(token, kind) {
    var scopes = Array.isArray(token.scopes) ? token.scopes : [];
    var labels = ["读取"];
    if (scopes.indexOf("download") > -1) labels.push("下载");
    if (scopes.indexOf("write") > -1) labels.push("写入");
    if (scopes.indexOf("manage") > -1) labels.push("管理");
    if (scopes.indexOf("team") > -1) labels.push("团队");
    var expiry = token.expiresAt ? "到期 " + psTokenTime(token.expiresAt) : "永久";
    var revoked = token.revokedAt ? " · 已撤销" : "";
    var what = (kind ? kind + " · " : "") + labels.join(" + ") + " · " + expiry + " · 最近使用 " + psTokenTime(token.lastUsedAt) + revoked;
    return '<div class="ps-token-row"><div class="ps-token-row-main"><b>' + psEsc(token.name) + "</b><span>" +
      psEsc(what) + "</span></div>" +
      (token.revokedAt ? "" : '<button type="button" data-token-revoke="' + psEsc(token.id) + '">撤销</button>') + "</div>";
  }

  function psRenderTokens() {
    var list = $("psTokenList");
    var empty = $("psTokenEmpty");
    if (!list) return;
    var rows = psState.tokens || [];
    if (!rows.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    list.innerHTML = rows.map(function (token) {
      return tokenRowHtml(token, "");
    }).join("");
  }

  async function psLoadTokens() {
    if (!window.YTCloud || !window.YTCloud.listTokens || !psState.pid) return;
    psState.tokens = await window.YTCloud.listTokens(psState.pid);
    psState.tokensLoaded = true;
    psRenderTokens();
  }

  async function psCreateToken() {
    if (!window.YTCloud || !window.YTCloud.createToken) return;
    var name = String(($("psTokenName") || {}).value || "").trim() || "CLI";
    var button = $("psTokenCreate");
    if (button) button.disabled = true;
    try {
      var payload = await window.YTCloud.createToken(psState.pid, {
        name: name,
        download: Boolean($("psTokenDownload") && $("psTokenDownload").checked),
        write: Boolean($("psTokenWrite") && $("psTokenWrite").checked),
        manage: Boolean($("psTokenManage") && $("psTokenManage").checked),
        expiresInDays: Number(($("psTokenExpiry") || {}).value || 0)
      });
      psState.tokenRaw = payload.token || "";
      if ($("psTokenValue")) $("psTokenValue").textContent = psState.tokenRaw;
      if ($("psTokenNew")) $("psTokenNew").hidden = !psState.tokenRaw;
      if ($("psTokenName")) $("psTokenName").value = "";
      if ($("psTokenDownload")) $("psTokenDownload").checked = false;
      if ($("psTokenWrite")) $("psTokenWrite").checked = false;
      if ($("psTokenManage")) $("psTokenManage").checked = false;
      await psLoadTokens();
      psToast("Token 已创建，请现在复制保存");
    } catch (error) {
      psToast((error && error.message) || "创建 Token 失败");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function psLoadPackage() {
    var select = $("psPackageDesign");
    var button = $("psPackageDownload");
    var status = $("psPackageStatus");
    if (!select || !window.YTCloud || !window.YTCloud.listDesigns || !psState.pid) return;
    if (psState.packageBusy) return;
    psState.packageBusy = true;
    if (status) status.textContent = "正在读取设计稿…";
    try {
      var rows = await window.YTCloud.listDesigns(psState.pid);
      psState.packageDesigns = rows || [];
      psState.packageLoaded = true;
      if (!psState.packageDesigns.length) {
        select.innerHTML = '<option value="">没有设计稿</option>';
        select.disabled = true;
        if (button) button.disabled = true;
        if (status) status.textContent = "这个项目还没有设计稿，先上传一份再导出。";
        return;
      }
      var current = select.value;
      select.innerHTML = psState.packageDesigns.map(function (row) {
        return '<option value="' + psEsc(row.id) + '">' + psEsc(row.name || row.id) + "</option>";
      }).join("");
      select.disabled = false;
      if (current && psState.packageDesigns.some(function (row) { return row.id === current; })) select.value = current;
      if (button) button.disabled = false;
      if (status) {
        status.textContent = "共 " + psState.packageDesigns.length +
          " 份设计稿。ZIP 包含 design.json、delivery.json、checklist.json、组件清单和评论。";
      }
    } catch (error) {
      psState.packageLoaded = false;
      if (status) status.textContent = (error && error.message) || "读取设计稿失败";
    } finally {
      psState.packageBusy = false;
    }
  }

  async function psDownloadPackage() {
    var select = $("psPackageDesign");
    var button = $("psPackageDownload");
    var status = $("psPackageStatus");
    var designId = select ? select.value : "";
    if (!designId) {
      psToast("先选择一份设计稿");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.designPackage) {
      psToast("当前页面没有加载云端脚本");
      return;
    }
    if (button) button.disabled = true;
    if (status) status.textContent = "正在打包，素材多时需要一点时间…";
    try {
      var blob = await window.YTCloud.designPackage(psState.pid, designId, {
        assets: Boolean($("psPackageAssets") && $("psPackageAssets").checked),
        files: Boolean($("psPackageFiles") && $("psPackageFiles").checked)
      });
      var row = (psState.packageDesigns || []).filter(function (item) { return item.id === designId; })[0];
      var name = String((row && row.name) || designId).replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "design";
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = name + "-delivery.zip";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      if (status) status.textContent = "已下载 " + name + "-delivery.zip（" + cloudByteLabel(blob.size) + "）";
    } catch (error) {
      if (status) status.textContent = (error && error.message) || "导出失败";
    } finally {
      if (button) button.disabled = false;
    }
  }

  var PS_HOOK_FORMAT_LABEL = {
    generic: "通用 JSON",
    feishu: "飞书机器人",
    wecom: "企业微信机器人",
    dingtalk: "钉钉机器人"
  };

  function psRenderWebhook() {
    var hook = psState.webhook;
    var summary = $("psWebhookSummary");
    var manage = $("psWebhook");
    if (summary) {
      if (!hook) {
        summary.textContent = "未配置 Webhook";
        if (manage) manage.textContent = "关联";
      } else {
        summary.textContent = (hook.enabled ? "已启用" : "已停用") + " · " +
          (PS_HOOK_FORMAT_LABEL[hook.format] || "通用 JSON") +
          (hook.lastError ? " · 最近发送失败" : "");
        if (manage) manage.textContent = "管理";
      }
    }
    if ($("psHookUrl")) $("psHookUrl").value = hook ? hook.url : "";
    if ($("psHookSecret")) $("psHookSecret").value = hook ? hook.secret : "";
    if ($("psHookFormat")) $("psHookFormat").value = hook ? hook.format : "generic";
    if ($("psHookEnabled")) $("psHookEnabled").checked = hook ? Boolean(hook.enabled) : false;
    if ($("psHookNotifyFailures")) $("psHookNotifyFailures").checked = hook ? hook.notifyFailures !== false : true;
    if ($("psHookDelete")) $("psHookDelete").hidden = !hook;
    var events = hook && hook.events ? hook.events : ["comment.created", "design.saved", "design.restored"];
    document.querySelectorAll("[data-hook-event]").forEach(function (box) {
      box.checked = events.indexOf(box.getAttribute("data-hook-event")) > -1;
    });
    var status = $("psHookStatus");
    if (!status) return;
    if (!hook) {
      status.textContent = "还没有配置 Webhook。";
      status.className = "ps-hook-status";
      return;
    }
    var parts = [hook.enabled ? "已启用" : "已停用", PS_HOOK_FORMAT_LABEL[hook.format] || hook.format || "通用 JSON"];
    if (hook.lastAt) {
      parts.push("最近 " + psTokenTime(hook.lastAt) + " · " + (hook.lastStatus ? "HTTP " + hook.lastStatus : "失败"));
    }
    if (hook.lastError) parts.push(hook.lastError);
    status.textContent = parts.join(" · ");
    status.className = "ps-hook-status" +
      (hook.lastStatus && hook.lastStatus >= 200 && hook.lastStatus < 300 ? " is-ok" : hook.lastError ? " is-error" : "");
  }

  var PS_HOOK_EVENT_LABEL = {
    "comment.created": "新评论",
    "comment.approved": "评论通过",
    "comment.resolved": "评论解决",
    "comment.reopened": "评论重新打开",
    "design.saved": "设计稿更新",
    "design.restored": "版本恢复",
    "file.uploaded": "文件上传",
    "webhook.test": "测试消息"
  };

  function psRenderDeliveries() {
    var list = $("psHookDeliveryList");
    var empty = $("psHookDeliveryEmpty");
    if (!list || !empty) return;
    if ($("psHookDeliveryEvent")) $("psHookDeliveryEvent").value = psState.deliveriesEvent;
    if ($("psHookDeliveryStatus")) $("psHookDeliveryStatus").value = psState.deliveriesOk;
    var rows = psState.deliveries || [];
    if (psState.deliveriesLoading && !psState.deliveriesLoaded) {
      list.innerHTML = '<div class="ps-hook-delivery-loading">正在读取投递记录…</div>';
      empty.hidden = true;
      return;
    }
    list.innerHTML = rows.map(function (item) {
      var status = item.ok ? "HTTP " + item.status : (item.status ? "失败 · HTTP " + item.status : "发送失败");
      return '<div class="ps-hook-delivery' + (item.ok ? " is-ok" : " is-error") + '">' +
        '<div class="ps-hook-delivery-main"><strong>' + psEsc(PS_HOOK_EVENT_LABEL[item.event] || item.event) + "</strong>" +
        "<span>" + psEsc(psTokenTime(item.at)) + "</span>" +
        '<em class="ps-hook-delivery-status">' + psEsc(status) + "</em>" +
        "<span>" + Number(item.durationMs || 0) + "ms" +
        (Number(item.attempts || 0) > 1 ? " · " + Number(item.attempts) + " 次尝试" : "") + "</span>" +
        '<button class="ps-row-action" type="button" data-hook-resend="' + psEsc(item.id) + '">重发</button></div>' +
        (item.error ? '<p class="ps-hook-delivery-error">' + psEsc(item.error) + "</p>" : "") +
        "</div>";
    }).join("");
    empty.hidden = rows.length > 0;
    empty.textContent = psState.deliveriesError ||
      (psState.deliveriesEvent || psState.deliveriesOk !== "" ? "没有符合条件的投递记录。" : "还没有投递记录。");
  }

  async function psLoadDeliveries() {
    if (!window.YTCloud || !window.YTCloud.getWebhookDeliveries || !psState.pid) return;
    if (psState.deliveriesLoading) return;
    psState.deliveriesLoading = true;
    psState.deliveriesError = "";
    psRenderDeliveries();
    try {
      psState.deliveries = await window.YTCloud.getWebhookDeliveries(psState.pid, 20, {
        event: psState.deliveriesEvent,
        ok: psState.deliveriesOk
      });
      psState.deliveriesLoaded = true;
    } catch (error) {
      psState.deliveriesError = "读取投递记录失败：" + ((error && error.message) || "请稍后重试");
      psState.deliveriesLoaded = true;
      psState.deliveries = [];
    } finally {
      psState.deliveriesLoading = false;
      psRenderDeliveries();
    }
  }

  function psClearDeliveries() {
    if (!window.YTCloud || !window.YTCloud.clearWebhookDeliveries) return;
    psDialog({
      title: "清空投递记录",
      text: "只清空这个项目的 Webhook 投递历史，不会删除 Webhook 配置。",
      confirm: "清空",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.clearWebhookDeliveries(psState.pid).then(function (result) {
          psState.deliveriesLoaded = false;
          psToast("已清空 " + Number((result && result.removed) || 0) + " 条投递记录");
          return psLoadDeliveries();
        });
      }
    });
  }

  async function psResendDelivery(deliveryId, button) {
    if (!window.YTCloud || !window.YTCloud.resendWebhookDelivery || !deliveryId) return;
    if (button) button.disabled = true;
    try {
      var result = await window.YTCloud.resendWebhookDelivery(psState.pid, deliveryId);
      psToast(result && result.ok ? "已重发 Webhook" : ("重发失败：" + ((result && result.error) || "未知错误")));
      await psLoadWebhook();
    } catch (error) {
      psToast((error && error.message) || "重发 Webhook 失败");
      if (button) button.disabled = false;
    }
  }

  async function psLoadWebhook() {
    if (!window.YTCloud || !window.YTCloud.getWebhook || !psState.pid) return;
    if (psState.webhookLoading) return;
    psState.webhookLoading = true;
    try {
      psState.webhook = await window.YTCloud.getWebhook(psState.pid);
      psState.webhookLoaded = true;
      psRenderWebhook();
      await psLoadDeliveries();
    } finally {
      psState.webhookLoading = false;
    }
  }

  async function psSaveWebhook() {
    if (!window.YTCloud || !window.YTCloud.saveWebhook) return;
    var url = String(($("psHookUrl") || {}).value || "").trim();
    if (!url) {
      psToast("请填写 Webhook URL");
      return;
    }
    var events = [];
    document.querySelectorAll("[data-hook-event]").forEach(function (box) {
      if (box.checked) events.push(box.getAttribute("data-hook-event"));
    });
    var button = $("psHookSave");
    if (button) button.disabled = true;
    try {
      psState.webhook = await window.YTCloud.saveWebhook(psState.pid, {
        url: url,
        secret: String(($("psHookSecret") || {}).value || ""),
        events: events,
        format: String(($("psHookFormat") || {}).value || "generic"),
        enabled: Boolean($("psHookEnabled") && $("psHookEnabled").checked),
        notifyFailures: Boolean($("psHookNotifyFailures") && $("psHookNotifyFailures").checked)
      });
      psState.webhookLoaded = true;
      psRenderWebhook();
      psToast("Webhook 已保存");
    } catch (error) {
      psToast((error && error.message) || "保存 Webhook 失败");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function psTestWebhook() {
    if (!window.YTCloud || !window.YTCloud.testWebhook) return;
    var button = $("psHookTest");
    if (button) button.disabled = true;
    try {
      var result = await window.YTCloud.testWebhook(psState.pid);
      psToast(result && result.ok ? "测试消息已发送" : ("测试失败：" + ((result && result.error) || "未知错误")));
      await psLoadWebhook();
    } catch (error) {
      psToast((error && error.message) || "测试 Webhook 失败");
    } finally {
      if (button) button.disabled = false;
    }
  }

  function psDeleteWebhook() {
    if (!window.YTCloud || !window.YTCloud.deleteWebhook) return;
    if (!psState.webhook) {
      psToast("还没有配置 Webhook");
      return;
    }
    psDialog({
      title: "删除 Webhook",
      text: "删除后这个项目不会再向外部地址推送消息；已有投递记录会保留。",
      confirm: "删除",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.deleteWebhook(psState.pid).then(function () {
          psState.webhook = null;
          psState.webhookLoaded = true;
          psState.deliveries = [];
          psState.deliveriesLoaded = false;
          psToast("Webhook 已删除");
          psRenderWebhook();
          psRenderDeliveries();
          return psLoadDeliveries();
        });
      }
    });
  }

  function psGenerateSecret() {
    var bytes = new Uint8Array(24);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    var text = Array.prototype.map.call(bytes, function (value) {
      return ("0" + value.toString(16)).slice(-2);
    }).join("");
    if ($("psHookSecret")) $("psHookSecret").value = text;
  }

  function psFilteredMembers() {
    var query = psState.query.trim().toLowerCase();
    if (!query) return psState.members;
    return psState.members.filter(function (member) {
      return (String(member.name || "") + " " + String(member.account || "")).toLowerCase().indexOf(query) > -1;
    });
  }

  function psMemberRow(member) {
    var me = psState.me || {};
    var project = psState.project || {};
    var mine = me.user && member.userId === me.user.id;
    var creator = project.creator === member.userId;
    var canManage = Boolean(me.canManage);
    var role = member.role || "viewer";
    var roleCell = canManage && !creator
      ? '<select class="ps-role-select" data-ps-role="' + psEsc(member.userId) + '">' +
          ["manager", "editor", "viewer"].map(function (value) {
            return '<option value="' + value + '"' + (role === value ? " selected" : "") + ">" + PS_ROLE_LABEL[value] + "</option>";
          }).join("") + "</select>"
      : '<span>' + psEsc(PS_ROLE_LABEL[role] || role) + "</span>";
    var action = canManage && !creator
      ? '<button class="ps-row-action" type="button" data-ps-remove="' + psEsc(member.userId) + '">移除</button>'
      : "";
    return '<div class="ps-row" data-ps-member="' + psEsc(member.userId) + '">' +
      '<div class="ps-check"><input type="checkbox" data-ps-select="' + psEsc(member.userId) + '"' +
        (psState.selected[member.userId] ? " checked" : "") + (creator ? " disabled" : "") +
        ' aria-label="选择' + psEsc(member.name || member.account) + '"></div>' +
      '<div class="ps-member"><span class="ps-avatar" aria-hidden="true">' + psEsc((member.name || member.account || "云").slice(0, 1)) + '</span><span class="ps-member-name">' + psEsc(member.name || member.account) + "</span></div>" +
      '<div class="ps-email"><span class="ps-cell-label">邮箱</span>' + (mine ? '<span class="ps-me">我</span>' : "") + "<span>" + psEsc(member.account || "") + "</span></div>" +
      '<div class="ps-role-cell"><span class="ps-cell-label">项目角色</span>' + roleCell + "</div>" +
      '<div class="ps-action-cell">' + action + "</div>" +
    "</div>";
  }

  function psRender() {
    var project = psState.project;
    if (!project) return;
    $("psProjectName").textContent = project.name;
    var count = psState.members.length;
    $("psMemberCount").textContent = count + " 名项目成员";
    var list = psFilteredMembers();
    $("psMemberRows").innerHTML = list.map(psMemberRow).join("");
    $("psMemberEmpty").hidden = list.length > 0;
    $("psOffline").hidden = true;
    psRenderTabs();
    document.querySelectorAll('#projectSettings input[name="ps-category"]').forEach(function (input) {
      input.checked = input.value === (project.category || "mobile");
    });
    var me = psState.me || {};
    var creator = project.creator === (me.user && me.user.id);
    var canManage = Boolean(me.canManage);
    var approvalToggle = $("psApprovalEnabled");
    if (approvalToggle) {
      approvalToggle.checked = Boolean(project.approvalEnabled);
      approvalToggle.disabled = !canManage;
    }
    var webhookButton = $("psWebhook");
    var webhookSummary = $("psWebhookSummary");
    if (webhookButton) webhookButton.hidden = !canManage;
    if (webhookSummary && !canManage) {
      webhookSummary.textContent = "由项目管理员配置";
    } else if (canManage && webhookSummary && !psState.webhookLoaded) {
      webhookSummary.textContent = "读取中…";
      psLoadWebhook().catch(function () {
        webhookSummary.textContent = "读取 Webhook 失败，点「管理」重试";
      });
    }
    if (!canManage && (psState.tab === "audit" || psState.tab === "developer")) {
      psState.tab = "members";
      psRenderTabs();
    }
    $("psLeaveProject").hidden = creator;
    $("psAddMember").hidden = !canManage;
    $("psBatchAdd").hidden = !canManage;
    $("psBatchRemove").hidden = !canManage;
    $("psRenameProject").hidden = !canManage;
    $("psDeleteProject").hidden = !canManage;
    document.querySelectorAll('#projectSettings input[name="ps-category"]').forEach(function (input) {
      input.disabled = !canManage;
    });
    var selectedCount = Object.keys(psState.selected).filter(function (key) { return psState.selected[key]; }).length;
    $("psBatchRemove").disabled = selectedCount === 0;
    var selectAll = $("psSelectAll");
    if (selectAll) {
      var selectable = list.filter(function (member) { return member.userId !== project.creator; });
      selectAll.checked = selectable.length > 0 && selectable.every(function (member) { return psState.selected[member.userId]; });
      selectAll.disabled = !canManage;
    }
    document.title = "项目设置 - " + project.name;
    if (psState.tab === "audit" && canManage && !psState.auditLoaded) {
      psLoadAudit().catch(function (error) {
        psToast((error && error.message) || "读取访问审计失败");
      });
    }
    if (psState.tab === "developer" && canManage && !psState.tokensLoaded) {
      psLoadTokens().catch(function (error) {
        psToast((error && error.message) || "读取 API Token 失败");
      });
    }
    if (psState.tab === "developer" && canManage && !psState.packageLoaded) {
      psLoadPackage().catch(function (error) {
        psToast((error && error.message) || "读取设计稿失败");
      });
    }
    if (psState.tab === "integrations" && canManage && !psState.webhookLoaded) {
      psLoadWebhook().catch(function (error) {
        psToast((error && error.message) || "读取 Webhook 失败");
      });
    }
  }

  function psLoad() {
    var cloud = window.YTCloud;
    if (!cloud || !psState.pid) {
      psOffline("项目设置需要连接服务端并登录。");
      return;
    }
    var token = "";
    try { token = window.localStorage.getItem("yt_cloud_token") || ""; } catch (error) { token = ""; }
    if (!token) {
      psOffline("请先在主页连接服务端并登录。");
      return;
    }
    if (psState.loading) return;
    psState.loading = true;
    cloud.probe({ force: true }).then(function (online) {
      if (!online) throw new Error("服务端没有响应，请检查地址与网络。");
      return Promise.all([cloud.getProject(psState.pid), cloud.projectMembers(psState.pid), cloud.me()]);
    }).then(function (results) {
      psState.loading = false;
      psState.project = results[0];
      var payload = results[1] || { members: [], me: {} };
      psState.members = payload.members || [];
      psState.me = payload.me || {};
      psState.me.user = (results[2] && results[2].user) || null;
      psRender();
    }).catch(function (error) {
      psState.loading = false;
      psOffline((error && error.message) || "读取项目失败。");
    });
  }

  function showProjectSettings(pid, tab) {
    if (psState.pid !== (pid || psState.pid)) {
      psState.audit = [];
      psState.auditActors = [];
      psState.auditActor = "";
      psState.auditKind = "";
      psState.auditFrom = "";
      psState.auditTo = "";
      psState.auditOffset = 0;
      psState.auditTotal = 0;
      psState.auditHasMore = false;
      psState.auditLoaded = false;
      psState.tokens = [];
      psState.tokensLoaded = false;
      psState.tokenRaw = "";
      psState.packageDesigns = [];
      psState.packageLoaded = false;
      psState.packageBusy = false;
      psState.webhook = null;
      psState.webhookLoaded = false;
      psState.deliveries = [];
      psState.deliveriesLoaded = false;
      psState.deliveriesError = "";
      psState.deliveriesEvent = "";
      psState.deliveriesOk = "";
    }
    psState.pid = pid || psState.pid;
    psState.tab = tab === "other" || tab === "audit" || tab === "developer" || tab === "integrations" ? tab : "members";
    psState.query = "";
    psState.selected = {};
    if ($("psSearchWrap")) {
      $("psSearchWrap").hidden = true;
    }
    if ($("psMemberSearch")) {
      $("psMemberSearch").value = "";
    }
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    $("projectSettings").hidden = false;
    document.body.classList.add("is-ps");
    psRenderTabs();
    if (psState.project && psState.project.id === psState.pid) psRender();
    psLoad();
  }

  function hideProjectSettings() {
    var page = $("projectSettings");
    if (!page || page.hidden) return;
    page.hidden = true;
    document.body.classList.remove("is-ps");
    var layer = $("psDialog");
    if (layer) {
      layer.hidden = true;
      layer.innerHTML = "";
    }
  }

  /* ------------------------------------------------------------------ *
   * Public share page                                                   *
   * ------------------------------------------------------------------ */

  var sharePageState = { token: "", password: "", loading: false, prototypeMode: false };
  var shpProtoState = { currentBoardKey: "", stack: [], designs: {}, rotated: false };

  function shpEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function shpDate(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value).slice(0, 10);
    return date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
  }

  function shpSize(bytes) {
    var size = Number(bytes || 0);
    if (!size) return "";
    if (size < 1024) return size + " B";
    if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
    return (size / 1024 / 1024).toFixed(1) + " MB";
  }

  function shpShareInfo() {
    return (sharePageState.data && sharePageState.data.share) || {};
  }

  function shpWatermarkDataUri() {
    var project = (sharePageState.data && sharePageState.data.project) || {};
    var text = (project.name || "蓝兔分享") + " · 蓝兔分享";
    var safe = String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="190">' +
      '<text x="160" y="104" text-anchor="middle" transform="rotate(-24 160 104)" ' +
      'font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="14" fill="rgba(17,24,39,0.16)">' +
      safe + "</text></svg>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function shpWatermarkMark() {
    if (!shpShareInfo().watermark) return "";
    return '<div class="shpv-mark" aria-hidden="true"></div>';
  }

  function shpApplyWatermark() {
    var mark = document.querySelector("#shpvFrame .shpv-mark");
    if (!mark) return;
    /* The SVG is percent-encoded, but a data URI can still contain quotes;
       set it through the CSSOM so the markup stays valid. */
    mark.style.backgroundImage = 'url("' + shpWatermarkDataUri() + '")';
  }

  function shpVersionLabel(version) {
    return "版本 " + version.versionNo + (version.createdAt ? " · " + shpDate(version.createdAt) : "");
  }

  function shpRenderVersionSelect() {
    var select = $("shpvVersion");
    if (!select) return;
    var allowed = Boolean(shpShareInfo().allowVersions);
    var list = shpViewerState.versions || [];
    if (!allowed || !list.length) {
      select.hidden = true;
      select.innerHTML = "";
      return;
    }
    select.innerHTML = '<option value="0">当前版本</option>' + list.map(function (version) {
      return '<option value="' + Number(version.versionNo) + '">' + shpEsc(shpVersionLabel(version)) + "</option>";
    }).join("");
    select.value = String(shpViewerState.version || 0);
    select.hidden = false;
  }

  function shpRenderVersionBadge() {
    var badge = $("shpvVersionBadge");
    if (!badge) return;
    var version = Number(shpViewerState.version || 0);
    badge.hidden = version <= 0;
    if (version > 0) {
      badge.textContent = "历史版本 " + version + " · 只读";
      badge.title = "历史版本只展示画布，不显示当前评论";
    }
  }

  function shpDesignRequest(designId, versionNo) {
    var headers = {};
    if (sharePageState.password) headers["x-share-password"] = sharePageState.password;
    var suffix = versionNo ? "/versions/" + encodeURIComponent(versionNo) : "";
    return fetch("/api/share/" + encodeURIComponent(sharePageState.token) + "/designs/" + encodeURIComponent(designId) + suffix, {
      headers: headers,
      cache: "no-store"
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (body) {
        if (!response.ok) {
          var message = body && body.error && body.error.message;
          throw new Error(message || "读取设计稿失败（" + response.status + "）");
        }
        return body || {};
      });
    });
  }

  function shpRegisterDesign(design, designId, versionNo) {
    var copy = Object.assign({}, design);
    if (versionNo) copy.id = String(designId) + "-v" + versionNo;
    window.__DI_DESIGNS = window.__DI_DESIGNS || {};
    window.__DI_DESIGNS[copy.id] = copy;
    return copy;
  }

  function shpLoadVersions(designId) {
    if (!shpShareInfo().allowVersions) {
      shpViewerState.versions = [];
      shpRenderVersionSelect();
      return Promise.resolve();
    }
    var headers = {};
    if (sharePageState.password) headers["x-share-password"] = sharePageState.password;
    return fetch("/api/share/" + encodeURIComponent(sharePageState.token) + "/designs/" + encodeURIComponent(designId) + "/versions", {
      headers: headers,
      cache: "no-store"
    }).then(function (response) {
      if (!response.ok) throw new Error("versions off");
      return response.json();
    }).then(function (body) {
      if (shpViewerState.designId !== designId) return;
      shpViewerState.versions = (body && body.versions) || [];
      shpRenderVersionSelect();
    }).catch(function () {
      shpViewerState.versions = [];
      shpRenderVersionSelect();
    });
  }

  function shpShowVersion(designId, versionNo) {
    var target = Number(versionNo) || 0;
    shpViewerState.version = target;
    shpRenderVersionSelect();
    shpRenderVersionBadge();
    if (!target && shpViewerState.currentDesign) {
      shpViewerState.design = shpViewerState.currentDesign;
      shpViewerState.art = 0;
      $("shpvEmpty").hidden = true;
      shpViewerList();
      shpViewerRender();
      return Promise.resolve();
    }
    $("shpvEmpty").hidden = false;
    $("shpvEmpty").textContent = target ? "正在读取版本 " + target + "…" : "正在读取设计稿…";
    return shpDesignRequest(designId, target).then(function (body) {
      if (shpViewerState.designId !== designId) return;
      var design = body && body.design;
      if (!design) throw new Error("这个版本是空的");
      var registered = shpRegisterDesign(design, designId, target);
      if (!target) shpViewerState.currentDesign = registered;
      shpViewerState.design = registered;
      shpViewerState.art = 0;
      $("shpvEmpty").hidden = true;
      shpViewerList();
      shpViewerRender();
    }).catch(function (error) {
      if (shpViewerState.designId !== designId) return;
      shpViewerState.version = 0;
      shpRenderVersionSelect();
      shpRenderVersionBadge();
      $("shpvEmpty").hidden = false;
      $("shpvEmpty").textContent = (error && error.message) || "这个版本打不开";
      if (shpViewerState.currentDesign) {
        shpViewerState.design = shpViewerState.currentDesign;
        shpViewerList();
        shpViewerRender();
      }
    });
  }

  function shpShowGate(wrong) {
    $("shpLoading").hidden = true;
    $("shpContent").hidden = true;
    $("shpError").hidden = true;
    $("shpGate").hidden = false;
    $("shpGateError").hidden = !wrong;
    $("shpGateError").textContent = wrong ? "密码不正确，请再试一次。" : "";
    var input = $("shpPassword");
    input.value = "";
    window.setTimeout(function () { input.focus(); }, 40);
  }

  function shpShowError(title, message) {
    $("shpLoading").hidden = true;
    $("shpGate").hidden = true;
    $("shpContent").hidden = true;
    $("shpError").hidden = false;
    $("shpErrorTitle").textContent = title;
    $("shpErrorText").textContent = message || "";
  }

  function renderSharePage(data) {
    var project = data.project || {};
    var share = data.share || {};
    var files = data.files || [];
    var designs = data.designs || [];
    var comments = data.comments || [];
    sharePageState.data = data;
    sharePageState.loading = false;
    if (sharePageState.prototypeMode) {
      $("shpLoading").hidden = true;
      $("shpGate").hidden = true;
      $("shpError").hidden = true;
      $("shpContent").hidden = true;
      $("shpPrototype").hidden = false;
      document.title = (project.name || "项目") + " - 原型演示";
      renderShpPrototype(data);
      return;
    }
    $("shpPrototype").hidden = true;
    $("shpLoading").hidden = true;
    $("shpGate").hidden = true;
    $("shpError").hidden = true;
    $("shpContent").hidden = false;
    $("shpTitle").textContent = project.name || "分享项目";
    $("shpProjectName").textContent = project.name || "分享项目";
    var typeLabel = { project: "设计项目", doc: "超级文档", board: "思维蓝兔", folder: "文件夹" }[project.type] || "设计项目";
    $("shpMeta").textContent = typeLabel + " · " + files.length + " 个文件 · " + designs.length + " 份设计稿 · 更新于 " + shpDate(project.updatedAt);
    document.title = (project.name || "分享项目") + " - 蓝兔分享";

    $("shpDesignCount").textContent = designs.length ? designs.length + " 份" : "";
    $("shpDesigns").innerHTML = designs.map(function (design) {
      return '<button type="button" class="shp-design" data-shp-design="' + shpEsc(design.id) + '">' +
        '<div class="shp-design-top"><span class="shp-design-icon" aria-hidden="true">' +
          '<svg viewBox="0 0 20 20" width="16" height="16"><rect x="3" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="11" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="3" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="11" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>' +
        '</span><span class="shp-design-name">' + shpEsc(design.name) + "</span></div>" +
        '<p class="shp-design-meta">' + design.artboards + " 张画板 · " + design.layers + " 个图层 · " + shpEsc(design.format || "") + "</p>" +
        '<p class="shp-design-hint">查看画布</p>' +
      "</button>";
    }).join("");
    $("shpDesignEmpty").hidden = designs.length > 0;

    $("shpFileCount").textContent = files.length ? files.length + " 个" : "";
    $("shpFiles").innerHTML = files.map(function (file) {
      var download = share.allowDownload
        ? '<a class="shp-download" href="/api/share/' + encodeURIComponent(sharePageState.token) + "/files/" + encodeURIComponent(file.id) +
            (sharePageState.password ? "?password=" + encodeURIComponent(sharePageState.password) : "") + '">下载</a>'
        : '<span class="shp-download is-off">不可下载</span>';
      return '<div class="shp-file">' +
        '<span class="shp-file-icon" aria-hidden="true"><svg viewBox="0 0 20 20" width="16" height="16"><path d="M5 2.8h6l4 4V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M11 3v4h4" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></span>' +
        '<span class="shp-file-name">' + shpEsc(file.name) + "</span>" +
        '<span class="shp-file-size">' + shpEsc(shpSize(file.size)) + "</span>" + download +
      "</div>";
    }).join("");
    $("shpFileEmpty").hidden = files.length > 0;

    var rootComments = comments.filter(function (comment) { return !comment.parentId; });
    var approvalEnabled = Boolean(project.approvalEnabled);
    $("shpCommentCount").textContent = comments.length ? comments.length + " 条" : "";
    $("shpComments").innerHTML = rootComments.map(function (root) {
      var replies = comments.filter(function (comment) { return comment.parentId === root.id; });
      var render = function (comment, nested) {
        var author = comment.userName || "项目成员";
        var status = comment.status || (comment.resolvedAt ? "resolved" : "open");
        if (!approvalEnabled && status !== "open") status = "resolved";
        var badge = status === "approved" ? "已通过" : status === "resolved" ? "已解决"
          : (approvalEnabled && !nested && comment.reviewerName ? "待审批" : "");
        return '<div class="shp-comment' + (nested ? " is-reply" : "") + '">' +
          '<span class="shp-comment-avatar" aria-hidden="true">' + shpEsc(String(author).slice(0, 1)) + "</span>" +
          '<div class="shp-comment-body"><div class="shp-comment-head"><span>' + shpEsc(author) + "</span><time>" +
          shpEsc(shpDate(comment.createdAt)) + "</time>" +
          (badge ? '<span class="shp-comment-resolved is-' + status + '">' + badge + "</span>" : "") + "</div>" +
          (!nested && approvalEnabled && comment.reviewerName ? '<p class="shp-comment-reviewer">验收人：' + shpEsc(comment.reviewerName) + "</p>" : "") +
          '<p class="shp-comment-text">' + shpEsc(comment.body) + "</p>" +
          (!nested && (comment.x || comment.y) ? '<p class="shp-comment-pos">画布位置 ' + Math.round(comment.x || 0) + ", " + Math.round(comment.y || 0) + "</p>" : "") +
          "</div></div>";
      };
      return render(root, false) + replies.map(function (reply) { return render(reply, true); }).join("");
    }).join("");
    $("shpCommentEmpty").hidden = comments.length > 0;

    var foot = "由蓝兔分享";
    if (share.visits) foot += " · 访问 " + share.visits + " 次";
    if (share.expiresAt) foot += " · 链接有效期至 " + shpDate(share.expiresAt);
    if (share.allowVersions) foot += " · 可查看历史版本";
    $("shpFoot").textContent = foot;
  }

  function loadSharePage() {
    if (!sharePageState.token) {
      shpShowError("分享链接不可用", "链接里没有分享标识。");
      return;
    }
    if (sharePageState.loading) return;
    sharePageState.loading = true;
    $("shpLoading").hidden = false;
    $("shpGate").hidden = true;
    $("shpContent").hidden = true;
    $("shpError").hidden = true;
    var headers = {};
    if (sharePageState.password) headers["x-share-password"] = sharePageState.password;
    fetch("/api/share/" + encodeURIComponent(sharePageState.token), { headers: headers, cache: "no-store" })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (body) {
          return { response: response, body: body };
        });
      })
      .then(function (result) {
        if (result.response.ok) {
          renderSharePage(result.body || {});
          return;
        }
        var code = result.body && result.body.error && result.body.error.code;
        var message = result.body && result.body.error && result.body.error.message;
        if (code === "password_required") {
          sharePageState.loading = false;
          shpShowGate(false);
          return;
        }
        if (code === "password_wrong") {
          sharePageState.loading = false;
          shpShowGate(true);
          return;
        }
        sharePageState.loading = false;
        if (code === "expired") shpShowError("分享链接已过期", "请联系分享者重新生成链接。");
        else if (code === "not_found") shpShowError("分享链接不存在", "链接可能已被取消，或项目已经删除。");
        else shpShowError("分享链接不可用", message || "请稍后再试。");
      })
      .catch(function () {
        sharePageState.loading = false;
        shpShowError("打不开分享", "服务端没有响应，请检查网络后再试。");
      });
  }

  function showSharePage(token, mode) {
    if (window.PJ) window.PJ.hide();
    hideWorkbench();
    hideProjectSettings();
    hideAdmin();
    sharePageState.token = decodeURIComponent(token || "");
    sharePageState.prototypeMode = mode === "prototype";
    sharePageState.password = "";
    sharePageState.loading = false;
    $("sharePage").hidden = false;
    document.body.classList.add("is-share");
    document.title = "分享项目 - 蓝兔";
    loadSharePage();
  }

  function hideSharePage() {
    var page = $("sharePage");
    if (!page || page.hidden) return;
    page.hidden = true;
    document.body.classList.remove("is-share");
    $("shpViewer").hidden = true;
    $("shpPrototype").hidden = true;
  }

  function shpProtoRef(boardKey) {
    var value = String(boardKey || "");
    var split = value.lastIndexOf(":");
    if (split < 0) return null;
    var designId = value.slice(0, split);
    var artIndex = Number(value.slice(split + 1));
    var meta = ((sharePageState.data && sharePageState.data.designs) || []).filter(function (item) { return item.id === designId; })[0];
    return meta && Number.isFinite(artIndex) ? { designId: designId, artIndex: artIndex, meta: meta } : null;
  }

  async function shpProtoLoadDesign(designId) {
    if (shpProtoState.designs[designId]) return shpProtoState.designs[designId];
    var body = await shpDesignRequest(designId, 0);
    var design = body && body.design;
    if (!design) throw new Error("设计稿是空的");
    var registered = shpRegisterDesign(design, designId, 0);
    shpProtoState.designs[designId] = registered;
    return registered;
  }

  /* Build one demo page through the shared device model (window.PJ): the board fills the
     screen width, the system chrome lies over it — exactly what the editor's demo shows. */
  async function shpProtoBuildPage(boardKey) {
    var ref = shpProtoRef(boardKey);
    if (!ref) return null;
    var design = await shpProtoLoadDesign(ref.designId);
    var artboard = design.artboards && design.artboards[ref.artIndex];
    if (!artboard) throw new Error("目标画板不存在");
    var prototype = (sharePageState.data && sharePageState.data.project && sharePageState.data.project.canvas && sharePageState.data.project.canvas.prototype) || {};
    var device = prototype.device || { type: "auto" };
    var frame = window.PJ.protoResolveFrame(device, sharePageState.data.project.category, artboard.width, artboard.height, Boolean(shpProtoState.rotated));
    var scale = window.PJ.protoScaleFor({ width: artboard.width, height: artboard.height }, frame);
    var boardHtml = window.DI && window.DI.boardHtml ? window.DI.boardHtml(design, ref.artIndex) : '<div class="pj-screen" style="width:' + artboard.width + 'px;height:' + artboard.height + 'px"></div>';
    var hits = (prototype.hotspots || []).filter(function (item) { return item.boardKey === boardKey; }).map(function (item) {
      return '<div class="pj-proto-hit" data-shp-hit="' + encodeURIComponent(item.id) + '" style="left:' + (item.x * 100) + "%;top:" + (item.y * 100) + "%;width:" + (item.width * 100) + "%;height:" + (item.height * 100) + '%"></div>';
    }).join("");
    var page = window.PJ.protoPageDom(frame, { width: artboard.width, height: artboard.height }, boardHtml, hits,
      prototype.scroll && prototype.scroll[boardKey], scale);
    page.className = "shp-proto-page";
    page.setAttribute("data-shp-page", boardKey);
    return { page: page, name: artboard.name || "原型演示", frame: frame };
  }

  /* Page order follows the project's board list; direction is decided from it (Lanhu behaviour).
     The share payload gives each design's artboard COUNT, not the array. */
  function shpProtoDirection(fromKey, toKey) {
    var designs = (sharePageState.data && sharePageState.data.designs) || [];
    var order = [];
    designs.forEach(function (meta) {
      var count = Array.isArray(meta.artboards) ? meta.artboards.length : Number(meta.artboards) || 0;
      for (var i = 0; i < count; i += 1) order.push(meta.id + ":" + i);
    });
    var from = order.indexOf(fromKey), to = order.indexOf(toKey);
    if (from < 0 || to < 0) return "";
    return to > from ? "right" : "left";
  }

  function shpProtoAnimate(built, direction) {
    var host = $("shpProtoScreen");
    var previous = host.querySelector(".shp-proto-page");
    host.innerHTML = "";
    var entering = built.page;
    host.appendChild(entering);
    if (!previous || !direction) return;
    entering.classList.add("is-entering");
    previous.classList.add("is-leaving");
    host.appendChild(previous);
    var w = host.clientWidth, h = host.clientHeight;
    var offsetX = direction === "right" ? w : direction === "left" ? -w : 0;
    var offsetY = direction === "up" ? -h : direction === "down" ? h : 0;
    entering.style.transition = "transform 0s linear";
    entering.style.transform = "translate3d(" + offsetX + "px," + offsetY + "px,0)";
    window.setTimeout(function () {
      entering.style.transition = "transform .25s ease";
      entering.style.transform = "translate3d(0,0,0)";
      previous.style.transition = "transform .75s ease, opacity .3s ease";
      previous.style.transform = "translate3d(" + (-offsetX / 4) + "px," + (-offsetY / 4) + "px,0)";
      previous.style.opacity = "0.6";
    }, 0);
    window.setTimeout(function () { previous.remove(); }, 300);
  }

  function shpProtoChrome(name, frame) {
    var prototype = (sharePageState.data && sharePageState.data.project && sharePageState.data.project.canvas.prototype) || {};
    $("shpProtoCaption").textContent = name || "";
    $("shpProtoBack").disabled = !shpProtoState.stack.length;
    $("shpProtoRestart").disabled = !prototype.startBoardKey;
    $("shpProtoRotate").disabled = Boolean(frame && frame.web);
    var label = $("shpProtoDeviceLabel");
    if (label && frame) label.textContent = frame.name || "";
  }

  async function shpProtoRender(direction) {
    var ref = shpProtoRef(shpProtoState.currentBoardKey);
    $("shpProtoEmpty").hidden = Boolean(ref);
    $("shpProtoDevice").hidden = !ref;
    if (!ref) { $("shpProtoScreen").innerHTML = ""; shpProtoChrome(""); return; }
    shpProtoChrome("正在读取…");
    var seq = shpProtoState.seq = (shpProtoState.seq || 0) + 1;
    try {
      var built = await shpProtoBuildPage(shpProtoState.currentBoardKey);
      if (!built || seq !== shpProtoState.seq) return;
      /* the device shell: the model's real bezel, zoomed to fit the stage */
      var stage = $("shpProtoDevice").parentElement;
      window.PJ.protoShell($("shpProtoDevice"), built.frame, stage ? stage.clientWidth : window.innerWidth, stage ? stage.clientHeight : window.innerHeight - 48);
      shpProtoAnimate(built, direction);
      shpProtoChrome(built.name, built.frame);
    } catch (error) {
      if (seq !== shpProtoState.seq) return;
      $("shpProtoEmpty").hidden = false;
      $("shpProtoEmpty").textContent = (error && error.message) || "设计稿打不开";
    }
  }

  function renderShpPrototype(data) {
    var prototype = (data.project && data.project.canvas && data.project.canvas.prototype) || { startBoardKey: "", hotspots: [] };
    /* ?page=<boardKey> (the 复制页面 link) opens on that page; anything else starts at the home page */
    var params = parseRoute().params;
    var start = prototype.startBoardKey || "";
    var page = params.page ? decodeURIComponent(params.page) : "";
    shpProtoState = { currentBoardKey: page && shpProtoRef(page) ? page : start, startBoardKey: start, stack: [], designs: {}, seq: 0 };
    shpProtoRender("");
  }

  /* "return" (Lanhu 返回来源页面) pops the history; anything else is a page key */
  function shpProtoNavigate(targetKey) {
    if (!targetKey) return;
    if (targetKey === "return") {
      if (!shpProtoState.stack.length) return;
      var previous = shpProtoState.stack.pop();
      var backDir = shpProtoDirection(shpProtoState.currentBoardKey, previous);
      shpProtoState.currentBoardKey = previous;
      shpProtoRender(backDir);
      return;
    }
    if (targetKey === shpProtoState.currentBoardKey) return;
    var dir = shpProtoDirection(shpProtoState.currentBoardKey, targetKey);
    shpProtoState.stack.push(shpProtoState.currentBoardKey);
    shpProtoState.currentBoardKey = targetKey;
    shpProtoRender(dir);
  }

  function shpProtoHomeKey() {
    var prototype = (sharePageState.data && sharePageState.data.project && sharePageState.data.project.canvas.prototype) || {};
    return prototype.startBoardKey || "";
  }

  function shpProtoRestart() {
    var home = shpProtoHomeKey();
    if (!home) return;
    var from = shpProtoState.currentBoardKey;
    shpProtoState.stack = [];
    shpProtoState.currentBoardKey = home;
    shpProtoRender(from === home ? "" : shpProtoDirection(from, home));
  }

  function shpProtoLink(pageKey) {
    var base = window.location.href.split("#")[0] + "#/share/" + encodeURIComponent(sharePageState.token) + "/prototype";
    return pageKey ? base + "?page=" + encodeURIComponent(pageKey) : base;
  }

  function shpCopyText(text, message) {
    var done = function () { if (window.PJ && window.PJ.toast) window.PJ.toast(message); };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { done(); }); return; }
    var area = document.createElement("textarea");
    area.value = text; area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    try { document.execCommand("copy"); } catch (error) { /* ignore */ }
    document.body.removeChild(area);
    done();
  }

  $("shpProtoBack").addEventListener("click", function () {
    if (!shpProtoState.stack.length) return;
    var previous = shpProtoState.stack.pop();
    var dir = shpProtoDirection(shpProtoState.currentBoardKey, previous);
    shpProtoState.currentBoardKey = previous;
    shpProtoRender(dir);
  });
  $("shpProtoRestart").addEventListener("click", shpProtoRestart);
  /* 旋转: swap the device frame's width/height; the page is fitted inside, so it just re-fits */
  $("shpProtoRotate").addEventListener("click", function () {
    shpProtoState.rotated = !shpProtoState.rotated;
    shpProtoRender("");
  });
  $("shpProtoShare").addEventListener("click", function () {
    shpCopyText(shpProtoLink(""), "原型链接已复制");
  });
  $("shpProtoClose").addEventListener("click", function () {
    window.location.hash = "/share/" + encodeURIComponent(sharePageState.token);
  });
  $("shpProtoScreen").addEventListener("click", function (event) {
    var hit = event.target.closest("[data-shp-hit]");
    if (!hit) return;
    var page = hit.closest("[data-shp-page]");
    if (page && page.classList.contains("is-leaving")) return;
    var id = decodeURIComponent(hit.getAttribute("data-shp-hit"));
    var prototype = (sharePageState.data && sharePageState.data.project && sharePageState.data.project.canvas.prototype) || { hotspots: [] };
    var hotspot = (prototype.hotspots || []).filter(function (item) { return item.id === id; })[0];
    if (hotspot && hotspot.targetBoardKey) shpProtoNavigate(hotspot.targetBoardKey);
  });

  /* ----------------------- public design viewer ----------------------- */

  var shpViewerState = { design: null, designId: "", art: 0, scale: 1, fit: true, sel: -1, hover: -1, version: 0, versions: [], currentDesign: null };

  function shpArtboard() {
    var design = shpViewerState.design;
    if (!design || !design.artboards) return null;
    return design.artboards[shpViewerState.art] || design.artboards[0] || null;
  }

  var SHP_KIND_LABEL = { text: "文本", image: "图片", shape: "形状", vector: "矢量", group: "分组", board: "画板" };
  var SHP_ALIGN_LABEL = { left: "左对齐", center: "居中", right: "右对齐", justify: "两端对齐" };
  var SHP_WEIGHT_LABEL = { "100": "极细", "200": "细", "300": "轻", "400": "常规", "500": "中等", "600": "半粗", "700": "粗", "800": "特粗", "900": "黑体" };

  function shpColor(value) {
    if (!value) return null;
    if (typeof value === "string") return { hex: value, alpha: 1 };
    return { hex: value.hex || "", alpha: value.alpha == null ? 1 : Number(value.alpha) };
  }

  function shpColorText(value) {
    var color = shpColor(value);
    if (!color) return "无";
    var hex = String(color.hex || "").toUpperCase();
    if (color.alpha != null && color.alpha < 1) return hex + " · " + Math.round(color.alpha * 100) + "%";
    return hex || "无";
  }

  function shpColorCss(value) {
    var color = shpColor(value);
    if (!color) return "";
    var hex = String(color.hex || "#000000");
    var alpha = color.alpha == null ? 1 : Number(color.alpha);
    if (alpha >= 1) return hex.toUpperCase();
    var match = hex.replace("#", "");
    if (match.length === 3) match = match.split("").map(function (part) { return part + part; }).join("");
    if (match.length !== 6) return hex.toUpperCase();
    return "rgba(" + parseInt(match.slice(0, 2), 16) + ", " + parseInt(match.slice(2, 4), 16) + ", " + parseInt(match.slice(4, 6), 16) + ", " + Math.round(alpha * 100) / 100 + ")";
  }

  function shpLayerFillColor(layer) {
    if (layer.fills && layer.fills.length) {
      for (var i = layer.fills.length - 1; i >= 0; i -= 1) {
        if (layer.fills[i].solid) return shpColorCss(layer.fills[i].solid);
      }
      return "";
    }
    return layer.fill ? shpColorCss(layer.fill) : "";
  }

  function shpCopyText(text) {
    if (!text) return Promise.resolve(false);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return shpCopyFallback(text); });
    }
    return Promise.resolve(shpCopyFallback(text));
  }

  function shpCopyFallback(text) {
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "readonly");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      area.style.top = "0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch (error) {
      return false;
    }
  }

  var shpvToastTimer = null;

  function shpvToast(message) {
    var toast = $("shpvToast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    if (shpvToastTimer) window.clearTimeout(shpvToastTimer);
    shpvToastTimer = window.setTimeout(function () { toast.hidden = true; }, 2000);
  }

  function shpSwatch(value) {
    var color = shpColor(value);
    if (!color) return "";
    var alpha = color.alpha == null ? 1 : color.alpha;
    return '<span class="shpvi-color"><span class="shpvi-swatch"><i style="background:' + shpEsc(color.hex) + ";opacity:" + alpha + '"></i></span>' + shpEsc(shpColorText(value)) + "</span>";
  }

  function shpCell(label, value) {
    return '<div class="shpvi-cell"><span>' + shpEsc(label) + "</span><b>" + shpEsc(value) + "</b></div>";
  }

  function shpRow(label, value, copyValue) {
    return '<div class="shpvi-row"><span>' + shpEsc(label) + "</span><b>" + value + "</b>" +
      (copyValue ? '<button class="shpvi-copy" type="button" data-shp-copy="' + shpEsc(copyValue) + '">复制</button>' : "") +
      "</div>";
  }

  function shpLayerFill(layer) {
    if (layer.fills && layer.fills.length) {
      for (var i = layer.fills.length - 1; i >= 0; i -= 1) {
        var fill = layer.fills[i];
        if (fill.solid) return shpSwatch(fill.solid);
        if (fill.gradient) return '<b>渐变</b>';
        if (fill.image) return '<b>图片填充</b>';
      }
    }
    if (layer.fill) return shpSwatch(layer.fill);
    if (layer.gradient) return "<b>渐变</b>";
    return "<b>无</b>";
  }

  function shpRenderInspector(layer, index) {
    var inspector = $("shpvInspector");
    if (!layer) {
      inspector.hidden = true;
      return;
    }
    var artboard = shpArtboard();
    var groups = [];
    var x = Number(layer.x || 0);
    var y = Number(layer.y || 0);
    var w = Number(layer.w || 0);
    var h = Number(layer.h || 0);
    $("shpviName").textContent = layer.name || "图层 " + (index + 1);
    $("shpviKind").textContent = SHP_KIND_LABEL[layer.kind] || layer.kind || "图层";

    groups.push('<section class="shpvi-group"><h3>位置与大小</h3><div class="shpvi-grid">' +
      shpCell("X", Math.round(x)) + shpCell("Y", Math.round(y)) +
      shpCell("宽", Math.round(w)) + shpCell("高", Math.round(h)) +
      "</div></section>");

    if (artboard) {
      var right = Math.max(0, artboard.width - x - w);
      var bottom = Math.max(0, artboard.height - y - h);
      groups.push('<section class="shpvi-group"><h3>到画板距离</h3><div class="shpvi-grid">' +
        shpCell("左", Math.round(x)) + shpCell("上", Math.round(y)) +
        shpCell("右", Math.round(right)) + shpCell("下", Math.round(bottom)) +
        "</div></section>");
    }

    var styleRows = [];
    styleRows.push(shpRow("填充", shpLayerFill(layer), shpLayerFillColor(layer)));
    if (layer.radius) styleRows.push(shpRow("圆角", String(layer.radius).indexOf("px") > -1 ? layer.radius : layer.radius + "px", String(layer.radius).indexOf("px") > -1 ? layer.radius : layer.radius + "px"));
    var opacity = layer.opacity == null ? 1 : Number(layer.opacity);
    styleRows.push(shpRow("不透明度", Math.round(opacity * 100) + "%"));
    if (layer.rotate) styleRows.push(shpRow("旋转", Math.round(Number(layer.rotate)) + "°"));
    if (layer.border) {
      var border = layer.border;
      var sides = border.sides ? [border.sides.top, border.sides.right, border.sides.bottom, border.sides.left].join(" / ") : (border.width || 0);
      styleRows.push(shpRow("描边", sides + "px " + shpColorText(border.color)));
    }
    if (layer.shadow) styleRows.push(shpRow("阴影", shpEsc(String(layer.shadow).slice(0, 48))));
    if (layer.filter) styleRows.push(shpRow("滤镜", shpEsc(String(layer.filter).slice(0, 40))));
    if (layer.blend) styleRows.push(shpRow("混合", shpEsc(layer.blend)));
    groups.push('<section class="shpvi-group"><h3>样式</h3>' + styleRows.join("") + "</section>");

    if (layer.kind === "text" && layer.text) {
      var text = layer.text;
      var textRows = [];
      textRows.push(shpRow("字体", shpEsc(text.family || "系统字体"), text.family || ""));
      textRows.push(shpRow("字号", (text.size || 0) + "px", (text.size || 0) + "px"));
      textRows.push(shpRow("字重", shpEsc((SHP_WEIGHT_LABEL[text.weight] || "") + " " + (text.weight || ""))));
      textRows.push(shpRow("行高", (text.lineHeight || 0) + "px", (text.lineHeight || 0) + "px"));
      if (text.letterSpacing) textRows.push(shpRow("字间距", text.letterSpacing + "px"));
      textRows.push(shpRow("对齐", shpEsc(SHP_ALIGN_LABEL[text.align] || text.align || "左对齐")));
      textRows.push(shpRow("文字颜色", shpSwatch(text.color), shpColorCss(text.color)));
      var content = text.content || (text.runs || []).map(function (run) { return run.t; }).join("");
      groups.push('<section class="shpvi-group"><h3>文本</h3>' + textRows.join("") +
        '<p class="shpvi-text">' + shpEsc(content) + "</p></section>");
    }

    if (layer.kind === "image") {
      groups.push('<section class="shpvi-group"><h3>图片</h3>' +
        shpRow("填充方式", shpEsc(layer.fit || "cover")) +
        shpRow("尺寸", Math.round(w) + " × " + Math.round(h)) +
        "</section>");
    }

    $("shpviBody").innerHTML = groups.join("");
    inspector.hidden = false;
  }

  function shpRenderSelection() {
    var frame = $("shpvFrame");
    var artboard = shpArtboard();
    var index = shpViewerState.sel;
    var old = document.getElementById("shpvSelection");
    if (old) old.parentNode.removeChild(old);
    if (!frame || !artboard || index == null || index < 0) {
      $("shpvInspector").hidden = true;
      shpRenderHover();
      return;
    }
    var layer = artboard.layers[index];
    if (!layer) {
      shpRenderInspector(null);
      shpRenderHover();
      return;
    }
    var scale = shpViewerState.scale;
    var left = Number(layer.x || 0) * scale;
    var top = Number(layer.y || 0) * scale;
    var width = Number(layer.w || 0) * scale;
    var height = Number(layer.h || 0) * scale;
    var right = Math.max(0, artboard.width - Number(layer.x || 0) - Number(layer.w || 0));
    var bottom = Math.max(0, artboard.height - Number(layer.y || 0) - Number(layer.h || 0));
    var selection = document.createElement("div");
    selection.id = "shpvSelection";
    selection.className = "shpv-selection";
    selection.style.left = left + "px";
    selection.style.top = top + "px";
    selection.style.width = Math.max(1, width) + "px";
    selection.style.height = Math.max(1, height) + "px";
    selection.innerHTML =
      '<span class="shpv-measure is-left">' + Math.round(Number(layer.x || 0)) + "</span>" +
      '<span class="shpv-measure is-top">' + Math.round(Number(layer.y || 0)) + "</span>" +
      '<span class="shpv-measure is-right">' + Math.round(right) + "</span>" +
      '<span class="shpv-measure is-bottom">' + Math.round(bottom) + "</span>";
    frame.appendChild(selection);
    shpRenderInspector(layer, index);
    shpRenderHover();
  }

  function shpRenderHover() {
    var frame = $("shpvFrame");
    if (!frame) return;
    Array.prototype.slice.call(frame.querySelectorAll(".shpv-hover, .shpv-gap-line, .shpv-gap")).forEach(function (node) {
      node.parentNode.removeChild(node);
    });
    var artboard = shpArtboard();
    var selected = shpViewerState.sel;
    var hovered = shpViewerState.hover;
    if (!artboard || selected < 0 || hovered < 0 || selected === hovered) return;
    var a = artboard.layers[selected];
    var b = artboard.layers[hovered];
    if (!a || !b) return;
    var scale = shpViewerState.scale;
    var hover = document.createElement("div");
    hover.className = "shpv-hover";
    hover.style.left = Number(b.x || 0) * scale + "px";
    hover.style.top = Number(b.y || 0) * scale + "px";
    hover.style.width = Math.max(1, Number(b.w || 0) * scale) + "px";
    hover.style.height = Math.max(1, Number(b.h || 0) * scale) + "px";
    hover.innerHTML = '<span class="shpv-hover-name">' + shpEsc(b.name || "图层") + "</span>";
    frame.appendChild(hover);

    var ax = Number(a.x || 0);
    var ay = Number(a.y || 0);
    var aw = Number(a.w || 0);
    var ah = Number(a.h || 0);
    var bx = Number(b.x || 0);
    var by = Number(b.y || 0);
    var bw = Number(b.w || 0);
    var bh = Number(b.h || 0);

    function addHorizontalGap(gap, x1, x2, y) {
      if (!(gap > 0)) return;
      var line = document.createElement("div");
      line.className = "shpv-gap-line is-h";
      var left = Math.min(x1, x2) * scale;
      var width = Math.max(1, Math.abs(x2 - x1) * scale);
      line.style.left = left + "px";
      line.style.top = y * scale + "px";
      line.style.width = width + "px";
      frame.appendChild(line);
      var label = document.createElement("span");
      label.className = "shpv-gap";
      label.textContent = Math.round(gap);
      label.style.left = left + width / 2 + "px";
      label.style.top = y * scale + "px";
      label.style.transform = "translate(-50%, -50%)";
      frame.appendChild(label);
    }

    function addVerticalGap(gap, y1, y2, x) {
      if (!(gap > 0)) return;
      var line = document.createElement("div");
      line.className = "shpv-gap-line is-v";
      var top = Math.min(y1, y2) * scale;
      var height = Math.max(1, Math.abs(y2 - y1) * scale);
      line.style.left = x * scale + "px";
      line.style.top = top + "px";
      line.style.height = height + "px";
      frame.appendChild(line);
      var label = document.createElement("span");
      label.className = "shpv-gap";
      label.textContent = Math.round(gap);
      label.style.left = x * scale + "px";
      label.style.top = top + height / 2 + "px";
      label.style.transform = "translate(-50%, -50%)";
      frame.appendChild(label);
    }

    var overlapTop = Math.max(ay, by);
    var overlapBottom = Math.min(ay + ah, by + bh);
    if (overlapBottom > overlapTop) {
      var middleY = (overlapTop + overlapBottom) / 2;
      if (bx >= ax + aw) addHorizontalGap(bx - (ax + aw), ax + aw, bx, middleY);
      else if (bx + bw <= ax) addHorizontalGap(ax - (bx + bw), bx + bw, ax, middleY);
    }

    var overlapLeft = Math.max(ax, bx);
    var overlapRight = Math.min(ax + aw, bx + bw);
    if (overlapRight > overlapLeft) {
      var middleX = (overlapLeft + overlapRight) / 2;
      if (by >= ay + ah) addVerticalGap(by - (ay + ah), ay + ah, by, middleX);
      else if (by + bh <= ay) addVerticalGap(ay - (by + bh), by + bh, ay, middleX);
    }

    /* One box inside the other: show the four gaps from the inner box to the
       outer box's edges. */
    var bInsideA = bx >= ax && by >= ay && bx + bw <= ax + aw && by + bh <= ay + ah;
    var aInsideB = ax >= bx && ay >= by && ax + aw <= bx + bw && ay + ah <= by + bh;
    if (bInsideA || aInsideB) {
      var outer = bInsideA ? { x: ax, y: ay, w: aw, h: ah } : { x: bx, y: by, w: bw, h: bh };
      var inner = bInsideA ? { x: bx, y: by, w: bw, h: bh } : { x: ax, y: ay, w: aw, h: ah };
      var innerCenterY = inner.y + inner.h / 2;
      var innerCenterX = inner.x + inner.w / 2;
      addHorizontalGap(inner.x - outer.x, outer.x, inner.x, innerCenterY);
      addHorizontalGap((outer.x + outer.w) - (inner.x + inner.w), inner.x + inner.w, outer.x + outer.w, innerCenterY);
      addVerticalGap(inner.y - outer.y, outer.y, inner.y, innerCenterX);
      addVerticalGap((outer.y + outer.h) - (inner.y + inner.h), inner.y + inner.h, outer.y + outer.h, innerCenterX);
    }
  }

  function shpSelectLayer(index) {
    shpViewerState.sel = index;
    shpViewerState.hover = -1;
    shpRenderSelection();
  }

  function shpViewerScale(fit) {
    var artboard = shpArtboard();
    if (!artboard) return;
    if (fit) {
      var canvas = $("shpvCanvas");
      var availW = Math.max(120, canvas.clientWidth - 80);
      var availH = Math.max(120, canvas.clientHeight - 80);
      shpViewerState.scale = Math.max(0.05, Math.min(1, availW / artboard.width, availH / artboard.height));
      shpViewerState.fit = true;
    } else {
      shpViewerState.fit = false;
    }
    var frame = $("shpvFrame");
    var screen = frame && frame.querySelector(".pj-screen");
    if (frame) {
      frame.style.width = Math.round(artboard.width * shpViewerState.scale) + "px";
      frame.style.height = Math.round(artboard.height * shpViewerState.scale) + "px";
    }
    if (screen) screen.style.transform = "scale(" + shpViewerState.scale + ")";
    $("shpvZoom").textContent = Math.round(shpViewerState.scale * 100) + "%";
    shpRenderSelection();
  }

  function shpViewerList() {
    var design = shpViewerState.design;
    if (!design) return;
    $("shpvList").innerHTML = design.artboards.map(function (artboard, index) {
      return '<button type="button" class="shpv-item' + (index === shpViewerState.art ? " is-active" : "") + '" data-shp-art="' + index + '">' +
        shpEsc(artboard.name || "画板 " + (index + 1)) +
        "<small>" + artboard.width + " × " + artboard.height + "</small>" +
      "</button>";
    }).join("");
  }

  function shpViewerRender() {
    var design = shpViewerState.design;
    var artboard = shpArtboard();
    if (!design || !artboard) return;
    $("shpvEmpty").hidden = true;
    shpViewerState.sel = -1;
    shpViewerState.hover = -1;
    $("shpvInspector").hidden = true;
    var comments = shpViewerState.version === 0
      ? ((sharePageState.data && sharePageState.data.comments) || []).filter(function (comment) {
          return Number(comment.boardIndex || 0) === shpViewerState.art;
        })
      : [];
    var pins = comments.map(function (comment, index) {
      var px = Math.min(100, Math.max(0, Number(comment.x || 0)));
      var py = Math.min(100, Math.max(0, Number(comment.y || 0)));
      return '<span class="shpv-pin" style="left:' + px + "%;top:" + py + '%" title="' + shpEsc(comment.body) + '">' + (index + 1) + "</span>";
    }).join("");
    var html = '<div class="shpv-frame" id="shpvFrame">';
    if (window.DI && window.DI.boardHtml) {
      html += window.DI.boardHtml(design, shpViewerState.art);
    } else {
      html += '<div class="pj-screen" style="width:' + artboard.width + "px;height:" + artboard.height + 'px"></div>';
    }
    html += pins + shpWatermarkMark() + "</div>";
    $("shpvStage").innerHTML = html;
    var screen = document.querySelector("#shpvFrame .pj-screen");
    if (screen && window.DI && window.DI.attachBoard) window.DI.attachBoard(screen);
    shpApplyWatermark();
    shpViewerScale(true);
  }

  function shpViewerOpen(designId) {
    var meta = ((sharePageState.data && sharePageState.data.designs) || []).filter(function (item) { return item.id === designId; })[0];
    $("shpViewer").hidden = false;
    $("shpViewer").scrollTop = 0;
    $("shpvTitle").textContent = meta ? meta.name : "设计稿";
    $("shpvMeta").textContent = meta ? meta.artboards + " 张画板 · " + meta.layers + " 个图层" : "";
    $("shpvStage").innerHTML = "";
    $("shpvList").innerHTML = "";
    $("shpvEmpty").hidden = false;
    $("shpvEmpty").textContent = "正在读取设计稿…";
    shpViewerState.design = null;
    shpViewerState.designId = designId;
    shpViewerState.art = 0;
    shpViewerState.version = 0;
    shpViewerState.versions = [];
    shpViewerState.currentDesign = null;
    shpRenderVersionSelect();
    shpRenderVersionBadge();
    shpDesignRequest(designId, 0).then(function (body) {
      if (shpViewerState.designId !== designId) return;
      var design = body && body.design;
      if (!design) throw new Error("设计稿是空的");
      var registered = shpRegisterDesign(design, designId, 0);
      shpViewerState.currentDesign = registered;
      shpViewerState.design = registered;
      shpViewerState.art = 0;
      $("shpvEmpty").hidden = true;
      shpViewerList();
      shpViewerRender();
      shpLoadVersions(designId);
    }).catch(function (error) {
      if (shpViewerState.designId !== designId) return;
      $("shpvEmpty").hidden = false;
      $("shpvEmpty").textContent = (error && error.message) || "设计稿打不开";
    });
  }

  function psAddMemberDialog() {
    var project = psState.project;
    if (!project) return;
    window.YTCloud.teamMembers(project.teamId).then(function (teamMembers) {
      var existing = {};
      psState.members.forEach(function (member) { existing[member.userId] = true; });
      var candidates = teamMembers.filter(function (member) { return !existing[member.userId]; });
      if (!candidates.length) {
        psToast("团队里的人都已经是项目成员了");
        return;
      }
      psDialog({
        title: "添加项目成员",
        text: "只能添加已经在团队里的人；项目角色只影响这个项目。",
        body: '<label class="ps-field"><span>成员</span><select id="psAddUser">' + candidates.map(function (member) {
          return '<option value="' + psEsc(member.userId) + '">' + psEsc(member.name || member.account) + "（" + psEsc(member.account) + "）</option>";
        }).join("") + "</select></label>" +
          '<label class="ps-field"><span>项目角色</span><select id="psAddRole"><option value="editor">可编辑</option><option value="manager">可管理</option><option value="viewer">可查看</option></select></label>',
        confirm: "添加",
        read: function () {
          return { userId: $("psAddUser").value, role: $("psAddRole").value };
        },
        onConfirm: function (value) {
          return window.YTCloud.addProjectMember(project.id, value).then(function () {
            psToast("已添加项目成员");
            return psLoad();
          });
        }
      });
    }).catch(function (error) {
      psToast((error && error.message) || "读取团队成员失败");
    });
  }

  function psBatchAddDialog() {
    var project = psState.project;
    if (!project || !psState.me || !psState.me.canManage) {
      psToast("只有项目管理员可以批量添加成员");
      return;
    }
    window.YTCloud.teamMembers(project.teamId).then(function (teamMembers) {
      var existing = {};
      psState.members.forEach(function (member) { existing[member.userId] = true; });
      var candidates = teamMembers.filter(function (member) { return !existing[member.userId]; });
      if (!candidates.length) {
        psToast("团队里的人都已经是项目成员了");
        return;
      }
      var body = '<div class="ps-field"><span>选择团队成员</span>' +
        '<div class="ps-batch-list">' + candidates.map(function (member) {
          return '<label class="ps-batch-item"><input type="checkbox" data-ps-batch-user="' + psEsc(member.userId) + '">' +
            "<span>" + psEsc(member.name || member.account) + " · " + psEsc(member.account) + "</span></label>";
        }).join("") + "</div></div>" +
        '<label class="ps-field"><span>项目角色</span><select id="psBatchRole"><option value="editor">可编辑</option><option value="manager">可管理</option><option value="viewer">可查看</option></select></label>';
      psDialog({
        title: "批量添加项目成员",
        text: "勾选要加入这个项目的团队成员，统一分配一个项目角色。",
        body: body,
        confirm: "添加",
        read: function () {
          var ids = Array.prototype.slice.call(document.querySelectorAll("[data-ps-batch-user]:checked")).map(function (input) {
            return input.getAttribute("data-ps-batch-user");
          });
          if (!ids.length) return { error: "请至少勾选一位成员" };
          return { ids: ids, role: $("psBatchRole").value };
        },
        onConfirm: function (value) {
          return window.YTCloud.batchAddProjectMembers(project.id, value.ids, value.role).then(function (result) {
            psToast("已添加 " + result.added + " 位项目成员" + (result.skipped ? "，跳过 " + result.skipped + " 位" : ""));
            return psLoad();
          });
        }
      });
    }).catch(function (error) {
      psToast((error && error.message) || "读取团队成员失败");
    });
  }

  function psBatchRemoveDialog() {
    var project = psState.project;
    if (!project || !psState.me || !psState.me.canManage) {
      psToast("只有项目管理员可以批量移出成员");
      return;
    }
    var ids = Object.keys(psState.selected).filter(function (key) {
      return psState.selected[key] && key !== project.creator;
    });
    if (!ids.length) {
      psToast("请先勾选要移出的成员");
      return;
    }
    psDialog({
      title: "批量移出项目成员",
      text: "把选中的 " + ids.length + " 位成员移出这个项目？他们仍在团队里，之后可以重新加入。",
      confirm: "移出",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.batchRemoveProjectMembers(project.id, ids).then(function (result) {
          psState.selected = {};
          psToast("已移出 " + result.removed + " 位成员" + (result.skipped ? "，跳过 " + result.skipped + " 位" : ""));
          return psLoad();
        });
      }
    });
  }

  function psRenameDialog() {    if (!psState.project) return;
    if (!psState.me || !psState.me.canManage) {
      psToast("只有项目管理员可以修改项目名称");
      return;
    }
    psDialog({
      title: "修改项目名称",
      body: '<label class="ps-field"><span>项目名称</span><input type="text" id="psProjectInput" value="' + psEsc(psState.project.name) + '"></label>',
      confirm: "保存",
      read: function () {
        var name = $("psProjectInput").value.trim();
        if (!name) return { error: "项目名称不能为空" };
        return { name: name };
      },
      onConfirm: function (value) {
        return window.YTCloud.updateProject(psState.project.id, { name: value.name }).then(function (project) {
          psState.project = project;
          psRender();
          psToast("项目名称已更新");
          pullCloudProjects();
        });
      }
    });
  }

  function psDeleteDialog() {
    if (!psState.project) return;
    if (!psState.me || !psState.me.canManage) {
      psToast("只有项目管理员可以删除项目");
      return;
    }
    var name = psState.project.name;
    psDialog({
      title: "删除项目",
      text: "「" + name + "」会进入回收站，30 天内可以恢复。",
      confirm: "删除",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.deleteProject(psState.project.id).then(function () {
          hideProjectSettings();
          psToast("已删除「" + name + "」，可在回收站恢复");
          pullCloudProjects();
          go("/item");
        });
      }
    });
  }

  function psLeaveDialog() {
    if (!psState.project) return;
    var name = psState.project.name;
    psDialog({
      title: "退出项目",
      text: "退出后「" + name + "」不会再出现在你的项目列表里，团队管理员仍可以把你加回来。",
      confirm: "退出",
      danger: true,
      onConfirm: function () {
        var me = (window.YTCloud.status() || {}).user;
        if (!me) return Promise.reject(new Error("还没有登录"));
        return window.YTCloud.removeProjectMember(psState.project.id, me.id).then(function () {
          hideProjectSettings();
          psToast("已退出「" + name + "」");
          pullCloudProjects();
          go("/item");
        });
      }
    });
  }

  function initSharePage() {
    if (!$("shpUnlock")) return;
    function unlock() {
      var password = $("shpPassword").value;
      if (!password) {
        $("shpGateError").hidden = false;
        $("shpGateError").textContent = "请输入访问密码。";
        return;
      }
      sharePageState.password = password;
      sharePageState.loading = false;
      loadSharePage();
    }
    $("shpUnlock").addEventListener("click", unlock);
    $("shpPassword").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        unlock();
      }
    });

    if ($("shpDesigns")) {
      $("shpDesigns").addEventListener("click", function (event) {
        var card = event.target.closest("[data-shp-design]");
        if (card) shpViewerOpen(card.getAttribute("data-shp-design"));
      });
    }
    function closeViewer() {
      $("shpViewer").hidden = true;
      $("shpvStage").innerHTML = "";
      $("shpvInspector").hidden = true;
      shpViewerState.design = null;
      shpViewerState.designId = "";
      shpViewerState.sel = -1;
      shpViewerState.hover = -1;
      shpViewerState.version = 0;
      shpViewerState.versions = [];
      shpViewerState.currentDesign = null;
      shpRenderVersionSelect();
      shpRenderVersionBadge();
    }
    if ($("shpvClose")) $("shpvClose").addEventListener("click", closeViewer);
    if ($("shpvBack")) $("shpvBack").addEventListener("click", closeViewer);
    if ($("shpvZoomIn")) {
      $("shpvZoomIn").addEventListener("click", function () {
        shpViewerState.scale = Math.min(2, shpViewerState.scale * 1.2);
        shpViewerScale(false);
      });
    }
    if ($("shpvZoomOut")) {
      $("shpvZoomOut").addEventListener("click", function () {
        shpViewerState.scale = Math.max(0.05, shpViewerState.scale / 1.2);
        shpViewerScale(false);
      });
    }
    if ($("shpvFit")) {
      $("shpvFit").addEventListener("click", function () { shpViewerScale(true); });
    }
    if ($("shpvVersion")) {
      $("shpvVersion").addEventListener("change", function () {
        var designId = shpViewerState.designId;
        if (!designId) return;
        shpShowVersion(designId, Number(this.value) || 0);
      });
    }
    if ($("shpvList")) {
      $("shpvList").addEventListener("click", function (event) {
        var button = event.target.closest("[data-shp-art]");
        if (!button) return;
        shpViewerState.art = Number(button.getAttribute("data-shp-art")) || 0;
        shpViewerList();
        shpViewerRender();
      });
    }
    if ($("shpvStage")) {
      $("shpvStage").addEventListener("click", function (event) {
        var node = event.target.closest("[data-di-index]");
        if (!node) {
          shpSelectLayer(-1);
          return;
        }
        shpSelectLayer(Number(node.getAttribute("data-di-index")));
      });
      $("shpvStage").addEventListener("mousemove", function (event) {
        if (shpViewerState.sel < 0) return;
        var node = event.target.closest("[data-di-index]");
        var index = node ? Number(node.getAttribute("data-di-index")) : -1;
        if (index !== shpViewerState.hover) {
          shpViewerState.hover = index;
          shpRenderHover();
        }
      });
      $("shpvStage").addEventListener("mouseleave", function () {
        if (shpViewerState.hover === -1) return;
        shpViewerState.hover = -1;
        shpRenderHover();
      });
    }
    if ($("shpvInspector")) {
      $("shpvInspector").addEventListener("click", function (event) {
        var button = event.target.closest("[data-shp-copy]");
        if (!button) return;
        var value = button.getAttribute("data-shp-copy");
        shpCopyText(value).then(function (ok) {
          shpvToast(ok ? "已复制 " + value : "复制失败，请手动复制");
        });
      });
    }
    if ($("shpviClose")) {
      $("shpviClose").addEventListener("click", function () { shpSelectLayer(-1); });
    }
    window.addEventListener("resize", function () {
      if (!$("shpViewer") || $("shpViewer").hidden || !shpViewerState.design) return;
      if (shpViewerState.fit) shpViewerScale(true);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !$("shpViewer") || $("shpViewer").hidden) return;
      if (shpViewerState.sel >= 0) shpSelectLayer(-1);
      else closeViewer();
    });
  }

  function initProjectSettings() {
    var page = $("projectSettings");
    if (!page) return;

    $("psBack").addEventListener("click", function () {
      go("/item/project/stage?pid=" + encodeURIComponent(psState.pid));
    });

    page.addEventListener("click", function (event) {
      var tab = event.target.closest("[data-ps-tab]");
      if (tab) {
        psState.tab = tab.getAttribute("data-ps-tab");
        psRenderTabs();
        if (psState.tab === "audit" && !psState.auditLoaded) {
          psLoadAudit().catch(function (error) {
            psToast((error && error.message) || "读取访问审计失败");
          });
        }
        if (psState.tab === "developer" && !psState.tokensLoaded) {
          psLoadTokens().catch(function (error) {
            psToast((error && error.message) || "读取 API Token 失败");
          });
        }
        if (psState.tab === "developer") {
          psLoadPackage().catch(function (error) {
            psToast((error && error.message) || "读取设计稿失败");
          });
        }
        if (psState.tab === "integrations" && !psState.webhookLoaded) {
          psLoadWebhook().catch(function (error) {
            psToast((error && error.message) || "读取 Webhook 失败");
          });
        }
        return;
      }
      if (event.target.closest("#psTokenCreate")) {
        psCreateToken();
        return;
      }
      if (event.target.closest("#psPackageDownload")) {
        psDownloadPackage();
        return;
      }
      if (event.target.closest("#psTokenCopy")) {
        var raw = psState.tokenRaw || (($("psTokenValue") || {}).textContent || "");
        if (raw && navigator.clipboard) {
          navigator.clipboard.writeText(raw).then(function () { psToast("Token 已复制"); }, function () { psToast("复制失败，请手动选择"); });
        } else {
          psToast("请手动选择 Token 复制");
        }
        return;
      }
      var revokeToken = event.target.closest("[data-token-revoke]");
      if (revokeToken) {
        var tokenId = revokeToken.getAttribute("data-token-revoke");
        psDialog({
          title: "撤销 API Token",
          text: "撤销后使用这个 Token 的 CLI / CI 会立即失效。",
          confirm: "撤销",
          danger: true,
          onConfirm: function () {
            return window.YTCloud.revokeToken(psState.pid, tokenId).then(function () {
              psToast("Token 已撤销");
              return psLoadTokens();
            });
          }
        });
        return;
      }
      if (event.target.closest("#psHookSave")) {
        psSaveWebhook();
        return;
      }
      if (event.target.closest("#psHookTest")) {
        psTestWebhook();
        return;
      }
      if (event.target.closest("#psHookDelete")) {
        psDeleteWebhook();
        return;
      }
      if (event.target.closest("#psHookDeliveryRefresh")) {
        psLoadDeliveries();
        return;
      }
      if (event.target.closest("#psHookDeliveryClear")) {
        psClearDeliveries();
        return;
      }
      var resendDelivery = event.target.closest("[data-hook-resend]");
      if (resendDelivery) {
        psResendDelivery(resendDelivery.getAttribute("data-hook-resend"), resendDelivery);
        return;
      }
      if (event.target.closest("#psHookSecretGen")) {
        psGenerateSecret();
        return;
      }
      if (event.target.closest("#psAuditLoadMore")) {
        psLoadAudit(true).catch(function (error) {
          psToast((error && error.message) || "读取更多访问记录失败");
        });
        return;
      }
      if (event.target.closest("#psAuditExport")) {
        psExportAudit();
        return;
      }
      if (event.target.closest("#psAuditRefresh")) {
        psState.auditLoaded = false;
        psLoadAudit().catch(function (error) {
          psToast((error && error.message) || "读取访问审计失败");
        });
        return;
      }
      var remove = event.target.closest("[data-ps-remove]");
      if (remove) {
        var member = psState.members.filter(function (item) { return item.userId === remove.getAttribute("data-ps-remove"); })[0];
        if (!member) return;
        psDialog({
          title: "移除项目成员",
          text: "把「" + (member.name || member.account) + "」移出这个项目？对方仍在团队里。",
          confirm: "移除",
          danger: true,
          onConfirm: function () {
            return window.YTCloud.removeProjectMember(psState.project.id, member.userId).then(function () {
              psToast("已移除项目成员");
              return psLoad();
            });
          }
        });
        return;
      }
      if (event.target.closest("#psSearchBtn")) {
        var wrap = $("psSearchWrap");
        wrap.hidden = false;
        $("psMemberSearch").focus();
        return;
      }
      if (event.target.closest("#psAddMember")) {
        psAddMemberDialog();
        return;
      }
      if (event.target.closest("#psBatchAdd")) {
        psBatchAddDialog();
        return;
      }
      if (event.target.closest("#psBatchRemove")) {
        psBatchRemoveDialog();
        return;
      }
      if (event.target.closest("#psRenameProject")) {
        psRenameDialog();
        return;
      }
      if (event.target.closest("#psWebhook")) {
        if (!psState.me || !psState.me.canManage) return;
        psState.tab = "integrations";
        psRenderTabs();
        if (!psState.webhookLoaded) {
          psLoadWebhook().catch(function (error) {
            psToast((error && error.message) || "读取 Webhook 失败");
          });
        }
        return;
      }
      if (event.target.closest("#psDeleteProject")) {
        psDeleteDialog();
        return;
      }
      if (event.target.closest("#psLeaveProject")) {
        psLeaveDialog();
        return;
      }
    });

    page.addEventListener("change", function (event) {
      if (event.target.id === "psHookDeliveryEvent" || event.target.id === "psHookDeliveryStatus") {
        psState.deliveriesEvent = $("psHookDeliveryEvent").value;
        psState.deliveriesOk = $("psHookDeliveryStatus").value;
        psLoadDeliveries();
        return;
      }
      if (event.target.id === "psAuditActor" || event.target.id === "psAuditKind" ||
        event.target.id === "psAuditFrom" || event.target.id === "psAuditTo") {
        psState.auditActor = $("psAuditActor").value;
        psState.auditKind = $("psAuditKind").value;
        psState.auditFrom = $("psAuditFrom").value;
        psState.auditTo = $("psAuditTo").value;
        psState.auditLoaded = false;
        psLoadAudit().catch(function (error) {
          psToast((error && error.message) || "读取访问审计失败");
        });
        return;
      }
      var select = event.target.closest("[data-ps-select]");
      if (select) {
        var userId = select.getAttribute("data-ps-select");
        if (select.checked) psState.selected[userId] = true;
        else delete psState.selected[userId];
        psRender();
        return;
      }
      if (event.target.id === "psSelectAll") {
        var checked = event.target.checked;
        var creator = psState.project && psState.project.creator;
        psFilteredMembers().forEach(function (member) {
          if (member.userId === creator) return;
          if (checked) psState.selected[member.userId] = true;
          else delete psState.selected[member.userId];
        });
        psRender();
        return;
      }
      var role = event.target.closest("[data-ps-role]");
      if (role) {
        var userId = role.getAttribute("data-ps-role");
        window.YTCloud.setProjectMemberRole(psState.project.id, userId, role.value).then(function () {
          psToast("项目角色已更新");
          return psLoad();
        }).catch(function (error) {
          psToast((error && error.message) || "修改失败");
          psLoad();
        });
        return;
      }
      var approvalToggle = event.target.closest("#psApprovalEnabled");
      if (approvalToggle && psState.project) {
        var enabled = approvalToggle.checked;
        window.WB_SET_APPROVAL(psState.project.id, enabled);
        if (window.YTCloud && window.YTCloud.updateProject) {
          window.YTCloud.updateProject(psState.project.id, { approvalEnabled: enabled }).then(function (project) {
            psState.project = project;
            psToast(enabled ? "已启用评论验收" : "已关闭评论验收");
          }).catch(function (error) {
            psToast((error && error.message) || "修改失败");
            psLoad();
          });
        } else {
          psToast(enabled ? "已启用评论验收" : "已关闭评论验收");
        }
        return;
      }
      var category = event.target.closest('input[name="ps-category"]');
      if (category && psState.project) {
        window.YTCloud.updateProject(psState.project.id, { category: category.value }).then(function (project) {
          psState.project = project;
          psToast("项目分类已更新");
        }).catch(function (error) {
          psToast((error && error.message) || "修改失败");
          psLoad();
        });
      }
    });

    if ($("psMemberSearch")) {
      $("psMemberSearch").addEventListener("input", function () {
        psState.query = this.value;
        psRender();
      });
    }
  }

  function openCloudModal() {
    closeWbMenus();
    refreshCloudUi();
    var modal = $("wbCloudModal");
    if (modal) modal.removeAttribute("hidden");
    var accountInput = $("wbCloudAccount");
    if (accountInput && !accountInput.value) {
      accountInput.value = state.account || readSavedAccount() || "";
    }
    var passwordInput = $("wbCloudPassword");
    if (passwordInput) passwordInput.value = "";
    var input = $("wbCloudUrl");
    if (input) {
      window.setTimeout(function () { input.focus(); }, 40);
    }
  }

  function connectCloud() {
    var input = $("wbCloudUrl");
    var button = $("wbCloudConnect");
    var value = input ? input.value.trim() : "";
    var account = ($("wbCloudAccount") && $("wbCloudAccount").value.trim()) || state.account || readSavedAccount();
    var password = $("wbCloudPassword") ? $("wbCloudPassword").value : "";
    var registerButton = $("wbCloudRegister");
    var error = $("wbCloudError");
    if (error) {
      error.hidden = true;
      error.textContent = "";
    }
    if (registerButton) registerButton.hidden = true;
    if (!value) {
      if (error) {
        error.hidden = false;
        error.textContent = "请填写服务端地址，例如 http://127.0.0.1:8787";
      }
      return;
    }
    if (!account || !password) {
      if (error) {
        error.hidden = false;
        error.textContent = "请填写账号和密码";
      }
      return;
    }
    if (button) {
      button.disabled = true;
      button.textContent = "连接中…";
    }
    window.YTCloud.setBase(value);
    window.YTCloud.probe({ force: true }).then(function (online) {
      if (!online) throw new Error(window.YTCloud.status().error || "无法连接服务端");
      return window.YTCloud.signIn(account, password);
    }).then(function () {
      return pullCloudProjects();
    }).then(function (list) {
      refreshCloudUi();
      startNotifications();
      showWbToast("已连接服务端 · " + list.length + " 个云端项目");
    }).catch(function (failure) {
      refreshCloudUi();
      if (error) {
        error.hidden = false;
        error.textContent = (failure && failure.message) || "连接失败";
      }
      /* A fresh server answers invalid_credentials because no account exists
         yet; offer to create the first one with the same fields. */
      if (registerButton && failure && (failure.status === 401 || failure.code === "invalid_credentials")) {
        registerButton.hidden = false;
      }
    }).then(function () {
      if (button) {
        button.disabled = false;
        button.textContent = "连接";
      }
    });
  }

  function registerCloud() {
    var button = $("wbCloudRegister");
    var error = $("wbCloudError");
    var account = ($("wbCloudAccount") && $("wbCloudAccount").value.trim()) || "";
    var password = $("wbCloudPassword") ? $("wbCloudPassword").value : "";
    var name = state.account || readSavedAccount() || "";
    if (!account || !password) {
      if (error) {
        error.hidden = false;
        error.textContent = "请填写账号和密码";
      }
      return;
    }
    if (button) {
      button.disabled = true;
      button.textContent = "正在创建…";
    }
    window.YTCloud.register(account, password, name).then(function () {
      return pullCloudProjects();
    }).then(function (list) {
      refreshCloudUi();
      if (button) button.hidden = true;
      startNotifications();
      showWbToast("已创建账号并连接 · " + list.length + " 个云端项目");
    }).catch(function (failure) {
      if (error) {
        error.hidden = false;
        error.textContent = (failure && failure.message) || "创建失败";
      }
    }).then(function () {
      if (button) {
        button.disabled = false;
        button.textContent = "这台服务器还没有账号，用上面的账号和密码创建第一个";
      }
    });
  }

  function syncCloudProjects() {
    if (!window.YTCloud) return;
    window.YTCloud.probe({ force: true }).then(function (online) {
      if (!online) throw new Error(window.YTCloud.status().error || "服务端未连接");
      var password = $("wbCloudPassword") ? $("wbCloudPassword").value : "";
      var account = ($("wbCloudAccount") && $("wbCloudAccount").value.trim()) || state.account || readSavedAccount();
      return window.YTCloud.signIn(account, password);
    }).then(function (user) {
      if (!user) throw new Error("需要账号和密码才能同步");
      return pullCloudProjects();
    }).then(function (list) {
      showWbToast("已同步 " + list.length + " 个云端项目");
    }).catch(function (failure) {
      var error = $("wbCloudError");
      if (error) {
        error.hidden = false;
        error.textContent = (failure && failure.message) || "同步失败";
      }
    });
  }

  function forgetCloud() {
    if (!window.YTCloud) return;
    stopNotifications();
    window.YTCloud.signOut();
    window.YTCloud.setBase("");
    refreshCloudUi();
    showWbToast("已断开服务端，回到本地模式");
  }

  function bindCloudUi() {
    if (!window.YTCloud) return;
    if ($("wbCloudChip")) {
      $("wbCloudChip").addEventListener("click", function (event) {
        event.stopPropagation();
        openCloudModal();
      });
    }
    if ($("wbCloudRow")) {
      $("wbCloudRow").addEventListener("click", function (event) {
        event.stopPropagation();
        openCloudModal();
      });
    }
    if ($("wbAdminRow")) {
      $("wbAdminRow").addEventListener("click", function (event) {
        event.stopPropagation();
        closeWbMenus();
        go("/admin/members?tid=" + encodeURIComponent(state.teamId || ""));
      });
    }
    if ($("wbCloudConnect")) $("wbCloudConnect").addEventListener("click", connectCloud);
    if ($("wbCloudRegister")) $("wbCloudRegister").addEventListener("click", registerCloud);
    if ($("wbCloudSync")) $("wbCloudSync").addEventListener("click", syncCloudProjects);
    if ($("wbCloudForget")) $("wbCloudForget").addEventListener("click", forgetCloud);
    Array.prototype.forEach.call(document.querySelectorAll("#wbCloudModal [data-close]"), function (node) {
      node.addEventListener("click", function () { closeWbModal("wbCloudModal"); });
    });
    if ($("wbCloudUrl")) {
      $("wbCloudUrl").addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          connectCloud();
        }
      });
    }
    initCloud();
  }

  function refreshWorkbenchIdentity() {
    var account = state.account || "demo@lantu.example";
    var name = "蓝兔用户";
    var initial = "云";

    if (account.indexOf("@") > 0) {
      var local = account.split("@")[0];
      if (local) {
        name = local;
        initial = local.charAt(0).toUpperCase();
      }
    }

    $("wbAvatarText").textContent = initial;
    $("wbMenuAvatar").textContent = initial;
    $("wbMenuName").textContent = name;
    $("wbMenuAccount").textContent = maskWbAccount(account);
  }

  function openWbInvite() {
    /* The real invite flow lives in team administration; the old demo link
       pointed at a non-existent lantu.example URL. */
    closeWbMenus();
    go("/admin/members?tid=" + encodeURIComponent(state.teamId || ""));
  }

  function copyWbInvite() {
    var input = $("wbInviteLink");
    var text = input.value;
    function done() {
      showWbToast("邀请链接复制成功！");
    }
    function fallback() {
      input.removeAttribute("readonly");
      input.select();
      try {
        document.execCommand("copy");
        done();
      } catch (error) {
        showWbToast("复制失败，请手动复制");
      }
      input.setAttribute("readonly", "readonly");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(done, fallback);
      } catch (error) {
        fallback();
      }
    } else {
      fallback();
    }
  }

  function wbPasswordMessage(message) {
    var error = $("wbPasswordError");
    if (!error) return;
    error.textContent = message || "";
    error.hidden = !message;
  }

  function openWbPassword() {
    if (!$("wbPasswordModal")) return;
    closeWbMenus();
    $("wbPasswordCurrent").value = "";
    $("wbPasswordNext").value = "";
    $("wbPasswordRepeat").value = "";
    wbPasswordMessage("");
    openWbModal("wbPasswordModal");
    window.setTimeout(function () { $("wbPasswordCurrent").focus(); }, 30);
  }

  async function submitWbPassword() {
    var current = $("wbPasswordCurrent").value;
    var next = $("wbPasswordNext").value;
    var repeat = $("wbPasswordRepeat").value;
    if (!current) return wbPasswordMessage("请输入当前密码");
    if (next.length < 8) return wbPasswordMessage("新密码至少 8 位");
    if (next !== repeat) return wbPasswordMessage("两次输入的新密码不一致");
    if (!window.YTCloud || !window.YTCloud.changePassword) return wbPasswordMessage("当前页面没有连接服务端");
    var button = $("wbPasswordSave");
    var original = button.textContent;
    button.disabled = true;
    button.textContent = "保存中…";
    wbPasswordMessage("");
    try {
      await window.YTCloud.changePassword(current, next);
      closeWbModal("wbPasswordModal");
      $("wbPasswordCurrent").value = "";
      $("wbPasswordNext").value = "";
      $("wbPasswordRepeat").value = "";
      showWbToast("密码已修改，其他设备需要重新登录");
    } catch (error) {
      wbPasswordMessage((error && error.message) || "修改密码失败");
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  /* Sign-in devices: active web sessions of the account, with one-device and
     all-other-devices revocation. */
  var wbSessionsState = { rows: [], loaded: false };

  function wbSessionMessage(message) {
    var error = $("wbSessionError");
    if (!error) return;
    error.textContent = message || "";
    error.hidden = !message;
  }

  function wbSessionTime(value) {
    var date = new Date(value || "");
    if (isNaN(date.getTime())) return String(value || "");
    function two(n) { return n < 10 ? "0" + n : String(n); }
    return date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
      " " + two(date.getHours()) + ":" + two(date.getMinutes());
  }

  function wbSessionDeviceLabel(userAgent) {
    var text = String(userAgent || "");
    var browser = /Edg\//i.test(text) ? "Edge"
      : /OPR\//i.test(text) ? "Opera"
      : /Chrome\//i.test(text) ? "Chrome"
      : /Firefox\//i.test(text) ? "Firefox"
      : /Safari\//i.test(text) ? "Safari"
      : /curl\//i.test(text) ? "curl"
      : /node/i.test(text) ? "Node.js"
      : "网页浏览器";
    var system = /iPhone|iPad/i.test(text) ? "iOS"
      : /Android/i.test(text) ? "Android"
      : /Mac OS X|Macintosh/i.test(text) ? "macOS"
      : /Windows/i.test(text) ? "Windows"
      : /Linux/i.test(text) ? "Linux"
      : "";
    return system ? browser + " · " + system : browser;
  }

  function wbRenderSessions() {
    var list = $("wbSessionList");
    var empty = $("wbSessionEmpty");
    if (!list) return;
    var rows = wbSessionsState.rows;
    if (!rows.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = !wbSessionsState.loaded;
      return;
    }
    if (empty) empty.hidden = true;
    list.innerHTML = rows.map(function (session) {
      var meta = "登录于 " + wbSessionTime(session.createdAt) + " · 有效至 " + wbSessionTime(session.expiresAt);
      if (session.ip) meta += " · IP " + session.ip;
      return '<div class="ps-token-row" data-session-row="' + wbEscape(session.id) + '">' +
        '<div class="ps-token-row-main"><b>' + wbEscape(wbSessionDeviceLabel(session.userAgent)) +
          (session.current ? ' <em class="wb-session-current">当前设备</em>' : "") + "</b>" +
          "<span>" + wbEscape(meta) + "</span></div>" +
        (session.current ? "" : '<button type="button" data-session-revoke="' + wbEscape(session.id) + '">退出</button>') +
      "</div>";
    }).join("");
  }

  async function wbLoadSessions() {
    if (!window.YTCloud || !window.YTCloud.listSessions) return;
    wbSessionsState.rows = await window.YTCloud.listSessions();
    wbSessionsState.loaded = true;
    wbRenderSessions();
  }

  function openWbSessions() {
    if (!$("wbSessionsModal")) return;
    closeWbMenus();
    wbSessionsState = { rows: [], loaded: false };
    wbSessionMessage("");
    wbRenderSessions();
    if ($("wbSessionsRevokeOthers")) $("wbSessionsRevokeOthers").disabled = false;
    openWbModal("wbSessionsModal");
    wbLoadSessions().catch(function (error) {
      wbSessionMessage((error && error.message) || "读取登录设备失败");
    });
  }

  async function wbRevokeOneSession(id) {
    if (!id) return;
    wbSessionMessage("");
    try {
      await window.YTCloud.revokeSession(id);
      showWbToast("已退出该设备");
      await wbLoadSessions();
    } catch (error) {
      wbSessionMessage((error && error.message) || "退出设备失败");
    }
  }

  async function wbRevokeOtherSessions() {
    var button = $("wbSessionsRevokeOthers");
    if (button && button.disabled) return;
    wbSessionMessage("");
    if (button) button.disabled = true;
    try {
      var result = await window.YTCloud.revokeOtherSessions();
      showWbToast(result && result.removed ? "已退出 " + result.removed + " 台其他设备" : "没有其他登录设备");
      await wbLoadSessions();
    } catch (error) {
      wbSessionMessage((error && error.message) || "退出其他设备失败");
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* Account tokens: for agents and CLIs that work across projects. A project's own tokens are in its settings. */
  var wbTokens = { rows: [], loaded: false, raw: "" };

  function wbTokenMessage(message) {
    var error = $("wbTokenError");
    if (!error) return;
    error.textContent = message || "";
    error.hidden = !message;
  }

  function wbRenderTokens() {
    var list = $("wbTokenList");
    var empty = $("wbTokenEmpty");
    if (!list) return;
    var rows = wbTokens.rows;
    if (!rows.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = !wbTokens.loaded;
      return;
    }
    if (empty) empty.hidden = true;
    list.innerHTML = rows.map(function (token) {
      return tokenRowHtml(token, token.kind === "oauth" ? "OAuth 客户端" : "个人");
    }).join("");
  }

  async function wbLoadTokens() {
    if (!window.YTCloud || !window.YTCloud.listAccountTokens) return;
    wbTokens.rows = await window.YTCloud.listAccountTokens();
    wbTokens.loaded = true;
    wbRenderTokens();
  }

  function openWbTokens() {
    if (!$("wbTokensModal")) return;
    closeWbMenus();
    wbTokens = { rows: [], loaded: false, raw: "" };
    wbTokenMessage("");
    wbRenderTokens();
    if ($("wbTokenNew")) $("wbTokenNew").hidden = true;
    if ($("wbTokenValue")) $("wbTokenValue").textContent = "";
    openWbModal("wbTokensModal");
    wbLoadTokens().catch(function (error) {
      wbTokenMessage((error && error.message) || "读取账号 Token 失败");
    });
  }

  async function wbCreateToken() {
    var button = $("wbTokenCreate");
    if (button.disabled) return;
    button.disabled = true;
    wbTokenMessage("");
    try {
      var payload = await window.YTCloud.createAccountToken({
        name: String(($("wbTokenName") || {}).value || "").trim() || "Agent",
        download: Boolean($("wbTokenDownload") && $("wbTokenDownload").checked),
        write: Boolean($("wbTokenWrite") && $("wbTokenWrite").checked),
        manage: Boolean($("wbTokenManage") && $("wbTokenManage").checked),
        team: Boolean($("wbTokenTeam") && $("wbTokenTeam").checked),
        expiresInDays: Number(($("wbTokenExpiry") || {}).value || 0)
      });
      wbTokens.raw = payload.token || "";
      if ($("wbTokenValue")) $("wbTokenValue").textContent = wbTokens.raw;
      if ($("wbTokenNew")) $("wbTokenNew").hidden = !wbTokens.raw;
      if ($("wbTokenName")) $("wbTokenName").value = "";
      ["wbTokenDownload", "wbTokenWrite", "wbTokenManage", "wbTokenTeam"].forEach(function (id) {
        if ($(id)) $(id).checked = false;
      });
      await wbLoadTokens();
      showWbToast("Token 已创建，请现在复制保存");
    } catch (error) {
      wbTokenMessage((error && error.message) || "创建 Token 失败");
    } finally {
      button.disabled = false;
    }
  }

  function wbCopyToken() {
    var raw = wbTokens.raw || (($("wbTokenValue") || {}).textContent || "");
    if (raw && navigator.clipboard) {
      navigator.clipboard.writeText(raw).then(function () { showWbToast("Token 已复制"); }, function () { showWbToast("复制失败，请手动选择"); });
    } else {
      showWbToast("请手动选择 Token 复制");
    }
  }

  function wbRevokeToken(tokenId) {
    wbDialog({
      title: "撤销账号 Token",
      text: "撤销后使用这个 Token 的 Agent / CLI 会立即失效。",
      confirm: "撤销",
      danger: true,
      onConfirm: function () {
        return window.YTCloud.revokeAccountToken(tokenId).then(function () {
          showWbToast("Token 已撤销");
          return wbLoadTokens();
        });
      }
    });
  }

  var wbNotifyState = { items: [], unread: 0, loading: false, loaded: false };

  function wbNotifyTime(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var now = new Date();
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    if (date.toDateString() === now.toDateString()) {
      return pad(date.getHours()) + ":" + pad(date.getMinutes());
    }
    return (date.getMonth() + 1) + "月" + date.getDate() + "日";
  }

  function wbNotifyText(item) {
    var payload = item.payload || {};
    var who = payload.by || "同事";
    var project = payload.projectName || "项目";
    if (item.kind === "comment.mentioned") return who + " 在「" + project + "」@了你：" + (payload.excerpt || "");
    if (item.kind === "comment.created") return who + " 评论了「" + project + "」：" + (payload.excerpt || "");
    if (item.kind === "comment.review") return who + " 请你验收「" + project + "」的评论：" + (payload.excerpt || "");
    if (item.kind === "comment.approved") return who + " 通过了你在「" + project + "」的评论：" + (payload.excerpt || "");
    if (item.kind === "comment.status") {
      var action = payload.status === "approved" ? "通过了" : payload.status === "resolved" ? "解决了" : "重新打开了";
      return who + " " + action + "「" + project + "」的评论：" + (payload.excerpt || "");
    }
    if (item.kind === "comment.resolved") return who + " 解决了「" + project + "」的评论";
    if (item.kind === "comment.reopened") return who + " 重新打开了「" + project + "」的评论";
    if (item.kind === "design.saved") return who + " 在「" + project + "」上传了新的设计稿";
    if (item.kind === "design.deleted") return who + " 删除了「" + project + "」的设计稿";
    if (item.kind === "version.restored") return who + " 把「" + project + "」恢复到版本 " + (payload.version || "");
    if (item.kind === "webhook.failed") {
      var what = payload.eventLabel || payload.event || "Webhook";
      var status = payload.status ? "HTTP " + payload.status : "发送失败";
      return "「" + project + "」Webhook 连续失败：" + what + " · " + status +
        (payload.attempts ? " · " + payload.attempts + " 次尝试" : "");
    }
    if (item.kind === "team.join.requested") return (payload.by || "有人") + " 申请加入「" + (payload.teamName || "团队") + "」";
    if (item.kind === "team.join.approved") return "你的加入申请已通过";
    if (item.kind === "team.join.rejected") return "你的加入申请被拒绝";
    if (item.kind === "project.created") return who + " 创建了项目「" + project + "」";
    if (item.kind === "project.member.added") return "你被加入项目「" + project + "」";
    if (String(item.kind || "").indexOf("component.") === 0) return "组件库有新动态";
    return who + " 有新动态";
  }

  function wbUpdateNotifyDot() {
    var dot = $("wbNotifyDot");
    if (dot) dot.hidden = !(wbNotifyState.unread > 0);
  }

  function wbRenderNotifications() {
    var list = $("wbNotifyList");
    if (!list) return;
    var items = wbNotifyState.items;
    var summary = $("wbNotifySummary");
    if (summary) {
      summary.textContent = (wbNotifyState.unread ? wbNotifyState.unread + " 条未读 · " : "") + "共 " + items.length + " 条";
    }
    var empty = $("wbNotifyEmpty");
    if (empty) empty.hidden = items.length > 0;
    list.innerHTML = items.map(function (item, index) {
      var payload = item.payload || {};
      var meta = (payload.projectName || (String(item.kind || "").indexOf("team.") === 0 ? "团队" : "通知")) +
        " · " + wbNotifyTime(item.createdAt);
      return '<button type="button" class="wb-notify-item' + (item.readAt ? "" : " is-unread") + '" data-notify-index="' + index + '">' +
        '<span class="wb-notify-dot" aria-hidden="true"></span>' +
        '<span class="wb-notify-main"><span class="wb-notify-text">' + wbEscape(wbNotifyText(item)) + "</span>" +
        '<span class="wb-notify-meta">' + wbEscape(meta) + "</span></span></button>";
    }).join("");
  }

  async function wbLoadNotifications() {
    var error = $("wbNotifyError");
    if (error) error.hidden = true;
    if (wbNotifyState.loading) return;
    if (!window.YTCloud || !window.YTCloud.listNotifications) return;
    if (!window.YTCloud.status().online) {
      if (error) {
        error.textContent = "连接服务端后才能查看通知";
        error.hidden = false;
      }
      return;
    }
    wbNotifyState.loading = true;
    try {
      var payload = await window.YTCloud.listNotifications();
      wbNotifyState.items = (payload && payload.notifications) || [];
      wbNotifyState.unread = Number(payload && payload.unread) || 0;
      wbNotifyState.loaded = true;
      wbRenderNotifications();
      wbUpdateNotifyDot();
    } catch (failure) {
      if (error) {
        error.textContent = (failure && failure.message) || "读取通知失败";
        error.hidden = false;
      }
    } finally {
      wbNotifyState.loading = false;
    }
  }

  function wbOpenNotifications() {
    closeWbMenus();
    wbNotifyState.loaded = false;
    openWbModal("wbNotifyModal");
    wbLoadNotifications();
  }

  function wbOpenNotification(item) {
    if (!item) return;
    if (!item.readAt) {
      item.readAt = new Date().toISOString();
      wbNotifyState.unread = Math.max(0, wbNotifyState.unread - 1);
      wbUpdateNotifyDot();
      wbRenderNotifications();
      if (window.YTCloud && window.YTCloud.markNotificationsRead) {
        window.YTCloud.markNotificationsRead([item.id]).catch(function () { /* best effort */ });
      }
    }
    closeWbModal("wbNotifyModal");
    var payload = item.payload || {};
    if (String(item.kind || "").indexOf("team.") === 0) {
      go("/admin/approvals?tid=" + encodeURIComponent(payload.teamId || state.teamId || ""));
      return;
    }
    if (!item.projectId) return;
    var hash = "/item/project/stage?tid=" + encodeURIComponent(payload.teamId || state.teamId || "demo-team") +
      "&pid=" + encodeURIComponent(item.projectId);
    if (payload.designId) hash += "&design=" + encodeURIComponent(payload.designId);
    if (payload.boardIndex != null) hash += "&artboard=" + encodeURIComponent(payload.boardIndex);
    if (payload.commentId) hash += "&comment=" + encodeURIComponent(payload.commentId);
    go(hash);
  }

  async function wbMarkAllNotifications() {
    if (!wbNotifyState.items.length) return;
    var ids = wbNotifyState.items.map(function (item) { return item.id; }).filter(Boolean);
    try {
      if (window.YTCloud && window.YTCloud.markNotificationsRead) {
        await window.YTCloud.markNotificationsRead(ids);
      }
      var now = new Date().toISOString();
      wbNotifyState.items.forEach(function (item) {
        if (!item.readAt) item.readAt = now;
      });
      wbNotifyState.unread = 0;
      wbRenderNotifications();
      wbUpdateNotifyDot();
    } catch (failure) {
      var error = $("wbNotifyError");
      if (error) {
        error.textContent = (failure && failure.message) || "标记已读失败";
        error.hidden = false;
      }
    }
  }

  var wbSearchTimer = null;
  var wbSearchSeq = 0;
  var wbSearchActiveIndex = -1;
  var wbSearchAnchorInput = null;
  var wbSearchStarredOnly = false;
  var wbSearchState = {
    query: "", projects: [], designs: [], designHasMore: false,
    projectHasMore: false, projectTotal: 0, loading: false, error: ""
  };
  try {
    wbSearchStarredOnly = window.localStorage.getItem("yt_search_starred_only") === "1";
  } catch (error) {
    wbSearchStarredOnly = false;
  }

  function wbSearchPanel() {
    return $("wbSearchPanel");
  }

  function wbSearchRows() {
    var panel = wbSearchPanel();
    if (!panel) return [];
    return Array.prototype.slice.call(panel.querySelectorAll("[data-search-design], [data-search-project]"));
  }

  function wbSearchToolsHtml() {
    return '<div class="wb-search-tools"><span>' + (wbSearchStarredOnly ? "收藏项目" : "全团队") +
      " · ↑↓ 选择 · Enter 打开</span>" +
      '<button type="button" class="wb-search-filter' + (wbSearchStarredOnly ? " is-active" : "") +
      '" data-search-starred aria-pressed="' + (wbSearchStarredOnly ? "true" : "false") + '">只看收藏</button></div>';
  }

  function wbClearSearchActive() {
    wbSearchActiveIndex = -1;
    var rows = wbSearchRows();
    rows.forEach(function (row) {
      row.classList.remove("is-active");
      row.setAttribute("aria-selected", "false");
    });
    ["wbSearchInput", "wbMobileSearchInput"].forEach(function (id) {
      var input = $(id);
      if (!input) return;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    });
  }

  function wbPrepareSearchRows() {
    wbSearchActiveIndex = -1;
    var rows = wbSearchRows();
    rows.forEach(function (row, index) {
      row.id = "wbSearchOpt-" + index;
      row.setAttribute("aria-selected", "false");
    });
    var input = wbSearchAnchorInput || $("wbSearchInput");
    if (input) {
      input.setAttribute("aria-expanded", "true");
      input.removeAttribute("aria-activedescendant");
    }
  }

  function wbSetSearchActive(index) {
    var rows = wbSearchRows();
    if (!rows.length) return;
    if (index < 0) index = rows.length - 1;
    if (index >= rows.length) index = 0;
    wbSearchActiveIndex = index;
    rows.forEach(function (row, i) {
      var active = i === index;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-selected", active ? "true" : "false");
    });
    var input = wbSearchAnchorInput || $("wbSearchInput");
    if (input) input.setAttribute("aria-activedescendant", rows[index].id);
    rows[index].scrollIntoView({ block: "nearest" });
  }

  function wbPositionSearchPanel(anchor) {
    var panel = wbSearchPanel();
    if (!panel || !anchor) return;
    var rect = anchor.getBoundingClientRect();
    var width = Math.min(480, window.innerWidth - 24);
    var left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    panel.style.width = width + "px";
    panel.style.left = Math.round(left) + "px";
    panel.style.top = Math.round(rect.bottom + 8) + "px";
    panel.style.maxHeight = Math.max(140, window.innerHeight - rect.bottom - 24) + "px";
  }

  function wbHideGlobalSearch() {
    if (wbSearchTimer) {
      window.clearTimeout(wbSearchTimer);
      wbSearchTimer = null;
    }
    wbSearchSeq += 1;
    wbClearSearchActive();
    wbSearchAnchorInput = null;
    var panel = wbSearchPanel();
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = "";
    }
  }

  function wbHighlightMatch(value, query) {
    var text = String(value || "");
    var q = String(query || "").trim();
    var at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
    if (at < 0) return wbEscape(text);
    return wbEscape(text.slice(0, at)) + "<mark>" + wbEscape(text.slice(at, at + q.length)) + "</mark>" +
      wbEscape(text.slice(at + q.length));
  }

  function wbRenderGlobalSearch(payload, anchor) {
    var panel = wbSearchPanel();
    if (!panel) return;
    var projects = (payload && payload.projects) || [];
    var designs = (payload && payload.designs) || [];
    var query = (payload && payload.query) || "";
    var groups = "";
    if (designs.length) {
      groups += '<div class="wb-search-group"><div class="wb-search-title">设计稿</div>' +
        designs.map(function (item) {
          return '<button class="wb-search-row" type="button" role="option"' +
            ' data-search-design="' + wbEscape(item.designId) + '"' +
            ' data-search-pid="' + wbEscape(item.projectId) + '"' +
            ' data-search-tid="' + wbEscape(item.teamId || "") + '"' +
            ' title="' + wbEscape(item.projectName + " / " + item.name) + '">' +
            '<span class="wb-search-row-ico"><svg width="18" height="18" aria-hidden="true"><use href="#i-board"/></svg></span>' +
            '<span class="wb-search-row-text"><b>' + wbHighlightMatch(item.name, query) + "</b>" +
            "<small>" + wbEscape(item.projectName || "项目") + " · " + Number(item.artboards || 0) + " 张画板</small>" +
            (item.matches || []).slice(0, 2).map(function (line) {
              return '<span class="wb-search-hit">' + wbHighlightMatch(line, query) + "</span>";
            }).join("") +
            "</span>" +
            '<span class="wb-search-row-go">打开</span></button>';
        }).join("") + "</div>";
    }
    if (projects.length) {
      groups += '<div class="wb-search-group"><div class="wb-search-title">项目</div>' +
        projects.map(function (project) {
          return '<button class="wb-search-row" type="button" role="option"' +
            ' data-search-project="' + wbEscape(project.id) + '"' +
            ' data-search-tid="' + wbEscape(project.teamId || "") + '"' +
            ' title="' + wbEscape(project.name) + '">' +
            '<span class="wb-search-row-ico">' + wbIcon(project.type, 18) + "</span>" +
            '<span class="wb-search-row-text"><b>' + wbHighlightMatch(project.name, query) + "</b>" +
            "<small>" + Number(project.files || 0) + " 个文件 · " + Number(project.boards || 0) + " 张画板</small></span>" +
            '<span class="wb-search-row-go">打开</span></button>';
        }).join("") + "</div>";
    }
    if (!groups) {
      groups = '<div class="wb-search-empty">' + (wbSearchStarredOnly ? "收藏项目里没有找到" : "没有找到") +
        "「" + wbEscape(query) + "」</div>";
    } else if (payload.designHasMore || payload.projectHasMore) {
      groups += '<div class="wb-search-more"><button type="button" data-search-more' +
        (payload.loading ? " disabled" : "") + ">" + (payload.loading ? "加载中…" : "加载更多") + "</button>" +
        (payload.projectTotal ? '<span>项目共 ' + Number(payload.projectTotal) + " 个</span>" : "") + "</div>";
    }
    if (payload.error) groups += '<div class="wb-search-error">' + wbEscape(payload.error) + "</div>";
    panel.innerHTML = wbSearchToolsHtml() + groups;
    panel.hidden = false;
    wbPrepareSearchRows();
    wbPositionSearchPanel(anchor);
  }

  function wbApplySearchPayload(payload, append) {
    var nextProjects = (payload && payload.projects) || [];
    var nextDesigns = (payload && payload.designs) || [];
    if (append) {
      var seenProjects = {};
      var seenDesigns = {};
      wbSearchState.projects.forEach(function (item) { seenProjects[item.id] = true; });
      wbSearchState.designs.forEach(function (item) { seenDesigns[item.designId] = true; });
      nextProjects.forEach(function (item) {
        if (!seenProjects[item.id]) wbSearchState.projects.push(item);
      });
      nextDesigns.forEach(function (item) {
        if (!seenDesigns[item.designId]) wbSearchState.designs.push(item);
      });
    } else {
      wbSearchState.projects = nextProjects;
      wbSearchState.designs = nextDesigns;
    }
    wbSearchState.query = (payload && payload.query) || wbSearchState.query;
    wbSearchState.designHasMore = Boolean(payload && payload.designHasMore);
    wbSearchState.projectHasMore = Boolean(payload && payload.projectHasMore);
    wbSearchState.projectTotal = Number(payload && payload.projectTotal) || wbSearchState.projects.length;
    wbSearchState.loading = false;
  }

  function wbRequestSearch(more, query, anchor) {
    var panel = wbSearchPanel();
    if (!panel) return;
    var q = String(query || "").trim();
    if (!q || !wbCloudOnline() || !window.YTCloud.search) {
      wbHideGlobalSearch();
      return;
    }
    if (more && wbSearchState.loading) return;
    var seq = more ? wbSearchSeq : ++wbSearchSeq;
    wbSearchAnchorInput = anchor || wbSearchAnchorInput || $("wbSearchInput");
    if (!more) {
      wbSearchState = {
        query: q, projects: [], designs: [], designHasMore: false,
        projectHasMore: false, projectTotal: 0, loading: true, error: ""
      };
      wbClearSearchActive();
      panel.hidden = false;
      panel.innerHTML = wbSearchToolsHtml() + '<div class="wb-search-loading">正在搜索全团队…</div>';
      if (wbSearchAnchorInput) wbSearchAnchorInput.setAttribute("aria-expanded", "true");
      wbPositionSearchPanel(anchor);
    } else {
      wbSearchState.loading = true;
      wbSearchState.error = "";
      wbRenderGlobalSearch(wbSearchState, anchor);
    }
    window.YTCloud.search(q, {
      starred: wbSearchStarredOnly,
      limit: 20,
      offset: more ? wbSearchState.designs.length : 0,
      projectLimit: 8,
      projectOffset: more ? wbSearchState.projects.length : 0
    }).then(function (payload) {
      if (seq !== wbSearchSeq) return;
      wbApplySearchPayload(payload, more);
      wbRenderGlobalSearch(wbSearchState, anchor);
    }).catch(function (error) {
      if (seq !== wbSearchSeq) return;
      wbSearchState.loading = false;
      var message = (error && error.message) || "请稍后重试";
      if (more) {
        wbSearchState.error = "加载更多失败：" + message;
        wbRenderGlobalSearch(wbSearchState, anchor);
        return;
      }
      panel.innerHTML = wbSearchToolsHtml() + '<div class="wb-search-empty">搜索失败：' +
        wbEscape(message) + "</div>";
      if (wbSearchAnchorInput) wbSearchAnchorInput.setAttribute("aria-expanded", "true");
      wbPositionSearchPanel(anchor);
    });
  }

  function wbRunGlobalSearch(query, anchor) {
    wbRequestSearch(false, query, anchor);
  }

  function wbScheduleGlobalSearch(input) {
    if (wbSearchTimer) window.clearTimeout(wbSearchTimer);
    wbSearchSeq += 1;
    wbSearchAnchorInput = input || wbSearchAnchorInput;
    wbClearSearchActive();
    var value = input ? input.value : "";
    if (!String(value || "").trim()) {
      wbHideGlobalSearch();
      return;
    }
    wbSearchTimer = window.setTimeout(function () {
      wbSearchTimer = null;
      wbRunGlobalSearch(value, input);
    }, 220);
  }

  function wbOpenSearchResult(row) {
    var designId = row.getAttribute("data-search-design");
    var projectId = row.getAttribute("data-search-project") || row.getAttribute("data-search-pid");
    var teamId = row.getAttribute("data-search-tid") || "";
    if (!projectId) return;
    wbHideGlobalSearch();
    var url = "/item/project/stage?tid=" + encodeURIComponent(teamId || "demo-team") +
      "&pid=" + encodeURIComponent(projectId);
    if (designId) url += "&design=" + encodeURIComponent(designId);
    go(url);
  }

  var wbResourceState = {
    tokens: null, projects: [], query: "", project: "", loading: false, error: ""
  };

  var wbComponentState = {
    candidates: [], stats: null, projects: [], groups: [], manualGroups: [], selected: [], detail: null, codeMaps: [], codeMapCanEdit: false, codeMapHash: "", codeMapRaw: null,
    query: "", project: "", confidence: "high", hideNested: false, showIgnored: false, showConfirmedOnly: false,
    previewAvailable: false, previewVersion: "", shared: false, limit: 60, lastFilterKey: "",
    canEdit: false, lastFocus: null, detailFocus: null, loading: false, error: "",
    usage: null, usageLoading: false, usageError: ""
  };

  function wbComponentMatches(candidate) {
    var query = wbComponentState.query.trim().toLowerCase();
    if (candidate.ignored && !wbComponentState.showIgnored) return false;
    if (wbComponentState.showConfirmedOnly && !candidate.confirmed) return false;
    if (wbComponentState.hideNested && candidate.nested) return false;
    if (wbComponentState.confidence === "high" && candidate.confidence !== "high") return false;
    if (wbComponentState.confidence === "medium" && candidate.confidence === "low") return false;
    if (wbComponentState.project && !(candidate.sources || []).some(function (source) {
      return source.projectId === wbComponentState.project;
    })) return false;
    if (!query) return true;
    var text = [candidate.name, (candidate.namePath || []).join(" "), candidate.tokens && candidate.tokens.colors.join(" "),
      (candidate.sources || []).map(function (source) { return source.projectName + " " + source.designName; }).join(" ")]
      .join(" ").toLowerCase();
    return text.indexOf(query) > -1;
  }

  function wbComponentTeamId(projectId) {
    var project = (wbComponentState.projects || []).filter(function (item) {
      return item.id === projectId;
    })[0];
    return (project && project.teamId) || "demo-team";
  }

  function wbComponentSourcesHtml(candidate) {
    var list = (candidate.sources || []).slice(0, 2);
    if (!list.length) return "";
    return '<div class="wb-comp-sources">' + list.map(function (source) {
      return '<button type="button" data-component-source="' + wbEscape(candidate.key) + '" data-component-project="' +
        wbEscape(source.projectId) + '" data-component-design="' + wbEscape(source.designId) +
        '" data-component-board="' + Number(source.boardIndex || 0) + '" title="打开来源：' +
        wbEscape(source.projectName + " / " + source.designName) + '">' +
        wbEscape(source.projectName || "项目") + " · " + wbEscape(source.designName || "设计稿") + "</button>";
    }).join("") + ((candidate.sources || []).length > list.length
      ? "<span>+" + ((candidate.sources || []).length - list.length) + "</span>" : "") + "</div>";
  }

  function wbComponentPreview(candidate) {
    var shapes = candidate.preview || [];
    var size = candidate.size || {};
    var vw = Math.max(1, Number(size.w || 1));
    var vh = Math.max(1, Number(size.h || 1));
    var strokeWidth = Math.max(vw, vh) * 0.004;
    var inner = shapes.slice(0, 48).map(function (shape) {
      var stroke = shape.stroke ? ' stroke="' + wbEscape(shape.stroke) + '" stroke-width="' + strokeWidth + '"' : "";
      return '<rect x="' + (Number(shape.x || 0) * vw) + '" y="' + (Number(shape.y || 0) * vh) +
        '" width="' + Math.max(0, Number(shape.w || 0) * vw) + '" height="' + Math.max(0, Number(shape.h || 0) * vh) +
        '" rx="' + Math.max(0, Number(shape.radius || 0) * vw) + '" fill="' + wbEscape(shape.fill || "#EEF2F8") +
        '" opacity="' + (shape.text ? "0.5" : "1") + '"' + stroke + "/>";
    }).join("");
    if (!inner) inner = '<rect x="' + (0.08 * vw) + '" y="' + (0.25 * vh) + '" width="' + (0.84 * vw) +
      '" height="' + (0.5 * vh) + '" rx="' + (0.08 * vw) + '" fill="#E8EDF5"/>';
    var previewQuery = [];
    if (state.teamId) previewQuery.push("teamId=" + encodeURIComponent(state.teamId));
    if (wbComponentState.previewVersion) previewQuery.push("v=" + encodeURIComponent(wbComponentState.previewVersion));
    var shot = wbComponentState.previewAvailable && candidate.key
      ? '<img class="wb-comp-shot" loading="lazy" decoding="async" alt="" src="/api/components/preview/' +
        encodeURIComponent(candidate.key) +
        (previewQuery.length ? "?" + previewQuery.join("&") : "") +
        '" onerror="this.style.display=\'none\'">'
      : "";
    return '<div class="wb-comp-preview">' + shot + '<svg viewBox="0 0 ' + vw + " " + vh + '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
      inner + "</svg><b>" + Number(size.w || 0) + " × " +
      Number(size.h || 0) + "</b></div>";
  }

  function wbComponentGroupKey(candidate) {
    return String(candidate.name || "").toLowerCase() + "|" +
      Number(candidate.size && candidate.size.w || 0) + "|" +
      Number(candidate.size && candidate.size.h || 0);
  }

  function wbComponentManualGroup(candidate) {
    var groups = wbComponentState.manualGroups || [];
    for (var i = 0; i < groups.length; i += 1) {
      if ((groups[i].members || []).indexOf(candidate.key) > -1) return groups[i];
    }
    return null;
  }

  function wbComponentGroups(rows) {
    var map = {};
    (rows || []).forEach(function (candidate) {
      var manual = wbComponentManualGroup(candidate);
      var key = manual ? "manual:" + manual.key : wbComponentGroupKey(candidate);
      var group = map[key];
      if (!group) {
        group = {
          key: candidate.key,
          name: manual ? manual.name : candidate.name,
          namePath: candidate.namePath || [],
          confidence: candidate.confidence,
          semanticName: candidate.semanticName,
          nested: candidate.nested,
          nestedUnder: candidate.nestedUnder,
          ignored: Boolean(candidate.ignored),
          confirmed: Boolean(candidate.confirmed),
          manual: Boolean(manual),
          manualKey: manual ? manual.key : "",
          source: manual ? (manual.source || "manual") : "",
          autoMerged: Boolean(manual && manual.source === "auto"),
          occurrences: 0,
          uniqueDesigns: 0,
          uniqueProjects: 0,
          structureHash: candidate.structureHash,
          size: candidate.size,
          variantCount: 0,
          variants: [],
          preview: candidate.preview || [],
          sources: [],
          representative: candidate.representative,
          tokens: { colors: [], fonts: [], radii: [], shadows: [] },
          layers: candidate.layers,
          members: []
        };
        map[key] = group;
      }
      group.members.push(candidate);
      group.occurrences += Number(candidate.occurrences || 0);
      group.variantCount = Math.max(group.variantCount, Number(candidate.variantCount || 0));
      group.nested = group.nested && candidate.nested;
      group.confirmed = group.confirmed && Boolean(candidate.confirmed);
      var rank = { high: 3, medium: 2, low: 1 };
      if (rank[candidate.confidence] > rank[group.confidence]) group.confidence = candidate.confidence;
      var seenSources = {};
      (group.sources || []).forEach(function (source) {
        seenSources[source.projectId + "|" + source.designId + "|" + source.boardIndex + "|" + source.layerIndex] = true;
      });
      (candidate.sources || []).forEach(function (source) {
        var sourceKey = source.projectId + "|" + source.designId + "|" + source.boardIndex + "|" + source.layerIndex;
        if (!seenSources[sourceKey]) {
          seenSources[sourceKey] = true;
          group.sources.push(source);
        }
      });
      ["colors", "fonts", "radii", "shadows"].forEach(function (kind) {
        (candidate.tokens && candidate.tokens[kind] || []).forEach(function (value) {
          if (group.tokens[kind].indexOf(value) < 0) group.tokens[kind].push(value);
        });
      });
    });
    return Object.keys(map).map(function (key) {
      var group = map[key];
      var designs = {};
      var projects = {};
      group.sources.forEach(function (source) {
        designs[source.designId] = true;
        projects[source.projectId] = true;
      });
      group.uniqueDesigns = Object.keys(designs).length;
      group.uniqueProjects = Object.keys(projects).length;
      if (group.manual) {
        var best = group.members.slice().sort(function (a, b) {
          return Number(b.occurrences || 0) - Number(a.occurrences || 0);
        })[0];
        if (best) {
          group.preview = best.preview || group.preview;
          group.size = best.size || group.size;
          group.namePath = best.namePath || group.namePath;
          group.representative = best.representative || group.representative;
          group.key = best.key;
        }
      }
      group.structureClusters = group.members.length;
      group.suggestMerge = group.members.length > 1;
      group.ignored = group.members.some(function (member) { return member.ignored; });
      var variantMap = {};
      group.members.forEach(function (member) {
        (member.variants || []).forEach(function (variant) {
          var sig = JSON.stringify([(variant.colors || []).slice().sort(), (variant.fonts || []).slice().sort()]);
          if (!variantMap[sig]) {
            variantMap[sig] = { colors: variant.colors || [], fonts: variant.fonts || [], count: 0 };
          }
          variantMap[sig].count += Number(variant.count || 0);
        });
      });
      group.variants = Object.keys(variantMap).map(function (sig) { return variantMap[sig]; })
        .sort(function (a, b) { return b.count - a.count; });
      group.variantCount = Math.max(group.variantCount, group.variants.length);
      return group;
    }).sort(function (a, b) {
      var rank = { high: 3, medium: 2, low: 1 };
      return rank[b.confidence] - rank[a.confidence] ||
        Number(b.confirmed ? 1 : 0) - Number(a.confirmed ? 1 : 0) ||
        b.occurrences - a.occurrences || b.uniqueDesigns - a.uniqueDesigns;
    });
  }

  function wbRenderComponents() {
    var body = $("wbComponentBody");
    var empty = $("wbComponentEmpty");
    if (!body || !empty) return;
    wbSyncComponentSelection();
    var summary = $("wbComponentSummary");
    if (wbComponentState.loading && !wbComponentState.candidates.length) {
      body.innerHTML = '<div class="wb-res-loading">正在扫描现有设计稿的组件结构…</div>';
      empty.hidden = true;
      return;
    }
    if (wbComponentState.error) {
      body.innerHTML = "";
      empty.hidden = false;
      empty.textContent = wbComponentState.error;
      return;
    }
    var stats = wbComponentState.stats || {};
    if (summary) {
      var nestedCount = (wbComponentState.candidates || []).filter(function (candidate) { return candidate.nested; }).length;
      var ignoredCount = (wbComponentState.candidates || []).filter(function (candidate) { return candidate.ignored; }).length;
      var confirmedCount = (wbComponentState.candidates || []).filter(function (candidate) { return candidate.confirmed; }).length;
      summary.innerHTML =
        '<span class="pj-check-chip">候选 <b>' + Number(stats.candidates || wbComponentState.candidates.length) + "</b></span>" +
        '<span class="pj-check-chip">高 <b>' + Number(stats.high || 0) + "</b></span>" +
        '<span class="pj-check-chip">中 <b>' + Number(stats.medium || 0) + "</b></span>" +
        '<span class="pj-check-chip">低 <b>' + Number(stats.low || 0) + "</b></span>" +
        (confirmedCount ? '<span class="pj-check-chip">已确认 <b>' + confirmedCount + "</b></span>" : "") +
        (nestedCount ? '<span class="pj-check-chip">嵌套 <b>' + nestedCount + "</b></span>" : "") +
        (ignoredCount ? '<span class="pj-check-chip">已忽略 <b>' + ignoredCount + "</b></span>" : "") +
        (wbComponentState.shared ? '<span class="pj-check-chip" title="确认和手动合并对所有团队成员可见；忽略只影响自己">团队共享</span>' : "") +
        (!wbComponentState.canEdit ? '<span class="pj-check-chip" title="当前角色只能查看、导出和设置个人忽略">只读</span>' : "");
      var usage = wbComponentState.usage;
      if (usage && usage.summary) {
        var coverage = Math.round(Number(usage.summary.coverage || 0) * 100);
        var occurrenceCoverage = Math.round(Number(usage.summary.occurrenceCoverage || 0) * 100);
        summary.innerHTML +=
          '<span class="pj-check-chip" title="已确认组件中已映射代码的比例' + (wbComponentState.project ? "（当前按项目筛选）" : "") + '">覆盖率 <b>' + coverage + "%</b></span>" +
          '<span class="pj-check-chip" title="按使用次数加权的映射覆盖率">按使用 <b>' + occurrenceCoverage + "%</b></span>" +
          (Number(usage.summary.mapped || 0) || Number(usage.summary.confirmed || 0)
            ? '<span class="pj-check-chip">已映射 <b>' + Number(usage.summary.mapped || 0) + "/" + Number(usage.summary.confirmed || 0) + "</b></span>" : "") +
          (Number(usage.summary.unmapped || 0) ? '<span class="pj-check-chip">未映射 <b>' + Number(usage.summary.unmapped) + "</b></span>" : "") +
          (Number(usage.summary.orphanCodeMaps || 0) ? '<span class="pj-check-chip" title="有代码映射但没有匹配到已确认组件">未关联 Code Map <b>' + Number(usage.summary.orphanCodeMaps) + "</b></span>" : "");
      } else if (wbComponentState.usageLoading) {
        summary.innerHTML += '<span class="pj-check-chip">正在计算覆盖率…</span>';
      } else if (wbComponentState.usageError) {
        summary.innerHTML += '<span class="pj-check-chip" title="' + wbEscape(wbComponentState.usageError) + '">覆盖率暂不可用</span>';
      }
    }
    var select = $("wbComponentProject");
    if (select) {
      var projects = wbComponentState.projects || [];
      if (!projects.some(function (project) { return project.id === wbComponentState.project; })) {
        wbComponentState.project = "";
      }
      select.innerHTML = '<option value="">全部项目</option>' + projects.map(function (project) {
        return '<option value="' + wbEscape(project.id) + '">' + wbEscape(project.name) + "</option>";
      }).join("");
      select.value = wbComponentState.project;
    }
    if ($("wbComponentConfidence")) $("wbComponentConfidence").value = wbComponentState.confidence;
    if ($("wbComponentConfirmedOnly")) $("wbComponentConfirmedOnly").checked = wbComponentState.showConfirmedOnly;
    if ($("wbComponentHideNested")) $("wbComponentHideNested").checked = wbComponentState.hideNested;
    if ($("wbComponentShowIgnored")) $("wbComponentShowIgnored").checked = wbComponentState.showIgnored;
    if ($("wbComponentSearch") && document.activeElement !== $("wbComponentSearch")) {
      $("wbComponentSearch").value = wbComponentState.query;
    }
    var rows = (wbComponentState.candidates || []).filter(wbComponentMatches);
    var groups = wbComponentGroups(rows);
    wbComponentState.groups = groups;
    var filterKey = [wbComponentState.query, wbComponentState.project, wbComponentState.confidence,
      wbComponentState.hideNested, wbComponentState.showIgnored, wbComponentState.showConfirmedOnly].join("|");
    if (wbComponentState.lastFilterKey !== filterKey) {
      wbComponentState.lastFilterKey = filterKey;
      wbComponentState.limit = 60;
    }
    if (!wbComponentState.limit || wbComponentState.limit < 1) wbComponentState.limit = 60;
    var visibleGroups = groups.slice(0, wbComponentState.limit);
    $("wbComponentSub").textContent = (stats.designs || 0) + " 份设计稿 · " + (stats.boards || 0) +
      " 个画板 · " + (stats.groups || 0) + " 个组合，扫描出 " + (stats.candidates || wbComponentState.candidates.length) +
      " 个候选，当前 " + groups.length + " 组" +
      (groups.length < rows.length ? "（" + (groups.some(function (group) { return group.manual; }) ? "自动/手动合并" : "同名合并") + "）" : "");
    if (!groups.length) {
      body.innerHTML = "";
      empty.hidden = false;
      empty.textContent = wbComponentState.confidence === "high" ? "没有高置信候选，切换到「高 + 中置信」或「全部候选」查看。" : "没有匹配的组件候选。";
      return;
    }
    empty.hidden = true;
    body.innerHTML = '<div class="wb-comp-grid">' + visibleGroups.map(function (candidate) {
      var confidenceLabel = candidate.confidence === "high" ? "高置信" : candidate.confidence === "medium" ? "中置信" : "低置信";
      var path = (candidate.namePath || []).join(" / ");
      var memberKeys = (candidate.members || []).map(function (member) { return member.key; }).join(",");
      var selected = Boolean(memberKeys) && memberKeys.split(",").every(function (key) {
        return wbComponentState.selected.indexOf(key) > -1;
      });
      return '<article class="wb-comp-card' + (selected ? " is-selected" : "") + '" data-component-key="' + wbEscape(candidate.key) + '">' +
        (wbComponentState.canEdit ? '<label class="wb-comp-pick" title="选择该候选用于合并"><input type="checkbox" aria-label="选择 ' + wbEscape(candidate.name) + ' 用于合并" data-component-select="' +
          wbEscape(memberKeys) + '"' + (selected ? " checked" : "") + "></label>" : "") +
        wbComponentPreview(candidate) +
        '<div class="wb-comp-main"><div class="wb-comp-title"><b>' + wbEscape(candidate.name) + "</b>" +
        '<span class="wb-comp-conf is-' + candidate.confidence + '">' + confidenceLabel + "</span>" +
        (candidate.autoMerged ? '<span class="wb-comp-manual" title="由同名同尺寸建议自动持久化">自动合并 ' + candidate.structureClusters + "</span>" :
          candidate.manual ? '<span class="wb-comp-manual">手动合并 ' + candidate.structureClusters + "</span>" :
            candidate.suggestMerge ? '<span class="wb-comp-merge" title="同名同尺寸有 ' + candidate.structureClusters + ' 个结构簇">建议合并 ' + candidate.structureClusters + "</span>" : "") +
        (candidate.confirmed ? '<span class="wb-comp-confirmed">已确认</span>' : "") +
        (candidate.nested ? '<span class="wb-comp-nested" title="该候选位于另一个候选内部">嵌套</span>' : "") +
        (candidate.ignored ? '<span class="wb-comp-nested">已忽略</span>' : "") +
        (function () {
          var count = wbComponentMapCount(candidate);
          return count.mapped ? '<span class="wb-comp-mapped">已映射 ' + count.mapped + (count.total > 1 ? "/" + count.total : "") + "</span>" : "";
        })() +
        "</div>" +
        (path && path !== candidate.name ? '<p class="wb-comp-path">' + wbEscape(path) + "</p>" : "") +
        '<p class="wb-comp-meta">' + Number(candidate.occurrences || 0) + " 次使用 · " +
        Number(candidate.variantCount || 0) + " 个变体" +
        (candidate.structureClusters > 1 ? " · " + candidate.structureClusters + " 个结构簇" : "") +
        " · " + Number(candidate.uniqueDesigns || 0) + " 份设计稿</p>" +
        '<div class="wb-comp-colors">' + (candidate.tokens && candidate.tokens.colors || []).slice(0, 5).map(function (color) {
          return '<i style="background:' + wbEscape(color) + '" title="' + wbEscape(color) + '"></i>';
        }).join("") + "</div>" +
        wbComponentSourcesHtml(candidate) +
        '<div class="wb-comp-actions">' +
        '<button type="button" class="wb-comp-action" data-component-open="' + wbEscape(candidate.key) + '">详情</button>' +
        (wbComponentState.canEdit && candidate.manual ? '<button type="button" class="wb-comp-action" data-component-ungroup="' +
          wbEscape(candidate.manualKey) + '">拆分分组</button>' : "") +
        (wbComponentState.canEdit ? '<button type="button" class="wb-comp-action" data-component-confirm="' + wbEscape(memberKeys) +
          '" data-component-confirm-state="' + (candidate.confirmed ? "true" : "false") + '">' +
          (candidate.confirmed ? "取消确认" : "确认组件") + "</button>" : "") +
        '<button type="button" class="wb-comp-action" data-component-ignore="' +
        wbEscape(memberKeys) +
        '" data-component-ignored="' + (candidate.ignored ? "true" : "false") + '">' +
        (candidate.ignored ? "恢复候选" : "忽略候选") + "</button></div>" +
        "</div></article>";
    }).join("") + "</div>" +
      (groups.length > visibleGroups.length
        ? '<div class="wb-comp-more"><button type="button" class="wb-comp-action" data-component-more="1">显示更多（还有 ' +
          (groups.length - visibleGroups.length) + " 个）</button></div>"
        : "");
    wbSyncComponentSelection();
  }

  async function wbLoadComponentUsage() {
    if (!window.YTCloud || !window.YTCloud.componentUsage) return;
    var projectId = wbComponentState.project || "";
    wbComponentState.usageLoading = true;
    wbComponentState.usageError = "";
    wbRenderComponents();
    try {
      var payload = await window.YTCloud.componentUsage({ projectId: projectId || undefined });
      if ((wbComponentState.project || "") !== projectId) return;
      wbComponentState.usage = payload;
    } catch (error) {
      if ((wbComponentState.project || "") !== projectId) return;
      wbComponentState.usage = null;
      wbComponentState.usageError = (error && error.message) || "覆盖率读取失败";
    } finally {
      if ((wbComponentState.project || "") === projectId) {
        wbComponentState.usageLoading = false;
        wbRenderComponents();
      }
    }
  }

  async function wbLoadComponents() {
    if (!window.YTCloud || !window.YTCloud.componentCandidates) {
      wbComponentState.error = "组件库需要连接服务端并登录。";
      wbRenderComponents();
      return;
    }
    wbComponentState.loading = true;
    wbComponentState.error = "";
    wbRenderComponents();
    try {
      var payload = await window.YTCloud.componentCandidates();
      var codeMaps = window.YTCloud.componentCodeMaps
        ? await window.YTCloud.componentCodeMaps().catch(function () { return { maps: [] }; })
        : { maps: [] };
      wbComponentState.codeMaps = codeMaps.maps || [];
      wbComponentState.codeMapCanEdit = Boolean(codeMaps.canEdit);
      wbComponentState.candidates = (payload && payload.candidates) || [];
      wbComponentState.stats = (payload && payload.stats) || null;
      wbComponentState.projects = (payload && payload.projects) || [];
      wbComponentState.manualGroups = (payload && payload.groups) || [];
      wbComponentState.previewAvailable = Boolean(payload && payload.previewAvailable);
      wbComponentState.previewVersion = String((payload && payload.generatedAt) || "");
      wbComponentState.shared = Boolean(payload && payload.shared);
      wbComponentState.canEdit = Boolean(payload && payload.canEdit);
      if ($("wbComponentApplySuggested")) {
        $("wbComponentApplySuggested").hidden = !wbComponentState.canEdit;
      }
      var available = {};
      wbComponentState.candidates.forEach(function (candidate) { available[candidate.key] = true; });
      wbComponentState.selected = (wbComponentState.selected || []).filter(function (key) { return available[key]; });
    } catch (error) {
      wbComponentState.candidates = [];
      wbComponentState.stats = null;
      wbComponentState.projects = [];
      wbComponentState.error = (error && error.message) || "读取组件库失败";
    } finally {
      wbComponentState.loading = false;
      wbRenderComponents();
    }
    await wbLoadComponentUsage();
  }

  function openComponentLibrary() {
    var modal = $("wbComponentModal");
    if (!modal) return;
    wbComponentState.lastFocus = document.activeElement;
    wbComponentState.query = "";
    wbComponentState.project = "";
    wbComponentState.confidence = "high";
    wbComponentState.hideNested = false;
    wbComponentState.showIgnored = false;
    wbComponentState.showConfirmedOnly = false;
    wbComponentState.selected = [];
    wbComponentState.limit = 60;
    wbComponentState.lastFilterKey = "";
    wbComponentState.usage = null;
    wbComponentState.usageLoading = false;
    wbComponentState.usageError = "";
    if ($("wbComponentSearch")) $("wbComponentSearch").value = "";
    if ($("wbComponentMergeName")) $("wbComponentMergeName").value = "";
    go("/components");
  }

  function closeComponentLibrary() {
    if (document.body.classList.contains("is-component-page")) {
      go("/item");
      return;
    }
    var modal = $("wbComponentModal");
    if (modal) modal.hidden = true;
    var restore = wbComponentState.lastFocus;
    wbComponentState.lastFocus = null;
    if (restore && typeof restore.focus === "function" && document.contains(restore)) restore.focus();
  }

  async function wbSetComponentIgnored(keys, ignored) {
    if (!keys.length) return;
    if (!window.YTCloud || !window.YTCloud.componentFeedback) {
      showWbToast("组件反馈需要连接服务端");
      return;
    }
    try {
      await Promise.all(keys.map(function (key) {
        return window.YTCloud.componentFeedback(key, ignored);
      }));
      (wbComponentState.candidates || []).forEach(function (candidate) {
        if (keys.indexOf(candidate.key) > -1) {
          candidate.ignored = ignored;
        }
      });
      closeComponentDetail();
      wbRenderComponents();
      showWbToast(ignored ? "已忽略候选（仅自己可见），可在「显示已忽略」中恢复" : "已恢复候选");
    } catch (error) {
      showWbToast((error && error.message) || "保存组件反馈失败");
    }
  }

  async function wbSetComponentConfirmed(keys, confirmed) {
    if (!keys.length) return;
    if (!window.YTCloud || !window.YTCloud.componentConfirm) {
      showWbToast("组件确认需要连接服务端");
      return;
    }
    try {
      await Promise.all(keys.map(function (key) {
        return window.YTCloud.componentConfirm(key, confirmed);
      }));
      (wbComponentState.candidates || []).forEach(function (candidate) {
        if (keys.indexOf(candidate.key) > -1) {
          candidate.confirmed = confirmed;
          if (confirmed) candidate.ignored = false;
        }
      });
      closeComponentDetail();
      wbRenderComponents();
      showWbToast(confirmed ? "已确认组件，可在「只看已确认」中查看" : "已取消确认");
    } catch (error) {
      showWbToast((error && error.message) || "保存组件确认失败");
    }
  }

  function wbSyncComponentSelection() {
    var selected = wbComponentState.selected || [];
    var bar = $("wbComponentMergeBar");
    var count = $("wbComponentSelectionCount");
    if (bar) bar.hidden = selected.length === 0;
    if (count) count.textContent = "已选 " + selected.length + " 个候选";
    Array.prototype.forEach.call(document.querySelectorAll("#wbComponentBody [data-component-select]"), function (input) {
      var keys = String(input.getAttribute("data-component-select") || "").split(",").filter(Boolean);
      var on = keys.length > 0 && keys.every(function (key) { return selected.indexOf(key) > -1; });
      input.checked = on;
      var card = input.closest(".wb-comp-card");
      if (card) card.classList.toggle("is-selected", on);
    });
  }

  function wbClearComponentSelection() {
    wbComponentState.selected = [];
    if ($("wbComponentMergeName")) $("wbComponentMergeName").value = "";
    wbSyncComponentSelection();
  }

  function wbToggleComponentSelection(keys, selected) {
    var next = (wbComponentState.selected || []).filter(function (key) { return keys.indexOf(key) < 0; });
    if (selected) next = next.concat(keys);
    wbComponentState.selected = next;
    wbSyncComponentSelection();
  }

  async function wbMergeSelectedComponents() {
    var keys = (wbComponentState.selected || []).slice();
    if (!keys.length) return;
    if (!window.YTCloud || !window.YTCloud.componentGroup) {
      showWbToast("组件合并需要连接服务端");
      return;
    }
    var input = $("wbComponentMergeName");
    var name = input ? input.value.trim() : "";
    if (!name) {
      var group = (wbComponentState.groups || []).filter(function (item) {
        return (item.members || []).some(function (member) { return keys.indexOf(member.key) > -1; });
      })[0];
      name = group ? group.name : "";
    }
    try {
      await window.YTCloud.componentGroup(keys, name);
      wbComponentState.selected = [];
      if (input) input.value = "";
      showWbToast("已保存为组件");
      await wbLoadComponents();
    } catch (error) {
      showWbToast((error && error.message) || "保存组件分组失败");
    }
  }

  async function wbUngroupComponent(key) {
    if (!key) return;
    if (!window.YTCloud || !window.YTCloud.componentDeleteGroup) {
      showWbToast("组件合并需要连接服务端");
      return;
    }
    try {
      await window.YTCloud.componentDeleteGroup(key);
      wbComponentState.selected = [];
      closeComponentDetail();
      showWbToast("已拆分分组，恢复为自动分组");
      await wbLoadComponents();
    } catch (error) {
      showWbToast((error && error.message) || "拆分组件分组失败");
    }
  }

  async function wbApplySuggestedGroups() {
    if (!window.YTCloud || !window.YTCloud.componentApplySuggested) {
      showWbToast("组件合并需要连接服务端");
      return;
    }
    var button = $("wbComponentApplySuggested");
    if (button) button.disabled = true;
    try {
      var result = await window.YTCloud.componentApplySuggested("high");
      var applied = Number(result && result.applied || 0);
      showWbToast(applied ? "已持久化 " + applied + " 组同名合并" : "没有需要合并的高置信同名组");
      if (applied) await wbLoadComponents();
    } catch (error) {
      showWbToast((error && error.message) || "持久化建议合并失败");
    } finally {
      if (button) button.disabled = false;
    }
  }

  function wbComponentDetailSources(candidate) {
    var list = (candidate.sources || []).slice(0, 40);
    if (!list.length) return '<p class="wb-comp-detail-empty">没有来源记录。</p>';
    return '<div class="wb-comp-detail-sources">' + list.map(function (source) {
      return '<button type="button" data-component-source="' + wbEscape(candidate.key) + '" data-component-project="' +
        wbEscape(source.projectId) + '" data-component-design="' + wbEscape(source.designId) +
        '" data-component-board="' + Number(source.boardIndex || 0) + '">' +
        '<b>' + wbEscape(source.projectName || "项目") + "</b>" +
        "<span>" + wbEscape(source.designName || "设计稿") + " · " + wbEscape(source.boardName || "画板") + "</span>" +
        "</button>";
    }).join("") + ((candidate.sources || []).length > list.length
      ? '<span class="wb-comp-detail-more">还有 ' + ((candidate.sources || []).length - list.length) + " 个来源</span>" : "") + "</div>";
  }

  function wbComponentTokensHtml(candidate) {
    var tokens = candidate.tokens || {};
    var colors = (tokens.colors || []).slice(0, 40);
    var fonts = (tokens.fonts || []).slice(0, 40);
    var radii = (tokens.radii || []).slice(0, 20);
    var shadows = (tokens.shadows || []).slice(0, 20);
    return '<div class="wb-comp-detail-section"><h3>样式 token</h3>' +
      '<div class="wb-comp-token-row"><span>颜色</span><div class="wb-comp-colors">' +
      (colors.length ? colors.map(function (color) {
        return '<i style="background:' + wbEscape(color) + '" title="' + wbEscape(color) + '"></i>';
      }).join("") : "<em>无</em>") + "</div></div>" +
      '<div class="wb-comp-token-row"><span>字体</span><p>' + (fonts.length ? wbEscape(fonts.join(" · ")) : "无") + "</p></div>" +
      '<div class="wb-comp-token-row"><span>圆角</span><p>' + (radii.length ? wbEscape(radii.join(" · ")) : "无") + "</p></div>" +
      '<div class="wb-comp-token-row"><span>阴影</span><p>' + (shadows.length ? wbEscape(shadows.join(" · ")) : "无") + "</p></div></div>";
  }

  function wbColorRgb(value) {
    var match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || ""));
    if (!match) return null;
    var hex = match[1];
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16)
    };
  }

  function wbColorLuminance(rgb) {
    var channel = function (value) {
      var v = value / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  }

  function wbColorSaturation(rgb) {
    var max = Math.max(rgb.r, rgb.g, rgb.b);
    var min = Math.min(rgb.r, rgb.g, rgb.b);
    return max === 0 ? 0 : (max - min) / max;
  }

  function wbColorContrast(a, b) {
    var la = wbColorLuminance(a);
    var lb = wbColorLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function wbVariantLabel(variant, base, index) {
    if (index === 0) return "默认";
    var parts = [];
    var added = function (kind) {
      var baseValues = (base && base[kind]) || [];
      return ((variant && variant[kind]) || []).filter(function (value) {
        return baseValues.indexOf(value) < 0;
      });
    };
    var colors = (variant && variant.colors) || [];
    var rgbs = colors.map(wbColorRgb).filter(Boolean);
    if (rgbs.length >= 2) {
      var grayscale = rgbs.every(function (rgb) { return wbColorSaturation(rgb) < 0.18; });
      if (grayscale && wbColorContrast(rgbs[0], rgbs[1]) < 2.1) return "禁用";
    }
    var addedColors = added("colors");
    var addedRgbs = addedColors.map(wbColorRgb).filter(Boolean);
    if (addedRgbs.length) {
      var vivid = addedRgbs.filter(function (rgb) { return wbColorSaturation(rgb) >= 0.35; })[0];
      if (vivid) return "主色 " + addedColors[0];
      var gray = addedRgbs.every(function (rgb) { return wbColorSaturation(rgb) < 0.18; });
      if (gray) {
        var lum = addedRgbs.reduce(function (sum, rgb) { return sum + wbColorLuminance(rgb); }, 0) / addedRgbs.length;
        if (lum > 0.72) return "浅色";
        if (lum < 0.25) return "深色";
      }
      parts.push(addedColors.length === 1 ? "配色 " + addedColors[0] : "配色 " + addedColors.length + " 种");
    }
    var fonts = added("fonts");
    if (fonts.length) parts.push("字体 " + String(fonts[0]).split(" ").slice(0, 2).join(" "));
    var radii = added("radii");
    if (radii.length) parts.push("圆角 " + radii[0]);
    var shadows = added("shadows");
    if (shadows.length) parts.push("阴影");
    return parts.length ? parts.slice(0, 2).join(" · ") : "样式变体 " + (index + 1);
  }

  function wbComponentVariantsHtml(candidate) {
    var variants = candidate.variants || [];
    if (!variants.length) return '<div class="wb-comp-detail-section"><h3>变体</h3><p class="wb-comp-detail-empty">没有可区分的样式变体。</p></div>';
    return '<div class="wb-comp-detail-section"><h3>变体 <span>' + Number(candidate.variantCount || variants.length) + "</span></h3>" +
      '<div class="wb-comp-variant-list">' + variants.slice(0, 24).map(function (variant, index) {
        var label = wbVariantLabel(variant, variants[0], index);
        return '<div class="wb-comp-variant"><b title="变体 ' + (index + 1) + '">' + wbEscape(label) + "</b>" +
          '<span>' + Number(variant.count || 0) + " 次</span>" +
          '<div class="wb-comp-colors">' + (variant.colors || []).slice(0, 8).map(function (color) {
            return '<i style="background:' + wbEscape(color) + '" title="' + wbEscape(color) + '"></i>';
          }).join("") + "</div>" +
          (variant.fonts && variant.fonts.length ? '<small>' + wbEscape(variant.fonts.slice(0, 2).join(" · ")) + "</small>" : "") +
          "</div>";
      }).join("") + "</div></div>";
  }

  function wbComponentEvidenceHtml(candidate) {
    var reasons = [];
    reasons.push(candidate.semanticName ? "名称来自语义图层名" : "名称为通用或代码图层名");
    reasons.push("在 " + Number(candidate.occurrences || 0) + " 处复用");
    if (candidate.structureClusters > 1) reasons.push("同名同尺寸 " + candidate.structureClusters + " 个结构簇");
    if (candidate.nested) reasons.push("嵌套在另一个候选内部");
    if (candidate.autoMerged) reasons.push("自动合并 " + candidate.structureClusters + " 个同名同尺寸候选");
    else if (candidate.manual) reasons.push("手动合并 " + candidate.structureClusters + " 个候选");
    if (candidate.confirmed) reasons.push("已标记为确认组件");
    return '<div class="wb-comp-detail-section"><h3>判定依据</h3><ul class="wb-comp-evidence">' +
      reasons.map(function (reason) { return "<li>" + wbEscape(reason) + "</li>"; }).join("") + "</ul></div>";
  }

  function wbRenderComponentDetail() {
    var candidate = wbComponentState.detail;
    if (!candidate) return;
    var path = (candidate.namePath || []).join(" / ");
    var confidence = candidate.confidence === "high" ? "高置信" : candidate.confidence === "medium" ? "中置信" : "低置信";
    $("wbComponentDetailTitle").textContent = candidate.name;
    $("wbComponentDetailSub").textContent = path || "组件候选";
    var keys = (candidate.members || []).map(function (member) { return member.key; }).join(",");
    $("wbComponentDetailBody").innerHTML =
      '<div class="wb-comp-detail-grid">' +
      '<div class="wb-comp-detail-preview">' + wbComponentPreview(candidate) + "</div>" +
      '<div class="wb-comp-detail-summary">' +
      '<div class="wb-comp-detail-badges"><span class="wb-comp-conf is-' + candidate.confidence + '">' + confidence + "</span>" +
      (candidate.autoMerged ? '<span class="wb-comp-manual" title="由同名同尺寸建议自动持久化">自动合并 ' + candidate.structureClusters + "</span>" :
        candidate.manual ? '<span class="wb-comp-manual">手动合并 ' + candidate.structureClusters + "</span>" :
          candidate.suggestMerge ? '<span class="wb-comp-merge">建议合并 ' + candidate.structureClusters + "</span>" : "") +
      (candidate.confirmed ? '<span class="wb-comp-confirmed">已确认</span>' : "") +
      (candidate.nested ? '<span class="wb-comp-nested">嵌套</span>' : "") +
      (candidate.ignored ? '<span class="wb-comp-nested">已忽略</span>' : "") + "</div>" +
      '<p>' + Number(candidate.occurrences || 0) + " 次使用 · " + Number(candidate.variantCount || 0) + " 个变体 · " +
      Number(candidate.uniqueDesigns || 0) + " 份设计稿 · " + Number(candidate.uniqueProjects || 0) + " 个项目</p>" +
      '<p class="wb-comp-detail-path">' + wbEscape(path) + "</p>" +
      '<div class="wb-comp-detail-actions">' +
      '<button type="button" class="wb-comp-action" data-component-copyjson="' + wbEscape(candidate.key) + '">复制 JSON</button>' +
      (wbComponentState.canEdit && candidate.manual ? '<button type="button" class="wb-comp-action" data-component-ungroup="' +
        wbEscape(candidate.manualKey) + '">拆分分组</button>' : "") +
      (wbComponentState.canEdit ? '<button type="button" class="wb-comp-action" data-component-confirm="' + wbEscape(keys) +
        '" data-component-confirm-state="' + (candidate.confirmed ? "true" : "false") + '">' +
        (candidate.confirmed ? "取消确认" : "确认组件") + "</button>" : "") +
      '<button type="button" class="wb-comp-action" data-component-ignore="' + wbEscape(keys) + '" data-component-ignored="' + (candidate.ignored ? "true" : "false") + '">' +
      (candidate.ignored ? "恢复候选" : "忽略候选") + "</button></div>" +
      "</div></div>" +
      wbComponentEvidenceHtml(candidate) +
      wbComponentTokensHtml(candidate) +
      wbComponentVariantsHtml(candidate) +
      '<div class="wb-comp-detail-section"><h3>来源</h3>' + wbComponentDetailSources(candidate) + "</div>" +
      '<div class="wb-comp-detail-section"><h3>代码映射</h3><div id="wbComponentCodeMap"></div></div>';
    wbRenderComponentCodeMap(candidate);
  }

  function wbCodeMapFor(hash) {
    return (wbComponentState.codeMaps || []).filter(function (item) { return item.structureHash === hash; })[0] || null;
  }

  /* a merged group aggregates several candidates, each with its own hash */
  function wbComponentMapHashes(candidate) {
    var members = candidate && candidate.members && candidate.members.length ? candidate.members : (candidate ? [candidate] : []);
    var seen = {};
    var hashes = [];
    members.forEach(function (member) {
      var hash = member && member.structureHash;
      if (!hash || seen[hash]) return;
      seen[hash] = true;
      hashes.push(hash);
    });
    if (!hashes.length && candidate && candidate.structureHash) hashes.push(candidate.structureHash);
    return hashes;
  }

  function wbComponentMapCount(candidate) {
    var hashes = wbComponentMapHashes(candidate);
    var mapped = hashes.filter(function (hash) { return wbCodeMapFor(hash); }).length;
    return { mapped: mapped, total: hashes.length };
  }

  function wbRenderComponentCodeMap(candidate, draft) {
    var host = $("wbComponentCodeMap");
    if (!host || !window.CODE_MAP_UI) return;
    var hashes = wbComponentMapHashes(candidate);
    if (!wbComponentState.codeMapHash || hashes.indexOf(wbComponentState.codeMapHash) < 0) {
      var firstMapped = hashes.filter(function (hash) { return wbCodeMapFor(hash); })[0];
      wbComponentState.codeMapHash = firstMapped || hashes[0] || candidate.structureHash || "";
    }
    var hash = wbComponentState.codeMapHash;
    var map = draft || wbCodeMapFor(hash) || window.CODE_MAP_UI.empty(hash, candidate.name);
    var names = {};
    (candidate.members || [candidate]).forEach(function (member) {
      if (member && member.structureHash && !names[member.structureHash]) names[member.structureHash] = member.name || "成员";
    });
    var raw = wbComponentState.codeMapRaw;
    host.innerHTML =
      (hashes.length > 1 ? '<div class="wb-comp-map-member"><select id="wbComponentCodeMapMember" aria-label="选择成员结构">' +
        hashes.map(function (item) {
          return '<option value="' + wbEscape(item) + '"' + (item === hash ? " selected" : "") + ">" +
            wbEscape(names[item] || item.slice(0, 8)) + (wbCodeMapFor(item) ? " · 已映射" : "") + "</option>";
        }).join("") + "</select></div>" : "") +
      (raw ? '<label class="wb-comp-map-keep"><input type="checkbox" id="wbComponentCodeMapKeepRaw"' + (raw.lines.length ? " checked" : "") + ' /> 保留导入原文</label><p class="wb-comp-map-hint">勾选时保存导入文件原文，表单里对已识别字段的修改不会写入 Code Connect</p>' : "") +
      '<div id="wbComponentCodeMapEditor"></div>';
    var editor = host.querySelector("#wbComponentCodeMapEditor");
    var memberSelect = host.querySelector("#wbComponentCodeMapMember");
    if (memberSelect) memberSelect.addEventListener("change", function () {
      wbComponentState.codeMapHash = memberSelect.value;
      wbComponentState.codeMapRaw = null;
      wbRenderComponentCodeMap(candidate);
    });
    window.CODE_MAP_UI.render(editor, map, {
      canEdit: wbComponentState.canEdit,
      onSave: async function (next) {
        var keep = $("wbComponentCodeMapKeepRaw");
        var override;
        if (raw && keep && keep.checked) {
          override = {};
          override[raw.framework] = raw.text;
        }
        var saved = await window.YTCloud.componentCodeMapSave(next.structureHash, next, override);
        wbComponentState.codeMapRaw = null;
        wbComponentState.codeMaps = (wbComponentState.codeMaps || [])
          .filter(function (item) { return item.structureHash !== next.structureHash; })
          .concat([(saved && saved.map) || next]);
        wbRenderComponents();
        wbRenderComponentDetail();
        wbLoadComponentUsage();
        showWbToast(raw && raw.lines.length
          ? (override ? "组件映射已保存，未解析原文已保留" : "组件映射已保存，未解析部分未保留")
          : "组件映射已保存");
      },
      onDelete: async function (hash) {
        await window.YTCloud.componentCodeMapDelete(hash);
        wbComponentState.codeMaps = (wbComponentState.codeMaps || []).filter(function (item) { return item.structureHash !== hash; });
        wbComponentState.codeMapRaw = null;
        wbRenderComponents();
        wbRenderComponentDetail();
        wbLoadComponentUsage();
        showWbToast("组件映射已删除");
      },
      onImport: async function (text, name) {
        var payload = await window.YTCloud.componentCodeMapImport([{ name: name, text: text }]);
        var errors = (payload && payload.errors) || [];
        var parsed = payload && payload.parsed && payload.parsed[0] && payload.parsed[0].map;
        if (!parsed) {
          showWbToast(errors[0] || "没有解析出映射");
          return;
        }
        if (errors.length) showWbToast(errors[0]);
        var framework = Object.keys(parsed.targets || {})[0] || "react";
        var lines = (payload.unparsed || []).map(function (item) {
          return item && item.line ? String(item.line) : String(item || "");
        }).filter(Boolean);
        wbComponentState.codeMapRaw = { framework: framework, text: text, lines: lines };
        parsed.structureHash = hash;
        parsed.componentName = parsed.componentName || candidate.name;
        wbRenderComponentCodeMap(candidate, parsed);
        showWbToast(lines.length ? "已解析，另有 " + lines.length + " 处未解析，保存时保留原文" : "已解析，请检查后保存");
      }
    });
    if (raw && raw.lines.length) {
      var error = editor.querySelector("[data-cm-error]");
      if (error) {
        error.hidden = false;
        error.textContent = "未完全解析，保存时保留原文：" + raw.lines.slice(0, 3).join("；") +
          (raw.lines.length > 3 ? " 等 " + raw.lines.length + " 处" : "");
      }
    }
  }

  function openComponentDetail(key) {
    var candidate = (wbComponentState.groups || []).filter(function (group) { return group.key === key; })[0];
    if (!candidate) return;
    wbComponentState.detailFocus = document.activeElement;
    wbComponentState.detail = candidate;
    wbComponentState.codeMapHash = "";
    wbComponentState.codeMapRaw = null;
    wbRenderComponentDetail();
    $("wbComponentDetail").hidden = false;
    if ($("wbComponentDetailClose")) $("wbComponentDetailClose").focus();
  }

  function closeComponentDetail() {
    var detail = $("wbComponentDetail");
    var wasOpen = detail && !detail.hidden;
    wbComponentState.detail = null;
    if (detail) detail.hidden = true;
    if (!wasOpen) return;
    var restore = wbComponentState.detailFocus;
    wbComponentState.detailFocus = null;
    if (restore && typeof restore.focus === "function" && document.contains(restore)) restore.focus();
  }

  function wbCopyComponentJson(key) {
    var candidate = (wbComponentState.groups || []).filter(function (group) { return group.key === key; })[0];
    if (!candidate) return;
    var payload = {
      key: candidate.key,
      name: candidate.name,
      namePath: candidate.namePath,
      confidence: candidate.confidence,
      nested: candidate.nested,
      suggestMerge: candidate.suggestMerge,
      manual: Boolean(candidate.manual),
      manualGroup: candidate.manualKey || null,
      confirmed: Boolean(candidate.confirmed),
      groupSource: candidate.source || null,
      structureClusters: candidate.structureClusters,
      size: candidate.size,
      occurrences: candidate.occurrences,
      uniqueDesigns: candidate.uniqueDesigns,
      uniqueProjects: candidate.uniqueProjects,
      variants: candidate.variants,
      tokens: candidate.tokens,
      preview: candidate.preview,
      sources: candidate.sources
    };
    wbCopyText(JSON.stringify(payload, null, 2)).then(function () {
      showWbToast("组件 JSON 已复制");
    }, function () {
      showWbToast("复制失败，请重试");
    });
  }

  function wbConfirmedComponentGroups() {
    var groups = wbComponentGroups(wbComponentState.candidates || []);
    return groups.filter(function (group) { return group.confirmed && !group.ignored; });
  }

  function wbComponentExportJson(groups) {
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      count: groups.length,
      components: groups.map(function (group) {
        return {
          name: group.name,
          confidence: group.confidence,
          manual: Boolean(group.manual),
          source: group.source || null,
          size: group.size,
          occurrences: group.occurrences,
          variantCount: group.variantCount,
          structureClusters: group.structureClusters,
          tokens: group.tokens,
          variants: group.variants,
          sources: group.sources
        };
      })
    }, null, 2);
  }

  function wbComponentExportMarkdown(groups) {
    var cell = function (value) {
      return String(value == null ? "" : value).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
    };
    var confidence = function (value) {
      return value === "high" ? "高" : value === "medium" ? "中" : "低";
    };
    var lines = [
      "# 组件清单",
      "",
      "导出时间：" + new Date().toLocaleString(),
      "",
      "共 " + groups.length + " 个已确认组件。",
      "",
      "| 组件 | 尺寸 | 置信度 | 使用次数 | 变体 | 颜色 | 来源 |",
      "| --- | --- | --- | --- | --- | --- | --- |"
    ];
    groups.forEach(function (group) {
      var size = group.size || {};
      var colors = (group.tokens && group.tokens.colors || []).slice(0, 4).join(" ");
      lines.push("| " + cell(group.name) + (group.manual ? "（手动合并）" : "") + " | " +
        Number(size.w || 0) + " × " + Number(size.h || 0) + " | " + confidence(group.confidence) + " | " +
        Number(group.occurrences || 0) + " | " + Number(group.variantCount || 0) + " | " +
        cell(colors) + " | " + (group.sources || []).length + " |");
    });
    lines.push("");
    groups.forEach(function (group) {
      var size = group.size || {};
      var fonts = group.tokens && group.tokens.fonts || [];
      var radii = group.tokens && group.tokens.radii || [];
      var shadows = group.tokens && group.tokens.shadows || [];
      lines.push("## " + group.name);
      lines.push("");
      lines.push("- 尺寸：" + Number(size.w || 0) + " × " + Number(size.h || 0));
      lines.push("- 置信度：" + confidence(group.confidence));
      if (group.manual) lines.push("- 手动合并：" + Number(group.structureClusters || 0) + " 个结构簇");
      if (fonts.length) lines.push("- 字体：" + fonts.slice(0, 6).join("、"));
      if (radii.length) lines.push("- 圆角：" + radii.slice(0, 6).join("、"));
      if (shadows.length) lines.push("- 阴影：" + shadows.slice(0, 4).join("；"));
      var sources = (group.sources || []).slice(0, 8);
      if (sources.length) {
        lines.push("- 来源：");
        sources.forEach(function (source) {
          lines.push("  - " + cell(source.projectName) + " / " + cell(source.designName) + " / " + cell(source.boardName));
        });
        if ((group.sources || []).length > sources.length) {
          lines.push("  - 其余 " + ((group.sources || []).length - sources.length) + " 个来源");
        }
      }
      lines.push("");
    });
    return lines.join("\n");
  }

  function wbDownloadComponentFile(filename, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function wbExportComponents(format) {
    var groups = wbConfirmedComponentGroups();
    if (!groups.length) {
      showWbToast("还没有已确认组件，先确认组件再导出");
      return;
    }
    var stamp = new Date().toISOString().slice(0, 10);
    if (format === "json") {
      wbDownloadComponentFile("组件清单-" + stamp + ".json", wbComponentExportJson(groups), "application/json;charset=utf-8");
    } else {
      wbDownloadComponentFile("组件清单-" + stamp + ".md", wbComponentExportMarkdown(groups), "text/markdown;charset=utf-8");
    }
    showWbToast("已导出 " + groups.length + " 个已确认组件");
  }

  function wbOpenComponentSource(button) {
    closeComponentDetail();
    var projectId = button.getAttribute("data-component-project") || "";
    var designId = button.getAttribute("data-component-design") || "";
    var board = Number(button.getAttribute("data-component-board") || 0);
    if (!projectId) return;
    var url = "/item/project/stage?tid=" + encodeURIComponent(wbComponentTeamId(projectId)) +
      "&pid=" + encodeURIComponent(projectId);
    if (designId) url += "&design=" + encodeURIComponent(designId);
    if (board) url += "&artboard=" + encodeURIComponent(String(board));
    closeComponentLibrary();
    go(url);
  }

  function wbResMatch(value) {
    var query = wbResourceState.query.trim().toLowerCase();
    return !query || String(value == null ? "" : value).toLowerCase().indexOf(query) > -1;
  }

  function wbResSources(sources) {
    var list = (sources || []).slice(0, 2);
    if (!list.length) return "";
    return '<div class="wb-res-sources">' + list.map(function (source) {
      return '<button type="button" data-res-pid="' + wbEscape(source.projectId) + '"' +
        ' data-res-did="' + wbEscape(source.designId) + '"' +
        ' title="打开 ' + wbEscape((source.projectName || "项目") + " / " + (source.designName || "设计稿")) + '">' +
        wbEscape(source.projectName || "项目") + " · " + wbEscape(source.designName || "设计稿") + "</button>";
    }).join("") + ((sources || []).length > list.length
      ? "<span>+" + ((sources || []).length - list.length) + "</span>"
      : "") + "</div>";
  }

  function wbResVisibleSources(sources, valueText) {
    var scoped = wbResourceState.project
      ? (sources || []).filter(function (source) { return source.projectId === wbResourceState.project; })
      : (sources || []);
    if (!wbResourceState.query.trim() || wbResMatch(valueText)) return scoped;
    return scoped.filter(function (source) {
      return wbResMatch((source.projectName || "") + " " + (source.designName || ""));
    });
  }

  function wbResFiltered() {
    var empty = { colors: [], types: [], radii: [], shadows: [] };
    var tokens = wbResourceState.tokens;
    if (!tokens) return empty;
    function visibleRows(rows, valueOf) {
      return rows.map(function (row) {
        var sources = wbResVisibleSources(row.sources, valueOf(row));
        return { item: row, sources: sources };
      }).filter(function (row) { return row.sources.length > 0; });
    }
    return {
      colors: visibleRows(tokens.colors, function (color) { return color.hex; }),
      types: visibleRows(tokens.typography, function (type) {
        return type.family + " " + type.size + " " + type.weight + " " + type.sample;
      }),
      radii: visibleRows(tokens.radii, function (radius) { return radius.value; }),
      shadows: visibleRows(tokens.shadows, function (shadow) { return shadow.value; })
    };
  }

  function wbResRenderProjects() {
    var select = $("wbResProject");
    if (!select) return;
    var projects = wbResourceState.projects || [];
    if (!projects.some(function (project) { return project.id === wbResourceState.project; })) {
      wbResourceState.project = "";
    }
    select.innerHTML = '<option value="">全部项目</option>' + projects.map(function (project) {
      return '<option value="' + wbEscape(project.id) + '">' + wbEscape(project.name) + "</option>";
    }).join("");
    select.value = wbResourceState.project;
  }

  function wbRenderTeamResources() {
    var tokens = wbResourceState.tokens;
    var body = $("wbResBody");
    var empty = $("wbResEmpty");
    if (!body || !empty) return;
    if (wbResourceState.loading && !tokens) {
      body.innerHTML = '<div class="wb-res-loading">正在汇总全团队设计稿…</div>';
      empty.hidden = true;
      return;
    }
    if (wbResourceState.error) {
      body.innerHTML = "";
      empty.hidden = false;
      empty.textContent = wbResourceState.error;
      return;
    }
    if (!tokens) {
      body.innerHTML = "";
      empty.hidden = false;
      empty.textContent = "还没有可汇总的设计稿。";
      return;
    }
    $("wbResSub").textContent = tokens.totals.designs + " 份设计稿 · " + tokens.totals.boards +
      " 张画板 · " + wbResourceState.projects.length + " 个项目";
    $("wbResSummary").innerHTML =
      '<span class="pj-check-chip">颜色 <b>' + tokens.totals.colors + "</b></span>" +
      '<span class="pj-check-chip">字体样式 <b>' + tokens.totals.fonts + "</b></span>" +
      '<span class="pj-check-chip">圆角 <b>' + tokens.totals.radii + "</b></span>" +
      '<span class="pj-check-chip">阴影 <b>' + tokens.totals.shadows + "</b></span>";

    var filtered = wbResFiltered();
    var colors = filtered.colors;
    var types = filtered.types;
    var radii = filtered.radii;
    var shadows = filtered.shadows;

    var html = "";
    html += '<section class="pj-res-sec"><h4>颜色 <span>' + colors.length + " 个</span></h4>" +
      (colors.length ? '<div class="wb-res-grid">' + colors.map(function (entry) {
        var color = entry.item;
        var alpha = color.alpha < 1 ? " · " + Math.round(color.alpha * 100) + "%" : "";
        return '<div class="wb-res-item"><button class="pj-res-color" type="button" data-res-copy="' +
          wbEscape(color.hex) + '" title="复制 ' + wbEscape(color.hex) + '">' +
          '<i style="background:' + wbEscape(color.hex) + ';opacity:' + color.alpha + '"></i>' +
          "<b>" + wbEscape(color.hex) + "</b><span>" + color.count + " 处" + alpha + "</span></button>" +
          wbResSources(entry.sources) + "</div>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有匹配的颜色。</p>') + "</section>";

    html += '<section class="pj-res-sec"><h4>字体样式 <span>' + types.length + " 种</span></h4>" +
      (types.length ? '<div class="wb-res-list">' + types.map(function (entry) {
        var type = entry.item;
        var css = "font: " + type.weight + " " + type.size + "px/" + (type.lineHeight || type.size) + 'px "' +
          type.family + '"; color: ' + (type.color || "#1F2126") + ";";
        return '<div class="wb-res-item"><button class="pj-res-type" type="button" data-res-copy="' +
          wbEscape(css) + '" title="复制文字样式">' +
          '<span class="aa">Aa</span><div><b>' + wbEscape(type.sample || type.family) + "</b><span>" +
          wbEscape(type.family) + " · " + type.size + "px / " + (type.lineHeight || "-") + "px · " +
          wbEscape(type.weight) + (type.color ? " · " + wbEscape(type.color) : "") + " · " +
          type.count + " 处</span></div></button>" + wbResSources(entry.sources) + "</div>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有匹配的字体样式。</p>') + "</section>";

    function chipSection(title, rows, copyPrefix, label, emptyText) {
      return '<section class="pj-res-sec"><h4>' + title + ' <span>' + rows.length + " 个</span></h4>" +
        (rows.length ? '<div class="wb-res-list">' + rows.map(function (entry) {
          var row = entry.item;
          return '<div class="wb-res-item"><button class="wb-res-chip" type="button" data-res-copy="' +
            wbEscape(copyPrefix + row.value) + '">' + label + " <b>" + wbEscape(row.value) + "</b><em>" +
            row.count + " 处</em></button>" + wbResSources(entry.sources) + "</div>";
        }).join("") + "</div>" : '<p class="pj-res-empty">' + emptyText + "</p>") + "</section>";
    }
    html += chipSection("圆角", radii, "border-radius: ", "圆角", "没有圆角数据。");
    html += chipSection("阴影", shadows, "box-shadow: ", "阴影", "没有阴影数据。");

    body.innerHTML = html;
    empty.hidden = colors.length + types.length + radii.length + shadows.length > 0;
    empty.textContent = "没有匹配的资源。";
  }

  function wbResDownload(filename, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function wbResFileBase() {
    var project = (wbResourceState.projects || []).filter(function (item) {
      return item.id === wbResourceState.project;
    })[0];
    var stamp = new Date().toISOString().slice(0, 10);
    return (project ? project.name : "团队资源") + "-" + stamp;
  }

  function wbResExportJson() {
    if (!wbResourceState.tokens) {
      showWbToast("资源数据还没有准备好");
      return;
    }
    var filtered = wbResFiltered();
    var project = (wbResourceState.projects || []).filter(function (item) {
      return item.id === wbResourceState.project;
    })[0] || null;
    var payload = {
      name: "蓝兔团队资源",
      generatedAt: new Date().toISOString(),
      project: project ? { id: project.id, name: project.name } : null,
      query: wbResourceState.query,
      colors: filtered.colors.map(function (entry) { return Object.assign({}, entry.item, { sources: entry.sources }); }),
      typography: filtered.types.map(function (entry) { return Object.assign({}, entry.item, { sources: entry.sources }); }),
      radii: filtered.radii.map(function (entry) { return Object.assign({}, entry.item, { sources: entry.sources }); }),
      shadows: filtered.shadows.map(function (entry) { return Object.assign({}, entry.item, { sources: entry.sources }); })
    };
    wbResDownload(wbResFileBase() + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    showWbToast("JSON 已导出");
  }

  function wbResColorCss(color) {
    if (color.alpha >= 1) return color.hex;
    var raw = color.hex.replace("#", "");
    return "rgba(" + parseInt(raw.slice(0, 2), 16) + ", " + parseInt(raw.slice(2, 4), 16) + ", " +
      parseInt(raw.slice(4, 6), 16) + ", " + color.alpha + ")";
  }

  function wbResExportScss() {
    if (!wbResourceState.tokens) {
      showWbToast("资源数据还没有准备好");
      return;
    }
    var filtered = wbResFiltered();
    var lines = ["// 蓝兔团队资源 " + new Date().toISOString(), ""];
    filtered.colors.forEach(function (entry, index) {
      lines.push("$color-" + (index + 1) + ": " + wbResColorCss(entry.item) + ";");
    });
    var families = [];
    var sizes = [];
    var weights = [];
    var lineHeights = [];
    filtered.types.forEach(function (entry) {
      var type = entry.item;
      if (families.indexOf(type.family) < 0) families.push(type.family);
      if (sizes.indexOf(type.size) < 0) sizes.push(type.size);
      if (weights.indexOf(type.weight) < 0) weights.push(type.weight);
      if (type.lineHeight > 0 && lineHeights.indexOf(type.lineHeight) < 0) lineHeights.push(type.lineHeight);
    });
    families.forEach(function (family, index) {
      lines.push("$font-family-" + (index + 1) + ': "' + family.replace(/"/g, "") + '";');
    });
    sizes.forEach(function (size, index) { lines.push("$font-size-" + (index + 1) + ": " + size + "px;"); });
    weights.forEach(function (weight, index) { lines.push("$font-weight-" + (index + 1) + ": " + weight + ";"); });
    lineHeights.forEach(function (height, index) { lines.push("$line-height-" + (index + 1) + ": " + height + "px;"); });
    filtered.radii.forEach(function (entry, index) {
      lines.push("$radius-" + (index + 1) + ": " + entry.item.value + ";");
    });
    filtered.shadows.forEach(function (entry, index) {
      lines.push("$shadow-" + (index + 1) + ": " + entry.item.value + ";");
    });
    lines.push("");
    wbResDownload(wbResFileBase() + ".scss", lines.join("\n"), "text/plain;charset=utf-8");
    showWbToast("SCSS 已导出");
  }

  async function wbLoadTeamResources() {
    if (!window.YTCloud || !window.YTCloud.teamResources) {
      wbResourceState.error = "团队资源需要连接服务端并登录。";
      wbRenderTeamResources();
      return;
    }
    wbResourceState.loading = true;
    wbResourceState.error = "";
    wbRenderTeamResources();
    try {
      var payload = await window.YTCloud.teamResources();
      wbResourceState.tokens = payload && payload.tokens ? payload.tokens : null;
      wbResourceState.projects = (payload && payload.projects) || [];
    } catch (error) {
      wbResourceState.tokens = null;
      wbResourceState.projects = [];
      wbResourceState.error = (error && error.message) || "读取团队资源失败";
    } finally {
      wbResourceState.loading = false;
      wbResRenderProjects();
      wbRenderTeamResources();
    }
  }

  function openTeamResources() {
    var modal = $("wbResourceModal");
    if (!modal) return;
    wbResourceState.query = "";
    wbResourceState.project = "";
    if ($("wbResSearch")) $("wbResSearch").value = "";
    if ($("wbResProject")) $("wbResProject").value = "";
    wbResRenderProjects();
    go("/resources");
  }

  function closeTeamResources() {
    if (document.body.classList.contains("is-resource-page")) {
      go("/item");
      return;
    }
    var modal = $("wbResourceModal");
    if (modal) modal.hidden = true;
  }

  function initWorkbench() {
    var workbench = $("workbench");
    if (!workbench) {
      return;
    }

    /* Sidebar and tools */
    workbench.addEventListener("click", function (event) {
      var tab = event.target.closest(".wb-tab");
      if (tab) {
        setWbTab(tab.getAttribute("data-tab"));
        return;
      }

      var typeOption = event.target.closest("[data-type]");
      if (typeOption) {
        setWbType(typeOption.getAttribute("data-type"));
        closeWbMenus();
        return;
      }

      var sortOption = event.target.closest("[data-sort]");
      if (sortOption) {
        setWbSort(sortOption.getAttribute("data-sort"));
        closeWbMenus();
        return;
      }

      var folderCaret = event.target.closest("[data-folder-caret]");
      if (folderCaret) {
        event.preventDefault();
        event.stopPropagation();
        var caretFolderId = folderCaret.getAttribute("data-folder-caret");
        wbState.openFolders[caretFolderId] = wbState.openFolders[caretFolderId] === false;
        renderWbTree();
        return;
      }

      var folderAdd = event.target.closest("[data-folder-add]");
      if (folderAdd) {
        event.stopPropagation();
        var addFolderId = folderAdd.getAttribute("data-folder-add");
        var addFolder = wbFolders.filter(function (folder) { return folder.id === addFolderId; })[0];
        if (addFolder) wbShowFolderCreateMenu(addFolder, folderAdd);
        return;
      }

      var folderMore = event.target.closest("[data-folder-more]");
      if (folderMore) {
        event.stopPropagation();
        var moreFolderId = folderMore.getAttribute("data-folder-more");
        var moreFolder = wbFolders.filter(function (item) { return item.id === moreFolderId; })[0];
        if (moreFolder) wbShowFolderMenu(moreFolder, folderMore);
        return;
      }

      var treeMore = event.target.closest("[data-tree-project-more]");
      if (treeMore) {
        event.stopPropagation();
        var moreId = treeMore.getAttribute("data-tree-project-more");
        var moreProject = wbProjects.filter(function (project) { return project.id === moreId; })[0];
        if (moreProject) wbShowTreeProjectMenu(moreProject, treeMore);
        return;
      }

      var treeProject = event.target.closest("[data-tree-project]");
      if (treeProject) {
        var projectId = treeProject.getAttribute("data-tree-project");
        var treeItem = wbProjects.filter(function (project) { return project.id === projectId; })[0];
        if (treeItem) {
          go("/item/project/stage?tid=" + encodeURIComponent(treeItem.teamId || state.teamId || "demo-team") +
            "&pid=" + encodeURIComponent(treeItem.id));
        }
        if (window.innerWidth <= 767) closeWbDrawer();
        return;
      }

      var folderButton = event.target.closest(".wb-tree-item");
      if (folderButton) {
        setWbFolder(folderButton.getAttribute("data-folder"));
        if (window.innerWidth <= 767) {
          closeWbDrawer();
        }
        return;
      }

      var restoreButton = event.target.closest("[data-restore]");
      if (restoreButton) {
        restoreTrashProject(restoreButton.getAttribute("data-restore"));
        return;
      }

      var purgeButton = event.target.closest("[data-purge]");
      if (purgeButton) {
        purgeTrashProject(purgeButton.getAttribute("data-purge"));
        return;
      }

      var pageButton = event.target.closest("[data-page]");
      if (pageButton) {
        var targetPage = pageButton.getAttribute("data-page");
        if (targetPage === "trash") {
          go("/item/trash");
          if (window.innerWidth <= 767) {
            closeWbDrawer();
          }
          return;
        }
        if (targetPage === "home") {
          wbState.query = "";
          $("wbSearchInput").value = "";
          $("wbMobileSearchInput").value = "";
          setWbTab("all");
          setWbType("all");
          setWbSort("default");
          setWbFolder("all");
          $("wbMain").scrollTop = 0;
          if (window.innerWidth <= 767) {
            closeWbDrawer();
          }
          go("/item");
          return;
        }
      }

      var createButton = event.target.closest("[data-add]");
      if (createButton) {
        openWbCreate(createButton.getAttribute("data-add"));
        return;
      }

      var adminButton = event.target.closest("[data-admin]");
      if (adminButton) {
        go("/admin/members?tid=" + encodeURIComponent(state.teamId || ""));
        return;
      }

      var createMore = event.target.closest(".wb-create-more");
      if (createMore) {
        event.stopPropagation();
        wbShowCreateMenu(createMore);
        return;
      }

      var componentButton = event.target.closest("[data-components]");
      if (componentButton) {
        openComponentLibrary();
        return;
      }

      var resourceButton = event.target.closest("[data-resource]");
      if (resourceButton) {
        openTeamResources();
        return;
      }

      var toastButton = event.target.closest("[data-toast]");
      if (toastButton) {
        var message = toastButton.getAttribute("data-toast");
        if (message === "邀请成员") {
          openWbInvite();
        } else {
          showWbToast(message);
        }
        return;
      }

      var moreNav = event.target.closest('[data-more]');
      if (moreNav) {
        var subnav = $("wbSubnav");
        var opening = subnav.hasAttribute("hidden");
        if (opening) {
          subnav.removeAttribute("hidden");
        } else {
          subnav.setAttribute("hidden", "");
        }
        moreNav.classList.toggle("is-open", opening);
        return;
      }
    });

    /* Type and sort dropdown buttons */
    Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-select"), function (select) {
      var trigger = select.querySelector(".wb-select-btn");
      var pop = select.querySelector(".wb-pop");
      trigger.addEventListener("click", function (event) {
        event.stopPropagation();
        var willOpen = select.classList.contains("is-open") === false;
        closeWbMenus();
        if (willOpen) {
          select.classList.add("is-open");
          pop.removeAttribute("hidden");
        }
      });
    });

    /* View switch */
    $("wbViewToggle").addEventListener("click", function (event) {
      event.stopPropagation();
      wbState.view = wbState.view === "grid" ? "list" : "grid";
      var isList = wbState.view === "list";
      $("wbViewIcon").innerHTML = '<use href="#' + (isList ? "i-grid" : "i-list") + '"/>';
      $("wbViewToggle").setAttribute("title", isList ? "切换至网格视图" : "切换至列表视图");
      $("wbViewToggle").setAttribute("aria-label", isList ? "切换至网格视图" : "切换至列表视图");
      renderWbCards();
    });

    /* Search */
    function onSearch(value) {
      wbState.query = value;
      if ($("wbSearchInput").value !== value) {
        $("wbSearchInput").value = value;
      }
      if ($("wbMobileSearchInput").value !== value) {
        $("wbMobileSearchInput").value = value;
      }
      renderWbCards();
    }
    $("wbSearchInput").addEventListener("input", function () {
      onSearch(this.value);
      wbScheduleGlobalSearch(this);
    });
    $("wbMobileSearchInput").addEventListener("input", function () {
      onSearch(this.value);
      wbScheduleGlobalSearch(this);
    });
    function wbOnSearchKeydown(event) {
      if (event.key === "Escape") {
        wbHideGlobalSearch();
        return;
      }
      var panel = wbSearchPanel();
      if (!panel) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") return;
      if (panel.hidden) {
        if (event.key === "ArrowDown" && this.value.trim()) {
          event.preventDefault();
          if (wbSearchTimer) {
            window.clearTimeout(wbSearchTimer);
            wbSearchTimer = null;
          }
          wbRunGlobalSearch(this.value, this);
        }
        return;
      }
      var rows = wbSearchRows();
      if (event.key === "Enter") {
        if (!rows.length) return;
        event.preventDefault();
        wbOpenSearchResult(rows[wbSearchActiveIndex >= 0 ? wbSearchActiveIndex : 0]);
        return;
      }
      event.preventDefault();
      if (!rows.length) return;
      var next;
      if (wbSearchActiveIndex < 0) next = event.key === "ArrowDown" ? 0 : rows.length - 1;
      else next = wbSearchActiveIndex + (event.key === "ArrowDown" ? 1 : -1);
      wbSetSearchActive(next);
    }
    $("wbSearchInput").addEventListener("keydown", wbOnSearchKeydown);
    $("wbMobileSearchInput").addEventListener("keydown", wbOnSearchKeydown);
    if (wbSearchPanel()) {
      wbSearchPanel().addEventListener("click", function (event) {
        var filter = event.target.closest("[data-search-starred]");
        if (filter) {
          event.preventDefault();
          event.stopPropagation();
          wbSearchStarredOnly = !wbSearchStarredOnly;
          try {
            window.localStorage.setItem("yt_search_starred_only", wbSearchStarredOnly ? "1" : "0");
          } catch (error) {
            /* storage can be unavailable */
          }
          if (wbSearchTimer) {
            window.clearTimeout(wbSearchTimer);
            wbSearchTimer = null;
          }
          var input = wbSearchAnchorInput || $("wbSearchInput");
          wbRunGlobalSearch(input ? input.value : "", input);
          return;
        }
        var more = event.target.closest("[data-search-more]");
        if (more) {
          event.preventDefault();
          event.stopPropagation();
          wbRequestSearch(true, wbSearchState.query, wbSearchAnchorInput);
          return;
        }
        var row = event.target.closest("[data-search-design], [data-search-project]");
        if (!row) return;
        event.stopPropagation();
        wbOpenSearchResult(row);
      });
    }

    /* Recycle bin: search, deleted-date range and the way back online */
    $("wbTrash").addEventListener("click", function (event) {
      if (event.target.closest("[data-page='home']")) {
        go("/item");
        return;
      }
      var restore = event.target.closest("[data-restore]");
      if (restore) {
        restoreTrashProject(restore.getAttribute("data-restore"));
        return;
      }
      var purge = event.target.closest("[data-purge]");
      if (purge) {
        purgeTrashProject(purge.getAttribute("data-purge"));
      }
    });
    if ($("trashSearch")) {
      $("trashSearch").addEventListener("input", function () {
        trashState.query = this.value;
        renderTrash();
      });
    }
    ["trashFrom", "trashTo"].forEach(function (id) {
      var input = $(id);
      if (!input) return;
      input.addEventListener("change", function () {
        trashState.from = $("trashFrom").value;
        trashState.to = $("trashTo").value;
        renderTrash();
      });
    });
    if ($("trashConnect")) {
      $("trashConnect").addEventListener("click", function () {
        openCloudModal();
      });
    }

    /* Team-space root selection and create menu */
    $("wbSpaceRoot").addEventListener("click", function (event) {
      event.stopPropagation();
      setWbFolder("all");
      closeWbMenus();
    });
    $("wbSpaceAdd").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("wbSpaceCreateMenu");
      var opening = menu.hidden;
      closeWbMenus();
      if (opening) {
        menu.hidden = false;
        $("wbSpaceAdd").setAttribute("aria-expanded", "true");
      }
    });
    $("wbSpaceCreateMenu").addEventListener("click", function (event) {
      event.stopPropagation();
      var item = event.target.closest("[data-space-create]");
      if (!item) return;
      closeWbMenus();
      openWbCreate(item.getAttribute("data-space-create"));
    });

    /* Team switcher */
    $("wbTeam").addEventListener("click", function (event) {
      event.stopPropagation();
      wbOpenTeamMenu();
    });
    $("wbTeamMenu").addEventListener("click", function (event) {
      event.stopPropagation();
      var option = event.target.closest("[data-wb-team]");
      if (option) {
        wbSwitchTeam(option.getAttribute("data-wb-team"));
        return;
      }
      if (event.target.closest("#wbTeamCreate")) {
        wbCreateTeamDialog();
      }
    });
    $("wbTeamSearch").addEventListener("input", wbRenderTeamMenu);

    /* Account menu */
    $("wbAvatar").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("wbUserMenu");
      var opening = menu.hasAttribute("hidden");
      closeWbMenus();
      if (opening) {
        refreshWorkbenchIdentity();
        menu.removeAttribute("hidden");
      }
    });

    if ($("wbRecClose")) {
      $("wbRecClose").addEventListener("click", function (event) {
        event.stopPropagation();
        $("wbRecommend").setAttribute("hidden", "");
      });
    }

    $("wbUserMenu").addEventListener("click", function (event) {
      event.stopPropagation();
    });

    $("wbSignOut").addEventListener("click", function () {
      state.account = "";
      state.signedIn = false;
      state.teamId = "";
      state.teams = [];
      state.cloudReady = true;
      try { window.localStorage.removeItem(TEAM_KEY); } catch (error) { /* ignore */ }
      state.invite = { name: "", team: "" };
      setAgreed(false);
      accountInput.value = "";
      passwordInput.value = "";
      clearSavedAccount();
      stopNotifications();
      if (window.YTCloud) window.YTCloud.signOut();
      cloudInitStarted = false;
      closeWbMenus();
      closeWbModal("wbCreateModal");
      closeWbModal("wbInviteModal");
      closeWbModal("wbCloudModal");
      go("/main/home");
    });

    /* Mobile drawer */
    $("wbMenuBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      if ($("wbSider").classList.contains("is-open")) {
        closeWbDrawer();
      } else {
        openWbDrawer();
      }
    });
    $("wbScrim").addEventListener("click", closeWbDrawer);

    /* Mobile search panel */
    $("wbMobileSearchBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      $("wbMobileSearch").removeAttribute("hidden");
      window.setTimeout(function () { $("wbMobileSearchInput").focus(); }, 30);
    });
    $("wbMobileSearchClose").addEventListener("click", function () {
      $("wbMobileSearch").setAttribute("hidden", "");
      wbHideGlobalSearch();
    });

    /* Team resources modal */
    if ($("wbResClose")) $("wbResClose").addEventListener("click", closeTeamResources);
    if ($("wbResourceModal")) {
      $("wbResourceModal").addEventListener("click", function (event) {
        if (event.target === $("wbResourceModal")) closeTeamResources();
      });
    }
    if ($("wbResSearch")) {
      $("wbResSearch").addEventListener("input", function () {
        wbResourceState.query = this.value;
        wbRenderTeamResources();
      });
    }
    if ($("wbResProject")) {
      $("wbResProject").addEventListener("change", function () {
        wbResourceState.project = this.value;
        wbRenderTeamResources();
      });
    }
    if ($("wbResExportJson")) $("wbResExportJson").addEventListener("click", wbResExportJson);
    if ($("wbResExportScss")) $("wbResExportScss").addEventListener("click", wbResExportScss);
    if ($("wbResCopyCss")) {
      $("wbResCopyCss").addEventListener("click", function () {
        if (!wbResourceState.tokens || !window.DESIGN_TOKENS) {
          showWbToast("资源数据还没有准备好");
          return;
        }
        wbCopyText(window.DESIGN_TOKENS.tokensCss(wbResourceState.tokens)).then(function () {
          showWbToast("CSS 变量已复制");
        }, function () {
          showWbToast("复制失败，请重试");
        });
      });
    }
    if ($("wbResBody")) {
      $("wbResBody").addEventListener("click", function (event) {
        var copy = event.target.closest("[data-res-copy]");
        if (copy) {
          wbCopyText(copy.getAttribute("data-res-copy")).then(function () {
            showWbToast("已复制");
          }, function () {
            showWbToast("复制失败，请重试");
          });
          return;
        }
        var source = event.target.closest("[data-res-pid]");
        if (!source) return;
        var pid = source.getAttribute("data-res-pid");
        var did = source.getAttribute("data-res-did");
        closeTeamResources();
        var url = "/item/project/stage?pid=" + encodeURIComponent(pid);
        if (did) url += "&design=" + encodeURIComponent(did);
        go(url);
      });
    }

    /* Component candidates modal */
    if ($("wbComponentClose")) $("wbComponentClose").addEventListener("click", closeComponentLibrary);
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") return;
      var detail = $("wbComponentDetail");
      if (detail && !detail.hidden) {
        event.preventDefault();
        closeComponentDetail();
        return;
      }
      var modal = $("wbComponentModal");
      if (modal && !modal.hidden) {
        event.preventDefault();
        closeComponentLibrary();
      }
    });
    if ($("wbComponentModal")) {
      $("wbComponentModal").addEventListener("click", function (event) {
        if (event.target === $("wbComponentModal")) closeComponentLibrary();
      });
    }
    if ($("wbComponentSearch")) {
      $("wbComponentSearch").addEventListener("input", function () {
        wbComponentState.query = this.value;
        wbClearComponentSelection();
        wbRenderComponents();
      });
    }
    if ($("wbComponentProject")) {
      $("wbComponentProject").addEventListener("change", function () {
        wbComponentState.project = this.value;
        wbComponentState.usage = null;
        wbClearComponentSelection();
        wbRenderComponents();
        wbLoadComponentUsage();
      });
    }
    if ($("wbComponentConfidence")) {
      $("wbComponentConfidence").addEventListener("change", function () {
        wbComponentState.confidence = this.value;
        wbClearComponentSelection();
        wbRenderComponents();
      });
    }
    if ($("wbComponentHideNested")) {
      $("wbComponentHideNested").addEventListener("change", function () {
        wbComponentState.hideNested = this.checked;
        wbClearComponentSelection();
        wbRenderComponents();
      });
    }
    if ($("wbComponentConfirmedOnly")) {
      $("wbComponentConfirmedOnly").addEventListener("change", function () {
        wbComponentState.showConfirmedOnly = this.checked;
        wbClearComponentSelection();
        wbRenderComponents();
      });
    }
    if ($("wbComponentShowIgnored")) {
      $("wbComponentShowIgnored").addEventListener("change", function () {
        wbComponentState.showIgnored = this.checked;
        wbClearComponentSelection();
        wbRenderComponents();
      });
    }
    if ($("wbComponentBody")) {
      $("wbComponentBody").addEventListener("click", function (event) {
        if (event.target.closest(".wb-comp-pick")) return;
        if (event.target.closest("[data-component-more]")) {
          wbComponentState.limit = (wbComponentState.limit || 60) + 60;
          wbRenderComponents();
          return;
        }
        var open = event.target.closest("[data-component-open]");
        if (open) {
          openComponentDetail(open.getAttribute("data-component-open"));
          return;
        }
        var confirm = event.target.closest("[data-component-confirm]");
        if (confirm) {
          var confirmKeys = String(confirm.getAttribute("data-component-confirm") || "").split(",").filter(Boolean);
          var nextConfirmed = confirm.getAttribute("data-component-confirm-state") !== "true";
          wbSetComponentConfirmed(confirmKeys, nextConfirmed);
          return;
        }
        var ungroup = event.target.closest("[data-component-ungroup]");
        if (ungroup) {
          wbUngroupComponent(ungroup.getAttribute("data-component-ungroup"));
          return;
        }
        var ignore = event.target.closest("[data-component-ignore]");
        if (ignore) {
          var keys = String(ignore.getAttribute("data-component-ignore") || "").split(",").filter(Boolean);
          var ignored = ignore.getAttribute("data-component-ignored") !== "true";
          wbSetComponentIgnored(keys, ignored);
          return;
        }
        var source = event.target.closest("[data-component-source]");
        if (source) {
          wbOpenComponentSource(source);
          return;
        }
        var card = event.target.closest(".wb-comp-card");
        if (card) {
          openComponentDetail(card.getAttribute("data-component-key"));
        }
      });
      $("wbComponentBody").addEventListener("change", function (event) {
        var pick = event.target.closest("[data-component-select]");
        if (!pick) return;
        var keys = String(pick.getAttribute("data-component-select") || "").split(",").filter(Boolean);
        wbToggleComponentSelection(keys, pick.checked);
      });
    }
    if ($("wbComponentMerge")) $("wbComponentMerge").addEventListener("click", wbMergeSelectedComponents);
    if ($("wbComponentMergeClear")) {
      $("wbComponentMergeClear").addEventListener("click", wbClearComponentSelection);
    }
    if ($("wbComponentMergeName")) {
      $("wbComponentMergeName").addEventListener("keydown", function (event) {
        if (event.key === "Enter") wbMergeSelectedComponents();
      });
    }
    if ($("wbComponentApplySuggested")) {
      $("wbComponentApplySuggested").addEventListener("click", wbApplySuggestedGroups);
    }
    if ($("wbComponentExportCodeMap")) {
      $("wbComponentExportCodeMap").addEventListener("click", async function () {
        try {
          var blob = await window.YTCloud.componentCodeMapsExport();
          var url = URL.createObjectURL(blob);
          var link = document.createElement("a");
          link.href = url;
          link.download = "code-connect.zip";
          link.click();
          setTimeout(function () { URL.revokeObjectURL(url); }, 800);
        } catch (error) {
          showWbToast((error && error.message) || "导出失败");
        }
      });
    }
    if ($("wbComponentExportJson")) {
      $("wbComponentExportJson").addEventListener("click", function () { wbExportComponents("json"); });
    }
    if ($("wbComponentExportMd")) {
      $("wbComponentExportMd").addEventListener("click", function () { wbExportComponents("md"); });
    }
    if ($("wbComponentDetailClose")) $("wbComponentDetailClose").addEventListener("click", closeComponentDetail);
    if ($("wbComponentDetail")) {
      $("wbComponentDetail").addEventListener("click", function (event) {
        if (event.target === $("wbComponentDetail")) closeComponentDetail();
      });
    }
    if ($("wbComponentDetailBody")) {
      $("wbComponentDetailBody").addEventListener("click", function (event) {
        var confirm = event.target.closest("[data-component-confirm]");
        if (confirm) {
          var confirmKeys = String(confirm.getAttribute("data-component-confirm") || "").split(",").filter(Boolean);
          var nextConfirmed = confirm.getAttribute("data-component-confirm-state") !== "true";
          wbSetComponentConfirmed(confirmKeys, nextConfirmed);
          return;
        }
        var ungroup = event.target.closest("[data-component-ungroup]");
        if (ungroup) {
          wbUngroupComponent(ungroup.getAttribute("data-component-ungroup"));
          return;
        }
        var ignore = event.target.closest("[data-component-ignore]");
        if (ignore) {
          var keys = String(ignore.getAttribute("data-component-ignore") || "").split(",").filter(Boolean);
          var ignored = ignore.getAttribute("data-component-ignored") !== "true";
          wbSetComponentIgnored(keys, ignored);
          return;
        }
        var copy = event.target.closest("[data-component-copyjson]");
        if (copy) {
          wbCopyComponentJson(copy.getAttribute("data-component-copyjson"));
          return;
        }
        var source = event.target.closest("[data-component-source]");
        if (source) wbOpenComponentSource(source);
      });
    }

    /* Create modal */
    Array.prototype.forEach.call(document.querySelectorAll("#wbCreateCategory .wb-chip"), function (button) {
      button.addEventListener("click", function () {
        Array.prototype.forEach.call(document.querySelectorAll("#wbCreateCategory .wb-chip"), function (chip) {
          chip.classList.toggle("is-active", chip === button);
        });
      });
    });
    $("wbCreateName").addEventListener("input", function () {
      $("wbCreateError").setAttribute("hidden", "");
    });
    $("wbCreateName").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        createWbItem();
      }
    });
    $("wbCreateConfirm").addEventListener("click", createWbItem);
    if ($("wbOnboardSample")) $("wbOnboardSample").addEventListener("click", function () { wbCreateSampleProject(this); });
    if ($("wbOnboardNew")) $("wbOnboardNew").addEventListener("click", function () { openWbCreate("project"); });
    if ($("wbOnboardDismiss")) $("wbOnboardDismiss").addEventListener("click", wbDismissOnboarding);

    /* Bulk import */
    if ($("wbBulkImport")) $("wbBulkImport").addEventListener("click", wbImportOpen);
    if ($("wbImportClose")) $("wbImportClose").addEventListener("click", wbImportClose);
    if ($("wbImportModal")) {
      $("wbImportModal").addEventListener("click", function (event) {
        if (event.target === $("wbImportModal")) wbImportClose();
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-import-tab]"), function (button) {
      button.addEventListener("click", function () {
        var tab = button.getAttribute("data-import-tab");
        Array.prototype.forEach.call(document.querySelectorAll("[data-import-tab]"), function (item) {
          item.classList.toggle("is-active", item === button);
        });
        if ($("wbImportLanhu")) $("wbImportLanhu").hidden = tab !== "lanhu";
        if ($("wbImportFigma")) $("wbImportFigma").hidden = tab !== "figma";
        if ($("wbImportFiles")) $("wbImportFiles").hidden = tab !== "files";
        if ($("wbImportPlugin")) $("wbImportPlugin").hidden = tab !== "plugin";
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-plugin-page]"), function (button) {
      button.addEventListener("click", function () {
        var page = button.getAttribute("data-plugin-page");
        window.open("/plugins/" + (page === "xd" ? "#xd" : "#figma"), "_blank", "noopener");
      });
    });
    if ($("wbImportTeams")) $("wbImportTeams").addEventListener("click", wbLoadLanhuTeams);
    if ($("wbImportProjects")) $("wbImportProjects").addEventListener("click", wbLoadLanhuProjects);
    if ($("wbImportTeamUrlLoad")) $("wbImportTeamUrlLoad").addEventListener("click", wbLoadLanhuDirectory);
    if ($("wbImportTeamUrl")) $("wbImportTeamUrl").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        wbLoadLanhuDirectory();
      }
    });
    /* Ticking in a picker keeps its select-all box and add button in step. */
    function wbBindImportList(listId, kind, rowAttr, rowAddAttr, onSelect, onRowAdd) {
      var list = $(listId);
      if (!list) return;
      var rowSelector = "[" + rowAttr + "]";
      list.addEventListener("change", function (event) {
        var all = event.target.id === "wbImport" + kind + "All";
        var box = event.target.closest(rowSelector);
        if (!all && !box) return;
        if (all) {
          onSelect.all(event.target.checked);
          Array.prototype.forEach.call(list.querySelectorAll(rowSelector), function (row) { row.checked = event.target.checked; });
        } else {
          onSelect.row(Number(box.getAttribute(rowAttr)), box.checked);
        }
        wbSyncImportListHead(kind, rowSelector);
      });
      list.addEventListener("click", function (event) {
        if (event.target.closest("#wbImport" + kind + "Add")) { onSelect.add(); return; }
        var button = event.target.closest("[" + rowAddAttr + "]");
        if (button) onRowAdd(Number(button.getAttribute(rowAddAttr)));
      });
    }
    wbBindImportList("wbImportProjectList", "Project", "data-import-project", "data-import-project-add", {
      all: function (checked) {
        wbImportState.projectChecked = (wbImportState.projects || []).map(function () { return checked; });
      },
      row: function (index, checked) { wbImportState.projectChecked[index] = checked; },
      add: wbAddSelectedLanhuProjects
    }, wbAddLanhuProjectAt);
    wbBindImportList("wbFigmaFileList", "Figma", "data-import-figma", "data-import-figma-add", {
      all: function (checked) {
        wbImportState.figmaChecked = (wbImportState.figmaFiles || []).map(function () { return checked; });
      },
      row: function (index, checked) { wbImportState.figmaChecked[index] = checked; },
      add: wbAddSelectedFigmaFiles
    }, wbAddFigmaFileAt);
    if ($("wbImportUrlAdd")) $("wbImportUrlAdd").addEventListener("click", wbImportAddLinks);
    if ($("wbImportUrls")) $("wbImportUrls").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        wbImportAddLinks();
      }
    });
    if ($("wbImportTeam")) $("wbImportTeam").addEventListener("change", wbLoadLanhuProjects);
    if ($("wbFigmaLoad")) $("wbFigmaLoad").addEventListener("click", wbLoadFigmaFiles);
    if ($("wbImportFile")) {
      $("wbImportFile").addEventListener("change", function () {
        wbAddImportFiles(this.files);
        this.value = "";
      });
    }
    if ($("wbImportStart")) $("wbImportStart").addEventListener("click", wbRunImportQueue);
    if ($("wbImportClear")) {
      $("wbImportClear").addEventListener("click", function () {
        if (wbImportState.running) return;
        wbImportState.queue = [];
        wbRenderImportQueue();
        wbImportError("");
      });
    }
    if ($("wbImportQueue")) {
      $("wbImportQueue").addEventListener("click", function (event) {
        var remove = event.target.closest("[data-import-remove]");
        if (!remove || wbImportState.running) return;
        wbImportState.queue.splice(Number(remove.getAttribute("data-import-remove")), 1);
        wbRenderImportQueue();
      });
    }

    /* Invite modal */
    $("wbCopyLink").addEventListener("click", copyWbInvite);

    if ($("wbPasswordRow")) $("wbPasswordRow").addEventListener("click", openWbPassword);
    if ($("wbPasswordSave")) $("wbPasswordSave").addEventListener("click", submitWbPassword);
    if ($("wbPasswordCancel")) $("wbPasswordCancel").addEventListener("click", function () {
      closeWbModal("wbPasswordModal");
    });
    if ($("wbPasswordClose")) $("wbPasswordClose").addEventListener("click", function () {
      closeWbModal("wbPasswordModal");
    });
    ["wbPasswordCurrent", "wbPasswordNext", "wbPasswordRepeat"].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener("keydown", function (event) {
        if (event.key === "Enter") submitWbPassword();
      });
    });

    /* Sign-in devices */
    if ($("wbSessionsRow")) $("wbSessionsRow").addEventListener("click", openWbSessions);
    ["wbSessionsClose", "wbSessionsCancel"].forEach(function (id) {
      if ($(id)) $(id).addEventListener("click", function () {
        closeWbModal("wbSessionsModal");
      });
    });
    if ($("wbSessionsModal")) $("wbSessionsModal").addEventListener("click", function (event) {
      if (event.target === $("wbSessionsModal")) closeWbModal("wbSessionsModal");
    });
    if ($("wbSessionList")) $("wbSessionList").addEventListener("click", function (event) {
      var revoke = event.target.closest("[data-session-revoke]");
      if (revoke) wbRevokeOneSession(revoke.getAttribute("data-session-revoke"));
    });
    if ($("wbSessionsRevokeOthers")) $("wbSessionsRevokeOthers").addEventListener("click", wbRevokeOtherSessions);

    /* Account tokens */
    if ($("wbTokensRow")) $("wbTokensRow").addEventListener("click", openWbTokens);
    if ($("wbTokenCreate")) $("wbTokenCreate").addEventListener("click", wbCreateToken);
    if ($("wbTokenCopy")) $("wbTokenCopy").addEventListener("click", wbCopyToken);
    ["wbTokensClose", "wbTokensCancel"].forEach(function (id) {
      if ($(id)) $(id).addEventListener("click", function () {
        closeWbModal("wbTokensModal");
      });
    });
    if ($("wbTokenList")) $("wbTokenList").addEventListener("click", function (event) {
      var revoke = event.target.closest("[data-token-revoke]");
      if (revoke) wbRevokeToken(revoke.getAttribute("data-token-revoke"));
    });
    if ($("wbTokenName")) $("wbTokenName").addEventListener("keydown", function (event) {
      if (event.key === "Enter") wbCreateToken();
    });

    if ($("wbNotifyBtn")) $("wbNotifyBtn").addEventListener("click", wbOpenNotifications);
    if ($("wbNotifyClose")) $("wbNotifyClose").addEventListener("click", function () {
      closeWbModal("wbNotifyModal");
    });
    if ($("wbNotifyReadAll")) $("wbNotifyReadAll").addEventListener("click", wbMarkAllNotifications);
    if ($("wbNotifyList")) $("wbNotifyList").addEventListener("click", function (event) {
      var button = event.target.closest("[data-notify-index]");
      if (!button) return;
      wbOpenNotification(wbNotifyState.items[Number(button.getAttribute("data-notify-index"))]);
    });
    if ($("wbNotifyModal")) $("wbNotifyModal").addEventListener("click", function (event) {
      if (event.target === $("wbNotifyModal")) closeWbModal("wbNotifyModal");
    });
    window.setTimeout(function () {
      var cloudStatus = window.YTCloud && window.YTCloud.status();
      if (cloudStatus && cloudStatus.online && cloudStatus.user) wbLoadNotifications();
    }, 1500);
    document.addEventListener("yt-notification", function () {
      wbLoadNotifications();
    });

    /* Modal close buttons and overlay */
    Array.prototype.forEach.call(document.querySelectorAll("#workbench ~ .wb-modal [data-close], #wbCreateModal [data-close], #wbInviteModal [data-close]"), function (button) {
      button.addEventListener("click", function () {
        var which = button.getAttribute("data-close");
        closeWbModal(which === "create" ? "wbCreateModal" : "wbInviteModal");
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("#wbCreateModal, #wbInviteModal"), function (modal) {
      modal.addEventListener("click", function (event) {
        if (event.target === modal) {
          closeWbModal(modal.id);
        }
      });
    });

    /* Card open and more */
    $("wbCards").addEventListener("click", function (event) {
      var card = event.target.closest(".wb-card");
      if (!card) {
        wbHideCardMenu();
        return;
      }
      var project = wbProjects.filter(function (item) { return item.id === card.getAttribute("data-id"); })[0];
      if (!project) {
        return;
      }
      var star = event.target.closest("[data-card-star]");
      if (star) {
        event.stopPropagation();
        event.preventDefault();
        wbToggleStar(project);
        return;
      }
      var more = event.target.closest("[data-card-more]");
      if (more) {
        event.stopPropagation();
        event.preventDefault();
        wbShowCardMenu(project, more);
        return;
      }
      wbHideCardMenu();
      if (project.type === "project" && window.PJ) {
        go("/item/project/stage?tid=" + encodeURIComponent(project.teamId || state.teamId || "demo-team") +
          "&pid=" + encodeURIComponent(project.id));
        return;
      }
      showWbToast("正在打开「" + project.name + "」");
    });

    $("wbTree").addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      var more = event.target.closest("[data-tree-project-more]");
      if (!more) return;
      event.preventDefault();
      more.click();
    });

    /* Right-click on a team-space project opens its action menu. */
    $("wbTree").addEventListener("contextmenu", function (event) {
      var row = event.target.closest("[data-tree-project]");
      if (!row) return;
      event.preventDefault();
      var project = wbProjects.filter(function (item) { return item.id === row.getAttribute("data-tree-project"); })[0];
      if (project) wbShowTreeProjectMenu(project, row, { x: event.clientX, y: event.clientY });
    });

    /* Right-click on a card opens the same action menu. */
    $("wbCards").addEventListener("contextmenu", function (event) {
      var card = event.target.closest(".wb-card");
      if (!card) return;
      var project = wbProjects.filter(function (item) { return item.id === card.getAttribute("data-id"); })[0];
      if (!project) return;
      event.preventDefault();
      var anchor = card.querySelector("[data-card-more]") || card;
      wbShowCardMenu(project, anchor, { x: event.clientX, y: event.clientY });
    });

    window.addEventListener("scroll", function (event) {
      wbHideCardMenu();
      if (event.target && event.target.closest && event.target.closest("#wbSearchPanel")) return;
      wbHideGlobalSearch();
    }, true);
    window.addEventListener("resize", function () {
      wbHideCardMenu();
      wbHideGlobalSearch();
    });

    $("wbCards").addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      var card = event.target.closest(".wb-card");
      if (!card || event.target.closest("button")) {
        return;
      }
      event.preventDefault();
      card.click();
    });

    /* Close menus when clicking elsewhere */
    document.addEventListener("click", function (event) {
      if (!event.target.closest("#wbCardMenu") && !event.target.closest("[data-card-more]")) {
        wbHideCardMenu();
      }
      if (!event.target.closest("#wbSearchPanel") && !event.target.closest(".wb-search-wrap") &&
        !event.target.closest("#wbMobileSearch")) {
        wbHideGlobalSearch();
      }
      if (!event.target.closest("#wbCreateMenu") && !event.target.closest(".wb-create-more")) {
        wbHideCreateMenu();
      }
      if (!event.target.closest("#wbFolderMenu") && !event.target.closest("[data-folder-more]") &&
          !event.target.closest("#wbFolderCreateMenu") && !event.target.closest("[data-folder-add]")) {
        wbHideFolderMenu();
      }
      if (!event.target.closest("#wbUserMenu")) {
        if (!event.target.closest("#wbAvatar")) {
          $("wbUserMenu").setAttribute("hidden", "");
        }
      }
      if (!event.target.closest("#wbTeamMenu") && !event.target.closest("#wbTeam")) {
        $("wbTeamMenu").setAttribute("hidden", "");
        $("wbTeam").setAttribute("aria-expanded", "false");
      }
      if (!event.target.closest("#wbSpaceCreateMenu") && !event.target.closest("#wbSpaceAdd")) {
        $("wbSpaceCreateMenu").setAttribute("hidden", "");
        $("wbSpaceAdd").setAttribute("aria-expanded", "false");
      }
      if (!event.target.closest("#workbench .wb-select")) {
        Array.prototype.forEach.call(document.querySelectorAll("#workbench .wb-select"), function (select) {
          select.classList.remove("is-open");
          var pop = select.querySelector(".wb-pop");
          if (pop) {
            pop.setAttribute("hidden", "");
          }
        });
      }
    });

    /* Escape closes overlays */
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") {
        return;
      }
      closeWbMenus();
      wbHideCardMenu();
      wbHideCreateMenu();
      wbHideGlobalSearch();
      closeTeamResources();
      closeWbModal("wbCreateModal");
      closeWbModal("wbInviteModal");
      closeWbModal("wbCloudModal");
      closeWbModal("wbSessionsModal");
      closeWbModal("wbTokensModal");
      closeWbDrawer();
    });

    bindCloudUi();
    renderWbCards();
  }

  function openWbDrawer() {
    $("wbSider").classList.add("is-open");
    $("wbScrim").removeAttribute("hidden");
  }

  function closeWbDrawer() {
    $("wbSider").classList.remove("is-open");
    $("wbScrim").setAttribute("hidden", "");
  }

  /* ------------------------------------------------------------------ *
   * QR placeholders                                                     *
   * ------------------------------------------------------------------ */

  function seededRandom(seed) {
    var value = seed;
    return function () {
      value = (value * 1664525 + 1013904223) % 4294967296;
      return value / 4294967296;
    };
  }

  function drawQr(target, seed) {
    if (!target) {
      return;
    }
    var size = 280;
    var modules = 25;
    var cell = size / modules;
    var random = seededRandom(seed);
    var dark = [];
    var finders = [
      [0, 0],
      [modules - 7, 0],
      [0, modules - 7]
    ];

    function inFinder(x, y) {
      return finders.some(function (f) {
        return x >= f[0] && x < f[0] + 7 && y >= f[1] && y < f[1] + 7;
      });
    }

    for (var y = 0; y < modules; y += 1) {
      for (var x = 0; x < modules; x += 1) {
        if (inFinder(x, y)) {
          continue;
        }
        if (random() > 0.48) {
          dark.push(
            "M" + (x * cell).toFixed(2) + " " + (y * cell).toFixed(2) +
            "h" + cell.toFixed(2) + "v" + cell.toFixed(2) + "h-" + cell.toFixed(2) + "z"
          );
        }
      }
    }

    finders.forEach(function (f) {
      var px = f[0] * cell;
      var py = f[1] * cell;
      var step = cell.toFixed(2);
      var outer = (7 * cell).toFixed(2);
      var inner = (5 * cell).toFixed(2);
      var core = (3 * cell).toFixed(2);
      dark.push("M" + px + " " + py + "h" + outer + "v" + outer + "h-" + outer + "z");
      dark.push("M" + (px + cell).toFixed(2) + " " + (py + cell).toFixed(2) + "h" + inner + "v" + inner + "h-" + inner + "z");
      dark.push("M" + (px + 2 * cell).toFixed(2) + " " + (py + 2 * cell).toFixed(2) + "h" + core + "v" + core + "h-" + core + "z");
    });

    target.innerHTML =
      '<path fill-rule="evenodd" fill="#1f2126" d="' + dark.join("") + '"/>';
  }

  drawQr($("qrWechat"), 20251107);
  drawQr($("qrDingtalk"), 77120417);

  /* ------------------------------------------------------------------ */

  function initAdmin() {
    var page = $("adminPage");
    if (!page) return;

    if ($("admBack")) {
      $("admBack").addEventListener("click", function () { go("/item"); });
    }
    if ($("admTeamChip")) {
      $("admTeamChip").addEventListener("click", function () { go("/item"); });
    }
    if ($("admAvatar")) {
      $("admAvatar").addEventListener("click", function () {
        admToast(adminState.me ? "当前账号：" + adminState.me.account : "还没有登录");
      });
    }
    if ($("admOfflineBack")) {
      $("admOfflineBack").addEventListener("click", function () { go("/item"); });
    }
    if ($("admOfflineConnect")) {
      $("admOfflineConnect").addEventListener("click", function () {
        go("/item");
        window.setTimeout(openCloudModal, 300);
      });
    }

    page.addEventListener("click", function (event) {
      var navButton = event.target.closest("[data-admin-page]");
      if (navButton) {
        go("/admin/" + navButton.getAttribute("data-admin-page") + "?tid=" + encodeURIComponent(adminState.teamId || state.teamId || ""));
        return;
      }

      var menuButton = event.target.closest("[data-adm-member-menu]");
      if (menuButton) {
        event.stopPropagation();
        var member = admMemberById(menuButton.getAttribute("data-adm-member-menu"));
        if (member) admOpenMemberMenu(menuButton, member);
        return;
      }

      var accessCell = event.target.closest("[data-adm-access-cell]");
      if (accessCell) {
        event.stopPropagation();
        var cellProject = accessCell.getAttribute("data-project");
        var cellUser = accessCell.getAttribute("data-user");
        var cellKey = cellProject + "|" + cellUser;
        if (adminState.accessSelectMode) {
          var projectRow = (adminState.access.projects || []).filter(function (item) { return item.id === cellProject; })[0];
          if (projectRow && projectRow.creator === cellUser) {
            admToast("项目创建者需要保留可管理权限");
            return;
          }
          if (adminState.accessSelected[cellKey]) delete adminState.accessSelected[cellKey];
          else adminState.accessSelected[cellKey] = true;
          renderAdminAccess();
          return;
        }
        admAccessCellMenu(accessCell);
        return;
      }

      var groupFilter = event.target.closest("[data-adm-group-filter]");
      if (groupFilter) {
        adminState.memberGroup = groupFilter.getAttribute("data-adm-group-filter");
        adminState.memberPage = 1;
        renderAdminMembers();
        return;
      }

      var revoke = event.target.closest("[data-adm-revoke-invite]");
      if (revoke) {
        var inviteId = revoke.getAttribute("data-adm-revoke-invite");
        admDialog({
          title: "撤销邀请",
          text: "撤销后，这个账号注册时不会再自动加入团队。",
          confirm: "撤销",
          danger: true,
          onConfirm: function () {
            return window.YTCloud.revokeInvite(adminState.teamId, inviteId).then(function () {
              admToast("邀请已撤销");
              return admReload();
            });
          }
        });
        return;
      }

      if (event.target.closest("#admFigmaCacheClear")) {
        admClearFigmaCache();
        return;
      }
      if (event.target.closest("#admServerRefresh")) {
        admLoadServerInfo();
        return;
      }
      if (event.target.closest("#admMetricsRefresh")) {
        admLoadMetrics();
        return;
      }
      if (event.target.closest("#admMetricsCopy")) {
        admCopyMetrics();
        return;
      }
      var linkCopy = event.target.closest("[data-adm-link-copy]");
      if (linkCopy) {
        wbCopyText(admJoinLinkUrl(linkCopy.getAttribute("data-adm-link-copy"))).then(function () {
          admToast("邀请链接已复制");
        }, function () {
          admToast("复制失败，请手动复制");
        });
        return;
      }
      var linkRevoke = event.target.closest("[data-adm-link-revoke]");
      if (linkRevoke) {
        var linkId = linkRevoke.getAttribute("data-adm-link-revoke");
        admDialog({
          title: "撤销邀请链接",
          text: "撤销后这个链接立刻失效，已经加入的成员不受影响。",
          confirm: "撤销",
          danger: true,
          onConfirm: function () {
            return window.YTCloud.revokeJoinLink(adminState.teamId, linkId).then(function () {
              admToast("邀请链接已撤销");
              return admLoadJoinLinks();
            });
          }
        });
        return;
      }

      var seatTab = event.target.closest("[data-adm-seat-tab]");
      if (seatTab) {
        adminState.seatTab = seatTab.getAttribute("data-adm-seat-tab");
        adminState.seatPage = 1;
        renderAdminSeats();
        return;
      }

      var approvalTab = event.target.closest("[data-adm-approval-tab]");
      if (approvalTab) {
        adminState.approvalTab = approvalTab.getAttribute("data-adm-approval-tab");
        adminState.approvalQuery = "";
        if ($("admApprovalSearch")) $("admApprovalSearch").value = "";
        adminState.selectedRequests = {};
        loadAdminApprovals();
        return;
      }

      var approve = event.target.closest("[data-adm-approve]");
      if (approve) {
        admDecideRequest(approve.getAttribute("data-adm-approve"), true);
        return;
      }

      var reject = event.target.closest("[data-adm-reject]");
      if (reject) {
        admDecideRequest(reject.getAttribute("data-adm-reject"), false);
        return;
      }

      var renameGroup = event.target.closest("[data-adm-rename-group]");
      if (renameGroup) {
        var renameTarget = admGroupById(renameGroup.getAttribute("data-adm-rename-group"));
        if (renameTarget) admRenameGroupDialog(renameTarget);
        return;
      }

      var deleteGroup = event.target.closest("[data-adm-delete-group]");
      if (deleteGroup) {
        var deleteTarget = admGroupById(deleteGroup.getAttribute("data-adm-delete-group"));
        if (deleteTarget) admDeleteGroupDialog(deleteTarget);
        return;
      }

      if (event.target.closest("[data-adm-member-prev]")) {
        adminState.memberPage = Math.max(1, adminState.memberPage - 1);
        renderAdminMembers();
        return;
      }
      if (event.target.closest("[data-adm-member-next]")) {
        adminState.memberPage += 1;
        renderAdminMembers();
        return;
      }
      var memberPageButton = event.target.closest("[data-adm-member-page]");
      if (memberPageButton) {
        adminState.memberPage = Number(memberPageButton.getAttribute("data-adm-member-page")) || 1;
        renderAdminMembers();
        return;
      }
      if (event.target.closest("[data-adm-seat-prev]")) {
        adminState.seatPage = Math.max(1, adminState.seatPage - 1);
        renderAdminSeats();
        return;
      }
      if (event.target.closest("[data-adm-seat-next]")) {
        adminState.seatPage += 1;
        renderAdminSeats();
        return;
      }
      var seatPageButton = event.target.closest("[data-adm-seat-page]");
      if (seatPageButton) {
        adminState.seatPage = Number(seatPageButton.getAttribute("data-adm-seat-page")) || 1;
        renderAdminSeats();
        return;
      }

      if (event.target.closest("#admAccessBatchToggle")) {
        admToggleAccessMode();
        return;
      }
      if (event.target.closest("#admAccessSelectAll")) {
        admAccessSelectAll();
        return;
      }
      if (event.target.closest("#admAccessClear")) {
        adminState.accessSelected = {};
        renderAdminAccess();
        return;
      }
      var accessBulk = event.target.closest("[data-adm-access-bulk]");
      if (accessBulk) {
        admApplyAccessBulk(accessBulk.getAttribute("data-adm-access-bulk"));
        return;
      }

      var action = event.target.closest("[data-adm-action]");
      if (!action) return;
      if (action.tagName === "A") event.preventDefault();
      var name = action.getAttribute("data-adm-action");
      if (name === "invite") admInviteDialog();
      else if (name === "invite-link") admCreateJoinLink();
      else if (name === "new-group") admNewGroupDialog();
      else if (name === "bulk-groups") admGroupsDialog(admSelectedMemberIds().map(admMemberById).filter(Boolean));
      else if (name === "bulk-role") admBatchRoleDialog();
      else if (name === "member-filter") {
        event.stopPropagation();
        var options = [{ id: "all", label: "全部角色" }, { id: "admin", label: "管理员" }, { id: "member", label: "成员" }, { id: "viewer", label: "只读" }];
        admOpenMenu(action, options.map(function (option) {
          return {
            label: option.label,
            run: function () {
              adminState.memberRole = option.id;
              adminState.memberPage = 1;
              renderAdminMembers();
            }
          };
        }));
      }
      else if (name === "collapse-groups") {
        var membersPage = action.closest(".members-page");
        if (membersPage) membersPage.classList.toggle("is-groups-collapsed");
      }
      else if (name === "seat-help") admToast("每位团队成员占用 1 个协作席位，移除成员会释放席位。");
      else if (name === "approve-selected") admDecideSelected(true);
      else if (name === "reject-selected") admDecideSelected(false);
      else if (name === "rename-team") admRenameTeamDialog();
      else if (name === "transfer") admTransferDialog();
    });

    page.addEventListener("change", function (event) {
      var select = event.target.closest("[data-adm-select]");
      if (select) {
        var userId = select.getAttribute("data-adm-select");
        if (select.checked) adminState.selectedMembers[userId] = true;
        else delete adminState.selectedMembers[userId];
        renderAdminMembers();
        return;
      }
      if (event.target.id === "admSelectAll") {
        var checked = event.target.checked;
        var visible = admPager(admFilteredMembers(), adminState.memberPage, "adm-member").items;
        visible.forEach(function (member) {
          if (checked) adminState.selectedMembers[member.userId] = true;
          else delete adminState.selectedMembers[member.userId];
        });
        renderAdminMembers();
        return;
      }
      var requestSelect = event.target.closest("[data-adm-request-select]");
      if (requestSelect) {
        var requestId = requestSelect.getAttribute("data-adm-request-select");
        if (requestSelect.checked) adminState.selectedRequests[requestId] = true;
        else delete adminState.selectedRequests[requestId];
        renderAdminApprovals();
        return;
      }
      if (event.target.id === "admRequestAll") {
        var checkAll = event.target.checked;
        adminState.approvals.forEach(function (request) {
          if (checkAll) adminState.selectedRequests[request.id] = true;
          else delete adminState.selectedRequests[request.id];
        });
        renderAdminApprovals();
        return;
      }
      if (event.target.id === "admJoinToggle") {
        admToggleJoinApproval(event.target);
      }
    });

    if ($("admMemberSearch")) {
      $("admMemberSearch").addEventListener("input", function () {
        adminState.memberQuery = this.value;
        adminState.memberPage = 1;
        renderAdminMembers();
      });
    }
    if ($("admSeatSearch")) {
      $("admSeatSearch").addEventListener("input", function () {
        adminState.seatQuery = this.value;
        adminState.seatPage = 1;
        renderAdminSeats();
      });
    }
    if ($("admGroupSearch")) {
      $("admGroupSearch").addEventListener("input", function () {
        adminState.groupQuery = this.value;
        renderAdminGroups();
      });
    }
    if ($("admApprovalSearch")) {
      $("admApprovalSearch").addEventListener("input", function () {
        adminState.approvalQuery = this.value;
        renderAdminApprovals();
      });
    }
    if ($("admAccessSearch")) {
      $("admAccessSearch").addEventListener("input", function () {
        adminState.accessQuery = this.value;
        adminState.accessSelected = {};
        renderAdminAccess();
      });
    }
    if ($("admAccessRoleFilter")) {
      $("admAccessRoleFilter").addEventListener("change", function () {
        adminState.accessRole = this.value;
        adminState.accessSelected = {};
        renderAdminAccess();
      });
    }
    if ($("admAccessExport")) {
      $("admAccessExport").addEventListener("click", admExportAccess);
    }
    if ($("admAuditRefresh")) {
      $("admAuditRefresh").addEventListener("click", function () { admLoadAudit(false); });
    }
    if ($("admAuditLoadMore")) {
      $("admAuditLoadMore").addEventListener("click", function () { admLoadAudit(true); });
    }
    if ($("admAuditExport")) {
      $("admAuditExport").addEventListener("click", admExportAudit);
    }
    if ($("admAuditActor")) {
      $("admAuditActor").addEventListener("change", function () {
        adminState.auditActor = this.value;
        admLoadAudit(false);
      });
    }
    if ($("admAuditProject")) {
      $("admAuditProject").addEventListener("change", function () {
        adminState.auditProject = this.value;
        admLoadAudit(false);
      });
    }
    if ($("admAuditKind")) {
      $("admAuditKind").addEventListener("change", function () {
        adminState.auditKind = this.value;
        admLoadAudit(false);
      });
    }
    if ($("admAuditFrom")) {
      $("admAuditFrom").addEventListener("change", function () {
        adminState.auditFrom = this.value;
        admLoadAudit(false);
      });
    }
    if ($("admAuditTo")) {
      $("admAuditTo").addEventListener("change", function () {
        adminState.auditTo = this.value;
        admLoadAudit(false);
      });
    }

    if ($("admMenu")) {
      $("admMenu").addEventListener("click", function (event) {
        var button = event.target.closest("[data-adm-menu-item]");
        if (!button) return;
        var index = Number(button.getAttribute("data-adm-menu-item"));
        var item = adminState.menuItems ? adminState.menuItems[index] : null;
        $("admMenu").hidden = true;
        if (item && item.run) item.run();
      });
    }
    document.addEventListener("click", function (event) {
      var menu = $("admMenu");
      if (!menu || menu.hidden) return;
      if (event.target.closest("#admMenu")) return;
      menu.hidden = true;
    });
  }

  /* ------------------------------------------------------------------ *
   * Icon tooltips                                                       *
   * ------------------------------------------------------------------ *
   * Icon-only controls carry aria-label (for screen readers) or a native
   * title. Neither shows a label on mouse hover quickly, so users had to
   * guess what an icon did. One delegated listener shows a shared floating
   * label for any such control; no per-button markup changes are needed. */
  var uiTooltip = null;
  var uiTooltipTarget = null;
  var uiTooltipNativeTitle = null;
  var uiTooltipHideTimer = 0;

  function tooltipHost() {
    if (uiTooltip && uiTooltip.isConnected) return uiTooltip;
    uiTooltip = document.createElement("div");
    uiTooltip.className = "ui-tooltip";
    uiTooltip.setAttribute("role", "tooltip");
    uiTooltip.innerHTML = '<span class="ui-tooltip-text"></span>';
    document.body.appendChild(uiTooltip);
    return uiTooltip;
  }

  /* A control needs a tooltip only if the user cannot read its purpose on screen:
     it has no visible text label of its own. Elements with data-tip already draw
     their own label through CSS (.pj-tool[data-tip]::after), so they are skipped. */
  function tooltipTargetFrom(node) {
    var el = node && node.nodeType === 1 ? node : null;
    while (el && el !== document.body) {
      if (el.hasAttribute && el.hasAttribute("data-tip")) return null;
      var label = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("data-ui-title") || "").trim();
      if (label) {
        /* icon-only: no text of its own (an <svg>, <img> or <use> child does not count) */
        var text = (el.innerText || "").replace(/\s+/g, " ").trim();
        var role = el.getAttribute("role");
        var isControl = /^(BUTTON|A)$/.test(el.tagName) || role === "button" || role === "menuitem" || el.hasAttribute("tabindex");
        if (!isControl) return null;
        if (text) return null;
        /* a disabled control has nothing to do; still show what it would be */
        return { el: el, label: label, nativeTitle: el.getAttribute("title") || el.getAttribute("data-ui-title") || null };
      }
      /* a child <svg title>/<use> may carry the label instead */
      if (el !== node && el.querySelector && el.querySelector(":scope > [title]")) {
        var child = el.querySelector(":scope > [title]");
        var childLabel = (child.getAttribute("title") || "").trim();
        var childText = (el.innerText || "").replace(/\s+/g, " ").trim();
        if (childLabel && !childText) return { el: el, label: childLabel, nativeTitle: null };
      }
      el = el.parentElement;
    }
    return null;
  }

  function showUiTooltip(target, x, y) {
    /* a hide scheduled by a just-finished pointer leave must not cancel this show */
    window.clearTimeout(uiTooltipHideTimer);
    var tip = tooltipHost();
    var text = tip.firstElementChild;
    text.textContent = target.label;
    tip.classList.remove("is-top", "is-wrap");
    tip.classList.add("is-visible");
    uiTooltipTarget = target;
    /* move the native title aside while ours is up so the slow OS bubble never
       stacks on top of it; the label stays readable from data-ui-title */
    if (target.nativeTitle != null && target.el.getAttribute("title") != null) {
      uiTooltipNativeTitle = { el: target.el, value: target.nativeTitle };
      target.el.removeAttribute("title");
      target.el.setAttribute("data-ui-title", target.nativeTitle);
    }
    positionUiTooltip(x, y);
  }

  function positionUiTooltip(x, y) {
    var tip = uiTooltip;
    if (!tip || !uiTooltipTarget) return;
    var rect = uiTooltipTarget.el.getBoundingClientRect();
    var tw = tip.offsetWidth;
    var th = tip.offsetHeight;
    var gap = 8;
    var left;
    if (x != null && y != null && Math.abs(y - rect.top) > 2 && (y < rect.top || y > rect.bottom)) {
      left = x - tw / 2;
    } else {
      left = rect.left + rect.width / 2 - tw / 2;
    }
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    var top = rect.bottom + gap;
    var isTop = false;
    if (top + th > window.innerHeight - 8) { top = rect.top - gap - th; isTop = true; }
    if (top < 8) { top = rect.bottom + gap; isTop = false; }
    tip.classList.toggle("is-top", isTop);
    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(top) + "px";
  }

  function hideUiTooltip(restoreTitle) {
    window.clearTimeout(uiTooltipHideTimer);
    if (uiTooltipNativeTitle && restoreTitle !== false) {
      try {
        uiTooltipNativeTitle.el.setAttribute("title", uiTooltipNativeTitle.value);
        uiTooltipNativeTitle.el.removeAttribute("data-ui-title");
      } catch (error) { /* detached */ }
    }
    uiTooltipNativeTitle = null;
    uiTooltipTarget = null;
    if (uiTooltip) uiTooltip.classList.remove("is-visible");
  }

  function scheduleHideUiTooltip() {
    window.clearTimeout(uiTooltipHideTimer);
    uiTooltipHideTimer = window.setTimeout(function () { hideUiTooltip(true); }, 40);
  }

  function initTooltips() {
    if (document.body.dataset.tooltipsReady) return;
    document.body.dataset.tooltipsReady = "1";
    document.addEventListener("pointerover", function (event) {
      if (event.pointerType === "touch") return;
      var target = tooltipTargetFrom(event.target);
      if (!target) { if (uiTooltipTarget) scheduleHideUiTooltip(); return; }
      if (uiTooltipTarget && uiTooltipTarget.el === target.el) return;
      window.clearTimeout(uiTooltipHideTimer);
      showUiTooltip(target);
    }, true);
    document.addEventListener("pointerout", function (event) {
      if (!uiTooltipTarget) return;
      var related = event.relatedTarget;
      if (related && uiTooltipTarget.el.contains(related)) return;
      scheduleHideUiTooltip();
    }, true);
    /* keyboard users get the same label on focus */
    document.addEventListener("focusin", function (event) {
      var target = tooltipTargetFrom(event.target);
      if (target) showUiTooltip(target);
      else if (uiTooltipTarget) hideUiTooltip(true);
    }, true);
    document.addEventListener("focusout", function () { if (uiTooltipTarget) scheduleHideUiTooltip(); }, true);
    /* keep the label under its control while it is shown */
    document.addEventListener("scroll", function () { if (uiTooltipTarget) hideUiTooltip(true); }, true);
    window.addEventListener("resize", function () { if (uiTooltipTarget) hideUiTooltip(true); });
    /* a control that disappears (menu closed, panel re-rendered) must take its label with it */
    document.addEventListener("mousedown", function () { if (uiTooltipTarget) hideUiTooltip(true); }, true);
  }

  /* before the workbench: its first check of the server must already be heard */
  initCloudRetry();
  initTooltips();
  initWorkbench();
  initAdmin();
  initProjectSettings();
  initSharePage();

  if (!window.location.hash) {
    window.location.hash = readSavedAccount() ? "/item" : "/main/home";
  }
  render();
})();
