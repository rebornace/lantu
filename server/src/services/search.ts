import type { projectsRepo } from "../repositories/projects";
import type { designsRepo } from "../repositories/designs";

/* Search in what a person may open, or in the projects named: projects by name, and designs by name, board,
   layer, text and colour. The same search serves the page's search box and the API. */

type Paging = { limit?: unknown; offset?: unknown };

export function createSearchService(deps: {
  projects: ReturnType<typeof projectsRepo>;
  designs: ReturnType<typeof designsRepo>;
}) {
  function page(value: unknown, fallback: number, max: number) {
    return Math.max(1, Math.min(max, Number(value) || fallback));
  }

  /* Design hits with the lines that matched: content lines before the "设计稿 …" name line, two at most, each
     cut to 160 characters. One row more than asked for tells whether another page exists, without a second
     COUNT over the full-text index. */
  async function designHits(projectIds: string[], q: string, limit: number, offset: number) {
    const rows = await deps.designs.search(projectIds, q, limit + 1, offset);
    const lowerQuery = q.toLowerCase();
    const designs = rows.slice(0, limit).map(({ searchDisplay, ...item }) => {
      const lines = String(searchDisplay || "")
        .split("\n")
        .filter((line) => {
          const at = line.indexOf(" ");
          const value = at > -1 ? line.slice(at + 1) : line;
          return value.toLowerCase().indexOf(lowerQuery) > -1;
        });
      const content = lines.filter((line) => line.indexOf("设计稿 ") !== 0);
      const matches = (content.length ? content : lines)
        .slice(0, 2)
        .map((line) => line.slice(0, 160));
      return { ...item, matches };
    });
    return { designs, hasMore: rows.length > limit };
  }

  /* Designs in the projects named, one page: what a token made for one project searches. */
  async function inProjects(projectIds: string[], query: string, paging: Paging = {}) {
    const q = String(query || "").trim().slice(0, 80);
    const limit = page(paging.limit, 20, 50);
    const offset = Math.max(0, Number(paging.offset) || 0);
    const found = q ? await designHits(projectIds, q, limit, offset) : { designs: [], hasMore: false };
    return { query: q, designs: found.designs, limit, offset, designHasMore: found.hasMore };
  }

  /* In everything the person may open, projects by name first. */
  async function forUser(input: {
    user: string;
    q: string;
    teamId?: string;
    projectId?: string;
    starred?: boolean;
    paging?: Paging & { projectLimit?: unknown; projectOffset?: unknown };
  }) {
    const q = String(input.q || "").trim().slice(0, 80);
    if (!q) return { query: q, projects: [], designs: [] };
    const allRows = await deps.projects.listLiteForUser(input.user);
    const teamId = String(input.teamId || "").trim();
    const projectId = String(input.projectId || "").trim();
    let rows = teamId ? allRows.filter((row) => row.team_id === teamId) : allRows;
    if (projectId) rows = rows.filter((row) => row.id === projectId);
    const starred = new Set(await deps.projects.starredIds(input.user));
    const scope = input.starred ? rows.filter((row) => starred.has(row.id)) : rows;
    const paging = input.paging || {};
    const limit = page(paging.limit, 20, 50);
    const offset = Math.max(0, Number(paging.offset) || 0);
    const projectLimit = page(paging.projectLimit, 8, 50);
    const projectOffset = Math.max(0, Number(paging.projectOffset) || 0);
    const lower = q.toLowerCase();
    const projectMatches = scope.filter((row) => row.name.toLowerCase().indexOf(lower) > -1);
    const projectPage = projectMatches.slice(projectOffset, projectOffset + projectLimit);
    /* A compact project row: search never needs the (possibly large) cover. */
    const projects = [];
    for (const row of projectPage) {
      const stats = await deps.projects.fileStats(row.id);
      projects.push({
        id: row.id,
        name: row.name,
        type: row.type,
        folder: row.folder,
        teamId: row.team_id,
        files: stats.files,
        boards: stats.boards,
        starred: starred.has(row.id)
      });
    }
    const found = await designHits(scope.map((row) => row.id), q, limit, offset);
    return {
      query: q,
      projects,
      designs: found.designs,
      limit,
      offset,
      designHasMore: found.hasMore,
      projectLimit,
      projectOffset,
      projectTotal: projectMatches.length,
      projectHasMore: projectOffset + projects.length < projectMatches.length
    };
  }

  return { inProjects, forUser };
}

export type SearchService = ReturnType<typeof createSearchService>;
