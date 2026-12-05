import { useEffect, useMemo, useState } from "react";
import { DailyTargets, getDailyTargets, useAuth } from "../ctx/AuthContext";
import { useEntitlements } from "./useEntitlements";
import { useAppStore } from "../store/useAppStore";
import {
  getLocalDateString,
  parseLocalDateString,
} from "../services/dailyLogsService";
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
  baselineTargets: DailyTargets;
  effectiveTargets: DailyTargets;
  dynamicKcalDelta: number;
  isDynamicActivityActive: boolean;
  rollingAvgSteps: number;
}

export function useDailyBlueprint(targetDateStr?: string): DailyBlueprintState {
  const { profile } = useAuth();
  const { hasFeature } = useEntitlements();
  const localSteps = useAppStore((s) => s.localSteps);
  const healthSyncStatus = useAppStore((s) => s.healthSyncStatus);
  const storeSelectedDate = useAppStore((s) => s.selectedDate);

  const todayStr = getLocalDateString();
  const effectiveDateStr = targetDateStr || storeSelectedDate || todayStr;
  const isToday = effectiveDateStr === todayStr;

  const [activityCache, setActivityCache] = useState<RollingActivityCache>({
    days: {},
  });

  const canUseAdaptive = hasFeature("adaptive_training_blueprint");
  const canUseDynamicActivity = hasFeature("dynamic_activity_level");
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
        now: parseLocalDateString(effectiveDateStr),
      }),
    [
      profile?.training_days,
      profile?.training_day_mode,
      canUseAdaptive,
      stepsForDate,
      activeCaloriesForDate,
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

  return {
    targetDate: effectiveDateStr,
    isToday,
    trainingStatus,
    isTrainingDay,
    baselineTargets,
    effectiveTargets: dynamicResult.effectiveTargets,
    dynamicKcalDelta: dynamicResult.dynamicKcalDelta,
    isDynamicActivityActive: isDynamicEnabled,
    rollingAvgSteps: dynamicResult.rollingAvgSteps,
  };
}
