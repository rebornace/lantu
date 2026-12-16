import crypto from "node:crypto";
import type { Db } from "../db";

/* Materialized component snapshots, keyed by the accessible project set plus
   design revisions. The payload is already gzipped JSON; the route owns the
   candidate schema. */
export function componentsRepo(db: Db) {
  return {
    async get(scopeKey: string) {
      const row = await db
        .selectFrom("component_snapshots")
        .where("scope_key", "=", scopeKey)
        .select(["scope_key", "payload", "generated_at", "expires_at"])
        .executeTakeFirst();
      return row || null;
    },
    async put(scopeKey: string, payload: Buffer, generatedAt: string, expiresAt: number) {
      await db
        .insertInto("component_snapshots")
        .values({
          scope_key: scopeKey,
          payload,
          generated_at: generatedAt,
          expires_at: expiresAt
        })
        .onConflict((oc) => oc.column("scope_key").doUpdateSet({
          payload,
          generated_at: generatedAt,
          expires_at: expiresAt
        }))
        .execute();
    },
    async pruneExpired(at: number) {
      await db
        .deleteFrom("component_snapshots")
        .where("expires_at", "<=", at)
        .execute();
    },
    async ignoredKeys(userId: string): Promise<Set<string>> {
      const rows = await db
        .selectFrom("component_feedback")
        .where("user_id", "=", userId)
        .where("ignored", "=", 1)
        .select("candidate_key")
        .execute();
      return new Set(rows.map((row) => row.candidate_key));
    },
    async setIgnored(userId: string, candidateKey: string, ignored: boolean, at: string) {
      if (!ignored) {
        await db
          .deleteFrom("component_feedback")
          .where("user_id", "=", userId)
          .where("candidate_key", "=", candidateKey)
          .execute();
        return;
      }
      /* Ignore is personal: it hides the candidate for this user only and
         never changes the team's shared confirmation or grouping. */
      await db
        .insertInto("component_feedback")
        .values({
          user_id: userId,
          candidate_key: candidateKey,
          ignored: 1,
          created_at: at
        })
        .onConflict((oc) => oc.columns(["user_id", "candidate_key"]).doUpdateSet({
          ignored: 1,
          created_at: at
        }))
        .execute();
    },
    async sharedConfirmedKeys(scopeKey: string): Promise<Set<string>> {
      const rows = await db
        .selectFrom("component_shared_confirmations")
        .where("scope_key", "=", scopeKey)
        .select("candidate_key")
        .execute();
      return new Set(rows.map((row) => row.candidate_key));
    },
    async setSharedConfirmed(scopeKey: string, candidateKey: string, confirmed: boolean, userId: string, at: string) {
      if (!confirmed) {
        await db
          .deleteFrom("component_shared_confirmations")
          .where("scope_key", "=", scopeKey)
          .where("candidate_key", "=", candidateKey)
          .execute();
        return;
      }
      await db
        .insertInto("component_shared_confirmations")
        .values({
          scope_key: scopeKey,
          candidate_key: candidateKey,
          updated_by: userId,
          created_at: at
        })
        .onConflict((oc) => oc.columns(["scope_key", "candidate_key"]).doUpdateSet({
          updated_by: userId,
          created_at: at
        }))
        .execute();
    },
    async listSharedGroups(scopeKey: string) {
      const groups = await db
        .selectFrom("component_shared_groups")
        .where("scope_key", "=", scopeKey)
        .select(["group_key", "name", "source", "created_at", "updated_at"])
        .orderBy("created_at", "asc")
        .execute();
      if (!groups.length) return [];
      const members = await db
        .selectFrom("component_shared_group_members")
        .where("scope_key", "=", scopeKey)
        .select(["group_key", "candidate_key"])
        .execute();
      const byGroup = new Map<string, string[]>();
      for (const member of members) {
        const list = byGroup.get(member.group_key) || [];
        list.push(member.candidate_key);
        byGroup.set(member.group_key, list);
      }
      return groups.map((group) => ({
        key: group.group_key,
        name: group.name,
        source: group.source,
        members: byGroup.get(group.group_key) || [],
        createdAt: group.created_at,
        updatedAt: group.updated_at
      }));
    },
    /* Merge the selected candidates into one team-visible group. Selecting a
       candidate that already has a group absorbs the whole group. Nothing here
       touches mined candidates. */
    async saveSharedGroup(scopeKey: string, keys: string[], name: string, userId: string, at: string, source: "manual" | "auto" = "manual") {
      const unique = [...new Set(keys)];
      const existing = await db
        .selectFrom("component_shared_group_members")
        .where("scope_key", "=", scopeKey)
        .where("candidate_key", "in", unique)
        .select("group_key")
        .execute();
      const existingGroups = [...new Set(existing.map((row) => row.group_key))];
      const all = new Set(unique);
      if (existingGroups.length) {
        const rows = await db
          .selectFrom("component_shared_group_members")
          .where("scope_key", "=", scopeKey)
          .where("group_key", "in", existingGroups)
          .select("candidate_key")
          .execute();
        for (const row of rows) all.add(row.candidate_key);
      }
      const groupKey = existingGroups[0] || "grp:" + crypto.randomBytes(8).toString("hex");
      const groupName = name || "未命名组件";
      await db
        .deleteFrom("component_shared_group_members")
        .where("scope_key", "=", scopeKey)
        .where("candidate_key", "in", [...all])
        .execute();
      if (existingGroups.length) {
        const remaining = await db
          .selectFrom("component_shared_group_members")
          .where("scope_key", "=", scopeKey)
          .where("group_key", "in", existingGroups)
          .select("group_key")
          .groupBy("group_key")
          .execute();
        const keep = new Set(remaining.map((row) => row.group_key));
        const empty = existingGroups.filter((key) => !keep.has(key) && key !== groupKey);
        if (empty.length) {
          await db
            .deleteFrom("component_shared_groups")
            .where("scope_key", "=", scopeKey)
            .where("group_key", "in", empty)
            .execute();
        }
      }
      await db
        .insertInto("component_shared_groups")
        .values({
          scope_key: scopeKey,
          group_key: groupKey,
          name: groupName,
          updated_by: userId,
          source,
          created_at: at,
          updated_at: at
        })
        .onConflict((oc) => oc.columns(["scope_key", "group_key"]).doUpdateSet({
          name: groupName,
          updated_by: userId,
          source,
          updated_at: at
        }))
        .execute();
      const rows = [...all].map((candidateKey) => ({
        scope_key: scopeKey,
        group_key: groupKey,
        candidate_key: candidateKey,
        created_at: at
      }));
      if (rows.length) {
        await db.insertInto("component_shared_group_members").values(rows).execute();
      }
      return {
        key: groupKey,
        name: groupName,
        source,
        members: [...all],
        createdAt: at,
        updatedAt: at
      };
    },
    async deleteSharedGroup(scopeKey: string, groupKey: string) {
      await db
        .deleteFrom("component_shared_group_members")
        .where("scope_key", "=", scopeKey)
        .where("group_key", "=", groupKey)
        .execute();
      await db
        .deleteFrom("component_shared_groups")
        .where("scope_key", "=", scopeKey)
        .where("group_key", "=", groupKey)
        .execute();
    },
    async aiNames(scopeKey: string): Promise<Map<string, string>> {
      const rows = await db
        .selectFrom("component_ai_names")
        .where("scope_key", "=", scopeKey)
        .select(["candidate_key", "name"])
        .execute();
      return new Map(rows.map((row) => [row.candidate_key, row.name]));
    },
    async setAiNames(scopeKey: string, entries: Array<{ key: string; name: string }>, at: string) {
      for (const entry of entries) {
        await db
          .insertInto("component_ai_names")
          .values({
            scope_key: scopeKey,
            candidate_key: entry.key,
            name: entry.name,
            created_at: at
          })
          .onConflict((oc) => oc.columns(["scope_key", "candidate_key"]).doUpdateSet({
            name: entry.name,
            created_at: at
          }))
          .execute();
      }
    },
    async listCodeMaps(scopeKey: string) {
      return db
        .selectFrom("component_code_maps")
        .where("scope_key", "=", scopeKey)
        .selectAll()
        .orderBy("component_name", "asc")
        .execute();
    },
    async getCodeMap(scopeKey: string, structureHash: string) {
      return await db
        .selectFrom("component_code_maps")
        .where("scope_key", "=", scopeKey)
        .where("structure_hash", "=", structureHash)
        .selectAll()
        .executeTakeFirst() || null;
    },
    async putCodeMap(scopeKey: string, row: {
      structureHash: string;
      candidateKey: string | null;
      componentName: string;
      figmaUrl: string | null;
      targets: string;
      props: string;
      codeConnect: string;
      updatedBy: string;
      at: string;
    }) {
      await db
        .insertInto("component_code_maps")
        .values({
          scope_key: scopeKey,
          structure_hash: row.structureHash,
          candidate_key: row.candidateKey,
          component_name: row.componentName,
          figma_url: row.figmaUrl,
          targets: row.targets,
          props: row.props,
          code_connect: row.codeConnect,
          updated_by: row.updatedBy,
          created_at: row.at,
          updated_at: row.at
        })
        .onConflict((oc) => oc.columns(["scope_key", "structure_hash"]).doUpdateSet({
          candidate_key: row.candidateKey,
          component_name: row.componentName,
          figma_url: row.figmaUrl,
          targets: row.targets,
          props: row.props,
          code_connect: row.codeConnect,
          updated_by: row.updatedBy,
          updated_at: row.at
        }))
        .execute();
    },
    async deleteCodeMap(scopeKey: string, structureHash: string) {
      await db
        .deleteFrom("component_code_maps")
        .where("scope_key", "=", scopeKey)
        .where("structure_hash", "=", structureHash)
        .execute();
    }
  };
}
