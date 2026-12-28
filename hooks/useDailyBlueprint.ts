import { useEffect, useMemo, useState } from "react";
import { DailyTargets, getDailyTargets, useAuth } from "../ctx/AuthContext";
import { useEntitlements } from "./useEntitlements";
import { useAppStore } from "../store/useAppStore";
import {
  getLocalDateString,
  parseLocalDateString,
} from "../services/dailyLogsService";
import { hasCompletedWorkoutOnDate } from "../services/localWorkoutStore";
import { getWorkoutsForDate } from "../services/localHealthStore";
import { subscribeOfflineQueueChanges } from "../services/offlineSyncEngine";
import {
  RollingActivityCache,
  TrainingDayStatus,
  computeDynamicTargets,
  deriveTrainingDayStatus,
  getRollingActivityCache,
  recordTodayActivitySample,
} from "../utils/dynamicActivity";

export interface DailyBlueprintState {
  targetDate: string;
  isToday: boolean;
  trainingStatus: TrainingDayStatus;
  isTrainingDay: boolean;
  hasCompletedWorkoutOnDate: boolean;
  baselineTargets: DailyTargets;
  effectiveTargets: DailyTargets;
  dynamicKcalDelta: number;
  isDynamicActivityActive: boolean;
  rollingAvgSteps: number;
  isFlexReserveActive: boolean;
  flexReserveDeltaKcal: number;
  weekendFlexBudgetKcal: number;
}

function applyFlexReserveToTargets(
  targets: DailyTargets,
  kcalDelta: number
): DailyTargets {
  if (kcalDelta === 0) return targets;

  // Protein floor is strictly protected. Adjust 60% from carbs (4 kcal/g) and 40% from fats (9 kcal/g),
  // spilling any remainder onto the other non-protein macro so neither ever goes negative.
  if (kcalDelta < 0) {
    const deductTotal = Math.abs(kcalDelta);
    const maxCarbKcal = Math.max(0, targets.carbs * 4);
    const maxFatKcal = Math.max(0, targets.fats * 9);
    const safeDeduct = Math.min(deductTotal, maxCarbKcal + maxFatKcal);

    let carbDeductKcal = Math.min(maxCarbKcal, Math.round(safeDeduct * 0.6));
    let fatDeductKcal = Math.min(maxFatKcal, safeDeduct - carbDeductKcal);
    const remaining = safeDeduct - (carbDeductKcal + fatDeductKcal);
    if (remaining > 0) {
      if (maxCarbKcal - carbDeductKcal >= remaining) {
        carbDeductKcal += remaining;
      } else {
        fatDeductKcal = Math.min(maxFatKcal, fatDeductKcal + remaining);
      }
    }

    const nextCarbs = Math.max(0, targets.carbs - Math.round(carbDeductKcal / 4));
    const nextFats = Math.max(0, targets.fats - Math.round(fatDeductKcal / 9));
    const nextCalories = Math.max(0, targets.calories - safeDeduct);

    return {
      ...targets,
      calories: nextCalories,
      carbs: nextCarbs,
      fats: nextFats,
      target_calories: nextCalories,
      target_carbs: nextCarbs,
      target_fats: nextFats,
    };
  }

  const addCarbsG = Math.round((kcalDelta * 0.6) / 4);
  const addFatsG = Math.round((kcalDelta * 0.4) / 9);
  const nextCalories = targets.calories + kcalDelta;
  const nextCarbs = targets.carbs + addCarbsG;
  const nextFats = targets.fats + addFatsG;

  return {
    ...targets,
    calories: nextCalories,
    carbs: nextCarbs,
    fats: nextFats,
    target_calories: nextCalories,
    target_carbs: nextCarbs,
    target_fats: nextFats,
  };
}

export function useDailyBlueprint(targetDateStr?: string): DailyBlueprintState {
  const { profile } = useAuth();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();
  const localSteps = useAppStore((s) => s.localSteps);
  const healthSyncStatus = useAppStore((s) => s.healthSyncStatus);
  const storeSelectedDate = useAppStore((s) => s.selectedDate);

  const todayStr = getLocalDateString();
  const effectiveDateStr = targetDateStr || storeSelectedDate || todayStr;
  const isToday = effectiveDateStr === todayStr;

  const [activityCache, setActivityCache] = useState<RollingActivityCache>({
    days: {},
  });
  const [workoutLoggedOnDate, setWorkoutLoggedOnDate] = useState(false);

  useEffect(() => {
    let mounted = true;
    const uid = profile?.id;
    if (!uid) {
      return;
    }
    const refresh = () => {
      void Promise.all([
        hasCompletedWorkoutOnDate(uid, effectiveDateStr),
        getWorkoutsForDate(uid, effectiveDateStr).catch(() => []),
      ]).then(([hasLoggedWorkout, hcWorkouts]) => {
        if (mounted) {
          setWorkoutLoggedOnDate(hasLoggedWorkout || hcWorkouts.length > 0);
        }
      });
    };
    refresh();
    const unsub = subscribeOfflineQueueChanges(refresh);
    return () => {
      mounted = false;
      unsub();
    };
  }, [profile?.id, effectiveDateStr]);

  const canUseAdaptive = hasFeature("adaptive_training_blueprint");
  const canUseDynamicActivity = hasFeature("dynamic_activity_level");
  const hasFlexAccess = hasFeature("flex_stack_builder");
  const isCoachLocked = Boolean(isActiveTrainerLinked && !profile?.self_managed_macros);
  const isDynamicEnabled = Boolean(
    canUseDynamicActivity && profile?.dynamic_activity_enabled
  );

  useEffect(() => {
    let isMounted = true;
    async function syncCache() {
      if (!profile?.id) {
        if (isMounted) setActivityCache({ days: {} });
        return;
      }
      if (healthSyncStatus === "synced" && localSteps > 0) {
        const updated = await recordTodayActivitySample(localSteps, 0, new Date(), profile.id);
        if (isMounted) setActivityCache(updated);
      } else {
        const existing = await getRollingActivityCache(profile.id);
        if (isMounted) setActivityCache(existing);
      }
    }
    syncCache();
    return () => {
      isMounted = false;
    };
  }, [localSteps, healthSyncStatus, profile?.id]);

  const dateSample = activityCache.days[effectiveDateStr];
  const stepsForDate = isToday ? localSteps : (dateSample?.steps ?? 0);
  const activeCaloriesForDate = isToday ? 0 : (dateSample?.activeCalories ?? 0);

  const trainingStatus = useMemo(
    () =>
      deriveTrainingDayStatus({
        trainingDays: profile?.training_days,
        trainingDayMode: profile?.training_day_mode,
        canUseAdaptive,
        todaySteps: stepsForDate,
        todayActiveCalories: activeCaloriesForDate,
        hasCompletedWorkoutOnDate: workoutLoggedOnDate,
        now: parseLocalDateString(effectiveDateStr),
      }),
    [
      profile?.training_days,
      profile?.training_day_mode,
      canUseAdaptive,
      stepsForDate,
      activeCaloriesForDate,
      workoutLoggedOnDate,
      effectiveDateStr,
    ]
  );

  const isTrainingDay = trainingStatus !== "rest";

  const baselineTargets = useMemo(
    () => getDailyTargets(profile, isTrainingDay),
    [profile, isTrainingDay]
  );

  const dynamicResult = useMemo(() => {
    if (!isDynamicEnabled || (!isToday && !dateSample)) {
      return {
        effectiveTargets: baselineTargets,
        dynamicKcalDelta: 0,
        rollingAvgSteps: 0,
      };
    }
    return computeDynamicTargets(profile, baselineTargets, activityCache);
  }, [isDynamicEnabled, isToday, dateSample, profile, baselineTargets, activityCache]);

  const flexReserveResult = useMemo(() => {
    const dailyBankKcal = Number(profile?.flex_reserve_daily_kcal) || 0;
    const isAllowed =
      Boolean(profile?.flex_reserve_enabled) &&
      hasFlexAccess &&
      (!isCoachLocked || Boolean(profile?.allow_flex_reserve)) &&
      dailyBankKcal > 0;

    if (!isAllowed) {
      return {
        effectiveTargets: dynamicResult.effectiveTargets,
        isFlexReserveActive: false,
        flexReserveDeltaKcal: 0,
        weekendFlexBudgetKcal: 0,
      };
    }

    const dayOfWeek = parseLocalDateString(effectiveDateStr).getDay(); // 0=Sun, 1=Mon..5=Fri, 6=Sat
    const releaseDay = profile?.flex_reserve_day === "sun" ? 0 : 6;
    let deltaKcal = 0;
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      deltaKcal = -dailyBankKcal;
    } else if (dayOfWeek === releaseDay) {
      deltaKcal = dailyBankKcal * 5;
    }

    return {
      effectiveTargets: applyFlexReserveToTargets(dynamicResult.effectiveTargets, deltaKcal),
      isFlexReserveActive: true,
      flexReserveDeltaKcal: deltaKcal,
      weekendFlexBudgetKcal: dailyBankKcal * 5,
    };
  }, [
    profile?.flex_reserve_enabled,
    profile?.flex_reserve_daily_kcal,
    profile?.flex_reserve_day,
    profile?.allow_flex_reserve,
    hasFlexAccess,
    isCoachLocked,
    effectiveDateStr,
    dynamicResult.effectiveTargets,
  ]);

  return {
    targetDate: effectiveDateStr,
    isToday,
    trainingStatus,
    isTrainingDay,
    hasCompletedWorkoutOnDate: workoutLoggedOnDate,
    baselineTargets,
    effectiveTargets: flexReserveResult.effectiveTargets,
    dynamicKcalDelta: dynamicResult.dynamicKcalDelta,
    isDynamicActivityActive: isDynamicEnabled,
    rollingAvgSteps: dynamicResult.rollingAvgSteps,
    isFlexReserveActive: flexReserveResult.isFlexReserveActive,
    flexReserveDeltaKcal: flexReserveResult.flexReserveDeltaKcal,
    weekendFlexBudgetKcal: flexReserveResult.weekendFlexBudgetKcal,
  };
}
