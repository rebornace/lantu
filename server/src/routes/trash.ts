import type { FastifyInstance } from "fastify";
import { now } from "../db";
import { bearerToken, fail } from "../http";
import type { Context } from "../context";
import type { ProjectRow } from "../types";
import { purgeExpiredProjects, purgeProject, TRASH_RETENTION_DAYS } from "../services/project-purge";

/* Deleted projects stay here for 30 days, then are removed for good. The page
   lists them with how long is left and who deleted them. */
function daysLeft(deletedAt: string | null): number {
  if (!deletedAt) return TRASH_RETENTION_DAYS;
  const gone = Date.now() - new Date(deletedAt).getTime();
  const left = TRASH_RETENTION_DAYS - Math.floor(gone / 86400000);
  return Math.max(0, left);
}

export function trashRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, projects, events } = ctx;

  async function currentUser(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  function requestMeta(req: Parameters<typeof bearerToken>[0]) {
    var forwarded = req.headers["x-forwarded-for"];
    var forwardedText = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    var ip = String(forwardedText || req.ip || "").split(",")[0].trim();
    var agent = req.headers["user-agent"];
    return {
      ip,
      userAgent: String(Array.isArray(agent) ? agent[0] : agent || "").slice(0, 300)
    };
  }

  app.get("/api/trash", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    /* Visiting the bin is also a safe chance to clear anything past 30 days;
       the background job covers servers nobody opens the bin on. */
    await purgeExpiredProjects(ctx);
    const rows = await projects.listDeletedForUser(user.id);
    const list = [];
    for (const row of rows as Array<ProjectRow & { deleted_by_name: string | null }>) {
      const stats = await projects.fileStats(row.id);
      list.push({
        id: row.id,
        name: row.name,
        type: row.type,
        folder: row.folder,
        files: stats.files,
        boards: stats.boards,
        deletedAt: row.deleted_at,
        deletedBy: row.deleted_by_name || row.deleted_by || "",
        daysLeft: daysLeft(row.deleted_at)
      });
    }
    return reply.send({ projects: list, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post<{ Params: { id: string } }>("/api/trash/:id/restore", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const project = await projects.deletedProject(user.id, req.params.id);
    if (!project) return fail(reply, 404, "回收站里没有这个项目", "not_found");
    await projects.restore(project.id, now());
    await events.record(user.id, "project.restored", { id: project.id, name: project.name }, now(), project.id, requestMeta(req));
    const fresh = await projects.byId(project.id);
    return reply.send({
      project: fresh && {
        id: fresh.id,
        name: fresh.name,
        type: fresh.type,
        folder: fresh.folder,
        cover: fresh.cover,
        teamId: fresh.team_id
      }
    });
  });

  app.delete<{ Params: { id: string } }>("/api/trash/:id", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const project = await projects.deletedProject(user.id, req.params.id);
    if (!project) return fail(reply, 404, "回收站里没有这个项目", "not_found");

    const removedBlobs = await purgeProject(ctx, project, user.id, "project.purged");
    /* A bin visit or timer may have purged it between the lookup and here;
       deleting twice is a successful no-op, not an error. */
    if (removedBlobs === null) return reply.send({ ok: true, removedBlobs: 0, alreadyPurged: true });
    return reply.send({ ok: true, removedBlobs });
  });
}
