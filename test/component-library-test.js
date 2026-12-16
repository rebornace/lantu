/* Component candidate API: mined from parsed designs, cached by design revision,
   and never re-reads an uploaded file. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const zlib = require("zlib");
const Database = require("better-sqlite3");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-component-api-"));
const dbPath = path.join(temp, "components.sqlite");
const port = 13520 + Math.floor(Math.random() * 60);
const base = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* Local mock for the optional AI naming provider. No external call or key is
   used by the test. */
const aiPort = 13600 + Math.floor(Math.random() * 40);
const aiServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    let names = [];
    try {
      const payload = JSON.parse(body);
      const user = payload && payload.messages && payload.messages[1] && payload.messages[1].content;
      const data = JSON.parse(user);
      names = (data.components || []).map((item) => ({ key: item.key, name: "AI " + item.currentName }));
    } catch (error) { /* return empty names, the API assertion will fail */ }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ names }) } }] }));
  });
});
aiServer.listen(aiPort, "127.0.0.1");

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port), HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    ACCESS_LOG: "0",
    AI_NAMING_URL: "http://127.0.0.1:" + aiPort + "/v1/chat/completions",
    AI_NAMING_KEY: "test-key",
    AI_NAMING_MODEL: "mock-model"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
server.stdout.on("data", (chunk) => { output += chunk.toString(); });
server.stderr.on("data", (chunk) => { output += chunk.toString(); });

function request(method, pathname, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (payload) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(payload.length);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (error) { /* ignore */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function requestBytes(method, pathname, token) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const data = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          type: String(res.headers["content-type"] || ""),
          length: data.length,
          data,
          png: data.subarray(0, 4).toString("hex") === "89504e47"
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function zipEntries(data) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= data.length && data.readUInt32LE(offset) === 0x04034b50) {
    const size = data.readUInt32LE(offset + 18);
    const nameLength = data.readUInt16LE(offset + 26);
    const extra = data.readUInt16LE(offset + 28);
    const name = data.slice(offset + 30, offset + 30 + nameLength).toString("utf8");
    const body = data.slice(offset + 30 + nameLength + extra, offset + 30 + nameLength + extra + size);
    entries.push({ name, body });
    offset += 30 + nameLength + extra + size;
  }
  return entries;
}

function requestGzipJson(method, pathname, token) {
  return new Promise((resolve, reject) => {
    const headers = { "accept-encoding": "gzip" };
    if (token) headers.authorization = "Bearer " + token;
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const data = Buffer.concat(chunks);
        let json = null;
        try {
          const plain = String(res.headers["content-encoding"] || "").indexOf("gzip") > -1
            ? zlib.gunzipSync(data)
            : data;
          json = JSON.parse(plain.toString("utf8"));
        } catch (error) { /* assertion will fail */ }
        resolve({
          status: res.statusCode,
          encoding: String(res.headers["content-encoding"] || ""),
          bytes: data.length,
          json
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(120);
  }
  throw new Error("server did not start: " + output.slice(-300));
}

function design() {
  const layers = [];
  function group(name, x, y, fill) {
    const index = layers.length;
    layers.push({ name, kind: "group", x, y, w: 160, h: 44, parent: null, depth: 1 });
    layers.push({ name: "背景", kind: "shape", x, y, w: 160, h: 44, parent: index, weight: "solid", fill: { hex: fill, alpha: 1 }, radius: 8 });
    layers.push({ name: "文字", kind: "text", x: x + 12, y: y + 12, w: 50, h: 20, parent: index, text: { content: "按钮", size: 14, weight: "500", family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } });
  }
  group("Button/Primary", 20, 80, "#2878FF");
  group("Button/Secondary", 20, 140, "#FFFFFF");
  /* Same name and size as the first button, but with an icon: two structure
     clusters that the suggested-merge action should persist together. */
  const iconIndex = layers.length;
  layers.push({ name: "Button/Primary", kind: "group", x: 20, y: 300, w: 160, h: 44, parent: null, depth: 1 });
  layers.push({ name: "背景", kind: "shape", x: 20, y: 300, w: 160, h: 44, parent: iconIndex, fill: { hex: "#2878FF", alpha: 1 }, radius: 8 });
  layers.push({ name: "图标", kind: "vector", x: 32, y: 316, w: 16, h: 16, parent: iconIndex, vectorColors: ["#FFFFFF"] });
  layers.push({ name: "文字", kind: "text", x: 56, y: 312, w: 50, h: 20, parent: iconIndex, text: { content: "按钮", size: 14, weight: "500", family: "PingFang SC", lineHeight: 20, color: { hex: "#FFFFFF", alpha: 1 } } });
  const cardIndex = layers.length;
  layers.push({ name: "Card", kind: "group", x: 20, y: 220, w: 320, h: 120, parent: null, depth: 1 });
  layers.push({ name: "背景", kind: "shape", x: 20, y: 220, w: 320, h: 120, parent: cardIndex, fill: { hex: "#F5F7FB", alpha: 1 }, radius: 12 });
  layers.push({ name: "标题", kind: "text", x: 36, y: 240, w: 160, h: 24, parent: cardIndex, text: { content: "卡片标题", size: 16, weight: "600", family: "PingFang SC", lineHeight: 24, color: { hex: "#1F2126", alpha: 1 } } });
  return {
    id: "component-api-design",
    name: "组件候选接口测试",
    format: "sketch",
    parserVersion: 7,
    artboards: [
      { name: "首页", width: 375, height: 812, layers: layers.slice() },
      { name: "详情", width: 375, height: 812, layers: JSON.parse(JSON.stringify(layers)) }
    ]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "component-api@example.com", password: "component password", name: "组件接口"
    });
    const token = owner.json.token;
    await request("POST", "/api/projects", token, { id: "component-proj", name: "组件接口项目" });
    await request("PUT", "/api/projects/component-proj/designs/component-api-design", token, design());
    const unauthorized = await request("GET", "/api/components");
    const first = await request("GET", "/api/components", token);
    const second = await request("GET", "/api/components", token);
    const previewAvailable = Boolean(first.json.previewAvailable);
    const previewKey = (first.json.candidates || [])[0] && (first.json.candidates || [])[0].key;
    const preview = previewAvailable && previewKey
      ? await requestBytes("GET", "/api/components/preview/" + encodeURIComponent(previewKey), token)
      : { status: 0, type: "", length: 0, png: false };
    const plainBytes = Buffer.byteLength(JSON.stringify(first.json));
    const gzipFirst = await requestGzipJson("GET", "/api/components", token);
    const ai = await request("POST", "/api/components/ai-names", token, { limit: 10, confidence: "medium" });
    const afterAi = await request("GET", "/api/components", token);
    const aiCandidate = (afterAi.json.candidates || []).find((candidate) => candidate.aiNamed);
    const feedbackKey = first.json.candidates && first.json.candidates[0] && first.json.candidates[0].key;
    const ignored = await request("POST", "/api/components/feedback", token, { key: feedbackKey, ignored: true });
    const afterIgnore = await request("GET", "/api/components", token);
    const restored = await request("POST", "/api/components/feedback", token, { key: feedbackKey, ignored: false });
    const afterRestore = await request("GET", "/api/components", token);
    const confirmedRes = await request("POST", "/api/components/confirm", token, { key: feedbackKey, confirmed: true });
    const afterConfirm = await request("GET", "/api/components", token);
    const unconfirmedRes = await request("POST", "/api/components/confirm", token, { key: feedbackKey, confirmed: false });
    const afterUnconfirm = await request("GET", "/api/components", token);
    await request("POST", "/api/components/confirm", token, { key: feedbackKey, confirmed: true });
    const ignoreConfirmed = await request("POST", "/api/components/feedback", token, { key: feedbackKey, ignored: true });
    const afterIgnoreConfirmed = await request("GET", "/api/components", token);
    await request("POST", "/api/components/feedback", token, { key: feedbackKey, ignored: false });
    const deliveryTokenRes = await request("POST", "/api/projects/component-proj/tokens", token, { name: "component delivery" });
    const deliveryToken = deliveryTokenRes.json && deliveryTokenRes.json.token;
    const projectComponents = await request("GET", "/api/v1/projects/component-proj/components", deliveryToken);
    const delivery = await request("GET", "/api/v1/projects/component-proj/designs/component-api-design/delivery", deliveryToken);
    const deliveryPackage = await requestBytes("GET", "/api/v1/projects/component-proj/designs/component-api-design/package", deliveryToken);
    const groupKeys = (first.json.candidates || []).slice(0, 2).map((candidate) => candidate.key);
    const firstGroup = await request("POST", "/api/components/groups", token, { keys: [groupKeys[0]], name: "按钮组" });
    const secondGroup = await request("POST", "/api/components/groups", token, { keys: [groupKeys[1]], name: "卡片组" });
    const created = await request("POST", "/api/components/groups", token, { keys: groupKeys, name: "按钮组合" });
    const groupKey = created.json && created.json.group && created.json.group.key;
    const afterCreate = await request("GET", "/api/components", token);
    const mergedGroups = afterCreate.json.groups || [];
    const projectInfo = await request("GET", "/api/projects/component-proj", token);
    const teamId = projectInfo.json && projectInfo.json.project && projectInfo.json.project.teamId;
    const viewerAccount = "component-viewer@example.com";
    const invite = await request("POST", "/api/teams/" + encodeURIComponent(teamId) + "/members", token, { account: viewerAccount, role: "viewer" });
    const viewer = await request("POST", "/api/auth/register", "", { account: viewerAccount, password: "component viewer password", name: "组件访客" });
    const viewerToken = viewer.json && viewer.json.token;
    const projectMember = await request("POST", "/api/projects/component-proj/members", token, { account: viewerAccount, role: "viewer" });
    const viewerView = await request("GET", "/api/components", viewerToken);
    const viewerCandidate = (viewerView.json.candidates || []).find((candidate) => candidate.key === feedbackKey);
    const viewerGroup = (viewerView.json.groups || []).find((group) => group.key === groupKey);
    const viewerIgnore = await request("POST", "/api/components/feedback", viewerToken, { key: feedbackKey, ignored: true });
    const ownerAfterViewerIgnore = await request("GET", "/api/components", token);
    const viewerAfterIgnore = await request("GET", "/api/components", viewerToken);
    await request("POST", "/api/components/feedback", viewerToken, { key: feedbackKey, ignored: false });
    const viewerConfirmAttempt = await request("POST", "/api/components/confirm", viewerToken, { key: feedbackKey, confirmed: true });
    const viewerGroupAttempt = await request("POST", "/api/components/groups", viewerToken, { keys: [feedbackKey], name: "访客组" });
    const viewerSuggestedAttempt = await request("POST", "/api/components/groups/suggested", viewerToken, { confidence: "high" });
    const viewerSplitAttempt = await request("DELETE", "/api/components/groups/" + encodeURIComponent(groupKey || "grp:none"), viewerToken);
    const codeMapHash = "0123456789abcdef";
    const codeMapBody = {
      structureHash: codeMapHash,
      componentName: "主按钮",
      targets: { react: { component: "Button", importPath: "./Button", importKind: "default" } },
      props: [{ source: "text", prop: "label", figmaName: "Text" }]
    };
    const codeMapSave = await request("PUT", "/api/components/code-maps/" + codeMapHash, token, { map: codeMapBody });
    const codeMapUpdate = await request("PUT", "/api/components/code-maps/" + codeMapHash, token, {
      map: Object.assign({}, codeMapBody, { componentName: "主按钮 2" })
    });
    const codeMaps = await request("GET", "/api/components/code-maps", token);
    const viewerCodeMaps = await request("GET", "/api/components/code-maps", viewerToken);
    const viewerCodeMapSave = await request("PUT", "/api/components/code-maps/" + codeMapHash, viewerToken, { map: codeMapBody });
    const codeMapImport = await request("POST", "/api/components/code-maps/import", token, {
      files: [{
        name: "Button.figma.ts",
        text: 'import Button from "./Button";\nfigma.connect(Button, "https://www.figma.com/design/x?node-id=1-2", { props: { label: figma.string("Text") } });'
      }]
    });
    const codeMapExport = await requestBytes("GET", "/api/components/code-maps/export", token);
    const codeMapZip = zipEntries(codeMapExport.data || Buffer.alloc(0));
    const codeMapZipMapEntry = codeMapZip.find((entry) => entry.name === "component-map.json");
    let codeMapZipMaps = null;
    try { codeMapZipMaps = codeMapZipMapEntry ? JSON.parse(codeMapZipMapEntry.body.toString("utf8")).maps : null; } catch (error) { /* assertion will fail */ }
    const codeMapZipSource = codeMapZip.find((entry) => /\.figma\.ts$/.test(entry.name));
    const codeMapZipSourceText = codeMapZipSource ? codeMapZipSource.body.toString("utf8") : "";
    const codeMapDelete = await request("DELETE", "/api/components/code-maps/" + codeMapHash, token);
    const codeMapsAfterDelete = await request("GET", "/api/components/code-maps", token);
    const removed = await request("DELETE", "/api/components/groups/" + encodeURIComponent(groupKey || "grp:none"), token);
    const afterRemove = await request("GET", "/api/components", token);
    const suggested = await request("POST", "/api/components/groups/suggested", token, { confidence: "medium" });
    const afterSuggested = await request("GET", "/api/components", token);
    let auditRows = [];
    try {
      const db = new Database(dbPath, { readonly: true });
      auditRows = db.prepare("select kind, count(*) as n from events where team_id = ? and kind like 'component.%' group by kind order by kind").all(teamId);
      db.close();
    } catch (error) { /* assertion below will fail */ }
    let snapshot = { count: 0, bytes: 0 };
    try {
      const db = new Database(dbPath, { readonly: true });
      const row = db.prepare("select count(*) as n, max(length(payload)) as bytes from component_snapshots").get();
      db.close();
      snapshot = { count: Number(row.n || 0), bytes: Number(row.bytes || 0) };
    } catch (error) { /* assertion below will fail */ }
    const stats = first.json.stats || {};
    const button = (first.json.candidates || [])
      .filter((candidate) => candidate.name === "Button/Primary")
      .sort((a, b) => b.occurrences - a.occurrences)[0];
    results.api = {
      unauthorized: unauthorized.status,
      first: first.status,
      cachedFirst: first.json.cached,
      cachedSecond: second.json.cached,
      sameGeneratedAt: first.json.generatedAt === second.json.generatedAt,
      snapshot,
      feedback: {
        key: feedbackKey,
        ignoredStatus: ignored.status,
        ignoredCandidate: (afterIgnore.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.ignored,
        restoreStatus: restored.status,
        restoredCandidate: (afterRestore.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.ignored
      },
      confirm: {
        key: feedbackKey,
        confirmedStatus: confirmedRes.status,
        confirmedCandidate: (afterConfirm.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.confirmed,
        unconfirmedStatus: unconfirmedRes.status,
        unconfirmedCandidate: (afterUnconfirm.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.confirmed,
        ignoreStatus: ignoreConfirmed.status,
        ignoredCandidate: (afterIgnoreConfirmed.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.ignored,
        confirmedKeptAfterIgnore: (afterIgnoreConfirmed.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.confirmed
      },
      ai: {
        available: Boolean(first.json.aiAvailable),
        status: ai.status,
        updated: ai.json && ai.json.updated,
        named: Boolean(aiCandidate),
        name: aiCandidate && aiCandidate.name
      },
      deliveryComponents: {
        tokenStatus: deliveryTokenRes.status,
        projectStatus: projectComponents.status,
        count: projectComponents.json && projectComponents.json.count,
        deliveryStatus: delivery.status,
        deliveryCount: delivery.json && delivery.json.delivery && delivery.json.delivery.componentsCount,
        firstName: delivery.json && delivery.json.delivery && delivery.json.delivery.components &&
          delivery.json.delivery.components[0] && delivery.json.delivery.components[0].name,
        packageStatus: deliveryPackage.status,
        packageType: deliveryPackage.type,
        packageBytes: deliveryPackage.length
      },
      groups: {
        createdStatus: created.status,
        createdName: created.json && created.json.group && created.json.group.name,
        createdMembers: created.json && created.json.group && created.json.group.members,
        reusedGroup: groupKey === (firstGroup.json && firstGroup.json.group && firstGroup.json.group.key) ||
          groupKey === (secondGroup.json && secondGroup.json.group && secondGroup.json.group.key),
        leftoverGroups: mergedGroups.filter((group) =>
          group.key === (firstGroup.json && firstGroup.json.group && firstGroup.json.group.key) ||
          group.key === (secondGroup.json && secondGroup.json.group && secondGroup.json.group.key)).length,
        listed: mergedGroups.some((group) => group.key === groupKey && group.name === "按钮组合" && group.members.length === groupKeys.length),
        removedStatus: removed.status,
        removed: !(afterRemove.json.groups || []).some((group) => group.key === groupKey)
      },
      suggested: {
        status: suggested.status,
        applied: suggested.json && suggested.json.applied,
        groups: (afterSuggested.json.groups || []).length,
        source: (afterSuggested.json.groups || [])[0] && (afterSuggested.json.groups || [])[0].source
      },
      permissions: {
        ownerCanEdit: first.json.canEdit,
        viewerCanEdit: viewerView.json.canEdit,
        viewerConfirm: viewerConfirmAttempt.status,
        viewerGroup: viewerGroupAttempt.status,
        viewerSuggested: viewerSuggestedAttempt.status,
        viewerSplit: viewerSplitAttempt.status
      },
      audit: auditRows.map((row) => ({ kind: row.kind, count: Number(row.n) })),
      shared: {
        inviteStatus: invite.status,
        registerStatus: viewer.status,
        memberStatus: projectMember.status,
        viewerShared: Boolean(viewerView.json && viewerView.json.shared),
        viewerConfirmed: viewerCandidate && viewerCandidate.confirmed,
        viewerGroup: Boolean(viewerGroup),
        viewerIgnoreStatus: viewerIgnore.status,
        ownerIgnoredAfterViewerIgnore: (ownerAfterViewerIgnore.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.ignored,
        viewerIgnored: (viewerAfterIgnore.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.ignored,
        viewerConfirmedAfterIgnore: (viewerAfterIgnore.json.candidates || []).find((candidate) => candidate.key === feedbackKey)?.confirmed
      },
      projects: (first.json.projects || []).map((project) => project.id),
      preview: {
        available: previewAvailable,
        key: previewKey,
        status: preview.status,
        type: preview.type,
        bytes: preview.length,
        png: preview.png
      },
      gzip: {
        plainBytes,
        status: gzipFirst.status,
        encoding: gzipFirst.encoding,
        bytes: gzipFirst.bytes,
        candidates: gzipFirst.json && gzipFirst.json.candidates ? gzipFirst.json.candidates.length : 0
      },
      codeMap: {
        saveStatus: codeMapSave.status,
        updateStatus: codeMapUpdate.status,
        canEdit: codeMaps.json && codeMaps.json.canEdit,
        saved: (codeMaps.json.maps || []).some((map) => map.structureHash === codeMapHash &&
          map.componentName === "主按钮 2" && map.targets.react && map.targets.react.component === "Button"),
        viewerCanEdit: viewerCodeMaps.json && viewerCodeMaps.json.canEdit,
        viewerSaveStatus: viewerCodeMapSave.status,
        importStatus: codeMapImport.status,
        imported: codeMapImport.json && codeMapImport.json.parsed && codeMapImport.json.parsed[0] &&
          codeMapImport.json.parsed[0].map && codeMapImport.json.parsed[0].map.targets.react.component,
        exportStatus: codeMapExport.status,
        exportType: codeMapExport.type,
        exportBytes: codeMapExport.length,
        exportEntries: codeMapZip.map((entry) => entry.name),
        exportMapListed: (codeMapZipMaps || []).some((map) => map.structureHash === codeMapHash && map.componentName === "主按钮 2"),
        exportSource: Boolean(codeMapZipSource),
        exportImport: codeMapZipSourceText.indexOf("@figma/code-connect") > -1 &&
          codeMapZipSourceText.indexOf("Button") > -1,
        deleteStatus: codeMapDelete.status,
        removed: !(codeMapsAfterDelete.json.maps || []).some((map) => map.structureHash === codeMapHash)
      },
      stats,
      button: button && {
        confidence: button.confidence,
        occurrences: button.occurrences,
        variants: button.variantCount,
        preview: (button.preview || []).length,
        projects: button.uniqueProjects,
        badges: button.nested
      }
    };
    results.checks = {
      auth: results.api.unauthorized === 401 && results.api.first === 200,
      projectListed: results.api.projects.indexOf("component-proj") > -1,
      candidates: stats.candidates >= 2 && stats.high >= 1,
      button: results.api.button && results.api.button.confidence === "high" &&
        results.api.button.occurrences >= 4 && results.api.button.variants >= 2 &&
        results.api.button.preview >= 2,
      cache: results.api.cachedFirst === false && results.api.cachedSecond === true &&
        results.api.sameGeneratedAt === true &&
        results.api.snapshot.count >= 1 && results.api.snapshot.bytes > 1000,
      preview: results.api.preview.available === false ||
        (results.api.preview.status === 200 &&
          results.api.preview.type.indexOf("image/png") > -1 &&
          results.api.preview.bytes > 100 &&
          results.api.preview.png === true),
      gzip: results.api.gzip.plainBytes < 1024 ||
        (results.api.gzip.status === 200 &&
          results.api.gzip.encoding.indexOf("gzip") > -1 &&
          results.api.gzip.bytes < results.api.gzip.plainBytes &&
          results.api.gzip.candidates === (first.json.candidates || []).length),
      feedback: results.api.feedback.ignoredStatus === 200 &&
        results.api.feedback.ignoredCandidate === true &&
        results.api.feedback.restoreStatus === 200 &&
        results.api.feedback.restoredCandidate === false,
      confirm: results.api.confirm.confirmedStatus === 200 &&
        results.api.confirm.confirmedCandidate === true &&
        results.api.confirm.unconfirmedStatus === 200 &&
        results.api.confirm.unconfirmedCandidate === false &&
        results.api.confirm.ignoreStatus === 200 &&
        results.api.confirm.ignoredCandidate === true &&
        results.api.confirm.confirmedKeptAfterIgnore === true,
      groups: results.api.groups.createdStatus === 200 &&
        results.api.groups.createdName === "按钮组合" &&
        Array.isArray(results.api.groups.createdMembers) &&
        results.api.groups.createdMembers.length === 2 &&
        results.api.groups.reusedGroup === true &&
        results.api.groups.leftoverGroups === 1 &&
        results.api.groups.listed === true &&
        results.api.groups.removedStatus === 200 &&
        results.api.groups.removed === true,
      ai: results.api.ai.available === true &&
        results.api.ai.status === 200 &&
        results.api.ai.updated >= 1 &&
        results.api.ai.named === true &&
        String(results.api.ai.name).indexOf("AI ") === 0,
      deliveryComponents: results.api.deliveryComponents.tokenStatus === 201 &&
        results.api.deliveryComponents.projectStatus === 200 &&
        results.api.deliveryComponents.count >= 1 &&
        results.api.deliveryComponents.deliveryStatus === 200 &&
        results.api.deliveryComponents.deliveryCount >= 1 &&
        Boolean(results.api.deliveryComponents.firstName) &&
        results.api.deliveryComponents.packageStatus === 200 &&
        results.api.deliveryComponents.packageType.indexOf("application/zip") > -1 &&
        results.api.deliveryComponents.packageBytes > 1000,
      suggested: results.api.suggested.status === 200 &&
        results.api.suggested.applied >= 1 &&
        results.api.suggested.groups >= 1 &&
        results.api.suggested.source === "auto",
      permissions: results.api.permissions.ownerCanEdit === true &&
        results.api.permissions.viewerCanEdit === false &&
        results.api.permissions.viewerConfirm === 403 &&
        results.api.permissions.viewerGroup === 403 &&
        results.api.permissions.viewerSuggested === 403 &&
        results.api.permissions.viewerSplit === 403,
      codeMap: results.api.codeMap.saveStatus === 200 &&
        results.api.codeMap.updateStatus === 200 &&
        results.api.codeMap.canEdit === true &&
        results.api.codeMap.saved === true &&
        results.api.codeMap.viewerCanEdit === false &&
        results.api.codeMap.viewerSaveStatus === 403 &&
        results.api.codeMap.importStatus === 200 &&
        results.api.codeMap.imported === "Button" &&
        results.api.codeMap.exportStatus === 200 &&
        results.api.codeMap.exportType.indexOf("application/zip") > -1 &&
        results.api.codeMap.exportBytes > 100 &&
        results.api.codeMap.exportEntries.indexOf("component-map.json") > -1 &&
        results.api.codeMap.exportMapListed === true &&
        results.api.codeMap.exportSource === true &&
        results.api.codeMap.exportImport === true &&
        results.api.codeMap.deleteStatus === 200 &&
        results.api.codeMap.removed === true,
      audit: ["component.confirmed", "component.unconfirmed", "component.grouped",
        "component.group_split", "component.groups_suggested", "component.ai_named",
        "component.code_mapped", "component.code_map_updated", "component.code_map_removed"]
        .every((kind) => results.api.audit.some((row) => row.kind === kind && row.count >= 1)),
      shared: results.api.shared.inviteStatus === 201 &&
        results.api.shared.registerStatus === 201 &&
        results.api.shared.memberStatus === 201 &&
        results.api.shared.viewerShared === true &&
        results.api.shared.viewerConfirmed === true &&
        results.api.shared.viewerGroup === true &&
        results.api.shared.viewerIgnoreStatus === 200 &&
        results.api.shared.ownerIgnoredAfterViewerIgnore === false &&
        results.api.shared.viewerIgnored === true &&
        results.api.shared.viewerConfirmedAfterIgnore === true
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]);
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    server.kill();
    aiServer.close();
  }
  console.log(JSON.stringify(results, null, 2));
  process.exitCode = results.ok ? 0 : 1;
})();
