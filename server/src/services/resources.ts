import { now } from "../db";
import type { projectsRepo } from "../repositories/projects";
import type { designsRepo } from "../repositories/designs";
import { collectTeamResources } from "./team-resources";

/* Team resources: the real colours, fonts, radii and shadows of every design the person may open, collected
   from the designs — never guessed. Collecting reads every design, so the answer is kept for a few minutes
   under what it was made of: the projects and the revisions of their designs. */

const CACHE_TTL = 5 * 60 * 1000;
const CACHE_MAX = 4;

export function createResourceService(deps: {
  projects: ReturnType<typeof projectsRepo>;
  designs: ReturnType<typeof designsRepo>;
}) {
  const cache = new Map<string, {
    tokens: Awaited<ReturnType<typeof collectTeamResources>>;
    projects: Array<{ id: string; name: string; teamId: string }>;
    generatedAt: string;
    expiresAt: number;
  }>();

  async function forUser(user: string, teamId = "", projectId = "") {
    const allRows = await deps.projects.listLiteForUser(user);
    const rows = allRows.filter((row) => (!teamId || row.team_id === teamId) && (!projectId || row.id === projectId));
    const projects = rows.map((row) => ({ id: row.id, name: row.name, teamId: row.team_id }));
    const revisions = await deps.designs.revisionsForProjects(rows.map((row) => row.id));
    const key = projects.map((row) => row.id + ":" + row.name).sort().join("|") + "#" +
      revisions.map((row) => row.project_id + ":" + row.n + ":" + (row.updated || "") + ":" + row.bytes + ":" + row.revision).sort().join("|");
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return { tokens: hit.tokens, projects: hit.projects, generatedAt: hit.generatedAt, cached: true };
    }
    const tokens = await collectTeamResources(rows, deps.designs);
    const generatedAt = now();
    cache.set(key, { tokens, projects, generatedAt, expiresAt: Date.now() + CACHE_TTL });
    if (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    return { tokens, projects, generatedAt, cached: false };
  }

  return { forUser };
}

export type ResourceService = ReturnType<typeof createResourceService>;
