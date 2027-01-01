
/* Project canvas metadata: nested groups and design assignments persist. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-project-groups-"));
const port = 10520 + Math.floor(Math.random() * 80);
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "0.0.0.0", DB_PATH: path.join(temp, "groups.sqlite"),
    STORAGE_DIR: path.join(temp, "files"), STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"), ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (c) => { output += c.toString(); });
server.stderr.on("data", (c) => { output += c.toString(); });
function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) { headers["content-type"] = "application/json"; headers["content-length"] = String(payload.length); }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (error) { json = null; }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
async function health() {
  for (let i = 0; i < 100; i++) {
    try { if ((await request("GET", "/api/health")).status === 200) return; } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not start: " + output);
}
(async () => {
  const checks = [];
  const check = (name, ok) => checks.push([name, !!ok]);
  try {
    await health();
    const owner = await request("POST", "/api/auth/register", "", { account: "owner@example.com", password: "owner password", name: "Owner" });
    const token = owner.json.token;
    const teamId = owner.json.team.id;
    const canvas = {
      groups: [
        { id: "grp-root", name: "根分组", parentId: "" },
        { id: "grp-child", name: "子分组", parentId: "grp-root" }
      ],
      designGroups: { "design-a": "grp-child" },
      elements: [{ id: "elm-text", type: "text", groupId: "grp-child", x: 10, y: 20, width: 200, height: 60, text: "画布文字", url: "", points: [], color: "#2878FF", strokeWidth: 4 }],
      /* the exact-match assertion below must mirror the server's normalised shape, incl. the new scroll/device defaults */
      prototype: { startBoardKey: "", hotspots: [], scroll: {}, device: { type: "auto", name: "", width: 0, height: 0, background: "#ffffff", statusBar: true } }
    };
    const created = await request("POST", "/api/projects", token, { id: "group-proj", name: "分组项目", teamId, canvas });
    check("create accepts canvas metadata", created.status === 201 && JSON.stringify(created.json.project.canvas) === JSON.stringify(canvas));
    const detail = await request("GET", "/api/projects/group-proj", token);
    check("detail returns canvas metadata", detail.status === 200 && detail.json.project.canvas.groups.length === 2);
    const list = await request("GET", "/api/projects", token);
    check("list returns canvas metadata", list.status === 200 && list.json.projects.find(p => p.id === "group-proj").canvas.designGroups["design-a"] === "grp-child");
    const updatedCanvas = { groups: [{ id: "grp-root", name: "新分组", parentId: "" }], designGroups: {}, elements: [{ id: "elm-link", type: "link", groupId: "grp-root", x: 30, y: 40, width: 220, height: 48, text: "设计链接", url: "https://example.com/design", points: [], color: "#2878FF", strokeWidth: 4 }], prototype: { startBoardKey: "", hotspots: [] } };
    const validPrototype = { startBoardKey: "design-a:0", hotspots: [{ id: "hot-1", boardKey: "design-a:0", targetBoardKey: "design-a:1", x: 0.1, y: 0.7, width: 0.8, height: 0.08, action: "navigate" }, { id: "hot-2", boardKey: "design-a:1", targetBoardKey: "return", x: 0.05, y: 0.02, width: 0.3, height: 0.06, action: "navigate" }], scroll: { "design-a:0": { top: 88, bottom: 49 } }, device: { type: "iphone", name: "iphone-x", width: 0, height: 0, background: "#ffffff" } };
    const prototypeSaved = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: validPrototype }) });
    check("prototype metadata persists", prototypeSaved.status === 200 && prototypeSaved.json.project.canvas.prototype.hotspots[0].targetBoardKey === "design-a:1");
    check("prototype return hotspot persists", prototypeSaved.json.project.canvas.prototype.hotspots[1].targetBoardKey === "return");
    check("prototype scroll and device persist", prototypeSaved.json.project.canvas.prototype.scroll["design-a:0"].top === 88 && prototypeSaved.json.project.canvas.prototype.device.type === "iphone");
    const updated = await request("PATCH", "/api/projects/group-proj", token, { canvas: updatedCanvas });
    check("update persists canvas metadata", updated.status === 200 && updated.json.project.canvas.groups[0].name === "新分组");
    check("canvas elements persist", updated.json.project.canvas.elements[0].url === "https://example.com/design");
    const badElement = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { elements: [{ id: "elm-bad", type: "link", groupId: "grp-root", x: 0, y: 0, width: 100, height: 40, text: "bad", url: "javascript:alert(1)", points: [], color: "#2878FF", strokeWidth: 4 }] }) });
    check("rejects unsafe element URLs", badElement.status === 400);
    const badBrush = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { elements: [{ id: "elm-brush", type: "brush", groupId: "grp-root", x: 0, y: 0, width: 100, height: 40, points: [{ x: 1, y: 2 }] }] }) });
    const sameEnds = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { elements: [{ id: "elm-same", type: "connector", groupId: "grp-root", sourceBoardKey: "design-a:0", targetBoardKey: "design-a:0", x: 0, y: 0, width: 10, height: 10 }] }) });
    const missingEnds = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { elements: [{ id: "elm-missing", type: "connector", groupId: "grp-root", sourceBoardKey: "", targetBoardKey: "design-a:1", x: 0, y: 0, width: 10, height: 10 }] }) });
    check("rejects legacy brush elements", badBrush.status === 400);
    check("rejects self connectors", sameEnds.status === 400);
    check("rejects missing connector endpoints", missingEnds.status === 400);
    const badPrototypeBase = { id: "hot-bad", boardKey: "design-a:0", targetBoardKey: "design-a:1", x: 0.1, y: 0.7, width: 0.8, height: 0.08, action: "navigate" };
    const badPrototypeCases = [
      Object.assign({}, badPrototypeBase, { x: 1.2 }),
      Object.assign({}, badPrototypeBase, { width: 0 }),
      Object.assign({}, badPrototypeBase, { targetBoardKey: "design-a:0" }),
      Object.assign({}, badPrototypeBase, { boardKey: "" }),
      Object.assign({}, badPrototypeBase, { action: "open-url" })
    ];
    for (const hotspot of badPrototypeCases) {
      const response = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: { startBoardKey: "", hotspots: [hotspot] } }) });
      check("rejects invalid prototype hotspot " + hotspot.action + ":" + hotspot.x + ":" + hotspot.width, response.status === 400);
    }
    const tooManyHotspots = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: { startBoardKey: "", hotspots: Array.from({ length: 501 }, (_, i) => Object.assign({}, badPrototypeBase, { id: "hot-" + i })) } }) });
    check("rejects more than 500 prototype hotspots", tooManyHotspots.status === 400);
    const badScroll = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: Object.assign({}, validPrototype, { scroll: { "design-a:0": { top: 99999, bottom: 0 } } }) }) });
    const badScrollShape = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: Object.assign({}, validPrototype, { scroll: { "design-a:0": "top:88" } }) }) });
    const badDevice = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: Object.assign({}, validPrototype, { device: { type: "fridge", width: 0, height: 0, background: "#ffffff" } }) }) });
    const badDeviceBg = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: Object.assign({}, validPrototype, { device: { type: "custom", width: 390, height: 844, background: "url(javascript:alert(1))" } }) }) });
    const badType = await request("PATCH", "/api/projects/group-proj", token, { canvas: Object.assign({}, updatedCanvas, { prototype: { startBoardKey: "", hotspots: [Object.assign({}, badPrototypeBase, { type: "gesture" })] } }) });
    check("rejects out-of-range prototype scroll", badScroll.status === 400);
    check("rejects malformed prototype scroll entry", badScrollShape.status === 400);
    check("rejects invalid prototype device type", badDevice.status === 400);
    check("rejects unsafe prototype device background", badDeviceBg.status === 400);
    check("rejects invalid prototype hotspot type", badType.status === 400);
    const invalid = await request("PATCH", "/api/projects/group-proj", token, { canvas: { groups: "bad", designGroups: [] } });
    check("rejects malformed canvas", invalid.status === 400);
    const cycle = await request("PATCH", "/api/projects/group-proj", token, { canvas: {
      groups: [
        { id: "grp-a", name: "甲", parentId: "grp-b" },
        { id: "grp-b", name: "乙", parentId: "grp-a" }
      ],
      designGroups: {}
    } });
    check("rejects cyclic group ancestry", cycle.status === 400);
    await request("POST", "/api/teams/" + teamId + "/members", token, { account: "viewer@example.com", role: "viewer" });
    const viewer = await request("POST", "/api/auth/register", "", { account: "viewer@example.com", password: "member password", name: "Viewer" });
    const forbidden = await request("PATCH", "/api/projects/group-proj", viewer.json.token, { canvas: updatedCanvas });
    check("viewer cannot change canvas", forbidden.status === 403);
    await request("PUT", "/api/projects/group-proj/designs/design-a", token, {
      id: "design-a", name: "分组设计稿", format: "internal", parserVersion: 6,
      artboards: [
        { name: "首页", width: 375, height: 812, background: "#FFFFFF", layers: [] },
        { name: "详情", width: 375, height: 812, background: "#FFFFFF", layers: [] }
      ]
    });
    await request("PATCH", "/api/projects/group-proj", token, { canvas: {
      groups: [{ id: "grp-root", name: "客户交付", parentId: "" }],
      designGroups: { "design-a": "grp-root" },
      elements: [{ id: "elm-copy", type: "connector", groupId: "grp-root", sourceBoardKey: "design-a:0", targetBoardKey: "design-a:1", x: 0, y: 0, width: 300, height: 200, text: "", url: "", points: [], color: "#2878FF", strokeWidth: 3 }],
      prototype: validPrototype
    } });
    const copied = await request("POST", "/api/projects/group-proj/copy", token, { name: "分组副本" });
    const copiedId = copied.json.project.id;
    const copiedDesigns = await request("GET", "/api/projects/" + copiedId + "/designs", token);
    const copiedDesignId = copiedDesigns.json.designs[0].id;
    const copiedCanvas = copied.json.project.canvas;
    check("project copy remaps design group assignments", copiedCanvas.designGroups[copiedDesignId] === "grp-root" && !copiedCanvas.designGroups["design-a"]);
    check("project copy remaps connector endpoints", copiedCanvas.elements[0].type === "connector" && copiedCanvas.elements[0].sourceBoardKey === copiedDesignId + ":0" && copiedCanvas.elements[0].targetBoardKey === copiedDesignId + ":1");
    check("project copy remaps prototype endpoints", copiedCanvas.prototype.startBoardKey === copiedDesignId + ":0" && copiedCanvas.prototype.hotspots[0].boardKey === copiedDesignId + ":0" && copiedCanvas.prototype.hotspots[0].targetBoardKey === copiedDesignId + ":1");
    check("project copy keeps return hotspot", copiedCanvas.prototype.hotspots[1].targetBoardKey === "return" && copiedCanvas.prototype.hotspots[1].boardKey === copiedDesignId + ":1");
    check("project copy remaps prototype scroll keys", copiedCanvas.prototype.scroll[copiedDesignId + ":0"].top === 88 && !copiedCanvas.prototype.scroll["design-a:0"]);
  } catch (error) {
    console.error("TEST FAILED", error);
    checks.push(["test completes", false]);
  } finally {
    server.kill();
    await new Promise((resolve) => { const timer = setTimeout(resolve, 1200); server.once("exit", () => { clearTimeout(timer); resolve(); }); });
    checks.forEach(([name, ok]) => console.log((ok ? "ok   - " : "FAIL - ") + name));
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
    setTimeout(() => process.exit(checks.every(([, ok]) => ok) ? 0 : 1), 250);
  }
})();
