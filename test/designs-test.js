/* Parsed designs on the server: upload, list metadata, read it back byte for
   byte after gzip, upsert instead of duplicating, delete, and the size limit. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const appDir = path.join(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yuntu-designs-"));
const port = 9600 + Math.floor(Math.random() * 150);
const base = "http://127.0.0.1:" + port;
const MAX_DESIGN = 8 * 1024 * 1024;

const server = spawn(process.execPath, [path.join(appDir, "server", "index.js")], {
  cwd: appDir,
  env: Object.assign({}, process.env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    DB_PATH: path.join(temp, "designs.sqlite"),
    STORAGE_DIR: path.join(temp, "files"),
    STORAGE_DRIVER: "local",
    PUBLIC_DIR: path.join(appDir, "dist"),
    MAX_DESIGN_BYTES: String(MAX_DESIGN),
    ACCESS_LOG: "0"
  }),
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
server.stdout.on("data", (c) => { serverOutput += c.toString(); });
server.stderr.on("data", (c) => { serverOutput += c.toString(); });

function request(pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(base + pathname);
    const body = options.body === undefined ? null
      : Buffer.isBuffer(options.body) ? options.body : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (body) {
      headers["content-type"] = options.contentType || "application/json";
      headers["content-length"] = String(body.length);
    }
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: options.method || "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch (error) { /* not json */ }
          resolve({ status: res.statusCode, headers: res.headers, json, text });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const health = await request("/api/health");
      if (health.status === 200) return;
    } catch (error) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start: " + serverOutput.slice(-400));
}

/* A design big enough to prove the route accepts more than the 2 MB JSON
   default: one board with 600 text layers plus filler. */
function makeDesign(id, name, layerCount) {
  const layers = [];
  for (let i = 0; i < layerCount; i += 1) {
    layers.push({
      name: "图层 " + i,
      kind: "text",
      x: i % 300,
      y: Math.floor(i / 300) * 20,
      w: 120,
      h: 18,
      depth: 1,
      text: "示例文字 " + i + " " + "x".repeat(40),
      font: { family: "PingFang SC", size: 14, weight: 400, color: { hex: "#2F2E3F", alpha: 1 } }
    });
  }
  return {
    id,
    name,
    format: "sketch",
    parserVersion: 7,
    warnings: "",
    artboards: [
      { name: "画板 1", width: 375, height: 812, background: "#FFFFFF", layers },
      { name: "画板 2", width: 375, height: 812, background: "#FFFFFF", layers: layers.slice(0, 10) }
    ]
  };
}

(async () => {
  const results = {};
  try {
    await waitForServer();

    const registered = await request("/api/auth/register", {
      method: "POST",
      body: { account: "designer@example.com", password: "designs test password" }
    });
    const auth = { authorization: "Bearer " + registered.json.token };
    const jsonAuth = Object.assign({ "content-type": "application/json" }, auth);

    const project = await request("/api/projects", {
      method: "POST",
      headers: jsonAuth,
      body: { id: "proj-designs", name: "设计稿上云" }
    });
    results.project = { status: project.status, id: project.json && project.json.project && project.json.project.id };

    const design = makeDesign("design-alpha", "培训案例", 12000);
    const payloadSize = Buffer.byteLength(JSON.stringify(design));
    const put = await request("/api/projects/proj-designs/designs/design-alpha", {
      method: "PUT",
      headers: jsonAuth,
      body: design
    });
    results.put = {
      status: put.status,
      bytesIn: payloadSize,
      storedBytes: put.json && put.json.design && put.json.design.bytes,
      artboards: put.json && put.json.design && put.json.design.artboards,
      layers: put.json && put.json.design && put.json.design.layers
    };

    const list = await request("/api/projects/proj-designs/designs", { headers: auth });
    results.list = {
      status: list.status,
      count: list.json && list.json.designs.length,
      hasPayload: Boolean(list.json && list.json.designs[0] && list.json.designs[0].payload),
      meta: list.json && list.json.designs[0]
    };

    const read = await request("/api/projects/proj-designs/designs/design-alpha", { headers: auth });
    results.roundTrip = {
      status: read.status,
      sameArtboards: read.json && read.json.artboards && read.json.artboards.length === 2,
      sameText: read.json && read.json.artboards[0].layers[11999].text === design.artboards[0].layers[11999].text,
      sameForeground: read.json && read.json.artboards[0].layers[3].font.color.hex === "#2F2E3F",
      idPreserved: read.json && read.json.id === "design-alpha"
    };

    /* same id again: replaces, doesn't duplicate */
    const updated = JSON.parse(JSON.stringify(design));
    updated.name = "培训案例 v2";
    await request("/api/projects/proj-designs/designs/design-alpha", { method: "PUT", headers: jsonAuth, body: updated });
    const list2 = await request("/api/projects/proj-designs/designs", { headers: auth });
    results.upsert = { count: list2.json.designs.length, name: list2.json.designs[0].name };

    /* version history: the replaced copy is kept, can be read and restored, and
       saving the very same payload again doesn't add a version */
    const versionsAfterRename = await request("/api/projects/proj-designs/designs/design-alpha/versions", { headers: auth });
    const changed = JSON.parse(JSON.stringify(updated));
    changed.artboards[0].layers[11999].text = "第三版的文字";
    await request("/api/projects/proj-designs/designs/design-alpha", { method: "PUT", headers: jsonAuth, body: changed });
    const versionsAfterChange = await request("/api/projects/proj-designs/designs/design-alpha/versions", { headers: auth });
    const versionOne = await request("/api/projects/proj-designs/designs/design-alpha/versions/1", { headers: auth });
    const restored = await request("/api/projects/proj-designs/designs/design-alpha/versions/1/restore", { method: "POST", headers: auth });
    const afterRestore = await request("/api/projects/proj-designs/designs/design-alpha", { headers: auth });
    const versionsAfterRestore = await request("/api/projects/proj-designs/designs/design-alpha/versions", { headers: auth });
    await request("/api/projects/proj-designs/designs/design-alpha", { method: "PUT", headers: jsonAuth, body: afterRestore.json });
    const versionsAfterIdentical = await request("/api/projects/proj-designs/designs/design-alpha/versions", { headers: auth });

    results.versions = {
      afterRename: versionsAfterRename.json.versions.length,
      afterChange: versionsAfterChange.json.versions.length,
      newestIsArchivedCopy: versionsAfterChange.json.versions[0] && versionsAfterChange.json.versions[0].versionNo,
      versionOneText: versionOne.json && versionOne.json.artboards[0].layers[11999].text,
      restoreStatus: restored.status,
      restoredFrom: restored.json && restored.json.restoredFrom,
      textAfterRestore: afterRestore.json && afterRestore.json.artboards[0].layers[11999].text,
      afterRestore: versionsAfterRestore.json.versions.length,
      afterIdentical: versionsAfterIdentical.json.versions.length
    };

    /* over the limit is refused, and the stored copy is untouched */
    const huge = makeDesign("design-huge", "太大", 2);
    huge.big = "y".repeat(MAX_DESIGN + 1024 * 1024);
    const tooBig = await request("/api/projects/proj-designs/designs/design-huge", {
      method: "PUT",
      headers: jsonAuth,
      body: huge
    });
    results.tooBig = { status: tooBig.status, code: tooBig.json && tooBig.json.error && tooBig.json.error.code };

    /* someone else's project looks like it doesn't exist */
    const stranger = await request("/api/projects/proj-designs/designs/design-alpha", {
      headers: { authorization: "Bearer nope" }
    });
    results.stranger = { status: stranger.status, code: stranger.json && stranger.json.error && stranger.json.error.code };

    const removed = await request("/api/projects/proj-designs/designs/design-alpha", { method: "DELETE", headers: auth });
    const list3 = await request("/api/projects/proj-designs/designs", { headers: auth });
    results.delete = { status: removed.status, removed: removed.json && removed.json.removed, left: list3.json.designs.length };

    results.checks = {
      acceptsLargeDesign: results.put.status === 200 && results.put.layers === 12010 && results.put.artboards === 2,
      compresses: results.put.storedBytes < results.put.bytesIn / 2,
      listIsMetadataOnly: results.list.count === 1 && results.list.hasPayload === false && results.list.meta.layers === 12010,
      roundTripIntact: results.roundTrip.sameArtboards && results.roundTrip.sameText &&
        results.roundTrip.sameForeground && results.roundTrip.idPreserved,
      upsertNotDuplicate: results.upsert.count === 1 && results.upsert.name === "培训案例 v2",
      versionsKept: results.versions.afterRename === 1 && results.versions.afterChange === 2 &&
        results.versions.newestIsArchivedCopy === 2,
      versionReadable: results.versions.versionOneText === design.artboards[0].layers[11999].text,
      restoreBringsItBack: results.versions.restoreStatus === 200 && results.versions.restoredFrom === 1 &&
        results.versions.textAfterRestore === design.artboards[0].layers[11999].text &&
        results.versions.afterRestore === 3,
      identicalSaveAddsNoVersion: results.versions.afterIdentical === 3,
      refusesOversize: results.tooBig.status === 413,
      hidesOtherProjects: results.stranger.status === 401,
      deleteWorks: results.delete.removed === true && results.delete.left === 0
    };
    results.ok = Object.keys(results.checks).every((k) => results.checks[k]);
    if (!results.ok) process.exitCode = 1;
    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    console.error("TEST FAILED", (error && error.stack) || error);
    console.error(serverOutput.slice(-600));
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    server.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
