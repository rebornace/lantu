import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyReply } from "fastify";
import { now, uid } from "../db";
import { publicFile, requestMeta } from "../http";
import type { Context } from "../context";
import type { FileRow, ProjectRow } from "../types";
import type { SpooledUpload } from "./upload-spool";
import { checkTarget, fetchChecked, type TargetRefusal } from "./fetch-guard";

/* A file of a project — a design's original, a picture, a font — made once for every way in: the page's upload,
   the API, and a URL the server fetches itself. Keeping, sending back and removing run through the same steps
   and leave the same audit trail. Bytes are addressed by their hash and shared, so a blob is removed only when
   no file points at it any more. */

export type FileFailure = { status: number; code: string; message: string };
export type FileResult<T> = ({ ok: true; value: T } | { ok: false; failure: FileFailure });

export interface FileActor {
  id: string;
  name: string;
}

/* What may show inside the app's origin; everything else is saved, never rendered. */
const INLINE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif"
};

const URL_WORDS: Record<TargetRefusal, string> = {
  invalid: "文件地址无效",
  scheme: "文件地址只支持 http/https",
  credentials: "文件地址不能包含账号密码",
  host: "文件地址无效",
  metadata: "不能从云元数据地址拉取文件",
  unresolved: "文件地址的域名无法解析",
  noAddress: "文件地址的域名没有可用地址",
  private: "默认不允许从内网地址拉取文件；需要时设置 WEBHOOK_ALLOW_PRIVATE=1"
};

/* The most that is ever handed over as base64 in one answer: beyond this a client reads the stream. */
export const BASE64_MAX_BYTES = 8 * 1024 * 1024;

export function createFileService(deps: Pick<Context, "files" | "projects" | "events" | "storage" | "uploads" | "webhook" | "config">) {
  function refused(status: number, code: string, message: string): FileResult<never> {
    return { ok: false, failure: { status, code, message } };
  }

  async function list(projectId: string) {
    return (await deps.files.listByProject(projectId)).map(publicFile);
  }

  /* An upload as it arrives in a request body: spooled to disk while it comes and never held whole in memory.
     Over the limit the answer is the one it always was, and the rest is not read, so the caller closes the
     connection after it. "gone" when the client left part-way: there is nobody left to answer. */
  async function receive(req: {
    headers: Record<string, unknown>;
    body: unknown;
    raw?: { destroyed?: boolean; aborted?: boolean };
  }): Promise<FileResult<SpooledUpload> | "gone"> {
    if (Number(req.headers["content-length"]) > deps.config.maxUploadBytes) return refused(413, "server_error", "文件超过服务端上限");
    const stream = req.body as Readable | undefined;
    if (!stream || typeof stream.pipe !== "function") return refused(400, "empty_file", "文件是空的");
    try {
      return { ok: true, value: await deps.uploads.spool(stream) };
    } catch (error) {
      if ((error as { code?: string }).code === "upload_too_large") return refused(413, "server_error", "文件超过服务端上限");
      if (req.raw && (req.raw.destroyed || req.raw.aborted)) return "gone";
      throw error;
    }
  }

  /* Keep what arrived. The same bytes sent twice to a project are kept once: the second upload only finds the
     first. Whoever calls this hands over the spooled file; nothing of it is left behind. */
  async function store(input: {
    project: ProjectRow;
    actor: FileActor;
    spooled: SpooledUpload;
    name: string;
    ext?: string;
    kind?: string;
    boards?: number;
    /* what the page knows of the file (its boards, sizes), as JSON */
    meta?: string;
    request?: ReturnType<typeof requestMeta>;
  }): Promise<FileResult<{ file: FileRow; duplicate: boolean }>> {
    const spooled = input.spooled;
    if (!spooled.size) {
      await deps.uploads.discard(spooled.file);
      return refused(400, "empty_file", "文件是空的");
    }
    const name = input.name.slice(0, 240);
    const hash = spooled.sha256;
    const existing = await deps.files.byHash(input.project.id, hash);
    if (existing) {
      await deps.uploads.discard(spooled.file);
      return { ok: true, value: { file: existing, duplicate: true } };
    }
    const ext = String(input.ext || path.extname(name).replace(".", "")).toLowerCase().slice(0, 8);
    const key = "blobs/" + hash.slice(0, 2) + "/" + hash.slice(2, 4) + "/" + hash + (ext ? "." + ext : "");
    await deps.storage.putFile(key, spooled);
    const createdAt = now();
    const row = await deps.files.create({
      id: uid("file"),
      project_id: input.project.id,
      user_id: input.actor.id,
      name,
      ext,
      kind: String(input.kind || "unknown").slice(0, 24),
      size: spooled.size,
      sha256: hash,
      storage_key: key,
      boards: Number(input.boards) || 0,
      meta: String(input.meta || "").slice(0, 200000) || "{}",
      created_at: createdAt
    });
    await deps.projects.update(input.project.id, { updated_at: createdAt });
    await deps.events.record(input.actor.id, "file.uploaded", { id: row.id, name, size: spooled.size }, now(), row.project_id, input.request);
    void deps.webhook.emit({ id: input.project.id, name: input.project.name, teamId: input.project.team_id }, "file.uploaded", {
      fileId: row.id,
      name: row.name,
      fileName: row.name,
      size: row.size,
      by: input.actor.name
    });
    return { ok: true, value: { file: row, duplicate: false } };
  }

  /* The bytes themselves: from object storage a short redirect, from the local disk a stream. */
  async function send(reply: FastifyReply, row: Pick<FileRow, "name" | "storage_key">, cacheControl: string) {
    if (deps.storage.driver === "s3") {
      const url = await deps.storage.url(row.storage_key);
      return reply.header("cache-control", "no-store").redirect(url as string);
    }
    const ext = (path.extname(row.name) || "").toLowerCase();
    const inline = Object.prototype.hasOwnProperty.call(INLINE_TYPES, ext);
    return reply
      .header("content-type", inline ? INLINE_TYPES[ext] : "application/octet-stream")
      .header("content-disposition", (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(row.name))
      .header("cache-control", cacheControl)
      .send(deps.storage.createReadStream(row.storage_key));
  }

  /* The bytes as base64, for a client that cannot read a stream (an agent over MCP). Object storage is asked
     through the address it would have redirected to. Never more than BASE64_MAX_BYTES, so that memory is safe. */
  async function base64(row: Pick<FileRow, "name" | "size" | "storage_key">): Promise<FileResult<string>> {
    const tooLarge = () => refused(413, "too_large_for_base64", "文件太大，不能作为 base64 返回，请直接读取字节");
    if (row.size > BASE64_MAX_BYTES) return tooLarge();
    let source: Readable;
    if (deps.storage.driver === "s3") {
      const url = await deps.storage.url(row.storage_key);
      const response = await fetch(url as string, { signal: AbortSignal.timeout(60000) });
      if (!response.ok || !response.body) return refused(502, "storage_error", "读取文件失败：HTTP " + response.status);
      source = Readable.fromWeb(response.body as never);
    } else {
      source = deps.storage.createReadStream(row.storage_key);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of source) {
      const buffer = chunk as Buffer;
      size += buffer.length;
      if (size > BASE64_MAX_BYTES) {
        source.destroy();
        return tooLarge();
      }
      chunks.push(buffer);
    }
    return { ok: true, value: Buffer.concat(chunks).toString("base64") };
  }

  /* Remove a file from a project. Its blob goes only when nothing else points at it. */
  async function remove(input: {
    project: ProjectRow;
    actor: { id: string };
    fileId: string;
    request?: ReturnType<typeof requestMeta>;
  }): Promise<FileResult<{ removedBlob: boolean }>> {
    const row = await deps.files.inProject(input.project.id, input.fileId);
    if (!row) return refused(404, "not_found", "文件不存在");
    await deps.files.remove(input.project.id, row.id);
    let removedBlob = false;
    if (!(await deps.files.storageKeyInUse(row.storage_key))) {
      try {
        await deps.storage.remove(row.storage_key);
        removedBlob = true;
      } catch (error) {
        /* A missing object must not stop the rest; the row is gone either way. */
      }
    }
    await deps.projects.update(input.project.id, { updated_at: now() });
    await deps.events.record(input.actor.id, "file.deleted", { id: row.id, name: row.name, size: row.size }, now(), input.project.id, input.request);
    return { ok: true, value: { removedBlob } };
  }

  /* Fetch a file the server is pointed at, spooled to disk as an upload is. The same rule as for webhooks decides
     which addresses may be asked: private ones only with WEBHOOK_ALLOW_PRIVATE=1. A redirect is followed only
     inside the origin first asked. */
  async function fromUrl(raw: string): Promise<FileResult<SpooledUpload>> {
    const checked = await checkTarget(raw, process.env.WEBHOOK_ALLOW_PRIVATE === "1");
    if (!checked.ok) return refused(400, "bad_url", URL_WORDS[checked.refusal]);
    const origin = checked.url.origin;
    let response: Response;
    try {
      response = await fetchChecked(checked.url.toString(), {
        allow: (url) => url.origin === origin,
        headers: { accept: "application/octet-stream, */*" },
        signal: AbortSignal.timeout(60000)
      });
    } catch (error) {
      return refused(400, "fetch_failed", (error as Error).message || "拉取文件失败");
    }
    if (!response.ok) return refused(400, "fetch_failed", "拉取文件失败：HTTP " + response.status);
    if (Number(response.headers.get("content-length") || 0) > deps.config.maxUploadBytes) {
      return refused(413, "server_error", "文件超过服务端上限");
    }
    if (!response.body) return refused(400, "empty_file", "文件是空的");
    try {
      return { ok: true, value: await deps.uploads.spool(Readable.fromWeb(response.body as never)) };
    } catch (error) {
      if ((error as { code?: string }).code === "upload_too_large") return refused(413, "server_error", "文件超过服务端上限");
      return refused(400, "fetch_failed", "拉取文件失败：" + ((error as Error).message || "连接中断"));
    }
  }

  return { list, receive, store, send, base64, remove, fromUrl };
}

export type FileService = ReturnType<typeof createFileService>;
