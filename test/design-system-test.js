/* Design-system sync: project-scoped token exports, all token formats, Tailwind v4 theme output, token drift
   reports, MCP token tools, and page verification routes with storage cleanup when a design is deleted. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const sharp = require("sharp");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lantu-design-system-"));
const port = 15320 + Math.floor(Math.random() * 80);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "design-system.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    WEBHOOK_ALLOW_PRIVATE: "1",
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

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
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* binary */ }
        resolve({ status: res.statusCode, json, text, buffer, headers: res.headers });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await request("GET", "/api/health")).status === 200) return;
    } catch (error) { /* retry */ }
    await sleep(150);
  }
  throw new Error("server did not start: " + serverOutput.slice(-300));
}

async function mcpTool(token, name, args) {
  const reply = await request("POST", "/mcp", token, {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} }
  });
  const result = reply.json && reply.json.result;
  const text = result && result.content && result.content[0] && result.content[0].text;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
  return {
    status: reply.status,
    isError: Boolean((result && result.isError) || (reply.json && reply.json.error)),
    text: String(text || (reply.json && reply.json.error && reply.json.error.message) || ""),
    data
  };
}

function designV1(previewSrc) {
  return {
    id: "design-system", name: "设计系统", format: "internal", parserVersion: 6,
    artboards: [{
      name: "首页", width: 240, height: 160, background: "#FFFFFF", previewSrc,
      layers: [
        {
          name: "标题", kind: "text", x: 16, y: 16, w: 180, h: 24,
          text: { content: "标题", family: "PingFang SC", size: 16, weight: "600", lineHeight: 24, letterSpacing: 0, color: { hex: "#111111", alpha: 1 } }
        },
        {
          name: "主按钮", kind: "shape", x: 16, y: 60, w: 120, h: 40,
          fill: { hex: "#2878FF", alpha: 1 }, radius: 8, shadow: "0 4px 12px rgba(0, 0, 0, 0.2)"
        }
      ]
    }]
  };
}

function designV2(previewSrc) {
  const design = designV1(previewSrc);
  design.artboards[0].layers[0].text.color = { hex: "#222222", alpha: 1 };
  design.artboards[0].layers.push({
    name: "新标签", kind: "shape", x: 160, y: 60, w: 48, h: 20,
    fill: { hex: "#00AA55", alpha: 1 }, radius: 12
  });
  return design;
}

(async () => {
  const results = { exports: {}, drift: {}, mcp: {}, page: {} };
  const formats = ["dtcg", "css", "tailwind", "tailwind4", "json"];
  try {
    await waitForServer();
    const owner = await request("POST", "/api/auth/register", "", {
      account: "design-system@example.com", password: "design system password", name: "设计系统测试"
    });
    const session = owner.json.token;
    const ownerRes = await request("POST", "/api/me/tokens", session, {
      name: "Design system", scopes: ["read", "write", "manage", "team"]
    });
    const accountToken = ownerRes.json.token;
    await request("POST", "/api/projects", session, { id: "design-proj", name: "设计系统项目" });
    await request("POST", "/api/projects", session, { id: "other-proj", name: "其他项目" });
    const projectTokenRes = await request("POST", "/api/projects/design-proj/tokens", session, { name: "CI", scopes: ["read"] });
    const projectToken = projectTokenRes.json.token;

    const redPng = await sharp({ create: { width: 24, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    const previewSrc = "data:image/png;base64," + redPng.toString("base64");
    const v1 = designV1(previewSrc);
    const savedV1 = await request("PUT", "/api/projects/design-proj/designs/design-system", session, v1);
    const otherDesign = designV1(previewSrc);
    otherDesign.id = "other-design";
    otherDesign.name = "其他设计";
    otherDesign.artboards[0].background = "#ABCDEF";
    await request("PUT", "/api/projects/other-proj/designs/other-design", session, otherDesign);

    /* ---- exports: account scope and project scope (project token works) ---- */
    const baselines = {};
    for (const format of formats) {
      const accountExport = await request("GET", "/api/v1/resources/export?format=" + format, accountToken);
      const projectExport = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=" + format, projectToken);
      baselines[format] = projectExport.json && projectExport.json.content;
      results.exports[format] = {
        accountStatus: accountExport.status,
        accountFile: accountExport.json && accountExport.json.fileName,
        accountHasOther: String(accountExport.json && accountExport.json.content || "").toLowerCase().includes("abcdef"),
        projectStatus: projectExport.status,
        projectFile: projectExport.json && projectExport.json.fileName,
        projectHasOther: String(projectExport.json && projectExport.json.content || "").toLowerCase().includes("abcdef")
      };
    }
    const downloadToken = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=css&download=1", projectToken);
    const badProjectFormat = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=nope", projectToken);
    const tailwind4Content = String(baselines.tailwind4 || "");

    /* ---- drift without changes, then after updating the design ---- */
    for (const format of formats) {
      const clean = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
        format, content: baselines[format]
      });
      results.drift[format + "Clean"] = {
        status: clean.status,
        drifted: clean.json && clean.json.drifted,
        summary: clean.json && clean.json.summary,
        sameContent: clean.json && clean.json.current && clean.json.current.content === baselines[format]
      };
    }
    const savedV2 = await request("PUT", "/api/projects/design-proj/designs/design-system", session, designV2(previewSrc));
    for (const format of formats) {
      const drift = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
        format, content: baselines[format]
      });
      const summary = drift.json && drift.json.summary;
      results.drift[format + "Changed"] = {
        status: drift.status,
        drifted: drift.json && drift.json.drifted,
        summary,
        hasChanges: Boolean(drift.json && drift.json.changes && (
          drift.json.changes.added.length + drift.json.changes.removed.length + drift.json.changes.changed.length
        )),
        firstChange: drift.json && drift.json.changes && (drift.json.changes.changed[0] || drift.json.changes.added[0] || drift.json.changes.removed[0]),
        newContentDiffers: drift.json && drift.json.current && drift.json.current.content !== baselines[format]
      };
    }
    const badDriftFormat = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", accountToken, { format: "nope", content: "x" });
    const emptyDriftContent = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", accountToken, { format: "dtcg", content: "  " });
    const badDriftJson = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", accountToken, { format: "dtcg", content: "{not json" });
    const badDriftCss = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", accountToken, { format: "css", content: "not css tokens" });

    /* ---- MCP token tools (account token with projectId, project token by default) ---- */
    const mcpProjectExport = await mcpTool(projectToken, "export_design_tokens", { format: "tailwind4" });
    const mcpAccountExport = await mcpTool(accountToken, "export_design_tokens", { format: "css", projectId: "design-proj" });
    const mcpDrift = await mcpTool(accountToken, "check_token_drift", {
      projectId: "design-proj", format: "dtcg", content: baselines.dtcg
    });
    results.mcp = {
      projectExport: mcpProjectExport.isError ? mcpProjectExport.text : {
        status: mcpProjectExport.status,
        format: mcpProjectExport.data && mcpProjectExport.data.format,
        hasTheme: String(mcpProjectExport.data && mcpProjectExport.data.content || "").includes("@theme {"),
        hasOther: String(mcpProjectExport.data && mcpProjectExport.data.content || "").toLowerCase().includes("abcdef")
      },
      accountExport: mcpAccountExport.isError ? mcpAccountExport.text : {
        format: mcpAccountExport.data && mcpAccountExport.data.format,
        fileName: mcpAccountExport.data && mcpAccountExport.data.fileName
      },
      drift: mcpDrift.isError ? mcpDrift.text : {
        drifted: mcpDrift.data && mcpDrift.data.drifted,
        summary: mcpDrift.data && mcpDrift.data.summary,
        newFile: mcpDrift.data && mcpDrift.data.current && mcpDrift.data.current.fileName
      }
    };

    /* ---- token aliases, prefix and aliased drift ---- */
    const aliasList = await request("GET", "/api/v1/projects/design-proj/design-tokens/aliases", projectToken);
    const aliasTokens = (aliasList.json && aliasList.json.tokens) || [];
    const colorToken = aliasTokens.filter((t) => t.category === "color")[0];
    const radiusToken = aliasTokens.filter((t) => t.category === "radius")[0];
    const typographyToken = aliasTokens.filter((t) => t.category === "typography")[0];
    const aliasBody = {};
    if (colorToken) aliasBody[colorToken.key] = "brand-surface";
    if (radiusToken) aliasBody[radiusToken.key] = "card";
    if (typographyToken) aliasBody[typographyToken.key] = "body";
    const aliasSaved = await request("PUT", "/api/v1/projects/design-proj/design-tokens/aliases", accountToken, { aliases: aliasBody });
    const aliasConflict = await request("PUT", "/api/v1/projects/design-proj/design-tokens/aliases", accountToken, {
      aliases: { [colorToken.key]: "same-name", [radiusToken.key]: "same-name" }
    });
    const aliasBad = await request("PUT", "/api/v1/projects/design-proj/design-tokens/aliases", accountToken, {
      aliases: { [colorToken.key]: "Bad Name" }
    });
    const aliasReserved = await request("PUT", "/api/v1/projects/design-proj/design-tokens/aliases", accountToken, {
      aliases: { [colorToken.key]: "color-1" }
    });
    const aliasReadonlyDenied = await request("PUT", "/api/v1/projects/design-proj/design-tokens/aliases", projectToken, {
      aliases: { [colorToken.key]: "readonly-denied" }
    });
    const aliasedExports = {};
    for (const format of formats) {
      const exported = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=" + format, projectToken);
      aliasedExports[format] = { status: exported.status, content: exported.json && exported.json.content || "" };
    }
    const prefixedCss = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=css&prefix=ds", projectToken);
    const badPrefix = await request("GET", "/api/v1/projects/design-proj/design-tokens/export?format=css&prefix=Bad_Prefix", projectToken);
    const aliasDriftClean = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
      format: "css", content: aliasedExports.css.content
    });
    const prefixDriftClean = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
      format: "css", content: prefixedCss.json && prefixedCss.json.content, prefix: "ds"
    });
    const jsonDriftClean = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
      format: "json", content: aliasedExports.json.content
    });
    const tailwind4DriftClean = await request("POST", "/api/v1/projects/design-proj/design-tokens/drift", projectToken, {
      format: "tailwind4", content: aliasedExports.tailwind4.content
    });
    const legacyTokenExport = await request("GET", "/api/projects/design-proj/design-tokens/export?format=tailwind4&download=1", session);
    const mcpAliases = await mcpTool(projectToken, "list_token_aliases", {});
    const mcpSetAlias = radiusToken ? await mcpTool(accountToken, "set_token_aliases", {
      projectId: "design-proj", aliases: { [radiusToken.key]: "card-lg" }
    }) : null;
    const mcpPrefixed = await mcpTool(accountToken, "export_design_tokens", { projectId: "design-proj", format: "tailwind4", prefix: "ui" });
    let aliasedDtcg = null;
    let aliasedJson = null;
    try { aliasedDtcg = JSON.parse(aliasedExports.dtcg.content); } catch (error) { aliasedDtcg = null; }
    try { aliasedJson = JSON.parse(aliasedExports.json.content); } catch (error) { aliasedJson = null; }
    results.aliases = {
      listStatus: aliasList.status,
      tokens: aliasTokens.length,
      colorKey: colorToken && colorToken.key,
      radiusKey: radiusToken && radiusToken.key,
      typographyKey: typographyToken && typographyToken.key,
      saveStatus: aliasSaved.status,
      savedCount: aliasSaved.json && aliasSaved.json.aliases && aliasSaved.json.aliases.length,
      readonlyDenied: aliasReadonlyDenied.status,
      conflict: aliasConflict.status,
      bad: aliasBad.status,
      reserved: aliasReserved.status,
      exports: {
        dtcgColor: Boolean(aliasedDtcg && aliasedDtcg.color && aliasedDtcg.color["brand-surface"]),
        dtcgRadius: Boolean(aliasedDtcg && aliasedDtcg.radius && aliasedDtcg.radius.card),
        dtcgType: Boolean(aliasedDtcg && aliasedDtcg.typography && aliasedDtcg.typography.body),
        cssColor: aliasedExports.css.content.includes("--color-brand-surface:"),
        cssRadius: aliasedExports.css.content.includes("--radius-card:"),
        cssClass: aliasedExports.css.content.includes(".text-body {"),
        tailwindColor: aliasedExports.tailwind.content.includes('"brand-surface":'),
        tailwindType: aliasedExports.tailwind.content.includes('"body":'),
        tailwind4Color: aliasedExports.tailwind4.content.includes("--color-brand-surface:"),
        tailwind4Radius: aliasedExports.tailwind4.content.includes("--radius-card:"),
        tailwind4Text: aliasedExports.tailwind4.content.includes("--text-body:"),
        jsonColor: Boolean(aliasedJson && aliasedJson.colors && aliasedJson.colors.some((row) => row.name === "brand-surface")),
        jsonRadius: Boolean(aliasedJson && aliasedJson.radii && aliasedJson.radii.some((row) => row.name === "card")),
        jsonType: Boolean(aliasedJson && aliasedJson.typography && aliasedJson.typography.some((row) => row.name === "body"))
      },
      prefix: {
        status: prefixedCss.status,
        cssColor: String(prefixedCss.json && prefixedCss.json.content || "").includes("--ds-color-brand-surface:"),
        cssRadius: String(prefixedCss.json && prefixedCss.json.content || "").includes("--ds-radius-card:"),
        cssClass: String(prefixedCss.json && prefixedCss.json.content || "").includes(".text-ds-body {"),
        badStatus: badPrefix.status
      },
      driftClean: { status: aliasDriftClean.status, drifted: aliasDriftClean.json && aliasDriftClean.json.drifted },
      prefixDriftClean: { status: prefixDriftClean.status, drifted: prefixDriftClean.json && prefixDriftClean.json.drifted },
      jsonDriftClean: { status: jsonDriftClean.status, drifted: jsonDriftClean.json && jsonDriftClean.json.drifted },
      tailwind4DriftClean: { status: tailwind4DriftClean.status, drifted: tailwind4DriftClean.json && tailwind4DriftClean.json.drifted },
      legacy: { status: legacyTokenExport.status, type: String(legacyTokenExport.headers["content-type"] || ""), hasTheme: String(legacyTokenExport.text || "").includes("@theme {") },
      mcp: {
        listStatus: mcpAliases.isError ? 0 : 200,
        count: !mcpAliases.isError && mcpAliases.data && mcpAliases.data.aliases && mcpAliases.data.aliases.length,
        setStatus: mcpSetAlias && (mcpSetAlias.isError ? null : 200),
        prefixed: mcpPrefixed.isError ? mcpPrefixed.text : String(mcpPrefixed.data && mcpPrefixed.data.content || "")
      }
    };

    /* ---- page verification routes and cleanup when a design is deleted ---- */
    const cleanupDesign = designV1(previewSrc);
    cleanupDesign.id = "verify-cleanup";
    cleanupDesign.name = "验证清理";
    await request("PUT", "/api/projects/design-proj/designs/verify-cleanup", session, cleanupDesign);
    const pageVerify = await request("POST", "/api/projects/design-proj/designs/verify-cleanup/verifications", session, {
      screenshotBase64: previewSrc, commit: "abc1234567890", label: "page check"
    });
    const pageId = pageVerify.json && pageVerify.json.check && pageVerify.json.check.id;
    const pageHistory = await request("GET", "/api/projects/design-proj/designs/verify-cleanup/verifications", session);
    const pageDetail = pageId ? await request("GET", "/api/projects/design-proj/verifications/" + pageId, session) : null;
    const pageImage = pageId ? await request("GET", "/api/projects/design-proj/verifications/" + pageId + "/images/diff", session) : null;
    const pageImageBase64 = pageId ? await request("GET", "/api/projects/design-proj/verifications/" + pageId + "/images/diff?as=base64", session) : null;
    const deleted = await request("DELETE", "/api/v1/projects/design-proj/designs/verify-cleanup", accountToken);
    const afterDelete = pageId ? await request("GET", "/api/v1/projects/design-proj/verifications/" + pageId, accountToken) : null;
    const imageAfterDelete = pageId ? await request("GET", "/api/v1/projects/design-proj/verifications/" + pageId + "/images/diff", accountToken) : null;
    const blobDir = pageId ? path.join(temp, "files", "verifications", pageId) : "";
    const blobsGone = pageId ? !fs.existsSync(path.join(blobDir, "baseline.png")) && !fs.existsSync(path.join(blobDir, "screenshot.png")) && !fs.existsSync(path.join(blobDir, "diff.png")) : false;
    /* Purging a project also removes verification images. */
    await request("POST", "/api/projects", session, { id: "purge-verify-proj", name: "清理验证图片项目" });
    const purgeDesign = designV1(previewSrc);
    purgeDesign.id = "purge-verify-design";
    purgeDesign.name = "清理验证";
    await request("PUT", "/api/projects/purge-verify-proj/designs/purge-verify-design", session, purgeDesign);
    const purgeVerify = await request("POST", "/api/v1/projects/purge-verify-proj/designs/purge-verify-design/verify", accountToken, {
      screenshotBase64: previewSrc
    });
    const purgeId = purgeVerify.json && purgeVerify.json.check && purgeVerify.json.check.id;
    const softDeleted = await request("DELETE", "/api/v1/projects/purge-verify-proj", accountToken);
    const purged = await request("DELETE", "/api/v1/trash/purge-verify-proj", accountToken);
    const purgeBlobDir = purgeId ? path.join(temp, "files", "verifications", purgeId) : "";
    const purgeBlobsGone = purgeId ? !fs.existsSync(path.join(purgeBlobDir, "baseline.png")) && !fs.existsSync(path.join(purgeBlobDir, "screenshot.png")) && !fs.existsSync(path.join(purgeBlobDir, "diff.png")) : false;
    results.page = {
      verifyStatus: pageVerify.status,
      id: pageId,
      ok: pageVerify.json && pageVerify.json.check && pageVerify.json.check.ok,
      createdBy: pageVerify.json && pageVerify.json.check && pageVerify.json.check.createdBy && pageVerify.json.check.createdBy.name,
      commit: pageVerify.json && pageVerify.json.check && pageVerify.json.check.commit,
      label: pageVerify.json && pageVerify.json.check && pageVerify.json.check.label,
      history: { status: pageHistory.status, count: pageHistory.json && pageHistory.json.verifications && pageHistory.json.verifications.length },
      detail: { status: pageDetail && pageDetail.status, id: pageDetail && pageDetail.json && pageDetail.json.verification && pageDetail.json.verification.id },
      image: { status: pageImage && pageImage.status, png: pageImage && pageImage.buffer.subarray(0, 4).toString("hex") === "89504e47" },
      imageBase64: { status: pageImageBase64 && pageImageBase64.status, prefix: String(pageImageBase64 && pageImageBase64.json && pageImageBase64.json.contentBase64 || "").slice(0, 8) },
      deleteDesign: deleted.status,
      afterDelete: afterDelete && afterDelete.status,
      imageAfterDelete: imageAfterDelete && imageAfterDelete.status,
      blobsGone,
      purge: {
        softDeleted: softDeleted.status,
        purged: purged.status,
        removedBlobs: purged.json && purged.json.removedBlobs,
        blobsGone: purgeBlobsGone
      }
    };

    results.checks = {
      exports: formats.every((format) => {
        const row = results.exports[format];
        return row.accountStatus === 200 && row.projectStatus === 200 && row.accountHasOther && !row.projectHasOther;
      }) &&
        results.exports.dtcg.projectFile === "lantu-tokens.dtcg.json" &&
        results.exports.css.projectFile === "lantu-tokens.css" &&
        results.exports.tailwind.projectFile === "tailwind.config.cjs" &&
        results.exports.tailwind4.projectFile === "lantu-theme.css" &&
        results.exports.json.projectFile === "lantu-tokens.json" &&
        tailwind4Content.includes("@theme {") && tailwind4Content.includes("--color-lantu-color-1:") &&
        tailwind4Content.includes("--text-lantu-text-1:") && tailwind4Content.includes("--text-lantu-text-1--line-height:") &&
        downloadToken.status === 200 && String(downloadToken.headers["content-type"] || "").includes("text/css") &&
        downloadToken.text.includes("--color-1:") && !downloadToken.text.toLowerCase().includes("abcdef") &&
        badProjectFormat.status === 400,
      driftClean: formats.every((format) => {
        const row = results.drift[format + "Clean"];
        return row.status === 200 && row.drifted === false && row.summary.added === 0 &&
          row.summary.removed === 0 && row.summary.changed === 0 && row.sameContent === true;
      }),
      driftChanged: formats.every((format) => {
        const row = results.drift[format + "Changed"];
        return row.status === 200 && row.drifted === true && row.hasChanges === true &&
          row.summary.added + row.summary.removed + row.summary.changed >= 1 &&
          row.firstChange && row.firstChange.category && row.firstChange.name && row.newContentDiffers === true;
      }),
      driftErrors: badDriftFormat.status === 400 && emptyDriftContent.status === 400 &&
        badDriftJson.status === 400 && badDriftCss.status === 400 &&
        badDriftJson.json && badDriftJson.json.error && badDriftJson.json.error.code === "bad_content",
      mcp: results.mcp.projectExport && results.mcp.projectExport.status === 200 &&
        results.mcp.projectExport.format === "tailwind4" && results.mcp.projectExport.hasTheme === true &&
        results.mcp.projectExport.hasOther === false &&
        results.mcp.accountExport && results.mcp.accountExport.format === "css" &&
        results.mcp.accountExport.fileName === "lantu-tokens.css" &&
        results.mcp.drift && results.mcp.drift.drifted === true &&
        results.mcp.drift.newFile === "lantu-tokens.dtcg.json" &&
        results.mcp.drift.summary && (results.mcp.drift.summary.added + results.mcp.drift.summary.removed + results.mcp.drift.summary.changed) >= 1,
      aliases: results.aliases.listStatus === 200 && results.aliases.tokens >= 4 &&
        results.aliases.saveStatus === 200 && results.aliases.savedCount === 3 && results.aliases.readonlyDenied === 403 &&
        results.aliases.conflict === 400 && results.aliases.bad === 400 && results.aliases.reserved === 400 &&
        Object.values(results.aliases.exports).every(Boolean) &&
        results.aliases.prefix.status === 200 && results.aliases.prefix.cssColor &&
        results.aliases.prefix.cssRadius && results.aliases.prefix.cssClass && results.aliases.prefix.badStatus === 400 &&
        results.aliases.driftClean.status === 200 && results.aliases.driftClean.drifted === false &&
        results.aliases.prefixDriftClean.status === 200 && results.aliases.prefixDriftClean.drifted === false &&
        results.aliases.jsonDriftClean.status === 200 && results.aliases.jsonDriftClean.drifted === false &&
        results.aliases.tailwind4DriftClean.status === 200 && results.aliases.tailwind4DriftClean.drifted === false &&
        results.aliases.legacy.status === 200 && results.aliases.legacy.type.includes("text/css") && results.aliases.legacy.hasTheme === true &&
        results.aliases.mcp.listStatus === 200 && results.aliases.mcp.count === 3 && results.aliases.mcp.setStatus === 200 &&
        results.aliases.mcp.prefixed.includes("--color-ui-brand-surface:") &&
        results.aliases.mcp.prefixed.includes("--radius-ui-card-lg:") &&
        results.aliases.mcp.prefixed.includes("--text-ui-body:"),
      pageVerification: results.page.verifyStatus === 200 && Boolean(results.page.id) &&
        results.page.ok === true && results.page.createdBy === "设计系统测试" &&
        results.page.commit === "abc1234567890" && results.page.label === "page check" &&
        results.page.history.status === 200 && results.page.history.count === 1 &&
        results.page.detail.status === 200 && results.page.detail.id === results.page.id &&
        results.page.image.status === 200 && results.page.image.png === true &&
        results.page.imageBase64.status === 200 && results.page.imageBase64.prefix === "iVBORw0K" &&
        results.page.deleteDesign === 200 && results.page.afterDelete === 404 &&
        results.page.imageAfterDelete === 404 && results.page.blobsGone === true &&
        results.page.purge.softDeleted === 200 && results.page.purge.purged === 200 &&
        results.page.purge.removedBlobs >= 3 && results.page.purge.blobsGone === true
    };
    results.ok = Object.keys(results.checks).every((key) => results.checks[key]) && savedV1.status === 200 && savedV2.status === 200;
  } catch (error) {
    results.error = String(error && error.stack || error);
    results.ok = false;
  } finally {
    server.kill();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch (error) { /* ignore */ }
  }
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
})();
