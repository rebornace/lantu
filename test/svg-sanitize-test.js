/* A layer's vector markup is rebuilt from an allow-list wherever it is stored,
   turned into code or drawn: on the server's build, on the same code as the
   page bundles it, on a design the server is given, and on a real page drawing
   a design that was stored before any of this. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const vm = require("vm");
const zlib = require("zlib");
const appDir = path.join(__dirname, "..");
require(path.join(appDir, "server", "launch.js")).ensureBuild();
const Database = require(path.join(appDir, "node_modules", "better-sqlite3"));
const { sanitizeSvg } = require(path.join(appDir, "server", "build", "services", "svg-sanitize.js"));
const { generateBoardCode } = require(path.join(appDir, "server", "build", "services", "design-code.js"));

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-svg-safe-"));
const dbPath = path.join(temp, "svg.sqlite");
const port = 14420 + Math.floor(Math.random() * 80);
const debugPort = port + 300;
const base = "http://127.0.0.1:" + port;
const edge = require("./browser").executable;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const check = (name, ok, detail) => { checks.push([name, !!ok, detail]); };

/* ---------- the corpus ---------- */
const HIT = "window.__xss=(window.__xss||0)+1";
const CORPUS = [
  ["a path keeps its shape and paint", '<path d="M0 0 L10 10" fill="#F00"/>', '<path d="M0 0 L10 10" fill="#F00"></path>'],
  ["a handler beside a path is left out", '<path d="M0 0" onload="alert(1)" fill="#333"/>', '<path d="M0 0" fill="#333"></path>'],
  ["path data that closes its own quote", '<path d="M0 0"/><script>alert(1)</script><path d="L1 1"/>', '<path d="M0 0"></path><path d="L1 1"></path>'],
  ["a handler without quotes", "<path d=M0 onmouseenter=alert(1)>", '<path d="M0"></path>'],
  ["a handler after a slash", '<path d="M0"/onload="alert(1)">', '<path d="M0"></path>'],
  ["a picture that fails to load", '<image href="x" onerror="alert(1)"/>', "<image></image>"],
  ["a link to a script", '<a href="javascript:alert(1)"><text>点我</text></a>', "<text>点我</text>"],
  ["animation that sets an attribute", '<set attributeName="onmouseover" to="alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/><path d="M0"/>', '<path d="M0"></path>'],
  ["HTML inside the drawing", '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(1)></div></foreignObject><path d="M0"/>', '<path d="M0"></path>'],
  ["a style sheet", '<style>@import url(//evil.example/x.css);</style><path d="M0"/>', '<path d="M0"></path>'],
  ["a style that names an address", '<path d="M0" style="fill:url(http://evil.example/a.svg#g)"/>', '<path d="M0"></path>'],
  ["a style with a CSS escape", '<path d="M0" style="fill:\\75 rl(//evil.example)"/>', '<path d="M0"></path>'],
  ["a style with a comment in a word", '<path d="M0" style="fill:u/**/rl(//evil.example)"/>', '<path d="M0"></path>'],
  ["a plain style stays", '<path d="M0" style="fill:#fff;opacity:.5;transform:matrix(1,0,0,1,2,3)"/>', '<path d="M0" style="fill:#fff;opacity:.5;transform:matrix(1,0,0,1,2,3)"></path>'],
  ["a paint from another address", '<path d="M0" fill="url(http://evil.example/g)"/>', '<path d="M0"></path>'],
  ["a paint of the drawing", '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M0" fill="url(#g)"/>',
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"></stop></linearGradient></defs><path d="M0" fill="url(#g)"></path>'],
  ["a picture that is itself a drawing", '<image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" width="10" height="10"/>', '<image width="10" height="10"></image>'],
  ["a picture carried as data", '<image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/>', '<image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"></image>'],
  ["a picture from elsewhere", '<image href="https://evil.example/track.png"/>', "<image></image>"],
  ["a symbol from elsewhere", '<use href="https://evil.example/x.svg#a"/>', "<use></use>"],
  ["a handler written as entities", '<path d="M0" onload="&#97;lert(1)"/>', '<path d="M0"></path>'],
  ["an address written as entities", '<a href="&#106;avascript:alert(1)"><text>x</text></a>', "<text>x</text>"],
  ["a reference without its semicolon is read once", "<text>java&#115cript: x &amp; y &lt;b&gt;</text>", "<text>java&amp;#115cript: x &amp; y &lt;b&gt;</text>"],
  ["a comment", "<!-- <script>alert(1)</script> --><path d=\"M0\"/>", '<path d="M0"></path>'],
  ["a CDATA section", '<text><![CDATA[<img src=x onerror=alert(1)>]]></text>', "<text>&lt;img src=x onerror=alert(1)&gt;</text>"],
  ["a title with markup in it", "<title><img src=x onerror=alert(1)></title><path d=\"M0\"/>", "<title></title><path d=\"M0\"></path>"],
  ["a drawing inside the drawing", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"></rect></svg>'],
  ["elements left open", '<g><path d="M0"><g fill="red">', '<g><path d="M0"><g fill="red"></g></path></g>'],
  ["close tags with nothing of their own", "</svg></div><script>alert(1)</script><path d=\"M0\"/>", '<path d="M0"></path>'],
  ["names in lower case", '<DEFS><LINEARGRADIENT id="G" x1="0" x2="1"><STOP offset="0" stop-color="#fff"/></LINEARGRADIENT></DEFS><PATH d="M0" fill="url(#G)"/>',
    '<defs><linearGradient id="G" x1="0" x2="1"><stop offset="0" stop-color="#fff"></stop></linearGradient></defs><path d="M0" fill="url(#G)"></path>'],
  ["script read as text to its end", '<script>var a = "</not>"; </script><path d="M0"/>', '<path d="M0"></path>'],
  ["declarations and instructions", '<!DOCTYPE svg [<!ENTITY x "y">]><path d="M0"/><?xml-stylesheet href="evil"?><path d="L1"/>', '<path d="M0"></path><path d="L1"></path>'],
  ["a null byte in a name", "<scr\u0000ipt>alert(1)</script><path d=\"M0\"/>", '<path d="M0"></path>'],
  ["a less-than sign in text", "<text>a < b</text>", "<text>a &lt; b</text>"],
  ["a quote that never closes", '<path d="M0 0" onload="alert(1)', ""],
  ["a repeated attribute keeps its first", '<path d="M0" d="M9" fill="red" fill="blue"/>', '<path d="M0" fill="red"></path>'],
  ["a mask of the drawing", '<defs><mask id="m"><rect width="10" height="10" fill="#fff"/></mask></defs><g mask="url(#m)"><path d="M0"/></g>',
    '<defs><mask id="m"><rect width="10" height="10" fill="#fff"></rect></mask></defs><g mask="url(#m)"><path d="M0"></path></g>'],
  ["text with its letters", '<text x="0" y="10" font-family="PingFang SC" font-size="12" text-anchor="middle">你好 &amp; 再见</text>',
    '<text x="0" y="10" font-family="PingFang SC" font-size="12" text-anchor="middle">你好 &amp; 再见</text>'],
  ["a handler on the root", '<svg onload="alert(1)" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>', '<svg viewBox="0 0 4 4"><rect width="4" height="4"></rect></svg>'],
  ["attributes in a namespace of their own", '<path svg:onload="alert(1)" xlink:href="javascript:1" d="M0"/>', '<path d="M0"></path>'],
  ["a handler split by line breaks", "<path\td=\"M0\"\nonload\n=\nalert(1)>", '<path d="M0"></path>'],
  ["a value in backticks", "<path d=`M0` onload=alert(1)>", '<path d="`M0`"></path>'],
  ["attributes that send somewhere", '<path d="M0" formaction="javascript:alert(1)" action="x" src="https://evil.example"/>', '<path d="M0"></path>']
];

/* What no output may contain, whatever came in. Tags are read one by one: text
   between them is inert (it is escaped), and an address is not an address when
   it is the namespace every drawing names. */
const ACTIVE = /^(script|style|iframe|object|embed|foreignobject|animate|set|animatetransform|animatemotion|a|audio|video|canvas|metadata|base|link|meta|form|input|button|math|img|div|span|body|html|noscript|handler)$/;

function offences(output) {
  const found = [];
  for (const tag of output.match(/<\/?[a-zA-Z][\w:.-]*[^>]*>/g) || []) {
    const name = (/^<\/?([\w:.-]+)/.exec(tag) || [])[1];
    const bare = tag.replace(/xmlns(?::xlink)?="[^"]*"/g, "");
    if (name && ACTIVE.test(name.toLowerCase())) found.push("element " + name);
    if (/\son[a-z]+\s*=/i.test(bare)) found.push("handler");
    if (/javascript\s*:|vbscript\s*:|https?:|\/\//i.test(bare)) found.push("address");
    if (/url\(\s*['"]?(?!#)/i.test(bare)) found.push("a reference outside the drawing");
    if (/data:(?!image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,)/i.test(bare)) found.push("data that is not a picture");
  }
  return found;
}

function unitChecks() {
  for (const [name, input, expected] of CORPUS) {
    const output = sanitizeSvg(input);
    check("rebuilds " + name, output === expected && !offences(output).length, JSON.stringify(output));
  }
  const under = sanitizeSvg('<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M0" fill="url(#g)" id="pjCanvas"/><use href="#pjCanvas"/>', "dv7-");
  check("puts ids and their references under the prefix", under ===
    '<defs><linearGradient id="dv7-g"><stop offset="0" stop-color="#fff"></stop></linearGradient></defs><path d="M0" fill="url(#dv7-g)" id="dv7-pjCanvas"></path><use href="#dv7-pjCanvas"></use>', under);
  let thrown = "";
  try { sanitizeSvg("<path/>", "bad prefix!"); } catch (error) { thrown = String(error && error.message); }
  check("refuses a prefix that is not an id itself", /前缀/.test(thrown));
  check("nothing in, nothing out", sanitizeSvg("") === "" && sanitizeSvg(null) === "" && sanitizeSvg(undefined) === "");
}

/* Random strings from the pieces of the corpus: whatever comes out, it holds
   to the same rules, and reading it again changes nothing. */
function fuzzChecks(run, label, count) {
  const soup = [
    "<path", " d=", '"M0 0"', "'M0'", "<g", ">", "/>", "<", "</", "</path>", "</script>", "</g>", "</text>", "<script>", "<image href=x onerror=", "alert(1)",
    "onload=", "<foreignObject>", "<text>", "<title>", "<desc>", "hi", "&amp;", "&#106;", "&#x6a", "&lt;", "<!--", "-->", "<![CDATA[", "]]>", "<svg onload=",
    "<set onbegin=", "<animate attributeName=x dur=1s onbegin=", "<a href=javascript:", "url(#g)", "url(http://x/y)", 'style="fill:', "\\", "<mask id=m>",
    '<use href="#m">', "<linearGradient id=g>", "<stop offset=0 stop-color=red>", 'xmlns="http://www.w3.org/2000/svg"', "<!DOCTYPE svg>", "<?xml ", "\u0000",
    "<rect", "<circle r=1>", "<defs>", "</defs>", " fill=", "red", "<symbol>", "<pattern>", "<clipPath>", "<marker>", "<filter", "<feGaussianBlur stdDeviation=1>", " ", "\t", "\n"
  ];
  let seed = 20261218;
  const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let bad = "";
  let tested = 0;
  for (let i = 0; i < count && !bad; i += 1) {
    const parts = [];
    const length = 3 + random(28);
    for (let k = 0; k < length; k += 1) parts.push(soup[random(soup.length)]);
    const input = parts.join("");
    const first = run(input, "");
    const again = run(first, "");
    const crimes = offences(first).concat(offences(run(input, "p-")));
    if (crimes.length || again !== first) bad = JSON.stringify(input) + " -> " + JSON.stringify(first) + " (" + crimes.join(", ") + (again !== first ? "; changes when read again: " + JSON.stringify(again) : "") + ")";
    tested += 1;
  }
  check(label + ": " + tested + " random strings hold to the same rules and read the same twice", !bad, bad);
}

function parityChecks() {
  const bundle = path.join(appDir, "dist", "vendor", "svg-sanitize.js");
  if (!fs.existsSync(bundle)) {
    check("the page's bundle of the rebuild is built", false, "run npm run build");
    return;
  }
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(bundle, "utf8"), sandbox);
  const page = sandbox.window.SVG_SAFE && sandbox.window.SVG_SAFE.sanitizeSvg;
  check("the page's bundle exposes the same rebuild", typeof page === "function");
  if (!page) return;
  const differs = CORPUS.filter(([name, input]) => page(input, "dv1-") !== sanitizeSvg(input, "dv1-")).map(([name]) => name);
  check("the page and the server rebuild every sample alike", !differs.length, differs.join(", "));
  fuzzChecks(page, "the page's bundle", 1500);
}

/* ---------- a design with vectors that carry handlers ---------- */
function vector(name, svg, x, y, w, h) {
  return { name: name, kind: "vector", x: x, y: y, w: w, h: h, depth: 1, svg: svg, vw: w, vh: h };
}

function hostileDesign() {
  return {
    id: "svg-design", name: "带矢量的设计稿", format: "internal", parserVersion: 6,
    artboards: [{
      name: "风险页", width: 375, height: 300, background: "#FFFFFF", layers: [
        vector("加载即触发", '<image href="x-missing" onerror="' + HIT + '"/><animate attributeName="x" dur="1s" onbegin="' + HIT + '"/><set attributeName="y" to="1" onbegin="' + HIT + '"/>', 10, 10, 40, 40),
        vector("外来的框", '<foreignObject width="40" height="40"><img src="x-missing" onerror="' + HIT + '"></foreignObject><script>' + HIT + "</script>", 70, 10, 40, 40),
        vector("渐变", '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FF0000"/><stop offset="1" stop-color="#0000FF"/></linearGradient></defs><path d="M0 0 L40 0 L40 40 L0 40 Z" fill="url(#g)"/>', 10, 70, 80, 40),
        vector("冒名顶替", '<rect id="pjSpec" width="40" height="40" fill="#00AA00"/>', 10, 130, 60, 30)
      ]
    }]
  };
}

/* The pictures of a design imported from Lanhu stay on Lanhu's hosts. The
   requests for them are answered by the test with one picture, so nothing is
   sent to Lanhu; what is counted is which host the browser went to. */
const REMOTE = [
  { name: "蓝湖 CDN", src: "https://lanhu-oss-2537-2.lanhuapp.com/SketchPngRemoteA", host: "lanhuapp.com" },
  { name: "蓝湖 OSS", src: "https://lanhu.oss-cn-beijing.aliyuncs.com/SketchPngRemoteB", host: "aliyuncs.com" },
  { name: "别的网站", src: "https://pictures.example.com/SketchPngRemoteC", host: "pictures.example.com" }
];
const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const asked = [];

function remoteDesign() {
  return {
    id: "remote-design", name: "远程图片设计稿", format: "internal", parserVersion: 6,
    artboards: [{
      name: "图片页", width: 375, height: 200, background: "#FFFFFF",
      layers: REMOTE.map((item, index) => ({ name: item.name, kind: "image", x: 10 + index * 100, y: 10, w: 80, h: 80, depth: 1, src: item.src, fit: "cover" }))
    }]
  };
}

function storedDesign() {
  const db = new Database(dbPath, { readonly: true });
  const row = db.prepare("select payload from designs where project_id = 'svg-proj' and id = 'svg-design'").get();
  db.close();
  return row ? JSON.parse(zlib.gunzipSync(row.payload).toString("utf8")) : null;
}

function storeRawDesign(design) {
  const db = new Database(dbPath);
  db.prepare("update designs set payload = ? where project_id = 'svg-proj' and id = 'svg-design'").run(zlib.gzipSync(Buffer.from(JSON.stringify(design), "utf8")));
  db.close();
}

async function serverChecks(request, token) {
  const saved = hostileDesign();
  const put = await request("PUT", "/api/projects/svg-proj/designs/svg-design", token, saved);
  check("accepts a design whose vectors carry handlers", put.status === 200, put.status + " " + put.text.slice(0, 120));
  const stored = storedDesign();
  const layers = stored && stored.artboards[0].layers;
  check("stores the vectors rebuilt", !!layers && !offences(layers.map((layer) => layer.svg).join("\n")).length &&
    layers[2].svg.indexOf('fill="url(#g)"') > -1 && layers[2].svg.indexOf('id="g"') > -1, layers && JSON.stringify(layers.map((layer) => layer.svg)).slice(0, 400));

  /* a design stored before any of this, put into the database as it was then */
  storeRawDesign(saved);
  const legacy = await request("GET", "/api/projects/svg-proj/designs/svg-design", token);
  const legacySvg = legacy.json && legacy.json.artboards ? legacy.json.artboards[0].layers[0].svg : "";
  check("a design stored as it used to be is served as it was", legacySvg.indexOf("onerror") > -1, legacySvg.slice(0, 120));

  const code = generateBoardCode(saved, 0, {});
  const text = [code.markup, code.page, code.vue, code.react, code.tailwind].join("\n");
  const codeOffences = [];
  if (/<script\b/i.test(text)) codeOffences.push("script");
  if (/\son[a-z]+\s*=/i.test(text)) codeOffences.push("handler");
  if (/javascript\s*:/i.test(text)) codeOffences.push("address");
  check("the code made of it carries no handler", !codeOffences.length, codeOffences.join(", "));
  check("the code keeps the gradient of the drawing", code.markup.indexOf('fill="url(#g)"') > -1 && code.react.indexOf("linearGradient") > -1,
    code.markup.slice(code.markup.indexOf("<svg"), code.markup.indexOf("<svg") + 300));
}

/* ---------- a real page ---------- */
const PAGE_TOOLS = `
window.__canon = function (svg) {
  var doc = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' + svg + '</svg>', 'image/svg+xml');
  if (doc.getElementsByTagName('parsererror').length) return null;
  return new XMLSerializer().serializeToString(doc.firstChild).replace(/^<svg[^>]*>/, '').replace(/<\\/svg>$/, '').replace(/>\\s+</g, '><');
};
window.__vectorsOf = async function (b64, name) {
  var bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  var design = await window.DI.parseFile(new File([bytes], name));
  var out = [];
  design.artboards.forEach(function (board) { (board.layers || []).forEach(function (layer) { if (layer.svg) out.push(layer.svg); }); });
  return out;
};
true`;

function pageChecks(ev, waitFor, send, teamId, shareToken) {
  /* what the vectors of the open page hold, and whether anything of it ran */
  const drawn = (root) => ev(`(() => {
    const page = document.querySelector(${JSON.stringify(root)});
    const vectors = Array.from(page.querySelectorAll('svg.pj-di-vector'));
    const gradient = vectors[2] ? vectors[2].querySelector('path') : null;
    const paint = vectors[2] ? vectors[2].querySelector('linearGradient') : null;
    return {
      ran: Number(window.__xss || 0),
      vectors: vectors.length,
      children: vectors.map(function (svg) { return Array.from(svg.children).map(function (el) { return el.tagName.toLowerCase(); }).join(' '); }),
      handlers: Array.from(page.querySelectorAll('*')).filter(function (el) { return Array.from(el.attributes).some(function (a) { return /^on/i.test(a.name); }); }).length,
      pjSpec: document.querySelectorAll('#pjSpec').length,
      paint: gradient ? getComputedStyle(gradient).fill : '',
      gradientId: paint ? paint.id : '',
      rect: vectors[3] && vectors[3].querySelector('rect') ? vectors[3].querySelector('rect').id : 'none'
    };
  })()`);

  return (async () => {
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=svg-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.getElementById('pjName') && document.getElementById('pjName').textContent === '矢量项目' && document.getElementById('pjLoading') && document.getElementById('pjLoading').hidden");
    await waitFor("Array.from(document.querySelectorAll('.pj-group-row')).some(n => n.textContent.indexOf('安全分组') > -1)", 15000);
    await ev("(() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(n => n.textContent.indexOf('安全分组') > -1); if (row) row.click(); return true; })()");
    await sleep(300);
    await waitFor("document.querySelectorAll('.pj-artboard').length > 0", 15000);
    await ev("(() => { const all = document.querySelectorAll('.pj-artboard'); (all[0] || { dispatchEvent() {} }).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden && document.querySelectorAll('#projectPage svg.pj-di-vector').length === 4");
    await sleep(600);

    const annotation = await drawn("#projectPage");
    check("a stored design draws no handler on the annotation page", annotation.ran === 0 && annotation.handlers === 0, JSON.stringify(annotation));
    check("its vectors are drawn, and what they hold is what the allow-list keeps", annotation.children.join(" | ") === "image |  | defs path | rect", annotation.children.join(" | "));
    check("the gradient of a vector is its own", annotation.paint === 'url("#' + annotation.gradientId + '")' && /^dv\d+-g$/.test(annotation.gradientId), annotation.paint + " / " + annotation.gradientId);
    check("a vector can't take the id of an element of the page", annotation.pjSpec === 1 && /^dv\d+-pjSpec$/.test(annotation.rect), annotation.rect);

    /* The same markup straight into the page, unwritten: the policy of the page
       (Content-Security-Policy) is what stops it here, and the test can tell. */
    await ev("(() => { window.__stops = []; document.addEventListener('securitypolicyviolation', function (e) { window.__stops.push(e.violatedDirective); }); window.__xss = 0; document.body.insertAdjacentHTML('beforeend', " +
      JSON.stringify('<svg><image href="x-missing" onerror="' + HIT + '"/><set attributeName="y" to="1" onbegin="' + HIT + '"/></svg>') + "); return true; })()");
    await sleep(700);
    const control = await ev("({ ran: Number(window.__xss || 0), stopped: window.__stops.length })");
    check("the same markup put in unwritten is stopped by the policy, not run", control.ran === 0 && control.stopped >= 1, JSON.stringify(control));

    /* every vector of every imported fixture: what the importers write is
       within the allow-list, so the rebuild leaves it as it is */
    let checked = 0;
    const changed = [];
    const unparsable = [];
    const fixtures = fs.readdirSync(path.join(appDir, "test", "fixtures")).filter((name) => /\.(sketch|fig|psd)$/.test(name) && name !== "antdesign-kit.sketch");
    for (const name of fixtures) {
      const b64 = fs.readFileSync(path.join(appDir, "test", "fixtures", name)).toString("base64");
      let vectors = [];
      try {
        vectors = await ev("window.__vectorsOf(" + JSON.stringify(b64) + ", " + JSON.stringify(name) + ")");
      } catch (error) {
        unparsable.push(name + " (" + String(error && error.message).slice(0, 80) + ")");
        continue;
      }
      for (const svg of vectors) {
        const same = await ev("(() => { const before = window.__canon(" + JSON.stringify(svg) + "); if (before === null) return 'unparsable'; return before === window.__canon(window.DI.sanitizeSvg(" + JSON.stringify(svg) + ")) ? 'same' : 'changed: ' + window.DI.sanitizeSvg(" + JSON.stringify(svg) + ").slice(0, 160); })()");
        if (same === "same") checked += 1;
        else if (same === "unparsable") unparsable.push(name);
        else changed.push(name + ": " + same);
      }
    }
    check("every vector the importers write survives the rebuild unchanged (" + checked + " vectors)", checked > 0 && !changed.length, checked + " vectors; " + changed.slice(0, 4).join(" ; "));
    /* a file that cannot be read at all here would go unnoticed otherwise: only
       the one fixture that has no board is let through */
    const unexpected = unparsable.filter((item) => !/^real-empty.sketch /.test(item));
    check("every fixture file is read in the page under the policy", !unexpected.length, unexpected.slice(0, 4).join(" ; "));

    /* the share page draws the same design for a visitor: the link lists the
       designs, and a click opens one */
    await ev("window.__xss = 0; location.hash = '#/share/" + shareToken + "'; true");
    await waitFor("!document.getElementById('sharePage').hidden && !document.getElementById('shpContent').hidden && !!document.querySelector('[data-shp-design]')");
    await ev("document.querySelector('[data-shp-design]').click(); true");
    await waitFor("!!document.querySelector('#shpvFrame svg.pj-di-vector') && document.querySelectorAll('#shpvFrame svg.pj-di-vector').length === 4");
    await sleep(600);
    const share = await drawn("#shpvFrame");
    check("the share page draws the same vectors without a handler", share.ran === 0 && share.handlers === 0 && share.children.join(" | ") === "image |  | defs path | rect", JSON.stringify(share));
    check("the share page keeps the id of its own elements", share.pjSpec <= 1, String(share.pjSpec));

    /* An imported design keeps its pictures on the host it was imported from,
       and the browser is sent there for them — a visitor of a share link is
       not signed in and cannot ask the proxy. Those requests are answered
       here, so nothing leaves for Lanhu; a site the design merely names is
       not asked at all. The cache is off, and the share link is opened in a
       document of its own: a picture a document has loaded already it keeps
       in memory, and is not sent for again. */
    await send("Network.enable");
    await send("Network.setCacheDisabled", { cacheDisabled: true });
    await send("Fetch.enable", { patterns: REMOTE.map((item) => ({ urlPattern: "*" + item.host + "*", requestStage: "Request" })) });
    asked.length = 0;
    const remote = async (open) => {
      asked.length = 0;
      let listener = "";
      if (open.load) {
        /* the listener has to be in the new document before its first picture;
           the blank page in between makes it a whole load, not a change of the
           hash of the document that is open */
        listener = (await send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH })).result.identifier;
        await send("Page.navigate", { url: "about:blank" });
        await waitFor("location.href === 'about:blank' && document.readyState === 'complete'");
        await send("Page.navigate", { url: open.load });
      } else {
        await ev(WATCH);
      }
      await open.open();
      await waitFor("document.querySelectorAll(" + JSON.stringify(open.root + " img[data-di-asset], " + open.root + " [data-di-bg]") + ").length >= 3");
      await sleep(1200);
      const askedFor = asked.map((url) => new URL(url).hostname);
      const violations = await ev("window.__csp");
      const widths = await ev("Array.from(document.querySelectorAll(" + JSON.stringify(open.root + " img[data-di-asset]") + ")).map(function (img) { return img.naturalWidth; })");
      check(open.label + ": the browser is sent to the hosts of the import for their pictures", askedFor.some((host) => /lanhuapp\.com$/.test(host)) && askedFor.some((host) => /aliyuncs\.com$/.test(host)), askedFor.join(","));
      check(open.label + ": those pictures are drawn", widths.filter((width) => width > 0).length === 2, widths.join(","));
      check(open.label + ": a site the design merely names is neither asked nor drawn", !asked.some((url) => /pictures\.example\.com/.test(url)) &&
        violations.some((line) => /img-src/.test(line) && /pictures\.example\.com/.test(line)) && widths.filter((width) => width === 0).length === 1,
        JSON.stringify(violations) + " " + asked.join(",") + " " + widths.join(","));
      if (listener) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: listener });
    };
    await remote({
      label: "the annotation page",
      root: "#projectPage",
      open: async () => {
        await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=svg-proj'; true");
        await waitFor("!document.getElementById('projectPage').hidden && document.getElementById('pjLoading') && document.getElementById('pjLoading').hidden");
        await waitFor("Array.from(document.querySelectorAll('.pj-group-row')).some(n => n.textContent.indexOf('安全分组') > -1)", 15000);
        await ev("(() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(n => n.textContent.indexOf('安全分组') > -1); if (row) row.click(); return true; })()");
        await sleep(300);
        await waitFor("Array.from(document.querySelectorAll('.pj-artboard')).some(n => n.textContent.indexOf('图片页') > -1)", 15000);
        await ev("(() => { const all = Array.from(document.querySelectorAll('.pj-artboard')); (all.find(n => n.textContent.indexOf('图片页') > -1) || all[0]).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
      }
    });
    await remote({
      label: "the share page",
      root: "#shpvFrame",
      load: base + "/#/share/" + shareToken,
      open: async () => {
        await waitFor("!document.getElementById('sharePage').hidden && !document.getElementById('shpContent').hidden && !!document.querySelector('[data-shp-design]')");
        await ev("(() => { const all = Array.from(document.querySelectorAll('[data-shp-design]')); (all.find(n => n.textContent.indexOf('远程图片') > -1) || all[0]).click(); return true; })()");
      }
    });
    await send("Fetch.disable");
    await send("Network.setCacheDisabled", { cacheDisabled: false });
    await send("Network.disable");
  })();
}

/* The Content-Security-Policy: every rule the pages break is reported to the
   document, so each page is opened with a listener and must report nothing;
   then two things that must be stopped are put in, to show the rules bite. */
const WATCH = "window.__csp = []; document.addEventListener('securitypolicyviolation', function (e) { window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || '')); });";

async function cspTour(send, ev, waitFor, consoleNotes, teamId) {
  let refused = "";
  const visit = async (label, act, ready) => {
    if (refused) return;
    await ev("window.__csp = []; true");
    consoleNotes.length = 0;
    try {
      await act();
      if (ready) await waitFor(ready);
      await sleep(1500);
    } catch (error) {
      check("opens " + label, false, String(error && error.message).slice(0, 200));
      return;
    }
    /* the picture of the design that names another site is meant to be
       stopped (see above); it is no breach of the page's own */
    const seen = (await ev("window.__csp || null") || []).filter((line) => !/pictures\.example\.com/.test(line));
    const logs = consoleNotes.filter((text) => /Content Security Policy/.test(text) && !/pictures\.example\.com/.test(text));
    if (!Array.isArray(seen)) refused = label + ": the listener is gone, so the page was not the one watched";
    else if (seen.length || logs.length) refused = label + ": " + seen.concat(logs).slice(0, 3).join(" | ");
    else check("breaks no rule of the policy on " + label, true);
  };
  const annotation = async () => {
    await ev("location.hash = '#/item/project/stage?tid=" + encodeURIComponent(teamId) + "&pid=svg-proj'; true");
    await waitFor("!document.getElementById('projectPage').hidden && document.getElementById('pjLoading') && document.getElementById('pjLoading').hidden");
    await waitFor("Array.from(document.querySelectorAll('.pj-group-row')).some(n => n.textContent.indexOf('安全分组') > -1)", 15000);
    await ev("(() => { const row = Array.from(document.querySelectorAll('.pj-group-row')).find(n => n.textContent.indexOf('安全分组') > -1); if (row) row.click(); return true; })()");
    await sleep(300);
    await waitFor("Array.from(document.querySelectorAll('.pj-artboard')).some(n => n.textContent.indexOf('风险页') > -1)", 15000);
    await ev("(() => { const all = Array.from(document.querySelectorAll('.pj-artboard')); (all.find(n => n.textContent.indexOf('风险页') > -1) || all[0]).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; })()");
    await waitFor("!document.getElementById('pjSpec').hidden && document.querySelectorAll('#projectPage svg.pj-di-vector').length === 4");
  };

  await visit("the workbench home", () => ev("location.hash = '#/item'; true"), "!!document.querySelector('[id]')");
  await visit("the built-in demo project", () => ev("location.hash = '#/item/project/stage?tid=demo-team&pid=demo-project'; true"), "!!document.querySelector('.pj-screen')");
  await visit("the annotation page", annotation, null);
  await visit("the code view", async () => {
    await ev("document.querySelector('[data-sp-tab=code]').click(); true");
    await waitFor("!document.getElementById('pjCodeStage').hidden && document.getElementById('pjCodeBody').textContent.length > 40");
  }, null);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
  await visit("the dashboard page", () => send("Page.navigate", { url: base + "/dashboard/" }), "document.readyState === 'complete' && !!document.body && document.title.length > 0");
  await visit("the plugins page", () => send("Page.navigate", { url: base + "/plugins/" }), "document.readyState === 'complete' && !!document.body && document.title.length > 0");
  await visit("the renderer page", () => send("Page.navigate", { url: base + "/render.html" }), "window.__renderReady === true");
  await visit("the main page, signed in", () => send("Page.navigate", { url: base + "/#/item" }), "window.YTCloud && YTCloud.status().online");

  /* a picture from another site is not loaded on a page of the server */
  await ev(WATCH);
  await ev("window.__csp = []; document.body.insertAdjacentHTML('beforeend', '<img src=\"https://csp-check.invalid/pixel.png\" width=\"1\" height=\"1\">'); true");
  await waitFor("window.__csp.length > 0");
  const image = await ev("window.__csp[0]");
  check("a picture from another site is stopped on a page of the server", /img-src/.test(image), image);

  /* the same main page opened from disk, without the server: the meta tag holds,
     and its own inline handler is stopped there too */
  const onDisk = require("url").pathToFileURL(path.join(appDir, "dist", "index.html")).href + "#/item/project/stage?tid=demo-team&pid=demo-project";
  await visit("the main page opened from disk", () => send("Page.navigate", { url: onDisk }), "document.readyState === 'complete' && document.querySelectorAll('.pj-screen').length > 0");
  if (!refused) {
    const disk = await ev("(() => { window.__xss = 0; document.body.insertAdjacentHTML('beforeend', " + JSON.stringify('<svg><image href="x-missing" onerror="' + HIT + '"/></svg>') + "); return new Promise(function (resolve) { setTimeout(function () { resolve({ ran: Number(window.__xss || 0), stopped: window.__csp.length }); }, 700); }); })()");
    check("an inline handler is stopped on the page opened from disk too", disk.ran === 0 && disk.stopped >= 1, JSON.stringify(disk));
    /* a page opened without the server may still be told to talk to one on
       another origin: the meta lets that request through */
    await ev("window.__csp = []; true");
    const reached = await ev("fetch(" + JSON.stringify(base + "/api/health") + ").then(function (r) { return r.status; }).catch(function (e) { return 'not reached: ' + e.message; })");
    check("a page opened from disk can still reach a server on another origin", reached === 200 && (await ev("window.__csp.length")) === 0, String(reached) + " violations " + JSON.stringify(await ev("window.__csp")));
  }
  if (refused) check("breaks no rule of the policy on any page", false, refused);
}

/* ---------- the harness ---------- */
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", DB_PATH: dbPath, STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local", PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0" }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

function request(method, pathname, token, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = payload.length; }
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (error) { json = null; }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function getJson(pathname) {
  return new Promise((resolve, reject) => http.get({ hostname: "127.0.0.1", port: debugPort, path: pathname }, (res) => {
    let data = "";
    res.on("data", (chunk) => { data += chunk; });
    res.on("end", () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
  }).on("error", reject));
}

let browser = null;
(async () => {
  try {
    unitChecks();
    fuzzChecks(sanitizeSvg, "the server's build", 3000);
    parityChecks();

    for (let i = 0; i < 100; i += 1) {
      try { if ((await request("GET", "/api/health")).status === 200) break; } catch (error) { /* retry */ }
      await sleep(150);
    }
    const owner = await request("POST", "/api/auth/register", "", { account: "svg@example.com", password: "svg safe password", name: "矢量" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    await request("POST", "/api/projects", token, { id: "svg-proj", name: "矢量项目", teamId, canvas: { groups: [{ id: "grp-root", name: "安全分组", parentId: "" }], designGroups: { "svg-design": "grp-root", "remote-design": "grp-root" }, elements: [] } });
    await serverChecks(request, token);
    await request("PUT", "/api/projects/svg-proj/designs/remote-design", token, remoteDesign());
    const share = await request("POST", "/api/projects/svg-proj/share", token, {});
    const shareToken = share.json && share.json.token;
    check("makes a share of the project", !!shareToken);

    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=" + debugPort, "--window-size=1440,900", "--user-data-dir=" + path.join(temp, "edge"), base + "/#/item"], { stdio: "ignore" });
    let page = null;
    for (let i = 0; i < 80 && !page; i += 1) {
      try { page = (await getJson("/json/list")).find((item) => item.type === "page"); } catch (error) { /* retry */ }
      if (!page) await sleep(150);
    }
    if (!page) throw new Error("the browser did not start");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    /* what the browser itself writes off: a resource the policy refused is
       reported to the console as well as to the document */
    const consoleNotes = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Log.entryAdded" && message.params.entry.level === "error") consoleNotes.push(message.params.entry.text);
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        consoleNotes.push(message.params.args.map((arg) => arg.description || arg.value || "").join(" "));
      }
      /* a picture asked for on a remote host: answered here, with the host noted */
      if (message.method === "Fetch.requestPaused" && message.params && message.params.request) {
        asked.push(message.params.request.url);
        ws.send(JSON.stringify({ id: ++id, method: "Fetch.fulfillRequest", params: { requestId: message.params.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "image/png" }], body: PICTURE } }));
      }
      if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    await new Promise((resolve) => { ws.onopen = resolve; });
    const send = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expression) => {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.result.exceptionDetails) {
        const details = result.result.exceptionDetails;
        throw new Error(String((details.exception && (details.exception.description || details.exception.value)) || details.text) +
          " @" + details.lineNumber + ":" + details.columnNumber + " in: " + expression.slice(0, 200));
      }
      return result.result.result.value;
    };
    const waitFor = async (expression, timeout = 15000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        try { if (await ev(expression)) return; } catch (error) { /* retry */ }
        await sleep(120);
      }
      throw new Error("timed out: " + expression);
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await sleep(800);
    await ev("localStorage.setItem('yt_cloud_token', " + JSON.stringify(token) + "); localStorage.setItem('yt_cloud_account','svg@example.com'); localStorage.setItem('yt_account','svg@example.com'); location.reload(); true");
    await waitFor("window.YTCloud && YTCloud.status().online");
    await ev(PAGE_TOOLS);
    check("the page has the rebuild", await ev("!!(window.SVG_SAFE && window.DI && window.DI.sanitizeSvg)"));
    await pageChecks(ev, waitFor, send, teamId, shareToken);
    await cspTour(send, ev, waitFor, consoleNotes, teamId);
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false, String(error && error.stack || error).slice(0, 400) + " " + serverOutput.slice(-300)]);
  } finally {
    checks.forEach(([name, ok, detail]) => console.log((ok ? "ok   - " : "FAIL - ") + name + (!ok && detail ? "  [" + detail + "]" : "")));
    if (browser) browser.kill();
    server.kill();
    await new Promise((resolve) => { const timer = setTimeout(resolve, 1500); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* still shutting down */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 300);
  }
})();
