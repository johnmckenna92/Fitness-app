import { supabase } from "../lib/supabase";
import { CoachDocument, CoachQaMessage } from "../types/database";

export interface CoachHubUnreadSummary {
  unreadQaCount: number;
  unviewedDocsCount: number;
  totalUnread: number;
}

export async function fetchCoachHubUnreadSummary(
  clientId: string,
  trainerId: string
): Promise<CoachHubUnreadSummary> {
  if (!clientId || !trainerId) {
    return { unreadQaCount: 0, unviewedDocsCount: 0, totalUnread: 0 };
  }

  const client = supabase as any;
  const [qaRes, docsRes] = await Promise.all([
    client
      .from("coach_qa_messages")
      .select("id", { count: "exact", head: true })
      .eq("client_id", clientId)
      .eq("trainer_id", trainerId)
      .eq("sender_role", "trainer")
      .is("read_at", null),
    client
      .from("coach_documents")
      .select("id", { count: "exact", head: true })
      .eq("client_id", clientId)
      .eq("trainer_id", trainerId)
      .is("viewed_by_client_at", null),
  ]);

  const unreadQaCount = qaRes.count ?? 0;
  const unviewedDocsCount = docsRes.count ?? 0;

  return {
    unreadQaCount,
    unviewedDocsCount,
    totalUnread: unreadQaCount + unviewedDocsCount,
  };
}

export async function fetchCoachDocuments(
  clientId: string,
  trainerId: string
): Promise<CoachDocument[]> {
  if (!clientId || !trainerId) return [];
  const { data, error } = await (supabase as any)
    .from("coach_documents")
    .select("*")
    .eq("client_id", clientId)
    .eq("trainer_id", trainerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }
  return (data ?? []) as CoachDocument[];
}

export async function getSignedCoachDocumentUrl(
  storagePath: string
): Promise<string> {
  const { data, error } = await supabase.storage
    .from("coach-documents")
    .createSignedUrl(storagePath, 300);

  if (error || !data?.signedUrl) {
    throw error ?? new Error("Unable to generate secure document link.");
  }
  return data.signedUrl;
}

export async function markCoachDocumentsViewed(): Promise<void> {
  const { error } = await (supabase as any).rpc("mark_coach_documents_viewed");
  if (error) {
    throw error;
  }
}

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

export async function markCoachQaRead(clientId?: string): Promise<void> {
  const { error } = await (supabase as any).rpc("mark_coach_qa_read", {
    ...(clientId ? { p_client_id: clientId } : {}),
  });
  if (error) {
    throw error;
  }
}
