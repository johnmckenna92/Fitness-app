import * as FileSystem from "expo-file-system/legacy";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import { supabase } from "../lib/supabase";
import { CoachDocument, CoachQaMessage } from "../types/database";
import { getOfflineReadCache, setOfflineReadCache } from "./offlineStore";
import { isNetworkOrTimeoutError } from "./offlineSyncEngine";

export interface CoachHubUnreadSummary {
  unreadQaCount: number;
  unviewedDocsCount: number;
  totalUnread: number;
}

export interface CoachContactDetails {
  email?: string;
  phone?: string;
  whatsapp?: string;
  website?: string;
  instagram?: string;
  note?: string;
}

export async function fetchMyCoachContactDetails(): Promise<CoachContactDetails> {
  const { data, error } = await (supabase as any).rpc("get_my_coach_contact_details");
  if (error || !data || typeof data !== "object") {
    return {};
  }
  const raw = data as Record<string, unknown>;
  const result: CoachContactDetails = {};
  if (typeof raw.email === "string" && raw.email.trim()) result.email = raw.email.trim();
  if (typeof raw.phone === "string" && raw.phone.trim()) result.phone = raw.phone.trim();
  if (typeof raw.whatsapp === "string" && raw.whatsapp.trim()) result.whatsapp = raw.whatsapp.trim();
  if (typeof raw.website === "string" && raw.website.trim().startsWith("https://")) {
    result.website = raw.website.trim();
  }
  if (typeof raw.instagram === "string" && raw.instagram.trim()) {
    result.instagram = raw.instagram.trim().replace(/^@+/, "");
  }
  if (typeof raw.note === "string" && raw.note.trim()) result.note = raw.note.trim();
  return result;
}

export async function fetchCoachHubUnreadSummary(
  clientId: string,
  trainerId: string
): Promise<CoachHubUnreadSummary> {
  if (!clientId || !trainerId) {
    return { unreadQaCount: 0, unviewedDocsCount: 0, totalUnread: 0 };
  }

  const client = supabase as any;
  const docsRes = await client
    .from("coach_documents")
    .select("id", { count: "exact", head: true })
    .eq("client_id", clientId)
    .eq("trainer_id", trainerId)
    .is("viewed_by_client_at", null);

  const unviewedDocsCount = docsRes.count ?? 0;

  return {
    unreadQaCount: 0,
    unviewedDocsCount,
    totalUnread: unviewedDocsCount,
  };
}

export async function fetchCoachDocuments(
  clientId: string,
  trainerId: string
): Promise<CoachDocument[]> {
  if (!clientId || !trainerId) return [];

  const readCachedDocs = async (): Promise<CoachDocument[]> => {
    const cached = await getOfflineReadCache<CoachDocument[]>(clientId, "coach_documents");
    if (!Array.isArray(cached)) return [];
    return cached.filter(
      (doc) => doc.client_id === clientId && doc.trainer_id === trainerId
    );
  };

  if (await getIsDeviceOffline()) {
    return readCachedDocs();
  }

  try {
    const { data, error } = await Promise.race([
      (supabase as any)
        .from("coach_documents")
        .select("*")
        .eq("client_id", clientId)
        .eq("trainer_id", trainerId)
        .order("created_at", { ascending: false }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("coach_documents timeout")), 6000)
      ),
    ]);

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as CoachDocument[];
    void setOfflineReadCache(clientId, "coach_documents", rows);
    return rows;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      return readCachedDocs();
    }
    throw err;
  }
}

export async function getSignedCoachDocumentUrl(
  storagePath: string
): Promise<string> {
  const cleanPath = storagePath.trim().replace(/^\/+/, "");
  if (!cleanPath || cleanPath.includes("..")) {
    throw new Error("Invalid document path.");
  }

  const { data, error } = await supabase.storage
    .from("coach-documents")
    .createSignedUrl(cleanPath, 60);

  if (error || !data?.signedUrl) {
    if (__DEV__) {
      console.warn("[coachHubService] createSignedUrl failed");
    }
    throw new Error("Unable to generate secure document link.");
  }

  const expectedOrigin = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL || "https://invalid.local").origin;
  const parsedUrl = new URL(data.signedUrl);
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.origin !== expectedOrigin ||
    !parsedUrl.pathname.includes("/storage/v1/object/sign/coach-documents/")
  ) {
    throw new Error("Invalid document download origin.");
  }

  return data.signedUrl;
}

export async function markCoachDocumentsViewed(): Promise<void> {
  const { error } = await (supabase as any).rpc("mark_coach_documents_viewed");
  if (error) {
    throw error;
  }
}

/** @deprecated Dormant in Pass C2 (Coach Q&A locked down via RLS). */
export async function fetchCoachQaMessages(
  clientId: string,
  trainerId: string
): Promise<CoachQaMessage[]> {
  if (!clientId || !trainerId) return [];
  const { data, error } = await (supabase as any)
    .from("coach_qa_messages")
    .select("*")
    .eq("client_id", clientId)
    .eq("trainer_id", trainerId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw error;
  }
  return ((data ?? []) as CoachQaMessage[]).reverse();
}

/** @deprecated Dormant in Pass C2 (Coach Q&A locked down via RLS). */
export async function sendClientQuestion(
  clientId: string,
  trainerId: string,
  body: string
): Promise<CoachQaMessage> {
  const trimmed = body.trim().slice(0, 2000);
  if (!trimmed) {
    throw new Error("Please enter a question before sending.");
  }

  const { data, error } = await (supabase as any)
    .from("coach_qa_messages")
    .insert({
      client_id: clientId,
      trainer_id: trainerId,
      sender_id: clientId,
      sender_role: "client",
      body: trimmed,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw error ?? new Error("Failed to send question.");
  }
  return data as CoachQaMessage;
}

/** @deprecated Dormant in Pass C2 (Coach Q&A locked down via RLS). */
export async function markCoachQaRead(clientId?: string): Promise<void> {
  const { error } = await (supabase as any).rpc("mark_coach_qa_read", {
    ...(clientId ? { p_client_id: clientId } : {}),
  });
  if (error) {
    throw error;
  }
}

export async function clearCachedCoachDocuments(): Promise<void> {
  try {
    const cacheRoot = FileSystem.cacheDirectory;
    if (!cacheRoot) return;
    const docsDir = `${cacheRoot}coach-docs`;
    const info = await FileSystem.getInfoAsync(docsDir);
    if (info.exists) {
      await FileSystem.deleteAsync(docsDir, { idempotent: true });
    }
  } catch (err) {
    console.warn("[coachHubService] Failed clearing cached coach documents:", err);
  }
}
