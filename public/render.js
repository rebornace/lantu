/* The headless renderer page. The server hands out a one-time token, this page
   fetches the design, draws one board with the same code the viewer uses, and
   signals when images and fonts are ready. The server screenshots the page. */
(function () {
  var params = new URLSearchParams(location.search);
  var token = params.get("token") || "";
  var boardIndex = Number(params.get("board") || 0);

  function done(error) {
    window.__renderError = error ? String(error) : "";
    window.__renderReady = true;
  }

  (async function () {
    if (!token) throw new Error("缺少渲染 token");
    var response = await fetch("/api/render/design?token=" + encodeURIComponent(token), { cache: "no-store" });
    if (!response.ok) throw new Error("读取设计稿失败 HTTP " + response.status);
    var design = await response.json();
    if (!design || !Array.isArray(design.artboards) || !design.artboards[boardIndex]) {
      throw new Error("画板不存在");
    }
    var board = design.artboards[boardIndex];
    window.__DI_DESIGNS = {};
    window.__DI_DESIGNS[design.id] = design;

    var stage = document.getElementById("stage");
    stage.innerHTML = window.DI.boardHtml(design, boardIndex);
    var screen = stage.firstElementChild;
    if (!screen) throw new Error("没有生成画板");
    window.DI.attachBoard(screen);

    document.documentElement.style.width = board.width + "px";
    document.documentElement.style.height = board.height + "px";
    document.body.style.width = board.width + "px";
    document.body.style.height = board.height + "px";

    var images = Array.prototype.slice.call(screen.querySelectorAll("img"));
    await Promise.all(images.map(function (img) {
      if (!img.decode) return Promise.resolve();
      return img.decode().catch(function () { return undefined; });
    }));
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    done("");
  })().catch(function (error) {
    done((error && error.message) || error || "渲染失败");
  });
})();
