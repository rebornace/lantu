/* Scan already-saved parsed designs for component candidates.
   This is a one-off report runner, not a server endpoint and not a raw-file
   scanner. It reads designs.payload exactly like the viewer does. */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Database = require("better-sqlite3");
const { ensureBuild } = require("../server/launch");
ensureBuild();
const { mineComponentCandidates } = require("../server/build/services/component-miner");

const args = process.argv.slice(2);
function argValue(name) {
  const index = args.indexOf(name);
  return index > -1 ? args[index + 1] : "";
}
const appDir = path.join(__dirname, "..");
const dbPath = argValue("--db") || process.env.DB_PATH || path.join(appDir, "server", "data", "yuntu.sqlite");
const outPath = argValue("--out") || path.join(__dirname, "out", "component-candidates.json");
const projectId = argValue("--project");
const limit = Math.max(1, Math.min(2000, Number(argValue("--limit") || 200)));

if (!fs.existsSync(dbPath)) {
  console.error("database not found: " + dbPath);
  process.exit(2);
}

const db = new Database(dbPath, { readonly: true });
let rows;
try {
  const sql = `
    SELECT d.project_id, d.id AS design_id, d.name AS design_name, d.payload,
           p.name AS project_name
    FROM designs d
    JOIN projects p ON p.id = d.project_id
    WHERE p.deleted_at IS NULL
      ${projectId ? "AND d.project_id = ?" : ""}
    ORDER BY p.updated_at DESC, d.updated_at DESC
  `;
  rows = projectId ? db.prepare(sql).all(projectId) : db.prepare(sql).all();
} finally {
  db.close();
}

const designs = [];
let skipped = 0;
for (const row of rows) {
  try {
    const body = JSON.parse(zlib.gunzipSync(row.payload).toString("utf8"));
    designs.push({
      projectId: row.project_id,
      projectName: row.project_name || "项目",
      designId: row.design_id,
      designName: row.design_name || "",
      body
    });
  } catch (error) {
    skipped += 1;
  }
}

const started = Date.now();
const result = mineComponentCandidates(designs);
const durationMs = Date.now() - started;
const output = {
  generatedAt: new Date().toISOString(),
  database: dbPath,
  durationMs,
  designs: designs.length,
  skippedPayloads: skipped,
  stats: result.stats,
  warnings: result.warnings,
  candidates: result.candidates.slice(0, limit)
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output, null, 2));

console.log(JSON.stringify({
  output: outPath,
  durationMs,
  designs: designs.length,
  boards: result.stats.boards,
  groups: result.stats.groups,
  candidates: result.stats.candidates,
  high: result.stats.high,
  medium: result.stats.medium,
  low: result.stats.low,
  skippedBackground: result.stats.skippedBackground,
  skippedUnnamedSingle: result.stats.skippedUnnamedSingle,
  warnings: result.warnings,
  top: result.candidates.slice(0, Math.min(12, limit)).map((candidate) => ({
    key: candidate.key,
    name: candidate.name,
    confidence: candidate.confidence,
    occurrences: candidate.occurrences,
    uniqueDesigns: candidate.uniqueDesigns,
    uniqueProjects: candidate.uniqueProjects,
    variants: candidate.variantCount,
    size: candidate.size
  }))
}, null, 2));
