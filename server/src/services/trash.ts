import { now } from "../db";
import { requestMeta } from "../http";
import type { ProjectRow } from "../types";
import type { Context } from "../context";
import { purgeExpiredProjects, purgeProject, TRASH_RETENTION_DAYS } from "./project-purge";

/* The bin: a removed project waits here for TRASH_RETENTION_DAYS and is then removed for good. Listing it,
   bringing one back and clearing one out are the same for the page and for the API; who may do what is in the
   repository's lookups (team owners and admins, the project's managers, whoever made it). */

export type TrashFailure = { status: number; code: string; message: string };
export type TrashResult<T> = ({ ok: true; value: T } | { ok: false; failure: TrashFailure });

export function createTrashService(deps: Pick<Context, "projects" | "files" | "verifications" | "storage" | "events">) {
  function daysLeft(deletedAt: string | null): number {
    if (!deletedAt) return TRASH_RETENTION_DAYS;
    const gone = Date.now() - new Date(deletedAt).getTime();
    const left = TRASH_RETENTION_DAYS - Math.floor(gone / 86400000);
    return Math.max(0, left);
  }

  /* Visiting the bin is also a safe chance to clear anything past its time; the background job covers servers
     nobody opens the bin on. */
  async function list(user: string) {
    await purgeExpiredProjects(deps);
    const rows = await deps.projects.listDeletedForUser(user);
    const projects = [];
    for (const row of rows as Array<ProjectRow & { deleted_by_name: string | null }>) {
      const stats = await deps.projects.fileStats(row.id);
      projects.push({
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
    return { projects, retentionDays: TRASH_RETENTION_DAYS };
  }

  async function restore(input: { actor: string; projectId: string; meta?: ReturnType<typeof requestMeta> }): Promise<TrashResult<ProjectRow>> {
    const project = await deps.projects.deletedProject(input.actor, input.projectId);
    if (!project) return { ok: false, failure: { status: 404, code: "not_found", message: "回收站里没有这个项目" } };
    await deps.projects.restore(project.id, now());
    await deps.events.record(input.actor, "project.restored", { id: project.id, name: project.name }, now(), project.id, input.meta);
    return { ok: true, value: (await deps.projects.byId(project.id)) as ProjectRow };
  }

  /* For good. Blobs still used by another project stay. */
  async function destroy(input: { actor: string; projectId: string }): Promise<TrashResult<{ removedBlobs: number; alreadyPurged?: true }>> {
    const project = await deps.projects.deletedProject(input.actor, input.projectId);
    if (!project) return { ok: false, failure: { status: 404, code: "not_found", message: "回收站里没有这个项目" } };
    const removedBlobs = await purgeProject(deps, project, input.actor, "project.purged");
    /* A bin visit or timer may have purged it between the lookup and here; deleting twice is a successful
       no-op, not an error. */
    if (removedBlobs === null) return { ok: true, value: { removedBlobs: 0, alreadyPurged: true } };
    return { ok: true, value: { removedBlobs } };
  }

  return { list, restore, destroy };
}

export type TrashService = ReturnType<typeof createTrashService>;
