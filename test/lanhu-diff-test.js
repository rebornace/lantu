/* Pure Lanhu diff logic: new / changed by size / changed by updatedAt / same /
   missing. The browser UI uses the same function. */
const lanhu = require("../src/lanhu-url.js");

const project = { id: "p1", name: "P" };
const existing = [
  { designId: "d1", designName: "D", board: { lanhuId: "a", lanhuUpdatedAt: "2026-01-01", name: "A", width: 375, height: 812 } },
  { designId: "d1", designName: "D", board: { lanhuId: "b", lanhuUpdatedAt: "2026-01-02", name: "B", width: 375, height: 667 } },
  { designId: "d1", designName: "D", board: { lanhuId: "c", lanhuUpdatedAt: "", name: "C", width: 100, height: 100 } }
];
const designs = [
  { id: "a", name: "A", width: 375, height: 812, updatedAt: "2026-01-01" },
  { id: "b", name: "B", width: 375, height: 700, updatedAt: "2026-01-03" },
  { id: "d", name: "D", width: 200, height: 200, updatedAt: "" }
];

const diff = lanhu.diffProject(project, designs, existing);
const byId = {};
diff.items.forEach((item) => { byId[item.id] = item; });

const byName = lanhu.diffProject(project, [{ id: "other", name: "C", width: 100, height: 100 }], existing);

const checks = [
  [diff.counts.new === 1 && diff.counts.changed === 1 && diff.counts.same === 1 && diff.counts.missing === 1, "counts"],
  [byId.a && byId.a.status === "same", "same by id"],
  [byId.b && byId.b.status === "changed" && byId.b.existing.width === 375, "changed by size"],
  [byId.d && byId.d.status === "new", "new board"],
  [diff.missing.length === 1 && diff.missing[0].name === "C", "missing board"],
  [byName.items[0].status === "same" && byName.counts.missing === 2, "name fallback keeps missing"]
];

console.log(JSON.stringify({
  counts: diff.counts,
  items: diff.items.map((item) => ({ id: item.id, status: item.status })),
  missing: diff.missing.map((item) => item.name),
  checks: checks.map((item) => (item[0] ? "ok   - " : "FAIL - ") + item[1])
}, null, 2));
process.exitCode = checks.every((item) => item[0]) ? 0 : 1;
