import { supabase } from "../lib/supabase";
import { Notification } from "../types/database";

export async function fetchNotifications(
  userId: string,
  limit: number = 50
): Promise<Notification[]> {
  if (!userId) return [];

  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    throw error;
  }

  return (data ?? []) as unknown as Notification[];
}

export async function getUnreadCount(userId: string): Promise<number> {
  if (!userId) return 0;

  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("is_read", false);

  if (error) {
    throw error;
  }

  return count ?? 0;
}

export async function markAsRead(
  userId: string,
  notificationId: string
): Promise<void> {
  if (!userId || !notificationId) return;

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("user_id", userId);

  if (error) {
    const { error: rpcError } = await supabase.rpc(
      "mark_notification_as_read" as any,
      {
        p_notification_id: notificationId,
      }
    );
    if (rpcError) {
      throw rpcError;
    }
  }
}

export async function markAllAsRead(userId: string): Promise<void> {
  if (!userId) return;

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", userId)
    .eq("is_read", false);

  if (error) {
    throw error;
  }
}

export async function clearAllNotifications(userId: string): Promise<void> {
  if (!userId) return;

  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}
