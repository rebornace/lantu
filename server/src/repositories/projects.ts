import type { Db } from "../db";
import type { FolderRow, ProjectRow, TeamGroupRow, TeamJoinLinkRow, TeamJoinRequestRow, TeamRow } from "../types";

export function teamsRepo(db: Db) {
  return {
    byId(id: string) {
      return db.selectFrom("teams").selectAll().where("id", "=", id).executeTakeFirst();
    },
    all() {
      return db.selectFrom("teams").selectAll().orderBy("created_at", "asc").execute();
    },
    firstForUser(userId: string) {
      return db
        .selectFrom("teams")
        .innerJoin("team_members", "team_members.team_id", "teams.id")
        .where("team_members.user_id", "=", userId)
        .orderBy("teams.created_at", "asc")
        .selectAll("teams")
        .executeTakeFirst();
    },
    allForUser(userId: string) {
      return db
        .selectFrom("teams")
        .innerJoin("team_members", "team_members.team_id", "teams.id")
        .where("team_members.user_id", "=", userId)
        .orderBy("teams.created_at", "asc")
        .select(["teams.id", "teams.name", "teams.owner_id", "teams.created_at", "team_members.role as role"])
        .execute();
    },
    async create(id: string, name: string, ownerId: string, createdAt: string): Promise<TeamRow> {
      await db.insertInto("teams").values({ id, name, owner_id: ownerId, created_at: createdAt, join_approval: 0, seat_limit: 10 }).execute();
      await db.insertInto("team_members").values({ team_id: id, user_id: ownerId, role: "owner" }).execute();
      return { id, name, owner_id: ownerId, created_at: createdAt, join_approval: 0, seat_limit: 10 };
    },
    /* Members with the person behind each row, for the team pages. */
    members(teamId: string) {
      return db
        .selectFrom("team_members")
        .innerJoin("users", "users.id", "team_members.user_id")
        .where("team_members.team_id", "=", teamId)
        .orderBy("team_members.role", "asc")
        .orderBy("users.created_at", "asc")
        .select([
          "users.id as userId",
          "users.name as name",
          "users.account as account",
          "users.last_seen_at as lastSeenAt",
          "users.created_at as joinedAt",
          "team_members.role as role"
        ])
        .execute();
    },
    memberRole(teamId: string, userId: string) {
      return db
        .selectFrom("team_members")
        .where("team_id", "=", teamId)
        .where("user_id", "=", userId)
        .select("role")
        .executeTakeFirst();
    },
    async addMember(teamId: string, userId: string, role: string) {
      const existing = await db
        .selectFrom("team_members")
        .where("team_id", "=", teamId)
        .where("user_id", "=", userId)
        .select("user_id")
        .executeTakeFirst();
      if (existing) {
        await db.updateTable("team_members").set({ role }).where("team_id", "=", teamId).where("user_id", "=", userId).execute();
        return false;
      }
      await db.insertInto("team_members").values({ team_id: teamId, user_id: userId, role }).execute();
      return true;
    },
    async setRole(teamId: string, userId: string, role: string) {
      await db.updateTable("team_members").set({ role }).where("team_id", "=", teamId).where("user_id", "=", userId).execute();
    },
    async removeMember(teamId: string, userId: string) {
      await db.deleteFrom("team_members").where("team_id", "=", teamId).where("user_id", "=", userId).execute();
    },
    async ownerCount(teamId: string) {
      const row = await db
        .selectFrom("team_members")
        .where("team_id", "=", teamId)
        .where("role", "=", "owner")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirst();
      return Number(row?.n || 0);
    },
    invites(teamId: string) {
      return db
        .selectFrom("team_invites")
        .where("team_id", "=", teamId)
        .where("accepted_at", "is", null)
        .orderBy("created_at", "desc")
        .selectAll()
        .execute();
    },
    async invite(input: { id: string; teamId: string; account: string; role: string; by: string | null; at: string }) {
      await db
        .insertInto("team_invites")
        .values({
          id: input.id,
          team_id: input.teamId,
          account: input.account,
          role: input.role,
          invited_by: input.by,
          created_at: input.at,
          accepted_at: null
        })
        .execute();
    },
    /* A pending invitation for this account, if any: registration uses it to let
       the person in and put them in the right team. */
    pendingInviteFor(account: string) {
      return db
        .selectFrom("team_invites")
        .where("account", "=", account)
        .where("accepted_at", "is", null)
        .orderBy("created_at", "asc")
        .selectAll()
        .executeTakeFirst();
    },
    async acceptInvite(id: string, at: string) {
      await db.updateTable("team_invites").set({ accepted_at: at }).where("id", "=", id).execute();
    },
    async removeInvite(teamId: string, id: string) {
      await db.deleteFrom("team_invites").where("team_id", "=", teamId).where("id", "=", id).execute();
    },

    /* Project folders. The project row keeps the folder id in `folder`. */
    folders(teamId: string) {
      return db
        .selectFrom("folders")
        .where("team_id", "=", teamId)
        .selectAll()
        .orderBy("sort_order", "asc")
        .orderBy("created_at", "asc")
        .execute();
    },
    folder(id: string) {
      return db.selectFrom("folders").selectAll().where("id", "=", id).executeTakeFirst();
    },
    async createFolder(input: { id: string; teamId: string; name: string; parentId?: string; sortOrder?: number; at: string }): Promise<FolderRow> {
      const row: FolderRow = {
        id: input.id,
        team_id: input.teamId,
        name: input.name,
        parent_id: input.parentId || null,
        sort_order: Number(input.sortOrder || 0),
        created_at: input.at
      };
      await db.insertInto("folders").values(row).execute();
      return row;
    },
    async renameFolder(teamId: string, id: string, name: string) {
      await db.updateTable("folders").set({ name }).where("team_id", "=", teamId).where("id", "=", id).execute();
    },
    async moveFolder(teamId: string, id: string, parentId: string, sortOrder?: number) {
      const patch: { parent_id: string | null; sort_order?: number } = { parent_id: parentId || null };
      if (sortOrder !== undefined) patch.sort_order = sortOrder;
      await db.updateTable("folders").set(patch).where("team_id", "=", teamId).where("id", "=", id).execute();
    },
    async deleteFolder(teamId: string, id: string) {
      await db.transaction().execute(async (trx) => {
        const folder = await trx.selectFrom("folders").select(["parent_id"]).where("team_id", "=", teamId).where("id", "=", id).executeTakeFirst();
        const parentId = folder && folder.parent_id ? folder.parent_id : "all";
        await trx.updateTable("projects").set({ folder: parentId }).where("team_id", "=", teamId).where("folder", "=", id).execute();
        await trx.updateTable("folders").set({ parent_id: folder && folder.parent_id ? folder.parent_id : null }).where("team_id", "=", teamId).where("parent_id", "=", id).execute();
        await trx.deleteFrom("folders").where("team_id", "=", teamId).where("id", "=", id).execute();
      });
    },

    /* Shareable team invite links. A token is valid until revoked or expired. */
    joinLinks(teamId: string) {
      return db
        .selectFrom("team_join_links")
        .where("team_id", "=", teamId)
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
    },
    joinLink(token: string) {
      return db.selectFrom("team_join_links").selectAll().where("token", "=", token).executeTakeFirst();
    },
    async createJoinLink(input: {
      id: string;
      teamId: string;
      token: string;
      role: string;
      by: string | null;
      at: string;
      expiresAt: string | null;
    }): Promise<TeamJoinLinkRow> {
      await db.insertInto("team_join_links").values({
        id: input.id,
        team_id: input.teamId,
        token: input.token,
        role: input.role,
        created_by: input.by,
        created_at: input.at,
        expires_at: input.expiresAt,
        revoked_at: null
      }).execute();
      return {
        id: input.id,
        team_id: input.teamId,
        token: input.token,
        role: input.role,
        created_by: input.by,
        created_at: input.at,
        expires_at: input.expiresAt,
        revoked_at: null
      };
    },
    async revokeJoinLink(teamId: string, id: string, at: string) {
      await db.updateTable("team_join_links").set({ revoked_at: at }).where("team_id", "=", teamId).where("id", "=", id).execute();
    },

    /* Team details and settings the admin pages read and change. */
    async update(teamId: string, patch: { name?: string; join_approval?: number }) {
      if (!Object.keys(patch).length) return;
      await db.updateTable("teams").set(patch).where("id", "=", teamId).execute();
    },
    async transferOwner(teamId: string, fromUserId: string, toUserId: string) {
      await db.transaction().execute(async (trx) => {
        await trx.updateTable("teams").set({ owner_id: toUserId }).where("id", "=", teamId).execute();
        await trx.updateTable("team_members").set({ role: "owner" }).where("team_id", "=", teamId).where("user_id", "=", toUserId).execute();
        await trx.updateTable("team_members").set({ role: "admin" }).where("team_id", "=", teamId).where("user_id", "=", fromUserId).execute();
      });
    },

    /* A group list with its member counts, for the admin pages. */
    async groups(teamId: string) {
      const rows = await db
        .selectFrom("team_groups")
        .leftJoin("team_group_members", "team_group_members.group_id", "team_groups.id")
        .where("team_groups.team_id", "=", teamId)
        .groupBy(["team_groups.id", "team_groups.name", "team_groups.created_at"])
        .select(["team_groups.id", "team_groups.name", "team_groups.created_at"])
        .select((eb) => eb.fn.count<string>("team_group_members.user_id").as("members"))
        .orderBy("team_groups.created_at", "asc")
        .execute();
      return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, members: Number(row.members) }));
    },
    groupInTeam(teamId: string, groupId: string) {
      return db
        .selectFrom("team_groups")
        .where("team_id", "=", teamId)
        .where("id", "=", groupId)
        .selectAll()
        .executeTakeFirst();
    },
    async createGroup(id: string, teamId: string, name: string, at: string): Promise<TeamGroupRow> {
      await db.insertInto("team_groups").values({ id, team_id: teamId, name, created_at: at }).execute();
      return { id, team_id: teamId, name, created_at: at };
    },
    async renameGroup(teamId: string, groupId: string, name: string) {
      await db.updateTable("team_groups").set({ name }).where("team_id", "=", teamId).where("id", "=", groupId).execute();
    },
    async deleteGroup(teamId: string, groupId: string) {
      await db.deleteFrom("team_groups").where("team_id", "=", teamId).where("id", "=", groupId).execute();
    },
    async groupMembers(teamId: string) {
      return db
        .selectFrom("team_group_members")
        .innerJoin("team_groups", "team_groups.id", "team_group_members.group_id")
        .where("team_groups.team_id", "=", teamId)
        .select(["team_group_members.group_id as groupId", "team_group_members.user_id as userId"])
        .execute();
    },
    async setGroupMembers(teamId: string, groupId: string, userIds: string[]) {
      const group = await db.selectFrom("team_groups").where("team_id", "=", teamId).where("id", "=", groupId).select("id").executeTakeFirst();
      if (!group) return [];
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("team_group_members").where("group_id", "=", groupId).execute();
        const members = await trx.selectFrom("team_members").where("team_id", "=", teamId).select("user_id").execute();
        const allowed = new Set(members.map((row) => row.user_id));
        const valid = [...new Set(userIds)].filter((id) => allowed.has(id));
        if (valid.length) {
          await trx.insertInto("team_group_members").values(valid.map((userId) => ({ group_id: groupId, user_id: userId }))).execute();
        }
      });
      return userIds.filter((id, index) => userIds.indexOf(id) === index);
    },
    /* Groups per member, so the table can show the column without N queries. */
    async groupNames(teamId: string) {
      const rows = await db
        .selectFrom("team_group_members")
        .innerJoin("team_groups", "team_groups.id", "team_group_members.group_id")
        .where("team_groups.team_id", "=", teamId)
        .select(["team_group_members.user_id as userId", "team_groups.name as name"])
        .execute();
      const map = new Map<string, string[]>();
      for (const row of rows) {
        const list = map.get(row.userId) || [];
        list.push(row.name);
        map.set(row.userId, list);
      }
      return map;
    },
    async setMemberGroups(teamId: string, userId: string, groupIds: string[]) {
      const teamGroups = await db.selectFrom("team_groups").where("team_id", "=", teamId).select("id").execute();
      const teamIds = teamGroups.map((row) => row.id);
      if (teamIds.length) {
        await db.deleteFrom("team_group_members").where("user_id", "=", userId).where("group_id", "in", teamIds).execute();
      }
      const valid = groupIds.filter((id) => teamIds.indexOf(id) > -1);
      if (valid.length) {
        await db
          .insertInto("team_group_members")
          .values(valid.map((groupId) => ({ group_id: groupId, user_id: userId })))
          .execute();
      }
      return valid;
    },

    /* Join requests: created by a signed-in person, decided by an admin. */
    pendingRequest(teamId: string, userId: string) {
      return db
        .selectFrom("team_join_requests")
        .where("team_id", "=", teamId)
        .where("user_id", "=", userId)
        .where("status", "=", "pending")
        .selectAll()
        .executeTakeFirst();
    },
    pendingRequestTeam(userId: string) {
      return db
        .selectFrom("team_join_requests")
        .innerJoin("teams", "teams.id", "team_join_requests.team_id")
        .where("team_join_requests.user_id", "=", userId)
        .where("team_join_requests.status", "=", "pending")
        .select(["teams.id as team_id", "teams.name as name"])
        .orderBy("team_join_requests.created_at", "asc")
        .executeTakeFirst();
    },
    async createRequest(id: string, teamId: string, userId: string, at: string): Promise<TeamJoinRequestRow> {
      await db
        .insertInto("team_join_requests")
        .values({ id, team_id: teamId, user_id: userId, status: "pending", created_at: at, decided_by: null, decided_at: null })
        .execute();
      return { id, team_id: teamId, user_id: userId, status: "pending", created_at: at, decided_by: null, decided_at: null };
    },
    async requests(teamId: string, status?: string) {
      let query = db
        .selectFrom("team_join_requests")
        .innerJoin("users", "users.id", "team_join_requests.user_id")
        .where("team_join_requests.team_id", "=", teamId);
      if (status) query = query.where("team_join_requests.status", "=", status);
      return query
        .orderBy("team_join_requests.created_at", "desc")
        .select([
          "team_join_requests.id as id",
          "team_join_requests.user_id as userId",
          "team_join_requests.status as status",
          "team_join_requests.created_at as createdAt",
          "users.name as name",
          "users.account as account"
        ])
        .execute();
    },
    requestInTeam(teamId: string, requestId: string) {
      return db
        .selectFrom("team_join_requests")
        .where("team_id", "=", teamId)
        .where("id", "=", requestId)
        .selectAll()
        .executeTakeFirst();
    },
    async decideRequest(teamId: string, requestId: string, status: string, by: string, at: string) {
      await db
        .updateTable("team_join_requests")
        .set({ status, decided_by: by, decided_at: at })
        .where("team_id", "=", teamId)
        .where("id", "=", requestId)
        .execute();
    },
    /* A project the user may see: membership in its team and not deleted. */
    ownedProject(userId: string, projectId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .where("projects.id", "=", projectId)
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is", null)
        .selectAll("projects")
        .executeTakeFirst();
    }
  };
}

export function projectsRepo(db: Db) {
  return {
    byId(id: string) {
      return db.selectFrom("projects").selectAll().where("id", "=", id).executeTakeFirst();
    },
    listForUser(userId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("team_members.role", "in", ["owner", "admin"]),
            eb("project_members.user_id", "=", userId)
          ])
        )
        .orderBy("projects.updated_at", "desc")
        .selectAll("projects")
        .execute();
    },
    /* Everything but the cover, which may be large: what search and the API's lists run on. */
    listLiteForUser(userId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("team_members.role", "in", ["owner", "admin"]),
            eb("project_members.user_id", "=", userId)
          ])
        )
        .orderBy("projects.updated_at", "desc")
        .select(["projects.id", "projects.name", "projects.type", "projects.folder", "projects.team_id", "projects.created_at", "projects.updated_at"])
        .execute();
    },
    /* One project the user may open, with the team role and project role that
       decide what they can do inside it. */
    access(userId: string, projectId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .where("projects.id", "=", projectId)
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is", null)
        .selectAll("projects")
        .select(["team_members.role as teamRole", "project_members.role as projectRole"])
        .executeTakeFirst();
    },
    forTeam(teamId: string) {
      return db
        .selectFrom("projects")
        .where("team_id", "=", teamId)
        .where("deleted_at", "is", null)
        .orderBy("updated_at", "desc")
        .selectAll()
        .execute();
    },
    /* Audit filter options need trashed projects too; the events remain while
       a project sits in the bin. */
    forTeamAudit(teamId: string) {
      return db
        .selectFrom("projects")
        .where("team_id", "=", teamId)
        .orderBy("updated_at", "desc")
        .select(["id", "name"])
        .execute();
    },
    async create(row: Omit<ProjectRow, "deleted_at" | "deleted_by">): Promise<ProjectRow> {
      await db.insertInto("projects").values({ ...row, deleted_at: null, deleted_by: null }).execute();
      return (await db.selectFrom("projects").selectAll().where("id", "=", row.id).executeTakeFirst()) as ProjectRow;
    },
    async update(id: string, patch: Partial<Pick<ProjectRow, "name" | "type" | "folder" | "cover" | "canvas_json" | "category" | "approval_enabled" | "updated_at">>) {
      await db.updateTable("projects").set(patch).where("id", "=", id).execute();
    },
    async softDelete(id: string, at: string, by: string) {
      await db.updateTable("projects").set({ deleted_at: at, updated_at: at, deleted_by: by }).where("id", "=", id).execute();
    },
    /* Personal workbench favourites, separate from project membership. */
    async starredIds(userId: string): Promise<string[]> {
      const rows = await db
        .selectFrom("project_stars")
        .where("user_id", "=", userId)
        .select("project_id")
        .execute();
      return rows.map((row) => row.project_id);
    },
    async isStarred(projectId: string, userId: string): Promise<boolean> {
      const row = await db
        .selectFrom("project_stars")
        .where("project_id", "=", projectId)
        .where("user_id", "=", userId)
        .select("project_id")
        .executeTakeFirst();
      return Boolean(row);
    },
    async star(projectId: string, userId: string, at: string) {
      await db
        .insertInto("project_stars")
        .values({ project_id: projectId, user_id: userId, created_at: at })
        .onConflict((oc) => oc.columns(["project_id", "user_id"]).doNothing())
        .execute();
    },
    async unstar(projectId: string, userId: string) {
      await db
        .deleteFrom("project_stars")
        .where("project_id", "=", projectId)
        .where("user_id", "=", userId)
        .execute();
    },
    /* Project members and their project-level roles. */
    projectMembers(projectId: string) {
      return db
        .selectFrom("project_members")
        .innerJoin("users", "users.id", "project_members.user_id")
        .where("project_members.project_id", "=", projectId)
        .orderBy("project_members.created_at", "asc")
        .select([
          "users.id as userId",
          "users.name as name",
          "users.account as account",
          "project_members.role as role",
          "project_members.created_at as createdAt"
        ])
        .execute();
    },
    projectMemberRole(projectId: string, userId: string) {
      return db
        .selectFrom("project_members")
        .where("project_id", "=", projectId)
        .where("user_id", "=", userId)
        .select("role")
        .executeTakeFirst();
    },
    async addProjectMember(projectId: string, userId: string, role: string, by: string, at: string) {
      await db
        .insertInto("project_members")
        .values({ project_id: projectId, user_id: userId, role, added_by: by, created_at: at })
        .onConflict((oc) => oc.columns(["project_id", "user_id"]).doUpdateSet({ role }))
        .execute();
    },
    async setProjectMemberRole(projectId: string, userId: string, role: string) {
      await db.updateTable("project_members").set({ role }).where("project_id", "=", projectId).where("user_id", "=", userId).execute();
    },
    async removeProjectMember(projectId: string, userId: string) {
      await db.deleteFrom("project_members").where("project_id", "=", projectId).where("user_id", "=", userId).execute();
    },
    /* The recycle bin: deleted projects of every team the user belongs to. */
    listDeletedForUser(userId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .leftJoin("users", "users.id", "projects.deleted_by")
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is not", null)
        .where((eb) =>
          eb.or([
            eb("team_members.role", "in", ["owner", "admin"]),
            eb("project_members.user_id", "=", userId)
          ])
        )
        .orderBy("projects.deleted_at", "desc")
        .selectAll("projects")
        .select("users.name as deleted_by_name")
        .execute();
    },
    /* One deleted project the user may restore or purge: team owners/admins,
       project managers and the project creator. */
    deletedProject(userId: string, projectId: string) {
      return db
        .selectFrom("projects")
        .innerJoin("team_members", "team_members.team_id", "projects.team_id")
        .leftJoin("project_members", (join) =>
          join.onRef("project_members.project_id", "=", "projects.id").onRef("project_members.user_id", "=", "team_members.user_id")
        )
        .where("projects.id", "=", projectId)
        .where("team_members.user_id", "=", userId)
        .where("projects.deleted_at", "is not", null)
        .where((eb) =>
          eb.or([
            eb("team_members.role", "in", ["owner", "admin"]),
            eb.and([eb("project_members.user_id", "=", userId), eb("project_members.role", "=", "manager")]),
            eb("projects.creator", "=", userId)
          ])
        )
        .selectAll("projects")
        .executeTakeFirst();
    },
    async restore(projectId: string, at: string) {
      await db
        .updateTable("projects")
        .set({ deleted_at: null, deleted_by: null, updated_at: at })
        .where("id", "=", projectId)
        .execute();
    },
    /* Permanent: foreign keys cascade to files, designs, versions, comments and
       shares. Notifications have no FK, so clean their dead links here too.
       The caller removes the blobs these rows pointed at. */
    expiredDeleted(cutoff: string) {
      return db
        .selectFrom("projects")
        .where("deleted_at", "is not", null)
        .where("deleted_at", "<=", cutoff)
        .select(["id", "name", "team_id", "deleted_at"])
        .execute();
    },
    async purge(projectId: string) {
      return db.transaction().execute(async (trx) => {
        await trx.deleteFrom("notifications").where("project_id", "=", projectId).execute();
        const result = await trx.deleteFrom("projects").where("id", "=", projectId).executeTakeFirst();
        return Number(result?.numDeletedRows || 0) > 0;
      });
    },
    async fileStats(projectId: string) {
      const row = await db
        .selectFrom("files")
        .where("project_id", "=", projectId)
        .select((eb) => [
          eb.fn.countAll<string>().as("files"),
          eb.fn.coalesce(eb.fn.sum<string>("boards"), eb.val(0)).as("boards"),
          eb.fn.max("created_at").as("last_file")
        ])
        .executeTakeFirst();
      return {
        files: Number(row?.files || 0),
        boards: Number(row?.boards || 0),
        lastFile: (row?.last_file as string | null) || null
      };
    }
  };
}
