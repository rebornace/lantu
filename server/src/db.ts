import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { Kysely, PostgresDialect, SqliteDialect, sql } from "kysely";
import { Pool } from "pg";
import type { Database as Schema } from "./types";

export type Db = Kysely<Schema>;

/* Kysely stays the one query builder for both databases. Repositories receive
   only `db` and ask here when SQLite and PostgreSQL spell a query differently. */
const dialects = new WeakMap<object, "sqlite" | "postgres">();

export function dbDialect(db: Db): "sqlite" | "postgres" {
  return dialects.get(db) || "sqlite";
}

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

interface Migration {
  id: string;
  up: (db: Db) => Promise<void>;
}

/* The schema of the first public release: one migration that makes every table and index. Written with the
   schema builder rather than raw DDL so the same shape can run on Postgres later. */
const migrations: Migration[] = [
  {
    id: "001_initial",
    async up(db) {
      const binary = dbDialect(db) === "postgres" ? "bytea" : "blob";
      const postgres = dbDialect(db) === "postgres";
      await db.schema
        .createTable("users")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("account", "text", (c) => c.notNull().unique())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("last_seen_at", "text")
        .addColumn("password_hash", "text")
        .addColumn("password_salt", "text")
        .addColumn("password_at", "text")
        .execute();

      await db.schema
        .createTable("sessions")
        .addColumn("token", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("expires_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("idx_sessions_user").on("sessions").columns(["user_id"]).execute();

      await db.schema
        .createTable("teams")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("owner_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("join_approval", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("seat_limit", "integer", (c) => c.notNull().defaultTo(10))
        .execute();

      await db.schema
        .createTable("team_members")
        .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("role", "text", (c) => c.notNull().defaultTo("owner"))
        .addPrimaryKeyConstraint("pk_team_members", ["team_id", "user_id"])
        .execute();

      await db.schema
        .createTable("team_groups")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("idx_team_groups").on("team_groups").columns(["team_id"]).execute();

      await db.schema
        .createTable("team_group_members")
        .addColumn("group_id", "text", (c) => c.notNull().references("team_groups.id").onDelete("cascade"))
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addPrimaryKeyConstraint("pk_team_group_members", ["group_id", "user_id"])
        .execute();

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

      await db.schema
        .createTable("folders")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("parent_id", "text")
        .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
        .execute();
      await db.schema.createIndex("idx_folders_team").on("folders").columns(["team_id"]).execute();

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
        .addColumn("deleted_by", "text")
        .addColumn("category", "text", (c) => c.notNull().defaultTo("mobile"))
        .addColumn("approval_enabled", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("canvas_json", "text", (c) => c.notNull().defaultTo('{"groups":[],"designGroups":{}}'))
        .execute();
      await db.schema.createIndex("idx_projects_team").on("projects").columns(["team_id", "updated_at"]).execute();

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

      await db.schema
        .createTable("project_stars")
        .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_project_stars", ["project_id", "user_id"])
        .execute();
      await db.schema.createIndex("idx_project_stars_user").on("project_stars").columns(["user_id"]).execute();

      await db.schema
        .createTable("shares")
        .addColumn("token", "text", (c) => c.primaryKey())
        .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("expires_at", "text")
        .addColumn("password_hash", "text")
        .addColumn("password_salt", "text")
        .addColumn("last_visit_at", "text")
        .addColumn("allow_download", "integer", (c) => c.notNull().defaultTo(1))
        .addColumn("visits", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("allow_versions", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("watermark", "integer", (c) => c.notNull().defaultTo(0))
        .execute();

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
        .addColumn("parent_id", "text")
        .addColumn("resolved_at", "text")
        .addColumn("resolved_by", "text")
        .addColumn("mentions", "text")
        .addColumn("status", "text", (c) => c.notNull().defaultTo("open"))
        .addColumn("reviewer_id", "text")
        .addColumn("approved_at", "text")
        .addColumn("approved_by", "text")
        .execute();
      await db.schema.createIndex("idx_comments_project").on("comments").columns(["project_id", "created_at"]).execute();
      await db.schema.createIndex("idx_comments_parent").on("comments").columns(["parent_id"]).execute();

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
        .addColumn("payload", binary, (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addColumn("revision", "integer", (c) => c.notNull().defaultTo(1))
        .addPrimaryKeyConstraint("pk_designs", ["project_id", "id"])
        .execute();
      await db.schema.createIndex("idx_designs_project").on("designs").columns(["project_id", "updated_at"]).execute();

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
        .addColumn("payload", binary, (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("archived_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_design_versions", ["project_id", "design_id", "version_no"])
        .execute();
      await db.schema.createIndex("idx_design_versions").on("design_versions").columns(["project_id", "design_id", "version_no"]).execute();

      await db.schema
        .createTable("design_search")
        .addColumn("project_id", "text", (c) => c.notNull())
        .addColumn("design_id", "text", (c) => c.notNull())
        .addColumn("text", "text", (c) => c.notNull().defaultTo(""))
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addColumn("display", "text", (c) => c.notNull().defaultTo(""))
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

      const events = db.schema.createTable("events");
      await (postgres
        ? events.addColumn("id", "serial", (c) => c.primaryKey())
        : events.addColumn("id", "integer", (c) => c.primaryKey().autoIncrement()))
        .addColumn("user_id", "text")
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("payload", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("project_id", "text")
        .addColumn("ip", "text")
        .addColumn("user_agent", "text")
        .addColumn("team_id", "text")
        .execute();
      await db.schema.createIndex("idx_events_project").on("events").columns(["project_id", "created_at"]).execute();
      await db.schema.createIndex("idx_events_team").on("events").columns(["team_id", "created_at"]).execute();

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
        .addColumn("notify_failures", "integer", (c) => c.notNull().defaultTo(1))
        .execute();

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
      await db.schema.createIndex("idx_webhook_deliveries_project").on("webhook_deliveries").columns(["project_id", "created_at"]).execute();

      await db.schema
        .createTable("component_snapshots")
        .addColumn("scope_key", "text", (c) => c.primaryKey())
        .addColumn("payload", binary, (c) => c.notNull())
        .addColumn("generated_at", "text", (c) => c.notNull())
        .addColumn("expires_at", "integer", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("idx_component_snapshots_expiry").on("component_snapshots").columns(["expires_at"]).execute();

      await db.schema
        .createTable("component_feedback")
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("candidate_key", "text", (c) => c.notNull())
        .addColumn("ignored", "integer", (c) => c.notNull().defaultTo(1))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_component_feedback", ["user_id", "candidate_key"])
        .execute();

      await db.schema
        .createTable("component_shared_confirmations")
        .addColumn("scope_key", "text", (c) => c.notNull())
        .addColumn("candidate_key", "text", (c) => c.notNull())
        .addColumn("updated_by", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_component_shared_confirmations", ["scope_key", "candidate_key"])
        .execute();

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

      await db.schema
        .createTable("component_shared_group_members")
        .addColumn("scope_key", "text", (c) => c.notNull())
        .addColumn("group_key", "text", (c) => c.notNull())
        .addColumn("candidate_key", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_component_shared_group_members", ["scope_key", "candidate_key"])
        .execute();
      await db.schema.createIndex("idx_component_shared_group_members_group").on("component_shared_group_members").columns(["scope_key", "group_key"]).execute();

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

      await db.schema
        .createTable("oauth_clients")
        .addColumn("client_id", "text", (c) => c.primaryKey())
        .addColumn("client_name", "text", (c) => c.notNull())
        .addColumn("redirect_uris", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("access_tokens")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("project_id", "text", (c) => c.references("projects.id").onDelete("cascade"))
        .addColumn("kind", "text", (c) => c.notNull().defaultTo("pat"))
        .addColumn("client_id", "text")
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("token_hash", "text", (c) => c.notNull().unique())
        .addColumn("scopes", "text", (c) => c.notNull().defaultTo('["read"]'))
        .addColumn("expires_at", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("last_used_at", "text")
        .addColumn("revoked_at", "text")
        .execute();
      await db.schema.createIndex("idx_access_tokens_user").on("access_tokens").columns(["user_id"]).execute();
      await db.schema.createIndex("idx_access_tokens_project").on("access_tokens").columns(["project_id"]).execute();
    }
  },
  {
    id: "002_verification_runs",
    async up(db) {
      await db.schema
        .createTable("verifications")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
        .addColumn("design_id", "text", (c) => c.notNull())
        .addColumn("design_name", "text", (c) => c.notNull().defaultTo(""))
        .addColumn("board_index", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("board_name", "text", (c) => c.notNull().defaultTo(""))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("created_by", "text", (c) => c.references("users.id").onDelete("set null"))
        .addColumn("source", "text", (c) => c.notNull().defaultTo("api"))
        .addColumn("commit_sha", "text")
        .addColumn("branch", "text")
        .addColumn("label", "text")
        .addColumn("ok", "integer", (c) => c.notNull())
        .addColumn("diff_ratio", "real", (c) => c.notNull())
        .addColumn("match_ratio", "real", (c) => c.notNull())
        .addColumn("diff_pixels", "integer", (c) => c.notNull())
        .addColumn("total_pixels", "integer", (c) => c.notNull())
        .addColumn("width", "integer", (c) => c.notNull())
        .addColumn("height", "integer", (c) => c.notNull())
        .addColumn("screenshot_width", "integer", (c) => c.notNull())
        .addColumn("screenshot_height", "integer", (c) => c.notNull())
        .addColumn("aspect_matched", "integer", (c) => c.notNull())
        .addColumn("threshold", "real", (c) => c.notNull())
        .addColumn("tolerance", "integer", (c) => c.notNull())
        .addColumn("algorithm", "text", (c) => c.notNull().defaultTo("pixel-v1"))
        .addColumn("result_json", "text", (c) => c.notNull())
        .addColumn("screenshot_key", "text", (c) => c.notNull())
        .addColumn("baseline_key", "text", (c) => c.notNull())
        .addColumn("diff_key", "text", (c) => c.notNull())
        .addColumn("screenshot_bytes", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("baseline_bytes", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("diff_bytes", "integer", (c) => c.notNull().defaultTo(0))
        .execute();
      await db.schema.createIndex("idx_verifications_project_created").on("verifications").columns(["project_id", "created_at"]).execute();
      await db.schema.createIndex("idx_verifications_design").on("verifications").columns(["project_id", "design_id", "created_at"]).execute();
    }
  },
  {
    id: "003_design_token_aliases",
    async up(db) {
      await db.schema
        .createTable("design_token_aliases")
        .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
        .addColumn("token_key", "text", (c) => c.notNull())
        .addColumn("alias", "text", (c) => c.notNull())
        .addColumn("updated_by", "text", (c) => c.references("users.id").onDelete("set null"))
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("pk_design_token_aliases", ["project_id", "token_key"])
        .execute();
      await db.schema.createIndex("idx_design_token_aliases_alias").on("design_token_aliases").columns(["project_id", "alias"]).unique().execute();
    }
  },
  {
    id: "004_sso_login_states",
    async up(db) {
      await db.schema
        .createTable("sso_login_states")
        .addColumn("state", "text", (c) => c.primaryKey())
        .addColumn("nonce", "text", (c) => c.notNull())
        .addColumn("verifier", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("expires_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("idx_sso_login_states_expiry").on("sso_login_states").columns(["expires_at"]).execute();
    }
  },
  {
    id: "005_session_metadata",
    async up(db) {
      await db.schema.alterTable("sessions").addColumn("ip", "text").execute();
      await db.schema.alterTable("sessions").addColumn("user_agent", "text").execute();
    }
  }
];

export interface DatabaseTarget {
  databaseUrl?: string;
  dbPath: string;
}

async function migratePostgres(db: Db): Promise<string[]> {
  /* Every replica runs migrations at boot. One transaction-scoped advisory
     lock serialises them, and PostgreSQL rolls DDL back together with the lock
     if a migration fails. */
  return db.transaction().execute(async (trx) => {
    const tx = trx as unknown as Db;
    dialects.set(tx, "postgres");
    await sql`select pg_advisory_xact_lock(${sql.lit(0x6c616e7475)})`.execute(trx);
    return migrate(tx);
  });
}

export async function openDatabase(target: string | DatabaseTarget): Promise<Db> {
  const databaseUrl = typeof target === "string" ? "" : String(target.databaseUrl || "").trim();
  const dbPath = typeof target === "string" ? target : target.dbPath;
  if (databaseUrl) {
    if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
      throw new Error("DATABASE_URL 必须是 postgres:// 或 postgresql:// 地址");
    }
    const pool = new Pool({ connectionString: databaseUrl, max: 10 });
    pool.on("error", () => { /* idle client errors are logged by pg; keep the pool alive */ });
    const db = new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) });
    dialects.set(db, "postgres");
    try {
      await pool.query("select 1");
      await migratePostgres(db);
    } catch (error) {
      await db.destroy();
      throw error;
    }
    return db;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const db = new Kysely<Schema>({ dialect: new SqliteDialect({ database: sqlite }) });
  dialects.set(db, "sqlite");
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
