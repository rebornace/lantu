/* ================================================================== *
 *  Project detail — stage canvas                                      *
 *  Rebuilt from the production stage view: 48px project nav, a 264px  *
 *  floating board tree, a #f0f2f5 canvas, a centred 32px tool strip    *
 *  and a 40px zoom bar at right 76 / bottom 24.                        *
 * ================================================================== */
(function () {
  "use strict";

  var esc = function (value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  };

  var PROJECTS = {
    "demo-project": {
      name: "演示项目",
      kind: "mobile",
      accent: "#2878ff",
      soft: "#e8f1ff",
      startGroup: 1,
      groups: [
        { name: "启动与登录", boards: [
          { name: "启动页", type: "splash" },
          { name: "登录页", type: "login" }
        ] },
        { name: "首页", boards: [
          { name: "首页 - 推荐", type: "home" },
          { name: "首页 - 发现", type: "discover" },
          { name: "商品详情", type: "detail" }
        ] },
        { name: "交易", boards: [
          { name: "购物车", type: "cart" },
          { name: "订单列表", type: "orders" }
        ] },
        { name: "我的", boards: [
          { name: "个人中心", type: "profile" }
        ] }
      ]
    },
    "app-design": {
      name: "蓝兔 App 6.0 设计",
      kind: "mobile",
      accent: "#6b5cff",
      soft: "#efedff",
      startGroup: 1,
      groups: [
        { name: "引导", boards: [
          { name: "启动页", type: "splash" },
          { name: "登录页", type: "login" }
        ] },
        { name: "主要页面", boards: [
          { name: "首页 - 推荐", type: "home" },
          { name: "发现", type: "discover" },
          { name: "详情", type: "detail" }
        ] },
        { name: "个人中心", boards: [
          { name: "我的", type: "profile" },
          { name: "订单", type: "orders" }
        ] }
      ]
    },
    "website-redesign": {
      name: "官网 2.0 改版",
      kind: "desktop",
      accent: "#0f9d8a",
      soft: "#e5f7f4",
      startGroup: 0,
      groups: [
        { name: "官网页面", boards: [
          { name: "首页", type: "webHome" },
          { name: "产品", type: "webProduct" },
          { name: "案例", type: "webCases" },
          { name: "关于我们", type: "webAbout" }
        ] }
      ]
    },
    "design-system": {
      name: "设计系统组件库",
      kind: "system",
      accent: "#f1aa2e",
      soft: "#fff6e3",
      startGroup: 0,
      groups: [
        { name: "基础", boards: [
          { name: "颜色", type: "sysColors" },
          { name: "字体", type: "sysType" }
        ] },
        { name: "组件", boards: [
          { name: "按钮", type: "sysButtons" },
          { name: "表单", type: "sysForms" },
          { name: "卡片", type: "sysCards" }
        ] }
      ]
    },
    "campaign": {
      name: "双十一活动专题",
      kind: "desktop",
      accent: "#f06a4d",
      soft: "#fff0ec",
      startGroup: 0,
      groups: [
        { name: "活动专题", boards: [
          { name: "活动主视觉", type: "campaignHome" },
          { name: "会场页", type: "webCases" },
          { name: "分享海报", type: "poster" }
        ] }
      ]
    }
  };

  var FALLBACK_PROJECT = {
    name: "设计项目",
    kind: "mobile",
    accent: "#2878ff",
    soft: "#e8f1ff",
    startGroup: 0,
    groups: []
  };

  var state = {
    pid: "demo-project",
    project: null,
    gi: 0,
    bi: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    tab: "design",
    canvasTool: "select",
    eyedropper: false,
    eyedropperShot: null,
    pickedColor: null,
    specSettings: { keepDecimals: true, colorMode: "rgba", hideSliceGuides: false },
    prototypeMeta: { startBoardKey: "", hotspots: [], scroll: {}, device: { type: "auto", name: "", width: 0, height: 0, background: "#ffffff" } },
    /* standalone prototype editor (Lanhu protoDetach/edit): one board at a time, link by dragging from a hotspot to the page list */
    proto: null,
    prototypeDemo: null,
    connectorDrawing: null,
    selectedElementId: "",
    commentMode: false,
    commentsVisible: true,
    commentDraft: null,
    commentReplyTo: null,
    commentEditing: null,
    commentBoardKey: "",
    commentsLoadedPid: "",
    commentsRetryCount: 0,
    commentMembers: null,
    commentMention: null,
    commentReviewer: null,
    notificationItems: [],
    notificationUnread: 0,
    notificationsLoading: false,
    notificationsRetryCount: 0,
    notificationFilterRead: "all",
    notificationFilterProject: "",
    comments: {},
    openGroups: {},
    treeMini: false,
    treeQuery: "",
    treeSort: "custom",
    treeBoardOrder: {},
    searchIndex: null,
    searchIndexDirty: true,
    full: false,
    toastTimer: null,
    shiftTipTimer: null,
    dragging: null,
    selBoards: {},
    selAnchor: null,
    folderSelected: null,
    marquee: null,
    armMarquee: null,
    boardClipboard: null,
    lastDeleted: null,
    spaceHeld: false,
    specMode: false,
    overviewView: null,
    loadingDesigns: false,
    designsFromServer: false,
    pullingDesigns: false,
    approvalEnabled: false,
    specTab: "props",
    specLang: "css",
    specLangOpen: false,
    specSnippet: null,
    specMapsAsked: false,
    specView: "mark",
    codeTarget: "html",
    codeMode: "page",
    codeLayerLang: "css",
    codeLayerIndex: null,
    codeSnippet: null,
    /* the picked layer's facts, what its native snippets are written from */
    codeLayerFacts: null,
    codeLayout: "auto",
    codeUnit: "px",
    codeStyle: "css",
    verify: {
      designId: "",
      boardIndex: 0,
      fileData: "",
      fileName: "",
      busy: false,
      result: null,
      history: [],
      historyTotal: 0,
      historyLoading: false,
      historyError: "",
      objectUrls: []
    },
    /* the file on show in the editor, whether the next drawing follows the selected layer into its file, and whether to scroll to its lines */
    codeTab: "markup",
    codeTabFollow: false,
    codeScrollToHit: false,
    /* whether the picked layer's line was on show when the reader last moved, and whether long lines are wrapped */
    codeHitShown: false,
    codeWrap: true,
    /* class name -> the layer it draws, for the board on show */
    codeClassMap: {},
    codeMaps: {},
    codeMapsLoaded: false,
    codeMapsTeam: "",
    codeMapsCanEdit: false,
    codeMapsLoading: null,
    codeMapEditing: false,
    codeMapDraft: null,
    codeTreeOpen: false,
    codeOptOpen: false,
    codeLangOpen: false,
    codeDraft: null,
    codeDraftBoard: "",
    /* the whole board in a mobile language, when that is the target on show */
    codeNative: null,
    /* what the picture behind each remote address shows, the addresses asked about in this visit, and how far the reading is */
    codeRasters: null,
    codeRasterTried: null,
    codeRasterTimer: 0,
    codeRasterTotal: 0,
    codeRasterDone: 0,
    codeSelectedId: "",
    specFormat: "png",
    specSel: null,
    specHover: null,
    specLock: null,
    specTipShown: false,
    specTreePrev: null,
    designs: {},
    baseGroups: [],
    canvasGroups: [],
    designGroups: {},
    canvasElements: [],
    elementDialog: null,
    canvasReady: false,
    canvasReadyPromise: null,
    canvasSaveChain: Promise.resolve(),
    canvasRevision: 0,
    groupDialog: null,
    groupDialogVersion: 0,
    uploadQueue: [],
    uploadMode: "link",
    lanhuDiff: null,
    lanhuSelected: null,
    parsing: false,
    cancelImport: false,
    loadSeq: 0,
    comboRefs: [],
    comboShots: [],
    comboCanvas: null,
    comboQuality: "normal",
    comboType: "png",
    comboPreviewTimer: 0,
    sliceRefs: [],
    sliceScales: { "3": true },
    sliceAnchor: null,
    collabReady: false,
    collabPeers: [],
    collabSelf: null,
    collabCode: "",
    applyingRemote: false,
    lastGroupsSig: "",
    lastCommentsSig: "",
    lastBoardSig: "",
    lastCursorSent: 0
  };


  function $(id) {
    return document.getElementById(id);
  }

  function projectList() {
    var list = window.WB_PROJECTS || [];
    var projects = list.filter(function (item) { return item.type === "project"; });
    if (!projects.length) {
      projects = Object.keys(PROJECTS).map(function (id) {
        return { id: id, name: PROJECTS[id].name, folder: "团队空间" };
      });
    }
    return projects;
  }

  function projectMeta(pid) {
    var list = projectList();
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id === pid) return list[i];
    }
    return { id: pid, name: (PROJECTS[pid] || FALLBACK_PROJECT).name, folder: "团队空间" };
  }

  function projectData(pid) {
    var data = PROJECTS[pid];
    if (!data) {
      data = FALLBACK_PROJECT;
      data.name = projectMeta(pid).name || data.name;
    }
    return JSON.parse(JSON.stringify(data));
  }

  function projectFolderTitle(meta) {
    var folderNames = { demo: "演示项目", app: "移动端 App", web: "官网改版", brand: "品牌资产" };
    return folderNames[meta.folder] || meta.folder || "团队项目";
  }

  function boardId(gi, bi) {
    return "g" + gi + "-b" + bi;
  }

  function boardCommentKey(gi, bi) {
    var group = state.project && state.project.groups[gi];
    var board = group && group.boards[bi];
    if (!group || !group.virtual || !board) return boardId(gi, bi);
    for (var i = 0; i < state.project.groups.length; i += 1) {
      var candidate = state.project.groups[i];
      if (!candidate || candidate.virtual) continue;
      for (var j = 0; j < candidate.boards.length; j += 1) {
        var other = candidate.boards[j];
        if (other.designId === board.designId && Number(other.artIndex || 0) === Number(board.artIndex || 0)) return boardId(i, j);
      }
    }
    return boardId(gi, bi);
  }

  /* ------------------------------ screens ------------------------------ */

  function statusBar() {
    return '<div class="pj-d-status"><span>9:41</span><span class="pj-d-status-icons"><i></i><i></i><i></i><b></b></span></div>';
  }

  function tabBar(active) {
    var items = [["home", "首页"], ["discover", "发现"], ["cart", "购物车"], ["profile", "我的"]];
    return '<div class="pj-d-tabbar">' + items.map(function (item) {
      return '<span class="' + (item[0] === active ? "is-on" : "") + '"><i class="pj-d-tabi ' + item[0] + '"></i>' + item[1] + "</span>";
    }).join("") + "</div>";
  }

  function productThumb(kind) {
    return '<div class="pj-d-thumb ' + kind + '"><i></i><i></i><i></i></div>';
  }

  function mobileScreen(type, p) {
    var accent = p.accent;
    if (type === "splash") {
      return '<div class="pj-screen pj-d pj-d-mobile pj-d-splash" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        statusBar() +
        '<div class="pj-d-splash-mark"><span></span></div>' +
        '<div class="pj-d-splash-name">蓝兔</div>' +
        '<div class="pj-d-splash-slogan">把灵感变成产品</div>' +
        '<div class="pj-d-splash-dots"><i class="is-on"></i><i></i><i></i></div>' +
        '<div class="pj-d-splash-foot">LANTU DESIGN</div>' +
        "</div>";
    }
    if (type === "login") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        statusBar() +
        '<div class="pj-d-login-back">‹</div>' +
        '<div class="pj-d-login-mark"><span></span></div>' +
        '<h3 class="pj-d-login-title">欢迎回来</h3>' +
        '<p class="pj-d-login-sub">登录后继续你的设计工作</p>' +
        '<div class="pj-d-field"><span>手机号 / 邮箱</span><b>请输入账号</b></div>' +
        '<div class="pj-d-field"><span>密码</span><b>••••••••</b><i class="pj-d-eye"></i></div>' +
        '<div class="pj-d-primary">登录 / 注册</div>' +
        '<div class="pj-d-or"><i></i><span>或</span><i></i></div>' +
        '<div class="pj-d-socials"><span class="a"></span><span class="b"></span><span class="c"></span></div>' +
        '<div class="pj-d-agree">登录即表示同意《服务协议》与《隐私协议》</div>' +
        "</div>";
    }
    if (type === "discover") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        statusBar() +
        '<div class="pj-d-pagehead"><b>发现</b><span class="pj-d-ico-btn"></span></div>' +
        '<div class="pj-d-chips"><b>推荐</b><span>模板</span><span>配色</span><span>插画</span></div>' +
        '<div class="pj-d-masonry">' +
          '<div class="pj-d-mcard tall grad-a"><span class="pj-d-mtag">专题</span><b>秋冬配色灵感</b><small>2.4k 收藏</small></div>' +
          '<div class="pj-d-mcard short grad-b"><span class="pj-d-mtag">模板</span><b>作品集开场</b></div>' +
          '<div class="pj-d-mcard short grad-c"><span class="pj-d-mtag">插画</span><b>几何人物</b></div>' +
          '<div class="pj-d-mcard tall grad-d"><span class="pj-d-mtag">组件</span><b>卡片与列表</b><small>1.1k 收藏</small></div>' +
        "</div>" +
        tabBar("discover") +
        "</div>";
    }
    if (type === "detail") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        '<div class="pj-d-detail-hero">' + statusBar() + '<span class="pj-d-round">‹</span><span class="pj-d-round right">•••</span><div class="pj-d-hero-art"><i></i><i></i></div></div>' +
        '<div class="pj-d-detail-body">' +
          '<div class="pj-d-price"><b>¥ 268</b><span>会员价 ¥ 228</span></div>' +
          '<h3>轻量通勤双肩包</h3>' +
          '<p class="pj-d-detail-sub">防泼水面料 · 15 英寸电脑仓 · 4 色可选</p>' +
          '<div class="pj-d-tags"><span>免运费</span><span>7 天无理由</span><span>现货</span></div>' +
          '<div class="pj-d-divider"></div>' +
          '<div class="pj-d-spec"><span>颜色</span><div><i class="on"></i><i></i><i></i></div></div>' +
          '<div class="pj-d-split"><b>商品详情</b><span>图文</span></div>' +
          '<div class="pj-d-lines"><i></i><i></i><i></i><i class="short"></i></div>' +
        "</div>" +
        '<div class="pj-d-buybar"><span class="pj-d-buy-ico"></span><span class="pj-d-buy-ico"></span><b>加入购物车</b><b class="solid">立即购买</b></div>' +
        "</div>";
    }
    if (type === "cart") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        statusBar() +
        '<div class="pj-d-pagehead"><b>购物车 <small>(2)</small></b><span class="pj-d-link">管理</span></div>' +
        '<div class="pj-d-cart-item"><div class="pj-d-cart-thumb a"></div><div><b>轻量通勤双肩包</b><span>黑色 · 标准版</span><strong>¥ 268</strong></div><i class="pj-d-check on"></i></div>' +
        '<div class="pj-d-cart-item"><div class="pj-d-cart-thumb b"></div><div><b>桌面收纳托盘</b><span>原木色 · 小号</span><strong>¥ 89</strong></div><i class="pj-d-check on"></i></div>' +
        '<div class="pj-d-coupon"><span>优惠券</span><b>满 300 减 30 ›</b></div>' +
        '<div class="pj-d-summary"><span>商品合计</span><b>¥ 357</b><span>运费</span><b>免运费</b></div>' +
        '<div class="pj-d-checkout"><span>合计 <b>¥ 357</b></span><button>去结算</button></div>' +
        tabBar("cart") +
        "</div>";
    }
    if (type === "orders") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        statusBar() +
        '<div class="pj-d-pagehead"><b>我的订单</b><span class="pj-d-ico-btn"></span></div>' +
        '<div class="pj-d-chips wide"><b>全部</b><span>待付款</span><span>待收货</span><span>已完成</span></div>' +
        '<div class="pj-d-order"><div class="pj-d-order-top"><span>2026-11-12</span><b>已完成</b></div><div class="pj-d-order-row"><div class="pj-d-cart-thumb a"></div><div><b>轻量通勤双肩包</b><span>黑色 · 标准版</span></div><strong>¥ 268</strong></div><div class="pj-d-order-foot"><span>共 1 件</span><button>再次购买</button></div></div>' +
        '<div class="pj-d-order"><div class="pj-d-order-top"><span>2026-11-08</span><b class="wait">待收货</b></div><div class="pj-d-order-row"><div class="pj-d-cart-thumb b"></div><div><b>桌面收纳托盘</b><span>原木色 · 小号</span></div><strong>¥ 89</strong></div><div class="pj-d-order-foot"><span>共 1 件</span><button>查看物流</button></div></div>' +
        '<div class="pj-d-order"><div class="pj-d-order-top"><span>2026-10-29</span><b>已完成</b></div><div class="pj-d-order-row"><div class="pj-d-cart-thumb c"></div><div><b>便携咖啡杯</b><span>雾蓝色 · 350ml</span></div><strong>¥ 129</strong></div><div class="pj-d-order-foot"><span>共 1 件</span><button>再次购买</button></div></div>' +
        "</div>";
    }
    if (type === "profile") {
      return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
        '<div class="pj-d-profile-head">' + statusBar().replace("pj-d-status", "pj-d-status invert") +
          '<div class="pj-d-profile-row"><span class="pj-d-profile-avatar">林</span><div><b>林晓</b><span>产品设计师 · 蓝兔设计团队</span></div><i class="pj-d-profile-set"></i></div>' +
          '<div class="pj-d-stats"><div><b>28</b><span>项目</span></div><div><b>126</b><span>收藏</span></div><div><b>9</b><span>成员</span></div></div>' +
        "</div>" +
        '<div class="pj-d-menu-list">' +
          ["我的项目", "团队空间", "消息通知", "账号与安全", "帮助与反馈"].map(function (name) {
            return '<div class="pj-d-menu-row"><i></i><span>' + name + "</span><em>›</em></div>";
          }).join("") +
        "</div>" +
        tabBar("profile") +
        "</div>";
    }
    return '<div class="pj-screen pj-d pj-d-mobile" style="width:375px;height:812px;--d-accent:' + accent + '">' +
      statusBar() +
      '<div class="pj-d-mhead"><div><span class="pj-d-mhello">早上好</span><strong>林晓</strong></div><span class="pj-d-avatar-sm">林</span></div>' +
      '<div class="pj-d-search"><i></i><span>搜索灵感、模板、素材</span></div>' +
      '<div class="pj-d-hero"><div class="pj-d-hero-copy"><small>本周精选</small><b>把灵感<br>变成产品</b><span>探索 120+ 新模板</span></div><span class="pj-d-orb a"></span><span class="pj-d-orb b"></span><span class="pj-d-hero-chip">NEW</span></div>' +
      '<div class="pj-d-quick">' +
        ["设计项目", "思维蓝兔", "超级文档", "素材库"].map(function (name, i) {
          return '<div><span class="pj-d-q' + i + '"></span><b>' + name + "</b></div>";
        }).join("") +
      "</div>" +
      '<div class="pj-d-section"><b>为你推荐</b><span>查看全部 ›</span></div>' +
      '<div class="pj-d-cards"><div class="pj-d-pcard"><div class="pj-d-pimg a"></div><b>品牌视觉从 0 到 1</b><span>12 个章节 · 设计团队</span></div><div class="pj-d-pcard"><div class="pj-d-pimg b"></div><b>移动端界面清单</b><span>8 个章节 · 产品设计</span></div></div>' +
      tabBar("home") +
      "</div>";
  }

  function webTop(p) {
    return '<div class="pj-d-webtop"><div class="pj-d-weblogo"><span></span>蓝兔</div><div class="pj-d-weblinks"><b>产品</b><span>解决方案</span><span>客户案例</span><span>关于我们</span></div><div class="pj-d-webcta">免费试用</div></div>';
  }

  function desktopScreen(type, p) {
    var accent = p.accent;
    var frame = 'style="width:1440px;height:900px;--d-accent:' + accent + '"';
    if (type === "webProduct") {
      return '<div class="pj-screen pj-d pj-d-desktop" ' + frame + '>' + webTop(p) +
        '<div class="pj-d-subhero"><div><small>产品能力</small><h2>从想法到交付，<br>一个工作台完成</h2><p>需求、设计、评审、交付全部连通，减少来回切换。</p><div class="pj-d-webcta big">预约演示</div></div><div class="pj-d-subart"><i></i><i></i><i></i><i></i></div></div>' +
        '<div class="pj-d-featrow"><div><b>01</b><h3>实时协作</h3><p>多人同时编辑画布，评论与版本自动归档。</p></div><div><b>02</b><h3>设计系统</h3><p>组件、颜色与字体集中管理，一处修改全局生效。</p></div><div><b>03</b><h3>交付标注</h3><p>间距、字号与切图自动生成，研发直接取用。</p></div></div>' +
        "</div>";
    }
    if (type === "webCases") {
      return '<div class="pj-screen pj-d pj-d-desktop" ' + frame + '>' + webTop(p) +
        '<div class="pj-d-casehead"><small>客户案例</small><h2>和优秀团队一起<br>把产品做得更好</h2></div>' +
        '<div class="pj-d-casegrid">' +
          ["零售品牌数字化", "在线教育体验升级", "金融 App 设计系统", "出行服务改版", "智能硬件官网", "内容平台增长"].map(function (name, i) {
            return '<div class="pj-d-case"><div class="pj-d-caseart c' + (i % 6) + '"></div><b>' + name + "</b><span>品牌 · 体验 · 交付</span></div>";
          }).join("") +
        "</div></div>";
    }
    if (type === "webAbout") {
      return '<div class="pj-screen pj-d pj-d-desktop" ' + frame + '>' + webTop(p) +
        '<div class="pj-d-abouthead"><small>关于我们</small><h2>让每一个好想法<br>更快成为现实</h2><p>我们相信工具应该安静地站在创意背后，让团队把时间花在真正重要的事情上。</p></div>' +
        '<div class="pj-d-team"><div class="pj-d-teamart a"></div><div class="pj-d-teamart b"></div><div class="pj-d-teamart c"></div><div class="pj-d-teamart d"></div></div>' +
        '<div class="pj-d-values"><div><b>专注</b><p>把复杂留给自己，把简单留给用户。</p></div><div><b>共创</b><p>和客户一起定义问题，也一起验证答案。</p></div><div><b>长期</b><p>做经得起时间考验的产品与设计。</p></div></div>' +
        "</div>";
    }
    if (type === "campaignHome") {
      return '<div class="pj-screen pj-d pj-d-desktop pj-d-campaign" ' + frame + '>' + webTop(p) +
        '<div class="pj-d-camp-hero"><span class="pj-d-camp-tag">11.11 年度盛典</span><h2>好设计<br>值得被看见</h2><p>全场模板 5 折起 · 会员再减 30</p><div class="pj-d-camp-cta">立即抢购</div><div class="pj-d-camp-art"><i></i><i></i><i></i></div></div>' +
        '<div class="pj-d-camp-strip"><span>限时秒杀</span><span>爆款清单</span><span>新人礼包</span><span>会员专享</span></div>' +
        '<div class="pj-d-camp-grid">' + ["灵感模板包", "品牌手册", "组件库", "插画合集"].map(function (name, i) { return '<div><div class="pj-d-camp-card c' + i + '"></div><b>' + name + '</b><span>¥ ' + (99 + i * 30) + "</span></div>"; }).join("") + "</div>" +
        "</div>";
    }
    if (type === "poster") {
      return '<div class="pj-screen pj-d pj-d-poster" style="width:600px;height:900px;--d-accent:' + accent + '">' +
        '<div class="pj-d-poster-top">11.11</div><div class="pj-d-poster-title">好设计<br>值得被看见</div><div class="pj-d-poster-sub">全场模板 5 折起</div><div class="pj-d-poster-art"><i></i><i></i><i></i></div><div class="pj-d-poster-foot"><span>蓝兔设计</span><b>扫码进入会场 ›</b></div></div>';
    }
    return '<div class="pj-screen pj-d pj-d-desktop" ' + frame + '>' + webTop(p) +
      '<div class="pj-d-webhero"><div class="pj-d-webcopy"><small>产品设计协作平台</small><h1>让团队的想法<br>更快成为产品</h1><p>从需求到设计，从评审到交付，蓝兔把协作放在同一个工作台里。</p><div class="pj-d-webcta big">免费开始</div><span class="pj-d-websub">无需信用卡 · 3 分钟上手</span></div><div class="pj-d-webart"><div class="pj-d-browser"><div class="pj-d-browserbar"><i></i><i></i><i></i></div><div class="pj-d-browserbody"><div class="pj-d-bsidebar"></div><div class="pj-d-bmain"><div class="pj-d-bhero"></div><div class="pj-d-brow"><i></i><i></i><i></i></div></div></div></div><span class="pj-d-floatcard a"></span><span class="pj-d-floatcard b"></span></div></div>' +
      '<div class="pj-d-logos">TRUSTED BY · 蓝兔 · 山海 · 光年 · 木白 · 星野</div>' +
      '<div class="pj-d-webfeatures"><div><b>实时协作</b><p>画布、评论与版本在同一个页面里。</p></div><div><b>设计系统</b><p>组件与规范集中管理，团队保持一致。</p></div><div><b>一键交付</b><p>标注与切图自动生成，研发直接使用。</p></div></div>' +
      "</div>";
  }

  function systemScreen(type, p) {
    var accent = p.accent;
    var frame = 'style="width:800px;height:640px;--d-accent:' + accent + '"';
    if (type === "sysType") {
      return '<div class="pj-screen pj-d pj-d-system" ' + frame + '><div class="pj-d-syshead"><small>基础 / 字体</small><h2>字体</h2></div>' +
        '<div class="pj-d-typelist"><div><span>H1 / 32</span><b style="font-size:32px">把灵感变成产品</b></div><div><span>H2 / 24</span><b style="font-size:24px">设计协作工作台</b></div><div><span>H3 / 20</span><b style="font-size:20px">项目与团队空间</b></div><div><span>Body / 14</span><b style="font-size:14px;font-weight:400">用于正文、说明与表单标签，行高 22px。</b></div><div><span>Caption / 12</span><b style="font-size:12px;font-weight:400;color:#1f2126b3">辅助说明与时间戳使用 12px。</b></div></div></div>';
    }
    if (type === "sysButtons") {
      return '<div class="pj-screen pj-d pj-d-system" ' + frame + '><div class="pj-d-syshead"><small>组件 / 按钮</small><h2>按钮</h2></div>' +
        '<div class="pj-d-sysblock"><h3>主要按钮</h3><div class="pj-d-btnrow"><button class="dbtn primary">新建项目</button><button class="dbtn primary hover">悬停状态</button><button class="dbtn primary" disabled>不可用</button><button class="dbtn primary small">小尺寸</button></div></div>' +
        '<div class="pj-d-sysblock"><h3>次要按钮</h3><div class="pj-d-btnrow"><button class="dbtn ghost">取消</button><button class="dbtn ghost hover">悬停状态</button><button class="dbtn text">文字按钮</button><button class="dbtn danger">删除</button></div></div>' +
        '<div class="pj-d-sysblock"><h3>图标按钮</h3><div class="pj-d-btnrow"><span class="dicon"></span><span class="dicon on"></span><span class="dicon"></span><span class="dicon"></span></div></div></div>';
    }
    if (type === "sysForms") {
      return '<div class="pj-screen pj-d pj-d-system" ' + frame + '><div class="pj-d-syshead"><small>组件 / 表单</small><h2>表单</h2></div>' +
        '<div class="pj-d-formgrid"><div><label>项目名称</label><div class="dinput">输入项目名称</div><label>项目分类</label><div class="dselect">UI 设计 <span>⌄</span></div></div><div><label>项目公开性</label><div class="dradio"><span class="on"></span>公开项目<span></span>私密项目</div><label>项目描述</label><div class="dtextarea">补充项目背景与目标…</div><label class="dcheck"><i class="on"></i>创建后邀请团队成员</label></div></div></div>';
    }
    if (type === "sysCards") {
      return '<div class="pj-screen pj-d pj-d-system" ' + frame + '><div class="pj-d-syshead"><small>组件 / 卡片</small><h2>卡片</h2></div>' +
        '<div class="pj-d-syscards"><div class="pj-d-syscard"><div class="pj-d-syscover a"></div><b>项目卡片</b><span>254 × 171 封面</span></div><div class="pj-d-syscard"><div class="pj-d-syscover b"></div><b>文档卡片</b><span>列表与网格通用</span></div><div class="pj-d-syscard"><div class="pj-d-syscover c"></div><b>成员卡片</b><span>头像、角色与权限</span></div></div></div>';
    }
    return '<div class="pj-screen pj-d pj-d-system" ' + frame + '><div class="pj-d-syshead"><small>基础 / 颜色</small><h2>颜色</h2></div>' +
      '<div class="pj-d-swatches">' + [["#2878FF", "品牌蓝"], ["#1F2126", "主文字"], ["#2F2E3F", "标题"], ["#EEEEF1", "分割线"], ["#F2F4F7", "浅底"], ["#E8F1FF", "品牌浅底"], ["#0C7C4D", "成功"], ["#EA4F3D", "警示"]].map(function (c) {
        return '<div><span style="background:' + c[0] + '"></span><b>' + c[0] + "</b><small>" + c[1] + "</small></div>";
      }).join("") + "</div>" +
      '<div class="pj-d-syshead gap"><small>语义色</small></div><div class="pj-d-typelist compact"><div><span>Success</span><b style="color:#0c7c4d">操作成功</b></div><div><span>Warning</span><b style="color:#c8831d">即将到期</b></div><div><span>Danger</span><b style="color:#ea4f3d">删除后不可恢复</b></div></div></div>';
  }

  function screenFor(board, p) {
    var type = board && board.type;
    if (type === "import") {
      var design = state.designs[board.designId];
      if (design && window.DI) return window.DI.boardHtml(design, board.artIndex || 0);
      return '<div class="pj-screen" style="width:320px;height:480px"></div>';
    }
    if (!type) return mobileScreen("home", p);
    if (type.indexOf("web") === 0 || type === "campaignHome" || type === "poster") return desktopScreen(type, p);
    if (type.indexOf("sys") === 0) return systemScreen(type, p);
    return mobileScreen(type, p);
  }

  /* Canvas placeholders need the board size before the screen is built, so
     layout and fit() do not depend on virtualization having run yet. */
  function boardSize(board) {
    if (!board) return { w: 375, h: 812 };
    if (board.type === "import") {
      var design = state.designs[board.designId];
      var artboard = design && design.artboards ? design.artboards[board.artIndex || 0] : null;
      if (artboard) {
        return {
          w: Math.max(1, Number(artboard.width) || 320),
          h: Math.max(1, Number(artboard.height) || 480)
        };
      }
      return { w: 320, h: 480 };
    }
    if (Number(board.width) > 0 && Number(board.height) > 0) {
      return { w: Number(board.width), h: Number(board.height) };
    }
    var type = String(board.type || "");
    if (type === "poster") return { w: 600, h: 900 };
    if (type.indexOf("web") === 0 || type === "campaignHome") return { w: 1440, h: 900 };
    if (type.indexOf("sys") === 0) return { w: 800, h: 640 };
    return { w: 375, h: 812 };
  }

  /* Visual rect of an element inside the canvas in viewport coordinates.
     Chrome reports a rect that already includes the canvas CSS zoom, while
     current Edge (and newer Chromium zoom semantics) reports layout pixels
     inside the zoomed subtree. Walking offsets from #pjWorld and scaling by
     state.zoom gives the same result in both engines. */
  function visualRect(el) {
    var world = $("pjWorld");
    var zoom = state.zoom || 1;
    var node = el;
    var x = 0;
    var y = 0;
    while (node && node !== world) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }
    if (!el || !world || node !== world) return el.getBoundingClientRect();
    var canvas = $("pjCanvas").getBoundingClientRect();
    var width = el.offsetWidth * zoom;
    var height = el.offsetHeight * zoom;
    var left = canvas.left + state.panX + x * zoom;
    var top = canvas.top + state.panY + y * zoom;
    return { left: left, top: top, width: width, height: height, right: left + width, bottom: top + height, x: left, y: top };
  }

  /* ------------------------------ state ------------------------------ */

  function activeBoard() {
    var group = state.project.groups[state.gi];
    if (!group) return null;
    return group.boards[state.bi] || group.boards[0];
  }

  function totalBoards() {
    return state.project.groups.reduce(function (sum, group) { return sum + (group.virtual ? 0 : group.boards.length); }, 0);
  }

  var COMMENT_STORE_KEY = "yt_pj_comments";

  function readStoredComments(pid) {
    try {
      var all = JSON.parse(window.localStorage.getItem(COMMENT_STORE_KEY) || "{}");
      return all && all[pid] && typeof all[pid] === "object" ? all[pid] : null;
    } catch (error) {
      return null;
    }
  }

  function persistComments() {
    try {
      var all = JSON.parse(window.localStorage.getItem(COMMENT_STORE_KEY) || "{}");
      all[state.pid] = state.comments[state.pid] || {};
      window.localStorage.setItem(COMMENT_STORE_KEY, JSON.stringify(all));
    } catch (error) {
      /* comments still live in memory when storage is full */
    }
  }

  function ensureComments() {
    if (!state.comments[state.pid]) {
      var stored = readStoredComments(state.pid);
      state.comments[state.pid] = stored || {};
      if (!stored && state.pid === "demo-project") {
        state.comments[state.pid][boardId(1, 0)] = [
          { id: "c1", x: 72, y: 30, text: "这一块的留白可以再大一些。", author: "林晓", time: "11月14日 18:20" }
        ];
        persistComments();
      }
    }
  }

  /* --------------------------- board selection ----------------------- */

  function boardKeyOf(gi, bi) {
    return String(gi) + "-" + String(bi);
  }

  function boardKeysForGroup(gi) {
    var group = state.project.groups[gi];
    if (!group) return [];
    if (!group.virtual) return group.boards.map(function (board, bi) { return boardKeyOf(gi, bi); });
    var keys = [];
    state.project.groups.forEach(function (candidate, candidateIndex) {
      if (candidate.parentId !== "__ungrouped__") return;
      candidate.boards.forEach(function (board, bi) { keys.push(boardKeyOf(candidateIndex, bi)); });
    });
    return keys;
  }

  function selectedBoardKeys() {
    return Object.keys(state.selBoards || {});
  }

  function isBoardSelected(gi, bi) {
    return Boolean(state.selBoards && state.selBoards[boardKeyOf(gi, bi)]);
  }

  function selectedCount() {
    return selectedBoardKeys().length;
  }

  /* The original shows a top info toast the first time one board is picked
     in a session: 520 px wide, five seconds, with a "不再提醒" shortcut. */
  function hideShiftTip() {
    var tip = $("pjShiftTip");
    if (tip) tip.hidden = true;
    if (state.shiftTipTimer) {
      window.clearTimeout(state.shiftTipTimer);
      state.shiftTipTimer = null;
    }
  }

  function maybeShowShiftTip() {
    if (state.specMode || state.tab !== "design") return;
    var tip = $("pjShiftTip");
    if (!tip) return;
    try {
      if (localStorage.getItem("yt_show_select_tip_off")) return;
      if (sessionStorage.getItem("yt_show_select_tip")) return;
      sessionStorage.setItem("yt_show_select_tip", "1");
    } catch (error) { /* private mode still shows it once per page */ }
    tip.hidden = false;
    if (state.shiftTipTimer) window.clearTimeout(state.shiftTipTimer);
    state.shiftTipTimer = window.setTimeout(hideShiftTip, 5000);
  }

  function clearBoardSelection() {
    state.selBoards = {};
    state.selAnchor = null;
    state.folderSelected = null;
    syncTreeSelection();
  }

  function selectBoard(gi, bi, toggle, options) {
    options = options || {};
    var key = boardKeyOf(gi, bi);
    state.folderSelected = null;
    if (toggle) {
      if (state.selBoards[key]) {
        delete state.selBoards[key];
      } else {
        state.selBoards[key] = true;
      }
    } else {
      state.selBoards = {};
      state.selBoards[key] = true;
      state.selAnchor = { gi: gi, bi: bi };
    }
    var groupChanged = state.gi !== gi;
    state.gi = gi;
    state.bi = bi;
    syncTreeSelection();
    if (groupChanged || state.specMode) {
      renderCanvas();
      if (options.fit !== false) fit();
      if (state.specMode) replaceBoardDetailHash(gi, bi);
    }
    if (selectedCount() === 1) maybeShowShiftTip();
    scheduleFigmaHiRes();
  }

  function selectBoardRange(gi, bi) {
    if (!state.selAnchor || state.selAnchor.gi !== gi) {
      selectBoard(gi, bi, false);
      return;
    }
    var start = Math.min(state.selAnchor.bi, bi);
    var end = Math.max(state.selAnchor.bi, bi);
    state.folderSelected = null;
    state.selBoards = {};
    for (var i = start; i <= end; i += 1) state.selBoards[boardKeyOf(gi, i)] = true;
    state.gi = gi;
    state.bi = bi;
    syncTreeSelection();
    maybeShowShiftTip();
    scheduleFigmaHiRes();
  }

  function selectBoardKeys(keys, additive) {
    var next = additive ? Object.assign({}, state.selBoards) : {};
    state.folderSelected = null;
    keys.forEach(function (key) { next[key] = true; });
    state.selBoards = next;
    if (keys.length) {
      var parts = keys[keys.length - 1].split("-");
      state.gi = Number(parts[0]);
      state.bi = Number(parts[1]);
      state.selAnchor = { gi: state.gi, bi: state.bi };
    }
    syncTreeSelection();
  }

  function syncSelectionClasses() {
    Array.prototype.forEach.call(document.querySelectorAll(".pj-artboard"), function (artboard) {
      var key = artboard.getAttribute("data-sel-key");
      artboard.classList.toggle("is-selected", Boolean(key && state.selBoards[key]) && !state.specMode);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".pj-board-item"), function (row) {
      var key = boardKeyOf(Number(row.getAttribute("data-gi")), Number(row.getAttribute("data-bi")));
      row.classList.toggle("is-active", Boolean(state.selBoards[key]) || (state.specMode && Number(row.getAttribute("data-gi")) === state.gi && Number(row.getAttribute("data-bi")) === state.bi));
      row.setAttribute("aria-selected", state.selBoards[key] ? "true" : "false");
    });
  }

  function syncTreeSelection() {
    syncSelectionClasses();
    Array.prototype.forEach.call(document.querySelectorAll(".pj-group-row"), function (row) {
      var current = state.folderSelected === Number(row.getAttribute("data-group"));
      row.classList.toggle("is-current", current);
      if (current) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    });
    renderSelectionBar();
  }

  function renderSelectionBar() {
    var bar = $("pjSelBar");
    if (!bar) return;
    var count = selectedCount();
    var show = count > 1 && !state.specMode && state.tab === "design";
    bar.hidden = !show;
    if (show && $("pjSelCount")) $("pjSelCount").textContent = "已选 " + count + " 张设计图";
  }

  function openSelectionMove(anchor) {
    var menu = $("pjContext");
    if (!menu) return;
    menu.hidden = false;
    menu.classList.remove("is-sub");
    menu.style.left = Math.max(12, Math.min(window.innerWidth - 240, (anchor && anchor.x) || 240)) + "px";
    menu.style.top = Math.max(12, (anchor && anchor.y ? anchor.y - 300 : 120)) + "px";
    showGroupPicker("move");
  }

  function selectedBoardRefs() {
    var out = [];
    selectedBoardKeys().forEach(function (key) {
      var parts = key.split("-");
      var group = state.project && state.project.groups[Number(parts[0])];
      if (!group) return;
      var board = group.boards[Number(parts[1])];
      if (board) out.push({ key: key, gi: Number(parts[0]), bi: Number(parts[1]), board: board });
    });
    return out;
  }

  function firstSelectedBoard() {
    var refs = selectedBoardRefs();
    return refs[0] || null;
  }

  function deleteSelectedBoards() {
    var refs = selectedBoardRefs();
    if (!refs.length) return;
    var snapshot = refs.map(function (ref) {
      return { gi: ref.gi, bi: ref.bi, board: ref.board };
    });
    refs.sort(function (a, b) { return b.gi - a.gi || b.bi - a.bi; }).forEach(function (ref) {
      var group = state.project.groups[ref.gi];
      if (!group) return;
      group.boards.splice(ref.bi, 1);
    });
    state.lastDeleted = snapshot;
    syncUngroupedGroup();
    state.selBoards = {};
    state.folderSelected = null;
    state.gi = Math.min(state.gi, state.project.groups.length - 1);
    var group = state.project.groups[state.gi];
    state.bi = Math.min(state.bi, group && group.boards.length ? group.boards.length - 1 : 0);
    renderAll();
    fit();
    toast("已删除 " + snapshot.length + " 张设计图 · Ctrl Z 撤销");
  }

  function undoDelete() {
    if (!state.lastDeleted || !state.lastDeleted.length) return;
    state.lastDeleted.sort(function (a, b) { return a.gi - b.gi || a.bi - b.bi; }).forEach(function (item) {
      var group = state.project.groups[item.gi];
      if (!group) return;
      group.boards.splice(Math.min(item.bi, group.boards.length), 0, item.board);
    });
    state.lastDeleted = null;
    syncUngroupedGroup();
    renderAll();
    fit();
    toast("已恢复设计图");
  }

  function copySelectedBoards() {
    var refs = selectedBoardRefs();
    if (!refs.length) return;
    state.boardClipboard = refs.map(function (ref) {
      return JSON.parse(JSON.stringify(ref.board));
    });
    toast("已复制 " + refs.length + " 张设计图");
  }

  function pasteBoards() {
    if (!state.boardClipboard || !state.boardClipboard.length) return;
    var group = state.project.groups[state.gi];
    if (!group) return;
    var start = group.boards.length;
    state.boardClipboard.forEach(function (board) {
      var copy = JSON.parse(JSON.stringify(board));
      copy.name = board.name + " 副本";
      group.boards.push(copy);
    });
    state.selBoards = {};
    state.folderSelected = null;
    for (var i = start; i < group.boards.length; i += 1) state.selBoards[boardKeyOf(state.gi, i)] = true;
    state.bi = group.boards.length - 1;
    syncUngroupedGroup();
    renderCanvas();
    renderTree();
    fit();
    toast("已粘贴 " + state.boardClipboard.length + " 张设计图");
  }

  function commitGroupRename(input, fromEnter) {
    var gi = Number(input.getAttribute("data-group-rename"));
    var group = state.project.groups[gi];
    if (!group) return;
    var value = String(input.value || "").trim();
    var changed = Boolean(value && value !== group.name);
    if (changed) {
      group.name = value.slice(0, 40);
      if (group.custom) {
        var meta = canvasGroupById(group.groupId);
        if (meta) meta.name = group.name;
      }
    }
    state.renamingGroup = null;
    renderTree();
    renderCanvas();
    if (group.custom && changed) saveCanvasMeta();
    if (fromEnter) toast(group.custom ? "分组已重命名" : "文件夹已重命名");
  }

  function selectFolderGroup(gi, options) {
    options = options || {};
    var pickedGroup = state.project.groups[gi];
    if (!pickedGroup) return;
    state.gi = gi;
    state.bi = 0;
    state.selBoards = {};
    state.folderSelected = gi;
    boardKeysForGroup(gi).forEach(function (key) { state.selBoards[key] = true; });
    state.specSel = null;
    state.specHover = null;
    renderTree();
    renderCanvas();
    fit();
    if (!options.keepDrawer && window.innerWidth <= 900) closeTreeDrawer();
  }

  function stageTreeWidth() {
    return window.innerWidth > 900 && !$("pjTree").classList.contains("is-mini")
      ? $("pjTree").getBoundingClientRect().width : 0;
  }

  function focusBoard(key) {
    var artboard = document.querySelector('.pj-artboard[data-sel-key="' + key + '"]');
    var wrap = artboard && artboard.querySelector(".pj-screen-wrap");
    if (!wrap) return;
    var world = $("pjWorld");
    var x = 0, y = 0, node = wrap;
    while (node && node !== world) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }
    var canvasRect = $("pjCanvas").getBoundingClientRect();
    var treeWidth = stageTreeWidth();
    var targetX = treeWidth + (canvasRect.width - treeWidth) / 2;
    var targetY = canvasRect.height / 2;
    var zoom = state.zoom || 1;
    state.panX = targetX - (x + wrap.offsetWidth / 2) * zoom;
    state.panY = targetY - (y + wrap.offsetHeight / 2) * zoom;
    applyTransform();
  }

  function focusAndZoomBoard(key) {
    var artboard = document.querySelector('.pj-artboard[data-sel-key="' + key + '"]');
    var wrap = artboard && artboard.querySelector(".pj-screen-wrap");
    if (!wrap) return;
    var canvasRect = $("pjCanvas").getBoundingClientRect();
    var treeWidth = stageTreeWidth();
    var stageWidth = Math.max(320, canvasRect.width - treeWidth);
    var padX = stageWidth < 600 ? 32 : 80;
    var padY = 100;
    var targetZoom = Math.min(1,
      (stageWidth - padX * 2) / Math.max(1, wrap.offsetWidth),
      (canvasRect.height - padY * 2) / Math.max(1, wrap.offsetHeight)
    );
    targetZoom = Math.max(0.2, targetZoom);
    setZoom(targetZoom);
    focusBoard(key);
  }

  /* ------------------------------ render ----------------------------- */

  var boardThumbCache = Object.create(null);
  var boardThumbQueue = [];
  var boardThumbBusy = 0;

  function boardThumbSource(designId, artIndex) {
    var design = designId ? state.designs[designId] : null;
    var artboard = design && design.artboards ? design.artboards[artIndex] : null;
    if (!artboard) return { src: "", background: "" };
    var src = artboard.previewSrc || artboard.imageSrc || "";
    if (!src && Array.isArray(artboard.layers)) {
      var imageLayer = artboard.layers.filter(function (layer) { return layer && layer.kind === "image" && layer.src; })[0];
      if (imageLayer) src = imageLayer.src;
    }
    return { src: src, background: artboard.background || "" };
  }

  function applyBoardThumb(el, key, cacheKey) {
    if (!el || !el.isConnected) return;
    var cached = boardThumbCache[cacheKey];
    if (cached) {
      el.style.backgroundImage = 'url("' + cached + '")';
      el.style.backgroundSize = "cover";
      el.style.backgroundPosition = "center";
      el.classList.add("has-image");
    }
    el.setAttribute("data-thumb-ready", "1");
  }

  function pumpBoardThumbs() {
    while (boardThumbBusy < 4 && boardThumbQueue.length) {
      var item = boardThumbQueue.shift();
      if (!item.el.isConnected || item.el.getAttribute("data-thumb-ready")) continue;
      boardThumbBusy += 1;
      (async function () {
        try {
          if (!item.source.src) {
            if (item.source.background) item.el.style.backgroundColor = item.source.background;
            item.el.setAttribute("data-thumb-ready", "1");
            return;
          }
          var image = await loadImageSrc(item.source.src);
          var canvas = document.createElement("canvas");
          canvas.width = 56;
          canvas.height = 40;
          var ctx = canvas.getContext("2d");
          var scale = Math.max(56 / (image.naturalWidth || 1), 40 / (image.naturalHeight || 1));
          var sw = 56 / scale;
          var sh = 40 / scale;
          ctx.drawImage(image, ((image.naturalWidth || 1) - sw) / 2, ((image.naturalHeight || 1) - sh) / 2,
            sw, sh, 0, 0, 56, 40);
          var data = canvas.toDataURL("image/jpeg", 0.72);
          boardThumbCache[item.key] = data;
          applyBoardThumb(item.el, item.key, item.key);
        } catch (error) {
          if (item.source.background) item.el.style.backgroundColor = item.source.background;
          item.el.setAttribute("data-thumb-ready", "1");
        } finally {
          boardThumbBusy -= 1;
          pumpBoardThumbs();
        }
      })();
    }
  }

  function hydrateBoardThumbs() {
    Array.prototype.forEach.call(document.querySelectorAll(".pj-board-thumb[data-thumb-design]"), function (el) {
      if (el.getAttribute("data-thumb-ready")) return;
      if (!el.getBoundingClientRect().width) return;
      var designId = el.getAttribute("data-thumb-design") || "";
      var artIndex = Number(el.getAttribute("data-thumb-art") || 0);
      var key = designId + ":" + artIndex;
      if (boardThumbCache[key]) {
        applyBoardThumb(el, key, key);
        return;
      }
      boardThumbQueue.push({ el: el, key: key, source: boardThumbSource(designId, artIndex) });
    });
    pumpBoardThumbs();
  }

  function renderTree() {
    var data = state.project;
    state.searchIndexDirty = true;
    var scroll = $("pjTreeScroll");
    var children = Object.create(null);
    data.groups.forEach(function (group, gi) {
      /* A folder flagged flat has no row of its own: its boards are listed in its parent. */
      if (!group.parentId || group.flat) return;
      (children[group.parentId] || (children[group.parentId] = [])).push(gi);
    });
    function sortIndices(indices) {
      var list = indices.slice();
      if (state.treeSort === "name") list.sort(function (a, b) { return String(data.groups[a].name || "").localeCompare(String(data.groups[b].name || ""), "zh-CN", { numeric: true }); });
      return list;
    }
    /* The boards a folder lists, each with the group it really belongs to. The "未分组"
       folder repeats the boards of the groups that are shown directly inside it. */
    function listedBoards(group, gi) {
      var list = [];
      if (!group.virtual) {
        group.boards.forEach(function (board, bi) { list.push({ gi: gi, bi: bi, board: board }); });
      } else {
        data.groups.forEach(function (child, childGi) {
          if (!child.flat || child.parentId !== group.groupId) return;
          child.boards.forEach(function (board, bi) { list.push({ gi: childGi, bi: bi, board: board }); });
        });
      }
      return list;
    }
    var rendered = Object.create(null);
    function renderGroup(gi, parentGi, depth) {
      if (rendered[gi]) return "";
      rendered[gi] = true;
      var group = data.groups[gi];
      var open = Boolean(state.openGroups[gi]);
      var current = state.folderSelected === gi;
      var renaming = state.renamingGroup === gi;
      var rows = listedBoards(group, gi).map(function (entry) {
        var board = entry.board;
        var bi = entry.bi;
        var owner = data.groups[entry.gi];
        var active = Boolean(state.selBoards[boardKeyOf(entry.gi, bi)]) ||
          (state.specMode && entry.gi === state.gi && bi === state.bi);
        return '<button type="button" class="pj-board-item' + (active ? " is-active" : "") + '" data-gi="' + entry.gi + '" data-bi="' + bi + '" data-tree-drag-board="' + esc(stableBoardKey(board)) + '" draggable="' + (owner.custom && state.treeSort === "custom" ? "true" : "false") + '" aria-selected="' + (active ? "true" : "false") + '" title="' + esc(board.name) + '">' +
          '<span class="pj-board-thumb" data-thumb-design="' + esc(board.designId || "") + '" data-thumb-art="' + Number(board.artIndex || 0) + '"></span>' +
          '<span class="pj-board-name">' + esc(board.name) + "</span>" +
          '<span class="pj-board-more" data-board-more="' + entry.gi + "-" + bi + '"><svg width="14" height="14"><use href="#pj-more"/></svg></span>' +
          "</button>";
      }).join("");
      var nested = sortIndices(children[group.groupId] || []).map(function (childGi) {
        return renderGroup(childGi, gi, depth + 1);
      }).join("");
      var addDisabled = !group.custom && !group.virtual;
      return '<div class="pj-group' + (open ? " is-open" : "") + '" data-group-id="' + esc(group.groupId || "") + '" data-parent-gi="' + (parentGi == null ? "" : parentGi) + '" style="--pj-group-depth:' + depth + '">' +
        '<button type="button" class="pj-group-row' + (current ? " is-current" : "") + '" data-group="' + gi + '" data-group-name="' + esc(group.name) + '" data-tree-drag-group="' + (group.custom ? esc(group.groupId) : "") + '" draggable="' + (group.custom && state.treeSort === "custom" ? "true" : "false") + '" aria-expanded="' + (open ? "true" : "false") + '"' + (current ? ' aria-current="true"' : "") + '>' +
          '<span class="pj-group-caret" data-group-caret="' + gi + '" role="button" aria-label="' + (open ? "收起" : "展开") + esc(group.name) + '"><svg width="14" height="14"><use href="#pj-chevron-right"/></svg></span>' +
          '<svg class="pj-group-folder" width="18" height="18" aria-hidden="true"><use href="#pj-folder"/></svg>' +
          (renaming
            ? '<input class="pj-group-rename" type="text" value="' + esc(group.name) + '" data-group-rename="' + gi + '" aria-label="文件夹名称" maxlength="40">'
            : '<span class="pj-group-name">' + esc(group.name) + "</span>") +
          '<span class="pj-group-count">' + group.boards.length + "</span>" +
          '<span class="pj-group-more" data-group-more="' + gi + '" role="button" aria-label="' + (group.custom ? "分组操作" : "设计稿操作") + '"><svg width="14" height="14"><use href="#pj-more"/></svg></span>' +
          '<span class="pj-group-add' + (addDisabled ? " is-disabled" : "") + '" data-group-add="' + gi + '" role="button" aria-label="' + (group.custom ? "新建子分组" : group.virtual ? "上传设计稿" : "自动分组不可编辑") + '"' + (addDisabled ? ' aria-disabled="true"' : "") + '><svg width="14" height="14"><use href="#i-add"/></svg></span>' +
        "</button>" +
        '<div class="pj-group-items">' + rows + nested + "</div>" +
        "</div>";
    }
    var roots = [];
    data.groups.forEach(function (group, gi) {
      if ((group.custom && !group.parentId) || group.virtual || group.autoRoot) roots.push(gi);
    });
    var html = sortIndices(roots).map(function (gi) { return renderGroup(gi, null, 0); }).join("");
    data.groups.forEach(function (group, gi) {
      if (!rendered[gi] && !group.flat) html += renderGroup(gi, null, 0);
    });
    scroll.innerHTML = html;
    updateTreeSortButtons();

    window.setTimeout(hydrateBoardThumbs, 30);
    $("pjTreeCount").textContent = totalBoards();
    $("pjTreeMiniCount").textContent = totalBoards();
    $("pjTree").style.setProperty("--pj-accent", data.accent);
    $("projectPage").style.setProperty("--pj-accent", data.accent);
    if (state.treeQuery) filterSpecBoards(state.treeQuery);
    renderSelectionBar();
    collabSnapshot();
  }

  function renderProjectMenu() {
    var list = projectList();
    var current = state.pid;
    var all = list.filter(function (p) { return p.id !== current; });
    $("pjMenuProjects").innerHTML = list.map(function (p) {
      return '<button type="button" class="pj-menu-project' + (p.id === current ? " is-current" : "") + '" data-project="' + esc(p.id) + '" role="menuitem"><span>' + esc(p.name) + "</span>" +
        (p.id === current ? '<svg width="16" height="16"><use href="#pj-check"/></svg>' : "") + "</button>";
    }).join("");
    $("pjMenuRecent").innerHTML = (all.length ? all.slice(0, 3) : list.slice(0, 3)).map(function (p) {
      return '<button type="button" class="pj-menu-project" data-project="' + esc(p.id) + '" role="menuitem"><span>' + esc(p.name) + "</span></button>";
    }).join("");
  }

  function pinsHtml(boardKey) {
    if (state.commentsVisible === false) return "";
    var list = (state.comments[state.pid] && state.comments[state.pid][boardKey]) || [];
    var roots = list.filter(function (comment) { return !comment.parentId; });
    return roots.map(function (comment, index) {
      var replies = list.filter(function (item) { return item.parentId === comment.id; }).length;
      var title = "评论 " + (index + 1) + (replies ? " · " + replies + " 条回复" : "") +
        (comment.status === "approved" ? "（已通过）" : comment.resolved ? "（已解决）" : "");
      var pinStatus = comment.status === "approved" ? " is-approved" : comment.resolved ? " is-resolved" : "";
      return '<button type="button" class="pj-comment-pin' + pinStatus + '" data-comment="' +
        esc(comment.id) + '" style="left:' + comment.x + "%;top:" + comment.y + '%" title="' + esc(title) + '" aria-label="' + esc(title) + '"><span>' +
        (index + 1) + "</span></button>";
    }).join("");
  }

  function linkTitleFromUrl(value) {
    try {
      var host = new URL(value).hostname.toLowerCase();
      return host === "lanhuapp.com" ? "蓝湖" : host;
    } catch (error) { return "链接"; }
  }

  function canvasElementHtml(element) {
    var common = ' data-element-id="' + esc(element.id) + '" data-element-type="' + esc(element.type) + '"';
    if (element.type === "connector") return "";
    if (element.type === "link") {
      return '<div class="pj-canvas-element pj-element-link pj-element-link-card"' + common +
        ' style="left:' + element.x + "px;top:" + element.y + "px;width:" + element.width + "px;height:" + element.height + 'px">' +
        '<h3>' + esc(element.text || linkTitleFromUrl(element.url)) + '</h3>' +
        '<a class="pj-element-link" href="' + esc(element.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 15l6-6M7.5 17.5l-1 1a4 4 0 01-5.7-5.7l4-4a4 4 0 015.7 0M16.5 6.5l1-1a4 4 0 015.7 5.7l-4 4a4 4 0 01-5.7 0" stroke-linecap="round"/></svg>' +
        '<span class="pj-element-url">' + esc(element.url) + '</span></a>' +
        '<span class="pj-element-actions"><button type="button" data-element-edit="' + esc(element.id) + '" aria-label="编辑">编辑</button><button type="button" data-element-delete="' + esc(element.id) + '" aria-label="删除">×</button></span></div>';
    }
    return '<div class="pj-canvas-element pj-element-text-card"' + common +
      ' style="left:' + element.x + "px;top:" + element.y + "px;width:" + element.width + "px;height:" + element.height + 'px">' +
      '<span class="pj-element-text">' + esc(element.text) + '</span>' +
      '<span class="pj-element-actions"><button type="button" data-element-edit="' + esc(element.id) + '" aria-label="编辑">编辑</button><button type="button" data-element-delete="' + esc(element.id) + '" aria-label="删除">×</button></span></div>';
  }

  function renderSliceGuides() {
    Array.prototype.forEach.call(document.querySelectorAll(".pj-slice-guide"), function (node) { node.remove(); });
    if (!state.specMode || state.specSettings.hideSliceGuides) return;
    var screen = document.querySelector("#pjWorld .pj-screen");
    if (!screen) return;
    var width = screen.offsetWidth, height = screen.offsetHeight;
    if (!width || !height) return;
    sliceTargets(screen).forEach(function (slice) {
      var guide = document.createElement("div");
      guide.className = "pj-slice-guide";
      guide.style.left = (slice.x / width * 100) + "%";
      guide.style.top = (slice.y / height * 100) + "%";
      guide.style.width = (slice.w / width * 100) + "%";
      guide.style.height = (slice.h / height * 100) + "%";
      screen.appendChild(guide);
    });
  }

  function prototypeRef(boardKey) {
    var groups = state.project && state.project.groups || [];
    for (var gi = 0; gi < groups.length; gi++) {
      if (groups[gi].virtual) continue;
      for (var bi = 0; bi < groups[gi].boards.length; bi++) {
        if (stableBoardKey(groups[gi].boards[bi]) === boardKey) return { gi: gi, bi: bi, key: boardKeyOf(gi, bi), board: groups[gi].boards[bi] };
      }
    }
    return null;
  }

  /* ==================================================================== *
   *  Standalone prototype editor — mirrors Lanhu protoDetach/edit.        *
   *  One board at a time; drag on the board to draw a click hotspot,      *
   *  then drag from its connector dot onto a page in the left list        *
   *  (or "返回来源页面") to link it. Demo runs the same hotspot data.       *
   * ==================================================================== */

  var PROTO_RETURN = "return";

  function clampUnit(value) { return Math.max(0, Math.min(1, value)); }

  /* Flatten every real board (virtual groups repeat boards) into page-list rows */
  function protoPages() {
    var pages = [];
    var seen = Object.create(null);
    (state.project && state.project.groups || []).forEach(function (group, gi) {
      if (!group || group.virtual) return;
      var rows = [];
      group.boards.forEach(function (board, bi) {
        var key = stableBoardKey(board);
        if (seen[key]) return;
        seen[key] = true;
        rows.push({ key: key, board: board, gi: gi, bi: bi });
      });
      if (rows.length) pages.push({ gi: gi, name: group.name || "未分组", rows: rows });
    });
    return pages;
  }

  function protoPageOrder() {
    var order = [];
    protoPages().forEach(function (section) { section.rows.forEach(function (row) { order.push(row.key); }); });
    return order;
  }

  function protoBoardByKey(key) {
    var ref = prototypeRef(key);
    return ref ? ref.board : null;
  }

  function protoBoardName(key) {
    if (key === PROTO_RETURN) return "返回来源页面";
    var board = protoBoardByKey(key);
    return board ? board.name : "";
  }

  function protoHotspotsFor(boardKey) {
    return state.prototypeMeta.hotspots.filter(function (item) { return item.boardKey === boardKey; });
  }

  function protoHotspotById(id) {
    return state.prototypeMeta.hotspots.filter(function (item) { return item.id === id; })[0] || null;
  }

  function protoScrollFor(boardKey) {
    return state.prototypeMeta.scroll[boardKey] || { top: 0, bottom: 0 };
  }

  function protoNewId() {
    return "hot_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  /* ---------- undo / redo: snapshots of hotspots, home page and fixed areas ---------- */
  function protoSnapshot() {
    var meta = state.prototypeMeta;
    return JSON.stringify({ hotspots: meta.hotspots, startBoardKey: meta.startBoardKey, scroll: meta.scroll });
  }

  function protoCommit(label) {
    var editor = state.proto;
    if (!editor) return;
    editor.undo.push(editor.snapshot);
    if (editor.undo.length > 50) editor.undo.shift();
    editor.redo = [];
    editor.snapshot = protoSnapshot();
    saveCanvasMeta();
    if (label) toast(label);
  }

  function protoRestore(snapshot) {
    var parsed = JSON.parse(snapshot);
    state.prototypeMeta.hotspots = parsed.hotspots;
    state.prototypeMeta.startBoardKey = parsed.startBoardKey;
    state.prototypeMeta.scroll = parsed.scroll && typeof parsed.scroll === "object" ? parsed.scroll : {};
    saveCanvasMeta();
    var editor = state.proto;
    if (editor && !protoHotspotById(editor.selectedId)) editor.selectedId = "";
    protoRenderAll();
    protoRenderFixed();
  }

  function protoUndo() {
    var editor = state.proto;
    if (!editor || !editor.undo.length) return;
    editor.redo.push(editor.snapshot);
    editor.snapshot = editor.undo.pop();
    protoRestore(editor.snapshot);
  }

  function protoRedo() {
    var editor = state.proto;
    if (!editor || !editor.redo.length) return;
    editor.undo.push(editor.snapshot);
    editor.snapshot = editor.redo.pop();
    protoRestore(editor.snapshot);
  }

  /* ---------- enter / leave ---------- */
  function showPrototypeEditor(options) {
    options = options || {};
    var target = null;
    if (options.designId) target = boardForDesign(options.designId, options.artboardIndex);
    if (!target && options.gi != null && options.bi != null) {
      var group = state.project.groups[Number(options.gi)];
      if (group && group.boards[Number(options.bi)]) target = { gi: Number(options.gi), bi: Number(options.bi) };
    }
    var boardKey = target ? stableBoardKey(state.project.groups[target.gi].boards[target.bi]) : "";
    if (!boardKey) {
      var start = state.prototypeMeta.startBoardKey && protoBoardByKey(state.prototypeMeta.startBoardKey);
      boardKey = start ? state.prototypeMeta.startBoardKey : (protoPageOrder()[0] || "");
    }
    if (!boardKey) { toast("暂无设计图可编辑"); return; }
    if (state.specMode) setSpecMode(false, { silent: true });
    state.proto = {
      boardKey: boardKey,
      selectedId: "",
      zoom: 1, panX: 0, panY: 0,
      query: "",
      openGroups: {},
      undo: [], redo: [], snapshot: protoSnapshot(),
      drawing: null, linking: null, fixedDrag: null, panning: null,
      tipTimer: 0
    };
    protoPages().forEach(function (section) { state.proto.openGroups[section.gi] = true; });
    $("pjProtoEditor").hidden = false;
    document.title = "交互原型 - " + (projectMeta(state.pid).name || "") + " - 蓝兔";
    protoRenderList();
    protoShowBoard(boardKey);
    protoShowTip("按住鼠标左键拖拽，即可绘制一个点击热区", 4200);
  }

  function hidePrototypeEditor() {
    if (!state.proto) return;
    state.proto = null;
    $("pjProtoEditor").hidden = true;
    $("pjProtoPanel").hidden = true;
    $("pjProtoLinking") && $("pjProtoLinking").remove();
    document.title = projectMeta(state.pid).name + " - 蓝兔";
  }

  function protoShowTip(text, ms) {
    var tip = $("pjProtoTip");
    if (!tip) return;
    var editor = state.proto;
    if (!editor) return;
    window.clearTimeout(editor.tipTimer);
    tip.textContent = text;
    tip.hidden = false;
    if (ms) editor.tipTimer = window.setTimeout(function () { tip.hidden = true; }, ms);
  }

  /* ---------- left page list ---------- */
  /* Page thumbnails reuse the board-tree thumbnail pipeline (hydrateBoardThumbs) */
  function protoThumbHtml(board) {
    if (!board) return "";
    if (board.type === "import" && board.designId) {
      return '<span class="pj-board-thumb pj-proto-thumb" data-thumb-design="' + esc(board.designId) + '" data-thumb-art="' + Number(board.artIndex || 0) + '"></span>';
    }
    return '<span class="pj-proto-thumb pj-proto-thumb-solid"></span>';
  }

  function protoRenderList() {
    var editor = state.proto;
    if (!editor) return;
    var list = $("pjProtoList");
    var query = editor.query.trim().toLowerCase();
    var html = [];
    var startKey = state.prototypeMeta.startBoardKey;
    var linked = Object.create(null);
    state.prototypeMeta.hotspots.forEach(function (item) {
      if (item.boardKey !== editor.boardKey) return;
      linked[item.targetBoardKey] = true;
    });
    protoPages().forEach(function (section) {
      var rows = section.rows;
      if (query) rows = rows.filter(function (row) { return (row.board.name || "").toLowerCase().indexOf(query) >= 0 || row.key === editor.boardKey; });
      if (!rows.length) return;
      var open = query ? true : editor.openGroups[section.gi] !== false;
      html.push('<div class="pj-proto-group-title' + (open ? " is-open" : "") + '" data-proto-group="' + section.gi + '" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
        '<svg width="14" height="14"><use href="#pj-chevron-right"/></svg><svg width="14" height="14"><use href="#pj-folder"/></svg>' +
        '<span class="pj-proto-group-count">' + esc(section.name) + '</span><span class="pj-proto-group-count">' + rows.length + '</span></div>');
      if (!open) return;
      rows.forEach(function (row) {
        var selected = row.key === editor.boardKey;
        var isHome = row.key === startKey;
        var isLinked = linked[row.key];
        html.push('<div class="pj-proto-item' + (selected ? " is-selected" : "") + (isLinked ? " is-linked" : "") + '" data-proto-page="' + esc(row.key) + '" role="button" tabindex="0" aria-current="' + (selected ? "page" : "false") + '">' +
          '<span class="pj-proto-item-thumb">' + protoThumbHtml(row.board) + '</span>' +
          '<span class="pj-proto-item-name" title="' + esc(row.board.name) + '">' + esc(row.board.name) + '</span>' +
          (isLinked ? '<span class="pj-proto-item-link">已连接</span>' : "") +
          '<span class="pj-proto-item-home" data-proto-home="' + esc(row.key) + '" title="设为首页" role="button" tabindex="0">' + (isHome ? '<svg width="18" height="18"><use href="#pj-home"/></svg>' : "") + '</span>' +
          '</div>');
      });
    });
    list.className = "pj-proto-list" + (query ? " is-filtered" : "");
    list.innerHTML = html.join("") || '<div class="pj-proto-empty">' + (query ? "没有匹配的页面" : "暂无设计图可编辑") + "</div>";
    $("pjProtoReturn").classList.toggle("is-on", Boolean(linked[PROTO_RETURN]));
    hydrateBoardThumbs();
  }

  /* ---------- center board ---------- */
  function protoShowBoard(boardKey) {
    var editor = state.proto;
    var board = protoBoardByKey(boardKey);
    if (!editor || !board) return;
    editor.boardKey = boardKey;
    editor.selectedId = "";
    editor.drawing = null;
    editor.linking = null;
    editor.fixedDrag = null;
    protoRenderList();
    protoRenderBoard();
    protoRenderPanel();
    protoFit();
  }

  function protoRenderBoard() {
    var editor = state.proto;
    if (!editor) return;
    var board = protoBoardByKey(editor.boardKey);
    var wrap = $("pjProtoBoardWrap");
    var host = $("pjProtoBoard");
    if (!board) { host.innerHTML = ""; return; }
    $("pjProtoName").textContent = board.name || "";
    var screen = screenFor(board, state.project);
    host.innerHTML = screen;
    var node = host.querySelector(".pj-screen");
    if (node) {
      node.removeAttribute("data-spec-name");
      if (node.getAttribute("data-design") && window.DI) window.DI.attachBoard(node);
    }
    var size = boardSize(board);
    host.style.width = size.w + "px";
    host.style.height = size.h + "px";
    wrap.style.width = size.w + "px";
    wrap.style.height = size.h + "px";
    protoRenderHotspots();
    protoRenderFixed();
  }

  function protoHotspotNode(item, selected) {
    var node = document.createElement("div");
    node.className = "pj-proto-hotspot" + (item.targetBoardKey ? " is-linked" : "") + (selected ? " is-selected" : "");
    node.setAttribute("data-proto-hotspot", item.id);
    node.style.left = item.x * 100 + "%";
    node.style.top = item.y * 100 + "%";
    node.style.width = item.width * 100 + "%";
    node.style.height = item.height * 100 + "%";
    if (item.targetBoardKey === PROTO_RETURN) node.innerHTML = '<span class="pj-proto-return-flag">返回</span>';
    if (selected) {
      ["tl", "tr", "bl", "br"].forEach(function (corner) {
        var handle = document.createElement("span");
        handle.className = "pj-proto-handle";
        handle.setAttribute("data-proto-resize", corner);
        node.appendChild(handle);
      });
      var dot = document.createElement("span");
      dot.className = "pj-proto-linkdot";
      dot.setAttribute("data-proto-linkdot", item.id);
      dot.title = "拖到左侧页面建立连接";
      node.appendChild(dot);
    }
    return node;
  }

  function protoRenderHotspots() {
    var editor = state.proto;
    var host = $("pjProtoBoard");
    if (!editor || !host) return;
    Array.prototype.forEach.call(host.querySelectorAll(".pj-proto-hotspot"), function (node) { node.remove(); });
    protoHotspotsFor(editor.boardKey).forEach(function (item) {
      host.appendChild(protoHotspotNode(item, item.id === editor.selectedId));
    });
  }

  function protoRenderPanel() {
    var editor = state.proto;
    if (!editor) return;
    var panel = $("pjProtoPanel");
    var item = protoHotspotById(editor.selectedId);
    if (!item) { panel.hidden = true; return; }
    var targetName = item.targetBoardKey ? protoBoardName(item.targetBoardKey) : "尚未连接";
    var hint = item.targetBoardKey === PROTO_RETURN
      ? "点击后返回来源页面"
      : item.targetBoardKey ? "点击后跳转到「" + targetName + "」" : "拖动热区下方的圆点，到左侧列表的页面上";
    $("pjProtoPanelBody").innerHTML =
      '<p>目标页：<b>' + esc(targetName) + '</b></p>' +
      '<p>' + esc(hint) + '</p>' +
      '<div class="pj-proto-panel-actions">' +
        (item.targetBoardKey ? '<button type="button" data-proto-action="unlink">断开连接</button>' : '<button type="button" data-proto-action="relink" disabled style="opacity:.5;cursor:default">拖动圆点连接</button>') +
        '<button type="button" class="is-danger" data-proto-action="delete-hotspot">删除热区</button>' +
      '</div>';
    panel.hidden = false;
  }

  function protoRenderFixed() {
    var editor = state.proto;
    if (!editor) return;
    var board = protoBoardByKey(editor.boardKey);
    if (!board) return;
    var size = boardSize(board);
    var fixed = protoScrollFor(editor.boardKey);
    var top = $("pjProtoFixedTop"), bottom = $("pjProtoFixedBottom");
    top.style.height = fixed.top + "px";
    bottom.style.height = fixed.bottom + "px";
    top.hidden = bottom.hidden = !(fixed.top || fixed.bottom) && !editor.fixedHover;
    $("pjProtoFixedTopInput").value = fixed.top;
    $("pjProtoFixedBottomInput").value = fixed.bottom;
    $("pjProtoFixedTopInput").max = $("pjProtoFixedBottomInput").max = String(Math.floor(size.h / 2));
  }

  function protoSetFixed(side, value) {
    var editor = state.proto;
    var board = editor && protoBoardByKey(editor.boardKey);
    if (!board) return;
    var size = boardSize(board);
    var fixed = protoScrollFor(editor.boardKey);
    var n = Math.max(0, Math.min(Math.floor(size.h / 2), Math.round(Number(value) || 0)));
    var next = side === "top" ? { top: n, bottom: fixed.bottom } : { top: fixed.top, bottom: n };
    state.prototypeMeta.scroll[editor.boardKey] = next;
    protoCommit();
    protoRenderFixed();
  }

  /* ---------- zoom / pan ---------- */
  function protoApplyTransform() {
    var editor = state.proto;
    if (!editor) return;
    var world = $("pjProtoWorld");
    world.style.transform = "translate3d(" + editor.panX + "px," + editor.panY + "px,0)";
    $("pjProtoStage").style.zoom = editor.zoom;
    $("pjProtoZoomNum").textContent = Math.round(editor.zoom * 100) + "%";
  }

  function protoFit() {
    var editor = state.proto;
    if (!editor) return;
    var canvas = $("pjProtoCanvas");
    var board = protoBoardByKey(editor.boardKey);
    var size = boardSize(board);
    var stageW = size.w + 120, stageH = size.h + 104;
    var padX = 120, padTop = 60, padBottom = 80;
    var zoom = Math.min(1, (canvas.clientWidth - padX) / Math.max(1, stageW), (canvas.clientHeight - padTop - padBottom) / Math.max(1, stageH));
    zoom = Math.max(0.05, zoom);
    editor.zoom = zoom;
    editor.panX = Math.max(24, (canvas.clientWidth - stageW * zoom) / 2);
    editor.panY = Math.max(12, padTop + (canvas.clientHeight - padTop - padBottom - stageH * zoom) / 2);
    protoApplyTransform();
  }

  function protoZoomAt(next, cx, cy) {
    var editor = state.proto;
    if (!editor) return;
    var canvas = $("pjProtoCanvas");
    next = Math.max(0.05, Math.min(4, next));
    if (cx == null) { cx = canvas.clientWidth / 2; cy = canvas.clientHeight / 2; }
    var k = next / editor.zoom;
    editor.panX = cx - (cx - editor.panX) * k;
    editor.panY = cy - (cy - editor.panY) * k;
    editor.zoom = next;
    protoApplyTransform();
  }

  /* client → board unit coordinates */
  /* Visual rect of a node inside the editor's world, in viewport px. The
     world is moved with translate3d (not offsetLeft), so add the pan. */
  function protoRectOf(el) {
    var world = $("pjProtoWorld");
    var editor = state.proto;
    var zoom = editor ? editor.zoom : 1;
    var node = el, x = 0, y = 0;
    while (node && node !== world) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent; }
    if (!world || node !== world) return el.getBoundingClientRect();
    var canvas = world.parentElement.getBoundingClientRect();
    var left = canvas.left + (editor ? editor.panX : 0) + x * zoom;
    var top = canvas.top + (editor ? editor.panY : 0) + y * zoom;
    var width = el.offsetWidth * zoom, height = el.offsetHeight * zoom;
    return { left: left, top: top, width: width, height: height, right: left + width, bottom: top + height };
  }

  function protoBoardRect() {
    return protoRectOf($("pjProtoBoard"));
  }

  function protoUnit(clientX, clientY) {
    var rect = protoBoardRect();
    return { x: (clientX - rect.left) / Math.max(1, rect.width), y: (clientY - rect.top) / Math.max(1, rect.height) };
  }

  /* ---------- selection / mutations ---------- */
  function protoSelect(id) {
    var editor = state.proto;
    if (!editor) return;
    editor.selectedId = id || "";
    protoRenderHotspots();
    protoRenderPanel();
  }

  function protoDeleteHotspot(id) {
    var editor = state.proto;
    if (!editor) return;
    state.prototypeMeta.hotspots = state.prototypeMeta.hotspots.filter(function (item) { return item.id !== id; });
    editor.selectedId = "";
    protoCommit("热区已删除");
    protoRenderHotspots();
    protoRenderPanel();
    protoRenderList();
  }

  function protoLink(id, targetKey) {
    var editor = state.proto;
    var item = protoHotspotById(id);
    if (!editor || !item) return;
    if (targetKey && targetKey !== PROTO_RETURN && targetKey === item.boardKey) { toast("不能连接到当前页面"); return; }
    item.targetBoardKey = targetKey || "";
    item.type = targetKey === PROTO_RETURN ? "return" : "link";
    protoCommit(targetKey ? "已连接到" + protoBoardName(targetKey) : "已断开连接");
    protoRenderHotspots();
    protoRenderPanel();
    protoRenderList();
  }

  function protoSetHome(key) {
    var editor = state.proto;
    if (!editor) return;
    state.prototypeMeta.startBoardKey = key;
    protoCommit("已设为首页");
    protoRenderList();
    protoRenderHotspots();
  }

  function protoHitHotspot(clientX, clientY) {
    var editor = state.proto;
    if (!editor) return null;
    var rect = protoBoardRect();
    var list = protoHotspotsFor(editor.boardKey);
    for (var i = list.length - 1; i >= 0; i -= 1) {
      var item = list[i];
      var left = rect.left + item.x * rect.width, top = rect.top + item.y * rect.height;
      var right = left + item.width * rect.width, bottom = top + item.height * rect.height;
      if (clientX < left - 6 || clientX > right + 6 || clientY < top - 6 || clientY > bottom + 6) continue;
      var corner = "";
      if (Math.abs(clientX - left) < 12 && Math.abs(clientY - top) < 12) corner = "tl";
      else if (Math.abs(clientX - right) < 12 && Math.abs(clientY - top) < 12) corner = "tr";
      else if (Math.abs(clientX - left) < 12 && Math.abs(clientY - bottom) < 12) corner = "bl";
      else if (Math.abs(clientX - right) < 12 && Math.abs(clientY - bottom) < 12) corner = "br";
      return { item: item, corner: corner };
    }
    return null;
  }

  function protoRenderAll() {
    var editor = state.proto;
    if (!editor) return;
    if (!protoBoardByKey(editor.boardKey)) editor.boardKey = protoPageOrder()[0] || "";
    protoRenderList();
    protoRenderBoard();
    protoRenderPanel();
  }

  /* the dashed line that follows the pointer while linking */
  function protoLinkingLayer() {
    var svg = $("pjProtoLinking");
    if (!svg) {
      svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "pjProtoLinking";
      svg.setAttribute("class", "pj-proto-linking");
      svg.innerHTML = '<path d=""/>';
      document.body.appendChild(svg);
    }
    return svg;
  }

  function protoUpdateLinking(clientX, clientY) {
    var editor = state.proto;
    var link = editor && editor.linking;
    if (!link) return;
    var dot = document.querySelector('[data-proto-linkdot="' + link.id + '"]');
    if (!dot) return;
    var r = dot.getBoundingClientRect();
    var sx = r.left + r.width / 2, sy = r.top + r.height / 2;
    var bend = Math.max(60, Math.abs(clientX - sx) * 0.45) * (clientX >= sx ? 1 : -1);
    var lift = Math.max(36, Math.abs(clientX - sx) * 0.18);
    protoLinkingLayer().firstElementChild.setAttribute("d",
      "M" + sx + " " + sy + " C" + (sx + bend) + " " + (sy - lift) + " " + (clientX - bend) + " " + (clientY - lift) + " " + clientX + " " + clientY);
    /* highlight the page under the pointer */
    var target = protoLinkTargetAt(clientX, clientY);
    Array.prototype.forEach.call(document.querySelectorAll("#pjProtoList .is-drop, #pjProtoReturn.is-target"), function (n) { n.classList.remove("is-drop", "is-target"); });
    if (target) (target === PROTO_RETURN ? $("pjProtoReturn") : document.querySelector('[data-proto-page="' + target.replace(/"/g, '\\"') + '"]')).classList.add(target === PROTO_RETURN ? "is-target" : "is-drop");
  }

  function protoLinkTargetAt(clientX, clientY) {
    var el = document.elementFromPoint(clientX, clientY);
    if (!el) return "";
    if (el.closest("#pjProtoReturn")) return PROTO_RETURN;
    var page = el.closest("[data-proto-page]");
    return page ? page.getAttribute("data-proto-page") : "";
  }

  function protoFinishLinking(clientX, clientY) {
    var editor = state.proto;
    var link = editor && editor.linking;
    if (!link) return;
    editor.linking = null;
    $("pjProtoLinking") && $("pjProtoLinking").remove();
    Array.prototype.forEach.call(document.querySelectorAll("#pjProtoList .is-drop, #pjProtoReturn.is-target"), function (n) { n.classList.remove("is-drop", "is-target"); });
    var target = protoLinkTargetAt(clientX, clientY);
    if (target) protoLink(link.id, target);
    else protoRenderHotspots();
  }

  /* ---------- pointer interactions on the board ---------- */
  function protoOnPointerDown(event) {
    var editor = state.proto;
    if (!editor || event.button !== 0) return;
    var canvas = $("pjProtoCanvas");
    var dot = event.target.closest("[data-proto-linkdot]");
    var handle = event.target.closest("[data-proto-resize]");
    var hit = protoHitHotspot(event.clientX, event.clientY);
    if (dot) {
      event.preventDefault();
      editor.selectedId = dot.getAttribute("data-proto-linkdot");
      editor.linking = { id: editor.selectedId };
      protoRenderHotspots();
      protoRenderPanel();
      protoUpdateLinking(event.clientX, event.clientY);
      try { document.body.setPointerCapture(event.pointerId); } catch (error) { /* synthetic */ }
      return;
    }
    var boardArea = event.target.closest("#pjProtoBoardWrap");
    if (!boardArea) {
      /* pan on empty canvas, or with space held anywhere */
      if (event.target === canvas || event.target.closest(".pj-proto-world") || state.spaceHeld) {
        event.preventDefault();
        $("pjProtoBoardWrap").classList.add("is-dragging");
        editor.panning = { x: event.clientX, y: event.clientY, panX: editor.panX, panY: editor.panY };
        try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic */ }
      }
      return;
    }
    if (event.target.closest("input")) return;
    if (hit) {
      event.preventDefault();
      event.stopPropagation();
      editor.selectedId = hit.item.id;
      editor.drawing = {
        type: (handle || hit.corner) ? "resize" : "move",
        corner: handle ? handle.getAttribute("data-proto-resize") : hit.corner,
        id: hit.item.id, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
        start: { x: hit.item.x, y: hit.item.y, width: hit.item.width, height: hit.item.height }
      };
      protoRenderHotspots();
      protoRenderPanel();
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic */ }
      return;
    }
    /* empty board: draw a new hotspot */
    event.preventDefault();
    event.stopPropagation();
    var unit = protoUnit(event.clientX, event.clientY);
    var node = document.createElement("div");
    node.className = "pj-proto-hotspot is-drawing is-selected";
    node.style.left = unit.x * 100 + "%"; node.style.top = unit.y * 100 + "%"; node.style.width = "0%"; node.style.height = "0%";
    $("pjProtoBoard").appendChild(node);
    editor.selectedId = "";
    protoRenderPanel();
    editor.drawing = { type: "draw", pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, startX: unit.x, startY: unit.y, node: node, next: null };
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic */ }
  }

  function protoOnPointerMove(event) {
    var editor = state.proto;
    if (!editor) return;
    if (editor.panning) {
      editor.panX = editor.panning.panX + (event.clientX - editor.panning.x);
      editor.panY = editor.panning.panY + (event.clientY - editor.panning.y);
      protoApplyTransform();
      return;
    }
    if (editor.linking) { protoUpdateLinking(event.clientX, event.clientY); return; }
    if (editor.fixedDrag) {
      protoSetFixed(editor.fixedDrag.side, editor.fixedDrag.base + (event.clientY - editor.fixedDrag.y) / editor.zoom);
      return;
    }
    var drawing = editor.drawing;
    if (!drawing || drawing.pointerId !== event.pointerId) return;
    var rect = protoBoardRect();
    var dx = (event.clientX - drawing.clientX) / Math.max(1, rect.width);
    var dy = (event.clientY - drawing.clientY) / Math.max(1, rect.height);
    if (drawing.type === "draw") {
      var left = clampUnit(Math.min(drawing.startX, drawing.startX + dx));
      var top = clampUnit(Math.min(drawing.startY, drawing.startY + dy));
      var width = clampUnit(Math.abs(dx)), height = clampUnit(Math.abs(dy));
      drawing.node.style.left = left * 100 + "%"; drawing.node.style.top = top * 100 + "%";
      drawing.node.style.width = width * 100 + "%"; drawing.node.style.height = height * 100 + "%";
      drawing.next = { x: left, y: top, width: width, height: height };
      return;
    }
    var item = protoHotspotById(drawing.id);
    if (!item) return;
    var start = drawing.start;
    if (drawing.type === "move") {
      item.x = clampUnit(start.x + dx);
      item.y = clampUnit(start.y + dy);
    } else {
      var right = start.x + start.width, bottom = start.y + start.height;
      if (drawing.corner.indexOf("l") >= 0) item.x = clampUnit(start.x + dx);
      if (drawing.corner.indexOf("r") >= 0) right = clampUnit(right + dx);
      if (drawing.corner.indexOf("t") >= 0) item.y = clampUnit(start.y + dy);
      if (drawing.corner.indexOf("b") >= 0) bottom = clampUnit(bottom + dy);
      item.width = Math.max(0.01, right - item.x);
      item.height = Math.max(0.01, bottom - item.y);
    }
    item.width = Math.min(item.width, 1 - item.x);
    item.height = Math.min(item.height, 1 - item.y);
    var node = document.querySelector('[data-proto-hotspot="' + item.id + '"]');
    if (node) {
      node.style.left = item.x * 100 + "%"; node.style.top = item.y * 100 + "%";
      node.style.width = item.width * 100 + "%"; node.style.height = item.height * 100 + "%";
    }
  }

  function protoOnPointerUp(event) {
    var editor = state.proto;
    if (!editor) return;
    if (editor.panning) {
      editor.panning = null;
      $("pjProtoBoardWrap").classList.remove("is-dragging");
      return;
    }
    if (editor.linking) { protoFinishLinking(event.clientX, event.clientY); return; }
    if (editor.fixedDrag) { editor.fixedDrag = null; return; }
    var drawing = editor.drawing;
    if (!drawing || drawing.pointerId !== event.pointerId) return;
    editor.drawing = null;
    if (drawing.type === "draw") {
      if (drawing.node && drawing.node.parentElement) drawing.node.parentElement.removeChild(drawing.node);
      var next = drawing.next;
      if (next && next.width >= 0.01 && next.height >= 0.01) {
        var item = { id: protoNewId(), boardKey: editor.boardKey, targetBoardKey: "", x: next.x, y: next.y, width: next.width, height: next.height, action: "navigate", type: "link" };
        state.prototypeMeta.hotspots.push(item);
        editor.selectedId = item.id;
        protoCommit("热区已创建，拖动下方圆点连接到目标页");
        protoRenderHotspots();
        protoRenderPanel();
        protoRenderList();
      } else {
        protoSelect("");
      }
      return;
    }
    protoCommit();
    protoRenderHotspots();
  }

  function protoOnWheel(event) {
    var editor = state.proto;
    if (!editor) return;
    if (event.target.closest(".pj-proto-panel")) return;
    event.preventDefault();
    var canvas = $("pjProtoCanvas");
    var rect = canvas.getBoundingClientRect();
    var factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    protoZoomAt(editor.zoom * factor, event.clientX - rect.left, event.clientY - rect.top);
  }

  function protoOnKeyDown(event) {
    var editor = state.proto;
    if (!editor) return;
    var editing = /^(INPUT|TEXTAREA)$/.test((event.target.tagName || "").toUpperCase()) || event.target.isContentEditable;
    if (event.key === "Escape") {
      /* the main keydown handler returns early while the editor is open, so the
         editor's own handler closes whatever sits on top of it first: the share
         dialog above the demo, then the demo itself */
      var shareDialog = $("pjShareDialog");
      if (shareDialog && !shareDialog.hidden) { closeShare(); return; }
      if (state.prototypeDemo) { closePrototypeDemo(); return; }
      var deviceMenu = $("pjProtoDeviceMenu");
      if (deviceMenu && !deviceMenu.hidden) { deviceMenu.hidden = true; return; }
      if (editor.linking) { editor.linking = null; $("pjProtoLinking") && $("pjProtoLinking").remove(); protoRenderHotspots(); return; }
      if (editor.selectedId) { protoSelect(""); return; }
      hidePrototypeEditor();
      if (window.location.hash.indexOf("/item/project/proto") === 0) window.history.back();
      return;
    }
    if (editing) return;
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) protoRedo(); else protoUndo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "y") { event.preventDefault(); protoRedo(); return; }
    if ((event.key === "Delete" || event.key === "Backspace") && editor.selectedId) {
      event.preventDefault();
      protoDeleteHotspot(editor.selectedId);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (!editor.selectedId) {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        var order = protoPageOrder();
        var index = order.indexOf(editor.boardKey);
        var next = event.key === "ArrowDown" ? index + 1 : index - 1;
        if (next < 0 || next >= order.length) return;
        event.preventDefault();
        protoShowBoard(order[next]);
        return;
      }
      var item = protoHotspotById(editor.selectedId);
      if (!item) return;
      event.preventDefault();
      var step = event.shiftKey ? 0.05 : 0.01;
      if (event.key === "ArrowLeft") item.x = clampUnit(item.x - step);
      if (event.key === "ArrowRight") item.x = clampUnit(item.x + step);
      if (event.key === "ArrowUp") item.y = clampUnit(item.y - step);
      if (event.key === "ArrowDown") item.y = clampUnit(item.y + step);
      item.width = Math.min(item.width, 1 - item.x);
      item.height = Math.min(item.height, 1 - item.y);
      protoCommit();
      protoRenderHotspots();
    }
  }

  function protoBindEvents() {
    var canvas = $("pjProtoCanvas");
    canvas.addEventListener("pointerdown", protoOnPointerDown);
    canvas.addEventListener("pointermove", protoOnPointerMove);
    canvas.addEventListener("pointerup", protoOnPointerUp);
    canvas.addEventListener("pointercancel", protoOnPointerUp);
    canvas.addEventListener("wheel", protoOnWheel, { passive: false });

    /* linking continues outside the canvas (over the page list) */
    document.addEventListener("pointermove", function (event) { if (state.proto && state.proto.linking) protoUpdateLinking(event.clientX, event.clientY); });
    document.addEventListener("pointerup", function (event) { if (state.proto && state.proto.linking) protoFinishLinking(event.clientX, event.clientY); });

    /* fixed-area sliders: drag the strip, or type a value */
    ["top", "bottom"].forEach(function (side) {
      var strip = $(side === "top" ? "pjProtoFixedTop" : "pjProtoFixedBottom");
      strip.addEventListener("pointerdown", function (event) {
        if (event.target.closest("input") || !state.proto) return;
        event.preventDefault();
        event.stopPropagation();
        state.proto.fixedDrag = { side: side, y: event.clientY, base: protoScrollFor(state.proto.boardKey)[side] };
        strip.classList.add("is-active");
        try { strip.setPointerCapture(event.pointerId); } catch (error) { /* synthetic */ }
      });
      strip.addEventListener("pointerup", function () { strip.classList.remove("is-active"); if (state.proto) { state.proto.fixedDrag = null; protoRenderFixed(); } });
      strip.addEventListener("pointercancel", function () { strip.classList.remove("is-active"); if (state.proto) { state.proto.fixedDrag = null; protoRenderFixed(); } });
      strip.addEventListener("pointerenter", function () { if (state.proto) { state.proto.fixedHover = true; protoRenderFixed(); } });
      strip.addEventListener("pointerleave", function () { if (state.proto) { state.proto.fixedHover = false; protoRenderFixed(); } });
      var input = $(side === "top" ? "pjProtoFixedTopInput" : "pjProtoFixedBottomInput");
      input.addEventListener("change", function () { if (state.proto) protoSetFixed(side, input.value); });
      input.addEventListener("keydown", function (event) { event.stopPropagation(); if (event.key === "Enter") input.blur(); });
    });

    $("pjProtoList").addEventListener("click", function (event) {
      if (!state.proto) return;
      var home = event.target.closest("[data-proto-home]");
      if (home) { event.stopPropagation(); protoSetHome(home.getAttribute("data-proto-home")); return; }
      var group = event.target.closest("[data-proto-group]");
      if (group) {
        var gi = Number(group.getAttribute("data-proto-group"));
        state.proto.openGroups[gi] = state.proto.openGroups[gi] === false;
        protoRenderList();
        return;
      }
      var page = event.target.closest("[data-proto-page]");
      if (page) protoShowBoard(page.getAttribute("data-proto-page"));
    });
    $("pjProtoReturn").addEventListener("click", function () { if (state.proto) protoShowTip("把热区的圆点拖到这里，点击热区时就会返回来源页面", 3200); });
    $("pjProtoSearch").addEventListener("input", function (event) { if (state.proto) { state.proto.query = event.target.value; protoRenderList(); } });
    $("pjProtoSearch").addEventListener("keydown", function (event) { event.stopPropagation(); });

    $("pjProtoPanel").addEventListener("click", function (event) {
      if (!state.proto) return;
      var button = event.target.closest("[data-proto-action]");
      if (!button) return;
      var action = button.getAttribute("data-proto-action");
      if (action === "delete-hotspot") protoDeleteHotspot(state.proto.selectedId);
      else if (action === "unlink") protoLink(state.proto.selectedId, "");
      else if (action === "relink") { editor_linkAgain(state.proto.selectedId); }
      else if (action === "close-panel") protoSelect("");
    });

    function editor_linkAgain(id) {
      /* put the hotspot into linking mode from the panel button (keyboard path) */
      var item = protoHotspotById(id);
      if (!item || !state.proto) return;
      state.proto.selectedId = id;
      state.proto.linking = { id: id };
      protoRenderHotspots();
    }

    $("pjProtoEditor").addEventListener("click", function (event) {
      if (!state.proto) return;
      var button = event.target.closest("[data-proto-action]");
      if (!button) return;
      var action = button.getAttribute("data-proto-action");
      if (action === "set-home") protoSetHome(state.proto.boardKey);
      else if (action === "prev-board") {
        var order = protoPageOrder();
        var index = order.indexOf(state.proto.boardKey);
        if (index > 0) protoShowBoard(order[index - 1]);
      } else if (action === "demo") openPrototypeDemo();
      else if (action === "inspect") {
        var ref = prototypeRef(state.proto.boardKey);
        var board = ref && ref.board;
        var designId = board && board.designId;
        if (designId) window.location.hash = "/item/project/stage?tid=" + encodeURIComponent(projectMeta(state.pid).teamId || "demo-team") + "&pid=" + encodeURIComponent(state.pid) + "&inspect=1&design=" + encodeURIComponent(designId) + "&artboard=" + Number(board.artIndex || 0);
        else toast("该页面没有可标注的设计稿");
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-proto-zoom]"), function (button) {
      button.addEventListener("click", function () {
        if (!state.proto) return;
        var kind = button.getAttribute("data-proto-zoom");
        if (kind === "in") protoZoomAt(state.proto.zoom * 1.2);
        else if (kind === "out") protoZoomAt(state.proto.zoom / 1.2);
        else protoFit();
      });
    });
    $("pjProtoClose").addEventListener("click", function () {
      hidePrototypeEditor();
      if (window.location.hash.indexOf("/item/project/proto") === 0) window.history.back();
    });
    document.addEventListener("keydown", protoOnKeyDown);
    window.addEventListener("resize", function () { if (state.proto && !state.proto.userZoomed) protoFit(); });
  }
  protoBindEvents();

  /* ==================================================================== *
   *  Prototype demo: device frame, Lanhu slide transitions, "return".     *
   *  Transition direction follows page-list order: next page slides in    *
   *  from the right, previous page from the left; "return" pops the stack.*
   * ==================================================================== */

  /* Phone/tablet models for the prototype demo. Every entry describes the real device in points
     (the unit a 1x mobile design is drawn in):
       width/height = screen size,  radius = corner radius of the screen,
       status = system status bar height,  home = home-indicator area at the bottom (0 = none),
       notch  = "notch" (a cut-out hanging from the top edge), "pill" (Dynamic Island / punch-hole) or "",
       cut    = [width, height, distance from the top edge] of the cut-out; side "left" + left = a
                punch-hole in the top-left corner instead of the middle,
       bezel  = frame thickness [top, right, bottom, left] (a number when it is uniform),
       body   = corner radius of the device body,  button = diameter of a physical home button. */
  var PROTO_DEVICES = [
    { group: "iPhone", items: [
      { name: "iPhone 8", type: "iphone", size: "375 × 667", width: 375, height: 667, status: 20, home: 0, radius: 0, notch: "", bezel: [110, 29, 110, 29], body: 54, button: 60, os: "ios" },
      { name: "iPhone 8 Plus", type: "iphone", size: "414 × 736", width: 414, height: 736, status: 20, home: 0, radius: 0, notch: "", bezel: [96, 25, 96, 25], body: 54, button: 64, os: "ios" },
      { name: "iPhone X/XS", type: "iphone", size: "375 × 812", width: 375, height: 812, status: 44, home: 34, radius: 40, notch: "notch", cut: [209, 30, 0], bezel: 26, body: 56, os: "ios" },
      { name: "iPhone XR/XS Max", type: "iphone", size: "414 × 896", width: 414, height: 896, status: 44, home: 34, radius: 40, notch: "notch", cut: [230, 32, 0], bezel: 26, body: 52, os: "ios" },
      { name: "iPhone 12/12 Pro", type: "iphone", size: "390 × 844", width: 390, height: 844, status: 47, home: 34, radius: 44, notch: "notch", cut: [218, 30, 0], bezel: 21, body: 48, os: "ios" },
      { name: "iPhone 12 Pro Max", type: "iphone", size: "428 × 926", width: 428, height: 926, status: 47, home: 34, radius: 44, notch: "notch", cut: [239, 30, 0], bezel: 20, body: 50, os: "ios" },
      { name: "iPhone 14 Pro", type: "iphone", size: "393 × 852", width: 393, height: 852, status: 59, home: 34, radius: 48, notch: "pill", cut: [126, 37, 11], bezel: [21, 20, 21, 20], body: 55, os: "ios" },
      { name: "iPhone 15 Pro Max", type: "iphone", size: "430 × 932", width: 430, height: 932, status: 59, home: 34, radius: 48, notch: "pill", cut: [126, 37, 11], bezel: 18, body: 55, os: "ios" }
    ] },
    { group: "Android", items: [
      { name: "HUAWEI P30/40", type: "android", size: "360 × 780", width: 360, height: 780, status: 28, home: 20, radius: 28, notch: "pill", cut: [24, 12, 8], bezel: 12, body: 34, os: "android" },
      { name: "HUAWEI Mate 40", type: "android", size: "360 × 792", width: 360, height: 792, status: 28, home: 20, radius: 30, notch: "pill", cut: [30, 14, 7], side: "left", left: 16, bezel: 10, body: 36, os: "android" },
      { name: "小米 10/10 S", type: "android", size: "360 × 780", width: 360, height: 780, status: 26, home: 20, radius: 26, notch: "pill", cut: [18, 18, 4], side: "left", left: 28, bezel: 10, body: 30, os: "android" },
      { name: "小米 11/11 Pro/11 Ultra", type: "android", size: "360 × 780", width: 360, height: 780, status: 26, home: 20, radius: 28, notch: "pill", cut: [16, 16, 5], side: "left", left: 30, bezel: 8, body: 32, os: "android" },
      { name: "Samsung Galaxy S21", type: "android", size: "360 × 800", width: 360, height: 800, status: 24, home: 20, radius: 24, notch: "pill", cut: [16, 16, 5], bezel: [22, 18, 22, 18], body: 32, os: "android" },
      { name: "Google Pixel 6", type: "android", size: "412 × 915", width: 412, height: 915, status: 24, home: 20, radius: 28, notch: "pill", cut: [16, 16, 5], bezel: [33, 20, 33, 20], body: 36, os: "android" }
    ] },
    { group: "Pad", items: [
      { name: "iPad", type: "pad", size: "768 × 1024", width: 768, height: 1024, status: 20, home: 20, radius: 18, notch: "", bezel: [106, 45, 106, 45], body: 40, button: 44, os: "pad" },
      { name: "iPad Pro", type: "pad", size: "1024 × 1366", width: 1024, height: 1366, status: 24, home: 20, radius: 18, notch: "", bezel: 48, body: 34, button: 44, os: "pad" }
    ] }
  ];

  function protoDeviceByType(type, name) {
    var found = null;
    PROTO_DEVICES.forEach(function (group) { group.items.forEach(function (item) { if (!found && item.type === type && (!name || item.name === name)) found = item; }); });
    return found;
  }

  /* Resolve the demo viewport from the chosen device: a named model, a custom size, or auto (the
     board itself). Pure, so the public share demo reuses it. 旋转 (rotate) turns the device
     sideways: the screen's axes swap and the frame turns with it; the page is then re-fitted to
     the new width and never turned itself, so its text stays upright. */
  function protoResolveFrame(device, category, boardW, boardH, rotated) {
    device = device || { type: "auto" };
    var isWeb = category === "web" || boardW > 700;
    var frame;
    if (device.type === "custom" && device.width && device.height) {
      frame = { width: device.width, height: device.height, web: device.width > 700, radius: device.width > 700 ? 12 : 28, background: device.background, name: "自定义 " + device.width + " × " + device.height, status: 0, home: 0, notch: "", bezel: 0, body: device.width > 700 ? 12 : 28, button: 0, os: "none" };
    } else if (device.type !== "auto") {
      var found = protoDeviceByType(device.type, device.name);
      if (found) frame = {
        width: found.width, height: found.height, web: false, radius: found.radius, background: device.background, name: found.name,
        status: found.status, home: found.home, notch: found.notch,
        cutW: found.cut ? found.cut[0] : 0, cutH: found.cut ? found.cut[1] : 0, cutTop: found.cut ? found.cut[2] : 0,
        cutLeft: found.cut && found.side === "left" ? found.left : 0,
        bezel: found.bezel, body: found.body, button: found.button || 0, os: found.os
      };
    }
    if (!frame) {
      /* 自适应: no device chrome, the board is shown at its own size */
      frame = { width: isWeb ? Math.min(1280, boardW) : boardW, height: isWeb ? 800 : boardH, web: isWeb, radius: isWeb ? 12 : 28, background: device.background || "#ffffff", name: isWeb ? "网页" : "自适应", status: 0, home: 0, notch: "", bezel: 0, body: isWeb ? 12 : 28, button: 0, os: "none" };
    }
    /* boards that already draw a status bar can drop the system one */
    if (device.statusBar === false) frame.status = 0;
    if (rotated && !frame.web) {
      var sides = typeof frame.bezel === "number" ? [frame.bezel, frame.bezel, frame.bezel, frame.bezel] : frame.bezel;
      /* turned counter-clockwise: the top edge, its bezel and its cut-out move to the left */
      frame = Object.assign({}, frame, { width: frame.height, height: frame.width, bezel: [sides[1], sides[2], sides[3], sides[0]], landscape: true });
      /* iOS shows no status bar while a notched iPhone lies on its side */
      if (frame.os === "ios" && frame.notch) frame.status = 0;
    }
    return frame;
  }

  function protoDeviceFrame(board) {
    var size = boardSize(board);
    return protoResolveFrame(state.prototypeMeta.device, state.project && state.project.category, size.w, size.h, Boolean(state.prototypeDemo && state.prototypeDemo.rotated));
  }

  function protoPageHtml(boardKey) {
    var ref = prototypeRef(boardKey);
    var board = ref && ref.board;
    if (!board) return "";
    var screen = screenFor(board, state.project);
    var wrap = document.createElement("div");
    wrap.innerHTML = screen;
    var node = wrap.querySelector(".pj-screen");
    if (node) {
      node.removeAttribute("data-spec-name");
      if (node.getAttribute("data-design") && window.DI) window.DI.attachBoard(node);
    }
    return wrap.innerHTML;
  }

  function protoScaleFor(board, frame) {
    var size = boardSize(board);
    /* fill the screen width (like a real app laid out for that device); never upscale
       beyond the design's own size when no device is chosen */
    var scale = frame.width / Math.max(1, size.w);
    if (frame.os === "none" && !frame.web) scale = Math.min(1, scale);
    return scale;
  }

  function protoToggleRotate() {
    var demo = state.prototypeDemo;
    if (!demo) return;
    demo.rotated = !demo.rotated;
    demo.frame = protoDeviceFrame(protoBoardByKey(demo.currentBoardKey));
    protoRenderDemoChrome();
    protoAnimate("", demo.currentBoardKey, "");
  }

  /* One demo screen = the device's screen at its real size. The board fills the screen width
     (like an app laid out for that device), starts at the very top and scrolls when it is taller
     than the screen; the system chrome is drawn over it. Shared with the public share demo.
       size  = board size in design px,  scale = design px -> screen pt,
       fixed = { top, bottom } fixed (sticky) strips of the board in design px, or null. */
  function protoScreenHtml(frame, size, boardHtml, hitsHtml, fixed, scale) {
    var hasChrome = frame.os !== "none";
    var style = "width:" + frame.width + "px;height:" + frame.height + "px;border-radius:" + frame.radius + "px";
    if (frame.notch) style += ";--cut-w:" + frame.cutW + "px;--cut-h:" + frame.cutH + "px;--cut-top:" + frame.cutTop + "px;--cut-left:" + (frame.cutLeft ? frame.cutLeft + "px" : "50%") + ";--cut-centre:" + (frame.cutLeft ? "0" : "1");
    style += ";background:" + (frame.background || "#ffffff");
    var footW = (size.w * scale).toFixed(2), footH = (size.h * scale).toFixed(2);
    var copy = '<div class="pj-proto-board" style="width:' + size.w + 'px;height:' + size.h + 'px;transform:scale(' + scale + ')">' + boardHtml + "</div>" + hitsHtml;
    /* 固定区域: the board's top/bottom strips stay put while the rest of the page scrolls */
    var topPx = Math.min(size.h, Number(fixed && fixed.top) || 0) * scale;
    var bottomPx = Math.min(size.h, Number(fixed && fixed.bottom) || 0) * scale;
    var html = '<div class="pj-proto-scroll"><div class="pj-proto-fit" style="width:' + footW + 'px;height:' + footH + 'px">' + copy + "</div></div>";
    /* 固定区域: frozen copies of the board's top/bottom strips lie over the scrolling page
       (outside the scroller, so they never add to its scroll range) */
    var strip = 'style="width:' + footW + 'px;margin-left:' + (-footW / 2).toFixed(2) + 'px;';
    if (topPx > 0) html += '<div class="pj-proto-sticky is-top" ' + strip + 'height:' + topPx.toFixed(2) + 'px">' + copy + "</div>";
    if (bottomPx > 0) html += '<div class="pj-proto-sticky is-bottom" ' + strip + 'height:' + bottomPx.toFixed(2) + 'px"><div class="pj-proto-sticky-view">' + copy + "</div></div>";
    if (hasChrome) html += protoDeviceChrome(frame);
    return '<div class="pj-proto-screen' + (hasChrome ? " has-chrome" : "") + '" data-os="' + frame.os + '" data-cut="' + frame.notch + '" data-orient="' + (frame.landscape ? "landscape" : "portrait") + '" style="' + style + '">' + html + "</div>";
  }

  /* System chrome drawn over the screen: the status bar (time + signal/Wi-Fi/battery in the
     device OS's own look), the top cut-out and the iOS home indicator. */
  function protoDeviceChrome(frame) {
    var cut = frame.notch ? '<div class="pj-proto-' + (frame.notch === "notch" ? "notch" : "pill") + '"></div>' : "";
    /* iOS: time left, icons right. Android (stock/Pixel style): time left, icons right, thinner. */
    var status = frame.status ? (
      '<div class="pj-proto-status is-' + frame.os + '" style="height:' + frame.status + 'px">' +
        '<span class="pj-proto-time">9:41</span>' +
        '<span class="pj-proto-status-icons"><i class="pj-sig"></i><i class="pj-wifi"></i><i class="pj-batt"></i></span>' +
      "</div>"
    ) : "";
    var home = frame.home ? '<div class="pj-proto-home-bar"></div>' : "";
    return '<div class="pj-proto-chrome">' + cut + status + home + "</div>";
  }

  /* The status bar lies over the top of the page like on a real phone (transparent, showing the
     page through), so its content turns light or dark like the real system's: the page's top
     colour is sampled (its layers, or its picture when the board is one picture) and the home
     indicator follows whatever part of the page currently sits at the screen bottom. */
  function protoHex(rgb) {
    return "#" + rgb.map(function (value) { return ("0" + Math.round(value).toString(16)).slice(-2); }).join("");
  }

  function protoReadable(rgb) {
    /* like iOS: light content over a mid/dark page, dark content over a light page */
    function channel(value) { value /= 255; return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4); }
    var lum = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    return lum < 0.45 ? "#ffffff" : "#000000";
  }

  function protoAverage(a, b) {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  }

  function protoTintChrome(screen, frame, size, scale) {
    if (!screen || frame.os === "none" || (!frame.status && !frame.home)) return;
    var board = screen.querySelector(".pj-proto-board .pj-screen");
    var scroll = screen.querySelector(".pj-proto-scroll");
    var match = String(board ? board.style.backgroundColor : "").match(/rgba?\(([^)]+)\)/);
    var fallback = match ? match[1].split(",").map(Number).slice(0, 3) : [255, 255, 255];
    /* board colour at a point ([x, y] as fractions of the board): the top-most solid layer fill
       under it, else the board picture's pixel there, else the board's own background */
    var layerNodes = board ? board.querySelectorAll(".pj-di-layer") : [];
    var layerColor = function (point) {
      var x = point[0] * size.w, y = point[1] * size.h;
      for (var i = layerNodes.length - 1; i >= 0; i -= 1) {
        var style = layerNodes[i].style;
        var left = parseFloat(style.left), top = parseFloat(style.top);
        if (!(x >= left && x < left + (parseFloat(style.width) || 0) && y >= top && y < top + (parseFloat(style.height) || 0))) continue;
        var found = String(style.backgroundColor || "").match(/rgba?\(([^)]+)\)/);
        if (!found) continue;
        var parts = found[1].split(",").map(Number);
        if ((parts.length > 3 ? parts[3] : 1) < 0.9) continue;
        return [parts[0], parts[1], parts[2]];
      }
      return null;
    };
    var pixelColor = null, refresh = function () {};
    var img = board && board.querySelector(".pj-di-visual");
    if (img) {
      var readPicture = function () {
        try {
          var canvas = document.createElement("canvas");
          var w = canvas.width = 128, h = canvas.height = Math.max(1, Math.round(128 * size.h / size.w));
          var context = canvas.getContext("2d");
          context.drawImage(img, 0, 0, w, h);
          var data = context.getImageData(0, 0, w, h).data;
          pixelColor = function (point) {
            var i = (Math.min(h - 1, Math.floor(point[1] * h)) * w + Math.min(w - 1, Math.floor(point[0] * w))) * 4;
            return [data[i], data[i + 1], data[i + 2]];
          };
        } catch (error) { pixelColor = null; /* a cross-origin picture cannot be read */ }
        refresh();
      };
      if (img.complete && img.naturalWidth) readPicture();
      else img.addEventListener("load", readPicture, { once: true });
    }
    var colorAt = function (point) { return layerColor(point) || (pixelColor && pixelColor(point)) || fallback; };
    /* the status bar keeps the page-top look while the page scrolls under it, like the system's */
    if (frame.status) {
      var topY = Math.min(1 - 1 / size.h, Math.max(0, frame.status / scale - 3) / size.h);
      var top = protoAverage(colorAt([0.2, topY]), colorAt([0.7, topY]));
      screen.style.setProperty("--chrome-fg", protoReadable(top));
    }
    if (frame.home && scroll) {
      var pending = false;
      refresh = function () {
        pending = false;
        var y = Math.min(1 - 1 / size.h, Math.max(0, (scroll.scrollTop / scale + frame.height - 2) / size.h));
        screen.style.setProperty("--home-fg", protoReadable(protoAverage(colorAt([0.2, y]), colorAt([0.7, y]))));
      };
      scroll.addEventListener("scroll", function () {
        if (!pending) { pending = true; window.requestAnimationFrame(refresh); }
      });
      refresh();
    }
  }

  /* Pure page builder shared with the public share demo: the device screen with the scaled
     board, hotspot hit areas (invisible) and fixed strips, assets hydrated, chrome tinted. */
  function protoPageDom(frame, size, boardHtml, hitsHtml, fixed, scale) {
    var page = document.createElement("div");
    page.className = "pj-proto-page";
    page.innerHTML = protoScreenHtml(frame, size, boardHtml, hitsHtml, fixed, scale);
    var screen = page.querySelector(".pj-proto-screen");
    protoAttachScreens(page);
    protoTintChrome(screen, frame, size, scale);
    protoForwardScroll(screen);
    return page;
  }

  /* The fixed strips sit above the scrolling page, so a wheel or a finger on them is passed
     down to the page underneath. */
  function protoForwardScroll(screen) {
    if (!screen) return;
    var scroller = function () { return screen.querySelector(".pj-proto-scroll"); };
    var onStrip = function (target) { return Boolean(target && target.closest && target.closest(".pj-proto-sticky")); };
    screen.addEventListener("wheel", function (event) {
      if (!onStrip(event.target)) return;
      var scroll = scroller();
      if (!scroll) return;
      scroll.scrollTop += event.deltaY;
      scroll.scrollLeft += event.deltaX;
      event.preventDefault();
    }, { passive: false });
    var touch = null;
    screen.addEventListener("touchstart", function (event) {
      touch = null;
      if (!onStrip(event.target) || event.touches.length !== 1 || !scroller()) return;
      touch = { x: event.touches[0].clientX, y: event.touches[0].clientY, top: scroller().scrollTop, left: scroller().scrollLeft };
    }, { passive: true });
    screen.addEventListener("touchmove", function (event) {
      if (!touch || !onStrip(event.target)) return;
      scrollByTouch(event);
      event.preventDefault();
    }, { passive: false });
    var scrollByTouch = function (event) {
      var scroll = scroller(), point = event.touches[0];
      if (!scroll || !point) return;
      scroll.scrollTop = touch.top - (point.clientY - touch.y);
      scroll.scrollLeft = touch.left - (point.clientX - touch.x);
    };
    screen.addEventListener("touchend", function () { touch = null; });
    screen.addEventListener("touchcancel", function () { touch = null; });
  }

  /* Build one page element: the device screen with the scaled board, hotspot hit areas (invisible)
     and fixed strips */
  function protoBuildPage(boardKey) {
    var board = protoBoardByKey(boardKey);
    if (!board) {
      var empty = document.createElement("div");
      empty.className = "pj-proto-page";
      empty.setAttribute("data-proto-demo-page", boardKey);
      empty.innerHTML = '<p style="padding:40px;color:#667085;text-align:center">尚未设置原型首页</p>';
      return empty;
    }
    var frame = state.prototypeDemo.frame;
    var size = boardSize(board);
    var scale = protoScaleFor(board, frame);
    var hits = protoHotspotsFor(boardKey).map(function (item) {
      return '<div class="pj-proto-hit" data-proto-hit="' + esc(item.id) + '" style="left:' + (item.x * 100) + "%;top:" + (item.y * 100) + "%;width:" + (item.width * 100) + "%;height:" + (item.height * 100) + '%"></div>';
    }).join("");
    var page = protoPageDom(frame, size, protoPageHtml(boardKey), hits, protoScrollFor(boardKey), scale);
    page.setAttribute("data-proto-demo-page", boardKey);
    return page;
  }

  /* the fixed strips carry copies of the board: every copy needs its assets hydrated */
  function protoAttachScreens(root) {
    if (!window.DI) return;
    Array.prototype.forEach.call(root.querySelectorAll(".pj-screen"), function (node) { window.DI.attachBoard(node); });
  }

  /* Draw the device shell (the outer element) for a frame: the screen at its real size inside the
     model's bezel, the whole zoomed to fit the stage so every part keeps its true proportion.
     Returns the zoom. */
  function protoShell(el, frame, stageWidth, stageHeight) {
    var sides = typeof frame.bezel === "number" ? [frame.bezel, frame.bezel, frame.bezel, frame.bezel] : frame.bezel;
    var fit = Math.min(1, Math.max(240, stageWidth - 96) / (frame.width + sides[1] + sides[3]), Math.max(240, stageHeight - 76) / (frame.height + sides[0] + sides[2]));
    el.classList.toggle("has-device", frame.os !== "none");
    el.classList.toggle("web", Boolean(frame.web));
    el.style.width = (frame.width + sides[1] + sides[3]) + "px";
    el.style.height = (frame.height + sides[0] + sides[2]) + "px";
    el.style.maxHeight = "none";
    el.style.padding = sides.map(function (value) { return value + "px"; }).join(" ");
    el.style.borderRadius = frame.body + "px";
    var host = el.firstElementChild;
    if (host) host.style.borderRadius = frame.radius + "px";
    el.style.background = frame.os === "none" ? frame.background : "";
    el.style.zoom = fit;
    var button = el.querySelector(".pj-proto-home-btn");
    if (button) {
      /* the home button sits in the middle of the bezel below the screen (beside it when turned) */
      button.style.cssText = frame.button
        ? "width:" + frame.button + "px;height:" + frame.button + "px;" + (frame.landscape
          ? "top:50%;right:" + Math.round((sides[1] - frame.button) / 2) + "px;margin-top:" + -frame.button / 2 + "px"
          : "left:50%;bottom:" + Math.round((sides[2] - frame.button) / 2) + "px;margin-left:" + -frame.button / 2 + "px")
        : "";
      button.hidden = !frame.button;
    }
    return fit;
  }

  function protoRenderDemoChrome() {
    var demo = state.prototypeDemo;
    if (!demo) return;
    var board = protoBoardByKey(demo.currentBoardKey);
    var frame = demo.frame;
    var device = $("pjPrototypeDevice");
    var stage = device.parentElement;
    demo.fit = protoShell(device, frame, stage ? stage.clientWidth : window.innerWidth, stage ? stage.clientHeight : window.innerHeight - 48);
    /* the top bar is Lanhu's: a fixed "原型演示" title; the current page name sits above the device */
    var caption = $("pjPrototypeDemoCaption");
    if (caption) caption.textContent = board ? board.name : "";
    /* 设备型号: the current model sits beside the icon; the icon lights up when a model is chosen */
    var deviceBtn = $("pjPrototypeDemoDevice");
    deviceBtn.innerHTML = '<svg width="20" height="20"><use href="#pj-demo-copy"/></svg><span class="pj-demo-tool-label">' + esc(frame.name) + "</span>";
    deviceBtn.classList.toggle("is-on", (state.prototypeMeta.device || {}).type !== "auto");
    var rotateBtn = $("pjPrototypeDemoRotate");
    if (rotateBtn) {
      rotateBtn.classList.toggle("is-on", Boolean(demo.rotated));
      rotateBtn.disabled = Boolean(frame.web);
    }
    var back = document.querySelector('[data-prototype-action="demo-back"]');
    if (back) back.disabled = !demo.stack.length;
  }

  function protoAnimate(fromKey, toKey, direction) {
    var host = $("pjPrototypeDemoScreen");
    var demo = state.prototypeDemo;
    if (!demo || !host) return;
    host.innerHTML = "";
    var leaving = protoBuildPage(fromKey);
    var entering = protoBuildPage(toKey);
    leaving.className += " is-leaving";
    entering.className += " is-entering";
    host.appendChild(leaving);
    host.appendChild(entering);
    var w = host.clientWidth, h = host.clientHeight;
    /* Lanhu: no direction (first page / return without history) = plain switch */
    if (!direction) { leaving.remove(); return; }
    var offsetX = direction === "right" ? w : direction === "left" ? -w : 0;
    var offsetY = direction === "up" ? -h : direction === "down" ? h : 0;
    var enteringStyle = entering.style, leavingStyle = leaving.style;
    enteringStyle.transition = "transform 0s linear";
    enteringStyle.transform = "translate3d(" + offsetX + "px," + offsetY + "px,0)";
    demo.transTimer && window.clearTimeout(demo.transTimer);
    demo.transTimer = window.setTimeout(function () {
      enteringStyle.transition = "transform .25s ease";
      enteringStyle.transform = "translate3d(0,0,0)";
      leavingStyle.transition = "transform .75s ease";
      leavingStyle.transform = "translate3d(" + (-offsetX / 4) + "px," + (-offsetY / 4) + "px,0)";
      leavingStyle.opacity = "0.6";
    }, 0);
    demo.transTimer2 && window.clearTimeout(demo.transTimer2);
    demo.transTimer2 = window.setTimeout(function () {
      leavingStyle.transition = "transform 0s linear";
      leavingStyle.transform = "translate3d(0,0,0)";
      leaving.remove();
      demo.transTimer = demo.transTimer2 = null;
    }, 300);
  }

  function openPrototypeDemo() {
    if (!state.prototypeMeta.startBoardKey && !protoPageOrder().length) { toast("请先设置原型首页"); return; }
    /* 演示 starts on the page being edited; 从首页开始演示 in the demo bar jumps back home */
    var current = state.proto && protoBoardByKey(state.proto.boardKey) ? state.proto.boardKey : "";
    var startKey = current || state.prototypeMeta.startBoardKey || protoPageOrder()[0];
    var board = protoBoardByKey(startKey);
    if (!board) { toast("请先设置原型首页"); return; }
    state.prototypeDemo = { currentBoardKey: startKey, stack: [], frame: protoDeviceFrame(board), transTimer: null, transTimer2: null };
    $("pjPrototypeDemo").hidden = false;
    protoRenderDemoChrome();
    protoAnimate("", startKey, "");
    protoRenderDemoMenu();
  }

  function closePrototypeDemo() {
    var demo = state.prototypeDemo;
    if (demo) { demo.transTimer && window.clearTimeout(demo.transTimer); demo.transTimer2 && window.clearTimeout(demo.transTimer2); }
    state.prototypeDemo = null;
    $("pjPrototypeDemo").hidden = true;
    var menu = $("pjProtoDeviceMenu");
    if (menu) menu.hidden = true;
  }

  function protoDirection(fromKey, toKey) {
    var order = protoPageOrder();
    var from = order.indexOf(fromKey), to = order.indexOf(toKey);
    if (from < 0 || to < 0) return "";
    return to > from ? "right" : "left";
  }

  function navigatePrototypeDemo(targetKey) {
    var demo = state.prototypeDemo;
    if (!demo || !targetKey) return;
    if (targetKey === PROTO_RETURN) {
      if (!demo.stack.length) { toast("没有来源页面"); return; }
      var previous = demo.stack.pop();
      protoAnimate(demo.currentBoardKey, previous, protoDirection(demo.currentBoardKey, previous));
      demo.currentBoardKey = previous;
      protoRenderDemoChrome();
      return;
    }
    if (targetKey === demo.currentBoardKey) return;
    protoAnimate(demo.currentBoardKey, targetKey, protoDirection(demo.currentBoardKey, targetKey));
    demo.stack.push(demo.currentBoardKey);
    demo.currentBoardKey = targetKey;
    protoRenderDemoChrome();
  }

  function protoDemoBack() {
    var demo = state.prototypeDemo;
    if (!demo || !demo.stack.length) return;
    var previous = demo.stack.pop();
    protoAnimate(demo.currentBoardKey, previous, protoDirection(demo.currentBoardKey, previous));
    demo.currentBoardKey = previous;
    protoRenderDemoChrome();
  }

  function protoRenderDemoMenu() {
    var menu = $("pjProtoDeviceMenu");
    if (!menu) return;
    var device = state.prototypeMeta.device || { type: "auto" };
    var html = ['<div class="pj-proto-device-item' + (device.type === "auto" ? " is-active" : "") + '" data-proto-device="auto">自适应<span></span></div>'];
    PROTO_DEVICES.forEach(function (group) {
      html.push('<div class="pj-proto-device-group">' + esc(group.group) + "</div>");
      group.items.forEach(function (item) {
        var on = device.type === item.type && device.name === item.name;
        html.push('<div class="pj-proto-device-item' + (on ? " is-active" : "") + '" data-proto-device="' + esc(item.type) + '" data-proto-device-name="' + esc(item.name) + '">' + esc(item.name) + "<small>" + esc(item.size) + "</small></div>");
      });
    });
    html.push('<div class="pj-proto-device-group">自定义尺寸</div>');
    html.push('<div class="pj-proto-custom">' +
      '<span class="pj-proto-custom-label">宽度 100–5000，高度 100–5000</span>' +
      '<label for="pjProtoCustomW">宽</label><input type="number" id="pjProtoCustomW" min="100" max="5000" value="' + (device.width || 390) + '">' +
      '<label for="pjProtoCustomH">高</label><input type="number" id="pjProtoCustomH" min="100" max="5000" value="' + (device.height || 844) + '">' +
      '<label for="pjProtoCustomBg">背景</label><input type="color" id="pjProtoCustomBg" value="' + esc(device.background || "#ffffff") + '">' +
      '<button type="button" class="pj-proto-device-item" data-proto-device="custom" style="grid-column:3 / -1;padding:0 14px">应用自定义尺寸</button>' +
      "</div>");
    /* 系统状态栏: on by default; a board that already draws one turns it off */
    html.push('<div class="pj-proto-device-toggle"><span>系统状态栏</span>' +
      '<button type="button" role="switch" class="pj-proto-switch' + (device.statusBar === false ? "" : " is-on") + '" aria-checked="' + (device.statusBar === false ? "false" : "true") + '" aria-label="系统状态栏" data-proto-status-bar="1"><i></i></button></div>');
    menu.innerHTML = html.join("");
  }

  function protoDefaultDevice() {
    return { type: "auto", name: "", width: 0, height: 0, background: "#ffffff", statusBar: true };
  }

  function protoToggleStatusBar() {
    var device = state.prototypeMeta.device || (state.prototypeMeta.device = protoDefaultDevice());
    device.statusBar = device.statusBar === false;
    saveCanvasMeta();
    var demo = state.prototypeDemo;
    if (demo) {
      demo.frame = protoDeviceFrame(protoBoardByKey(demo.currentBoardKey));
      protoRenderDemoChrome();
      protoAnimate("", demo.currentBoardKey, "");
    }
    protoRenderDemoMenu();
  }

  function protoApplyDevice(type, name) {
    var device = state.prototypeMeta.device || (state.prototypeMeta.device = protoDefaultDevice());
    var customW = $("pjProtoCustomW"), customH = $("pjProtoCustomH"), customBg = $("pjProtoCustomBg");
    if (type === "custom") {
      var w = Math.max(100, Math.min(5000, Math.round(Number(customW && customW.value) || 0)));
      var h = Math.max(100, Math.min(5000, Math.round(Number(customH && customH.value) || 0)));
      if (!w || !h) { toast("请输入正确的数值"); return; }
      device.type = "custom"; device.name = ""; device.width = w; device.height = h;
    } else {
      device.type = type; device.name = name || ""; device.width = 0; device.height = 0;
    }
    if (customBg && /^#[0-9a-fA-F]{6}$/.test(customBg.value)) device.background = customBg.value;
    saveCanvasMeta();
    var demo = state.prototypeDemo;
    if (demo) {
      demo.frame = protoDeviceFrame(protoBoardByKey(demo.currentBoardKey));
      protoRenderDemoChrome();
      protoAnimate("", demo.currentBoardKey, "");
    }
    protoRenderDemoMenu();
  }

  /* 重新开始: clear the history and slide back to the home page */
  function protoDemoRestart() {
    var demo = state.prototypeDemo;
    var home = state.prototypeMeta.startBoardKey;
    if (!demo || !home) return;
    protoAnimate(demo.currentBoardKey, home, demo.currentBoardKey === home ? "" : protoDirection(demo.currentBoardKey, home));
    demo.stack = [];
    demo.currentBoardKey = home;
    protoRenderDemoChrome();
  }

  function protoBindDemoEvents() {
    $("pjPrototypeDemo").addEventListener("click", function (event) {
      var button = event.target.closest("[data-prototype-action]");
      var demo = state.prototypeDemo;
      if (button) {
        var action = button.getAttribute("data-prototype-action");
        if (action === "demo-close") closePrototypeDemo();
        else if (action === "demo-back") protoDemoBack();
        else if (action === "demo-restart") protoDemoRestart();
        else if (action === "demo-rotate") protoToggleRotate();
        else if (action === "demo-share") {
          /* the same share dialog as the annotation page, opened on the prototype link,
             right over the running demo */
          openShare({ mode: "prototype" });
        } else if (action === "demo-device") {
          var menu = $("pjProtoDeviceMenu");
          menu.hidden = !menu.hidden;
          if (!menu.hidden) protoRenderDemoMenu();
        }
        return;
      }
      if (event.target.closest("[data-proto-status-bar]")) { protoToggleStatusBar(); return; }
      var deviceItem = event.target.closest("[data-proto-device]");
      if (deviceItem) {
        protoApplyDevice(deviceItem.getAttribute("data-proto-device"), deviceItem.getAttribute("data-proto-device-name") || "");
        /* picking a model (not the custom-size form) closes the menu like Lanhu does */
        var picked = $("pjProtoDeviceMenu");
        if (picked && deviceItem.getAttribute("data-proto-device") !== "custom") picked.hidden = true;
        return;
      }
      if (event.target.closest(".pj-proto-device-menu")) return;
      var menu = $("pjProtoDeviceMenu");
      if (menu && !menu.hidden) menu.hidden = true;
      if (!demo) return;
      var hit = event.target.closest("[data-proto-hit]");
      if (!hit) return;
      /* a page that is sliding out is still in the DOM for ~300ms; only the current page answers taps */
      var page = hit.closest("[data-proto-demo-page]");
      if (!page || page.getAttribute("data-proto-demo-page") !== demo.currentBoardKey || page.classList.contains("is-leaving")) return;
      var item = protoHotspotById(hit.getAttribute("data-proto-hit"));
      if (item && item.targetBoardKey) navigatePrototypeDemo(item.targetBoardKey);
    });
  }
  protoBindDemoEvents();

  function renderCanvasConnectors() {
    var layer = document.querySelector("[data-connector-layer]");
    if (!layer) return;
    var frame = layer.closest(".pj-group-frame");
    var group = state.project && state.project.groups[state.gi];
    if (!frame || !group || state.specMode) { layer.innerHTML = ""; return; }
    var frameRect = frame.getBoundingClientRect();
    var zoom = state.zoom || 1;
    function boardByKey(key) {
      return Array.prototype.find.call(document.querySelectorAll("#pjZoom .pj-artboard"), function (board) {
        return board.getAttribute("data-stable-key") === key;
      }) || null;
    }
    function relativeRect(rect) {
      return {
        left: (rect.left - frameRect.left) / zoom,
        right: (rect.right - frameRect.left) / zoom,
        top: (rect.top - frameRect.top) / zoom,
        bottom: (rect.bottom - frameRect.top) / zoom
      };
    }
    var html = [];
    state.canvasElements.forEach(function (element) {
      if (element.type !== "connector" || element.groupId !== stableGroupKey(group)) return;
      var source = boardByKey(element.sourceBoardKey);
      var target = boardByKey(element.targetBoardKey);
      if (!source || !target) return;
      var sourceRect = relativeRect(source.getBoundingClientRect());
      var targetRect = relativeRect(target.getBoundingClientRect());
      var sourceCenterY = (sourceRect.top + sourceRect.bottom) / 2;
      var targetCenterY = (targetRect.top + targetRect.bottom) / 2;
      var forward = (targetRect.left + targetRect.right) >= (sourceRect.left + sourceRect.right);
      var start = { x: forward ? sourceRect.right : sourceRect.left, y: sourceCenterY };
      var end = { x: forward ? targetRect.left : targetRect.right, y: targetCenterY };
      var bend = Math.max(60, Math.abs(end.x - start.x) * 0.45) * (forward ? 1 : -1);
      var lift = Math.max(36, Math.abs(end.x - start.x) * 0.18);
      var control1 = { x: start.x + bend, y: start.y - lift };
      var control2 = { x: end.x - bend, y: end.y - lift };
      var d = "M" + start.x + " " + start.y + " C" + control1.x + " " + control1.y + " " + control2.x + " " + control2.y + " " + end.x + " " + end.y;
      var xs = [start.x, control1.x, control2.x, end.x];
      var ys = [start.y, control1.y, control2.y, end.y];
      var minX = Math.min.apply(null, xs) - 16;
      var maxX = Math.max.apply(null, xs) + 16;
      var minY = Math.min.apply(null, ys) - 16;
      var maxY = Math.max.apply(null, ys) + 16;
      element.x = minX; element.y = minY; element.width = Math.max(1, maxX - minX); element.height = Math.max(1, maxY - minY);
      var selected = state.selectedElementId === element.id;
      var deleteHtml = selected
        ? '<g class="pj-connector-delete" data-connector-delete="' + esc(element.id) + '" transform="translate(' + ((start.x + end.x) / 2) + " " + ((start.y + end.y) / 2) + ')"><circle r="11"/><path d="M-3 -3 L3 3 M3 -3 L-3 3"/></g>'
        : "";
      html.push('<g class="pj-canvas-element pj-element-connector' + (selected ? " is-selected" : "") + '" data-element-id="' + esc(element.id) + '" data-element-type="connector" data-source-key="' + esc(element.sourceBoardKey) + '" data-target-key="' + esc(element.targetBoardKey) + '">' +
        '<path class="pj-connector-path" data-connector-id="' + esc(element.id) + '" data-source-key="' + esc(element.sourceBoardKey) + '" data-target-key="' + esc(element.targetBoardKey) + '" d="' + d + '" marker-end="url(#pj-connector-arrow)"/>' + deleteHtml + "</g>");
    });
    layer.innerHTML = html.join("");
  }

  function renderCanvas() {
    if (state.loadingDesigns) {
      $("pjWorld").style.display = "none";
      $("pjZoombar").style.display = "none";
      $("pjEmpty").hidden = true;
      $("pjLoading").hidden = false;
      return;
    }
    $("pjLoading").hidden = true;
    var data = state.project;
    var group = data.groups[state.gi];
    if (!group) {
      $("pjZoom").innerHTML = "";
      $("pjWorld").style.display = "none";
      $("pjEmpty").hidden = false;
      $("pjZoombar").style.display = "none";
      return;
    }
    var single = state.specMode;
    /* Sharp-text overlays belong to the annotation page only: the canvas is a
       multi-board overview and should show each board exactly as its picture. */
    if (!single) {
      Object.keys(state.designs).forEach(function (id) {
        ((state.designs[id] || {}).artboards || []).forEach(function (board) {
          if (board && board.textSharp) board.textSharp = false;
        });
      });
      state.__lanhuTextBoard = null;
    }
    var boards = single ? [group.boards[state.bi] || group.boards[0]] : group.boards;
    var comments = state.comments[state.pid] || {};
    var elements = single ? [] : state.canvasElements.filter(function (element) { return element.groupId === stableGroupKey(group); });
    var placing = !single && ["text", "link", "connector"].indexOf(state.canvasTool) >= 0;
    var maxRight = 0; var maxBottom = 0;
    elements.forEach(function (element) {
      maxRight = Math.max(maxRight, element.x + element.width);
      maxBottom = Math.max(maxBottom, element.y + element.height);
    });

    if (!group.boards.length && !elements.length && !placing) {
      $("pjZoom").innerHTML = "";
      $("pjWorld").style.display = "none";
      $("pjEmpty").hidden = false;
      $("pjZoombar").style.display = "none";
      hideShiftTip();
      state.specSel = null;
      state.specHover = null;
      if (state.specMode) renderSpecPanel();
      /* no board on the page: the title returns to the top centre */
      placeSpecCrumb();
      return;
    }

    $("pjEmpty").hidden = true;
    $("pjZoombar").style.display = "";

    var frameMinWidth = !group.boards.length ? Math.max(880, maxRight + 120) : Math.max(0, maxRight + 80);
    var frameMinHeight = !group.boards.length ? Math.max(560, maxBottom + 120) : Math.max(0, maxBottom + 84);
    $("pjZoom").innerHTML = '<div class="pj-group-frame" style="min-width:' + frameMinWidth + "px;min-height:" + frameMinHeight + 'px">' +
      '<div class="pj-group-label">' + esc(group.name) + "<span>" + group.boards.length + " 张设计图" + (elements.length ? " · " + elements.length + " 个元素" : "") + "</span></div>" +
      '<div class="pj-boards">' + boards.map(function (board, index) {
        var bi = single ? state.bi : index;
        var key = boardCommentKey(state.gi, bi);
        var selKey = boardKeyOf(state.gi, bi);
        var stableKey = stableBoardKey(board);
        var selected = !state.specMode && Boolean(state.selBoards[selKey]);
        var size = boardSize(board);
        return '<div class="pj-artboard' + (selected ? " is-selected" : "") + '" data-board-key="' + key + '" data-sel-key="' + selKey + '" data-stable-key="' + esc(stableKey) + '" data-gi="' + state.gi + '" data-bi="' + bi + '">' +
          '<div class="pj-artboard-name"><i></i><span class="pj-artboard-title">' + esc(board.name) + "</span></div>" +
          '<div class="pj-screen-wrap" data-board-key="' + key + '"' +
          (single ? "" : ' style="width:' + size.w + "px;height:" + size.h + 'px"') + ">" +
          (single ? screenFor(board, data) + pinsHtml(key) : "") + "</div>" +
          (single ? "" : '<button type="button" class="pj-connector-handle" data-connector-handle="' + esc(stableKey) + '" data-side="left" aria-label="从这里拖出连线"></button><button type="button" class="pj-connector-handle" data-connector-handle="' + esc(stableKey) + '" data-side="right" aria-label="从这里拖出连线"></button>') +
          "</div>";
      }).join("") + "</div>" +
      '<svg class="pj-connector-layer" aria-label="设计图连线"><defs><marker id="pj-connector-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#2878FF"/></marker></defs><g data-connector-layer></g></svg>' +
      elements.map(canvasElementHtml).join("") + "</div>";

    Array.prototype.forEach.call(document.querySelectorAll(".pj-screen-wrap"), function (wrap) {
      var screen = wrap.querySelector(".pj-screen");
      if (screen && state.commentMode) screen.classList.add("is-commentable");
    });

    Array.prototype.forEach.call(document.querySelectorAll(".pj-artboard"), function (artboard) {
      var screen = artboard.querySelector(".pj-screen");
      if (!screen) return;
      if (screen.getAttribute("data-design") && window.DI) window.DI.attachBoard(screen);
      var nameEl = artboard.querySelector(".pj-artboard-name");
      var boardName = nameEl ? nameEl.textContent.trim() : "设计图";
      annotateBoard(screen, boardName);
    });

    state.specSel = null;
    state.specHover = null;
    state.specLock = null;
    if (state.specMode) {
      renderSpecPanel();
      updateSpecOverlays();
    }

    $("pjWorld").style.display = "";
    renderCanvasConnectors();
    renderSliceGuides();
    window.requestAnimationFrame(function () { renderCanvasConnectors(); renderSliceGuides(); });
    updateZoomLabels();
    scheduleVirtualize();
    syncSelectionClasses();
    watchComments();
    watchCursor();
    renderRemoteCursors();
    scheduleFigmaHiRes();
    scheduleLanhuPreviewRefresh();
    scheduleLanhuTextMode();
    if (state.specMode) {
      window.setTimeout(scheduleLanhuHdPreview, 260);
    }
  }

  function renderAll() {
    renderTree();
    renderProjectMenu();
    renderCanvas();
    $("pjName").textContent = projectMeta(state.pid).name;
    $("pjUserAvatar").textContent = avatarInitial();
    document.title = projectMeta(state.pid).name + " - 蓝兔";
  }

  /* ------------------------------ zoom ------------------------------- */

  var virtualizeFrame = 0;

  function scheduleVirtualize() {
    if (state.specMode || virtualizeFrame) return;
    virtualizeFrame = window.requestAnimationFrame(function () {
      virtualizeFrame = 0;
      virtualizeBoards();
    });
  }

  /* Overview boards are laid out as light placeholders. Only boards that are
     on screen and large enough to read get their full picture + layers; this
     keeps 500-board groups from creating tens of thousands of DOM nodes. */
  function virtualizeBoards() {
    if (state.specMode) return;
    var group = state.project && state.project.groups[state.gi];
    if (!group) return;
    var data = state.project;
    var margin = 260;
    var minWidth = 18;
    Array.prototype.forEach.call(document.querySelectorAll("#pjZoom .pj-artboard"), function (artboard) {
      var bi = Number(artboard.getAttribute("data-bi"));
      var board = group.boards[bi];
      var wrap = artboard.querySelector(".pj-screen-wrap");
      if (!board || !wrap) return;
      var rect = visualRect(artboard);
      var near = rect.right > -margin && rect.left < window.innerWidth + margin &&
        rect.bottom > -margin && rect.top < window.innerHeight + margin;
      var large = rect.width >= minWidth;
      var key = wrap.getAttribute("data-board-key") || boardId(state.gi, bi);
      var hasScreen = Boolean(wrap.querySelector(".pj-screen"));
      if (near && large && !hasScreen) {
        wrap.innerHTML = screenFor(board, data) + pinsHtml(key);
        var screen = wrap.querySelector(".pj-screen");
        if (screen) {
          if (screen.getAttribute("data-design") && window.DI) window.DI.attachBoard(screen);
          if (state.commentMode) screen.classList.add("is-commentable");
          var nameEl = artboard.querySelector(".pj-artboard-name");
          annotateBoard(screen, nameEl ? nameEl.textContent.trim() : "设计图");
        }
      } else if ((!near || !large) && hasScreen) {
        wrap.innerHTML = "";
      }
    });
  }

  function applyTransform() {
    var world = $("pjWorld");
    var zoomLayer = $("pjZoom");
    world.style.transform = "translate3d(" + state.panX + "px," + state.panY + "px,0)";
    if (zoomLayer) {
      /* Layout zoom, not a transform: text is rasterized at the final size.
         Chrome keeps fractional zoom values, and offsetWidth stays in design
         pixels, so fit() and the slice export keep working unchanged. */
      zoomLayer.style.zoom = state.zoom;
      zoomLayer.style.setProperty("--sp-inv", String(1 / (state.zoom || 1)));
    }
    /* the title of the open board travels with the board */
    placeSpecCrumb();
    updateZoomLabels();
    scheduleVirtualize();
  }

  /* Lanhu names zoom after its board picture: 100% is the picture at its
     natural pixel size. A 2x Lanhu board is stored at 2x the design size, so
     that same picture size is 200% in our design-pixel zoom. The label and the
     zoom menu follow Lanhu, while state.zoom stays in design pixels. */
  function lanhuRatioOf(board) {
    if (!board || !board.width || !board.previewWidth) return 1;
    var ratio = Number(board.previewWidth) / Number(board.width);
    if (!isFinite(ratio) || ratio < 1) return 1;
    return Math.min(3, ratio);
  }

  function activeLanhuBoard() {
    if (!state.specMode) return null;
    var active = activeBoard();
    var design = active && active.designId ? state.designs[active.designId] : null;
    if (!design || design.format !== "lanhu" || !design.artboards) return null;
    return design.artboards[active.artIndex] || null;
  }

  function activeLanhuRatio() {
    var board = activeLanhuBoard();
    return board ? lanhuRatioOf(board) : 1;
  }

  function activeFigmaBoard() {
    if (!state.specMode) return null;
    var active = activeBoard();
    var design = active && active.designId ? state.designs[active.designId] : null;
    if (!design || design.format !== "figma" || !design.artboards) return null;
    return design.artboards[active.artIndex] || null;
  }

  function zoomLabel(z) {
    var value = z == null ? state.zoom : z;
    return Math.max(0.01, value / activeLanhuRatio());
  }

  function updateZoomLabels() {
    var text = Math.round(zoomLabel() * 100) + "%";
    if ($("pjZoomNum")) $("pjZoomNum").textContent = text;
    if ($("pjSpZoomNum")) $("pjSpZoomNum").textContent = text;
    var quality = $("pjSpQuality");
    var textMode = $("pjSpTextMode");
    var board = state.specMode ? activeLanhuBoard() : null;
    if (quality) {
      if (board && board.previewUrl) {
        quality.hidden = false;
        quality.textContent = board.__hdPreview ? "原图" : "加载原图…";
        quality.classList.toggle("is-hd", Boolean(board.__hdPreview));
      } else {
        var figma = activeFigmaBoard();
        if (figma) {
          var ratio = figma.previewWidth && figma.width ? figma.previewWidth / figma.width : 0;
          var progress = figma.__figmaProgress;
          var percent = progress && progress.total ? Math.min(99, Math.round((progress.downloaded || 0) / progress.total * 100)) : 0;
          var loadingText = progress && progress.phase === "api" ? "生成高清…" : percent ? "加载高清 " + percent + "%" : "加载高清…";
          quality.hidden = false;
          quality.textContent = figma.previewVector ? "矢量" :
            figma.__figmaLoading ? loadingText :
              ratio >= 3 ? "4x 位图" : ratio >= 1.8 ? "2x 位图" : "1x 预览";
          quality.classList.toggle("is-hd", Boolean(figma.previewVector) || ratio >= 2);
        } else {
          quality.hidden = true;
        }
      }
    }
    if (textMode) {
      if (board) {
        textMode.hidden = false;
        textMode.textContent = board.textSharp ? "矢量文字" : "位图文字";
        textMode.classList.toggle("is-hd", Boolean(board.textSharp));
      } else {
        textMode.hidden = true;
      }
    }
  }

  /* Lanhu stops at 200% of the board picture. In design pixels that is
     2 * ratio (ratio is 1 for a 1x cover, 2 for a 2x cover). */
  function canvasClarityLimit() {
    var limit = 4;
    Object.keys(state.designs).forEach(function (id) {
      var design = state.designs[id] || {};
      (design.artboards || []).forEach(function (board) {
        if (!board || !board.previewSrc || !board.previewWidth || !board.width) return;
        /* Figma boards can be re-rendered at a higher scale on demand. */
        if (board.figmaId) return;
        limit = Math.min(limit, Math.max(2, 2 * lanhuRatioOf(board)));
      });
    });
    return Math.round(limit * 100) / 100;
  }

  function clarityZoomLimit() {
    /* In the annotation page one board owns the screen, so use that board's
       own cover ratio; in the canvas fall back to the strictest board loaded. */
    if (state.specMode) {
      var board = activeLanhuBoard();
      if (board) {
        /* Native layer rendering stays sharp past the picture itself; the cap
           still matches Lanhu's 200%. */
        return Math.round(Math.max(2, 2 * lanhuRatioOf(board)) * 100) / 100;
      }
      var active = activeBoard();
      var design = active && active.designId ? state.designs[active.designId] : null;
      var artboard = design && design.artboards ? design.artboards[active.artIndex] : null;
      if (artboard && artboard.previewVector) return 8;
      if (artboard && artboard.figmaId) {
        /* A Figma PNG is 4x at best (and less when maxDim shrinks a tall
           board). One source pixel per device pixel is the real limit; going
           past it only blows up the bitmap. */
        var ratio = artboard.previewWidth && artboard.width ? artboard.previewWidth / artboard.width : 0;
        var dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
        if (!ratio || ratio < 2) return 4;
        return Math.round(Math.max(1, Math.min(8, ratio / dpr)) * 100) / 100;
      }
    }
    if (!state.specMode) {
      var center = centerBoardAt();
      var centerDesign = center && center.designId ? state.designs[center.designId] : null;
      var centerBoard = centerDesign && centerDesign.artboards ? centerDesign.artboards[center.artIndex] : null;
      if (centerBoard && centerBoard.previewVector) return 8;
    }
    return state.clarityLimit || 4;
  }

  /* Figma renders boards at 1x during import; when a board is zoomed past
     that resolution, fetch a 4x render of just this board and swap it in. */
  var figmaHiTimer = 0;
  var figmaHiBusy = {};

  function centerBoardAt() {
    var canvas = $("pjCanvas");
    if (!canvas) return null;
    var rect = canvas.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var best = null;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-screen[data-design]"), function (screen) {
      var box = visualRect(screen);
      if (box.width < 1 || box.height < 1) return;
      var dx = Math.max(box.left - cx, 0, cx - box.right);
      var dy = Math.max(box.top - cy, 0, cy - box.bottom);
      var distance = dx * dx + dy * dy;
      if (cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom) distance = -1;
      if (!best || distance < best.distance) {
        best = {
          distance: distance,
          designId: screen.getAttribute("data-design"),
          artIndex: Number(screen.getAttribute("data-artboard"))
        };
      }
    });
    return best;
  }

  function scheduleFigmaHiRes() {
    if (!state.specMode && !centerBoardAt()) return;
    if (figmaHiTimer) window.clearTimeout(figmaHiTimer);
    figmaHiTimer = window.setTimeout(function () {
      figmaHiTimer = 0;
      upgradeFigmaPreview(null, null, Boolean(state.specMode));
    }, 420);
  }

  async function upgradeFigmaPreview(designId, artIndex, force, minScale, quiet) {
    if (!window.FIGURL || !window.FIGURL.renderBoardImage) {
      return;
    }
    var design = null;
    var board = null;
    if (designId != null && artIndex != null) {
      design = state.designs[designId];
      board = design && design.artboards ? design.artboards[artIndex] : null;
    } else if (state.specMode) {
      var active = activeBoard();
      design = active && active.designId ? state.designs[active.designId] : null;
      board = design && design.artboards ? design.artboards[active.artIndex] : null;
      artIndex = active ? active.artIndex : null;
    } else {
      var center = centerBoardAt();
      if (!center) return;
      design = state.designs[center.designId];
      board = design && design.artboards ? design.artboards[center.artIndex] : null;
      artIndex = center.artIndex;
    }
    if (!board || !design || !board.figmaId || !design.figma) {
      return;
    }
    if (board.previewVector) {
      return;
    }
    /* Match the physical pixels the screen will show: on a 2x display even
       100% needs a 2x render, and zooming raises the requirement. */
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var needScale = Math.min(4, Math.max(1, Math.ceil(state.zoom * dpr)));
    /* Opening the annotation page should show a better picture immediately.
       Fetch 2x first (small and fast); 3x/4x follows only when zoom needs it. */
    if (force) needScale = Math.max(needScale, 2);
    if (minScale) needScale = Math.max(needScale, Math.min(4, minScale));
    if ((board.__figmaHdScale || 0) >= needScale ||
      (board.__figmaHdFailedAt && Date.now() - board.__figmaHdFailedAt < 60000)) {
      return;
    }
    var needed = board.width * needScale;
    if (board.previewWidth && board.previewWidth >= needed * 0.9) {
      board.__figmaHdScale = Math.max(board.__figmaHdScale || 0, board.previewWidth / board.width);
      return;
    }
    if (!quiet) {
      board.__figmaLoading = true;
      updateZoomLabels();
    }
    var key = design.id + ":" + artIndex;
    if (figmaHiBusy[key]) {
      return;
    }
    var token = savedFigmaToken();
    if (!token) {
      if (!quiet && !board.__hiResTokenHint) {
        board.__hiResTokenHint = true;
        toast("放大需要 Figma 高清画板；请先在导入弹窗里保存一次访问令牌");
      }
      return;
    }
    var link = {
      key: design.figma.key,
      branch: design.figma.branch || "",
      nodeId: design.figma.nodeId || ""
    };
    figmaHiBusy[key] = true;
    try {
      var applyPicture = function (picture, vector) {
        /* A vector board must not be replaced by a later PNG response. */
        if (board.previewVector && !vector) return;
        if (!board.__basePreview) {
          board.__basePreview = {
            src: board.previewSrc,
            width: board.previewWidth,
            height: board.previewHeight
          };
        }
        if (board.__rasterRevoke) board.__rasterRevoke();
        if (board.__vectorRevoke) board.__vectorRevoke();
        board.previewSrc = picture.src;
        board.previewVector = Boolean(vector);
        board.previewWidth = picture.width || board.width * needScale;
        board.previewHeight = picture.height || board.height * needScale;
        board.__figmaHdScale = board.width ? board.previewWidth / board.width : 0;
        board.__figmaHdFailedAt = 0;
        board.__figmaLoading = false;
        board.__figmaProgress = null;
        board.__rasterRevoke = picture.revoke || null;
        board.__vectorRevoke = null;
        board.__figmaVector = false;
        state.clarityLimit = canvasClarityLimit();
        rememberFigmaHighRes(board, key);
        /* Never leave the viewer above what this picture can actually show:
           on a 2x screen a 4x PNG stops being pixel-perfect at 200%. */
        if (state.specMode) {
          var current = activeBoard();
          if (current && current.designId === design.id && current.artIndex === artIndex) {
            var limit = clarityZoomLimit();
            if (state.zoom > limit + 0.001) {
              state.zoom = limit;
              toast("已到这张 Figma 画板的原图清晰度上限（" + Math.round(limit * 100) + "%）");
            }
          }
        }
        renderCanvas();
        applyTransform();
        if (!vector && !quiet && board.__figmaHdScale < 4) {
          window.setTimeout(function () {
            upgradeFigmaPreview(design.id, artIndex, false, 4, true);
          }, 2500);
        }
        if (!vector && board.__figmaHdScale >= 4 && !board.__figma4xHint) {
          board.__figma4xHint = true;
          toast("已升级到 4x 高清图");
        }
      };
      /* Figma's SVG export can take tens of seconds on complex boards and
         used to leave the 1x preview on screen. A 3x/4x PNG arrives in a few
         seconds and is 1:1 at 400%, so it is the reliable visual. */
      var picture = null;
      try {
        picture = await window.FIGURL.renderBoardImage(link, board.figmaId, token, {
          scale: needScale,
          maxDim: 6000,
          onProgress: function (progress) {
            if (quiet) return;
            board.__figmaProgress = progress;
            updateZoomLabels();
          }
        });
      } catch (error) {
        picture = null;
      }
      if (!picture || !picture.src) {
        board.__figmaHdFailedAt = Date.now();
        board.__figmaLoading = false;
        board.__figmaProgress = null;
        updateZoomLabels();
        if (!quiet) window.setTimeout(scheduleFigmaVector, 800);
        return;
      }
      applyPicture(picture, false);
    } catch (error) {
      board.__figmaHdFailedAt = Date.now();
      board.__figmaLoading = false;
      board.__figmaProgress = null;
      updateZoomLabels();
      if (!quiet && !board.__hiResErrorHint) {
        board.__hiResErrorHint = true;
        toast("Figma 高清画板读取失败：" + ((error && error.message) || "未知原因"));
      }
      if (!quiet) window.setTimeout(scheduleFigmaVector, 800);
    } finally {
      figmaHiBusy[key] = false;
    }
  }

  /* The 4x PNG is still a bitmap: on a 2x screen it stops being pixel-perfect
     at 200%. Figma's own SVG export is vector (text is outlined, instances and
     images are resolved by Figma), so for the board being inspected fetch it
     lazily and let the browser rasterize it at any zoom. */
  var figmaVectorBusy = {};
  var figmaCacheOrder = [];

  /* Keep at most two high-resolution Figma boards in memory. Revoking their
     blob URLs matters: a single 4x raster or a 12 MB SVG is otherwise held by
     both the board and the asset key map forever. */
  function releaseFigmaHighRes(board) {
    if (!board) return;
    if (board.__vectorRevoke) board.__vectorRevoke();
    if (board.__rasterRevoke) board.__rasterRevoke();
    if (board.__basePreview) {
      board.previewSrc = board.__basePreview.src;
      board.previewWidth = board.__basePreview.width;
      board.previewHeight = board.__basePreview.height;
    }
    board.previewVector = false;
    board.__vectorRevoke = null;
    board.__rasterRevoke = null;
    board.__figmaHdScale = 0;
    board.__figmaVectorTried = false;
    board.__figmaVectorLoading = false;
    board.__figmaLoading = false;
    board.__figmaProgress = null;
    delete board.__basePreview;
    delete board.__rasterPreview;
  }

  function rememberFigmaHighRes(board, key) {
    if (!board) return;
    figmaCacheOrder = figmaCacheOrder.filter(function (entry) { return entry.board !== board; });
    figmaCacheOrder.push({ board: board, key: key });
    while (figmaCacheOrder.length > 2) {
      var old = figmaCacheOrder.shift();
      if (!old || old.board === board) continue;
      releaseFigmaHighRes(old.board);
    }
  }

  function scheduleFigmaVector() {
    if (!state.specMode) return;
    var active = activeBoard();
    var design = active && active.designId ? state.designs[active.designId] : null;
    var board = design && design.artboards ? design.artboards[active.artIndex] : null;
    if (!board || !board.figmaId || !design.figma || board.previewVector || board.__figmaVectorTried) return;
    var token = savedFigmaToken();
    if (!token) return;
    var key = design.id + ":" + active.artIndex;
    if (figmaVectorBusy[key]) return;
    board.__figmaVectorTried = true;
    board.__figmaVectorLoading = true;
    updateZoomLabels();
    figmaVectorBusy[key] = true;
    var link = {
      key: design.figma.key,
      branch: design.figma.branch || "",
      nodeId: design.figma.nodeId || ""
    };
    window.FIGURL.renderBoardSvg(link, board.figmaId, token, { width: board.width, height: board.height })
      .then(function (picture) {
        figmaVectorBusy[key] = false;
        board.__figmaVectorLoading = false;
        updateZoomLabels();
        if (!picture || !picture.src) return;
        if (!board.__basePreview) {
          board.__basePreview = {
            src: board.previewSrc,
            width: board.previewWidth,
            height: board.previewHeight
          };
        }
        if (board.__rasterRevoke) board.__rasterRevoke();
        if (board.__vectorRevoke) board.__vectorRevoke();
        board.previewSrc = picture.src;
        board.previewVector = true;
        board.previewWidth = board.width;
        board.previewHeight = board.height;
        board.__vectorRevoke = picture.revoke || null;
        board.__rasterRevoke = null;
        board.__figmaVector = true;
        state.clarityLimit = canvasClarityLimit();
        rememberFigmaHighRes(board, key);
        if (!state.__figmaVectorHint) {
          state.__figmaVectorHint = true;
          toast("已加载 Figma 矢量画板：可放大到 800%");
        }
        var now = activeBoard();
        if (state.specMode && now && now.designId === design.id && now.artIndex === active.artIndex) {
          renderCanvas();
          applyTransform();
        }
      })
      .catch(function () {
        figmaVectorBusy[key] = false;
        board.__figmaVectorLoading = false;
        board.__figmaVectorTried = false;
        updateZoomLabels();
      });
  }

  /* Lanhu's board picture is the only complete render: many designs bake
     photos, icons and even labels into it. But its letters turn soft as soon
     as the picture is enlarged. The annotation view therefore keeps the
     picture and, past the picture's natural sharpness, redraws only the text
     layers on top with the colour sampled behind them. That is the same model
     as Lanhu's own annotation page: raster artwork, real text.
     Lanhu calls the picture's natural size 100%; on a 2x screen a 2x board is
     already at one picture pixel per screen pixel at picture 100%. */
  var lanhuTextTimer = 0;
  var lanhuTextBusy = {};

  function activeLanhuArtboard() {
    var active = activeBoard();
    var design = active && active.designId ? state.designs[active.designId] : null;
    if (!design || design.format !== "lanhu" || !design.artboards) return null;
    var board = design.artboards[active.artIndex];
    if (!board) return null;
    return { design: design, board: board, active: active };
  }


  function scheduleLanhuTextMode() {
    if (lanhuTextTimer) window.clearTimeout(lanhuTextTimer);
    lanhuTextTimer = window.setTimeout(function () {
      lanhuTextTimer = 0;
      updateLanhuTextMode();
    }, 320);
  }

  var lanhuPreviewImages = {};

  function loadLanhuPreview(board) {
    if (lanhuPreviewImages[board.id]) return Promise.resolve(lanhuPreviewImages[board.id]);
    if (!board.previewSrc) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        lanhuPreviewImages[board.id] = img;
        resolve(img);
      };
      img.onerror = function () { resolve(null); };
      img.src = board.previewSrc;
    });
  }

  /* The colour most of a text box is painted with. Glyphs are the minority, so
     the mode is the card / page colour behind them. Text over a photo has no
     such colour: it stays in the picture, which is exactly what Lanhu does.
     The ring just outside the box wins when it is flat: it is the card colour,
     so the repainted patch cannot show as a slightly different band. */
  function colorMode(data, width, height, rect, step) {
    var counts = {};
    var total = 0;
    for (var y = rect[1]; y < rect[3]; y += step) {
      for (var x = rect[0]; x < rect[2]; x += step) {
        var i = (y * width + x) * 4;
        var key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        counts[key] = (counts[key] || 0) + 1;
        total += 1;
      }
    }
    if (!total) return null;
    var best = 0;
    var bestKey = 0;
    Object.keys(counts).forEach(function (key) {
      if (counts[key] > best) {
        best = counts[key];
        bestKey = Number(key);
      }
    });
    var rr = (bestKey >> 16) & 255;
    var gg = (bestKey >> 8) & 255;
    var bb = bestKey & 255;
    return { color: "rgb(" + rr + "," + gg + "," + bb + ")", share: best / total, total: total };
  }

  function dominantTextColor(data, width, height, layer, ratio) {
    var sx = Math.max(0, Math.round(layer.x * ratio));
    var sy = Math.max(0, Math.round(layer.y * ratio));
    var ex = Math.min(width, Math.round((layer.x + layer.w) * ratio));
    var ey = Math.min(height, Math.round((layer.y + layer.h) * ratio));
    var sw = ex - sx;
    var sh = ey - sy;
    if (sw < 3 || sh < 3) return "";
    var step = Math.max(1, Math.round(Math.sqrt((sw * sh) / 6000)));
    var pad = Math.max(1, Math.round(2 * ratio));
    var left = Math.max(0, sx - pad);
    var top = Math.max(0, sy - pad);
    var right = Math.min(width, ex + pad);
    var bottom = Math.min(height, ey + pad);
    var ring = colorMode(data, width, height, [left, top, right, sy], step);
    var ringBottom = colorMode(data, width, height, [left, ey, right, bottom], step);
    var outside = ring && ringBottom && ring.color === ringBottom.color && ring.share > 0.6 && ringBottom.share > 0.6
      ? { color: ring.color, share: Math.min(ring.share, ringBottom.share), total: ring.total + ringBottom.total }
      : null;
    if (outside && outside.total >= 30) return outside.color;
    var inside = colorMode(data, width, height, [sx, sy, ex, ey], step);
    if (inside && inside.share >= 0.5) return inside.color;
    return "";
  }

  function sampleTextBackgrounds(board) {
    return loadLanhuPreview(board).then(function (img) {
      if (!img || !img.naturalWidth) return 0;
      var ratio = board.previewWidth && board.width ? board.previewWidth / board.width : 1;
      var canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      var context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return 0;
      context.drawImage(img, 0, 0);
      var data;
      try {
        data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      } catch (error) {
        return 0;
      }
      var found = 0;
      (board.layers || []).forEach(function (layer) {
        if (layer.kind !== "text" || !layer.text || layer.textSrc) return;
        /* Only single-line labels: their box, font size and wrap points match
           the picture closely, so the repaint is invisible. Paragraphs reflow
           differently and would show as a band, so they stay in the picture. */
        if (layer.text.clamp) return;
        if (layer.rotate) return;
        if (layer.blend) return;
        if (layer.opacity != null && layer.opacity < 0.95) return;
        var content = String(layer.text.content || "");
        var lines = content.split("\n");
        /* Explicit line breaks are safe: the native text keeps the same lines.
           Auto-wrapped paragraphs (one long line) are not, because a different
           font can reflow them; those stay in the picture. */
        if (lines.length < 2 && layer.h > layer.text.size * 1.9) return;
        if (lines.length > 1 && layer.h < layer.text.size * 0.8 * lines.length) return;
        var color = dominantTextColor(data, canvas.width, canvas.height, layer, ratio);
        if (color) {
          layer.textBg = color;
          found += 1;
        } else {
          delete layer.textBg;
        }
      });
      return found;
    });
  }

  function updateLanhuTextMode() {
    if (!state.specMode) {
      if (state.__lanhuTextBoard) {
        state.__lanhuTextBoard.textSharp = false;
        state.__lanhuTextBoard = null;
      }
      return;
    }
    var found = activeLanhuArtboard();
    if (!found) return;
    var board = found.board;
    if (state.__lanhuTextBoard && state.__lanhuTextBoard !== board) {
      state.__lanhuTextBoard.textSharp = false;
      state.__lanhuTextBoard = null;
    }
    var want = true;
    if (!want) {
      if (board.textSharp) {
        board.textSharp = false;
        renderCanvas();
        applyTransform();
      }
      return;
    }
    if (board.textSharp) return;
    var key = found.design.id + ":" + found.active.artIndex;
    if (lanhuTextBusy[key]) return;
    lanhuTextBusy[key] = true;
    sampleTextBackgrounds(board).then(function (count) {
      lanhuTextBusy[key] = false;
      if (!count) return;
      /* The user may have opened another board while the picture was being
         sampled; only switch if text is still wanted. */
      if (!state.specMode || activeLanhuBoard() !== board) return;
      if (state.__lanhuTextBoard && state.__lanhuTextBoard !== board) {
        state.__lanhuTextBoard.textSharp = false;
      }
      state.__lanhuTextBoard = board;
      board.textSharp = true;
      if (!state.__lanhuTextHint) {
        state.__lanhuTextHint = true;
        toast("已启用高清文字：标题和标签为矢量，图片仍用蓝湖原图");
      }
      renderCanvas();
      applyTransform();
    }).catch(function () {
      lanhuTextBusy[key] = false;
    });
  }

  function fit() {
    var frame = $("pjZoom").firstElementChild;
    if (!frame) return;
    var canvas = $("pjCanvas");
    var vw = canvas.clientWidth;
    var vh = canvas.clientHeight;
    var w = frame.offsetWidth;
    var h = frame.offsetHeight;
    var padLeft;
    var padRight;
    var padTop;
    var padBottom;
    if (state.specMode) {
      var compact = window.innerWidth < 768;
      var listShown = compact ? false : !$("projectPage").classList.contains("pj-spec-nolist");
      if (state.specView === "code") {
        /* the reference column: the board fills it, its captions sit above and below */
        codeMeasureHead();
        padLeft = 16;
        padRight = 16;
        padTop = 12;
        padBottom = 12;
      } else {
        padLeft = compact ? 24 : (listShown && vw < 1100 ? 264 : 64);
        padRight = compact ? 24 : 64;
        /* room above the board for its title; on a phone it must also clear the page-list button */
        padTop = compact ? 86 : 78;
        padBottom = compact ? 40 : 70;
      }
    } else if (vw >= 1100) {
      padLeft = state.treeMini ? 110 : 300;
      padRight = 100;
      padTop = 88;
      padBottom = 104;
    } else if (vw > 900) {
      padLeft = state.treeMini ? 90 : 280;
      padRight = 40;
      padTop = 88;
      padBottom = 104;
    } else {
      padLeft = 28;
      padRight = 28;
      padTop = vw < 768 ? 58 : 88;
      padBottom = vw < 768 ? 82 : 104;
    }
    var avail = vw - padLeft - padRight;
    var z = Math.min(1, avail / w, (vh - padTop - padBottom) / h);
    z = Math.max(0.06, z);
    state.zoom = z;
    state.panX = padLeft + (avail - w * z) / 2;
    state.panY = padTop + Math.max(0, (vh - padTop - padBottom - h * z) / 2);
    applyTransform();
    /* The zoom just changed: decide the visible board set with the final
       layout instead of the previous group's zoom. */
    virtualizeBoards();
  }

  function setZoom(z, cx, cy) {
    var canvas = $("pjCanvas");
    var rect = canvas.getBoundingClientRect();
    var mx = (cx == null ? rect.left + rect.width / 2 : cx) - rect.left;
    var my = (cy == null ? rect.top + rect.height / 2 : cy) - rect.top;
    var wanted = z;
    var limit = clarityZoomLimit();
    z = Math.max(0.06, Math.min(limit, z));
    if (wanted > limit + 0.001) {
      var now = Date.now();
      if (!state.zoomLimitHint || now - state.zoomLimitHint > 4000) {
        state.zoomLimitHint = now;
        toast("已到这张设计图的原图清晰度上限（" + Math.round(zoomLabel(limit) * 100) + "%），再放大只会变模糊");
        var figmaBoard = state.specMode ? activeFigmaBoard() : null;
        if (figmaBoard && !figmaBoard.previewVector) window.setTimeout(scheduleFigmaVector, 300);
      }
    }
    var worldX = (mx - state.panX) / state.zoom;
    var worldY = (my - state.panY) / state.zoom;
    state.zoom = z;
    state.panX = mx - worldX * z;
    state.panY = my - worldY * z;
    applyTransform();
    scheduleFigmaHiRes();
    scheduleLanhuTextMode();
  }

  function toggleFull() {
    state.full = !state.full;
    if (state.full) hideShiftTip();
    $("projectPage").classList.toggle("pj-fullscreen", state.full);
    $("pjExitFull").hidden = !state.full;
    $("pjFullBtn").classList.toggle("is-active", state.full);
    window.setTimeout(fit, 40);
  }

  /* ---------------------------- comments ----------------------------- */

  function commentPoint(screen, clientX, clientY) {
    var rect = visualRect(screen);
    return {
      x: Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(2, Math.min(98, ((clientY - rect.top) / rect.height) * 100))
    };
  }

  function commentAuthorName() {
    var status = window.YTCloud && window.YTCloud.status ? window.YTCloud.status() : null;
    var user = status && status.user;
    return (user && (user.name || user.account)) || commentSelfAccount() || collabName();
  }

  function commentUserId() {
    var status = window.YTCloud && window.YTCloud.status ? window.YTCloud.status() : null;
    return (status && status.user && status.user.id) || "";
  }

  function commentSelfAccount() {
    try {
      return window.localStorage.getItem("yt_cloud_account") || "";
    } catch (error) {
      return "";
    }
  }

  function loadCommentMembers() {
    if (state.commentMembers) return Promise.resolve(state.commentMembers);
    if (!window.YTCloud || !window.YTCloud.status().online) return Promise.resolve([]);
    return window.YTCloud.getProject(state.pid).then(function (project) {
      if (!project || !project.teamId) return [];
      return window.YTCloud.teamMembers(project.teamId);
    }).then(function (members) {
      state.commentMembers = (members || []).filter(Boolean);
      return state.commentMembers;
    }).catch(function () {
      state.commentMembers = [];
      return state.commentMembers;
    });
  }

  function loadReviewMembers() {
    if (!window.YTCloud || !window.YTCloud.projectMembers || !state.pid) return Promise.resolve([]);
    return window.YTCloud.projectMembers(state.pid).then(function (payload) {
      return (payload && payload.members ? payload.members : []).filter(Boolean);
    }).catch(function () {
      return [];
    });
  }

  function mentionQuery() {
    var text = $("pjCommentText");
    var caret = text.selectionStart == null ? text.value.length : text.selectionStart;
    var before = text.value.slice(0, caret);
    var match = before.match(/(?:^|[\s(])@([^\s@]*)$/);
    if (!match) return null;
    return {
      start: caret - match[1].length - 1,
      end: caret,
      query: match[1].toLowerCase()
    };
  }

  function updateMentionMenu() {
    var menu = $("pjCommentMentions");
    var info = mentionQuery();
    if (!info) {
      menu.hidden = true;
      state.commentMention = null;
      return;
    }
    loadCommentMembers().then(function (members) {
      if (!menu || $("pjCommentPop").hidden) return;
      var query = info.query;
      var selfId = commentUserId();
      var selfAccount = commentSelfAccount();
      var matches = (members || []).filter(function (member) {
        if (!member) return false;
        if (selfId && member.userId === selfId) return false;
        if (selfAccount && String(member.account || "") === selfAccount) return false;
        return !query ||
          String(member.name || "").toLowerCase().indexOf(query) > -1 ||
          String(member.account || "").toLowerCase().indexOf(query) > -1;
      }).slice(0, 6);
      if (!matches.length) {
        menu.hidden = true;
        state.commentMention = null;
        return;
      }
      state.commentMention = info;
      menu.innerHTML = matches.map(function (member) {
        var label = member.name || member.account;
        return '<button type="button" data-comment-mention="' + esc(member.account || label) + '" data-mention-name="' + esc(label) + '">' +
          '<span class="pj-comment-mention-avatar">' + esc(collabInitial(label)) + "</span>" +
          "<span>" + esc(label) + "</span><span>" + esc(member.account || "") + "</span></button>";
      }).join("");
      menu.hidden = false;
    });
  }

  function applyMention(account, name) {
    var info = state.commentMention;
    if (!info) return;
    var text = $("pjCommentText");
    var value = text.value;
    text.value = value.slice(0, info.start) + "@" + name + " " + value.slice(info.end);
    var caret = info.start + name.length + 2;
    text.focus();
    text.setSelectionRange(caret, caret);
    state.commentMention = null;
    $("pjCommentMentions").hidden = true;
  }

  function mentionedAccounts(text) {
    var selfId = commentUserId();
    var selfAccount = commentSelfAccount();
    return (state.commentMembers || []).filter(function (member) {
      if (!member || (selfId && member.userId === selfId)) return false;
      if (selfAccount && String(member.account || "") === selfAccount) return false;
      var name = member.name ? "@" + member.name : "";
      var account = member.account ? "@" + member.account : "";
      return (name && text.indexOf(name) > -1) || (account && text.indexOf(account) > -1);
    }).map(function (member) {
      return member.account || member.name;
    });
  }

  function commentTime(value) {
    if (!value) return "刚刚";
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value);
    var now = new Date();
    if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
      return "今天 " + (date.getHours() < 10 ? "0" : "") + date.getHours() + ":" + (date.getMinutes() < 10 ? "0" : "") + date.getMinutes();
    }
    return (date.getMonth() + 1) + "月" + date.getDate() + "日 " +
      (date.getHours() < 10 ? "0" : "") + date.getHours() + ":" + (date.getMinutes() < 10 ? "0" : "") + date.getMinutes();
  }

  /* A teammate's comment arrives on the live channel; reload the server copy
     so everyone ends up with the same comment id and no duplicates. */
  function refreshServerComments(pid) {
    if (!pid || state.pid !== pid) return Promise.resolve();
    state.commentsLoadedPid = "";
    return loadServerComments(pid).then(function () {
      refreshDeliveryBoardIfOpen();
    });
  }

  /* The delivery board renders a snapshot of checker/comment counts. When a
     teammate approves a comment or saves a version while it is open, rebuild
     that snapshot instead of leaving stale numbers on screen. */
  function refreshDeliveryBoardIfOpen() {
    if (!$("pjDeliveryBoard") || $("pjDeliveryBoard").hidden) return;
    deliveryBoardState.rows = deliveryBoardRows();
    renderDeliveryBoard();
  }

  function commentList(boardKey) {
    ensureComments();
    return state.comments[state.pid][boardKey] || (state.comments[state.pid][boardKey] = []);
  }

  function findComment(boardKey, id) {
    return commentList(boardKey).filter(function (comment) { return comment.id === id; })[0] || null;
  }

  function commentRootOf(comment) {
    if (!comment) return null;
    var current = comment;
    var guard = 0;
    while (current && current.parentId && guard < 8) {
      var parent = findComment(current.boardKey, current.parentId);
      if (!parent) break;
      current = parent;
      guard += 1;
    }
    return current;
  }

  function isOwnComment(comment) {
    if (!comment) return false;
    var userId = commentUserId();
    if (userId && comment.userId) return comment.userId === userId;
    return comment.author === commentAuthorName();
  }

  function approvalLocalKey(pid) {
    return "yt_project_approval_" + pid;
  }

  function readLocalApproval(pid) {
    try {
      return window.localStorage.getItem(approvalLocalKey(pid)) === "1";
    } catch (error) {
      return false;
    }
  }

  function applyApprovalEnabled(value) {
    state.approvalEnabled = Boolean(value);
    if (state.project) state.project.approvalEnabled = state.approvalEnabled;
    if ($("pjCommentReview")) $("pjCommentReview").hidden = !state.approvalEnabled;
    if (!$("pjCommentPop").hidden) renderCommentThread();
  }

  function loadProjectApproval(pid) {
    applyApprovalEnabled(readLocalApproval(pid));
    if (!window.YTCloud || !window.YTCloud.getProject) return;
    var status = window.YTCloud.status ? window.YTCloud.status() : null;
    if (!status || !status.online) {
      if ((state.approvalRetry || 0) < 8) {
        state.approvalRetry = (state.approvalRetry || 0) + 1;
        window.setTimeout(function () {
          if (state.pid === pid) loadProjectApproval(pid);
        }, 1200);
      }
      return;
    }
    window.YTCloud.getProject(pid).then(function (project) {
      if (!project || state.pid !== pid) return;
      state.approvalRetry = 0;
      applyApprovalEnabled(Boolean(project.approvalEnabled));
    }).catch(function () { /* keep the local default */ });
  }

  function commentMessageHtml(comment, root) {
    var own = isOwnComment(comment);
    var status = comment.status || (comment.resolved ? "resolved" : "open");
    var approval = state.approvalEnabled;
    if (!approval && status !== "open") status = "resolved";
    var statusLabel = status === "approved" ? "已通过" : status === "resolved" ? "已解决" : "待处理";
    return '<div class="pj-comment-msg' + (root ? " is-root" : " is-reply") + (comment.resolved ? " is-resolved" : "") +
      '" data-comment-msg="' + esc(comment.id) + '">' +
      '<span class="pj-comment-avatar">' + esc(collabInitial(comment.author)) + "</span>" +
      '<div class="pj-comment-msg-main"><div class="pj-comment-msg-meta"><b>' + esc(comment.author || "成员") + "</b><time>" +
      esc(comment.time || commentTime(comment.createdAt)) + "</time>" +
      (root ? '<span class="pj-comment-status is-' + status + '">' + statusLabel + "</span>" : "") + "</div>" +
      (root && approval && comment.reviewerName ? '<div class="pj-comment-reviewer">验收人：' + esc(comment.reviewerName) + "</div>" : "") +
      '<p class="pj-comment-msg-text">' + esc(comment.text || "") + "</p>" +
      '<div class="pj-comment-msg-actions"><button type="button" data-comment-reply="' + esc(comment.id) + '">回复</button>' +
      (own ? '<button type="button" data-comment-edit="' + esc(comment.id) + '">编辑</button>' : "") +
      "</div></div></div>";
  }

  function renderCommentThread() {
    var thread = $("pjCommentThread");
    if (!thread) return;
    var root = state.commentDraft ? commentRootOf(state.commentDraft) : null;
    if (root) state.commentDraft = root;
    if (!root) {
      thread.innerHTML = "";
      $("pjCommentIndex").textContent = "新评论";
      updateCommentControls();
      return;
    }
    var list = commentList(root.boardKey);
    var replies = list.filter(function (comment) { return comment.parentId === root.id; });
    thread.innerHTML = commentMessageHtml(root, true) + replies.map(function (reply) {
      return commentMessageHtml(reply, false);
    }).join("");
    $("pjCommentIndex").textContent = "评论 · " + (replies.length + 1) + " 条";
    updateCommentControls();
  }

  function updateCommentControls() {
    var root = state.commentDraft ? commentRootOf(state.commentDraft) : null;
    var rootStatus = root ? (root.status || (root.resolved ? "resolved" : "open")) : "open";
    var resolve = $("pjCommentResolve");
    var approve = $("pjCommentApprove");
    var reviewer = $("pjCommentReviewer");
    var review = $("pjCommentReview");
    var pop = $("pjCommentPop");
    if (review) review.hidden = !state.approvalEnabled;
    if (resolve) {
      resolve.hidden = !root;
      if (root) {
        resolve.textContent = rootStatus === "open" ? "解决" : "重新打开";
        resolve.classList.toggle("is-on", rootStatus !== "open");
      }
    }
    if (approve) {
      approve.hidden = !state.approvalEnabled || !root || rootStatus === "approved";
      approve.disabled = !state.approvalEnabled || !root || rootStatus === "approved";
    }
    if (reviewer) {
      var current = root ? root.reviewerId : state.commentReviewer;
      loadReviewMembers().then(function (members) {
        if (!$("pjCommentPop") || $("pjCommentPop").hidden) return;
        var now = root ? root.reviewerId : state.commentReviewer;
        var html = '<option value="">未指定验收人</option>' + (members || []).map(function (member) {
          return '<option value="' + esc(member.userId) + '">' + esc(member.name || member.account || "成员") + "</option>";
        }).join("");
        reviewer.innerHTML = html;
        reviewer.value = now || "";
        if (reviewer.value !== (now || "")) reviewer.value = "";
      });
    }
    if (pop) pop.classList.toggle("is-resolved", Boolean(root && root.resolved));
    updateCommentContext();
  }

  function updateCommentContext() {
    var context = $("pjCommentContext");
    var label = "";
    if (state.commentEditing) {
      label = "正在编辑评论";
    } else if (state.commentReplyTo) {
      var target = state.commentBoardKey ? findComment(state.commentBoardKey, state.commentReplyTo) : null;
      label = "回复 @" + ((target && target.author) || "成员");
    }
    if (context) {
      context.hidden = !label;
      $("pjCommentContextText").textContent = label;
    }
    var text = $("pjCommentText");
    if (text) {
      text.placeholder = state.commentEditing ? "修改评论…" : state.commentReplyTo ? "回复…" : "写下你的想法…";
    }
    $("pjCommentSend").textContent = state.commentEditing ? "保存" : "发布";
  }

  function openCommentPop(anchor, existing) {
    var pop = $("pjCommentPop");
    var text = $("pjCommentText");
    var root = existing ? commentRootOf(existing) : null;
    state.commentBoardKey = root ? root.boardKey : ((state.pendingComment && state.pendingComment.boardKey) || boardId(state.gi, state.bi));
    state.commentDraft = root;
    state.commentReplyTo = null;
    state.commentEditing = null;
    state.commentMention = null;
    text.value = "";
    text.readOnly = false;
    $("pjCommentMentions").hidden = true;
    $("pjCommentThread").innerHTML = "";
    renderCommentThread();
    updateCommentContext();
    pop.hidden = false;
    loadCommentMembers();

    var rect = visualRect(anchor);
    var width = pop.offsetWidth || 320;
    var height = pop.offsetHeight || 260;
    var left = Math.min(window.innerWidth - width - 16, Math.max(16, rect.right + 8));
    var top = Math.min(window.innerHeight - height - 12, Math.max(60, rect.top - 12));
    pop.style.left = left + "px";
    pop.style.top = top + "px";

    if (!root) window.setTimeout(function () { text.focus(); }, 30);
  }

  function closeCommentPop() {
    $("pjCommentPop").hidden = true;
    state.commentDraft = null;
    state.commentReplyTo = null;
    state.commentEditing = null;
    state.commentBoardKey = "";
    state.commentMention = null;
    $("pjCommentMentions").hidden = true;
  }

  function commentBoardKeyFor(row) {
    var designId = String(row.designId || "");
    var boardIndex = Number(row.boardIndex || 0);
    var groups = state.project.groups || [];
    for (var gi = 0; gi < groups.length; gi += 1) {
      if (groups[gi].virtual) continue;
      for (var bi = 0; bi < groups[gi].boards.length; bi += 1) {
        var board = groups[gi].boards[bi];
        if (String(board.designId || "") === designId && Number(board.artIndex || 0) === boardIndex) {
          return boardId(gi, bi);
        }
      }
    }
    /* Comments saved by older builds used the local board key as designId. */
    if (/^g\d+-b\d+$/.test(designId)) return designId;
    if (/^\d+-\d+$/.test(designId)) {
      var oldParts = designId.split("-");
      return boardId(Number(oldParts[0]), Number(oldParts[1]));
    }
    return "";
  }

  var commentsLoadSeq = 0;

  function loadServerComments(pid) {
    if (!window.YTCloud || !window.YTCloud.listComments) return Promise.resolve();
    if (state.commentsLoadedPid === pid) return Promise.resolve();
    var status = window.YTCloud.status ? window.YTCloud.status() : null;
    if (!status || !status.online) {
      /* The project page opens before the cloud probe finishes; try again a
         few times instead of silently losing the thread history. */
      if (state.commentsRetryCount < 6) {
        state.commentsRetryCount += 1;
        window.setTimeout(function () {
          if (state.pid === pid) loadServerComments(pid);
        }, 1200);
      }
      return Promise.resolve();
    }
    /* Comments are mapped through the design tree. The list request can come
       back before the project/design groups arrive (or while the file group is
       still empty), so wait for real boards instead of dropping every row and
       marking the project as loaded. */
    var hasBoard = Boolean(state.project && (state.project.groups || []).some(function (group) {
      return group && group.boards && group.boards.length;
    }));
    if (!hasBoard) {
      if (state.pid === pid && state.commentsRetryCount < 50) {
        state.commentsRetryCount += 1;
        window.setTimeout(function () {
          if (state.pid === pid) loadServerComments(pid);
        }, 200);
      }
      return Promise.resolve();
    }
    state.commentsLoadedPid = pid;
    var seq = ++commentsLoadSeq;
    return window.YTCloud.listComments(pid).then(function (rows) {
      /* Two live events close together start two reads; an older answer must
         never overwrite the newer statuses it already carried. */
      if (state.pid !== pid || seq !== commentsLoadSeq) return;
      state.commentsRetryCount = 0;
      ensureComments();
      var changed = false;
      (rows || []).forEach(function (row) {
        var key = commentBoardKeyFor(row);
        if (!key) return;
        var list = commentList(key);
        var found = list.filter(function (comment) { return comment.id === row.id; })[0];
        var twinId = "";
        if (!found) {
          /* A peer may already have this comment from the live channel with a
             temporary id. Adopt the server id instead of adding a duplicate. */
          var twin = list.filter(function (comment) {
            return comment.id !== row.id && String(comment.id).indexOf("cmt_") !== 0 &&
              comment.text === (row.body || "") && comment.boardKey === key &&
              Math.abs((Number(comment.x) || 0) - (Number(row.x) || 0)) < 0.01 &&
              Math.abs((Number(comment.y) || 0) - (Number(row.y) || 0)) < 0.01;
          })[0];
          if (twin) {
            twinId = twin.id;
            found = twin;
          }
        }
        var mapped = {
          id: row.id,
          boardKey: key,
          designId: row.designId || "",
          boardIndex: row.boardIndex == null ? 0 : Number(row.boardIndex),
          x: Number(row.x) || 0,
          y: Number(row.y) || 0,
          text: row.body || "",
          author: row.userName || "成员",
          userId: row.userId || "",
          time: commentTime(row.createdAt),
          createdAt: row.createdAt || "",
          parentId: row.parentId || null,
          status: row.status || (row.resolvedAt ? "resolved" : "open"),
          reviewerId: row.reviewerId || null,
          reviewerName: row.reviewerName || "",
          resolved: row.status ? (row.status === "resolved" || row.status === "approved") : Boolean(row.resolvedAt),
          resolvedAt: row.resolvedAt || null,
          resolvedBy: row.resolvedBy || null,
          approvedAt: row.approvedAt || null,
          approvedBy: row.approvedBy || null,
          mentions: row.mentions || []
        };
        if (found) {
          var statusFields = ["text", "status", "resolved", "resolvedAt", "approvedAt", "reviewerId", "designId", "boardIndex"];
          for (var sf = 0; sf < statusFields.length; sf += 1) {
            if (found[statusFields[sf]] !== mapped[statusFields[sf]]) {
              changed = true;
              break;
            }
          }
          Object.assign(found, mapped);
        } else {
          list.push(mapped);
          changed = true;
        }
        if (twinId) {
          list.forEach(function (comment) {
            if (comment.parentId === twinId) comment.parentId = mapped.id;
          });
          changed = true;
        }
      });
      if (changed) {
        persistComments();
        renderCanvas();
        if (!$("pjCommentPop").hidden) renderCommentThread();
        document.dispatchEvent(new CustomEvent("yt-comments", { detail: { pid: pid } }));
      }
    }).catch(function () {
      if (seq === commentsLoadSeq) state.commentsLoadedPid = "";
    });
  }

  function sendComment() {
    var textEl = $("pjCommentText");
    var text = textEl.value.trim();
    if (!text) {
      toast("写点什么再发布吧");
      return;
    }
    var boardKey = state.commentBoardKey || boardCommentKey(state.gi, state.bi);
    var list = commentList(boardKey);
    var board = boardByKey(boardKey);

    if (state.commentEditing) {
      var editing = findComment(boardKey, state.commentEditing);
      if (!editing) {
        state.commentEditing = null;
        updateCommentContext();
        return;
      }
      editing.text = text;
      if (/^cmt_/.test(editing.id) && window.YTCloud && window.YTCloud.status().online) {
        window.YTCloud.updateComment(state.pid, editing.id, { body: text }).catch(function () { /* local edit stays */ });
      }
      state.commentEditing = null;
      state.commentMention = null;
      textEl.value = "";
      $("pjCommentMentions").hidden = true;
      persistComments();
      renderCommentThread();
      renderCanvas();
      if (window.Collab && state.collabReady) {
        window.Collab.publishOp({
          kind: "comment.edit",
          boardKey: boardKey,
          comment: { id: editing.id, text: text }
        });
      }
      toast("评论已更新");
      return;
    }

    var root = state.commentDraft ? commentRootOf(state.commentDraft) : null;
    var replyTarget = state.commentReplyTo ? findComment(boardKey, state.commentReplyTo) : null;
    var parentId = replyTarget ? (replyTarget.parentId || replyTarget.id) : (root ? root.id : null);
    var pos = root || state.pendingComment;
    if (!pos) {
      closeCommentPop();
      return;
    }

    var tempId = "c" + Date.now() + Math.floor(Math.random() * 1000);
    var reviewerSelect = $("pjCommentReviewer");
    var reviewerId = state.approvalEnabled && !parentId && reviewerSelect ? reviewerSelect.value : "";
    var reviewerMember = (state.commentMembers || []).filter(function (member) {
      return member.userId === reviewerId;
    })[0];
    var entry = {
      id: tempId,
      boardKey: boardKey,
      x: pos.x,
      y: pos.y,
      text: text,
      author: commentAuthorName(),
      userId: commentUserId(),
      time: "刚刚",
      createdAt: new Date().toISOString(),
      parentId: parentId,
      status: "open",
      reviewerId: reviewerId || null,
      reviewerName: reviewerMember ? (reviewerMember.name || reviewerMember.account || "") : "",
      resolved: false,
      resolvedAt: null,
      resolvedBy: null,
      approvedAt: null,
      approvedBy: null
    };
    list.push(entry);
    persistComments();
    state.pendingComment = null;
    state.commentReviewer = null;
    textEl.value = "";
    state.commentReplyTo = null;
    state.commentMention = null;
    $("pjCommentMentions").hidden = true;
    updateCommentContext();
    renderCanvas();
    if (root) renderCommentThread();
    else closeCommentPop();

    var designId = board && board.designId ? board.designId : boardKey;
    var boardIndex = board && board.artIndex != null ? board.artIndex : 0;
    var publishComment = function () {
      if (!window.Collab || !state.collabReady) return;
      window.Collab.publishOp({
        kind: "comment.add",
        boardKey: boardKey,
        comment: {
          id: entry.id,
          x: entry.x,
          y: entry.y,
          text: entry.text,
          author: entry.author,
          time: entry.time,
          parentId: entry.parentId,
          status: entry.status || "open",
          reviewerId: entry.reviewerId || null,
          reviewerName: entry.reviewerName || "",
          resolved: false
        }
      });
    };
    if (window.YTCloud && window.YTCloud.status().online) {
      window.YTCloud.addComment(state.pid, {
        body: text,
        x: entry.x,
        y: entry.y,
        designId: designId,
        boardIndex: boardIndex,
        parentId: entry.parentId || undefined,
        reviewerId: parentId ? undefined : (reviewerId || undefined),
        mentions: mentionedAccounts(text)
      }).then(function (saved) {
        if (!saved || !saved.id) {
          publishComment();
          return;
        }
        var oldId = entry.id;
        entry.id = saved.id;
        entry.author = saved.userName || entry.author;
        entry.userId = saved.userId || entry.userId;
        entry.createdAt = saved.createdAt || entry.createdAt;
        entry.time = commentTime(entry.createdAt);
        entry.status = saved.status || entry.status;
        entry.reviewerId = saved.reviewerId || entry.reviewerId;
        entry.reviewerName = saved.reviewerName || entry.reviewerName;
        entry.approvedAt = saved.approvedAt || null;
        entry.approvedBy = saved.approvedBy || null;
        list.forEach(function (comment) {
          if (comment.parentId === oldId) comment.parentId = saved.id;
        });
        if (state.commentDraft && state.commentDraft.id === oldId) state.commentDraft = entry;
        persistComments();
        renderCanvas();
        if (!$("pjCommentPop").hidden) renderCommentThread();
        /* Publish after the server assigned the real id, so other clients show
           the same comment id and do not create a duplicate when they reload. */
        publishComment();
      }).catch(function () {
        publishComment();
      });
    } else {
      publishComment();
    }
    toast(parentId ? "回复已发布" : "评论已发布");
    if (!parentId && window.innerWidth <= 767) setCommentMode(false);
  }

  function setCommentStatus(comment, status) {
    var root = commentRootOf(comment);
    if (!root) return;
    root.status = status;
    root.resolved = status === "resolved" || status === "approved";
    root.resolvedAt = status === "open" ? null : new Date().toISOString();
    root.resolvedBy = status === "open" ? null : commentUserId();
    if (status !== "approved") {
      root.approvedAt = null;
      root.approvedBy = null;
    }
    persistComments();
    renderCanvas();
    renderCommentThread();
    refreshDeliveryBoardIfOpen();
    if (/^cmt_/.test(root.id) && window.YTCloud && window.YTCloud.status().online) {
      window.YTCloud.updateComment(state.pid, root.id, { status: status }).catch(function (error) {
        toast((error && error.message) || "评论状态没有保存成功");
      });
    }
    if (window.Collab && state.collabReady) {
      window.Collab.publishOp({
        kind: "comment.resolve",
        boardKey: root.boardKey,
        comment: { id: root.id, resolved: root.resolved, status: status }
      });
    }
    toast(status === "approved" ? "评论已通过" : status === "resolved" ? "评论已解决" : "评论已重新打开");
  }

  function toggleCommentResolved(comment) {
    var root = commentRootOf(comment);
    if (!root) return;
    var status = root.status || (root.resolved ? "resolved" : "open");
    setCommentStatus(root, status === "open" ? "resolved" : "open");
  }

  function approveComment(comment) {
    if (!state.approvalEnabled) return;
    var root = commentRootOf(comment);
    if (!root) return;
    setCommentStatus(root, "approved");
  }

  function setCommentReviewer(reviewerId) {
    if (!state.approvalEnabled) return;
    var member = (state.commentMembers || []).filter(function (item) {
      return item.userId === reviewerId;
    })[0];
    var root = state.commentDraft ? commentRootOf(state.commentDraft) : null;
    if (!root) {
      state.commentReviewer = reviewerId || null;
      updateCommentControls();
      return;
    }
    root.reviewerId = reviewerId || null;
    root.reviewerName = member ? (member.name || member.account || "") : "";
    persistComments();
    renderCommentThread();
    if (/^cmt_/.test(root.id) && window.YTCloud && window.YTCloud.status().online) {
      window.YTCloud.updateComment(state.pid, root.id, { reviewerId: reviewerId || "" }).catch(function (error) {
        toast((error && error.message) || "验收人没有保存成功");
      });
    }
    toast(reviewerId ? "已指定验收人" : "已取消验收人");
  }

  function boardByKey(key) {
    var match = String(key || "").match(/^g?(\d+)-b?(\d+)$/);
    if (!match) return null;
    var group = state.project && state.project.groups[Number(match[1])];
    return group ? group.boards[Number(match[2])] || null : null;
  }

  function boardForDesign(designId, artboardIndex) {
    if (!designId) return null;
    var groups = state.project && state.project.groups || [];
    for (var gi = 0; gi < groups.length; gi += 1) {
      if (groups[gi].virtual) continue;
      for (var bi = 0; bi < groups[gi].boards.length; bi += 1) {
        var board = groups[gi].boards[bi];
        if (String(board.designId || "") === String(designId) &&
          Number(board.artIndex || 0) === Number(artboardIndex || 0)) {
          return { gi: gi, bi: bi };
        }
      }
    }
    return null;
  }

  function showBoardAt(gi, bi) {
    state.gi = gi;
    state.bi = bi;
    state.openGroups[gi] = true;
    renderTree();
    renderCanvas();
    fit();
  }

  function captureOverviewView() {
    return {
      zoom: state.zoom,
      panX: state.panX,
      panY: state.panY,
      gi: state.gi,
      bi: state.bi,
      folderSelected: state.folderSelected,
      selBoards: Object.assign({}, state.selBoards || {}),
      selAnchor: state.selAnchor ? { gi: state.selAnchor.gi, bi: state.selAnchor.bi } : null,
      openGroups: Object.assign({}, state.openGroups || {}),
      treeMini: state.treeMini
    };
  }

  function projectStageHash(options) {
    options = options || {};
    var meta = projectMeta(state.pid);
    var params = new URLSearchParams();
    if (meta.teamId) params.set("tid", meta.teamId);
    params.set("pid", state.pid);
    if (options.inspect) params.set("inspect", "1");
    if (options.gi != null) params.set("gi", String(options.gi));
    if (options.bi != null) params.set("bi", String(options.bi));
    if (options.designId) params.set("design", options.designId);
    if (options.artboardIndex != null) params.set("artboard", String(options.artboardIndex));
    return "/item/project/stage?" + params.toString();
  }

  function boardDetailHash(gi, bi) {
    var group = state.project.groups[gi];
    var board = group && group.boards[bi];
    return projectStageHash({
      inspect: true,
      gi: gi,
      bi: bi,
      designId: board && board.designId,
      artboardIndex: board && board.artIndex != null ? board.artIndex : bi
    });
  }

  function openBoardDetail(gi, bi) {
    var group = state.project.groups[gi];
    if (!group || !group.boards[bi]) return;
    if (!state.specMode) {
      state.overviewView = captureOverviewView();
    }
    window.location.hash = boardDetailHash(gi, bi);
  }

  function closeBoardDetail() {
    var overview = projectStageHash({});
    if (window.location.hash.replace(/^#/, "") === overview) {
      if (state.specMode) setSpecMode(false, { silent: true });
      return;
    }
    window.location.hash = overview;
  }

  function replaceBoardDetailHash(gi, bi) {
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search + "#" + boardDetailHash(gi, bi));
    } catch (error) {
      window.location.hash = boardDetailHash(gi, bi);
    }
  }

  function toggleBoardDetail() {
    if (state.specMode) closeBoardDetail();
    else openBoardDetail(state.gi, state.bi);
  }

  function focusProjectTarget(options) {
    if (!options) return;
    if (options.designId) {
      var target = boardForDesign(options.designId, options.artboardIndex);
      if (target) showBoardAt(target.gi, target.bi);
    } else if (options.gi != null && options.bi != null) {
      showBoardAt(Number(options.gi), Number(options.bi));
    }
    if (!options.commentId) return;
    var attempts = 12;
    var open = function () {
      var all = state.comments[state.pid] || {};
      var found = null;
      var key = "";
      Object.keys(all).forEach(function (boardKey) {
        if (found) return;
        var row = (all[boardKey] || []).filter(function (item) { return item.id === options.commentId; })[0];
        if (row) {
          found = row;
          key = boardKey;
        }
      });
      if (!found) {
        attempts -= 1;
        if (attempts > 0) window.setTimeout(open, 400);
        return;
      }
      var list = all[key] || [];
      if (found.parentId) {
        found = list.filter(function (item) { return item.id === found.parentId; })[0] || found;
      }
      var parts = String(key).match(/^g?(\d+)-b?(\d+)$/);
      if (parts) showBoardAt(Number(parts[1]), Number(parts[2]));
      window.setTimeout(function () {
        var pin = document.querySelector('.pj-comment-pin[data-comment="' + found.id + '"]');
        if (pin) {
          found.boardKey = key;
          openCommentPop(pin, found);
        } else if (attempts > 0) {
          attempts -= 1;
          window.setTimeout(open, 350);
        }
      }, 180);
    };
    open();
  }

  /* ---------------------------- notifications ------------------------- */

  function notificationText(item) {
    var payload = item.payload || {};
    var who = payload.by || "同事";
    var project = payload.projectName || "项目";
    if (item.kind === "comment.mentioned") {
      return who + " 在「" + project + "」@了你：" + (payload.excerpt || "");
    }
    if (item.kind === "comment.created") {
      return who + " 评论了「" + project + "」：" + (payload.excerpt || "");
    }
    if (item.kind === "comment.review") {
      return who + " 请你验收「" + project + "」的评论：" + (payload.excerpt || "");
    }
    if (item.kind === "comment.approved") {
      return who + " 通过了你在「" + project + "」的评论：" + (payload.excerpt || "");
    }
    if (item.kind === "comment.status") {
      var action = payload.status === "approved" ? "通过了" : payload.status === "resolved" ? "解决了" : "重新打开了";
      return who + " " + action + "「" + project + "」的评论：" + (payload.excerpt || "");
    }
    if (item.kind === "design.saved") {
      return who + " 在「" + project + "」上传了新的设计稿";
    }
    if (item.kind === "version.restored") {
      return who + " 把「" + project + "」恢复到版本 " + (payload.version || "");
    }
    if (item.kind === "webhook.failed") {
      var what = payload.eventLabel || payload.event || "Webhook";
      var status = payload.status ? "HTTP " + payload.status : "发送失败";
      return "「" + project + "」Webhook 连续失败：" + what + " · " + status +
        (payload.attempts ? " · " + payload.attempts + " 次尝试" : "");
    }
    return who + " 有新动态";
  }

  function updateNotificationDots() {
    var show = state.notificationUnread > 0;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-dot"), function (dot) {
      dot.style.display = show ? "" : "none";
    });
  }

  function visibleNotifications() {
    return state.notificationItems.filter(function (item) {
      if (state.notificationFilterRead === "unread" && item.readAt) return false;
      if (state.notificationFilterProject && item.projectId !== state.notificationFilterProject) return false;
      return true;
    });
  }

  function renderNotificationProjects() {
    var select = $("pjNotifyProject");
    if (!select) return;
    var seen = {};
    var projects = [];
    state.notificationItems.forEach(function (item) {
      if (!item.projectId || seen[item.projectId]) return;
      seen[item.projectId] = true;
      projects.push({
        id: item.projectId,
        name: (item.payload && item.payload.projectName) || "项目"
      });
    });
    select.innerHTML = '<option value="">全部项目</option>' + projects.map(function (project) {
      return '<option value="' + esc(project.id) + '">' + esc(project.name) + "</option>";
    }).join("");
    select.value = state.notificationFilterProject;
  }

  function renderNotifications() {
    var list = $("pjNotifyList");
    if (!list) return;
    renderNotificationProjects();
    Array.prototype.forEach.call(document.querySelectorAll("[data-notify-filter]"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-notify-filter") === state.notificationFilterRead);
    });
    var rows = visibleNotifications();
    if (!rows.length) {
      list.innerHTML = '<p class="pj-notify-empty">' +
        (state.notificationItems.length ? "当前筛选下没有通知" : "还没有通知") + "</p>";
      return;
    }
    list.innerHTML = rows.map(function (item) {
      var payload = item.payload || {};
      var action = item.kind === "webhook.failed" && payload.deliveryId
        ? '<span class="pj-notify-action" data-notify-resend="' + esc(item.id) + '">重发</span>'
        : "";
      return '<button type="button" class="pj-notify-item' + (item.readAt ? "" : " is-unread") +
        (item.kind === "webhook.failed" ? " is-webhook-failed" : "") +
        '" data-notify-id="' + esc(item.id) + '"><span class="pj-notify-dot"></span>' +
        '<span class="pj-notify-main"><span class="pj-notify-title">' + esc(notificationText(item)) + "</span>" +
        '<time class="pj-notify-time">' + esc(commentTime(item.createdAt)) + "</time></span>" + action + "</button>";
    }).join("");
  }

  function loadNotifications(force) {
    if (!window.YTCloud || !window.YTCloud.listNotifications) return Promise.resolve();
    if (!window.YTCloud.status().online) {
      if (state.notificationsRetryCount < 6) {
        state.notificationsRetryCount += 1;
        window.setTimeout(function () {
          if (state.pid) loadNotifications(force);
        }, 1200);
      }
      return Promise.resolve();
    }
    if (state.notificationsLoading && !force) return Promise.resolve();
    state.notificationsLoading = true;
    state.notificationsRetryCount = 0;
    return window.YTCloud.listNotifications().then(function (payload) {
      state.notificationItems = (payload && payload.notifications) || [];
      state.notificationUnread = Number(payload && payload.unread) || 0;
      renderNotifications();
      updateNotificationDots();
    }).catch(function () {
      /* keep whatever was shown before */
    }).then(function () {
      state.notificationsLoading = false;
    });
  }

  function openNotificationPanel() {
    $("pjNotifyPop").hidden = false;
    loadNotifications(true);
  }

  function closeNotificationPanel() {
    $("pjNotifyPop").hidden = true;
  }

  function openNotificationItem(item) {
    if (!item) return;
    markNotificationRead(item.id);
    var payload = item.payload || {};
    var pid = item.projectId;
    if (!pid) return;
    closeNotificationPanel();
    if (item.kind === "webhook.failed") {
      var params = new URLSearchParams();
      params.set("pid", pid);
      params.set("tab", "integrations");
      window.location.hash = "/item/project/settings?" + params.toString();
      return;
    }
    if (pid === state.pid) {
      focusProjectTarget({
        designId: item.designId || "",
        artboardIndex: payload.boardIndex,
        commentId: payload.commentId || ""
      });
      return;
    }
    var params = new URLSearchParams();
    params.set("pid", pid);
    if (item.designId) params.set("design", item.designId);
    if (payload.boardIndex != null) params.set("artboard", String(payload.boardIndex));
    if (payload.commentId) params.set("comment", String(payload.commentId));
    window.location.hash = "/item/project/stage?" + params.toString();
  }

  function resendWebhookNotification(item, actionEl) {
    if (!item || !item.projectId || !window.YTCloud || !window.YTCloud.resendWebhookDelivery) return;
    var payload = item.payload || {};
    if (!payload.deliveryId) return;
    if (actionEl) {
      actionEl.textContent = "重发中…";
      actionEl.classList.add("is-busy");
    }
    window.YTCloud.resendWebhookDelivery(item.projectId, payload.deliveryId).then(function (result) {
      toast(result && result.ok ? "Webhook 已重发" : ("重发失败：" + ((result && result.error) || "未知错误")));
      markNotificationRead(item.id);
      loadNotifications(true);
    }).catch(function (error) {
      toast((error && error.message) || "重发 Webhook 失败");
      if (actionEl) {
        actionEl.textContent = "重发";
        actionEl.classList.remove("is-busy");
      }
    });
  }

  function markNotificationRead(idOrIds) {
    if (!window.YTCloud || !window.YTCloud.markNotificationsRead) return;
    var ids = Array.isArray(idOrIds) ? idOrIds.filter(Boolean) : (idOrIds ? [idOrIds] : []);
    window.YTCloud.markNotificationsRead(ids).then(function (payload) {
      var nowValue = new Date().toISOString();
      state.notificationItems.forEach(function (item) {
        if (!ids.length || ids.indexOf(item.id) > -1) item.readAt = item.readAt || nowValue;
      });
      state.notificationUnread = Number(payload && payload.unread) || 0;
      renderNotifications();
      updateNotificationDots();
    }).catch(function () {
      /* the panel still marks it locally on the next load */
    });
  }

  /* --------------------------- collaboration --------------------------- */

  function collabName() {
    return (state.collabSelf && state.collabSelf.name) || "设计师";
  }

  function collabInitial(name) {
    var text = String(name || "?").trim();
    if (!text) return "?";
    return text.slice(0, 1).toUpperCase();
  }

  function collabGroups() {
    return state.project.groups.map(function (group) {
      return {
        name: group.name,
        boards: group.boards.map(function (board) {
          return {
            name: board.name,
            type: board.type || "import",
            designId: board.designId || null,
            artIndex: board.artIndex == null ? null : board.artIndex
          };
        })
      };
    });
  }

  function collabComments() {
    return JSON.parse(JSON.stringify(state.comments[state.pid] || {}));
  }

  function collabSnapshot(force) {
    if (!window.Collab || !state.collabReady) return;
    if (state.applyingRemote) return;
    var snapshot = {
      pid: state.pid,
      name: projectMeta(state.pid).name,
      rev: Date.now(),
      groups: collabGroups(),
      comments: collabComments()
    };
    var sig = JSON.stringify(snapshot.groups);
    if (!force && sig === state.lastGroupsSig) return;
    state.lastGroupsSig = sig;
    state.lastCommentsSig = JSON.stringify(snapshot.comments);
    window.Collab.publishState(snapshot);
  }

  function watchComments() {
    if (!window.Collab || !state.collabReady || state.applyingRemote) return;
    var comments = collabComments();
    var sig = JSON.stringify(comments);
    if (sig === state.lastCommentsSig) return;
    state.lastCommentsSig = sig;
    window.Collab.publishState({
      pid: state.pid,
      name: projectMeta(state.pid).name,
      rev: Date.now(),
      groups: collabGroups(),
      comments: comments
    });
  }

  function watchCursor() {
    if (!window.Collab || !state.collabReady) return;
    var group = state.project.groups[state.gi];
    var board = group && group.boards[state.bi];
    var sig = state.gi + ":" + state.bi;
    if (sig === state.lastBoardSig) return;
    state.lastBoardSig = sig;
    window.Collab.setBoard(boardId(state.gi, state.bi), group ? group.name + (board ? " / " + board.name : "") : "");
  }

  function requestMissingDesigns() {
    if (!window.Collab) return;
    var missing = {};
    state.project.groups.forEach(function (group) {
      group.boards.forEach(function (board) {
        if (board.designId && !state.designs[board.designId]) missing[board.designId] = true;
      });
    });
    Object.keys(missing).forEach(function (id) { window.Collab.requestDesign(id); });
  }

  function absorbRemoteDesign(design) {
    if (!design || !design.id || state.designs[design.id]) return;
    state.designs[design.id] = design;
    window.__DI_DESIGNS = state.designs;
    if (window.DI && window.DI.save) {
      window.DI.save(state.pid, Object.keys(state.designs).map(function (id) { return state.designs[id]; }))
        .catch(function () { /* keep it in memory if storage is full */ });
    }
    var boards = design.artboards ? design.artboards.length : 0;
    renderTree();
    renderCanvas();
    toast("已收到协作者同步的 " + boards + " 张设计图");
  }

  function applyRemoteSnapshot(snapshot) {
    if (!snapshot || snapshot.pid !== state.pid || !Array.isArray(snapshot.groups)) return;
    state.applyingRemote = true;
    state.project.groups = snapshot.groups.map(function (group) {
      return {
        name: group.name,
        boards: (group.boards || []).map(function (board) {
          return {
            name: board.name,
            type: board.type || "import",
            designId: board.designId || null,
            artIndex: board.artIndex == null ? null : board.artIndex
          };
        })
      };
    });
    if (snapshot.comments) {
      var current = state.comments[state.pid] || {};
      var merged = {};
      Object.keys(snapshot.comments).forEach(function (key) {
        var seen = {};
        var list = [];
        (snapshot.comments[key] || []).concat(current[key] || []).forEach(function (comment) {
          if (!comment || !comment.id || seen[comment.id]) return;
          seen[comment.id] = true;
          list.push(comment);
        });
        merged[key] = list;
      });
      Object.keys(current).forEach(function (key) {
        if (!merged[key]) merged[key] = current[key];
      });
      state.comments[state.pid] = merged;
    }
    if (state.gi >= state.project.groups.length) state.gi = Math.max(0, state.project.groups.length - 1);
    if (state.bi >= ((state.project.groups[state.gi] || {}).boards || []).length) state.bi = 0;
    renderTree();
    renderCanvas();
    if (snapshot.name) {
      state.project.name = snapshot.name;
      $("pjName").textContent = snapshot.name;
      document.title = snapshot.name + " - 蓝兔";
    }
    state.applyingRemote = false;
    state.lastGroupsSig = JSON.stringify(collabGroups());
    state.lastCommentsSig = JSON.stringify(collabComments());
    requestMissingDesigns();
  }

  function applyRemoteOp(message) {
    var op = message && message.op;
    if (!op) return;
    state.applyingRemote = true;
    if (op.kind === "comment.add" && op.comment && op.boardKey) {
      var list = (state.comments[state.pid] && state.comments[state.pid][op.boardKey]) || [];
      if (!list.some(function (item) { return item.id === op.comment.id; })) {
        if (!state.comments[state.pid]) state.comments[state.pid] = {};
        if (!state.comments[state.pid][op.boardKey]) state.comments[state.pid][op.boardKey] = [];
        var comment = JSON.parse(JSON.stringify(op.comment));
        comment.author = message.name || "协作者";
        comment.boardKey = op.boardKey;
        comment.remote = true;
        state.comments[state.pid][op.boardKey].push(comment);
        persistComments();
        renderCanvas();
        if (!$("pjCommentPop").hidden) renderCommentThread();
        toast((message.name || "协作者") + (comment.parentId ? " 回复了评论" : " 添加了一条评论"));
      }
    } else if (op.kind === "comment.edit" && op.comment && op.boardKey) {
      var rows = (state.comments[state.pid] && state.comments[state.pid][op.boardKey]) || [];
      rows.forEach(function (item) {
        if (item.id === op.comment.id) item.text = op.comment.text;
      });
      persistComments();
      renderCanvas();
      if (!$("pjCommentPop").hidden) renderCommentThread();
    } else if (op.kind === "comment.resolve" && op.comment && op.boardKey) {
      var resolvedRows = (state.comments[state.pid] && state.comments[state.pid][op.boardKey]) || [];
      resolvedRows.forEach(function (item) {
        if (item.id === op.comment.id) {
          item.resolved = Boolean(op.comment.resolved);
          if (op.comment.status) item.status = op.comment.status;
        }
      });
      persistComments();
      renderCanvas();
      if (!$("pjCommentPop").hidden) renderCommentThread();
    } else if (op.kind === "design.added" && op.designId) {
      requestMissingDesigns();
    }
    state.applyingRemote = false;
    state.lastGroupsSig = JSON.stringify(collabGroups());
    state.lastCommentsSig = JSON.stringify(collabComments());
  }

  function renderPresence() {
    if (!$("pjPresence") || !window.Collab) return;
    var info = window.Collab.info();
    var peers = info.peers || [];
    var self = info.self || state.collabSelf || { name: "我", color: "#2878ff" };
    state.collabPeers = peers;
    state.collabSelf = self;
    state.collabCode = info.code;
    $("pjPresence").hidden = false;
    $("pjPresence").classList.toggle("is-local", info.relay !== "connected" && !peers.length);
    var people = [{ name: self.name || "我", color: self.color || "#2878ff", self: true }].concat(peers.map(function (peer) {
      return { name: peer.name, color: peer.color, self: false };
    }));
    $("pjPresenceStack").innerHTML = people.slice(0, 4).map(function (person, index) {
      return '<span class="pj-peer-avatar' + (person.self ? " is-self" : "") + (index === 0 ? "" : "") + '" style="background:' + esc(person.color) + '" title="' + esc(person.name + (person.self ? "（我）" : "")) + '">' +
        esc(collabInitial(person.name)) + (person.self ? "" : "<i></i>") + "</span>";
    }).join("");
    if ($("pjSpPresence")) {
      $("pjSpPresence").hidden = !peers.length;
      $("pjSpPresence").innerHTML = peers.slice(0, 3).map(function (peer) {
        return '<span class="pj-peer-avatar" style="background:' + esc(peer.color) + '" title="' + esc(peer.name + (peer.boardName ? " · " + peer.boardName : "")) + '">' + esc(collabInitial(peer.name)) + "<i></i></span>";
      }).join("");
    }
    var total = peers.length + 1;
    $("pjPresenceText").textContent = peers.length ? total + " 人在线" :
      (info.relay === "local" || info.relay === "error") ? "仅本机" : "等待同伴";
    $("pjPresenceBtn").title = info.status === "local" ? "同浏览器标签可同步" : "实时协作 · 房间 " + (info.code || "");

    if ($("pjLive")) {
      var relayText = {
        connected: peers.length ? "公网直连中" : "等待同伴加入",
        connecting: "正在连接公网信令",
        waiting: "等待同伴加入",
        local: "仅同浏览器标签",
        error: "公网信令不可用",
        slow: "信令较慢，仍在等待"
      }[info.relay] || "正在连接";
      $("pjLive").classList.toggle("is-local", info.relay === "local" || info.relay === "error");
      $("pjLiveStatus").textContent = peers.length ? total + " 人在线" : relayText;
      $("pjLiveCode").textContent = info.code || "------";
      $("pjLiveRelay").textContent = relayText;
      $("pjLivePeople").innerHTML = people.map(function (person) {
        return '<span class="pj-live-person"><i style="background:' + esc(person.color) + '">' + esc(collabInitial(person.name)) + "</i>" + esc(person.name) + (person.self ? "（我）" : "") + "</span>";
      }).join("");
      if (document.activeElement !== $("pjLiveName")) $("pjLiveName").value = self.name || "";
    }
    renderPresencePop();
  }

  function presencePersonRow(person, currentBoard) {
    var canFollow = person.board && typeof person.board === "string" && person.board !== currentBoard;
    return '<div class="pj-presence-row">' +
      '<span class="pj-peer-avatar" style="background:' + esc(person.color || "#2878ff") + '">' +
      esc(collabInitial(person.name)) + (person.self ? "" : "<i></i>") + "</span>" +
      '<span class="pj-presence-row-main"><b>' + esc(person.name || "成员") + (person.self ? "（我）" : "") + "</b>" +
      "<span>" + esc(person.boardName || "还没有打开画板") + "</span></span>" +
      (canFollow ? '<button class="pj-presence-follow" type="button" data-follow-board="' + esc(person.board) + '">定位</button>' : "") +
      "</div>";
  }

  function renderPresencePop() {
    var pop = $("pjPresencePop");
    if (!pop || pop.hidden || !window.Collab) return;
    var info = window.Collab.info();
    var peers = info.peers || [];
    var self = info.self || state.collabSelf || { name: "我", color: "#2878ff" };
    var group = state.project.groups[state.gi];
    var board = group && group.boards[state.bi];
    var currentBoard = boardId(state.gi, state.bi);
    var currentName = group ? group.name + (board ? " / " + board.name : "") : "还没有打开画板";
    var people = [{ name: self.name || "我", color: self.color || "#2878ff", self: true, board: currentBoard, boardName: currentName }]
      .concat(peers.map(function (peer) {
        return { name: peer.name, color: peer.color, board: peer.board, boardName: peer.boardName, self: false };
      }));
    pop.innerHTML = '<div class="pj-presence-pop-head">在线成员 <span>' + people.length + " 人 · " +
      esc(info.relay === "connected" ? "公网直连" : info.relay === "local" ? "仅本机标签" : "连接中") + "</span></div>" +
      people.map(function (person) { return presencePersonRow(person, currentBoard); }).join("") +
      (people.length === 1 ? '<p class="pj-presence-empty">把项目链接发给同事，打开后就能一起看</p>' : "");
  }

  function togglePresencePop() {
    var pop = $("pjPresencePop");
    if (!pop) return;
    pop.hidden = !pop.hidden;
    if (!pop.hidden) renderPresencePop();
  }

  function renderRemoteCursors() {
    if (!$("pjCursors")) return;
    var info = window.Collab ? window.Collab.info() : { peers: [] };
    var peers = info.peers || [];
    var keep = {};
    var now = Date.now();
    var currentBoard = boardId(state.gi, state.bi);
    peers.forEach(function (peer) {
      if (!peer.cursor || now - (peer.cursorAt || 0) > 9000) return;
      /* Coordinates are canvas-relative; a peer on another board would land
         at the wrong place on this one. Older peers sent only a group index,
         so only hide when we have a real board key. */
      if (peer.board && typeof peer.board === "string" && peer.board !== currentBoard) return;
      var cursor = peer.cursor;
      var id = "cursor-" + peer.id;
      keep[id] = true;
      var el = document.getElementById(id);
      if (!el) {
        el = document.createElement("div");
        el.id = id;
        el.className = "pj-remote-cursor";
        el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2.6 20.4 10l-7.2 2.2L10 20.4z" fill="' + esc(peer.color) + '" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg><b></b>';
        $("pjCursors").appendChild(el);
      }
      el.style.setProperty("--cursor-color", peer.color);
      el.style.transform = "translate3d(" + Math.round(cursor.x) + "px," + Math.round(cursor.y) + "px,0)";
      el.querySelector("b").textContent = peer.name || "协作者";
    });
    Array.prototype.forEach.call($("pjCursors").children, function (el) {
      if (!keep[el.id]) el.remove();
    });
  }

  function sendCursor(event) {
    if (!window.Collab || !state.collabReady) return;
    var rect = $("pjCanvas").getBoundingClientRect();
    var now = Date.now();
    if (now - (state.lastCursorSent || 0) < 80) return;
    state.lastCursorSent = now;
    window.Collab.publishCursor({
      x: Math.round(event.clientX - rect.left),
      y: Math.round(event.clientY - rect.top)
    });
  }

  function showStaleBanner(count) {
    var banner = $("pjStale");
    if (!banner) return;
    banner.hidden = !count;
    if (count) {
      $("pjStaleText").textContent = count + " 个设计稿由旧版解析器生成";
    }
  }

  /* Only where a server is expected: a browser that never had one is in local
     mode on purpose and has nothing to connect to. */
  function showOfflineNote(status) {
    var note = $("pjOffline");
    if (!note) return;
    if (!status) status = window.YTCloud && window.YTCloud.status ? window.YTCloud.status() : null;
    note.hidden = !(status && status.base && !status.online && !status.checking);
  }

  function figmaLinkOf(design) {
    var figma = design && design.figma;
    if (!figma || !figma.key) return "";
    var url = figma.url || ("https://www.figma.com/design/" + figma.key + "/file");
    var parts = [];
    if (figma.nodeId) parts.push("node-id=" + String(figma.nodeId).replace(":", "-"));
    if (figma.branch) parts.push("branch-id=" + encodeURIComponent(figma.branch));
    return url + (parts.length ? "?" + parts.join("&") : "");
  }

  /* A design imported by an older Figma-link parser is re-read from the same
     address once a token is known, so the improved rendering shows up
     without asking the person to paste the link again. */
  function upgradeStaleFigma(list, pid, updated) {
    if (!window.FIGURL || !window.FIGURL.version) return Promise.resolve(0);
    var token = savedFigmaToken();
    if (!token) return Promise.resolve(0);
    var stale = list.filter(function (design) {
      return design.figma && design.figma.key &&
        Number(design.figma.parserVersion || 0) < Number(window.FIGURL.version);
    });
    if (!stale.length) return Promise.resolve(0);
    var changed = 0;
    return (async function () {
      for (var i = 0; i < stale.length; i += 1) {
        if (state.pid !== pid) return changed;
        var old = stale[i];
        var oldVersion = Number(old.figma.parserVersion || 0);
        /* Version 6 already uses board pictures; only some of them failed to
           download. Fill those few instead of reading all 200 boards again. */
        if (oldVersion >= 6 && window.FIGURL && window.FIGURL.fillMissingPreviews) {
          try {
            var patched = 0;
            var patchAt = 0;
            toast("正在补齐 " + (old.fileName || "Figma 设计稿") + " 的画板原图…");
            patched = await window.FIGURL.fillMissingPreviews(old, token, function (step) {
              var now = Date.now();
              if (now - patchAt < 900) return;
              patchAt = now;
              toast(step);
            });
            if (patched > 0) {
              old.figma.parserVersion = Number(window.FIGURL.version) || oldVersion;
              changed += 1;
              await window.DI.save(pid, updated);
              if (state.pid !== pid) return changed;
              var keepGi = state.gi;
              var keepBi = state.bi;
              mergeDesigns(updated);
              state.gi = Math.min(keepGi, state.project.groups.length - 1);
              state.bi = Math.min(keepBi, ((state.project.groups[state.gi] || {}).boards || []).length - 1);
              if (state.bi < 0) state.bi = 0;
              renderAll();
              fit();
            }
            continue;
          } catch (error) {
            /* fall back to a full re-import below */
          }
        }
        toast("正在用新版解析器更新 " + (old.fileName || "Figma 设计稿") + "…");
        try {
          var lastStep = "";
          var lastAt = 0;
          var fresh = await window.DI.parseFigmaUrl(figmaLinkOf(old), token, function (step) {
            var now = Date.now();
            if (step === lastStep && now - lastAt < 1500) return;
            if (now - lastAt < 700) return;
            lastStep = step;
            lastAt = now;
            toast(step);
          });
          fresh.id = old.id;
          fresh.projectId = pid;
          fresh.createdAt = old.createdAt || Date.now();
          fresh.fileName = old.fileName || fresh.fileName;
          fresh.artboards.forEach(function (artboard, index) {
            artboard.id = old.id + "-a" + index;
          });
          var index = updated.findIndex(function (item) { return item.id === old.id; });
          if (index >= 0) updated[index] = fresh;
          changed += 1;
          await window.DI.save(pid, updated);
          if (state.pid !== pid) return changed;
          var keepGi = state.gi;
          var keepBi = state.bi;
          mergeDesigns(updated);
          state.gi = Math.min(keepGi, state.project.groups.length - 1);
          state.bi = Math.min(keepBi, ((state.project.groups[state.gi] || {}).boards || []).length - 1);
          if (state.bi < 0) state.bi = 0;
          renderAll();
          fit();
        } catch (error) {
          /* keep the old copy when Figma or the token is unavailable */
          if (/令牌|权限|无法读取|频率|找不到/.test(String(error && error.message))) break;
        }
      }
      return changed;
    })();
  }

  function upgradeStaleDesigns(list, pid) {
    if (!window.DI || !window.DI.isStale) return;
    var stale = list.filter(function (design) { return window.DI.isStale(design); });
    var figmaStale = list.filter(function (design) {
      return design.figma && design.figma.key && window.FIGURL &&
        Number(design.figma.parserVersion || 0) < Number(window.FIGURL.version || 0);
    });
    if (!stale.length && !figmaStale.length) {
      showStaleBanner(0);
      return;
    }
    (async function () {
      var updated = list.slice();
      var changed = 0;
      var hadSource = false;
      var sources = {};
      var actionableIds = {};
      for (var s = 0; s < stale.length; s += 1) {
        try {
          var source = await window.DI.loadSource(pid, stale[s].id);
          if (source) {
            sources[stale[s].id] = source;
            actionableIds[stale[s].id] = true;
          }
        } catch (error) {
          /* no local source: this copy cannot be upgraded automatically */
        }
      }
      var figmaToken = savedFigmaToken();
      if (figmaStale.length && figmaToken) {
        figmaStale.forEach(function (design) { actionableIds[design.id] = true; });
      }
      var actionable = Object.keys(actionableIds).length;
      if (!actionable) {
        showStaleBanner(0);
        return;
      }
      showStaleBanner(actionable);
      if (figmaStale.length && figmaToken) changed += await upgradeStaleFigma(figmaStale, pid, updated);
      for (var i = 0; i < stale.length; i += 1) {
        if (state.pid !== pid) return;
        var old = stale[i];
        if (!sources[old.id]) continue;
        hadSource = true;
        toast("正在用新版解析器更新 " + (old.fileName || "设计稿") + "…");
        try {
          var fresh = await window.DI.reparse(pid, old, function (step, fraction) {
            if (fraction && Math.round(fraction * 100) % 20 === 0) {
              toast(step + " " + Math.round(fraction * 100) + "%");
            }
          });
          if (!fresh) continue;
          fresh.projectId = pid;
          var index = updated.findIndex(function (item) { return item.id === old.id; });
          if (index >= 0) updated[index] = fresh;
          changed += 1;
          await window.DI.save(pid, updated);
          if (state.pid !== pid) return;
          var keepGi = state.gi;
          var keepBi = state.bi;
          mergeDesigns(updated);
          state.gi = Math.min(keepGi, state.project.groups.length - 1);
          state.bi = Math.min(keepBi, ((state.project.groups[state.gi] || {}).boards || []).length - 1);
          if (state.bi < 0) state.bi = 0;
          renderAll();
          fit();
        } catch (error) {
          /* keep the old parsed copy when the source cannot be re-read */
        }
      }
      if (changed) {
        showStaleBanner(0);
        toast("已用新版解析器更新 " + changed + " 个设计稿");
      } else if (hadSource) {
        showStaleBanner(actionable);
      }
    })();
  }

  function transferNotice(info) {
    if (!info) return;
    if (info.state === "start") {
      toast((info.direction === "out" ? "正在把设计稿发给同伴 · " : "正在接收同伴的设计稿 · ") + (info.name || ""));
    } else if (info.state === "done") {
      toast(info.direction === "out" ? "设计稿已发给同伴" : "设计稿已接收");
    }
  }

  function setupCollab(pid) {
    if (!window.Collab) return;
    state.collabReady = false;
    window.Collab.join(pid, {
      status: function () {
        renderPresence();
      },
      presence: function () {
        renderPresence();
        renderRemoteCursors();
      },
      state: function (snapshot) {
        applyRemoteSnapshot(snapshot);
      },
      op: function (message) {
        applyRemoteOp(message);
      },
      cursor: function (message) {
        if (message && message.peer) {
          var peers = state.collabPeers || [];
          var found = false;
          peers.forEach(function (peer) {
            if (peer.id === message.peer.id) {
              peer.cursor = message.cursor;
              peer.cursorAt = Date.now();
              found = true;
            }
          });
          if (!found) {
            peers.push(message.peer);
            state.collabPeers = peers;
          }
          renderRemoteCursors();
        }
      },
      designAsk: function (request) {
        if (!request) return;
        if (state.designs[request.designId] && window.Collab.sendDesignTo) {
          window.Collab.sendDesignTo(request.designId, request.from);
        }
      },
      designGet: function (designId) {
        return state.designs[designId] || null;
      },
      design: function (message) {
        if (message && message.design) absorbRemoteDesign(message.design);
      },
      designHave: function (message) {
        if (message && message.designId && !state.designs[message.designId]) {
          window.Collab.requestDesign(message.designId);
        }
      },
      transfer: transferNotice,
      toast: function (message) {
        if (message && message.text) toast(message.text);
      }
    });
    state.collabReady = true;
    state.lastGroupsSig = "";
    state.lastCommentsSig = "";
    renderPresence();
    collabSnapshot(true);
    requestMissingDesigns();
  }

  /* ------------------------------ share ------------------------------ */

  var shareInfo = { project: null, share: null, mode: "project" };

  /* The dialog's link box follows the chosen mode: the project page, or the prototype demo */
  function shareLinkForMode(url) {
    if (!url) return "";
    return shareInfo.mode === "prototype" ? String(url).replace(/\/+$/, "") + "/prototype" : url;
  }

  function renderShareMode() {
    var isProto = shareInfo.mode === "prototype";
    Array.prototype.forEach.call(document.querySelectorAll("#pjShareMode [data-share-mode]"), function (button) {
      var on = (button.getAttribute("data-share-mode") === "prototype") === isProto;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-selected", on ? "true" : "false");
    });
    var base = shareInfo.share && shareInfo.share.url;
    if (base) $("pjShareLink").value = shareLinkForMode(base);
  }

  function openShare(options) {
    closeMenus();
    options = options || {};
    if (options.mode === "prototype" || options.mode === "project") shareInfo.mode = options.mode;
    var link = window.Collab ? window.Collab.shareUrl(state.pid) :
      (window.location.href.split("#")[0] + "#/item/project/stage?pid=" + encodeURIComponent(state.pid));
    $("pjShareLink").value = link;
    renderShareMode();
    $("pjShareDialog").style.zIndex = state.prototypeDemo ? "230" : "";
    $("pjShareDialog").hidden = false;
    $("pjSharePermMenu").hidden = true;
    $("pjShareTip").hidden = false;
    $("pjSharePassword").value = "";
    var me = (window.YTCloud && window.YTCloud.status() && window.YTCloud.status().user) || null;
    $("pjShareAvatar").textContent = String((me && (me.name || me.account)) || "云").slice(0, 1);
    renderPresence();
    if (window.YTCloud && window.YTCloud.status().online) refreshShare();
  }

  function shareDay(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
  }

  function renderShareSettings() {
    var share = shareInfo.share || {};
    var canManage = shareInfo.canManage !== false;
    $("pjShareLock").hidden = canManage;
    ["pjSharePerm", "pjShareExpiry", "pjSharePassword", "pjSharePasswordSave", "pjShareInviteInput", "pjShareInviteBtn", "pjShareVersions", "pjShareWatermark"].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = !canManage;
    });
    if ($("pjShareVersions")) $("pjShareVersions").checked = Boolean(share.allowVersions);
    if ($("pjShareWatermark")) $("pjShareWatermark").checked = Boolean(share.watermark);
    $("pjSharePermText").textContent = share.allowDownload
      ? "获得链接的人可查看并下载原始文件"
      : "获得链接的人可查看该项目";
    var days = 0;
    if (share.expiresAt) {
      var left = Math.ceil((new Date(share.expiresAt).getTime() - Date.now()) / 86400000);
      days = left > 0 ? left : 0;
    }
    var option = "0";
    if (days >= 25) option = "30";
    else if (days >= 10) option = "14";
    else if (days >= 3) option = "7";
    else if (days > 0) option = "7";
    $("pjShareExpiry").value = option;
    var visits = Number(share.visits || 0);
    $("pjShareVisits").textContent = visits
      ? "访问 " + visits + " 次" + (share.lastVisitAt ? " · 最近 " + shareDay(share.lastVisitAt) : "")
      : "还没有人访问";
    $("pjSharePassword").placeholder = share.hasPassword ? "已设密码，留空清除" : "访问密码（可选）";
  }

  function refreshShare() {
    var cloud = window.YTCloud;
    if (!cloud) return Promise.resolve();
    shareInfo.canManage = true;
    return cloud.projectMembers(state.pid).then(function (payload) {
      shareInfo.canManage = Boolean(payload && payload.me && payload.me.canManage);
      if (!shareInfo.canManage) {
        return cloud.getProject(state.pid).then(function (project) {
          shareInfo.project = project || null;
          renderShareSettings();
        });
      }
      return Promise.all([
        cloud.shareProject(state.pid),
        cloud.shareSettings(state.pid),
        cloud.getProject(state.pid)
      ]).then(function (results) {
        shareInfo.project = results[2] || null;
        /* the settings carry no address of their own: the link is the one the write gave */
        var settings = results[1] || results[0] || null;
        shareInfo.share = settings && results[0] && results[0].url ? Object.assign({ url: results[0].url }, settings) : settings;
        if (results[0] && results[0].url) $("pjShareLink").value = shareLinkForMode(results[0].url);
        renderShareSettings();
      });
    }).catch(function () {
      /* keep the browser share link when the server can't be reached */
    });
  }

  function saveShareOptions(options, message) {
    if (shareInfo.canManage === false) {
      toast("只有项目管理员可以修改分享设置");
      return Promise.resolve();
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      toast("分享设置需要连接服务端");
      return Promise.resolve();
    }
    return window.YTCloud.shareProject(state.pid, options).then(function (share) {
      shareInfo.share = share;
      if (share.url) $("pjShareLink").value = shareLinkForMode(share.url);
      renderShareSettings();
      toast(message || "分享设置已更新");
    }).catch(function (error) {
      toast((error && error.message) || "分享设置保存失败");
    });
  }

  function inviteThroughShare() {
    if (shareInfo.canManage === false) {
      toast("只有项目管理员可以邀请成员");
      return;
    }
    var input = $("pjShareInviteInput");
    var account = (input.value || "").trim();
    if (!account) {
      toast("请填写邮箱或手机号");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      toast("邀请需要连接服务端");
      return;
    }
    var project = shareInfo.project;
    var proceed = function (teamId) {
      var invited = teamId
        ? window.YTCloud.inviteMember(teamId, account, "member").catch(function () { return null; })
        : Promise.resolve(null);
      return invited.then(function () {
        return window.YTCloud.addProjectMember(state.pid, { account: account, role: "editor" });
      }).then(function () {
        input.value = "";
        toast("已邀请并加入项目");
        refreshShare();
      });
    };
    if (project) {
      proceed(project.teamId);
      return;
    }
    window.YTCloud.getProject(state.pid).then(function (fresh) {
      shareInfo.project = fresh;
      proceed(fresh && fresh.teamId);
    }).catch(function (error) {
      toast((error && error.message) || "邀请失败");
    });
  }

  function closeShare() {
    $("pjShareDialog").hidden = true;
    $("pjShareDialog").style.zIndex = "";
    $("pjSharePermMenu").hidden = true;
  }

  if ($("pjShareMode")) {
    $("pjShareMode").addEventListener("click", function (event) {
      var button = event.target.closest("[data-share-mode]");
      if (!button) return;
      event.stopPropagation();
      shareInfo.mode = button.getAttribute("data-share-mode") === "prototype" ? "prototype" : "project";
      renderShareMode();
    });
  }

  function copyLink() {
    var input = $("pjShareLink");
    var text = input.value;
    function done() {
      toast("邀请链接复制成功！");
    }
    function fallback() {
      input.removeAttribute("readonly");
      input.select();
      try {
        document.execCommand("copy");
        done();
      } catch (error) {
        toast("复制失败，请手动复制");
      }
      input.setAttribute("readonly", "readonly");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      var settled = false;
      var timer = window.setTimeout(function () {
        if (!settled) {
          settled = true;
          fallback();
        }
      }, 700);
      try {
        navigator.clipboard.writeText(text).then(function () {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          done();
        }, function () {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          fallback();
        });
      } catch (error) {
        settled = true;
        window.clearTimeout(timer);
        fallback();
      }
    } else {
      fallback();
    }
  }

  /* ------------------------------ menus ------------------------------ */

  function collapseTreePanel() {
    state.treeMini = true;
    $("pjTree").classList.add("is-mini");
    $("pjTreeMini").hidden = false;
    var use = $("pjTreeAllCaret").querySelector("use");
    if (use) use.setAttribute("href", "#pj-chevron-down");
  }

  function closeTreeMenu() {
    $("pjTreeMoreMenu").hidden = true;
    $("pjTreeSortPopover").hidden = true;
    $("pjTreeMoreBtn").setAttribute("aria-expanded", "false");
    $("pjTreeSortBtn").setAttribute("aria-expanded", "false");
  }

  function closeMenus() {
    closeTreeMenu();
    $("pjProjectMenu").hidden = true;
    $("pjMoreMenu").hidden = true;
    $("pjSpMoreMenu").hidden = true;
    $("pjShortcutsPop").hidden = true;
    $("pjSpecSettingsPop").hidden = true;
    $("pjEyedropperPop").hidden = true;
    $("pjUserMenu").hidden = true;
    $("pjZoomMenu").hidden = true;
    $("pjNameBtn").setAttribute("aria-expanded", "false");
  }

  var CTX_ITEMS = [
    { id: "rename", label: "重命名" },
    { id: "move", label: "移动至分组", sub: true },
    { id: "add", label: "添加至分组", sub: true },
    { id: "notify", label: "通知项目成员" },
    { divider: true },
    { id: "copy", label: "复制", key: "Ctrl C" },
    { id: "paste", label: "粘贴", key: "Ctrl V" },
    { divider: true },
    { id: "share", label: "分享设计图" },
    { id: "download", label: "下载设计图" },
    { id: "slices", label: "下载切图" },
    { id: "combo", label: "下载组合图" },
    { id: "cover", label: "设置为项目封面" },
    { id: "delete", label: "删除", key: "Del", danger: true }
  ];

  function contextMenuHtml() {
    return CTX_ITEMS.map(function (item) {
      if (item.divider) return '<div class="pj-context-divider"></div>';
      return '<button type="button" role="menuitem" data-pjctx="' + item.id + '"' +
        (item.danger ? ' class="is-danger"' : "") + '>' +
        "<span>" + item.label + "</span>" +
        (item.sub ? '<svg class="pj-context-chevron" width="14" height="14"><use href="#pj-chevron-right"/></svg>' : "") +
        (item.key ? "<kbd>" + item.key + "</kbd>" : "") +
        "</button>";
    }).join("");
  }

  function closeBoardContext() {
    var menu = $("pjContext");
    if (!menu) return;
    menu.hidden = true;
    menu.classList.remove("is-sub");
    $("pjContextBody").innerHTML = contextMenuHtml();
    state.contextBoardKey = null;
  }

  var GROUP_CTX_ITEMS = [
    { id: "edit", label: "编辑", disabled: true },
    { id: "ungroup", label: "取消编组", disabled: true },
    { id: "search", label: "搜索设计稿" },
    { id: "rename", label: "重命名", disabled: true },
    { id: "image", label: "下载图片", disabled: true },
    { id: "select", label: "选中设计图" },
    { id: "share", label: "分享设计图" },
    { id: "notify", label: "通知项目成员" },
    { id: "delete-design", label: "删除整份设计稿", danger: true }
  ];

  function groupDesignId(gi) {
    var group = state.project && state.project.groups && state.project.groups[gi];
    if (!group || !group.boards || !group.boards.length) return "";
    var id = group.boards[0].designId || "";
    if (!id) return "";
    var same = group.boards.every(function (board) { return board.designId === id; });
    return same ? id : "";
  }

  function customGroupSiblings(groupId) {
    var group = canvasGroupById(groupId);
    if (!group) return [];
    return state.canvasGroups.filter(function (candidate) { return candidate.parentId === group.parentId; });
  }

  function isCanvasDescendant(groupId, ancestorId) {
    var group = canvasGroupById(groupId);
    var seen = Object.create(null);
    while (group && group.parentId) {
      if (group.parentId === ancestorId) return true;
      if (seen[group.id]) return false;
      seen[group.id] = true;
      group = canvasGroupById(group.parentId);
    }
    return false;
  }

  function canvasGroupHasContent(groupId) {
    var index = customGroupIndex(groupId);
    var rendered = index >= 0 ? state.project.groups[index] : null;
    if (rendered && rendered.boards.length) return true;
    if (state.canvasGroups.some(function (group) { return group.parentId === groupId; })) return true;
    return Object.keys(state.designGroups).some(function (designId) { return state.designGroups[designId] === groupId; });
  }

  function groupContextHtml() {
    var group = state.contextGroup == null ? null : state.project.groups[state.contextGroup];
    var items;
    if (group && group.virtual) {
      items = [
        { id: "select", label: "选中未分组设计稿" },
        { id: "search", label: "搜索设计稿" },
        { id: "upload", label: "上传设计稿" }
      ];
    } else if (group && group.custom) {
      var siblings = customGroupSiblings(group.groupId);
      var siblingIndex = siblings.findIndex(function (candidate) { return candidate.id === group.groupId; });
      items = [
        { id: "search", label: "搜索设计稿" },
        { id: "child", label: "新建子分组" },
        { id: "rename", label: "重命名" },
        { id: "move", label: "移动至分组" },
        { divider: true },
        { id: "up", label: "上移", disabled: siblingIndex <= 0 },
        { id: "down", label: "下移", disabled: siblingIndex < 0 || siblingIndex >= siblings.length - 1 },
        { divider: true },
        { id: "delete", label: "删除分组", danger: true }
      ];
    } else {
      var designId = state.contextGroup == null ? "" : groupDesignId(state.contextGroup);
      items = GROUP_CTX_ITEMS.filter(function (item) { return item.id !== "delete-design" || designId; });
    }
    return items.map(function (item) {
      if (item.divider) return '<div class="pj-context-divider"></div>';
      var cls = [item.disabled ? "is-disabled" : "", item.danger ? "is-danger" : ""].filter(Boolean).join(" ");
      return '<button type="button" role="menuitem" data-pjgroupctx="' + item.id + '"' +
        (cls ? ' class="' + cls + '"' : "") + (item.disabled ? ' aria-disabled="true"' : "") + ">" +
        "<span>" + item.label + "</span></button>";
    }).join("");
  }

  function closeGroupContext() {
    var menu = $("pjGroupContext");
    if (!menu) return;
    menu.hidden = true;
    state.contextGroup = null;
  }

  function openGroupContext(clientX, clientY, gi) {
    var menu = $("pjGroupContext");
    if (!menu) return;
    state.contextGroup = gi;
    $("pjGroupContextBody").innerHTML = groupContextHtml();
    menu.hidden = false;
    var rect = menu.getBoundingClientRect();
    var left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, clientX));
    var top = Math.max(12, Math.min(window.innerHeight - rect.height - 12, clientY));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    closeBoardContext();
    closeMenus();
  }

  function closeGroupDialog() {
    $("pjGroupDialog").hidden = true;
    state.groupDialog = null;
  }

  function openGroupDialog(mode, groupId, parentId) {
    var group = canvasGroupById(groupId);
    if (mode !== "create" && !group) return;
    if (mode === "delete" && canvasGroupHasContent(groupId)) {
      toast("请先移动或删除分组内的设计稿和子分组");
      return;
    }
    state.groupDialogVersion += 1;
    state.groupDialog = { mode: mode, groupId: groupId || "", parentId: parentId || "", version: state.groupDialogVersion };
    $("pjGroupConfirm").disabled = false;
    var title = mode === "create" ? (parentId ? "新建子分组" : "新建分组") : mode === "move" ? "移动分组" : "删除分组";
    $("pjGroupDialogTitle").textContent = title;
    $("pjGroupDialogSub").textContent = mode === "create"
      ? (parentId ? "将在「" + canvasGroupPath(parentId) + "」下创建子分组" : "创建一个可用于整理设计稿的顶级分组")
      : mode === "move" ? "选择新的父分组，或移动到分组顶层" : "";
    $("pjGroupNameWrap").hidden = mode !== "create";
    $("pjGroupParentWrap").hidden = mode !== "move";
    $("pjGroupDeleteText").hidden = mode !== "delete";
    $("pjGroupName").value = "";
    $("pjGroupConfirm").textContent = mode === "create" ? "创建" : mode === "move" ? "移动" : "删除";
    $("pjGroupConfirm").classList.toggle("pj-btn-danger", mode === "delete");
    $("pjGroupConfirm").classList.toggle("pj-btn-primary", mode !== "delete");
    if (mode === "move") {
      var options = [{ id: "", name: "顶层（无父分组）" }];
      orderedCanvasGroups().forEach(function (entry) {
        if (entry.group.id === groupId || isCanvasDescendant(entry.group.id, groupId)) return;
        options.push({ id: entry.group.id, name: entry.path });
      });
      $("pjGroupParent").innerHTML = options.map(function (option) {
        return '<option value="' + esc(option.id) + '">' + esc(option.name) + "</option>";
      }).join("");
      $("pjGroupParent").value = group.parentId || "";
    }
    if (mode === "delete") $("pjGroupDeleteText").textContent = "确定删除空分组「" + group.name + "」吗？";
    $("pjGroupDialog").hidden = false;
    window.setTimeout(function () {
      if (mode === "create") $("pjGroupName").focus();
      else if (mode === "move") $("pjGroupParent").focus();
      else $("pjGroupConfirm").focus();
    }, 0);
  }

  async function confirmGroupDialog() {
    var dialog = state.groupDialog;
    if (!dialog) return;
    var button = $("pjGroupConfirm");
    button.disabled = true;
    try {
      if (dialog.mode === "create") {
        var name = String($("pjGroupName").value || "").trim().slice(0, 40);
        if (!name) { toast("请输入分组名称"); $("pjGroupName").focus(); return; }
        if (state.canvasGroups.length >= 200) { toast("每个项目最多创建 200 个分组"); return; }
        var id = "grp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        while (canvasGroupById(id)) id = "grp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        var parentId = dialog.parentId && canvasGroupById(dialog.parentId) ? dialog.parentId : "";
        state.canvasGroups.push({ id: id, name: name, parentId: parentId });
        closeGroupDialog();
        await finishCanvasChange("已创建分组「" + name + "」", id);
      } else if (dialog.mode === "move") {
        var group = canvasGroupById(dialog.groupId);
        var targetId = String($("pjGroupParent").value || "");
        if (!group) return;
        if (targetId === group.id || (targetId && isCanvasDescendant(targetId, group.id))) {
          toast("不能把分组移动到自身或它的子分组");
          return;
        }
        group.parentId = targetId;
        closeGroupDialog();
        await finishCanvasChange("分组位置已更新", group.id);
      } else if (dialog.mode === "delete") {
        var deleting = canvasGroupById(dialog.groupId);
        if (!deleting) return;
        if (canvasGroupHasContent(deleting.id)) { toast("请先移动或删除分组内的设计稿和子分组"); return; }
        state.canvasGroups = state.canvasGroups.filter(function (candidate) { return candidate.id !== deleting.id; });
        Object.keys(state.designGroups).forEach(function (designId) {
          if (state.designGroups[designId] === deleting.id) delete state.designGroups[designId];
        });
        closeGroupDialog();
        await finishCanvasChange("已删除空分组「" + deleting.name + "」");
      }
    } finally {
      if (state.groupDialogVersion === dialog.version) button.disabled = false;
    }
  }

  function closeElementDialog() {
    var dialog = state.elementDialog;
    $("pjElementDialog").hidden = true;
    state.elementDialog = null;
    if (dialog && dialog.type === "link" && state.canvasTool === "link") setCanvasTool("select");
  }

  function defaultCanvasElementPosition(type) {
    var frame = document.querySelector("#pjZoom .pj-group-frame");
    if (!frame) return { x: 80, y: 80 };
    var frameRect = frame.getBoundingClientRect();
    var canvasRect = $("pjCanvas").getBoundingClientRect();
    var zoom = state.zoom || 1;
    var width = type === "link" ? 360 : 240;
    var height = type === "link" ? 64 : 72;
    return {
      x: (canvasRect.left + canvasRect.width / 2 - frameRect.left) / zoom - width / 2,
      y: (canvasRect.top + canvasRect.height / 2 - frameRect.top) / zoom - height / 2
    };
  }

  function openElementDialog(type, elementId, x, y) {
    var group = state.project.groups[state.gi];
    if (!group || (type !== "text" && type !== "link")) return;
    var existing = state.canvasElements.filter(function (element) { return element.id === elementId; })[0] || null;
    var cardWidth = type === "link" ? 360 : 240;
    var cardHeight = type === "link" ? 64 : 72;
    var cardX = Number.isFinite(Number(x)) ? Number(x) : 80;
    var cardY = Number.isFinite(Number(y)) ? Number(y) : 80;
    var frame = document.querySelector("#pjZoom .pj-group-frame");
    if (frame) {
      cardX = Math.max(20, Math.min(cardX, frame.offsetWidth - cardWidth - 20));
      cardY = Math.max(60, Math.min(cardY, frame.offsetHeight - cardHeight - 20));
    }
    state.elementDialog = { type: type, id: elementId || "", groupId: stableGroupKey(group), x: cardX, y: cardY };
    $("pjElementDialogTitle").textContent = type === "text" ? (existing ? "编辑文字卡片" : "文字卡片") : (existing ? "编辑链接" : "添加链接");
    $("pjElementDialogSub").textContent = existing ? "修改后会立即保存到当前项目" : "点击画布位置已记录，保存后显示在当前分组";
    $("pjElementInputLabel").textContent = type === "text" ? "文字内容" : "网页链接";
    $("pjElementInput").placeholder = type === "text" ? "输入文字内容" : "请输入网页链接";
    $("pjElementConfirm").textContent = type === "text" ? "保存" : (existing ? "保存" : "添加");
    $("pjElementInput").value = existing ? (type === "text" ? existing.text : existing.url) : type === "link" ? "https://" : "";
    $("pjElementDialog").hidden = false;
    window.setTimeout(function () { $("pjElementInput").focus(); }, 0);
  }

  async function confirmElementDialog() {
    var dialog = state.elementDialog;
    if (!dialog) return;
    var value = String($("pjElementInput").value || "").trim();
    if (!value) { toast(dialog.type === "text" ? "请输入文字内容" : "请输入链接地址"); return; }
    if (dialog.type === "link") {
      try {
        var parsed = new URL(value);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad");
      } catch (error) { toast("链接只允许 http/https"); return; }
    }
    var existing = state.canvasElements.filter(function (element) { return element.id === dialog.id; })[0];
    if (existing) {
      if (dialog.type === "text") existing.text = value.slice(0, 2000);
      else { existing.text = linkTitleFromUrl(value); existing.url = value.slice(0, 2000); }
    } else {
      state.canvasElements.push({
        id: "elm_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
        type: dialog.type, groupId: dialog.groupId, x: dialog.x, y: dialog.y,
        width: dialog.type === "text" ? 240 : 360, height: dialog.type === "text" ? 72 : 64,
        text: dialog.type === "text" ? value.slice(0, 2000) : linkTitleFromUrl(value), url: dialog.type === "link" ? value.slice(0, 2000) : "",
        points: [], color: "#2878FF", strokeWidth: 4
      });
    }
    closeElementDialog();
    renderCanvas();
    fit();
    await saveCanvasMeta();
    toast(existing ? "画布元素已更新" : "已添加到画布");
  }

  async function deleteCanvasElement(elementId) {
    if (!elementId) return;
    state.canvasElements = state.canvasElements.filter(function (element) { return element.id !== elementId; });
    renderCanvas();
    fit();
    await saveCanvasMeta();
    toast("画布元素已删除");
  }

  async function reorderCanvasGroup(groupId, direction) {
    var siblings = customGroupSiblings(groupId);
    var index = siblings.findIndex(function (group) { return group.id === groupId; });
    var target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    var other = siblings[target];
    var groupAt = state.canvasGroups.indexOf(siblings[index]);
    var otherAt = state.canvasGroups.indexOf(other);
    if (groupAt < 0 || otherAt < 0) return;
    var swap = state.canvasGroups[groupAt];
    state.canvasGroups[groupAt] = state.canvasGroups[otherAt];
    state.canvasGroups[otherAt] = swap;
    await finishCanvasChange("分组顺序已更新", groupId);
  }

  var deleteDesignTarget = { gi: -1, designId: "", name: "" };

  function openDeleteDesignDialog(gi) {
    var designId = groupDesignId(gi);
    if (!designId) {
      toast("这份内容不是可删除的独立设计稿");
      return;
    }
    var design = state.designs[designId] || {};
    var group = state.project && state.project.groups[gi];
    deleteDesignTarget = {
      gi: gi,
      designId: designId,
      name: design.name || (group && group.designName) || (group && group.name) || "设计稿"
    };
    $("pjDeleteDesignText").textContent = "删除整份设计稿「" + deleteDesignTarget.name +
      "」？它的全部画板、评论、版本历史和分享入口都会一起删除，无法恢复。";
    $("pjDeleteDesignDialog").hidden = false;
  }

  function closeDeleteDesignDialog() {
    deleteDesignTarget = { gi: -1, designId: "", name: "" };
    $("pjDeleteDesignDialog").hidden = true;
  }

  async function confirmDeleteDesign() {
    var target = deleteDesignTarget;
    if (!target.designId) return;
    var button = $("pjDeleteDesignConfirm");
    var original = button.textContent;
    button.disabled = true;
    button.textContent = "删除中…";
    try {
      if (window.YTCloud && window.YTCloud.status().online) {
        try {
          await window.YTCloud.deleteDesign(state.pid, target.designId);
        } catch (error) {
          /* A local-only design has no server row; still remove the local copy. */
          if (!(error && error.status === 404)) throw error;
        }
      }
      if (window.DI && window.DI.merge) {
        try { await window.DI.merge(state.pid, [], [target.designId]); } catch (error) { /* local cache is best effort */ }
      }
      delete state.designs[target.designId];
      delete state.designGroups[target.designId];
      state.baseGroups = (state.baseGroups || []).filter(function (group) {
        return !(group.boards || []).some(function (board) { return board.designId === target.designId; });
      });
      rebuildProjectGroups();
      saveCanvasMeta();
      state.selBoards = {};
      state.lastDeleted = null;
      state.specSel = null;
      if (state.specMode) setSpecMode(false);
      if (state.gi >= state.project.groups.length) state.gi = Math.max(0, state.project.groups.length - 1);
      state.bi = 0;
      state.openGroups = {};
      if (state.project.groups[state.gi]) state.openGroups[state.gi] = true;
      renderAll();
      refreshDeliveryBoardIfOpen();
      closeDeleteDesignDialog();
      toast("已删除设计稿「" + target.name + "」");
    } catch (error) {
      toast((error && error.message) || "删除设计稿失败");
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function openBoardContext(clientX, clientY, key) {
    var menu = $("pjContext");
    if (!menu) return;
    if (key) state.contextBoardKey = key;
    $("pjContextBody").innerHTML = contextMenuHtml();
    menu.classList.remove("is-sub");
    menu.hidden = false;
    var rect = menu.getBoundingClientRect();
    var left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, clientX));
    var top = Math.max(12, Math.min(window.innerHeight - rect.height - 12, clientY));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    closeMenus();
  }

  function showGroupPicker(mode) {
    var menu = $("pjContext");
    var body = $("pjContextBody");
    var currentGroup = state.project.groups[state.gi];
    var customButtons = orderedCanvasGroups().map(function (entry) {
      var current = Boolean(currentGroup && currentGroup.custom && currentGroup.groupId === entry.group.id);
      var renderedIndex = customGroupIndex(entry.group.id);
      var count = renderedIndex >= 0 ? state.project.groups[renderedIndex].boards.length : 0;
      return '<button type="button" role="menuitem" data-pjctx-custom-group="' + esc(entry.group.id) + '">' +
        '<span>' + esc(entry.path) + "</span><small>" + count + " 张</small>" +
        (current ? '<svg class="pj-context-check" width="14" height="14"><use href="#pj-check"/></svg>' : "") +
        "</button>";
    }).join("");
    var automaticButtons = state.project.groups.map(function (group, index) {
      if (group.custom) return "";
      var current = index === state.gi;
      return '<button type="button" role="menuitem" data-pjctx-group="' + index + '">' +
        '<span>' + esc(group.name) + "</span><small>" + group.boards.length + " 张</small>" +
        (current ? '<svg class="pj-context-check" width="14" height="14"><use href="#pj-check"/></svg>' : "") +
        "</button>";
    }).join("");
    body.innerHTML = '<div class="pj-context-title">' +
      '<button type="button" class="pj-context-back" data-pjctx-back aria-label="返回"><svg width="14" height="14"><use href="#pj-chevron-right"/></svg></button>' +
      (mode === "move" ? "移动至分组" : "添加至分组") + "</div>" +
      '<button type="button" role="menuitem" data-pjctx-group="unassigned"><span>未分组</span><small>自动分组</small></button>' +
      customButtons + (customButtons && automaticButtons ? '<div class="pj-context-divider"></div>' : "") + automaticButtons;
    menu.classList.add("is-sub");
    var rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, parseFloat(menu.style.left) || 12)) + "px";
    menu.style.top = Math.max(12, Math.min(window.innerHeight - rect.height - 12, parseFloat(menu.style.top) || 12)) + "px";
    menu.setAttribute("data-pjctx-mode", mode);
  }

  async function assignSelectedDesignsToGroup(targetGroupId) {
    await ensureCanvasLoaded();
    var refs = selectedBoardRefs();
    var designIds = [];
    refs.forEach(function (ref) {
      if (ref.board.designId && designIds.indexOf(ref.board.designId) < 0) designIds.push(ref.board.designId);
    });
    if (!designIds.length) { toast("选中的内容不是可归档的设计稿"); return; }
    if (targetGroupId && !canvasGroupById(targetGroupId)) { toast("目标分组不存在"); return; }
    designIds.forEach(function (designId) {
      if (targetGroupId) state.designGroups[designId] = targetGroupId;
      else delete state.designGroups[designId];
    });
    rebuildProjectGroups();
    var first = null;
    state.selBoards = {};
    refs.forEach(function (ref) {
      var found = null;
      state.project.groups.forEach(function (group, gi) {
        if (found || group.virtual) return;
        group.boards.forEach(function (board, bi) {
          if (found || board.designId !== ref.board.designId || Number(board.artIndex || 0) !== Number(ref.board.artIndex || 0)) return;
          found = { gi: gi, bi: bi };
        });
      });
      if (!found) return;
      if (!first) first = found;
      state.selBoards[boardKeyOf(found.gi, found.bi)] = true;
    });
    if (first) { state.gi = first.gi; state.bi = first.bi; }
    state.openGroups[state.gi] = true;
    if (targetGroupId) openCanvasGroup(targetGroupId);
    state.folderSelected = null;
    renderAll();
    fit();
    var saved = await saveCanvasMeta();
    if (saved) toast(designIds.length + " 份设计稿已" + (targetGroupId ? "移动至 " + canvasGroupPath(targetGroupId) : "移出自定义分组"));
  }

  function moveSelectedToGroup(targetGi, copyOnly) {
    var refs = selectedBoardRefs();
    if (!refs.length) return;
    var target = state.project.groups[targetGi];
    if (!target) return;
    var moved = refs.map(function (ref) { return ref.board; });
    if (!copyOnly) {
      refs.sort(function (a, b) { return b.gi - a.gi || b.bi - a.bi; }).forEach(function (ref) {
        state.project.groups[ref.gi].boards.splice(ref.bi, 1);
      });
    }
    moved.forEach(function (board) {
      var item = copyOnly ? JSON.parse(JSON.stringify(board)) : board;
      if (copyOnly) item.name = board.name + " 副本";
      target.boards.push(item);
    });
    syncUngroupedGroup();
    state.selBoards = {};
    state.folderSelected = null;
    var start = Math.max(0, target.boards.length - moved.length);
    for (var i = start; i < target.boards.length; i += 1) {
      state.selBoards[boardKeyOf(targetGi, i)] = true;
    }
    state.gi = targetGi;
    state.bi = start;
    state.openGroups[targetGi] = true;
    renderAll();
    fit();
    toast(moved.length + " 张设计图已" + (copyOnly ? "添加至 " : "移动至 ") + target.name);
  }

  function startInlineRename() {
    var artboard = document.querySelector(".pj-artboard.is-selected");
    if (!artboard) return;
    var title = artboard.querySelector(".pj-artboard-title");
    if (!title) return;
    var key = artboard.getAttribute("data-sel-key");
    var parts = key.split("-");
    var board = state.project.groups[Number(parts[0])].boards[Number(parts[1])];
    var before = board.name;
    title.setAttribute("contenteditable", "true");
    title.classList.add("is-renaming");
    title.focus();
    var range = document.createRange();
    range.selectNodeContents(title);
    var selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    function finish(commit) {
      title.removeAttribute("contenteditable");
      title.classList.remove("is-renaming");
      var value = title.textContent.trim();
      if (commit && value && value !== before) {
        board.name = value;
        renderTree();
        toast("已重命名");
      } else {
        title.textContent = before;
      }
      title.removeEventListener("blur", onBlur);
      title.removeEventListener("keydown", onKey);
    }
    function onBlur() { finish(true); }
    function onKey(event) {
      if (event.key === "Enter") {
        event.preventDefault();
        title.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    }
    title.addEventListener("blur", onBlur);
    title.addEventListener("keydown", onKey);
  }

  function handleBoardContextAction(action) {
    var refs = selectedBoardRefs();
    var single = firstSelectedBoard();
    if (action === "rename") {
      if (refs.length > 1) {
        toast("一次只能重命名一张设计图");
        return;
      }
      closeBoardContext();
      startInlineRename();
      return;
    }
    if (action === "move" || action === "add") {
      showGroupPicker(action);
      return;
    }
    var menuRect = $("pjContext").getBoundingClientRect();
    closeBoardContext();
    if (!refs.length) return;
    if (action === "notify") {
      toast("已通知项目成员 · " + refs.length + " 张设计图");
    } else if (action === "copy") {
      copySelectedBoards();
    } else if (action === "paste") {
      pasteBoards();
    } else if (action === "share") {
      openShare();
    } else if (action === "download") {
      downloadSelectedPng();
    } else if (action === "slices") {
      openSlicePopover({ x: menuRect.right + 8, y: menuRect.top });
    } else if (action === "combo") {
      openComboDialog();
    } else if (action === "cover") {
      applyProjectCover(refs[0]);
    } else if (action === "delete") {
      deleteSelectedBoards();
    }
  }

  function loadImageSrc(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("image load failed")); };
      img.src = src;
    });
  }

  function coverCanvas(source) {
    var width = Math.max(1, source.naturalWidth || source.width || 1);
    var height = Math.max(1, source.naturalHeight || source.height || 1);
    var targetW = 480;
    var targetH = 280;
    var canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    var ctx = canvas.getContext("2d");
    var scale = Math.max(targetW / width, targetH / height);
    var sw = targetW / scale;
    var sh = targetH / scale;
    ctx.drawImage(source, (width - sw) / 2, (height - sh) / 2, sw, sh, 0, 0, targetW, targetH);
    return canvas;
  }

  function coverDataUrl(canvas) {
    var quality = 0.72;
    var data = canvas.toDataURL("image/jpeg", quality);
    while (data.length > 280000 && quality > 0.4) {
      quality -= 0.1;
      data = canvas.toDataURL("image/jpeg", quality);
    }
    return data;
  }

  async function coverSourceForRef(ref) {
    var screen = ref ? screenForRef(ref) : null;
    var designId = screen ? screen.getAttribute("data-design") : "";
    var design = designId ? state.designs[designId] : null;
    var artIndex = screen ? Number(screen.getAttribute("data-artboard") || 0) : 0;
    var artboard = design && design.artboards ? design.artboards[artIndex] : null;
    if (artboard) {
      var src = artboard.previewSrc || artboard.imageSrc || "";
      if (!src && Array.isArray(artboard.layers)) {
        var imageLayer = artboard.layers.filter(function (layer) { return layer && layer.kind === "image" && layer.src; })[0];
        if (imageLayer) src = imageLayer.src;
      }
      if (src) {
        try {
          return await loadImageSrc(src);
        } catch (error) {
          /* fall through to a vector render */
        }
      }
    }
    if (screen) {
      var shot = await rasterizeScreen(screen, 1);
      return shot.canvas;
    }
    return null;
  }

  async function applyProjectCover(ref) {
    if (!ref) {
      toast("请先选择一张设计图");
      return;
    }
    toast("正在生成项目封面…");
    try {
      var source = await coverSourceForRef(ref);
      if (!source) {
        toast("这张设计图暂时不能生成封面");
        return;
      }
      var cover = coverDataUrl(coverCanvas(source));
      var online = Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online && window.YTCloud.updateProject);
      if (online) {
        try {
          await window.YTCloud.updateProject(state.pid, { cover: cover });
        } catch (error) {
          toast("保存项目封面失败：" + ((error && error.message) || error));
          return;
        }
      }
      if (window.WB_SET_COVER) window.WB_SET_COVER(state.pid, cover);
      toast("已设置为项目封面");
    } catch (error) {
      toast("封面生成失败：" + ((error && error.message) || error));
    }
  }

  function exportBoardSlices(ref) {    var artboard = document.querySelector('.pj-artboard[data-sel-key="' + ref.key + '"]');
    var wrap = artboard && artboard.querySelector(".pj-screen");
    var designId = wrap && wrap.getAttribute("data-design");
    var design = designId ? state.designs[designId] : null;
    if (!design) {
      toast("示例画板请进入标注页导出切图");
      return;
    }
    var index = Number(wrap.getAttribute("data-artboard") || 0);
    window.DI.assetsZip(design, index).then(function (blob) {
      if (!blob) {
        toast("这个画板没有可导出的位图");
        return;
      }
      specTriggerDownload(blob, (design.name || "assets") + "-切图.zip");
      toast("切图压缩包已下载");
    });
  }

  /* ------------------- PNG / slice / combo downloads ------------------ */

  var CRC_TABLE = null;
  var RASTER_CSS = null;

  function safeFileName(value, fallback) {
    var name = String(value || "").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "");
    return name || fallback || "design";
  }

  function exportName(value, fallback) {
    var name = String(value || "").replace(/[\\/:*?"<>|]+/g, "-").replace(/^[\s.]+|[\s.]+$/g, "");
    return name || fallback || "design";
  }

  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n += 1) {
        var c = n;
        for (var k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* A standards-compliant ZIP (stored entries, UTF-8 names) so slices can be
     handed to a developer without a server or a third-party library. */
  function zipStore(files) {
    var parts = [];
    var central = [];
    var offset = 0;
    var now = new Date();
    var time = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31);
    var date = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    var encoder = new TextEncoder();

    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var data = file.bytes;
      var crc = crc32(data);
      var local = new Uint8Array(30 + nameBytes.length);
      var localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x0800, true);
      localView.setUint16(8, 0, true);
      localView.setUint16(10, time, true);
      localView.setUint16(12, date, true);
      localView.setUint32(14, crc, true);
      localView.setUint32(18, data.length, true);
      localView.setUint32(22, data.length, true);
      localView.setUint16(26, nameBytes.length, true);
      localView.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      parts.push(local, data);

      var cent = new Uint8Array(46 + nameBytes.length);
      var centView = new DataView(cent.buffer);
      centView.setUint32(0, 0x02014b50, true);
      centView.setUint16(4, 20, true);
      centView.setUint16(6, 20, true);
      centView.setUint16(8, 0x0800, true);
      centView.setUint16(10, 0, true);
      centView.setUint16(12, time, true);
      centView.setUint16(14, date, true);
      centView.setUint32(16, crc, true);
      centView.setUint32(20, data.length, true);
      centView.setUint32(24, data.length, true);
      centView.setUint16(28, nameBytes.length, true);
      centView.setUint32(42, offset, true);
      cent.set(nameBytes, 46);
      central.push(cent);

      offset += local.length + data.length;
    });

    var centralSize = central.reduce(function (sum, item) { return sum + item.length; }, 0);
    var end = new Uint8Array(22);
    var endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, files.length, true);
    endView.setUint16(10, files.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end]), { type: "application/zip" });
  }

  function canvasBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (!canvas) { reject(new Error("no canvas")); return; }
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error("no png"));
      }, "image/png");
    });
  }

  function blobBytes(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer().then(function (buffer) { return new Uint8Array(buffer); });
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(new Uint8Array(reader.result)); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsArrayBuffer(blob);
    });
  }

  function fontsReady() {
    if (!document.fonts || !document.fonts.ready) return Promise.resolve();
    return Promise.race([
      document.fonts.ready,
      new Promise(function (resolve) { window.setTimeout(resolve, 1500); })
    ]);
  }

  function rasterCss() {
    if (RASTER_CSS) return RASTER_CSS;
    var rules = [];
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      var list;
      try {
        list = sheet.cssRules;
      } catch (error) {
        return;
      }
      Array.prototype.forEach.call(list, function (rule) {
        if (rule.type === 3) return;
        rules.push(rule.cssText);
      });
    });
    RASTER_CSS = rules.join("\n");
    return RASTER_CSS;
  }

  function rootCustomProps() {
    var computed = window.getComputedStyle(document.documentElement);
    var out = [];
    for (var i = 0; i < computed.length; i += 1) {
      var prop = computed[i];
      if (prop.indexOf("--") === 0) out.push(prop + ":" + computed.getPropertyValue(prop).trim());
    }
    return out.join(";");
  }

  function loadSvgImage(svg) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        reject(new Error("canvas render failed"));
      };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }

  /* Paint a board through its own DOM and CSS, so the PNG matches what the
     canvas shows (shapes, gradients, text, imported layers) without a
     server-side renderer. */
  function rasterizeScreen(screen, scale) {
    scale = scale > 0 ? scale : 1;
    var width = screen.offsetWidth || parseFloat(screen.style.width) || 375;
    var height = screen.offsetHeight || parseFloat(screen.style.height) || 812;
    var clone = screen.cloneNode(true);
    clone.removeAttribute("id");
    Array.prototype.forEach.call(clone.querySelectorAll(".pj-spec-overlay, .pj-comment-pin"), function (node) {
      node.parentNode.removeChild(node);
    });
    clone.classList.remove("is-commentable");
    clone.style.transform = "none";
    clone.style.margin = "0";

    var extra = [
      ".pj-raster-root{position:relative;margin:0;padding:0;background:transparent;}",
      ".pj-raster-root .pj-screen{box-shadow:none!important;border-radius:0!important;margin:0!important;}",
      ".pj-raster-root *{animation:none!important;transition:none!important;}"
    ].join("");
    var serialized = new XMLSerializer().serializeToString(clone);
    var css = ".pj-raster-root{" + rootCustomProps() + "}\n" +
      rasterCss() + extra;
    css = css.replace(/<\/style/gi, "<\\/style").replace(/]]>/g, "]]]]><![CDATA[>");
    var html = '<div xmlns="http://www.w3.org/1999/xhtml" class="pj-raster-holder" style="margin:0;padding:0;width:' + width + "px;height:" + height + 'px">' +
      "<style>" + "<![CDATA[" + css + "]]>" + "</style>" +
      '<div class="pj-raster-root">' + serialized + "</div></div>";
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + Math.round(width * scale) + '" height="' + Math.round(height * scale) +
      '" viewBox="0 0 ' + width + " " + height + '">' +
      '<foreignObject x="0" y="0" width="' + width + '" height="' + height + '">' +
      html + "</foreignObject></svg>";

    return loadSvgImage(svg).then(function (img) {
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      var ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return { canvas: canvas, width: width, height: height };
    });
  }

  function orderedSelectedRefs() {
    return selectedBoardRefs().sort(function (a, b) {
      return a.gi - b.gi || a.bi - b.bi;
    });
  }

  function screenForRef(ref) {
    var artboard = document.querySelector('.pj-artboard[data-sel-key="' + ref.key + '"]');
    return artboard ? artboard.querySelector(".pj-screen") : null;
  }

  /* The rendered board picture is the ceiling for raster slices. A Figma SVG
     (previewVector) or a vector source has no such ceiling. */
  function boardSourceRatio(ref) {
    var board = ref && ref.board;
    if (!board) return 3;
    var design = board.designId ? state.designs[board.designId] : null;
    var artboard = design && design.artboards ? design.artboards[board.artIndex] : null;
    var source = artboard || board;
    if (source.previewVector) return 3;
    if (source.previewWidth && source.width) {
      return Math.max(1, Math.min(4, source.previewWidth / source.width));
    }
    return 3;
  }

  function renderBoardShots(refs, scale) {
    var shots = [];
    return fontsReady().then(function () {
      return refs.reduce(function (chain, ref) {
        return chain.then(function () {
          var screen = screenForRef(ref);
          var holder = null;
          if (!screen) {
            /* Virtualized overviews do not keep a screen for every board.
               Build one offscreen so batch export still covers the selection. */
            holder = document.createElement("div");
            holder.style.cssText = "position:absolute;left:-99999px;top:0;width:1px;height:1px;overflow:hidden;";
            holder.innerHTML = screenFor(ref.board, state.project);
            document.body.appendChild(holder);
            screen = holder.querySelector(".pj-screen");
            if (screen && screen.getAttribute("data-design") && window.DI) window.DI.attachBoard(screen);
          }
          if (!screen) {
            if (holder) holder.remove();
            return null;
          }
          return rasterizeScreen(screen, scale).then(function (shot) {
            if (holder) holder.remove();
            shot.ref = ref;
            shots.push(shot);
          }, function (error) {
            if (holder) holder.remove();
            throw error;
          });
        });
      }, Promise.resolve());
    }).then(function () {
      return shots;
    });
  }

  function downloadPngRefs(refs) {
    if (!refs || !refs.length) {
      toast("没有可导出的设计图");
      return;
    }
    toast("正在准备设计图…");
    renderBoardShots(refs, 2).then(function (shots) {
      if (!shots.length) {
        toast("没有可导出的设计图");
        return;
      }
      if (shots.length === 1) {
        return canvasBlob(shots[0].canvas).then(function (blob) {
          specTriggerDownload(blob, exportName(shots[0].ref.board.name, "design") + ".png");
          toast("下载完成 (1/1)");
        });
      }
      return Promise.all(shots.map(function (shot) {
        return canvasBlob(shot.canvas).then(function (blob) {
          return blobBytes(blob).then(function (bytes) {
            return { name: exportName(shot.ref.board.name, "design") + ".png", bytes: bytes };
          });
        });
      })).then(function (entries) {
        var used = {};
        entries.forEach(function (entry) {
          var base = entry.name.replace(/\.png$/, "");
          var n = used[base] || 0;
          used[base] = n + 1;
          if (n) entry.name = base + " (" + n + ").png";
        });
        var zip = zipStore(entries);
        specTriggerDownload(zip, exportName(state.project.name, "project") + ".zip");
        toast("下载完成 (" + entries.length + "/" + entries.length + ")");
      });
    }).catch(function (error) {
      if (window.console) window.console.error("PNG export failed", error);
      toast("下载出错了");
    });
  }

  function downloadSelectedPng() {
    var refs = orderedSelectedRefs();
    if (!refs.length) {
      toast("请先选择一张设计图");
      return;
    }
    downloadPngRefs(refs);
  }

  function downloadAllProjectPng() {
    var refs = [];
    (state.project.groups || []).forEach(function (group, gi) {
      if (group.virtual) return;
      group.boards.forEach(function (board, bi) {
        refs.push({ key: boardKeyOf(gi, bi), gi: gi, bi: bi, board: board });
      });
    });
    downloadPngRefs(refs);
  }

  function selectAllProjectBoards() {
    var keys = [];
    (state.project.groups || []).forEach(function (group, gi) {
      if (group.virtual) return;
      group.boards.forEach(function (board, bi) { keys.push(boardKeyOf(gi, bi)); });
    });
    if (!keys.length) { toast("当前项目还没有设计图"); return; }
    selectBoardKeys(keys, false);
    renderCanvas();
    fit();
    toast("已全选 " + keys.length + " 张设计图");
  }

  function sliceTargets(screen) {
    var rect = visualRect(screen);
    var width = screen.offsetWidth;
    var height = screen.offsetHeight;
    if (!rect.width || !width || !height) return [];
    var sx = width / rect.width;
    var sy = height / rect.height;
    var out = [];
    var seen = {};

    function addBox(el, slice) {
      if (!el || el === screen) return;
      var box = visualRect(el);
      if (box.width < 4 || box.height < 4) return;
      var x = Math.max(0, (box.left - rect.left) * sx);
      var y = Math.max(0, (box.top - rect.top) * sy);
      var w = Math.min(width - x, box.width * sx);
      var h = Math.min(height - y, box.height * sy);
      if (w < 4 || h < 4) return;
      if (w * h > width * height * 0.94) return;
      var key = Math.round(x) + "," + Math.round(y) + "," + Math.round(w) + "," + Math.round(h);
      if (seen[key]) return;
      seen[key] = 1;
      var layer = el.__diLayer || {};
      out.push({
        name: (slice && slice.name) || el.getAttribute("data-spec-name") || el.getAttribute("alt") || layer.name || "切图",
        x: x, y: y, w: w, h: h,
        scales: slice && Array.isArray(slice.scales) ? slice.scales : null,
        format: slice && slice.format ? slice.format : "",
        marked: Boolean(slice)
      });
    }

    var markedCount = 0;
    Array.prototype.forEach.call(screen.querySelectorAll("[data-di-index]"), function (el) {
      var layer = el.__diLayer;
      if (!layer || !layer.slice || !layer.slice.enabled) return;
      markedCount += 1;
      addBox(el, layer.slice);
    });
    if (markedCount) return out.slice(0, 50);

    Array.prototype.forEach.call(screen.querySelectorAll("[data-spec-kind='image']"), function (el) {
      addBox(el, null);
    });
    Array.prototype.forEach.call(screen.querySelectorAll("img"), function (el) {
      var owner = el.closest("[data-spec-kind='image']");
      if (!owner || owner === screen) addBox(el, null);
    });
    out = out.filter(function (a, index) {
      return !out.some(function (b, other) {
        if (index === other) return false;
        if (b.w * b.h <= a.w * a.h) return false;
        return b.x <= a.x + 1 && b.y <= a.y + 1 &&
          b.x + b.w >= a.x + a.w - 1 && b.y + b.h >= a.y + a.h - 1;
      });
    });
    return out.slice(0, 12);
  }

  function cropCanvas(source, x, y, w, h, scale) {
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext("2d");
    ctx.drawImage(source, Math.round(x * scale), Math.round(y * scale), Math.round(w * scale), Math.round(h * scale),
      0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function scaleCanvas(source, factor) {
    if (factor === 1) return source;
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * factor));
    canvas.height = Math.max(1, Math.round(source.height * factor));
    var ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function openSlicePopover(anchor, refs) {
    refs = refs && refs.length ? refs : orderedSelectedRefs();
    if (!refs.length) {
      toast("请先选择设计图");
      return;
    }
    state.sliceRefs = refs;
    $("pjSliceName").value = state.project.name || "切图";
    $("pjSliceStyle").value = "png";
    $("pjSlicePlatform").value = "ios";
    $("pjSliceCompress").value = "none";
    var ratios = refs.map(boardSourceRatio);
    var minRatio = ratios.length ? Math.min.apply(null, ratios) : 3;
    /* Default to the sharpest scale the source can actually deliver. */
    var defaultScale = Math.max(1, Math.min(3, Math.floor(minRatio + 0.01)));
    state.sliceScales = {};
    state.sliceScales[String(defaultScale)] = true;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-slice-scales input"), function (input) {
      input.checked = Number(input.value) === defaultScale;
    });
    var sourceNote = $("pjSliceSourceNote");
    if (sourceNote) {
      if (minRatio < 2.99) {
        sourceNote.hidden = false;
        sourceNote.textContent = "当前画板源图约 " + (Math.round(minRatio * 10) / 10) + "x；高于该倍率的切图会放大位图。";
      } else {
        sourceNote.hidden = true;
      }
    }
    $("pjSliceDownload").disabled = false;

    var pop = $("pjSlicePop");
    pop.hidden = false;
    var rect = pop.getBoundingClientRect();
    var left = 12;
    var top = 12;
    if (window.innerWidth > 767) {
      var menu = $("pjContext");
      var menuRect = menu && !menu.hidden ? menu.getBoundingClientRect() : null;
      var ax = anchor && anchor.x != null ? anchor.x : (menuRect ? menuRect.right + 8 : window.innerWidth / 2 + 60);
      var ay = anchor && anchor.y != null ? anchor.y : (menuRect ? menuRect.top : 80);
      left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, ax));
      top = Math.max(12, Math.min(window.innerHeight - rect.height - 12, ay));
    }
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }

  function closeSlicePopover() {
    $("pjSlicePop").hidden = true;
    state.sliceRefs = [];
  }

  function sliceScaleList() {
    return [1, 2, 3].filter(function (scale) { return Boolean(state.sliceScales[String(scale)]); });
  }

  function downloadSlicesFromPopover() {
    var refs = state.sliceRefs && state.sliceRefs.length ? state.sliceRefs : orderedSelectedRefs();
    var scales = sliceScaleList();
    if (!refs.length) {
      toast("请先选择设计图");
      return;
    }
    if (!scales.length) {
      toast("请至少选择一项下载");
      return;
    }
    var maxScale = Math.max.apply(null, scales);
    var sourceRatio = Math.min.apply(null, refs.map(boardSourceRatio));
    var zipName = String($("pjSliceName").value || state.project.name || "切图").replace(/[\\/:*?"<>|]+/g, "／");
    var entries = [];
    var used = {};
    var count = 0;
    toast(maxScale > sourceRatio + 0.01
      ? "源图约 " + (Math.round(sourceRatio * 10) / 10) + "x，@" + maxScale + "x 会放大位图，正在打包"
      : "正在打包");
    $("pjSliceDownload").disabled = true;

    renderBoardShots(refs, Math.min(3, maxScale)).then(function (shots) {
      return shots.reduce(function (chain, shot) {
        return chain.then(function () {
          var screen = screenForRef(shot.ref);
          var boardName = exportName(shot.ref.board.name, "design");
          var slices = screen ? sliceTargets(screen) : [];
          if (!slices.length) slices = [{ name: boardName, x: 0, y: 0, w: shot.width, h: shot.height }];
          return slices.reduce(function (row, slice) {
            return row.then(function () {
              var base = exportName(slice.name, "切图");
              var sliceScales = (Array.isArray(slice.scales) ? slice.scales : [])
                .filter(function (scale) { return scale >= 1 && scale <= Math.min(3, maxScale); });
              if (!sliceScales.length) sliceScales = scales;
              var cropScale = Math.min(3, maxScale);
              var crop = cropCanvas(shot.canvas, slice.x, slice.y, slice.w, slice.h, cropScale);
              var crops = {};
              sliceScales.forEach(function (scale) {
                crops[scale] = scaleCanvas(crop, scale / cropScale);
              });
              return sliceScales.reduce(function (blobChain, scale) {
                return blobChain.then(function () {
                  return canvasBlob(crops[scale]).then(function (blob) {
                    return blobBytes(blob).then(function (bytes) {
                      var suffix = scale > 1 ? "@" + scale + "x" : "";
                      var key = base + "|" + scale;
                      var n = used[key] || 0;
                      used[key] = n + 1;
                      entries.push({
                        name: base + suffix + (n ? "(" + n + ")" : "") + ".png",
                        bytes: bytes
                      });
                      count += 1;
                    });
                  });
                });
              }, Promise.resolve());
            });
          }, Promise.resolve());
        });
      }, Promise.resolve());
    }).then(function () {
      if (!entries.length) {
        toast("当前页面没有标记过的切图");
        $("pjSliceDownload").disabled = false;
        return;
      }
      var zip = zipStore(entries);
      specTriggerDownload(zip, zipName + "_slices.zip");
      closeSlicePopover();
      toast("下载完成 (" + count + "/" + count + ")");
    }).catch(function (error) {
      if (window.console) window.console.error("slice export failed", error);
      toast("下载出错了");
      $("pjSliceDownload").disabled = false;
    });
  }

  function boardStageRect(ref) {
    var screen = screenForRef(ref);
    var frame = $("pjZoom").firstElementChild;
    if (!screen || !frame) return null;
    var sr = visualRect(screen);
    var fr = visualRect(frame);
    var scale = fr.width ? frame.offsetWidth / fr.width : 1;
    return {
      x: (sr.left - fr.left) * scale,
      y: (sr.top - fr.top) * scale,
      w: sr.width * scale,
      h: sr.height * scale
    };
  }

  function composeComposite(shots, width, height) {
    var boxes = shots.map(function (shot) {
      return { shot: shot, rect: boardStageRect(shot.ref) };
    }).filter(function (item) {
      return item.rect && item.rect.w > 0 && item.rect.h > 0;
    });
    if (!boxes.length) {
      boxes = shots.map(function (shot, index) {
        return {
          shot: shot,
          rect: { x: index * (shot.width + 40), y: 0, w: shot.width, h: shot.height }
        };
      });
    }
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    boxes.forEach(function (item) {
      minX = Math.min(minX, item.rect.x);
      minY = Math.min(minY, item.rect.y);
      maxX = Math.max(maxX, item.rect.x + item.rect.w);
      maxY = Math.max(maxY, item.rect.y + item.rect.h);
    });
    var boundsW = Math.max(1, maxX - minX);
    var boundsH = Math.max(1, maxY - minY);
    var margin = Math.round(Math.min(width, height) * 0.04);
    var scale = Math.min((width - margin * 2) / boundsW, (height - margin * 2) / boundsH);
    scale = Math.max(scale, 0.0001);
    var offsetX = (width - boundsW * scale) / 2 - minX * scale;
    var offsetY = (height - boundsH * scale) / 2 - minY * scale;

    function paint(targetW, targetH) {
      var canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      var ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.clearRect(0, 0, targetW, targetH);
      var factor = targetW / width;
      boxes.forEach(function (item) {
        var x = (offsetX + item.rect.x * scale) * factor;
        var y = (offsetY + item.rect.y * scale) * factor;
        var w = item.rect.w * scale * factor;
        var h = item.rect.h * scale * factor;
        ctx.drawImage(item.shot.canvas, x, y, w, h);
      });
      return canvas;
    }

    return paint(width, height);
  }

  function comboDimensions(quality) {
    if (quality === "high") return { width: 16384, height: 9216 };
    return { width: 7680, height: 4320 };
  }

  function closeComboDialog() {
    $("pjComboDialog").hidden = true;
    $("pjComboPreview").innerHTML = "";
    if (state.comboPreviewTimer) {
      window.clearTimeout(state.comboPreviewTimer);
      state.comboPreviewTimer = 0;
    }
    state.comboShots = [];
    state.comboRefs = [];
    state.comboCanvas = null;
  }

  function renderComboPreview() {
    if ($("pjComboDialog").hidden) return;
    var shots = state.comboShots || [];
    if (!shots.length) return;
    var preview = $("pjComboPreview");
    var boxW = preview.clientWidth || 952;
    var targetW = Math.min(1920, Math.max(640, Math.round(boxW * 2)));
    var targetH = Math.round(targetW * 9 / 16);
    var canvas = composeComposite(shots, targetW, targetH);
    if (!canvas) {
      closeComboDialog();
      toast("组合图生成失败，请重试");
      return;
    }
    state.comboCanvas = canvas;
    preview.innerHTML = "";
    preview.appendChild(canvas);
    $("pjComboDownload").disabled = false;
  }

  function openComboDialog() {
    var refs = orderedSelectedRefs();
    if (refs.length < 2) {
      toast("至少选中 2 张设计图哦!");
      return;
    }
    closeBoardContext();
    closeSlicePopover();
    state.comboRefs = refs;
    state.comboQuality = "normal";
    state.comboType = "png";
    state.comboShots = [];
    state.comboCanvas = null;
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pjComboQuality"]'), function (input) {
      input.checked = input.value === "normal";
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pjComboType"]'), function (input) {
      input.checked = input.value === "png";
    });
    $("pjComboPreview").innerHTML = '<span class="pj-combo-loading">正在生成预览…</span>';
    $("pjComboDownload").disabled = true;
    $("pjComboDialog").hidden = false;

    renderBoardShots(refs, 2).then(function (shots) {
      if ($("pjComboDialog").hidden) return;
      if (!shots.length) {
        closeComboDialog();
        toast("没有可拼接的设计图");
        return;
      }
      state.comboShots = shots;
      renderComboPreview();
    }).catch(function () {
      closeComboDialog();
      toast("组合图生成失败，请重试");
    });
  }

  function downloadComboImage() {
    if (!state.comboShots || !state.comboShots.length) {
      toast("预览还在生成中，请稍候");
      return;
    }
    var dims = comboDimensions(state.comboQuality);
    var ext = state.comboType === "jpeg" ? "jpeg" : "png";
    var type = ext === "jpeg" ? "image/jpeg" : "image/png";
    var projectName = String(state.project.name || "项目").replace(/[\\/:*?"<>|]+/g, "／");
    var shots = state.comboShots.slice();
    toast("正在下载组合图…");
    $("pjComboDownload").disabled = true;

    function attempt(size) {
      return Promise.resolve().then(function () {
        var canvas = composeComposite(shots, size.width, size.height);
        if (!canvas) throw new Error("canvas unavailable");
        return new Promise(function (resolve, reject) {
          canvas.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error("no image"));
          }, type, 0.92);
        });
      }).then(function (blob) {
        specTriggerDownload(blob, projectName + " 组合图." + ext);
        toast("下载完成 (1/1)");
        closeComboDialog();
      });
    }

    attempt(dims).catch(function () {
      if (state.comboQuality === "high") {
        return attempt({ width: 8192, height: 4608 });
      }
      return null;
    }).catch(function (error) {
      if (window.console) window.console.error("combo export failed", error);
      toast("下载出错了");
      $("pjComboDownload").disabled = false;
    });
  }

  function toast(message) {
    var el = $("pjToast");
    el.textContent = message;
    el.hidden = false;
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      el.hidden = true;
    }, 2200);
  }

  function openTreeDrawer() {
    $("pjTree").classList.add("is-open");
    $("pjScrim").hidden = false;
  }

  function closeTreeDrawer() {
    $("pjTree").classList.remove("is-open");
    $("pjScrim").hidden = true;
  }

  function avatarInitial() {
    var account = window.YT_SESSION ? window.YT_SESSION.account() : "";
    if (!account) return "D";
    var base = account.indexOf("@") > 0 ? account.split("@")[0] : account;
    return (base.charAt(0) || "D").toUpperCase();
  }

  function throttleFrame(fn) {
    var raf = 0;
    return function () {
      if (raf) return;
      raf = window.requestAnimationFrame(function () {
        raf = 0;
        fn();
      });
    };
  }

  /* ================================================================== *
   * 标注 / inspect                                                      *
   *  A developer flow: pick any element on a board, read its size,      *
   *  spacing, type and appearance, measure to a second element, and     *
   *  copy the CSS (or an iOS / Android snippet).                        *
   * ================================================================== */

  var SPEC_CLASS_NAMES = {
    "pj-d-abouthead": "关于标题",
    "pj-d-agree": "协议说明",
    "pj-d-avatar-sm": "头像",
    "pj-d-browser": "浏览器窗口",
    "pj-d-browserbar": "窗口工具栏",
    "pj-d-browserbody": "窗口内容",
    "pj-d-bsidebar": "侧边栏",
    "pj-d-bmain": "主内容区",
    "pj-d-bhero": "内容主图",
    "pj-d-brow": "内容列表",
    "pj-d-btnrow": "按钮组",
    "pj-d-buy-ico": "图标按钮",
    "pj-d-buybar": "底部购买栏",
    "pj-d-camp-art": "活动插画",
    "pj-d-camp-card": "活动商品卡",
    "pj-d-camp-cta": "活动按钮",
    "pj-d-camp-grid": "活动商品网格",
    "pj-d-camp-hero": "活动首屏",
    "pj-d-camp-strip": "活动导航条",
    "pj-d-camp-tag": "活动标签",
    "pj-d-cards": "推荐列表",
    "pj-d-cart-item": "购物车商品",
    "pj-d-cart-thumb": "商品缩略图",
    "pj-d-case": "案例卡片",
    "pj-d-caseart": "案例封面",
    "pj-d-casegrid": "案例网格",
    "pj-d-casehead": "案例标题",
    "pj-d-check": "复选框",
    "pj-d-checkout": "结算栏",
    "pj-d-chips": "分类标签",
    "pj-d-coupon": "优惠券",
    "pj-d-detail-body": "商品信息",
    "pj-d-detail-hero": "商品主图",
    "pj-d-detail-sub": "商品副标题",
    "pj-d-divider": "分割线",
    "pj-d-eye": "显示密码",
    "pj-d-featrow": "功能列表",
    "pj-d-field": "输入框",
    "pj-d-floatcard": "浮动卡片",
    "pj-d-formgrid": "表单网格",
    "pj-d-hero": "推荐横幅",
    "pj-d-hero-art": "主图插画",
    "pj-d-hero-chip": "活动标签",
    "pj-d-hero-copy": "横幅文案",
    "pj-d-ico-btn": "图标按钮",
    "pj-d-lines": "文本占位",
    "pj-d-link": "文字操作",
    "pj-d-login-back": "返回按钮",
    "pj-d-login-mark": "品牌标识",
    "pj-d-login-sub": "登录副标题",
    "pj-d-login-title": "登录标题",
    "pj-d-logos": "客户标识",
    "pj-d-masonry": "瀑布流",
    "pj-d-mcard": "内容卡片",
    "pj-d-menu-list": "菜单列表",
    "pj-d-menu-row": "菜单项",
    "pj-d-mhead": "顶部问候",
    "pj-d-mhello": "问候语",
    "pj-d-mtag": "卡片标签",
    "pj-d-or": "分割线",
    "pj-d-orb": "装饰球",
    "pj-d-order": "订单卡片",
    "pj-d-order-foot": "订单操作",
    "pj-d-order-row": "订单商品",
    "pj-d-order-top": "订单状态",
    "pj-d-pagehead": "页面标题栏",
    "pj-d-pcard": "推荐卡片",
    "pj-d-pimg": "卡片封面",
    "pj-d-poster-art": "海报插画",
    "pj-d-poster-foot": "海报页脚",
    "pj-d-poster-sub": "海报副标题",
    "pj-d-poster-title": "海报标题",
    "pj-d-poster-top": "海报日期",
    "pj-d-price": "价格",
    "pj-d-primary": "主按钮",
    "pj-d-profile-avatar": "头像",
    "pj-d-profile-head": "个人资料头部",
    "pj-d-profile-row": "用户信息",
    "pj-d-profile-set": "设置按钮",
    "pj-d-quick": "快捷入口",
    "pj-d-round": "圆形按钮",
    "pj-d-search": "搜索框",
    "pj-d-section": "区块标题",
    "pj-d-socials": "第三方登录",
    "pj-d-spec": "规格选择",
    "pj-d-splash-dots": "轮播指示",
    "pj-d-splash-foot": "品牌页脚",
    "pj-d-splash-mark": "品牌标识",
    "pj-d-splash-name": "品牌名",
    "pj-d-splash-slogan": "品牌标语",
    "pj-d-split": "图文切换",
    "pj-d-stats": "数据统计",
    "pj-d-status": "状态栏",
    "pj-d-status-icons": "状态图标",
    "pj-d-subart": "产品插画",
    "pj-d-subhero": "产品首屏",
    "pj-d-summary": "金额汇总",
    "pj-d-swatches": "色板",
    "pj-d-sysblock": "组件区块",
    "pj-d-syscard": "组件卡片",
    "pj-d-syscards": "卡片列表",
    "pj-d-syscover": "卡片封面",
    "pj-d-syshead": "规范标题",
    "pj-d-tabbar": "底部标签栏",
    "pj-d-tags": "服务标签",
    "pj-d-team": "团队照片",
    "pj-d-teamart": "团队照片",
    "pj-d-thumb": "项目缩略图",
    "pj-d-typelist": "字体列表",
    "pj-d-values": "价值观列表",
    "pj-d-webart": "首屏插图",
    "pj-d-webcopy": "首屏文案",
    "pj-d-webcta": "行动按钮",
    "pj-d-webfeatures": "功能列表",
    "pj-d-webhero": "网站首屏",
    "pj-d-weblinks": "导航链接",
    "pj-d-weblogo": "品牌标识",
    "pj-d-websub": "补充说明",
    "pj-d-webtop": "顶部导航"
  };

  var SPEC_IMAGE_HINTS = [
    "thumb", "cover", "art", "browser", "pimg", "caseart", "teamart",
    "poster-art", "floatcard", "hero-art", "syscover", "q0", "q1", "q2", "q3"
  ];

  function readSpecSettings() {
    try {
      var saved = JSON.parse(window.localStorage.getItem("yt_spec_settings") || "null");
      if (saved && typeof saved === "object") {
        return {
          /* older builds stored { rounding, colorMode, sliceGuides }; map rounding onto the switch */
          keepDecimals: typeof saved.keepDecimals === "boolean" ? saved.keepDecimals : saved.rounding !== "integer",
          colorMode: ["rgb", "rgba", "hex"].indexOf(saved.colorMode) >= 0 ? saved.colorMode : "rgba",
          hideSliceGuides: saved.hideSliceGuides === true
        };
      }
    } catch (error) { /* private mode */ }
    return { keepDecimals: true, colorMode: "rgba", hideSliceGuides: false };
  }

  function saveSpecSettings() {
    try { window.localStorage.setItem("yt_spec_settings", JSON.stringify(state.specSettings)); } catch (error) { /* private mode */ }
  }

  function fmt(value) {
    var n = Math.round(Number(value) * 10) / 10;
    return String(state.specSettings.keepDecimals ? n : Math.round(n));
  }

  function isTextLeaf(el) {
    var tag = el.tagName.toLowerCase();
    if (!/^(h1|h2|h3|h4|p|b|strong|small|span|em|label|button|a)$/.test(tag)) return false;
    var text = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 42) return false;
    var children = el.children;
    for (var i = 0; i < children.length; i += 1) {
      if (!/^(BR|I|B|SMALL|SPAN|EM)$/.test(children[i].tagName)) return false;
    }
    return true;
  }

  function annotateBoard(screen, boardName) {
    screen.setAttribute("data-spec-name", boardName || "画板");
    screen.setAttribute("data-spec-kind", "board");
    screen.setAttribute("data-spec-depth", "0");

    var nodes = screen.querySelectorAll("*");
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      var cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      var rect = visualRect(el);
      if (rect.width < 1 || rect.height < 1) continue;

      if (el.getAttribute("data-spec-keep") === "1") {
        if (!el.getAttribute("data-spec-depth")) el.setAttribute("data-spec-depth", "1");
        continue;
      }

      var tokens = typeof el.className === "string" ? el.className.split(/\s+/) : [];
      var name = "";
      var kind = "shape";
      for (var t = 0; t < tokens.length; t += 1) {
        if (SPEC_CLASS_NAMES[tokens[t]]) {
          name = SPEC_CLASS_NAMES[tokens[t]];
          break;
        }
      }
      if (name) {
        var joined = tokens.join(" ");
        for (var h = 0; h < SPEC_IMAGE_HINTS.length; h += 1) {
          if (joined.indexOf(SPEC_IMAGE_HINTS[h]) > -1) {
            kind = "image";
            break;
          }
        }
      } else if (isTextLeaf(el)) {
        name = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 22);
        if (!name) continue;
        kind = "text";
      } else {
        continue;
      }

      el.setAttribute("data-spec-name", name);
      el.setAttribute("data-spec-kind", kind);

      var depth = 0;
      var p = el.parentElement;
      while (p && p !== screen) {
        if (p.hasAttribute("data-spec-name")) depth += 1;
        p = p.parentElement;
      }
      el.setAttribute("data-spec-depth", String(depth + 1));
    }

    var wrap = screen.parentElement;
    if (wrap && !wrap.querySelector(".pj-spec-overlay")) {
      var overlay = document.createElement("div");
      overlay.className = "pj-spec-overlay";
      overlay.setAttribute("aria-hidden", "true");
      overlay.innerHTML =
        '<div class="pj-spec-box pj-spec-hover" hidden><span class="pj-spec-tag"></span></div>' +
        '<div class="pj-spec-box pj-spec-selected" hidden><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i><span class="pj-spec-tag"></span></div>' +
        '<div class="pj-spec-measure" hidden></div>';
      wrap.appendChild(overlay);
    }
  }

  function specScreen() {
    /* a layer picked on a board that has been drawn away is not on the page any more */
    if (state.specSel && state.specSel.isConnected && state.specSel.closest && state.specSel.closest(".pj-screen")) {
      return state.specSel.closest(".pj-screen");
    }
    var key = boardId(state.gi, state.bi);
    var wrap = document.querySelector('.pj-screen-wrap[data-board-key="' + key + '"]');
    var found = wrap ? wrap.querySelector(".pj-screen") : null;
    return found || document.querySelector(".pj-screen");
  }

  /* The title of the open board sits at the board's top-left corner and travels with it. The
     corner is measured inside #pjWorld while the page is still (a pan only moves the world,
     so the measurement holds through it), and the title is placed from that measurement on
     every pan and zoom, in the same frame as the transform. It goes wherever the board goes,
     only never under the page list, which floats over the left of the canvas: there it stops
     at the panel's edge until the corner comes out again. Without a board it centres again. */
  var specCrumbAnchor = null;

  function placeSpecCrumb() {
    var crumb = $("pjSpCrumb");
    if (!crumb || crumb.hidden || !state.specMode) return;
    var screen = specScreen();
    var centred = !screen || !screen.isConnected || state.specView === "code";
    if (!centred && !state.dragging) {
      var world = $("pjWorld");
      var node = screen;
      var x = 0;
      var y = 0;
      while (node && node !== world) {
        x += node.offsetLeft;
        y += node.offsetTop;
        node = node.offsetParent;
      }
      specCrumbAnchor = node === world ? {
        x: x,
        y: y,
        room: $("pjCanvas").clientWidth,
        height: crumb.offsetHeight || 22,
        /* the page list floats over the left of the canvas on a desktop width */
        minLeft: window.innerWidth >= 768 && !$("projectPage").classList.contains("pj-spec-nolist") ? 272 : -1e6,
        drawer: window.innerWidth >= 768 ? 410 : 0
      } : null;
    }
    if (centred || !specCrumbAnchor) {
      crumb.classList.add("is-centred");
      crumb.style.left = crumb.style.top = crumb.style.maxWidth = "";
      return;
    }
    var anchor = specCrumbAnchor;
    var zoom = state.zoom || 1;
    var left = Math.max(anchor.minLeft, state.panX + anchor.x * zoom);
    crumb.classList.remove("is-centred");
    crumb.style.left = Math.round(left) + "px";
    crumb.style.top = Math.round(state.panY + anchor.y * zoom - anchor.height - 10) + "px";
    /* a long name ends with an ellipsis before the drawer; once the corner is under the drawer,
       the title goes under with the board */
    crumb.style.maxWidth = Math.max(60, Math.floor(anchor.room - anchor.drawer - left - 8)) + "px";
  }

  function specKindName(kind) {
    if (kind === "text") return "文本";
    if (kind === "image") return "图片";
    if (kind === "board") return "画板";
    return "形状";
  }

  function specKindGlyph(kind) {
    if (kind === "text") return "T";
    if (kind === "image") return "▧";
    if (kind === "board") return "画";
    return "□";
  }

  function normalizeColor(value) {
    if (!value) return null;
    if (value === "transparent" || /rgba\(0,\s*0,\s*0,\s*0\)/.test(value)) return null;
    var m = value.match(/rgba?\(([^)]+)\)/);
    if (!m) return { css: value, hex: value, alpha: 1 };
    var parts = m[1].split(",").map(function (part) { return parseFloat(part); });
    var alpha = parts.length > 3 ? parts[3] : 1;
    if (alpha === 0) return null;
    var hex = "#" + parts.slice(0, 3).map(function (channel) {
      var h = Math.max(0, Math.min(255, Math.round(channel))).toString(16);
      return h.length === 1 ? "0" + h : h;
    }).join("").toUpperCase();
    return { css: value, hex: hex, alpha: alpha };
  }

  function borderValue(cs) {
    var width = parseFloat(cs.borderTopWidth) || 0;
    if (!width) return null;
    var color = normalizeColor(cs.borderTopColor);
    return {
      width: width,
      style: cs.borderTopStyle,
      color: color ? color.hex : cs.borderTopColor,
      css: fmt(width) + "px " + cs.borderTopStyle + " " + (color ? color.hex : cs.borderTopColor)
    };
  }

  function radiusValue(cs) {
    var values = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
    var all = true;
    for (var i = 1; i < values.length; i += 1) {
      if (values[i] !== values[0]) all = false;
    }
    if (all) return values[0] === "0px" ? null : values[0];
    return values.join(" ");
  }

  function specParentElement(el) {
    var screen = el.closest(".pj-screen");
    var raw = el.getAttribute("data-spec-parent");
    if (raw !== null && raw !== "") {
      var index = Number(raw);
      if (screen && isFinite(index)) {
        var candidate = screen.querySelector('[data-di-index="' + index + '"]');
        if (candidate && candidate !== el) return candidate;
      }
      return null;
    }
    var parent = el.parentElement;
    while (parent && parent !== screen && !(parent.hasAttribute && parent.hasAttribute("data-spec-name"))) {
      parent = parent.parentElement;
    }
    return parent && parent !== screen ? parent : null;
  }

  function specInfo(el) {
    var screen = el.closest(".pj-screen");
    var wrap = screen ? screen.parentElement : el.parentElement;
    var cs = window.getComputedStyle(el);
    var z = state.zoom || 1;
    var wrapRect = visualRect(wrap);
    var rect = visualRect(el);
    var box = {
      x: (rect.left - wrapRect.left) / z,
      y: (rect.top - wrapRect.top) / z,
      w: rect.width / z,
      h: rect.height / z
    };

    var parentEl = el === screen ? null : (specParentElement(el) || screen);
    var parentBox = null;
    var pad = { top: 0, right: 0, bottom: 0, left: 0 };
    if (parentEl && parentEl !== el) {
      var pr = visualRect(parentEl);
      parentBox = {
        x: (pr.left - wrapRect.left) / z,
        y: (pr.top - wrapRect.top) / z,
        w: pr.width / z,
        h: pr.height / z
      };
      pad.left = box.x - parentBox.x;
      pad.top = box.y - parentBox.y;
      pad.right = parentBox.x + parentBox.w - (box.x + box.w);
      pad.bottom = parentBox.y + parentBox.h - (box.y + box.h);
      pad.left = Math.max(0, Math.round(pad.left * 10) / 10);
      pad.top = Math.max(0, Math.round(pad.top * 10) / 10);
      pad.right = Math.max(0, Math.round(pad.right * 10) / 10);
      pad.bottom = Math.max(0, Math.round(pad.bottom * 10) / 10);
    }

    var gaps = {};
    var nearest = {};
    if (el !== screen && el.parentElement) {
      var siblings = el.parentElement.children;
      var min = { left: null, right: null, top: null, bottom: null };
      for (var s = 0; s < siblings.length; s += 1) {
        var sib = siblings[s];
        if (sib === el || !sib.hasAttribute("data-spec-name")) continue;
        var sr = visualRect(sib);
        if (sr.width < 1 && sr.height < 1) continue;
        var overlapY = Math.min(rect.bottom, sr.bottom) - Math.max(rect.top, sr.top);
        var overlapX = Math.min(rect.right, sr.right) - Math.max(rect.left, sr.left);
        if (overlapY > 1) {
          if (sr.right <= rect.left + 0.5) {
            var gl = (rect.left - sr.right) / z;
            if (gl > 0.5 && gl <= 260 && (min.left === null || gl < min.left)) { min.left = gl; nearest.left = sib; }
          }
          if (sr.left >= rect.right - 0.5) {
            var gr = (sr.left - rect.right) / z;
            if (gr > 0.5 && gr <= 260 && (min.right === null || gr < min.right)) { min.right = gr; nearest.right = sib; }
          }
        }
        if (overlapX > 1) {
          if (sr.bottom <= rect.top + 0.5) {
            var gt = (rect.top - sr.bottom) / z;
            if (gt > 0.5 && gt <= 260 && (min.top === null || gt < min.top)) { min.top = gt; nearest.top = sib; }
          }
          if (sr.top >= rect.bottom - 0.5) {
            var gb = (sr.top - rect.bottom) / z;
            if (gb > 0.5 && gb <= 260 && (min.bottom === null || gb < min.bottom)) { min.bottom = gb; nearest.bottom = sib; }
          }
        }
      }
      ["left", "right", "top", "bottom"].forEach(function (side) {
        if (min[side] !== null) gaps[side] = Math.round(min[side] * 10) / 10;
      });
    }

    var path = [];
    var cursor = el;
    while (cursor && cursor !== screen) {
      if (cursor.getAttribute && cursor.getAttribute("data-spec-name")) {
        path.unshift(cursor.getAttribute("data-spec-name"));
      }
      cursor = cursor.parentElement;
    }
    if (screen) path.unshift(screen.getAttribute("data-spec-name") || "画板");

    var bg = normalizeColor(cs.backgroundColor);
    var bgImage = cs.backgroundImage && cs.backgroundImage !== "none" ? cs.backgroundImage : null;
    var border = borderValue(cs);
    var radius = radiusValue(cs);
    var shadow = cs.boxShadow && cs.boxShadow !== "none" ? cs.boxShadow : null;

    var text = null;
    var directText = (el.textContent || "").replace(/\s+/g, " ").trim();
    var tagName = el.tagName.toLowerCase();
    var textLike = el.getAttribute("data-spec-kind") === "text" || el.childElementCount === 0 || tagName === "button" || tagName === "a";
    if (directText && textLike) {
      var size = parseFloat(cs.fontSize) || 0;
      var lineHeight = cs.lineHeight === "normal" ? Math.round(size * 1.4) + "px" : cs.lineHeight;
      if (/px$/.test(lineHeight)) lineHeight = Math.round(parseFloat(lineHeight)) + "px";
      text = {
        family: (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim() || "PingFang SC",
        size: size,
        weight: cs.fontWeight,
        lineHeight: lineHeight,
        letterSpacing: cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing,
        color: normalizeColor(cs.color),
        align: cs.textAlign,
        content: directText
      };
    }

    /* Imported layers carry their parsed values, which stay exact even
       when the design is shown as a flat picture underneath. */
    var opacity = cs.opacity;
    var src = null;
    var di = el.__diLayer;
    if (di) {
      if (di.fill && di.kind !== "text") bg = { hex: di.fill.hex, alpha: di.fill.alpha == null ? 1 : di.fill.alpha, css: di.fill.hex };
      if (di.gradient) bgImage = di.gradient;
      if (di.border) {
        border = {
          width: di.border.width,
          style: di.border.style || "solid",
          color: di.border.color.hex,
          css: di.border.width + "px " + (di.border.style || "solid") + " " + di.border.color.hex
        };
      }
      radius = di.radius ? fmt(di.radius) + "px" : null;
      shadow = di.shadow || null;
      if (di.opacity != null) opacity = String(di.opacity);
      if (di.kind === "text" && di.text) {
        text = {
          family: di.text.family || "PingFang SC",
          size: di.text.size,
          weight: di.text.weight,
          lineHeight: di.text.lineHeight + "px",
          letterSpacing: (di.text.letterSpacing || 0) + "px",
          color: di.text.color,
          align: di.text.align || "left",
          content: di.text.content || ""
        };
      }
      if (di.src) src = di.src;
      if (di.kind === "image") text = null;
    }
    if (el === screen) shadow = null;

    return {
      el: el,
      screen: screen,
      wrap: wrap,
      name: el.getAttribute("data-spec-name") || "图层",
      kind: el.getAttribute("data-spec-kind") || "shape",
      boardName: screen ? screen.getAttribute("data-spec-name") : "",
      path: path.join(" / "),
      box: box,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      parentEl: parentEl,
      parentName: parentEl ? parentEl.getAttribute("data-spec-name") : "",
      parentBox: parentBox,
      pad: pad,
      gaps: gaps,
      nearest: nearest,
      bg: bg,
      bgImage: bgImage,
      border: border,
      radius: radius,
      shadow: shadow,
      opacity: opacity,
      src: src,
      text: text
    };
  }

  function copyText(text, message) {
    function done() { toast(message || "已复制"); }
    function fallback() {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "readonly");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        done();
      } catch (error) {
        toast("复制失败，请手动复制");
      }
      document.body.removeChild(area);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      var settled = false;
      var timer = window.setTimeout(function () {
        if (!settled) {
          settled = true;
          fallback();
        }
      }, 700);
      try {
        navigator.clipboard.writeText(text).then(function () {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          done();
        }, function () {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          fallback();
        });
      } catch (error) {
        settled = true;
        window.clearTimeout(timer);
        fallback();
      }
    } else {
      fallback();
    }
  }

  function specColorText(color) {
    if (!color) return "无";
    if (color.alpha < 1) return color.hex + " · " + Math.round(color.alpha * 100) + "%";
    return color.hex;
  }

  function specRow(label, value, options) {
    options = options || {};
    var swatch = options.color ? '<i class="pj-spec-swatch" style="background:' + esc(options.color) + '"></i>' : "";
    var copy = options.copy === false ? "" :
      '<button class="pj-spec-copy" type="button" data-copy="' + esc(options.copy || value) + '" aria-label="复制' + esc(label) + '"><svg width="14" height="14"><use href="#pj-copy"/></svg></button>';
    return '<div class="pj-spec-row"><span class="pj-spec-label">' + esc(label) + "</span>" +
      '<span class="pj-spec-value' + (options.mono ? " is-mono" : "") + '">' + swatch + "<span>" + esc(value) + "</span></span>" + copy + "</div>";
  }

  function specCell(label, value) {
    return '<div class="pj-spec-cell"><small>' + esc(label) + "</small><b>" + esc(value) + "</b></div>";
  }

  function specUnit(info) {
    var screen = info && info.screen ? info.screen : specScreen();
    var designId = screen && screen.getAttribute("data-design");
    var design = designId && state.designs ? state.designs[designId] : null;
    if (design && (design.format === "sketch" || design.format === "fig" || design.format === "figma" || design.format === "psd")) {
      return "pt";
    }
    if (state.project && state.project.kind === "desktop") return "px";
    return "pt";
  }

  function specEmptyHtml() {
    var screen = specScreen();
    var size = "";
    if (screen) {
      size = Math.round(screen.offsetWidth) + " × " + Math.round(screen.offsetHeight);
    }
    return '<div class="pj-sp-empty">' +
      '<div class="pj-sp-empty-icon"><svg width="28" height="28"><use href="#pj-ruler"/></svg></div>' +
      "<h3>点击设计图上的任意元素，查看相应标注</h3>" +
      "<p>单击数值即可复制；把鼠标移到另一个图层上，会画出两者的实际距离。</p>" +
      (size ? '<div class="pj-sp-empty-meta"><svg width="12" height="12"><use href="#pj-spec-layers"/></svg>画板 ' + size + " " + (specUnit(null)) + "</div>" : "") +
      "</div>";
  }

  /* An uploaded PNG/JPG/GIF is stored by the original as one image with no
     layer tree (`sketch_id: null`), so its 标注 page replaces the value rows
     with a hint to upload through a plugin. Measured on the real signed-in
     page (1920x919): 304px drawer, 100px illustration 190px from the drawer
     top, then two 14px/20px lines at 35% opacity; 下载插件 title 14px #888 on a
     hairline; Sketch / Photoshop / XD rows 41px apart starting at 24px. */
  var SPEC_PLUGINS = [
    { key: "figma", label: "Figma 插件安装说明", size: 18 },
    { key: "xd", label: "Adobe XD 插件安装说明", size: 14 }
  ];

  function specPluginIcon(item) {
    var s = item.size;
    if (item.key === "figma") {
      return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="#F24E1E" d="M8 2h4v6H8a3 3 0 0 1 0-6z"/>' +
        '<path fill="#FF7262" d="M12 2h4a3 3 0 0 1 0 6h-4z"/>' +
        '<path fill="#A259FF" d="M8 9h4v6H8a3 3 0 0 1 0-6z"/>' +
        '<path fill="#1ABCFE" d="M12 9h3a3 3 0 1 1-3 3z"/>' +
        '<path fill="#0ACF83" d="M8 16h4v3a3 3 0 1 1-4-3z"/></svg>';
    }
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 14 14" aria-hidden="true">' +
      '<rect width="14" height="14" rx="2.4" fill="#470137"/>' +
      '<text x="7" y="10.2" text-anchor="middle" font-size="6.6" font-family="Arial, Helvetica, sans-serif" font-weight="700" fill="#FF61F6">Xd</text></svg>';
  }

  function specRasterEmptyHtml() {
    var html = '<div class="pj-sp-raster">' +
      '<svg class="pj-sp-raster-art" width="100" height="100" viewBox="0 0 100 100" aria-hidden="true">' +
      '<g fill="none" stroke="#dcdfe4" stroke-width="1">' +
      '<path d="M30 12h40M30 8v8M70 8v8"/>' +
      '<rect x="30" y="24" width="40" height="34" rx="2" stroke-dasharray="3 3"/>' +
      '<path d="M74 24v34M70 24h8M70 58h8"/>' +
      "</g>" +
      '<g fill="#c9cdd4"><circle cx="39" cy="34" r="3"/>' +
      '<path d="M32 52l10-11 6 6 5-4 8 9H32z"/></g>' +
      "</svg>" +
      '<p class="pj-sp-raster-line">该设计图无标注</p>' +
      '<p class="pj-sp-raster-line">用 Figma / XD 插件上传可自动标注</p>' +
      "</div>" +
      '<div class="pj-sp-plugins">' +
      '<div class="pj-sp-plugins-title"><span>下载插件</span></div>';
    SPEC_PLUGINS.forEach(function (item) {
      html += '<button class="pj-sp-plugin" type="button" data-spec-plugin="' + item.key + '">' +
        specPluginIcon(item) + "<span>" + esc(item.label) + "</span></button>";
    });
    html += "</div>";
    return html;
  }

  function spField(value, copy, options) {
    options = options || {};
    var cls = "pj-sp-field" + (options.wide ? " is-wide" : options.half ? " is-half" : "") + (options.mono ? " is-mono" : "") + (options.wrap ? " is-wrap" : "");
    var swatch = options.color ? '<i class="pj-sp-swatch" style="background:' + esc(options.color) + '"></i>' : "";
    var tag = copy === false ? "span" : "button";
    var attrs = copy === false ? "" : ' type="button" data-copy="' + esc(copy == null ? value : copy) + '"';
    return "<" + tag + ' class="' + cls + '"' + attrs + ">" + swatch + "<span>" + esc(value) + "</span></" + tag + ">";
  }

  function spRow(label, fields) {
    return '<div class="pj-sp-row"><span class="pj-sp-label">' + esc(label) + "</span>" + fields + "</div>";
  }

  function rgbaText(color) {
    if (!color) return "rgba(0, 0, 0, 0)";
    var hex = String(color.hex || "#000000").replace("#", "");
    if (hex.length !== 6) return color.hex || String(color.css || "");
    var r = parseInt(hex.slice(0, 2), 16);
    var g = parseInt(hex.slice(2, 4), 16);
    var b = parseInt(hex.slice(4, 6), 16);
    var a = color.alpha == null ? 1 : Number(color.alpha);
    return "rgba(" + r + ", " + g + ", " + b + ", " + (Math.round(a * 100) / 100) + ")";
  }

  function weightName(weight) {
    var n = Number(weight);
    if (n >= 700) return "Bold";
    if (n >= 600) return "Semibold";
    if (n >= 500) return "Medium";
    return "Regular";
  }

  function alignName(align) {
    if (align === "center") return "居中对齐";
    if (align === "right" || align === "end") return "右对齐";
    if (align === "justify") return "两端对齐";
    return "左对齐";
  }

  function spStack(value, copy, label) {
    return '<span class="pj-sp-stack">' + spField(value, copy, { half: true }) +
      '<span class="pj-sp-two-label">' + esc(label) + "</span></span>";
  }

  function rgbText(color) {
    if (!color || !color.hex) return "rgb(0, 0, 0)";
    var hex = String(color.hex).replace("#", "");
    if (hex.length !== 6) return color.hex;
    return "rgb(" + parseInt(hex.slice(0, 2), 16) + ", " + parseInt(hex.slice(2, 4), 16) + ", " + parseInt(hex.slice(4, 6), 16) + ")";
  }

  function spColorRow(color) {
    var mode = state.specSettings.colorMode;
    var values = color ? { hex: color.hex, rgb: rgbText(color), rgba: rgbaText(color) } : { hex: "transparent", rgb: "rgb(0, 0, 0)", rgba: "rgba(0, 0, 0, 0)" };
    var primary = values[mode];
    var formats = [mode].concat(["rgba", "hex", "rgb"].filter(function (item) { return item !== mode; }));
    return '<div class="pj-sp-color-row">' +
        '<i class="pj-sp-swatch" style="background:' + esc(color ? color.hex : "transparent") + '"></i>' +
        spField(primary, primary, { wide: true }) +
      "</div>" +
      '<div class="pj-sp-color-formats">' + formats.map(function (item) {
        return '<button type="button" data-copy="' + esc(values[item]) + '">' + item.toUpperCase() + (item === "hex" && color ? " " + esc(color.hex) : "") + "</button>";
      }).join("") + "</div>";
  }

  function highlightCode(code) {
    var safe = esc(code);
    safe = safe.replace(/(&quot;[^&]*?&quot;)/g, '<span class="tok-str">$1</span>');
    safe = safe.replace(/(?<!&#)(\b\d+(?:\.\d+)?\b)/g, '<span class="tok-num">$1</span>');
    safe = safe.replace(/^(\s*\/\/.*)$/gm, '<span class="tok-com">$1</span>');
    /* a comment of several lines and the comment of an xml file, as the mobile platforms write them */
    safe = safe.replace(/^(\s*\/\*.*\*\/\s*)$/gm, '<span class="tok-com">$1</span>');
    safe = safe.replace(/^(\s*&lt;!--.*--&gt;\s*)$/gm, '<span class="tok-com">$1</span>');
    /* html tags, css selectors and property names: the shape of the code */
    safe = safe.replace(/(&lt;\/?)([a-zA-Z][\w-]*)/g, "$1" + '<span class="tok-key">' + "$2" + "</span>");
    safe = safe.replace(/^([.#][\w-]+|[a-zA-Z][\w-]*(?=\s*\{))/gm, '<span class="tok-key">$&</span>');
    safe = safe.replace(/(^|[;{\s])([a-zA-Z_][\w-]*)(\s*:)/g, "$1" + '<span class="tok-key">' + "$2" + "</span>" + "$3");
    /* a name given to a value, as the markup of every platform writes its attributes and its arguments */
    safe = safe.replace(/(\s)([\w:-]+)(?==&quot;)/g, "$1" + '<span class="tok-key">' + "$2" + "</span>");
    safe = safe.replace(/^(\s*)(@?[\w.]+)(\s*=\s)(&quot;)/gm, "$1" + '<span class="tok-key">' + "$2" + "</span>" + "$3" + "$4");
    /* the annotations and the directives a file is built from */
    safe = safe.replace(/^(\s*)([@#][\w.]+)(?=\s)/gm, "$1" + '<span class="tok-key">' + "$2" + "</span>");
    return safe;
  }

  function specCodeSectionHtml(info) {
    if (!info) return "";
    var lang = state.specLang || "css";
    /* the ten languages of a layer's snippet, in their two groups */
    var options = codeLangGroups(CODE_LAYER_LANGS).map(function (group) {
      return '<optgroup label="' + esc(group.name) + '">' + group.items.map(function (item) {
        return '<option value="' + item.id + '"' + (item.id === lang ? " selected" : "") + ">" + item.label + "</option>";
      }).join("") + "</optgroup>";
    }).join("");
    return '<div class="pj-sp-line"></div>' +
      '<div class="pj-sp-section">' +
        '<div class="pj-sp-codehead">' +
          '<span class="pj-sp-codetitle">代码</span>' +
          '<select class="pj-sp-lang" data-spec-lang-select aria-label="代码语言">' + options + "</select>" +
          '<button class="pj-sp-copycode" type="button" data-copy-code="1">复制代码</button>' +
        "</div>" +
        '<pre class="pj-sp-codeblock">' + highlightCode(specCodeText(info, lang)) + "</pre>" +
      "</div>";
  }

  function specPropsHtml(info) {
    if (!info) return specEmptyHtml();
    var unit = specUnit(info);
    var html = '<div class="pj-sp-section">' +
      '<div class="pj-sp-h">样式信息</div>' +
      spRow("图层", spField(info.name, info.name, { wide: true, wrap: true })) +
      spRow("位置",
        '<span class="pj-sp-cols">' +
          spField(fmt(info.x) + unit, fmt(info.x), { half: true }) +
          spField(fmt(info.y) + unit, fmt(info.y), { half: true }) +
        "</span>") +
      spRow("大小",
        '<span class="pj-sp-cols">' +
          spField(fmt(info.w) + unit, fmt(info.w), { half: true }) +
          spField(fmt(info.h) + unit, fmt(info.h), { half: true }) +
        "</span>") +
      spRow("不透明度", spField(Math.round(Number(info.opacity) * 100) + "%", Math.round(Number(info.opacity) * 100) / 100, { wide: true })) +
      (info.radius ? spRow("圆角", spField(fmt(parseFloat(info.radius)) + unit, fmt(parseFloat(info.radius)), { wide: true })) : "") +
      (info.border ? spRow("描边", spField(info.border.css, info.border.css, { wide: true })) : "") +
      "</div>";

    if (info.text) {
      var textColor = info.text.color;
      html += '<div class="pj-sp-line"></div>' +
        '<div class="pj-sp-section">' +
        '<div class="pj-sp-h">文本</div>' +
        spRow("字体", spField(info.text.family, info.text.family, { wide: true })) +
        spRow("字重", spField(weightName(info.text.weight), weightName(info.text.weight), { wide: true })) +
        spRow("对齐", spField(alignName(info.text.align), info.text.align, { wide: true })) +
        spRow("", spField("垂直居中对齐", "center", { wide: true })) +
        spColorRow(textColor) +
        spRow("字号", spField(fmt(info.text.size) + unit, fmt(info.text.size), { wide: true })) +
        spRow("空间",
          '<span class="pj-sp-cols">' +
            spStack(fmt(parseFloat(info.text.letterSpacing) || 0) + unit, fmt(parseFloat(info.text.letterSpacing) || 0), "字间距") +
            spStack("0" + unit, "0", "段落") +
          "</span>") +
        spRow("行高", spField(info.text.lineHeight, info.text.lineHeight, { wide: true })) +
        spRow("内容", spField((info.el.textContent || "").replace(/\s+/g, " ").trim() || "文本", info.el.textContent || "", { wide: true, wrap: true })) +
        "</div>";
    } else if (info.bg || info.bgImage) {
      html += '<div class="pj-sp-line"></div>' +
        '<div class="pj-sp-section">' +
        '<div class="pj-sp-h">颜色</div>' +
        (info.bg ? spColorRow(info.bg) : spColorRow({ hex: "#8FB4FF", alpha: 1 })) +
        "</div>";
      if (info.bgImage) {
        html += '<div class="pj-sp-section"><div class="pj-sp-h is-sub">填充</div>' +
          spRow("渐变", spField(String(info.bgImage).slice(0, 48), info.bgImage, { wide: true, mono: true })) + "</div>";
      }
    }

    if (info.el !== info.screen) {
      html += specSliceHtml(info);
    }
    html += specCodeSectionHtml(info);
    html += '<div class="pj-sp-line"></div>' +
      '<div class="pj-sp-section">' +
        '<div class="pj-sp-h">交付</div>' +
        '<div class="pj-sp-slicetools">' +
          '<button class="secondary" type="button" data-handoff-json="1">下载标注 JSON</button>' +
          '<button class="primary" type="button" data-handoff-zip="1">导出切图 ZIP</button>' +
        "</div>" +
      "</div>";
    return html;
  }

  function specPanelBackHtml(title) {
    return '<button class="pj-sp-return" type="button" data-spec-tab="props"><svg width="14" height="14" style="transform:rotate(180deg)"><use href="#pj-chevron-right"/></svg>返回 ' + esc(title || "标注") + "</button>";
  }

  function specLayersHtml(screen) {
    if (!screen) return specEmptyHtml();
    var nodes = [screen].concat(Array.prototype.slice.call(screen.querySelectorAll("[data-spec-name]")));
    var rows = nodes.map(function (el, index) {
      var depth = Number(el.getAttribute("data-spec-depth") || 0);
      var kind = el.getAttribute("data-spec-kind") || "shape";
      var active = el === state.specSel ? " is-active" : "";
      var kindClass = kind === "text" ? " is-text" : kind === "image" ? " is-image" : "";
      return '<button class="pj-sp-layer-row' + active + kindClass + '" type="button" data-spec-layer="' + index + '" style="padding-left:' + (8 + depth * 12) + 'px">' +
        '<span class="pj-sp-layer-glyph">' + specKindGlyph(kind) + "</span>" +
        "<span>" + esc(el.getAttribute("data-spec-name")) + "</span></button>";
    }).join("");
    state.specLayers = nodes;
    $("pjSpecLayerCount").textContent = nodes.length;
    return specPanelBackHtml("标注") + '<div class="pj-sp-section" style="padding-top:10px">' + rows + "</div>";
  }

  function specSlicesHtml(screen) {
    if (!screen) return specEmptyHtml();
    var allNodes = Array.prototype.slice.call(screen.querySelectorAll("[data-spec-name]"));
    var markedNodes = allNodes.filter(function (el) {
      return el.__diLayer && el.__diLayer.slice && el.__diLayer.slice.enabled;
    });
    var nodes = markedNodes.length ? markedNodes : allNodes.filter(function (el) {
      var kind = el.getAttribute("data-spec-kind");
      return kind === "image" || kind === "vector" || Boolean(el.__diLayer && el.__diLayer.src);
    });
    state.specSlices = nodes;
    var rows = nodes.map(function (el, index) {
      var layer = el.__diLayer || {};
      var kind = el.getAttribute("data-spec-kind");
      var name = (layer.slice && layer.slice.enabled && layer.slice.name) || el.getAttribute("data-spec-name") || "切图";
      var src = layer.src || "";
      var w = Math.round(el.offsetWidth);
      var h = Math.round(el.offsetHeight);
      var thumb = src ? '<img src="' + esc(src) + '" alt="">' : '<b style="color:#8d929b;font-size:11px">' + esc(specKindGlyph(kind)) + "</b>";
      var scaleText = layer.slice && layer.slice.enabled
        ? (Array.isArray(layer.slice.scales) ? layer.slice.scales : [3]).map(function (scale) { return "@" + scale + "x"; }).join(" ")
        : "PNG";
      return '<div class="pj-sp-slice-item"><span class="pj-sp-slice-thumb">' + thumb + "</span>" +
        '<span class="pj-sp-slice-meta"><b>' + esc(name) + "</b><span>" + w + " × " + h + " px · " +
        (kind === "text" ? "文字图层" : "PNG") + " · " + esc(scaleText) + "</span></span>" +
        '<button class="pj-sp-slice-dl" type="button" data-spec-slice-download="' + index + '" aria-label="下载 ' + esc(name) + '"><svg width="15" height="15"><use href="#pj-download"/></svg></button></div>';
    }).join("");
    var note = markedNodes.length
      ? "只显示已标记的切图。"
      : "还没有标记切图，先展示所有图片/矢量图层；在图层属性里点「标记为切图」可固定名称和倍率。";
    return specPanelBackHtml("标注") + '<div class="pj-sp-section"><div class="pj-sp-h"><b>所有切图</b><span style="font-size:12px;color:#8d929b;font-weight:400">' + nodes.length + " 个</span></div>" +
      (rows || '<p style="color:#8d929b;font-size:13px;line-height:20px">当前设计图没有切图。<br>在图层属性里点「标记为切图」后，可在这里下载。</p>') +
      '<p style="color:#8d929b;font-size:11px;line-height:18px;margin:10px 0 0">' + note + "</p></div>";
  }

  function cssFontStack(family) {
    var name = String(family || "PingFang SC").replace(/["']/g, "").trim() || "PingFang SC";
    return '"' + name + '", "Noto Sans SC", "Microsoft YaHei", "Segoe UI", Arial, sans-serif';
  }

  function cssFor(info) {
    var lines = ["/* " + info.name + " */"];
    lines.push("width: " + fmt(info.w) + "px;");
    lines.push("height: " + fmt(info.h) + "px;");
    if (info.radius) lines.push("border-radius: " + info.radius + ";");
    if (info.bg) lines.push("background: " + info.bg.hex + ";");
    else if (info.bgImage) lines.push("background-image: " + info.bgImage + ";");
    if (info.border) lines.push("border: " + info.border.css + ";");
    if (info.src) {
      var asset = info.name.replace(/[\\/:*?"<>|\s]+/g, "-") + ".png";
      lines.push("/* 切图: " + asset + " */");
      lines.push('background-image: url("' + asset + '");');
      lines.push("background-size: cover;");
      lines.push("background-position: center;");
    }
    if (info.shadow) lines.push("box-shadow: " + info.shadow + ";");
    if (Number(info.opacity) < 1) lines.push("opacity: " + info.opacity + ";");
    if (info.text) {
      lines.push("color: " + (info.text.color ? info.text.color.hex : "#1F2126") + ";");
      lines.push("font-family: " + cssFontStack(info.text.family) + ";");
      lines.push("font-size: " + fmt(info.text.size) + "px;");
      lines.push("font-weight: " + info.text.weight + ";");
      lines.push("line-height: " + info.text.lineHeight + ";");
      lines.push("letter-spacing: " + info.text.letterSpacing + ";");
      if (info.text.align !== "start" && info.text.align !== "left") lines.push("text-align: " + info.text.align + ";");
    }
    return lines.join("\n");
  }

  function infoFromLayer(layer, board) {
    if (!layer) return null;
    var fill = layer.fill || (Array.isArray(layer.fills) && layer.fills.filter(function (item) { return item && item.solid; })[0] || {}).solid || null;
    var bg = fill && fill.hex ? { hex: fill.hex, alpha: fill.alpha == null ? 1 : fill.alpha } : null;
    var text = layer.text ? {
      size: Number(layer.text.size) || 12,
      weight: layer.text.weight || 400,
      family: layer.text.family || "",
      lineHeight: Number(layer.text.lineHeight) || 0,
      letterSpacing: Number(layer.text.letterSpacing) || 0,
      align: layer.text.align || "left",
      color: layer.text.color || null,
      content: layer.text.content || ""
    } : null;
    var radius = "";
    if (layer.radius != null && layer.radius !== "") radius = typeof layer.radius === "number" ? fmt(layer.radius) + "px" : String(layer.radius);
    else if (layer.clipBox && layer.clipBox.radius) radius = fmt(layer.clipBox.radius) + "px";
    var border = null;
    if (layer.border && Number(layer.border.width) > 0) {
      var bc = layer.border.color && layer.border.color.hex ? layer.border.color.hex : "#000000";
      border = { css: fmt(layer.border.width) + "px " + (layer.border.style || "solid") + " " + bc };
    }
    return {
      name: layer.name || "图层",
      kind: layer.kind || "shape",
      x: Number(layer.x) || 0, y: Number(layer.y) || 0,
      w: Number(layer.w) || 0, h: Number(layer.h) || 0,
      radius: radius,
      bg: bg,
      border: border,
      shadow: layer.shadow || "",
      opacity: layer.opacity == null ? 1 : Number(layer.opacity),
      text: text,
      src: layer.kind === "image" ? (layer.src || "") : "",
      bgImage: layer.gradient || ""
    };
  }

  function hexChannels(hex) {
    var value = String(hex || "#000000").replace("#", "");
    if (value.length === 3) value = value.split("").map(function (char) { return char + char; }).join("");
    return [parseInt(value.slice(0, 2), 16) || 0, parseInt(value.slice(2, 4), 16) || 0, parseInt(value.slice(4, 6), 16) || 0];
  }

  function codeAlpha(info) {
    return info.bg && info.bg.alpha != null ? Number(info.bg.alpha) : 1;
  }

  function codeColorHex(info) {
    return info.bg ? info.bg.hex : "#000000";
  }

  function dartString(value) {
    return "'" + String(value == null ? "" : value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r?\n/g, "\\n") + "'";
  }

  function codeFor(info, lang) {
    if (!info) return "";
    var name = info.name || "图层";
    var rgb = hexChannels(codeColorHex(info));
    var alpha = codeAlpha(info);
    var radiusNumber = parseFloat(info.radius) || 0;
    var textContent = info.text && info.text.content ? info.text.content : "";
    var textColor = info.text && info.text.color && info.text.color.hex ? info.text.color.hex : "#000000";
    var textSize = info.text ? Number(info.text.size) || 12 : 12;
    var textWeight = info.text ? Number(info.text.weight) || 400 : 400;
    if (lang === "swift" || lang === "ios") {
      var swift = [
        "// " + name,
        "let view = UIView(frame: CGRect(x: " + fmt(info.x) + ", y: " + fmt(info.y) + ", width: " + fmt(info.w) + ", height: " + fmt(info.h) + "))",
        info.bg ? "view.backgroundColor = UIColor(red: " + (rgb[0] / 255).toFixed(3) + ", green: " + (rgb[1] / 255).toFixed(3) + ", blue: " + (rgb[2] / 255).toFixed(3) + ", alpha: " + fmt(alpha) + ")" : ""
      ].filter(Boolean);
      if (radiusNumber) swift.push("view.layer.cornerRadius = " + fmt(radiusNumber));
      if (info.src) swift.push('let imageView = UIImageView(image: UIImage(named: "' + name.replace(/[\\/:*?"<>|\s]+/g, "-") + '"))');
      if (info.text) {
        swift.push("let label = UILabel()");
        swift.push("label.font = UIFont.systemFont(ofSize: " + fmt(textSize) + ", weight: ." + (textWeight >= 600 ? "semibold" : textWeight >= 500 ? "medium" : "regular") + ")");
        swift.push("label.textColor = UIColor(red: " + (hexChannels(textColor)[0] / 255).toFixed(3) + ", green: " + (hexChannels(textColor)[1] / 255).toFixed(3) + ", blue: " + (hexChannels(textColor)[2] / 255).toFixed(3) + ", alpha: 1)");
        if (textContent) swift.push("label.text = " + JSON.stringify(textContent));
      }
      return swift.join("\n");
    }
    if (lang === "objc") {
      var objc = [
        "// " + name,
        "UIView *view = [[UIView alloc] initWithFrame:CGRectMake(" + fmt(info.x) + ", " + fmt(info.y) + ", " + fmt(info.w) + ", " + fmt(info.h) + ")];",
        info.bg ? "view.backgroundColor = [UIColor colorWithRed:" + rgb[0] + "/255.0 green:" + rgb[1] + "/255.0 blue:" + rgb[2] + "/255.0 alpha:" + fmt(alpha) + "];" : ""
      ].filter(Boolean);
      if (radiusNumber) objc.push("view.layer.cornerRadius = " + fmt(radiusNumber) + ";");
      if (info.src) objc.push('UIImageView *imageView = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"' + name.replace(/[\\/:*?"<>|\s]+/g, "-") + '"]];');
      if (info.text) {
        objc.push("UILabel *label = [[UILabel alloc] init];");
        objc.push("label.font = [UIFont systemFontOfSize:" + fmt(textSize) + " weight:" + (textWeight >= 600 ? "UIFontWeightSemibold" : textWeight >= 500 ? "UIFontWeightMedium" : "UIFontWeightRegular") + "];");
        objc.push("label.textColor = [UIColor colorWithRed:" + hexChannels(textColor)[0] + "/255.0 green:" + hexChannels(textColor)[1] + "/255.0 blue:" + hexChannels(textColor)[2] + "/255.0 alpha:1.0];");
        if (textContent) objc.push("label.text = " + JSON.stringify(textContent) + ";");
      }
      return objc.join("\n");
    }
    if (lang === "android") {
      /* a text is a TextView and a picture an ImageView; rounded corners are a drawable of their own */
      var android = [
        "<!-- " + name + (radiusNumber ? " · 圆角 " + fmt(radiusNumber) + "dp，背景要另建一个 shape drawable" : "") + " -->",
        info.text ? "<TextView" : info.src ? "<ImageView" : "<View",
        '    android:layout_width="' + fmt(info.w) + 'dp"',
        '    android:layout_height="' + fmt(info.h) + 'dp"'
      ];
      if (info.bg) android.push('    android:background="' + info.bg.hex + '"');
      if (info.src) android.push('    android:src="@drawable/' + name.replace(/[\\/:*?"<>|\s]+/g, "_").toLowerCase() + '"');
      if (info.text) {
        android.push('    android:text="' + String(textContent).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;") + '"');
        android.push('    android:textSize="' + fmt(textSize) + 'sp"');
        android.push('    android:textColor="' + textColor + '"');
      }
      android.push("    />");
      return android.join("\n");
    }
    if (lang === "compose") {
      var compose = ["// " + name];
      if (info.text) {
        compose.push("Text(");
        compose.push("  text = " + JSON.stringify(textContent) + ",");
        compose.push("  color = Color(0xFF" + String(textColor).replace("#", "").toUpperCase() + "),");
        compose.push("  fontSize = " + fmt(textSize) + ".sp,");
        compose.push("  fontWeight = FontWeight." + (textWeight >= 600 ? "SemiBold" : textWeight >= 500 ? "Medium" : "Normal") + ",");
        compose.push(")");
      } else {
        compose.push("Box(");
        compose.push("  modifier = Modifier");
        compose.push("    .size(width = " + fmt(info.w) + ".dp, height = " + fmt(info.h) + ".dp)");
        if (info.bg) compose.push("    .background(Color(0xFF" + String(info.bg.hex).replace("#", "").toUpperCase() + "), shape = RoundedCornerShape(" + fmt(radiusNumber) + ".dp))");
        compose.push(")");
      }
      return compose.join("\n");
    }
    if (lang === "flutter") {
      var flutter = ["// " + name];
      if (info.text) {
        flutter.push("Text(");
        flutter.push("  " + dartString(textContent) + ",");
        flutter.push("  style: TextStyle(");
        flutter.push("    fontSize: " + fmt(textSize) + ",");
        flutter.push("    color: Color(0xFF" + String(textColor).replace("#", "").toUpperCase() + "),");
        flutter.push("    fontWeight: FontWeight.w" + textWeight + ",");
        flutter.push("  ),");
        flutter.push(")");
      } else {
        flutter.push("Container(");
        flutter.push("  width: " + fmt(info.w) + ",");
        flutter.push("  height: " + fmt(info.h) + ",");
        flutter.push("  decoration: BoxDecoration(");
        if (info.bg) flutter.push("    color: Color(0xFF" + String(info.bg.hex).replace("#", "").toUpperCase() + "),");
        if (radiusNumber) flutter.push("    borderRadius: BorderRadius.circular(" + fmt(radiusNumber) + "),");
        flutter.push("  ),");
        flutter.push(")");
      }
      return flutter.join("\n");
    }
    return cssFor(info);
  }

  function specSliceText(info) {
    var text = (info.el.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) return "";
    if (info.kind === "text" || info.el.childElementCount === 0) return text.slice(0, 60);
    return "";
  }

  function specSliceBase(info) {
    if (info.bg) return info.bg.hex;
    if (info.bgImage) return "#9DBBFF";
    if (info.kind === "image") return "#DBE6F7";
    return "#EEF1F5";
  }

  function specSlicePreview(info) {
    if (info.src) return 'url("' + info.src + '") center/cover no-repeat';
    if (info.bgImage) return "linear-gradient(135deg,#8FB4FF,#DFE9FF)";
    return specSliceBase(info);
  }

  /* The board render is already in the document, so a small crop of it is a
     better thumbnail than a layer picture the CDN refuses to serve. */
  function specPreviewCropCss(info) {
    var artboard = info.screen && info.screen.__diArtboard;
    if (!artboard || !artboard.previewSrc || !info.box || !info.w || !info.h) return "";
    var box = info.box;
    var sizeX = artboard.width / box.w * 100;
    var sizeY = artboard.height / box.h * 100;
    var posX = box.w >= artboard.width ? 0 : box.x / (artboard.width - box.w) * 100;
    var posY = box.h >= artboard.height ? 0 : box.y / (artboard.height - box.h) * 100;
    return 'background-image:url("' + artboard.previewSrc.replace(/"/g, "%22") + '");background-size:' +
      sizeX + "% " + sizeY + "%;background-position:" + posX + "% " + posY + "%;background-repeat:no-repeat";
  }

  function specSourceRatio(info) {
    if (!info || (info.kind !== "image" && !info.src)) return 3;
    var active = activeBoard();
    var design = active && active.designId ? state.designs[active.designId] : null;
    var board = design && design.artboards ? design.artboards[active.artIndex] : null;
    if (board && board.previewWidth && board.width) {
      return Math.max(1, board.previewWidth / board.width);
    }
    return 3;
  }

  var sliceSaveTimer = null;

  function validSliceScales(list) {
    var picked = Array.isArray(list) ? list : [];
    var out = [1, 2, 3].filter(function (scale) { return picked.indexOf(scale) > -1; });
    return out.length ? out : [3];
  }

  function layerSliceOf(layer) {
    if (!layer || !layer.slice || !layer.slice.enabled) return null;
    return layer.slice;
  }

  function scheduleSliceSave(designId) {
    if (!designId) return;
    if (sliceSaveTimer) window.clearTimeout(sliceSaveTimer);
    sliceSaveTimer = window.setTimeout(function () {
      sliceSaveTimer = null;
      saveSliceDesign(designId);
    }, 900);
  }

  async function saveSliceDesign(designId) {
    var design = state.designs && state.designs[designId];
    if (!design) return;
    try {
      await window.DI.save(state.pid, Object.keys(state.designs).map(function (id) { return state.designs[id]; }));
    } catch (error) {
      toast("切图标记已更新，但保存到本机失败");
    }
    var online = Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online && window.YTCloud.putDesign);
    if (!online) return;
    try {
      await window.YTCloud.putDesign(state.pid, design);
      persistCloudStamps(state.pid, [design]);
    } catch (error) {
      toast("切图标记只保存在本机，同步失败：" + ((error && error.message) || error));
    }
  }

  function toggleSliceMark(el) {
    var layer = el && el.__diLayer;
    var designId = specDesignId();
    if (!layer || !designId) {
      toast("这张设计图没有可标记的图层");
      return;
    }
    var on = !layerSliceOf(layer);
    layer.slice = layer.slice || {};
    layer.slice.enabled = on;
    if (on) {
      layer.slice.name = layer.slice.name || layer.name || "切图";
      layer.slice.scales = validSliceScales(layer.slice.scales || sliceScaleList());
      layer.slice.format = layer.slice.format || (state.specFormat === "svg" ? "svg" : "png");
      state.specScales = { 1: false, 2: false, 3: false };
      layer.slice.scales.forEach(function (scale) { state.specScales[scale] = true; });
    }
    renderSpecPanel();
    scheduleSliceSave(designId);
    toast(on ? "已标记为切图" : "已取消切图标记");
  }

  function specSliceHtml(info) {
    var layer = info.el && info.el.__diLayer;
    var marked = layer && layer.slice && layer.slice.enabled ? layer.slice : null;
    if (marked) {
      state.specScales = { 1: false, 2: false, 3: false };
      (Array.isArray(marked.scales) ? marked.scales : [3]).forEach(function (scale) { state.specScales[scale] = true; });
    }
    var markRow = "";
    if (layer && info.el !== info.screen) {
      markRow = '<div class="pj-sp-slice-mark">' +
        '<button class="pj-sp-slice-markbtn' + (marked ? " is-on" : "") + '" type="button" data-spec-slice-mark="1">' +
          (marked ? "已标记切图" : "标记为切图") + "</button>" +
        (marked ? '<input class="pj-sp-slice-name" type="text" data-spec-slice-name="1" maxlength="80" value="' +
          esc(marked.name || info.name) + '" aria-label="切图名称">' : "") +
        "</div>";
    }
    var format = state.specFormat === "svg" ? "SVG" : "PNG";
    var text = specSliceText(info);
    var isText = info.kind === "text" && text;
    var preview = "";
    var cropCss = info.src && specLanhuSrc(info.src) ? specPreviewCropCss(info) : "";
    if (cropCss && format !== "svg") {
      preview = '<b style="' + esc(cropCss) + '"></b>';
    } else if (info.src && format !== "svg") {
      preview = '<img src="' + esc(info.src) + '" alt="">';
    } else if (isText) {
      preview = '<b style="color:' + esc(info.text && info.text.color ? info.text.color.hex : "#1F2126") + '">' + esc(text.slice(0, 18)) + "</b>";
    } else if (info.bgImage) {
      preview = '<b style="background:' + esc(specSlicePreview(info)) + '"></b>';
    } else {
      preview = '<b style="background:' + esc(specSlicePreview(info)) + ';color:#fff">' + esc(info.kind === "image" ? "IMG" : info.bgImage ? "渐" : "") + "</b>";
    }
    var unit = specUnit(info);
    var sourceRatio = specSourceRatio(info);
    var raster = info.kind === "image" || Boolean(info.src);
    var sourceText = (Math.round(sourceRatio * 10) / 10) + "x";
    var scales = [1, 2, 3].map(function (scale) {
      var on = !state.specScales || state.specScales[scale] !== false;
      var label = scale === 1 ? "标准点 @1x" : scale === 2 ? "视网膜 @2x" : "高清视网膜 @3x";
      var over = raster && scale > sourceRatio + 0.01;
      var note = over
        ? '<span class="pj-sp-upscale" title="源图约 ' + sourceText + '，@' + scale + 'x 会放大位图">放大</span>'
        : "";
      return '<div class="pj-sp-scale-row">' +
        '<button class="pj-sp-check' + (on ? "" : " is-off") + '" type="button" data-spec-scale-toggle="' + scale + '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="' + label + '"><svg width="19" height="19"><use href="#pj-check-circle"/></svg></button>' +
        "<em>" + label + "</em><b>" + Math.round(info.w * scale) + "px × " + Math.round(info.h * scale) + "px</b>" + note + "</div>";
    }).join("");
    var platform = unit === "pt" ? "iOS" : "Web";
    return '<div class="pj-sp-section">' +
      markRow +
      '<div class="pj-sp-h"><b>切图</b>' +
        '<button class="pj-sp-format" type="button" data-spec-format-menu="1">' + format +
          '<svg width="14" height="14"><use href="#pj-chevron-down"/></svg></button>' +
      "</div>" +
      '<div class="pj-sp-slice-preview' + (isText ? " is-text" : "") + '">' + preview + "</div>" +
      '<div class="pj-sp-h is-sub">' + platform + '<svg width="16" height="16" style="color:#8d929b"><use href="#pj-chevron-down"/></svg></div>' +
      '<div class="pj-sp-scales">' + scales + "</div>" +
      '<button class="pj-sp-primary" type="button" data-spec-download="selected"><svg width="15" height="15"><use href="#pj-download"/></svg>下载当前切图</button>' +
      '<button class="pj-sp-secondary" type="button" data-spec-all="1">查看所有切图</button>' +
      "</div>";
  }

  function specRoundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function specTriggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    window.setTimeout(function () {
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }, 800);
  }

  function specLanhuSrc(src) {
    return /^https:\/\/([^/]+\.)?(lanhuapp\.com|lanhuapp\.com\.cn|lhcdn\.com)\//i.test(String(src || "")) ||
      /lanhu-oss-proxy\.lanhuapp\.com/i.test(String(src || ""));
  }

  /* Lanhu's CDN rejects the browser when the page is not lanhuapp.com, so a
     layer picture is read through the local proxy with the Cookie the person
     already pasted for the import. */
  function specLoadPicture(src, ok, fail) {
    var cookie = savedLanhuCookie();
    if (specLanhuSrc(src) && cookie) {
      fetch("/api/lanhu/image?url=" + encodeURIComponent(src), { headers: { "x-lanhu-cookie": cookie } })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.blob();
        })
        .then(function (blob) { return createImageBitmap(blob); })
        .then(ok)
        .catch(fail);
      return;
    }
    var image = new Image();
    image.onload = function () { ok(image); };
    image.onerror = fail;
    image.src = src;
  }

  /* Every Lanhu board already carries its full render. Cropping that picture
     by the layer box gives a pixel-perfect cut even when the layer picture
     itself cannot be read (expired Cookie, no network). */
  function specCropPreview(info, scale) {
    var artboard = info.screen && info.screen.__diArtboard;
    if (!artboard || !artboard.previewSrc || !info.box) return false;
    var image = new Image();
    image.onload = function () {
      var sx = image.naturalWidth / artboard.width;
      var sy = image.naturalHeight / artboard.height;
      var width = Math.max(1, Math.round(info.w * scale));
      var height = Math.max(1, Math.round(info.h * scale));
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext("2d");
      if (!ctx) { toast("当前浏览器无法生成切图"); return; }
      var radius = info.radius ? parseFloat(info.radius) || 0 : 0;
      ctx.save();
      specRoundRect(ctx, 0, 0, width, height, radius * scale);
      ctx.clip();
      ctx.drawImage(image, info.box.x * sx, info.box.y * sy, info.box.w * sx, info.box.h * sy, 0, 0, width, height);
      ctx.restore();
      canvas.toBlob(function (blob) {
        if (!blob) { toast("切图生成失败"); return; }
        var name = String(info.name || "slice").replace(/[\\/:*?"<>|\s]+/g, "-");
        specTriggerDownload(blob, name + (scale > 1 ? "@" + scale + "x" : "") + ".png");
        toast("切图已下载");
      }, "image/png");
    };
    image.onerror = function () { toast("这张图片无法导出"); };
    image.src = artboard.previewSrc;
    return true;
  }

  function specDownloadSlice(info, scale, format) {
    var name = String(info.name || "slice").replace(/[\\/:*?"<>|\s]+/g, "-");
    var suffix = scale > 1 ? "@" + scale + "x" : "";
    var safe = Math.max(1, Math.round(info.w * scale));
    var safeH = Math.max(1, Math.round(info.h * scale));
    var text = specSliceText(info);
    var radius = info.radius ? parseFloat(info.radius) || 0 : 0;
    var raster = info.kind === "image" || Boolean(info.src);
    var sourceRatio = specSourceRatio(info);
    if (raster && scale > sourceRatio + 0.01) {
      toast("源图约 " + (Math.round(sourceRatio * 10) / 10) + "x，@" + scale + "x 会放大位图");
    }

    if (format !== "svg" && info.src) {
      specLoadPicture(info.src, function (source) {
        var picture = document.createElement("canvas");
        picture.width = safe;
        picture.height = safeH;
        var pctx = picture.getContext("2d");
        if (!pctx) {
          toast("当前浏览器无法生成切图");
          return;
        }
        pctx.scale(scale, scale);
        specRoundRect(pctx, 0, 0, info.w, info.h, radius);
        pctx.save();
        pctx.clip();
        pctx.drawImage(source, 0, 0, info.w, info.h);
        pctx.restore();
        picture.toBlob(function (blob) {
          if (!blob) {
            toast("切图生成失败");
            return;
          }
          specTriggerDownload(blob, name + suffix + ".png");
          toast("切图已下载");
        }, "image/png");
      }, function () {
        if (!specCropPreview(info, scale)) toast("这张图片无法导出");
      });
      return;
    }

    if (format === "svg") {
      var di = info.el && info.el.__diLayer;
      if (di && di.svg) {
        /* rebuilt from the allow-list, as it is on the page: a file that leaves here carries no handler */
        var vectorSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + safe + '" height="' + safeH +
          '" viewBox="0 0 ' + (di.vw || info.w) + " " + (di.vh || info.h) + '">' +
          (window.DI.sanitizeSvg ? window.DI.sanitizeSvg(di.svg) : "") + "</svg>";
        specTriggerDownload(new Blob([vectorSvg], { type: "image/svg+xml" }), name + suffix + ".svg");
        toast("切图已下载");
        return;
      }
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + safe + '" height="' + safeH + '" viewBox="0 0 ' + info.w + " " + info.h + '">';
      if (info.src) {
        svg += '<image href="' + esc(info.src) + '" width="' + info.w + '" height="' + info.h + '" preserveAspectRatio="xMidYMid slice"/>';
        specTriggerDownload(new Blob([svg + "</svg>"], { type: "image/svg+xml" }), name + suffix + ".svg");
        toast("切图已下载");
        return;
      }
      if (info.bg) svg += '<rect width="100%" height="100%" rx="' + radius + '" fill="' + info.bg.hex + '"/>';
      if (text && info.text) {
        var ty = info.text.size + radius;
        svg += '<text x="8" y="' + ty + '" font-family="' + esc(info.text.family) + ', sans-serif" font-size="' + info.text.size + '" font-weight="' + info.text.weight + '" fill="' + (info.text.color ? info.text.color.hex : "#1F2126") + '">' + esc(text) + "</text>";
      }
      specTriggerDownload(new Blob([svg], { type: "image/svg+xml" }), name + suffix + ".svg");
      toast("切图已下载");
      return;
    }

    var canvas = document.createElement("canvas");
    canvas.width = safe;
    canvas.height = safeH;
    var ctx = canvas.getContext("2d");
    if (!ctx) {
      toast("当前浏览器无法生成切图");
      return;
    }
    ctx.scale(scale, scale);
    specRoundRect(ctx, 0, 0, info.w, info.h, radius);
    ctx.save();
    ctx.clip();
    if (info.bg) {
      ctx.fillStyle = info.bg.hex;
      ctx.fillRect(0, 0, info.w, info.h);
    } else if (info.bgImage) {
      var grad = ctx.createLinearGradient(0, 0, info.w, info.h);
      grad.addColorStop(0, "#8FB4FF");
      grad.addColorStop(1, "#DFE9FF");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, info.w, info.h);
    }
    if (text && info.text) {
      ctx.fillStyle = info.text.color ? info.text.color.hex : "#1F2126";
      ctx.font = info.text.weight + " " + info.text.size + 'px "' + info.text.family + '", sans-serif';
      ctx.textBaseline = "top";
      var maxWidth = Math.max(8, info.w - 16);
      var lines = [];
      var line = "";
      for (var i = 0; i < text.length; i += 1) {
        var test = line + text.charAt(i);
        if (ctx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = text.charAt(i);
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      var lineHeight = Math.round(info.text.size * 1.4);
      lines.slice(0, 8).forEach(function (row, index) {
        var x = 8;
        if (info.text.align === "center") {
          ctx.textAlign = "center";
          x = info.w / 2;
        } else if (info.text.align === "right") {
          ctx.textAlign = "right";
          x = info.w - 8;
        }
        ctx.fillText(row, x, 8 + index * lineHeight);
      });
    }
    ctx.restore();

    canvas.toBlob(function (blob) {
      if (!blob) {
        toast("切图生成失败");
        return;
      }
      specTriggerDownload(blob, name + suffix + ".png");
      toast("切图已下载");
    }, "image/png");
  }

  /* the line under the code: what it was made from, and in which numbers */
  function specCodeNote(lang) {
    return codeNativeLang(lang)
      ? "根据选中图层自动生成 · 设计稿的数值，单位随平台（pt / dp / 逻辑像素）"
      : "根据选中图层自动生成 · 单位 px";
  }

  function specCodeHtml(info) {
    if (!info) return specEmptyHtml();
    var lang = state.specLang || "css";
    return '<div class="pj-spec-code">' +
      '<div class="pj-spec-codetop">' +
        '<button type="button" class="pj-code-chip pj-code-langbtn" id="pjSpecLangBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="pjSpecLangPop" title="代码语言"><span class="pj-code-chip-label">语言</span><span id="pjSpecLangText">' + esc(specLangById(lang).label) + '</span><svg width="16" height="16"><use href="#pj-chevron-down"/></svg></button>' +
      "</div>" +
      '<pre class="pj-spec-pre">' + highlightCode(specCodeText(info, lang)) + "</pre>" +
      '<div class="pj-spec-codebar"><span>' + specCodeNote(lang) + '</span>' +
      '<button type="button" data-copy-code="1"><svg width="13" height="13"><use href="#pj-copy"/></svg>复制代码</button></div>' +
      "</div>";
  }

  /* --------------------------- developer handoff --------------------- */

  function domTokensFor(screen) {
    var colors = {};
    var texts = {};
    var radii = {};
    var shadows = {};
    var images = [];
    var layerCount = 0;
    if (!screen) {
      return { size: { width: 0, height: 0 }, layerCount: 0, colors: [], texts: [], radii: [], shadows: [], gaps: [], images: [], format: "", fileName: "", warnings: "" };
    }
    var screenRect = visualRect(screen);
    var zoom = state.zoom || 1;
    var nodes = screen.querySelectorAll("[data-spec-name]");
    Array.prototype.forEach.call(nodes, function (el) {
      var kind = el.getAttribute("data-spec-kind");
      if (kind === "group") return;
      layerCount += 1;
      var cs = window.getComputedStyle(el);
      var bg = normalizeColor(cs.backgroundColor);
      if (bg) colors[bg.hex] = (colors[bg.hex] || 0) + 1;
      var border = borderValue(cs);
      if (border) colors[border.color] = (colors[border.color] || 0) + 1;
      if (kind === "text") {
        var color = normalizeColor(cs.color);
        if (color) colors[color.hex] = (colors[color.hex] || 0) + 1;
        var size = Math.round((parseFloat(cs.fontSize) || 0) * 10) / 10;
        var lineHeight = cs.lineHeight === "normal" ? Math.round(size * 1.4) : Math.round(parseFloat(cs.lineHeight));
        var weight = cs.fontWeight;
        var family = (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim() || "PingFang SC";
        var hex = color ? color.hex : "#1F2126";
        var key = [size, weight, lineHeight, hex, family].join("|");
        texts[key] = texts[key] || {
          size: size, weight: weight, lineHeight: lineHeight, color: color || { hex: hex, alpha: 1 },
          family: family, count: 0, sample: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 8)
        };
        texts[key].count += 1;
      }
      var radius = radiusValue(cs);
      if (radius) radii[radius] = (radii[radius] || 0) + 1;
      if (cs.boxShadow && cs.boxShadow !== "none") shadows[cs.boxShadow] = (shadows[cs.boxShadow] || 0) + 1;
      var picture = el.tagName.toLowerCase() === "img" ? el : el.querySelector("img");
      if (picture && picture.currentSrc) {
        images.push({
          name: el.getAttribute("data-spec-name") || "图片",
          w: Math.round((picture.naturalWidth || picture.width) / (picture.naturalWidth ? 1 : 1)),
          h: Math.round(picture.naturalHeight || picture.height),
          src: picture.currentSrc,
          el: el
        });
      }
    });

    function list(map, limit) {
      return Object.keys(map).map(function (key) { return { key: key, count: map[key] }; })
        .sort(function (a, b) { return b.count - a.count; })
        .slice(0, limit || 10);
    }

    return {
      size: {
        width: Math.round(screen.offsetWidth),
        height: Math.round(screen.offsetHeight)
      },
      layerCount: layerCount,
      colors: list(colors, 12).map(function (item) { return { hex: item.key, count: item.count }; }),
      texts: Object.keys(texts).map(function (key) { return texts[key]; }).sort(function (a, b) { return b.size - a.size; }).slice(0, 10),
      radii: list(radii, 8),
      shadows: list(shadows, 6),
      gaps: [],
      images: images,
      format: "",
      fileName: "",
      warnings: ""
    };
  }

  function handoffTokens(screen) {
    var designId = screen && screen.getAttribute("data-design");
    var design = designId ? state.designs[designId] : null;
    if (design && window.DI) {
      return window.DI.tokens(design, Number(screen.getAttribute("data-artboard") || 0));
    }
    return domTokensFor(screen);
  }

  function specHandoffHtml(screen) {
    if (!screen) return specEmptyHtml();
    var tokens = handoffTokens(screen);
    state.handoffTokens = tokens;
    var designId = screen.getAttribute("data-design");
    var design = designId ? state.designs[designId] : null;
    var format = tokens.format ? String(tokens.format).toUpperCase() : "设计稿";
    var boardName = screen.getAttribute("data-spec-name") || (activeBoard() ? activeBoard().name : "画板");
    var assetCount = tokens.images.filter(function (img) { return img.src; }).length;

    var html = '<div class="pj-handoff">' +
      '<div class="pj-handoff-head"><h3>开发交付</h3><span class="pj-handoff-format">' + esc(format) + "</span></div>" +
      '<p class="pj-handoff-meta">' + esc(boardName) + " · " + tokens.size.width + " × " + tokens.size.height +
        " px · " + tokens.layerCount + " 个图层" +
        (tokens.fileName ? "<br>来源 " + esc(tokens.fileName) : "") +
        "<br>以下数值均为 1x 设计尺寸，点任意一行即可复制。</p>";

    if (tokens.warnings) {
      html += '<div class="pj-upload-error" style="margin:0 0 12px;background:#fff8e6;color:#8a6212">' + esc(tokens.warnings) + "</div>";
    }

    html += '<section class="pj-handoff-sec"><h4>颜色<span>' + tokens.colors.length + " 个</span></h4><div class=\"pj-handoff-swatches\">";
    if (tokens.colors.length) {
      tokens.colors.forEach(function (color) {
        html += '<button class="pj-handoff-swatch" type="button" data-copy="' + esc(color.hex) + '" title="复制 ' + esc(color.hex) + '">' +
          '<i style="background:' + esc(color.hex) + '"></i><b>' + esc(color.hex) + "</b><em>" + color.count + " 处</em></button>";
      });
    } else {
      html += '<p class="pj-handoff-empty">这个画板没有填充色。位图请改用「代码」页的取色结果。</p>';
    }
    html += "</div></section>";

    html += '<section class="pj-handoff-sec"><h4>文字样式<span>' + tokens.texts.length + " 种</span></h4>";
    if (tokens.texts.length) {
      tokens.texts.forEach(function (text) {
        var textHex = text.color && text.color.hex ? text.color.hex : "";
        var cssColor = textHex || "#000000";
        var css = "font: " + (text.weight || 400) + " " + (text.size || 0) + "px/" + (text.lineHeight || 0) + "px \"" + (text.family || "") + "\"; color: " + cssColor + ";";
        var swatch = textHex ? parseInt(textHex.replace("#", ""), 16) : 0;
        var light = isNaN(swatch) || ((swatch >> 16) * 299 + ((swatch >> 8) & 255) * 587 + (swatch & 255) * 114) / 1000 > 200;
        html += '<button class="pj-handoff-type" type="button" data-copy="' + esc(css) + '" title="复制文字样式">' +
          '<span class="aa" style="color:' + (light ? "#2F2E3F" : esc(cssColor)) + '">Aa</span>' +
          "<div><b>" + esc(text.sample || "示例文字") + "</b><span>" + (text.size != null ? text.size : "?") + "px / " +
          (text.lineHeight != null ? text.lineHeight : "?") + "px · " +
          esc(String(text.weight == null ? "?" : text.weight)) + " · " + esc(textHex || "缺少颜色") + "</span></div>" +
          "</button>";
      });
    } else {
      html += '<p class="pj-handoff-empty">没有可读取的文本图层。</p>';
    }
    html += "</section>";

    html += '<section class="pj-handoff-sec"><h4>圆角与间距<span>点一下复制</span></h4><div class="pj-handoff-tags">';
    var tags = 0;
    tokens.radii.forEach(function (radius) {
      html += '<button class="pj-handoff-tag" type="button" data-copy="border-radius: ' + esc(radius.key) + '">圆角<b>' + esc(radius.key) + "</b></button>";
      tags += 1;
    });
    tokens.gaps.forEach(function (gap) {
      html += '<button class="pj-handoff-tag" type="button" data-copy="' + esc(gap.key) + '">间距<b>' + esc(gap.key) + "</b></button>";
      tags += 1;
    });
    if (!tags) html += '<p class="pj-handoff-empty">这个画板没有可统计的圆角或图层间距。</p>';
    html += "</div></section>";

    if (tokens.images.length) {
      html += '<section class="pj-handoff-sec"><h4>图片资源<span>' + tokens.images.length + " 个</span></h4><div class=\"pj-handoff-assets\">";
      tokens.images.forEach(function (img, index) {
        html += '<div class="pj-handoff-asset"><span>' + esc(img.name) + "</span><em>" + img.w + " × " + img.h + "</em>" +
          (img.src ? '<button type="button" class="pj-handoff-asset-dl" data-handoff-asset="' + index + '" aria-label="下载 ' + esc(img.name) + '"><svg width="14" height="14"><use href="#pj-download"/></svg></button>' : "") +
          "</div>";
      });
      html += "</div></section>";
    }

    html += '<div class="pj-handoff-actions">' +
      '<button type="button" class="pj-handoff-btn" data-handoff-check="1">交付检查</button>' +
      '<button type="button" class="pj-handoff-btn" data-handoff-code="1">整页代码</button>' +
      '<button type="button" class="pj-handoff-btn is-primary" data-handoff-css="1"><svg width="13" height="13"><use href="#pj-copy"/></svg>复制 CSS 变量</button>' +
      '<button type="button" class="pj-handoff-btn" data-handoff-json="1"><svg width="13" height="13"><use href="#pj-download"/></svg>下载标注 JSON</button>' +
      (design ? '<button type="button" class="pj-handoff-btn" data-handoff-zip="1"><svg width="13" height="13"><use href="#pj-download"/></svg>导出切图 ZIP</button>' : "") +
      "</div>" +
      '<p class="pj-handoff-meta" style="margin:12px 0 0">把 CSS 变量贴进样式表，或把 JSON 交给前端做组件映射。切图按图层名称导出，@1x 尺寸。</p>';
    html += "</div>";
    return html;
  }

  /* ------------------------- delivery checklist ------------------------- */

  var CHECK_CATEGORY_LABEL = { color: "颜色", font: "字体", slice: "切图", spec: "标注" };
  var deliveryCheckState = { designId: "", designName: "", result: null };

  function checkIssueLabel(issue) {
    var who = issue.layerName ? issue.layerName : "整体";
    return who + "：" + issue.message;
  }

  function checkMarkdown(result) {
    var lines = ["# 交付检查 · " + result.design, ""];
    lines.push(result.ok ? "状态：可以交付" : "状态：还有 " + result.totals.errors + " 处必须处理");
    lines.push("错误 " + result.totals.errors + " · 提醒 " + result.totals.warnings);
    var write = function (title, issues) {
      if (!issues.length) return;
      lines.push("", "## " + title);
      issues.forEach(function (issue) {
        lines.push("- [" + (issue.severity === "error" ? "错误" : "提醒") + "][" +
          (CHECK_CATEGORY_LABEL[issue.category] || issue.category) + "] " + checkIssueLabel(issue));
      });
    };
    write("整份设计稿", result.global);
    result.boards.forEach(function (board) { write(board.name, board.issues); });
    return lines.join("\n");
  }

  function renderDeliveryCheck() {
    var result = deliveryCheckState.result;
    var body = $("pjCheckBody");
    if (!result || !body) return;
    var t = result.totals;
    $("pjCheckTitle").textContent = "交付检查";
    $("pjCheckSub").textContent = result.design + " · " + t.boards + " 张画板 · " + t.layers + " 个图层";
    $("pjCheckSummary").innerHTML =
      '<span class="pj-check-state ' + (result.ok ? "is-ok" : "is-gap") + '">' +
        (result.ok ? (t.warnings ? "可以交付，有 " + t.warnings + " 条提醒" : "可以交付") : "还有 " + t.errors + " 处必须处理") +
      "</span>" +
      '<span class="pj-check-chip is-error">错误 <b>' + t.errors + "</b></span>" +
      '<span class="pj-check-chip is-warning">提醒 <b>' + t.warnings + "</b></span>" +
      Object.keys(CHECK_CATEGORY_LABEL).map(function (key) {
        return '<span class="pj-check-chip">' + CHECK_CATEGORY_LABEL[key] + "缺口 <b>" + t[key] + "</b></span>";
      }).join("");

    var html = "";
    if (result.global.length) {
      html += '<section class="pj-check-board is-global"><div class="pj-check-board-head"><b>整份设计稿</b>' +
        '<span>' + result.global.length + " 处</span></div>" +
        result.global.map(function (issue) {
          return '<p class="pj-check-line is-' + issue.severity + '"><i>' +
            (CHECK_CATEGORY_LABEL[issue.category] || issue.category) + "</i>" + esc(checkIssueLabel(issue)) + "</p>";
        }).join("") + "</section>";
    }
    var withIssues = result.boards.filter(function (board) { return board.issues.length; });
    withIssues.forEach(function (board) {
      html += '<section class="pj-check-board"><button type="button" class="pj-check-board-head" data-check-board="' +
        board.index + '"><b>' + esc(board.name) + "</b><span>错误 " + board.errors + " · 提醒 " + board.warnings +
        "</span><em>定位画板</em></button>" +
        board.issues.map(function (issue) {
          return '<p class="pj-check-line is-' + issue.severity + '"><i>' +
            (CHECK_CATEGORY_LABEL[issue.category] || issue.category) + "</i>" + esc(checkIssueLabel(issue)) + "</p>";
        }).join("") + "</section>";
    });
    if (!withIssues.length && !result.global.length) {
      html = '<p class="pj-check-empty">没有发现颜色、字体、切图或标注缺口。</p>';
    } else if (withIssues.length < result.boards.length) {
      html += '<p class="pj-check-empty">其余 ' + (result.boards.length - withIssues.length) + " 张画板没有发现缺口。</p>";
    }
    body.innerHTML = html;
    $("pjCheckFoot").textContent = result.ok
      ? "错误必须处理；提醒可以在确认不影响还原后直接交付"
      : "先处理红色错误，再确认提醒项";
  }

  function openDeliveryCheck(designId) {
    if (!window.DELIVERY_CHECK) {
      toast("交付检查组件还没有准备好，请刷新页面");
      return;
    }
    var design = designId ? state.designs[designId] : null;
    if (!design) {
      toast("这个画板没有关联的设计稿");
      return;
    }
    deliveryCheckState.designId = designId;
    deliveryCheckState.designName = design.name || "";
    deliveryCheckState.result = window.DELIVERY_CHECK.checkDelivery(design);
    renderDeliveryCheck();
    $("pjDeliveryCheck").hidden = false;
  }

  function closeDeliveryCheck() {
    if ($("pjDeliveryCheck")) $("pjDeliveryCheck").hidden = true;
  }

  /* ------------------------- delivery cleanup ------------------------- */

  var deliveryFixState = { designId: "", proposal: null, after: null };

  function fixCategoryLabel(category) {
    return { name: "名称", slice: "切图", font: "字体", color: "颜色" }[category] || category;
  }

  function renderDeliveryFix() {
    var stateFix = deliveryFixState;
    var proposal = stateFix.proposal;
    var body = $("pjFixBody");
    if (!proposal || !body) return;
    var design = state.designs[stateFix.designId];
    $("pjFixSub").textContent = (design && design.name ? design.name : "设计稿") + " · " + proposal.changes.length + " 项可自动整理";
    $("pjFixSummary").innerHTML =
      '<span class="pj-check-chip">名称 <b>' + proposal.counts.name + "</b></span>" +
      '<span class="pj-check-chip">切图 <b>' + proposal.counts.slice + "</b></span>" +
      '<span class="pj-check-chip">字体 <b>' + proposal.counts.font + "</b></span>" +
      '<span class="pj-check-chip">颜色 <b>' + proposal.counts.color + "</b></span>" +
      (stateFix.after
        ? '<span class="pj-check-state ' + (stateFix.after.ok ? "is-ok" : "is-gap") + '">整理后：' +
          (stateFix.after.ok ? "可以交付" : "还有 " + stateFix.after.totals.errors + " 处必须处理") +
          (stateFix.after.totals.warnings ? " · " + stateFix.after.totals.warnings + " 条提醒" : "") + "</span>"
        : "");

    var groups = [
      { title: "名称与切图", items: proposal.changes.filter(function (change) { return change.category === "name" || change.category === "slice"; }) },
      { title: "文字样式", items: proposal.changes.filter(function (change) { return change.category === "font" || change.category === "color"; }) }
    ];
    body.innerHTML = groups.filter(function (group) { return group.items.length; }).map(function (group) {
      return '<section class="pj-fix-group"><h4>' + group.title + " <span>" + group.items.length + " 项</span></h4>" +
        group.items.map(function (change) {
          return '<div class="pj-fix-line"><i>' + fixCategoryLabel(change.category) + "</i>" +
            '<div><b>' + esc(change.boardName) + " · " + esc(change.layerName) + "</b>" +
            "<span>" + esc(change.field) + "：" + esc(change.oldValue) + " → <em>" + esc(change.newValue) + "</em></span>" +
            '<small>' + esc(change.reason) + "</small></div></div>";
        }).join("") + "</section>";
    }).join("");
    if ($("pjFixApply")) {
      $("pjFixApply").disabled = !proposal.changes.length;
      $("pjFixApply").textContent = "应用整理";
    }
  }

  function openDeliveryFix(designId) {
    if (!window.DELIVERY_FIX) {
      toast("整理组件还没有准备好，请刷新页面");
      return;
    }
    var design = designId ? state.designs[designId] : null;
    if (!design) {
      toast("这个画板没有关联的设计稿");
      return;
    }
    var proposal = window.DELIVERY_FIX.proposeDeliveryFixes(design);
    if (!proposal.changes.length) {
      toast("没有可以自动整理的项");
      return;
    }
    deliveryFixState.designId = designId;
    deliveryFixState.proposal = proposal;
    deliveryFixState.after = window.DELIVERY_CHECK ? window.DELIVERY_CHECK.checkDelivery(proposal.design) : null;
    renderDeliveryFix();
    $("pjDeliveryFix").hidden = false;
  }

  function closeDeliveryFix() {
    if ($("pjDeliveryFix")) $("pjDeliveryFix").hidden = true;
    deliveryFixState.proposal = null;
    deliveryFixState.after = null;
  }

  async function applyDeliveryFix() {
    var stateFix = deliveryFixState;
    var proposal = stateFix.proposal;
    var designId = stateFix.designId;
    if (!proposal || !designId) return;
    var button = $("pjFixApply");
    if (button) {
      button.disabled = true;
      button.textContent = "应用中…";
    }
    var patched = proposal.design;
    var online = Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online && window.YTCloud.putDesign);
    if (online) {
      try {
        await window.YTCloud.putDesign(state.pid, patched);
        persistCloudStamps(state.pid, [patched]);
      } catch (error) {
        toast("同步到服务端失败：" + ((error && error.message) || error));
        if (button) {
          button.disabled = false;
          button.textContent = "应用整理";
        }
        return;
      }
    }
    state.designs[designId] = patched;
    window.__DI_DESIGNS = window.__DI_DESIGNS || {};
    window.__DI_DESIGNS[designId] = patched;
    try {
      await window.DI.save(state.pid, Object.keys(state.designs).map(function (id) { return state.designs[id]; }));
    } catch (error) {
      toast("整理已应用，但保存到本机失败");
    }
    renderTree();
    renderCanvas();
    if (state.specMode) renderSpecPanel();
    if (deliveryCheckState.designId === designId && !$("pjDeliveryCheck").hidden) {
      deliveryCheckState.result = window.DELIVERY_CHECK.checkDelivery(patched);
      renderDeliveryCheck();
    }
    if ($("pjDeliveryBoard") && !$("pjDeliveryBoard").hidden) {
      deliveryBoardState.rows = deliveryBoardRows();
      renderDeliveryBoard();
    }
    closeDeliveryFix();
    toast("已整理 " + proposal.changes.length + " 项" +
      (online ? "，已保存为新版本" : ""));
  }

  /* ------------------------- code workbench ------------------------- */

  /* the languages a whole page is written in: three for the web, five for mobile platforms,
     all from the same layout tree */
  var CODE_TARGETS = [
    { id: "html", label: "HTML", group: "网页" },
    { id: "vue", label: "Vue", group: "网页" },
    { id: "react", label: "React", group: "网页" },
    { id: "objc", label: "Objective-C", group: "移动端" },
    { id: "swift", label: "Swift", group: "移动端" },
    { id: "android", label: "Android XML", group: "移动端" },
    { id: "compose", label: "Jetpack Compose", group: "移动端" },
    { id: "flutter", label: "Flutter", group: "移动端" }
  ];
  /* the languages a layer's snippet is written in. The web ones come from the generator,
     the mobile ones from codeFor(), the text the annotation panel shows for the same layer */
  var CODE_LAYER_LANGS = [
    { id: "css", label: "CSS", group: "网页" },
    { id: "tailwind", label: "Tailwind", group: "网页" },
    { id: "html", label: "HTML", group: "网页" },
    { id: "vue", label: "Vue", group: "网页" },
    { id: "react", label: "React", group: "网页" },
    { id: "objc", label: "Objective-C", group: "移动端" },
    { id: "swift", label: "Swift", group: "移动端" },
    { id: "android", label: "Android XML", group: "移动端" },
    { id: "compose", label: "Jetpack Compose", group: "移动端" },
    { id: "flutter", label: "Flutter", group: "移动端" }
  ];
  var CODE_UNITS = [
    { id: "px", label: "px" },
    { id: "rem", label: "rem" },
    { id: "vw", label: "vw" },
    { id: "rpx", label: "rpx" }
  ];
  var CODE_LAYOUTS = [
    { id: "auto", label: "自动布局" },
    { id: "absolute", label: "绝对定位" }
  ];
  var CODE_KIND_NAMES = { box: "编组", text: "文本", image: "图片", vector: "矢量", row: "行", col: "列" };
  var CODE_KIND_ICONS = { box: "pj-folder", text: "pj-text", image: "pj-image", vector: "pj-kind-shape", row: "pj-board", col: "pj-board" };
  var CODE_RASTERS_KEY = "yt_code_rasters";
  var CODE_RASTERS_KEEP = 3000;

  function readCodePrefs() {
    try {
      var saved = JSON.parse(window.localStorage.getItem("yt_code_prefs") || "null");
      if (saved && typeof saved === "object") {
        if (["auto", "absolute"].indexOf(saved.layout) >= 0) state.codeLayout = saved.layout;
        if (["px", "rem", "vw", "rpx"].indexOf(saved.unit) >= 0) state.codeUnit = saved.unit;
        if (codeTargetById(saved.target)) state.codeTarget = saved.target;
        if (["css", "tailwind"].indexOf(saved.style) >= 0) state.codeStyle = saved.style;
        if (codeLangById(saved.layerLang)) state.codeLayerLang = saved.layerLang;
        if (typeof saved.wrap === "boolean") state.codeWrap = saved.wrap;
      }
    } catch (error) { /* private mode */ }
  }

  function saveCodePrefs() {
    try {
      window.localStorage.setItem("yt_code_prefs", JSON.stringify({ layout: state.codeLayout, unit: state.codeUnit, target: state.codeTarget, style: state.codeStyle, layerLang: state.codeLayerLang, wrap: state.codeWrap }));
    } catch (error) { /* private mode */ }
  }

  function codeSpecRef() {
    var screen = specScreen();
    if (!screen) return null;
    var designId = screen.getAttribute("data-design") || "";
    var design = designId ? state.designs[designId] : null;
    if (!design) return null;
    return { design: design, designId: designId, boardIndex: Number(screen.getAttribute("data-artboard") || 0) };
  }

  function codeBoardKey(ref) {
    return ref.designId + "#" + ref.boardIndex;
  }

  function ensureCodeMaps() {
    var teamId = window.YTCloud && window.YTCloud.status ? (window.YTCloud.status().teamId || "") : "";
    if (state.codeMapsLoaded && state.codeMapsTeam === teamId) return Promise.resolve(state.codeMaps);
    if (state.codeMapsLoading) return state.codeMapsLoading;
    if (!window.YTCloud || !window.YTCloud.componentCodeMaps) return Promise.resolve({});
    state.codeMapsLoading = window.YTCloud.componentCodeMaps().then(function (payload) {
      var maps = {};
      (payload.maps || []).forEach(function (map) { maps[map.structureHash] = map; });
      state.codeMaps = maps;
      state.codeMapsCanEdit = Boolean(payload.canEdit);
      state.codeMapsTeam = teamId;
      state.codeMapsLoaded = true;
      return maps;
    }).catch(function () {
      return {};
    }).then(function (maps) {
      state.codeMapsLoading = null;
      return maps;
    });
    return state.codeMapsLoading;
  }

  /* class name -> the layer it draws; the root of the board has no layer of its own */
  function codeClassIndex() {
    var map = {};
    var draft = state.codeDraft;
    if (!draft) return map;
    draft.nodes.forEach(function (node) {
      if (node.className && node.layerIndex >= 0 && map[node.className] == null) map[node.className] = node.layerIndex;
    });
    return map;
  }

  function generateCodeDraft() {
    var ref = codeSpecRef();
    state.codeDraftBoard = ref ? codeBoardKey(ref) : "";
    state.codeClassMap = {};
    if (!ref || !window.DESIGN_CODE) { state.codeDraft = null; state.codeSnippet = null; state.codeNative = null; return null; }
    state.codeDraft = window.DESIGN_CODE.generateBoardCode(ref.design, ref.boardIndex, { layout: state.codeLayout, unit: state.codeUnit, tokens: true, components: state.codeMaps });
    state.codeClassMap = codeClassIndex();
    /* a mobile language is written from the same tree; the web draft still gives the design its elements */
    state.codeNative = state.codeMode === "page" && codeNativeLang(state.codeTarget) && window.DESIGN_CODE.generateBoardNative
      ? window.DESIGN_CODE.generateBoardNative(ref.design, ref.boardIndex, state.codeTarget, { layout: state.codeLayout })
      : null;
    if (state.codeMode === "layer") generateCodeSnippet();
    else state.codeSnippet = null;
    return state.codeDraft;
  }

  function generateCodeSnippet() {
    var ref = codeSpecRef();
    if (!ref || !window.DESIGN_CODE || state.codeLayerIndex == null) { state.codeSnippet = null; return null; }
    state.codeSnippet = window.DESIGN_CODE.generateLayerSnippet(ref.design, ref.boardIndex, state.codeLayerIndex, { layout: state.codeLayout, unit: state.codeUnit, tokens: true, components: state.codeMaps });
    return state.codeSnippet;
  }

  /* the generator's snippet of the layer picked in the annotation panel: made once for a
     layer, and again when the component mappings arrive after it */
  function specLayerSnippet() {
    var ref = codeSpecRef();
    var el = state.specSel;
    var layerIndex = el ? Number(el.getAttribute("data-di-index")) : NaN;
    if (!ref || !el || !(layerIndex >= 0) || !window.DESIGN_CODE || !window.DESIGN_CODE.generateLayerSnippet) return null;
    var key = codeBoardKey(ref) + "#" + layerIndex + "#" + (state.codeMapsLoaded ? 1 : 0);
    if (state.specSnippet && state.specSnippet.key === key) return state.specSnippet.value;
    var snippet = null;
    try {
      snippet = window.DESIGN_CODE.generateLayerSnippet(ref.design, ref.boardIndex, layerIndex, { layout: "auto", unit: "px", components: state.codeMaps || {} });
    } catch (error) {
      snippet = null;
    }
    state.specSnippet = { key: key, value: snippet };
    return snippet;
  }

  /* the code of a layer in the language on show, the same text the workbench gives it: the
     web languages come from the generator, the mobile ones from the layer's facts */
  function specCodeText(info, lang) {
    if (codeNativeLang(lang)) return codeFor(info, lang);
    /* a group with a mapping is written as the component it was mapped to, as in the workbench:
       the mappings are fetched once, and the panel is drawn again when they are in */
    if (codeSpecRef() && !state.codeMapsLoaded && !state.codeMapsLoading && !state.specMapsAsked) {
      state.specMapsAsked = true;
      var loading = null;
      try { loading = ensureCodeMaps(); } catch (error) { loading = null; }
      if (!loading || typeof loading.then !== "function") state.specMapsAsked = false;
      else loading.then(function () {
        state.specMapsAsked = false;
        if (state.specMode && state.specView === "mark" && state.codeMapsLoaded) renderSpecPanel();
      });
    }
    var snippet = specLayerSnippet();
    if (snippet) {
      if (lang === "tailwind") return snippet.tailwindHtml;
      if (lang === "vue") return snippet.vue;
      if (lang === "react") return snippet.react;
      if (lang === "html") return snippet.html;
      return snippet.css;
    }
    /* without a snippet the style is still the layer's own; the markup is not there to give */
    if (lang === "css") return codeFor(info, lang);
    return codeSpecRef()
      ? "/* 这个图层没有生成片段：它不可见、没有尺寸，或者超出了图层数量上限 */"
      : "/* 这张设计图没有图层信息，生成不了 " + specLangById(lang).label + " 片段 */";
  }

  function codeLangById(id) {
    return CODE_LAYER_LANGS.filter(function (item) { return item.id === id; })[0] || null;
  }

  function codeTargetById(id) {
    return CODE_TARGETS.filter(function (item) { return item.id === id; })[0] || null;
  }

  /* the mobile languages: a layer's snippet is written by codeFor() from the layer's facts,
     a whole board by the generator's native writer */
  function codeNativeLang(lang) {
    return ["objc", "swift", "android", "compose", "flutter"].indexOf(lang) >= 0;
  }

  /* the whole board on show is written in a mobile language */
  function codePageNative() {
    return state.codeMode === "page" && Boolean(state.codeNative);
  }

  /* the file a mode opens on */
  function codeFirstTab(mode) {
    if (mode === "layer") return "snippet";
    return codeNativeLang(state.codeTarget) ? "native" : "markup";
  }

  /* what a layer's facts are, read from the board once when it is picked; nothing of the DOM is kept */
  function codeReadLayerFacts(el) {
    try {
      var info = specInfo(el);
      var facts = {};
      ["name", "kind", "x", "y", "w", "h", "radius", "bg", "border", "shadow", "opacity", "text", "src", "bgImage"].forEach(function (key) {
        if (info && info[key] != null) facts[key] = info[key];
      });
      return facts;
    } catch (error) {
      return null;
    }
  }

  function layerExt(lang) {
    return { css: ".css", tailwind: ".html", html: ".html", vue: ".vue", react: ".jsx", objc: ".m", swift: ".swift", android: ".xml", compose: ".kt", flutter: ".dart" }[lang] || ".html";
  }

  function layerSnippetText() {
    if (codeNativeLang(state.codeLayerLang)) return state.codeLayerFacts ? codeFor(state.codeLayerFacts, state.codeLayerLang) : "";
    var snippet = state.codeSnippet;
    if (!snippet) return "";
    if (state.codeLayerLang === "css") return snippet.css;
    if (state.codeLayerLang === "tailwind") return snippet.tailwindHtml;
    if (state.codeLayerLang === "vue") return snippet.vue;
    if (state.codeLayerLang === "react") return snippet.react;
    return snippet.html;
  }

  function codeMarkup() {
    var draft = state.codeDraft;
    if (!draft) return "";
    if (state.codeMode === "layer") return layerSnippetText();
    var tw = state.codeStyle === "tailwind";
    if (state.codeTarget === "vue") return tw ? draft.tailwind.vue : draft.vue;
    if (state.codeTarget === "react") return tw ? draft.tailwind.react : draft.react;
    return tw ? draft.tailwind.page : draft.page;
  }

  function codeStyleText() {
    var draft = state.codeDraft;
    if (!draft) return "";
    if (state.codeMode === "layer") return state.codeSnippet ? state.codeSnippet.css : "";
    return state.codeStyle === "tailwind" ? draft.tokens.tailwind : draft.css;
  }

  function codeTokensText() {
    return state.codeDraft ? state.codeDraft.tokens.css : "";
  }

  function codeFileNames() {
    var draft = state.codeDraft;
    var component = draft ? draft.component : "Board";
    if (state.codeMode === "layer") {
      var snippet = state.codeSnippet;
      var base = snippet ? snippet.name : "layer";
      return {
        markup: base + layerExt(state.codeLayerLang),
        style: base + ".css",
        tokens: "tokens.css"
      };
    }
    return {
      markup: state.codeTarget === "vue" ? component + ".vue" : state.codeTarget === "react" ? component + ".jsx" : "index.html",
      style: state.codeStyle === "tailwind" ? "tailwind.config.js" : "index.css",
      tokens: "tokens.css"
    };
  }

  /* the first class among those named on a line that the code draws from a layer */
  function codeClassLayer(names, byClass) {
    var found = -1;
    String(names || "").split(/[\s.]+/).some(function (name) {
      if (name && byClass[name] != null) {
        found = byClass[name];
        return true;
      }
      return false;
    });
    return found;
  }

  function codeSelectedNode() {
    var draft = state.codeDraft;
    if (!draft) return null;
    return draft.nodes.filter(function (item) { return item.id === state.codeSelectedId; })[0] || null;
  }

  /* whether a line of code is the selected layer's: its class or name as a whole word */
  function codeHitTest(word) {
    if (!word) return null;
    var pattern = new RegExp("(^|[^\\w-])" + String(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w-])");
    return function (line) { return pattern.test(line); };
  }

  /* a whole board in a mobile language: the file the platform reads, and the drawable files
     Android needs beside it. A few are a tab each; many share one tab that names each file
     above its text. */
  function codeNativeFiles() {
    var draft = state.codeNative;
    var files = [{ id: "native", label: draft.fileName.replace(/^.*\//, ""), path: draft.fileName, text: draft.code, marks: draft.marks || [] }];
    var extra = draft.files || [];
    if (extra.length && extra.length <= 3) {
      extra.forEach(function (file, index) {
        files.push({ id: "native-" + index, label: file.path.replace(/^.*\//, ""), path: file.path, text: file.text });
      });
    } else if (extra.length) {
      files.push({ id: "native-res", label: "资源文件 · " + extra.length, text: extra.map(function (file) { return "<!-- " + file.path + " -->\n" + file.text; }).join("\n") });
    }
    return files;
  }

  /* the files the editor can show, one per tab: its text and what counts as the selected layer's lines */
  function codeFiles() {
    var draft = state.codeDraft;
    if (!draft) return [];
    var names = codeFileNames();
    var node = codeSelectedNode();
    if (state.codeMode === "layer") {
      var files = [
        { id: "snippet", label: names.markup, text: state.codeSnippet ? layerSnippetText() : "", hint: "在左侧设计图点一个图层，查看它在网页、iOS、Android、Flutter 里的代码片段。", lang: state.codeLayerLang === "css" ? "css" : "markup" }
      ];
      /* a mapping is made for a group: for a layer without children the tab would say what the overview says */
      if (state.codeSnippet && state.codeSnippet.signature) files.push({ id: "map", label: "组件映射", map: true });
      return files;
    }
    /* a mobile language has no stylesheet, no tokens and no component mapping */
    if (codePageNative()) return codeNativeFiles();
    var hit = state.codeStyle === "css" && node ? node.className : "";
    var files = [
      { id: "markup", label: names.markup, text: codeMarkup(), lang: "markup", hit: hit },
      { id: "style", label: names.style, text: codeStyleText(), lang: state.codeStyle === "css" ? "css" : "", hit: hit }
    ];
    if (draft.tokens && draft.tokens.css) files.push({ id: "tokens", label: names.tokens, text: draft.tokens.css, lang: "", hit: node ? node.name : "" });
    files.push({ id: "map", label: "组件映射", map: true });
    return files;
  }

  /* line by line: which are the selected layer's, and which layer each one draws.
     A stylesheet rule belongs to the layer of the class it names until it closes;
     a line of markup belongs to the first class on it that a layer has. A file of a mobile
     language is told by the generator that wrote it: each layer's own lines, from 1. */
  function codeFileLines(file) {
    var byClass = state.codeClassMap || {};
    var hit = codeHitTest(file.hit);
    var rule = -1;
    var lines = String(file.text || "").split("\n");
    /* the empty line after the last line break is neither read nor counted */
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    var picked = state.codeLayerIndex;
    return lines.map(function (line, index) {
      var layer = -1;
      if (file.marks) {
        /* a line shared by an element and the one written on its line is the inner one's */
        var from = -1;
        var own = false;
        file.marks.forEach(function (mark) {
          if (index + 1 < mark.from || index + 1 > mark.to) return;
          own = own || mark.layer === picked;
          if (mark.from > from) { from = mark.from; layer = mark.layer; }
        });
        return { text: line, hit: own, layer: layer };
      }
      if (file.lang === "css") {
        var open = /^\s*(\.[^{]+)\{\s*$/.exec(line);
        if (open) rule = codeClassLayer(open[1], byClass);
        if (rule >= 0) layer = rule;
        if (/^\s*\}\s*$/.test(line)) rule = -1;
      } else if (file.lang === "markup") {
        var attr = /\b(?:class|className)="([^"]*)"/.exec(line);
        if (attr) layer = codeClassLayer(attr[1], byClass);
      }
      return { text: line, hit: Boolean(hit && hit(line)), layer: layer };
    });
  }

  function codeLinesHtml(lines) {
    return lines.map(function (line, index) {
      var layer = line.layer >= 0 ? ' data-layer="' + line.layer + '"' : "";
      return '<span class="pj-code-line' + (line.hit ? " is-hit" : "") + '"' + layer + '><i class="pj-code-ln" aria-hidden="true">' + (index + 1) + "</i><code>" + highlightCode(line.text || " ") + "</code></span>";
    }).join("");
  }

  /* a segmented control from a list of choices */
  function codeSegHtml(list, attr, current) {
    return list.map(function (item) {
      var on = item.id === current;
      return '<button type="button" ' + attr + '="' + item.id + '"' + (on ? ' class="is-active"' : "") + ' aria-pressed="' + (on ? "true" : "false") + '">' + item.label + "</button>";
    }).join("");
  }

  /* the pressed choice follows the state; the buttons stay where they are, so
     one being used keeps the keyboard focus */
  function codeSegSync(host, attr, list, current) {
    if (!host) return;
    var key = list.map(function (item) { return item.id; }).join(",");
    if (host.getAttribute("data-options") !== key) {
      host.innerHTML = codeSegHtml(list, attr, current);
      host.setAttribute("data-options", key);
    }
    Array.prototype.forEach.call(host.querySelectorAll("[" + attr + "]"), function (button) {
      var on = button.getAttribute(attr) === current;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderCodeControls() {
    var layerMode = state.codeMode === "layer";
    var native = codeNativeLang(layerMode ? state.codeLayerLang : state.codeTarget);
    /* the language is one chip in both modes: a whole page in eight languages, a layer in ten,
       too many for a row of buttons, so the chip opens a menu */
    var lang = layerMode ? (codeLangById(state.codeLayerLang) || CODE_LAYER_LANGS[0]) : (codeTargetById(state.codeTarget) || CODE_TARGETS[0]);
    $("pjCodeLangText").textContent = lang.label;
    $("pjCodeLangBtn").title = "代码语言：" + lang.label;
    /* the stylesheet choice is the web's own: a layer, or a page in a mobile language, has none */
    $("pjCodeStyleSeg").hidden = !(!layerMode && !native);
    codeSegSync($("pjCodeStyleSeg"), "data-code-style", [{ id: "css", label: "CSS" }, { id: "tailwind", label: "Tailwind" }], state.codeStyle);
    codeSegSync($("pjCodeUnitSeg"), "data-code-unit", CODE_UNITS, state.codeUnit);
    codeSegSync($("pjCodeLayoutSeg"), "data-code-layout", CODE_LAYOUTS, state.codeLayout);
    codeSegSync($("pjCodeWrapSeg"), "data-code-wrap", [{ id: "wrap", label: "自动换行" }, { id: "nowrap", label: "不换行" }], state.codeWrap ? "wrap" : "nowrap");
    $("pjCodeBody").classList.toggle("is-nowrap", !state.codeWrap);
    /* mobile code goes by the design's own numbers, in the unit of its platform, so the unit
       does not reach it; a mobile snippet is one layer placed by itself, so the layout does not
       reach it either, while a whole mobile page keeps the layout choice */
    var noUnit = native;
    var noLayout = native && layerMode;
    [["pjCodeUnitSeg", noUnit], ["pjCodeLayoutSeg", noLayout]].forEach(function (pair) {
      $(pair[0]).classList.toggle("is-off", pair[1]);
      Array.prototype.forEach.call($(pair[0]).querySelectorAll("button"), function (button) { button.disabled = pair[1]; });
    });
    $("pjCodeOptBtn").classList.toggle("is-off", noUnit && noLayout);
    $("pjCodeOptBtn").title = noUnit && noLayout ? "单位与布局对移动端片段不适用" : noUnit ? "布局与换行" : "单位、布局与换行";
    $("pjCodeOptNote").textContent = noUnit && noLayout
      ? "移动端片段按设计稿坐标逐个图层给出，用的是各平台自己的单位，不随单位和布局变化。"
      : noUnit
        ? "移动端代码按设计稿的原始数字给出，用的是各平台自己的单位（pt / dp / 逻辑像素），单位对它不适用；布局决定行列和网格是否被识别。布局和换行记在这个浏览器里，下次打开沿用。"
        : "单位、布局和换行记在这个浏览器里，下次打开沿用。";
    $("pjCodeOptText").textContent = (!layerMode && noUnit ? "" : state.codeUnit + " · ") + (state.codeLayout === "absolute" ? "绝对定位" : "自动布局");
    Array.prototype.forEach.call(document.querySelectorAll("[data-code-mode]"), function (button) {
      var on = button.getAttribute("data-code-mode") === state.codeMode;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
    $("pjCodeDownloadText").textContent = layerMode ? "下载片段" : "下载代码包";
  }

  /* the boards in the order the page list shows them */
  function codeBoardOrder() {
    var seen = {};
    var order = [];
    Array.prototype.forEach.call(document.querySelectorAll("#pjTreeScroll .pj-board-item"), function (item) {
      var key = item.getAttribute("data-gi") + ":" + item.getAttribute("data-bi");
      if (seen[key]) return;
      seen[key] = true;
      order.push({ gi: Number(item.getAttribute("data-gi")), bi: Number(item.getAttribute("data-bi")) });
    });
    return order;
  }

  /* the panes under the header are placed from its real height: it wraps on narrow screens */
  function codeMeasureHead() {
    var head = $("pjCodeStage") ? $("pjCodeStage").querySelector(".pj-code-head") : null;
    if (head) $("projectPage").style.setProperty("--pj-code-head", head.offsetHeight + "px");
  }

  function renderCodeNav() {
    var order = codeBoardOrder();
    var at = -1;
    order.forEach(function (entry, index) {
      if (entry.gi === state.gi && entry.bi === state.bi && at < 0) at = index;
    });
    var draft = state.codeDraft;
    $("pjCodeBoardName").textContent = (draft && draft.board) || "设计图";
    $("pjCodeBoardPos").textContent = order.length ? (at >= 0 ? at + 1 : "–") + " / " + order.length : "";
    $("pjCodePrev").disabled = at <= 0;
    $("pjCodeNext").disabled = at < 0 || at >= order.length - 1;
    $("pjCodeRefSize").textContent = draft && draft.width ? Math.round(draft.width) + "\u00a0×\u00a0" + Math.round(draft.height) : "";
  }

  /* the keyboard focus survives a pane being drawn again: the control that had
     it is found again by its key in the new markup */
  function codeKeepFocus(host, draw) {
    var active = document.activeElement;
    var key = active && host.contains(active) ? active.getAttribute("data-code-focus") : "";
    draw();
    var again = key ? host.querySelector('[data-code-focus="' + key + '"]') : null;
    if (again) again.focus({ preventScroll: true });
  }

  /* the files as tabs. The same files keep their buttons, so the underline of the file
     just opened slides in, and a button being used keeps the keyboard focus */
  function renderCodeTabs(files) {
    var host = $("pjCodeTabs");
    var key = files.map(function (file) { return file.id; }).join(",");
    if (host.getAttribute("data-files") !== key) {
      host.innerHTML = files.map(function (file) {
        return '<button type="button" class="pj-code-tab" role="tab" id="pjCodeTab-' + file.id + '" data-code-tab="' + file.id + '" data-code-focus="tab:' + file.id + '" aria-controls="' + (file.map ? "pjCodeCardMapBody" : "pjCodeBody") + '"><span class="pj-code-tab-name"></span></button>';
      }).join("");
      host.setAttribute("data-files", key);
    }
    Array.prototype.forEach.call(host.querySelectorAll("[data-code-tab]"), function (button) {
      var file = files.filter(function (item) { return item.id === button.getAttribute("data-code-tab"); })[0] || {};
      var on = file.id === state.codeTab;
      var name = button.querySelector(".pj-code-tab-name");
      if (name.textContent !== file.label) name.textContent = file.label || "";
      if (file.map) button.removeAttribute("title");
      else if (button.getAttribute("title") !== (file.path || file.label)) button.setAttribute("title", file.path || file.label);
      button.setAttribute("aria-selected", on ? "true" : "false");
      button.tabIndex = on ? 0 : -1;
      var count = button.querySelector(".pj-code-tab-count");
      if (file.hits) {
        if (!count) { count = document.createElement("span"); count.className = "pj-code-tab-count"; button.appendChild(count); }
        if (count.textContent !== String(file.hits)) count.textContent = file.hits;
        count.title = "选中图层的 " + file.hits + " 行";
      } else if (count) {
        count.parentElement.removeChild(count);
      }
    });
    codeTabsMore();
  }

  /* the strip of file tabs scrolls without a bar: an edge fades where more files wait past it */
  function codeTabsMore() {
    var host = $("pjCodeTabs");
    if (!host) return;
    host.classList.toggle("is-more-left", host.scrollLeft > 1);
    host.classList.toggle("is-more-right", host.scrollLeft + host.clientWidth < host.scrollWidth - 1);
  }

  function renderCodeMapPane() {
    var host = $("pjCodeCardMapBody");
    var draft = state.codeDraft;
    if (!host || !draft) return;
    var layerMode = state.codeMode === "layer";
    var snippet = state.codeSnippet;
    if (!layerMode) {
      var hits = draft.componentHits || [];
      host.innerHTML = hits.length
        ? '<p class="pj-code-map-empty">这张设计图里有 ' + hits.length + " 个编组已换成团队的代码组件：</p>" + hits.map(function (hit) {
          return '<div class="pj-code-map-hit"><b>' + esc(hit.name) + "</b><span>" + hit.count + " 处</span></div>";
        }).join("")
        : '<p class="pj-code-map-empty">这张设计图里的编组还没有对应到团队的代码组件。<br>映射按结构保存，同样的结构出现在别的画板里也会生效。</p><button type="button" class="pj-code-map-create" data-code-mode="layer">去选一个编组</button>';
      return;
    }
    if (!snippet) {
      host.innerHTML = '<p class="pj-code-map-empty">先在左侧设计图点一个图层。</p>';
      return;
    }
    var hash = snippet.signature;
    var map = state.codeMapDraft && state.codeMapDraft.structureHash === hash ? state.codeMapDraft : state.codeMaps[hash];
    if (!hash && !map) {
      host.innerHTML = '<p class="pj-code-map-empty">只有编组能建立组件映射：映射按结构保存，一个没有子图层的图层没有结构可认。</p>';
      return;
    }
    if (!map && !state.codeMapEditing) {
      host.innerHTML = '<p class="pj-code-map-empty">「' + esc(snippet.name) + '」还没有对应的代码组件。</p><button type="button" class="pj-code-map-create" id="pjCodeMapCreate">建立组件映射</button>';
      return;
    }
    if (!window.CODE_MAP_UI) { host.textContent = "映射编辑器未加载"; return; }
    if (!map) map = window.CODE_MAP_UI.empty(hash, snippet.name);
    window.CODE_MAP_UI.render(host, map, {
      canEdit: state.codeMapsCanEdit,
      isNew: !state.codeMaps[hash],
      /* a mapping given up before it is saved is only a draft: nothing is asked of the server */
      onCancel: function () {
        state.codeMapDraft = null;
        state.codeMapEditing = false;
        generateCodeDraft();
        renderCodeStage();
      },
      onSave: function (next) {
        return window.YTCloud.componentCodeMapSave(next.structureHash, next).then(function (payload) {
          state.codeMaps[next.structureHash] = (payload && payload.map) || next;
          state.codeMapDraft = null;
          state.codeMapEditing = false;
          generateCodeDraft();
          renderCodeStage();
          toast("组件映射已保存");
        });
      },
      onDelete: function (target) {
        return window.YTCloud.componentCodeMapDelete(target).then(function () {
          delete state.codeMaps[target];
          state.codeMapDraft = null;
          state.codeMapEditing = false;
          generateCodeDraft();
          renderCodeStage();
          toast("组件映射已删除");
        });
      }
    });
  }

  function codeStatsHtml(stats) {
    var cells = [["元素", stats.elements], ["行", stats.rows], ["列", stats.columns]];
    if (stats.grids) cells.push(["网格", stats.grids]);
    if (stats.lists) cells.push(["列表", stats.lists]);
    cells.push(["文字", stats.texts], ["图片", stats.images], ["绝对定位", stats.absolute]);
    return '<div class="pj-code-stats">' + cells.map(function (cell) {
      var warn = cell[0] === "绝对定位" && cell[1] > 0;
      return '<div class="pj-code-stat' + (warn ? " is-warn" : "") + '"><span>' + cell[0] + "</span><b>" + cell[1] + "</b></div>";
    }).join("") + "</div>";
  }

  /* what the generator gave up on, in its own words: a loss in amber, a skipped
     hidden layer in plain grey; the absolute-positioning one offers the way out */
  function codeNotesHtml(draft) {
    var notes = (draft.warnings || []).map(function (text) {
      var plain = /隐藏或占位|尺寸为 0/.test(text);
      var action = !plain && state.codeLayout === "auto" && /绝对定位$/.test(text) ? "absolute" : "";
      return { text: text, plain: plain, action: action };
    });
    var remote = draft.assets.filter(function (asset) {
      return !asset.name && /^https?:\/\//i.test(String(asset.src || ""));
    }).length;
    if (remote) notes.push({ text: remote + " 张图片指向设计工具的远程地址：读得到的会随代码包一起下载，读不到的在代码里保留原地址。", plain: true });
    return codeNoteListHtml(notes);
  }

  /* a mobile language keeps the absolute-positioning note of the layout; the rest is its own:
     what it left out, and what it left to a library of the platform */
  function codeNativeNotesHtml(draft) {
    var notes = (draft.warnings || []).filter(function (text) { return /绝对定位$/.test(text); }).map(function (text) {
      return { text: text, plain: false, action: state.codeLayout === "auto" ? "absolute" : "" };
    });
    (state.codeNative.notes || []).forEach(function (text) {
      notes.push({ text: text, plain: /需要/.test(text) });
    });
    return codeNoteListHtml(notes);
  }

  function codeNoteListHtml(notes) {
    if (!notes.length) return "";
    return '<section class="pj-code-sec"><h2>要留意</h2><ul class="pj-code-notes">' + notes.map(function (note) {
      return '<li class="pj-code-note' + (note.plain ? " is-plain" : "") + '"><svg aria-hidden="true"><use href="#pj-notice"/></svg><span>' + esc(note.text) + "</span>" +
        (note.action ? '<button type="button" data-code-layout="' + note.action + '">全部改为绝对定位</button>' : "") + "</li>";
    }).join("") + "</ul></section>";
  }

  /* the tokens of this board as the stylesheet states them: its colours, sizes and faces */
  function codeTokensSecHtml(draft) {
    var text = draft.tokens && draft.tokens.css ? draft.tokens.css : "";
    if (!text) return "";
    var colors = [];
    var sizes = [];
    var families = [];
    text.split("\n").forEach(function (line) {
      var color = /^\s*--color-[\w-]+:\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\));/i.exec(line);
      if (color && colors.length < 8) colors.push(color[1]);
      var size = /^\s*--font-size-[\w-]+:\s*([\d.]+px)/.exec(line);
      if (size) sizes.push(size[1]);
      var family = /^\s*--font-family-[\w-]+:\s*(.+);/.exec(line);
      if (family) families.push(family[1]);
    });
    return '<section class="pj-code-sec"><h2>设计变量</h2>' +
      (colors.length ? '<div class="pj-code-swatches">' + colors.map(function (color) {
        return '<div class="pj-code-swatch" title="' + esc(color) + '"><i style="background:' + esc(color) + '"></i><span>' + esc(color) + "</span></div>";
      }).join("") + "</div>" : "") +
      (sizes.length ? '<div class="pj-code-kv"><span>字号</span><b>' + esc(sizes.join(" / ")) + "</b></div>" : "") +
      (families.length ? '<div class="pj-code-kv"><span>字体</span><b>' + esc(families.length > 1 ? families[0] + " 等 " + families.length + " 种" : families[0]) + "</b></div>" : "") +
      '<button type="button" class="pj-code-link" data-code-tab-link="tokens" data-code-focus="side:tokens">在 tokens.css 里查看</button></section>';
  }

  function codeMapSecHtml(node) {
    var draft = state.codeDraft;
    var html = '<section class="pj-code-sec"><h2>组件映射</h2>';
    if (state.codeMode === "layer") {
      var snippet = state.codeSnippet;
      if (!node || !snippet) return html + '<p class="pj-code-map-empty">选中一个编组后，可以把它对应到团队的代码组件。</p></section>';
      var map = state.codeMaps[snippet.signature];
      if (map) return html + '<div class="pj-code-kv"><span>代码组件</span><b>' + esc(map.componentName || "") + '</b></div><button type="button" class="pj-code-link" data-code-tab-link="map" data-code-focus="side:map">查看或修改映射</button></section>';
      if (!snippet.signature) return html + '<p class="pj-code-map-empty">只有编组能建立组件映射，这个图层没有子图层。</p></section>';
      /* a link, as the overview's other ways into a tab are: the one button of the mapping stands in the tab pane */
      return html + '<p class="pj-code-map-empty">这个编组还没有对应的代码组件。</p><button type="button" class="pj-code-link" data-code-map-create="1">建立组件映射</button></section>';
    }
    var hits = (draft.componentHits || []).reduce(function (sum, hit) { return sum + hit.count; }, 0);
    html += hits
      ? '<div class="pj-code-kv"><span>已换成代码组件</span><b>' + hits + " 处</b></div>"
      : '<p class="pj-code-map-empty">这张设计图里的编组还没有对应到团队的代码组件。</p>';
    return html + '<button type="button" class="pj-code-link" data-code-tab-link="map" data-code-focus="side:map">查看组件映射</button></section>';
  }

  function codeLayerSecHtml(node) {
    if (!node) return '<section class="pj-code-sec"><h2>图层</h2><p class="pj-code-map-empty">在左侧设计图点一个图层，这里会显示它的位置和大小，代码区是它的片段。</p></section>';
    var box = node.box || {};
    var kind = CODE_KIND_NAMES[node.kind] || "图层";
    return '<section class="pj-code-sec"><h2>选中图层</h2>' +
      '<div class="pj-code-layer"><span class="pj-code-layer-glyph"><svg width="16" height="16" aria-hidden="true"><use href="#' + (CODE_KIND_ICONS[node.kind] || "pj-kind-shape") + '"/></svg></span><div><b>' + esc(node.name) + '</b><p class="pj-code-path">' + esc(node.path || kind) + "</p></div></div>" +
      '<div class="pj-code-kv"><span>类型</span><b>' + kind + "</b></div>" +
      '<div class="pj-code-kv"><span>大小</span><b>' + fmt(box.w) + " × " + fmt(box.h) + " px</b></div>" +
      '<div class="pj-code-kv"><span>位置</span><b>x ' + fmt(box.x) + "，y " + fmt(box.y) + "</b></div>" +
      '<button type="button" class="pj-code-link" data-code-to-mark="1" data-code-focus="side:mark">在标注页查看这个图层</button></section>';
  }

  function codeSideHtml(node) {
    var draft = state.codeDraft;
    if (state.codeMode === "layer") return codeLayerSecHtml(node) + codeMapSecHtml(node);
    /* a mobile language has no stylesheet tokens and takes no component mapping: the notes are its own */
    if (codePageNative()) return '<section class="pj-code-sec"><h2>布局统计</h2>' + codeStatsHtml(draft.stats) + "</section>" + codeNativeNotesHtml(draft);
    return '<section class="pj-code-sec"><h2>布局统计</h2>' + codeStatsHtml(draft.stats) + "</section>" + codeNotesHtml(draft) + codeTokensSecHtml(draft) + codeMapSecHtml(node);
  }

  function renderCodeBar(file, node) {
    var layerMode = state.codeMode === "layer";
    var name = layerMode ? (state.codeSnippet ? state.codeSnippet.name : "") : (node ? node.name : "");
    $("pjCodeFileInfo").textContent = file.map ? "组件映射" : (file.path || file.label) + " · " + file.lines.length + "\u00a0行";
    var sel = $("pjCodeSel");
    sel.hidden = !name;
    sel.innerHTML = name ? (layerMode ? "" : "已选中 ") + "<b>" + esc(name) + "</b>" + (layerMode ? "" : '<button type="button" data-code-unselect="1">取消选中</button>') : "";
    $("pjCodeCopyAll").setAttribute("aria-label", layerMode ? "复制这个图层的片段" : "复制 " + file.label);
    $("pjCodeCopyAll").title = layerMode ? "复制这个图层的片段" : "复制 " + file.label;
  }

  /* whether the picked layer's first line is on show in the editor */
  function codeHitInView(body) {
    var line = body.querySelector(".pj-code-line.is-hit");
    if (!line || body.hidden) return false;
    var box = body.getBoundingClientRect();
    var at = line.getBoundingClientRect();
    return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
  }

  function codeCentreLine(body, line) {
    var where = line.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    body.scrollTop = Math.max(0, where - body.clientHeight / 2 + line.offsetHeight / 2);
  }

  /* under the design: the hint while nothing is picked, then the picked layer's name and path */
  function renderCodeRefFoot(node, layerMode) {
    var foot = $("pjCodeRefHint");
    if (!node) foot.textContent = layerMode ? "点击图层，查看它的代码片段" : "点击图层，在代码里找到它";
    else foot.innerHTML = "<span><b>" + esc(node.name) + '</b><span class="pj-code-ref-path">' + esc(node.path || "") + '</span></span><button type="button" class="pj-code-ref-clear" data-code-unselect="1">取消选中</button>';
  }

  function renderCodeStage() {
    var draft = state.codeDraft;
    var stage = $("pjCodeStage");
    var empty = $("pjCodeEmpty");
    var layerMode = state.codeMode === "layer";
    var noLayer = layerMode && !state.codeSnippet;
    renderCodeControls();
    renderCodeNav();
    codeMeasureHead();
    if (!draft || !draft.stats.elements) {
      stage.classList.add("is-empty");
      empty.hidden = false;
      $("pjCodeBody").innerHTML = "";
      $("pjCodeBody").hidden = true;
      $("pjCodeCardMapBody").hidden = true;
      codeHoverLayer(-1);
      empty.innerHTML = '<svg width="88" height="66" viewBox="0 0 88 66" aria-hidden="true"><rect x="8" y="8" width="52" height="44" rx="7" fill="#fff" stroke="#cfe0ff" stroke-width="2"/><path d="M18 24h32M18 32h24M18 40h16" stroke="#8fb8ff" stroke-width="3" stroke-linecap="round"/><rect x="44" y="18" width="36" height="40" rx="6" fill="#e8f1ff" stroke="#2878ff" stroke-width="2"/><path d="m54 34 8 8 8-12" fill="none" stroke="#2878ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><b>没有可生成的图层</b>这张设计图只有图片，没有图层数据。请用带图层的文件（Figma / Sketch / PSD）或蓝湖链接重新导入。';
      $("pjCodeCopyAll").disabled = true;
      $("pjCodeDownload").disabled = true;
      return;
    }
    stage.classList.remove("is-empty");
    empty.hidden = true;
    $("pjCodeCopyAll").disabled = noLayer;
    $("pjCodeDownload").disabled = noLayer;

    var node = codeSelectedNode();
    renderCodeRefFoot(node, layerMode);
    var files = codeFiles();
    files.forEach(function (file) {
      file.lines = codeFileLines(file);
      file.hits = file.lines.reduce(function (sum, line) { return sum + (line.hit ? 1 : 0); }, 0);
    });
    if (!files.some(function (file) { return file.id === state.codeTab; })) state.codeTab = files[0].id;
    /* a layer just picked is shown in the first code file that has its lines; the tokens
       and the mapping are not gone into on its account. A new target or style keeps the file kind. */
    if (state.codeTabFollow) {
      var target = files.filter(function (file) { return file.hits && !file.map && file.id !== "tokens"; })[0];
      if (target) state.codeTab = target.id;
      state.codeTabFollow = false;
    }
    var file = files.filter(function (item) { return item.id === state.codeTab; })[0] || files[0];
    codeKeepFocus($("pjCodeTabs"), function () { renderCodeTabs(files); });
    var body = $("pjCodeBody");
    var map = $("pjCodeCardMapBody");
    if (file.map) {
      body.hidden = true;
      body.innerHTML = "";
      map.hidden = false;
      map.setAttribute("aria-labelledby", "pjCodeTab-" + file.id);
      renderCodeMapPane();
    } else {
      map.hidden = true;
      var same = body.getAttribute("data-file") === file.id;
      var top = same ? body.scrollTop : 0;
      var left = same ? body.scrollLeft : 0;
      /* regenerated code has the selected layer on other lines: it is centred again;
         the same text keeps the reader's place */
      var rev = String(file.lines.length) + ":" + String(file.text.length);
      var revised = same && body.getAttribute("data-rev") !== rev;
      body.hidden = false;
      body.setAttribute("data-file", file.id);
      body.setAttribute("data-rev", rev);
      body.setAttribute("aria-labelledby", "pjCodeTab-" + file.id);
      body.innerHTML = file.text ? codeLinesHtml(file.lines) : '<span class="pj-code-hint">' + esc(file.hint || "") + "</span>";
      /* the first line of the selected layer sits in the middle when its file opens, when it was just picked, or when the code was made again */
      var line = body.querySelector(".pj-code-line.is-hit");
      if (line && (!same || revised || state.codeScrollToHit)) {
        codeCentreLine(body, line);
      } else {
        body.scrollTop = top;
        body.scrollLeft = left;
        /* a window made smaller has pushed it out of sight while the reader had it on show: it comes back.
           A reader who went to look elsewhere on purpose keeps that place. */
        if (line && state.codeHitShown && !codeHitInView(body)) codeCentreLine(body, line);
      }
      state.codeScrollToHit = false;
      state.codeHitShown = codeHitInView(body);
    }
    renderCodeBar(file, node);
    codeKeepFocus($("pjCodeSide"), function () { $("pjCodeSide").innerHTML = codeSideHtml(node); });
  }

  /* Alias kept for the places that refreshed the panel when the view was built around one. */
  function renderCodePanel() {
    /* the editor follows the board that is open: another one gets code of its own */
    var ref = state.specView === "code" ? codeSpecRef() : null;
    if (ref && (!state.codeDraft || state.codeDraftBoard !== codeBoardKey(ref))) {
      state.codeSelectedId = "";
      state.codeLayerIndex = null;
      state.codeSnippet = null;
      state.codeLayerFacts = null;
      state.codeMapEditing = false;
      state.codeMapDraft = null;
      generateCodeDraft();
      renderCodeStage();
      primeCodeRasters();
      return;
    }
    /* the board drawn again (a resize, another zoom) is another set of elements: the layer picked
       on the old one is picked on the new one too, so the code on show does not go with the old */
    if (state.codeSelectedId && state.codeLayerIndex != null && !(state.specSel && state.specSel.isConnected)) {
      var again = document.querySelector('.pj-screen [data-di-index="' + state.codeLayerIndex + '"]');
      if (again) state.specSel = again;
    }
    renderCodeStage();
  }

  function refreshCode() {
    if (!state.specMode || state.specView !== "code") return;
    generateCodeDraft();
    renderCodeStage();
    updateSpecOverlays();
  }

  function setCodeMode(mode) {
    mode = mode === "layer" ? "layer" : "page";
    if (state.codeMode === mode) return;
    state.codeMode = mode;
    state.codeTab = codeFirstTab(mode);
    state.codeTabFollow = false;
    state.codeMapEditing = false;
    state.codeMapDraft = null;
    setCodeLangMenu(false);
    /* the whole page in a mobile language is made for the page mode only */
    generateCodeDraft();
    if (mode === "layer") {
      var selected = state.specSel && state.specSel.isConnected ? state.specSel : null;
      if (selected) { selectCodeLayer(selected); return; }
      state.codeSnippet = null;
      state.codeLayerFacts = null;
      state.codeLayerIndex = null;
    }
    renderCodeStage();
  }

  function setCodeLayout(value) {
    if (state.codeMode === "layer" && codeNativeLang(state.codeLayerLang)) return;
    state.codeLayout = value === "absolute" ? "absolute" : "auto";
    saveCodePrefs();
    setCodeOpt(false);
    generateCodeDraft();
    renderCodeStage();
  }

  function setCodeUnit(value) {
    if (state.codeMode === "layer" && codeNativeLang(state.codeLayerLang)) return;
    state.codeUnit = ["px", "rem", "vw", "rpx"].indexOf(value) >= 0 ? value : "px";
    saveCodePrefs();
    generateCodeDraft();
    renderCodeStage();
  }

  function setCodeTree(open) {
    state.codeTreeOpen = Boolean(open);
    $("projectPage").classList.toggle("pj-code-tree", state.codeTreeOpen);
    ["pjCodeTreeBtn", "pjCodeBoardBtn"].forEach(function (id) {
      $(id).setAttribute("aria-expanded", state.codeTreeOpen ? "true" : "false");
    });
  }

  function setCodeOpt(open) {
    state.codeOptOpen = Boolean(open);
    if (state.codeOptOpen) setCodeLangMenu(false);
    $("pjCodeOptPop").hidden = !state.codeOptOpen;
    $("pjCodeOptBtn").setAttribute("aria-expanded", state.codeOptOpen ? "true" : "false");
  }

  /* the languages on offer, a column per group, in the order of the list */
  function codeLangGroups(list) {
    var groups = [];
    list.forEach(function (item) {
      var group = groups.filter(function (entry) { return entry.name === item.group; })[0];
      if (!group) groups.push(group = { name: item.group, items: [] });
      group.items.push(item);
    });
    return groups;
  }

  /* the markup of a language menu: eight languages for a whole page, ten for a layer */
  function codeLangMenuHtml(list, current, labelPrefix) {
    return codeLangGroups(list).map(function (group, index) {
      return '<div class="pj-code-menu-col" role="group" aria-labelledby="' + labelPrefix + index + '">' +
        '<div class="pj-code-menu-title" id="' + labelPrefix + index + '">' + group.name + "</div>" +
        group.items.map(function (item) {
          var on = item.id === current;
          return '<button type="button" class="pj-code-menu-item" role="menuitemradio" aria-checked="' + (on ? "true" : "false") + '" data-code-lang="' + item.id + '" tabindex="' + (on ? "0" : "-1") + '"><span>' + item.label + '</span><svg width="16" height="16" aria-hidden="true"><use href="#pj-check"/></svg></button>';
        }).join("") +
        "</div>";
    }).join("");
  }

  /* the workbench's menu: eight languages for a whole page, ten for a layer */
  function renderCodeLangMenu() {
    var layerMode = state.codeMode === "layer";
    $("pjCodeLangPop").innerHTML = codeLangMenuHtml(layerMode ? CODE_LAYER_LANGS : CODE_TARGETS, layerMode ? state.codeLayerLang : state.codeTarget, "pjCodeLangGroup");
  }

  /* under a chip, centred on it, and inside the window on every side */
  function placeLangMenu(chip, menu) {
    var box = chip.getBoundingClientRect();
    var width = menu.offsetWidth;
    var height = menu.offsetHeight;
    var left = Math.max(12, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 12));
    var top = box.bottom + 8;
    if (top + height > window.innerHeight - 12) top = Math.max(12, box.top - height - 8);
    menu.style.left = Math.round(left) + "px";
    menu.style.top = Math.round(top) + "px";
  }

  /* the menu is open only while the code view is; the focus stays where it is, and goes back
     to the chip when the menu closes with the focus still in it, or when asked */
  function setCodeLangMenu(open, refocus) {
    open = Boolean(open) && state.specMode && state.specView === "code";
    var menu = $("pjCodeLangPop");
    var chip = $("pjCodeLangBtn");
    var wasOpen = state.codeLangOpen;
    if (open) {
      setCodeOpt(false);
      renderCodeLangMenu();
      menu.hidden = false;
      placeLangMenu(chip, $("pjCodeLangPop"));
    }
    state.codeLangOpen = open;
    menu.hidden = !open;
    chip.setAttribute("aria-expanded", open ? "true" : "false");
    if (wasOpen && !open && (refocus || menu.contains(document.activeElement))) chip.focus();
  }

  /* the language on show in the annotation panel: one of the ten, CSS until another is picked */
  function specLangById(id) {
    return codeLangById(id) || CODE_LAYER_LANGS[0];
  }

  /* the annotation panel's language menu: the list of the workbench's layer mode, under the
     chip of its code tab, and open only while that tab is on show */
  function setSpecLangMenu(open, refocus) {
    var menu = $("pjSpecLangPop");
    var chip = $("pjSpecLangBtn");
    open = Boolean(open) && Boolean(chip) && state.specMode && state.specView === "mark" && state.specTab === "code";
    var wasOpen = state.specLangOpen;
    if (open) {
      menu.innerHTML = codeLangMenuHtml(CODE_LAYER_LANGS, state.specLang, "pjSpecLangGroup");
      menu.hidden = false;
      placeLangMenu(chip, menu);
    }
    state.specLangOpen = open;
    menu.hidden = !open;
    if (chip) chip.setAttribute("aria-expanded", open ? "true" : "false");
    if (wasOpen && !open && chip && chip.isConnected && (refocus || menu.contains(document.activeElement))) chip.focus();
  }

  /* a language menu takes the arrow keys from its chip or from its items, as menus do;
     Tab leaves it from the chip */
  function langMenuKey(event, menu, chip, close) {
    var items = Array.prototype.slice.call(menu.querySelectorAll("[data-code-lang]"));
    var at = items.indexOf(document.activeElement);
    var onChip = document.activeElement === chip;
    if (!items.length || (at < 0 && !onChip)) return;
    var step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (step || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      var next = at < 0 ? (step > 0 || event.key === "Home" ? items[0] : items[items.length - 1]) : event.key === "Home" ? items[0] : event.key === "End" ? items[items.length - 1] : items[(at + step + items.length) % items.length];
      next.focus();
    } else if (event.key === "Tab" && !onChip) {
      close();
    }
  }

  /* on a narrow screen the overview and the reference column open over the editor */
  function codePaneOpen(name) {
    return $("projectPage").classList.contains("pj-code-" + name + "-open");
  }

  function setCodePane(name, open, refit) {
    $("projectPage").classList.toggle("pj-code-" + name + "-open", Boolean(open));
    var button = $(name === "side" ? "pjCodeSideBtn" : "pjCodeRefBtn");
    button.setAttribute("aria-pressed", open ? "true" : "false");
    if (name === "ref" && refit !== false) window.requestAnimationFrame(fit);
  }

  /* without a new fit: this runs on the way out of the annotation page, whose
     overview position has just been put back and must stay where it was */
  function closeCodePanes() {
    setCodePane("side", false, false);
    setCodePane("ref", false, false);
  }

  function codeStepBoard(step) {
    var order = codeBoardOrder();
    var at = -1;
    order.forEach(function (entry, index) {
      if (entry.gi === state.gi && entry.bi === state.bi && at < 0) at = index;
    });
    if (at >= 0) codeOpenBoard(order[at + step]);
  }

  function codeOpenBoard(entry) {
    if (!entry) return;
    setCodeTree(false);
    /* the layer picked on the board being left does not carry over */
    state.specSel = null;
    showBoardAt(entry.gi, entry.bi);
    replaceBoardDetailHash(entry.gi, entry.bi);
    refreshCode();
  }

  /* everything the workbench laid over the page is closed and forgotten with it */
  function clearCodeChrome() {
    setCodeTree(false);
    setCodeOpt(false);
    setCodeLangMenu(false);
    setSpecLangMenu(false);
    closeCodePanes();
  }

  /* the layer a code line draws, boxed on the reference board while the line is under the pointer */
  function codeHoverLayer(layer) {
    var screen = specScreen();
    var target = layer >= 0 && screen ? screen.querySelector('[data-di-index="' + layer + '"]') : null;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-screen .is-code-target"), function (el) {
      if (el !== target) el.classList.remove("is-code-target");
    });
    if (target) target.classList.add("is-code-target");
  }

  function selectCodeLayer(el) {
    state.codeMapEditing = false;
    state.codeMapDraft = null;
    var draft = state.codeDraft;
    if (!draft || !el) return;
    var index = Number(el.getAttribute("data-di-index"));
    var node = null;
    if (Number.isFinite(index)) node = draft.nodes.filter(function (item) { return item.layerIndex === index; })[0] || null;
    if (!node) {
      var name = el.getAttribute("data-spec-name") || "";
      node = draft.nodes.filter(function (item) { return item.name === name; })[0] || null;
    }
    state.codeSelectedId = node ? node.id : "";
    if (node) state.codeLayerIndex = node.layerIndex;
    else if (Number.isFinite(index)) state.codeLayerIndex = index;
    if (state.codeMode === "layer") {
      state.codeLayerFacts = codeReadLayerFacts(el);
      generateCodeSnippet();
      state.codeTab = "snippet";
    } else {
      state.codeTabFollow = true;
    }
    state.codeScrollToHit = true;
    renderCodeStage();
  }

  function clearCodeSelection() {
    state.codeSelectedId = "";
    state.codeLayerIndex = null;
    state.codeSnippet = null;
    state.codeLayerFacts = null;
    state.codeTabFollow = false;
    clearSpecSelection();
  }

  function setSpecView(view) {
    view = view === "code" ? "code" : "mark";
    state.specView = view;
    var root = $("projectPage");
    root.classList.toggle("pj-code-view", view === "code");
    $("pjCodeStage").hidden = view !== "code";
    setCodeLangMenu(false);
    Array.prototype.forEach.call(document.querySelectorAll("[data-sp-tab]"), function (button) {
      var active = button.getAttribute("data-sp-tab") === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (view === "code") {
      $("pjSpCodePop").hidden = true;
      state.codeTab = codeFirstTab(state.codeMode);
      state.codeTabFollow = false;
      generateCodeDraft();
      renderCodeStage();
      /* a layer already picked on the design is found in the code too */
      var selected = state.specSel && state.specSel.isConnected ? state.specSel : null;
      if (selected) selectCodeLayer(selected);
      primeCodeRasters();
      ensureCodeMaps().then(function () {
        if (state.specView !== "code") return;
        generateCodeDraft();
        renderCodeStage();
      });
      window.requestAnimationFrame(fit);
    } else {
      clearCodeChrome();
      renderSpecPanel();
      window.requestAnimationFrame(fit);
    }
    updateSpecOverlays();
  }

  /* A design tool leaves the picture of a shape at a remote address. Whether CSS
     can draw that shape (a box in one colour, an outline) or has to show it as a
     picture is decided by its pixels, which cannot be read on the spot. Each
     address is read once through the local proxy, classified and remembered,
     and the code of the board still open is made again. */
  function loadCodeRasters() {
    if (state.codeRasters) return;
    state.codeRasters = {};
    state.codeRasterTried = {};
    var saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(CODE_RASTERS_KEY) || "null");
    } catch (error) { /* private mode */ }
    var shapes = saved && typeof saved.shapes === "object" && saved.shapes ? saved.shapes : {};
    var order = Object.keys(shapes);
    /* the addresses read last are the ones kept when the store has grown too large */
    order.slice(Math.max(0, order.length - CODE_RASTERS_KEEP)).forEach(function (src) {
      var shape = shapes[src];
      if (!shape || typeof shape.kind !== "string") return;
      state.codeRasters[src] = shape;
      if (window.DESIGN_CODE) window.DESIGN_CODE.primeRaster(src, shape);
    });
  }

  function saveCodeRasters() {
    if (state.codeRasterTimer) window.clearTimeout(state.codeRasterTimer);
    state.codeRasterTimer = window.setTimeout(function () {
      state.codeRasterTimer = 0;
      try {
        window.localStorage.setItem(CODE_RASTERS_KEY, JSON.stringify({ shapes: state.codeRasters }));
      } catch (error) { /* full or private mode */ }
    }, 400);
  }

  function bufferToBase64(buffer) {
    var bytes = new Uint8Array(buffer);
    var text = "";
    for (var i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return window.btoa(text);
  }

  /* the bytes and type of a picture at a remote address, read through the local
     proxy with the login of the page; the Cookie the person pasted for the
     import goes along when there is one */
  function fetchCodePicture(src) {
    if (!window.YTCloud || !window.YTCloud.lanhuImage) return Promise.reject(new Error("图片代理不可用"));
    var request = window.YTCloud.lanhuImage(src, savedLanhuCookie() || "").then(function (blob) {
      return blob.arrayBuffer().then(function (buffer) {
        return { bytes: new Uint8Array(buffer), type: String(blob.type || "") };
      });
    });
    /* a slow CDN must not hold the code back for good */
    var timer = 0;
    var guard = new Promise(function (resolve, reject) {
      timer = window.setTimeout(function () { reject(new Error("读取图片超时")); }, 20000);
    });
    var release = function () { window.clearTimeout(timer); };
    return Promise.race([request, guard]).then(function (got) {
      release();
      return got;
    }, function (error) {
      release();
      throw error;
    });
  }

  /* runs the same job over a list, a few at a time; a job that fails is skipped */
  function runCodeJobs(list, job) {
    var next = 0;
    var run = function () {
      var item = list[next];
      next += 1;
      if (!item) return Promise.resolve();
      return job(item).catch(function () {}).then(run);
    };
    return Promise.all([run(), run(), run(), run(), run(), run()]);
  }

  /* the reading of the shape pictures is work the person waits for: the bar says how far it is */
  function codeRasterStatus() {
    var el = $("pjCodeStatus");
    if (el) el.textContent = state.codeRasterTotal ? "正在读取形状图片 " + state.codeRasterDone + " / " + state.codeRasterTotal : "";
  }

  function primeCodeRasters() {
    var ref = codeSpecRef();
    var api = window.DESIGN_CODE;
    if (!ref || !api || !api.remoteRasters) return Promise.resolve(0);
    loadCodeRasters();
    var wanted = api.remoteRasters((ref.design.artboards || [])[ref.boardIndex]).filter(function (item) {
      return !state.codeRasterTried[item.src];
    });
    if (!wanted.length) return Promise.resolve(0);
    /* an address is asked about once per visit, read or not */
    wanted.forEach(function (item) { state.codeRasterTried[item.src] = true; });
    var done = 0;
    var key = codeBoardKey(ref);
    state.codeRasterTotal = wanted.length;
    state.codeRasterDone = 0;
    codeRasterStatus();
    return runCodeJobs(wanted, function (item) {
      return fetchCodePicture(item.src).then(function (got) {
        var shape = api.rasterOf("data:image/png;base64," + bufferToBase64(got.bytes.buffer), item.layer);
        api.primeRaster(item.src, shape);
        state.codeRasters[item.src] = shape;
        if (shape.kind !== "unknown") done += 1;
      });
    }).then(function () {
      saveCodeRasters();
      state.codeRasterTotal = 0;
      codeRasterStatus();
      var now = codeSpecRef();
      if (done && now && codeBoardKey(now) === key) refreshCode();
      return done;
    });
  }

  /* A picture at a remote address is read through the local proxy and travels
     with the package under a path of its own; the texts then name that path.
     One that cannot be read keeps its address in the code. */
  function collectCodePictures(assets, texts) {
    var api = window.DESIGN_CODE;
    var remote = assets.filter(function (asset) {
      return !asset.name && /^https?:\/\//i.test(String(asset.src || ""));
    });
    if (!remote.length || !api || !api.assetPath) return Promise.resolve([]);
    var taken = assets.map(function (asset) { return asset.name; }).filter(Boolean);
    var files = [];
    return runCodeJobs(remote, function (asset) {
      return fetchCodePicture(asset.src).then(function (got) {
        var ext = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif)\b/i.exec(got.type);
        ext = ext ? ext[1].toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg") : "png";
        var file = api.assetPath(asset.layerName, ext, taken);
        taken.push(file);
        files.push({ name: file, bytes: got.bytes });
        var local = "./" + file;
        Object.keys(texts).forEach(function (name) {
          texts[name] = texts[name].split(asset.src).join(local).split(esc(asset.src)).join(esc(local));
        });
      });
    }).then(function () { return files; });
  }

  function dataUrlBytes(src) {
    var match = /^data:([^;,]+)?(;base64)?,(.*)$/i.exec(String(src || ""));
    if (!match) return null;
    if (match[2]) {
      var binary = window.atob(match[3]);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(match[3]));
  }

  /* where a platform keeps a picture, from the path the code names it by; false when the
     platform cannot read that picture as it is */
  function nativePicturePath(lang, name) {
    var file = name.replace(/^.*\//, "");
    if (lang === "android" || lang === "compose") {
      if (/\.svg$/i.test(file)) return false;
      return (lang === "compose" ? "app/src/main/" : "") + "res/drawable/" + file.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9_]/g, "_") + "." + file.replace(/^.*\./, "").toLowerCase();
    }
    return lang === "flutter" ? name : file;
  }

  /* what the package holds and what the project has to do by hand, in a readme of its own */
  function nativeReadme(draft, pictures, vectors) {
    var intro = {
      swift: "一个 UIView 子类，在 build() 里用 frame 按设计稿的坐标摆放每一个元素（1px = 1pt）。",
      objc: "一个 UIView 子类，在 build 里用 frame 按设计稿的坐标摆放每一个元素（1px = 1pt）。",
      android: "布局在 " + draft.fileName + "，圆角和描边是 res/drawable/ 里的 shape，行、列和网格用 LinearLayout（1px = 1dp）。",
      compose: "一个 @Composable 函数，行、列和网格用 Column / Row，其余按坐标摆放（1px = 1dp）。",
      flutter: "一个 StatelessWidget，行、列和网格用 Column / Row，其余按坐标摆放（1px = 1 逻辑像素）。"
    };
    var lines = [
      "# " + draft.board + " · " + codeTargetById(draft.lang).label, "",
      "由蓝兔按设计稿生成：" + draft.width + " × " + draft.height + "，" + (draft.layout === "absolute" ? "绝对定位" : "自动布局") + "。", "",
      intro[draft.lang] || "", "",
      "## 文件", "",
      "- " + draft.fileName
    ];
    (draft.files || []).forEach(function (file) { lines.push("- " + file.path); });
    pictures.forEach(function (picture) { lines.push("- " + picture); });
    if (vectors.length) lines.push("", "SVG 矢量图没有放进来，需要先转成平台格式（Android 是 VectorDrawable，iOS 是 PDF 或 PNG）：" + vectors.join("、"));
    if (draft.hints && draft.hints.length) lines.push("", "## 接入", "", draft.hints.map(function (hint) { return "- " + hint; }).join("\n"));
    if (draft.notes && draft.notes.length) lines.push("", "## 没有带过来的", "", draft.notes.map(function (note) { return "- " + note; }).join("\n"));
    lines.push("", "代码是静态结构：设计稿里的交互和动效需要自己接。", "");
    return lines.join("\n");
  }

  /* a package the way each platform keeps its files. A picture at a remote address stays an
     address in the code: these platforms read it with a library of their own */
  function downloadNativePackage() {
    var draft = state.codeNative;
    var encoder = new TextEncoder();
    var files = [{ name: draft.fileName, bytes: encoder.encode(draft.code) }];
    (draft.files || []).forEach(function (file) { files.push({ name: file.path, bytes: encoder.encode(file.text) }); });
    var pictures = [];
    var vectors = [];
    draft.assets.forEach(function (asset) {
      if (!asset.name) return;
      var bytes = dataUrlBytes(asset.src);
      var file = nativePicturePath(draft.lang, asset.name);
      if (!bytes) return;
      if (!file) { vectors.push(asset.name); return; }
      files.push({ name: file, bytes: bytes });
      pictures.push(file);
    });
    files.push({ name: "README.md", bytes: encoder.encode(nativeReadme(draft, pictures, vectors)) });
    specTriggerDownload(zipStore(files), (draft.component || "Board") + "-" + draft.lang + ".zip");
    toast("代码包已下载");
  }

  function downloadCodePackage() {
    var draft = state.codeDraft;
    if (!draft) return;
    if (codePageNative()) { downloadNativePackage(); return; }
    if (state.codeMode === "layer") {
      var snippet = state.codeSnippet;
      if (!snippet) {
        toast("先在左侧设计图点一个图层");
        return;
      }
      var blob = new Blob([layerSnippetText()], { type: "text/plain;charset=utf-8" });
      specTriggerDownload(blob, snippet.name.replace(/[\\/:*?"<>|\s]+/g, "-") + layerExt(state.codeLayerLang));
      toast("片段已下载");
      return;
    }
    var encoder = new TextEncoder();
    /* every text of the package; the stylesheet is written to more than one file */
    var texts = {
      page: draft.page, css: draft.css, vue: draft.vue, react: draft.react,
      tailwindPage: draft.tailwind.page, tailwindVue: draft.tailwind.vue, tailwindReact: draft.tailwind.react,
      tokens: draft.tokens.css, tailwindConfig: draft.tokens.tailwind, readme: draft.readme
    };
    var inline = draft.assets.filter(function (asset) { return Boolean(asset.name); });
    var waiting = draft.assets.length - inline.length;
    if (waiting) toast("正在读取 " + waiting + " 张远程图片…");
    collectCodePictures(draft.assets, texts).then(function (pictures) {
      var component = draft.component;
      var files = [
        { name: "index.html", bytes: encoder.encode(texts.page) },
        { name: "index.css", bytes: encoder.encode(texts.css) },
        { name: "styles.css", bytes: encoder.encode(texts.css) },
        { name: component + ".vue", bytes: encoder.encode(texts.vue) },
        { name: component + ".jsx", bytes: encoder.encode(texts.react) },
        { name: component + ".css", bytes: encoder.encode(texts.css) },
        { name: "index.tailwind.html", bytes: encoder.encode(texts.tailwindPage) },
        { name: component + ".tailwind.vue", bytes: encoder.encode(texts.tailwindVue) },
        { name: component + ".tailwind.jsx", bytes: encoder.encode(texts.tailwindReact) },
        { name: "tokens.css", bytes: encoder.encode(texts.tokens) },
        { name: "tailwind.config.js", bytes: encoder.encode(texts.tailwindConfig) },
        { name: "README.md", bytes: encoder.encode(texts.readme) }
      ];
      inline.forEach(function (asset) {
        var bytes = dataUrlBytes(asset.src);
        if (bytes) files.push({ name: asset.name, bytes: bytes });
      });
      var zip = zipStore(files.concat(pictures));
      specTriggerDownload(zip, (component || "Board") + "-code.zip");
      var missed = waiting - pictures.length;
      toast(missed > 0 ? "代码包已下载，" + missed + " 张远程图片未能读取，代码里保留原地址" : "代码包已下载");
    });
  }

  /* the file on show, for copying: the mapping tab hands over to the code itself */
  function codeCopyText() {
    var files = codeFiles();
    var file = files.filter(function (item) { return item.id === state.codeTab; })[0] || files[0];
    if (file && file.map) file = files[0];
    return file && !file.map ? file.text : "";
  }

  /* ------------------------- project design tokens ------------------------- */

  var resourceState = { tokens: null, query: "" };
  var tokenAliasState = { tokens: [], loading: false, saving: false, error: "" };
  var ALIAS_CATEGORY_LABELS = { color: "颜色", typography: "字体", radius: "圆角", shadow: "阴影" };

  function renderTokenAliases() {
    var body = $("pjAliasBody");
    if (!body) return;
    var save = $("pjAliasSave");
    var meta = $("pjAliasMeta");
    if (tokenAliasState.loading) {
      body.innerHTML = '<div class="pj-alias-empty">正在读取项目 Token…</div>';
      if (save) { save.disabled = true; save.textContent = "保存别名"; }
      if (meta) meta.textContent = "别名使用小写字母、数字和单个连字符，项目内唯一。";
      return;
    }
    var html = "";
    if (tokenAliasState.error) html += '<div class="pj-alias-error">' + esc(tokenAliasState.error) + "</div>";
    var tokens = tokenAliasState.tokens || [];
    if (!tokens.length) {
      html += '<div class="pj-alias-empty">当前项目还没有可设置别名的 Token。</div>';
    } else {
      html += tokens.map(function (token) {
        var category = String(token.category || "color");
        var label = ALIAS_CATEGORY_LABELS[category] || category;
        return '<div class="pj-alias-row">' +
          '<span class="pj-alias-cat is-' + esc(category) + '">' + esc(label) + "</span>" +
          '<code class="pj-alias-value" title="' + esc(token.key) + '">' + esc(token.value) + "</code>" +
          '<input type="text" maxlength="48" autocomplete="off" spellcheck="false" data-alias-key="' + esc(token.key) +
          '" value="' + esc(token.alias || "") + '" placeholder="留空使用默认名" aria-label="' + esc(label) + '别名">' +
          "</div>";
      }).join("");
    }
    body.innerHTML = html;
    var aliased = tokens.filter(function (token) { return Boolean(token.alias); }).length;
    if (meta) meta.textContent = tokens.length ? "共 " + tokens.length + " 个 Token，已设置 " + aliased + " 个别名；留空并保存可删除别名。" : "别名使用小写字母、数字和单个连字符，项目内唯一。";
    if (save) { save.disabled = tokenAliasState.saving || !tokens.length; save.textContent = tokenAliasState.saving ? "正在保存…" : "保存别名"; }
  }

  async function loadTokenAliases() {
    tokenAliasState.loading = true;
    tokenAliasState.error = "";
    renderTokenAliases();
    try {
      var payload = await window.YTCloud.listTokenAliases(state.pid);
      tokenAliasState.tokens = (payload && payload.tokens) || [];
    } catch (error) {
      tokenAliasState.tokens = [];
      tokenAliasState.error = "读取 Token 别名失败：" + ((error && error.message) || error);
    } finally {
      tokenAliasState.loading = false;
      renderTokenAliases();
    }
  }

  function openTokenAliasDialog() {
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      toast("连接服务端并登录后才能编辑 Token 别名");
      return;
    }
    tokenAliasState.tokens = [];
    tokenAliasState.saving = false;
    tokenAliasState.error = "";
    renderTokenAliases();
    $("pjTokenAliasDialog").hidden = false;
    loadTokenAliases();
  }

  function closeTokenAliasDialog() {
    if ($("pjTokenAliasDialog")) $("pjTokenAliasDialog").hidden = true;
    tokenAliasState.loading = false;
    tokenAliasState.saving = false;
  }

  async function saveTokenAliases() {
    if (tokenAliasState.saving) return;
    var aliases = {};
    Array.prototype.forEach.call(document.querySelectorAll("#pjAliasBody [data-alias-key]"), function (input) {
      var key = input.getAttribute("data-alias-key");
      if (!key) return;
      var value = String(input.value || "").trim().toLowerCase();
      aliases[key] = value || null;
    });
    tokenAliasState.saving = true;
    tokenAliasState.error = "";
    renderTokenAliases();
    try {
      await window.YTCloud.setTokenAliases(state.pid, aliases);
      tokenAliasState.saving = false;
      await loadTokenAliases();
      toast("Token 别名已保存");
    } catch (error) {
      tokenAliasState.saving = false;
      tokenAliasState.error = "保存失败：" + ((error && error.message) || error);
      renderTokenAliases();
    }
  }

  function resourceMatch(value) {
    var query = resourceState.query.trim().toLowerCase();
    return !query || String(value).toLowerCase().indexOf(query) > -1;
  }

  function renderResourceLibrary() {
    var tokens = resourceState.tokens;
    var body = $("pjResBody");
    if (!tokens || !body) return;
    $("pjResSub").textContent = tokens.totals.designs + " 份设计稿 · " + tokens.totals.boards +
      " 张画板 · 颜色 " + tokens.totals.colors + " · 字体 " + tokens.totals.fonts;
    $("pjResSummary").innerHTML =
      '<span class="pj-check-chip">颜色 <b>' + tokens.totals.colors + "</b></span>" +
      '<span class="pj-check-chip">字体样式 <b>' + tokens.totals.fonts + "</b></span>" +
      '<span class="pj-check-chip">圆角 <b>' + tokens.totals.radii + "</b></span>" +
      '<span class="pj-check-chip">阴影 <b>' + tokens.totals.shadows + "</b></span>";

    var colors = tokens.colors.filter(function (color) {
      return resourceMatch(color.hex) || resourceMatch(color.designs.join(" "));
    });
    var types = tokens.typography.filter(function (type) {
      return resourceMatch(type.family + " " + type.size + " " + type.weight + " " + type.sample) ||
        resourceMatch(type.designs.join(" "));
    });
    var radii = tokens.radii.filter(function (radius) { return resourceMatch(radius.value); });
    var shadows = tokens.shadows.filter(function (shadow) { return resourceMatch(shadow.value); });

    var html = "";
    html += '<section class="pj-res-sec"><h4>颜色 <span>' + colors.length + " 个</span></h4>" +
      (colors.length ? '<div class="pj-res-colors">' + colors.map(function (color) {
        var alpha = color.alpha < 1 ? " · " + Math.round(color.alpha * 100) + "%" : "";
        return '<button class="pj-res-color" type="button" data-copy="' + esc(color.hex) + '" title="复制 ' + esc(color.hex) + '">' +
          '<i style="background:' + esc(color.hex) + ';opacity:' + color.alpha + '"></i>' +
          "<b>" + esc(color.hex) + "</b><span>" + color.count + " 处" + alpha + "</span></button>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有匹配的颜色。</p>') + "</section>";

    html += '<section class="pj-res-sec"><h4>字体样式 <span>' + types.length + " 种</span></h4>" +
      (types.length ? '<div class="pj-res-types">' + types.map(function (type) {
        var css = "font: " + type.weight + " " + type.size + "px/" + (type.lineHeight || type.size) + 'px "' +
          type.family + '"; color: ' + (type.color || "#1F2126") + ";";
        return '<button class="pj-res-type" type="button" data-copy="' + esc(css) + '" title="复制文字样式">' +
          '<span class="aa">Aa</span><div><b>' + esc(type.sample || type.family) + "</b><span>" +
          esc(type.family) + " · " + type.size + "px / " + (type.lineHeight || "-") + "px · " + esc(type.weight) +
          (type.color ? " · " + esc(type.color) : "") + " · " + type.count + " 处</span></div></button>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有匹配的字体样式。</p>') + "</section>";

    html += '<section class="pj-res-sec"><h4>圆角 <span>' + radii.length + " 个</span></h4>" +
      (radii.length ? '<div class="pj-res-chips">' + radii.map(function (radius) {
        return '<button type="button" data-copy="border-radius: ' + esc(radius.value) + '">圆角 <b>' + esc(radius.value) + "</b><em>" + radius.count + " 处</em></button>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有圆角数据。</p>') + "</section>";

    html += '<section class="pj-res-sec"><h4>阴影 <span>' + shadows.length + " 个</span></h4>" +
      (shadows.length ? '<div class="pj-res-chips">' + shadows.map(function (shadow) {
        return '<button type="button" data-copy="box-shadow: ' + esc(shadow.value) + '">阴影 <b>' + esc(shadow.value) + "</b><em>" + shadow.count + " 处</em></button>";
      }).join("") + "</div>" : '<p class="pj-res-empty">没有阴影数据。</p>') + "</section>";

    body.innerHTML = html;
    $("pjResFoot").textContent = "颜色和字体来自真实图层，缺失值不会被补造；点击任意项复制，或复制整套 CSS 变量。";
  }

  function openResourceLibrary() {
    if (!window.DESIGN_TOKENS) {
      toast("资源库组件还没有准备好，请刷新页面");
      return;
    }
    closeMenus();
    resourceState.tokens = window.DESIGN_TOKENS.collectDesignTokens(Object.keys(state.designs || {}).map(function (id) { return state.designs[id]; }));
    resourceState.query = "";
    if ($("pjResSearch")) $("pjResSearch").value = "";
    renderResourceLibrary();
    $("pjResourceDialog").hidden = false;
  }

  var copyingProject = false;

  /* Content + original files only; comments/versions/shares/tokens/webhooks are
     deliberately left behind and can be added later as explicit options. */
  async function copyCurrentProject() {
    if (copyingProject) return;
    if (!window.YTCloud || !window.YTCloud.copyProject) {
      toast("连接服务端后才能复制项目");
      return;
    }
    copyingProject = true;
    var name = ((state.project && state.project.name) || "项目") + " 副本";
    toast("正在复制项目…");
    try {
      var result = await window.YTCloud.copyProject(state.pid, { name: name, includeFiles: true });
      if (!result || !result.project) throw new Error("服务端没有返回新项目");
      toast("已复制为「" + result.project.name + "」");
      window.location.hash = "/item/project/stage?tid=" + encodeURIComponent(result.project.teamId) +
        "&pid=" + encodeURIComponent(result.project.id);
    } catch (error) {
      toast("复制失败：" + ((error && error.message) || error));
    } finally {
      copyingProject = false;
    }
  }

  function closeResourceLibrary() {
    if ($("pjResourceDialog")) $("pjResourceDialog").hidden = true;
  }

  /* ------------------------- delivery dashboard ------------------------- */

  var deliveryBoardState = { filter: "all", query: "", rows: [] };

  function commentState(comment) {
    return comment.status || (comment.resolved || comment.resolvedAt ? "resolved" : "open");
  }

  function deliveryCommentsFor(designId) {
    var byBoard = (state.comments && state.comments[state.pid]) || {};
    var boardDesign = {};
    ((state.project && state.project.groups) || []).forEach(function (group, gi) {
      (group.boards || []).forEach(function (board, bi) {
        if (board && board.designId) boardDesign[boardId(gi, bi)] = board.designId;
      });
    });
    var list = [];
    Object.keys(byBoard).forEach(function (key) {
      (byBoard[key] || []).forEach(function (comment) {
        if (!comment) return;
        if (comment.designId === designId || (comment.boardKey && boardDesign[comment.boardKey] === designId)) {
          list.push(comment);
        }
      });
    });
    return list;
  }

  function deliveryBoardRows() {
    var designs = state.designs || {};
    var rows = Object.keys(designs).map(function (id) {
      var design = designs[id];
      if (!design || !Array.isArray(design.artboards) || !window.DELIVERY_CHECK) return null;
      var check = window.DELIVERY_CHECK.checkDelivery(design);
      var comments = { total: 0, open: 0, resolved: 0, approved: 0 };
      deliveryCommentsFor(id).forEach(function (comment) {
        comments.total += 1;
        var status = commentState(comment);
        if (status === "approved") comments.approved += 1;
        else if (status === "resolved") comments.resolved += 1;
        else comments.open += 1;
      });
      var layers = design.artboards.reduce(function (sum, board) {
        return sum + ((board && board.layers) ? board.layers.length : 0);
      }, 0);
      return {
        id: id,
        name: design.name || id,
        format: String(design.format || "").toUpperCase(),
        boards: design.artboards.length,
        layers: layers,
        check: check,
        comments: comments,
        updatedAt: design.updatedAt || design.savedAt || ""
      };
    }).filter(Boolean);
    rows.sort(function (a, b) {
      var aBlocked = a.check.ok ? 0 : 1;
      var bBlocked = b.check.ok ? 0 : 1;
      if (aBlocked !== bBlocked) return bBlocked - aBlocked;
      if (a.comments.open !== b.comments.open) return b.comments.open - a.comments.open;
      if (a.check.totals.warnings !== b.check.totals.warnings) return b.check.totals.warnings - a.check.totals.warnings;
      return String(a.name).localeCompare(String(b.name), "zh-CN");
    });
    return rows;
  }

  function visibleDeliveryRows() {
    var query = deliveryBoardState.query.trim().toLowerCase();
    return deliveryBoardState.rows.filter(function (row) {
      if (query && String(row.name).toLowerCase().indexOf(query) < 0 &&
        String(row.format).toLowerCase().indexOf(query) < 0) return false;
      if (deliveryBoardState.filter === "blocked") return !row.check.ok;
      if (deliveryBoardState.filter === "ready") return row.check.ok;
      if (deliveryBoardState.filter === "comments") return row.comments.open > 0;
      return true;
    });
  }

  function deliveryBoardStatus(row) {
    if (!row.check.ok) return '<span class="pj-board-status is-blocked">还有 ' + row.check.totals.errors + " 处必须处理</span>";
    if (row.check.totals.warnings) return '<span class="pj-board-status is-warn">可交付 · ' + row.check.totals.warnings + " 条提醒</span>";
    return '<span class="pj-board-status is-ready">可以交付</span>';
  }

  function renderDeliveryBoard() {
    var body = $("pjBoardBody");
    if (!body) return;
    var rows = deliveryBoardState.rows;
    var totals = rows.reduce(function (acc, row) {
      acc.designs += 1;
      if (row.check.ok) acc.ready += 1;
      else acc.blocked += 1;
      acc.errors += row.check.totals.errors;
      acc.warnings += row.check.totals.warnings;
      acc.open += row.comments.open;
      acc.approved += row.comments.approved;
      return acc;
    }, { designs: 0, ready: 0, blocked: 0, errors: 0, warnings: 0, open: 0, approved: 0 });
    $("pjBoardSub").textContent = (state.project && state.project.name ? state.project.name : "当前项目") +
      " · " + totals.designs + " 份设计稿 · " + rows.reduce(function (sum, row) { return sum + row.boards; }, 0) + " 张画板";
    $("pjBoardSummary").innerHTML =
      '<span class="pj-check-state ' + (totals.blocked ? "is-gap" : "is-ok") + '">' +
        (totals.blocked ? totals.blocked + " 份还不能交付" : "全部可以交付") + "</span>" +
      '<span class="pj-check-chip">可交付 <b>' + totals.ready + "</b></span>" +
      '<span class="pj-check-chip is-error">错误 <b>' + totals.errors + "</b></span>" +
      '<span class="pj-check-chip is-warning">提醒 <b>' + totals.warnings + "</b></span>" +
      '<span class="pj-check-chip">评论待处理 <b>' + totals.open + "</b></span>" +
      '<span class="pj-check-chip">评论已通过 <b>' + totals.approved + "</b></span>";

    var list = visibleDeliveryRows();
    if (!rows.length) {
      body.innerHTML = '<p class="pj-check-empty">这个项目还没有设计稿。</p>';
    } else if (!list.length) {
      body.innerHTML = '<p class="pj-check-empty">没有符合当前筛选的设计稿。</p>';
    } else {
      body.innerHTML = list.map(function (row) {
        var check = row.check;
        var commentChip = row.comments.open
          ? '<span class="pj-board-comment is-open">待处理评论 ' + row.comments.open + "</span>"
          : (row.comments.total ? '<span class="pj-board-comment">评论已清 ' + row.comments.total + "</span>" : '<span class="pj-board-comment is-none">还没有评论</span>');
        return '<article class="pj-board-card" data-board-row="' + esc(row.id) + '">' +
          '<div class="pj-board-card-head"><b>' + esc(row.name) + "</b>" + deliveryBoardStatus(row) + "</div>" +
          '<p class="pj-board-card-meta">' + esc(row.format || "设计稿") + " · " + row.boards + " 张画板 · " +
            row.layers + " 个图层" + (row.updatedAt ? " · 更新于 " + esc(String(row.updatedAt).slice(0, 10)) : "") + "</p>" +
          '<div class="pj-board-card-cats">' +
            "<span>颜色缺口 <b>" + check.totals.color + "</b></span>" +
            "<span>字体缺口 <b>" + check.totals.font + "</b></span>" +
            "<span>切图缺口 <b>" + check.totals.slice + "</b></span>" +
            "<span>标注缺口 <b>" + check.totals.spec + "</b></span>" +
            commentChip +
          "</div>" +
          '<div class="pj-board-card-actions">' +
            '<button type="button" data-board-open="' + esc(row.id) + '">打开设计</button>' +
            '<button type="button" data-board-check="' + esc(row.id) + '">交付检查</button>' +
            '<button type="button" data-board-qa="' + esc(row.id) + '">设计 QA</button>' +
            '<button type="button" data-board-copy="' + esc(row.id) + '">复制清单</button>' +
          "</div></article>";
      }).join("");
    }
  }

  function openDeliveryBoard() {
    if (!window.DELIVERY_CHECK) {
      toast("交付看板组件还没有准备好，请刷新页面");
      return;
    }
    closeMenus();
    deliveryBoardState.filter = "all";
    deliveryBoardState.query = "";
    deliveryBoardState.rows = deliveryBoardRows();
    if ($("pjBoardSearch")) $("pjBoardSearch").value = "";
    Array.prototype.forEach.call(document.querySelectorAll("[data-board-filter]"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-board-filter") === "all");
    });
    renderDeliveryBoard();
    $("pjDeliveryBoard").hidden = false;
    /* Delivery counts must be current even if the project page loaded its
       comments earlier; force one fresh read for this open. */
    state.commentsLoadedPid = "";
    loadServerComments(state.pid).then(function () {
      if (!$("pjDeliveryBoard") || $("pjDeliveryBoard").hidden) return;
      deliveryBoardState.rows = deliveryBoardRows();
      renderDeliveryBoard();
    }).catch(function () { /* keep what we have */ });
  }

  function closeDeliveryBoard() {
    if ($("pjDeliveryBoard")) $("pjDeliveryBoard").hidden = true;
  }

  /* ------------------------- implementation verification ------------------------- */

  function verifyOptions() {
    var options = [];
    var designs = state.designs || {};
    Object.keys(designs).forEach(function (designId) {
      var design = designs[designId];
      if (!design || !Array.isArray(design.artboards)) return;
      design.artboards.forEach(function (board, index) {
        options.push({
          designId: designId,
          designName: design.name || designId,
          boardIndex: index,
          boardName: (board && board.name) || ("画板 " + (index + 1))
        });
      });
    });
    return options;
  }

  function verifyDefaultSelection() {
    if (state.specMode) {
      var designId = specDesignId();
      var screen = specScreen();
      if (designId) return { designId: designId, boardIndex: Number(screen && screen.getAttribute("data-artboard")) || 0 };
    }
    var board = activeBoard();
    if (board && board.designId) return { designId: board.designId, boardIndex: Number(board.artIndex) || 0 };
    var options = verifyOptions();
    return options.length ? { designId: options[0].designId, boardIndex: options[0].boardIndex } : { designId: "", boardIndex: 0 };
  }

  function verifyPercent(value) {
    var number = Number(value);
    if (!isFinite(number)) return "—";
    return (number * 100).toFixed(number && number < 0.0001 ? 4 : 2).replace(/0+$/, "").replace(/\.$/, "") + "%";
  }

  function verifyTime(value) {
    if (!value) return "";
    var date = new Date(value);
    return isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function setVerifyError(message) {
    var box = $("pjVerifyError");
    if (!box) return;
    box.textContent = message || "";
    box.hidden = !message;
  }

  function verifySetHint(message) {
    if ($("pjVerifyHint")) $("pjVerifyHint").textContent = message || "对比后会生成差异高亮图并保存历史。";
  }

  function revokeVerifyImages() {
    (state.verify.objectUrls || []).forEach(function (url) {
      try { URL.revokeObjectURL(url); } catch (error) { /* ignore */ }
    });
    state.verify.objectUrls = [];
  }

  function renderVerifyPicker() {
    var select = $("pjVerifyBoard");
    if (!select) return;
    var options = verifyOptions();
    if (!options.length) {
      select.innerHTML = '<option value="">当前项目还没有设计稿</option>';
      select.disabled = true;
      if ($("pjVerifyRun")) $("pjVerifyRun").disabled = true;
      return;
    }
    select.disabled = false;
    if ($("pjVerifyRun")) $("pjVerifyRun").disabled = false;
    var found = options.some(function (option) {
      return option.designId === state.verify.designId && option.boardIndex === state.verify.boardIndex;
    });
    if (!found) {
      state.verify.designId = options[0].designId;
      state.verify.boardIndex = options[0].boardIndex;
    }
    select.innerHTML = options.map(function (option) {
      var value = option.designId + "::" + option.boardIndex;
      var selected = option.designId === state.verify.designId && option.boardIndex === state.verify.boardIndex ? " selected" : "";
      return '<option value="' + esc(value) + '"' + selected + ">" + esc(option.designName) + " / " + esc(option.boardName) + "</option>";
    }).join("");
  }

  function renderVerifySummary(result) {
    var summary = $("pjVerifySummary");
    if (!summary) return;
    var chips = [];
    chips.push('<span class="pj-verify-chip ' + (result.ok ? "is-ok" : "is-bad") + '">' + (result.ok ? "通过" : "未通过") + "</span>");
    chips.push('<span class="pj-verify-chip">差异 ' + verifyPercent(result.diffRatio) + "</span>");
    chips.push('<span class="pj-verify-chip">匹配 ' + verifyPercent(result.matchRatio) + "</span>");
    if (result.dimensions) {
      chips.push('<span class="pj-verify-chip">' + Number(result.dimensions.width || 0) + " × " + Number(result.dimensions.height || 0) + "</span>");
      chips.push('<span class="pj-verify-chip">' + (result.dimensions.aspectMatched ? "宽高比一致" : "宽高比不一致") + "</span>");
    }
    chips.push('<span class="pj-verify-chip">阈值 ' + verifyPercent(result.threshold) + " · 容差 " + Number(result.tolerance || 0) + "</span>");
    if (result.createdAt) chips.push('<span class="pj-verify-chip">' + esc(verifyTime(result.createdAt)) + "</span>");
    if (result.commit) chips.push('<span class="pj-verify-chip">提交 ' + esc(String(result.commit).slice(0, 10)) + "</span>");
    if (result.label) chips.push('<span class="pj-verify-chip">' + esc(result.label) + "</span>");
    summary.innerHTML = chips.join("");
  }

  function renderVerifyDiffLayers(result) {
    var box = $("pjVerifyLayers");
    if (!box) return;
    var layers = result && Array.isArray(result.diffLayers) ? result.diffLayers : [];
    if (!layers.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    var kindLabels = { text: "文本", shape: "形状", image: "图片", vector: "矢量", group: "分组" };
    var rows = layers.slice(0, 8).map(function (layer) {
      var path = Array.isArray(layer.path) && layer.path.length ? layer.path.join(" / ") : (layer.name || "");
      var meta = [];
      if (layer.box) meta.push("区域 " + layer.box.x + "," + layer.box.y + " · " + layer.box.w + "×" + layer.box.h);
      meta.push("差异 " + verifyPercent(layer.diffRatio));
      if (layer.share !== undefined) meta.push("归因 " + verifyPercent(layer.share));
      if (Array.isArray(layer.tokens)) {
        var aliases = layer.tokens.filter(function (item) { return item && item.alias; }).map(function (item) { return item.alias; });
        if (aliases.length) meta.push("Token " + aliases.slice(0, 3).join("、"));
      }
      var expected = "";
      var style = layer.expected || {};
      if (style.text) expected = "「" + style.text + "」";
      if (style.color && style.color.hex) expected = (expected ? expected + " · " : "") + "文字 " + style.color.hex + (style.fontSize ? " · " + style.fontSize + "px" : "");
      else if (style.fill && style.fill.hex) expected = (expected ? expected + " · " : "") + "填充 " + style.fill.hex;
      return '<div class="pj-verify-layer-row" data-verify-layer="' + esc(String(layer.layerIndex)) + '">' +
        '<div class="pj-verify-layer-main"><b>' + esc(layer.name || ("图层 " + ((Number(layer.layerIndex) || 0) + 1))) + "</b>" +
        "<span>" + esc((kindLabels[layer.kind] || layer.kind || "图层") + " · " + path) + "</span>" +
        (expected ? "<em>" + esc(expected) + "</em>" : "") + "</div>" +
        '<div class="pj-verify-layer-meta">' + meta.map(function (item) { return "<span>" + esc(item) + "</span>"; }).join("") + "</div>" +
        "</div>";
    }).join("");
    box.hidden = false;
    box.innerHTML = '<div class="pj-verify-layers-head"><b>差异定位</b><span>按差异像素归因到最具体的图层，区域可用于 render_region 或裁剪查看</span></div>' +
      '<div class="pj-verify-layer-list">' + rows + "</div>";
  }

  async function loadVerifyImage(imageId, verificationId, kind, expectedId) {
    var image = $(imageId);
    if (!image) return;
    image.removeAttribute("src");
    try {
      var blob = await window.YTCloud.verificationImage(state.pid, verificationId, kind);
      if (!state.verify.result || state.verify.result.id !== expectedId) return;
      if (!blob.type || blob.type.indexOf("image/") !== 0) blob = new Blob([blob], { type: "image/png" });
      var url = URL.createObjectURL(blob);
      state.verify.objectUrls.push(url);
      image.src = url;
    } catch (error) {
      /* keep an empty frame when the image cannot be loaded */
    }
  }

  function showVerifyResult(result) {
    state.verify.result = result || null;
    var box = $("pjVerifyResult");
    if (!box) return;
    revokeVerifyImages();
    if (!result) {
      box.hidden = true;
      renderVerifyDiffLayers(null);
      return;
    }
    box.hidden = false;
    renderVerifySummary(result);
    renderVerifyDiffLayers(result);
    if (result.id) {
      loadVerifyImage("pjVerifyBaseline", result.id, "baseline", result.id);
      loadVerifyImage("pjVerifyShot", result.id, "screenshot", result.id);
      loadVerifyImage("pjVerifyDiff", result.id, "diff", result.id);
    }
  }

  function renderVerifyHistory() {
    var body = $("pjVerifyHistory");
    if (!body) return;
    var meta = $("pjVerifyHistoryMeta");
    if (state.verify.historyLoading) {
      if (meta) meta.textContent = "";
      body.innerHTML = '<div class="pj-verify-empty">正在读取验证历史…</div>';
      return;
    }
    if (state.verify.historyError) {
      if (meta) meta.textContent = "";
      body.innerHTML = '<div class="pj-verify-empty">' + esc(state.verify.historyError) + "</div>";
      return;
    }
    var rows = state.verify.history || [];
    if (meta) meta.textContent = rows.length ? "共 " + state.verify.historyTotal + " 条" : "";
    if (!rows.length) {
      body.innerHTML = '<div class="pj-verify-empty">还没有验证记录。上传截图并开始验证后，结果会保存在这里。</div>';
      return;
    }
    body.innerHTML = rows.map(function (row) {
      var active = state.verify.result && state.verify.result.id === row.id ? " is-active" : "";
      var boardLabel = row.boardName || ("画板 " + (Number(row.boardIndex) + 1));
      var details = [verifyTime(row.createdAt), "差异 " + verifyPercent(row.diffRatio), "阈值 " + verifyPercent(row.threshold)];
      if (row.dimensions) details.push(Number(row.dimensions.width || 0) + "×" + Number(row.dimensions.height || 0));
      if (row.commit) details.push("提交 " + String(row.commit).slice(0, 10));
      if (row.label) details.push(row.label);
      return '<div class="pj-verify-row' + active + '" data-verify-id="' + esc(row.id) + '">' +
        '<div class="pj-verify-row-main">' +
        '<div class="pj-verify-row-title"><span class="pj-verify-badge ' + (row.ok ? "is-ok" : "is-bad") + '">' + (row.ok ? "通过" : "未通过") + "</span>" +
        "<span>" + esc(row.designName || "") + " / " + esc(boardLabel) + "</span></div>" +
        '<div class="pj-verify-row-meta">' + esc(details.filter(Boolean).join(" · ")) + "</div>" +
        "</div>" +
        '<div class="pj-verify-row-side"><span>查看</span></div>' +
        "</div>";
    }).join("");
  }

  async function loadVerifyHistory() {
    var designId = state.verify.designId;
    if (!designId) {
      state.verify.history = [];
      state.verify.historyTotal = 0;
      state.verify.historyLoading = false;
      state.verify.historyError = "";
      renderVerifyHistory();
      return;
    }
    state.verify.historyLoading = true;
    state.verify.historyError = "";
    renderVerifyHistory();
    try {
      var payload = await window.YTCloud.listVerifications(state.pid, designId, { limit: 50 });
      if (state.verify.designId !== designId) return;
      state.verify.history = (payload && payload.verifications) || [];
      state.verify.historyTotal = Number(payload && payload.total) || state.verify.history.length;
      state.verify.historyLoading = false;
      renderVerifyHistory();
    } catch (error) {
      if (state.verify.designId !== designId) return;
      state.verify.historyLoading = false;
      state.verify.historyError = "读取验证历史失败：" + ((error && error.message) || error);
      renderVerifyHistory();
    }
  }

  function openVerifyDialog() {
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      toast("连接服务端并登录后才能实现验证");
      return;
    }
    closeMenus();
    revokeVerifyImages();
    var wanted = verifyDefaultSelection();
    state.verify.designId = wanted.designId;
    state.verify.boardIndex = wanted.boardIndex;
    state.verify.fileData = "";
    state.verify.fileName = "";
    state.verify.busy = false;
    state.verify.result = null;
    state.verify.history = [];
    state.verify.historyTotal = 0;
    state.verify.historyLoading = false;
    state.verify.historyError = "";
    setVerifyError("");
    verifySetHint("");
    if ($("pjVerifyFile")) $("pjVerifyFile").value = "";
    if ($("pjVerifyUrl")) $("pjVerifyUrl").value = "";
    if ($("pjVerifyFileName")) $("pjVerifyFileName").textContent = "PNG / JPG / WebP，最大 8 MB；也可以填写截图地址";
    if ($("pjVerifyThreshold")) $("pjVerifyThreshold").value = "0.02";
    if ($("pjVerifyTolerance")) $("pjVerifyTolerance").value = "24";
    if ($("pjVerifyRun")) {
      $("pjVerifyRun").disabled = false;
      $("pjVerifyRun").textContent = "开始验证";
    }
    showVerifyResult(null);
    renderVerifyPicker();
    renderVerifyHistory();
    $("pjVerifyDialog").hidden = false;
    loadVerifyHistory();
  }

  function closeVerifyDialog() {
    if ($("pjVerifyDialog")) $("pjVerifyDialog").hidden = true;
    showVerifyResult(null);
  }

  function readVerifyFile(file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      state.verify.fileData = "";
      state.verify.fileName = "";
      setVerifyError("截图超过 8 MB，请压缩后再试");
      if ($("pjVerifyFileName")) $("pjVerifyFileName").textContent = "PNG / JPG / WebP，最大 8 MB；也可以填写截图地址";
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      state.verify.fileData = String(reader.result || "");
      state.verify.fileName = file.name || "screenshot.png";
      if ($("pjVerifyUrl")) $("pjVerifyUrl").value = "";
      if ($("pjVerifyFileName")) $("pjVerifyFileName").textContent = state.verify.fileName + " · " + Math.max(1, Math.round(file.size / 1024)) + " KB";
      setVerifyError("");
    };
    reader.onerror = function () {
      setVerifyError("读取截图文件失败");
    };
    reader.readAsDataURL(file);
  }

  async function runVerify() {
    if (state.verify.busy) return;
    var designId = state.verify.designId;
    if (!designId) {
      setVerifyError("请选择设计稿和画板");
      return;
    }
    var url = (($("pjVerifyUrl") && $("pjVerifyUrl").value) || "").trim();
    if (!state.verify.fileData && !url) {
      setVerifyError("请选择截图文件或填写截图 URL");
      return;
    }
    var threshold = Number(($("pjVerifyThreshold") && $("pjVerifyThreshold").value) || "0.02");
    if (!isFinite(threshold) || threshold < 0 || threshold > 1) {
      setVerifyError("阈值必须在 0 到 1 之间");
      return;
    }
    var tolerance = Number(($("pjVerifyTolerance") && $("pjVerifyTolerance").value) || "24");
    if (!isFinite(tolerance) || tolerance < 0 || tolerance > 255) {
      setVerifyError("色差容差必须在 0 到 255 之间");
      return;
    }
    var body = {
      boardIndex: state.verify.boardIndex,
      threshold: threshold,
      tolerance: tolerance
    };
    if (state.verify.fileData) body.screenshotBase64 = state.verify.fileData;
    else body.screenshotUrl = url;
    state.verify.busy = true;
    setVerifyError("");
    if ($("pjVerifyRun")) {
      $("pjVerifyRun").disabled = true;
      $("pjVerifyRun").textContent = "正在对比…";
    }
    verifySetHint("正在渲染设计基线并对比截图…");
    try {
      var payload = await window.YTCloud.verifyDesign(state.pid, designId, body);
      var check = payload && payload.check;
      if (!check) throw new Error("服务端没有返回验证结果");
      showVerifyResult(check);
      await loadVerifyHistory();
      toast(check.ok ? "实现验证通过" : "实现验证未通过");
    } catch (error) {
      setVerifyError("验证失败：" + ((error && error.message) || error));
    } finally {
      state.verify.busy = false;
      if ($("pjVerifyRun")) {
        $("pjVerifyRun").disabled = false;
        $("pjVerifyRun").textContent = "开始验证";
      }
      verifySetHint("");
    }
  }

  /* ------------------------- design QA ------------------------- */

  var QA_CATEGORY_LABEL = { contrast: "对比度", touch: "触控尺寸", overflow: "文字溢出", consistency: "样式一致性" };
  var qaState = {
    designId: "",
    boardIndex: null,
    category: "",
    severity: "",
    result: null,
    loading: false,
    error: "",
    requestSeq: 0
  };

  function qaOptions() {
    var list = [];
    var designs = state.designs || {};
    Object.keys(designs).forEach(function (designId) {
      var design = designs[designId];
      if (!design || !Array.isArray(design.artboards)) return;
      var designName = design.name || designId;
      list.push({ designId: designId, designName: designName, boardIndex: null, boardName: "整份设计稿" });
      design.artboards.forEach(function (board, index) {
        list.push({
          designId: designId,
          designName: designName,
          boardIndex: index,
          boardName: (board && board.name) || ("画板 " + (index + 1))
        });
      });
    });
    return list;
  }

  function qaSelectionValue(designId, boardIndex) {
    return designId + "::" + (boardIndex === null || boardIndex === undefined ? "all" : String(boardIndex));
  }

  function qaDefaultSelection(designId) {
    if (designId) return { designId: designId, boardIndex: null };
    if (state.specMode) {
      var specId = specDesignId();
      if (specId) return { designId: specId, boardIndex: null };
    }
    var board = activeBoard();
    if (board && board.designId) return { designId: board.designId, boardIndex: null };
    var options = qaOptions();
    return options.length ? { designId: options[0].designId, boardIndex: null } : { designId: "", boardIndex: null };
  }

  function qaQueryOptions() {
    return {
      boardIndex: qaState.boardIndex === null ? "" : String(qaState.boardIndex),
      category: qaState.category || "",
      severity: qaState.severity || ""
    };
  }

  function renderQaPicker() {
    var select = $("pjQaBoard");
    if (!select) return;
    var options = qaOptions();
    if (!options.length) {
      select.innerHTML = '<option value="">当前项目还没有设计稿</option>';
      select.disabled = true;
      return;
    }
    select.disabled = false;
    var found = options.some(function (option) {
      return option.designId === qaState.designId && option.boardIndex === qaState.boardIndex;
    });
    if (!found) {
      var wanted = qaDefaultSelection(qaState.designId);
      qaState.designId = wanted.designId;
      qaState.boardIndex = wanted.boardIndex;
    }
    var groups = [];
    var order = [];
    options.forEach(function (option) {
      if (order.indexOf(option.designId) < 0) order.push(option.designId);
    });
    order.forEach(function (designId) {
      var items = options.filter(function (option) { return option.designId === designId; });
      var designName = items[0].designName;
      groups.push('<optgroup label="' + esc(designName) + '">' + items.map(function (option) {
        var value = qaSelectionValue(option.designId, option.boardIndex);
        var selected = option.designId === qaState.designId && option.boardIndex === qaState.boardIndex ? " selected" : "";
        return '<option value="' + esc(value) + '"' + selected + ">" + esc(option.boardName) + "</option>";
      }).join("") + "</optgroup>");
    });
    select.innerHTML = groups.join("");
  }

  function renderQaSummary(result) {
    var summary = $("pjQaSummary");
    if (!summary) return;
    var totals = result.totals || {};
    var categories = result.categories || {};
    summary.innerHTML =
      '<span class="pj-check-state ' + (result.ok ? "is-ok" : "is-gap") + '">' +
        (result.ok ? "通过" : "发现 " + (totals.errors || 0) + " 处错误") + "</span>" +
      '<span class="pj-check-chip is-error">错误 <b>' + (totals.errors || 0) + "</b></span>" +
      '<span class="pj-check-chip is-warning">提醒 <b>' + (totals.warnings || 0) + "</b></span>" +
      Object.keys(QA_CATEGORY_LABEL).map(function (key) {
        var row = categories[key] || {};
        return '<span class="pj-qa-chip">' + QA_CATEGORY_LABEL[key] + " <b>" + (row.total || 0) + "</b></span>";
      }).join("");
  }

  function renderQa() {
    var summary = $("pjQaSummary");
    var body = $("pjQaBody");
    if (!summary || !body) return;
    if (qaState.loading) {
      summary.innerHTML = '<span class="pj-qa-state">正在检查…</span>';
      body.innerHTML = '<div class="pj-qa-empty">正在按规则检查设计稿…</div>';
      return;
    }
    if (qaState.error) {
      summary.innerHTML = '<span class="pj-check-state is-gap">检查失败</span>';
      body.innerHTML = '<div class="pj-qa-empty is-error">' + esc(qaState.error) + "</div>";
      return;
    }
    var result = qaState.result;
    if (!result) {
      summary.innerHTML = "";
      body.innerHTML = '<div class="pj-qa-empty">选择设计稿或画板后开始检查。</div>';
      return;
    }
    renderQaSummary(result);
    if ($("pjQaFoot")) {
      $("pjQaFoot").textContent = "对比度按 WCAG " + ((result.standard && result.standard.wcag) || "AA") + "；触控目标建议 ≥" +
        ((result.standard && result.standard.minTouchSize) || 44) + "px（低于 24px 记为错误）；文字溢出为估算提醒。";
    }
    var boards = Array.isArray(result.boards) ? result.boards : [];
    var withIssues = boards.filter(function (board) { return board.issues && board.issues.length; });
    var html = withIssues.map(function (board) {
      return '<section class="pj-qa-board"><button type="button" class="pj-qa-board-head" data-qa-board="' + board.index + '">' +
        "<b>" + esc(board.name) + "</b><span>错误 " + board.errors + " · 提醒 " + board.warnings + "</span><em>定位画板</em></button>" +
        board.issues.map(function (issue) {
          var boxText = issue.box ? "x=" + issue.box.x + ", y=" + issue.box.y + ", " + issue.box.w + "×" + issue.box.h : "";
          var meta = issue.severity === "error" ? "错误" : "提醒";
          if (boxText) meta += " · " + boxText;
          return '<div class="pj-qa-line is-' + issue.severity + '" data-qa-issue="' + esc(issue.id) + '">' +
            "<i>" + esc(QA_CATEGORY_LABEL[issue.category] || issue.category) + "</i>" +
            '<div class="pj-qa-line-main"><div class="pj-qa-line-title"><b>' + esc(issue.layerName || "整体") + "</b><span>" + esc(meta) + "</span></div>" +
            "<p>" + esc(issue.message) + "</p>" +
            (issue.suggestion ? "<small>" + esc(issue.suggestion) + "</small>" : "") +
            "</div></div>";
        }).join("") + "</section>";
    }).join("");
    if (!html) {
      html = '<div class="pj-qa-empty">没有发现当前筛选范围内的对比度、触控尺寸、文字溢出或样式一致性问题。</div>';
    } else if (withIssues.length < boards.length) {
      html += '<p class="pj-qa-rest">其余 ' + (boards.length - withIssues.length) + " 张画板没有问题。</p>";
    }
    body.innerHTML = html;
  }

  async function loadQa() {
    qaState.requestSeq += 1;
    var seq = qaState.requestSeq;
    if (!qaState.designId) {
      qaState.result = null;
      qaState.loading = false;
      qaState.error = "";
      renderQa();
      return;
    }
    qaState.loading = true;
    qaState.error = "";
    renderQa();
    try {
      var payload = await window.YTCloud.designQa(state.pid, qaState.designId, qaQueryOptions());
      if (seq !== qaState.requestSeq) return;
      qaState.result = payload || null;
      qaState.loading = false;
      renderQa();
    } catch (error) {
      if (seq !== qaState.requestSeq) return;
      qaState.loading = false;
      qaState.result = null;
      qaState.error = "读取设计 QA 失败：" + ((error && error.message) || error);
      renderQa();
    }
  }

  function openQaDialog(designId) {
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      toast("连接服务端并登录后才能运行设计 QA");
      return;
    }
    closeMenus();
    var wanted = qaDefaultSelection(designId);
    qaState.designId = wanted.designId;
    qaState.boardIndex = wanted.boardIndex;
    qaState.category = "";
    qaState.severity = "";
    qaState.result = null;
    qaState.error = "";
    qaState.loading = false;
    if ($("pjQaCategory")) $("pjQaCategory").value = "";
    if ($("pjQaSeverity")) $("pjQaSeverity").value = "";
    if ($("pjQaFormat")) $("pjQaFormat").value = "markdown";
    renderQaPicker();
    renderQa();
    $("pjQaDialog").hidden = false;
    loadQa();
  }

  function closeQaDialog() {
    if ($("pjQaDialog")) $("pjQaDialog").hidden = true;
    qaState.requestSeq += 1;
  }

  async function runQaExport() {
    if (!qaState.designId || !qaState.result) {
      toast("还没有可导出的 QA 报告");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      toast("连接服务端并登录后才能导出 QA 报告");
      return;
    }
    var format = ($("pjQaFormat") && $("pjQaFormat").value) || "markdown";
    var names = { markdown: "lantu-design-qa.md", csv: "lantu-design-qa.csv", json: "lantu-design-qa.json" };
    var button = $("pjQaExport");
    if (button) button.disabled = true;
    try {
      var blob = await window.YTCloud.exportDesignQa(state.pid, qaState.designId, format, qaQueryOptions());
      specTriggerDownload(blob, names[format] || "lantu-design-qa.txt");
      toast("QA 报告已导出");
    } catch (error) {
      toast("导出 QA 报告失败：" + ((error && error.message) || error));
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function copyQaMarkdown() {
    if (!qaState.designId || !qaState.result) {
      toast("还没有可复制的 QA 报告");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
      toast("连接服务端并登录后才能复制 QA 报告");
      return;
    }
    try {
      var options = qaQueryOptions();
      options.format = "markdown";
      var payload = await window.YTCloud.designQa(state.pid, qaState.designId, options);
      copyText(String((payload && payload.content) || ""), "QA 报告已复制");
    } catch (error) {
      toast("复制 QA 报告失败：" + ((error && error.message) || error));
    }
  }

  function deliveryBoardMarkdown(rows) {
    var lines = ["# 交付看板 · " + ((state.project && state.project.name) || "当前项目"), ""];
    rows.forEach(function (row) {
      var status = !row.check.ok ? "必须处理 " + row.check.totals.errors + " 处" :
        row.check.totals.warnings ? "可交付 · " + row.check.totals.warnings + " 条提醒" : "可以交付";
      lines.push("## " + row.name);
      lines.push("- 状态：" + status);
      lines.push("- 画板 " + row.boards + " · 图层 " + row.layers + " · 评论待处理 " +
        row.comments.open + " · 已通过 " + row.comments.approved);
      row.check.global.concat(row.check.boards.reduce(function (all, board) { return all.concat(board.issues); }, []))
        .filter(function (issue) { return issue.severity === "error"; })
        .forEach(function (issue) {
          lines.push("- [错误][" + (CHECK_CATEGORY_LABEL[issue.category] || issue.category) + "] " +
            checkIssueLabel(issue));
        });
      lines.push("");
    });
    return lines.join("\n");
  }

  function renderSpecPanel() {
    var screen = specScreen();
    var boardName = screen ? screen.getAttribute("data-spec-name") : (activeBoard() ? activeBoard().name : "设计图");
    if ($("pjSpecBoard")) $("pjSpecBoard").textContent = boardName || "设计图";
    if ($("pjSpTitle")) $("pjSpTitle").textContent = boardName || "设计图标注";
    var hasSel = Boolean(state.specSel && state.specSel.isConnected);
    if ($("projectPage")) $("projectPage").classList.toggle("pj-spec-has-sel", hasSel);
    if (state.specView === "code") {
      renderCodePanel();
      return;
    }

    /* A raster upload has no layer tree, so the original shows its "no
       annotations" state instead of the platform and value rows. */
    var specDesign = screen && screen.getAttribute("data-design") ? state.designs[screen.getAttribute("data-design")] : null;
    var rasterOnly = Boolean(specDesign && specDesign.format === "image");
    if ($("pjSpec")) $("pjSpec").classList.toggle("pj-spec-raster", rasterOnly);
    if (rasterOnly) {
      if ($("pjSpecLayerCount")) $("pjSpecLayerCount").textContent = "0";
      if ($("pjSpecBody")) $("pjSpecBody").innerHTML = specRasterEmptyHtml();
      return;
    }

    if (screen) {
      var sw = Math.round(screen.offsetWidth);
      var sh = Math.round(screen.offsetHeight);
      var kind = state.project ? state.project.kind : "mobile";
      var design = screen.getAttribute("data-design") ? state.designs[screen.getAttribute("data-design")] : null;
      var platform = kind === "desktop" ? "Web" : "iOS";
      var unit = "pt";
      if (design) {
        platform = design.format === "sketch" || design.format === "fig" || design.format === "figma" || design.format === "psd" ? platform : "Web";
        var artboard = design.artboards[Number(screen.getAttribute("data-artboard") || 0)];
        if (artboard) {
          sw = artboard.width;
          sh = artboard.height;
        }
      } else if (kind === "desktop") {
        unit = "px";
      }
      $("pjSpecDevice").textContent = platform;
      $("pjSpecDeviceSize").textContent = sw + " × " + sh + " " + unit;
    }

    Array.prototype.forEach.call(document.querySelectorAll(".pj-spec-tab"), function (button) {
      var active = button.getAttribute("data-spec-tab") === state.specTab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-spec-tab-switch]"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-spec-tab-switch") === state.specTab);
    });

    var layerCount = screen ? screen.querySelectorAll("[data-spec-name]").length + 1 : 0;
    $("pjSpecLayerCount").textContent = layerCount;
    var info = state.specSel && state.specSel.isConnected ? specInfo(state.specSel) : null;
    if (state.specTab === "layers") {
      $("pjSpecBody").innerHTML = specLayersHtml(screen);
    } else if (state.specTab === "code") {
      $("pjSpecBody").innerHTML = specPanelBackHtml("标注") + specCodeHtml(info);
    } else if (state.specTab === "handoff") {
      $("pjSpecBody").innerHTML = specPanelBackHtml("标注") + specHandoffHtml(screen);
    } else if (state.specTab === "slices") {
      $("pjSpecBody").innerHTML = specSlicesHtml(screen);
    } else {
      $("pjSpecBody").innerHTML = specPropsHtml(info);
    }
    $("pjSpecCopyAll").hidden = !info || state.specTab === "layers" || state.specTab === "handoff" || state.specTab === "slices";
    $("pjSpecUnit").textContent = state.specSel ? "已选中 · 单击数值即可复制" : "单击数值即可复制 · 单位 1x";
    if ($("pjSpCrumbText")) {
      $("pjSpCrumbText").textContent = (boardName || "设计图") + " · 版本1";
    }
    /* the language menu is drawn again with the panel, under the chip of its new markup */
    setSpecLangMenu(state.specLangOpen && state.specTab === "code");
  }

  /* ------------------------- version history ------------------------- */

  function historyEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function historyDate(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    function two(n) { return n < 10 ? "0" + n : String(n); }
    return date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
      " " + two(date.getHours()) + ":" + two(date.getMinutes());
  }

  function historyBytes(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + " B";
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KB";
    return (value / 1024 / 1024).toFixed(1) + " MB";
  }

  function specDesignId() {
    var screen = specScreen();
    return screen ? screen.getAttribute("data-design") || "" : "";
  }

  function renderHistory(designId, versions) {
    var body = $("pjHistoryBody");
    if (!body) return;
    var design = state.designs && state.designs[designId];
    var boards = design && design.artboards ? design.artboards.length : 0;
    var html = '<div class="pj-history-row is-current"><div>' +
      '<div class="pj-history-title">当前版本<em>正在使用</em></div>' +
      '<div class="pj-history-meta">' + historyEsc((design && design.name) || "设计稿") +
      " · " + boards + " 张画板</div></div></div>";
    if (!versions || !versions.length) {
      html += '<div class="pj-history-empty">还没有历史版本。<br>重新上传同一份设计稿后，上一版会留在这里。</div>';
    } else {
      versions.forEach(function (version) {
        html += '<div class="pj-history-row">' +
          '<div><div class="pj-history-title">版本 ' + version.versionNo + "</div>" +
          '<div class="pj-history-meta">' + historyDate(version.createdAt) + " · " + version.artboards +
          " 张画板 · " + version.layers + " 个图层 · " + historyBytes(version.bytes) + "</div></div>" +
          '<div class="pj-history-actions">' +
          '<button class="pj-history-compare-btn" type="button" data-compare-version="' + version.versionNo + '">对比</button>' +
          '<button class="pj-history-restore" type="button" data-restore-version="' + version.versionNo + '">恢复</button>' +
          "</div></div>";
      });
    }
    body.innerHTML = html;
    var foot = $("pjHistoryFoot");
    if (foot) foot.textContent = versions && versions.length
      ? "恢复会把当前内容先归档，再换成选中的版本"
      : "重新上传同一份设计稿时，上一版会留在这里";
  }

  var activeHistoryCompare = null;

  function boardLayerStats(board) {
    var layers = (board && board.layers) || [];
    var stats = { layers: layers.length, text: 0, image: 0 };
    layers.forEach(function (layer) {
      if (layer.kind === "text") stats.text += 1;
      else if (layer.kind === "image") stats.image += 1;
    });
    return stats;
  }

  function renderHistoryCompare(version, versionNo, designId) {
    var box = $("pjHistoryCompare");
    var current = state.designs && state.designs[designId];
    if (!box) return;
    if (!current || !version || !Array.isArray(version.artboards)) {
      box.hidden = false;
      box.innerHTML = '<div class="pj-history-compare-head"><b>版本 ' + versionNo + " 对比</b>" +
        '<button type="button" data-compare-close="1">关闭</button></div>' +
        '<p class="pj-history-empty">这个版本没有可读取的画板数据。</p>';
      return;
    }
    var oldBoards = version.artboards || [];
    var newBoards = current.artboards || [];
    var diff = window.DESIGN_DIFF ? window.DESIGN_DIFF.compareDesigns(version, current) : null;
    var oldLayers = oldBoards.reduce(function (sum, board) { return sum + ((board && board.layers) ? board.layers.length : 0); }, 0);
    var newLayers = newBoards.reduce(function (sum, board) { return sum + ((board && board.layers) ? board.layers.length : 0); }, 0);
    var oldText = oldBoards.reduce(function (sum, board) {
      return sum + (board && board.layers ? board.layers.filter(function (layer) { return layer.kind === "text"; }).length : 0);
    }, 0);
    var newText = newBoards.reduce(function (sum, board) {
      return sum + (board && board.layers ? board.layers.filter(function (layer) { return layer.kind === "text"; }).length : 0);
    }, 0);
    var rows = [];
    var details = [];
    var changedLayers = 0;
    if (diff) {
      diff.boards.forEach(function (board) {
        if (board.status === "same") return;
        var before = board.oldIndex >= 0 ? oldBoards[board.oldIndex] : null;
        var after = board.newIndex >= 0 ? newBoards[board.newIndex] : null;
        var beforeCount = before && before.layers ? before.layers.length : 0;
        var afterCount = after && after.layers ? after.layers.length : 0;
        var delta = afterCount - beforeCount;
        var status = board.status === "added" ? "新增" : board.status === "removed" ? "已移除"
          : (delta > 0 ? "+" + delta : delta < 0 ? String(delta) : "内容变化");
        var note = beforeCount + " → " + afterCount + " 图层";
        var textChanges = (board.textChanges || []).length;
        var fieldChanges = ((board.layers && board.layers.changes) || []).filter(function (change) {
          return change.status === "changed" && change.fields && change.fields.length;
        }).length;
        if (textChanges) note += " · 文字 " + textChanges + " 处";
        if (fieldChanges > textChanges) note += " · 图层 " + (fieldChanges - textChanges) + " 处";
        rows.push('<div class="pj-history-compare-row' + (before && after ? "" : " is-same") + '">' +
          "<span>" + historyEsc(board.name) + "</span>" +
          "<em>" + note + "</em>" +
          "<b>" + status + "</b></div>");
      });
      diff.boards.forEach(function (board) {
        (board.textChanges || []).forEach(function (change) {
          details.push('<div class="pj-history-compare-row is-same"><span>' + historyEsc(board.name) + " · " + historyEsc(change.name) +
            "</span><em><s>" + historyEsc(String(change.oldText || "").slice(0, 60)) + "</s> → " +
            historyEsc(String(change.newText || "").slice(0, 60)) + "</em><b>文字</b></div>");
        });
        ((board.layers && board.layers.changes) || []).forEach(function (change) {
          if (change.status !== "changed" || !change.fields || !change.fields.length) return;
          if (change.fields.indexOf("文字") > -1 || change.fields.indexOf("图片") > -1) return;
          details.push('<div class="pj-history-compare-row is-same"><span>' + historyEsc(board.name) + " · " + historyEsc(change.name) +
            "</span><em>" + historyEsc(change.fields.join(" / ")) + "</em><b>图层</b></div>");
        });
        (board.imageChanges || []).forEach(function (change) {
          details.push('<div class="pj-history-compare-row is-same"><span>' + historyEsc(board.name) + " · " + historyEsc(change.name) +
            "</span><em>" + (change.status === "added" ? "新增图片" : change.status === "removed" ? "移除图片" : "图片内容变化") +
            "</em><b>切图</b></div>");
        });
      });
      changedLayers = diff.totals.layersChanged;
    } else {
      var count = Math.max(oldBoards.length, newBoards.length);
      for (var i = 0; i < count; i += 1) {
        var beforeBoard = oldBoards[i];
        var afterBoard = newBoards[i];
        var beforeStats = boardLayerStats(beforeBoard);
        var afterStats = boardLayerStats(afterBoard);
        var boardChanged = !beforeBoard || !afterBoard || beforeStats.layers !== afterStats.layers ||
          beforeStats.text !== afterStats.text || beforeStats.image !== afterStats.image;
        if (!boardChanged) continue;
        var boardName = (afterBoard && afterBoard.name) || (beforeBoard && beforeBoard.name) || ("画板 " + (i + 1));
        var statusText = !beforeBoard ? "新增" : !afterBoard ? "已移除" :
          (afterStats.layers > beforeStats.layers ? "+" + (afterStats.layers - beforeStats.layers) : String(afterStats.layers - beforeStats.layers));
        rows.push('<div class="pj-history-compare-row' + (beforeBoard && afterBoard ? "" : " is-same") + '">' +
          "<span>" + historyEsc(boardName) + "</span>" +
          "<em>" + (beforeBoard ? beforeStats.layers : 0) + " → " + (afterBoard ? afterStats.layers : 0) + " 图层</em>" +
          "<b>" + statusText + "</b></div>");
      }
    }
    box.hidden = false;
    box.innerHTML = '<div class="pj-history-compare-head"><b>版本 ' + versionNo + " 对比当前</b>" +
      '<button type="button" data-compare-close="1">关闭</button></div>' +
      '<div class="pj-history-compare-stats">' +
      "<div><span>画板</span><b>" + oldBoards.length + " → " + newBoards.length + "</b></div>" +
      "<div><span>图层</span><b>" + oldLayers + " → " + newLayers + "</b></div>" +
      "<div><span>文字</span><b>" + oldText + " → " + newText + "</b></div>" +
      "<div><span>变化图层</span><b>" + changedLayers + "</b></div></div>" +
      '<div class="pj-history-compare-actions"><button class="pj-history-compare-btn" type="button" data-compare-visual="' +
      versionNo + '">可视化对比</button></div>' +
      (rows.length ? '<div class="pj-history-compare-list">' + rows.join("") + "</div>" : "") +
      (details.length ? '<div class="pj-history-compare-list">' + details.slice(0, 12).join("") + "</div>" : "") +
      (!rows.length && !details.length
        ? '<p class="pj-history-empty">' + (diff && diff.same ? "两个版本没有可见差异。" : "画板尺寸有变化，打开可视化对比查看。") + "</p>"
        : "") +
      '<button class="pj-history-restore" type="button" style="margin-top:10px" data-restore-version="' + versionNo + '">恢复到这个版本</button>';
  }

  var compareState = null;
  var compareClones = [];

  function clearCompareClones() {
    if (!compareState) return;
    (compareState.clones || []).forEach(function (id) {
      try { delete window.__DI_DESIGNS[id]; } catch (error) { /* ignore */ }
    });
    compareState.clones = [];
  }

  function compareClone(design, side) {
    var id = String(design.id || "design") + "-compare-" + side + "-" + Date.now();
    var clone = Object.assign({}, design, { id: id });
    window.__DI_DESIGNS[id] = clone;
    if (compareState) compareState.clones.push(id);
    return clone;
  }

  function compareBoardHolder(design, index, side) {
    if (!window.DI || !window.DI.boardHtml) return document.createElement("div");
    var clone = compareClone(design, side);
    var holder = document.createElement("div");
    holder.className = "pj-compare-board";
    holder.innerHTML = window.DI.boardHtml(clone, index);
    var screen = holder.firstElementChild;
    if (screen) window.DI.attachBoard(screen);
    return holder;
  }

  function fitCompareBoard(screen, board, maxWidth, maxHeight) {
    if (!screen || !board) return 1;
    var width = Math.max(1, Number(board.width) || screen.offsetWidth || 1);
    var height = Math.max(1, Number(board.height) || screen.offsetHeight || 1);
    var scale = Math.min(maxWidth / width, maxHeight / height, 1);
    scale = Math.max(0.05, scale);
    screen.style.zoom = scale;
    return scale;
  }

  function comparePair() {
    var s = compareState;
    if (!s || !s.diff || !s.diff.boards.length) return null;
    var entry = s.diff.boards[s.index] || s.diff.boards[0];
    return {
      entry: entry,
      oldBoard: entry.oldIndex >= 0 ? (s.version.artboards || [])[entry.oldIndex] : null,
      newBoard: entry.newIndex >= 0 ? (s.current.artboards || [])[entry.newIndex] : null,
      oldIndex: entry.oldIndex,
      newIndex: entry.newIndex
    };
  }

  function comparePane(design, board, boardIndex, label, side, maxWidth, maxHeight) {
    var pane = document.createElement("div");
    pane.className = "pj-compare-pane";
    var tag = document.createElement("span");
    tag.className = "pj-compare-pane-label";
    tag.textContent = label;
    pane.appendChild(tag);
    if (board) {
      var holder = compareBoardHolder(design, boardIndex, side);
      fitCompareBoard(holder.firstElementChild, board, maxWidth, maxHeight);
      pane.appendChild(holder);
    } else {
      pane.classList.add("is-empty");
      var empty = document.createElement("div");
      empty.className = "pj-compare-pane-label";
      empty.textContent = "（这个版本没有这张画板）";
      pane.appendChild(empty);
    }
    return pane;
  }

  function renderCompareSide() {
    var s = compareState;
    var side = $("pjCompareSide");
    if (!s || !side) return;
    clearCompareClones();
    side.innerHTML = "";
    var stage = $("pjCompareStage");
    var pair = comparePair() || { oldBoard: null, newBoard: null, oldIndex: 0, newIndex: 0 };
    var both = pair.oldBoard && pair.newBoard;
    var maxWidth = Math.max(120, both ? (stage.clientWidth - 80) / 2 : stage.clientWidth - 90);
    var maxHeight = Math.max(120, stage.clientHeight - 90);
    side.appendChild(comparePane(s.version, pair.oldBoard, pair.oldIndex, "版本 " + s.versionNo, "old", maxWidth, maxHeight));
    side.appendChild(comparePane(s.current, pair.newBoard, pair.newIndex, "当前", "new", maxWidth, maxHeight));
    if ($("pjCompareHint")) $("pjCompareHint").textContent = "左：版本 " + s.versionNo + " · 右：当前";
  }

  function applyCompareSlider(value) {
    var old = document.querySelector(".pj-compare-overlay-old");
    if (old) old.style.clipPath = "inset(0 " + (100 - value) + "% 0 0)";
    var divider = $("pjCompareDivider");
    if (divider) divider.style.left = value + "%";
  }

  function renderCompareOverlay() {
    var s = compareState;
    var stage = $("pjCompareOverlayStage");
    if (!s || !stage) return;
    clearCompareClones();
    stage.innerHTML = "";
    var pair = comparePair();
    var oldBoard = pair && pair.oldBoard;
    var newBoard = pair && pair.newBoard;
    var board = newBoard || oldBoard;
    if (!board) return;
    var host = $("pjCompareStage");
    var maxWidth = Math.max(120, host.clientWidth - 80);
    var maxHeight = Math.max(120, host.clientHeight - 140);
    var scale = Math.min(maxWidth / Math.max(1, Number(board.width) || 1), maxHeight / Math.max(1, Number(board.height) || 1), 1);
    scale = Math.max(0.05, scale);
    var newHolder = newBoard ? compareBoardHolder(s.current, pair.newIndex, "new") : null;
    var oldHolder = oldBoard ? compareBoardHolder(s.version, pair.oldIndex, "old") : null;
    [newHolder, oldHolder].forEach(function (holder) {
      if (holder && holder.firstElementChild) holder.firstElementChild.style.zoom = scale;
    });
    if (newHolder) stage.appendChild(newHolder);
    if (oldHolder) {
      oldHolder.classList.add("pj-compare-overlay-old");
      stage.appendChild(oldHolder);
    }
    if (newHolder) newHolder.classList.add("pj-compare-overlay-new");
    stage.style.width = Math.round((Number(board.width) || 1) * scale) + "px";
    stage.style.height = Math.round((Number(board.height) || 1) * scale) + "px";
    var slider = $("pjCompareSlider");
    if (slider) slider.hidden = !(oldBoard && newBoard);
    if (!(oldBoard && newBoard)) return;
    var divider = document.createElement("div");
    divider.className = "pj-compare-divider";
    divider.id = "pjCompareDivider";
    stage.appendChild(divider);
    var value = Number(($("pjCompareSlider") || {}).value) || 50;
    applyCompareSlider(value);
    if ($("pjCompareHint")) $("pjCompareHint").textContent = "拖动滑块：左侧版本 " + s.versionNo + "，右侧当前";
  }

  function compareBoardLayersHtml(board) {
    if (!board || !board.layers) return "0";
    return String(board.layers.length);
  }

  function renderCompareDiff() {
    var s = compareState;
    var box = $("pjCompareDiff");
    if (!s || !box) return;
    var diff = s.diff;
    var totals = diff.totals;
    var rows = diff.boards.map(function (board) {
      var before = board.oldIndex >= 0 ? (s.version.artboards || [])[board.oldIndex] : null;
      var after = board.newIndex >= 0 ? (s.current.artboards || [])[board.newIndex] : null;
      var status = board.status === "added" ? "新增" : board.status === "removed" ? "移除" : board.status === "changed" ? "变化" : "未变";
      return '<button type="button" class="pj-compare-diff-board is-' + board.status + '" data-compare-board-index="' + board.index + '">' +
        '<span class="pj-compare-diff-status">' + status + "</span>" +
        '<span class="pj-compare-diff-name">' + historyEsc(board.name) + "</span>" +
        '<span class="pj-compare-diff-meta">' + compareBoardLayersHtml(before) + " → " + compareBoardLayersHtml(after) + " 图层</span></button>";
    }).join("");
    var detailRows = [];
    diff.boards.forEach(function (board) {
      (board.textChanges || []).forEach(function (change) {
        detailRows.push('<div class="pj-compare-diff-row"><b>' + historyEsc(board.name) + " · " + historyEsc(change.name) + "</b><br>" +
          (change.oldText ? "<s>" + historyEsc(change.oldText.slice(0, 90)) + "</s> " : "") +
          (change.newText ? "<em>" + historyEsc(change.newText.slice(0, 90)) + "</em>" : "（空）") + "</div>");
      });
      (board.layers && board.layers.changes || []).slice(0, 40).forEach(function (change) {
        if (change.status !== "changed" || !change.fields || !change.fields.length) return;
        if (change.fields.indexOf("文字") > -1 || change.fields.indexOf("图片") > -1) return;
        detailRows.push('<div class="pj-compare-diff-row"><b>' + historyEsc(board.name) + " · " + historyEsc(change.name) + "</b> · " +
          historyEsc(change.fields.join(" / ")) + "</div>");
      });
    });
    var imageRows = [];
    diff.boards.forEach(function (board) {
      (board.imageChanges || []).forEach(function (change) {
        imageRows.push('<div class="pj-compare-diff-row"><b>' + historyEsc(board.name) + " · " + historyEsc(change.name) + "</b> · " +
          (change.status === "added" ? "新增图片" : change.status === "removed" ? "移除图片" : "图片内容变化") + "</div>");
      });
    });
    box.innerHTML = '<div class="pj-compare-diff-summary">' +
      "<span>画板 <b>" + (s.version.artboards || []).length + " → " + (s.current.artboards || []).length + "</b></span>" +
      "<span>图层 <b>+" + totals.layersAdded + " / -" + totals.layersRemoved + " / ~" + totals.layersChanged + "</b></span>" +
      "<span>文字变化 <b>" + totals.textChanges + "</b></span>" +
      "<span>图片变化 <b>" + totals.imageChanges + "</b></span>" +
      (diff.same ? "<span>结构一致</span>" : "") + "</div>" +
      '<div class="pj-compare-diff-list">' + rows + "</div>" +
      (detailRows.length ? '<div class="pj-compare-diff-section">文字 / 图层变化</div>' + detailRows.join("") : "") +
      (imageRows.length ? '<div class="pj-compare-diff-section">切图差异</div>' + imageRows.join("") : "") +
      (!rows.length && !detailRows.length && !imageRows.length ? '<p class="pj-history-empty">两个版本没有可见差异。</p>' : "");
  }

  function renderCompareDialog() {
    var s = compareState;
    if (!s) return;
    var boards = s.diff.boards.length;
    if (s.index >= boards) s.index = Math.max(0, boards - 1);
    if (s.index < 0) s.index = 0;
    var pair = comparePair();
    var board = pair ? (pair.newBoard || pair.oldBoard) : null;
    if ($("pjCompareTitle")) $("pjCompareTitle").textContent = "版本 " + s.versionNo + " 对比当前";
    if ($("pjCompareSub")) {
      $("pjCompareSub").textContent = (s.current.name || "") + " · " + boards + " 张画板 · " +
        (s.diff.same ? "没有结构差异" : ("图层 +" + s.diff.totals.layersAdded + " / -" + s.diff.totals.layersRemoved + " / ~" + s.diff.totals.layersChanged));
    }
    if ($("pjCompareBoardName")) {
      $("pjCompareBoardName").textContent = board ? ((s.index + 1) + " / " + boards + " · " + (board.name || "")) : "";
    }
    if ($("pjComparePrev")) $("pjComparePrev").disabled = s.index <= 0;
    if ($("pjCompareNext")) $("pjCompareNext").disabled = s.index >= boards - 1;
    Array.prototype.forEach.call(document.querySelectorAll("[data-compare-mode]"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-compare-mode") === s.mode);
    });
    var side = $("pjCompareSide");
    var overlay = $("pjCompareOverlay");
    var diffBox = $("pjCompareDiff");
    if (side) side.hidden = s.mode !== "side";
    if (overlay) overlay.hidden = s.mode !== "overlay";
    if (diffBox) diffBox.hidden = s.mode !== "diff";
    if (s.mode === "overlay") renderCompareOverlay();
    else if (s.mode === "diff") renderCompareDiff();
    else renderCompareSide();
    if ($("pjCompareHint")) {
      var both = pair && pair.oldBoard && pair.newBoard;
      $("pjCompareHint").textContent = s.mode === "diff"
        ? "点击画板跳到并排视图，文字和切图变化列在下面"
        : s.mode === "overlay"
          ? (both ? "拖动滑块：左侧版本 " + s.versionNo + "，右侧当前" : "这个版本没有这张画板，只显示有内容的一侧")
          : "左：版本 " + s.versionNo + " · 右：当前";
    }
  }

  function setCompareMode(mode) {
    if (!compareState) return;
    compareState.mode = mode === "overlay" || mode === "diff" ? mode : "side";
    renderCompareDialog();
  }

  function closeCompareDialog() {
    var dialog = $("pjCompareDialog");
    if (dialog) dialog.hidden = true;
    clearCompareClones();
    compareState = null;
    compareClones = [];
    if ($("pjCompareSide")) $("pjCompareSide").innerHTML = "";
    if ($("pjCompareOverlayStage")) $("pjCompareOverlayStage").innerHTML = "";
    if ($("pjCompareDiff")) $("pjCompareDiff").innerHTML = "";
  }

  async function openCompareDialog(designId, versionNo, version) {
    if (!window.DESIGN_DIFF) {
      toast("版本对比组件还没有准备好，请刷新页面");
      return;
    }
    var current = state.designs && state.designs[designId];
    if (!current) {
      toast("当前设计稿还没有加载");
      return;
    }
    if (!version) {
      if (!window.YTCloud || !window.YTCloud.getVersion) {
        toast("读取历史版本需要连接服务端");
        return;
      }
      try {
        version = await window.YTCloud.getVersion(state.pid, designId, versionNo);
      } catch (error) {
        toast("读取版本失败：" + ((error && error.message) || error));
        return;
      }
    }
    if (!version || !Array.isArray(version.artboards)) {
      toast("这个版本没有可对比的画板数据");
      return;
    }
    closeCompareDialog();
    compareState = {
      designId: designId,
      versionNo: versionNo,
      version: version,
      current: current,
      mode: "side",
      index: 0,
      diff: window.DESIGN_DIFF.compareDesigns(version, current),
      clones: []
    };
    if ($("pjCompareDialog")) $("pjCompareDialog").hidden = false;
    renderCompareDialog();
  }

  function restoreCompareVersion() {
    if (!compareState) return;
    var button = $("pjCompareRestore");
    var designId = compareState.designId;
    var versionNo = compareState.versionNo;
    restoreHistory(designId, versionNo, button).then(function () {
      closeCompareDialog();
    });
  }

  async function compareHistory(designId, versionNo) {
    if (!window.YTCloud || !window.YTCloud.getVersion) return;
    activeHistoryCompare = { designId: designId, versionNo: versionNo };
    var box = $("pjHistoryCompare");
    if (box) {
      box.hidden = false;
      box.innerHTML = '<div class="pj-history-compare-head"><b>版本 ' + versionNo + " 对比当前</b>" +
        '<button type="button" data-compare-close="1">关闭</button></div><p class="pj-history-empty">正在读取版本…</p>';
    }
    try {
      var version = await window.YTCloud.getVersion(state.pid, designId, versionNo);
      activeHistoryCompare = { designId: designId, versionNo: versionNo, version: version };
      renderHistoryCompare(version, versionNo, designId);
    } catch (error) {
      if (box) {
        box.innerHTML = '<div class="pj-history-compare-head"><b>版本 ' + versionNo + " 对比当前</b>" +
          '<button type="button" data-compare-close="1">关闭</button></div><p class="pj-history-empty">读取失败：' +
          historyEsc(error && error.message || error) + "</p>";
      }
    }
  }

  async function openHistory() {
    var panel = $("pjHistory");
    if (!panel) return;
    var designId = specDesignId();
    if (!designId) {
      toast("这个画板没有关联的设计稿");
      return;
    }
    panel.hidden = false;
    activeHistoryCompare = null;
    if ($("pjHistoryCompare")) {
      $("pjHistoryCompare").hidden = true;
      $("pjHistoryCompare").innerHTML = "";
    }
    var body = $("pjHistoryBody");
    if (body) body.innerHTML = '<div class="pj-history-empty">正在读取版本…</div>';
    var cloud = window.YTCloud && window.YTCloud.status ? window.YTCloud.status() : null;
    if (!cloud || cloud.online === false) {
      if (body) body.innerHTML = '<div class="pj-history-empty">历史版本存在服务端，连接服务端后才能查看。</div>';
      return;
    }
    try {
      var versions = await window.YTCloud.listVersions(state.pid, designId);
      renderHistory(designId, versions);
    } catch (error) {
      if (body) body.innerHTML = '<div class="pj-history-empty">读取失败：' + historyEsc(error && error.message || error) + "</div>";
    }
  }

  async function reloadDesignFromCloud(designId, options) {
    options = options || {};
    if (!window.YTCloud || !window.YTCloud.getDesign) return false;
    var previous = null;
    if (options.keepBoard) {
      var current = activeBoard();
      if (current && current.designId) {
        previous = { designId: current.designId, artIndex: Number(current.artIndex) || 0 };
      }
    }
    var fresh = await window.YTCloud.getDesign(state.pid, designId);
    if (!fresh || !fresh.id) return false;
    /* The design body has no server timestamp; read it from the metadata list
       so the restored copy is cached as synced. */
    try {
      var metaList = await window.YTCloud.listDesigns(state.pid);
      var meta = (metaList || []).find(function (item) { return item && item.id === designId; });
      if (meta && meta.updatedAt) fresh.updatedAt = meta.updatedAt;
    } catch (error) { /* metadata is only an optimisation */ }
    var list = Object.keys(state.designs).map(function (key) { return state.designs[key]; });
    var replaced = false;
    list = list.map(function (design) {
      if (design.id === designId) {
        replaced = true;
        return fresh;
      }
      return design;
    });
    if (!replaced) list.push(fresh);
    try {
      await window.DI.save(state.pid, list);
    } catch (error) {
      /* the server copy is still the truth */
    }
    mergeDesigns(list, previous ? null : { selectId: designId });
    if (previous) {
      /* A live refresh should not jump the viewer to another board. */
      var keep = null;
      var fallback = null;
      state.project.groups.forEach(function (group, gi) {
        group.boards.forEach(function (board, bi) {
          if (board.designId === designId && !fallback) fallback = { gi: gi, bi: bi };
          if (board.designId === previous.designId && Number(board.artIndex || 0) === previous.artIndex) {
            keep = { gi: gi, bi: bi };
          }
        });
      });
      var target = keep || fallback;
      if (target) {
        state.gi = target.gi;
        state.bi = target.bi;
        state.openGroups[target.gi] = true;
        renderTree();
        renderCanvas();
        fit();
      }
    }
    return true;
  }

  async function restoreHistory(designId, versionNo, button) {
    if (!window.YTCloud || !window.YTCloud.restoreVersion) return;
    if (button) {
      button.disabled = true;
      button.textContent = "恢复中…";
    }
    try {
      await window.YTCloud.restoreVersion(state.pid, designId, versionNo);
      await reloadDesignFromCloud(designId, { keepBoard: true });
      toast("已恢复到版本 " + versionNo);
      await openHistory();
    } catch (error) {
      toast("恢复失败：" + (error && error.message ? error.message : error));
      if (button) {
        button.disabled = false;
        button.textContent = "恢复";
      }
    }
  }

  function specOverlayFor(el) {
    var wrap = el.closest ? el.closest(".pj-screen-wrap") : null;
    return wrap ? wrap.querySelector(".pj-spec-overlay") : null;
  }

  function placeSpecBox(boxEl, info) {
    boxEl.hidden = false;
    boxEl.style.left = fmt(info.x) + "px";
    boxEl.style.top = fmt(info.y) + "px";
    boxEl.style.width = fmt(info.w) + "px";
    boxEl.style.height = fmt(info.h) + "px";
    boxEl.classList.toggle("is-below", info.y < 24);
    var tag = boxEl.querySelector(".pj-spec-tag");
    if (tag) tag.innerHTML = "";
  }

  function specLine(overlay, x, y, w, h) {
    var line = document.createElement("i");
    line.className = w > h ? "is-h" : "is-v";
    line.style.left = fmt(x) + "px";
    line.style.top = fmt(y) + "px";
    line.style.width = fmt(Math.max(0, w)) + "px";
    line.style.height = fmt(Math.max(0, h)) + "px";
    overlay.querySelector(".pj-spec-measure").appendChild(line);
  }

  function copyNumber(text) {
    return String(text).replace(/[^\d.\-]/g, "");
  }

  function specLabel(overlay, x, y, text) {
    var label = document.createElement("span");
    label.className = "pj-spec-mlabel";
    label.style.left = fmt(x) + "px";
    label.style.top = fmt(y) + "px";
    label.textContent = text;
    label.setAttribute("data-copy", copyNumber(text));
    label.setAttribute("title", "单击复制 " + text);
    label.style.transform = "translate(-50%, -50%)";
    overlay.querySelector(".pj-spec-measure").appendChild(label);
  }

  function drawSizePills(overlay, info) {
    var measure = overlay.querySelector(".pj-spec-measure");
    Array.prototype.forEach.call(overlay.querySelectorAll(".pj-sp-size"), function (el) {
      el.parentElement.removeChild(el);
    });
    var unit = specUnit(info);
    var width = document.createElement("span");
    width.className = "pj-sp-size";
    width.style.left = fmt(info.x + info.w / 2) + "px";
    width.style.top = fmt(info.y + info.h + 13) + "px";
    width.textContent = fmt(info.w) + unit;
    width.setAttribute("data-copy", fmt(info.w));
    width.setAttribute("title", "单击复制 " + fmt(info.w));
    width.style.transform = "translate(-50%, -50%)";
    overlay.appendChild(width);
    if (info.h >= 28 && info.w >= 28) {
      var height = document.createElement("span");
      height.className = "pj-sp-size";
      height.style.left = fmt(info.x + info.w + Math.max(20, String(fmt(info.h)).length * 6)) + "px";
      height.style.top = fmt(info.y + info.h / 2) + "px";
      height.textContent = fmt(info.h) + unit;
      height.setAttribute("data-copy", fmt(info.h));
      height.setAttribute("title", "单击复制 " + fmt(info.h));
      height.style.transform = "translate(-50%, -50%)";
      overlay.appendChild(height);
    }
  }

  function drawRelatedBox(overlay, el, info) {
    if (!el || !el.isConnected) return;
    var screen = info.screen;
    var wrap = screen ? screen.parentElement : null;
    if (!wrap) return;
    var wr = visualRect(wrap);
    var r = visualRect(el);
    var z = state.zoom || 1;
    var box = document.createElement("div");
    box.className = "pj-spec-box pj-spec-related";
    box.style.left = fmt((r.left - wr.left) / z) + "px";
    box.style.top = fmt((r.top - wr.top) / z) + "px";
    box.style.width = fmt(r.width / z) + "px";
    box.style.height = fmt(r.height / z) + "px";
    overlay.appendChild(box);
  }

  function drawSiblingSpacing(overlay, info) {
    if (!info.gaps) return;
    var unit = specUnit(info);
    var related = [];
    ["left", "right", "top", "bottom"].forEach(function (side) {
      var sib = info.nearest && info.nearest[side];
      if (sib && related.indexOf(sib) === -1) related.push(sib);
    });
    if (info.gaps.left != null) {
      specLine(overlay, info.x - info.gaps.left, info.y + info.h / 2, info.gaps.left, 1);
      specLabel(overlay, info.x - info.gaps.left / 2, info.y + info.h / 2, fmt(info.gaps.left) + unit);
    }
    if (info.gaps.right != null) {
      specLine(overlay, info.x + info.w, info.y + info.h / 2, info.gaps.right, 1);
      specLabel(overlay, info.x + info.w + info.gaps.right / 2, info.y + info.h / 2, fmt(info.gaps.right) + unit);
    }
    if (info.gaps.top != null) {
      specLine(overlay, info.x + info.w / 2, info.y - info.gaps.top, 1, info.gaps.top);
      specLabel(overlay, info.x + info.w / 2, info.y - info.gaps.top / 2, fmt(info.gaps.top) + unit);
    }
    if (info.gaps.bottom != null) {
      specLine(overlay, info.x + info.w / 2, info.y + info.h, 1, info.gaps.bottom);
      specLabel(overlay, info.x + info.w / 2, info.y + info.h + info.gaps.bottom / 2, fmt(info.gaps.bottom) + unit);
    }
  }

  function drawParentSpacing(overlay, info) {
    if (!info.parentBox) return;
    var s = { x: info.x, y: info.y, w: info.w, h: info.h };
    var p = info.parentBox;
    var measure = overlay.querySelector(".pj-spec-measure");
    measure.hidden = false;
    measure.innerHTML = "";
    var cx = s.x + s.w / 2;
    var cy = s.y + s.h / 2;
    var unit = specUnit(info);
    if (info.pad.top >= 0.5) {
      specLine(overlay, cx, p.y, 1, s.y - p.y);
      specLabel(overlay, cx, (p.y + s.y) / 2, fmt(info.pad.top) + unit);
    }
    if (info.pad.bottom >= 0.5) {
      specLine(overlay, cx, s.y + s.h, 1, p.y + p.h - (s.y + s.h));
      specLabel(overlay, cx, (s.y + s.h + p.y + p.h) / 2, fmt(info.pad.bottom) + unit);
    }
    if (info.pad.left >= 0.5) {
      specLine(overlay, p.x, cy, s.x - p.x, 1);
      specLabel(overlay, (p.x + s.x) / 2, cy, fmt(info.pad.left) + unit);
    }
    if (info.pad.right >= 0.5) {
      specLine(overlay, s.x + s.w, cy, p.x + p.w - (s.x + s.w), 1);
      specLabel(overlay, (s.x + s.w + p.x + p.w) / 2, cy, fmt(info.pad.right) + unit);
    }
  }

  function drawInsets(overlay, outer, inner, unit) {
    var cx = inner.x + inner.w / 2;
    var cy = inner.y + inner.h / 2;
    if (inner.y - outer.y >= 0.5) {
      specLine(overlay, cx, outer.y, 1, inner.y - outer.y);
      specLabel(overlay, cx, (outer.y + inner.y) / 2, fmt(inner.y - outer.y) + unit);
    }
    if (outer.y + outer.h - (inner.y + inner.h) >= 0.5) {
      specLine(overlay, cx, inner.y + inner.h, 1, outer.y + outer.h - (inner.y + inner.h));
      specLabel(overlay, cx, (inner.y + inner.h + outer.y + outer.h) / 2, fmt(outer.y + outer.h - (inner.y + inner.h)) + unit);
    }
    if (inner.x - outer.x >= 0.5) {
      specLine(overlay, outer.x, cy, inner.x - outer.x, 1);
      specLabel(overlay, (outer.x + inner.x) / 2, cy, fmt(inner.x - outer.x) + unit);
    }
    if (outer.x + outer.w - (inner.x + inner.w) >= 0.5) {
      specLine(overlay, inner.x + inner.w, cy, outer.x + outer.w - (inner.x + inner.w), 1);
      specLabel(overlay, (inner.x + inner.w + outer.x + outer.w) / 2, cy, fmt(outer.x + outer.w - (inner.x + inner.w)) + unit);
    }
  }

  function drawGap(overlay, a, b) {
    var measure = overlay.querySelector(".pj-spec-measure");
    measure.hidden = false;
    measure.innerHTML = "";
    var unit = specUnit(a);
    var aRight = a.x + a.w;
    var aBottom = a.y + a.h;
    var bRight = b.x + b.w;
    var bBottom = b.y + b.h;
    var overlapY = Math.min(aBottom, bBottom) - Math.max(a.y, b.y);
    var overlapX = Math.min(aRight, bRight) - Math.max(a.x, b.x);
    var drawn = false;
    var bInsideA = b.x >= a.x - 0.5 && b.y >= a.y - 0.5 && bRight <= aRight + 0.5 && bBottom <= aBottom + 0.5;
    var aInsideB = a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && aRight <= bRight + 0.5 && aBottom <= bBottom + 0.5;
    if (bInsideA || aInsideB) {
      drawInsets(overlay, bInsideA ? a : b, bInsideA ? b : a, unit);
      return;
    }
    if (overlapY > 0) {
      if (bRight <= a.x) {
        var y = (Math.max(a.y, b.y) + Math.min(aBottom, bBottom)) / 2;
        specLine(overlay, bRight, y, a.x - bRight, 1);
        specLabel(overlay, (bRight + a.x) / 2, y, fmt(a.x - bRight) + unit);
        drawn = true;
      } else if (b.x >= aRight) {
        var y2 = (Math.max(a.y, b.y) + Math.min(aBottom, bBottom)) / 2;
        specLine(overlay, aRight, y2, b.x - aRight, 1);
        specLabel(overlay, (aRight + b.x) / 2, y2, fmt(b.x - aRight) + unit);
        drawn = true;
      }
    }
    if (!drawn && overlapX > 0) {
      if (bBottom <= a.y) {
        var x = (Math.max(a.x, b.x) + Math.min(aRight, bRight)) / 2;
        specLine(overlay, x, bBottom, 1, a.y - bBottom);
        specLabel(overlay, x, (bBottom + a.y) / 2, fmt(a.y - bBottom) + unit);
        drawn = true;
      } else if (b.y >= aBottom) {
        var x2 = (Math.max(a.x, b.x) + Math.min(aRight, bRight)) / 2;
        specLine(overlay, x2, aBottom, 1, b.y - aBottom);
        specLabel(overlay, x2, (aBottom + b.y) / 2, fmt(b.y - aBottom) + unit);
        drawn = true;
      }
    }
    if (!drawn && overlapX > 0 && overlapY > 0) {
      var left = Math.max(a.x, b.x);
      var top = Math.max(a.y, b.y);
      var width = Math.min(aRight, bRight) - left;
      var height = Math.min(aBottom, bBottom) - top;
      var box = document.createElement("i");
      box.className = "pj-spec-overlap";
      box.style.left = fmt(left) + "px";
      box.style.top = fmt(top) + "px";
      box.style.width = fmt(width) + "px";
      box.style.height = fmt(height) + "px";
      measure.appendChild(box);
      specLabel(overlay, left + width / 2, top + height / 2, "重叠 " + fmt(width) + "×" + fmt(height) + unit);
      drawn = true;
    }
    if (!drawn) measure.hidden = true;
  }

  function updateSpecOverlays() {
    Array.prototype.forEach.call(document.querySelectorAll(".pj-spec-overlay"), function (overlay) {
      var hover = overlay.querySelector(".pj-spec-hover");
      var selected = overlay.querySelector(".pj-spec-selected");
      var measure = overlay.querySelector(".pj-spec-measure");
      if (hover) hover.hidden = true;
      if (selected) selected.hidden = true;
      if (measure) {
        measure.hidden = true;
        measure.innerHTML = "";
      }
      Array.prototype.forEach.call(overlay.querySelectorAll(".pj-sp-size, .pj-spec-related"), function (el) {
        el.parentElement.removeChild(el);
      });
    });

    if (!state.specMode) return;
    /* the page was drawn again or resized: the title goes back to the board's corner */
    placeSpecCrumb();
    var sel = state.specSel && state.specSel.isConnected ? state.specSel : null;
    var locked = state.specLock && state.specLock.isConnected ? state.specLock : null;
    var hover = locked || (state.specHover && state.specHover.isConnected ? state.specHover : null);
    var selScreen = sel ? sel.closest(".pj-screen") : null;

    if (sel) {
      var info = specInfo(sel);
      var overlay = specOverlayFor(sel);
      if (overlay) {
        placeSpecBox(overlay.querySelector(".pj-spec-selected"), info);
        /* the code view only needs to show which layer the snippet belongs to */
        if (state.specView !== "code") {
          if (hover && hover !== sel && hover.closest(".pj-screen") === selScreen) {
            drawGap(overlay, info, specInfo(hover));
          } else if (info.parentBox) {
            drawParentSpacing(overlay, info);
          } else if (Object.keys(info.gaps || {}).length) {
            drawSiblingSpacing(overlay, info);
          }
        }
      }
    }

    if (hover && hover !== sel && (!sel || hover.closest(".pj-screen") === selScreen)) {
      var hInfo = specInfo(hover);
      var hOverlay = specOverlayFor(hover);
      if (hOverlay) placeSpecBox(hOverlay.querySelector(".pj-spec-hover"), hInfo);
    }
  }

  function renderSpecDrawer(filter) {
    var body = $("pjSpLayerList");
    if (!body) return;
    var screen = specScreen();
    if (!screen) {
      body.innerHTML = "";
      return;
    }
    var nodes = [screen].concat(Array.prototype.slice.call(screen.querySelectorAll("[data-spec-name]")));
    var query = String(filter || "").trim().toLowerCase();
    var rows = nodes.filter(function (el) {
      if (!query) return true;
      return String(el.getAttribute("data-spec-name") || "").toLowerCase().indexOf(query) > -1;
    }).map(function (el) {
      var depth = Number(el.getAttribute("data-spec-depth") || 0);
      var kind = el.getAttribute("data-spec-kind") || "shape";
      var active = el === state.specSel ? " is-active" : "";
      var kindClass = kind === "text" ? " is-text" : kind === "image" ? " is-image" : "";
      return '<button class="pj-sp-layer-row' + active + kindClass + '" type="button" data-spec-drawer-layer="' + nodes.indexOf(el) + '" style="padding-left:' + (8 + depth * 12) + 'px">' +
        '<span class="pj-sp-layer-glyph">' + specKindGlyph(kind) + "</span><span>" + esc(el.getAttribute("data-spec-name")) + "</span></button>";
    }).join("");
    state.specDrawerLayers = nodes;
    body.innerHTML = rows || '<p style="padding:14px 10px;color:#8d929b;font-size:12px">没有匹配的图层</p>';
  }

  function openSpecDrawer() {
    state.specDrawerOpen = true;
    $("pjSpDrawer").hidden = false;
    $("pjSpLayerSearch").value = "";
    renderSpecDrawer("");
    $("pjSpSideToggle").hidden = true;
  }

  function closeSpecDrawer() {
    state.specDrawerOpen = false;
    if ($("pjSpDrawer")) $("pjSpDrawer").hidden = true;
    if ($("pjSpSideToggle") && state.specMode) $("pjSpSideToggle").hidden = false;
  }

  function downloadSelectedScales() {
    if (!state.specSel) return;
    var picks = [1, 2, 3].filter(function (scale) {
      return !state.specScales || state.specScales[scale] !== false;
    });
    if (!picks.length) {
      toast("请至少选择一项下载");
      return;
    }
    var info = specInfo(state.specSel);
    picks.forEach(function (scale, index) {
      window.setTimeout(function () {
        specDownloadSlice(info, scale, state.specFormat);
      }, index * 220);
    });
  }

  function downloadSpecSliceAt(index) {
    var el = (state.specSlices || [])[Number(index)];
    if (!el || !el.isConnected) {
      toast("这个切图已经不在画布上");
      return;
    }
    state.specSel = el;
    var layer = el.__diLayer || {};
    var slice = layer.slice && layer.slice.enabled ? layer.slice : null;
    var picks = slice && Array.isArray(slice.scales) && slice.scales.length ? slice.scales : [1];
    var format = slice && slice.format ? slice.format : state.specFormat;
    var info = specInfo(el);
    picks.forEach(function (scale, i) {
      window.setTimeout(function () {
        specDownloadSlice(info, scale, format);
      }, i * 220);
    });
  }

  function selectSpecLayer(el, fromList) {
    if (!el || !state.specMode) return;
    state.specSel = el;
    state.specHover = null;
    state.specLock = null;
    if (window.innerWidth < 768) $("pjSpec").classList.remove("is-collapsed");
    if (fromList) state.specTab = "props";
    $("projectPage").classList.add("pj-spec-has-sel");
    /* the code workbench draws itself once, with the layer, in selectCodeLayer */
    if (state.specView !== "code") renderSpecPanel();
    updateSpecOverlays();
    if (state.specDrawerOpen) renderSpecDrawer($("pjSpLayerSearch").value);
    if (state.specView === "code") selectCodeLayer(el);
    var body = $("pjSpecBody");
    if (body) body.scrollTop = 0;
  }

  function clearSpecSelection() {
    state.specSel = null;
    state.specHover = null;
    state.specLock = null;
    $("projectPage").classList.remove("pj-spec-has-sel");
    renderSpecPanel();
    updateSpecOverlays();
  }

  function toggleSpecList(force) {
    var root = $("projectPage");
    var collapsed = typeof force === "boolean" ? force : !root.classList.contains("pj-spec-nolist");
    root.classList.toggle("pj-spec-nolist", collapsed);
    window.setTimeout(fit, 30);
    window.setTimeout(fit, 220);
  }

  function buildSearchIndex() {
    var map = {};
    var groups = state.project && state.project.groups || [];
    groups.forEach(function (group, gi) {
      group.boards.forEach(function (board, bi) {
        var parts = [group.name, board.name, board.designId || ""];
        var design = board.designId ? state.designs[board.designId] : null;
        if (design) {
          parts.push(design.name || "", design.fileName || "");
          var artboard = (design.artboards || [])[Number(board.artIndex) || 0];
          if (artboard) {
            parts.push(artboard.name || "");
            (artboard.layers || []).forEach(function (layer) {
              if (!layer) return;
              parts.push(layer.name || "");
              var text = layer.text || {};
              if (text.content) parts.push(String(text.content).slice(0, 240));
              (text.runs || []).forEach(function (run) {
                if (run && run.t) parts.push(String(run.t).slice(0, 120));
                if (run && run.color && run.color.hex) {
                  parts.push(run.color.hex, run.color.hex.replace("#", ""));
                }
              });
              if (text.color && text.color.hex) parts.push(text.color.hex, text.color.hex.replace("#", ""));
              if (layer.fill && layer.fill.hex) parts.push(layer.fill.hex, layer.fill.hex.replace("#", ""));
              if (layer.gradient) parts.push(String(layer.gradient).slice(0, 160));
              if (layer.border && layer.border.color && layer.border.color.hex) {
                parts.push(layer.border.color.hex, layer.border.color.hex.replace("#", ""));
              }
            });
          }
        }
        map[gi + "-" + bi] = parts.filter(Boolean).join(" ").toLowerCase();
      });
    });
    state.searchIndex = map;
    state.searchIndexDirty = false;
  }

  function filterSpecBoards(query) {
    var q = String(query || "").trim().toLowerCase();
    state.treeQuery = q;
    if (!q) {
      Array.prototype.forEach.call(document.querySelectorAll(".pj-board-item, .pj-group"), function (row) {
        row.style.display = "";
        row.classList.remove("is-search-hit");
      });
      $("pjTreeCount").textContent = totalBoards();
      $("pjTreeMiniCount").textContent = totalBoards();
      return;
    }
    if (state.searchIndexDirty || !state.searchIndex) buildSearchIndex();
    var hits = {};
    var count = 0;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-board-item"), function (row) {
      var gi = row.getAttribute("data-gi");
      var bi = row.getAttribute("data-bi");
      var text = state.searchIndex[gi + "-" + bi] || "";
      var hit = text.indexOf(q) > -1;
      row.style.display = hit ? "" : "none";
      row.classList.toggle("is-search-hit", hit);
      if (hit) {
        /* The folder the row is listed in: for boards shown directly in "未分组" that
           is not the group the board belongs to. */
        var holder = row.closest(".pj-group");
        var holderRow = holder ? holder.querySelector(".pj-group-row") : null;
        hits[holderRow ? holderRow.getAttribute("data-group") : gi] = true;
        count += 1;
      }
    });
    Array.prototype.forEach.call(Array.prototype.slice.call(document.querySelectorAll(".pj-group")).reverse(), function (group) {
      var row = group.querySelector(".pj-group-row");
      var gi = row ? row.getAttribute("data-group") : "";
      var hit = Boolean(hits[gi] || group.querySelector(".pj-group.is-search-hit"));
      if (hit) hits[gi] = true;
      group.style.display = hit ? "" : "none";
      group.classList.toggle("is-search-hit", hit);
    });
    $("pjTreeCount").textContent = count + " 个结果";
    $("pjTreeMiniCount").textContent = count + " 个结果";
  }

  function setSpecTab(tab) {
    state.specTab = tab;
    renderSpecPanel();
  }

  function rememberCurrentBoard() {
    var screen = document.querySelector("#pjWorld .pj-screen[data-design]");
    if (!screen) return;
    try {
      window.localStorage.setItem("yt_last_board_" + state.pid, JSON.stringify({
        designId: screen.getAttribute("data-design"),
        artIndex: Number(screen.getAttribute("data-artboard") || 0),
        name: screen.getAttribute("data-spec-name") || ""
      }));
    } catch (error) {
      /* storage can be unavailable */
    }
  }

  function restoreLastBoard() {
    var raw = "";
    try {
      raw = window.localStorage.getItem("yt_last_board_" + state.pid) || "";
    } catch (error) {
      raw = "";
    }
    if (!raw) return false;
    var last = null;
    try {
      last = JSON.parse(raw);
    } catch (error) {
      return false;
    }
    if (!last || !last.designId) return false;
    var found = null;
    state.project.groups.forEach(function (group, gi) {
      if (group.virtual) return;
      group.boards.forEach(function (board, bi) {
        if (found) return;
        if (board.designId === last.designId && Number(board.artIndex || 0) === Number(last.artIndex || 0)) {
          found = { gi: gi, bi: bi };
        }
      });
    });
    if (!found) return false;
    state.gi = found.gi;
    state.bi = found.bi;
    state.openGroups[found.gi] = true;
    openGroupParents(found.gi);
    state.selBoards = {};
    state.selBoards[boardKeyOf(found.gi, found.bi)] = true;
    state.selAnchor = { gi: found.gi, bi: found.bi };
    renderTree();
    renderCanvas();
    fit();
    return true;
  }

  var specFitTimers = [];

  function clearSpecFitTimers() {
    specFitTimers.forEach(function (timer) { window.clearTimeout(timer); });
    specFitTimers = [];
  }

  function scheduleSpecFit() {
    clearSpecFitTimers();
    specFitTimers.push(window.setTimeout(fit, 30));
    specFitTimers.push(window.setTimeout(fit, 120));
  }

  function setSpecMode(on, options) {
    options = options || {};
    clearSpecFitTimers();
    var entering = Boolean(on) && !state.specMode;
    var leaving = !on && state.specMode;
    var restoreView = null;
    if (entering && !state.overviewView) {
      state.overviewView = captureOverviewView();
    } else if (leaving && state.overviewView) {
      restoreView = state.overviewView;
      state.overviewView = null;
    }
    state.specMode = Boolean(on);
    if (!state.specMode) {
      state.specView = "mark";
      $("projectPage").classList.remove("pj-code-view");
      $("pjCodeStage").hidden = true;
      clearCodeChrome();
    }
    var root = $("projectPage");
    root.classList.toggle("pj-spec-open", state.specMode);
    root.classList.toggle("pj-spec-page", state.specMode);
    $("pjSpHead").hidden = !state.specMode;
    $("pjSpCrumb").hidden = !state.specMode;
    $("pjSpHelp").hidden = !state.specMode;
    $("pjSpSideToggle").hidden = !state.specMode;
    $("pjSpec").hidden = !state.specMode;
    $("pjSpec").classList.toggle("is-collapsed", state.specMode && window.innerWidth < 768);
    $("pjSpecBtn").classList.toggle("is-active", state.specMode);
    $("pjSpecBtn").setAttribute("aria-pressed", state.specMode ? "true" : "false");
    $("pjSpecFab").classList.toggle("is-active", state.specMode);
    $("pjSpecFab").setAttribute("aria-pressed", state.specMode ? "true" : "false");
    root.classList.remove("pj-spec-nolist");
    root.classList.remove("pj-spec-has-sel");
    if ($("pjSpCodePop")) $("pjSpCodePop").hidden = true;
    closeSpecDrawer();

    if (state.specMode) {
      hideShiftTip();
      closeTreeDrawer();
      renderSelectionBar();
      if (state.commentMode) setCommentMode(false);
      state.specSel = null;
      state.specHover = null;
      state.specLock = null;
      state.specTab = options.tab || "props";
      state.specLang = "css";
      state.specView = "mark";
      if (!state.specScales) state.specScales = { 1: true, 2: true, 3: true };
      renderCanvas();
      renderSpecPanel();
      updateSpecOverlays();
      document.title = "设计图标注 - 蓝兔";
      state.specTipShown = true;
      rememberCurrentBoard();
    } else {
      state.specSel = null;
      state.specHover = null;
      state.specLock = null;
      state.treeMini = state.specTreePrev === false ? false : state.treeMini;
      state.specTreePrev = null;
      if (restoreView) {
        state.gi = restoreView.gi;
        state.bi = restoreView.bi;
        state.folderSelected = restoreView.folderSelected;
        state.selBoards = Object.assign({}, restoreView.selBoards || {});
        state.selAnchor = restoreView.selAnchor;
        state.openGroups = Object.assign({}, restoreView.openGroups || {});
        state.treeMini = Boolean(restoreView.treeMini);
        renderTree();
      }
      $("pjTree").classList.remove("is-mini");
      $("pjTreeMini").hidden = true;
      renderCanvas();
      updateSpecOverlays();
      document.title = (state.project ? projectMeta(state.pid).name : "蓝兔") + " - 蓝兔";
    }
    renderSelectionBar();
    if (restoreView) {
      state.zoom = restoreView.zoom;
      state.panX = restoreView.panX;
      state.panY = restoreView.panY;
      applyTransform();
    } else {
      scheduleSpecFit();
    }
  }

  /* One switch for every comment entry point (desktop toolbar, annotation
     toolbar and mobile add-comment button), so the active state never drifts. */
  function setCommentMode(on) {
    state.commentMode = Boolean(on);
    Array.prototype.forEach.call(document.querySelectorAll(".pj-tool"), function (button) {
      if (button.getAttribute("data-tool") === "comment") {
        button.classList.toggle("is-active", state.commentMode);
        button.setAttribute("aria-pressed", state.commentMode ? "true" : "false");
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sp-tool="comment"], [data-sp-tool="add-comment"]'), function (button) {
      button.classList.toggle("is-active", state.commentMode);
      button.setAttribute("aria-pressed", state.commentMode ? "true" : "false");
    });
    Array.prototype.forEach.call(document.querySelectorAll(".pj-screen"), function (screen) {
      screen.classList.toggle("is-commentable", state.commentMode);
    });
    if (!state.commentMode) {
      state.pendingComment = null;
      if (state.commentPreview && state.commentPreview.parentElement) {
        state.commentPreview.parentElement.removeChild(state.commentPreview);
      }
      state.commentPreview = null;
    }
  }

  function setCanvasTool(tool) {
    if (["select", "text", "connector", "link", "comment"].indexOf(tool) < 0) tool = "select";
    state.canvasTool = tool;
    setCommentMode(tool === "comment");
    Array.prototype.forEach.call(document.querySelectorAll(".pj-tool"), function (button) {
      var name = button.getAttribute("data-tool");
      var active = name === tool || (name === "eye" && state.commentsVisible !== false);
      button.classList.toggle("is-active", active);
      if (name === "eye") button.setAttribute("aria-pressed", state.commentsVisible === false ? "false" : "true");
    });
    $("pjCanvas").classList.toggle("is-text-tool", tool === "text");
    $("pjCanvas").classList.toggle("is-link-tool", tool === "link");
    $("pjCanvas").classList.toggle("is-connector-tool", tool === "connector");
    if (state.project && state.canvasReady && !state.specMode) {
      renderCanvas();
      fit();
    }
    if (tool === "text") toast("点击画布放置文字卡片");
    else if (tool === "link") toast("点击画布放置链接卡片");
    else if (tool === "connector") toast("从设计图连接点拖到另一张设计图");
    else if (tool === "comment") toast("点击画板任意位置添加评论");
  }

  function toggleCommentsVisible() {
    state.commentsVisible = state.commentsVisible === false;
    Array.prototype.forEach.call(document.querySelectorAll('.pj-tool[data-tool="eye"], [data-sp-tool="show-comments"]'), function (button) {
      button.classList.toggle("is-active", state.commentsVisible);
      button.setAttribute("aria-pressed", state.commentsVisible ? "true" : "false");
    });
    renderCanvas();
    toast(state.commentsVisible ? "已显示评论" : "已隐藏评论");
  }

  function canvasFramePoint(event) {
    var frame = document.querySelector("#pjZoom .pj-group-frame");
    if (!frame) return null;
    var rect = frame.getBoundingClientRect();
    var zoom = state.zoom || 1;
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
  }

  /* ------------------------- alt project tabs ------------------------ */

  function renderAlt(tab) {
    var alt = $("pjAlt");
    if (tab === "design") {
      alt.hidden = true;
      var group = state.project.groups[state.gi];
      var hasElements = Boolean(group && state.canvasElements.some(function (element) { return element.groupId === stableGroupKey(group); }));
      var placing = ["text", "link", "connector"].indexOf(state.canvasTool) >= 0;
      var waiting = state.loadingDesigns || !group || (!group.boards.length && !hasElements && !placing);
      $("pjWorld").style.display = waiting ? "none" : "";
      $("pjZoombar").style.display = waiting ? "none" : "";
      $("pjEmpty").hidden = waiting;
      $("pjLoading").hidden = !state.loadingDesigns;
      $("pjTree").style.display = "";
      if (!waiting) fit();
      return;
    }
    alt.hidden = false;
    $("pjWorld").style.display = "none";
    $("pjZoombar").style.display = "none";
    hideShiftTip();
    $("pjTree").style.display = tab === "product" ? "none" : "none";

    var name = esc(projectMeta(state.pid).name);
    if (tab === "product") {
      alt.innerHTML = '<div class="pj-alt-head"><div><h2>产品文档</h2><p>' + name + ' · 3 个文件 · 更新于 11月14日</p></div><button type="button" class="pj-alt-btn" data-alt-action="upload">上传文档</button></div>' +
        '<div class="pj-doc-grid">' +
          [["需求文档.pdf", "2.4 MB · 11月14日", "pdf"], ["交互说明.pdf", "1.1 MB · 11月13日", "pdf"], ["设计走查记录.xlsx", "386 KB · 11月12日", "sheet"]].map(function (doc) {
            return '<button type="button" class="pj-doc-card" data-alt-action="open"><span class="pj-doc-icon"><svg width="20" height="20"><use href="#pj-doc"/></svg></span><span><b>' + doc[0] + "</b><span>" + doc[1] + "</span></span></button>";
          }).join("") +
        "</div>";
    } else {
      alt.innerHTML = '<div class="pj-alt-head"><div><h2>超级文档</h2><p>' + name + ' · 团队知识库</p></div><button type="button" class="pj-alt-btn" data-alt-action="newdoc">新建文档</button></div>' +
        '<div class="pj-alt-empty"><svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true"><rect x="17" y="12" width="50" height="60" rx="8" fill="#ffffff" stroke="#e4e4e5"/><path d="M28 28h28M28 38h28M28 48h18" stroke="#e4e4e5" stroke-width="3" stroke-linecap="round"/><circle cx="60" cy="62" r="12" fill="#e8f1ff"/><path d="M60 56v12M54 62h12" stroke="#2878ff" stroke-width="1.8" stroke-linecap="round"/></svg><h3>还没有超级文档</h3><p>把需求、会议记录和设计走查沉淀到项目里。</p><button type="button" class="pj-alt-btn" data-alt-action="newdoc">新建文档</button></div>';
    }
  }

  function setTab(tab) {
    if (tab !== "design" && state.specMode) setSpecMode(false);
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll(".pj-tab"), function (button) {
      var active = button.getAttribute("data-pj-tab") === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    renderAlt(tab);
    renderSelectionBar();
  }

  /* --------------------------- design import -------------------------- */

  function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function rebuildProjectGroups() {
    var custom = [];
    var customById = Object.create(null);
    orderedCanvasGroups().forEach(function (entry) {
      var group = {
        name: entry.group.name,
        groupId: entry.group.id,
        parentId: entry.group.parentId,
        depth: entry.depth,
        custom: true,
        boards: []
      };
      custom.push(group);
      customById[group.groupId] = group;
    });
    var automatic = [];
    var lanhuGroups = [];
    var lanhuLoose = [];
    /* A project holds one Lanhu import as a rule. Its folders then sit at the top of the
       tree, the way Lanhu's own project page lists them, without a folder that repeats
       the project's name. Only when several Lanhu designs share a project does each need
       a folder of its own to tell them apart. */
    var looseLanhu = Object.keys(state.designs).filter(function (id) {
      return state.designs[id].format === "lanhu" && !customById[state.designGroups[id] || ""];
    }).length;
    Object.keys(state.designs).forEach(function (id) {
      var design = state.designs[id];
      var targetId = state.designGroups[id] || "";
      var target = targetId ? customById[targetId] : null;
      if (!target && design.format === "lanhu") {
        var projectGroupId = "lanhu-project:" + id;
        var projectGroup = {
          name: design.name || "蓝湖项目",
          groupId: projectGroupId,
          parentId: "",
          custom: false,
          virtual: false,
          autoRoot: true,
          imported: true,
          depth: 0,
          boards: []
        };
        /* Lanhu's own group list; each group carries the ids of its designs in the order
           Lanhu shows them. */
        var sectorById = Object.create(null);
        var sectorList = ((design.lanhu && design.lanhu.sectors) || []).map(function (sector, position) {
          return {
            id: String(sector.id || ""),
            name: String(sector.name || "未命名分组"),
            parentId: String(sector.parentId || ""),
            order: Number(sector.order || 0),
            imageIds: Array.isArray(sector.imageIds) ? sector.imageIds.map(String) : [],
            position: position
          };
        }).filter(function (sector) { return sector.id; });
        sectorList.forEach(function (sector) { sectorById[sector.id] = sector; });
        /* A board can name a group the saved list lacks (the list failed to load when
           the design was imported): rebuild that group from the board. */
        (design.artboards || []).forEach(function (artboard) {
          var sectorId = String(artboard.lanhuSectorId || "");
          if (!sectorId || sectorById[sectorId]) return;
          sectorById[sectorId] = {
            id: sectorId,
            name: String(artboard.lanhuSectorName || "未命名分组"),
            parentId: String(artboard.lanhuSectorParentId || ""),
            order: Number(artboard.lanhuSectorOrder || 0),
            imageIds: [],
            position: sectorList.length
          };
          sectorList.push(sectorById[sectorId]);
        });
        var sectorGroup = Object.create(null);
        sectorList.forEach(function (sector) {
          sectorGroup[sector.id] = {
            name: sector.name,
            groupId: "lanhu-sector:" + sector.id,
            parentId: projectGroupId,
            custom: false,
            virtual: false,
            imported: true,
            depth: 1,
            boards: []
          };
        });
        sectorList.forEach(function (sector) {
          if (sector.parentId && sector.parentId !== sector.id && sectorGroup[sector.parentId]) {
            sectorGroup[sector.id].parentId = sectorGroup[sector.parentId].groupId;
          }
        });
        /* A group whose parent chain loops back on itself would never be reached from
           the project: show it directly under the project instead. */
        var sectorPrefix = "lanhu-sector:";
        sectorList.forEach(function (sector) {
          var cursor = sector;
          for (var step = 0; sectorGroup[cursor.id].parentId !== projectGroupId; step += 1) {
            if (step > sectorList.length) {
              sectorGroup[sector.id].parentId = projectGroupId;
              break;
            }
            cursor = sectorById[sectorGroup[cursor.id].parentId.slice(sectorPrefix.length)];
            if (!cursor) break;
          }
        });
        var sectorChildren = Object.create(null);
        var sectorRoots = [];
        sectorList.forEach(function (sector) {
          var group = sectorGroup[sector.id];
          /* keyed by the parent's own id, the key appendSector looks its children up with */
          if (group.parentId !== projectGroupId) (sectorChildren[sector.parentId] || (sectorChildren[sector.parentId] = [])).push(sector.id);
          else sectorRoots.push(sector.id);
        });
        /* Lanhu lists groups newest first (the highest order is on top); two with the
           same order keep the order of Lanhu's own list. */
        function newerFirst(a, b) {
          var left = sectorById[a], right = sectorById[b];
          return right.order - left.order || left.position - right.position;
        }
        /* level counts from the top folder: 0 for a folder without a parent of its own.
           With the design's folders at the top of the tree (flat), those are top-level
           folders one level higher than under a folder of the design's own. */
        var flat = false;
        var sectorVisited = Object.create(null);
        function appendSector(sectorId, level) {
          if (!sectorId || sectorVisited[sectorId] || !sectorGroup[sectorId]) return;
          sectorVisited[sectorId] = true;
          var group = sectorGroup[sectorId];
          group.depth = (flat ? 0 : 1) + level;
          if (flat && level === 0) {
            group.parentId = "";
            group.autoRoot = true;
          }
          lanhuGroups.push(group);
          (sectorChildren[sectorId] || []).sort(newerFirst).forEach(function (childId) { appendSector(childId, level + 1); });
        }
        /* every folder hangs under one of the roots since the loop guard above, so this
           only catches a folder the walk did not reach */
        function appendLeftover(sector) {
          appendSector(sector.id, sectorGroup[sector.id].parentId === projectGroupId ? 0 : 1);
        }
        /* Designs outside every group sit in Lanhu's own "未分组" folder, which it
           keeps on top. */
        var ungrouped = {
          name: "未分组",
          groupId: projectGroupId + ":ungrouped",
          parentId: projectGroupId,
          custom: false,
          virtual: false,
          imported: true,
          depth: 1,
          boards: []
        };
        (design.artboards || []).forEach(function (artboard, index) {
          var sector = sectorById[String(artboard.lanhuSectorId || "")];
          var target = sector ? sectorGroup[sector.id] : ungrouped;
          var place = sector ? sector.imageIds.indexOf(String(artboard.lanhuId || "")) : -1;
          target.boards.push({
            name: artboard.name,
            type: "import",
            designId: id,
            artIndex: index,
            width: Math.max(1, Number(artboard.width) || 1),
            height: Math.max(1, Number(artboard.height) || 1),
            /* where Lanhu places this design in its group; unlisted ones keep the
               design order and follow the listed ones */
            lanhuPlace: place >= 0 ? place : index + 1000000
          });
        });
        /* Inside a group the designs follow Lanhu's own list of ids for that group (its
           server keeps that list sorted by name for projects that sort by name), not the
           order of the project-wide design list. */
        sectorList.map(function (sector) { return sectorGroup[sector.id]; }).concat([ungrouped]).forEach(function (group) {
          group.boards.sort(function (a, b) { return a.lanhuPlace - b.lanhuPlace; });
          group.boards.forEach(function (board) { delete board.lanhuPlace; });
        });
        /* A design whose folders are all empty keeps a group of its own: the tree would
           have no row left to act on the whole design. */
        flat = looseLanhu === 1 && sectorList.some(function (sector) { return sectorGroup[sector.id].boards.length; });
        if (flat) {
          sectorRoots.sort(newerFirst).forEach(function (sectorId) { appendSector(sectorId, 0); });
          sectorList.forEach(appendLeftover);
          /* Lanhu's "未分组" is the canvas's own: its designs are listed right in it. */
          if (ungrouped.boards.length) {
            ungrouped.parentId = "__ungrouped__";
            ungrouped.flat = true;
            lanhuLoose.push(ungrouped);
          }
          return;
        }
        lanhuGroups.push(projectGroup);
        sectorRoots.sort(newerFirst).forEach(function (sectorId) { appendSector(sectorId, 0); });
        sectorList.forEach(appendLeftover);
        /* Without any group info (designs imported before groups were read) there is
           nothing to separate: the designs stay directly under the project. */
        if (sectorList.length) {
          if (ungrouped.boards.length) lanhuGroups.splice(1, 0, ungrouped);
        } else {
          projectGroup.boards = ungrouped.boards;
        }
        return;
      }
      var pages = [];
      var byPage = {};
      (design.artboards || []).forEach(function (artboard, index) {
        var page = artboard.page || "";
        var generic = !page || page === "页面 1" || page === "Page 1" || page === "Page 1 ";
        var key = page || "__single__";
        if (!byPage[key]) {
          byPage[key] = {
            name: generic ? design.name : design.name + " · " + page,
            imported: true,
            source: design.fileName,
            designName: design.name,
            custom: false,
            depth: 0,
            boards: []
          };
          pages.push(byPage[key]);
        }
        page = key;
        /* The canvas lays boards out before their screens are built (virtualized
           boards render an empty placeholder), so each board carries its own
           size. Without width/height every imported board collapsed to 1px and
           fit() zoomed to 100% with the group pushed off-screen. */
        var board = {
          name: artboard.name,
          type: "import",
          designId: id,
          artIndex: index,
          width: Math.max(1, Number(artboard.width) || 1),
          height: Math.max(1, Number(artboard.height) || 1)
        };
        if (target) target.boards.push(board);
        else byPage[page].boards.push(board);
      });
      if (!target) automatic = automatic.concat(pages);
    });
    var base = (state.baseGroups || []).filter(function (group) {
      return group.boards && group.boards.length;
    }).map(function (group) {
      return Object.assign({}, group, { custom: false, parentId: "__ungrouped__", depth: 1, boards: group.boards.slice() });
    });
    lanhuLoose.concat(automatic).forEach(function (group) { group.parentId = "__ungrouped__"; group.depth = 1; });
    var unassigned = lanhuLoose.concat(base, automatic);
    var ungrouped = {
      name: "未分组",
      groupId: "__ungrouped__",
      parentId: "",
      custom: false,
      virtual: true,
      depth: 0,
      boards: unassigned.reduce(function (all, group) { return all.concat(group.boards); }, [])
    };
    /* "未分组" opens the tree while it holds the designs of a Lanhu import, as on Lanhu;
       otherwise it stays at the end. */
    state.project.groups = lanhuLoose.length
      ? custom.concat([ungrouped], lanhuGroups, lanhuLoose, base, automatic)
      : custom.concat(lanhuGroups, base, [ungrouped], automatic);
    applyTreeBoardOrder();
  }

  function syncUngroupedGroup() {
    var virtual = (state.project.groups || []).filter(function (group) { return group.virtual; })[0];
    if (!virtual) return;
    virtual.boards = (state.project.groups || []).filter(function (group) { return group.parentId === "__ungrouped__"; })
      .reduce(function (all, group) { return all.concat(group.boards); }, []);
  }

  function mergeDesigns(list, options) {
    options = options || {};
    state.loadingDesigns = false;
    $("pjLoading").hidden = true;
    state.designs = {};
    list.forEach(function (design) { state.designs[design.id] = design; });
    window.__DI_DESIGNS = state.designs;
    state.clarityLimit = canvasClarityLimit();
    rebuildProjectGroups();

    if (options.selectId) {
      state.project.groups.forEach(function (group, gi) {
        if (group.virtual) return;
        group.boards.forEach(function (board, bi) {
          if (board.designId === options.selectId && options.selected !== true) {
            state.gi = gi;
            state.bi = bi;
            options.selected = true;
          }
        });
      });
    } else if (state.gi >= state.project.groups.length) {
      state.gi = 0;
      state.bi = 0;
    }
    state.openGroups = state.openGroups || {};
    openGroupParents(state.gi);
    state.project.groups.forEach(function (group, gi) {
      if (group.boards.length && gi === state.gi) state.openGroups[gi] = true;
    });
    state.selBoards = {};
    state.folderSelected = null;
    if (options.selectId) state.selBoards[boardKeyOf(state.gi, state.bi)] = true;

    renderTree();
    renderCanvas();
    fit();
  }

  var FIGMA_TOKEN_KEY = "yt_figma_token";
  var FIGMA_URL_KEY = "yt_figma_last_url";
  var LANHU_COOKIE_KEY = "yt_lanhu_cookie";

  function storedText(key) {
    try { return window.localStorage.getItem(key) || ""; } catch (error) { return ""; }
  }

  function storeText(key, value) {
    try {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    } catch (error) { /* private mode */ }
  }

  function canvasStorageKey(pid) {
    return "yt_project_canvas_" + (pid || state.pid || "");
  }

  function treeSortStorageKey(pid) {
    return "yt_project_tree_sort_" + (pid || state.pid || "");
  }

  function loadTreeSortConfig(pid) {
    try {
      var raw = JSON.parse(window.localStorage.getItem(treeSortStorageKey(pid)) || "null");
      var mode = raw && ["custom", "name", "position"].indexOf(raw.mode) >= 0 ? raw.mode : "custom";
      var boardOrder = raw && raw.boardOrder && typeof raw.boardOrder === "object" && !Array.isArray(raw.boardOrder) ? raw.boardOrder : {};
      return { mode: mode, boardOrder: boardOrder };
    } catch (error) {
      return { mode: "custom", boardOrder: {} };
    }
  }

  function saveTreeSortConfig() {
    try {
      window.localStorage.setItem(treeSortStorageKey(state.pid), JSON.stringify({ mode: state.treeSort, boardOrder: state.treeBoardOrder }));
    } catch (error) { /* private mode */ }
  }

  function stableGroupKey(group) {
    return group && group.groupId ? group.groupId : "auto:" + (group ? group.name : "");
  }

  function stableBoardKey(board) {
    if (!board) return "";
    if (board.designId) return board.designId + ":" + Number(board.artIndex || 0);
    return "board:" + (board.name || "");
  }

  function applyTreeBoardOrder() {
    (state.project.groups || []).forEach(function (group) {
      if (!group.boards) return;
      if (state.treeSort === "name") {
        group.boards.sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || ""), "zh-CN", { numeric: true }); });
        return;
      }
      var order = state.treeBoardOrder[stableGroupKey(group)];
      if (!Array.isArray(order) || !order.length) return;
      var rank = {};
      order.forEach(function (key, index) { rank[key] = index; });
      group.boards.sort(function (a, b) {
        var left = rank[stableBoardKey(a)]; var right = rank[stableBoardKey(b)];
        if (left == null && right == null) return 0;
        if (left == null) return 1;
        if (right == null) return -1;
        return left - right;
      });
    });
  }

  function updateTreeSortButtons() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-tree-sort]"), function (button) {
      var active = button.getAttribute("data-tree-sort") === state.treeSort;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function captureCurrentBoardOrder() {
    var group = state.project.groups[state.gi];
    if (!group) return;
    var rows = [];
    Array.prototype.forEach.call(document.querySelectorAll("#pjZoom .pj-artboard"), function (artboard) {
      var bi = Number(artboard.getAttribute("data-bi"));
      var board = group.boards[bi];
      if (!board) return;
      var rect = artboard.getBoundingClientRect();
      rows.push({ key: stableBoardKey(board), x: rect.left, y: rect.top });
    });
    rows.sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    state.treeBoardOrder[stableGroupKey(group)] = rows.map(function (row) { return row.key; });
  }

  async function dropCustomGroup(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    var source = canvasGroupById(sourceId);
    var target = canvasGroupById(targetId);
    if (!source || !target || source.parentId !== target.parentId) return;
    var sourceAt = state.canvasGroups.indexOf(source);
    var targetAt = state.canvasGroups.indexOf(target);
    if (sourceAt < 0 || targetAt < 0) return;
    state.canvasGroups.splice(sourceAt, 1);
    if (sourceAt < targetAt) targetAt -= 1;
    state.canvasGroups.splice(targetAt, 0, source);
    state.treeSort = "custom";
    saveTreeSortConfig();
    state.canvasRevision += 1;
    rebuildProjectGroups();
    renderAll();
    fit();
    await saveCanvasMeta();
    toast("分组顺序已更新");
  }

  function dropCustomBoard(sourceGroupId, targetGroupId, sourceKey, targetKey) {
    if (!sourceGroupId || sourceGroupId !== targetGroupId || !sourceKey || !targetKey || sourceKey === targetKey) return;
    var groupIndex = customGroupIndex(sourceGroupId);
    var group = groupIndex >= 0 ? state.project.groups[groupIndex] : null;
    if (!group) return;
    var sourceAt = group.boards.findIndex(function (board) { return stableBoardKey(board) === sourceKey; });
    var targetAt = group.boards.findIndex(function (board) { return stableBoardKey(board) === targetKey; });
    if (sourceAt < 0 || targetAt < 0) return;
    var moved = group.boards.splice(sourceAt, 1)[0];
    if (sourceAt < targetAt) targetAt -= 1;
    group.boards.splice(targetAt, 0, moved);
    state.treeBoardOrder[sourceGroupId] = group.boards.map(stableBoardKey);
    saveTreeSortConfig();
    state.selBoards = {};
    state.folderSelected = null;
    renderTree();
    renderCanvas();
    fit();
    toast("设计稿顺序已更新");
  }

  function setTreeSort(mode) {
    if (["custom", "name", "position"].indexOf(mode) < 0) mode = "custom";
    if (mode === "position") captureCurrentBoardOrder();
    state.treeSort = mode;
    saveTreeSortConfig();
    closeTreeMenu();
    state.selBoards = {};
    state.folderSelected = null;
    rebuildProjectGroups();
    updateTreeSortButtons();
    renderAll();
    fit();
    toast(mode === "custom" ? "已切换为自定义拖拽排序" : mode === "name" ? "已按名称自动排序" : "已按画布位置排序");
  }

  var PROTO_DEVICE_TYPES = ["auto", "iphone", "android", "pad", "custom"];

  function normalizePrototype(raw) {
    var source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    var startBoardKey = String(source.startBoardKey || "").trim().slice(0, 180);
    var ids = Object.create(null);
    var hotspots = [];
    (Array.isArray(source.hotspots) ? source.hotspots : []).slice(0, 500).forEach(function (item) {
      if (!item || typeof item !== "object") return;
      var id = String(item.id || "").trim().slice(0, 80);
      var boardKey = String(item.boardKey || "").trim().slice(0, 180);
      var targetBoardKey = String(item.targetBoardKey || "").trim().slice(0, 180);
      var x = Number(item.x), y = Number(item.y), width = Number(item.width), height = Number(item.height);
      /* "return" is the back-to-source sentinel: it is a valid target without pointing at a board */
      var isReturn = targetBoardKey === "return";
      if (!id || ids[id] || !boardKey || !targetBoardKey || (!isReturn && boardKey === targetBoardKey) || item.action !== "navigate") return;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || x > 1 || y > 1 || width <= 0 || height <= 0 || x + width > 1.000001 || y + height > 1.000001) return;
      /* hotspots saved before the type field existed are plain links */
      var type = item.type === undefined ? (isReturn ? "return" : "link") : String(item.type);
      if (type !== (isReturn ? "return" : "link")) return;
      ids[id] = true;
      hotspots.push({ id: id, boardKey: boardKey, targetBoardKey: targetBoardKey, x: x, y: y, width: width, height: height, action: "navigate", type: type });
    });
    /* fixed (sticky) areas per board, in design pixels */
    var scroll = {};
    var rawScroll = source.scroll && typeof source.scroll === "object" && !Array.isArray(source.scroll) ? source.scroll : {};
    Object.keys(rawScroll).slice(0, 1000).forEach(function (key) {
      var entry = rawScroll[key];
      var top = Number(entry && entry.top), bottom = Number(entry && entry.bottom);
      if (!key || !entry || typeof entry !== "object" || ![top, bottom].every(Number.isFinite) || top < 0 || bottom < 0 || top > 5000 || bottom > 5000) return;
      scroll[key.slice(0, 180)] = { top: top, bottom: bottom };
    });
    /* demo device */
    var rawDevice = source.device && typeof source.device === "object" && !Array.isArray(source.device) ? source.device : {};
    var deviceType = PROTO_DEVICE_TYPES.indexOf(rawDevice.type) >= 0 ? rawDevice.type : "auto";
    var deviceWidth = Number(rawDevice.width), deviceHeight = Number(rawDevice.height);
    if (!Number.isFinite(deviceWidth) || deviceWidth < 100 || deviceWidth > 5000) deviceWidth = 0;
    if (!Number.isFinite(deviceHeight) || deviceHeight < 100 || deviceHeight > 5000) deviceHeight = 0;
    var deviceBackground = /^#[0-9a-fA-F]{3,8}$/.test(String(rawDevice.background || "")) ? String(rawDevice.background) : "#ffffff";
    return {
      startBoardKey: startBoardKey,
      hotspots: hotspots,
      scroll: scroll,
      device: { type: deviceType, name: String(rawDevice.name || "").slice(0, 60), width: deviceWidth, height: deviceHeight, background: deviceBackground, statusBar: rawDevice.statusBar !== false }
    };
  }

  function emptyPrototype() {
    return { startBoardKey: "", hotspots: [], scroll: {}, device: protoDefaultDevice() };
  }

  function normalizeCanvasMeta(raw) {
    var source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    var groups = [];
    var ids = Object.create(null);
    (Array.isArray(source.groups) ? source.groups : []).slice(0, 200).forEach(function (item) {
      if (!item || typeof item !== "object") return;
      var id = String(item.id || "").trim().slice(0, 80);
      var name = String(item.name || "").trim().slice(0, 40);
      if (!id || !name || ids[id]) return;
      ids[id] = true;
      groups.push({ id: id, name: name, parentId: String(item.parentId || "").trim().slice(0, 80) });
    });
    var byId = Object.create(null);
    groups.forEach(function (group) {
      if (group.parentId && !ids[group.parentId]) group.parentId = "";
      byId[group.id] = group;
    });
    groups.forEach(function (group) {
      var seen = Object.create(null);
      var cursor = group;
      while (cursor && cursor.parentId) {
        if (seen[cursor.id]) {
          group.parentId = "";
          break;
        }
        seen[cursor.id] = true;
        cursor = byId[cursor.parentId];
      }
    });
    var designGroups = {};
    var mappings = source.designGroups && typeof source.designGroups === "object" && !Array.isArray(source.designGroups)
      ? source.designGroups : {};
    Object.keys(mappings).slice(0, 1000).forEach(function (designId) {
      var key = String(designId || "").trim().slice(0, 120);
      var target = String(mappings[designId] || "").trim().slice(0, 80);
      if (key && (!target || ids[target])) designGroups[key] = target;
    });
    var elements = [];
    (Array.isArray(source.elements) ? source.elements : []).slice(0, 1000).forEach(function (item) {
      if (!item || typeof item !== "object") return;
      var id = String(item.id || "").trim().slice(0, 80);
      var type = String(item.type || "");
      var groupId = String(item.groupId || "").trim().slice(0, 80);
      var x = Number(item.x); var y = Number(item.y);
      var width = Number(item.width); var height = Number(item.height);
      if (!id || !groupId || ["text", "link", "connector"].indexOf(type) < 0 || ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
      var url = String(item.url || "");
      if (type === "link") {
        try { var parsed = new URL(url); if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return; } catch (error) { return; }
      } else url = "";
      var sourceBoardKey = type === "connector" ? String(item.sourceBoardKey || "").trim().slice(0, 180) : "";
      var targetBoardKey = type === "connector" ? String(item.targetBoardKey || "").trim().slice(0, 180) : "";
      if (type === "connector" && (!sourceBoardKey || !targetBoardKey || sourceBoardKey === targetBoardKey)) return;
      elements.push({
        id: id, type: type, groupId: groupId, x: x, y: y, width: width, height: height,
        text: String(item.text || "").slice(0, 2000), url: url.slice(0, 2000), points: [],
        sourceBoardKey: sourceBoardKey, targetBoardKey: targetBoardKey,
        color: /^#[0-9a-f]{6}$/i.test(String(item.color || "")) ? String(item.color).toUpperCase() : "#2878FF",
        strokeWidth: Number.isFinite(Number(item.strokeWidth)) ? Math.max(1, Math.min(50, Number(item.strokeWidth))) : 4
      });
    });
    return { groups: groups, designGroups: designGroups, elements: elements, prototype: normalizePrototype(source.prototype) };
  }

  function readLocalCanvas(pid) {
    try {
      return normalizeCanvasMeta(JSON.parse(window.localStorage.getItem(canvasStorageKey(pid)) || "null"));
    } catch (error) {
      return { groups: [], designGroups: {}, elements: [], prototype: emptyPrototype() };
    }
  }

  function writeLocalCanvas(pid, canvas) {
    try {
      window.localStorage.setItem(canvasStorageKey(pid), JSON.stringify(canvas));
    } catch (error) { /* private mode or a full quota */ }
  }

  function orderedCanvasGroups(source) {
    var list = source || state.canvasGroups || [];
    var byId = Object.create(null);
    var children = Object.create(null);
    var roots = [];
    list.forEach(function (group) { byId[group.id] = group; });
    list.forEach(function (group) {
      if (group.parentId && byId[group.parentId]) (children[group.parentId] || (children[group.parentId] = [])).push(group);
      else roots.push(group);
    });
    var out = [];
    var visited = Object.create(null);
    function visit(group, depth, path) {
      if (!group || visited[group.id]) return;
      visited[group.id] = true;
      var nextPath = path ? path + " / " + group.name : group.name;
      out.push({ group: group, depth: depth, path: nextPath });
      (children[group.id] || []).forEach(function (child) { visit(child, depth + 1, nextPath); });
    }
    roots.forEach(function (group) { visit(group, 0, ""); });
    list.forEach(function (group) { visit(group, 0, ""); });
    return out;
  }

  function canvasGroupById(groupId) {
    return (state.canvasGroups || []).filter(function (group) { return group.id === groupId; })[0] || null;
  }

  function canvasGroupPath(groupId) {
    var found = orderedCanvasGroups().filter(function (entry) { return entry.group.id === groupId; })[0];
    return found ? found.path : "";
  }

  function customGroupIndex(groupId) {
    return (state.project && state.project.groups || []).findIndex(function (group) {
      return group.custom && group.groupId === groupId;
    });
  }

  function openGroupParents(gi) {
    var group = state.project.groups[gi];
    var seen = Object.create(null);
    while (group && group.parentId && !seen[group.groupId]) {
      seen[group.groupId] = true;
      var parentIndex = state.project.groups.findIndex(function (candidate) { return candidate.groupId === group.parentId; });
      if (parentIndex < 0) break;
      state.openGroups[parentIndex] = true;
      group = state.project.groups[parentIndex];
    }
  }

  function openCanvasGroup(groupId) {
    var entry = canvasGroupById(groupId);
    while (entry) {
      var index = customGroupIndex(entry.id);
      if (index >= 0) state.openGroups[index] = true;
      entry = entry.parentId ? canvasGroupById(entry.parentId) : null;
    }
  }

  function applyCanvasMeta(raw, pid) {
    if (state.pid !== pid) return;
    var canvas = normalizeCanvasMeta(raw);
    state.canvasGroups = canvas.groups;
    state.designGroups = canvas.designGroups;
    state.canvasElements = canvas.elements || [];
    state.prototypeMeta = canvas.prototype || emptyPrototype();
    writeLocalCanvas(pid, canvas);
  }

  async function loadCanvasMeta(pid) {
    var local = readLocalCanvas(pid);
    var previousGroup = state.project.groups[state.gi];
    var previousBoard = previousGroup && previousGroup.boards[state.bi];
    var selected = selectedBoardRefs().map(function (ref) {
      return { designId: ref.board.designId || "", artIndex: Number(ref.board.artIndex || 0), name: ref.board.name || "" };
    });
    function sameBoard(board, identity) {
      if (!board || !identity) return false;
      if (identity.designId) return board.designId === identity.designId && Number(board.artIndex || 0) === identity.artIndex;
      return board.name === identity.name;
    }
    function findBoard(identity) {
      var found = null;
      state.project.groups.forEach(function (group, gi) {
        if (found || group.virtual) return;
        group.boards.forEach(function (board, bi) {
          if (!found && sameBoard(board, identity)) found = { gi: gi, bi: bi };
        });
      });
      return found;
    }
    try {
      var online = window.YTCloud && window.YTCloud.getProject && (!window.YTCloud.status || window.YTCloud.status().online);
      if (!online && window.YTCloud) {
        var waited = 0;
        while (window.YTCloud.status().checking && waited < 3000) {
          await new Promise(function (resolve) { window.setTimeout(resolve, 50); });
          waited += 50;
        }
        online = window.YTCloud.status().online || (window.YTCloud.probe ? await window.YTCloud.probe() : false);
      }
      if (online) {
        var project = await window.YTCloud.getProject(pid);
        if (state.pid !== pid) return;
        applyCanvasMeta(project && project.canvas !== undefined ? project.canvas : { groups: [], designGroups: {} }, pid);
      } else {
        applyCanvasMeta(local, pid);
      }
    } catch (error) {
      if (state.pid === pid) applyCanvasMeta(local, pid);
    } finally {
      if (state.pid !== pid) return;
      state.canvasReady = true;
      rebuildProjectGroups();
      var current = null;
      if (previousBoard) current = findBoard({ designId: previousBoard.designId || "", artIndex: Number(previousBoard.artIndex || 0), name: previousBoard.name || "" });
      if (!current && previousGroup && previousGroup.custom) {
        var groupIndex = customGroupIndex(previousGroup.groupId);
        if (groupIndex >= 0) current = { gi: groupIndex, bi: 0 };
      }
      if (current) { state.gi = current.gi; state.bi = current.bi; }
      else if (state.gi >= state.project.groups.length) state.gi = Math.max(0, state.project.groups.length - 1);
      state.openGroups[state.gi] = true;
      openGroupParents(state.gi);
      state.selBoards = {};
      selected.forEach(function (identity) {
        var found = findBoard(identity);
        if (found) state.selBoards[boardKeyOf(found.gi, found.bi)] = true;
      });
      renderTree();
      renderCanvas();
      if (!state.loadingDesigns) fit();
    }
  }

  function ensureCanvasLoaded() {
    return state.canvasReadyPromise || Promise.resolve();
  }

  function saveCanvasMeta() {
    var pid = state.pid;
    var canvas = normalizeCanvasMeta({ groups: state.canvasGroups, designGroups: state.designGroups, elements: state.canvasElements, prototype: state.prototypeMeta });
    writeLocalCanvas(pid, canvas);
    var online = window.YTCloud && window.YTCloud.updateProject && window.YTCloud.status && window.YTCloud.status().online;
    if (!online) return Promise.resolve(true);
    var task = state.canvasSaveChain.then(async function () {
      try {
        await window.YTCloud.updateProject(pid, { canvas: canvas });
        return true;
      } catch (error) {
        if (state.pid === pid) toast((error && error.message) || "分组保存失败，请稍后重试");
        return false;
      }
    });
    state.canvasSaveChain = task;
    return task;
  }

  async function finishCanvasChange(message, focusGroupId) {
    state.canvasRevision += 1;
    rebuildProjectGroups();
    if (focusGroupId) {
      var focusIndex = customGroupIndex(focusGroupId);
      if (focusIndex >= 0) {
        state.gi = focusIndex;
        openCanvasGroup(focusGroupId);
      }
    }
    if (state.gi >= state.project.groups.length) state.gi = Math.max(0, state.project.groups.length - 1);
    state.bi = 0;
    state.selBoards = {};
    state.folderSelected = null;
    renderAll();
    fit();
    var saved = await saveCanvasMeta();
    if (saved && message) toast(message);
  }

  function savedFigmaToken() {
    return storedText(FIGMA_TOKEN_KEY);
  }

  function uploadEls() {
    return {
      dialog: $("pjUploadDialog"),
      title: $("pjUploadTitle"),
      list: $("pjUploadList"),
      progress: $("pjUploadProgress"),
      bar: $("pjUploadBar"),
      status: $("pjUploadStatus"),
      error: $("pjUploadError"),
      start: $("pjUploadStart"),
      input: $("pjFileInput"),
      drop: $("pjDrop"),
      sub: $("pjUploadSub"),
      fileFoot: $("pjFileFoot"),
      help: $("pjFigHelp"),
      helpBody: $("pjFigHelpBody"),
      sample: $("pjUploadSample"),
      linkPanel: $("pjLinkPanel"),
      filePanel: $("pjFilePanel"),
      lanhuPanel: $("pjLanhuPanel"),
      pluginPanel: $("pjPluginPanel"),
      lanhuUrl: $("pjLanhuUrl"),
      lanhuCookie: $("pjLanhuCookie"),
      lanhuBadge: $("pjLanhuBadge"),
      lanhuClear: $("pjLanhuClear"),
      lanhuPaste: $("pjLanhuPaste"),
      lanhuCheck: $("pjLanhuCheck"),
      lanhuCheckState: $("pjLanhuCheckState"),
      lanhuDiffBtn: $("pjLanhuDiffBtn"),
      lanhuDiff: $("pjLanhuDiff"),
      lanhuDiffSummary: $("pjLanhuDiffSummary"),
      lanhuDiffList: $("pjLanhuDiffList"),
      url: $("pjFigmaUrl"),
      token: $("pjFigmaToken"),
      tokenBadge: $("pjTokenBadge"),
      tokenClear: $("pjTokenClear"),
      paste: $("pjLinkPaste"),
      hint: $("pjLinkHint")
    };
  }

  function currentFigmaToken() {
    var els = uploadEls();
    return ((els.token && els.token.value) || "").trim() || savedFigmaToken();
  }

  function renderTokenState() {
    var els = uploadEls();
    if (!els.token) return;
    var saved = Boolean(savedFigmaToken());
    els.tokenBadge.hidden = !saved;
    els.tokenClear.hidden = !saved;
    els.token.placeholder = saved && !els.token.value ? "已记住访问令牌，留空即可沿用" : "figd_…（只保存在这台电脑）";
  }

  function showImportError(message) {
    var els = uploadEls();
    els.error.hidden = false;
    els.error.textContent = message;
  }

  function linkInfo() {
    var els = uploadEls();
    var raw = ((els.url && els.url.value) || "").trim();
    if (!raw) return { raw: raw, error: "", link: null };
    if (!window.FIGURL) return { raw: raw, error: "Figma 导入组件还没有加载，请刷新页面", link: null };
    try {
      return { raw: raw, error: "", link: window.FIGURL.parseLink(raw) };
    } catch (error) {
      return { raw: raw, error: error.message, link: null };
    }
  }

  function renderLinkHint() {
    var els = uploadEls();
    if (!els.hint) return;
    var info = linkInfo();
    els.hint.classList.toggle("is-error", Boolean(info.error));
    if (!info.raw) {
      els.hint.textContent = "支持整个文件的链接；链接里带 node-id 时只导入那一张画板。";
    } else if (info.error) {
      els.hint.textContent = info.error;
    } else if (info.link.nodeId && !info.link.nodeIdPage) {
      els.hint.textContent = "将只导入选中的画板 " + info.link.nodeId + "（文件 " + info.link.key.slice(0, 8) + "…）";
    } else if (info.link.nodeIdPage) {
      els.hint.textContent = "链接选中的是 Figma 页面，将导入这一页的全部画板（文件 " + info.link.key.slice(0, 8) + "…）";
    } else {
      els.hint.textContent = "将导入整个文件，按 Figma 页面分组（文件 " + info.link.key.slice(0, 8) + "…）";
    }
    updateImportStart();
  }

  function updateImportStart() {
    var els = uploadEls();
    var cancel = $("pjUploadCancel");
    if (cancel) {
      var stopping = state.parsing && state.cancelImport;
      cancel.textContent = stopping ? "正在停止…" : (state.parsing ? "停止导入" : "取消");
      cancel.disabled = Boolean(stopping);
    }
    if (!els.start) return;
    if (state.parsing) {
      els.start.disabled = true;
      return;
    }
    if (state.uploadMode === "plugin") {
      els.start.disabled = true;
      return;
    }
    if (state.uploadMode === "link") {
      els.start.disabled = !linkInfo().link;
    } else if (state.uploadMode === "lanhu") {
      var cookie = ((els.lanhuCookie && els.lanhuCookie.value) || "").trim() || storedText(LANHU_COOKIE_KEY);
      var ready = Boolean((els.lanhuUrl && els.lanhuUrl.value.trim()) && cookie);
      var selected = state.lanhuSelected;
      if (selected) {
        var selectedCount = Object.keys(selected).filter(function (id) { return selected[id]; }).length;
        els.start.disabled = !ready || selectedCount === 0;
        els.start.textContent = selectedCount ? "导入选中 " + selectedCount + " 张" : "没有选中设计图";
      } else {
        els.start.disabled = !ready;
        els.start.textContent = "导入蓝湖项目";
      }
    } else {
      els.start.disabled = !state.uploadQueue.some(function (row) { return row.status === "wait"; });
    }
  }

  function setUploadMode(mode) {
    var els = uploadEls();
    state.uploadMode = mode === "file" ? "file" : mode === "lanhu" ? "lanhu" : mode === "plugin" ? "plugin" : "link";
    Array.prototype.forEach.call(document.querySelectorAll("[data-import-mode]"), function (button) {
      var active = button.getAttribute("data-import-mode") === state.uploadMode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (els.linkPanel) els.linkPanel.hidden = state.uploadMode !== "link";
    if (els.filePanel) els.filePanel.hidden = state.uploadMode !== "file";
    if (els.lanhuPanel) els.lanhuPanel.hidden = state.uploadMode !== "lanhu";
    if (els.pluginPanel) els.pluginPanel.hidden = state.uploadMode !== "plugin";
    if (els.sample) els.sample.hidden = state.uploadMode !== "file";
    if (els.start) {
      els.start.hidden = state.uploadMode === "plugin";
      els.start.textContent = state.uploadMode === "lanhu" ? "导入蓝湖项目"
        : state.uploadMode === "link" ? "从链接导入" : "开始解析";
    }
    if (els.title) {
      els.title.textContent = state.uploadMode === "lanhu" ? "导入蓝湖项目"
        : state.uploadMode === "link" ? "导入 Figma 设计稿"
          : state.uploadMode === "plugin" ? "插件上传" : "导入本地设计稿";
    }
    if (els.sub) {
      els.sub.textContent = state.uploadMode === "lanhu"
        ? "粘贴蓝湖项目链接，读取项目里的全部设计图；需要一次蓝湖 Cookie，只保存在本机。"
        : state.uploadMode === "link"
          ? "粘贴 Figma 文件链接、打开 .fig 文件，或使用 Figma 插件直接发送选中画板。"
          : state.uploadMode === "plugin"
            ? "用 Figma 或 Adobe XD 插件把选中画板直接发送到当前项目，需要项目 Token。"
            : "打开本地 Figma、Sketch、PSD、SVG 或图片，在浏览器里解析；连接云端后会同步到自己的服务器。";
    }
    els.error.hidden = true;
    els.progress.hidden = true;
    els.list.hidden = true;
    if (state.uploadMode === "file") renderUploadQueue();
    else updateImportStart();
  }

  function setHelpOpen(open) {
    var els = uploadEls();
    if (!els.help || !els.helpBody) return;
    els.help.setAttribute("aria-expanded", open ? "true" : "false");
    els.helpBody.hidden = !open;
  }

  function openUploadDialog() {
    if (!window.DI) {
      toast("上传组件还没有准备好，请刷新页面");
      return;
    }
    if (state.parsing) {
      toast("正在解析上一个文件，请稍等");
      return;
    }
    var els = uploadEls();
    /* Keep files restored from the previous session (and failed rows); drop
       rows that finished successfully. */
    state.uploadQueue = state.uploadQueue.filter(function (row) { return row.status !== "done"; });
    state.parsing = false;
    renderUploadQueue();
    els.progress.hidden = true;
    els.bar.style.width = "0%";
    els.error.hidden = true;
    els.drop.classList.remove("is-over");
    if (els.url) els.url.value = storedText(FIGMA_URL_KEY);
    if (els.token) els.token.value = "";
    if (els.lanhuCookie) els.lanhuCookie.value = "";
    state.lanhuDiff = null;
    state.lanhuSelected = null;
    renderLanhuDiff();
    renderTokenState();
    renderLanhuCookieState();
    setHelpOpen(false);
    setUploadMode("link");
    renderLinkHint();
    els.dialog.hidden = false;
    try { els.input.value = ""; } catch (error) { /* ignore */ }
    if (els.url) {
      try { els.url.focus({ preventScroll: true }); } catch (error) { /* ignore */ }
    }
  }

  function closeUploadDialog() {
    /* A Lanhu project import can run for minutes; the footer button becomes
       "停止导入" and asks the loop to stop instead of hiding the progress. */
    if (state.parsing && state.uploadMode === "lanhu") {
      state.cancelImport = true;
      var status = $("pjUploadStatus");
      if (status) status.textContent = "正在停止导入，已读取的设计图会保留…";
      updateImportStart();
      return;
    }
    $("pjUploadDialog").hidden = true;
    if ($("pjFileOver")) $("pjFileOver").hidden = true;
  }

  function uploadStateLabel(row) {
    if (row.status === "parsing") return "解析中…";
    if (row.status === "done") {
      var count = row.design ? row.design.artboards.length : 0;
      return "完成 · " + count + " 张画板";
    }
    if (row.status === "error") return row.message || "解析失败";
    if (row.status === "unsupported") return row.message || "不支持的格式";
    return "待解析";
  }

  function persistUploads() {
    if (!window.DI || !window.DI.saveUploads) return;
    window.DI.saveUploads(state.pid, state.uploadQueue).catch(function () {
      /* the queue still lives in this tab */
    });
  }

  async function restoreUploads(pid) {
    if (!window.DI || !window.DI.loadUploads) return;
    var rows = await window.DI.loadUploads(pid);
    if (!rows.length || state.pid !== pid || state.parsing || state.uploadQueue.length) return;
    state.uploadQueue = rows.map(function (row) {
      return Object.assign({}, row, { status: row.status === "error" ? "error" : "wait" });
    });
    renderUploadQueue();
    toast("有 " + rows.length + " 个上次未完成的文件，打开导入可继续");
  }

  function renderUploadQueue() {
    var els = uploadEls();
    if (!state.uploadQueue.length) {
      els.list.hidden = true;
      els.list.innerHTML = "";
      updateImportStart();
      return;
    }
    els.list.hidden = false;
    els.list.innerHTML = state.uploadQueue.map(function (row) {
      var stateClass = row.status === "done" ? " is-done" : row.status === "error" || row.status === "unsupported" ? " is-error" : "";
      return '<div class="pj-upload-row' + stateClass + '" data-upload-row="' + row.id + '">' +
        '<span class="pj-upload-file">' + esc(row.ext) + "</span>" +
        '<div class="pj-upload-row-main"><b>' + esc(row.name) + "</b><span>" + formatFileSize(row.size) + "</span></div>" +
        '<span class="pj-upload-row-state">' + esc(uploadStateLabel(row)) + "</span>" +
        (row.status === "error" && row.kind && row.kind !== "fig"
          ? '<button type="button" class="pj-upload-row-retry" data-upload-retry="' + row.id + '">重试</button>'
          : "") +
        (row.status === "wait" || row.status === "error" || row.status === "unsupported"
          ? '<button type="button" class="pj-upload-row-x" data-upload-remove="' + row.id + '" aria-label="移除">×</button>'
          : "") +
        "</div>";
    }).join("");
    updateImportStart();
  }

  function addUploadFiles(files) {
    var els = uploadEls();
    var added = 0;
    var list = Array.prototype.slice.call(files || []);
    if (list.length && state.uploadMode !== "file") setUploadMode("file");
    list.forEach(function (file) {
      var kind = window.DI ? window.DI.fileKind(file) : "";
      var rawExt = (file.name.split(".").pop() || "FILE").toUpperCase();
      var ext = rawExt === "SKETCH" ? "SK" : rawExt === "JPEG" ? "JPG" : rawExt === "FIGMA" ? "FIG" : rawExt.slice(0, 4);
      var row = {
        id: "u-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        file: file,
        name: file.name,
        size: file.size,
        kind: kind,
        ext: ext,
        status: "wait",
        message: ""
      };
      if (!kind) {
        row.status = "unsupported";
        row.message = "请上传 Figma / Sketch / PSD / SVG / PNG / JPG / WebP";
      } else if (file.size > 1024 * 1024 * 1024) {
        row.status = "error";
        row.message = "超过 1GB，无法处理";
      }
      state.uploadQueue.push(row);
      added += 1;
    });
    if (added) {
      els.error.hidden = true;
      renderUploadQueue();
      persistUploads();
    }
  }

  function setUploadProgress(done, total, text) {
    var els = uploadEls();
    els.progress.hidden = false;
    els.bar.style.width = (total ? Math.round((done / total) * 100) : 0) + "%";
    els.status.textContent = text;
  }

  /* The local cache was written before the cloud save, so the server
     updatedAt stamped onto these objects afterwards is not on disk yet.
     Re-merge just these designs to keep the next open from re-downloading
     content this browser already has. */
  function persistCloudStamps(pid, designs) {
    if (!window.DI || !window.DI.merge || !pid) return;
    window.DI.merge(pid, designs, []).catch(function () { /* cache write failed */ });
  }

  /* A multi-page import should land on the page with the most boards instead of
     the first page (which is often a one-board cover). Comments keep their real
     group/board keys because this only changes the selected page; it does not
     flatten or clone boards. */
  function selectRichestImportedGroup() {
    var imported = [];
    state.project.groups.forEach(function (group, gi) {
      if (group.imported && group.boards.length) {
        imported.push({ gi: gi, count: group.boards.length });
      }
    });
    if (!imported.length) return false;
    /* A one-board cover is a poor first impression, while a 50-board icon sheet
       becomes unreadably small. Prefer a representative page of 2–12 boards. */
    var pool = imported.filter(function (item) { return item.count >= 2 && item.count <= 12; });
    if (!pool.length) pool = imported.filter(function (item) { return item.count >= 2 && item.count <= 24; });
    if (!pool.length) pool = imported;
    pool.sort(function (a, b) { return b.count - a.count; });
    var best = pool[0].gi;
    state.gi = best;
    state.bi = 0;
    state.folderSelected = null;
    state.selBoards = {};
    state.openGroups = {};
    state.openGroups[best] = true;
    return true;
  }

  async function finishImportedDesigns(designs, options) {
    options = options || {};
    var importPid = state.pid;
    var oldDesigns = Object.keys(state.designs).map(function (id) { return state.designs[id]; });
    var replacedIds = {};
    /* Re-importing the same file/link must keep the existing design id:
       comments, slices and version history are keyed by it, and the cloud save
       upserts by id. A new id would leave a stale duplicate on the server. */
    designs.forEach(function (fresh) {
      var match = oldDesigns.filter(function (old) {
        if (!old || replacedIds[old.id]) return false;
        var sameLink = fresh.figma && old.figma && fresh.figma.key === old.figma.key &&
          (fresh.figma.nodeId || "") === (old.figma.nodeId || "");
        var sameFile = fresh.fileName && old.fileName &&
          String(fresh.fileName).toLowerCase() === String(old.fileName).toLowerCase();
        var sameLanhu = fresh.lanhu && old.lanhu && fresh.lanhu.projectId && fresh.lanhu.projectId === old.lanhu.projectId;
        return Boolean(sameLink || sameFile || sameLanhu);
      }).sort(function (a, b) {
        return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
      })[0];
      if (!match) return;
      replacedIds[match.id] = true;
      fresh.id = match.id;
      fresh.createdAt = match.createdAt || fresh.createdAt;
      (fresh.artboards || []).forEach(function (board, index) {
        board.id = fresh.id + "-a" + index;
      });
    });
    var existing = oldDesigns.filter(function (old) {
      return !designs.some(function (fresh) {
        var sameLink = fresh.figma && old.figma && fresh.figma.key === old.figma.key &&
          (fresh.figma.nodeId || "") === (old.figma.nodeId || "");
        var sameFile = fresh.fileName && old.fileName &&
          String(fresh.fileName).toLowerCase() === String(old.fileName).toLowerCase();
        var sameLanhu = fresh.lanhu && old.lanhu && fresh.lanhu.projectId && fresh.lanhu.projectId === old.lanhu.projectId;
        return sameLink || sameFile || sameLanhu;
      });
    });
    var existingIds = {};
    existing.forEach(function (design) { existingIds[design.id] = true; });
    var removeIds = Object.keys(state.designs).filter(function (id) { return !existingIds[id]; });
    var merged = existing.concat(designs);
    setUploadProgress(1, 1, "正在保存到本机…");
    var savedList = window.DI.merge ? await window.DI.merge(state.pid, designs, removeIds) : null;
    var saved = savedList !== null;
    if (savedList) merged = savedList;
    if (!savedList) saved = await window.DI.save(state.pid, merged);
    /* Push the parsed result so another machine can open the project without
       uploading and parsing the file again. Local storage stays the cache.
       A Lanhu project can be tens of MB, so that flow waits for the server
       instead of closing the dialog while the upload is still in flight. */
    var cloudTask = null;
    var cloudError = "";
    if (window.YTCloud && window.YTCloud.putDesigns) {
      cloudTask = window.YTCloud.putDesigns(state.pid, designs, function (done, total) {
        if (options.awaitCloud) {
          setUploadProgress(96, 100, "正在保存到云端 " + done + " / " + total + "…");
        }
      });
      cloudTask.catch(function () { /* local mode */ });
    }
    if (options.awaitCloud && cloudTask) {
      setUploadProgress(96, 100, "正在保存到云端，请保持页面打开…");
      try {
        var cloudResult = await cloudTask;
        if (cloudResult && cloudResult.failed) {
          cloudError = cloudResult.error || "服务端没有接受这份设计";
        } else if (cloudResult && cloudResult.saved) {
          persistCloudStamps(importPid, designs);
        }
      } catch (error) {
        cloudError = (error && error.message) || "网络错误";
      }
    } else if (cloudTask) {
      cloudTask.then(function (result) {
        if (result && result.failed) {
          var reason = result.error ? "：" + result.error : "";
          toast("设计已保存在本机，但蓝兔服务器没有保存成功" + reason +
            "。换一台电脑暂时看不到，请检查服务端 MAX_DESIGN_BYTES 或存储配置。");
        } else if (result && result.saved) {
          persistCloudStamps(importPid, designs);
        }
      }).catch(function () { /* local mode */ });
    }
    mergeDesigns(merged, { selectId: designs[0].id });
    if (window.Collab && state.collabReady) {
      designs.forEach(function (design) { window.Collab.announceDesign(design); });
      collabSnapshot(true);
    }
    $("pjUploadDialog").hidden = true;
    var boards = designs.reduce(function (sum, item) { return sum + item.artboards.length; }, 0);
    /* Any import with several boards (Figma link, .fig, Sketch, PSD or several
       files) lands on the canvas with all of them in view. Opening one board
       automatically made the rest look missing. A single board still opens
       annotation directly. */
    if (boards > 1) {
      if (state.specMode) setSpecMode(false, { silent: true });
      selectRichestImportedGroup();
      rememberCurrentBoard();
      renderTree();
      renderCanvas();
      fit();
    } else {
      setSpecMode(true, { tab: "props", silent: true });
    }
    if (window.innerWidth < 768) $("pjSpec").classList.remove("is-collapsed");
    var label = options.label || "解析完成";
    if (saved === false) {
      toast(label + " · " + boards + " 张画板，但浏览器存储空间不足，刷新后可能丢失");
    } else if (cloudError) {
      toast(label + " · " + boards + " 张画板已保存在本机；云端未保存（" + cloudError +
        "），换台电脑暂时看不到，请检查服务端 MAX_DESIGN_BYTES 或存储配置");
    } else if (options.awaitCloud && window.YTCloud && window.YTCloud.status && window.YTCloud.status().online) {
      toast(label + " · " + boards + " 张画板，已保存在本机和云端，刷新或换台电脑都能打开");
    } else if (cloudTask && window.YTCloud && window.YTCloud.status && window.YTCloud.status().online) {
      toast(label + " · " + boards + " 张画板已保存在本机，正在同步到云端");
    } else {
      toast(label + " · " + boards + " 张画板，已保存在本机，刷新或重开浏览器后仍在");
    }
  }

  async function parseFigmaLink() {
    if (state.parsing) return;
    var els = uploadEls();
    var info = linkInfo();
    if (!info.link) {
      showImportError(info.error || "请先粘贴 Figma 文件链接");
      if (els.url) els.url.focus();
      return;
    }
    var token = currentFigmaToken();
    if (!token) {
      renderTokenState();
      showImportError("请先填写一次 Figma 访问令牌，再导入链接。令牌只保存在这台电脑。");
      if (els.token) els.token.focus();
      return;
    }
    state.parsing = true;
    updateImportStart();
    els.error.hidden = true;
    els.progress.hidden = false;
    setUploadProgress(0, 100, "正在连接 Figma…");
    try {
      var design = await window.DI.parseFigmaUrl(info.raw, token, function (step, fraction) {
        setUploadProgress(Math.round((Number(fraction) || 0) * 100), 100, step || "正在读取 Figma 文件…");
      });
      design.projectId = state.pid;
      storeText(FIGMA_TOKEN_KEY, (els.token && els.token.value || "").trim() || token);
      storeText(FIGMA_URL_KEY, info.raw);
      state.parsing = false;
      renderTokenState();
      await finishImportedDesigns([design], { label: "Figma 链接导入完成" });
    } catch (error) {
      state.parsing = false;
      els.progress.hidden = true;
      updateImportStart();
      var message = (error && error.message) || "导入失败，请稍后重试";
      showImportError(message);
      if (/令牌|token/i.test(message) && els.token) els.token.focus();
    }
  }

  function savedLanhuCookie() {
    return storedText(LANHU_COOKIE_KEY);
  }

  function renderLanhuCookieState() {
    var els = uploadEls();
    if (!els.lanhuCookie) return;
    var saved = Boolean(savedLanhuCookie());
    if (els.lanhuBadge) els.lanhuBadge.hidden = !saved;
    if (els.lanhuClear) els.lanhuClear.hidden = !saved;
    els.lanhuCookie.placeholder = saved && !els.lanhuCookie.value
      ? "已记住 Cookie，留空即可沿用"
      : "从开发者工具 Network 里复制整段 Cookie";
  }

  /* Lanhu shows the same q90 WebP cover in its own viewer. Keep those bytes
     instead of re-encoding them in a canvas, which softened small text. */
  async function imageSizeOfBlob(blob) {
    try {
      var bitmap = await createImageBitmap(blob);
      var size = { width: bitmap.width, height: bitmap.height };
      if (bitmap.close) bitmap.close();
      return size;
    } catch (error) {
      return { width: 0, height: 0 };
    }
  }

  async function lanhuPreviewImage(imageUrl, cookie) {
    if (!imageUrl) return { src: "", width: 0, height: 0 };
    try {
      var webp = await window.YTCloud.lanhuImage(imageUrl, cookie, "cover");
      if (webp && /^image\//.test(webp.type || "")) {
        var direct = await window.LANHU.blobDataUrl(webp);
        if (direct) {
          var size = await imageSizeOfBlob(webp);
          return { src: direct, width: size.width, height: size.height };
        }
      }
    } catch (error) {
      /* fall back to the original picture below */
    }
    var raw = await window.YTCloud.lanhuImage(imageUrl, cookie);
    var fallback = await window.LANHU.imageDataUrl(raw, 4096);
    var rawSize = await imageSizeOfBlob(raw);
    return { src: fallback, width: rawSize.width, height: rawSize.height };
  }

  /* Blue Lake imports made before the q90 pipeline have either no board
     picture at all or the soft re-encoded one. Upgrade them in place from the
     project list, without asking for a full schema re-import. */
  var lanhuPreviewBusy = {};

  function needsLanhuPreviewRefresh(design) {
    if (!design || design.format !== "lanhu" || !design.lanhu || !design.lanhu.projectId) return false;
    if (Number(design.lanhu.parserVersion) >= 3) return false;
    if (design.__lanhuPreviewSkip && Date.now() - design.__lanhuPreviewSkip < 120000) return false;
    return (design.artboards || []).length > 0;
  }

  function scheduleLanhuPreviewRefresh() {
    if (state.parsing) return;
    Object.keys(state.designs).forEach(function (id) {
      var design = state.designs[id];
      ensureLanhuPreviewUrls(design);
      if (!needsLanhuPreviewRefresh(design) || lanhuPreviewBusy[id]) return;
      lanhuPreviewBusy[id] = true;
      window.setTimeout(function () {
        refreshLanhuPreviews(design).catch(function () {
          design.__lanhuPreviewSkip = Date.now();
        }).then(function () {
          lanhuPreviewBusy[id] = false;
        });
      }, 1200);
    });
  }

  /* Older imports kept only the q90 cover. The board address is enough to
     fetch the untouched PNG later, so recover it once from the project list
     and store it on the board (a short string). */
  var lanhuUrlBusy = {};

  function designNeedsPreviewUrls(design) {
    if (!design || design.format !== "lanhu" || !design.lanhu || !design.lanhu.projectId) return false;
    if (design.__lanhuUrlTried && Date.now() - design.__lanhuUrlTried < 300000) return false;
    return (design.artboards || []).some(function (board) {
      return board && board.previewSrc && !board.previewUrl;
    });
  }

  function ensureLanhuPreviewUrls(design) {
    if (lanhuUrlBusy[design.id] || !designNeedsPreviewUrls(design)) return;
    var cookie = savedLanhuCookie();
    if (!cookie) return;
    design.__lanhuUrlTried = Date.now();
    lanhuUrlBusy[design.id] = true;
    var teamId = design.lanhu.teamId || "";
    var url = "https://lanhuapp.com/web/#/item/project/stage?tid=" + encodeURIComponent(teamId) +
      "&pid=" + encodeURIComponent(design.lanhu.projectId);
    window.YTCloud.lanhuProject(url, cookie).then(function (payload) {
      var list = (payload && payload.designs) || [];
      var byName = {};
      list.forEach(function (item) {
        if (!item || !item.name || !item.url) return;
        if (byName[item.name] === undefined) byName[item.name] = item;
        else byName[item.name] = null;
      });
      (design.artboards || []).forEach(function (board, index) {
        if (!board || board.previewUrl) return;
        /* The project list and the artboards came from the same ordered
           response; use the name first and the position only when the name is
           unique and still matches. */
        var item = byName[board.name];
        if (!item && list[index] && list[index].name === board.name) item = list[index];
        if (item) {
          board.previewUrl = item.url;
          if (!board.lanhuId) board.lanhuId = item.id;
        }
      });
      if (state.specMode) window.setTimeout(scheduleLanhuHdPreview, 120);
    }).catch(function () {
      /* Keep the timestamp so a failing list is retried in a few minutes. */
    }).then(function () {
      lanhuUrlBusy[design.id] = false;
    });
  }

  /* The annotation page opens with the q90 cover (fast, also used everywhere
     else). At once fetch the untouched PNG for the active board and swap it in:
     Blue Lake's own viewer shows that PNG, and at 100% it is pixel-for-pixel. */
  var lanhuHdOrder = [];
  var lanhuHdBusy = {};

  function scheduleLanhuHdPreview() {
    if (!state.specMode) return;
    var found = activeLanhuArtboard();
    if (!found) return;
    var board = found.board;
    if (!board || !board.previewSrc || board.__hdPreview || !board.previewUrl) return;
    var key = found.design.id + ":" + found.active.artIndex;
    if (lanhuHdBusy[key]) return;
    var cookie = savedLanhuCookie();
    if (!cookie) return;
    lanhuHdBusy[key] = true;
    window.YTCloud.lanhuImage(board.previewUrl, cookie).then(function (blob) {
      if (!blob) return "";
      return URL.createObjectURL(blob);
    }).then(function (src) {
      lanhuHdBusy[key] = false;
      if (!src) return;
      if (board.__hdRevoke) board.__hdRevoke();
      if (!board.__q90Preview) board.__q90Preview = board.previewSrc;
      board.previewSrc = src;
      board.__hdRevoke = function () { URL.revokeObjectURL(src); };
      board.__hdPreview = true;
      delete lanhuPreviewImages[board.id];
      if (!state.__lanhuHdHint) {
        state.__lanhuHdHint = true;
        toast("已加载蓝湖原图：100% 和蓝湖网页一致");
      }
      lanhuHdOrder.push(board);
      while (lanhuHdOrder.length > 2) {
        var old = lanhuHdOrder.shift();
        if (old && old !== board && old.__q90Preview) {
          if (old.__hdRevoke) old.__hdRevoke();
          old.previewSrc = old.__q90Preview;
          delete old.__hdPreview;
          delete old.__q90Preview;
          delete old.__hdRevoke;
        }
      }
      if (state.specMode && activeLanhuBoard() === board) {
        renderCanvas();
        applyTransform();
      }
    }).catch(function () {
      lanhuHdBusy[key] = false;
      if (!state.__lanhuHdErrorHint) {
        state.__lanhuHdErrorHint = true;
        toast("蓝湖原图没有加载成功，当前显示的是压缩预览");
      }
    });
  }

  async function refreshLanhuPreviews(design) {
    var cookie = savedLanhuCookie();
    if (!cookie) {
      if (!design.__lanhuPreviewHint) {
        design.__lanhuPreviewHint = true;
        toast("这份蓝湖设计稿是旧版导入，填写一次蓝湖 Cookie 后可自动补齐清晰预览");
      }
      design.__lanhuPreviewSkip = Date.now();
      return;
    }
    var teamId = design.lanhu.teamId || "";
    var url = "https://lanhuapp.com/web/#/item/project/stage?tid=" + encodeURIComponent(teamId) +
      "&pid=" + encodeURIComponent(design.lanhu.projectId);
    var payload;
    try {
      payload = await window.YTCloud.lanhuProject(url, cookie);
    } catch (error) {
      design.__lanhuPreviewSkip = Date.now();
      toast("补齐蓝湖预览失败：" + ((error && error.message) || "Cookie 可能已过期") + "，可重新导入一次");
      return;
    }
    var list = (payload && payload.designs) || [];
    if (!list.length) {
      design.__lanhuPreviewSkip = Date.now();
      return;
    }
    var byName = {};
    list.forEach(function (meta) { (byName[meta.name] = byName[meta.name] || []).push(meta); });
    var used = {};
    var todo = [];
    (design.artboards || []).forEach(function (board, index) {
      var same = byName[board.name] || [];
      var at = used[board.name] || 0;
      var meta = same[at] || list[index] || null;
      used[board.name] = at + 1;
      if (meta && meta.url) todo.push({ board: board, meta: meta });
    });
    if (!todo.length) {
      design.lanhu.parserVersion = 3;
      return;
    }
    toast("正在从蓝湖补齐 " + todo.length + " 张预览图，完成后自动变清晰");
    var changed = 0;
    for (var i = 0; i < todo.length; i += 1) {
      var item = todo[i];
      try {
        var preview = await lanhuPreviewImage(item.meta.url, cookie);
        if (preview && preview.src) {
          item.board.previewSrc = preview.src;
          item.board.previewUrl = item.meta.url || item.board.previewUrl || "";
          item.board.previewWidth = preview.width;
          item.board.previewHeight = preview.height;
          item.board.lanhuId = item.meta.id;
          if (!item.board.name || item.board.name === "设计图 " + (i + 1)) item.board.name = item.meta.name;
          changed += 1;
        }
      } catch (error) {
        /* keep the old picture for this board */
      }
      if ((i + 1) % 10 === 0) toast("蓝湖预览补齐 " + (i + 1) + " / " + todo.length + "…");
      await new Promise(function (resolve) { setTimeout(resolve, 200); });
    }
    if (!changed) {
      design.__lanhuPreviewSkip = Date.now();
      toast("没有读到新的预览图，请检查蓝湖 Cookie 是否过期");
      return;
    }
    design.lanhu.parserVersion = 3;
    /* This design no longer needs the "old parser / re-upload" banner: its
       previews are now the q90 ones and its layer tree is unchanged. */
    if (window.DI && window.DI.parserVersion) design.parserVersion = window.DI.parserVersion;
    state.clarityLimit = canvasClarityLimit();
    renderCanvas();
    var limit = clarityZoomLimit();
    if (state.zoom > limit) {
      state.zoom = limit;
      toast("预览图已补齐，缩放按原图清晰度调整到 " + Math.round(limit * 100) + "%");
    }
    applyTransform();
    try {
      await window.DI.save(state.pid, Object.keys(state.designs).map(function (id) { return state.designs[id]; }));
    } catch (error) { /* browser storage full */ }
    if (window.YTCloud && window.YTCloud.putDesigns) {
      window.YTCloud.putDesigns(state.pid, [design]).catch(function () { /* local mode */ });
    }
    upgradeStaleDesigns(Object.keys(state.designs).map(function (id) { return state.designs[id]; }), state.pid);
    toast("蓝湖预览图已补齐，共 " + changed + " 张");
  }

  /* A partial Lanhu re-import (selected changed boards) must keep the boards
     that were not selected. Merge into the existing Lanhu design and keep its
     id, so the normal same-project replacement updates it in place. */
  function mergeLanhuDesign(fresh) {
    if (!fresh || !fresh.lanhu || !fresh.lanhu.projectId) return fresh;
    var existing = Object.keys(state.designs || {})
      .map(function (id) { return state.designs[id]; })
      .filter(function (design) {
        return design && design.lanhu &&
          String(design.lanhu.projectId || "") === String(fresh.lanhu.projectId || "");
      })[0];
    if (!existing) return fresh;
    var boards = (existing.artboards || []).slice();
    (fresh.artboards || []).forEach(function (next) {
      var index = -1;
      for (var i = 0; i < boards.length; i += 1) {
        var old = boards[i];
        if ((next.lanhuId && old.lanhuId && String(next.lanhuId) === String(old.lanhuId)) ||
          (!next.lanhuId && next.name && old.name === next.name)) {
          index = i;
          break;
        }
      }
      if (index > -1) boards[index] = next;
      else boards.push(next);
    });
    return Object.assign({}, existing, fresh, {
      id: existing.id,
      name: existing.name || fresh.name,
      createdAt: existing.createdAt,
      artboards: boards,
      warnings: existing.warnings || fresh.warnings || ""
    });
  }

  async function parseLanhuProject() {
    if (state.parsing) return;
    var els = uploadEls();
    var url = (els.lanhuUrl && els.lanhuUrl.value || "").trim();
    var cookie = ((els.lanhuCookie && els.lanhuCookie.value) || "").trim() || savedLanhuCookie();
    try {
      window.LANHU.parseLink(url);
    } catch (error) {
      showImportError(error.message);
      if (els.lanhuUrl) els.lanhuUrl.focus();
      return;
    }
    if (!cookie) {
      showImportError("请先填写一次蓝湖 Cookie。登录 lanhuapp.com 后从开发者工具任意请求里复制整段 Cookie。");
      if (els.lanhuCookie) els.lanhuCookie.focus();
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      showImportError("导入蓝湖项目需要连接服务端并登录；离线模式只能导入本地文件。");
      return;
    }
    state.parsing = true;
    state.cancelImport = false;
    updateImportStart();
    els.error.hidden = true;
    els.progress.hidden = false;
    setUploadProgress(2, 100, "正在读取蓝湖项目…");
    var startedAt = Date.now();
    function clock(seconds) {
      var total = Math.max(0, Math.round(seconds));
      var minutes = Math.floor(total / 60);
      var rest = total % 60;
      return minutes + ":" + (rest < 10 ? "0" : "") + rest;
    }
    function progressLine(done, total, text) {
      var elapsed = (Date.now() - startedAt) / 1000;
      var suffix = "已用 " + clock(elapsed);
      if (done > 0 && done < total) suffix += " · 预计还需 " + clock(elapsed / done * (total - done));
      return text + " · " + suffix;
    }
    function checkCancel() {
      if (!state.cancelImport) return;
      var canceled = new Error("已取消导入");
      canceled.canceled = true;
      throw canceled;
    }
    try {
      var payload = await window.YTCloud.lanhuProject(url, cookie);
      checkCancel();
      var allDesigns = (payload.designs || []);
      var designs = state.lanhuSelected
        ? allDesigns.filter(function (item) { return state.lanhuSelected[item.id]; })
        : allDesigns;
      if (!designs.length) {
        throw new Error(state.lanhuSelected ? "没有选中要导入的设计图；请检查差异后勾选" : "这个蓝湖项目里还没有设计图");
      }
      if (payload.truncated) toast("项目里还有 " + payload.truncated + " 张设计图，超出单次导入上限，本次只导入前 " + allDesigns.length + " 张");
      /* The preview pictures are nearly all of a design's size: stop before the design
         would grow past what can be saved. A partial re-import keeps the boards that
         were not picked, so theirs count too. */
      var pictureBudget = (window.LANHU.importBudget && window.LANHU.importBudget()) || 96 * 1024 * 1024;
      var pictureChars = 0;
      var held = 0;
      if (state.lanhuSelected) {
        Object.keys(state.designs || {}).forEach(function (designId) {
          var known = state.designs[designId];
          if (!known || !known.lanhu || String(known.lanhu.projectId || "") !== String((payload.project || {}).id || "")) return;
          (known.artboards || []).forEach(function (board) { pictureChars += String(board.previewSrc || "").length; });
        });
      }
      storeText(LANHU_COOKIE_KEY, cookie);
      renderLanhuCookieState();
      var prepared = [];
      var retryRows = [];
      var missing = 0;
      var previewError = "";

      /* One throttled board must not throw away the whole project, and a
         board that failed once is retried at the end after the WAF cools. */
      async function readBoard(meta) {
        checkCancel();
        var detail = null;
        var failure = "";
        try {
          detail = await window.YTCloud.lanhuDesign(url, cookie, meta.id);
        } catch (error) {
          failure = (error && error.message) || "读取失败";
        }
        checkCancel();
        var image = "";
        var previewSize = { width: 0, height: 0 };
        var imageUrl = meta.url || (detail && detail.imageUrl) || "";
        if (imageUrl) {
          try {
            var preview = await lanhuPreviewImage(imageUrl, cookie);
            image = preview.src;
            previewSize = { width: preview.width, height: preview.height };
          } catch (error) {
            if (!previewError) previewError = (error && error.message) || "预览图读取失败";
            image = "";
          }
        }
        checkCancel();
        return {
          meta: {
            id: meta.id,
            name: meta.name,
            width: meta.width,
            height: meta.height,
            page: payload.project.name,
            updatedAt: meta.updatedAt || "",
            sectorId: meta.sectorId || "",
            sectorName: meta.sectorName || "",
            sectorParentId: meta.sectorParentId || "",
            sectorOrder: Number(meta.sectorOrder || 0)
          },
          schema: (detail && detail.schema) || null,
          image: image,
          previewUrl: imageUrl,
          imageWidth: previewSize.width,
          imageHeight: previewSize.height,
          error: failure
        };
      }

      for (var i = 0; i < designs.length; i += 1) {
        var meta = designs[i];
        if (pictureChars >= pictureBudget) {
          held = designs.length - i;
          break;
        }
        setUploadProgress(4 + Math.round(i / designs.length * 82), 100,
          progressLine(i, designs.length, "正在读取「" + (meta.name || "设计图") + "」 " + (i + 1) + " / " + designs.length));
        var row = await readBoard(meta);
        pictureChars += String(row.image || "").length;
        if (!row.image) missing += 1;
        if (row.error) retryRows.push({ index: prepared.length, meta: meta, reason: row.error });
        prepared.push(row);
        await new Promise(function (resolve) { setTimeout(resolve, 320); });
      }

      if (retryRows.length) {
        var retryDone = 0;
        for (var r = 0; r < retryRows.length; r += 1) {
          checkCancel();
          var retry = retryRows[r];
          setUploadProgress(86, 100, progressLine(designs.length + retryDone, designs.length + retryRows.length,
            "正在重试「" + (retry.meta.name || "设计图") + "」 " + (r + 1) + " / " + retryRows.length));
          await new Promise(function (resolve) { setTimeout(resolve, 1600); });
          checkCancel();
          try {
            var again = await window.YTCloud.lanhuDesign(url, cookie, retry.meta.id);
            prepared[retry.index].schema = (again && again.schema) || null;
            prepared[retry.index].error = "";
          } catch (error) {
            retry.reason = (error && error.message) || retry.reason;
          }
          retryDone += 1;
        }
      }

      var failed = retryRows.filter(function (item) { return prepared[item.index].error; });
      if (failed.length >= designs.length) {
        throw new Error("这一轮没有读到任何设计图图层：" + (failed[0] && failed[0].reason));
      }
      setUploadProgress(92, 100, "正在整理 " + prepared.length + " 张画板…");
      var design = window.LANHU.toDesign(payload.project, prepared.map(function (item) {
        return {
          meta: item.meta, schema: item.schema, image: item.image,
          previewUrl: item.previewUrl,
          imageWidth: item.imageWidth, imageHeight: item.imageHeight
        };
      }), { url: url, sectors: payload.sectors || [] });
      if (held) {
        design.warnings += "；设计稿体积已达上限，还有 " + held + " 张设计图未导入";
        toast("设计稿体积已达上限，还有 " + held + " 张设计图未导入");
      }
      if (missing) design.warnings += "；" + missing + " 张设计图没有取到预览图" +
        (previewError ? "（" + previewError + "）" : "");
      if (failed.length) design.warnings += "；" + failed.length + " 张图层读取失败，只保留了预览：" +
        failed.slice(0, 3).map(function (item) { return (item.meta.name || "未命名") + "（" + item.reason + "）"; }).join("、") +
        (failed.length > 3 ? " 等" : "");
      if (state.lanhuSelected) design = mergeLanhuDesign(design);
      design.projectId = state.pid;
      state.parsing = false;
      state.cancelImport = false;
      updateImportStart();
      await finishImportedDesigns([design], {
        label: "蓝湖项目导入完成，用时 " + clock((Date.now() - startedAt) / 1000),
        awaitCloud: true
      });
    } catch (error) {
      state.parsing = false;
      state.cancelImport = false;
      els.progress.hidden = true;
      updateImportStart();
      if (error && error.canceled) {
        closeUploadDialog();
        toast("已取消导入，现有设计没有改动");
        return;
      }
      var message = (error && error.message) || "导入失败，请稍后重试";
      showImportError(message);
      if (/Cookie|登录/i.test(message) && els.lanhuCookie) els.lanhuCookie.focus();
    }
  }

  function renderLanhuDiff() {
    var els = uploadEls();
    if (!els.lanhuDiff) return;
    var diff = state.lanhuDiff;
    if (!diff) {
      els.lanhuDiff.hidden = true;
      if (els.lanhuDiffList) els.lanhuDiffList.innerHTML = "";
      if (els.lanhuDiffSummary) els.lanhuDiffSummary.textContent = "";
      return;
    }
    els.lanhuDiff.hidden = false;
    var counts = diff.counts || {};
    if (els.lanhuDiffSummary) {
      els.lanhuDiffSummary.textContent = "新增 " + (counts.new || 0) + " · 变化 " + (counts.changed || 0) +
        " · 未变 " + (counts.same || 0) + (counts.missing ? " · 蓝湖已删除 " + counts.missing : "");
    }
    if (!els.lanhuDiffList) return;
    var rows = (diff.items || []).map(function (item) {
      var checked = state.lanhuSelected && state.lanhuSelected[item.id] ? " checked" : "";
      var label = item.status === "new" ? "新增" : item.status === "changed" ? "变化" : "未变";
      return '<label class="pj-lanhu-row is-' + item.status + '">' +
        '<input type="checkbox" data-lanhu-id="' + esc(item.id) + '"' + checked + '>' +
        '<span class="pj-lanhu-name">' + esc(item.name) + '</span>' +
        '<span class="pj-lanhu-size">' + item.width + "×" + item.height + '</span>' +
        '<span class="pj-lanhu-badge">' + label + '</span>' +
        (item.existing && item.status === "changed"
          ? '<span class="pj-lanhu-old">原 ' + item.existing.width + "×" + item.existing.height + '</span>'
          : '') +
        '</label>';
    });
    if (diff.missing && diff.missing.length) {
      rows.push('<div class="pj-lanhu-missing">蓝湖已删除：' +
        diff.missing.map(function (item) { return esc(item.name); }).join("、") + '</div>');
    }
    els.lanhuDiffList.innerHTML = rows.join("");
    updateImportStart();
  }

  async function diffLanhuProject() {
    var els = uploadEls();
    var url = (els.lanhuUrl && els.lanhuUrl.value || "").trim();
    var cookie = ((els.lanhuCookie && els.lanhuCookie.value) || "").trim() || savedLanhuCookie();
    try {
      window.LANHU.parseLink(url);
    } catch (error) {
      showImportError(error.message);
      return;
    }
    if (!cookie) {
      showImportError("请先粘贴蓝湖 Cookie 再检查差异");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      showImportError("需要连接服务端并登录后才能检查差异");
      return;
    }
    if (els.lanhuDiffBtn) els.lanhuDiffBtn.disabled = true;
    if (els.lanhuCheckState) els.lanhuCheckState.textContent = "正在读取项目并对比…";
    try {
      var payload = await window.YTCloud.lanhuProject(url, cookie);
      storeText(LANHU_COOKIE_KEY, cookie);
      renderLanhuCookieState();
      var existing = [];
      Object.keys(state.designs || {}).forEach(function (designId) {
        var design = state.designs[designId];
        if (!design || !design.artboards) return;
        var sameProject = design.lanhu && String(design.lanhu.projectId || "") === String(payload.project.id);
        if (!sameProject && design.format !== "lanhu") return;
        design.artboards.forEach(function (board) {
          existing.push({ designId: design.id, designName: design.name, board: board });
        });
      });
      var diff = window.LANHU.diffProject(payload.project, payload.designs || [], existing);
      state.lanhuDiff = diff;
      state.lanhuSelected = {};
      diff.items.forEach(function (item) {
        if (item.status !== "same") state.lanhuSelected[item.id] = true;
      });
      renderLanhuDiff();
      var counts = diff.counts;
      var text = "对比完成：新增 " + counts.new + " · 变化 " + counts.changed +
        " · 未变 " + counts.same + (counts.missing ? " · 蓝湖已删除 " + counts.missing : "");
      if (els.lanhuCheckState) els.lanhuCheckState.textContent = text;
      toast(text);
    } catch (error) {
      if (els.lanhuCheckState) els.lanhuCheckState.textContent = "";
      showImportError((error && error.message) || "检查差异失败");
    } finally {
      if (els.lanhuDiffBtn) els.lanhuDiffBtn.disabled = false;
    }
  }

  async function checkLanhuProject() {
    var els = uploadEls();
    var url = (els.lanhuUrl && els.lanhuUrl.value || "").trim();
    var cookie = ((els.lanhuCookie && els.lanhuCookie.value) || "").trim() || savedLanhuCookie();
    try {
      window.LANHU.parseLink(url);
    } catch (error) {
      showImportError(error.message);
      return;
    }
    if (!cookie) {
      showImportError("请先粘贴蓝湖 Cookie 再测试连接");
      return;
    }
    if (!window.YTCloud || !window.YTCloud.status().online) {
      showImportError("需要连接服务端并登录后才能读取蓝湖项目");
      return;
    }
    if (els.lanhuCheckState) els.lanhuCheckState.textContent = "正在连接…";
    try {
      var payload = await window.YTCloud.lanhuProject(url, cookie);
      storeText(LANHU_COOKIE_KEY, cookie);
      renderLanhuCookieState();
      scheduleLanhuPreviewRefresh();
      var message = "连接成功：项目「" + payload.project.name + "」，" + payload.designs.length + " 张设计图";
      if (els.lanhuCheckState) els.lanhuCheckState.textContent = message;
      toast(message);
    } catch (error) {
      if (els.lanhuCheckState) els.lanhuCheckState.textContent = "";
      showImportError((error && error.message) || "连接失败");
    }
  }

  async function parseUploads() {
    if (state.parsing || !window.DI) return;
    var pending = state.uploadQueue.filter(function (row) { return row.status === "wait"; });
    if (!pending.length) return;
    var els = uploadEls();
    state.parsing = true;
    els.error.hidden = true;
    els.start.disabled = true;
    renderUploadQueue();

    var doneCount = 0;
    var designs = [];
    for (var i = 0; i < pending.length; i += 1) {
      var row = pending[i];
      row.status = "parsing";
      renderUploadQueue();
      setUploadProgress(doneCount, pending.length, "正在解析 " + row.name + "…");
      try {
        var design = await window.DI.parseFile(row.file, function (step, fraction) {
          setUploadProgress(doneCount + (Number(fraction) || 0), pending.length, step + " · " + row.name);
        });
        design.projectId = state.pid;
        row.status = "done";
        row.design = design;
        designs.push(design);
        if (window.DI.saveSource) {
          window.DI.saveSource(state.pid, design, row.file).catch(function () { /* source copy is optional */ });
        }
        if (window.YTCloud) {
          window.YTCloud.uploadFile(state.pid, row.file, design).then(function (info) {
            if (!info) return;
            row.cloudFile = info;
            refreshCloudRestore();
          }).catch(function () { /* the local copy stays usable offline */ });
        }
      } catch (error) {
        row.status = "error";
        row.message = (error && error.message) || "解析失败";
      }
      doneCount += 1;
      renderUploadQueue();
      persistUploads();
      setUploadProgress(doneCount, pending.length, "已处理 " + doneCount + " / " + pending.length + " 个文件");
    }

    state.parsing = false;
    if (!designs.length) {
      els.error.hidden = false;
      els.error.textContent = "没有文件解析成功。请确认文件是有效的 Sketch、PSD、SVG 或图片后重试。";
      renderUploadQueue();
      return;
    }
    /* On a cloud project, keep the upload dialog open until the parsed design
       actually reaches the server; closing the tab must not lose the sync. */
    var cloudOnline = Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online);
    await finishImportedDesigns(designs, { awaitCloud: cloudOnline });
    persistUploads();
  }

  function refreshCloudRestore(options) {
    options = options || {};
    var button = $("pjEmptyCloud");
    if (!button) return;
    if (!window.YTCloud || !window.YTCloud.status().online) {
      button.hidden = true;
      return;
    }
    var pid = state.pid;
    state.cloudAutoRestored = state.cloudAutoRestored || {};
    window.YTCloud.listFiles(pid).then(function (files) {
      if (state.pid !== pid) return;
      button.hidden = !files.length;
      button.disabled = false;
      button.textContent = files.length ? "从云端载入 " + files.length + " 个文件" : "从云端载入";
      var total = files.reduce(function (sum, item) { return sum + (item.size || 0); }, 0);
      if (options.auto && files.length && !state.cloudAutoRestored[pid] && total <= 64 * 1024 * 1024) {
        state.cloudAutoRestored[pid] = true;
        restoreCloudFiles();
      }
    }).catch(function () {
      button.hidden = true;
    });
  }

  async function restoreCloudFiles() {
    if (!window.YTCloud) return;
    var button = $("pjEmptyCloud");
    var pid = state.pid;
    if (button) {
      button.disabled = true;
      button.textContent = "正在读取云端文件…";
    }
    try {
      var files = await window.YTCloud.listFiles(pid);
      if (!files.length) {
        toast("云端还没有这个项目的文件");
        return;
      }
      var downloads = [];
      for (var i = 0; i < files.length; i += 1) {
        if (button) button.textContent = "正在下载 " + (i + 1) + " / " + files.length + "…";
        try {
          downloads.push(await window.YTCloud.downloadFile(files[i]));
        } catch (error) {
          /* try the remaining files */
        }
      }
      if (!downloads.length) {
        toast("云端文件下载失败，请检查服务端存储配置");
        return;
      }
      openUploadDialog();
      addUploadFiles(downloads);
      await parseUploads();
    } catch (error) {
      toast((error && error.message) || "从云端载入失败");
    } finally {
      if (button) button.disabled = false;
      refreshCloudRestore();
    }
  }

  async function useSampleUpload() {
    if (!window.DI) return;
    setUploadMode("file");
    try {
      var file = window.DI.sampleFile();
      state.uploadQueue = [{
        id: "sample-" + Date.now(),
        file: file,
        name: file.name,
        size: file.size,
        kind: "svg",
        ext: "SVG",
        status: "wait",
        message: ""
      }];
      renderUploadQueue();
      await parseUploads();
    } catch (error) {
      toast((error && error.message) || "示例设计稿加载失败");
    }
  }

  function downloadTextFile(text, filename, type) {
    specTriggerDownload(new Blob([text], { type: type || "text/plain;charset=utf-8" }), filename);
  }

  function handoffScreen() {
    return specScreen();
  }

  function handoffExportJson() {
    if (!window.DI) return;
    var screen = handoffScreen();
    var tokens = state.handoffTokens || handoffTokens(screen);
    var designId = screen && screen.getAttribute("data-design");
    var design = designId ? state.designs[designId] : null;
    var name = (screen && screen.getAttribute("data-spec-name")) || "画板";
    var spec = window.DI.specJson(tokens, name);
    if (design) spec.fileName = design.fileName;
    downloadTextFile(JSON.stringify(spec, null, 2), name.replace(/[\\/:*?"<>|\s]+/g, "-") + "-spec.json", "application/json");
    toast("标注 JSON 已下载");
  }

  function handoffExportZip() {
    if (!window.DI) return;
    var screen = handoffScreen();
    var designId = screen && screen.getAttribute("data-design");
    var design = designId ? state.designs[designId] : null;
    if (!design) {
      toast("示例画板请在上方「代码」页按图层导出切图");
      return;
    }
    window.DI.assetsZip(design, Number(screen.getAttribute("data-artboard") || 0)).then(function (blob) {
      if (!blob) {
        toast("这个画板没有可导出的位图，文字与形状会在代码页生成");
        return;
      }
      specTriggerDownload(blob, (design.name || "assets") + "-切图.zip");
      toast("切图压缩包已下载");
    });
  }

  function downloadHandoffAsset(index) {
    var tokens = state.handoffTokens;
    var img = tokens && tokens.images[index];
    if (!img || !img.src) return;
    var ext = "png";
    var mime = img.src.slice(5, img.src.indexOf(";"));
    if (mime.indexOf("jpeg") > -1) ext = "jpg";
    else if (mime.indexOf("svg") > -1) ext = "svg";
    else if (mime.indexOf("webp") > -1) ext = "webp";
    var link = document.createElement("a");
    link.href = img.src;
    link.download = String(img.name || "asset").replace(/[\\/:*?"<>|\s]+/g, "-") + "." + ext;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    window.setTimeout(function () {
      if (link.parentNode) link.parentNode.removeChild(link);
    }, 600);
  }

  /* ----------------------------- lifecycle --------------------------- */

  function bind() {
    state.specSettings = readSpecSettings();
    readCodePrefs();
    var root = $("projectPage");
    if (root.dataset.bound) return;
    root.dataset.bound = "1";

    $("pjBack").addEventListener("click", function () {
      if (state.specMode) closeBoardDetail();
      else window.location.hash = "/item";
    });

    $("pjNameBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("pjProjectMenu");
      var opening = menu.hidden;
      closeMenus();
      if (opening) {
        menu.hidden = false;
        $("pjNameBtn").setAttribute("aria-expanded", "true");
      }
    });

    $("pjMenuFolderTitle").textContent = projectMeta(state.pid).folder || "团队项目";

    $("pjProjectMenu").addEventListener("click", function (event) {
      event.stopPropagation();
      var button = event.target.closest("[data-project]");
      if (!button) return;
      var pid = button.getAttribute("data-project");
      closeMenus();
      if (pid === state.pid) return;
      var targetMeta = projectMeta(pid);
      window.location.hash = "/item/project/stage?tid=" + encodeURIComponent(targetMeta.teamId || "demo-team") + "&pid=" + encodeURIComponent(pid);
    });

    $("pjMoreBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("pjMoreMenu");
      var opening = menu.hidden;
      closeMenus();
      if (opening) menu.hidden = false;
    });

    $("pjAvatar").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("pjUserMenu");
      var opening = menu.hidden;
      closeMenus();
      if (!opening) return;
      var account = window.YT_SESSION ? window.YT_SESSION.account() : "";
      $("pjUserName").textContent = account ? (account.indexOf("@") > 0 ? account.split("@")[0] : "蓝兔用户") : "蓝兔用户";
      $("pjUserAccount").textContent = account || "demo@lantu.example";
      $("pjUserAvatar").textContent = avatarInitial();
      menu.hidden = false;
    });

    $("pjShare").addEventListener("click", openShare);

    /* 标注 mode */
    $("pjSpecBtn").addEventListener("click", toggleBoardDetail);
    $("pjSpecFab").addEventListener("click", toggleBoardDetail);
    $("pjSpecClose").addEventListener("click", closeBoardDetail);
    document.addEventListener("change", function (event) {
      var input = event.target.closest("[data-spec-slice-name]");
      if (!input) return;
      var layer = state.specSel && state.specSel.__diLayer;
      if (!layer || !layer.slice || !layer.slice.enabled) return;
      var name = String(input.value || "").trim().slice(0, 80);
      layer.slice.name = name || layer.name || "切图";
      scheduleSliceSave(specDesignId());
      toast("切图名称已更新");
    });
    if ($("pjHistoryClose")) {
      $("pjHistoryClose").addEventListener("click", function () {
        $("pjHistory").hidden = true;
      });
    }
    if ($("pjHistoryBody")) {
      $("pjHistoryBody").addEventListener("click", function (event) {
        var compare = event.target.closest("[data-compare-version]");
        var designId = specDesignId();
        if (compare && designId) {
          compareHistory(designId, Number(compare.getAttribute("data-compare-version")));
          return;
        }
        var button = event.target.closest("[data-restore-version]");
        if (!button) return;
        if (!designId) return;
        restoreHistory(designId, Number(button.getAttribute("data-restore-version")), button);
      });
    }
    if ($("pjHistoryCompare")) {
      $("pjHistoryCompare").addEventListener("click", function (event) {
        if (event.target.closest("[data-compare-close]")) {
          $("pjHistoryCompare").hidden = true;
          activeHistoryCompare = null;
          return;
        }
        var visual = event.target.closest("[data-compare-visual]");
        if (visual) {
          var visualDesignId = specDesignId();
          var visualVersion = Number(visual.getAttribute("data-compare-visual"));
          if (visualDesignId) {
            var cachedVersion = activeHistoryCompare && activeHistoryCompare.versionNo === visualVersion
              ? activeHistoryCompare.version : null;
            openCompareDialog(visualDesignId, visualVersion, cachedVersion);
          }
          return;
        }
        var restore = event.target.closest("[data-restore-version]");
        if (!restore) return;
        var designId = specDesignId();
        if (!designId) return;
        restoreHistory(designId, Number(restore.getAttribute("data-restore-version")), restore);
      });
    }
    if ($("pjCompareClose")) $("pjCompareClose").addEventListener("click", closeCompareDialog);
    if ($("pjComparePrev")) $("pjComparePrev").addEventListener("click", function () {
      if (!compareState || compareState.index <= 0) return;
      compareState.index -= 1;
      renderCompareDialog();
    });
    if ($("pjCompareNext")) $("pjCompareNext").addEventListener("click", function () {
      if (!compareState) return;
      var boards = Math.max((compareState.version.artboards || []).length, (compareState.current.artboards || []).length);
      if (compareState.index >= boards - 1) return;
      compareState.index += 1;
      renderCompareDialog();
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-compare-mode]"), function (button) {
      button.addEventListener("click", function () {
        setCompareMode(button.getAttribute("data-compare-mode"));
      });
    });
    if ($("pjCompareSlider")) $("pjCompareSlider").addEventListener("input", function () {
      applyCompareSlider(Number(this.value) || 50);
    });
    if ($("pjCompareDiff")) $("pjCompareDiff").addEventListener("click", function (event) {
      var board = event.target.closest("[data-compare-board-index]");
      if (!board || !compareState) return;
      compareState.index = Number(board.getAttribute("data-compare-board-index")) || 0;
      compareState.mode = "side";
      renderCompareDialog();
    });
    if ($("pjCompareRestore")) $("pjCompareRestore").addEventListener("click", restoreCompareVersion);
    if ($("pjCheckClose")) $("pjCheckClose").addEventListener("click", closeDeliveryCheck);
    if ($("pjDeliveryCheck")) {
      $("pjDeliveryCheck").addEventListener("click", function (event) {
        if (event.target === $("pjDeliveryCheck")) closeDeliveryCheck();
      });
    }
    if ($("pjCheckBody")) {
      $("pjCheckBody").addEventListener("click", function (event) {
        var head = event.target.closest("[data-check-board]");
        if (!head) return;
        var index = Number(head.getAttribute("data-check-board")) || 0;
        var target = boardForDesign(deliveryCheckState.designId, index);
        closeDeliveryCheck();
        if (target) {
          showBoardAt(target.gi, target.bi);
          renderSpecPanel();
        } else {
          toast("当前视图里找不到这张画板");
        }
      });
    }
    if ($("pjCheckCopy")) {
      $("pjCheckCopy").addEventListener("click", function () {
        if (!deliveryCheckState.result) return;
        copyText(checkMarkdown(deliveryCheckState.result), "交付清单已复制");
      });
    }
    if ($("pjCheckAgain")) {
      $("pjCheckAgain").addEventListener("click", function () {
        var design = state.designs[deliveryCheckState.designId];
        if (!design || !window.DELIVERY_CHECK) return;
        deliveryCheckState.result = window.DELIVERY_CHECK.checkDelivery(design);
        renderDeliveryCheck();
        toast("已重新检查");
      });
    }
    if ($("pjCheckFix")) {
      $("pjCheckFix").addEventListener("click", function () {
        openDeliveryFix(deliveryCheckState.designId);
      });
    }
    if ($("pjFixClose")) $("pjFixClose").addEventListener("click", closeDeliveryFix);
    if ($("pjFixCancel")) $("pjFixCancel").addEventListener("click", closeDeliveryFix);
    if ($("pjFixApply")) $("pjFixApply").addEventListener("click", applyDeliveryFix);
    if ($("pjDeliveryFix")) {
      $("pjDeliveryFix").addEventListener("click", function (event) {
        if (event.target === $("pjDeliveryFix")) closeDeliveryFix();
      });
    }
    if ($("pjVerifyBtn")) $("pjVerifyBtn").addEventListener("click", openVerifyDialog);
    if ($("pjVerifyClose")) $("pjVerifyClose").addEventListener("click", closeVerifyDialog);
    if ($("pjVerifyDialog")) {
      $("pjVerifyDialog").addEventListener("click", function (event) {
        if (event.target === $("pjVerifyDialog")) closeVerifyDialog();
      });
    }
    if ($("pjVerifyBoard")) {
      $("pjVerifyBoard").addEventListener("change", function () {
        var value = String(this.value || "");
        var split = value.lastIndexOf("::");
        if (split > 0) {
          state.verify.designId = value.slice(0, split);
          state.verify.boardIndex = Number(value.slice(split + 2)) || 0;
          showVerifyResult(null);
          loadVerifyHistory();
        }
      });
    }
    if ($("pjVerifyFile")) {
      $("pjVerifyFile").addEventListener("change", function () {
        readVerifyFile(this.files && this.files[0]);
      });
    }
    if ($("pjVerifyUrl")) {
      $("pjVerifyUrl").addEventListener("input", function () {
        if (this.value.trim() && state.verify.fileData) {
          state.verify.fileData = "";
          state.verify.fileName = "";
          if ($("pjVerifyFile")) $("pjVerifyFile").value = "";
          if ($("pjVerifyFileName")) $("pjVerifyFileName").textContent = "PNG / JPG / WebP，最大 8 MB；也可以填写截图地址";
        }
      });
    }
    if ($("pjVerifyDrop")) {
      var verifyDrop = $("pjVerifyDrop");
      ["dragenter", "dragover"].forEach(function (name) {
        verifyDrop.addEventListener(name, function (event) {
          event.preventDefault();
          verifyDrop.classList.add("is-drag");
        });
      });
      ["dragleave", "dragend"].forEach(function (name) {
        verifyDrop.addEventListener(name, function () { verifyDrop.classList.remove("is-drag"); });
      });
      verifyDrop.addEventListener("drop", function (event) {
        event.preventDefault();
        verifyDrop.classList.remove("is-drag");
        var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) readVerifyFile(file);
      });
    }
    if ($("pjVerifyRun")) $("pjVerifyRun").addEventListener("click", runVerify);
    if ($("pjVerifyHistory")) {
      $("pjVerifyHistory").addEventListener("click", function (event) {
        var row = event.target.closest("[data-verify-id]");
        if (!row) return;
        var id = row.getAttribute("data-verify-id");
        var item = (state.verify.history || []).filter(function (entry) { return entry.id === id; })[0];
        if (!item) return;
        showVerifyResult(item);
        renderVerifyHistory();
      });
    }
    if ($("pjQaClose")) $("pjQaClose").addEventListener("click", closeQaDialog);
    if ($("pjQaDialog")) {
      $("pjQaDialog").addEventListener("click", function (event) {
        if (event.target === $("pjQaDialog")) closeQaDialog();
      });
    }
    if ($("pjQaBoard")) {
      $("pjQaBoard").addEventListener("change", function () {
        var value = String(this.value || "");
        var split = value.lastIndexOf("::");
        if (split <= 0) return;
        qaState.designId = value.slice(0, split);
        var tail = value.slice(split + 2);
        qaState.boardIndex = tail === "all" ? null : Number(tail);
        if (qaState.boardIndex !== null && !isFinite(qaState.boardIndex)) qaState.boardIndex = null;
        qaState.result = null;
        loadQa();
      });
    }
    if ($("pjQaCategory")) {
      $("pjQaCategory").addEventListener("change", function () {
        qaState.category = String(this.value || "");
        loadQa();
      });
    }
    if ($("pjQaSeverity")) {
      $("pjQaSeverity").addEventListener("change", function () {
        qaState.severity = String(this.value || "");
        loadQa();
      });
    }
    if ($("pjQaAgain")) $("pjQaAgain").addEventListener("click", function () { loadQa(); });
    if ($("pjQaExport")) $("pjQaExport").addEventListener("click", runQaExport);
    if ($("pjQaCopy")) $("pjQaCopy").addEventListener("click", copyQaMarkdown);
    if ($("pjQaBody")) {
      $("pjQaBody").addEventListener("click", function (event) {
        var head = event.target.closest("[data-qa-board]");
        if (!head) return;
        var index = Number(head.getAttribute("data-qa-board")) || 0;
        var target = boardForDesign(qaState.designId, index);
        closeQaDialog();
        if (target) {
          showBoardAt(target.gi, target.bi);
          if (state.specMode) renderSpecPanel();
        } else {
          toast("当前视图里找不到这张画板");
        }
      });
    }
    if ($("pjResClose")) $("pjResClose").addEventListener("click", closeResourceLibrary);
    if ($("pjResourceDialog")) {
      $("pjResourceDialog").addEventListener("click", function (event) {
        if (event.target === $("pjResourceDialog")) closeResourceLibrary();
      });
    }
    if ($("pjResSearch")) {
      $("pjResSearch").addEventListener("input", function () {
        resourceState.query = this.value;
        renderResourceLibrary();
      });
    }
    if ($("pjResCopyCss")) {
      $("pjResCopyCss").addEventListener("click", function () {
        if (!resourceState.tokens || !window.DESIGN_TOKENS) return;
        copyText(window.DESIGN_TOKENS.tokensCss(resourceState.tokens), "CSS 变量已复制");
      });
    }
    if ($("pjResAliases")) $("pjResAliases").addEventListener("click", openTokenAliasDialog);
    if ($("pjAliasClose")) $("pjAliasClose").addEventListener("click", closeTokenAliasDialog);
    if ($("pjTokenAliasDialog")) {
      $("pjTokenAliasDialog").addEventListener("click", function (event) {
        if (event.target === $("pjTokenAliasDialog")) closeTokenAliasDialog();
      });
    }
    if ($("pjAliasSave")) $("pjAliasSave").addEventListener("click", saveTokenAliases);
    if ($("pjResExport")) {
      $("pjResExport").addEventListener("click", async function () {
        if (!window.YTCloud || !window.YTCloud.status || !window.YTCloud.status().online) {
          toast("连接服务端并登录后才能导出 Token");
          return;
        }
        var format = ($("pjResFormat") && $("pjResFormat").value) || "css";
        var names = { css: "lantu-tokens.css", dtcg: "lantu-tokens.dtcg.json", tailwind: "tailwind.config.cjs", tailwind4: "lantu-theme.css", json: "lantu-tokens.json" };
        var button = this;
        button.disabled = true;
        try {
          var blob = await window.YTCloud.exportProjectTokens(state.pid, format);
          specTriggerDownload(blob, names[format] || ("lantu-tokens." + format));
          toast("Token 已导出");
        } catch (error) {
          toast("导出失败：" + ((error && error.message) || error));
        } finally {
          button.disabled = false;
        }
      });
    }
    if ($("pjDeliveryBtn")) $("pjDeliveryBtn").addEventListener("click", openDeliveryBoard);
    if ($("pjBoardClose")) $("pjBoardClose").addEventListener("click", closeDeliveryBoard);
    if ($("pjDeliveryBoard")) {
      $("pjDeliveryBoard").addEventListener("click", function (event) {
        if (event.target === $("pjDeliveryBoard")) closeDeliveryBoard();
      });
    }
    if ($("pjBoardFilters")) {
      $("pjBoardFilters").addEventListener("click", function (event) {
        var button = event.target.closest("[data-board-filter]");
        if (!button) return;
        deliveryBoardState.filter = button.getAttribute("data-board-filter") || "all";
        Array.prototype.forEach.call(document.querySelectorAll("[data-board-filter]"), function (item) {
          item.classList.toggle("is-active", item === button);
        });
        renderDeliveryBoard();
      });
    }
    if ($("pjBoardSearch")) {
      $("pjBoardSearch").addEventListener("input", function () {
        deliveryBoardState.query = this.value;
        renderDeliveryBoard();
      });
    }
    if ($("pjBoardBody")) {
      $("pjBoardBody").addEventListener("click", function (event) {
        var open = event.target.closest("[data-board-open]");
        if (open) {
          var designId = open.getAttribute("data-board-open");
          var target = boardForDesign(designId, 0);
          closeDeliveryBoard();
          if (target) {
            showBoardAt(target.gi, target.bi);
            if (state.specMode) renderSpecPanel();
          } else {
            toast("当前视图里找不到这份设计稿的画板");
          }
          return;
        }
        var check = event.target.closest("[data-board-check]");
        if (check) {
          var checkId = check.getAttribute("data-board-check");
          closeDeliveryBoard();
          openDeliveryCheck(checkId);
          return;
        }
        var qa = event.target.closest("[data-board-qa]");
        if (qa) {
          var qaId = qa.getAttribute("data-board-qa");
          closeDeliveryBoard();
          openQaDialog(qaId);
          return;
        }
        var copy = event.target.closest("[data-board-copy]");
        if (copy) {
          var copyId = copy.getAttribute("data-board-copy");
          var row = deliveryBoardState.rows.filter(function (item) { return item.id === copyId; })[0];
          if (row) copyText(checkMarkdown(row.check), "「" + row.name + "」的交付清单已复制");
        }
      });
    }
    if ($("pjBoardCopyAll")) {
      $("pjBoardCopyAll").addEventListener("click", function () {
        var rows = visibleDeliveryRows();
        if (!rows.length) {
          toast("没有可复制的内容");
          return;
        }
        copyText(deliveryBoardMarkdown(rows), "交付看板清单已复制");
      });
    }
    document.addEventListener("yt-comments", function () {
      if (!$("pjDeliveryBoard") || $("pjDeliveryBoard").hidden) return;
      deliveryBoardState.rows = deliveryBoardRows();
      renderDeliveryBoard();
    });
    $("pjSpecGrab").addEventListener("click", function () {
      if (window.innerWidth >= 768) return;
      $("pjSpec").classList.toggle("is-collapsed");
      window.setTimeout(fit, 220);
    });

    if ($("pjSpExit")) $("pjSpExit").addEventListener("click", closeBoardDetail);
    if ($("pjSpShare")) $("pjSpShare").addEventListener("click", openShare);
    if ($("pjSpHelp")) $("pjSpHelp").addEventListener("click", function () { toast("帮助中心 · 标注页可以单击数值复制"); });
    if ($("pjSpZoom")) {
      $("pjSpZoom").addEventListener("click", function (event) {
        event.stopPropagation();
        var menu = $("pjZoomMenu");
        var opening = menu.hidden;
        closeMenus();
        if (opening) menu.hidden = false;
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-sp-tool]"), function (button) {
      button.addEventListener("click", function (event) {
        var tool = button.getAttribute("data-sp-tool");
        if (state.eyedropper && tool !== "eyedropper") clearEyedropperMode();
        if (tool === "layers") {
          openSpecDrawer();
          return;
        }
        if (tool === "comment" || tool === "add-comment") {
          setCommentMode(!state.commentMode);
          toast(state.commentMode ? "评论模式：点画板任意位置添加评论" : "已退出评论模式");
          return;
        }
        if (tool === "history") {
          openHistory();
          return;
        }
        if (tool === "measure") {
          toast("测量：移到另一个图层上查看实际距离");
          return;
        }
        if (tool === "slice") {
          event.stopPropagation();
          var rect = button.getBoundingClientRect();
          var refs = state.specMode ? [{ gi: state.gi, bi: state.bi, key: boardKeyOf(state.gi, state.bi), board: activeBoard() }] : null;
          openSlicePopover({ x: rect.left, y: rect.bottom + 8 }, refs);
          return;
        }
        if (tool === "eyedropper") {
          event.stopPropagation();
          setCommentMode(false);
          if (state.eyedropper) {
            clearEyedropperMode();
            toast("已退出吸管");
          } else {
            state.eyedropper = true;
            button.classList.add("is-active");
            $("projectPage").classList.add("is-eyedropper");
            $("pjEyedropperPop").hidden = true;
            toast("移动鼠标查看像素，点击提取颜色");
            prepareEyedropper();
          }
          return;
        }
        if (tool === "prototype") {
          event.stopPropagation();
          var protoBoard = state.specMode ? activeBoard() : null;
          openPrototypeEditorRoute(protoBoard);
          return;
        }
        if (tool === "show-comments") {
          toggleCommentsVisible();
          return;
        }
        if (tool === "more") {
          event.stopPropagation();
          var menu = state.specMode ? $("pjSpMoreMenu") : $("pjMoreMenu");
          var opening = menu.hidden;
          closeMenus();
          if (opening) {
            menu.hidden = false;
            if (state.specMode) {
              var rect = button.getBoundingClientRect();
              menu.style.right = Math.max(12, window.innerWidth - rect.right) + "px";
              menu.style.top = rect.bottom + 8 + "px";
            }
          }
          return;
        }
        if (tool === "help") {
          toast("帮助中心 · 标注页可以单击数值复制");
          return;
        }
      });
    });
    function openSpecPop(pop, anchor) {
      closeMenus();
      $("pjSpMoreMenu").hidden = true;
      pop.hidden = false;
      var rect = pop.getBoundingClientRect();
      var ax = anchor && anchor.x != null ? anchor.x : window.innerWidth - 330;
      var ay = anchor && anchor.y != null ? anchor.y : 70;
      pop.style.left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, ax)) + "px";
      pop.style.top = Math.max(12, Math.min(window.innerHeight - rect.height - 12, ay)) + "px";
    }

    $("pjSpMoreMenu").addEventListener("click", function (event) {
      var item = event.target.closest("[data-sp-more]");
      if (!item) return;
      event.stopPropagation();
      var action = item.getAttribute("data-sp-more");
      var rect = item.getBoundingClientRect();
      if (action === "shortcuts") openSpecPop($("pjShortcutsPop"), { x: rect.left - 320, y: rect.top });
      else if (action === "settings") {
        $("pjSpecKeepDecimals").checked = state.specSettings.keepDecimals;
        $("pjSpecHideSliceGuides").checked = state.specSettings.hideSliceGuides;
        $("pjSpecColorMode").value = state.specSettings.colorMode;
        closeMenus();
        $("pjSpecSettingsPop").hidden = false;
      }
    });
    $("pjSpecSettingsClose").addEventListener("click", function () {
      $("pjSpecSettingsPop").hidden = true;
    });
    /* click the backdrop to dismiss, like the other pj dialogs */
    $("pjSpecSettingsPop").addEventListener("click", function (event) {
      if (event.target === $("pjSpecSettingsPop")) $("pjSpecSettingsPop").hidden = true;
    });
    $("pjSpecSettingsPop").addEventListener("change", function (event) {
      var target = event.target;
      if (target === $("pjSpecKeepDecimals")) state.specSettings.keepDecimals = Boolean(target.checked);
      else if (target === $("pjSpecHideSliceGuides")) state.specSettings.hideSliceGuides = Boolean(target.checked);
      else if (target === $("pjSpecColorMode")) state.specSettings.colorMode = ["rgb", "rgba", "hex"].indexOf(target.value) >= 0 ? target.value : "rgba";
      else return;
      saveSpecSettings();
      renderSpecPanel();
      renderSliceGuides();
    });

    if ($("pjSpSideToggle")) {
      $("pjSpSideToggle").addEventListener("click", function () {
        toggleSpecList();
      });
    }
    if ($("pjSpCrumbMore")) $("pjSpCrumbMore").addEventListener("click", openSpecDrawer);

    Array.prototype.forEach.call(document.querySelectorAll("[data-sp-zoom]"), function (button) {
      button.addEventListener("click", function () {
        if (button.getAttribute("data-sp-zoom") === "in") setZoom(state.zoom * 1.2);
        else setZoom(state.zoom / 1.2);
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-sp-tab]"), function (button) {
      button.addEventListener("click", function (event) {
        event.stopPropagation();
        var tab = button.getAttribute("data-sp-tab");
        if (tab === "code" || tab === "mark") {
          setSpecView(tab);
          return;
        }
        if ($("pjSpCodePop")) $("pjSpCodePop").hidden = true;
      });
    });

    if ($("pjSpBlSearchBtn")) {
      $("pjSpBlSearchBtn").addEventListener("click", function (event) {
        event.stopPropagation();
        var box = $("pjSpBlSearchBox");
        if (!box) return;
        box.hidden = !box.hidden;
        if (!box.hidden) $("pjSpBlSearch").focus();
        else {
          $("pjSpBlSearch").value = "";
          filterSpecBoards("");
        }
      });
    }
    if ($("pjSpBlSearch")) {
      $("pjSpBlSearch").addEventListener("input", function () {
        filterSpecBoards(this.value);
      });
    }

    if ($("pjSpecBody")) {
      /* opened from the keyboard (a click without a pointer), the focus goes straight to the language on show */
      $("pjSpecBody").addEventListener("click", function (event) {
        if (!event.target.closest("#pjSpecLangBtn")) return;
        var open = !state.specLangOpen;
        setSpecLangMenu(open);
        var current = open && event.detail === 0 ? $("pjSpecLangPop").querySelector('[aria-checked="true"]') : null;
        if (current) current.focus();
      });
      $("pjSpecBody").addEventListener("change", function (event) {
        var select = event.target.closest("[data-spec-lang-select]");
        if (!select) return;
        state.specLang = select.value;
        renderSpecPanel();
      });
    }
    $("pjSpecLangPop").addEventListener("click", function (event) {
      var item = event.target.closest("[data-code-lang]");
      if (!item || !codeLangById(item.getAttribute("data-code-lang"))) return;
      state.specLang = item.getAttribute("data-code-lang");
      setSpecLangMenu(false);
      renderSpecPanel();
      /* the panel was drawn again: the focus goes to the chip of the new markup */
      if ($("pjSpecLangBtn")) $("pjSpecLangBtn").focus();
    });

    $("pjCodeStage").addEventListener("click", function (event) {
      if (event.target.closest("#pjCodeMapCreate")) {
        state.codeMapEditing = true;
        renderCodeStage();
        return;
      }
      var mode = event.target.closest("[data-code-mode]");
      if (mode) { setCodeMode(mode.getAttribute("data-code-mode")); return; }
      var tab = event.target.closest("[data-code-tab], [data-code-tab-link]");
      if (tab) {
        state.codeTab = tab.getAttribute("data-code-tab") || tab.getAttribute("data-code-tab-link");
        state.codeTabFollow = false;
        /* a link out of the overview shows the file whole: the narrow overlays step aside */
        if (tab.hasAttribute("data-code-tab-link")) closeCodePanes();
        renderCodeStage();
        return;
      }
      if (event.target.closest("[data-code-map-create]")) {
        state.codeTab = "map";
        state.codeTabFollow = false;
        state.codeMapEditing = true;
        /* the form opens in the pane: the narrow overlays step aside, and the focus follows the tab */
        closeCodePanes();
        renderCodeStage();
        if ($("pjCodeTab-map")) $("pjCodeTab-map").focus();
        return;
      }
      if (event.target.closest("[data-code-unselect]")) { clearCodeSelection(); return; }
      if (event.target.closest("[data-code-to-mark]")) { setSpecView("mark"); return; }
      var layout = event.target.closest("[data-code-layout]");
      if (layout) { setCodeLayout(layout.getAttribute("data-code-layout")); return; }
      var unit = event.target.closest("[data-code-unit]");
      if (unit) { setCodeUnit(unit.getAttribute("data-code-unit")); return; }
      var wrap = event.target.closest("[data-code-wrap]");
      if (wrap) {
        state.codeWrap = wrap.getAttribute("data-code-wrap") === "wrap";
        saveCodePrefs();
        renderCodeStage();
        return;
      }
      var style = event.target.closest("[data-code-style]");
      if (style) {
        state.codeStyle = style.getAttribute("data-code-style") === "tailwind" ? "tailwind" : "css";
        saveCodePrefs();
        renderCodeStage();
        return;
      }
      var lang = event.target.closest("[data-code-lang]");
      if (!lang) return;
      var id = lang.getAttribute("data-code-lang");
      setCodeLangMenu(false, true);
      if (state.codeMode === "layer") {
        if (!codeLangById(id)) return;
        state.codeLayerLang = id;
      } else {
        if (!codeTargetById(id) || state.codeTarget === id) return;
        state.codeTarget = id;
      }
      saveCodePrefs();
      generateCodeDraft();
      renderCodeStage();
    });
    /* the file tabs take the arrow keys, as tabs do */
    $("pjCodeTabs").addEventListener("keydown", function (event) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      var tabs = Array.prototype.slice.call(this.querySelectorAll("[data-code-tab]"));
      var at = tabs.indexOf(document.activeElement);
      if (at < 0) return;
      event.preventDefault();
      var next = tabs[(at + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      /* the focus follows the tab that becomes active */
      document.activeElement.setAttribute("data-code-focus", "tab:" + next.getAttribute("data-code-tab"));
      state.codeTab = next.getAttribute("data-code-tab");
      state.codeTabFollow = false;
      renderCodeStage();
    });
    /* a code line names the layer it draws on the reference board */
    $("pjCodeBody").addEventListener("mouseover", function (event) {
      var line = event.target.closest(".pj-code-line");
      codeHoverLayer(line && line.hasAttribute("data-layer") ? Number(line.getAttribute("data-layer")) : -1);
    });
    $("pjCodeBody").addEventListener("mouseleave", function () { codeHoverLayer(-1); });
    /* whether the picked layer's line is on show follows the reader, so that a redraw can tell
       a place gone to on purpose from a line pushed out of sight by a smaller window */
    var hitShownFrame = 0;
    $("pjCodeBody").addEventListener("scroll", function () {
      if (hitShownFrame) return;
      hitShownFrame = window.requestAnimationFrame(function () {
        hitShownFrame = 0;
        state.codeHitShown = codeHitInView($("pjCodeBody"));
      });
    });
    ["input", "change"].forEach(function (type) {
      $("pjCodeStage").addEventListener(type, function (event) {
        if (state.codeMode !== "layer" || !state.codeSnippet || !window.CODE_MAP_UI) return;
        var host = $("pjCodeCardMapBody");
        if (!host || !host.contains(event.target)) return;
        state.codeMapDraft = window.CODE_MAP_UI.read(host);
      });
    });
    $("pjCodeTreeBtn").addEventListener("click", function () { setCodeTree(!state.codeTreeOpen); });
    $("pjCodeBoardBtn").addEventListener("click", function () { setCodeTree(!state.codeTreeOpen); });
    $("pjCodePrev").addEventListener("click", function () { codeStepBoard(-1); });
    $("pjCodeNext").addEventListener("click", function () { codeStepBoard(1); });
    $("pjCodeOptBtn").addEventListener("click", function () { setCodeOpt($("pjCodeOptPop").hidden); });
    /* opened from the keyboard (a click without a pointer), the focus goes straight to the language on show */
    $("pjCodeLangBtn").addEventListener("click", function (event) {
      var open = $("pjCodeLangPop").hidden;
      setCodeLangMenu(open);
      var current = open && event.detail === 0 ? $("pjCodeLangPop").querySelector('[aria-checked="true"]') : null;
      if (current) current.focus();
    });
    /* the language menu takes the arrow keys from the chip or from its items, as menus do; Tab leaves it from the chip */
    $("pjCodeStage").addEventListener("keydown", function (event) {
      if (!state.codeLangOpen) return;
      langMenuKey(event, $("pjCodeLangPop"), $("pjCodeLangBtn"), function () { setCodeLangMenu(false, true); });
    });
    /* the faded edges of the file tabs follow the strip's scroll, its width and its files */
    $("pjCodeTabs").addEventListener("scroll", codeTabsMore);
    if (window.ResizeObserver) new window.ResizeObserver(codeTabsMore).observe($("pjCodeTabs"));
    else window.addEventListener("resize", codeTabsMore);
    /* the annotation panel's menu takes the same keys */
    document.addEventListener("keydown", function (event) {
      if (!state.specLangOpen) return;
      langMenuKey(event, $("pjSpecLangPop"), $("pjSpecLangBtn"), function () { setSpecLangMenu(false, true); });
    });
    /* the menus are placed from their chips' place on the screen */
    window.addEventListener("resize", function () {
      if (state.codeLangOpen) placeLangMenu($("pjCodeLangBtn"), $("pjCodeLangPop"));
      if (state.specLangOpen) placeLangMenu($("pjSpecLangBtn"), $("pjSpecLangPop"));
    });
    $("pjCodeSideBtn").addEventListener("click", function () { setCodePane("side", !codePaneOpen("side")); });
    $("pjCodeRefBtn").addEventListener("click", function () { setCodePane("ref", !codePaneOpen("ref")); });
    $("pjCodeCopyAll").addEventListener("click", function () {
      var text = codeCopyText();
      if (text) copyText(text, state.codeMode === "layer" ? "片段已复制" : "代码已复制");
    });
    $("pjCodeDownload").addEventListener("click", downloadCodePackage);

    /* whatever the workbench laid over the page closes on a click elsewhere or on Escape */
    document.addEventListener("click", function (event) {
      if (!state.specMode || state.specView !== "code") return;
      if (state.codeOptOpen && !event.target.closest("#pjCodeOptPop") && !event.target.closest("#pjCodeOptBtn")) setCodeOpt(false);
      if (state.codeLangOpen && !event.target.closest("#pjCodeLangPop") && !event.target.closest("#pjCodeLangBtn")) setCodeLangMenu(false);
      if (state.codeTreeOpen && !event.target.closest("#pjTree") && !event.target.closest("#pjCodeTreeBtn") && !event.target.closest("#pjCodeBoardBtn")) setCodeTree(false);
      /* the overview and the reference are overlays on narrow screens: a click elsewhere puts them away */
      if (codePaneOpen("side") && !event.target.closest("#pjCodeSide") && !event.target.closest("#pjCodeSideBtn")) setCodePane("side", false);
      if (codePaneOpen("ref") && !event.target.closest(".pj-code-ref") && !event.target.closest("#pjCanvas") && !event.target.closest("#pjCodeRefBtn")) setCodePane("ref", false);
    });
    /* heard before the page's own Escape, which would leave the annotation altogether:
       capture on the window, and the event stops here while a workbench overlay is open */
    window.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !state.specMode || state.specView !== "code") return;
      if (!state.codeOptOpen && !state.codeLangOpen && !state.codeTreeOpen && !codePaneOpen("side") && !codePaneOpen("ref")) return;
      clearCodeChrome();
      event.preventDefault();
      event.stopPropagation();
    }, true);
    document.addEventListener("click", function (event) {
      if (state.specLangOpen && !event.target.closest("#pjSpecLangPop") && !event.target.closest("#pjSpecLangBtn")) setSpecLangMenu(false);
    });
    window.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !state.specLangOpen) return;
      setSpecLangMenu(false, true);
      event.preventDefault();
      event.stopPropagation();
    }, true);

    document.addEventListener("click", function (event) {
      var pop = $("pjSpCodePop");
      if (!pop || pop.hidden) return;
      if (event.target.closest("#pjSpCodePop") || event.target.closest('[data-sp-tab="code"]')) return;
      pop.hidden = true;
    });
    if ($("pjSpDrawerClose")) $("pjSpDrawerClose").addEventListener("click", closeSpecDrawer);
    if ($("pjSpLayerSearch")) {
      $("pjSpLayerSearch").addEventListener("input", function () {
        renderSpecDrawer(this.value);
      });
    }
    if ($("pjSpLayerList")) {
      $("pjSpLayerList").addEventListener("click", function (event) {
        var row = event.target.closest("[data-spec-drawer-layer]");
        if (!row) return;
        var layers = state.specDrawerLayers || [];
        var el = layers[Number(row.getAttribute("data-spec-drawer-layer"))];
        if (el) {
          selectSpecLayer(el, true);
          closeSpecDrawer();
        }
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-spec-tab-switch]"), function (button) {
      button.addEventListener("click", function () {
        if (window.innerWidth < 768) {
          $("pjSpec").classList.remove("is-collapsed");
          window.setTimeout(fit, 220);
        }
        setSpecTab(button.getAttribute("data-spec-tab-switch"));
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".pj-spec-tab"), function (button) {
      button.addEventListener("click", function () {
        if (window.innerWidth < 768) $("pjSpec").classList.remove("is-collapsed");
        setSpecTab(button.getAttribute("data-spec-tab"));
      });
    });

    $("pjSpecDeviceBar").addEventListener("click", function (event) {
      if (window.innerWidth < 768 && !event.target.closest(".pj-spec-x")) {
        $("pjSpec").classList.remove("is-collapsed");
        window.setTimeout(fit, 220);
      }
    });
    $("pjSpecBody").addEventListener("click", function (event) {
      var plugin = event.target.closest("[data-spec-plugin]");
      if (plugin) {
        var key = plugin.getAttribute("data-spec-plugin");
        if (key === "xd") {
          window.open("/plugins/#xd", "_blank", "noopener");
          return;
        }
        if (key === "figma") {
          window.open("/plugins/#figma", "_blank", "noopener");
          return;
        }
        toast("该插件暂未提供");
        return;
      }
      var back = event.target.closest("[data-spec-tab]");
      if (back) {
        setSpecTab(back.getAttribute("data-spec-tab"));
        return;
      }
      var scaleToggle = event.target.closest("[data-spec-scale-toggle]");
      if (scaleToggle) {
        var scaleValue = scaleToggle.getAttribute("data-spec-scale-toggle");
        if (!state.specScales) state.specScales = { 1: true, 2: true, 3: true };
        state.specScales[scaleValue] = state.specScales[scaleValue] === false;
        var scaleLayer = state.specSel && state.specSel.__diLayer;
        if (scaleLayer && scaleLayer.slice && scaleLayer.slice.enabled) {
          scaleLayer.slice.scales = [1, 2, 3].filter(function (scale) { return state.specScales[scale] !== false; });
          scheduleSliceSave(specDesignId());
        }
        var keepScroll = $("pjSpecBody").scrollTop;
        renderSpecPanel();
        $("pjSpecBody").scrollTop = keepScroll;
        return;
      }
      var sliceMarkButton = event.target.closest("[data-spec-slice-mark]");
      if (sliceMarkButton) {
        toggleSliceMark(state.specSel);
        return;
      }
      var formatMenuButton = event.target.closest("[data-spec-format-menu]");
      if (formatMenuButton) {
        var section = formatMenuButton.closest(".pj-sp-section") || $("pjSpecBody");
        var openMenu = section.querySelector(".pj-sp-format-menu");
        if (openMenu) {
          openMenu.parentElement.removeChild(openMenu);
        } else {
          var menu = document.createElement("div");
          menu.className = "pj-sp-format-menu";
          menu.innerHTML = '<button type="button" data-spec-format="png"' + (state.specFormat !== "svg" ? ' class="is-active"' : "") + ">PNG</button>" +
            '<button type="button" data-spec-format="svg"' + (state.specFormat === "svg" ? ' class="is-active"' : "") + ">SVG</button>";
          section.appendChild(menu);
        }
        return;
      }
      var formatPick = event.target.closest("[data-spec-format]");
      if (formatPick) {
        state.specFormat = formatPick.getAttribute("data-spec-format");
        var formatLayer = state.specSel && state.specSel.__diLayer;
        if (formatLayer && formatLayer.slice && formatLayer.slice.enabled) {
          formatLayer.slice.format = state.specFormat;
          scheduleSliceSave(specDesignId());
        }
        renderSpecPanel();
        return;
      }
      if (event.target.closest("[data-spec-download]")) {
        downloadSelectedScales();
        return;
      }
      if (event.target.closest("[data-spec-all]")) {
        setSpecTab("slices");
        return;
      }
      var sliceDownload = event.target.closest("[data-spec-slice-download]");
      if (sliceDownload) {
        downloadSpecSliceAt(sliceDownload.getAttribute("data-spec-slice-download"));
        return;
      }
      if (event.target.closest("[data-handoff-check]")) {
        openDeliveryCheck(specDesignId());
        return;
      }
      if (event.target.closest("[data-handoff-code]")) {
        setSpecView("code");
        return;
      }
      if (event.target.closest("[data-handoff-css]") && window.DI) {
        var tokens = state.handoffTokens || handoffTokens(specScreen());
        copyText(window.DI.cssVars(tokens), "CSS 变量已复制");
        return;
      }
      if (event.target.closest("[data-handoff-json]")) {
        handoffExportJson();
        return;
      }
      if (event.target.closest("[data-handoff-zip]")) {
        handoffExportZip();
        return;
      }
      var assetButton = event.target.closest("[data-handoff-asset]");
      if (assetButton) {
        downloadHandoffAsset(Number(assetButton.getAttribute("data-handoff-asset")));
        return;
      }
      var layerButton = event.target.closest("[data-spec-layer]");
      if (layerButton) {
        var index = Number(layerButton.getAttribute("data-spec-layer"));
        var layers = state.specLayers || [];
        if (layers[index]) selectSpecLayer(layers[index], true);
        return;
      }
      var formatButton = event.target.closest("[data-spec-format]");
      if (formatButton) {
        state.specFormat = formatButton.getAttribute("data-spec-format");
        var markedFormatLayer = state.specSel && state.specSel.__diLayer;
        if (markedFormatLayer && markedFormatLayer.slice && markedFormatLayer.slice.enabled) {
          markedFormatLayer.slice.format = state.specFormat;
          scheduleSliceSave(specDesignId());
        }
        renderSpecPanel();
        return;
      }
      if (state.specSel && event.target.closest("[data-spec-download]")) {
        specDownloadSlice(specInfo(state.specSel), 2, state.specFormat);
        return;
      }
      var scaleButton = event.target.closest("[data-spec-scale]");
      if (scaleButton && state.specSel) {
        specDownloadSlice(specInfo(state.specSel), Number(scaleButton.getAttribute("data-spec-scale")), state.specFormat);
        return;
      }
      if (event.target.closest("[data-spec-all]")) {
        var sc = specScreen();
        var count = sc ? sc.querySelectorAll('[data-spec-kind="image"]').length : 0;
        toast("当前画板共 " + Math.max(1, count) + " 个切图图层");
        return;
      }
      var copyCode = event.target.closest("[data-copy-code]");
      if (copyCode && state.specSel) {
        copyText(specCodeText(specInfo(state.specSel), state.specLang || "css"), state.specMode ? "复制成功" : "代码已复制");
        return;
      }
      var copy = event.target.closest("[data-copy]");
      if (copy) {
        var isSpecField = copy.classList.contains("pj-sp-field") || state.specMode;
        copyText(copy.getAttribute("data-copy"), isSpecField ? "复制成功" : "已复制 " + copy.getAttribute("data-copy"));
      }
    });
    $("pjSpecCopyAll").addEventListener("click", function () {
      if (!state.specSel) return;
      copyText(cssFor(specInfo(state.specSel)), "CSS 已复制");
    });

    $("pjSearchBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      var box = $("pjSpBlSearchBox");
      if (box.hidden) {
        box.hidden = false;
        $("pjSpBlSearch").focus();
      } else {
        box.hidden = true;
        $("pjSpBlSearch").value = "";
        filterSpecBoards("");
      }
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-pj-action]"), function (button) {
      button.addEventListener("click", function () {
        var action = button.getAttribute("data-pj-action");
        if (action === "notify") openNotificationPanel();
        if (action === "help") toast("帮助中心");
        if (action === "sort") toast("设计图排序");
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-pj-menu]"), function (button) {
      button.addEventListener("click", function () {
        var item = button.getAttribute("data-pj-menu");
        closeMenus();
        if (item === "delivery") {
          openDeliveryBoard();
          return;
        }
        if (item === "verify") {
          openVerifyDialog();
          return;
        }
        if (item === "qa") {
          openQaDialog();
          return;
        }
        if (item === "resource") {
          openResourceLibrary();
          return;
        }
        if (item === "copy") {
          copyCurrentProject();
          return;
        }
        if (item === "settings") {
          window.location.hash = "/item/project/settings?pid=" + encodeURIComponent(state.pid);
          return;
        }
        var labels = {
          proto: "交互原型准备中",
          board: "思维蓝兔准备中",
          resource: "资源库为空",
          undo: "没有可撤销的操作",
          settings: "项目设置"
        };
        toast(labels[item] || "已打开");
      });
    });

    $("pjUserMenu").addEventListener("click", function (event) {
      var button = event.target.closest("[data-pj-user]");
      if (!button) return;
      if (button.getAttribute("data-pj-user") === "out") {
        if (window.YT_SESSION) window.YT_SESSION.clear();
        closeMenus();
        window.location.hash = "/main/home";
        window.setTimeout(function () { window.location.reload(); }, 10);
      } else {
        closeMenus();
        toast("账号设置");
      }
    });

    /* tool strip */
    Array.prototype.forEach.call(document.querySelectorAll(".pj-tool"), function (button) {
      button.addEventListener("click", function () {
        var tool = button.getAttribute("data-tool");
        if (tool === "image") {
          setCanvasTool("select");
          openUploadDialog();
          return;
        }
        if (tool === "eye") {
          toggleCommentsVisible();
          return;
        }
        if (tool === "link") {
          setCanvasTool("link");
          var point = defaultCanvasElementPosition("link");
          openElementDialog("link", "", point.x, point.y);
          return;
        }
        if (tool === "comment" && state.commentMode) setCanvasTool("select");
        else setCanvasTool(tool);
      });
    });

    /* tabs */
    Array.prototype.forEach.call(document.querySelectorAll(".pj-tab"), function (button) {
      button.addEventListener("click", function () {
        setTab(button.getAttribute("data-pj-tab"));
      });
    });

    /* tree drag sorting */
    var treeDragPayload = null;
    $("pjTreeScroll").addEventListener("dragstart", function (event) {
      var groupEl = event.target.closest("[data-tree-drag-group]");
      var boardEl = event.target.closest("[data-tree-drag-board]");
      if (state.treeSort !== "custom") { event.preventDefault(); return; }
      if (groupEl && groupEl.draggable) {
        treeDragPayload = { type: "group", groupId: groupEl.getAttribute("data-tree-drag-group") };
      } else if (boardEl && boardEl.draggable) {
        var group = boardEl.closest(".pj-group");
        treeDragPayload = { type: "board", groupId: group && group.getAttribute("data-group-id"), boardKey: boardEl.getAttribute("data-tree-drag-board") };
      } else {
        event.preventDefault();
        return;
      }
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-pj-tree", JSON.stringify(treeDragPayload));
        event.dataTransfer.setData("text/plain", JSON.stringify(treeDragPayload));
      }
    });
    $("pjTreeScroll").addEventListener("dragover", function (event) {
      if (!treeDragPayload) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    });
    $("pjTreeScroll").addEventListener("drop", function (event) {
      if (!treeDragPayload) return;
      event.preventDefault();
      var payload = treeDragPayload;
      if (payload.type === "group") {
        var targetGroup = event.target.closest("[data-tree-drag-group]");
        if (targetGroup) dropCustomGroup(payload.groupId, targetGroup.getAttribute("data-tree-drag-group"));
      } else {
        var targetBoard = event.target.closest("[data-tree-drag-board]");
        var targetGroup = targetBoard && targetBoard.closest(".pj-group");
        if (targetBoard && targetGroup) dropCustomBoard(payload.groupId, targetGroup.getAttribute("data-group-id"), payload.boardKey, targetBoard.getAttribute("data-tree-drag-board"));
      }
      treeDragPayload = null;
    });
    $("pjTreeScroll").addEventListener("dragend", function () { treeDragPayload = null; });

    /* tree */
    $("pjTreeScroll").addEventListener("click", function (event) {
      var groupAdd = event.target.closest("[data-group-add]");
      if (groupAdd) {
        event.preventDefault();
        event.stopPropagation();
        var addGi = Number(groupAdd.getAttribute("data-group-add"));
        var addGroup = state.project.groups[addGi];
        if (!addGroup) return;
        if (!addGroup.custom && !addGroup.virtual) {
          toast("自动导入分组不可编辑，请移动到自定义分组");
          return;
        }
        if (addGroup.virtual) openUploadDialog();
        else openGroupDialog("create", addGroup.groupId, addGroup.groupId);
        return;
      }
      var more = event.target.closest("[data-board-more]");
      if (more) {
        event.stopPropagation();
        var moreParts = more.getAttribute("data-board-more").split("-");
        var moreKey = boardKeyOf(Number(moreParts[0]), Number(moreParts[1]));
        if (!state.selBoards[moreKey]) selectBoard(Number(moreParts[0]), Number(moreParts[1]), false);
        var moreRect = more.getBoundingClientRect();
        openBoardContext(moreRect.right, moreRect.bottom + 4, moreKey);
        return;
      }
      var caret = event.target.closest("[data-group-caret]");
      if (caret) {
        event.preventDefault();
        event.stopPropagation();
        var caretGi = Number(caret.getAttribute("data-group-caret"));
        state.openGroups[caretGi] = !state.openGroups[caretGi];
        renderTree();
        return;
      }
      var groupMore = event.target.closest("[data-group-more]");
      if (groupMore) {
        event.preventDefault();
        event.stopPropagation();
        var groupMoreGi = Number(groupMore.getAttribute("data-group-more"));
        var groupMoreRect = groupMore.getBoundingClientRect();
        openGroupContext(groupMoreRect.right, groupMoreRect.bottom + 4, groupMoreGi);
        return;
      }
      var groupRow = event.target.closest(".pj-group-row");
      if (groupRow) {
        if (event.target.closest("[data-group-rename]")) return;
        selectFolderGroup(Number(groupRow.getAttribute("data-group")));
        return;
      }
      var board = event.target.closest(".pj-board-item");
      if (board) {
        var bgi = Number(board.getAttribute("data-gi"));
        var bbi = Number(board.getAttribute("data-bi"));
        /* the list is an overlay in the code workbench: one click opens the board and closes it */
        if (state.specMode && state.specView === "code") {
          codeOpenBoard({ gi: bgi, bi: bbi });
          return;
        }
        state.openGroups[bgi] = true;
        if (event.shiftKey) selectBoardRange(bgi, bbi);
        else if (event.ctrlKey || event.metaKey) selectBoard(bgi, bbi, true);
        else {
          selectBoard(bgi, bbi, false, { fit: false });
          var focusKey = boardKeyOf(bgi, bbi);
          window.requestAnimationFrame(function () { focusAndZoomBoard(focusKey); });
        }
        if (window.innerWidth <= 900) closeTreeDrawer();
      }
    });

    $("pjTreeScroll").addEventListener("dblclick", function (event) {
      var board = event.target.closest(".pj-board-item");
      if (!board) return;
      event.preventDefault();
      var gi = Number(board.getAttribute("data-gi"));
      var bi = Number(board.getAttribute("data-bi"));
      showBoardAt(gi, bi);
      if (state.specMode) replaceBoardDetailHash(gi, bi);
      if (window.innerWidth <= 900) closeTreeDrawer();
    });

    $("pjTreeScroll").addEventListener("contextmenu", function (event) {
      var groupRow = event.target.closest(".pj-group-row");
      var board = event.target.closest(".pj-board-item");
      if (groupRow) {
        event.preventDefault();
        var gi = Number(groupRow.getAttribute("data-group"));
        selectFolderGroup(gi, { keepDrawer: true });
        openGroupContext(event.clientX, event.clientY, gi);
        return;
      }
      if (board) {
        event.preventDefault();
        var bgi = Number(board.getAttribute("data-gi"));
        var bbi = Number(board.getAttribute("data-bi"));
        var key = boardKeyOf(bgi, bbi);
        if (!state.selBoards[key]) selectBoard(bgi, bbi, false);
        openBoardContext(event.clientX, event.clientY, key);
      }
    });

    $("pjTreeScroll").addEventListener("keydown", function (event) {
      var input = event.target.closest("[data-group-rename]");
      if (!input) return;
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        commitGroupRename(input, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        state.renamingGroup = null;
        renderTree();
      } else {
        event.stopPropagation();
      }
    });

    $("pjTreeScroll").addEventListener("focusout", function (event) {
      var input = event.target.closest("[data-group-rename]");
      if (!input) return;
      window.setTimeout(function () {
        if (document.body.contains(input)) commitGroupRename(input, false);
      }, 0);
    });

    $("pjGroupContextBody").addEventListener("click", function (event) {
      var button = event.target.closest("[data-pjgroupctx]");
      if (!button || button.classList.contains("is-disabled")) return;
      var action = button.getAttribute("data-pjgroupctx");
      var gi = state.contextGroup;
      var group = gi != null ? state.project.groups[gi] : null;
      if (!group) return;
      closeGroupContext();
      if (action === "rename") {
        state.renamingGroup = gi;
        renderTree();
        window.setTimeout(function () {
          var input = document.querySelector("[data-group-rename='" + gi + "']");
          if (input) { input.focus(); input.select(); }
        }, 0);
      } else if (group.custom && action === "child") {
        openGroupDialog("create", group.groupId, group.groupId);
      } else if (group.custom && action === "move") {
        openGroupDialog("move", group.groupId, "");
      } else if (group.custom && action === "delete") {
        openGroupDialog("delete", group.groupId, "");
      } else if (group.custom && action === "up") {
        reorderCanvasGroup(group.groupId, -1);
      } else if (group.custom && action === "down") {
        reorderCanvasGroup(group.groupId, 1);
      } else if (action === "select") {
        selectFolderGroup(gi);
      } else if (action === "search") {
        $("pjSpBlSearchBox").hidden = false;
        $("pjSpBlSearch").focus();
      } else if (action === "upload") {
        openUploadDialog();
      } else if (action === "share") {
        openShare();
      } else if (action === "notify") {
        toast("已通知项目成员");
      } else if (action === "delete-design") {
        openDeleteDesignDialog(gi);
      }
    });

    $("pjTreeAllCaret").addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      collapseTreePanel();
    });
    $("pjTreeMoreBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      var opening = $("pjTreeMoreMenu").hidden;
      closeTreeMenu();
      if (opening) {
        $("pjTreeMoreMenu").hidden = false;
        $("pjTreeMoreBtn").setAttribute("aria-expanded", "true");
      }
    });
    $("pjTreeSortBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      var opening = $("pjTreeSortPopover").hidden;
      closeTreeMenu();
      if (opening) {
        $("pjTreeSortPopover").hidden = false;
        $("pjTreeSortBtn").setAttribute("aria-expanded", "true");
      }
    });
    $("pjTreeSortClose").addEventListener("click", closeTreeMenu);
    $("pjTreeMoreMenu").addEventListener("click", function (event) {
      event.stopPropagation();
      var action = event.target.closest("[data-tree-action]");
      if (!action) return;
      var name = action.getAttribute("data-tree-action");
      closeTreeMenu();
      if (name === "download-all") downloadAllProjectPng();
      else if (name === "select-all") selectAllProjectBoards();
      else if (name === "share") openShare();
    });
    $("pjTreeSortPopover").addEventListener("click", function (event) {
      var option = event.target.closest("[data-tree-sort]");
      if (!option) return;
      setTreeSort(option.getAttribute("data-tree-sort") || "custom");
    });

    $("pjTreeExpand").addEventListener("click", function () {
      state.treeMini = false;
      $("pjTree").classList.remove("is-mini");
      $("pjTreeMini").hidden = true;
      var use = $("pjTreeAllCaret").querySelector("use");
      if (use) use.setAttribute("href", "#pj-chevron-up");
    });

    $("pjTreeAll").addEventListener("click", function () {
      var first = 0;
      state.project.groups.forEach(function (group, index) {
        if (!group.boards.length) return;
        if (first === 0 && !state.project.groups[0].boards.length) first = index;
      });
      state.gi = first;
      state.bi = 0;
      state.selBoards = {};
      state.folderSelected = null;
      renderTree();
      renderCanvas();
      fit();
    });

    $("pjTreeNewGroup").addEventListener("click", async function () {
      await ensureCanvasLoaded();
      openGroupDialog("create", "", "");
    });
    $("pjGroupDialogClose").addEventListener("click", closeGroupDialog);
    $("pjGroupCancel").addEventListener("click", closeGroupDialog);
    $("pjGroupConfirm").addEventListener("click", confirmGroupDialog);
    $("pjGroupDialog").addEventListener("click", function (event) {
      if (event.target === $("pjGroupDialog")) closeGroupDialog();
    });
    $("pjGroupName").addEventListener("keydown", function (event) {
      if (event.key === "Enter") { event.preventDefault(); confirmGroupDialog(); }
      else if (event.key === "Escape") { event.preventDefault(); closeGroupDialog(); }
    });
    $("pjGroupParent").addEventListener("keydown", function (event) {
      if (event.key === "Enter") { event.preventDefault(); confirmGroupDialog(); }
      else if (event.key === "Escape") { event.preventDefault(); closeGroupDialog(); }
    });
    $("pjElementDialogClose").addEventListener("click", closeElementDialog);
    $("pjElementCancel").addEventListener("click", closeElementDialog);
    $("pjElementConfirm").addEventListener("click", confirmElementDialog);
    $("pjElementDialog").addEventListener("click", function (event) {
      if (event.target === $("pjElementDialog") && (!state.elementDialog || state.elementDialog.type !== "link")) closeElementDialog();
    });
    $("pjElementInput").addEventListener("keydown", function (event) {
      if (event.key === "Enter") { event.preventDefault(); confirmElementDialog(); }
      else if (event.key === "Escape") { event.preventDefault(); closeElementDialog(); }
    });
    $("pjZoom").addEventListener("click", function (event) {
      var connectorDelete = event.target.closest("[data-connector-delete]");
      if (connectorDelete) {
        event.preventDefault();
        event.stopPropagation();
        deleteCanvasElement(connectorDelete.getAttribute("data-connector-delete"));
        return;
      }
      var connectorPath = event.target.closest("[data-connector-id]");
      if (connectorPath) {
        event.preventDefault();
        event.stopPropagation();
        state.selectedElementId = connectorPath.getAttribute("data-connector-id");
        renderCanvasConnectors();
        return;
      }
      var element = event.target.closest(".pj-canvas-element");
      if (!element) return;
      event.stopPropagation();
      var remove = event.target.closest("[data-element-delete]");
      if (remove) deleteCanvasElement(remove.getAttribute("data-element-delete"));
    });
    $("pjZoom").addEventListener("dblclick", function (event) {
      var element = event.target.closest(".pj-element-text-card, .pj-element-link-card");
      if (!element) return;
      event.preventDefault();
      event.stopPropagation();
      openElementDialog(element.getAttribute("data-element-type"), element.getAttribute("data-element-id"));
    });
    if ($("pjStale")) $("pjStale").addEventListener("click", function () {
      openUploadDialog();
      toast("重新上传同一份设计文件，会替换旧记录并使用新版解析");
    });
    /* one more check of the server; the rest follows from its answer */
    if ($("pjOffline")) $("pjOffline").addEventListener("click", function () {
      if (window.YTCloud && window.YTCloud.probe) window.YTCloud.probe().catch(function () { /* still out of reach */ });
    });
    $("pjEmptyUpload").addEventListener("click", openUploadDialog);
    $("pjEmptySample").addEventListener("click", useSampleUpload);
    if ($("pjEmptyCloud")) $("pjEmptyCloud").addEventListener("click", restoreCloudFiles);

    if ($("pjDeleteDesignClose")) $("pjDeleteDesignClose").addEventListener("click", closeDeleteDesignDialog);
    if ($("pjDeleteDesignCancel")) $("pjDeleteDesignCancel").addEventListener("click", closeDeleteDesignDialog);
    if ($("pjDeleteDesignConfirm")) $("pjDeleteDesignConfirm").addEventListener("click", confirmDeleteDesign);
    if ($("pjDeleteDesignDialog")) {
      $("pjDeleteDesignDialog").addEventListener("click", function (event) {
        if (event.target === $("pjDeleteDesignDialog")) closeDeleteDesignDialog();
      });
    }

    /* upload dialog */
    Array.prototype.forEach.call(document.querySelectorAll("[data-upload-close]"), function (button) {
      button.addEventListener("click", closeUploadDialog);
    });
    $("pjUploadDialog").addEventListener("click", function (event) {
      if (event.target === $("pjUploadDialog")) closeUploadDialog();
    });
    $("pjFileInput").addEventListener("change", function () {
      addUploadFiles(this.files);
      try { this.value = ""; } catch (error) { /* ignore */ }
    });
    $("pjDrop").addEventListener("dragover", function (event) {
      event.preventDefault();
      $("pjDrop").classList.add("is-over");
    });
    $("pjDrop").addEventListener("dragleave", function (event) {
      if (event.target === $("pjDrop")) $("pjDrop").classList.remove("is-over");
    });
    $("pjDrop").addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      $("pjDrop").classList.remove("is-over");
      addUploadFiles(event.dataTransfer && event.dataTransfer.files);
    });
    $("pjUploadList").addEventListener("click", function (event) {
      var retry = event.target.closest("[data-upload-retry]");
      if (retry && !state.parsing) {
        var retryId = retry.getAttribute("data-upload-retry");
        state.uploadQueue.forEach(function (row) {
          if (row.id !== retryId) return;
          row.status = "wait";
          row.message = "";
        });
        renderUploadQueue();
        persistUploads();
        return;
      }
      var remove = event.target.closest("[data-upload-remove]");
      if (!remove || state.parsing) return;
      var id = remove.getAttribute("data-upload-remove");
      state.uploadQueue = state.uploadQueue.filter(function (row) { return row.id !== id; });
      renderUploadQueue();
      persistUploads();
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-import-mode]"), function (button) {
      button.addEventListener("click", function () {
        if (state.parsing) return;
        setUploadMode(this.getAttribute("data-import-mode"));
      });
    });
    if ($("pjFigmaUrl")) {
      $("pjFigmaUrl").addEventListener("input", renderLinkHint);
      $("pjFigmaUrl").addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          if (state.uploadMode === "link") parseFigmaLink();
        }
      });
    }
    if ($("pjFigmaToken")) {
      $("pjFigmaToken").addEventListener("input", function () {
        var els = uploadEls();
        els.tokenBadge.hidden = !savedFigmaToken();
        els.tokenClear.hidden = !savedFigmaToken();
      });
      $("pjFigmaToken").addEventListener("keydown", function (event) {
        if (event.key === "Enter" && state.uploadMode === "link") {
          event.preventDefault();
          parseFigmaLink();
        }
      });
    }
    if ($("pjTokenClear")) $("pjTokenClear").addEventListener("click", function () {
      storeText(FIGMA_TOKEN_KEY, "");
      var els = uploadEls();
      if (els.token) els.token.value = "";
      renderTokenState();
      toast("已清除本机保存的 Figma 令牌");
    });
    if ($("pjLanhuCookie")) {
      $("pjLanhuCookie").addEventListener("input", function () {
        state.lanhuDiff = null;
        state.lanhuSelected = null;
        renderLanhuDiff();
        renderLanhuCookieState();
        updateImportStart();
      });
      $("pjLanhuCookie").addEventListener("keydown", function (event) {
        if (event.key === "Enter" && state.uploadMode === "lanhu") {
          event.preventDefault();
          parseLanhuProject();
        }
      });
    }
    if ($("pjLanhuClear")) $("pjLanhuClear").addEventListener("click", function () {
      storeText(LANHU_COOKIE_KEY, "");
      var els = uploadEls();
      if (els.lanhuCookie) els.lanhuCookie.value = "";
      renderLanhuCookieState();
      updateImportStart();
      toast("已清除本机保存的蓝湖 Cookie");
    });
    if ($("pjLanhuUrl")) {
      $("pjLanhuUrl").addEventListener("input", function () {
        state.lanhuDiff = null;
        state.lanhuSelected = null;
        renderLanhuDiff();
        updateImportStart();
      });
      $("pjLanhuUrl").addEventListener("keydown", function (event) {
        if (event.key === "Enter" && state.uploadMode === "lanhu") {
          event.preventDefault();
          parseLanhuProject();
        }
      });
    }
    if ($("pjLanhuDiffBtn")) $("pjLanhuDiffBtn").addEventListener("click", diffLanhuProject);
    if ($("pjLanhuDiffList")) $("pjLanhuDiffList").addEventListener("change", function (event) {
      var box = event.target.closest("[data-lanhu-id]");
      if (!box) return;
      if (!state.lanhuSelected) state.lanhuSelected = {};
      state.lanhuSelected[box.getAttribute("data-lanhu-id")] = box.checked;
      updateImportStart();
    });
    if ($("pjLanhuPaste")) $("pjLanhuPaste").addEventListener("click", async function () {
      var els = uploadEls();
      try {
        var text = await navigator.clipboard.readText();
        if (text && els.lanhuUrl) {
          els.lanhuUrl.value = text.trim();
          updateImportStart();
        }
      } catch (error) {
        if (els.lanhuUrl) els.lanhuUrl.focus();
      }
    });
    if ($("pjLanhuCheck")) $("pjLanhuCheck").addEventListener("click", checkLanhuProject);
    if ($("pjLinkPaste")) $("pjLinkPaste").addEventListener("click", async function () {
      var els = uploadEls();
      try {
        var text = await navigator.clipboard.readText();
        if (text) {
          els.url.value = text.trim();
          renderLinkHint();
        }
      } catch (error) {
        els.url.focus();
        toast("浏览器不允许读取剪贴板，请按 Ctrl+V 粘贴");
      }
    });
    $("pjUploadStart").addEventListener("click", function () {
      if (state.uploadMode === "link") parseFigmaLink();
      else if (state.uploadMode === "lanhu") parseLanhuProject();
      else parseUploads();
    });
    $("pjUploadSample").addEventListener("click", useSampleUpload);
    if ($("pjFigHelp")) $("pjFigHelp").addEventListener("click", function () {
      setHelpOpen(this.getAttribute("aria-expanded") !== "true");
    });

    /* Dropping a design anywhere on the stage is a real drop target, not just
       copy in the empty state. A full-stage overlay says what will happen. */
    function isFileDrag(event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      return Boolean(types && Array.prototype.indexOf.call(types, "Files") > -1);
    }
    var fileDragTimer = 0;
    var projectRoot = $("projectPage");
    projectRoot.addEventListener("dragenter", function (event) {
      if (!isFileDrag(event) || !$("pjUploadDialog").hidden) return;
      event.preventDefault();
      window.clearTimeout(fileDragTimer);
      $("pjFileOver").hidden = false;
    });
    projectRoot.addEventListener("dragover", function (event) {
      if (!isFileDrag(event) || !$("pjUploadDialog").hidden) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      window.clearTimeout(fileDragTimer);
      $("pjFileOver").hidden = false;
    });
    projectRoot.addEventListener("dragleave", function (event) {
      if (!isFileDrag(event)) return;
      window.clearTimeout(fileDragTimer);
      fileDragTimer = window.setTimeout(function () {
        $("pjFileOver").hidden = true;
      }, 90);
    });
    projectRoot.addEventListener("drop", function (event) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      window.clearTimeout(fileDragTimer);
      $("pjFileOver").hidden = true;
      if (!$("pjUploadDialog").hidden) return;
      openUploadDialog();
      setUploadMode("file");
      addUploadFiles(event.dataTransfer.files);
      parseUploads();
    });

    $("pjTreeFab").addEventListener("click", openTreeDrawer);
    $("pjScrim").addEventListener("click", closeTreeDrawer);

    if ($("pjShiftTipDismiss")) {
      $("pjShiftTipDismiss").addEventListener("click", function () {
        try { localStorage.setItem("yt_show_select_tip_off", "1"); } catch (error) { /* ignore */ }
        hideShiftTip();
      });
    }

    if ($("pjSelBar")) {
      $("pjSelBar").addEventListener("click", function (event) {
        var button = event.target.closest("[data-sel-act]");
        if (!button) return;
        event.stopPropagation();
        var action = button.getAttribute("data-sel-act");
        var rect = button.getBoundingClientRect();
        if (action === "download") {
          downloadSelectedPng();
        } else if (action === "slices") {
          openSlicePopover({ x: Math.max(12, Math.min(window.innerWidth - 380, rect.left)), y: Math.max(12, rect.top - 400) });
        } else if (action === "move") {
          openSelectionMove({ x: rect.left, y: rect.top });
        } else if (action === "copy") {
          copySelectedBoards();
          toast("已复制 " + selectedCount() + " 张设计图");
        } else if (action === "delete") {
          deleteSelectedBoards();
        } else if (action === "clear") {
          clearBoardSelection();
        }
      });
    }

    /* zoom */
    Array.prototype.forEach.call(document.querySelectorAll("[data-zoom]"), function (button) {
      button.addEventListener("click", function () {
        var action = button.getAttribute("data-zoom");
        if (action === "in") setZoom(state.zoom * 1.2);
        if (action === "out") setZoom(state.zoom / 1.2);
        if (action === "full") toggleFull();
      });
    });

    $("pjZoomNum").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("pjZoomMenu");
      var opening = menu.hidden;
      closeMenus();
      if (opening) menu.hidden = false;
    });

    $("pjZoomMenu").addEventListener("click", function (event) {
      var button = event.target.closest("[data-setzoom]");
      if (!button) return;
      var value = button.getAttribute("data-setzoom");
      closeMenus();
      if (value === "fit") fit();
      /* The menu is labelled in Lanhu's picture percent. */
      else setZoom(Number(value) * activeLanhuRatio());
    });

    $("pjExitFull").addEventListener("click", toggleFull);

    function screenAtPoint(clientX, clientY) {
      var direct = document.elementFromPoint(clientX, clientY);
      var found = direct && direct.closest(".pj-screen");
      if (found) return found;
      return Array.prototype.find.call(document.querySelectorAll(".pj-screen"), function (screen) {
        var rect = visualRect(screen);
        return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
      }) || null;
    }

    function clearEyedropperMode() {
      state.eyedropper = false;
      state.eyedropperShot = null;
      $("projectPage").classList.remove("is-eyedropper", "is-eyedropper-ready");
      var button = document.querySelector('[data-sp-tool="eyedropper"]');
      if (button) button.classList.remove("is-active");
      $("pjEyedropperLoupe").hidden = true;
    }

    async function prepareEyedropper() {
      state.eyedropperShot = null;
      $("projectPage").classList.remove("is-eyedropper-ready");
      var ref = { gi: state.gi, bi: state.bi, key: boardKeyOf(state.gi, state.bi), board: activeBoard() };
      try {
        var shots = await renderBoardShots([ref], 3);
        if (!state.eyedropper || state.gi !== ref.gi || state.bi !== ref.bi) return;
        state.eyedropperShot = shots[0] || null;
        if (state.eyedropperShot) $("projectPage").classList.add("is-eyedropper-ready");
      } catch (error) {
        toast("无法读取该设计稿像素");
      }
    }

    function updateEyedropperLoupe(clientX, clientY) {
      var screen = screenAtPoint(clientX, clientY);
      var shot = state.eyedropperShot;
      if (!screen || !shot || !shot.canvas) { $("pjEyedropperLoupe").hidden = true; return; }
      var rect = visualRect(screen);
      var nx = Math.max(0, Math.min(0.999999, (clientX - rect.left) / Math.max(1, rect.width)));
      var ny = Math.max(0, Math.min(0.999999, (clientY - rect.top) / Math.max(1, rect.height)));
      var source = shot.canvas;
      var ctx = source.getContext("2d");
      var px = Math.min(source.width - 1, Math.floor(nx * source.width));
      var py = Math.min(source.height - 1, Math.floor(ny * source.height));
      var size = 12;
      var sx = Math.max(0, Math.min(source.width - size, px - 6));
      var sy = Math.max(0, Math.min(source.height - size, py - 6));
      var data = ctx.getImageData(sx, sy, size, size).data;
      var loupe = $("pjEyedropperCanvas");
      var lctx = loupe.getContext("2d");
      lctx.imageSmoothingEnabled = false;
      lctx.clearRect(0, 0, 96, 96);
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          var index = (y * size + x) * 4;
          lctx.fillStyle = "rgb(" + data[index] + "," + data[index + 1] + "," + data[index + 2] + ")";
          lctx.fillRect(x * 8, y * 8, 8, 8);
        }
      }
      var center = ((py - sy) * size + (px - sx)) * 4;
      var hex = "#" + [data[center], data[center + 1], data[center + 2]].map(function (value) { return ("0" + value.toString(16)).slice(-2); }).join("").toUpperCase();
      var rgb = "RGB " + data[center] + ", " + data[center + 1] + ", " + data[center + 2];
      $("pjEyedropperLoupeHex").textContent = hex;
      $("pjEyedropperLoupeRgb").textContent = rgb;
      var pop = $("pjEyedropperLoupe");
      pop.hidden = false;
      pop.style.left = Math.max(8, Math.min(window.innerWidth - 112, clientX + 18)) + "px";
      pop.style.top = Math.max(8, Math.min(window.innerHeight - 150, clientY + 18)) + "px";
    }

    async function pickScreenColor(clientX, clientY) {
      var screen = screenAtPoint(clientX, clientY);
      if (!screen) { toast("请点击设计稿区域取色"); return; }
      var rect = visualRect(screen);
      var nx = Math.max(0, Math.min(0.999999, (clientX - rect.left) / Math.max(1, rect.width)));
      var ny = Math.max(0, Math.min(0.999999, (clientY - rect.top) / Math.max(1, rect.height)));
      var shot = state.eyedropperShot;
      clearEyedropperMode();
      try {
        if (!shot) {
          var ref = { gi: state.gi, bi: state.bi, key: boardKeyOf(state.gi, state.bi), board: activeBoard() };
          shot = (await renderBoardShots([ref], 3))[0];
        }
        if (!shot || !shot.canvas) throw new Error("empty");
        var ctx = shot.canvas.getContext("2d");
        var px = Math.min(shot.canvas.width - 1, Math.floor(nx * shot.canvas.width));
        var py = Math.min(shot.canvas.height - 1, Math.floor(ny * shot.canvas.height));
        var pixel = ctx.getImageData(px, py, 1, 1).data;
        var hex = "#" + [pixel[0], pixel[1], pixel[2]].map(function (value) { return ("0" + value.toString(16)).slice(-2); }).join("").toUpperCase();
        var rgb = "RGB " + pixel[0] + ", " + pixel[1] + ", " + pixel[2];
        state.pickedColor = { hex: hex, rgb: rgb };
        toast("已提取 " + hex);
        $("pjEyedropperSwatch").style.background = hex;
        $("pjEyedropperHex").textContent = hex;
        $("pjEyedropperRgb").textContent = rgb;
        var pop = $("pjEyedropperPop");
        pop.hidden = false;
        var popRect = pop.getBoundingClientRect();
        pop.style.left = Math.max(12, Math.min(window.innerWidth - popRect.width - 12, clientX + 14)) + "px";
        pop.style.top = Math.max(12, Math.min(window.innerHeight - popRect.height - 12, clientY + 14)) + "px";
      } catch (error) {
        toast("无法读取该像素，请使用本地导入图片");
      }
    }

    function clampUnit(value) { return Math.max(0, Math.min(1, value)); }

    /* canvas interactions */
    var canvas = $("pjCanvas");

    canvas.addEventListener("pointermove", function (event) {
      if (state.eyedropper) updateEyedropperLoupe(event.clientX, event.clientY);
    }, true);

    canvas.addEventListener("click", function (event) {
      if (state.eyedropper) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pickScreenColor(event.clientX, event.clientY);
        return;
      }
      if (state.tab !== "design" || state.specMode || event.target.closest(".pj-canvas-element")) return;
      if (state.canvasTool !== "text") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var point = canvasFramePoint(event);
      if (point) openElementDialog(state.canvasTool, "", point.x, point.y);
    }, true);

    function connectorCurve(start, end) {
      var forward = end.x >= start.x;
      var bend = Math.max(60, Math.abs(end.x - start.x) * 0.45) * (forward ? 1 : -1);
      var lift = Math.max(36, Math.abs(end.x - start.x) * 0.18);
      return "M" + start.x + " " + start.y + " C" + (start.x + bend) + " " + (start.y - lift) + " " + (end.x - bend) + " " + (end.y - lift) + " " + end.x + " " + end.y;
    }

    function connectorHandleAt(clientX, clientY) {
      return Array.prototype.find.call(document.querySelectorAll("[data-connector-handle]"), function (handle) {
        var rect = handle.getBoundingClientRect();
        return clientX >= rect.left - 5 && clientX <= rect.right + 5 && clientY >= rect.top - 5 && clientY <= rect.bottom + 5;
      }) || null;
    }

    function connectorBoardAt(clientX, clientY) {
      return Array.prototype.find.call(document.querySelectorAll("#pjZoom .pj-artboard"), function (board) {
        var rect = board.getBoundingClientRect();
        return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
      }) || null;
    }

    function clearConnectorTargets() {
      Array.prototype.forEach.call(document.querySelectorAll(".is-connector-target"), function (board) {
        board.classList.remove("is-connector-target");
      });
    }

    function cancelConnectorDrawing() {
      if (!state.connectorDrawing) return;
      var pointerId = state.connectorDrawing.pointerId;
      state.connectorDrawing = null;
      clearConnectorTargets();
      try { canvas.releasePointerCapture(pointerId); } catch (error) { /* synthetic events */ }
      renderCanvasConnectors();
    }

    canvas.addEventListener("pointerdown", function (event) {
      if (state.tab !== "design" || state.specMode || state.canvasTool !== "connector" || event.button !== 0) return;
      var handle = event.target.closest("[data-connector-handle]") || connectorHandleAt(event.clientX, event.clientY);
      if (!handle) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var sourceKey = handle.getAttribute("data-connector-handle");
      var group = state.project.groups[state.gi];
      if (!sourceKey || !group) return;
      state.selectedElementId = "";
      renderCanvasConnectors();
      var layer = document.querySelector("[data-connector-layer]");
      var preview = document.createElementNS("http://www.w3.org/2000/svg", "path");
      preview.setAttribute("class", "pj-connector-path pj-connector-preview");
      preview.setAttribute("data-connector-preview", "true");
      preview.setAttribute("marker-end", "url(#pj-connector-arrow)");
      if (layer) layer.appendChild(preview);
      var handleRect = handle.getBoundingClientRect();
      var frameRect = document.querySelector("#pjZoom .pj-group-frame").getBoundingClientRect();
      var zoom = state.zoom || 1;
      state.connectorDrawing = {
        sourceBoardKey: sourceKey,
        pointerId: event.pointerId,
        start: { x: (handleRect.left + handleRect.width / 2 - frameRect.left) / zoom, y: (handleRect.top + handleRect.height / 2 - frameRect.top) / zoom }
      };
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic events */ }
    }, true);

    canvas.addEventListener("pointermove", function (event) {
      if (!state.connectorDrawing || event.pointerId !== state.connectorDrawing.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var point = canvasFramePoint(event);
      var preview = document.querySelector("[data-connector-preview]");
      if (point && preview) preview.setAttribute("d", connectorCurve(state.connectorDrawing.start, point));
      clearConnectorTargets();
      var target = connectorBoardAt(event.clientX, event.clientY);
      if (target && target.getAttribute("data-stable-key") !== state.connectorDrawing.sourceBoardKey) target.classList.add("is-connector-target");
    }, true);

    canvas.addEventListener("pointerup", function (event) {
      if (!state.connectorDrawing || event.pointerId !== state.connectorDrawing.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var drawing = state.connectorDrawing;
      var target = connectorBoardAt(event.clientX, event.clientY);
      var targetKey = target && target.getAttribute("data-stable-key");
      var group = state.project.groups[state.gi];
      state.connectorDrawing = null;
      clearConnectorTargets();
      try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* synthetic events */ }
      if (!targetKey || targetKey === drawing.sourceBoardKey || !group) {
        renderCanvasConnectors();
        toast("已取消连线");
        return;
      }
      state.canvasElements.push({
        id: "elm_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
        type: "connector", groupId: stableGroupKey(group),
        sourceBoardKey: drawing.sourceBoardKey, targetBoardKey: targetKey,
        x: 0, y: 0, width: 1, height: 1, text: "", url: "", points: [],
        color: "#2878FF", strokeWidth: 3
      });
      renderCanvas();
      fit();
      saveCanvasMeta();
      toast("连线已保存");
    }, true);

    canvas.addEventListener("pointercancel", function (event) {
      if (!state.connectorDrawing || event.pointerId !== state.connectorDrawing.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelConnectorDrawing();
    }, true);

    canvas.addEventListener("wheel", function (event) {
      if (state.tab !== "design") return;
      event.preventDefault();
      if (!$("pjContext").hidden) closeBoardContext();
      if (event.ctrlKey || event.metaKey || true) {
        var factor = Math.exp(-event.deltaY * 0.0014);
        setZoom(state.zoom * factor, event.clientX, event.clientY);
      }
    }, { passive: false });

    var marqueeEl = document.createElement("div");
    marqueeEl.className = "pj-marquee";
    marqueeEl.hidden = true;
    canvas.appendChild(marqueeEl);

    function canvasPoint(event) {
      var rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    function beginMarquee(event) {
      var point = canvasPoint(event);
      state.marquee = { x0: point.x, y0: point.y, x1: point.x, y1: point.y, additive: event.shiftKey };
      marqueeEl.hidden = false;
      updateMarqueeBox();
    }

    function updateMarqueeBox() {
      if (!state.marquee) return;
      var m = state.marquee;
      marqueeEl.style.left = Math.min(m.x0, m.x1) + "px";
      marqueeEl.style.top = Math.min(m.y0, m.y1) + "px";
      marqueeEl.style.width = Math.abs(m.x1 - m.x0) + "px";
      marqueeEl.style.height = Math.abs(m.y1 - m.y0) + "px";
    }

    function commitMarquee() {
      if (!state.marquee) return;
      var left = Math.min(state.marquee.x0, state.marquee.x1);
      var top = Math.min(state.marquee.y0, state.marquee.y1);
      var right = Math.max(state.marquee.x0, state.marquee.x1);
      var bottom = Math.max(state.marquee.y0, state.marquee.y1);
      var keys = [];
      Array.prototype.forEach.call(document.querySelectorAll(".pj-artboard"), function (artboard) {
        var wrap = artboard.querySelector(".pj-screen-wrap");
        if (!wrap) return;
        var r = visualRect(wrap);
        var canvasRect = canvas.getBoundingClientRect();
        var x0 = r.left - canvasRect.left;
        var y0 = r.top - canvasRect.top;
        var x1 = x0 + r.width;
        var y1 = y0 + r.height;
        if (x1 >= left && x0 <= right && y1 >= top && y0 <= bottom) {
          keys.push(artboard.getAttribute("data-sel-key"));
        }
      });
      state.marquee = null;
      marqueeEl.hidden = true;
      if (keys.length || !state.marqueeAdditive) selectBoardKeys(keys, state.marqueeAdditive);
    }

    function startPan(event) {
      state.dragging = {
        x: event.clientX,
        y: event.clientY,
        panX: state.panX,
        panY: state.panY
      };
      canvas.classList.add("is-dragging");
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
    }

    canvas.addEventListener("pointerdown", function (event) {
      if (event.target.closest(".pj-comment-pin, .pj-zoombar, .pj-zoom-menu, .pj-exit-full, .pj-tree-fab, .pj-spec-fab")) return;
      /* Never start a canvas drag from a control: capturing the pointer here
         swallows its click (the empty-state upload button used to be dead). */
      if (event.target.closest("button, a, input, textarea, select, label, .pj-empty, .pj-dialog, [contenteditable='true']")) return;
      if (state.tab !== "design") return;
      closeBoardContext();
      if (state.specMode && event.target.closest(".pj-screen")) return;
      if (state.commentMode && event.target.closest(".pj-screen")) return;

      var onBoard = Boolean(event.target.closest(".pj-artboard"));
      if (event.button === 1 || state.spaceHeld) {
        event.preventDefault();
        startPan(event);
        return;
      }
      if (event.button === 2) {
        state.armMarquee = { x: event.clientX, y: event.clientY, additive: event.shiftKey, context: true, pointerId: event.pointerId };
        return;
      }
      if (event.button !== 0) return;
      if (event.shiftKey) {
        state.armMarquee = { x: event.clientX, y: event.clientY, additive: true, context: false, pointerId: event.pointerId };
        return;
      }
      if (onBoard) return;
      startPan(event);
    });

    canvas.addEventListener("pointermove", function (event) {
      if (state.marquee) {
        var p = canvasPoint(event);
        state.marquee.x1 = p.x;
        state.marquee.y1 = p.y;
        updateMarqueeBox();
        return;
      }
      if (state.armMarquee) {
        var dx = event.clientX - state.armMarquee.x;
        var dy = event.clientY - state.armMarquee.y;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          state.marqueeAdditive = state.armMarquee.additive;
          state.armMarqueeMoved = true;
          try { canvas.setPointerCapture(state.armMarquee.pointerId); } catch (error) { /* ignore */ }
          beginMarquee({ clientX: state.armMarquee.x, clientY: state.armMarquee.y, shiftKey: state.armMarquee.additive });
          var mp = canvasPoint(event);
          state.marquee.x1 = mp.x;
          state.marquee.y1 = mp.y;
          updateMarqueeBox();
        }
        return;
      }
      if (state.dragging) {
        state.panX = state.dragging.panX + (event.clientX - state.dragging.x);
        state.panY = state.dragging.panY + (event.clientY - state.dragging.y);
        applyTransform();
        return;
      }
      if (state.tab !== "design") return;
      if (state.specMode) {
        var layer = event.target.closest("[data-spec-name]");
        if (layer !== state.specHover) {
          state.specHover = layer;
          updateSpecOverlays();
        }
        return;
      }
      if (state.specHover) {
        state.specHover = null;
        updateSpecOverlays();
      }
    });

    canvas.addEventListener("pointerleave", function () {
      if (!state.specHover) return;
      state.specHover = null;
      updateSpecOverlays();
    });

    function endDrag(event) {
      var changed = false;
      if (state.armMarquee) {
        var moved = state.armMarqueeMoved;
        var contextMode = state.armMarquee.context;
        state.armMarquee = null;
        state.armMarqueeMoved = false;
        try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
        if (state.marquee) {
          commitMarquee();
          changed = true;
          if (contextMode) state.suppressContext = Date.now() + 400;
          else state.suppressClick = true;
        }
        return changed;
      }
      if (!state.dragging) return changed;
      state.dragging = null;
      canvas.classList.remove("is-dragging");
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch (error) {
        /* ignore */
      }
      return changed;
    }
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", function (event) {
      endDrag(event);
      if (state.marquee) {
        state.marquee = null;
        marqueeEl.hidden = true;
      }
      state.armMarquee = null;
      state.armMarqueeMoved = false;
    });

    canvas.addEventListener("contextmenu", function (event) {
      if (state.tab !== "design" || state.specMode) return;
      event.preventDefault();
      if (state.suppressContext && Date.now() < state.suppressContext) {
        state.suppressContext = 0;
        return;
      }
      var artboard = event.target.closest(".pj-artboard");
      if (!artboard) {
        clearBoardSelection();
        return;
      }
      var key = artboard.getAttribute("data-sel-key");
      var parts = key.split("-");
      if (!state.selBoards[key]) selectBoard(Number(parts[0]), Number(parts[1]), false);
      openBoardContext(event.clientX, event.clientY, key);
    });

    $("pjContextBody").addEventListener("click", async function (event) {
      var back = event.target.closest("[data-pjctx-back]");
      if (back) {
        $("pjContextBody").innerHTML = contextMenuHtml();
        $("pjContext").classList.remove("is-sub");
        return;
      }
      var customGroupButton = event.target.closest("[data-pjctx-custom-group]");
      if (customGroupButton) {
        await assignSelectedDesignsToGroup(customGroupButton.getAttribute("data-pjctx-custom-group"));
        closeBoardContext();
        return;
      }
      var groupButton = event.target.closest("[data-pjctx-group]");
      if (groupButton) {
        var target = groupButton.getAttribute("data-pjctx-group");
        if (target === "unassigned") {
          await assignSelectedDesignsToGroup("");
        } else {
          var mode = $("pjContext").getAttribute("data-pjctx-mode");
          moveSelectedToGroup(Number(target), mode === "add");
        }
        closeBoardContext();
        return;
      }
      var action = event.target.closest("[data-pjctx]");
      if (!action) return;
      handleBoardContextAction(action.getAttribute("data-pjctx"));
    });

    canvas.addEventListener("click", function (event) {
      if (state.tab !== "design") return;
      if (state.suppressClick) {
        state.suppressClick = false;
        return;
      }
      if (state.specMode && !state.commentMode) {
        var measureEl = event.target.closest(".pj-spec-mlabel, .pj-sp-size");
        if (measureEl) {
          event.preventDefault();
          copyText(measureEl.getAttribute("data-copy") || measureEl.textContent, "复制成功");
          return;
        }
        var specLayer = event.target.closest("[data-spec-name]");
        if (specLayer) {
          event.preventDefault();
          if (event.shiftKey && state.specSel) {
            if (state.specLock === specLayer) {
              state.specLock = null;
              toast("已取消测量锁定");
            } else if (specLayer !== state.specSel) {
              state.specLock = specLayer;
              toast("已锁定测量图层；Shift+点击可取消");
            }
            updateSpecOverlays();
            return;
          }
          if (event.altKey) {
            var parent = specLayer.parentElement && specLayer.parentElement.closest("[data-spec-name]");
            if (parent) specLayer = parent;
          }
          selectSpecLayer(specLayer);
          return;
        }
        if (!event.target.closest(".pj-screen")) {
          clearSpecSelection();
          return;
        }
      }
      var pin = event.target.closest(".pj-comment-pin");
      if (pin) {
        event.stopPropagation();
        var id = pin.getAttribute("data-comment");
        var key = pin.closest(".pj-screen-wrap").getAttribute("data-board-key");
        var found = ((state.comments[state.pid] || {})[key] || []).filter(function (c) { return c.id === id; })[0];
        if (found) {
          found.boardKey = key;
          openCommentPop(pin, found);
        }
        return;
      }
      if (!state.commentMode) {
        if (event.target.closest("[contenteditable='true']")) return;
        var artboard = event.target.closest(".pj-artboard");
        if (artboard) {
          var bkey = artboard.getAttribute("data-sel-key");
          if (bkey) {
            var bparts = bkey.split("-");
            if (event.shiftKey) selectBoardRange(Number(bparts[0]), Number(bparts[1]));
            else selectBoard(Number(bparts[0]), Number(bparts[1]), event.ctrlKey || event.metaKey);
          }
          return;
        }
        if (!event.target.closest("button, a, input, textarea, select, label, .pj-zoombar, .pj-zoom-menu, .pj-empty")) {
          clearBoardSelection();
        }
        return;
      }
      var screen = event.target.closest(".pj-screen");
      if (!screen) return;
      var wrap = screen.parentElement;
      var point = commentPoint(screen, event.clientX, event.clientY);
      state.pendingComment = {
        boardKey: wrap.getAttribute("data-board-key"),
        x: point.x,
        y: point.y
      };
      var marker = document.createElement("span");
      marker.className = "pj-comment-pin";
      marker.style.left = point.x + "%";
      marker.style.top = point.y + "%";
      marker.innerHTML = "<span>+</span>";
      wrap.appendChild(marker);
      state.commentPreview = marker;
      openCommentPop(marker, null);
      window.setTimeout(function () {
        if (marker.parentElement) marker.parentElement.removeChild(marker);
      }, 0);
    });

    canvas.addEventListener("dblclick", function (event) {
      if (state.tab !== "design" || state.specMode || state.commentMode) return;
      if (event.target.closest("input, textarea, [contenteditable='true'], .pj-comment-pin")) return;
      var artboard = event.target.closest(".pj-artboard");
      if (!artboard && event.clientX != null && event.clientY != null) {
        Array.prototype.forEach.call(document.querySelectorAll(".pj-artboard"), function (item) {
          if (artboard) return;
          var rect = item.getBoundingClientRect();
          if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
            artboard = item;
          }
        });
      }
      if (!artboard) return;
      var key = artboard.getAttribute("data-sel-key");
      if (!key) return;
      var parts = key.split("-");
      state.gi = Number(parts[0]);
      state.bi = Number(parts[1]);
      state.selBoards = {};
      state.folderSelected = null;
      state.selBoards[key] = true;
      state.specTipShown = true;
      openBoardDetail(state.gi, state.bi);
    });

    /* comment popover */
    $("pjCommentClose").addEventListener("click", closeCommentPop);
    $("pjCommentSend").addEventListener("click", sendComment);
    $("pjCommentResolve").addEventListener("click", function () {
      if (state.commentDraft) toggleCommentResolved(state.commentDraft);
    });
    $("pjCommentApprove").addEventListener("click", function () {
      if (state.commentDraft) approveComment(state.commentDraft);
    });
    $("pjCommentReviewer").addEventListener("change", function () {
      setCommentReviewer($("pjCommentReviewer").value);
    });
    $("pjCommentContextClear").addEventListener("click", function () {
      state.commentEditing = null;
      state.commentReplyTo = null;
      $("pjCommentText").value = "";
      updateCommentContext();
    });
    $("pjCommentThread").addEventListener("click", function (event) {
      var reply = event.target.closest("[data-comment-reply]");
      if (reply) {
        state.commentReplyTo = reply.getAttribute("data-comment-reply");
        state.commentEditing = null;
        updateCommentContext();
        $("pjCommentText").focus();
        return;
      }
      var edit = event.target.closest("[data-comment-edit]");
      if (edit) {
        var target = findComment(state.commentBoardKey, edit.getAttribute("data-comment-edit"));
        if (!target) return;
        state.commentEditing = target.id;
        state.commentReplyTo = null;
        $("pjCommentText").value = target.text || "";
        updateCommentContext();
        $("pjCommentText").focus();
      }
    });
    $("pjCommentText").addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") sendComment();
      if (event.key === "Escape") closeCommentPop();
      if (event.key === "Escape" && !$("pjCommentMentions").hidden) {
        event.stopPropagation();
        $("pjCommentMentions").hidden = true;
        state.commentMention = null;
      }
    });
    $("pjCommentText").addEventListener("input", updateMentionMenu);
    $("pjCommentText").addEventListener("click", updateMentionMenu);
    $("pjCommentMentions").addEventListener("mousedown", function (event) {
      var button = event.target.closest("[data-comment-mention]");
      if (!button) return;
      event.preventDefault();
      applyMention(button.getAttribute("data-comment-mention"), button.getAttribute("data-mention-name") || button.getAttribute("data-comment-mention"));
    });

    /* notification panel */
    $("pjNotifyClose").addEventListener("click", closeNotificationPanel);
    $("pjNotifyReadAll").addEventListener("click", function () {
      var ids = visibleNotifications().filter(function (item) { return !item.readAt; }).map(function (item) { return item.id; });
      if (ids.length) markNotificationRead(ids);
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-notify-filter]"), function (button) {
      button.addEventListener("click", function () {
        state.notificationFilterRead = button.getAttribute("data-notify-filter") || "all";
        renderNotifications();
      });
    });
    $("pjNotifyProject").addEventListener("change", function () {
      state.notificationFilterProject = this.value;
      renderNotifications();
    });
    $("pjNotifyList").addEventListener("click", function (event) {
      var resend = event.target.closest("[data-notify-resend]");
      if (resend) {
        event.preventDefault();
        event.stopPropagation();
        var resendId = resend.getAttribute("data-notify-resend");
        var resendItem = state.notificationItems.filter(function (row) { return row.id === resendId; })[0];
        if (resendItem) resendWebhookNotification(resendItem, resend);
        return;
      }
      var button = event.target.closest("[data-notify-id]");
      if (!button) return;
      var id = button.getAttribute("data-notify-id");
      var item = state.notificationItems.filter(function (row) { return row.id === id; })[0];
      if (item) openNotificationItem(item);
    });
    document.addEventListener("yt-events-open", function (event) {
      var detail = event && event.detail ? event.detail : null;
      if (!detail || !detail.reconnected || !state.pid) return;
      refreshServerComments(state.pid);
      Object.keys(state.designs || {}).forEach(function (designId) {
        reloadDesignFromCloud(designId, { keepBoard: true }).catch(function () { /* next event retries */ });
      });
    });
    document.addEventListener("yt-notification", function (event) {
      loadNotifications(true);
      var detail = event && event.detail ? event.detail : null;
      if (!detail || !state.pid) return;
      var projectId = detail.projectId || null;
      if (projectId && projectId !== state.pid) return;
      if (detail.kind && detail.kind.indexOf("comment.") === 0) {
        refreshServerComments(state.pid);
        return;
      }
      if (detail.kind === "design.saved" || detail.kind === "version.restored") {
        var designId = detail.designId || (detail.payload && detail.payload.designId);
        if (!designId) return;
        reloadDesignFromCloud(designId, { keepBoard: true }).then(function (updated) {
          if (!updated) return;
          if (!$("pjHistory").hidden) openHistory();
          refreshDeliveryBoardIfOpen();
          if (detail.kind === "version.restored") {
            toast("已同步同事恢复的版本 " + ((detail.payload && detail.payload.version) || ""));
          } else {
            toast("已同步同事更新的设计稿「" + ((detail.payload && detail.payload.name) || designId) + "」");
          }
        }).catch(function () { /* the notification itself still shows */ });
      }
    });
    document.addEventListener("click", function (event) {
      if (!$("pjNotifyPop").hidden && !event.target.closest("#pjNotifyPop") && !event.target.closest("[data-pj-action='notify']")) {
        closeNotificationPanel();
      }
    });

    /* share popover */
    Array.prototype.forEach.call(document.querySelectorAll("[data-pj-close]"), function (button) {
      button.addEventListener("click", closeShare);
    });
    $("pjShareDialog").addEventListener("click", function (event) {
      if (event.target === $("pjShareDialog")) closeShare();
    });
    $("pjCopyLink").addEventListener("click", copyLink);
    $("pjSharePerm").addEventListener("click", function (event) {
      event.stopPropagation();
      var menu = $("pjSharePermMenu");
      menu.hidden = !menu.hidden;
      $("pjSharePerm").setAttribute("aria-expanded", menu.hidden ? "false" : "true");
    });
    $("pjSharePermMenu").addEventListener("click", function (event) {
      var button = event.target.closest("[data-share-perm]");
      if (!button) return;
      var download = button.getAttribute("data-share-perm") === "download";
      $("pjSharePermMenu").hidden = true;
      $("pjSharePerm").setAttribute("aria-expanded", "false");
      saveShareOptions({ allowDownload: download }, download ? "链接允许下载原始文件" : "链接改为仅查看");
    });
    $("pjShareExpiry").addEventListener("change", function () {
      saveShareOptions({ expiresInDays: Number(this.value) || 0 }, "链接有效期已更新");
    });
    $("pjSharePasswordSave").addEventListener("click", function () {
      var password = $("pjSharePassword").value;
      saveShareOptions({ password: password }, password ? "访问密码已保存" : "访问密码已清除");
      $("pjSharePassword").value = "";
    });
    if ($("pjShareVersions")) {
      $("pjShareVersions").addEventListener("change", function () {
        saveShareOptions({ allowVersions: this.checked }, this.checked ? "访客可以查看历史版本" : "访客只能看当前版本");
      });
    }
    if ($("pjShareWatermark")) {
      $("pjShareWatermark").addEventListener("change", function () {
        saveShareOptions({ watermark: this.checked }, this.checked ? "画布会叠加水印" : "已关闭水印");
      });
    }
    $("pjShareInviteBtn").addEventListener("click", inviteThroughShare);
    $("pjShareInviteInput").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        inviteThroughShare();
      }
    });
    $("pjShareTipClose").addEventListener("click", function () {
      $("pjShareTip").hidden = true;
    });
    document.addEventListener("click", function (event) {
      if ($("pjShareDialog").hidden) return;
      if (event.target.closest(".pj-share-popover")) return;
      /* the buttons that open the dialog must not also close it: their click
         bubbles here right after openShare() has run */
      if (event.target.closest("#pjShare, #pjSpShare, #pjPresenceBtn, [data-prototype-action=demo-share]")) return;
      closeShare();
    });
    if ($("pjPresenceBtn")) {
      $("pjPresenceBtn").addEventListener("click", togglePresencePop);
    }
    if ($("pjPresencePop")) {
      $("pjPresencePop").addEventListener("click", function (event) {
        var follow = event.target.closest("[data-follow-board]");
        if (!follow) return;
        var key = follow.getAttribute("data-follow-board");
        var match = String(key).match(/^g?(\d+)-b?(\d+)$/);
        if (!match) return;
        showBoardAt(Number(match[1]), Number(match[2]));
        $("pjPresencePop").hidden = true;
        toast("已定位到协作者所在画板");
      });
    }
    document.addEventListener("click", function (event) {
      if ($("pjPresencePop").hidden) return;
      if (event.target.closest("#pjPresence, #pjLive")) return;
      $("pjPresencePop").hidden = true;
    });
    if ($("pjLiveSave")) {
      $("pjLiveSave").addEventListener("click", function () {
        if (!window.Collab) return;
        window.Collab.setName($("pjLiveName").value);
        renderPresence();
        toast("协作昵称已更新");
      });
      $("pjLiveName").addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          $("pjLiveSave").click();
        }
      });
    }
    $("pjCanvas").addEventListener("pointermove", function (event) {
      if (event.pointerType === "touch") return;
      sendCursor(event);
    });
    $("pjCanvas").addEventListener("pointerleave", function () {
      if (window.Collab && state.collabReady) window.Collab.publishCursor(null);
    });

    /* combo download dialog */
    $("pjComboDialog").addEventListener("click", function (event) {
      if (event.target.closest("[data-combo-close]")) {
        closeComboDialog();
        return;
      }
      if (event.target === $("pjComboDialog")) {
        closeComboDialog();
        return;
      }
      if (event.target.closest("#pjComboDownload")) {
        downloadComboImage();
      }
    });
    $("pjComboDialog").addEventListener("change", function (event) {
      var input = event.target;
      if (input.name === "pjComboQuality") state.comboQuality = input.value;
      if (input.name === "pjComboType") state.comboType = input.value;
    });

    /* slice download popover */
    $("pjSlicePop").addEventListener("change", function (event) {
      var input = event.target;
      if (input && input.parentElement && input.parentElement.classList.contains("pj-check")) {
        state.sliceScales[input.value] = input.checked;
      }
    });
    $("pjSliceDownload").addEventListener("click", downloadSlicesFromPopover);
    $("pjEyedropperCopyHex").addEventListener("click", function () {
      if (state.pickedColor) copyText(state.pickedColor.hex, "HEX 已复制");
    });
    $("pjEyedropperCopyRgb").addEventListener("click", function () {
      if (state.pickedColor) copyText(state.pickedColor.rgb, "RGB 已复制");
    });
    $("pjSliceName").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        downloadSlicesFromPopover();
      }
    });

    /* alt panels */
    $("pjAlt").addEventListener("click", function (event) {
      var button = event.target.closest("[data-alt-action]");
      if (!button) return;
      var action = button.getAttribute("data-alt-action");
      toast(action === "upload" ? "上传文档" : action === "newdoc" ? "新建文档" : "打开文档");
    });

    /* outside click / escape */
    document.addEventListener("click", function (event) {
      if (!event.target.closest("[data-spec-format-menu]") && !event.target.closest(".pj-sp-format-menu")) {
        Array.prototype.forEach.call(document.querySelectorAll(".pj-sp-format-menu"), function (menu) {
          if (menu.parentElement) menu.parentElement.removeChild(menu);
        });
      }
      if (!event.target.closest("#pjProjectMenu") && !event.target.closest("#pjNameBtn") &&
          !event.target.closest("#pjMoreMenu") && !event.target.closest("#pjMoreBtn") &&
          !event.target.closest("#pjUserMenu") && !event.target.closest("#pjAvatar") &&
          !event.target.closest("#pjZoomMenu") && !event.target.closest("#pjZoomNum") &&
          !event.target.closest("#pjSpZoom") && !event.target.closest("#pjSpecSettingsPop")) {
        closeMenus();
      }
      if (!event.target.closest("#pjCommentPop") && !event.target.closest(".pj-comment-pin") &&
          !event.target.closest(".pj-screen") && !$("pjCommentPop").hidden) {
        closeCommentPop();
      }
      var eventPath = event.composedPath ? event.composedPath() : [];
      if (!$("pjContext").hidden && eventPath.indexOf($("pjContext")) < 0 && !event.target.closest("#pjSelBar")) {
        closeBoardContext();
      }
      if ((!$("pjTreeMoreMenu").hidden || !$("pjTreeSortPopover").hidden) &&
          !event.target.closest("#pjTreeMoreMenu") && !event.target.closest("#pjTreeSortPopover") &&
          !event.target.closest("#pjTreeMoreBtn") && !event.target.closest("#pjTreeSortBtn")) {
        closeTreeMenu();
      }
      if (!$("pjGroupContext").hidden && !event.target.closest("#pjGroupContext") &&
          !event.target.closest(".pj-group-row")) {
        closeGroupContext();
      }
      if (!$("pjSlicePop").hidden && !event.target.closest("#pjSlicePop") && !event.target.closest("[data-pjctx]")) {
        closeSlicePopover();
      }
    });

    document.addEventListener("keydown", function (event) {
      var editing = /^(INPUT|TEXTAREA)$/.test((event.target.tagName || "").toUpperCase()) || event.target.isContentEditable;
      if (!editing && state.tab === "design" && event.shiftKey && String(event.key || "").toLowerCase() === "n" &&
          $("pjGroupDialog").hidden && $("pjContext").hidden && $("pjGroupContext").hidden) {
        event.preventDefault();
        closeTreeMenu();
        ensureCanvasLoaded().then(function () { openGroupDialog("create", "", ""); });
        return;
      }
      if (event.key === "Escape") {
        /* the prototype editor owns its whole layering (share dialog, demo, device
           menu) through its own keydown handler */
        if (state.proto) return;
        if (state.prototypeDemo && !$("pjProtoDeviceMenu").hidden) { $("pjProtoDeviceMenu").hidden = true; return; }
        if (state.prototypeDemo) {
          closePrototypeDemo();
          return;
        }
        if ($("pjTokenAliasDialog") && !$("pjTokenAliasDialog").hidden) {
          closeTokenAliasDialog();
          return;
        }
        if ($("pjVerifyDialog") && !$("pjVerifyDialog").hidden) {
          closeVerifyDialog();
          return;
        }
        if ($("pjQaDialog") && !$("pjQaDialog").hidden) {
          closeQaDialog();
          return;
        }
        if (!$("pjSpMoreMenu").hidden || !$("pjShortcutsPop").hidden || !$("pjSpecSettingsPop").hidden || !$("pjEyedropperPop").hidden) {
          $("pjSpMoreMenu").hidden = true;
          $("pjShortcutsPop").hidden = true;
          $("pjSpecSettingsPop").hidden = true;
          $("pjEyedropperPop").hidden = true;
          return;
        }
        if (state.eyedropper) {
          clearEyedropperMode();
          $("pjEyedropperPop").hidden = true;
          return;
        }
        if (state.connectorDrawing) {
          cancelConnectorDrawing();
          return;
        }
        if (!$("pjSpBlSearchBox").hidden) {
          $("pjSearchBtn").click();
          return;
        }
        if (!$("pjTreeMoreMenu").hidden || !$("pjTreeSortPopover").hidden) {
          closeTreeMenu();
          return;
        }
        if (!$("pjComboDialog").hidden) {
          closeComboDialog();
          return;
        }
        if (!$("pjSlicePop").hidden) {
          closeSlicePopover();
          return;
        }
        if (!$("pjElementDialog").hidden) {
          closeElementDialog();
          return;
        }
        if (!$("pjGroupDialog").hidden) {
          closeGroupDialog();
          return;
        }
        if (!$("pjContext").hidden) {
          closeBoardContext();
          return;
        }
        if (!$("pjGroupContext").hidden) {
          closeGroupContext();
          return;
        }
        if (selectedCount() && !state.specMode) {
          clearBoardSelection();
          return;
        }
        if (!$("pjUploadDialog").hidden) {
          closeUploadDialog();
          return;
        }
        if (!$("pjShareDialog").hidden) {
          closeShare();
          return;
        }
        if (!$("pjCommentPop").hidden) {
          closeCommentPop();
          return;
        }
        if (state.full) {
          toggleFull();
          return;
        }
        if (state.specDrawerOpen) {
          closeSpecDrawer();
          return;
        }
        if (state.specMode) {
          closeBoardDetail();
          return;
        }
        closeMenus();
        closeTreeDrawer();
        return;
      }
      if (editing || state.tab !== "design") return;
      if (event.key === " " || event.key === "Spacebar") {
        if (!state.spaceHeld) {
          state.spaceHeld = true;
          canvas.classList.add("is-space");
        }
        event.preventDefault();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === "a" || event.key === "A")) {
        if (state.specMode) return;
        var group = state.project.groups[state.gi];
        if (!group) return;
        event.preventDefault();
        var allKeys = boardKeysForGroup(state.gi);
        selectBoardKeys(allKeys, false);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === "c" || event.key === "C")) {
        if (selectedCount()) {
          event.preventDefault();
          copySelectedBoards();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === "v" || event.key === "V")) {
        if (state.boardClipboard) {
          event.preventDefault();
          pasteBoards();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === "z" || event.key === "Z")) {
        if (state.lastDeleted) {
          event.preventDefault();
          undoDelete();
        }
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (state.specMode) return;
        if (selectedCount()) {
          event.preventDefault();
          deleteSelectedBoards();
        }
        return;
      }
      if (state.specMode && event.key === "Tab") {
        var screen = specScreen();
        if (!screen) return;
        var layers = [screen].concat(Array.prototype.slice.call(screen.querySelectorAll("[data-spec-name]")));
        var current = state.specSel ? layers.indexOf(state.specSel) : -1;
        var step = event.shiftKey ? -1 : 1;
        var next = (current + step + layers.length) % layers.length;
        event.preventDefault();
        selectSpecLayer(layers[next]);
        return;
      }
      if (event.key === "i" || event.key === "I" || event.key === "m" || event.key === "M") {
        event.preventDefault();
        toggleBoardDetail();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoom(state.zoom * 1.2);
      } else if (event.key === "-") {
        event.preventDefault();
        setZoom(state.zoom / 1.2);
      } else if (event.key === "0") {
        event.preventDefault();
        fit();
      }
    });

    document.addEventListener("keyup", function (event) {
      if (event.key === " " || event.key === "Spacebar") {
        state.spaceHeld = false;
        canvas.classList.remove("is-space");
      }
    });
    window.addEventListener("blur", function () {
      state.spaceHeld = false;
      canvas.classList.remove("is-space");
    });

    var onResize = throttleFrame(function () {
      if (state.tab !== "design") return;
      if (window.innerWidth >= 768) $("pjSpec").classList.remove("is-collapsed");
      renderCanvas();
      fit();
      window.requestAnimationFrame(fit);
      window.setTimeout(fit, 90);
      if (window.innerWidth >= 768) closeTreeDrawer();
    });
    window.addEventListener("resize", onResize);
  }

  /* ------------------------------ public ----------------------------- */

  /* Designs made on another machine are stored on the server; pull the missing
     or newer ones into this browser's cache so the project opens with the same
     boards without uploading and parsing the file again. Comparing updatedAt
     matters when the same design id was re-saved elsewhere (CLI, another
     machine, a version restore): the local copy is then older content, and
     keeping it would make version comparison and delivery read stale data. */
  async function syncDesignsFromCloud(pid, localList) {
    if (!window.YTCloud || !window.YTCloud.listDesigns) return null;
    var status = window.YTCloud.status ? window.YTCloud.status() : null;
    if (status && status.online === false) return null;
    var meta = await window.YTCloud.listDesigns(pid);
    if (!Array.isArray(meta)) return null;
    var cloudIds = {};
    meta.forEach(function (item) { if (item && item.id) cloudIds[item.id] = true; });
    var localById = {};
    (localList || []).forEach(function (design) {
      if (design && design.id) localById[design.id] = design;
    });
    var wanted = [];
    var metadataChanged = false;
    meta.forEach(function (item) {
      if (!item || !item.id) return;
      var local = localById[item.id];
      if (!local) {
        wanted.push({ meta: item, missing: true });
        return;
      }
      var cloudVersion = Number(item.parserVersion || 0);
      if (cloudVersion && Number(local.parserVersion || 0) < cloudVersion) {
        local.parserVersion = cloudVersion;
        local.format = item.format || local.format;
        metadataChanged = true;
      }
      var localAt = Date.parse(local.updatedAt || "");
      var cloudAt = Date.parse(item.updatedAt || "");
      /* A local copy without a server timestamp predates this sync rule and
         could be stale; refresh it once. */
      if (!isFinite(localAt) || (isFinite(cloudAt) && cloudAt > localAt)) {
        wanted.push({ meta: item, missing: false });
      }
    });
    /* A design that was synced before (it has a server timestamp) but is no
       longer on the server was deleted elsewhere; drop the local ghost. Local
       designs without a timestamp may simply never have been uploaded. */
    var removed = 0;
    var merged = (localList || []).filter(function (design) {
      var drop = Boolean(design && design.id && design.updatedAt && !cloudIds[design.id]);
      if (drop) removed += 1;
      return !drop;
    });
    if (!wanted.length && !removed) {
      if (!metadataChanged) return null;
      await window.DI.save(pid, merged);
      return { list: merged, pulled: 0, updated: 0, removed: 0 };
    }
    var pulled = 0;
    var updated = 0;
    for (var i = 0; i < wanted.length; i += 1) {
      try {
        var full = await window.YTCloud.getDesign(pid, wanted[i].meta.id);
        if (!full || !full.id) continue;
        full.updatedAt = wanted[i].meta.updatedAt || full.updatedAt;
        full.parserVersion = Number(wanted[i].meta.parserVersion || full.parserVersion || 0);
        full.format = wanted[i].meta.format || full.format;
        var at = -1;
        for (var j = 0; j < merged.length; j += 1) {
          if (merged[j] && merged[j].id === full.id) { at = j; break; }
        }
        if (at >= 0) {
          merged[at] = full;
          updated += 1;
        } else {
          merged.push(full);
          pulled += 1;
        }
      } catch (error) {
        /* one design failing shouldn't stop the rest */
      }
    }
    if (!pulled && !updated && !removed) return null;
    await window.DI.save(pid, merged);
    return { list: merged, pulled: pulled, updated: updated, removed: removed };
  }

  function showProjectPage(pid, options) {
    pid = pid || "demo-project";
    options = options || {};
    if (state.pid === pid && !$("projectPage").hidden) {
      if (options.designId || (options.gi != null && options.bi != null)) focusProjectTarget(options);
      if (options.inspect) {
        state.specTipShown = true;
        setSpecMode(true, { silent: true, tab: "props" });
      } else if (state.specMode) {
        setSpecMode(false, { silent: true });
      }
      if (options.share) openShare();
      if (options.prototype) showPrototypeEditor(options);
      return;
    }
    var meta = projectMeta(pid);
    state.pid = pid;
    state.project = projectData(pid);
    var treeSortConfig = loadTreeSortConfig(pid);
    state.treeSort = treeSortConfig.mode;
    state.treeBoardOrder = treeSortConfig.boardOrder;
    state.approvalRetry = 0;
    loadProjectApproval(pid);
    state.baseGroups = state.project.groups.slice();
    state.designs = {};
    state.designsFromServer = false;
    state.pullingDesigns = false;
    state.canvasGroups = [];
    state.designGroups = {};
    state.canvasElements = [];
    state.prototypeMeta = emptyPrototype();
    state.prototypeDemo = null;
    state.specView = "mark";
    state.codeDraft = null;
    state.codeDraftBoard = "";
    state.codeSelectedId = "";
    state.codeLayerFacts = null;
    state.codeClassMap = {};
    $("projectPage").classList.remove("pj-code-view");
    $("pjCodeStage").hidden = true;
    clearCodeChrome();
    if (state.proto) hidePrototypeEditor();
    $("pjPrototypeDemo").hidden = true;
    state.elementDialog = null;
    state.canvasReady = false;
    state.canvasReadyPromise = null;
    state.canvasSaveChain = Promise.resolve();
    state.canvasRevision = 0;
    state.groupDialog = null;
    window.__DI_DESIGNS = state.designs;
    state.loadSeq += 1;
    var loadSeq = state.loadSeq;
    var baseHasBoards = state.project.groups.some(function (group) { return group.boards.length > 0; });
    state.gi = Math.max(0, Math.min(state.project.startGroup || 0, state.project.groups.length - 1));
    state.bi = 0;
    state.openGroups = {};
    if (state.project.groups[state.gi]) state.openGroups[state.gi] = true;
    state.tab = "design";
    state.commentMode = false;
    state.selBoards = {};
    state.folderSelected = null;
    state.marquee = null;
    state.armMarquee = null;
    state.armMarqueeMoved = false;
    state.lastDeleted = null;
    state.specMode = false;
    setSpecLangMenu(false);
    state.overviewView = null;
    clearSpecFitTimers();
    state.loadingDesigns = true;
    state.specSel = null;
    state.specHover = null;
    state.specTab = "props";
    state.specLang = "css";
    state.collabReady = false;
    state.collabPeers = [];
    state.collabSelf = null;
    state.applyingRemote = false;
    state.lastGroupsSig = "";
    state.lastCommentsSig = "";
    state.lastBoardSig = "";
    state.treeQuery = "";
    state.searchIndex = null;
    state.searchIndexDirty = true;
    if ($("pjSpBlSearch")) $("pjSpBlSearch").value = "";
    showStaleBanner(0);
    setCanvasTool("select");
    state.full = false;
    state.dragging = null;
    state.treeMini = false;
    ensureComments();
    state.commentsLoadedPid = "";
    loadServerComments(pid);
    loadNotifications();
    if (window.YTCloud && window.YTCloud.recordProjectVisit) {
      window.YTCloud.recordProjectVisit(pid).catch(function () { /* local mode */ });
    }

    if ($("pjTokenAliasDialog")) closeTokenAliasDialog();
    if ($("pjQaDialog")) {
      closeQaDialog();
      qaState.designId = "";
      qaState.boardIndex = null;
      qaState.result = null;
      qaState.error = "";
      qaState.loading = false;
    }
    if ($("pjVerifyDialog")) {
      closeVerifyDialog();
      state.verify.designId = "";
      state.verify.fileData = "";
      state.verify.result = null;
      state.verify.history = [];
      state.verify.historyLoading = false;
      state.verify.historyError = "";
    }
    if ($("pjUploadDialog")) {
      $("pjUploadDialog").hidden = true;
      if ($("pjFileOver")) $("pjFileOver").hidden = true;
      state.uploadQueue = [];
      state.parsing = false;
      restoreUploads(pid);
    }
    $("projectPage").hidden = false;
    $("projectPage").classList.remove("pj-fullscreen", "pj-spec-open", "pj-spec-page");
    showOfflineNote();
    $("pjSpHead").hidden = true;
    $("pjSpCrumb").hidden = true;
    $("pjSpHelp").hidden = true;
    $("pjSpSideToggle").hidden = true;
    closeSpecDrawer();
    $("pjSpec").hidden = true;
    $("pjSpecBtn").classList.remove("is-active");
    $("pjSpecBtn").setAttribute("aria-pressed", "false");
    $("pjSpecFab").classList.remove("is-active");
    $("pjSpecFab").setAttribute("aria-pressed", "false");
    $("pjExitFull").hidden = true;
    $("pjTree").classList.remove("is-mini", "is-open");
    $("pjTreeMini").hidden = true;
    closeTreeDrawer();
    closeMenus();
    closeGroupDialog();
    closeElementDialog();
    closeShare();
    closeCommentPop();
    document.body.classList.add("is-project");
    $("pjMenuFolderTitle").textContent = projectFolderTitle(meta);
    bind();
    renderAll();
    setTab("design");
    setupCollab(pid);
    focusProjectTarget(options);
    state.canvasReadyPromise = loadCanvasMeta(pid);

    if (window.YTCloud) {
      window.YTCloud.ensureProject(pid, meta.name, meta.folder, meta.teamId).then(function () {
        if (state.pid === pid) refreshCloudRestore();
      }).catch(function () { /* local mode */ });
    }

    if (window.DI && window.DI.load) {
      window.DI.load(pid).then(async function (localList) {
        if (loadSeq !== state.loadSeq || state.pid !== pid) return;
        var list = localList || [];
        var cloudPulled = 0;
        var cloudUpdated = 0;
        var cloudRemoved = 0;
        var fromServer = false;
        try {
          await cloudChecked();
          if (loadSeq !== state.loadSeq || state.pid !== pid) return;
          var synced = await syncDesignsFromCloud(pid, list);
          fromServer = serverWithinReach();
          if (synced) {
            list = synced.list;
            cloudPulled = synced.pulled;
            cloudUpdated = synced.updated || 0;
            cloudRemoved = synced.removed || 0;
          }
        } catch (error) {
          /* offline, or a server without design storage: stay local */
        }
        if (loadSeq !== state.loadSeq || state.pid !== pid) return;
        state.designsFromServer = fromServer;
        state.loadingDesigns = false;
        $("pjLoading").hidden = true;
        if (!list.length) {
          showStaleBanner(0);
          renderTree();
          renderCanvas();
          fit();
          refreshCloudRestore({ auto: true });
          if (cloudRemoved) toast("已同步云端移除的 " + cloudRemoved + " 个设计稿");
          return;
        }
        mergeDesigns(list, baseHasBoards ? null : { selectId: list[0].id });
        upgradeStaleDesigns(list, pid);
        var savedBoards = list.reduce(function (sum, item) { return sum + (item.artboards ? item.artboards.length : 0); }, 0);
        if (savedBoards) {
          restoreLastBoard();
          var syncBits = [];
          if (cloudPulled) syncBits.push("载入 " + cloudPulled + " 个");
          if (cloudUpdated) syncBits.push("更新 " + cloudUpdated + " 个");
          if (cloudRemoved) syncBits.push("移除 " + cloudRemoved + " 个");
          toast(syncBits.length
            ? "已从云端" + syncBits.join("、") + "设计稿 · " + savedBoards + " 张设计图"
            : "已恢复上次保存的 " + savedBoards + " 张设计图");
        }
        window.requestAnimationFrame(fit);
      }).catch(function () {
        if (loadSeq !== state.loadSeq || state.pid !== pid) return;
        state.loadingDesigns = false;
        $("pjLoading").hidden = true;
        renderTree();
        renderCanvas();
        fit();
      });
    } else {
      state.loadingDesigns = false;
      $("pjLoading").hidden = true;
      renderCanvas();
    }

    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        fit();
        if (options.inspect) {
          state.specTipShown = true;
          setSpecMode(true, { silent: true });
        }
        if (options.share) {
          openShare();
        }
      });
    });
    /* The editor needs the saved prototype (canvas meta) and the boards
       (designs); both load asynchronously, so wait for them before opening. */
    if (options.prototype) {
      Promise.resolve(state.canvasReadyPromise).then(function () { return waitForDesigns(pid, loadSeq); }).then(function () {
        if (state.pid === pid && state.loadSeq === loadSeq) showPrototypeEditor(options);
      });
    }
  }

  /* Resolves once designs for this project have finished loading (or there are none). */
  function waitForDesigns(pid, loadSeq) {
    if (!state.loadingDesigns) return Promise.resolve();
    return new Promise(function (resolve) {
      var started = Date.now();
      var poll = function () {
        if (state.pid !== pid || state.loadSeq !== loadSeq || !state.loadingDesigns || Date.now() - started > 15000) resolve();
        else window.setTimeout(poll, 80);
      };
      poll();
    });
  }

  /* Resolves once the connection to the server has been checked. A project
     opened while that first check is still on its way would be read as having
     no designs, and shown empty. */
  function cloudChecked() {
    var cloud = window.YTCloud;
    if (!cloud || !cloud.status || !cloud.status().checking) return Promise.resolve();
    return new Promise(function (resolve) {
      var timer = 0;
      var finish = function () {
        window.removeEventListener("yt-cloud", finish);
        window.clearTimeout(timer);
        resolve();
      };
      /* the check gives up on its own after a moment; this is for a page that missed it */
      timer = window.setTimeout(finish, 5000);
      window.addEventListener("yt-cloud", finish);
    });
  }

  function serverWithinReach() {
    return Boolean(window.YTCloud && window.YTCloud.status && window.YTCloud.status().online);
  }

  /* A project opened while the server is out of reach shows what this browser
     kept. Once the server answers (by whatever got it back: app.js tries again
     and makes up the sign-in) the designs are read once more, as the first read
     would have. */
  function pullDesignsFromCloud() {
    if (!state.pid || $("projectPage").hidden) return;
    if (state.loadingDesigns || state.designsFromServer || state.pullingDesigns || !serverWithinReach()) return;
    var pid = state.pid;
    var loadSeq = state.loadSeq;
    var hadDesigns = Object.keys(state.designs).length > 0;
    var viewing = activeBoard();
    var previous = viewing && viewing.designId ? { designId: viewing.designId, artIndex: Number(viewing.artIndex) || 0 } : null;
    var known = Object.keys(state.designs);
    state.pullingDesigns = true;
    return syncDesignsFromCloud(pid, known.map(function (id) { return state.designs[id]; })).then(async function (synced) {
      state.pullingDesigns = false;
      if (state.pid !== pid || state.loadSeq !== loadSeq || $("projectPage").hidden) return;
      if (!serverWithinReach()) return;
      state.designsFromServer = true;
      if (!synced) return;
      /* what was added or removed here while the server was asked is not the server's to undo */
      var list = synced.list.filter(function (design) {
        return known.indexOf(design.id) < 0 || Boolean(state.designs[design.id]);
      });
      Object.keys(state.designs).forEach(function (id) {
        if (known.indexOf(id) < 0 && !list.some(function (design) { return design.id === id; })) list.push(state.designs[id]);
      });
      try {
        await window.DI.save(pid, list);
      } catch (error) {
        /* the list in the page is the right one all the same */
      }
      if (state.pid !== pid || state.loadSeq !== loadSeq) return;
      mergeDesigns(list, hadDesigns || !list.length ? null : { selectId: list[0].id });
      if (!hadDesigns) {
        restoreLastBoard();
      } else if (previous) {
        /* an arrival should not jump the viewer to another board */
        var keep = null;
        state.project.groups.forEach(function (group, gi) {
          group.boards.forEach(function (board, bi) {
            if (!keep && board.designId === previous.designId && Number(board.artIndex || 0) === previous.artIndex) keep = { gi: gi, bi: bi };
          });
        });
        if (keep) {
          state.gi = keep.gi;
          state.bi = keep.bi;
          state.openGroups[keep.gi] = true;
          renderTree();
          renderCanvas();
          fit();
        }
      }
      upgradeStaleDesigns(list, pid);
      refreshCloudRestore({ auto: true });
      var syncBits = [];
      if (synced.pulled) syncBits.push("载入 " + synced.pulled + " 个");
      if (synced.updated) syncBits.push("更新 " + synced.updated + " 个");
      if (synced.removed) syncBits.push("移除 " + synced.removed + " 个");
      if (syncBits.length) {
        var boards = list.reduce(function (sum, item) { return sum + (item.artboards ? item.artboards.length : 0); }, 0);
        toast("已连接服务端，从云端" + syncBits.join("、") + "设计稿 · " + boards + " 张设计图");
      }
    }).catch(function () {
      state.pullingDesigns = false;
    });
  }

  /* The cloud module tells of every change of the connection; the open project
     follows it. It says when the server is out of reach, and reads its designs
     again once the server is back. */
  window.addEventListener("yt-cloud", function (event) {
    var status = event && event.detail;
    showOfflineNote(status);
    if (status && status.online && !status.checking) pullDesignsFromCloud();
  });

  /* The name, the folder and the switcher of the open project are what the
     list of the workbench says of it. The sign-in brings that list in once the
     connection is there, so a page opened before it has arrived shows the
     stand-in project until the workbench tells of the list; one the list does
     not have keeps what the page shows of it. */
  function followProjectList() {
    if (!state.pid || $("projectPage").hidden) return;
    var listed = projectList().filter(function (item) { return item.id === state.pid; })[0];
    if (!listed) return;
    state.project.name = listed.name || state.project.name;
    $("pjName").textContent = listed.name;
    document.title = listed.name + " - 蓝兔";
    $("pjMenuFolderTitle").textContent = projectFolderTitle(listed);
    renderProjectMenu();
  }
  document.addEventListener("yt-projects", followProjectList);

  function hideProjectPage() {
    if (!document.body.classList.contains("is-project")) return;
    if (state.proto) hidePrototypeEditor();
    if (window.Collab) window.Collab.leave();
    state.collabReady = false;
    state.collabPeers = [];
    if ($("pjPresence")) $("pjPresence").hidden = true;
    if ($("pjCursors")) $("pjCursors").innerHTML = "";
    document.body.classList.remove("is-project");
    $("projectPage").hidden = true;
    $("projectPage").classList.remove("pj-fullscreen", "pj-spec-open", "pj-spec-page");
    $("pjSpHead").hidden = true;
    $("pjSpCrumb").hidden = true;
    closeSpecDrawer();
    if ($("pjUploadDialog")) {
      $("pjUploadDialog").hidden = true;
      if ($("pjFileOver")) $("pjFileOver").hidden = true;
      state.uploadQueue = [];
      state.parsing = false;
    }
    $("pjSpec").hidden = true;
    state.specMode = false;
    setSpecLangMenu(false);
    state.overviewView = null;
    clearSpecFitTimers();
    state.loadingDesigns = false;
    $("pjLoading").hidden = true;
    state.specSel = null;
    state.specHover = null;
    state.selBoards = {};
    state.folderSelected = null;
    if ($("pjContext")) closeBoardContext();
    closeMenus();
    closeShare();
    closeTokenAliasDialog();
    closeVerifyDialog();
    closeQaDialog();
    closeCommentPop();
    closeTreeDrawer();
    document.title = "开始使用 - 蓝兔";
  }

  /* Route helper: the lightning button and the stage page navigate to the editor's own URL */
  function openPrototypeEditorRoute(board) {
    var meta = projectMeta(state.pid);
    var url = "/item/project/proto?tid=" + encodeURIComponent(meta.teamId || "demo-team") + "&pid=" + encodeURIComponent(state.pid);
    if (board && board.designId) url += "&design=" + encodeURIComponent(board.designId) + "&artboard=" + Number(board.artIndex || 0);
    if (window.location.hash.indexOf("#" + url) === 0) showPrototypeEditor({});
    else window.location.hash = url;
  }

  function showPrototypePage(pid, options) {
    showProjectPage(pid, Object.assign({}, options || {}, { inspect: false, prototype: true }));
  }

  window.PJ = {
    show: showProjectPage,
    showPrototype: showPrototypePage,
    hide: hideProjectPage,
    toast: toast,
    openPrototypeEditorRoute: openPrototypeEditorRoute,
    /* the public share page (app.js) reuses the model list and these pure builders */
    protoDevices: PROTO_DEVICES,
    protoResolveFrame: protoResolveFrame,
    protoScaleFor: protoScaleFor,
    protoPageDom: protoPageDom,
    protoShell: protoShell
  };
})();
