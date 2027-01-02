import { supabase } from "../lib/supabase";
import { DailyLog, MealType } from "../types/database";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import {
  deleteOfflineDailyLogInsertMutation,
  enqueueOfflineMutation,
  generateClientMutationId,
  getOfflineReadCache,
  getUkTodayIsoDate,
  setOfflineReadCache,
} from "./offlineStore";
import {
  isAuthRevocationError,
  isNetworkOrTimeoutError,
  notifyOfflineQueueChanged,
} from "./offlineSyncEngine";

export interface MacroTotals {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export interface MealBreakdownGroup {
  mealType: MealType;
  logs: DailyLog[];
  totals: MacroTotals;
}

export const MEAL_CATEGORIES: MealType[] = ["Breakfast", "Lunch", "Dinner", "Snack"];

export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDateString(dateStr: string): Date {
  const parts = dateStr.split("-").map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  }
  return new Date();
}

export function getLocalDayBoundsISO(dateStr: string): {
  startIso: string;
  nextDayStartIso: string;
} {
  const parts = dateStr.split("-").map((n) => parseInt(n, 10));
  const year = parts[0] || new Date().getFullYear();
  const month = (parts[1] || new Date().getMonth() + 1) - 1;
  const day = parts[2] || new Date().getDate();

  const start = new Date(year, month, day, 0, 0, 0, 0);
  const nextDay = new Date(year, month, day + 1, 0, 0, 0, 0);

  return {
    startIso: start.toISOString(),
    nextDayStartIso: nextDay.toISOString(),
  };
}

export async function fetchDailyLogs(
  userId: string,
  dateStr: string = getLocalDateString()
): Promise<DailyLog[]> {
  if (!userId) return [];
  const { startIso, nextDayStartIso } = getLocalDayBoundsISO(dateStr);

  const { data, error } = await (supabase as any)
    .from("daily_logs")
    .select("id, user_id, meal_type, slot_id, slot_label, food_name, barcode, calories, protein, carbs, fats, serving_size, serving_unit, logged_at")
    .eq("user_id", userId)
    .gte("logged_at", startIso)
    .lt("logged_at", nextDayStartIso)
    .order("logged_at", { ascending: true });

  if (error) {
    // Graceful fallback if serving_unit or slot_id columns have not been migrated yet
    const msg = error.message?.toLowerCase() || "";
    if (msg.includes("serving_unit") || msg.includes("slot_id") || msg.includes("slot_label")) {
      const fallback = await supabase
        .from("daily_logs")
        .select("id, user_id, meal_type, food_name, barcode, calories, protein, carbs, fats, serving_size, logged_at")
        .eq("user_id", userId)
        .gte("logged_at", startIso)
        .lt("logged_at", nextDayStartIso)
        .order("logged_at", { ascending: true });
      if (fallback.error) throw fallback.error;
      return (fallback.data ?? []) as DailyLog[];
    }
    throw error;
  }

  return (data ?? []) as DailyLog[];
}

export async function fetchDailyLogsRange(
  userId: string,
  startDateStr: string,
  endDateStr: string
): Promise<DailyLog[]> {
  if (!userId) return [];
  const { startIso } = getLocalDayBoundsISO(startDateStr);
  const { nextDayStartIso } = getLocalDayBoundsISO(endDateStr);

  const { data, error } = await (supabase as any)
    .from("daily_logs")
    .select("id, user_id, meal_type, slot_id, slot_label, food_name, barcode, calories, protein, carbs, fats, serving_size, serving_unit, logged_at")
    .eq("user_id", userId)
    .gte("logged_at", startIso)
    .lt("logged_at", nextDayStartIso)
    .order("logged_at", { ascending: true });

  if (error) {
    const msg = error.message?.toLowerCase() || "";
    if (msg.includes("serving_unit") || msg.includes("slot_id") || msg.includes("slot_label")) {
      const fallback = await supabase
        .from("daily_logs")
        .select("id, user_id, meal_type, food_name, barcode, calories, protein, carbs, fats, serving_size, logged_at")
        .eq("user_id", userId)
        .gte("logged_at", startIso)
        .lt("logged_at", nextDayStartIso)
        .order("logged_at", { ascending: true });
      if (fallback.error) throw fallback.error;
      return (fallback.data ?? []) as DailyLog[];
    }
    throw error;
  }

  return (data ?? []) as DailyLog[];
}

export async function deleteDailyLog(
  userId: string,
  logId: string
): Promise<{ queuedOffline: boolean }> {
  if (!userId || !logId) return { queuedOffline: false };

  const removeFromLocalCaches = async () => {
    const todayStr = getLocalDateString();
    try {
      const cached = await getOfflineReadCache<{ date?: string; logs?: DailyLog[] }>(
        userId,
        "daily_logs_today"
      );
      if (cached && cached.date === todayStr && Array.isArray(cached.logs)) {
        await setOfflineReadCache(userId, "daily_logs_today", {
          date: todayStr,
          logs: cached.logs.filter((l) => l.id !== logId),
        });
      }
    } catch {
      // Non-blocking
    }
    try {
      const { useAppStore } = await import("../store/useAppStore");
      const store = useAppStore.getState();
      const prev = store.dailyLogsByDate[todayStr];
      if (Array.isArray(prev)) {
        useAppStore.setState((state) => ({
          dailyLogsByDate: {
            ...state.dailyLogsByDate,
            [todayStr]: prev.filter((l) => l.id !== logId),
          },
        }));
      }
    } catch {
      // Non-blocking
    }
  };

  const queueDeleteLocally = async (): Promise<{ queuedOffline: boolean }> => {
    if (logId.startsWith("local_")) {
      const mutationId = logId.slice("local_".length);
      await deleteOfflineDailyLogInsertMutation(userId, mutationId);
    } else {
      await enqueueOfflineMutation({
        userId,
        entityType: "daily_log",
        operation: "delete",
        capturedDateUk: getUkTodayIsoDate(),
        payload: { log_id: logId },
      });
    }
    await removeFromLocalCaches();
    notifyOfflineQueueChanged();
    return { queuedOffline: true };
  };

  if (logId.startsWith("local_")) {
    return queueDeleteLocally();
  }

  if (await getIsDeviceOffline()) {
    return queueDeleteLocally();
  }

  try {
    const { error } = await supabase
      .from("daily_logs")
      .delete()
      .eq("id", logId)
      .eq("user_id", userId);

    if (error) {
      if (isAuthRevocationError(error)) throw error;
      if (isNetworkOrTimeoutError(error)) {
        return queueDeleteLocally();
      }
      throw error;
    }

    await removeFromLocalCaches();
    return { queuedOffline: false };
  } catch (err) {
    if (isAuthRevocationError(err)) throw err;
    if (isNetworkOrTimeoutError(err)) {
      return queueDeleteLocally();
    }
    throw err;
  }
}

export async function updateDailyLog(
  userId: string,
  logId: string,
  patch: {
    meal_type?: MealType;
    calories?: number;
    protein?: number;
    carbs?: number;
    fats?: number;
    serving_size?: number;
  }
): Promise<void> {
  const payload: Record<string, any> = {};
  if (patch.meal_type !== undefined) payload.meal_type = patch.meal_type;
  if (patch.calories !== undefined) payload.calories = Math.round(patch.calories);
  if (patch.protein !== undefined) payload.protein = Math.round(patch.protein);
  if (patch.carbs !== undefined) payload.carbs = Math.round(patch.carbs);
  if (patch.fats !== undefined) payload.fats = Math.round(patch.fats);
  if (patch.serving_size !== undefined) payload.serving_size = patch.serving_size;

  const { error } = await (supabase as any)
    .from("daily_logs")
    .update(payload)
    .eq("id", logId)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}

export async function insertDailyLog(
  userId: string,
  entry: {
    meal_type: MealType;
    slot_id?: string | null;
    slot_label?: string | null;
    food_name: string;
    barcode?: string | null;
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
    serving_size?: number;
    serving_unit?: "g" | "ml" | "serving";
    logged_at?: string;
  }
): Promise<{ queuedOffline: boolean; id?: string }> {
  const mutationId = generateClientMutationId();
  const loggedAt = entry.logged_at ?? new Date().toISOString();
  const loggedDate = new Date(loggedAt);
  const ukDay = getUkTodayIsoDate(loggedDate);
  const localDateStr = getLocalDateString(loggedDate);

  const safeCalories = Math.round(entry.calories);
  const safeProtein = Math.round(entry.protein);
  const safeCarbs = Math.round(entry.carbs);
  const safeFats = Math.round(entry.fats);
  const safeServingSize = entry.serving_size ?? 1;
  const safeSlotId = entry.slot_id && !entry.slot_id.startsWith("default-") ? entry.slot_id : null;
  const safeSlotLabel = entry.slot_label ?? null;
  const safeBarcode = entry.barcode ?? null;

  const basePayload = {
    user_id: userId,
    meal_type: entry.meal_type,
    food_name: entry.food_name,
    barcode: safeBarcode,
    calories: safeCalories,
    protein: safeProtein,
    carbs: safeCarbs,
    fats: safeFats,
    serving_size: safeServingSize,
    logged_at: loggedAt,
    client_mutation_id: mutationId,
  };

  const extendedPayload: Record<string, any> = { ...basePayload };
  if (entry.serving_unit) extendedPayload.serving_unit = entry.serving_unit;
  if (safeSlotId) extendedPayload.slot_id = safeSlotId;
  if (safeSlotLabel) extendedPayload.slot_label = safeSlotLabel;

  const queueLocally = async (): Promise<{ queuedOffline: boolean; id: string }> => {
    const localId = `local_${mutationId}`;
    await enqueueOfflineMutation({
      userId,
      entityType: "daily_log",
      operation: "insert",
      capturedDateUk: ukDay,
      clientMutationId: mutationId,
      payload: {
        user_id: userId,
        meal_type: entry.meal_type,
        food_name: entry.food_name,
        barcode: safeBarcode,
        calories: safeCalories,
        protein: safeProtein,
        carbs: safeCarbs,
        fats: safeFats,
        serving_size: safeServingSize,
        serving_unit: entry.serving_unit ?? null,
        slot_id: safeSlotId,
        slot_label: safeSlotLabel,
        logged_at: loggedAt,
        client_mutation_id: mutationId,
      },
    });

    const optimisticLog: DailyLog = {
      id: localId,
      user_id: userId,
      meal_type: entry.meal_type,
      slot_id: safeSlotId,
      slot_label: safeSlotLabel,
      food_name: entry.food_name,
      barcode: safeBarcode,
      calories: safeCalories,
      protein: safeProtein,
      carbs: safeCarbs,
      fats: safeFats,
      serving_size: safeServingSize,
      serving_unit: entry.serving_unit ?? null,
      logged_at: loggedAt,
      client_mutation_id: mutationId,
    };

    try {
      const todayStr = getLocalDateString();
      if (localDateStr === todayStr) {
        const cached = await getOfflineReadCache<{ date?: string; logs?: DailyLog[] }>(
          userId,
          "daily_logs_today"
        );
        const existingLogs =
          cached && cached.date === todayStr && Array.isArray(cached.logs) ? cached.logs : [];
        await setOfflineReadCache(userId, "daily_logs_today", {
          date: todayStr,
          logs: [...existingLogs, optimisticLog],
        });
      }
    } catch {
      // Non-blocking
    }

    try {
      const { useAppStore } = await import("../store/useAppStore");
      const store = useAppStore.getState();
      const prev = store.dailyLogsByDate[localDateStr] ?? [];
      useAppStore.setState((state) => ({
        dailyLogsByDate: {
          ...state.dailyLogsByDate,
          [localDateStr]: [...prev, optimisticLog],
        },
        loadedLogDates: {
          ...state.loadedLogDates,
          [localDateStr]: true,
        },
      }));
    } catch {
      // Non-blocking
    }

    notifyOfflineQueueChanged();
    return { queuedOffline: true, id: localId };
  };

  if (await getIsDeviceOffline()) {
    return queueLocally();
  }

  try {
    const { error } = await (supabase as any).from("daily_logs").insert(extendedPayload);

    if (error) {
      if (isAuthRevocationError(error)) throw error;
      if ((error as { code?: string }).code === "23505") {
        return { queuedOffline: false };
      }
      if (isNetworkOrTimeoutError(error)) {
        return queueLocally();
      }
      const msg = error.message?.toLowerCase() || "";
      if (msg.includes("serving_unit") || msg.includes("slot_id") || msg.includes("slot_label") || msg.includes("client_mutation_id")) {
        const { client_mutation_id: _omit, ...legacyBase } = basePayload;
        const fallback = await supabase.from("daily_logs").insert(legacyBase);
        if (fallback.error) {
          if (isNetworkOrTimeoutError(fallback.error)) {
            return queueLocally();
          }
          throw fallback.error;
        }
        return { queuedOffline: false };
      }
      throw error;
    }

    return { queuedOffline: false };
  } catch (err) {
    if (isAuthRevocationError(err)) throw err;
    if (isNetworkOrTimeoutError(err)) {
      return queueLocally();
    }
    throw err;
  }
}

export function summarizeDailyLogs(logs: DailyLog[]): {
  totals: MacroTotals;
  byMealType: MealBreakdownGroup[];
} {
  const totals: MacroTotals = { calories: 0, protein: 0, carbs: 0, fats: 0 };
  const grouped: Record<MealType, DailyLog[]> = {
    Breakfast: [],
    Lunch: [],
    Dinner: [],
    Snack: [],
  };

  for (const log of logs) {
    const cal = Number(log.calories) || 0;
    const prot = Number(log.protein) || 0;
    const carb = Number(log.carbs) || 0;
    const fat = Number(log.fats) || 0;

    totals.calories += cal;
    totals.protein += prot;
    totals.carbs += carb;
    totals.fats += fat;

    const normalizedType: MealType =
      log.meal_type === "Breakfast" ||
      log.meal_type === "Lunch" ||
      log.meal_type === "Dinner" ||
      log.meal_type === "Snack"
        ? log.meal_type
        : "Snack";

    grouped[normalizedType].push(log);
  }

  const byMealType: MealBreakdownGroup[] = MEAL_CATEGORIES.map((mealType) => {
    const mealLogs = grouped[mealType];
    const mealTotals = mealLogs.reduce<MacroTotals>(
      (acc, item) => ({
        calories: acc.calories + (Number(item.calories) || 0),
        protein: acc.protein + (Number(item.protein) || 0),
        carbs: acc.carbs + (Number(item.carbs) || 0),
        fats: acc.fats + (Number(item.fats) || 0),
      }),
      { calories: 0, protein: 0, carbs: 0, fats: 0 }
    );
    return {
      mealType,
      logs: mealLogs,
      totals: mealTotals,
    };
  });

  return { totals, byMealType };
}

export interface WeightLogEntry {
  id: string;
  user_id: string;
  weight_kg: number;
  logged_at: string;
}

export async function fetchRecentWeightLogs(
  userId: string,
  limit: number = 14
): Promise<WeightLogEntry[]> {
  if (!userId) return [];
  const readCached = async () => {
    const cached = await getOfflineReadCache<WeightLogEntry[]>(userId, "weight_logs_recent");
    return Array.isArray(cached) ? cached.slice(0, limit) : [];
  };

  if (await getIsDeviceOffline()) {
    return readCached();
  }

  try {
    const { data, error } = await (supabase as any)
      .from("weight_logs")
      .select("id, user_id, weight_kg, logged_at")
      .eq("user_id", userId)
      .order("logged_at", { ascending: false })
      .limit(limit);

    if (error) {
      if (isNetworkOrTimeoutError(error)) {
        return readCached();
      }
      return [];
    }
    const rows = (data ?? []) as WeightLogEntry[];
    if (rows.length > 0) {
      const existingCached = await readCached();
      const pendingRows = existingCached.filter((item) => item.id.startsWith("offline_"));
      const merged = [...pendingRows, ...rows]
        .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime())
        .slice(0, Math.max(limit, 60));
      void setOfflineReadCache(userId, "weight_logs_recent", merged);
    }
    return rows;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      return readCached();
    }
    return [];
  }
}

export async function fetchWeightLogsUpToDate(
  userId: string,
  dateStr: string = getLocalDateString(),
  limit: number = 14
): Promise<WeightLogEntry[]> {
  if (!userId) return [];
  try {
    const { nextDayStartIso } = getLocalDayBoundsISO(dateStr);
    const { data, error } = await (supabase as any)
      .from("weight_logs")
      .select("id, user_id, weight_kg, logged_at")
      .eq("user_id", userId)
      .lt("logged_at", nextDayStartIso)
      .order("logged_at", { ascending: false })
      .limit(limit);

    if (error) {
      return [];
    }
    return (data ?? []) as WeightLogEntry[];
  } catch {
    return [];
  }
}

export async function hasWeightLogForDate(
  userId: string,
  dateStr: string = getLocalDateString()
): Promise<boolean> {
  if (!userId) return false;
  try {
    const { startIso, nextDayStartIso } = getLocalDayBoundsISO(dateStr);
    const { data, error } = await (supabase as any)
      .from("weight_logs")
      .select("id")
      .eq("user_id", userId)
      .gte("logged_at", startIso)
      .lt("logged_at", nextDayStartIso)
      .limit(1);

    if (error) {
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

export async function countDistinctWeightDaysLast7(userId: string): Promise<number> {
  if (!userId) return 0;
  try {
    const start = new Date();
    start.setDate(start.getDate() - 6);
    const startDateStr = getLocalDateString(start);
    const { startIso } = getLocalDayBoundsISO(startDateStr);

    const { data, error } = await (supabase as any)
      .from("weight_logs")
      .select("logged_at")
      .eq("user_id", userId)
      .gte("logged_at", startIso);

    if (error || !Array.isArray(data)) return 0;
    const distinctDays = new Set<string>();
    for (const row of data) {
      if (row?.logged_at) {
        distinctDays.add(getLocalDateString(new Date(row.logged_at)));
      }
    }
    return distinctDays.size;
  } catch {
    return 0;
  }
}

export async function recordWeightLog(
  userId: string,
  weightKg: number,
  loggedAtIso: string = new Date().toISOString(),
  options?: { updateProfileBaseline?: boolean }
): Promise<{ queued: boolean }> {
  const safeWeight = Math.round(weightKg * 10) / 10;
  const shouldUpdateProfile = options?.updateProfileBaseline !== false;
  const ukDay = getUkTodayIsoDate(new Date(loggedAtIso));

  const queueLocally = async (): Promise<{ queued: boolean }> => {
    await enqueueOfflineMutation({
      userId,
      entityType: "weight_log",
      operation: "upsert",
      capturedDateUk: ukDay,
      payload: {
        weight_kg: safeWeight,
        logged_at: loggedAtIso,
        update_profile_baseline: shouldUpdateProfile,
      },
    });

    const cached =
      (await getOfflineReadCache<WeightLogEntry[]>(userId, "weight_logs_recent")) || [];
    const optimisticEntry: WeightLogEntry = {
      id: `offline_${ukDay}`,
      user_id: userId,
      weight_kg: safeWeight,
      logged_at: loggedAtIso,
    };
    const filtered = cached.filter((item) => {
      if (item.id === optimisticEntry.id) return false;
      const itemUkDay = getUkTodayIsoDate(new Date(item.logged_at));
      return itemUkDay !== ukDay;
    });
    const nextCache = [optimisticEntry, ...filtered]
      .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime())
      .slice(0, 60);
    await setOfflineReadCache(userId, "weight_logs_recent", nextCache);

    if (shouldUpdateProfile) {
      const snap = await getOfflineReadCache<Record<string, unknown>>(userId, "profile_snapshot");
      if (snap && snap.id === userId) {
        await setOfflineReadCache(userId, "profile_snapshot", {
          ...snap,
          weight: safeWeight,
        });
      }
    }

    notifyOfflineQueueChanged();
    return { queued: true };
  };

  if (await getIsDeviceOffline()) {
    return queueLocally();
  }

  try {
    const { error: rpcError } = await (supabase as any).rpc("upsert_daily_weight_log", {
      p_weight_kg: safeWeight,
      p_logged_at: loggedAtIso,
      p_update_profile_baseline: shouldUpdateProfile,
    });
    if (!rpcError) {
      return { queued: false };
    }
    if (isAuthRevocationError(rpcError)) {
      throw rpcError;
    }
    if (isNetworkOrTimeoutError(rpcError)) {
      return queueLocally();
    }
    throw rpcError;
  } catch (err) {
    if (isAuthRevocationError(err)) {
      throw err;
    }
    if (isNetworkOrTimeoutError(err)) {
      return queueLocally();
    }
    throw err;
  }
}


export async function deleteWeightLog(
  userId: string,
  logId: string
): Promise<void> {
  if (!userId || !logId) return;
  const { error } = await (supabase as any)
    .from("weight_logs")
    .delete()
    .eq("id", logId)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}
