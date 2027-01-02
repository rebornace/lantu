import { now } from "../db";
import type { Context } from "../context";
import type { ProjectRow } from "../types";

export const TRASH_RETENTION_DAYS = 30;

/* Remove one project for good: collect blob keys first, let the database
   cascade, then delete the objects. The safe order matters because storage keys
   live in rows that disappear with the project. */
export async function purgeProject(
  ctx: Pick<Context, "projects" | "files" | "verifications" | "storage" | "events">,
  project: Pick<ProjectRow, "id" | "name" | "team_id">,
  actorId: string | null,
  kind = "project.purged"
): Promise<number | null> {
  const fileKeys = await ctx.files.storageKeysForProject(project.id);
  const verificationKeys = await ctx.verifications.storageKeysForProject(project.id);
  const keys = [...new Set([...fileKeys, ...verificationKeys])];
  const purged = await ctx.projects.purge(project.id);
  /* Another cleanup (bin visit, timer or a second click) already removed this
     project. Do not record a duplicate audit event or claim its blobs again. */
  if (!purged) return null;
  let removedBlobs = 0;
  for (const key of keys) {
    try {
      if (await ctx.files.storageKeyInUse(key)) continue;
      await ctx.storage.remove(key);
      removedBlobs += 1;
    } catch (error) {
      /* A missing object must not stop the rest of the purge. */
    }
  }
  await ctx.events.record(actorId, kind, {
    id: project.id,
    name: project.name,
    blobs: removedBlobs
  }, now(), project.id, { teamId: project.team_id });
  return removedBlobs;
}

export async function purgeExpiredProjects(ctx: Pick<Context, "projects" | "files" | "verifications" | "storage" | "events">): Promise<Array<{ id: string; name: string; blobs: number }>> {
  const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
  const rows = await ctx.projects.expiredDeleted(cutoff);
  const removed: Array<{ id: string; name: string; blobs: number }> = [];
  for (const row of rows) {
    try {
      const blobs = await purgeProject(ctx, row, null, "project.auto_purged");
      if (blobs === null) continue;
      removed.push({ id: row.id, name: row.name, blobs });
    } catch (error) {
      /* One broken project must not block the rest of the cleanup. */
    }
  }
  return removed;
}
