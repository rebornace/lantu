import path from "node:path";
import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import { bearerToken, decodeHeader, fail, publicComment, publicEvent, publicFile, publicOrigin, publicProjectCanvas, requestMeta } from "../http";
import { now, uid } from "../db";
import { buildZip, type ZipEntry } from "../services/zip";
import { SliceError } from "../services/slices";
import { checkDelivery } from "../services/delivery-check";
import { mineComponentCandidates } from "../services/component-miner";
import { hasScope, OAUTH_SCOPES, parseScopes, PROJECT_SCOPES, tokenHash } from "../services/access-tokens";
import { WebhookError } from "../services/webhooks";
import { COVER_PRESETS, parseProjectCanvas } from "../services/projects";
import { grantedScopes, publicToken } from "../services/tokens";
import { TEAM_RANK } from "../services/folders";
import { TRASH_RETENTION_DAYS } from "../services/project-purge";
import { BASE64_MAX_BYTES } from "../services/files";
import type { AccessTokenRow, ProjectRow } from "../types";
import type { SpooledUpload } from "../services/upload-spool";
import type { Context } from "../context";

/* Project API for the CLI, CI, OAuth clients and MCP. Access tokens are hashed
   in the database; the raw token is only returned when it is issued. */

export function apiRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, projects, designs, comments, files, shares, tokens, storage, slices, events, components } = ctx;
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

  function designIdOf(body: unknown): string {
    const raw = body && typeof body === "object" ? String((body as any).id || (body as any).designId || "") : "";
    const id = raw.trim().slice(0, 120);
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) {
      throw new SliceError(400, "设计稿 id 只能包含字母、数字、点、下划线、冒号和连字符", "bad_design");
    }
    return id;
  }

  function designImport(body: unknown) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new SliceError(400, "设计稿内容必须是 JSON 对象", "bad_design");
    }
    const record = body as Record<string, unknown>;
    const artboards = Array.isArray(record.artboards) ? record.artboards : [];
    if (!artboards.length) throw new SliceError(400, "设计稿至少需要一张画板", "bad_design");
    if (artboards.length > 2000) throw new SliceError(400, "画板数量超过 2000", "bad_design");
    let layers = 0;
    for (const board of artboards) {
      if (!board || typeof board !== "object" || Array.isArray(board)) {
        throw new SliceError(400, "画板必须是 JSON 对象", "bad_design");
      }
      const width = Number((board as { width?: unknown }).width);
      const height = Number((board as { height?: unknown }).height);
      if (!(width > 0) || !(height > 0)) throw new SliceError(400, "画板尺寸无效", "bad_design");
      const list = (board as { layers?: unknown }).layers;
      layers += Array.isArray(list) ? list.length : 0;
    }
    if (layers > 200000) throw new SliceError(400, "图层数量超过 200000", "bad_design");
    return { record, artboards, layers };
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

  async function importDesignFor(
    project: ProjectRow,
    token: AccessTokenRow,
    body: unknown,
    req: Parameters<typeof requestMeta>[0],
    reply: Parameters<typeof fail>[0],
    by: string,
    source: "api" | "figma" | "xd"
  ) {
    const designId = designIdOf(body);
    const { record, artboards, layers } = designImport(body);
    const meta = await designs.save(project.id, null, {
      id: designId,
      name: String(record.name || designId).slice(0, 200),
      format: String(record.format || "unknown").slice(0, 24),
      parserVersion: Number(record.parserVersion || 0) || 0,
      artboards: artboards.length,
      layers,
      body: { ...record, id: designId, projectId: project.id }
    }, now());
    await events.record(token.user_id, "api.design.imported", {
      project: project.id,
      id: designId,
      name: meta.name,
      artboards: meta.artboards,
      layers: meta.layers,
      source
    }, now(), project.id, requestMeta(req));
    try {
      const members = await ctx.teams.members(project.team_id);
      await ctx.notifier.notify(members.map((member) => member.userId), {
        kind: "design.saved",
        projectId: project.id,
        designId,
        payload: { projectName: project.name, name: meta.name, layers: meta.layers, by },
        exceptUserId: token.user_id
      });
    } catch (error) {
      /* The import is already saved; a notification failure must not undo it. */
    }
    void ctx.webhook.emit({ id: project.id, name: project.name, teamId: project.team_id }, "design.saved", {
      designId,
      name: meta.name,
      layers: meta.layers,
      by,
      source
    });
    return reply.code(201).send({ design: meta });
  }

  /* Internal to the headless renderer: a one-time random token exchanges for
     the design JSON the render page draws. It is never exposed by the CLI. */
  app.get<{ Querystring: { token?: string } }>("/api/render/design", async (req, reply) => {
    const design = ctx.renderer.takeToken(String(req.query.token || ""));
    if (!design) return fail(reply, 404, "渲染 token 无效或已过期", "not_found");
    return reply.header("cache-control", "no-store").send(design);
  });

  /* Figma plugin: a dedicated, cookie-free endpoint with CORS for the plugin
     iframe. It only accepts a Bearer token and never falls back to yt_session. */
  app.get("/api/plugin/token", async (req, reply) => {
    const found = await resolvePluginToken(req);
    if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    return reply.header("cache-control", "no-store").send({
      token: {
        name: found.token.name,
        scopes: parseScopes(found.token.scopes),
        expiresAt: found.token.expires_at
      },
      project: { id: found.project.id, name: found.project.name }
    });
  });

  app.get("/api/plugin/designs", async (req, reply) => {
    const found = await resolvePluginToken(req);
    if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    return reply.header("cache-control", "no-store").send({ designs: await designs.listMeta(found.project.id) });
  });

  app.post<{ Body: Record<string, unknown> }>(
    "/api/plugin/designs",
    { bodyLimit: ctx.config.maxDesignBytes },
    async (req, reply) => {
      const found = await resolvePluginToken(req);
      if (!found) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      if (!hasScope(found.token, "write")) {
        return fail(reply, 403, "这个 Token 没有写入权限", "forbidden");
      }
      if (!found.access.write) {
        return fail(reply, 403, "Token 所属账号已经没有写入权限", "forbidden");
      }
      try {
        const source = String((req.body && (req.body as Record<string, unknown>).source) || "figma-plugin");
        const xd = source === "xd-plugin";
        return await importDesignFor(found.project, found.token, req.body, req, reply, xd ? "XD 插件" : "Figma 插件", xd ? "xd" : "figma");
      } catch (error) {
        if (error instanceof SliceError) return fail(reply, error.status, error.message, error.code);
        throw error;
      }
    }
  );

  app.get("/api/v1/openapi.json", async (_req, reply) => {
    /* path parameters of the routes below, named once */
    const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
    const designIdParam = { name: "designId", in: "path", required: true, schema: { type: "string" } };
    const tokenIdParam = { name: "tokenId", in: "path", required: true, schema: { type: "string" } };
    const folderIdParam = { name: "folderId", in: "path", required: true, schema: { type: "string" } };
    const fileIdParam = { name: "fileId", in: "path", required: true, schema: { type: "string" } };
    const teamIdParam = { name: "teamId", in: "path", required: true, schema: { type: "string" } };
    const userIdParam = { name: "userId", in: "path", required: true, schema: { type: "string" } };
    const groupIdParam = { name: "groupId", in: "path", required: true, schema: { type: "string" } };
    const inviteIdParam = { name: "inviteId", in: "path", required: true, schema: { type: "string" } };
    const linkIdParam = { name: "linkId", in: "path", required: true, schema: { type: "string" } };
    const requestIdParam = { name: "requestId", in: "path", required: true, schema: { type: "string" } };
    const joinTokenParam = { name: "token", in: "path", required: true, schema: { type: "string" } };
    const query = (name: string, description?: string) => ({ name, in: "query", schema: { type: "string" }, description });
    const json = (schema: Record<string, unknown>) => ({ required: true, content: { "application/json": { schema } } });
    return reply.header("cache-control", "public, max-age=300").send({
      openapi: "3.0.3",
      info: {
        title: "蓝兔 API",
        version: "1.0.0",
        description: "API Token 带权限范围（read / download / write / manage / team）。项目级 Token 只管一个项目；账号级 Token 还能列出和新建项目、管理文件夹、查看回收站与搜索，以及管理团队（成员、用户组、邀请链接、加入申请、访问矩阵与审计；改动团队需要 team 权限）。write 可导入/覆盖设计稿，manage 可改项目设置、分享、Token 与 Webhook。"
      },
      servers: [{ url: "/" }],
      security: [{ bearerAuth: [] }],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "ytk_..." }
        }
      },
      paths: {
        "/api/v1/token": { get: { summary: "当前 Token 与项目", responses: { "200": { description: "Token 元数据与项目" }, "401": { description: "Token 无效" } } } },
        "/api/v1/tokens": {
          get: { summary: "账号级 Token：自己的个人 Token 和授权给 OAuth 客户端的 Token，不带令牌本身（账号级 Token）", responses: { "200": { description: "Token 列表" }, "403": { description: "Token 属于某个项目" } } },
          post: { summary: "创建账号级 Token（账号级 Token，需 manage 权限）；能操作 Token 所属账号可打开的全部项目，权限不能超过创建它的 Token", requestBody: json({ type: "object", properties: { name: { type: "string" }, scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage", "team"] } }, expiresInDays: { type: "integer" } } }), responses: { "201": { description: "record 和 token；token 只在这一刻出现" }, "403": { description: "Token 属于某个项目，或要授予自己没有的权限" } } }
        },
        "/api/v1/tokens/{tokenId}": { delete: { summary: "撤销账号级 Token（账号级 Token，需 manage 权限）；项目的 Token 在项目里撤销", parameters: [tokenIdParam], responses: { "200": { description: "已撤销" }, "404": { description: "Token 不存在" } } } },
        "/api/v1/projects": {
          get: { summary: "项目列表：项目级 Token 只有它所属的那一个，账号级 Token 是能打开的全部", responses: { "200": { description: "项目列表" }, "401": { description: "Token 无效" } } },
          post: { summary: "新建项目（账号级 Token，需 manage 权限）；Token 所属账号成为项目管理员", requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" }, folder: { type: "string", description: "文件夹 id；all 或不填为未分类" }, category: { type: "string", enum: ["mobile", "web"] }, cover: { type: "string", description: "预设 phone / web / system / brand / flow / doc / folder，或 PNG、JPEG、WebP 的 data URL" }, canvas: { type: "object", description: "画布分组、设计稿归属、元素与交互原型" }, teamId: { type: "string", description: "建在那个团队；不填为自己的团队" } } }), responses: { "201": { description: "新项目" }, "400": { description: "名称为空、封面或画布无效" }, "403": { description: "Token 属于某个项目、没有管理权限，或不能在那个团队建项目" } } }
        },
        "/api/v1/projects/{id}": {
          get: { summary: "项目详情：名称、所在文件夹与团队、评论验收是否开启、画布分组", parameters: [idParam], responses: { "200": { description: "项目" }, "404": { description: "项目不存在或 Token 不属于它" } } },
          patch: { summary: "修改项目（需 manage 权限）：名称、文件夹、类别、封面、评论验收、画布", parameters: [idParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, folder: { type: "string" }, category: { type: "string", enum: ["mobile", "web"] }, cover: { type: "string" }, approvalEnabled: { type: "boolean", description: "开启后评论可以指定验收人并通过" }, canvas: { type: "object" } } }), responses: { "200": { description: "修改后的项目" }, "400": { description: "封面或画布无效" }, "403": { description: "没有管理权限" }, "404": { description: "项目不存在或 Token 不属于它" } } },
          delete: { summary: "把项目移进回收站（需 manage 权限）；retentionDays 天内可从 /api/v1/trash 恢复", parameters: [idParam], responses: { "200": { description: "已移进回收站" }, "403": { description: "没有管理权限" }, "404": { description: "项目不存在或 Token 不属于它" } } }
        },
        "/api/v1/projects/{id}/members": {
          get: { summary: "项目成员与角色，以及当前账号的角色和是否可管理", parameters: [idParam], responses: { "200": { description: "{ members, me }" }, "404": { description: "项目不存在或没有权限" } } },
          post: { summary: "添加项目成员（需 manage 权限）：已有账号直接加入，须先是团队成员；项目创建者保留 manager", parameters: [idParam], requestBody: json({ type: "object", properties: { userId: { type: "string" }, account: { type: "string", description: "邮箱、手机号或账号；与 userId 二选一" }, role: { type: "string", enum: ["manager", "editor", "viewer"], description: "默认 viewer" } } }), responses: { "201": { description: "成员" }, "400": { description: "对方还不是团队成员" }, "403": { description: "没有管理权限，或不能降低创建者角色" }, "404": { description: "账号还没注册" } } }
        },
        "/api/v1/projects/{id}/members/batch": {
          post: { summary: "批量添加项目成员（需 manage 权限）；跳过创建者与非团队成员", parameters: [idParam], requestBody: json({ type: "object", properties: { userIds: { type: "array", items: { type: "string" } }, role: { type: "string", enum: ["manager", "editor", "viewer"] } } }), responses: { "200": { description: "{ ok, added, skipped, role }" }, "400": { description: "没有选择成员" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/members/remove": {
          post: { summary: "批量移出项目成员（需 manage 权限）；跳过创建者与非成员", parameters: [idParam], requestBody: json({ type: "object", properties: { userIds: { type: "array", items: { type: "string" } } } }), responses: { "200": { description: "{ ok, removed, skipped }" }, "400": { description: "没有选择成员" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/members/{userId}": {
          patch: { summary: "修改项目成员角色（需 manage 权限）；创建者必须保留 manager", parameters: [idParam, userIdParam], requestBody: json({ type: "object", required: ["role"], properties: { role: { type: "string", enum: ["manager", "editor", "viewer"] } } }), responses: { "200": { description: "{ ok, role }" }, "400": { description: "角色无效" }, "403": { description: "没有管理权限或不能降低创建者角色" }, "404": { description: "不是项目成员" } } },
          delete: { summary: "移出项目成员；移出他人需 manage 权限，自己离开需 write 权限；创建者不可移除", parameters: [idParam, userIdParam], responses: { "200": { description: "{ ok }" }, "403": { description: "权限不足或不能移除创建者" }, "404": { description: "不是项目成员" } } }
        },
        "/api/v1/folders": {
          get: { summary: "团队的文件夹，各带里面的项目数（账号级 Token）", parameters: [{ name: "teamId", in: "query", schema: { type: "string" }, description: "不填为自己的第一个团队" }], responses: { "200": { description: "团队与文件夹列表" }, "403": { description: "Token 属于某个项目" }, "404": { description: "团队不存在或没有权限" } } },
          post: { summary: "新建文件夹（账号级 Token，需 write 权限）；团队成员及以上", requestBody: json({ type: "object", properties: { name: { type: "string" }, parentId: { type: "string", description: "上级文件夹；不填为顶层" }, teamId: { type: "string", description: "不填为自己的第一个团队" } } }), responses: { "201": { description: "新文件夹" }, "400": { description: "名称为空，或上级文件夹不存在、不属于这个团队、是它自己或它的下级" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "团队不存在或没有权限" } } }
        },
        "/api/v1/folders/{folderId}": {
          patch: { summary: "重命名或移动文件夹（账号级 Token，需 write 权限）", parameters: [folderIdParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, parentId: { type: "string", description: "新的上级；空字符串为顶层" } } }), responses: { "200": { description: "修改后的文件夹" }, "400": { description: "名称为空，或不能移到那里" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "文件夹不存在" } } },
          delete: { summary: "删除文件夹（账号级 Token，需 write 权限）；里面的项目和子文件夹上移一层，不删除任何项目", parameters: [folderIdParam], responses: { "200": { description: "已删除" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "文件夹不存在" } } }
        },
        "/api/v1/trash": { get: { summary: "回收站：被删除的项目、谁删的、还剩几天（账号级 Token）；超过 30 天的会被清掉", responses: { "200": { description: "项目列表与保留天数" }, "403": { description: "Token 属于某个项目" } } } },
        "/api/v1/trash/{id}/restore": { post: { summary: "从回收站恢复项目（账号级 Token，需 manage 权限）", parameters: [idParam], responses: { "200": { description: "恢复后的项目" }, "404": { description: "回收站里没有这个项目" } } } },
        "/api/v1/trash/{id}": { delete: { summary: "彻底删除回收站里的项目，文件一并删除，不可恢复（账号级 Token，需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除，带删掉的文件数" }, "404": { description: "回收站里没有这个项目" } } } },
        "/api/v1/search": { get: { summary: "搜索：项目名，设计稿的名、画板、图层、文字和颜色，结果带命中的行；项目 Token 只搜它所属的项目，账号级 Token 搜能打开的全部项目", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }, { name: "projectId", in: "query", schema: { type: "string" }, description: "只搜这个项目" }, { name: "teamId", in: "query", schema: { type: "string" }, description: "账号级 Token：只搜这个团队" }, { name: "starred", in: "query", schema: { type: "string" }, description: "账号级 Token：1 时只搜收藏的项目" }, { name: "limit", in: "query", schema: { type: "integer" }, description: "设计稿每页条数，默认 20，最大 50" }, { name: "offset", in: "query", schema: { type: "integer" } }, { name: "projectLimit", in: "query", schema: { type: "integer" }, description: "账号级 Token：默认 8，最大 50" }, { name: "projectOffset", in: "query", schema: { type: "integer" } }], responses: { "200": { description: "设计稿的命中带命中的行与 designHasMore；账号级 Token 另有项目的命中与分页" }, "404": { description: "项目 Token 指定了别的项目" } } } },
        "/api/v1/resources": { get: { summary: "团队资源：跨项目汇总的真实颜色、字体、圆角、阴影与来源（账号级 Token）；按设计和修订缓存", parameters: [{ name: "teamId", in: "query", schema: { type: "string" } }], responses: { "200": { description: "tokens、项目与生成时间，带 cached" }, "403": { description: "Token 属于某个项目" } } } },
        "/api/v1/projects/{id}/copy": { post: { summary: "复制项目为模板（需 write 权限）：复制设计稿，默认连原始文件；评论、版本、分享、Token、Webhook 与收藏不带走", parameters: [idParam], requestBody: json({ type: "object", properties: { name: { type: "string", description: "不填为「原名 副本」" }, includeFiles: { type: "boolean" }, includeMembers: { type: "boolean", description: "默认不带入成员，只有复制者" } } }), responses: { "201": { description: "新项目与复制的设计稿、文件数" }, "403": { description: "没有写入权限" }, "404": { description: "项目不存在或 Token 不属于它" } } } },
        "/api/v1/projects/{id}/star": {
          put: { summary: "收藏项目（只影响 Token 所属账号的收藏）", parameters: [idParam], responses: { "200": { description: "已收藏" } } },
          delete: { summary: "取消收藏", parameters: [idParam], responses: { "200": { description: "已取消" } } }
        },
        "/api/v1/projects/{id}/components": { get: { summary: "项目已确认组件清单（名称、尺寸、token、变体、来源）", parameters: [idParam], responses: { "200": { description: "组件清单" } } } },
        "/api/v1/projects/{id}/designs": {
          post: { summary: "导入/覆盖设计稿（需 write 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", description: "id、name、format、parserVersion、artboards；覆盖时自动归档旧版本" } } } }, responses: { "201": { description: "已保存" }, "400": { description: "设计稿格式无效" }, "403": { description: "没有写入权限" } } },
          get: { summary: "设计稿列表", parameters: [idParam], responses: { "200": { description: "设计稿元数据" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}": {
          get: { summary: "完整设计稿 JSON", parameters: [idParam, designIdParam], responses: { "200": { description: "设计稿" }, "404": { description: "设计稿不存在" } } },
          delete: { summary: "删除设计稿（需 write 权限）；历史版本一并删除", parameters: [idParam, designIdParam], responses: { "200": { description: "{ ok, removed }" }, "403": { description: "没有写入权限" } } }
        },
        "/api/v1/projects/{id}/audit": {
          get: { summary: "项目访问审计（项目管理员）：谁打开、下载、分享、修改过；可按 actor、kind、from、to 过滤", parameters: [idParam, query("actor"), query("kind"), query("from"), query("to"), query("limit", "默认 50，最大 500"), query("offset")], responses: { "200": { description: "事件、可选的成员、总数与分页" }, "403": { description: "不是项目管理员" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/delivery": { get: { summary: "交付用标注 JSON（含交付检查 checklist：颜色/字体/切图/标注缺口）", parameters: [idParam, designIdParam], responses: { "200": { description: "画板、图层、文字、颜色、评论、文件清单与交付检查结果" } } } },
        "/api/v1/projects/{id}/designs/{designId}/package": { get: { summary: "交付 ZIP", parameters: [idParam, designIdParam, { name: "files", in: "query", schema: { type: "string" }, description: "1 时打包原始文件，需要 download 权限" }, { name: "assets", in: "query", schema: { type: "string" }, description: "1 时打包 data URL 图层图片" }], responses: { "200": { description: "delivery.zip" }, "403": { description: "没有下载权限" } } } },
        "/api/v1/projects/{id}/designs/{designId}/slices": { post: { summary: "创建切图任务", parameters: [idParam, designIdParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { boardIndex: { type: "integer" }, mode: { type: "string", enum: ["board", "auto", "manual", "marked"], description: "marked 使用标注页标记的切图及各自倍率" }, renderMode: { type: "string", enum: ["auto", "plate", "full"], description: "auto 有底板就裁底板，没有就走 Headless；full 强制浏览器重绘" }, boxes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" }, scales: { type: "array", items: { type: "number" } } } } }, scales: { type: "array", items: { type: "number" } } } } } } }, responses: { "200": { description: "全部命中缓存，直接返回 manifest" }, "202": { description: "任务已创建，轮询 job" }, "422": { description: "画板没有可用底板图片" }, "501": { description: "需要 Headless 渲染但没有可用浏览器" } } } },
        "/api/v1/slice-jobs/{jobId}": { get: { summary: "查询切图任务", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "任务状态与 manifest" } } } },
        "/api/v1/slice-jobs/{jobId}/download": { get: { summary: "下载切图 ZIP（需 download 权限）；as=base64 时返回 JSON，最多 8 MB", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "slices.zip 或 base64 JSON（含 contentPath）" }, "403": { description: "没有下载权限" }, "409": { description: "任务未完成或已过期" }, "413": { description: "as=base64 时压缩包超过 8 MB" } } } },
        "/api/v1/slice-jobs/{jobId}/slices/{sliceId}": { get: { summary: "下载单张切图（需 download 权限）；as=base64 时返回 JSON，最多 8 MB", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }, { name: "sliceId", in: "path", required: true, schema: { type: "string" } }, { name: "scale", in: "query", schema: { type: "number" } }, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "PNG 或 base64 JSON（含 contentPath）" }, "403": { description: "没有下载权限" }, "413": { description: "as=base64 时切图超过 8 MB" } } } },
        "/api/v1/projects/{id}/slice-cache": { get: { summary: "切图缓存用量", parameters: [idParam], responses: { "200": { description: "文件数、字节数、上限" } } } },
        "/api/v1/projects/{id}/comments": {
          get: { summary: "评论：全部，或只看某个状态、某张设计稿上的；最早的在前面", parameters: [idParam, { name: "status", in: "query", schema: { type: "string", enum: ["open", "resolved", "approved"] } }, { name: "designId", in: "query", schema: { type: "string" } }], responses: { "200": { description: "评论列表，带状态、验收人和作者名" }, "400": { description: "status 无效" } } },
          post: { summary: "创建评论（需 write 权限）；项目成员会收到通知，Webhook 收到 comment.created", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["body"], properties: { body: { type: "string" }, designId: { type: "string" }, parentId: { type: "string", description: "回复的评论" }, boardIndex: { type: "integer" }, x: { type: "number" }, y: { type: "number" }, mentions: { type: "array", items: { type: "string" }, description: "要 @ 的成员名字或账号" }, reviewerId: { type: "string", description: "验收人的用户 id；项目需开启评论验收" } } } } } }, responses: { "201": { description: "已创建" }, "400": { description: "内容为空、回复的评论不存在、验收未开启或验收人不在项目里" }, "403": { description: "没有写入权限" }, "404": { description: "设计稿不存在" } } }
        },
        "/api/v1/projects/{id}/comments/{commentId}": {
          get: { summary: "读取一条评论", parameters: [idParam, { name: "commentId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "评论" }, "404": { description: "评论不存在" } } },
          patch: { summary: "修改评论（需 write 权限）", parameters: [idParam, { name: "commentId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { body: { type: "string", description: "只能改自己写的评论" }, status: { type: "string", enum: ["open", "resolved", "approved"] }, resolved: { type: "boolean", description: "status 的简写：true 为 resolved，false 为 open" }, reviewerId: { type: "string", description: "指定验收人，空字符串清除；项目需开启评论验收" } } } } } }, responses: { "200": { description: "修改后的评论" }, "400": { description: "没有要修改的内容、状态无效、评论验收未开启、验收人不在项目里" }, "403": { description: "没有写入权限；只能修改自己的评论；只有指定验收人或项目管理员可以通过" }, "404": { description: "评论不存在" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/versions": { get: { summary: "设计稿的历史版本", parameters: [idParam, designIdParam], responses: { "200": { description: "版本列表" } } } },
        "/api/v1/projects/{id}/designs/{designId}/versions/{versionNo}": { get: { summary: "读取一个历史版本", parameters: [idParam, designIdParam, { name: "versionNo", in: "path", required: true, schema: { type: "integer", minimum: 1 } }], responses: { "200": { description: "版本的元数据和完整设计稿" }, "404": { description: "版本不存在" } } } },
        "/api/v1/projects/{id}/designs/{designId}/versions/{versionNo}/restore": { post: { summary: "恢复一个历史版本（需 write 权限；当前版本先归档）", parameters: [idParam, designIdParam, { name: "versionNo", in: "path", required: true, schema: { type: "integer", minimum: 1 } }], responses: { "200": { description: "恢复后的设计稿" }, "403": { description: "没有写入权限" }, "404": { description: "版本不存在" } } } },
        "/api/v1/projects/{id}/share": {
          get: { summary: "项目分享设置（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "分享设置；没有分享时为空" } } },
          post: { summary: "创建或修改项目分享链接（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { expiresInDays: { type: "integer" }, allowDownload: { type: "boolean" }, allowVersions: { type: "boolean" }, watermark: { type: "boolean" }, password: { type: "string" } } } } } }, responses: { "200": { description: "分享设置" }, "403": { description: "没有管理权限" } } },
          delete: { summary: "删除项目分享链接（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除" } } }
        },
        "/api/v1/projects/{id}/tokens": {
          get: { summary: "项目的 API Token（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "Token 列表，不带令牌本身" } } },
          post: { summary: "创建项目 API Token（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { name: { type: "string" }, scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage"] } }, expiresInDays: { type: "integer" } } } } } }, responses: { "201": { description: "record 和 token；token 只在这一刻出现" }, "403": { description: "没有管理权限，或要授予自己没有的权限" } } }
        },
        "/api/v1/projects/{id}/tokens/{tokenId}": { delete: { summary: "撤销项目 API Token（需 manage 权限）", parameters: [idParam, tokenIdParam], responses: { "200": { description: "已撤销" }, "404": { description: "Token 不存在" } } } },
        "/api/v1/projects/{id}/webhook": {
          get: { summary: "项目 Webhook（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "Webhook 设置，不带密钥" } } },
          put: { summary: "创建或修改项目 Webhook（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { url: { type: "string" }, secret: { type: "string" }, events: { type: "array", items: { type: "string" } }, format: { type: "string", enum: ["generic", "feishu", "wecom", "dingtalk"] }, enabled: { type: "boolean" }, notifyFailures: { type: "boolean" } } } } } }, responses: { "200": { description: "Webhook 设置" }, "400": { description: "地址或格式无效" }, "403": { description: "没有管理权限" } } },
          delete: { summary: "删除项目 Webhook（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除" } } }
        },
        "/api/v1/projects/{id}/webhook/deliveries": {
          get: { summary: "Webhook 投递记录（需 manage 权限）", parameters: [idParam, { name: "limit", in: "query", schema: { type: "integer" } }, { name: "event", in: "query", schema: { type: "string" } }, { name: "ok", in: "query", schema: { type: "string", description: "1 或 0" } }], responses: { "200": { description: "投递记录" } } },
          delete: { summary: "清空 Webhook 投递记录（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "{ ok, removed }" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/webhook/deliveries/{deliveryId}/resend": {
          post: { summary: "重发一条 Webhook 投递（需 manage 权限）", parameters: [idParam, { name: "deliveryId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "{ result }" }, "403": { description: "没有管理权限" }, "404": { description: "投递记录不存在" } } }
        },
        "/api/v1/projects/{id}/webhook/test": { post: { summary: "发送一条 Webhook 测试（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "投递结果" }, "409": { description: "没有配置 Webhook" } } } },
        "/api/v1/projects/{id}/files": {
          get: { summary: "原始文件列表", parameters: [idParam], responses: { "200": { description: "文件列表" } } },
          post: {
            summary: "上传文件（需 write 权限）：请求体是文件的字节（application/octet-stream，带 x-file-name 等 x-file-* 头，与页面相同），或者是 JSON——字节放在 contentBase64，或者给 url 让服务端自己去取（内网地址需要服务端开启 WEBHOOK_ALLOW_PRIVATE=1）。同一项目里相同的内容只保留一份",
            parameters: [idParam],
            requestBody: {
              required: true,
              content: {
                "application/octet-stream": { schema: { type: "string", format: "binary" } },
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      contentBase64: { type: "string" },
                      url: { type: "string" },
                      kind: { type: "string", description: "image、sketch、psd、figma、font、doc 等" },
                      boards: { type: "integer" },
                      meta: { type: "object", description: "页面保存的文件信息，例如各画板的名称和尺寸" }
                    }
                  }
                }
              }
            },
            responses: {
              "201": { description: "新文件" },
              "200": { description: "内容已存在：原有文件，带 duplicate: true" },
              "400": { description: "文件为空、contentBase64 无效、地址无效、不允许或取不到" },
              "403": { description: "没有写入权限" },
              "413": { description: "超过服务端上传上限" }
            }
          }
        },
        "/api/v1/projects/{id}/files/{fileId}": {
          get: { summary: "一个文件的记录：名称、大小、哈希、contentPath", parameters: [idParam, fileIdParam], responses: { "200": { description: "文件" }, "404": { description: "文件不存在" } } },
          delete: { summary: "从项目里删除文件（需 manage 权限）；内容没有别的文件在用时一并删除", parameters: [idParam, fileIdParam], responses: { "200": { description: "已删除，带 removedBlob" }, "403": { description: "没有管理权限" }, "404": { description: "文件不存在" } } }
        },
        "/api/v1/projects/{id}/files/{fileId}/content": {
          get: {
            summary: "下载原始文件（需 download 权限）；as=base64 时返回 JSON，字节放在 contentBase64，最多 8 MB",
            parameters: [idParam, fileIdParam, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }],
            responses: { "200": { description: "文件内容" }, "403": { description: "没有下载权限" }, "413": { description: "as=base64 时文件超过 8 MB" } }
          }
        },
        "/api/v1/components": {
          get: { summary: "组件库：从设计稿挖掘的候选（含 ignored / confirmed 状态）、团队合并的组件分组与统计（账号级 Token）；按团队隔离", parameters: [query("teamId", "不填为账号能打开的全部项目所在的团队范围")], responses: { "200": { description: "候选、分组、统计、项目与缓存状态" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/preview/{key}": {
          get: { summary: "组件候选的真实像素预览 PNG；as=base64 时返回 JSON（contentBase64）", parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }, query("teamId"), { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "PNG 或 base64 JSON" }, "400": { description: "候选 key 或结构哈希无效" }, "404": { description: "候选不存在、没有来源或预览不存在" }, "502": { description: "渲染失败" }, "504": { description: "渲染超时" } } }
        },
        "/api/v1/components/feedback": {
          post: { summary: "忽略或恢复一个组件候选（只影响 Token 所属账号；需 write 权限）", requestBody: json({ type: "object", required: ["key"], properties: { key: { type: "string" }, ignored: { type: "boolean", description: "默认 true" } } }), responses: { "200": { description: "{ ok, key, ignored }" }, "400": { description: "候选 key 无效" }, "403": { description: "Token 属于某个项目或没有 write 权限" } } }
        },
        "/api/v1/components/confirm": {
          post: { summary: "确认或取消确认组件候选进入团队组件库（需 write 权限；访客不可编辑，团队角色受限）", requestBody: json({ type: "object", required: ["key"], properties: { key: { type: "string" }, confirmed: { type: "boolean", description: "默认 true" }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, key, confirmed }" }, "400": { description: "候选 key 无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/groups": {
          post: { summary: "把多个组件候选合并为一个团队组件分组（需 write 权限；1–50 个候选）", requestBody: json({ type: "object", required: ["keys"], properties: { keys: { type: "array", items: { type: "string" } }, name: { type: "string" }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, group }" }, "400": { description: "没有有效候选、超过 50 个，或没有编辑权限" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/groups/suggested": {
          post: { summary: "把同名同尺寸的候选建议保存为团队分组（需 write 权限）", requestBody: json({ type: "object", properties: { confidence: { type: "string", enum: ["high", "medium", "all"] }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, applied, suggestions }" }, "403": { description: "没有组件库编辑权限或没有 write 权限" }, "409": { description: "组件库尚未扫描" } } }
        },
        "/api/v1/components/groups/{key}": {
          delete: { summary: "拆分（删除）团队组件分组（需 write 权限）", parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }, query("teamId")], responses: { "200": { description: "{ ok, key }" }, "400": { description: "分组 key 无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/code-maps": {
          get: { summary: "组件到代码的映射（含生成的 Code Connect 文件；账号级 Token）", parameters: [query("teamId")], responses: { "200": { description: "{ maps, canEdit, shared }" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/code-maps/export": {
          get: { summary: "导出全部 Code Connect 文件与映射清单 ZIP（账号级 Token）", parameters: [query("teamId")], responses: { "200": { description: "code-connect.zip" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/code-maps/{structureHash}": {
          put: { summary: "创建或更新组件代码映射（需 write 权限）；自动生成 React / Vue 的 Code Connect 文件，可用 codeConnect 覆盖", parameters: [{ name: "structureHash", in: "path", required: true, schema: { type: "string" } }], requestBody: json({ type: "object", properties: { map: { type: "object" }, codeConnect: { type: "object", properties: { react: { type: "string" }, vue: { type: "string" } } }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, map }" }, "400": { description: "结构哈希或映射无效，或 Code Connect 文件过大" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } },
          delete: { summary: "删除组件代码映射（需 write 权限）", parameters: [{ name: "structureHash", in: "path", required: true, schema: { type: "string" } }, query("teamId")], responses: { "200": { description: "{ ok }" }, "400": { description: "结构哈希无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" }, "404": { description: "组件映射不存在" } } }
        },
        "/api/v1/components/code-maps/import": {
          post: { summary: "解析 Code Connect 文件（最多 20 个，只解析不保存；需 write 权限）", requestBody: json({ type: "object", required: ["files"], properties: { files: { type: "array", items: { type: "object", properties: { name: { type: "string" }, text: { type: "string" } } } } } }), responses: { "200": { description: "{ parsed, unparsed, errors }" }, "400": { description: "没有文件" } } }
        },
        "/api/v1/notifications": {
          get: { summary: "账号的通知：最近 50 条与未读数（账号级 Token）", responses: { "200": { description: "{ notifications, unread }" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/notifications/read": {
          post: { summary: "把通知标为已读（账号级 Token，需 write 权限）；不给 ids 时全部标为已读", requestBody: json({ type: "object", properties: { ids: { type: "array", items: { type: "string" }, description: "要标记的通知 id；不填为全部" } } }), responses: { "200": { description: "{ ok, changed, unread }" }, "403": { description: "Token 属于某个项目或没有 write 权限" } } }
        },
        "/api/v1/teams": {
          get: { summary: "账号所在的团队及自己的角色（账号级 Token）", responses: { "200": { description: "团队列表" }, "403": { description: "Token 属于某个项目" } } },
          post: { summary: "新建团队（账号级 Token，需 team 权限）；创建者成为所有者", requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "201": { description: "新团队" }, "400": { description: "名称为空" }, "403": { description: "Token 属于某个项目或没有 team 权限" } } }
        },
        "/api/v1/teams/{teamId}": {
          get: { summary: "团队详情：名称、所有者、加入审批、席位上限与自己的角色（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "团队" }, "404": { description: "团队不存在或没有权限" } } },
          patch: { summary: "修改团队（账号级 Token，需 team 权限）：名称与加入审批；传 ownerId 时移交所有者（仅所有者）", parameters: [teamIdParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, joinApproval: { type: "boolean" }, ownerId: { type: "string", description: "新所有者的用户 id；仅所有者可移交" } } }), responses: { "200": { description: "修改后的团队，或移交后的 { ok, ownerId }" }, "400": { description: "名称为空" }, "403": { description: "权限不足或不是所有者" }, "404": { description: "团队或成员不存在" }, "409": { description: "目标已经是所有者" } } }
        },
        "/api/v1/teams/{teamId}/members": {
          get: { summary: "团队成员、角色、最后在线时间与所属用户组（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "成员列表" }, "404": { description: "团队不存在或没有权限" } } },
          post: { summary: "邀请或添加成员（账号级 Token，需 team 权限）；已有账号直接加入，未知账号留下待接受邀请", parameters: [teamIdParam], requestBody: json({ type: "object", required: ["account"], properties: { account: { type: "string", description: "邮箱、手机号或账号" }, role: { type: "string", enum: ["admin", "member", "viewer"] } } }), responses: { "201": { description: "{ member } 或 { invite }" }, "400": { description: "账号或角色无效" }, "403": { description: "权限不足" }, "404": { description: "团队不存在或没有权限" }, "409": { description: "已经是成员或已经邀请过" } } }
        },
        "/api/v1/teams/{teamId}/members/{userId}": {
          patch: { summary: "修改成员角色（账号级 Token，需 team 权限；管理员只能改权限比自己低的成员）", parameters: [teamIdParam, userIdParam], requestBody: json({ type: "object", required: ["role"], properties: { role: { type: "string", enum: ["admin", "member", "viewer"] } } }), responses: { "200": { description: "已修改" }, "400": { description: "角色无效" }, "403": { description: "权限不足或不能修改所有者" }, "404": { description: "成员不在团队里" } } },
          delete: { summary: "移除成员（账号级 Token，需 team 权限）；最后一位所有者不可移除", parameters: [teamIdParam, userIdParam], responses: { "200": { description: "已移除" }, "403": { description: "权限不足或不能移除所有者" }, "404": { description: "成员不在团队里" }, "409": { description: "团队至少要有 1 位所有者" } } }
        },
        "/api/v1/teams/{teamId}/members/{userId}/groups": {
          put: { summary: "设置成员所属用户组（账号级 Token，需 team 权限）；整组替换", parameters: [teamIdParam, userIdParam], requestBody: json({ type: "object", properties: { groupIds: { type: "array", items: { type: "string" } } } }), responses: { "200": { description: "已应用的用户组 id" }, "403": { description: "权限不足" }, "404": { description: "成员不在团队里" } } }
        },
        "/api/v1/teams/{teamId}/groups": {
          get: { summary: "团队用户组及成员数（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "用户组列表" } } },
          post: { summary: "新建用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam], requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "201": { description: "新用户组" }, "400": { description: "名称为空" }, "403": { description: "权限不足" }, "409": { description: "已经有同名用户组" } } }
        },
        "/api/v1/teams/{teamId}/groups/{groupId}": {
          patch: { summary: "重命名用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam, groupIdParam], requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "200": { description: "已重命名" }, "400": { description: "名称为空" }, "403": { description: "权限不足" }, "404": { description: "用户组不存在" } } },
          delete: { summary: "删除用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam, groupIdParam], responses: { "200": { description: "已删除" }, "403": { description: "权限不足" }, "404": { description: "用户组不存在" } } }
        },
        "/api/v1/teams/{teamId}/invites": {
          get: { summary: "待接受的成员邀请（账号级 Token，需管理员）", parameters: [teamIdParam], responses: { "200": { description: "邀请列表" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/invites/{inviteId}": {
          delete: { summary: "撤销邀请（账号级 Token，需 team 权限）", parameters: [teamIdParam, inviteIdParam], responses: { "200": { description: "已撤销" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/join": {
          post: { summary: "加入团队（账号级 Token，需 team 权限）；开启加入审批时提交申请，否则直接加入", parameters: [teamIdParam], responses: { "200": { description: "已加入或已有待处理申请" }, "201": { description: "已提交加入申请" }, "403": { description: "权限不足" }, "404": { description: "团队不存在" } } }
        },
        "/api/v1/teams/{teamId}/join-links": {
          get: { summary: "团队加入链接（账号级 Token，需管理员）", parameters: [teamIdParam], responses: { "200": { description: "链接列表，含 active" }, "403": { description: "权限不足" } } },
          post: { summary: "创建加入链接（账号级 Token，需 team 权限）", parameters: [teamIdParam], requestBody: json({ type: "object", properties: { role: { type: "string", enum: ["viewer", "member"] }, expiresInDays: { type: "integer", minimum: 1, maximum: 30, description: "默认 7 天" } } }), responses: { "201": { description: "新链接，含 token" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/join-links/{linkId}": {
          delete: { summary: "撤销加入链接（账号级 Token，需 team 权限）", parameters: [teamIdParam, linkIdParam], responses: { "200": { description: "已撤销" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/join/{token}": {
          get: { summary: "预览加入链接（公开，无需登录）", security: [], parameters: [joinTokenParam], responses: { "200": { description: "团队名称、链接角色、是否需要审批与过期时间" }, "404": { description: "链接已失效或团队不存在" } } },
          post: { summary: "接受加入链接（账号级 Token，需 team 权限）；开启审批或席位已满时的结果见返回", parameters: [joinTokenParam], responses: { "200": { description: "已加入或已有待处理申请" }, "201": { description: "已提交加入申请" }, "401": { description: "Token 无效" }, "403": { description: "没有 team 权限或团队席位已满" }, "404": { description: "链接已失效或团队不存在" } } }
        },
        "/api/v1/teams/{teamId}/requests": {
          get: { summary: "加入申请（账号级 Token，需管理员）；默认 status=pending", parameters: [teamIdParam, query("status", "pending、approved、rejected 等")], responses: { "200": { description: "申请列表" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/requests/{requestId}/approve": {
          post: { summary: "通过加入申请（账号级 Token，需 team 权限；通过后成为 member）", parameters: [teamIdParam, requestIdParam], responses: { "200": { description: "已通过" }, "403": { description: "权限不足" }, "404": { description: "申请不存在" }, "409": { description: "申请已经处理过" } } }
        },
        "/api/v1/teams/{teamId}/requests/{requestId}/reject": {
          post: { summary: "拒绝加入申请（账号级 Token，需 team 权限）", parameters: [teamIdParam, requestIdParam], responses: { "200": { description: "已拒绝" }, "403": { description: "权限不足" }, "404": { description: "申请不存在" }, "409": { description: "申请已经处理过" } } }
        },
        "/api/v1/teams/{teamId}/access": {
          get: { summary: "项目访问矩阵：团队成员与各项目的成员角色（账号级 Token，需管理员）", parameters: [teamIdParam], responses: { "200": { description: "成员与项目访问" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/audit": {
          get: { summary: "团队跨项目审计（账号级 Token，需管理员）；可按 actor、kind、project、from、to 过滤", parameters: [teamIdParam, query("actor"), query("kind"), query("project"), query("from"), query("to"), query("limit", "默认 50，最大 500"), query("offset")], responses: { "200": { description: "事件、可选的成员与项目、总数与分页" }, "403": { description: "权限不足" } } }
        }
      }
    });
  });

  app.get("/api/v1/docs", async (_req, reply) => {
    return reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>蓝兔 API</title>
<style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:900px;margin:40px auto;padding:0 20px;color:#1f2126}code{background:#f3f5f9;padding:2px 5px;border-radius:4px}a{color:#2878ff}li{margin:6px 0}</style>
<h1>蓝兔 API</h1><p>Token 在项目设置 → 开发者创建。OpenAPI 文件：<a href="/api/v1/openapi.json"><code>/api/v1/openapi.json</code></a></p>
<ul>
<li><code>GET /api/v1/token</code></li>
<li><code>GET /api/v1/projects</code></li>
<li><code>GET /api/v1/projects/:id</code></li>
<li><code>GET /api/v1/projects/:id/designs</code></li>
<li><code>POST /api/v1/projects/:id/designs</code>（导入/覆盖设计稿，需 write 权限）</li>
<li><code>GET|DELETE /api/v1/projects/:id/designs/:designId</code>（删除需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/audit</code>（项目管理员）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/delivery</code></li>
<li><code>GET /api/v1/projects/:id/designs/:designId/package?files=1&amp;assets=1</code>（ZIP）</li>
<li><code>POST /api/v1/projects/:id/designs/:designId/slices</code>（创建切图任务）</li>
<li><code>GET /api/v1/slice-jobs/:jobId</code></li>
<li><code>GET /api/v1/slice-jobs/:jobId/download</code>（ZIP，需 download 权限）</li>
<li><code>GET /api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2</code>（单张 PNG，需 download 权限）</li>
<li><code>GET /api/v1/projects/:id/comments?status=open&amp;designId=…</code></li>
<li><code>POST /api/v1/projects/:id/comments</code>（创建评论，需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/comments/:commentId</code></li>
<li><code>PATCH /api/v1/projects/:id/comments/:commentId</code>（改内容、解决 / 重开 / 通过、指定验收人，需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/versions</code> 和 <code>…/versions/:versionNo</code></li>
<li><code>POST /api/v1/projects/:id/designs/:designId/versions/:versionNo/restore</code>（需 write 权限）</li>
<li><code>GET|POST|DELETE /api/v1/projects/:id/share</code>（需 manage 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/tokens</code>、<code>DELETE …/tokens/:tokenId</code>（需 manage 权限）</li>
<li><code>GET|PUT|DELETE /api/v1/projects/:id/webhook</code>、<code>GET|DELETE …/webhook/deliveries</code>、<code>POST …/webhook/deliveries/:deliveryId/resend</code>、<code>POST …/webhook/test</code>（需 manage 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/files</code>（上传需 write 权限：字节流或 JSON 的 contentBase64 / url）</li>
<li><code>GET|DELETE /api/v1/projects/:id/files/:fileId</code>（删除需 manage 权限）、<code>GET …/content?as=base64</code>（需 download 权限）</li>
<li><code>GET /api/v1/components</code>、<code>GET …/components/preview/:key</code>、<code>POST …/components/feedback|confirm|groups|groups/suggested</code>、<code>DELETE …/components/groups/:key</code>（账号级 Token；改动需 write 权限，团队角色受限）</li>
<li><code>GET …/components/code-maps</code>、<code>GET …/code-maps/export</code>、<code>PUT|DELETE …/code-maps/:structureHash</code>、<code>POST …/code-maps/import</code>（账号级 Token；改动需 write 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/members</code>、<code>POST …/members/batch|remove</code>、<code>PATCH|DELETE …/members/:userId</code>（管理需 manage 权限；自己离开需 write 权限）</li>
<li><code>GET /api/v1/notifications</code>、<code>POST /api/v1/notifications/read</code>（账号级 Token；标记已读需 write 权限）</li>
<li><code>GET|POST /api/v1/teams</code>（账号级 Token；新建需 team 权限）</li>
<li><code>GET|PATCH /api/v1/teams/:teamId</code>（修改与移交所有者需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/members</code>、<code>PATCH|DELETE …/members/:userId</code>、<code>PUT …/members/:userId/groups</code>（写需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/groups</code>、<code>PATCH|DELETE …/groups/:groupId</code>（写需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/invites</code>、<code>DELETE …/invites/:inviteId</code>（需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/join-links</code>、<code>DELETE …/join-links/:linkId</code>（写需 team 权限）</li>
<li><code>GET /api/v1/join/:token</code>（公开预览）、<code>POST /api/v1/join/:token</code>（接受，需 team 权限）</li>
<li><code>POST /api/v1/teams/:teamId/join</code>（加入或申请，需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/requests</code>、<code>POST …/requests/:requestId/approve|reject</code>（处理需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/access</code>、<code>GET /api/v1/teams/:teamId/audit</code>（管理员）</li>
</ul>
<p>切图默认优先裁底板；纯矢量画板加 <code>renderMode: "full"</code> 走 Headless 渲染。</p>
<p>CLI 用法见项目里的 <code>CLI.md</code>。</p></html>`);
  });

  app.get("/api/v1/token", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    let project: { id: string; name: string; type: string } | null = null;
    if (token.project_id) {
      const row = await projects.byId(token.project_id);
      if (!row || row.deleted_at) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      const access = await tokenAccess(token, row);
      if (!access || !access.read) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      project = { id: row.id, name: row.name, type: row.type };
      await auditTokenUse(req, token, row);
    }
    await tokens.touch(token.id, now());
    return reply.header("cache-control", "no-store").send({ token: publicToken(token), project });
  });

  /* The tokens of the whole account, for agents that work across projects. A token may list its own, make
     more — never with more than it has — and revoke them. */
  app.get("/api/v1/tokens", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const rows = (await tokens.listForUser(token.user_id)).filter((row) => !row.project_id);
    return reply.header("cache-control", "no-store").send({ tokens: rows.map(publicToken) });
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/tokens", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const granted = grantedScopes(token, body.scopes, OAUTH_SCOPES);
    if (!granted.ok) {
      return fail(reply, 403, "这个 Token 自己没有 " + granted.missing.join("、") + " 权限，不能授予", "forbidden");
    }
    const issued = await ctx.tokenService.issue({
      user: token.user_id,
      name: String(body.name || "Agent").trim().slice(0, 60) || "Agent",
      scopes: granted.scopes,
      expiresInDays: Number(body.expiresInDays),
      meta: requestMeta(req)
    });
    return reply.code(201).header("cache-control", "no-store").send({ token: issued.token, record: publicToken(issued.record) });
  });

  app.delete<{ Params: { tokenId: string } }>("/api/v1/tokens/:tokenId", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const row = await tokens.byId(req.params.tokenId);
    if (!row || row.user_id !== token.user_id || row.project_id) return fail(reply, 404, "Token 不存在", "not_found");
    await ctx.tokenService.revoke(row, token.user_id, requestMeta(req));
    return reply.send({ ok: true });
  });

  app.get("/api/v1/projects", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    if (token.project_id) {
      const row = await projects.byId(token.project_id);
      if (!row || row.deleted_at) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      const access = await tokenAccess(token, row);
      if (!access || !access.read) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      await tokens.touch(token.id, now());
      await auditTokenUse(req, token, row);
      return reply.header("cache-control", "no-store").send({
        projects: [{ id: row.id, name: row.name, type: row.type, folder: row.folder, teamId: row.team_id, createdAt: row.created_at, updatedAt: row.updated_at }]
      });
    }
    const rows = await projects.listLiteForUser(token.user_id);
    await tokens.touch(token.id, now());
    return reply.header("cache-control", "no-store").send({
      projects: rows.map((row) => ({ id: row.id, name: row.name, type: row.type, folder: row.folder, teamId: row.team_id, createdAt: row.created_at, updatedAt: row.updated_at }))
    });
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ project: apiProject(found.project) });
  });

  /* Making, changing, copying and removing a project run through the same service as the page. */
  app.post<{ Body: Record<string, unknown> }>("/api/v1/projects", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const text = (value: unknown) => value === undefined || value === null ? undefined : String(value);
    if (!String(text(body.name) || "").trim()) return fail(reply, 400, "项目名称不能为空", "bad_name");
    let canvasJson: string | undefined;
    if (body.canvas !== undefined) {
      try {
        canvasJson = parseProjectCanvas(body.canvas);
      } catch (error) {
        return fail(reply, 400, (error as Error).message, "bad_canvas");
      }
    }
    const result = await ctx.projectService.create({
      actor: token.user_id,
      name: text(body.name),
      folder: text(body.folder),
      cover: text(body.cover),
      category: text(body.category),
      canvasJson,
      teamId: text(body.teamId)
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    await auditTokenUse(req, token, result.value);
    return reply.code(201).send({ project: apiProject(result.value) });
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.projectService.change({ project: found.project, patch: (req.body || {}) as Record<string, unknown> });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send({ project: apiProject(result.value) });
  });

  /* To the bin, not gone: it can be restored from /api/v1/trash for a while. */
  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    await ctx.projectService.remove({ actor: found.token.user_id, project: found.project, meta: requestMeta(req) });
    return reply.send({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/copy", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const copied = await ctx.projectService.copy({
      actor: { id: found.token.user_id },
      source: found.project,
      name: typeof body.name === "string" ? body.name : undefined,
      includeFiles: body.includeFiles === undefined ? undefined : Boolean(body.includeFiles),
      includeMembers: body.includeMembers === undefined ? undefined : Boolean(body.includeMembers),
      meta: requestMeta(req)
    });
    return reply.code(201).send({ project: apiProject(copied.project), copied: copied.copied });
  });

  /* Project members and roles run through the same service as the page. */
  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/members", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const result = await ctx.projectMemberService.list(found.token.user_id, found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.add(found.token.user_id, found.project.id, {
      userId: body.userId,
      account: body.account,
      role: body.role
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/batch", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.batchAdd(found.token.user_id, found.project.id, {
      userIds: body.userIds,
      role: body.role
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/remove", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.batchRemove(found.token.user_id, found.project.id, {
      userIds: body.userIds
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.patch<{ Params: { id: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/members/:userId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.projectMemberService.changeRole(found.token.user_id, found.project.id, req.params.userId, body.role, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Leaving on one's own takes write scope; removing someone else takes manage. */
  app.delete<{ Params: { id: string; userId: string } }>("/api/v1/projects/:id/members/:userId", async (req, reply) => {
    const token = await resolveToken(req);
    const selfLeave = Boolean(token && token.user_id === req.params.userId);
    const found = await projectFor(req, reply, req.params.id, false, selfLeave, !selfLeave);
    if (!found) return;
    const result = await ctx.projectMemberService.remove(found.token.user_id, found.project.id, req.params.userId, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Folders, the bin, search and resources belong to the person as a whole. */
  async function folderTeam(
    req: Parameters<typeof bearerToken>[0],
    reply: Parameters<typeof fail>[0],
    asked: string,
    scope: "read" | "write"
  ) {
    const token = await personToken(req, reply, scope);
    if (!token) return null;
    const id = String(asked || "").trim();
    const team = id
      ? (await ctx.teams.memberRole(id, token.user_id) ? await ctx.teams.byId(id) : null)
      : await ctx.teams.firstForUser(token.user_id);
    if (!team) {
      fail(reply, 404, "团队不存在或没有权限", "not_found");
      return null;
    }
    return { token, team };
  }

  /* Members and up may change a team's folders; viewers only look. */
  async function folderOf(
    req: Parameters<typeof bearerToken>[0],
    reply: Parameters<typeof fail>[0],
    id: string,
    scope: "read" | "write"
  ) {
    const token = await personToken(req, reply, scope);
    if (!token) return null;
    const folder = await ctx.teams.folder(id);
    const role = folder ? await ctx.teams.memberRole(folder.team_id, token.user_id) : null;
    if (!folder || !role) {
      fail(reply, 404, "文件夹不存在", "not_found");
      return null;
    }
    if (scope === "write" && (TEAM_RANK[role.role] ?? 0) < TEAM_RANK.member) {
      fail(reply, 403, "只有团队成员可以修改文件夹", "forbidden");
      return null;
    }
    return { token, folder };
  }

  const apiFolder = (row: Parameters<typeof ctx.folderService.view>[0]) =>
    ctx.folderService.view(row, 0);

  app.get<{ Querystring: { teamId?: string } }>("/api/v1/folders", async (req, reply) => {
    const found = await folderTeam(req, reply, String(req.query.teamId || ""), "read");
    if (!found) return;
    return reply.header("cache-control", "no-store").send({
      team: { id: found.team.id, name: found.team.name },
      folders: await ctx.folderService.list(found.team.id)
    });
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/folders", async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const found = await folderTeam(req, reply, String(body.teamId || ""), "write");
    if (!found) return;
    const role = await ctx.teams.memberRole(found.team.id, found.token.user_id);
    if ((TEAM_RANK[role ? role.role : ""] ?? 0) < TEAM_RANK.member) return fail(reply, 403, "只有团队成员可以新建文件夹", "forbidden");
    const made = await ctx.folderService.create({
      actor: found.token.user_id,
      teamId: found.team.id,
      name: typeof body.name === "string" ? body.name : undefined,
      parentId: typeof body.parentId === "string" ? body.parentId : undefined
    });
    if (!made.ok) return fail(reply, made.failure.status, made.failure.message, made.failure.code);
    return reply.code(201).send({ folder: apiFolder(made.value) });
  });

  app.patch<{ Params: { folderId: string }; Body: Record<string, unknown> }>("/api/v1/folders/:folderId", async (req, reply) => {
    const found = await folderOf(req, reply, req.params.folderId, "write");
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const changed = await ctx.folderService.change({
      actor: found.token.user_id,
      folder: found.folder,
      name: typeof body.name === "string" ? body.name : undefined,
      parentId: typeof body.parentId === "string" ? body.parentId : undefined
    });
    if (!changed.ok) return fail(reply, changed.failure.status, changed.failure.message, changed.failure.code);
    return reply.send({ folder: ctx.folderService.view(changed.value, await ctx.folderService.countIn(changed.value.team_id, changed.value.id)) });
  });

  /* The projects in the folder and the folders inside it move up one level; nothing is removed. */
  app.delete<{ Params: { folderId: string } }>("/api/v1/folders/:folderId", async (req, reply) => {
    const found = await folderOf(req, reply, req.params.folderId, "write");
    if (!found) return;
    await ctx.folderService.remove({ actor: found.token.user_id, folder: found.folder });
    return reply.send({ ok: true, removed: true });
  });

  /* The bin: what was removed, for TRASH_RETENTION_DAYS; then it is cleared for good. */
  app.get("/api/v1/trash", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    return reply.header("cache-control", "no-store").send(await ctx.trashService.list(token.user_id));
  });

  app.post<{ Params: { id: string } }>("/api/v1/trash/:id/restore", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const restored = await ctx.trashService.restore({ actor: token.user_id, projectId: req.params.id, meta: requestMeta(req) });
    if (!restored.ok) return fail(reply, restored.failure.status, restored.failure.message, restored.failure.code);
    return reply.send({ project: apiProject(restored.value) });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/trash/:id", async (req, reply) => {
    const token = await personToken(req, reply, "manage");
    if (!token) return;
    const destroyed = await ctx.trashService.destroy({ actor: token.user_id, projectId: req.params.id });
    if (!destroyed.ok) return fail(reply, destroyed.failure.status, destroyed.failure.message, destroyed.failure.code);
    return reply.send({ ok: true, ...destroyed.value });
  });

  type SearchQuery = { q?: string; teamId?: string; projectId?: string; starred?: string; limit?: string; offset?: string; projectLimit?: string; projectOffset?: string };

  /* A token made for one project searches in that project; an account-level token in everything the person
     may open, or in what the filters leave. */
  app.get<{ Querystring: SearchQuery }>("/api/v1/search", async (req, reply) => {
    const token = await resolveToken(req);
    if (!token) return fail(reply, 401, "API Token 无效或已过期", "unauthorized");
    if (token.project_id) {
      const found = await projectFor(req, reply, token.project_id);
      if (!found) return;
      const asked = String(req.query.projectId || "").trim();
      if (asked && asked !== found.project.id) return fail(reply, 404, "项目不存在或 Token 不属于该项目", "not_found");
      return reply.header("cache-control", "no-store").send(await ctx.searchService.inProjects([found.project.id], String(req.query.q || ""), req.query));
    }
    await personToken(req, reply);
    if (reply.sent) return;
    return reply.header("cache-control", "no-store").send(await ctx.searchService.forUser({
      user: token.user_id,
      q: String(req.query.q || ""),
      teamId: String(req.query.teamId || ""),
      projectId: String(req.query.projectId || ""),
      starred: String(req.query.starred || "") === "1",
      paging: req.query
    }));
  });

  /* Team resources: real colours, fonts, radii and shadows from every design the person may open. */
  app.get<{ Querystring: { teamId?: string } }>("/api/v1/resources", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    return reply.send(await ctx.resourceService.forUser(token.user_id, String(req.query.teamId || "").trim()));
  });

  /* Component library: candidates mined from designs, previews, personal ignores, team curation, groups and
     component-to-code maps. Curation follows the caller's team role; reads take any account-level token and
     changes take write scope. */
  app.get<{ Querystring: { teamId?: string } }>("/api/v1/components", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.list(token.user_id, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { key: string }; Querystring: { teamId?: string; as?: string } }>("/api/v1/components/preview/:key", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.preview(token.user_id, req.params.key, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    if (req.query.as === "base64") {
      return reply.header("cache-control", "no-store").send({
        key: String(req.params.key || ""),
        mime: "image/png",
        contentBase64: result.value.bytes.toString("base64")
      });
    }
    return reply
      .header("content-type", "image/png")
      .header("cache-control", "private, max-age=3600")
      .send(result.value.bytes);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/feedback", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.feedback(token.user_id, body.key, body.ignored === undefined ? true : body.ignored);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/confirm", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.confirm(token.user_id, body.key, body.confirmed, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/groups", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.createGroup(token.user_id, body.keys, body.name, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/groups/suggested", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.suggestGroups(token.user_id, body.confidence, body.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { key: string }; Querystring: { teamId?: string } }>("/api/v1/components/groups/:key", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const result = await ctx.componentService.deleteGroup(token.user_id, req.params.key, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Querystring: { teamId?: string } }>("/api/v1/components/code-maps", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.listCodeMaps(token.user_id, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Querystring: { teamId?: string } }>("/api/v1/components/code-maps/export", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.componentService.exportCodeMaps(token.user_id, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.value.fileName))
      .send(result.value.zip);
  });

  app.put<{ Params: { structureHash: string }; Body: Record<string, unknown> }>("/api/v1/components/code-maps/:structureHash", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.saveCodeMap(token.user_id, req.params.structureHash, {
      map: body.map,
      codeConnect: body.codeConnect,
      teamId: body.teamId
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.delete<{ Params: { structureHash: string }; Querystring: { teamId?: string } }>("/api/v1/components/code-maps/:structureHash", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const result = await ctx.componentService.deleteCodeMap(token.user_id, req.params.structureHash, String(req.query.teamId || "").trim());
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/components/code-maps/import", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.componentService.importCodeConnect(token.user_id, body.files);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  /* Teams: the account's teams, their members, groups, invitations, join links, join requests, access matrix and
     audit. Reads take any account-level token; every change takes a token with team scope, and the caller's
     current role in the team still decides what they may do. */
  app.get("/api/v1/teams", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.list(token.user_id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/teams", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.create(token.user_id, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.detail(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.ownerId !== undefined) {
      const result = await ctx.teamService.transferOwner(token.user_id, req.params.teamId, body.ownerId);
      if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
      return reply.header("cache-control", "no-store").send(result.value);
    }
    const result = await ctx.teamService.updateSettings(token.user_id, req.params.teamId, {
      name: body.name,
      joinApproval: body.joinApproval
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/members", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.members(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.inviteMember(token.user_id, req.params.teamId, {
      account: body.account,
      role: body.role
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members/:userId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.changeMemberRole(token.user_id, req.params.teamId, req.params.userId, body.role);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; userId: string } }>("/api/v1/teams/:teamId/members/:userId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.removeMember(token.user_id, req.params.teamId, req.params.userId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.put<{ Params: { teamId: string; userId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/members/:userId/groups", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.setMemberGroups(token.user_id, req.params.teamId, req.params.userId, body.groupIds);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/groups", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.listGroups(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/groups", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.createGroup(token.user_id, req.params.teamId, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.patch<{ Params: { teamId: string; groupId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/groups/:groupId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.renameGroup(token.user_id, req.params.teamId, req.params.groupId, body.name);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; groupId: string } }>("/api/v1/teams/:teamId/groups/:groupId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.deleteGroup(token.user_id, req.params.teamId, req.params.groupId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/invites", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.listInvites(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; inviteId: string } }>("/api/v1/teams/:teamId/invites/:inviteId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.cancelInvite(token.user_id, req.params.teamId, req.params.inviteId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/join-links", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.listJoinLinks(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string }; Body: Record<string, unknown> }>("/api/v1/teams/:teamId/join-links", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.teamService.createJoinLink(token.user_id, req.params.teamId, {
      role: body.role,
      expiresInDays: body.expiresInDays
    });
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(201).header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { teamId: string; linkId: string } }>("/api/v1/teams/:teamId/join-links/:linkId", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.revokeJoinLink(token.user_id, req.params.teamId, req.params.linkId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { token: string } }>("/api/v1/join/:token", async (req, reply) => {
    const result = await ctx.teamService.previewJoinLink(req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { token: string } }>("/api/v1/join/:token", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.acceptJoinLink(token.user_id, req.params.token);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).header("cache-control", "no-store").send(result.value.body);
  });

  app.post<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/join", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.join(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.code(result.value.status).header("cache-control", "no-store").send(result.value.body);
  });

  app.get<{ Params: { teamId: string }; Querystring: { status?: string } }>("/api/v1/teams/:teamId/requests", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.listRequests(token.user_id, req.params.teamId, req.query.status);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string; requestId: string } }>("/api/v1/teams/:teamId/requests/:requestId/approve", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.decideRequest(token.user_id, req.params.teamId, req.params.requestId, true);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { teamId: string; requestId: string } }>("/api/v1/teams/:teamId/requests/:requestId/reject", async (req, reply) => {
    const token = await personToken(req, reply, "team");
    if (!token) return;
    const result = await ctx.teamService.decideRequest(token.user_id, req.params.teamId, req.params.requestId, false);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{ Params: { teamId: string } }>("/api/v1/teams/:teamId/access", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.accessMatrix(token.user_id, req.params.teamId);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.get<{
    Params: { teamId: string };
    Querystring: { actor?: string; kind?: string; project?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>("/api/v1/teams/:teamId/audit", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.teamService.audit(token.user_id, req.params.teamId, req.query);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* A person's inbox, for an agent that watches comments, reviews and join requests. */
  app.get("/api/v1/notifications", async (req, reply) => {
    const token = await personToken(req, reply);
    if (!token) return;
    const result = await ctx.notificationService.list(token.user_id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/v1/notifications/read", async (req, reply) => {
    const token = await personToken(req, reply, "write");
    if (!token) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ctx.notificationService.markRead(token.user_id, body.ids);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  /* Personal favourites: only the token owner's list changes. */
  app.put<{ Params: { id: string } }>("/api/v1/projects/:id/star", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    await projects.star(found.project.id, found.token.user_id, now());
    return reply.send({ starred: true });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/star", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    await projects.unstar(found.project.id, found.token.user_id);
    return reply.send({ starred: false });
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/components", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const inventory = await buildComponentInventory(found.project.id, found.project.name, found.project.team_id);
    return reply.header("cache-control", "no-store").send(inventory);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/designs",
    { bodyLimit: ctx.config.maxDesignBytes },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      try {
        return await importDesignFor(found.project, found.token, req.body, req, reply, "API", "api");
      } catch (error) {
        if (error instanceof SliceError) return fail(reply, error.status, error.message, error.code);
        throw error;
      }
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/designs", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ designs: await designs.listMeta(found.project.id) });
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const design = await designs.load(found.project.id, decodeURIComponent(req.params.designId));
    if (!design) return fail(reply, 404, "设计稿不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ design });
  });

  app.delete<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const designId = decodeURIComponent(req.params.designId);
    const removed = await designs.remove(found.project.id, designId);
    if (removed) {
      await events.record(found.token.user_id, "design.deleted", { project: found.project.id }, now(), found.project.id, requestMeta(req));
    }
    return reply.send({ ok: true, removed });
  });

  /* Who opened/downloaded/shared/edited this project, for its managers. */
  app.get<{
    Params: { id: string };
    Querystring: { actor?: string; kind?: string; from?: string; to?: string; limit?: string; offset?: string };
  }>("/api/v1/projects/:id/audit", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    if (!found.access.manage) return fail(reply, 403, "只有项目管理员可以查看访问审计", "forbidden");
    const filters = {
      actor: req.query.actor ? String(req.query.actor) : "",
      kind: req.query.kind ? String(req.query.kind) : "",
      from: req.query.from ? String(req.query.from) : "",
      to: req.query.to ? String(req.query.to) : ""
    };
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = await events.listProject(found.project.id, { ...filters, limit, offset });
    const total = await events.countProject(found.project.id, filters);
    return reply.header("cache-control", "no-store").send({
      events: rows.map(publicEvent),
      actors: await projects.projectMembers(found.project.id),
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total
    });
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId/delivery", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const payload = await buildDelivery(found.project.id, found.project.name, found.project.team_id, decodeURIComponent(req.params.designId));
    if (!payload) return fail(reply, 404, "设计稿不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ delivery: payload.delivery });
  });

  app.get<{ Params: { id: string; designId: string }; Querystring: { files?: string; assets?: string } }>(
    "/api/v1/projects/:id/designs/:designId/package",
    async (req, reply) => {
      const wantsFiles = String(req.query.files || "") === "1";
      const wantsAssets = String(req.query.assets || "") === "1";
      const found = await projectFor(req, reply, req.params.id, wantsFiles);
      if (!found) return;
      if (wantsFiles && storage.driver !== "local") {
        return fail(reply, 400, "当前对象存储不支持服务端打包原始文件，请用 CLI + 下载 API", "unsupported_storage");
      }
      const pkg = await buildDeliveryPackage(found.project, decodeURIComponent(req.params.designId), wantsFiles, wantsAssets);
      if (!pkg) return fail(reply, 404, "设计稿不存在", "not_found");
      return reply
        .header("content-type", "application/zip")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(pkg.fileName))
        .header("cache-control", "no-store")
        .send(pkg.zip);
    }
  );

  /* The same ZIP for the signed-in web UI. The project token route stays the
     CLI/CI path; this one accepts the normal session so people can export
     without creating a token first. */
  app.get<{ Params: { id: string; designId: string }; Querystring: { files?: string; assets?: string } }>(
    "/api/projects/:id/designs/:designId/package",
    async (req, reply) => {
      const user = await auth.userFromToken(bearerToken(req));
      if (!user) return fail(reply, 401, "需要登录后才能导出交付包", "unauthorized");
      const access = await projects.access(user.id, req.params.id);
      if (!access) return fail(reply, 404, "项目不存在或没有权限", "not_found");
      const teamAdmin = access.teamRole === "owner" || access.teamRole === "admin";
      if (!(teamAdmin || access.projectRole || access.creator === user.id)) {
        return fail(reply, 403, "没有这个项目的权限", "forbidden");
      }
      const wantsFiles = String(req.query.files || "") === "1";
      const wantsAssets = String(req.query.assets || "") === "1";
      if (wantsFiles && storage.driver !== "local") {
        return fail(reply, 400, "当前对象存储不支持服务端打包原始文件，请用 CLI + 下载 API", "unsupported_storage");
      }
      const pkg = await buildDeliveryPackage(access as ProjectRow, decodeURIComponent(req.params.designId), wantsFiles, wantsAssets);
      if (!pkg) return fail(reply, 404, "设计稿不存在", "not_found");
      return reply
        .header("content-type", "application/zip")
        .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(pkg.fileName))
        .header("cache-control", "no-store")
        .send(pkg.zip);
    }
  );

  async function jobFor(req: Parameters<typeof bearerToken>[0], reply: Parameters<typeof fail>[0], jobId: string, download = false) {
    const token = await resolveToken(req);
    if (!token) {
      fail(reply, 401, "API Token 无效或已过期", "unauthorized");
      return null;
    }
    const job = slices.get(jobId);
    const projectId = job ? slices.jobProject(jobId) : "";
    if (!job || !projectId || (token.project_id && token.project_id !== projectId)) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    const project = await projects.byId(projectId);
    if (!project || project.deleted_at) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    const access = await tokenAccess(token, project);
    if (!access || !access.read || !hasScope(token, "read")) {
      fail(reply, 404, "切图任务不存在或已过期", "not_found");
      return null;
    }
    if (download && !hasScope(token, "download")) {
      fail(reply, 403, "这个 Token 没有下载权限", "forbidden");
      return null;
    }
    await tokens.touch(token.id, now());
    await auditTokenUse(req, token, project);
    return { job, token, project };
  }

  app.post<{ Params: { id: string; designId: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/designs/:designId/slices",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const body = (req.body || {}) as Record<string, unknown>;
      const rawMode = String(body.mode || "auto");
      const mode = rawMode === "manual" ? "manual" : rawMode === "board" ? "board" : rawMode === "marked" ? "marked" : "auto";
      const rawRender = String(body.renderMode || "auto");
      const renderMode = rawRender === "full" ? "full" : rawRender === "plate" ? "plate" : "auto";
      const rawBoard = body.boardIndex == null ? 0 : Number(body.boardIndex);
      if (!Number.isInteger(rawBoard) || rawBoard < 0) {
        return fail(reply, 400, "boardIndex 必须是非负整数", "bad_board");
      }
      try {
        const result = await slices.create({
          projectId: found.project.id,
          projectName: found.project.name,
          designId: decodeURIComponent(req.params.designId),
          boardIndex: rawBoard,
          mode,
          renderMode,
          boxes: Array.isArray(body.boxes) ? (body.boxes as never[]) : null,
          scales: Array.isArray(body.scales) ? (body.scales as number[]) : [1, 2],
          format: "png"
        });
        if (result.cached) return reply.header("cache-control", "no-store").send(result.job);
        return reply
          .code(202)
          .header("cache-control", "no-store")
          .header("location", "/api/v1/slice-jobs/" + encodeURIComponent(result.job.jobId))
          .send(result.job);
      } catch (error) {
        if (error instanceof SliceError) return fail(reply, error.status, error.message, error.code);
        throw error;
      }
    }
  );

  app.get<{ Params: { jobId: string } }>("/api/v1/slice-jobs/:jobId", async (req, reply) => {
    const found = await jobFor(req, reply, req.params.jobId);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ job: found.job });
  });

  app.get<{ Params: { jobId: string }; Querystring: { as?: string } }>("/api/v1/slice-jobs/:jobId/download", async (req, reply) => {
    const found = await jobFor(req, reply, req.params.jobId, true);
    if (!found) return;
    if (found.job.status !== "done") {
      return fail(reply, 409, found.job.status === "failed" ? "切图失败：" + found.job.error : "切图还没有完成", "not_ready");
    }
    const zip = await slices.archive(found.job.jobId);
    if (!zip) return fail(reply, 409, "切图文件已过期，请重新创建任务", "expired");
    const name = safeName(found.job.manifest && found.job.manifest.designName || "design") + "-slices.zip";
    if (req.query.as === "base64") {
      if (zip.length > BASE64_MAX_BYTES) {
        return fail(reply, 413, "切图压缩包太大，不能作为 base64 返回，请直接下载", "too_large_for_base64");
      }
      return reply.header("cache-control", "no-store").send({
        jobId: found.job.jobId,
        fileName: name,
        contentPath: "/api/v1/slice-jobs/" + encodeURIComponent(found.job.jobId) + "/download",
        contentBase64: zip.toString("base64")
      });
    }
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(name))
      .header("cache-control", "no-store")
      .send(zip);
  });

  app.get<{ Params: { jobId: string; sliceId: string }; Querystring: { scale?: string; as?: string } }>(
    "/api/v1/slice-jobs/:jobId/slices/:sliceId",
    async (req, reply) => {
      const found = await jobFor(req, reply, req.params.jobId, true);
      if (!found) return;
      if (found.job.status !== "done") {
        return fail(reply, 409, "切图还没有完成", "not_ready");
      }
      const scale = Number(req.query.scale == null ? 1 : req.query.scale);
      if (!Number.isFinite(scale) || scale <= 0) return fail(reply, 400, "scale 无效", "bad_scale");
      const slice = await slices.readSlice(found.job.jobId, decodeURIComponent(req.params.sliceId), scale);
      if (!slice) return fail(reply, 404, "切图不存在或已过期", "not_found");
      if (req.query.as === "base64") {
        if (slice.bytes.length > BASE64_MAX_BYTES) {
          return fail(reply, 413, "切图文件太大，不能作为 base64 返回，请直接下载", "too_large_for_base64");
        }
        return reply.header("cache-control", "no-store").send({
          jobId: found.job.jobId,
          sliceId: decodeURIComponent(req.params.sliceId),
          scale,
          mime: "image/png",
          contentPath: "/api/v1/slice-jobs/" + encodeURIComponent(found.job.jobId) + "/slices/" + encodeURIComponent(decodeURIComponent(req.params.sliceId)) + "?scale=" + scale,
          contentBase64: slice.bytes.toString("base64")
        });
      }
      return reply
        .header("content-type", "image/png")
        .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent(path.basename(slice.entry.path)))
        .header("cache-control", "private, max-age=3600")
        .send(slice.bytes);
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/slice-cache", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ cache: await slices.stats(found.project.id) });
  });

  /* A comment as the API gives it: what the page shows of it, and the name of who wrote it. */
  function apiComment(row: Parameters<typeof publicComment>[0]) {
    return { ...publicComment(row), userName: (row as { user_name?: string | null }).user_name || "" };
  }

  /* The comments of a project, all of them or only those of a status and of a design. */
  app.get<{ Params: { id: string }; Querystring: { status?: string; designId?: string } }>(
    "/api/v1/projects/:id/comments",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id);
      if (!found) return;
      const status = req.query.status ? String(req.query.status) : "";
      if (status && status !== "open" && status !== "resolved" && status !== "approved") {
        return fail(reply, 400, "评论状态无效", "bad_status");
      }
      const designId = req.query.designId ? String(req.query.designId) : "";
      const rows = await comments.listByProject(found.project.id);
      return reply.header("cache-control", "no-store").send({
        comments: rows
          .filter((row) => (!status || publicComment(row).status === status) && (!designId || row.design_id === designId))
          .map(apiComment)
      });
    }
  );

  app.get<{ Params: { id: string; commentId: string } }>("/api/v1/projects/:id/comments/:commentId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const row = await comments.byId(decodeURIComponent(req.params.commentId));
    if (!row || row.project_id !== found.project.id) return fail(reply, 404, "评论不存在", "not_found");
    const view = await ctx.commentService.view(row);
    return reply.header("cache-control", "no-store").send({ comment: { ...view.comment, userName: view.userName, reviewerName: view.reviewerName } });
  });

  /* A comment made or changed through the API is the owner of the token speaking. It is made as from the page,
     by the same code, so the project hears of it the same way; the audit says that the API was the way. */
  async function tokenActor(token: AccessTokenRow) {
    const user = await ctx.users.byId(token.user_id);
    return { id: token.user_id, name: user ? user.name : "" };
  }
  const commentAnswer = (reply: Parameters<typeof fail>[0], status: number, result: Awaited<ReturnType<typeof ctx.commentService.create>>) => {
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    const { comment, userName, reviewerName } = result.value;
    return reply.code(status).header("cache-control", "no-store").send({ comment: { ...comment, userName, reviewerName } });
  };

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/comments", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const designId = body.designId ? String(body.designId) : null;
    if (designId && !(await designs.load(found.project.id, designId))) return fail(reply, 404, "设计稿不存在", "not_found");
    return commentAnswer(reply, 201, await ctx.commentService.create({
      project: found.project,
      actor: await tokenActor(found.token),
      body: String(body.body || ""),
      fileId: body.fileId ? String(body.fileId) : null,
      designId,
      boardIndex: Number(body.boardIndex) || 0,
      x: Number(body.x) || 0,
      y: Number(body.y) || 0,
      parentId: body.parentId ? String(body.parentId) : null,
      mentions: Array.isArray(body.mentions) ? (body.mentions as unknown[]) : [],
      reviewerId: body.reviewerId ? String(body.reviewerId) : null,
      via: "api",
      meta: requestMeta(req)
    }));
  });

  app.patch<{ Params: { id: string; commentId: string }; Body: Record<string, unknown> }>(
    "/api/v1/projects/:id/comments/:commentId",
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      const body = (req.body || {}) as Record<string, unknown>;
      return commentAnswer(reply, 200, await ctx.commentService.change({
        project: found.project,
        actor: await tokenActor(found.token),
        commentId: decodeURIComponent(req.params.commentId),
        change: {
          ...(body.body !== undefined ? { body: String(body.body) } : {}),
          ...(body.status !== undefined ? { status: String(body.status || "") } : {}),
          ...(body.resolved !== undefined ? { resolved: Boolean(body.resolved) } : {}),
          ...(body.reviewerId !== undefined ? { reviewerId: body.reviewerId ? String(body.reviewerId) : null } : {})
        },
        canManage: found.access.manage,
        via: "api",
        meta: requestMeta(req)
      }));
    }
  );

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.settings(found.token.user_id, found.project.id);
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.save(found.token.user_id, found.project.id, (req.body || {}) as {
      expiresInDays?: number | null;
      password?: string | null;
      allowDownload?: boolean;
      allowVersions?: boolean;
      watermark?: boolean;
    }, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.header("cache-control", "no-store").send(result.value);
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/share", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const result = await ctx.shareService.remove(found.token.user_id, found.project.id, requestMeta(req));
    if (!result.ok) return fail(reply, result.failure.status, result.failure.message, result.failure.code);
    return reply.send(result.value);
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/tokens", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const rows = await tokens.listForProject(found.project.id);
    return reply.header("cache-control", "no-store").send({ tokens: rows.map(publicToken) });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/tokens", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    /* a token cannot hand out what it has not got itself */
    const granted = grantedScopes(found.token, body.scopes, PROJECT_SCOPES);
    if (!granted.ok) {
      return fail(reply, 403, "这个 Token 自己没有 " + granted.missing.join("、") + " 权限，不能授予", "forbidden");
    }
    const issued = await ctx.tokenService.issue({
      user: found.token.user_id,
      project: found.project.id,
      name: String(body.name || "API Token").trim().slice(0, 60) || "API Token",
      scopes: granted.scopes,
      expiresInDays: Number(body.expiresInDays),
      meta: requestMeta(req)
    });
    return reply.code(201).header("cache-control", "no-store").send({ token: issued.token, record: publicToken(issued.record) });
  });

  app.delete<{ Params: { id: string; tokenId: string } }>("/api/v1/projects/:id/tokens/:tokenId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const row = await tokens.byId(req.params.tokenId);
    if (!row || row.project_id !== found.project.id) return fail(reply, 404, "Token 不存在", "not_found");
    await ctx.tokenService.revoke(row, found.token.user_id, requestMeta(req));
    return reply.send({ ok: true });
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({ webhook: await ctx.webhook.get(found.project.id) });
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const config = await ctx.webhook.save(found.project.id, {
        url: String(body.url || ""),
        secret: body.secret === undefined ? undefined : String(body.secret || ""),
        events: Array.isArray(body.events) ? body.events.map((item) => String(item)) : undefined,
        format: body.format === undefined ? undefined : String(body.format),
        enabled: body.enabled === undefined ? undefined : Boolean(body.enabled),
        notifyFailures: body.notifyFailures === undefined ? undefined : Boolean(body.notifyFailures)
      });
      let host = "";
      try { host = new URL(String(config && config.url)).hostname; } catch (error) { host = ""; }
      await events.record(found.token.user_id, "webhook.updated", {
        project: found.project.id,
        host,
        events: config ? config.events : [],
        format: config ? config.format : "",
        enabled: config ? config.enabled : false,
        notifyFailures: config ? config.notifyFailures : false
      }, now(), found.project.id, requestMeta(req));
      return reply.send({ webhook: config });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/webhook", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const removed = await ctx.webhook.remove(found.project.id);
    if (removed) await events.record(found.token.user_id, "webhook.removed", { project: found.project.id }, now(), found.project.id, requestMeta(req));
    return reply.send({ ok: true, removed });
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; event?: string; ok?: string } }>("/api/v1/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const limit = Number(req.query.limit) || 20;
    const event = String(req.query.event || "").slice(0, 60);
    const okRaw = String(req.query.ok === undefined ? "" : req.query.ok);
    const ok = okRaw === "1" ? 1 : okRaw === "0" ? 0 : undefined;
    return reply.header("cache-control", "no-store").send({
      deliveries: await ctx.webhook.deliveries(found.project.id, limit, { event: event || undefined, ok })
    });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/projects/:id/webhook/deliveries", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const removed = await ctx.webhook.clearDeliveries(found.project.id);
    await events.record(found.token.user_id, "webhook.cleared", { project: found.project.id, removed }, now(), found.project.id, requestMeta(req));
    return reply.send({ ok: true, removed });
  });

  app.post<{ Params: { id: string; deliveryId: string } }>("/api/v1/projects/:id/webhook/deliveries/:deliveryId/resend", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    try {
      const result = await ctx.webhook.resend(
        { id: found.project.id, name: found.project.name, teamId: found.project.team_id },
        decodeURIComponent(req.params.deliveryId)
      );
      await events.record(found.token.user_id, "webhook.resent", {
        project: found.project.id,
        deliveryId: result.deliveryId,
        event: result.event || "",
        ok: result.ok,
        status: result.status
      }, now(), found.project.id, requestMeta(req));
      return reply.send({ result });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>("/api/v1/projects/:id/webhook/test", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    try {
      const result = await ctx.webhook.test({ id: found.project.id, name: found.project.name, teamId: found.project.team_id });
      await events.record(found.token.user_id, "webhook.tested", { project: found.project.id, ok: result.ok, status: result.status }, now(), found.project.id, requestMeta(req));
      return reply.send({ result });
    } catch (error) {
      if (error instanceof WebhookError) return fail(reply, error.status, error.message, error.code);
      throw error;
    }
  });

  app.get<{ Params: { id: string; designId: string } }>("/api/v1/projects/:id/designs/:designId/versions", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const designId = decodeURIComponent(req.params.designId);
    return reply.header("cache-control", "no-store").send({ versions: await designs.listVersions(found.project.id, designId) });
  });

  app.get<{ Params: { id: string; designId: string; versionNo: string } }>("/api/v1/projects/:id/designs/:designId/versions/:versionNo", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const designId = decodeURIComponent(req.params.designId);
    const versionNo = Number.parseInt(req.params.versionNo, 10);
    if (!Number.isFinite(versionNo) || versionNo < 1) return fail(reply, 400, "版本号无效", "bad_version");
    const version = await designs.loadVersion(found.project.id, designId, versionNo);
    if (!version) return fail(reply, 404, "这个版本不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ version: version.meta, design: version.payload });
  });

  app.post<{ Params: { id: string; designId: string; versionNo: string } }>("/api/v1/projects/:id/designs/:designId/versions/:versionNo/restore", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, true);
    if (!found) return;
    const designId = decodeURIComponent(req.params.designId);
    const versionNo = Number.parseInt(req.params.versionNo, 10);
    if (!Number.isFinite(versionNo) || versionNo < 1) return fail(reply, 400, "版本号无效", "bad_version");
    const version = await designs.loadVersion(found.project.id, designId, versionNo);
    if (!version) return fail(reply, 404, "这个版本不存在", "not_found");
    const meta = await designs.save(found.project.id, null, {
      id: designId,
      name: version.meta.name,
      format: version.meta.format,
      parserVersion: version.meta.parserVersion,
      artboards: version.meta.artboards,
      layers: version.meta.layers,
      body: version.payload
    }, now());
    await events.record(found.token.user_id, "design.restored", { project: found.project.id, id: designId, version: versionNo }, now(), found.project.id, requestMeta(req));
    void ctx.webhook.emit({ id: found.project.id, name: found.project.name, teamId: found.project.team_id }, "design.restored", {
      designId,
      version: versionNo,
      name: version.meta.name
    });
    return reply.send({ design: meta, restoredFrom: versionNo });
  });

  app.get<{ Params: { id: string } }>("/api/v1/projects/:id/files", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    return reply.header("cache-control", "no-store").send({
      files: (await files.listByProject(found.project.id)).map((row) => apiFile(row, found.project.id))
    });
  });

  app.get<{ Params: { id: string; fileId: string } }>("/api/v1/projects/:id/files/:fileId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id);
    if (!found) return;
    const row = await files.inProject(found.project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ file: apiFile(row, found.project.id) });
  });

  /* A file comes in as the page sends it — the bytes as application/octet-stream with x-file-* headers — or as
     JSON: the bytes in base64, or a URL for the server to fetch itself (the webhook rule decides which
     addresses it may ask). The limit on what is stored is the server's upload limit, whichever way it comes. */
  app.post<{ Params: { id: string } }>(
    "/api/v1/projects/:id/files",
    { bodyLimit: Math.ceil(ctx.config.maxUploadBytes * 1.4) + 262144 },
    async (req, reply) => {
      const found = await projectFor(req, reply, req.params.id, false, true);
      if (!found) return;
      const actor = await tokenActor(found.token);
      const project = found.project;
      const answer = (stored: Awaited<ReturnType<typeof ctx.fileService.store>>) => {
        if (!stored.ok) return fail(reply, stored.failure.status, stored.failure.message, stored.failure.code);
        if (stored.value.duplicate) return reply.send({ file: apiFile(stored.value.file, project.id), duplicate: true });
        return reply.code(201).send({ file: apiFile(stored.value.file, project.id) });
      };
      const type = String(req.headers["content-type"] || "");
      if (!type.startsWith("application/json")) {
        const received = await ctx.fileService.receive(req);
        if (received === "gone") return reply.hijack();
        if (!received.ok) {
          if (received.failure.status === 413) reply.header("connection", "close");
          return fail(reply, received.failure.status, received.failure.message, received.failure.code);
        }
        return answer(await ctx.fileService.store({
          project,
          actor,
          spooled: received.value,
          name: decodeHeader(req.headers["x-file-name"]) || "未命名文件",
          kind: String(req.headers["x-file-kind"] || "unknown"),
          boards: Number.parseInt(String(req.headers["x-file-boards"] || "0"), 10) || 0,
          meta: decodeHeader(req.headers["x-file-meta"]),
          request: requestMeta(req)
        }));
      }
      const body = (req.body || {}) as Record<string, unknown>;
      let spooled: SpooledUpload;
      let name = String(body.name || "").trim().slice(0, 240);
      if (body.url !== undefined && body.url !== "") {
        const fetched = await ctx.fileService.fromUrl(String(body.url));
        if (!fetched.ok) return fail(reply, fetched.failure.status, fetched.failure.message, fetched.failure.code);
        spooled = fetched.value;
        if (!name) {
          try { name = decodeURIComponent(new URL(String(body.url)).pathname.split("/").pop() || ""); } catch (error) { name = ""; }
        }
      } else {
        const content = String(body.contentBase64 || "");
        if (!content) return fail(reply, 400, "文件是空的", "empty_file");
        /* Buffer.from silently drops what is not base64; check it really is first. */
        const normalized = content.replace(/\s+/g, "");
        if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
          return fail(reply, 400, "contentBase64 不是 base64", "bad_content");
        }
        const bytes = Buffer.from(normalized, "base64");
        if (!bytes.length) return fail(reply, 400, "文件是空的", "empty_file");
        const received = await ctx.fileService.receive({
          headers: { "content-length": bytes.length },
          body: Readable.from([bytes]),
          raw: req.raw
        });
        if (received === "gone") return reply.hijack();
        if (!received.ok) return fail(reply, received.failure.status, received.failure.message, received.failure.code);
        spooled = received.value;
      }
      return answer(await ctx.fileService.store({
        project,
        actor,
        spooled,
        name: name || "未命名文件",
        kind: typeof body.kind === "string" ? body.kind : "unknown",
        boards: Number(body.boards) || 0,
        meta: body.meta === undefined ? "" : JSON.stringify(body.meta).slice(0, 200000),
        request: requestMeta(req)
      }));
    }
  );

  /* The bytes. `as=base64` answers JSON with them in base64, for a client that cannot read a stream; a file
     over BASE64_MAX_BYTES is refused that way and has to be streamed. */
  app.get<{ Params: { id: string; fileId: string }; Querystring: { as?: string } }>("/api/v1/projects/:id/files/:fileId/content", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, true);
    if (!found) return;
    const row = await files.inProject(found.project.id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    if (req.query.as === "base64") {
      const content = await ctx.fileService.base64(row);
      if (!content.ok) return fail(reply, content.failure.status, content.failure.message, content.failure.code);
      return reply.header("cache-control", "no-store").send({ file: apiFile(row, found.project.id), contentBase64: content.value });
    }
    return ctx.fileService.send(reply, row, "no-store");
  });

  /* Remove a file from a project. Its bytes go only when no other file is made of them. */
  app.delete<{ Params: { id: string; fileId: string } }>("/api/v1/projects/:id/files/:fileId", async (req, reply) => {
    const found = await projectFor(req, reply, req.params.id, false, false, true);
    if (!found) return;
    const removed = await ctx.fileService.remove({
      project: found.project,
      actor: { id: found.token.user_id },
      fileId: decodeURIComponent(req.params.fileId),
      request: requestMeta(req)
    });
    if (!removed.ok) return fail(reply, removed.failure.status, removed.failure.message, removed.failure.code);
    return reply.send({ ok: true, ...removed.value });
  });

  /* Remote MCP over Streamable HTTP, using the same project API token and the
     same read-only tools as the local stdio server. Tool calls are executed
     through the existing v1 routes so permissions stay in one place. */
  const mcpCore = require("../../../mcp/core.js");
  app.post("/mcp", async (req, reply) => {
    const authorization = String(req.headers.authorization || "");
    if (!/^bearer\s+/i.test(authorization)) {
      return reply
        .code(401)
        .header("www-authenticate", "Bearer resource_metadata=\"" + publicOrigin(req, ctx.config) + "/.well-known/oauth-protected-resource\"")
        .send({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing project API token" } });
    }
    const token = await resolveToken(req);
    if (!token) {
      return reply
        .code(401)
        .header("www-authenticate", "Bearer resource_metadata=\"" + publicOrigin(req, ctx.config) + "/.well-known/oauth-protected-resource\"")
        .send({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "API Token 无效或已过期" } });
    }
    const api = mcpCore.createApi({
      defaultProject: token.project_id || "",
      async request(pathname: string, options?: { method?: string; body?: unknown }) {
        const method = (options && options.method) || "GET";
        const headers: Record<string, string> = { authorization };
        let payload: string | undefined;
        if (options && options.body !== undefined) {
          headers["content-type"] = "application/json";
          payload = JSON.stringify(options.body);
        }
        const response = await app.inject({ method, url: pathname, headers, payload });
        let parsed: any = null;
        try { parsed = response.body ? JSON.parse(response.body) : null; } catch (error) { parsed = null; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const message = parsed && parsed.error && parsed.error.message
            ? parsed.error.message
            : "HTTP " + response.statusCode;
          throw new Error(message);
        }
        return parsed;
      }
    });
    const body = req.body as unknown;
    const messages = Array.isArray(body) ? body : [body];
    const responses: unknown[] = [];
    for (const message of messages) {
      const response = await mcpCore.handleRpc(api, message);
      if (response) responses.push(response);
    }
    if (!responses.length) return reply.code(202).send();
    return reply
      .header("cache-control", "no-store")
      .send(Array.isArray(body) ? responses : responses[0]);
  });
  app.get("/mcp", async (_req, reply) => {
    return reply.code(405).header("allow", "POST").send({ error: "Use POST /mcp with an MCP JSON-RPC request" });
  });
  app.delete("/mcp", async (_req, reply) => {
    return reply.code(204).send();
  });
}
