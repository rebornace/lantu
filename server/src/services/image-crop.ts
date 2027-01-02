import sharp from "sharp";

/* Crop boxes shared by board region renders and saved verification images. Inputs are board/image pixels;
   boxes are clamped to the image bounds after optional padding, then optionally scaled. */

export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CropFailure = { status: number; code: string; message: string };
export type CropResult<T> = ({ ok: true; value: T } | { ok: false; failure: CropFailure });

function refused<T = never>(status: number, code: string, message: string): CropResult<T> {
  return { ok: false, failure: { status, code, message } };
}

export function parseCropBox(input: { x?: unknown; y?: unknown; w?: unknown; h?: unknown }): CropResult<CropBox | null> {
  const keys = ["x", "y", "w", "h"] as const;
  const provided = keys.filter((key) => {
    const value = input[key];
    return value !== undefined && value !== null && value !== "";
  });
  if (!provided.length) return { ok: true, value: null };
  if (provided.length !== 4) return refused(400, "bad_crop", "裁剪区域需要同时提供 x、y、w、h");
  const numbers = keys.map((key) => Number(input[key]));
  if (numbers.some((value) => !Number.isFinite(value))) return refused(400, "bad_crop", "裁剪坐标必须是数字");
  const [x, y, w, h] = numbers;
  if (!(w > 0) || !(h > 0)) return refused(400, "bad_crop", "裁剪区域的宽和高必须大于 0");
  return { ok: true, value: { x, y, w, h } };
}

export function parseCropScale(raw: unknown): CropResult<number> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: 1 };
  const scale = Number(raw);
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 4) {
    return refused(400, "bad_scale", "scale 必须在 0.25 到 4 之间");
  }
  return { ok: true, value: scale };
}

export function parseCropPadding(raw: unknown): CropResult<number> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: 0 };
  const padding = Number(raw);
  if (!Number.isFinite(padding) || padding < 0 || padding > 64) {
    return refused(400, "bad_padding", "padding 必须在 0 到 64 之间");
  }
  return { ok: true, value: Math.round(padding) };
}

export interface CroppedImage {
  bytes: Buffer;
  width: number;
  height: number;
  crop: { x: number; y: number; w: number; h: number; scale: number };
  source: { width: number; height: number };
}

export async function cropPngBytes(
  bytes: Buffer,
  requested: CropBox,
  options: { scale?: number; padding?: number; maxBytes?: number } = {}
): Promise<CropResult<CroppedImage>> {
  const scale = options.scale === undefined ? 1 : options.scale;
  const padding = options.padding || 0;
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 4) return refused(400, "bad_scale", "scale 必须在 0.25 到 4 之间");
  if (!Number.isFinite(padding) || padding < 0 || padding > 64) return refused(400, "bad_padding", "padding 必须在 0 到 64 之间");
  let meta;
  try {
    meta = await sharp(bytes).metadata();
  } catch (error) {
    return refused(400, "bad_image", "图片无法读取");
  }
  const sourceWidth = Number(meta.width) || 0;
  const sourceHeight = Number(meta.height) || 0;
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) return refused(400, "bad_image", "图片尺寸无效");
  const left = Math.max(0, Math.floor(requested.x - padding));
  const top = Math.max(0, Math.floor(requested.y - padding));
  const right = Math.min(sourceWidth, Math.ceil(requested.x + requested.w + padding));
  const bottom = Math.min(sourceHeight, Math.ceil(requested.y + requested.h + padding));
  if (right <= left || bottom <= top) return refused(400, "bad_crop", "裁剪区域超出图片范围");
  const width = right - left;
  const height = bottom - top;
  const outputWidth = Math.max(1, Math.round(width * scale));
  const outputHeight = Math.max(1, Math.round(height * scale));
  if (outputWidth * outputHeight > 25_000_000) return refused(413, "image_too_large", "裁剪后的图片尺寸过大");
  try {
    let pipeline = sharp(bytes).extract({ left, top, width, height });
    if (outputWidth !== width || outputHeight !== height) {
      pipeline = pipeline.resize(outputWidth, outputHeight, { fit: "fill" });
    }
    const output = await pipeline.png({ compressionLevel: 6 }).toBuffer();
    if (options.maxBytes && output.length > options.maxBytes) {
      return refused(413, "image_too_large", "裁剪后的图片超过 8 MB");
    }
    return {
      ok: true,
      value: {
        bytes: output,
        width: outputWidth,
        height: outputHeight,
        crop: { x: left, y: top, w: width, h: height, scale },
        source: { width: sourceWidth, height: sourceHeight }
      }
    };
  } catch (error) {
    return refused(422, "crop_failed", "裁剪图片失败");
  }
}
