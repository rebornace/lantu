import { bearerToken, fail, publicFile, publicProjectCanvas, requestMeta } from "../../http";
import { now } from "../../db";
import { buildZip, type ZipEntry } from "../../services/zip";
import { checkDelivery } from "../../services/delivery-check";
import { mineComponentCandidates } from "../../services/component-miner";
import { hasScope, tokenHash } from "../../services/access-tokens";
import { COVER_PRESETS } from "../../services/projects";
import type { AccessTokenRow, ProjectRow } from "../../types";
import type { Context } from "../../context";

/* Shared helpers for the v1 API route modules: token resolution, project and person access, and the delivery and
   component payloads several domains build on. */

export function createApiShared(ctx: Context) {
  const { projects, designs, comments, files, tokens, storage, events, components } = ctx;
  const lastAudit = new Map<string, number>();
  const AUDIT_WINDOW = 60000;

  function apiFile(row: Parameters<typeof publicFile>[0], projectId: string) {
    return Object.assign(publicFile(row), {
      contentPath: "/api/v1/projects/" + encodeURIComponent(projectId) + "/files/" + encodeURIComponent(row.id) + "/content"
    });
  }

  async function auditTokenUse(req: Parameters<typeof requestMeta>[0], token: AccessTokenRow, project: ProjectRow) {
    const at = Date.now();
    if (at - (lastAudit.get(token.id) || 0) < AUDIT_WINDOW) return;
    lastAudit.set(token.id, at);
    try {
      await events.record(token.user_id, "api.token.used", {
        project: project.id,
        tokenId: token.id,
        name: token.name,
        method: req.method,
        path: String(req.url || "").split("?")[0]
      }, now(), project.id, requestMeta(req));
    } catch (error) {
      /* An audit failure must not break the API call. */
    }
  }

  /* A token keeps the scopes it was created with, but it must not outlive the
     creator's access to the project. Team admins keep access; everyone else
     needs a current project role. */
  async function tokenAccess(row: AccessTokenRow, project: ProjectRow) {
    const access = await projects.access(row.user_id, project.id);
    if (!access) return null;
    const admin = access.teamRole === "owner" || access.teamRole === "admin";
    const role = access.projectRole || "";
    const creator = access.creator === row.user_id;
    return {
      read: admin || Boolean(role) || creator,
      write: admin || role === "manager" || role === "editor" || creator,
      manage: admin || role === "manager" || creator
    };
  }

  async function resolveToken(req: Parameters<typeof bearerToken>[0]): Promise<AccessTokenRow | null> {
    const raw = bearerToken(req);
    if (!raw.startsWith("ytk_")) return null;
    const row = await tokens.byHash(tokenHash(raw));
    if (!row || row.revoked_at) return null;
    if (row.expires_at && row.expires_at < now()) return null;
    return row;
  }

  async function resolvePluginToken(req: Parameters<typeof requestMeta>[0]) {
    const row = await resolveToken(req);
    if (!row || !row.project_id) return null;
    const project = await projects.byId(row.project_id);
    if (!project || project.deleted_at) return null;
    const access = await tokenAccess(row, project);
    if (!access || !access.read) return null;
    await tokens.touch(row.id, now());
    await auditTokenUse(req, row, project);
    return { token: row, project, access };
  }

  async function buildComponentInventory(projectId: string, projectName: string, teamId: string, designId?: string) {
    const confirmed = await components.sharedConfirmedKeys(teamId);
    const empty = {
      generatedAt: now(),
      project: { id: projectId, name: projectName },
      designId: designId || null,
      count: 0,
      components: [] as any[]
    };
    if (!confirmed.size) return empty;
    const loaded = await designs.loadForProjects([projectId]);
    if (!loaded.length) return empty;
    const mined = mineComponentCandidates(loaded.map((item) => ({
      projectId,
      projectName,
      designId: item.id,
      designName: item.name,
      body: item.body
    })));
    const sharedGroups = await components.listSharedGroups(teamId);
    const groupByMember = new Map<string, (typeof sharedGroups)[number]>();
    for (const group of sharedGroups) {
      for (const member of group.members) groupByMember.set(member, group);
    }
    const rows = new Map<string, any>();
    for (const candidate of mined.candidates) {
      if (!confirmed.has(candidate.key)) continue;
      if (designId && !(candidate.sources || []).some((source) => source.designId === designId)) continue;
      const group = groupByMember.get(candidate.key);
      const rowKey = group ? "group:" + group.key : "candidate:" + candidate.key;
      let row = rows.get(rowKey);
      if (!row) {
        row = {
          key: rowKey,
          name: group ? group.name : candidate.name,
          size: candidate.size,
          confidence: candidate.confidence,
          source: group ? (group.source || "manual") : null,
          members: [] as string[],
          occurrences: 0,
          tokens: { colors: [] as string[], fonts: [] as string[], radii: [] as string[], shadows: [] as string[] },
          variants: [] as Array<{ colors: string[]; fonts: string[]; count: number }>,
          sources: [] as any[]
        };
        rows.set(rowKey, row);
      }
      row.members.push(candidate.key);
      row.occurrences += Number(candidate.occurrences || 0);
      const rank: Record<string, number> = { high: 3, medium: 2, low: 1 };
      if ((rank[candidate.confidence] || 0) > (rank[row.confidence] || 0)) row.confidence = candidate.confidence;
      for (const kind of ["colors", "fonts", "radii", "shadows"] as const) {
        for (const value of candidate.tokens[kind] || []) {
          if (row.tokens[kind].indexOf(value) < 0) row.tokens[kind].push(value);
        }
      }
      for (const variant of candidate.variants || []) {
        const variantKey = JSON.stringify([variant.colors || [], variant.fonts || []]);
        const existing = row.variants.find((item: any) => JSON.stringify([item.colors, item.fonts]) === variantKey);
        if (existing) existing.count += Number(variant.count || 0);
        else row.variants.push({ colors: variant.colors || [], fonts: variant.fonts || [], count: Number(variant.count || 0) });
      }
      for (const source of candidate.sources || []) {
        if (source.projectId !== projectId) continue;
        if (designId && source.designId !== designId) continue;
        if (row.sources.some((item: any) => item.designId === source.designId && item.boardIndex === source.boardIndex && item.layerIndex === source.layerIndex)) continue;
        row.sources.push({
          designId: source.designId,
          designName: source.designName,
          boardIndex: source.boardIndex,
          boardName: source.boardName,
          layerIndex: source.layerIndex,
          layerName: source.layerName
        });
      }
    }
    const list = [...rows.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), "zh-CN"));
    return { ...empty, count: list.length, components: list };
  }

  function componentInventoryMarkdown(inventory: { project: { name: string }; designId: string | null; count: number; components: any[] }) {
    const cell = (value: unknown) => String(value == null ? "" : value).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
    const lines = ["# 组件清单", "", "项目：" + inventory.project.name];
    if (inventory.designId) lines.push("设计稿：" + inventory.designId);
    lines.push("", "共 " + inventory.count + " 个已确认组件。", "");
    if (!inventory.count) {
      lines.push("当前没有已确认组件。");
      return lines.join("\n");
    }
    lines.push("| 组件 | 尺寸 | 置信度 | 使用次数 | 颜色 | 字体 | 来源 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const component of inventory.components) {
      const size = component.size || {};
      const colors = (component.tokens && component.tokens.colors || []).slice(0, 4).join(" ");
      lines.push("| " + cell(component.name) + " | " + Number(size.w || 0) + " × " + Number(size.h || 0) + " | " +
        cell(component.confidence) + " | " + Number(component.occurrences || 0) + " | " + cell(colors) + " | " +
        cell((component.tokens && component.tokens.fonts || []).slice(0, 2).join(" ")) + " | " +
        Number((component.sources || []).length) + " |");
    }
    lines.push("");
    for (const component of inventory.components) {
      const tokens = component.tokens || {};
      lines.push("## " + component.name);
      lines.push("");
      lines.push("- 尺寸：" + Number(component.size && component.size.w || 0) + " × " + Number(component.size && component.size.h || 0));
      lines.push("- 置信度：" + component.confidence + (component.source ? " · " + component.source : ""));
      if (tokens.fonts && tokens.fonts.length) lines.push("- 字体：" + tokens.fonts.slice(0, 6).join("、"));
      if (tokens.radii && tokens.radii.length) lines.push("- 圆角：" + tokens.radii.slice(0, 6).join("、"));
      if (tokens.shadows && tokens.shadows.length) lines.push("- 阴影：" + tokens.shadows.slice(0, 4).join("；"));
      const sources = (component.sources || []).slice(0, 8);
      if (sources.length) {
        lines.push("- 来源：");
        sources.forEach((source: any) => {
          lines.push("  - " + cell(source.designName) + " / " + cell(source.boardName));
        });
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  async function buildDelivery(projectId: string, projectName: string, teamId: string, designId: string) {
    const design = await designs.load(projectId, designId) as any;
    if (!design) return null;
    const inventory = await buildComponentInventory(projectId, projectName, teamId, designId);
    const allComments = await comments.listByProject(projectId);
    const allFiles = await files.listByProject(projectId);
    const boards = (design.artboards || []).map((board: any, index: number) => ({
      index,
      name: board.name,
      width: board.width,
      height: board.height,
      background: board.background || "",
      layers: (board.layers || []).map((layer: any) => ({
        name: layer.name || "",
        kind: layer.kind || "",
        x: layer.x,
        y: layer.y,
        w: layer.w,
        h: layer.h,
        depth: layer.depth,
        opacity: layer.opacity == null ? 1 : layer.opacity,
        rotate: layer.rotate || 0,
        radius: layer.radius || 0,
        fill: layer.fill || null,
        gradient: layer.gradient || "",
        border: layer.border || null,
        shadow: layer.shadow || null,
        text: layer.text || null,
        slice: layer.slice || null,
        hasImage: Boolean(layer.src)
      }))
    }));
    return {
      design,
      delivery: {
        generatedAt: now(),
        project: { id: projectId, name: projectName },
        design: {
          id: design.id,
          name: design.name,
          fileName: design.fileName,
          format: design.format,
          parserVersion: design.parserVersion,
          warnings: design.warnings || ""
        },
        checklist: checkDelivery(design),
        boards,
        comments: allComments.filter((row) => !row.design_id || row.design_id === designId).map((row) => ({
          id: row.id,
          body: row.body,
          boardIndex: row.board_index,
          x: row.x,
          y: row.y,
          parentId: row.parent_id,
          resolvedAt: row.resolved_at,
          userName: (row as typeof row & { user_name?: string | null }).user_name || "",
          createdAt: row.created_at
        })),
        files: allFiles.map((row) => apiFile(row, projectId)),
        components: inventory.components,
        componentsCount: inventory.count
      },
      componentMarkdown: componentInventoryMarkdown(inventory)
    };
  }

  function safeName(value: unknown) {
    return String(value == null ? "file" : value).replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "file";
  }

  function dataUrlBytes(src: string) {
    const match = /^data:([^;]+);base64,(.*)$/s.exec(String(src || ""));
    if (!match) return null;
    const mime = match[1].toLowerCase();
    const ext = mime.indexOf("png") > -1 ? "png" :
      mime.indexOf("jpeg") > -1 || mime.indexOf("jpg") > -1 ? "jpg" :
        mime.indexOf("webp") > -1 ? "webp" : mime.indexOf("gif") > -1 ? "gif" : "bin";
    return { bytes: Buffer.from(match[2], "base64"), ext };
  }

  async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  /* One builder for both the token API and the signed-in UI export, so the ZIP
     contents stay identical whichever entry point is used. */
  async function buildDeliveryPackage(project: ProjectRow, designId: string, wantsFiles: boolean, wantsAssets: boolean) {
    const payload = await buildDelivery(project.id, project.name, project.team_id, designId);
    if (!payload) return null;
    const entries: ZipEntry[] = [
      { name: "design.json", data: Buffer.from(JSON.stringify(payload.design, null, 2), "utf8") },
      { name: "delivery.json", data: Buffer.from(JSON.stringify(payload.delivery, null, 2), "utf8") },
      { name: "checklist.json", data: Buffer.from(JSON.stringify(payload.delivery.checklist, null, 2), "utf8") },
      {
        name: "components.json",
        data: Buffer.from(JSON.stringify({
          generatedAt: payload.delivery.generatedAt,
          project: payload.delivery.project,
          designId: payload.delivery.design.id,
          count: payload.delivery.componentsCount,
          components: payload.delivery.components
        }, null, 2), "utf8")
      },
      { name: "components.md", data: Buffer.from(payload.componentMarkdown, "utf8") }
    ];
    let assets = 0;
    if (wantsAssets) {
      (payload.design.artboards || []).forEach((board: any, boardIndex: number) => {
        (board.layers || []).forEach((layer: any, layerIndex: number) => {
          const decoded = dataUrlBytes(layer.src);
          if (!decoded) return;
          const name = "assets/" + safeName(board.name || "board-" + boardIndex) + "-" + safeName(layer.name || "layer-" + layerIndex) + "." + decoded.ext;
          entries.push({ name, data: decoded.bytes });
          assets += 1;
        });
      });
    }
    let fileCount = 0;
    if (wantsFiles) {
      const rows = await files.listByProject(project.id);
      for (const row of rows) {
        const bytes = await readStream(storage.createReadStream(row.storage_key));
        entries.push({ name: "files/" + safeName(row.name), data: bytes });
        fileCount += 1;
      }
    }
    entries.push({
      name: "manifest.json",
      data: Buffer.from(JSON.stringify({
        generatedAt: now(),
        project: payload.delivery.project,
        design: payload.delivery.design,
        boards: payload.delivery.boards.length,
        comments: payload.delivery.comments.length,
        assets,
        files: fileCount,
        checklist: {
          ok: payload.delivery.checklist.ok,
          errors: payload.delivery.checklist.totals.errors,
          warnings: payload.delivery.checklist.totals.warnings
        }
      }, null, 2), "utf8")
    });
    return { zip: buildZip(entries), fileName: safeName(payload.delivery.design.name || "design") + "-delivery.zip" };
  }

  async function projectFor(req: Parameters<typeof bearerToken>[0], reply: Parameters<typeof fail>[0], id: string, download = false, write = false, manage = false) {
    const token = await resolveToken(req);
    if (!token) {
      fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      return null;
    }
    if (token.project_id && token.project_id !== id) {
      fail(reply, 404, "项目不存在或 Token 不属于该项目", "not_found");
      return null;
    }
    const project = await projects.byId(id);
    if (!project || project.deleted_at) {
      fail(reply, 404, "项目不存在或 Token 不属于该项目", "not_found");
      return null;
    }
    const access = await tokenAccess(token, project);
    if (!access || !access.read) {
      if (token.project_id) {
        fail(reply, 401, "API Token 无效或已过期", "unauthorized");
        return null;
      }
      fail(reply, 404, "项目不存在或没有权限", "not_found");
      return null;
    }
    if (!hasScope(token, "read")) {
      fail(reply, 403, "这个 Token 没有读取权限", "forbidden");
      return null;
    }
    if (download && !hasScope(token, "download")) {
      fail(reply, 403, "这个 Token 没有下载权限", "forbidden");
      return null;
    }
    if (write && !hasScope(token, "write")) {
      fail(reply, 403, "这个 Token 没有写入权限", "forbidden");
      return null;
    }
    if (manage && !hasScope(token, "manage")) {
      fail(reply, 403, "这个 Token 没有项目管理权限", "forbidden");
      return null;
    }
    if (write && !access.write) {
      fail(reply, 403, "Token 所属账号已经没有写入权限", "forbidden");
      return null;
    }
    if (manage && !access.manage) {
      fail(reply, 403, "Token 所属账号已经没有项目管理权限", "forbidden");
      return null;
    }
    await tokens.touch(token.id, now());
    await auditTokenUse(req, token, project);
    return { token, project, access };
  }

  /* Some things belong to a person rather than to one project: making projects, the bin, search. A token made
     for one project cannot do them. */
  async function personToken(
    req: Parameters<typeof bearerToken>[0],
    reply: Parameters<typeof fail>[0],
    scope: "read" | "write" | "manage" | "team" = "read"
  ) {
    const token = await resolveToken(req);
    if (!token) {
      fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      return null;
    }
    if (token.project_id) {
      fail(reply, 403, "这个 Token 属于某个项目，做这件事需要账号级的 Token", "project_token");
      return null;
    }
    if (!hasScope(token, scope)) {
      fail(reply, 403, "这个 Token 没有" + ({ read: "读取", write: "写入", manage: "项目管理", team: "团队管理" } as const)[scope] + "权限", "forbidden");
      return null;
    }
    await tokens.touch(token.id, now());
    return token;
  }

  /* A project as the API shows it: what it is called, where it sits, and its canvas (the groups its designs
     are sorted into). The cover is a name when it is one of the presets and "custom" for an uploaded picture,
     which can be large. */
  function apiProject(row: ProjectRow) {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      folder: row.folder,
      teamId: row.team_id,
      category: row.category || "mobile",
      cover: COVER_PRESETS.includes(row.cover) ? row.cover : "custom",
      approvalEnabled: row.approval_enabled === 1,
      canvas: publicProjectCanvas(row.canvas_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  async function tokenActor(token: AccessTokenRow) {
    const user = await ctx.users.byId(token.user_id);
    return { id: token.user_id, name: user ? user.name : "" };
  }

  return {
    tokenActor,
    apiFile,
    auditTokenUse,
    tokenAccess,
    resolveToken,
    resolvePluginToken,
    buildComponentInventory,
    componentInventoryMarkdown,
    buildDelivery,
    safeName,
    dataUrlBytes,
    readStream,
    buildDeliveryPackage,
    projectFor,
    personToken,
    apiProject
  };
}

export type ApiShared = ReturnType<typeof createApiShared>;
