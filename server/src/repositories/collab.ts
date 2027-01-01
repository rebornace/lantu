import { sql } from "kysely";
import type { Db } from "../db";
import type { CommentRow, FileRow, ShareRow } from "../types";

export function filesRepo(db: Db) {
  function byId(id: string) {
    return db.selectFrom("files").selectAll().where("id", "=", id).executeTakeFirst();
  }

  return {
    byId,
    listByProject(projectId: string) {
      return db.selectFrom("files").where("project_id", "=", projectId).orderBy("created_at", "asc").selectAll().execute();
    },
    inProject(projectId: string, fileId: string) {
      return db
        .selectFrom("files")
        .where("id", "=", fileId)
        .where("project_id", "=", projectId)
        .selectAll()
        .executeTakeFirst();
    },
    byHash(projectId: string, sha256: string) {
      return db
        .selectFrom("files")
        .where("project_id", "=", projectId)
        .where("sha256", "=", sha256)
        .selectAll()
        .executeTakeFirst();
    },
    /* Storage objects to remove when a project is purged for good. */
    storageKeysForProject(projectId: string) {
      return db
        .selectFrom("files")
        .where("project_id", "=", projectId)
        .select("storage_key")
        .execute()
        .then((rows) => rows.map((row) => row.storage_key));
    },
    /* The same content-addressed blob can be referenced by another project
       (duplicate upload or a copied project); only remove it when unused. */
    async storageKeyInUse(key: string) {
      const row = await db
        .selectFrom("files")
        .where("storage_key", "=", key)
        .select("id")
        .executeTakeFirst();
      return Boolean(row);
    },
    /* A file the user may download: it sits in a project of a team they belong to. */
    readableBy(fileId: string, userId: string) {
      return db
        .selectFrom("files")
        .innerJoin("projects", "projects.id", "files.project_id")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .where("files.id", "=", fileId)
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("team_members.role", "in", ["owner", "admin"]),
            eb("project_members.user_id", "=", userId)
          ])
        )
        .selectAll("files")
        .executeTakeFirst();
    },
    async create(row: FileRow): Promise<FileRow> {
      await db.insertInto("files").values(row).execute();
      return (await byId(row.id)) as FileRow;
    },
    async remove(projectId: string, fileId: string) {
      await db.deleteFrom("files").where("id", "=", fileId).where("project_id", "=", projectId).execute();
    }
  };
}

export function commentsRepo(db: Db) {
  function byId(id: string) {
    return db.selectFrom("comments").selectAll().where("id", "=", id).executeTakeFirst();
  }

  return {
    byId,
    listByProject(projectId: string) {
      return db
        .selectFrom("comments")
        .leftJoin("users", "users.id", "comments.user_id")
        .leftJoin("users as reviewer", "reviewer.id", "comments.reviewer_id")
        .where("comments.project_id", "=", projectId)
        .orderBy("comments.created_at", "asc")
        .selectAll("comments")
        .select("users.name as user_name")
        .select("reviewer.name as reviewer_name")
        .execute();
    },
    async create(row: CommentRow): Promise<CommentRow> {
      await db.insertInto("comments").values(row).execute();
      return (await byId(row.id)) as CommentRow;
    },
    async update(id: string, patch: {
      body?: string;
      status?: string;
      reviewer_id?: string | null;
      resolved_at?: string | null;
      resolved_by?: string | null;
      approved_at?: string | null;
      approved_by?: string | null;
    }) {
      await db.updateTable("comments").set(patch).where("id", "=", id).execute();
      return (await byId(id)) as CommentRow;
    }
  };
}

export function sharesRepo(db: Db) {
  return {
    byToken(token: string) {
      return db.selectFrom("shares").selectAll().where("token", "=", token).executeTakeFirst();
    },
    byProject(projectId: string) {
      return db.selectFrom("shares").selectAll().where("project_id", "=", projectId).executeTakeFirst();
    },
    async create(row: ShareRow): Promise<ShareRow> {
      await db.insertInto("shares").values(row).execute();
      return row;
    },
    /* Options can be changed after the link exists: expiry, password, downloads. */
    async update(token: string, patch: {
      expires_at?: string | null;
      password_hash?: string | null;
      password_salt?: string | null;
      allow_download?: number;
      allow_versions?: number;
      watermark?: number;
    }) {
      await db.updateTable("shares").set(patch).where("token", "=", token).execute();
    },
    async touchVisit(token: string, at: string) {
      await db
        .updateTable("shares")
        .set({ visits: sql<number>`visits + 1`, last_visit_at: at })
        .where("token", "=", token)
        .execute();
    },
    async remove(token: string) {
      const result = await db.deleteFrom("shares").where("token", "=", token).executeTakeFirst();
      return Number(result?.numDeletedRows || 0) > 0;
    }
  };
}

export function eventsRepo(db: Db) {
  function projectIdOf(payload: unknown): string | null {
    if (!payload || typeof payload !== "object") return null;
    const record = payload as Record<string, unknown>;
    const value = record.projectId || record.project;
    return value ? String(value) : null;
  }

  /* Best-effort team attribution: explicit project, payload team, then the
     single-team fallback. Team audit must not have to join a project row that
     may already have been purged. */
  async function teamIdFor(userId: string | null, projectId: string | null, payload: unknown, explicit?: string): Promise<string | null> {
    if (explicit) return String(explicit);
    if (payload && typeof payload === "object") {
      const record = payload as Record<string, unknown>;
      const value = record.teamId || record.team;
      if (value && (typeof value === "string" || typeof value === "number")) return String(value);
    }
    if (projectId) {
      const project = await db
        .selectFrom("projects")
        .where("id", "=", projectId)
        .select("team_id")
        .executeTakeFirst();
      if (project && project.team_id) return project.team_id;
    }
    if (userId) {
      const memberships = await db
        .selectFrom("team_members")
        .where("user_id", "=", userId)
        .select("team_id")
        .limit(2)
        .execute();
      if (memberships.length === 1) return memberships[0].team_id;
    }
    const teams = await db.selectFrom("teams").select("id").limit(2).execute();
    return teams.length === 1 ? teams[0].id : null;
  }

  return {
    async record(userId: string | null, kind: string, payload: unknown, at: string, projectId?: string | null, meta?: {
      ip?: string;
      userAgent?: string;
      teamId?: string;
    }) {
      const resolvedProjectId = projectId || projectIdOf(payload);
      const teamId = await teamIdFor(userId, resolvedProjectId, payload, meta && meta.teamId);
      await db
        .insertInto("events")
        .values({
          user_id: userId,
          kind,
          payload: JSON.stringify(payload || {}),
          project_id: resolvedProjectId,
          team_id: teamId,
          ip: meta && meta.ip ? String(meta.ip).slice(0, 80) : null,
          user_agent: meta && meta.userAgent ? String(meta.userAgent).slice(0, 300) : null,
          created_at: at
        })
        .execute();
    },
    listProject(projectId: string, options: {
      actor?: string; kind?: string; from?: string; to?: string;
      limit?: number; offset?: number;
    } = {}) {
      let query = db
        .selectFrom("events")
        .leftJoin("users", "users.id", "events.user_id")
        .where("events.project_id", "=", projectId)
        .orderBy("events.created_at", "desc")
        .limit(Math.max(1, Math.min(500, Number(options.limit) || 50)))
        .offset(Math.max(0, Number(options.offset) || 0))
        .selectAll("events")
        .select("users.name as user_name");
      if (options.actor) query = query.where("events.user_id", "=", options.actor);
      if (options.kind) query = query.where("events.kind", "=", options.kind);
      if (options.from) query = query.where("events.created_at", ">=", options.from);
      if (options.to) query = query.where("events.created_at", "<=", options.to);
      return query.execute();
    },
    async countProject(projectId: string, options: {
      actor?: string; kind?: string; from?: string; to?: string;
    } = {}) {
      let query = db
        .selectFrom("events")
        .where("events.project_id", "=", projectId)
        .select((eb) => eb.fn.countAll<string>().as("n"));
      if (options.actor) query = query.where("events.user_id", "=", options.actor);
      if (options.kind) query = query.where("events.kind", "=", options.kind);
      if (options.from) query = query.where("events.created_at", ">=", options.from);
      if (options.to) query = query.where("events.created_at", "<=", options.to);
      const row = await query.executeTakeFirst();
      return Number(row?.n || 0);
    },
    /* Team-wide audit. The project join is for display only, so purged
       projects still show their events with a null project name. */
    listTeam(teamId: string, options: {
      actor?: string; kind?: string; project?: string; from?: string; to?: string;
      limit?: number; offset?: number;
    } = {}) {
      let query = db
        .selectFrom("events")
        .leftJoin("users", "users.id", "events.user_id")
        .leftJoin("projects", "projects.id", "events.project_id")
        .where("events.team_id", "=", teamId)
        .orderBy("events.created_at", "desc")
        .limit(Math.max(1, Math.min(500, Number(options.limit) || 50)))
        .offset(Math.max(0, Number(options.offset) || 0))
        .selectAll("events")
        .select(["users.name as user_name", "projects.name as project_name"]);
      if (options.actor) query = query.where("events.user_id", "=", options.actor);
      if (options.kind) query = query.where("events.kind", "=", options.kind);
      if (options.project) query = query.where("events.project_id", "=", options.project);
      if (options.from) query = query.where("events.created_at", ">=", options.from);
      if (options.to) query = query.where("events.created_at", "<=", options.to);
      return query.execute();
    },
    async countTeam(teamId: string, options: {
      actor?: string; kind?: string; project?: string; from?: string; to?: string;
    } = {}) {
      let query = db
        .selectFrom("events")
        .where("events.team_id", "=", teamId)
        .select((eb) => eb.fn.countAll<string>().as("n"));
      if (options.actor) query = query.where("events.user_id", "=", options.actor);
      if (options.kind) query = query.where("events.kind", "=", options.kind);
      if (options.project) query = query.where("events.project_id", "=", options.project);
      if (options.from) query = query.where("events.created_at", ">=", options.from);
      if (options.to) query = query.where("events.created_at", "<=", options.to);
      const row = await query.executeTakeFirst();
      return Number(row?.n || 0);
    }
  };
}
