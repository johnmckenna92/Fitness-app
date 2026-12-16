import { getDailyMetricsRange, getWorkoutsRange } from "./localHealthStore";
import { getLocalDateString } from "./dailyLogsService";

export interface EnhancedActivitySnapshot {
  window_days: number;
  today_steps: number;
  avg_daily_steps: number;
  step_goal: number;
  avg_active_kcal: number;
  resting_hr_latest_bpm: number | null;
  resting_hr_7d_avg_bpm: number | null;
  sleep_last_night_hours: number | null;
  sleep_7d_avg_hours: number | null;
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
  stepGoal: number = 10000
): Promise<EnhancedActivitySnapshot | null> {
  if (!userId) return null;
  const [dailyRows, workouts] = await Promise.all([
    getDailyMetricsRange(userId, 7),
    getWorkoutsRange(userId, 7),
  ]);

  if (dailyRows.length === 0 && workouts.length === 0) {
    return null;
  }

  const todayStr = getLocalDateString();
  const todayRow = dailyRows.find((r) => r.date === todayStr);
  const stepDays = dailyRows.filter((r) => r.steps > 0);
  const avgDailySteps =
    stepDays.length > 0
      ? Math.round(stepDays.reduce((s, r) => s + r.steps, 0) / stepDays.length)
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

  return {
    window_days: 7,
    today_steps: todayRow?.steps ?? 0,
    avg_daily_steps: avgDailySteps,
    step_goal: stepGoal,
    avg_active_kcal: avgActiveKcal,
    resting_hr_latest_bpm: restingHrLatest,
    resting_hr_7d_avg_bpm: restingHrAvg,
    sleep_last_night_hours: sleepLastNight,
    sleep_7d_avg_hours: sleepAvg,
    workouts_7d: workouts.slice(0, 10).map((w) => ({
      date: w.start_time.slice(0, 10),
      type: w.exercise_type,
      duration_min: w.duration_minutes,
      active_kcal: w.active_kcal,
      avg_hr: w.avg_hr_bpm,
      max_hr: w.max_hr_bpm,
    })),
  };
}
