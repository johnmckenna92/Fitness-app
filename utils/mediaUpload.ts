import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict limit
export const MAX_IMAGE_DIMENSION = 1600;

export function estimateBase64Bytes(base64: string): number {
  const clean = base64.includes(",") ? base64.split(",")[1] : base64;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

export async function assertFileWithinSizeLimit(
  uri: string,
  reportedSize?: number | null,
  maxBytes: number = MAX_UPLOAD_BYTES
): Promise<void> {
  if (typeof reportedSize === "number" && reportedSize > maxBytes) {
    throw new Error("File exceeds the 5 MB upload limit. Please choose a smaller file.");
  }

  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && typeof info.size === "number" && info.size > maxBytes) {
      throw new Error("File exceeds the 5 MB upload limit. Please choose a smaller file.");
    }
  } catch (err: any) {
    if (err?.message?.includes("5 MB")) throw err;
  }
}

export async function prepareImageForUpload(
  uri: string,
  options: {
    maxWidth?: number;
    compress?: number;
    reportedSize?: number | null;
    maxBytes?: number;
  } = {}
): Promise<{ uri: string; base64: string; mimeType: "image/jpeg" }> {
  const {
    maxWidth = MAX_IMAGE_DIMENSION,
    compress = 0.75,
    reportedSize,
    maxBytes = MAX_UPLOAD_BYTES,
  } = options;

  // Reject egregiously large raw files (> 25 MB) before manipulation, or check exact limit after resize
  if (typeof reportedSize === "number" && reportedSize > 25 * 1024 * 1024) {
    throw new Error("Image is too large to process (max 25 MB raw / 5 MB compressed).");
  }

  const ctx = ImageManipulator.ImageManipulator.manipulate(uri, {
    maxWidth,
  });
  let imageRef: Awaited<ReturnType<typeof ctx.renderAsync>> | null = null;
  let retryCtx: ReturnType<typeof ImageManipulator.ImageManipulator.manipulate> | null = null;
  let retryRef: Awaited<ReturnType<typeof ctx.renderAsync>> | null = null;

  try {
    imageRef = await ctx.renderAsync();
    const manipulated = await imageRef.saveAsync({
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });

    if (!manipulated.base64) {
      throw new Error("Could not read image data.");
    }

    const byteSize = estimateBase64Bytes(manipulated.base64);
    if (byteSize > maxBytes) {
      // Retry once with slightly higher compression if borderline
      retryCtx = ImageManipulator.ImageManipulator.manipulate(manipulated.uri, {
        maxWidth: Math.min(maxWidth, 1280),
      });
      retryRef = await retryCtx.renderAsync();
      const recompressed = await retryRef.saveAsync({
        compress: 0.55,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      });
      if (!recompressed.base64 || estimateBase64Bytes(recompressed.base64) > maxBytes) {
        throw new Error("Image exceeds the 5 MB upload limit even after compression.");
      }
      return {
        uri: recompressed.uri,
        base64: recompressed.base64,
        mimeType: "image/jpeg",
      };
    }

    return {
      uri: manipulated.uri,
      base64: manipulated.base64,
      mimeType: "image/jpeg",
    };
  } finally {
    try {
      retryRef?.release?.();
    } catch {}
    try {
      retryCtx?.release?.();
    } catch {}
    try {
      imageRef?.release?.();
    } catch {}
    try {
      ctx?.release?.();
    } catch {}
  }
}

export const PROGRESS_PHOTO_MAX_DIMENSION = 1200;
export const PROGRESS_PHOTO_SOFT_LIMIT_BYTES = Math.floor(4.8 * 1024 * 1024);

/**
 * Prepares a progress photo using the modern SDK 58 ImageManipulator.manipulate() API.
 * Resizes longest edge to <= 1200px (preserving aspect ratio) and re-encodes as JPEG
 * at 0.75 quality, which automatically strips EXIF/GPS metadata.
 */
export async function prepareProgressPhotoForUpload(
  uri: string
): Promise<{ uri: string; base64: string; mimeType: "image/jpeg" }> {
  const ctx = ImageManipulator.ImageManipulator.manipulate(uri, {
    maxWidth: PROGRESS_PHOTO_MAX_DIMENSION,
    maxHeight: PROGRESS_PHOTO_MAX_DIMENSION,
  });
  let imageRef: Awaited<ReturnType<typeof ctx.renderAsync>> | null = null;
  let retryCtx: ReturnType<typeof ImageManipulator.ImageManipulator.manipulate> | null = null;
  let retryRef: Awaited<ReturnType<typeof ctx.renderAsync>> | null = null;

  try {
    imageRef = await ctx.renderAsync();
    const saved = await imageRef.saveAsync({
      compress: 0.75,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });

    if (!saved.base64) {
      throw new Error("Could not read processed photo data.");
    }

    const byteSize = estimateBase64Bytes(saved.base64);
    if (byteSize > PROGRESS_PHOTO_SOFT_LIMIT_BYTES) {
      retryCtx = ImageManipulator.ImageManipulator.manipulate(saved.uri, {
        maxWidth: PROGRESS_PHOTO_MAX_DIMENSION,
        maxHeight: PROGRESS_PHOTO_MAX_DIMENSION,
      });
      retryRef = await retryCtx.renderAsync();
      const recompressed = await retryRef.saveAsync({
        compress: 0.55,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      });
      if (
        !recompressed.base64 ||
        estimateBase64Bytes(recompressed.base64) > MAX_UPLOAD_BYTES
      ) {
        throw new Error("Photo exceeds the 5 MB upload limit even after compression.");
      }
      return {
        uri: recompressed.uri,
        base64: recompressed.base64,
        mimeType: "image/jpeg",
      };
    }

    return {
      uri: saved.uri,
      base64: saved.base64,
      mimeType: "image/jpeg",
    };
  } finally {
    try {
      retryRef?.release?.();
    } catch {}
    try {
      retryCtx?.release?.();
    } catch {}
    try {
      imageRef?.release?.();
    } catch {}
    try {
      ctx?.release?.();
    } catch {}
  }
}
