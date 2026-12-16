/* Renders a converted Figma board in the real page and checks the details
   land in the DOM: clip wrappers, rotation, mixed text runs, stacked
   backgrounds, inside strokes, blur and line clamping. */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const figurl = require("../src/figma-url.js");

const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const dist = path.join(__dirname, "..", "dist", "index.html");
const outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });

function getJson(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path: p }, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}

const white = { r: 1, g: 1, b: 1, a: 1 };
const ink = { r: 0.12, g: 0.13, b: 0.15, a: 1 };
const blue = { r: 0.16, g: 0.47, b: 1, a: 1 };
const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const deg = Math.PI / 180;

const card = {
  id: "2:1", type: "FRAME", name: "卡片", clipsContent: true,
  absoluteBoundingBox: { x: 20, y: 20, width: 200, height: 120 },
  cornerRadius: 12,
  fills: [{ type: "SOLID", color: white }],
  strokes: [{ type: "SOLID", color: blue }], strokeWeight: 2, strokeAlign: "INSIDE",
  children: [{
    id: "2:2", type: "RECTANGLE", name: "溢出色块",
    absoluteBoundingBox: { x: 20, y: 120, width: 320, height: 60 },
    fills: [{ type: "SOLID", color: blue }]
  }, {
    id: "2:3", type: "TEXT", name: "卡片标题",
    absoluteBoundingBox: { x: 36, y: 36, width: 168, height: 22 },
    characters: "卡片标题", fills: [{ type: "SOLID", color: ink }],
    style: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 14, lineHeightPx: 22 }
  }]
};
const rotated = {
  id: "2:4", type: "RECTANGLE", name: "角标",
  absoluteBoundingBox: {
    x: 100, y: 50,
    width: 80 * Math.cos(30 * deg) + 24 * Math.sin(30 * deg),
    height: 80 * Math.sin(30 * deg) + 24 * Math.cos(30 * deg)
  },
  relativeTransform: [
    [Math.cos(30 * deg), -Math.sin(30 * deg), 100],
    [Math.sin(30 * deg), Math.cos(30 * deg), 50]
  ],
  fills: [{ type: "SOLID", color: blue }], cornerRadius: 6
};
const mixed = {
  id: "2:5", type: "TEXT", name: "混合文字",
  absoluteBoundingBox: { x: 20, y: 170, width: 260, height: 26 },
  characters: "立减 50 元",
  characterStyleOverrides: [0, 0, 0, 1, 1, 1, 0],
  styleOverrideTable: { "1": { fontWeight: 700, fontSize: 20 } },
  fills: [{ type: "SOLID", color: ink }],
  style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 14, lineHeightPx: 26 }
};
const photo = {
  id: "2:6", type: "RECTANGLE", name: "照片加蒙层",
  absoluteBoundingBox: { x: 230, y: 170, width: 120, height: 90 },
  fills: [
    { type: "IMAGE", imageRef: "img1", scaleMode: "FILL" },
    { type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.24 }
  ],
  effects: [{ type: "BACKGROUND_BLUR", radius: 12, visible: true }]
};
const trimmed = {
  id: "2:7", type: "TEXT", name: "两行截断",
  absoluteBoundingBox: { x: 20, y: 220, width: 200, height: 40 },
  characters: "这一行文字太长，需要在第二行末尾省略号截断显示",
  textAutoResize: "NONE", textTruncation: "ENDING", maxLines: 2,
  textAlignVertical: "BOTTOM",
  fills: [{ type: "SOLID", color: ink }],
  style: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 13, lineHeightPx: 20, textAlignVertical: "BOTTOM" }
};
const board = {
  id: "1:1", type: "FRAME", name: "细节检查",
  absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 },
  fills: [{ type: "SOLID", color: white }],
  children: [card, rotated, mixed, photo, trimmed]
};
const design = figurl.toDesign({ name: "细节" }, [{ node: board, page: "页面 1" }], {
  name: "细节", images: new Map([["img1", image]]), raster: new Map()
});
design.id = "fidelity";
design.render = "layers";

(async () => {
  const port = 9300 + Math.floor(Math.random() * 400);
  const child = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${port}`,
    "--window-size=1200,900", `--user-data-dir=./AppData/Local\\Temp\\edge-fidelity-${Date.now()}`,
    "file:///" + dist.replace(/\\/g, "/") + "#/item/project/stage?tid=demo-team&pid=demo-project"], { stdio: "ignore" });
  try {
    let target;
    for (let i = 0; i < 60; i += 1) {
      try { target = (await getJson(port, "/json/list")).find((x) => x.type === "page"); if (target) break; } catch (e) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const logs = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push(JSON.stringify(m.params.args));
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expr) => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await new Promise((r) => setTimeout(r, 1500));

    await ev(`(() => {
      var d = ${JSON.stringify(design)};
      window.__DI_DESIGNS = window.__DI_DESIGNS || {};
      window.__DI_DESIGNS[d.id] = d;
      var host = document.createElement('div');
      host.id = 'fidelityHost';
      host.style.cssText = 'position:fixed;left:20px;top:20px;width:400px;height:300px;z-index:99999;background:#fff';
      host.innerHTML = window.DI.boardHtml(d, 0);
      document.body.appendChild(host);
      window.DI.attachBoard(host.querySelector('.pj-imported'));

      var textDesign = {
        id: 'textimage', format: 'figma', render: 'layers',
        artboards: [{
          width: 200, height: 60, background: '#FFFFFF',
          layers: [{
            kind: 'text', name: '缺字体标题', x: 10, y: 10, w: 180, h: 24, depth: 1,
            text: { content: '登录后继续', family: 'PingFang SC', size: 16, weight: 600, lineHeight: 24,
              color: { hex: '#1F2126', alpha: 1 }, align: 'left' },
            textSrc: ${JSON.stringify(image)}
          }]
        }]
      };
      window.__DI_DESIGNS[textDesign.id] = textDesign;
      var textHost = document.createElement('div');
      textHost.id = 'textImageHost';
      textHost.style.cssText = 'position:fixed;left:20px;top:340px;width:200px;height:60px;z-index:99999;background:#fff';
      textHost.innerHTML = window.DI.boardHtml(textDesign, 0);
      document.body.appendChild(textHost);
      window.DI.attachBoard(textHost.querySelector('.pj-imported'));

      var pictureDesign = {
        id: 'pictureboard', format: 'figma', render: 'layers',
        artboards: [{
          width: 200, height: 100, background: '#FFFFFF', previewSrc: ${JSON.stringify(image)},
          layers: [{
            kind: 'text', name: '整板文字的替身', x: 10, y: 10, w: 160, h: 24, depth: 1,
            text: { content: '整板图片已包含文字', family: 'PingFang SC', size: 14, weight: 400, lineHeight: 22,
              color: { hex: '#1F2126', alpha: 1 }, align: 'left',
              runs: [{ t: '整板图片已包含文字', size: 14, weight: 400, family: 'PingFang SC', color: { hex: '#FF0000', alpha: 1 } }] },
            textSrc: ${JSON.stringify(image)}
          }, {
            kind: 'vector', name: '布尔加号', x: 150, y: 60, w: 19, h: 19, depth: 1, overlay: true, src: '',
            vw: 19, vh: 19, fill: null,
            svg: '<g fill="#FFFFFF"><path d="M0 0L19 0L19 2L0 2Z" transform="matrix(1 0 0 1 0 8.5)"/></g>'
          }]
        }]
      };
      window.__DI_DESIGNS[pictureDesign.id] = pictureDesign;
      var pictureHost = document.createElement('div');
      pictureHost.id = 'pictureHost';
      pictureHost.style.cssText = 'position:fixed;left:20px;top:420px;width:200px;height:100px;z-index:99999';
      pictureHost.innerHTML = window.DI.boardHtml(pictureDesign, 0);
      document.body.appendChild(pictureHost);
      window.DI.attachBoard(pictureHost.querySelector('.pj-imported'));
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 700));

    const result = await ev(`(() => {
      const host = document.getElementById('fidelityHost');
      const screen = host.querySelector('.pj-imported');
      const clip = host.querySelector('.pj-di-clip');
      const byName = (name) => Array.from(host.querySelectorAll('.pj-di-layer')).find((el) => el.getAttribute('data-spec-name') === name);
      const card = byName('卡片');
      const badge = byName('角标');
      const mixed = byName('混合文字');
      const photo = byName('照片加蒙层');
      const trimmed = byName('两行截断');
      const clipStyle = getComputedStyle(clip);
      const cardStyle = getComputedStyle(card);
      const badgeStyle = getComputedStyle(badge);
      const badgeRect = badge.getBoundingClientRect();
      const spans = mixed ? Array.from(mixed.querySelectorAll('span')) : [];
      return {
        screenSize: [screen.getBoundingClientRect().width, screen.getBoundingClientRect().height],
        clip: {
          exists: !!clip,
          w: clip.getBoundingClientRect().width,
          h: clip.getBoundingClientRect().height,
          overflow: clipStyle.overflow,
          radius: clipStyle.borderRadius,
          containsSpill: !!(clip && clip.querySelector('[data-spec-name="溢出色块"]'))
        },
        cardShadow: cardStyle.boxShadow,
        badge: {
          transform: badgeStyle.transform,
          w: badge.offsetWidth,
          h: badge.offsetHeight
        },
        runs: spans.map((s) => ({ text: s.textContent, weight: getComputedStyle(s).fontWeight, size: getComputedStyle(s).fontSize })),
        photo: {
          backgroundImage: getComputedStyle(photo).backgroundImage.slice(0, 160),
          backdrop: getComputedStyle(photo).backdropFilter || getComputedStyle(photo).webkitBackdropFilter,
          layers: (getComputedStyle(photo).backgroundImage.match(/url\\(/g) || []).length
        },
        trimmed: {
          clamp: trimmed ? getComputedStyle(trimmed.firstElementChild || trimmed).webkitLineClamp : '',
          alignV: trimmed ? getComputedStyle(trimmed.firstElementChild || trimmed).justifyContent : ''
        },
        textPicture: (() => {
          const picture = document.querySelector('#textImageHost img.pj-di-text-image');
          const layer = document.querySelector('#textImageHost .pj-di-layer');
          return {
            hasImage: !!picture,
            loaded: picture ? (picture.getAttribute('src') || '').indexOf('data:image/png') === 0 : false,
            nativeTextHidden: layer ? layer.textContent.trim() === '' : false
          };
        })(),
        pictureBoard: (() => {
          const screen = document.querySelector('#pictureHost .pj-imported');
          const layer = document.querySelector('#pictureHost .pj-di-layer');
          const span = document.querySelector('#pictureHost .pj-di-layer span');
          const visual = document.querySelector('#pictureHost img.pj-di-visual');
          return {
            visual: Boolean(visual),
            visualLoaded: visual ? (visual.getAttribute('src') || '').indexOf('data:image/png') === 0 : false,
            layerTransparent: getComputedStyle(layer).color === 'rgba(0, 0, 0, 0)',
            runTransparent: span ? getComputedStyle(span).color === 'rgba(0, 0, 0, 0)' : false,
            overlaySvg: document.querySelectorAll('#pictureHost svg.pj-di-vector').length,
            textPictures: document.querySelectorAll('#pictureHost img.pj-di-text-image').length
          };
        })(),
        fontProbe: (() => {
          const t = window.FIGURL && window.FIGURL.__test;
          if (!t || !t.familyMissing) return { ready: false };
          return {
            ready: true,
            absent: t.familyMissing('__yuntu_absent_font__', 'latin'),
            arial: t.familyMissing('Arial', 'latin'),
            arialCjk: t.familyMissing('Arial', 'cjk'),
            yaheiCjk: t.familyMissing('Microsoft YaHei', 'cjk'),
            nodeAbsent: t.nodeNeedsTextImage({ type: 'TEXT', characters: '你好，设计稿', style: { fontFamily: '__yuntu_absent_font__' } }),
            nodeYahei: t.nodeNeedsTextImage({ type: 'TEXT', characters: '你好，设计稿', style: { fontFamily: 'Microsoft YaHei' } })
          };
        })(),
        errors: ${JSON.stringify(logs)}
      };
    })()`);

    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(outDir, "figma-fidelity.png"), Buffer.from(shot.result.data, "base64"));
    fs.writeFileSync(path.join(outDir, "figma-fidelity.json"), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));

    const checks = [
      [result.clip.exists && result.clip.overflow === "hidden", "clip wrapper hides overflow"],
      [Math.abs(result.clip.w - 200) < 1 && Math.abs(result.clip.h - 120) < 1, "clip keeps the frame size"],
      [result.clip.radius === "12px", "clip keeps rounded corners"],
      [result.clip.containsSpill, "overflowing child sits inside the clip"],
      [result.cardShadow.indexOf("inset") > -1, "inside stroke is drawn as an inset shadow"],
      [result.badge.transform.indexOf("matrix") === 0 && Math.abs(result.badge.w - 80) < 2 && Math.abs(result.badge.h - 24) < 2,
        "rotated badge keeps 80x24 and turns"],
      [result.runs.length === 3 && result.runs[1].weight === "700" && result.runs[1].size === "20px", "mixed text runs paint with their own style"],
      [result.photo.layers >= 1 && result.photo.backgroundImage.indexOf("linear-gradient") > -1, "photo and tint stack"],
      [result.photo.backdrop === "blur(12px)", "background blur is painted"],
      [String(result.trimmed.clamp) === "2", "truncated text clamps to two lines"],
      [result.textPicture.hasImage && result.textPicture.loaded, "missing-font text shows Figma's own glyphs"],
      [result.textPicture.nativeTextHidden, "native text stays out of the way of the glyph picture"],
      [result.pictureBoard.visual, "whole-board picture is the board visual"],
      [result.pictureBoard.visualLoaded, "the board visual is loaded as an image"],
      [result.pictureBoard.layerTransparent, "layers over a whole-board picture stay invisible"],
      [result.pictureBoard.runTransparent, "mixed text runs stay invisible over a whole-board picture"],
      [result.pictureBoard.overlaySvg === 1, "a boolean icon is drawn over a whole-board picture"],
      [result.pictureBoard.textPictures === 0, "no glyph pictures on a whole-board picture"],
      [result.fontProbe.ready, "font probe is available in the page"],
      [result.fontProbe.absent === true, "an unknown font counts as missing"],
      [result.fontProbe.arial === false, "an installed Latin font counts as present"],
      [result.fontProbe.arialCjk === true, "a Latin-only font is missing for Chinese text"],
      [result.fontProbe.yaheiCjk === false, "an installed Chinese font counts as present"],
      [result.fontProbe.nodeAbsent === true && result.fontProbe.nodeYahei === false, "text nodes ask for a picture only when a font is absent"],
      [result.errors.length === 0, "no console errors"]
    ];
    const failed = checks.filter((c) => !c[0]);
    checks.forEach((c) => console.log((c[0] ? "ok  " : "FAIL") + " - " + c[1]));
    if (failed.length) process.exit(1);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
})();
