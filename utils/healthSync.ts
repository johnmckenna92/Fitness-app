import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../lib/supabase";
import {
  getRollingActivityCache,
  recordTodayActivitySample,
  upsertActivitySamplesBatch,
} from "./dynamicActivity";
import {
  fetchHealthConnectStepsBackfill,
  fetchLiveWearableData,
  WearableSyncResult,
  WearableSyncStatus,
} from "./wearableSync";

export type StepsRAGStatus = "red" | "amber" | "green";

const LOCAL_STEPS_STORAGE_KEY = "@macrostack_local_steps_cache";
const LEGACY_LOCAL_STEPS_STORAGE_KEY = "@kineticlab_local_steps_cache";
const BACKFILL_DATE_STORAGE_KEY = "@macrostack_hc_backfill_date";

function getLocalDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Evaluates raw steps on-device against target using time-aware pacing.
 * MacroStack Zero-Medical Compliance: Raw values are NEVER sent to the cloud.
 *
 * Pacing Model:
 * - Active waking window: 07:00 to 22:00 (15 hours = 900 mins).
 * - Pre-10:00 AM: Morning grace period (never 'red'; 'green' if target met, else 'amber').
 * - 10:00 AM – 21:59 PM: Linear trajectory against expectedSteps = target * elapsedFraction.
 *   - Green: steps >= target OR steps >= expectedSteps * 0.85
 *   - Amber: steps >= expectedSteps * 0.45 OR hour < 14 (no 'red' before 14:00)
 *   - Red: steps < expectedSteps * 0.45 AND hour >= 14
 * - >= 22:00 PM: End-of-day evaluation (Green >= 100%, Amber >= 75%, Red < 75%).
 */
export function calculateStepsRAG(
  steps: number,
  targetSteps: number = 10000,
  now: Date = new Date()
): StepsRAGStatus {
  const safeTarget = targetSteps > 0 ? targetSteps : 10000;
  if (steps >= safeTarget) {
    return "green";
  }

  const currentHour = now.getHours();
  const currentMinutes = currentHour * 60 + now.getMinutes();

  // Morning grace period: never flag Red before 10:00 AM
  if (currentHour < 10) {
    return "amber";
  }

  // End-of-day evaluation from 22:00 onward
  if (currentHour >= 22) {
    return steps >= safeTarget * 0.75 ? "amber" : "red";
  }

  // Active waking window (07:00 – 22:00 = 900 minutes)
  const wakingStartMins = 7 * 60;
  const wakingSpanMins = 15 * 60;
  const elapsedFraction = Math.min(
    1,
    Math.max(0.1, (currentMinutes - wakingStartMins) / wakingSpanMins)
  );
  const expectedSteps = safeTarget * elapsedFraction;

  if (steps >= expectedSteps * 0.85) {
    return "green";
  }

  // Never flag Red before 14:00 (2:00 PM) so users aren't penalized early in the day
  if (currentHour < 14 || steps >= expectedSteps * 0.45) {
    return "amber";
  }

  return "red";
}

/**
 * Local device extraction utility.
 * In production builds on iOS/Android, this hooks into native HealthKit or Health Connect.
 * If HealthKit/Google Fit permissions fail or return null, default strictly to 0.
 * Strictly zero mock data.
 */
export async function getLocalDeviceSteps(
  options: { interactive?: boolean; userId?: string } = {}
): Promise<{
  steps: number;
  calories: number;
  status: WearableSyncStatus;
  dataOrigins?: string[];
  error?: string;
}> {
  try {
    if (options.userId) {
      const todayStr = getLocalDateString();
      const legacyKey = `${LEGACY_LOCAL_STEPS_STORAGE_KEY}_${options.userId}_${todayStr}`;
      const newKey = `${LOCAL_STEPS_STORAGE_KEY}_${options.userId}_${todayStr}`;
      const legacyCached = await AsyncStorage.getItem(legacyKey);
      if (legacyCached !== null) {
        const existingNew = await AsyncStorage.getItem(newKey);
        if (existingNew === null) {
          await AsyncStorage.setItem(newKey, legacyCached);
        }
        await AsyncStorage.removeItem(legacyKey);
      }
    }

    const liveData: WearableSyncResult = await fetchLiveWearableData(options);

    // Cache locally on device strictly for offline / fast read.
    // Always overwrite on 'synced' so switching primary trackers updates stale higher values.
    if (liveData.status === "synced" && options.userId) {
      const todayStr = getLocalDateString();
      await AsyncStorage.setItem(
        `${LOCAL_STEPS_STORAGE_KEY}_${options.userId}_${todayStr}`,
        Math.max(0, liveData.steps || 0).toString()
      );
    }

    return {
      steps: liveData.steps || 0,
      calories: liveData.calories || 0,
      status: liveData.status,
      dataOrigins: liveData.dataOrigins,
      error: liveData.error,
    };
  } catch (err: any) {
    console.warn("[HealthSync] Failed to read wearable steps:", err);
    return {
      steps: 0,
      calories: 0,
      status: "error",
      error: err?.message || "Failed to read device health data",
    };
  }
}

/**
 * Records or simulates locally updated steps on device.
 * Stores strictly on device storage.
 */
export async function setLocalDeviceSteps(steps: number, userId?: string): Promise<void> {
  if (!userId) return;
  const todayStr = getLocalDateString();
  await AsyncStorage.setItem(`${LOCAL_STEPS_STORAGE_KEY}_${userId}_${todayStr}`, Math.max(0, steps).toString());
}

/**
 * Zero-Medical-Data Health Sync.
 * 1. Reads steps from device storage / wearable.
 * 2. If status is NOT 'synced' (permissions missing/denied, SDK unavailable), aborts cloud write.
 * 3. Computes RAG status locally on device only when synced.
 * 4. Syncs ONLY the abstract string RAG status ('red' | 'amber' | 'green') to Supabase.
 * 5. Raw step counts or calories are NEVER sent to the cloud.
 */
export async function syncHealthRAGToCloud(
  userId: string,
  targetSteps: number = 10000,
  options: { interactive?: boolean } = {}
): Promise<{
  rag: StepsRAGStatus | null;
  steps: number;
  dailySteps: Record<string, number>;
  status: WearableSyncStatus;
  dataOrigins: string[];
  error?: string;
}> {
  const {
    steps: localSteps,
    calories: localCalories,
    status,
    dataOrigins = [],
    error: syncError,
  } = await getLocalDeviceSteps({
    ...options,
    userId,
  });

  // If wearable sync did not succeed (e.g. permission_required, sdk_unavailable, or error),
  // NEVER compute a synthetic 'red' RAG status or push false non-compliance data to Supabase!
  if (status !== "synced") {
    return {
      rag: null,
      steps: localSteps,
      dailySteps: {},
      status,
      dataOrigins: [],
      error: syncError,
    };
  }

  const todayDate = getLocalDateString();
  let cache = await recordTodayActivitySample(localSteps, localCalories, new Date(), userId);

  try {
    const backfillMarkerKey = `${BACKFILL_DATE_STORAGE_KEY}_${userId}`;
    const lastBackfillDate = await AsyncStorage.getItem(backfillMarkerKey);
    const hasRecentBackfill =
      lastBackfillDate === todayDate && Object.keys(cache.days).length >= 7;

    if (!hasRecentBackfill || options.interactive) {
      const backfillMap = await fetchHealthConnectStepsBackfill(14);
      if (Object.keys(backfillMap).length > 0) {
        cache = await upsertActivitySamplesBatch(backfillMap, userId);
        await AsyncStorage.setItem(backfillMarkerKey, todayDate);
      }
    }
  } catch (backfillErr) {
    console.warn("[HealthSync] 14-day backfill skipped:", backfillErr);
  }

  const dailySteps: Record<string, number> = {};
  for (const [d, sample] of Object.entries(cache.days)) {
    dailySteps[d] = sample.steps;
  }
  dailySteps[todayDate] = localSteps;

  const ragStatus = calculateStepsRAG(localSteps, targetSteps);

  try {
    const { error: cloudError } = await supabase.from("client_health_metrics").upsert(
      {
        user_id: userId,
        date: todayDate,
        steps_rag: ragStatus,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "user_id,date" }
    );

    if (cloudError) {
      console.warn("[HealthSync] Cloud RAG sync warning:", cloudError.message);
    }
  } catch (err) {
    console.error("[HealthSync] Failed to sync RAG status:", err);
  }

  return {
    rag: ragStatus,
    steps: localSteps,
    dailySteps,
    status: "synced",
    dataOrigins,
    error: syncError,
  };
}


export async function syncDailyActivitySummariesIfConsented(
  userId: string,
  profile: {
    trainer_id?: string | null;
    client_state?: string | null;
    share_activity_with_coach?: boolean | null;
    trainer_data_sharing_consented_at?: string | null;
  } | null
): Promise<boolean> {
  if (
    !userId ||
    !profile?.trainer_id ||
    profile.client_state === "deactivated" ||
    !profile.share_activity_with_coach ||
    !profile.trainer_data_sharing_consented_at
  ) {
    return false;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const localStore = require("../services/localHealthStore");
    const [dailyRows, workouts] = await Promise.all([
      localStore.getDailyMetricsRange(userId, 7),
      localStore.getWorkoutsRange(userId, 7),
    ]);

    if (!Array.isArray(dailyRows) || dailyRows.length === 0) return false;

    const workoutsByDate = new Map<string, any[]>();
    for (const w of workouts) {
      const d = String(w.start_time || "").slice(0, 10);
      if (!d) continue;
      const list = workoutsByDate.get(d) ?? [];
      list.push(w);
      workoutsByDate.set(d, list);
    }

    const payload = dailyRows.map((row: any) => {
      const dayWorkouts = workoutsByDate.get(row.date) ?? [];
      return {
        user_id: userId,
        summary_date: row.date,
        steps_total: Math.max(0, Math.round(row.steps || 0)),
        active_calories_kcal: Math.max(0, Math.round(row.active_kcal || 0)),
        total_calories_kcal: row.total_kcal ?? null,
        workout_count: dayWorkouts.length,
        workout_minutes: dayWorkouts.reduce((s: number, w: any) => s + (w.duration_minutes || 0), 0),
        workout_types: Array.from(new Set(dayWorkouts.map((w: any) => String(w.exercise_type || "Workout")))),
        avg_heart_rate_bpm: row.avg_hr_bpm ?? null,
        max_heart_rate_bpm: row.max_hr_bpm ?? null,
        resting_hr_bpm: row.resting_hr_bpm ?? null,
        sleep_duration_minutes: row.sleep_minutes ?? null,
        source_summary: dayWorkouts.some((w: any) => w.source === "manual") ? "mixed" : "health_connect",
        synced_at: new Date().toISOString(),
      };
    });

    const { error } = await (supabase as any)
      .from("daily_activity_summaries")
      .upsert(payload, { onConflict: "user_id,summary_date" });

    if (error) {
      console.warn("[HealthSync] daily_activity_summaries upsert warning:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[HealthSync] syncDailyActivitySummariesIfConsented warning:", err);
    return false;
  }
}

export async function deleteSharedDailyActivitySummaries(userId: string): Promise<boolean> {
  if (!userId) return false;
  const { error } = await (supabase as any)
    .from("daily_activity_summaries")
    .delete()
    .eq("user_id", userId);
  if (error) {
    console.warn("[HealthSync] deleteSharedDailyActivitySummaries warning:", error.message);
    return false;
  }
  return true;
}


