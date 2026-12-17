export function formatTransientEnhancedContext(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "";
  const ctx = raw as Record<string, unknown>;

  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : null;

  const lines: string[] = [];
  const todaySteps = num(ctx.today_steps);
  const avgSteps = num(ctx.avg_daily_steps);
  const stepGoal = num(ctx.step_goal);
  const avgActive = num(ctx.avg_active_kcal);
  const rhrLatest = num(ctx.resting_hr_latest_bpm);
  const rhrAvg = num(ctx.resting_hr_7d_avg_bpm);
  const sleepLast = num(ctx.sleep_last_night_hours);
  const sleepAvg = num(ctx.sleep_7d_avg_hours);

  if (todaySteps !== null || avgSteps !== null) {
    lines.push(
      `Steps (${typeof ctx.local_date === "string" ? ctx.local_date : "today"}): ${todaySteps ?? 0} / goal ${stepGoal ?? 10000} (7d avg ${avgSteps ?? 0}/day)`
    );
  }
  if (avgActive !== null) {
    lines.push(`Active expenditure: 7d avg ${avgActive} kcal/day`);
  }
  if (rhrLatest !== null || rhrAvg !== null) {
    lines.push(`Resting HR trend: latest ${rhrLatest ?? "n/a"} bpm, 7d avg ${rhrAvg ?? "n/a"} bpm`);
  }
  if (sleepLast !== null || sleepAvg !== null) {
    lines.push(`Sleep duration: last night ${sleepLast ?? "n/a"} hrs, 7d avg ${sleepAvg ?? "n/a"} hrs`);
  }

  if (Array.isArray(ctx.today_workouts) && ctx.today_workouts.length > 0) {
    const todayLines = ctx.today_workouts.slice(0, 4).map((w: any) => {
      const type = typeof w?.type === "string" ? w.type.slice(0, 32) : "Workout";
      const dur = num(w?.duration_min) ?? 0;
      const kcal = num(w?.active_kcal);
      return `${type} (${dur} min${kcal ? `, ${kcal} kcal` : ""})`;
    });
    lines.push(`Today's workouts: ${todayLines.join("; ")}`);
  }

  if (Array.isArray(ctx.workouts_7d) && ctx.workouts_7d.length > 0) {
    const workoutLines = ctx.workouts_7d.slice(0, 8).map((w: any) => {
      const date = typeof w?.date === "string" ? w.date.slice(0, 10) : "";
      const type = typeof w?.type === "string" ? w.type.slice(0, 32) : "Workout";
      const dur = num(w?.duration_min) ?? 0;
      const kcal = num(w?.active_kcal);
      const avgHr = num(w?.avg_hr);
      const maxHr = num(w?.max_hr);
      return `- ${date} ${type}: ${dur} min${kcal ? `, ${kcal} kcal` : ""}${
        avgHr ? `, avg HR ${avgHr}` : ""
      }${maxHr ? `, max HR ${maxHr}` : ""}`;
    });
    lines.push(`Recent 7-day workouts:\n${workoutLines.join("\n")}`);
  }

  if (lines.length === 0) return "";
  const body = lines.join("\n").slice(0, 1200);
  return `\n=== OPTIONAL ACTIVITY & RECOVERY CONTEXT (TRANSIENT — DO NOT STORE) ===\n${body}\nSTRICT NON-MEDICAL GUARDRAIL: Use this activity and recovery summary strictly for general fitness pacing, hydration, and nutrition timing. NEVER provide medical diagnosis, clinical interpretation of heart-rate or sleep metrics, or medical advice; direct any health concerns to a GP or qualified clinician.\n`;
}
