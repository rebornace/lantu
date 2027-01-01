import path from "node:path";
import { now, uid } from "../db";
import { publicFile, publicProject } from "../http";
import { hashPassword, verifyPassword } from "./auth";
import type { ShareRow } from "../types";
import type { commentsRepo, eventsRepo, filesRepo, sharesRepo } from "../repositories/collab";
import type { designsRepo } from "../repositories/designs";
import type { projectsRepo } from "../repositories/projects";
import type { StorageDriver } from "../storage";

/* A project's share link: the owner's settings, a visitor's way in (with its password gate and visit count), and
   the public view of the project, its designs, versions and files. The page, the v1 API and, through it, the CLI
   and MCP all go through this one code. A failure carries the answer to give. */

export type ShareFailure = { status: number; code: string; message: string; headers?: Record<string, string> };
export type ShareResult<T> = ({ ok: true; value: T } | { ok: false; failure: ShareFailure });

export interface ShareMeta {
  ip?: string;
  userAgent?: string;
}

export interface OwnerShare {
  token: string;
  path: string;
  webPath: string;
  createdAt: string;
  expiresAt: string | null;
  allowDownload: boolean;
  allowVersions: boolean;
  watermark: boolean;
  hasPassword: boolean;
  visits: number;
  lastVisitAt: string | null;
}

interface Access {
  password?: string;
  ip?: string;
  meta?: ShareMeta;
}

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

function refused<T = never>(status: number, code: string, message: string, headers?: Record<string, string>): ShareResult<T> {
  return { ok: false, failure: headers ? { status, code, message, headers } : { status, code, message } };
}

export function ownerShare(share: ShareRow): OwnerShare {
  return {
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
  };
}

export function createShareService(deps: {
  projects: Pick<ReturnType<typeof projectsRepo>, "access" | "byId" | "fileStats">;
  shares: ReturnType<typeof sharesRepo>;
  files: Pick<ReturnType<typeof filesRepo>, "listByProject" | "inProject">;
  comments: Pick<ReturnType<typeof commentsRepo>, "listByProject">;
  designs: Pick<ReturnType<typeof designsRepo>, "listMeta" | "load" | "listVersions" | "loadVersion">;
  storage: StorageDriver;
  events: Pick<ReturnType<typeof eventsRepo>, "record">;
}) {
  type ManageAccess = { error: ShareResult<never> } | { project: { id: string } };

  /* Only the project's managers (team owners/admins, project manager, creator) may read or change the link. */
  async function manageProject(actorId: string, projectId: string): Promise<ManageAccess> {
    const row = await deps.projects.access(actorId, projectId);
    if (!row) return { error: refused(404, "not_found", "项目不存在或没有权限") };
    const teamAdmin = row.teamRole === "owner" || row.teamRole === "admin";
    if (!(teamAdmin || row.projectRole === "manager" || row.creator === actorId)) {
      return { error: refused(403, "forbidden", "没有这个项目的权限") };
    }
    return { project: row };
  }

  async function settings(actorId: string, projectId: string): Promise<ShareResult<{ share: OwnerShare | null }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const access = await manageProject(actorId, projectId);
    if ("error" in access) return access.error;
    const share = await deps.shares.byProject(access.project.id);
    return { ok: true, value: { share: share ? ownerShare(share) : null } };
  }

  /* Creates the link, or changes its options when it already exists. */
  async function save(
    actorId: string,
    projectId: string,
    body: {
      expiresInDays?: number | null;
      password?: string | null;
      allowDownload?: boolean;
      allowVersions?: boolean;
      watermark?: boolean;
    },
    meta?: ShareMeta
  ): Promise<ShareResult<{ share: OwnerShare }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const access = await manageProject(actorId, projectId);
    if ("error" in access) return access.error;
    const project = access.project;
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

    let share = await deps.shares.byProject(project.id);
    if (!share) {
      const token = uid("s").replace("s_", "");
      const created = password ? hashPassword(password) : null;
      share = await deps.shares.create({
        token,
        project_id: project.id,
        user_id: actorId,
        created_at: now(),
        expires_at: expiresAt === undefined ? null : expiresAt,
        password_hash: created ? created.hash : null,
        password_salt: created ? created.salt : null,
        allow_download: allowDownload == null ? 1 : allowDownload,
        allow_versions: allowVersions == null ? 0 : allowVersions,
        watermark: watermark == null ? 0 : watermark,
        visits: 0,
        last_visit_at: null
      });
      await deps.events.record(actorId, "share.created", { project: project.id }, now(), project.id, meta);
    } else {
      /* the owner has looked at this link: a password that was closed by
         guessing is opened again */
      forgetGuesses(share.token);
      const patch: Parameters<typeof deps.shares.update>[1] = {};
      if (expiresAt !== undefined) patch.expires_at = expiresAt;
      if (allowDownload !== undefined) patch.allow_download = allowDownload;
      if (allowVersions !== undefined) patch.allow_versions = allowVersions;
      if (watermark !== undefined) patch.watermark = watermark;
      if (password !== undefined) {
        if (password) {
          const created = hashPassword(password);
          patch.password_hash = created.hash;
          patch.password_salt = created.salt;
        } else {
          patch.password_hash = null;
          patch.password_salt = null;
        }
      }
      if (Object.keys(patch).length) {
        await deps.shares.update(share.token, patch);
        await deps.events.record(actorId, "share.updated", { project: project.id }, now(), project.id, meta);
        share = (await deps.shares.byToken(share.token)) as ShareRow;
      }
    }
    return { ok: true, value: { share: ownerShare(share) } };
  }

  async function remove(actorId: string, projectId: string, meta?: ShareMeta): Promise<ShareResult<{ ok: true; removed: boolean }>> {
    if (!actorId) return refused(401, "unauthorized", "需要先登录");
    const access = await manageProject(actorId, projectId);
    if ("error" in access) return access.error;
    const share = await deps.shares.byProject(access.project.id);
    if (!share) return { ok: true, value: { ok: true, removed: false } };
    const removed = await deps.shares.remove(share.token);
    if (removed) await deps.events.record(actorId, "share.removed", { project: access.project.id }, now(), access.project.id, meta);
    return { ok: true, value: { ok: true, removed } };
  }

  /* Reads a share for a visitor: expiry, password, then a visit is recorded
     unless this is a subresource (a design or a file) of a page already opened. */
  async function openShare(token: string, access: Access, recordVisit: boolean): Promise<ShareResult<{ share: ShareRow }>> {
    const share = await deps.shares.byToken(token);
    if (!share) return refused(404, "not_found", "分享链接不存在或已取消");
    if (share.expires_at && share.expires_at < now()) return refused(410, "expired", "分享链接已过期");
    /* A project in the recycle bin must look like a missing link even before the
       password gate, otherwise a visitor sees "password required" for a link
       whose project is already gone. */
    const targetProject = await deps.projects.byId(share.project_id);
    if (!targetProject || targetProject.deleted_at) return refused(404, "not_found", "分享链接不存在或已取消");
    if (share.password_hash) {
      const at = Date.now();
      const key = token + "|" + String(access.ip || "");
      let attempt = shareFailures.get(key);
      let link = linkFailures.get(token);
      const pausedUntil = Math.max(attempt && attempt.until > at ? attempt.until : 0, link && link.until > at ? link.until : 0);
      if (pausedUntil) {
        const retry = Math.ceil((pausedUntil - at) / 1000);
        return refused(429, "too_many_attempts", "密码尝试过多，请 " + retry + " 秒后再试", { "retry-after": String(retry) });
      }
      /* a pause that is over, and guesses older than the window, are forgotten */
      if (attempt && (attempt.until || attempt.since + SHARE_LINK_WINDOW_MS <= at)) shareFailures.delete(key);
      if (link && link.since + SHARE_LINK_WINDOW_MS <= at) linkFailures.delete(token);
      attempt = shareFailures.get(key);
      link = linkFailures.get(token);
      const supplied = String(access.password || "");
      if (!supplied) {
        return refused(401, "password_required", "这个分享链接需要密码", { "x-share-password": "required" });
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
        return refused(401, "password_wrong", "密码不正确");
      }
      shareFailures.delete(key);
    }
    if (recordVisit) {
      const at = now();
      await deps.shares.touchVisit(token, at);
      await deps.events.record(null, "share.visited", { project: share.project_id, token }, at, share.project_id, access.meta);
      /* The row was read before the increment, so report the visit we just made. */
      return { ok: true, value: { share: { ...share, visits: Number(share.visits || 0) + 1, last_visit_at: now() } } };
    }
    return { ok: true, value: { share } };
  }

  async function openedProject(share: ShareRow) {
    const project = await deps.projects.byId(share.project_id);
    if (!project || project.deleted_at) return null;
    return project;
  }

  /* The public project page: settings, project, designs, files and comments. */
  async function viewLink(token: string, access: Access): Promise<ShareResult<Record<string, unknown>>> {
    const opened = await openShare(token, access, true);
    if (!opened.ok) return opened;
    const share = opened.value.share;
    const project = await openedProject(share);
    if (!project) return refused(404, "not_found", "项目已删除");
    const stats = await deps.projects.fileStats(project.id);
    return {
      ok: true,
      value: {
        share: {
          allowDownload: share.allow_download === 1,
          allowVersions: share.allow_versions === 1,
          watermark: share.watermark === 1,
          expiresAt: share.expires_at,
          visits: share.visits,
          createdAt: share.created_at
        },
        project: publicProject(project, "", stats),
        designs: (await deps.designs.listMeta(project.id)).map((row) => ({
          id: row.id,
          name: row.name,
          format: row.format,
          artboards: row.artboards,
          layers: row.layers,
          updatedAt: row.updatedAt
        })),
        files: (await deps.files.listByProject(project.id)).map(publicFile),
        comments: (await deps.comments.listByProject(project.id)).map((row) => ({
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
      }
    };
  }

  /* One design's parsed artboards for the public viewer. The page itself has
     already been opened once, so this doesn't count as another visit. */
  async function design(token: string, rawDesignId: string, access: Access): Promise<ShareResult<{ design: unknown }>> {
    const opened = await openShare(token, access, false);
    if (!opened.ok) return opened;
    const project = await openedProject(opened.value.share);
    if (!project) return refused(404, "not_found", "项目已删除");
    const design = await deps.designs.load(project.id, decodeURIComponent(rawDesignId));
    if (!design) return refused(404, "not_found", "设计稿不存在");
    return { ok: true, value: { design } };
  }

  /* Historical versions are opt-in per link: old versions may contain content
     the owner removed from the current design. */
  async function versions(token: string, rawDesignId: string, access: Access): Promise<ShareResult<Record<string, unknown>>> {
    const opened = await openShare(token, access, false);
    if (!opened.ok) return opened;
    const share = opened.value.share;
    if (share.allow_versions !== 1) return refused(403, "versions_disabled", "这个分享链接不提供历史版本");
    const project = await openedProject(share);
    if (!project) return refused(404, "not_found", "项目已删除");
    const designId = decodeURIComponent(rawDesignId);
    const current = await deps.designs.load(project.id, designId);
    if (!current) return refused(404, "not_found", "设计稿不存在");
    const rows = await deps.designs.listVersions(project.id, designId);
    return {
      ok: true,
      value: {
        versions: rows.map((row) => ({
          versionNo: row.versionNo,
          name: row.name,
          artboards: row.artboards,
          layers: row.layers,
          bytes: row.bytes,
          createdAt: row.createdAt
        }))
      }
    };
  }

  async function version(token: string, rawDesignId: string, rawVersionNo: string, access: Access): Promise<ShareResult<Record<string, unknown>>> {
    const opened = await openShare(token, access, false);
    if (!opened.ok) return opened;
    const share = opened.value.share;
    if (share.allow_versions !== 1) return refused(403, "versions_disabled", "这个分享链接不提供历史版本");
    const project = await openedProject(share);
    if (!project) return refused(404, "not_found", "项目已删除");
    const versionNo = Number(rawVersionNo);
    if (!Number.isFinite(versionNo) || versionNo <= 0) return refused(400, "bad_version", "版本号不正确");
    const found = await deps.designs.loadVersion(project.id, decodeURIComponent(rawDesignId), versionNo);
    if (!found) return refused(404, "not_found", "这个版本不存在");
    return { ok: true, value: { version: found.meta, design: found.payload } };
  }

  /* A visitor downloads an original file through the link, if downloads are on. */
  async function file(token: string, rawFileId: string, access: Access): Promise<ShareResult<{
    redirect: string | null;
    contentType: string;
    disposition: string;
    stream: ReturnType<StorageDriver["createReadStream"]> | null;
  }>> {
    const opened = await openShare(token, access, false);
    if (!opened.ok) return opened;
    const share = opened.value.share;
    if (share.allow_download !== 1) return refused(403, "download_disabled", "这个分享链接不允许下载文件");
    const row = await deps.files.inProject(share.project_id, decodeURIComponent(rawFileId));
    if (!row) return refused(404, "not_found", "文件不存在");
    if (deps.storage.driver === "s3") {
      const url = await deps.storage.url(row.storage_key);
      return { ok: true, value: { redirect: url, contentType: "", disposition: "", stream: null } };
    }
    const ext = (path.extname(row.name) || "").toLowerCase();
    const inlineSafe = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].includes(ext);
    return {
      ok: true,
      value: {
        redirect: null,
        contentType: inlineSafe ? (MIME[ext] || "application/octet-stream") : "application/octet-stream",
        disposition: (inlineSafe ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(row.name),
        stream: deps.storage.createReadStream(row.storage_key)
      }
    };
  }

  return { settings, save, remove, viewLink, design, versions, version, file };
}

export type ShareService = ReturnType<typeof createShareService>;
