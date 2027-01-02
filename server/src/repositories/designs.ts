import { promisify } from "node:util";
import zlib from "node:zlib";
import { sql } from "kysely";
import { dbDialect, type Db } from "../db";
import type { DesignRow } from "../types";
import { sanitizeDesignVectors } from "../services/svg-sanitize";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export interface DesignInput {
  id: string;
  name: string;
  format: string;
  parserVersion: number;
  artboards: number;
  layers: number;
  body: unknown;
}

export interface DesignMeta {
  id: string;
  name: string;
  format: string;
  parserVersion: number;
  artboards: number;
  layers: number;
  bytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface VersionMeta {
  versionNo: number;
  name: string;
  format: string;
  parserVersion: number;
  artboards: number;
  layers: number;
  bytes: number;
  createdAt: string;
  archivedAt: string;
}

const SEARCH_TEXT_LIMIT = 24000;

/* The search index deliberately includes only human-facing strings: design,
   file and board names, layer names, text, and colour hex values. It never
   includes previewSrc/base64, ids or layout numbers. */
function designSearchText(body: unknown, name: string): { text: string; display: string } {
  const values = new Set<string>();
  const lines = new Set<string>();
  const add = (label: string, value: unknown, max = 240) => {
    if (value === null || value === undefined) return;
    const text = String(value).replace(/\s+/g, " ").trim();
    if (!text) return;
    const clipped = text.slice(0, max);
    values.add(clipped);
    lines.add(label + " " + clipped);
  };
  const addColor = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const hex = (value as Record<string, unknown>).hex;
    if (typeof hex === "string") {
      add("颜色", hex, 32);
      if (hex.charAt(0) === "#") add("颜色", hex.slice(1), 32);
    }
  };
  const walkLayers = (layers: unknown) => {
    if (!Array.isArray(layers)) return;
    for (const entry of layers) {
      if (!entry || typeof entry !== "object") continue;
      const layer = entry as Record<string, unknown>;
      add("图层", layer.name);
      const text = layer.text && typeof layer.text === "object" ? layer.text as Record<string, unknown> : null;
      if (text) {
        add("文字", text.content, 400);
        if (Array.isArray(text.runs)) {
          for (const run of text.runs) {
            if (!run || typeof run !== "object") continue;
            const runText = run as Record<string, unknown>;
            add("文字", runText.t, 240);
            addColor(runText.color);
          }
        }
        addColor(text.color);
      }
      addColor(layer.fill);
      addColor(layer.stroke);
      if (layer.border && typeof layer.border === "object") addColor((layer.border as Record<string, unknown>).color);
      if (layer.shadow && typeof layer.shadow === "object") addColor((layer.shadow as Record<string, unknown>).color);
      if (typeof layer.gradient === "string") add("渐变", layer.gradient, 160);
      walkLayers(layer.layers);
    }
  };

  add("设计稿", name, 200);
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  add("文件", record.fileName, 200);
  const artboards = Array.isArray(record.artboards) ? record.artboards : [];
  for (const entry of artboards) {
    if (!entry || typeof entry !== "object") continue;
    const board = entry as Record<string, unknown>;
    add("画板", board.name, 200);
    walkLayers(board.layers);
  }
  return {
    text: Array.from(values).join("\n").slice(0, SEARCH_TEXT_LIMIT),
    display: Array.from(lines).join("\n").slice(0, SEARCH_TEXT_LIMIT)
  };
}

export function designsRepo(db: Db) {
  function toMeta(row: Omit<DesignRow, "payload" | "project_id" | "file_id">): DesignMeta {
    return {
      id: row.id,
      name: row.name,
      format: row.format,
      parserVersion: row.parser_version,
      artboards: row.artboards,
      layers: row.layers,
      bytes: row.bytes,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  async function indexDesign(designId: string, projectId: string, content: { text: string; display: string }, at: string, runner: Db = db) {
    await runner
      .insertInto("design_search")
      .values({ design_id: designId, project_id: projectId, text: content.text, display: content.display, updated_at: at })
      .onConflict((oc) => oc.columns(["project_id", "design_id"]).doUpdateSet({
        text: content.text,
        display: content.display,
        updated_at: at
      }))
      .execute();
  }

  let searchReady: Promise<void> | null = null;

  async function ensureSearchIndex() {
    if (!searchReady) {
      searchReady = (async () => {
        const missing = await db
          .selectFrom("designs")
          .leftJoin("design_search", (join) =>
            join
              .onRef("design_search.design_id", "=", "designs.id")
              .onRef("design_search.project_id", "=", "designs.project_id")
          )
          .where("design_search.design_id", "is", null)
          .select(["designs.id", "designs.project_id", "designs.name", "designs.payload", "designs.updated_at"])
          .execute();
        for (const row of missing) {
          let body: unknown = {};
          try {
            const raw = await gunzip(row.payload as Buffer);
            body = JSON.parse(raw.toString("utf8"));
          } catch (error) {
            /* A broken payload still contributes its design name. */
          }
          try {
            await indexDesign(row.id, row.project_id, designSearchText(body, row.name), row.updated_at);
          } catch (error) {
            /* A design deleted while backfilling must not stop the rest. */
          }
        }
      })().catch((error) => {
        searchReady = null;
        throw error;
      });
    }
    return searchReady;
  }

  /* Keeps the copy that is about to be replaced: version numbers only go up. */
  async function archive(projectId: string, existing: DesignRow, at: string, runner: Db = db) {
    const highest = await runner
      .selectFrom("design_versions")
      .where("project_id", "=", projectId)
      .where("design_id", "=", existing.id)
      .select((eb) => eb.fn.max("version_no").as("n"))
      .executeTakeFirst();
    const versionNo = Number(highest?.n || 0) + 1;
    await runner
      .insertInto("design_versions")
      .values({
        project_id: projectId,
        design_id: existing.id,
        version_no: versionNo,
        name: existing.name,
        format: existing.format,
        parser_version: existing.parser_version,
        artboards: existing.artboards,
        layers: existing.layers,
        bytes: existing.bytes,
        payload: existing.payload,
        created_at: existing.updated_at,
        archived_at: at
      })
      .execute();
  }

  return {
    async listMeta(projectId: string): Promise<DesignMeta[]> {
      const rows = await db
        .selectFrom("designs")
        .where("project_id", "=", projectId)
        .orderBy("created_at", "asc")
        .select([
          "id",
          "name",
          "format",
          "parser_version",
          "artboards",
          "layers",
          "bytes",
          "revision",
          "created_at",
          "updated_at"
        ])
        .execute();
      return rows.map((row) =>
        toMeta({
          id: row.id,
          name: row.name,
          format: row.format,
          parser_version: row.parser_version,
          artboards: row.artboards,
          layers: row.layers,
          bytes: row.bytes,
          revision: row.revision,
          created_at: row.created_at,
          updated_at: row.updated_at
        })
      );
    },

    ensureSearchIndex,

    /* Cross-project file search over the pre-built line bundle: design name,
       board/layer names, text and colours. Payloads are never unzipped here.
       `instr` keeps the query literal, so % and _ are not SQL wildcards. */
    async search(projectIds: string[], query: string, limit = 20, offset = 0) {
      const q = query.trim();
      if (!projectIds.length || !q) return [];
      try {
        await ensureSearchIndex();
      } catch (error) {
        /* Search whatever is already indexed instead of failing the request. */
      }
      const match = dbDialect(db) === "postgres"
        ? sql<boolean>`strpos(lower(design_search.text), lower(${q})) > 0`
        : sql<boolean>`instr(lower(design_search.text), lower(${q})) > 0`;
      return db
        .selectFrom("design_search")
        .innerJoin("designs", (join) =>
          join
            .onRef("designs.id", "=", "design_search.design_id")
            .onRef("designs.project_id", "=", "design_search.project_id")
        )
        .innerJoin("projects", "projects.id", "design_search.project_id")
        .where("design_search.project_id", "in", projectIds)
        .where("projects.deleted_at", "is", null)
        .where(match)
        .orderBy("designs.updated_at", "desc")
        .orderBy("designs.id", "desc")
        .limit(Math.max(1, Number(limit) || 20))
        .offset(Math.max(0, Number(offset) || 0))
        .select([
          "designs.id as designId",
          "designs.name as name",
          "designs.artboards as artboards",
          "designs.layers as layers",
          "designs.updated_at as updatedAt",
          "design_search.display as searchDisplay",
          "projects.id as projectId",
          "projects.name as projectName",
          "projects.team_id as teamId"
        ])
        .execute();
    },

    /* Compact revision fingerprint for the resources cache: design count,
       latest update and total compressed bytes per project. */
    revisionsForProjects(projectIds: string[]) {
      if (!projectIds.length) return Promise.resolve([] as Array<{ project_id: string; n: number; updated: string | null; bytes: number; revision: number }>);
      return db
        .selectFrom("designs")
        .where("project_id", "in", projectIds)
        .groupBy("project_id")
        .select((eb) => [
          "project_id",
          eb.fn.countAll<string>().as("n"),
          eb.fn.max("updated_at").as("updated"),
          eb.fn.coalesce(eb.fn.sum<string>("bytes"), eb.val("0")).as("bytes"),
          eb.fn.coalesce(eb.fn.sum<string>("revision"), eb.val("0")).as("revision")
        ])
        .execute()
        .then((rows) => rows.map((row) => ({
          project_id: row.project_id,
          n: Number(row.n || 0),
          updated: row.updated || null,
          bytes: Number(row.bytes || 0),
          revision: Number(row.revision || 0)
        })));
    },

    /* Team resources: read every design body for the accessible projects.
       Used by the explicit resources page, not by hot paths. */
    async loadForProjects(projectIds: string[]): Promise<Array<{ projectId: string; id: string; name: string; body: unknown }>> {
      if (!projectIds.length) return [];
      const rows = await db
        .selectFrom("designs")
        .where("project_id", "in", projectIds)
        .select(["project_id", "id", "name", "payload"])
        .execute();
      const out: Array<{ projectId: string; id: string; name: string; body: unknown }> = [];
      for (const row of rows) {
        try {
          const raw = await gunzip(row.payload as Buffer);
          out.push({ projectId: row.project_id, id: row.id, name: row.name, body: JSON.parse(raw.toString("utf8")) });
        } catch (error) {
          /* Skip a corrupt payload instead of failing the whole library. */
        }
      }
      return out;
    },

    async meta(projectId: string, designId: string): Promise<DesignMeta | null> {
      const row = await db
        .selectFrom("designs")
        .where("project_id", "=", projectId)
        .where("id", "=", designId)
        .select([
          "id",
          "name",
          "format",
          "parser_version",
          "artboards",
          "layers",
          "bytes",
          "revision",
          "created_at",
          "updated_at"
        ])
        .executeTakeFirst();
      if (!row) return null;
      return toMeta(row);
    },

    async load(projectId: string, designId: string): Promise<unknown | null> {
      const row = await db
        .selectFrom("designs")
        .where("project_id", "=", projectId)
        .where("id", "=", designId)
        .select(["payload"])
        .executeTakeFirst();
      if (!row) return null;
      const raw = await gunzip(row.payload as Buffer);
      return JSON.parse(raw.toString("utf8"));
    },

    /* Upserts by (project, design id): re-importing the same file replaces the
       earlier copy instead of stacking a second one. The copy it replaces is
       kept in design_versions, so nothing is lost. */
    async save(projectId: string, fileId: string | null, input: DesignInput, at: string): Promise<DesignMeta> {
      /* The vectors are rebuilt from an allow-list here, so what is stored can
         be drawn, exported and turned into code without another look. */
      const body = sanitizeDesignVectors(input.body);
      const json = JSON.stringify(body);
      const packed = await gzip(Buffer.from(json, "utf8"));
      const search = designSearchText(body, input.name);
      /* The read of the previous payload, its archive, the update/insert and the
         search index write must be one unit. Across replicas, a PostgreSQL
         transaction-scoped advisory lock keyed by project/design serialises the
         same design so two saves never claim one version number or lose one. */
      return db.transaction().execute(async (trx) => {
        const runner = trx as unknown as Db;
        if (dbDialect(db) === "postgres") {
          await sql`select pg_advisory_xact_lock(hashtext(${projectId + "/" + input.id})::bigint)`.execute(trx);
        }
        const existing = await runner
          .selectFrom("designs")
          .where("project_id", "=", projectId)
          .where("id", "=", input.id)
          .selectAll()
          .executeTakeFirst();

        if (existing) {
          const unchanged = Buffer.isBuffer(existing.payload) && existing.payload.equals(packed);
          if (!unchanged) await archive(projectId, existing, at, runner);
          await runner
            .updateTable("designs")
            .set({
              name: input.name,
              format: input.format,
              parser_version: input.parserVersion,
              artboards: input.artboards,
              layers: input.layers,
              bytes: packed.length,
              payload: packed,
              file_id: fileId,
              revision: unchanged ? existing.revision : sql<number>`revision + 1`,
              updated_at: unchanged ? existing.updated_at : at
            })
            .where("project_id", "=", projectId)
            .where("id", "=", input.id)
            .execute();
          await indexDesign(input.id, projectId, search, unchanged ? existing.updated_at : at, runner);
          return {
            id: input.id,
            name: input.name,
            format: input.format,
            parserVersion: input.parserVersion,
            artboards: input.artboards,
            layers: input.layers,
            bytes: packed.length,
            createdAt: existing.created_at,
            updatedAt: unchanged ? existing.updated_at : at
          };
        }

        await runner
          .insertInto("designs")
          .values({
            id: input.id,
            project_id: projectId,
            file_id: fileId,
            name: input.name,
            format: input.format,
            parser_version: input.parserVersion,
            artboards: input.artboards,
            layers: input.layers,
            bytes: packed.length,
            payload: packed,
            revision: 1,
            created_at: at,
            updated_at: at
          })
          .execute();
        await indexDesign(input.id, projectId, search, at, runner);
        return {
          id: input.id,
          name: input.name,
          format: input.format,
          parserVersion: input.parserVersion,
          artboards: input.artboards,
          layers: input.layers,
          bytes: packed.length,
          createdAt: at,
          updatedAt: at
        };
      });
    },

    listVersions(projectId: string, designId: string): Promise<VersionMeta[]> {
      return db
        .selectFrom("design_versions")
        .where("project_id", "=", projectId)
        .where("design_id", "=", designId)
        .orderBy("version_no", "desc")
        .select(["version_no", "name", "format", "parser_version", "artboards", "layers", "bytes", "created_at", "archived_at"])
        .execute()
        .then((rows) =>
          rows.map((row) => ({
            versionNo: row.version_no,
            name: row.name,
            format: row.format,
            parserVersion: row.parser_version,
            artboards: row.artboards,
            layers: row.layers,
            bytes: row.bytes,
            createdAt: row.created_at,
            archivedAt: row.archived_at
          }))
        );
    },

    /* One archived copy, metadata and payload. */
    async loadVersion(projectId: string, designId: string, versionNo: number): Promise<{ payload: unknown; meta: VersionMeta } | null> {
      const row = await db
        .selectFrom("design_versions")
        .where("project_id", "=", projectId)
        .where("design_id", "=", designId)
        .where("version_no", "=", versionNo)
        .selectAll()
        .executeTakeFirst();
      if (!row) return null;
      const raw = await gunzip(row.payload as Buffer);
      return {
        payload: JSON.parse(raw.toString("utf8")),
        meta: {
          versionNo: row.version_no,
          name: row.name,
          format: row.format,
          parserVersion: row.parser_version,
          artboards: row.artboards,
          layers: row.layers,
          bytes: row.bytes,
          createdAt: row.created_at,
          archivedAt: row.archived_at
        }
      };
    },

    async remove(projectId: string, designId: string): Promise<{ removed: boolean; verificationKeys: string[] }> {
      /* Comments, archived copies and verification records are keyed by design id but have no FK.
         Removing a design must not leave orphaned threads or verification images behind. */
      return db.transaction().execute(async (trx) => {
        const verificationRows = await trx
          .selectFrom("verifications")
          .where("project_id", "=", projectId)
          .where("design_id", "=", designId)
          .select(["baseline_key", "screenshot_key", "diff_key"])
          .execute();
        const verificationKeys = verificationRows.flatMap((row) => [row.baseline_key, row.screenshot_key, row.diff_key]).filter(Boolean);
        await trx
          .deleteFrom("verifications")
          .where("project_id", "=", projectId)
          .where("design_id", "=", designId)
          .execute();
        await trx
          .deleteFrom("comments")
          .where("project_id", "=", projectId)
          .where("design_id", "=", designId)
          .execute();
        await trx
          .deleteFrom("design_versions")
          .where("project_id", "=", projectId)
          .where("design_id", "=", designId)
          .execute();
        const result = await trx
          .deleteFrom("designs")
          .where("project_id", "=", projectId)
          .where("id", "=", designId)
          .executeTakeFirst();
        return { removed: Number(result?.numDeletedRows || 0) > 0, verificationKeys };
      });
    }
  };
}
