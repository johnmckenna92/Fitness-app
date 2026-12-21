import { supabase } from "../lib/supabase";
import {
  clearOfflineStoreForUser,
  countPendingOfflineMutations,
  listDueOfflineMutations,
  markMutationFailed,
  markMutationSynced,
  markMutationSyncing,
  OfflineMutationRow,
  resetStuckSyncingMutations,
} from "./offlineStore";

export type OfflineFlushOutcome =
  | { status: "idle"; synced: number; remaining: number }
  | { status: "synced"; synced: number; remaining: number }
  | { status: "offline"; synced: number; remaining: number }
  | { status: "revoked"; synced: number; remaining: number };

let inFlightFlush: Promise<OfflineFlushOutcome> | null = null;
const listeners = new Set<() => void>();

export function subscribeOfflineQueueChanges(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function notifyOfflineQueueChanged(): void {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // Ignore listener errors
    }
  }
}

export function isAuthRevocationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as Record<string, unknown>;
  const status = typeof anyErr.status === "number" ? anyErr.status : undefined;
  const code = typeof anyErr.code === "string" ? anyErr.code.toLowerCase() : "";
  const msg = typeof anyErr.message === "string" ? anyErr.message.toLowerCase() : "";

  if (status === 401 || status === 403) return true;
  if (
    code === "invalid_grant" ||
    code === "refresh_token_not_found" ||
    code === "session_not_found" ||
    code === "user_banned" ||
    code === "user_not_found"
  ) {
    return true;
  }
  if (
    msg.includes("invalid_grant") ||
    msg.includes("refresh token not found") ||
    msg.includes("invalid refresh token") ||
    msg.includes("jwt expired") ||
    msg.includes("user from sub claim in jwt does not exist") ||
    msg.includes("user is banned")
  ) {
    return true;
  }
  return false;
}

export function isNetworkOrTimeoutError(err: unknown): boolean {
  if (isAuthRevocationError(err)) return false;
  if (!err || typeof err !== "object") return false;
  const anyErr = err as Record<string, unknown>;
  const name = typeof anyErr.name === "string" ? anyErr.name : "";
  const status = typeof anyErr.status === "number" ? anyErr.status : undefined;
  const msg = typeof anyErr.message === "string" ? anyErr.message.toLowerCase() : "";

  if (name === "AuthRetryableFetchError" || name === "AbortError") return true;
  if (status !== undefined && status >= 500) return true;
  if (
    msg.includes("network request failed") ||
    msg.includes("failed to fetch") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("network error") ||
    msg.includes("offline")
  ) {
    return true;
  }
  return false;
}

async function flushSingleMutation(
  userId: string,
  row: OfflineMutationRow
): Promise<void> {
  const payload = JSON.parse(row.payload_json) as Record<string, unknown>;

  if (row.entity_type === "shopping_list") {
    if (row.operation === "delete") {
      const { error } = await supabase
        .from("shopping_lists")
        .delete()
        .eq("user_id", userId);
      if (error) throw error;
      return;
    }

    const rawIngredients = Array.isArray(payload.raw_ingredients)
      ? payload.raw_ingredients.map(String).slice(0, 500)
      : [];
    const sections = Array.isArray(payload.sections) ? payload.sections : [];
    const totalItems = Math.max(0, Math.min(500, Number(payload.total_items) || 0));
    const checkedItems = Math.max(0, Math.min(totalItems, Number(payload.checked_items) || 0));
    const adherenceRate =
      totalItems > 0 ? Number(((checkedItems / totalItems) * 100).toFixed(2)) : 0;

    const { error } = await supabase.from("shopping_lists").upsert(
      {
        user_id: userId,
        raw_ingredients: rawIngredients,
        sections: sections as any,
        total_items: totalItems,
        checked_items: checkedItems,
        adherence_rate: adherenceRate,
        client_mutation_id: row.client_mutation_id,
        client_updated_at: row.updated_at,
        updated_at: new Date().toISOString(),
      } as any,
      { onConflict: "user_id" }
    );
    if (error) throw error;
    return;
  }

  if (row.entity_type === "body_measurement") {
    if (row.operation === "delete") {
      const measurementId =
        typeof payload.measurement_id === "string" ? payload.measurement_id : "";
      if (!measurementId) return;
      const { error } = await (supabase as any)
        .from("body_measurements")
        .delete()
        .eq("id", measurementId)
        .eq("user_id", userId);
      if (error) throw error;
      return;
    }

    const site = typeof payload.site === "string" ? payload.site : "";
    const valueCm = Number(payload.value_cm);
    const measuredDate =
      typeof payload.measured_date === "string"
        ? payload.measured_date
        : row.captured_date_uk;
    const note = typeof payload.note === "string" ? payload.note.trim().slice(0, 280) : null;
    const requestId =
      typeof payload.request_id === "string" && payload.request_id.trim()
        ? payload.request_id.trim()
        : null;

    const { error } = await (supabase as any).rpc("upsert_daily_body_measurement", {
      p_site: site,
      p_value_cm: Math.round(valueCm * 10) / 10,
      p_measured_date: measuredDate,
      p_note: note || null,
      p_request_id: requestId,
      p_client_mutation_id: row.client_mutation_id,
    });
    if (error) throw error;
    return;
  }

  if (row.entity_type === "workout_session") {
    const rawSession =
      payload.session && typeof payload.session === "object"
        ? (payload.session as Record<string, unknown>)
        : {};
    const rawSets = Array.isArray(payload.sets) ? payload.sets : [];

    const sanitisedSession = {
      client_offline_id:
        typeof rawSession.client_offline_id === "string" && rawSession.client_offline_id.trim()
          ? rawSession.client_offline_id.trim()
          : row.client_mutation_id,
      programme_id: typeof rawSession.programme_id === "string" ? rawSession.programme_id : null,
      programme_day_id:
        typeof rawSession.programme_day_id === "string" ? rawSession.programme_day_id : null,
      trainer_id: typeof rawSession.trainer_id === "string" ? rawSession.trainer_id : null,
      title: String(rawSession.title || "Workout Session").trim().slice(0, 120),
      session_type:
        rawSession.session_type === "class_conditioning" || rawSession.session_type === "cardio"
          ? rawSession.session_type
          : "resistance",
      status: rawSession.status === "abandoned" ? "abandoned" : "completed",
      started_at:
        typeof rawSession.started_at === "string" ? rawSession.started_at : new Date().toISOString(),
      completed_at:
        typeof rawSession.completed_at === "string"
          ? rawSession.completed_at
          : new Date().toISOString(),
      session_date:
        typeof rawSession.session_date === "string" ? rawSession.session_date : row.captured_date_uk,
      duration_seconds:
        rawSession.duration_seconds !== null && rawSession.duration_seconds !== undefined
          ? Math.max(0, Math.min(86400, Math.round(Number(rawSession.duration_seconds) || 0)))
          : 0,
      estimated_kcal:
        rawSession.estimated_kcal !== null && rawSession.estimated_kcal !== undefined
          ? Math.max(0, Math.min(5000, Math.round(Number(rawSession.estimated_kcal) || 0)))
          : null,
      rpe:
        rawSession.rpe !== null && rawSession.rpe !== undefined
          ? Math.max(1, Math.min(10, Math.round(Number(rawSession.rpe) * 10) / 10))
          : null,
      notes:
        typeof rawSession.notes === "string" && rawSession.notes.trim()
          ? rawSession.notes.trim().slice(0, 500)
          : null,
    };

    const sanitisedSets = rawSets.slice(0, 300).map((s: any, idx: number) => ({
      exercise_id: String(s?.exercise_id || ""),
      planned_exercise_id:
        typeof s?.planned_exercise_id === "string" ? s.planned_exercise_id : null,
      set_number: Math.max(1, Math.min(50, Math.round(Number(s?.set_number) || idx + 1))),
      set_type:
        s?.set_type === "warmup" || s?.set_type === "drop" || s?.set_type === "failure"
          ? s.set_type
          : "working",
      weight_kg:
        s?.weight_kg !== null && s?.weight_kg !== undefined
          ? Math.max(0, Math.min(1000, Math.round(Number(s.weight_kg) * 100) / 100))
          : null,
      reps:
        s?.reps !== null && s?.reps !== undefined
          ? Math.max(0, Math.min(500, Math.round(Number(s.reps))))
          : null,
      rir:
        s?.rir !== null && s?.rir !== undefined
          ? Math.max(0, Math.min(5, Math.round(Number(s.rir) * 10) / 10))
          : null,
      rpe:
        s?.rpe !== null && s?.rpe !== undefined
          ? Math.max(5, Math.min(10, Math.round(Number(s.rpe) * 10) / 10))
          : null,
      is_completed: Boolean(s?.is_completed ?? true),
      is_pb: Boolean(s?.is_pb ?? false),
      exercise_note:
        typeof s?.exercise_note === "string" && s.exercise_note.trim()
          ? s.exercise_note.trim().slice(0, 280)
          : null,
      completed_at:
        typeof s?.completed_at === "string" ? s.completed_at : sanitisedSession.completed_at,
    }));

    const { data: rpcRes, error } = await (supabase as any).rpc(
      "upsert_offline_workout_session",
      {
        p_session: sanitisedSession,
        p_sets: sanitisedSets,
      }
    );
    if (error) throw error;

    try {
      const { markWorkoutSyncedInLocalCache } = await import("./localWorkoutStore");
      const serverSessionId =
        typeof rpcRes?.session_id === "string"
          ? rpcRes.session_id
          : sanitisedSession.client_offline_id;
      await markWorkoutSyncedInLocalCache(
        userId,
        sanitisedSession.client_offline_id,
        serverSessionId
      );
    } catch {
      // Non-blocking cache update
    }
    return;
  }
}
export async function flushOfflineQueue(
  userId: string
): Promise<OfflineFlushOutcome> {
  if (!userId) {
    return { status: "idle", synced: 0, remaining: 0 };
  }
  if (inFlightFlush) {
    return inFlightFlush;
  }

  inFlightFlush = (async (): Promise<OfflineFlushOutcome> => {
    try {
      await resetStuckSyncingMutations(userId);
      const pendingBefore = await countPendingOfflineMutations(userId);
      if (pendingBefore === 0) {
        return { status: "idle", synced: 0, remaining: 0 };
      }

      try {
        const { data: userData, error: userErr } = await Promise.race([
          supabase.auth.getUser(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("getUser timeout")), 6000)
          ),
        ]);
        if (userErr) {
          if (isAuthRevocationError(userErr)) {
            await clearOfflineStoreForUser(userId);
            notifyOfflineQueueChanged();
            return { status: "revoked", synced: 0, remaining: 0 };
          }
          return { status: "offline", synced: 0, remaining: pendingBefore };
        }
        if (!userData?.user || userData.user.id !== userId) {
          await clearOfflineStoreForUser(userId);
          notifyOfflineQueueChanged();
          return { status: "revoked", synced: 0, remaining: 0 };
        }

        const { data: prof, error: profErr } = await (supabase as any)
          .from("profiles")
          .select("is_banned, account_status")
          .eq("id", userId)
          .maybeSingle();

        if (profErr) {
          if (isAuthRevocationError(profErr)) {
            await clearOfflineStoreForUser(userId);
            notifyOfflineQueueChanged();
            return { status: "revoked", synced: 0, remaining: 0 };
          }
          return { status: "offline", synced: 0, remaining: pendingBefore };
        }

        if (
          prof?.is_banned === true ||
          (prof?.account_status && prof.account_status !== "active")
        ) {
          await clearOfflineStoreForUser(userId);
          notifyOfflineQueueChanged();
          return { status: "revoked", synced: 0, remaining: 0 };
        }
      } catch {
        return { status: "offline", synced: 0, remaining: pendingBefore };
      }

      const due = await listDueOfflineMutations(userId, 10);
      let synced = 0;

      for (const row of due) {
        await markMutationSyncing(userId, row.client_mutation_id);
        try {
          await flushSingleMutation(userId, row);
          await markMutationSynced(userId, row.client_mutation_id);
          synced += 1;
        } catch (err: any) {
          if (isAuthRevocationError(err)) {
            await clearOfflineStoreForUser(userId);
            notifyOfflineQueueChanged();
            return { status: "revoked", synced, remaining: 0 };
          }
          await markMutationFailed(
            userId,
            row.client_mutation_id,
            row.retry_count,
            "Sync deferred"
          );
          if (isNetworkOrTimeoutError(err)) {
            break;
          }
        }
      }

      const remaining = await countPendingOfflineMutations(userId);
      notifyOfflineQueueChanged();
      return {
        status: synced > 0 ? "synced" : remaining > 0 ? "offline" : "idle",
        synced,
        remaining,
      };
    } finally {
      inFlightFlush = null;
    }
  })();

  return inFlightFlush;
}

export function subscribeNetInfoAutoFlush(
  userId: string,
  onRevoked?: () => void
): () => void {
  if (!userId) return () => {};
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const NetInfo = require("@react-native-community/netinfo");
    const addEventListener = NetInfo?.default?.addEventListener ?? NetInfo?.addEventListener;
    if (typeof addEventListener !== "function") return () => {};

    let wasConnected: boolean | null = null;
    const unsubscribe = addEventListener((state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => {
      const connected = Boolean(
        state?.isConnected && (state?.isInternetReachable === null || state?.isInternetReachable === undefined || state?.isInternetReachable)
      );
      if (wasConnected === false && connected) {
        void flushOfflineQueue(userId).then((outcome) => {
          if (outcome.status === "revoked" && onRevoked) {
            onRevoked();
          }
        });
      }
      wasConnected = connected;
    });
    return typeof unsubscribe === "function" ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}
