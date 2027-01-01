import { now, uid } from "../db";
import { requestMeta } from "../http";
import type { FolderRow } from "../types";
import type { projectsRepo, teamsRepo } from "../repositories/projects";
import type { eventsRepo } from "../repositories/collab";

/* How much a team role may do: viewers only look, members change, admins and owners rule. */
export const TEAM_RANK: Record<string, number> = { owner: 3, admin: 2, member: 1, viewer: 0 };

/* The folders a team sorts its projects into, made once for the page and for the API. A folder holds projects;
   removing one does not remove them — they and the folders inside move up one level. */

export type FolderFailure = { status: number; code: string; message: string };
export type FolderResult<T> = ({ ok: true; value: T } | { ok: false; failure: FolderFailure });

export interface FolderView {
  id: string;
  name: string;
  parentId: string;
  sortOrder: number;
  createdAt: string;
  /* projects in it, not counting those in folders inside */
  count: number;
}

export function createFolderService(deps: {
  teams: ReturnType<typeof teamsRepo>;
  projects: Pick<ReturnType<typeof projectsRepo>, "forTeam">;
  events: ReturnType<typeof eventsRepo>;
}) {
  function refused(status: number, code: string, message: string): FolderResult<never> {
    return { ok: false, failure: { status, code, message } };
  }

  /* The folders of a team, each with how many projects sit in it. */
  async function list(teamId: string): Promise<FolderView[]> {
    const rows = await deps.teams.folders(teamId);
    const counts = new Map<string, number>();
    for (const project of await deps.projects.forTeam(teamId)) {
      counts.set(project.folder, (counts.get(project.folder) || 0) + 1);
    }
    return rows.map((row) => view(row, counts.get(row.id) || 0));
  }

  function view(row: FolderRow, count: number): FolderView {
    return { id: row.id, name: row.name, parentId: row.parent_id || "", sortOrder: row.sort_order, createdAt: row.created_at, count };
  }

  /* How many projects are in one folder. */
  async function countIn(teamId: string, folderId: string) {
    return (await deps.projects.forTeam(teamId)).filter((project) => project.folder === folderId).length;
  }

  /* Why a folder cannot be the parent, or "" when it can: it has to exist, to belong to the team, and not to be
     the folder itself or one below it. */
  async function parentError(teamId: string, parentId: string, selfId?: string) {
    if (!parentId) return "";
    const seen = new Set<string>();
    let cursor = await deps.teams.folder(parentId);
    if (!cursor) return "父文件夹不存在";
    while (cursor) {
      if (cursor.team_id !== teamId) return "父文件夹不属于当前团队";
      if (cursor.id === selfId) return "不能移动到自身或子文件夹";
      if (seen.has(cursor.id)) return "文件夹层级不能循环";
      seen.add(cursor.id);
      if (!cursor.parent_id) break;
      cursor = await deps.teams.folder(cursor.parent_id);
    }
    return "";
  }

  function named(raw: unknown): FolderResult<string> {
    const name = String(raw || "").trim().slice(0, 40);
    return name ? { ok: true, value: name } : refused(400, "bad_name", "文件夹名称不能为空");
  }

  async function create(input: {
    actor: string;
    teamId: string;
    name?: string;
    parentId?: string;
  }): Promise<FolderResult<FolderRow>> {
    const name = named(input.name);
    if (!name.ok) return name;
    const parentId = String(input.parentId || "").trim();
    const why = await parentError(input.teamId, parentId);
    if (why) return refused(400, "bad_parent", why);
    const siblings = await deps.teams.folders(input.teamId);
    const sortOrder = siblings.filter((row) => (row.parent_id || "") === parentId).length;
    const id = uid("folder");
    const at = now();
    const folder = await deps.teams.createFolder({ id, teamId: input.teamId, name: name.value, parentId, sortOrder, at });
    await deps.events.record(input.actor, "folder.created", { team: input.teamId, folder: id, name: name.value, parentId }, at);
    return { ok: true, value: folder };
  }

  /* Rename, move, or both. */
  async function change(input: {
    actor: string;
    folder: FolderRow;
    name?: string;
    parentId?: string;
  }): Promise<FolderResult<FolderRow>> {
    const folder = input.folder;
    const name: FolderResult<string> = input.name === undefined ? { ok: true, value: folder.name } : named(input.name);
    if (!name.ok) return name;
    const parentId = input.parentId === undefined ? (folder.parent_id || "") : String(input.parentId || "").trim();
    const why = await parentError(folder.team_id, parentId, folder.id);
    if (why) return refused(400, "bad_parent", why);
    if (input.name !== undefined && name.value !== folder.name) {
      await deps.teams.renameFolder(folder.team_id, folder.id, name.value);
      await deps.events.record(input.actor, "folder.renamed", { team: folder.team_id, folder: folder.id, name: name.value }, now());
    }
    if (input.parentId !== undefined && parentId !== (folder.parent_id || "")) {
      const siblings = await deps.teams.folders(folder.team_id);
      const sortOrder = siblings.filter((row) => row.id !== folder.id && (row.parent_id || "") === parentId).length;
      await deps.teams.moveFolder(folder.team_id, folder.id, parentId, sortOrder);
      await deps.events.record(input.actor, "folder.moved", { team: folder.team_id, folder: folder.id, parentId }, now());
    }
    return { ok: true, value: (await deps.teams.folder(folder.id)) as FolderRow };
  }

  async function remove(input: { actor: string; folder: FolderRow }) {
    await deps.teams.deleteFolder(input.folder.team_id, input.folder.id);
    await deps.events.record(input.actor, "folder.removed", { team: input.folder.team_id, folder: input.folder.id }, now());
  }

  return { list, countIn, view, parentError, create, change, remove };
}

export type FolderService = ReturnType<typeof createFolderService>;
