import AsyncStorage from "@react-native-async-storage/async-storage";
import { DailyTargets, Profile } from "../ctx/AuthContext";

export const ROLLING_ACTIVITY_STORAGE_KEY = "@macrostack_rolling_activity_v1";

function getRollingActivityKey(userId?: string): string | null {
  return userId ? `${ROLLING_ACTIVITY_STORAGE_KEY}_${userId}` : null;
}

export type TrainingDayStatus = "scheduled" | "adaptive" | "rest";

export interface DailyActivitySample {
  steps: number;
  activeCalories: number;
}

export interface RollingActivityCache {
  days: Record<string, DailyActivitySample>;
  lastMultiplier?: number;
  lastUpdatedDate?: string;
}

const ACTIVITY_MULTIPLIER_MAP: Record<string, number> = {
  sedentary: 1.2,
  light: 1.375,
  active: 1.55,
  "moderately active": 1.55,
  athlete: 1.725,
  "very active": 1.725,
  extra_active: 1.9,
  "extra active": 1.9,
};

export function getBaselineMultiplier(activityLevel?: string | null): number {
  if (!activityLevel) return 1.375;
  return ACTIVITY_MULTIPLIER_MAP[activityLevel.toLowerCase().trim()] ?? 1.375;
}

export function getIsoWeekday(date: Date = new Date()): number {
  const day = date.getDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  return day === 0 ? 7 : day; // 1 = Mon .. 7 = Sun
}

export function deriveTrainingDayStatus(params: {
  trainingDays?: number[] | null;
  trainingDayMode?: string | null;
  canUseAdaptive: boolean;
  todaySteps?: number;
  todayActiveCalories?: number;
  hasCompletedWorkoutOnDate?: boolean;
  now?: Date;
}): TrainingDayStatus {
  const {
    trainingDays,
    trainingDayMode,
    canUseAdaptive,
    todaySteps = 0,
    todayActiveCalories = 0,
    hasCompletedWorkoutOnDate = false,
    now = new Date(),
  } = params;

  const schedule = Array.isArray(trainingDays) ? trainingDays : [1, 3, 5];

  const todayIso = getIsoWeekday(now);
  if (schedule.includes(todayIso)) {
    return "scheduled";
  }

  if (
    canUseAdaptive &&
    trainingDayMode === "adaptive" &&
    (hasCompletedWorkoutOnDate || todayActiveCalories >= 250 || todaySteps >= 8000)
  ) {
    return "adaptive";
  }

  return "rest";
}

function getDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function pruneToLast14Days(
  days: Record<string, DailyActivitySample>,
  now: Date = new Date()
): Record<string, DailyActivitySample> {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 13);
  const cutoffKey = getDateKey(cutoff);

  const pruned: Record<string, DailyActivitySample> = {};
  for (const [k, v] of Object.entries(days)) {
    if (k >= cutoffKey) {
      pruned[k] = v;
    }
  }
  return pruned;
}


export async function getRollingActivityCache(
  userId?: string
): Promise<RollingActivityCache> {
  const storageKey = getRollingActivityKey(userId);
  if (!storageKey) return { days: {} };
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (!raw) return { days: {} };
    const parsed = JSON.parse(raw) as RollingActivityCache;
    return {
      days: parsed?.days && typeof parsed.days === "object" ? parsed.days : {},
      lastMultiplier:
        typeof parsed?.lastMultiplier === "number"
          ? parsed.lastMultiplier
          : undefined,
      lastUpdatedDate: parsed?.lastUpdatedDate,
    };
  } catch {
    return { days: {} };
  }
}

export async function recordTodayActivitySample(
  steps: number,
  activeCalories: number,
  now: Date = new Date(),
  userId?: string
): Promise<RollingActivityCache> {
  const cache = await getRollingActivityCache(userId);
  const todayKey = getDateKey(now);

  const nextDays = pruneToLast14Days(
    {
      ...cache.days,
      [todayKey]: {
        steps: Math.max(0, Math.round(steps)),
        activeCalories: Math.max(0, Math.round(activeCalories)),
      },
    },
    now
  );

  const updated: RollingActivityCache = {
    days: nextDays,
    lastMultiplier: cache.lastMultiplier,
    lastUpdatedDate: todayKey,
  };

  const storageKey = getRollingActivityKey(userId);
  if (storageKey) {
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      // Non-blocking on-device cache write
    }
  }

  return updated;
}

export async function upsertActivitySamplesBatch(
  samplesByDate: Record<string, number>,
  userId?: string,
  now: Date = new Date()
): Promise<RollingActivityCache> {
  const cache = await getRollingActivityCache(userId);
  const merged: Record<string, DailyActivitySample> = { ...cache.days };

  for (const [dateKey, steps] of Object.entries(samplesByDate)) {
    const existing = merged[dateKey];
    merged[dateKey] = {
      steps: Math.max(0, Math.round(steps)),
      activeCalories: existing?.activeCalories ?? 0,
    };
  }

  const nextDays = pruneToLast14Days(merged, now);
  const updated: RollingActivityCache = {
    days: nextDays,
    lastMultiplier: cache.lastMultiplier,
    lastUpdatedDate: getDateKey(now),
  };

  const storageKey = getRollingActivityKey(userId);
  if (storageKey) {
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      // Non-blocking on-device cache write
    }
  }

  return updated;
}

export function getRollingAverageSteps(
  cache: RollingActivityCache,
  excludeDateKey: string = getDateKey()
): number {
  const completedPastEntries = Object.entries(cache.days)
    .filter(([dateKey]) => dateKey < excludeDateKey)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7);

  if (completedPastEntries.length === 0) return 0;
  const total = completedPastEntries.reduce(
    (sum, [, sample]) => sum + (sample.steps || 0),
    0
  );
  return Math.round(total / completedPastEntries.length);
}

export function computeDynamicMultiplier(
  rollingAvgSteps: number,
  baselineMultiplier: number,
  previousMultiplier?: number
): number {
  if (rollingAvgSteps <= 0) {
    return baselineMultiplier;
  }

  let targetMultiplier: number;
  if (rollingAvgSteps < 5000) {
    targetMultiplier = 1.2;
  } else if (rollingAvgSteps < 7500) {
    targetMultiplier = 1.375;
  } else if (rollingAvgSteps < 10000) {
    targetMultiplier = 1.55;
  } else if (rollingAvgSteps < 13000) {
    targetMultiplier = 1.725;
  } else {
    targetMultiplier = 1.9;
  }

  const anchor = previousMultiplier ?? baselineMultiplier;
  const rawDelta = targetMultiplier - anchor;
  const clampedDelta = Math.max(-0.15, Math.min(0.15, rawDelta));
  const smoothed = anchor + clampedDelta;

  return Math.round(Math.max(1.2, Math.min(1.9, smoothed)) * 1000) / 1000;
}

function estimateBmr(profile: Profile | null | undefined): number {
  const weightKg = Number(profile?.weight) || 75;
  const heightCm = Number(profile?.height) || 175;
  const age = Number(profile?.age) || 30;
  const sex = (profile?.sex || "").toLowerCase();

  if (sex === "male") {
    return 10 * weightKg + 6.25 * heightCm - 5 * age + 5;
  }
  if (sex === "female") {
    return 10 * weightKg + 6.25 * heightCm - 5 * age - 161;
  }
  return 10 * weightKg + 6.25 * heightCm - 5 * age - 78;
}

export interface DynamicTargetsResult {
  effectiveTargets: DailyTargets;
  dynamicKcalDelta: number;
  effectiveMultiplier: number;
  rollingAvgSteps: number;
}

export function computeDynamicTargets(
  profile: Profile | null | undefined,
  baselineTargets: DailyTargets,
  cache: RollingActivityCache
): DynamicTargetsResult {
  const baselineMultiplier = getBaselineMultiplier(profile?.activity_level);
  const rollingAvgSteps = getRollingAverageSteps(cache);

  if (rollingAvgSteps <= 0) {
    return {
      effectiveTargets: baselineTargets,
      dynamicKcalDelta: 0,
      effectiveMultiplier: baselineMultiplier,
      rollingAvgSteps: 0,
    };
  }

  const effectiveMultiplier = computeDynamicMultiplier(
    rollingAvgSteps,
    baselineMultiplier,
    cache.lastMultiplier
  );

  const bmr = estimateBmr(profile);
  const rawDelta = Math.round(bmr * (effectiveMultiplier - baselineMultiplier));
  const dynamicKcalDelta = Math.max(-300, Math.min(300, rawDelta));

  if (Math.abs(dynamicKcalDelta) < 15) {
    return {
      effectiveTargets: baselineTargets,
      dynamicKcalDelta: 0,
      effectiveMultiplier,
      rollingAvgSteps,
    };
  }

  const adjustedCalories = Math.max(
    1200,
    baselineTargets.calories + dynamicKcalDelta
  );
  const adjustedCarbs = Math.max(
    40,
    baselineTargets.carbs + Math.round(dynamicKcalDelta / 4)
  );

  return {
    effectiveTargets: {
      ...baselineTargets,
      calories: adjustedCalories,
      carbs: adjustedCarbs,
      target_calories: adjustedCalories,
      target_carbs: adjustedCarbs,
    },
    dynamicKcalDelta,
    effectiveMultiplier,
    rollingAvgSteps,
  };
}
