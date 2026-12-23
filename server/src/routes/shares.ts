import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { now, uid } from "../db";
import { bearerToken, fail, publicFile, publicProject, requestMeta } from "../http";
import { hashPassword, verifyPassword } from "../services/auth";
import type { Context } from "../context";
import type { ShareRow, ProjectRow } from "../types";

/* How far a share password can be guessed. Per address, five wrong guesses
   pause that address for a minute. Per link, twenty wrong guesses within
   fifteen minutes from anywhere close the link's password for fifteen minutes,
   so a bot that changes address with every request gets no further than one
   that stays put. A wrong guess is only counted while the window runs, and the
   owner's saving the share settings forgets both. */
const SHARE_MAX_FAILURES = 5;
const SHARE_LOCK_MS = 60_000;
const SHARE_LINK_MAX_FAILURES = 20;
const SHARE_LINK_WINDOW_MS = 15 * 60_000;
const SHARE_LINK_LOCK_MS = 15 * 60_000;

interface Guesses {
  count: number;
  since: number;
  until: number;
}

const shareFailures = new Map<string, Guesses>();
const linkFailures = new Map<string, Guesses>();

function forgetOld(map: Map<string, Guesses>) {
  const at = Date.now();
  for (const [key, row] of map) {
    if (row.since + SHARE_LINK_WINDOW_MS <= at) map.delete(key);
  }
}

function forgetGuesses(token: string) {
  linkFailures.delete(token);
  for (const key of Array.from(shareFailures.keys())) {
    if (key.indexOf(token + "|") === 0) shareFailures.delete(key);
  }
}

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".sketch": "application/octet-stream",
  ".psd": "application/octet-stream",
  ".fig": "application/octet-stream"
};

function sharePath(token: string) {
  return "/api/share/" + token;
}

function shareWebPath(token: string) {
  return "/#/share/" + token;
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString();
}

export function shareRoutes(app: FastifyInstance, ctx: Context) {
  const { auth, projects, shares, files, comments, designs, storage, events } = ctx;

  async function caller(req: Parameters<typeof bearerToken>[0]) {
    return auth.userFromToken(bearerToken(req));
  }

  function passwordFrom(req: Parameters<typeof bearerToken>[0]): string {
    const header = String(req.headers["x-share-password"] || "");
    if (header) return header;
    const query = (req.query as { password?: string } | undefined)?.password;
    return query ? String(query) : "";
  }

  /* Only the project's managers (team owners/admins, project manager, creator)
     may read or change the share settings. */
  async function manageProject(userId: string, projectId: string) {
    const row = await projects.access(userId, projectId);
    if (!row) return { status: 404 as const };
    const teamAdmin = row.teamRole === "owner" || row.teamRole === "admin";
    if (!(teamAdmin || row.projectRole === "manager" || row.creator === userId)) return { status: 403 as const };
    return { project: row as ProjectRow };
  }

  /* Reads a share for a visitor: expiry, password, then a visit is recorded
     unless this is a subresource (a design or a file) of a page already opened. */
  async function openShare(req: Parameters<typeof bearerToken>[0], reply: FastifyReply, recordVisit = true) {
    const token = String((req.params as { token?: string }).token || "");
    const share = await shares.byToken(token);
    if (!share) {
      fail(reply, 404, "分享链接不存在或已取消", "not_found");
      return null;
    }
    if (share.expires_at && share.expires_at < now()) {
      fail(reply, 410, "分享链接已过期", "expired");
      return null;
    }
    /* A project in the recycle bin must look like a missing link even before the
       password gate, otherwise a visitor sees "password required" for a link
       whose project is already gone. */
    const targetProject = await projects.byId(share.project_id);
    if (!targetProject || targetProject.deleted_at) {
      fail(reply, 404, "分享链接不存在或已取消", "not_found");
      return null;
    }
    if (share.password_hash) {
      const at = Date.now();
      const key = token + "|" + requestMeta(req).ip;
      let attempt = shareFailures.get(key);
      let link = linkFailures.get(token);
      const pausedUntil = Math.max(attempt && attempt.until > at ? attempt.until : 0, link && link.until > at ? link.until : 0);
      if (pausedUntil) {
        const retry = Math.ceil((pausedUntil - at) / 1000);
        reply.code(429).header("retry-after", String(retry));
        fail(reply, 429, "密码尝试过多，请 " + retry + " 秒后再试", "too_many_attempts");
        return null;
      }
      /* a pause that is over, and guesses older than the window, are forgotten */
      if (attempt && (attempt.until || attempt.since + SHARE_LINK_WINDOW_MS <= at)) shareFailures.delete(key);
      if (link && link.since + SHARE_LINK_WINDOW_MS <= at) linkFailures.delete(token);
      attempt = shareFailures.get(key);
      link = linkFailures.get(token);
      const supplied = passwordFrom(req);
      if (!supplied) {
        reply.code(401).header("x-share-password", "required");
        fail(reply, 401, "这个分享链接需要密码", "password_required");
        return null;
      }
      if (!verifyPassword(supplied, share.password_salt || "", share.password_hash)) {
        attempt = attempt || { count: 0, since: at, until: 0 };
        attempt.count += 1;
        if (attempt.count >= SHARE_MAX_FAILURES) {
          attempt.count = 0;
          attempt.until = at + SHARE_LOCK_MS;
        }
        shareFailures.set(key, attempt);
        link = link || { count: 0, since: at, until: 0 };
        link.count += 1;
        if (link.count >= SHARE_LINK_MAX_FAILURES) {
          link.count = 0;
          link.until = at + SHARE_LINK_LOCK_MS;
        }
        linkFailures.set(token, link);
        if (shareFailures.size > 5000) forgetOld(shareFailures);
        if (linkFailures.size > 5000) forgetOld(linkFailures);
        fail(reply, 401, "密码不正确", "password_wrong");
        return null;
      }
      shareFailures.delete(key);
    }
    if (recordVisit) {
      await shares.touchVisit(token, now());
      await events.record(null, "share.visited", { project: share.project_id, token }, now(), share.project_id, requestMeta(req));
      /* The row was read before the increment, so report the visit we just made. */
      const fresh = { ...share, visits: Number(share.visits || 0) + 1, last_visit_at: now() };
      return fresh as ShareRow;
    }
    return share as ShareRow;
  }

  /* The owner's view of the link and its settings. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/share", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const access = await manageProject(user.id, req.params.id);
    if ("status" in access) return access.status === 403 ? fail(reply, 403, "没有这个项目的权限", "forbidden") : fail(reply, 404, "项目不存在或没有权限", "not_found");
    const project = access.project;
    const share = await shares.byProject(project.id);
    if (!share) return reply.send({ share: null });
    return reply.send({
      share: {
        token: share.token,
        path: sharePath(share.token),
        webPath: shareWebPath(share.token),
        createdAt: share.created_at,
        expiresAt: share.expires_at,
        allowDownload: share.allow_download === 1,
        allowVersions: share.allow_versions === 1,
        watermark: share.watermark === 1,
        hasPassword: Boolean(share.password_hash),
        visits: share.visits,
        lastVisitAt: share.last_visit_at
      }
    });
  });

  /* Creates the link, or changes its options when it already exists. */
  app.post<{ Params: { id: string } }>("/api/projects/:id/share", async (req, reply) => {
    const user = await caller(req);
    if (!user) return fail(reply, 401, "需要先登录", "unauthorized");
    const access = await manageProject(user.id, req.params.id);
    if ("status" in access) return access.status === 403 ? fail(reply, 403, "没有这个项目的权限", "forbidden") : fail(reply, 404, "项目不存在或没有权限", "not_found");
    const project = access.project;

    const body = (req.body || {}) as {
      expiresInDays?: number | null;
      password?: string | null;
      allowDownload?: boolean;
      allowVersions?: boolean;
      watermark?: boolean;
    };
    const expiresAt =
      body.expiresInDays == null
        ? undefined
        : Number(body.expiresInDays) > 0
          ? daysFromNow(Number(body.expiresInDays))
          : null;
    const allowDownload = body.allowDownload == null ? undefined : body.allowDownload ? 1 : 0;
    const allowVersions = body.allowVersions == null ? undefined : body.allowVersions ? 1 : 0;
    const watermark = body.watermark == null ? undefined : body.watermark ? 1 : 0;
    const password = body.password === undefined ? undefined : String(body.password || "");

    let share = await shares.byProject(project.id);
    if (!share) {
      const token = uid("s").replace("s_", "");
      const patch: Partial<ShareRow> = {};
      if (password) {
        const { salt, hash } = hashPassword(password);
        patch.password_hash = hash;
        patch.password_salt = salt;
      }
      share = await shares.create({
        token,
        project_id: project.id,
        user_id: user.id,
        created_at: now(),
        expires_at: expiresAt === undefined ? null : expiresAt,
        password_hash: patch.password_hash || null,
        password_salt: patch.password_salt || null,
        allow_download: allowDownload == null ? 1 : allowDownload,
        allow_versions: allowVersions == null ? 0 : allowVersions,
        watermark: watermark == null ? 0 : watermark,
        visits: 0,
        last_visit_at: null
      });
      await events.record(user.id, "share.created", { project: project.id }, now(), project.id, requestMeta(req));
    } else {
      /* the owner has looked at this link: a password that was closed by
         guessing is opened again */
      forgetGuesses(share.token);
      const patch: Parameters<typeof shares.update>[1] = {};
      if (expiresAt !== undefined) patch.expires_at = expiresAt;
      if (allowDownload !== undefined) patch.allow_download = allowDownload;
      if (allowVersions !== undefined) patch.allow_versions = allowVersions;
      if (watermark !== undefined) patch.watermark = watermark;
      if (password !== undefined) {
        if (password) {
          const { salt, hash } = hashPassword(password);
          patch.password_hash = hash;
          patch.password_salt = salt;
        } else {
          patch.password_hash = null;
          patch.password_salt = null;
        }
      }
      if (Object.keys(patch).length) {
        await shares.update(share.token, patch);
        await events.record(user.id, "share.updated", { project: project.id }, now(), project.id, requestMeta(req));
        share = (await shares.byToken(share.token)) as ShareRow;
      }
    }

    return reply.send({
      token: share.token,
      path: sharePath(share.token),
      webPath: shareWebPath(share.token),
      expiresAt: share.expires_at,
      allowDownload: share.allow_download === 1,
      allowVersions: share.allow_versions === 1,
      watermark: share.watermark === 1,
      hasPassword: Boolean(share.password_hash),
      visits: share.visits,
      lastVisitAt: share.last_visit_at
    });
  });

  app.get<{ Params: { token: string } }>("/api/share/:token", async (req, reply) => {
    const share = await openShare(req, reply);
    if (!share) return reply;
    const project = await projects.byId(share.project_id);
    if (!project || project.deleted_at) return fail(reply, 404, "项目已删除", "not_found");
    const stats = await projects.fileStats(project.id);
    return reply.send({
      share: {
        allowDownload: share.allow_download === 1,
        allowVersions: share.allow_versions === 1,
        watermark: share.watermark === 1,
        expiresAt: share.expires_at,
        visits: share.visits,
        createdAt: share.created_at
      },
      project: publicProject(project, "", stats),
      designs: (await designs.listMeta(project.id)).map((row) => ({
        id: row.id,
        name: row.name,
        format: row.format,
        artboards: row.artboards,
        layers: row.layers,
        updatedAt: row.updatedAt
      })),
      files: (await files.listByProject(project.id)).map(publicFile),
      comments: (await comments.listByProject(project.id)).map((row) => ({
        id: row.id,
        body: row.body,
        boardIndex: row.board_index,
        designId: row.design_id,
        x: row.x,
        y: row.y,
        parentId: row.parent_id,
        status: row.status || (row.resolved_at ? "resolved" : "open"),
        reviewerId: row.reviewer_id || null,
        reviewerName: (row as typeof row & { reviewer_name?: string | null }).reviewer_name || "",
        resolvedAt: row.resolved_at,
        approvedAt: row.approved_at || null,
        userName: (row as typeof row & { user_name?: string | null }).user_name || "",
        createdAt: row.created_at
      }))
    });
  });

  /* One design's parsed artboards for the public viewer. The page itself has
     already been opened once, so this doesn't count as another visit. */
  app.get<{ Params: { token: string; designId: string } }>("/api/share/:token/designs/:designId", async (req, reply) => {
    const share = await openShare(req, reply, false);
    if (!share) return reply;
    const project = await projects.byId(share.project_id);
    if (!project || project.deleted_at) return fail(reply, 404, "项目已删除", "not_found");
    const design = await designs.load(project.id, decodeURIComponent(req.params.designId));
    if (!design) return fail(reply, 404, "设计稿不存在", "not_found");
    return reply.header("cache-control", "no-store").send({ design });
  });

  /* Historical versions are opt-in per link: old versions may contain content
     the owner removed from the current design. */
  app.get<{ Params: { token: string; designId: string } }>(
    "/api/share/:token/designs/:designId/versions",
    async (req, reply) => {
      const share = await openShare(req, reply, false);
      if (!share) return reply;
      if (share.allow_versions !== 1) return fail(reply, 403, "这个分享链接不提供历史版本", "versions_disabled");
      const project = await projects.byId(share.project_id);
      if (!project || project.deleted_at) return fail(reply, 404, "项目已删除", "not_found");
      const designId = decodeURIComponent(req.params.designId);
      const current = await designs.load(project.id, designId);
      if (!current) return fail(reply, 404, "设计稿不存在", "not_found");
      const versions = await designs.listVersions(project.id, designId);
      return reply.header("cache-control", "no-store").send({
        versions: versions.map((row) => ({
          versionNo: row.versionNo,
          name: row.name,
          artboards: row.artboards,
          layers: row.layers,
          bytes: row.bytes,
          createdAt: row.createdAt
        }))
      });
    }
  );

  app.get<{ Params: { token: string; designId: string; versionNo: string } }>(
    "/api/share/:token/designs/:designId/versions/:versionNo",
    async (req, reply) => {
      const share = await openShare(req, reply, false);
      if (!share) return reply;
      if (share.allow_versions !== 1) return fail(reply, 403, "这个分享链接不提供历史版本", "versions_disabled");
      const project = await projects.byId(share.project_id);
      if (!project || project.deleted_at) return fail(reply, 404, "项目已删除", "not_found");
      const versionNo = Number(req.params.versionNo);
      if (!Number.isFinite(versionNo) || versionNo <= 0) return fail(reply, 400, "版本号不正确", "bad_version");
      const found = await designs.loadVersion(project.id, decodeURIComponent(req.params.designId), versionNo);
      if (!found) return fail(reply, 404, "这个版本不存在", "not_found");
      return reply.header("cache-control", "no-store").send({ version: found.meta, design: found.payload });
    }
  );

  /* A visitor downloads an original file through the link, if downloads are on. */
  app.get<{ Params: { token: string; fileId: string } }>("/api/share/:token/files/:fileId", async (req, reply) => {
    const share = await openShare(req, reply, false);
    if (!share) return reply;
    if (share.allow_download !== 1) return fail(reply, 403, "这个分享链接不允许下载文件", "download_disabled");
    const row = await files.inProject(share.project_id, decodeURIComponent(req.params.fileId));
    if (!row) return fail(reply, 404, "文件不存在", "not_found");
    if (storage.driver === "s3") {
      const url = await storage.url(row.storage_key);
      return reply.header("cache-control", "no-store").redirect(url as string);
    }
    const ext = (path.extname(row.name) || "").toLowerCase();
    const inlineSafe = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].includes(ext);
    return reply
      .header("content-type", inlineSafe ? (MIME[ext] || "application/octet-stream") : "application/octet-stream")
      .header("content-disposition", (inlineSafe ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(row.name))
      .header("cache-control", "private, max-age=60")
      .send(storage.createReadStream(row.storage_key));
  });
}
