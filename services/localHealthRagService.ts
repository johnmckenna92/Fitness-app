import { getDailyMetricsRange, getWorkoutsRange, toLocalHealthDateKey } from "./localHealthStore";
import { getLocalDateString } from "./dailyLogsService";

export interface EnhancedActivitySnapshot {
  window_days: number;
  local_date?: string;
  today_steps: number;
  avg_daily_steps: number;
  step_goal: number;
  avg_active_kcal: number;
  resting_hr_latest_bpm: number | null;
  resting_hr_7d_avg_bpm: number | null;
  sleep_last_night_hours: number | null;
  sleep_7d_avg_hours: number | null;
  today_workouts?: {
    type: string;
    duration_min: number;
    active_kcal: number | null;
    avg_hr: number | null;
    max_hr: number | null;
  }[];
  workouts_7d: {
    date: string;
    type: string;
    duration_min: number;
    active_kcal: number | null;
    avg_hr: number | null;
    max_hr: number | null;
  }[];
}

export async function buildLocalHealthRagSnapshot(
  userId: string,
  stepGoal: number = 10000,
  liveOverrides?: {
    todaySteps?: number;
    dailyStepsByDate?: Record<string, number>;
  }
): Promise<EnhancedActivitySnapshot | null> {
  if (!userId) return null;
  const [dailyRows, workouts] = await Promise.all([
    getDailyMetricsRange(userId, 7),
    getWorkoutsRange(userId, 7),
  ]);

  const todayStr = getLocalDateString();
  const liveTodaySteps = Math.max(0, Math.round(liveOverrides?.todaySteps ?? 0));
  const dailyMap = liveOverrides?.dailyStepsByDate ?? {};
  const hasLiveHistory = Object.values(dailyMap).some((v) => v > 0);

  if (dailyRows.length === 0 && workouts.length === 0 && liveTodaySteps === 0 && !hasLiveHistory) {
    return null;
  }

  const todayRow = dailyRows.find((r) => r.date === todayStr);
  const resolvedTodaySteps = Math.max(todayRow?.steps ?? 0, liveTodaySteps, dailyMap[todayStr] ?? 0);

  const stepsByDayMap = new Map<string, number>();
  for (const r of dailyRows) {
    if (r.steps > 0) stepsByDayMap.set(r.date, r.steps);
  }
  for (const [d, s] of Object.entries(dailyMap)) {
    if (s > 0) stepsByDayMap.set(d, Math.max(stepsByDayMap.get(d) ?? 0, s));
  }
  if (resolvedTodaySteps > 0) {
    stepsByDayMap.set(todayStr, resolvedTodaySteps);
  }
  const stepValues = Array.from(stepsByDayMap.values());
  const avgDailySteps =
    stepValues.length > 0
      ? Math.round(stepValues.reduce((s, v) => s + v, 0) / stepValues.length)
      : 0;

  const activeKcalDays = dailyRows.filter((r) => r.active_kcal > 0);
  const avgActiveKcal =
    activeKcalDays.length > 0
      ? Math.round(activeKcalDays.reduce((s, r) => s + r.active_kcal, 0) / activeKcalDays.length)
      : 0;

  const rhrRows = dailyRows.filter((r) => typeof r.resting_hr_bpm === "number" && r.resting_hr_bpm > 0);
  const restingHrLatest = rhrRows.length > 0 ? rhrRows[0].resting_hr_bpm : null;
  const restingHrAvg =
    rhrRows.length > 0
      ? Math.round(rhrRows.reduce((s, r) => s + (r.resting_hr_bpm || 0), 0) / rhrRows.length)
      : null;

  const sleepRows = dailyRows.filter((r) => typeof r.sleep_minutes === "number" && r.sleep_minutes > 0);
  const sleepLastNight =
    sleepRows.length > 0 && sleepRows[0].sleep_minutes
      ? Number((sleepRows[0].sleep_minutes / 60).toFixed(1))
      : null;
  const sleepAvg =
    sleepRows.length > 0
      ? Number(
          (
            sleepRows.reduce((s, r) => s + (r.sleep_minutes || 0), 0) /
            sleepRows.length /
            60
          ).toFixed(1)
        )
      : null;

  const mappedWorkouts = workouts.slice(0, 10).map((w) => ({
    date: toLocalHealthDateKey(w.start_time),
    type: w.exercise_type,
    duration_min: w.duration_minutes,
    active_kcal: w.active_kcal,
    avg_hr: w.avg_hr_bpm,
    max_hr: w.max_hr_bpm,
  }));

  const todayWorkouts = mappedWorkouts
    .filter((w) => w.date === todayStr)
    .map(({ date: _d, ...rest }) => rest);

  return {
    window_days: 7,
    local_date: todayStr,
    today_steps: resolvedTodaySteps,
    avg_daily_steps: avgDailySteps,
    step_goal: stepGoal,
    avg_active_kcal: avgActiveKcal,
    resting_hr_latest_bpm: restingHrLatest,
    resting_hr_7d_avg_bpm: restingHrAvg,
    sleep_last_night_hours: sleepLastNight,
    sleep_7d_avg_hours: sleepAvg,
    today_workouts: todayWorkouts,
    workouts_7d: mappedWorkouts,
  };
}
