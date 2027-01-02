import { Readable } from "node:stream";
import sharp from "sharp";
import type { FastifyReply } from "fastify";
import { now, uid } from "../db";
import { BASE64_MAX_BYTES } from "./files";
import { cropPngBytes, parseCropBox, parseCropScale, type CropBox } from "./image-crop";
import type { designsRepo } from "../repositories/designs";
import type { VerificationRecordRow, VerificationsRepo, VerificationListFilter } from "../repositories/verifications";
import type { StorageDriver } from "../storage";
import type { UploadSpool } from "./upload-spool";
import type { VisualCheckService } from "./visual-check";
import type { ProjectRow } from "../types";

/* Implementation checks with history: render the design baseline, compare the implementation screenshot, write a
   highlighted diff image and keep all three in storage so people and CI can inspect them later. Screenshots and
   rendered boards may be up to 8 MB; each design keeps its newest 50 checks. */

export type VerificationFailure = { status: number; code: string; message: string };
export type VerificationResult<T> = ({ ok: true; value: T } | { ok: false; failure: VerificationFailure });

export type VerificationImageKind = "baseline" | "screenshot" | "diff";
export const VERIFICATION_IMAGE_KINDS: VerificationImageKind[] = ["baseline", "screenshot", "diff"];
export const VERIFICATION_KEEP = 50;

export interface VerificationImageInfo {
  verificationId: string;
  kind: VerificationImageKind;
  mime: string;
  bytes: number;
  fileName: string;
  key: string;
}

function refused<T = never>(status: number, code: string, message: string): VerificationResult<T> {
  return { ok: false, failure: { status, code, message } };
}

function optionalText(value: unknown, max: number): string | null {
  const text = String(value == null ? "" : value).replace(/[\u0000-\u001f]/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function viewOf(row: VerificationRecordRow): Record<string, unknown> {
  let check: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.result_json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) check = parsed as Record<string, unknown>;
  } catch (error) {
    check = {};
  }
  const base = "/api/v1/projects/" + encodeURIComponent(row.project_id) + "/verifications/" + encodeURIComponent(row.id) + "/images/";
  return {
    ...check,
    id: row.id,
    projectId: row.project_id,
    designId: row.design_id,
    designName: row.design_name,
    boardIndex: row.board_index,
    boardName: row.board_name,
    createdAt: row.created_at,
    createdBy: { id: row.created_by, name: row.created_by_name || "" },
    source: row.source,
    commit: row.commit_sha,
    branch: row.branch,
    label: row.label,
    images: {
      baseline: { kind: "baseline", mime: "image/png", bytes: row.baseline_bytes, path: base + "baseline" },
      screenshot: { kind: "screenshot", mime: "image/png", bytes: row.screenshot_bytes, path: base + "screenshot" },
      diff: { kind: "diff", mime: "image/png", bytes: row.diff_bytes, path: base + "diff" }
    }
  };
}

export function createVerificationService(deps: {
  designs: Pick<ReturnType<typeof designsRepo>, "meta">;
  visualCheckService: Pick<VisualCheckService, "compare">;
  repo: VerificationsRepo;
  storage: StorageDriver;
  uploads: Pick<UploadSpool, "spool">;
}) {
  async function storeBytes(key: string, bytes: Buffer): Promise<number> {
    const spooled = await deps.uploads.spool(Readable.from([bytes]));
    if (!spooled.size) throw new Error("empty verification image");
    const stored = await deps.storage.putFile(key, spooled);
    return stored.size;
  }

  async function removeKeys(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await deps.storage.remove(key);
      } catch (error) {
        /* A missing object must not block cleanup. */
      }
    }
  }

  function imageKeyOf(row: VerificationRecordRow, kind: VerificationImageKind): { key: string; bytes: number } {
    if (kind === "baseline") return { key: row.baseline_key, bytes: row.baseline_bytes };
    if (kind === "screenshot") return { key: row.screenshot_key, bytes: row.screenshot_bytes };
    return { key: row.diff_key, bytes: row.diff_bytes };
  }

  async function verify(
    project: ProjectRow,
    rawDesignId: string,
    input: {
      boardIndex?: unknown;
      screenshotBase64?: unknown;
      screenshotUrl?: unknown;
      threshold?: unknown;
      tolerance?: unknown;
      commit?: unknown;
      commitSha?: unknown;
      branch?: unknown;
      label?: unknown;
    },
    actor: { id: string; name?: string },
    source = "api"
  ): Promise<VerificationResult<Record<string, unknown>>> {
    if (!actor || !actor.id) return refused(401, "unauthorized", "需要先登录");
    const designId = decodeURIComponent(rawDesignId);
    const compared = await deps.visualCheckService.compare(project, rawDesignId, input);
    if (!compared.ok) return compared;
    const { check, baselineBytes, screenshotBytes, diffBytes } = compared.value;
    const meta = await deps.designs.meta(project.id, designId);
    const id = uid("ver");
    const at = now();
    const keys = {
      baseline: "verifications/" + id + "/baseline.png",
      screenshot: "verifications/" + id + "/screenshot.png",
      diff: "verifications/" + id + "/diff.png"
    };
    const stored: string[] = [];
    let baselineSize = 0;
    let screenshotSize = 0;
    let diffSize = 0;
    try {
      baselineSize = await storeBytes(keys.baseline, baselineBytes);
      stored.push(keys.baseline);
      screenshotSize = await storeBytes(keys.screenshot, screenshotBytes);
      stored.push(keys.screenshot);
      diffSize = await storeBytes(keys.diff, diffBytes);
      stored.push(keys.diff);
    } catch (error) {
      await removeKeys(stored);
      return refused(502, "storage_error", "保存验证截图失败");
    }
    const baseline = (check.baseline || {}) as { boardIndex?: number; boardName?: string };
    const dimensions = (check.dimensions || {}) as { width?: number; height?: number; screenshot?: { width?: number; height?: number }; aspectMatched?: boolean };
    let row: VerificationRecordRow;
    try {
      row = await deps.repo.create({
        id,
        project_id: project.id,
        design_id: designId,
        design_name: meta ? meta.name : designId,
        board_index: Number(baseline.boardIndex != null ? baseline.boardIndex : input.boardIndex) || 0,
        board_name: String(baseline.boardName || ""),
        created_at: at,
        created_by: actor.id,
        source: optionalText(source, 24) || "api",
        commit_sha: optionalText(input.commit != null ? input.commit : input.commitSha, 120),
        branch: optionalText(input.branch, 160),
        label: optionalText(input.label, 120),
        ok: check.ok ? 1 : 0,
        diff_ratio: Number(check.diffRatio) || 0,
        match_ratio: Number(check.matchRatio) || 0,
        diff_pixels: Number(check.diffPixels) || 0,
        total_pixels: Number(check.totalPixels) || 0,
        width: Number(dimensions.width) || 0,
        height: Number(dimensions.height) || 0,
        screenshot_width: Number(dimensions.screenshot && dimensions.screenshot.width) || 0,
        screenshot_height: Number(dimensions.screenshot && dimensions.screenshot.height) || 0,
        aspect_matched: dimensions.aspectMatched ? 1 : 0,
        threshold: Number(check.threshold) || 0,
        tolerance: Number(check.tolerance) || 0,
        algorithm: String(check.algorithm || "pixel-v1"),
        result_json: JSON.stringify(check),
        screenshot_key: keys.screenshot,
        baseline_key: keys.baseline,
        diff_key: keys.diff,
        screenshot_bytes: screenshotSize,
        baseline_bytes: baselineSize,
        diff_bytes: diffSize
      });
    } catch (error) {
      await removeKeys(stored);
      return refused(500, "storage_error", "保存验证记录失败");
    }
    if (!row.created_by_name && actor.name) row.created_by_name = actor.name;
    try {
      const stale = await deps.repo.prune(project.id, designId, VERIFICATION_KEEP);
      await removeKeys(stale);
    } catch (error) {
      /* Retention failure must not lose the check that just completed. */
    }
    return { ok: true, value: viewOf(row) };
  }

  async function list(projectId: string, options: VerificationListFilter = {}): Promise<VerificationResult<{ verifications: Array<Record<string, unknown>>; total: number; limit: number; offset: number; hasMore: boolean }>> {
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 20));
    const offset = Math.max(0, Number(options.offset) || 0);
    const [rows, total] = await Promise.all([
      deps.repo.list(projectId, { ...options, limit, offset }),
      deps.repo.count(projectId, options)
    ]);
    const verifications = rows.map(viewOf);
    return { ok: true, value: { verifications, total, limit, offset, hasMore: offset + verifications.length < total } };
  }

  async function get(projectId: string, id: string): Promise<VerificationResult<Record<string, unknown>>> {
    const row = await deps.repo.byId(projectId, id);
    if (!row) return refused(404, "not_found", "验证记录不存在");
    return { ok: true, value: viewOf(row) };
  }

  async function imageInfo(projectId: string, id: string, rawKind: string): Promise<VerificationResult<VerificationImageInfo>> {
    const kind = String(rawKind || "") as VerificationImageKind;
    if (VERIFICATION_IMAGE_KINDS.indexOf(kind) < 0) return refused(400, "bad_kind", "图片类型只能是 baseline、screenshot 或 diff");
    const row = await deps.repo.byId(projectId, id);
    if (!row) return refused(404, "not_found", "验证记录不存在");
    const found = imageKeyOf(row, kind);
    return {
      ok: true,
      value: {
        verificationId: id,
        kind,
        mime: "image/png",
        bytes: found.bytes,
        fileName: kind + ".png",
        key: found.key
      }
    };
  }

  async function send(reply: FastifyReply, info: VerificationImageInfo, cacheControl = "private, max-age=300"): Promise<FastifyReply> {
    if (deps.storage.driver === "s3") {
      const url = await deps.storage.url(info.key);
      return reply.header("cache-control", cacheControl).redirect(url as string);
    }
    return reply
      .header("content-type", info.mime)
      .header("content-disposition", "inline; filename*=UTF-8''" + encodeURIComponent(info.fileName))
      .header("cache-control", cacheControl)
      .send(deps.storage.createReadStream(info.key));
  }

  async function readStoredBytes(key: string, limit = BASE64_MAX_BYTES): Promise<VerificationResult<Buffer>> {
    let source: Readable;
    try {
      if (deps.storage.driver === "s3") {
        const url = await deps.storage.url(key);
        const response = await fetch(url as string, { signal: AbortSignal.timeout(60000) });
        if (!response.ok || !response.body) return refused(502, "storage_error", "读取验证图片失败：HTTP " + response.status);
        source = Readable.fromWeb(response.body as never);
      } else {
        source = deps.storage.createReadStream(key);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of source) {
        const buffer = chunk as Buffer;
        size += buffer.length;
        if (size > limit) {
          source.destroy();
          return refused(413, "too_large_for_base64", "验证图片太大，不能作为 base64 返回，请直接读取字节");
        }
        chunks.push(buffer);
      }
      return { ok: true, value: Buffer.concat(chunks) };
    } catch (error) {
      return refused(502, "storage_error", "读取验证图片失败");
    }
  }

  async function base64(
    projectId: string,
    id: string,
    rawKind: string,
    cropInput: { x?: unknown; y?: unknown; w?: unknown; h?: unknown; scale?: unknown } = {}
  ): Promise<VerificationResult<VerificationImageInfo & { contentBase64: string; path: string; crop?: { x: number; y: number; w: number; h: number; scale: number }; width?: number; height?: number }>> {
    const info = await imageInfo(projectId, id, rawKind);
    if (!info.ok) return info;
    const value = info.value;
    const cropParsed = parseCropBox(cropInput);
    if (!cropParsed.ok) return refused(cropParsed.failure.status, cropParsed.failure.code, cropParsed.failure.message);
    const scaleParsed = parseCropScale(cropInput.scale);
    if (!scaleParsed.ok) return refused(scaleParsed.failure.status, scaleParsed.failure.code, scaleParsed.failure.message);
    const wantsCrop = Boolean(cropParsed.value) || scaleParsed.value !== 1;
    if (value.bytes > BASE64_MAX_BYTES) {
      return refused(413, "too_large_for_base64", "验证图片太大，不能作为 base64 返回，请直接读取字节");
    }
    const bytes = await readStoredBytes(value.key);
    if (!bytes.ok) return bytes;
    const path = "/api/v1/projects/" + encodeURIComponent(projectId) + "/verifications/" + encodeURIComponent(id) + "/images/" + encodeURIComponent(value.kind);
    if (!wantsCrop) {
      return {
        ok: true,
        value: {
          ...value,
          path,
          contentBase64: bytes.value.toString("base64")
        }
      };
    }
    let requested: CropBox | null = cropParsed.value;
    if (!requested) {
      try {
        const meta = await sharp(bytes.value).metadata();
        requested = { x: 0, y: 0, w: Number(meta.width) || 0, h: Number(meta.height) || 0 };
      } catch (error) {
        return refused(400, "bad_image", "验证图片无法读取");
      }
    }
    const cropped = await cropPngBytes(bytes.value, requested, { scale: scaleParsed.value, maxBytes: BASE64_MAX_BYTES });
    if (!cropped.ok) return refused(cropped.failure.status, cropped.failure.code, cropped.failure.message);
    return {
      ok: true,
      value: {
        ...value,
        path,
        width: cropped.value.width,
        height: cropped.value.height,
        crop: cropped.value.crop,
        contentBase64: cropped.value.bytes.toString("base64")
      }
    };
  }

  async function cropped(
    projectId: string,
    id: string,
    rawKind: string,
    cropInput: { x?: unknown; y?: unknown; w?: unknown; h?: unknown; scale?: unknown } = {}
  ): Promise<VerificationResult<{ bytes: Buffer; mime: string; fileName: string; width: number; height: number; crop: { x: number; y: number; w: number; h: number; scale: number } }>> {
    const info = await imageInfo(projectId, id, rawKind);
    if (!info.ok) return info;
    const cropParsed = parseCropBox(cropInput);
    if (!cropParsed.ok) return refused(cropParsed.failure.status, cropParsed.failure.code, cropParsed.failure.message);
    const scaleParsed = parseCropScale(cropInput.scale);
    if (!scaleParsed.ok) return refused(scaleParsed.failure.status, scaleParsed.failure.code, scaleParsed.failure.message);
    if (info.value.bytes > BASE64_MAX_BYTES) {
      return refused(413, "too_large_for_base64", "验证图片太大，不能裁剪返回，请直接读取原图");
    }
    const bytes = await readStoredBytes(info.value.key);
    if (!bytes.ok) return bytes;
    let requested: CropBox | null = cropParsed.value;
    if (!requested) {
      try {
        const meta = await sharp(bytes.value).metadata();
        requested = { x: 0, y: 0, w: Number(meta.width) || 0, h: Number(meta.height) || 0 };
      } catch (error) {
        return refused(400, "bad_image", "验证图片无法读取");
      }
    }
    const result = await cropPngBytes(bytes.value, requested, { scale: scaleParsed.value, maxBytes: BASE64_MAX_BYTES });
    if (!result.ok) return refused(result.failure.status, result.failure.code, result.failure.message);
    return {
      ok: true,
      value: {
        bytes: result.value.bytes,
        mime: "image/png",
        fileName: info.value.kind + "-crop.png",
        width: result.value.width,
        height: result.value.height,
        crop: result.value.crop
      }
    };
  }

  return { verify, list, get, imageInfo, send, base64, cropped };
}

export type VerificationService = ReturnType<typeof createVerificationService>;
