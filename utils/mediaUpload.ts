import * as FileSystem from "expo-file-system";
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

  const manipulated = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: maxWidth } }],
    {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    }
  );

  if (!manipulated.base64) {
    throw new Error("Could not read image data.");
  }

  const byteSize = estimateBase64Bytes(manipulated.base64);
  if (byteSize > maxBytes) {
    // Retry once with slightly higher compression if borderline
    const recompressed = await ImageManipulator.manipulateAsync(
      manipulated.uri,
      [{ resize: { width: Math.min(maxWidth, 1280) } }],
      {
        compress: 0.55,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      }
    );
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
}
