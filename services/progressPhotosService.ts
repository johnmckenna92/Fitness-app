import { base64ToArrayBuffer } from "../lib/storage";
import { supabase } from "../lib/supabase";
import {
  ProgressPhoto,
  ProgressPhotoAngle,
  ProgressPhotoRequest,
} from "../types/database";
import { prepareProgressPhotoForUpload } from "../utils/mediaUpload";

export const PROGRESS_PHOTOS_BUCKET = "progress-photos";

function generateUuidV4(): string {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
    .slice(6, 8)
    .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

export async function fetchProgressPhotos(userId: string): Promise<ProgressPhoto[]> {
  const { data, error } = await (supabase as any)
    .from("progress_photos")
    .select("*")
    .eq("user_id", userId)
    .order("check_in_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as ProgressPhoto[];
}

export async function fetchLatestPhotoForAngle(
  userId: string,
  angle: ProgressPhotoAngle
): Promise<ProgressPhoto | null> {
  const { data, error } = await (supabase as any)
    .from("progress_photos")
    .select("*")
    .eq("user_id", userId)
    .eq("angle", angle)
    .order("check_in_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data as ProgressPhoto) ?? null;
}

export async function getSignedProgressPhotoUrls(
  paths: string[],
  expiresInSeconds = 300
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter((p) => Boolean(p && p.trim()))));
  if (uniquePaths.length === 0) return {};

  const { data, error } = await supabase.storage
    .from(PROGRESS_PHOTOS_BUCKET)
    .createSignedUrls(uniquePaths, expiresInSeconds);

  if (error || !Array.isArray(data)) {
    throw error ?? new Error("Failed to sign progress photo URLs.");
  }

  const map: Record<string, string> = {};
  for (const item of data) {
    if (item.path && item.signedUrl) {
      map[item.path] = item.signedUrl;
    }
  }
  return map;
}

export interface UploadProgressPhotoParams {
  userId: string;
  uri: string;
  checkInDate: string; // YYYY-MM-DD
  angle: ProgressPhotoAngle;
  weightKg: number | null;
  sharedWithTrainer?: boolean;
  testimonialConsent?: boolean;
  requestId?: string | null;
}

export async function findExistingPhotoForDateAngle(
  userId: string,
  checkInDate: string,
  angle: ProgressPhotoAngle
): Promise<ProgressPhoto | null> {
  const { data, error } = await (supabase as any)
    .from("progress_photos")
    .select("*")
    .eq("user_id", userId)
    .eq("check_in_date", checkInDate)
    .eq("angle", angle)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data as ProgressPhoto) ?? null;
}

export async function uploadProgressPhoto(
  params: UploadProgressPhotoParams
): Promise<ProgressPhoto> {
  const {
    userId,
    uri,
    checkInDate,
    angle,
    weightKg,
    sharedWithTrainer = false,
    testimonialConsent = false,
    requestId,
  } = params;

  const prepared = await prepareProgressPhotoForUpload(uri);
  const arrayBuffer = base64ToArrayBuffer(prepared.base64);
  const photoId = generateUuidV4();
  const storagePath = `${userId}/${checkInDate}/${angle}_${photoId}.jpg`;

  const { error: uploadErr } = await supabase.storage
    .from(PROGRESS_PHOTOS_BUCKET)
    .upload(storagePath, arrayBuffer, {
      contentType: "image/jpeg",
      upsert: false,
    });

  if (uploadErr) {
    throw uploadErr;
  }

  const safeWeight =
    typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0 && weightKg < 500
      ? Number(weightKg.toFixed(2))
      : null;

  const effectiveShared = Boolean(sharedWithTrainer);
  const effectiveTestimonial = effectiveShared ? Boolean(testimonialConsent) : false;

  const { data: inserted, error: insertErr } = await (supabase as any)
    .from("progress_photos")
    .insert({
      id: photoId,
      user_id: userId,
      check_in_date: checkInDate,
      angle,
      storage_path: storagePath,
      weight_kg: safeWeight,
      shared_with_trainer: effectiveShared,
      testimonial_consent: effectiveTestimonial,
      shared_updated_at: effectiveShared ? new Date().toISOString() : null,
      request_id: requestId || null,
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    await supabase.storage
      .from(PROGRESS_PHOTOS_BUCKET)
      .remove([storagePath])
      .catch(() => {});
    throw insertErr ?? new Error("Could not save progress photo record.");
  }

  if (requestId) {
    await (supabase as any)
      .from("progress_photo_requests")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", requestId)
      .eq("client_id", userId)
      .eq("status", "pending")
      .catch((err: unknown) => {
        console.warn("[progressPhotosService] Failed to mark request completed:", err);
      });
  }

  return inserted as ProgressPhoto;
}

export interface ReplaceProgressPhotoParams {
  userId: string;
  existingPhoto: Pick<ProgressPhoto, "id" | "storage_path" | "check_in_date" | "angle">;
  uri: string;
  weightKg: number | null;
  requestId?: string | null;
}

export async function replaceProgressPhoto(
  params: ReplaceProgressPhotoParams
): Promise<ProgressPhoto> {
  const { userId, existingPhoto, uri, weightKg, requestId } = params;

  const prepared = await prepareProgressPhotoForUpload(uri);
  const arrayBuffer = base64ToArrayBuffer(prepared.base64);
  const newFileUuid = generateUuidV4();
  const newStoragePath = `${userId}/${existingPhoto.check_in_date}/${existingPhoto.angle}_${newFileUuid}.jpg`;

  const { error: uploadErr } = await supabase.storage
    .from(PROGRESS_PHOTOS_BUCKET)
    .upload(newStoragePath, arrayBuffer, {
      contentType: "image/jpeg",
      upsert: false,
    });

  if (uploadErr) {
    throw uploadErr;
  }

  const safeWeight =
    typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0 && weightKg < 500
      ? Number(weightKg.toFixed(2))
      : null;

  const { data: updated, error: updateErr } = await (supabase as any)
    .from("progress_photos")
    .update({
      storage_path: newStoragePath,
      weight_kg: safeWeight,
      shared_with_trainer: false,
      testimonial_consent: false,
      shared_updated_at: null,
      ...(requestId ? { request_id: requestId } : {}),
    })
    .eq("id", existingPhoto.id)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (updateErr || !updated) {
    await supabase.storage
      .from(PROGRESS_PHOTOS_BUCKET)
      .remove([newStoragePath])
      .catch(() => {});
    throw updateErr ?? new Error("Could not replace progress photo record.");
  }

  if (existingPhoto.storage_path && existingPhoto.storage_path !== newStoragePath) {
    await supabase.storage
      .from(PROGRESS_PHOTOS_BUCKET)
      .remove([existingPhoto.storage_path])
      .catch((err: unknown) => {
        console.warn("[progressPhotosService] Failed to remove replaced Storage object:", err);
      });
  }

  if (requestId) {
    await (supabase as any)
      .from("progress_photo_requests")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", requestId)
      .eq("client_id", userId)
      .eq("status", "pending")
      .catch((err: unknown) => {
        console.warn("[progressPhotosService] Failed to mark request completed:", err);
      });
  }

  return updated as ProgressPhoto;
}

export async function deleteProgressPhoto(
  userId: string,
  photo: Pick<ProgressPhoto, "id" | "storage_path">
): Promise<void> {
  const { error: storageErr } = await supabase.storage
    .from(PROGRESS_PHOTOS_BUCKET)
    .remove([photo.storage_path]);

  if (storageErr && !/not found/i.test(storageErr.message || "")) {
    throw storageErr;
  }

  const { error: dbErr } = await (supabase as any)
    .from("progress_photos")
    .delete()
    .eq("id", photo.id)
    .eq("user_id", userId);

  if (dbErr) throw dbErr;
}

export async function updatePhotoSharingSettings(
  userId: string,
  photoId: string,
  settings: { shared_with_trainer: boolean; testimonial_consent: boolean }
): Promise<ProgressPhoto> {
  const sharedWithTrainer = Boolean(settings.shared_with_trainer);
  const testimonialConsent = sharedWithTrainer ? Boolean(settings.testimonial_consent) : false;

  const { data, error } = await (supabase as any)
    .from("progress_photos")
    .update({
      shared_with_trainer: sharedWithTrainer,
      testimonial_consent: testimonialConsent,
      shared_updated_at: new Date().toISOString(),
    })
    .eq("id", photoId)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error || !data) {
    throw error ?? new Error("Could not update photo sharing preference.");
  }
  return data as ProgressPhoto;
}

export async function fetchPendingPhotoRequests(
  userId: string
): Promise<ProgressPhotoRequest[]> {
  const { data, error } = await (supabase as any)
    .from("progress_photo_requests")
    .select("*")
    .eq("client_id", userId)
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  if (error) {
    console.warn("[progressPhotosService] Failed to fetch photo requests:", error);
    return [];
  }
  return (data ?? []) as ProgressPhotoRequest[];
}

export async function dismissPhotoRequest(
  userId: string,
  requestId: string
): Promise<void> {
  const { error } = await (supabase as any)
    .from("progress_photo_requests")
    .update({ status: "dismissed" })
    .eq("id", requestId)
    .eq("client_id", userId);

  if (error) throw error;
}

export async function findNearestWeightForDate(
  userId: string,
  checkInDate: string
): Promise<number | null> {
  const targetMs = new Date(`${checkInDate}T12:00:00Z`).getTime();
  if (!Number.isFinite(targetMs)) return null;

  const minDate = new Date(targetMs - 14 * 24 * 60 * 60 * 1000).toISOString();
  const maxDate = new Date(targetMs + 2 * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await (supabase as any)
    .from("weight_logs")
    .select("weight_kg, logged_at")
    .eq("user_id", userId)
    .gte("logged_at", minDate)
    .lte("logged_at", maxDate)
    .order("logged_at", { ascending: false })
    .limit(30);

  if (error || !Array.isArray(data) || data.length === 0) {
    return null;
  }

  let bestWeight: number | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (const row of data) {
    const rowMs = new Date(row.logged_at).getTime();
    const kg = Number(row.weight_kg);
    if (!Number.isFinite(rowMs) || !(kg > 0)) continue;
    const diff = Math.abs(targetMs - rowMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestWeight = kg;
    }
  }

  return bestWeight;
}
