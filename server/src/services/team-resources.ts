import type { designsRepo } from "../repositories/designs";
import type { ProjectRow } from "../types";
import { collectDesignTokens } from "./design-tokens";

/* Aggregate real design tokens for a set of projects. Used by the authenticated
   team-resources page. */
export async function collectTeamResources(projectRows: Array<Pick<ProjectRow, "id" | "name">>, designs: ReturnType<typeof designsRepo>) {
  const names = new Map(projectRows.map((row) => [row.id, row.name]));
  const loaded = await designs.loadForProjects(projectRows.map((row) => row.id));
  const list = loaded.map((item) => Object.assign(
    {},
    item.body && typeof item.body === "object" ? item.body : {},
    { id: item.id, name: item.name, projectId: item.projectId, projectName: names.get(item.projectId) || "项目" }
  ));
  return collectDesignTokens(list);
}
