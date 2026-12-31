import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import Database from "better-sqlite3";
import { Kysely, sql, SqliteDialect } from "kysely";
import type { Database as Schema } from "./types";
import { decodeEntities, hasEntities } from "./html-entities";

const pack = promisify(gzip);
const unpack = promisify(gunzip);

export type Db = Kysely<Schema>;

export function now(): string {
  return new Date().toISOString();
}

export function uid(prefix = "id"): string {
  return prefix + "_" + crypto.randomBytes(9).toString("base64url");
}

async function tableExists(db: Db, name: string): Promise<boolean> {
  const tables = await db.introspection.getTables();
  return tables.some((table) => table.name === name);
}

async function columnExists(db: Db, table: string, column: string): Promise<boolean> {
  const tables = await db.introspection.getTables();
  const found = tables.find((entry) => entry.name === table);
  return Boolean(found && found.columns.some((c) => c.name === column));
}

interface Migration {
  id: string;
  up: (db: Db) => Promise<void>;
}

/* Written with the schema builder rather than raw DDL so the same files can run
   on Postgres later. Every step is guarded, so applying them to a database made
   by the old DDL bundle is a no-op. */
const migrations: Migration[] = [
  {
    id: "001_init",
    async up(db) {
      if (!(await tableExists(db, "users"))) {
        await db.schema
          .createTable("users")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("account", "text", (c) => c.notNull().unique())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("last_seen_at", "text")
          .execute();
      }
      if (!(await tableExists(db, "sessions"))) {
        await db.schema
          .createTable("sessions")
          .addColumn("token", "text", (c) => c.primaryKey())
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("expires_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_sessions_user").on("sessions").columns(["user_id"]).execute();
      }
      if (!(await tableExists(db, "teams"))) {
        await db.schema
          .createTable("teams")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("owner_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
      }
      if (!(await tableExists(db, "team_members"))) {
        await db.schema
          .createTable("team_members")
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("role", "text", (c) => c.notNull().defaultTo("owner"))
          .addPrimaryKeyConstraint("pk_team_members", ["team_id", "user_id"])
          .execute();
      }
      if (!(await tableExists(db, "projects"))) {
        await db.schema
          .createTable("projects")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("type", "text", (c) => c.notNull().defaultTo("project"))
          .addColumn("folder", "text", (c) => c.notNull().defaultTo("all"))
          .addColumn("cover", "text", (c) => c.notNull().defaultTo("phone"))
          .addColumn("creator", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addColumn("deleted_at", "text")
          .execute();
        await db.schema.createIndex("idx_projects_team").on("projects").columns(["team_id", "updated_at"]).execute();
      }
      if (!(await tableExists(db, "files"))) {
        await db.schema
          .createTable("files")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("ext", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("kind", "text", (c) => c.notNull().defaultTo("unknown"))
          .addColumn("size", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("sha256", "text", (c) => c.notNull())
          .addColumn("storage_key", "text", (c) => c.notNull())
          .addColumn("boards", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("meta", "text", (c) => c.notNull().defaultTo("{}"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_files_project").on("files").columns(["project_id", "created_at"]).execute();
      }
      if (!(await tableExists(db, "comments"))) {
        await db.schema
          .createTable("comments")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("file_id", "text")
          .addColumn("design_id", "text")
          .addColumn("board_index", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("x", "real", (c) => c.notNull().defaultTo(0))
          .addColumn("y", "real", (c) => c.notNull().defaultTo(0))
          .addColumn("body", "text", (c) => c.notNull())
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_comments_project").on("comments").columns(["project_id", "created_at"]).execute();
      }
      if (!(await tableExists(db, "shares"))) {
        await db.schema
          .createTable("shares")
          .addColumn("token", "text", (c) => c.primaryKey())
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("expires_at", "text")
          .execute();
      }
      if (!(await tableExists(db, "events"))) {
        await db.schema
          .createTable("events")
          .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
          .addColumn("user_id", "text")
          .addColumn("kind", "text", (c) => c.notNull())
          .addColumn("payload", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
      }
    }
  },
  {
    id: "002_password_columns",
    async up(db) {
      for (const name of ["password_hash", "password_salt", "password_at"]) {
        if (!(await columnExists(db, "users", name))) {
          await db.schema.alterTable("users").addColumn(name, "text").execute();
        }
      }
    }
  },
  {
    id: "003_designs",
    async up(db) {
      if (!(await tableExists(db, "designs"))) {
        await db.schema
          .createTable("designs")
          .addColumn("id", "text", (c) => c.notNull())
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("file_id", "text")
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("format", "text", (c) => c.notNull())
          .addColumn("parser_version", "integer", (c) => c.notNull().defaultTo(1))
          .addColumn("artboards", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("layers", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("bytes", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("payload", "blob", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_designs", ["project_id", "id"])
          .execute();
        await db.schema.createIndex("idx_designs_project").on("designs").columns(["project_id", "updated_at"]).execute();
      }
    }
  },
  {
    id: "004_design_versions",
    async up(db) {
      if (!(await tableExists(db, "design_versions"))) {
        await db.schema
          .createTable("design_versions")
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("design_id", "text", (c) => c.notNull())
          .addColumn("version_no", "integer", (c) => c.notNull())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("format", "text", (c) => c.notNull())
          .addColumn("parser_version", "integer", (c) => c.notNull().defaultTo(1))
          .addColumn("artboards", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("layers", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("bytes", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("payload", "blob", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("archived_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_design_versions", ["project_id", "design_id", "version_no"])
          .execute();
        await db.schema
          .createIndex("idx_design_versions")
          .on("design_versions")
          .columns(["project_id", "design_id", "version_no"])
          .execute();
      }
    }
  },
  {
    id: "005_project_deleted_by",
    async up(db) {
      if (!(await columnExists(db, "projects", "deleted_by"))) {
        await db.schema.alterTable("projects").addColumn("deleted_by", "text").execute();
      }
    }
  },
  {
    id: "006_teams_members",
    async up(db) {
      if (!(await columnExists(db, "teams", "join_approval"))) {
        await db.schema.alterTable("teams").addColumn("join_approval", "integer", (c) => c.notNull().defaultTo(0)).execute();
      }
      if (!(await tableExists(db, "team_invites"))) {
        await db.schema
          .createTable("team_invites")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("account", "text", (c) => c.notNull())
          .addColumn("role", "text", (c) => c.notNull().defaultTo("member"))
          .addColumn("invited_by", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("accepted_at", "text")
          .execute();
        await db.schema.createIndex("idx_team_invites").on("team_invites").columns(["team_id", "account"]).execute();
      }
    }
  },
  {
    id: "007_notifications",
    async up(db) {
      if (!(await tableExists(db, "notifications"))) {
        await db.schema
          .createTable("notifications")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("kind", "text", (c) => c.notNull())
          .addColumn("project_id", "text")
          .addColumn("design_id", "text")
          .addColumn("payload", "text", (c) => c.notNull().defaultTo("{}"))
          .addColumn("read_at", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_notifications_user").on("notifications").columns(["user_id", "created_at"]).execute();
      }
    }
  },
  {
    id: "008_share_options",
    async up(db) {
      for (const name of ["password_hash", "password_salt", "last_visit_at"]) {
        if (!(await columnExists(db, "shares", name))) {
          await db.schema.alterTable("shares").addColumn(name, "text").execute();
        }
      }
      if (!(await columnExists(db, "shares", "allow_download"))) {
        await db.schema.alterTable("shares").addColumn("allow_download", "integer", (c) => c.notNull().defaultTo(1)).execute();
      }
      if (!(await columnExists(db, "shares", "visits"))) {
        await db.schema.alterTable("shares").addColumn("visits", "integer", (c) => c.notNull().defaultTo(0)).execute();
      }
    }
  },
  {
    id: "009_team_groups_requests",
    async up(db) {
      if (!(await columnExists(db, "teams", "seat_limit"))) {
        await db.schema.alterTable("teams").addColumn("seat_limit", "integer", (c) => c.notNull().defaultTo(10)).execute();
      }
      if (!(await tableExists(db, "team_groups"))) {
        await db.schema
          .createTable("team_groups")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_team_groups").on("team_groups").columns(["team_id"]).execute();
      }
      if (!(await tableExists(db, "team_group_members"))) {
        await db.schema
          .createTable("team_group_members")
          .addColumn("group_id", "text", (c) => c.notNull().references("team_groups.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addPrimaryKeyConstraint("pk_team_group_members", ["group_id", "user_id"])
          .execute();
      }
      if (!(await tableExists(db, "team_join_requests"))) {
        await db.schema
          .createTable("team_join_requests")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("status", "text", (c) => c.notNull().defaultTo("pending"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("decided_by", "text")
          .addColumn("decided_at", "text")
          .execute();
        await db.schema.createIndex("idx_team_requests").on("team_join_requests").columns(["team_id", "status"]).execute();
      }
    }
  },
  {
    id: "010_project_members",
    async up(db) {
      if (!(await columnExists(db, "projects", "category"))) {
        await db.schema.alterTable("projects").addColumn("category", "text", (c) => c.notNull().defaultTo("mobile")).execute();
      }
      if (!(await tableExists(db, "project_members"))) {
        await db.schema
          .createTable("project_members")
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("role", "text", (c) => c.notNull().defaultTo("viewer"))
          .addColumn("added_by", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_project_members", ["project_id", "user_id"])
          .execute();
        await db.schema.createIndex("idx_project_members").on("project_members").columns(["project_id"]).execute();
        await sql`
          INSERT OR IGNORE INTO project_members (project_id, user_id, role, added_by, created_at)
          SELECT id, creator, 'manager', creator, created_at FROM projects WHERE creator IS NOT NULL
        `.execute(db);
      }
    }
  },
  {
    id: "011_comment_threads",
    async up(db) {
      /* Replies and resolution live on the comment row; old databases keep
         their flat comments and simply get the new nullable columns. */
      for (const name of ["parent_id", "resolved_at", "resolved_by", "mentions"]) {
        if (!(await columnExists(db, "comments", name))) {
          await db.schema.alterTable("comments").addColumn(name, "text").execute();
        }
      }
      await db.schema.createIndex("idx_comments_parent").on("comments").columns(["parent_id"]).execute();
    }
  },
  {
    id: "012_event_project",
    async up(db) {
      if (!(await columnExists(db, "events", "project_id"))) {
        await db.schema.alterTable("events").addColumn("project_id", "text").execute();
      }
      await db.schema.createIndex("idx_events_project").on("events").columns(["project_id", "created_at"]).execute();
    }
  },
  {
    id: "013_event_meta",
    async up(db) {
      for (const name of ["ip", "user_agent"]) {
        if (!(await columnExists(db, "events", name))) {
          await db.schema.alterTable("events").addColumn(name, "text").execute();
        }
      }
    }
  },
  {
    id: "014_api_tokens",
    async up(db) {
      if (!(await tableExists(db, "api_tokens"))) {
        await db.schema
          .createTable("api_tokens")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("token_hash", "text", (c) => c.notNull().unique())
          .addColumn("permissions", "text", (c) => c.notNull().defaultTo("read"))
          .addColumn("expires_at", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("last_used_at", "text")
          .addColumn("revoked_at", "text")
          .execute();
        await db.schema.createIndex("idx_api_tokens_project").on("api_tokens").columns(["project_id"]).execute();
      }
    }
  },
  {
    id: "015_webhooks",
    async up(db) {
      if (!(await tableExists(db, "webhooks"))) {
        await db.schema
          .createTable("webhooks")
          .addColumn("project_id", "text", (c) => c.primaryKey().references("projects.id").onDelete("cascade"))
          .addColumn("url", "text", (c) => c.notNull())
          .addColumn("secret", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("events", "text", (c) => c.notNull().defaultTo("comment.created,design.saved,design.restored"))
          .addColumn("format", "text", (c) => c.notNull().defaultTo("generic"))
          .addColumn("enabled", "integer", (c) => c.notNull().defaultTo(1))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addColumn("last_status", "integer")
          .addColumn("last_error", "text")
          .addColumn("last_at", "text")
          .execute();
      }
    }
  },
  {
    id: "016_comment_approval",
    async up(db) {
      if (!(await columnExists(db, "comments", "status"))) {
        await db.schema
          .alterTable("comments")
          .addColumn("status", "text", (c) => c.notNull().defaultTo("open"))
          .execute();
        await db.updateTable("comments").set({ status: "resolved" }).where("resolved_at", "is not", null).execute();
      }
      for (const name of ["reviewer_id", "approved_at", "approved_by"]) {
        if (!(await columnExists(db, "comments", name))) {
          await db.schema.alterTable("comments").addColumn(name, "text").execute();
        }
      }
    }
  },
  {
    id: "017_share_view_options",
    async up(db) {
      for (const name of ["allow_versions", "watermark"]) {
        if (!(await columnExists(db, "shares", name))) {
          await db.schema
            .alterTable("shares")
            .addColumn(name, "integer", (c) => c.notNull().defaultTo(0))
            .execute();
        }
      }
    }
  },
  {
    id: "018_project_approval",
    async up(db) {
      if (!(await columnExists(db, "projects", "approval_enabled"))) {
        await db.schema
          .alterTable("projects")
          .addColumn("approval_enabled", "integer", (c) => c.notNull().defaultTo(0))
          .execute();
      }
    }
  },
  {
    id: "019_project_stars",
    async up(db) {
      if (!(await tableExists(db, "project_stars"))) {
        await db.schema
          .createTable("project_stars")
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_project_stars", ["project_id", "user_id"])
          .execute();
        await db.schema.createIndex("idx_project_stars_user").on("project_stars").columns(["user_id"]).execute();
      }
    }
  },
  {
    id: "020_design_search",
    async up(db) {
      if (!(await tableExists(db, "design_search"))) {
        await db.schema
          .createTable("design_search")
          .addColumn("project_id", "text", (c) => c.notNull())
          .addColumn("design_id", "text", (c) => c.notNull())
          .addColumn("text", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_design_search", ["project_id", "design_id"])
          .addForeignKeyConstraint(
            "fk_design_search_design",
            ["project_id", "design_id"],
            "designs",
            ["project_id", "id"],
            (cb) => cb.onDelete("cascade")
          )
          .execute();
        await db.schema.createIndex("idx_design_search_project").on("design_search").columns(["project_id"]).execute();
      }
    }
  },
  {
    id: "021_design_search_display",
    async up(db) {
      if (!(await columnExists(db, "design_search", "display"))) {
        await db.schema
          .alterTable("design_search")
          .addColumn("display", "text", (c) => c.notNull().defaultTo(""))
          .execute();
        /* Rebuild once so old rows get display lines and label-free text. */
        await db.deleteFrom("design_search").execute();
      }
    }
  },
  {
    id: "022_webhook_deliveries",
    async up(db) {
      if (!(await tableExists(db, "webhook_deliveries"))) {
        await db.schema
          .createTable("webhook_deliveries")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
          .addColumn("event", "text", (c) => c.notNull())
          .addColumn("status", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("ok", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(1))
          .addColumn("duration_ms", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("error", "text")
          .addColumn("body", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema
          .createIndex("idx_webhook_deliveries_project")
          .on("webhook_deliveries")
          .columns(["project_id", "created_at"])
          .execute();
      }
    }
  },
  {
    id: "023_webhook_notify_failures",
    async up(db) {
      if (!(await columnExists(db, "webhooks", "notify_failures"))) {
        await db.schema
          .alterTable("webhooks")
          .addColumn("notify_failures", "integer", (c) => c.notNull().defaultTo(1))
          .execute();
      }
    }
  },
  {
    /* Public design-system sharing was intentionally removed: external
       review goes through project share links instead. */
    id: "026_drop_design_system_shares",
    async up(db) {
      if (await tableExists(db, "design_system_shares")) {
        await db.schema.dropTable("design_system_shares").execute();
      }
    }
  },
  {
    /* Team-level audit needs to find events after their project was purged.
       Attribute what can be attributed, and on a single-team deployment keep
       the whole history instead of hiding events that predate the column. */
    id: "027_event_team",
    async up(db) {
      if (!(await columnExists(db, "events", "team_id"))) {
        await db.schema.alterTable("events").addColumn("team_id", "text").execute();
      }
      await db.schema.createIndex("idx_events_team").on("events").columns(["team_id", "created_at"]).execute();
      await sql`
        UPDATE events SET team_id = (SELECT team_id FROM projects WHERE projects.id = events.project_id)
        WHERE team_id IS NULL AND project_id IS NOT NULL
      `.execute(db);
      const teams = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM teams`.execute(db);
      if (Number(teams.rows[0]?.n || 0) === 1) {
        await sql`UPDATE events SET team_id = (SELECT id FROM teams LIMIT 1) WHERE team_id IS NULL`.execute(db);
      }
    }
  },
  {
    /* A cheap monotonic fingerprint for the team-resources cache. Timestamps
       and gzip sizes can stay identical across two quick saves; the counter
       cannot. */
    id: "028_design_revision",
    async up(db) {
      if (!(await columnExists(db, "designs", "revision"))) {
        await db.schema.alterTable("designs").addColumn("revision", "integer", (c) => c.notNull().defaultTo(1)).execute();
      }
    }
  },
  {
    /* Component candidates are materialized from parsed payloads. Keeping the
       last successful snapshot avoids a full scan after every restart. */
    id: "029_component_snapshots",
    async up(db) {
      if (!(await tableExists(db, "component_snapshots"))) {
        await db.schema
          .createTable("component_snapshots")
          .addColumn("scope_key", "text", (c) => c.primaryKey())
          .addColumn("payload", "blob", (c) => c.notNull())
          .addColumn("generated_at", "text", (c) => c.notNull())
          .addColumn("expires_at", "integer", (c) => c.notNull())
          .execute();
      }
      await db.schema.createIndex("idx_component_snapshots_expiry").on("component_snapshots").columns(["expires_at"]).execute();
    }
  },
  {
    /* Per-user candidate feedback. Ignored candidates stay mined (so revisions
       do not lose the label), but are hidden from that person's library. */
    id: "030_component_feedback",
    async up(db) {
      if (!(await tableExists(db, "component_feedback"))) {
        await db.schema
          .createTable("component_feedback")
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("candidate_key", "text", (c) => c.notNull())
          .addColumn("ignored", "integer", (c) => c.notNull().defaultTo(1))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_feedback", ["user_id", "candidate_key"])
          .execute();
      }
    }
  },
  {
    /* Manual presentation groups. Members are candidate keys mined from
       payloads; no candidate row is rewritten or deleted when groups change. */
    id: "031_component_groups",
    async up(db) {
      if (!(await tableExists(db, "component_groups"))) {
        await db.schema
          .createTable("component_groups")
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("group_key", "text", (c) => c.notNull())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_groups", ["user_id", "group_key"])
          .execute();
      }
      if (!(await tableExists(db, "component_group_members"))) {
        await db.schema
          .createTable("component_group_members")
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("group_key", "text", (c) => c.notNull())
          .addColumn("candidate_key", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_group_members", ["user_id", "candidate_key"])
          .execute();
        await db.schema
          .createIndex("idx_component_group_members_group")
          .on("component_group_members")
          .columns(["user_id", "group_key"])
          .execute();
      }
    }
  },
  {
    /* Legacy per-user confirmation table. Kept so migration 033 can copy
       existing decisions into the shared scope. */
    id: "032_component_confirmations",
    async up(db) {
      if (!(await tableExists(db, "component_confirmations"))) {
        await db.schema
          .createTable("component_confirmations")
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("candidate_key", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_confirmations", ["user_id", "candidate_key"])
          .execute();
      }
    }
  },
  {
    /* Shared curation: confirmations and manual groups are scoped to the teams
       that own the accessible projects, so one person's decisions are visible
       to the rest of a single-team deployment. Ignore stays per-user. */
    id: "033_component_shared",
    async up(db) {
      if (!(await tableExists(db, "component_shared_confirmations"))) {
        await db.schema
          .createTable("component_shared_confirmations")
          .addColumn("scope_key", "text", (c) => c.notNull())
          .addColumn("candidate_key", "text", (c) => c.notNull())
          .addColumn("updated_by", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_shared_confirmations", ["scope_key", "candidate_key"])
          .execute();
      }
      if (!(await tableExists(db, "component_shared_groups"))) {
        await db.schema
          .createTable("component_shared_groups")
          .addColumn("scope_key", "text", (c) => c.notNull())
          .addColumn("group_key", "text", (c) => c.notNull())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("updated_by", "text", (c) => c.notNull())
          .addColumn("source", "text", (c) => c.notNull().defaultTo("manual"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_shared_groups", ["scope_key", "group_key"])
          .execute();
      }
      if (!(await tableExists(db, "component_shared_group_members"))) {
        await db.schema
          .createTable("component_shared_group_members")
          .addColumn("scope_key", "text", (c) => c.notNull())
          .addColumn("group_key", "text", (c) => c.notNull())
          .addColumn("candidate_key", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_shared_group_members", ["scope_key", "candidate_key"])
          .execute();
        await db.schema
          .createIndex("idx_component_shared_group_members_group")
          .on("component_shared_group_members")
          .columns(["scope_key", "group_key"])
          .execute();
      }
      /* Best-effort copy of the previous per-user curation. */
      await sql`
        insert into component_shared_confirmations (scope_key, candidate_key, updated_by, created_at)
        select p.team_id, c.candidate_key, c.user_id, c.created_at
        from component_confirmations c
        join team_members tm on tm.user_id = c.user_id
        join projects p on p.team_id = tm.team_id and p.deleted_at is null
        group by p.team_id, c.candidate_key
        on conflict do nothing
      `.execute(db);
      await sql`
        insert into component_shared_groups (scope_key, group_key, name, updated_by, created_at, updated_at)
        select p.team_id, g.group_key, g.name, g.user_id, g.created_at, g.updated_at
        from component_groups g
        join team_members tm on tm.user_id = g.user_id
        join projects p on p.team_id = tm.team_id and p.deleted_at is null
        group by p.team_id, g.group_key
        on conflict do nothing
      `.execute(db);
      await sql`
        insert into component_shared_group_members (scope_key, group_key, candidate_key, created_at)
        select p.team_id, m.group_key, m.candidate_key, m.created_at
        from component_group_members m
        join team_members tm on tm.user_id = m.user_id
        join projects p on p.team_id = tm.team_id and p.deleted_at is null
        join component_shared_groups g on g.scope_key = p.team_id and g.group_key = m.group_key
        group by p.team_id, m.candidate_key
        on conflict do nothing
      `.execute(db);
    }
  },
  {
    id: "034_component_group_source",
    async up(db) {
      if (!(await columnExists(db, "component_shared_groups", "source"))) {
        await db.schema
          .alterTable("component_shared_groups")
          .addColumn("source", "text", (c) => c.notNull().defaultTo("manual"))
          .execute();
      }
    }
  },
  {
    id: "036_project_folders",
    async up(db) {
      if (!(await tableExists(db, "folders"))) {
        await db.schema
          .createTable("folders")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
        await db.schema.createIndex("idx_folders_team").on("folders").columns(["team_id"]).execute();
      }
    }
  },
  {
    id: "038_project_canvas",
    async up(db) {
      if (!(await columnExists(db, "projects", "canvas_json"))) {
        await db.schema.alterTable("projects").addColumn("canvas_json", "text", (c) => c.notNull().defaultTo('{"groups":[],"designGroups":{}}')).execute();
      }
    }
  },
  {
    id: "039_folder_hierarchy",
    async up(db) {
      if (!(await columnExists(db, "folders", "parent_id"))) {
        await db.schema.alterTable("folders").addColumn("parent_id", "text").execute();
      }
      if (!(await columnExists(db, "folders", "sort_order"))) {
        await db.schema.alterTable("folders").addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0)).execute();
      }
    }
  },
  {
    id: "037_team_join_links",
    async up(db) {
      if (!(await tableExists(db, "team_join_links"))) {
        await db.schema
          .createTable("team_join_links")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
          .addColumn("token", "text", (c) => c.notNull().unique())
          .addColumn("role", "text", (c) => c.notNull().defaultTo("member"))
          .addColumn("created_by", "text", (c) => c.references("users.id").onDelete("set null"))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("expires_at", "text")
          .addColumn("revoked_at", "text")
          .execute();
        await db.schema.createIndex("idx_join_links_team").on("team_join_links").columns(["team_id"]).execute();
      }
    }
  },
  {
    id: "040_lanhu_name_entities",
    /* Lanhu answers with HTML entities in its names ("制品&amp;心愿单", "搜索&#x2F;粮坑-活动")
       and the import used to store them exactly as received. Decode what is already
       saved: in the design, and in the Lantu project that was created for it. */
    async up(db) {
      const rows = await db
        .selectFrom("designs")
        .select(["project_id", "id", "name", "payload"])
        .where("format", "=", "lanhu")
        .execute();
      const lanhuProjects = new Set<string>();
      for (const row of rows) {
        lanhuProjects.add(row.project_id);
        let body: unknown;
        try {
          body = JSON.parse((await unpack(row.payload as Buffer)).toString("utf8"));
        } catch (error) {
          /* a payload that cannot be read is left exactly as it is */
          continue;
        }
        if (!body || typeof body !== "object") continue;
        const record = body as Record<string, unknown>;
        const decodedName = decodeEntities(row.name);
        let changed = decodedName !== row.name;
        const rename = (holder: unknown, key: string) => {
          if (!holder || typeof holder !== "object") return;
          const target = holder as Record<string, unknown>;
          if (typeof target[key] !== "string") return;
          const next = decodeEntities(target[key]);
          if (next !== target[key]) {
            target[key] = next;
            changed = true;
          }
        };
        rename(record, "name");
        rename(record, "fileName");
        if (Array.isArray(record.artboards)) {
          for (const board of record.artboards) {
            rename(board, "name");
            rename(board, "lanhuSectorName");
          }
        }
        const lanhu = record.lanhu;
        if (lanhu && typeof lanhu === "object" && Array.isArray((lanhu as Record<string, unknown>).sectors)) {
          for (const sector of (lanhu as { sectors: unknown[] }).sectors) rename(sector, "name");
        }
        if (!changed) continue;
        const packed = await pack(Buffer.from(JSON.stringify(record), "utf8"));
        await db
          .updateTable("designs")
          .set({
            name: decodedName,
            bytes: packed.length,
            payload: packed,
            /* a new revision and time make browsers drop their cached copy of the old names */
            revision: sql<number>`revision + 1`,
            updated_at: now()
          })
          .where("project_id", "=", row.project_id)
          .where("id", "=", row.id)
          .execute();
        /* the search text is rebuilt from the payload the next time it is needed */
        await db.deleteFrom("design_search").where("project_id", "=", row.project_id).where("design_id", "=", row.id).execute();
      }
      if (!lanhuProjects.size) return;
      const projects = await db
        .selectFrom("projects")
        .select(["id", "name"])
        .where("id", "in", Array.from(lanhuProjects))
        .execute();
      for (const project of projects) {
        if (!hasEntities(project.name)) continue;
        await db.updateTable("projects").set({ name: decodeEntities(project.name) }).where("id", "=", project.id).execute();
      }
    }
  },
  {
    id: "041_component_code_maps",
    async up(db) {
      if (!(await tableExists(db, "component_code_maps"))) {
        await db.schema
          .createTable("component_code_maps")
          .addColumn("scope_key", "text", (c) => c.notNull())
          .addColumn("structure_hash", "text", (c) => c.notNull())
          .addColumn("candidate_key", "text")
          .addColumn("component_name", "text", (c) => c.notNull())
          .addColumn("figma_url", "text")
          .addColumn("targets", "text", (c) => c.notNull())
          .addColumn("props", "text", (c) => c.notNull())
          .addColumn("code_connect", "text", (c) => c.notNull())
          .addColumn("updated_by", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint("pk_component_code_maps", ["scope_key", "structure_hash"])
          .execute();
      }
    }
  },
  {
    id: "042_session_tokens_hashed",
    async up(db) {
      /* Every session made before this holds its token as it was given out,
         and a token is looked up by its hash from now on: such a session lets
         nobody in, so they all go, and whoever held one signs in again. */
      await db.deleteFrom("sessions").execute();
    }
  },
  {
    id: "043_drop_component_ai_names",
    async up(db) {
      if (await tableExists(db, "component_ai_names")) {
        await db.schema.dropTable("component_ai_names").execute();
      }
    }
  },
  {
    id: "044_oauth_clients",
    async up(db) {
      if (!(await tableExists(db, "oauth_clients"))) {
        await db.schema
          .createTable("oauth_clients")
          .addColumn("client_id", "text", (c) => c.primaryKey())
          .addColumn("client_name", "text", (c) => c.notNull())
          .addColumn("redirect_uris", "text", (c) => c.notNull())
          .addColumn("created_at", "text", (c) => c.notNull())
          .execute();
      }
    }
  },
  {
    id: "045_access_tokens",
    async up(db) {
      if (!(await tableExists(db, "access_tokens"))) {
        await db.schema
          .createTable("access_tokens")
          .addColumn("id", "text", (c) => c.primaryKey())
          .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
          .addColumn("project_id", "text", (c) => c.references("projects.id").onDelete("cascade"))
          .addColumn("kind", "text", (c) => c.notNull().defaultTo("pat"))
          .addColumn("client_id", "text")
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("token_hash", "text", (c) => c.notNull().unique())
          .addColumn("scopes", "text", (c) => c.notNull().defaultTo("[\"read\"]"))
          .addColumn("expires_at", "text")
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("last_used_at", "text")
          .addColumn("revoked_at", "text")
          .execute();
        await db.schema.createIndex("idx_access_tokens_project").on("access_tokens").columns(["project_id"]).execute();
        await db.schema.createIndex("idx_access_tokens_user").on("access_tokens").columns(["user_id"]).execute();
      }
      if (await tableExists(db, "api_tokens")) {
        const old = await sql<{
          id: string;
          user_id: string;
          project_id: string;
          name: string;
          token_hash: string;
          permissions: string;
          expires_at: string | null;
          created_at: string;
          last_used_at: string | null;
          revoked_at: string | null;
        }>`SELECT id, user_id, project_id, name, token_hash, permissions, expires_at, created_at, last_used_at, revoked_at FROM api_tokens`.execute(db);
        for (const row of old.rows) {
          const scopes = String(row.permissions || "read").split(",").map((item) => item.trim()).filter(Boolean);
          if (scopes.indexOf("read") < 0) scopes.unshift("read");
          await db.insertInto("access_tokens").values({
            id: row.id,
            user_id: row.user_id,
            project_id: row.project_id,
            kind: "pat",
            client_id: null,
            name: row.name,
            token_hash: row.token_hash,
            scopes: JSON.stringify([...new Set(scopes)]),
            expires_at: row.expires_at,
            created_at: row.created_at,
            last_used_at: row.last_used_at,
            revoked_at: row.revoked_at
          }).execute();
        }
        await db.schema.dropTable("api_tokens").execute();
      }
    }
  }
];

export async function openDatabase(dbPath: string): Promise<Db> {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = new Kysely<Schema>({ dialect: new SqliteDialect({ database: sqlite }) });
  await migrate(db);
  return db;
}

export async function migrate(db: Db): Promise<string[]> {
  if (!(await tableExists(db, "schema_migrations"))) {
    await db.schema
      .createTable("schema_migrations")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("applied_at", "text", (c) => c.notNull())
      .execute();
  }
  const applied = new Set(
    (await db.selectFrom("schema_migrations").select("id").execute()).map((row) => row.id)
  );
  const ran: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    await migration.up(db);
    await db.insertInto("schema_migrations").values({ id: migration.id, applied_at: now() }).execute();
    ran.push(migration.id);
  }
  return ran;
}
