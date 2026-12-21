import { SupabaseClient } from "jsr:@supabase/supabase-js@^2";

export async function buildUserDossier(
  supabase: SupabaseClient,
  userId: string,
  options?: {
    localDate?: string;
    timezoneOffsetMinutes?: number;
  }
): Promise<{
  dossierText: string;
  profile: Record<string, any> | null;
}> {
  const offsetMin =
    typeof options?.timezoneOffsetMinutes === "number" && Number.isFinite(options.timezoneOffsetMinutes)
      ? options.timezoneOffsetMinutes
      : 0;
  const now = new Date();
  let startOfToday: Date;
  if (options?.localDate && /^\d{4}-\d{2}-\d{2}$/.test(options.localDate)) {
    const [y, m, d] = options.localDate.split("-").map(Number);
    startOfToday = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) + offsetMin * 60_000);
  } else {
    startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
  }

  const sevenDaysAgo = new Date(startOfToday);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  const sevenDaysAgoDate = sevenDaysAgo.toISOString().slice(0, 10);

  const [profileRes, prefsRes, logsRes, weightsRes, workoutsRes] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "full_name, age, sex, height, weight, activity_level, goals, hard_exclusions, target_calories, target_protein, target_carbs, target_fats, macro_variance, pt_notes, protocol_notes, coach_memory_summary"
      )
      .eq("id", userId)
      .maybeSingle(),
    supabase
      .from("user_preferences")
      .select("liked_tags, disliked_tags, liked_ingredients, disliked_ingredients")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("daily_logs")
      .select("calories, protein, carbs, fats, logged_at")
      .eq("user_id", userId)
      .gte("logged_at", sevenDaysAgo.toISOString()),
    supabase
      .from("weight_logs")
      .select("weight_kg, logged_at")
      .eq("user_id", userId)
      .order("logged_at", { ascending: false })
      .limit(7)
      .then((r) => r, () => ({ data: null })),
    supabase
      .from("workout_sessions")
      .select("title, session_type, duration_seconds, session_date, rpe")
      .eq("user_id", userId)
      .eq("status", "completed")
      .gte("session_date", sevenDaysAgoDate)
      .order("session_date", { ascending: false })
      .limit(10)
      .then((r) => r, () => ({ data: null })),
  ]);

  const profile = (profileRes.data as Record<string, any> | null) ?? null;
  const prefs = (prefsRes.data as Record<string, any> | null) ?? null;
  const weekLogs = Array.isArray(logsRes.data) ? logsRes.data : [];
  const weightLogs = Array.isArray(weightsRes?.data) ? weightsRes.data : [];
  const weekWorkouts = Array.isArray(workoutsRes?.data) ? workoutsRes.data : [];

  const targetCal = Number(profile?.target_calories) || 2200;
  const targetPro = Number(profile?.target_protein) || 140;
  const targetCarb = Number(profile?.target_carbs) || 200;
  const targetFat = Number(profile?.target_fats) || 65;

  const todayMs = startOfToday.getTime();
  const todayConsumed = { calories: 0, protein: 0, carbs: 0, fats: 0 };
  const byDay = new Map<string, { calories: number; protein: number }>();

  for (const log of weekLogs) {
    const loggedMs = new Date(log.logged_at).getTime();
    const cal = Number(log.calories) || 0;
    const pro = Number(log.protein) || 0;
    const carb = Number(log.carbs) || 0;
    const fat = Number(log.fats) || 0;

    if (loggedMs >= todayMs) {
      todayConsumed.calories += cal;
      todayConsumed.protein += pro;
      todayConsumed.carbs += carb;
      todayConsumed.fats += fat;
    }

    const localLoggedMs = loggedMs - offsetMin * 60_000;
    const dayKey = new Date(localLoggedMs).toISOString().slice(0, 10);
    const cur = byDay.get(dayKey) || { calories: 0, protein: 0 };
    cur.calories += cal;
    cur.protein += pro;
    byDay.set(dayKey, cur);
  }
  const loggedDays = Array.from(byDay.values()).filter((d) => d.calories > 0);
  const avgCal = loggedDays.length
    ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / loggedDays.length)
    : 0;
  const avgPro = loggedDays.length
    ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / loggedDays.length)
    : 0;
  const proteinDipThreshold = Math.round(targetPro * 0.8);
  const proteinDipDays = loggedDays.filter((d) => d.protein < proteinDipThreshold).length;

  let weightTrendStr = "No recent trend";
  if (weightLogs.length >= 2) {
    const newest = Number(weightLogs[0].weight_kg);
    const oldest = Number(weightLogs[weightLogs.length - 1].weight_kg);
    const delta = Math.round((newest - oldest) * 10) / 10;
    weightTrendStr = `${delta > 0 ? "+" : ""}${delta} kg over last ${weightLogs.length} entries`;
  }

  const goalsStr = Array.isArray(profile?.goals) && profile.goals.length > 0
    ? profile.goals.join(", ")
    : "General Fitness & Body Recomposition";

  const exclusions = Array.isArray(profile?.hard_exclusions) && profile.hard_exclusions.length > 0
    ? profile.hard_exclusions.join(", ")
    : "None";

  const likedTags = Array.isArray(prefs?.liked_tags) ? prefs.liked_tags.slice(0, 5).join(", ") : "";
  const dislikedTags = Array.isArray(prefs?.disliked_tags) ? prefs.disliked_tags.slice(0, 5).join(", ") : "";
  const likedIng = Array.isArray(prefs?.liked_ingredients) ? prefs.liked_ingredients.slice(0, 6).join(", ") : "";
  const dislikedIng = Array.isArray(prefs?.disliked_ingredients) ? prefs.disliked_ingredients.slice(0, 6).join(", ") : "";

  const rawNotes = String(profile?.protocol_notes || profile?.pt_notes || "").trim();
  const condensedNotes = rawNotes.length > 360 ? `${rawNotes.slice(0, 357)}...` : rawNotes;
  const memorySummary = String(profile?.coach_memory_summary || "").trim();
  const condensedMemory = memorySummary.length > 400 ? `${memorySummary.slice(0, 397)}...` : memorySummary;

  const remCal = targetCal - Math.round(todayConsumed.calories);
  const remPro = targetPro - Math.round(todayConsumed.protein);
  const remCarb = targetCarb - Math.round(todayConsumed.carbs);
  const remFat = targetFat - Math.round(todayConsumed.fats);

  let trainingLine = "7-Day Training: None logged";
  if (weekWorkouts.length > 0) {
    const resCount = weekWorkouts.filter((w) => (w.session_type || "resistance") === "resistance").length;
    const classCount = weekWorkouts.filter((w) => w.session_type === "class_conditioning" || w.session_type === "cardio").length;
    const totalMins = Math.round(
      weekWorkouts.reduce((s, w) => s + (Number(w.duration_seconds) || 0), 0) / 60
    );
    const latest = weekWorkouts[0];
    trainingLine = `7-Day Training: ${weekWorkouts.length} sessions (${resCount} resistance, ${classCount} class/cardio, ${totalMins} min total; latest: ${String(latest.title || "Workout").slice(0, 40)} on ${latest.session_date})`;
  }

  const lines = [
    "=== CLIENT DOSSIER ===",
    `Identity: ${profile?.age || "N/A"}y ${profile?.sex || "client"}, ${profile?.height ? `${profile.height} cm` : "N/A"}, ${profile?.weight ? `${profile.weight} kg` : "N/A"} (${weightTrendStr}), Activity: ${profile?.activity_level || "active"}`,
    `Goals: ${goalsStr}`,
    `Hard Exclusions / Allergies: ${exclusions}`,
    `Daily Targets: ${targetCal} kcal | ${targetPro}g Protein | ${targetCarb}g Carbs | ${targetFat}g Fat`,
    `Today Consumed: ${Math.round(todayConsumed.calories)} kcal | ${Math.round(todayConsumed.protein)}g Pro | ${Math.round(todayConsumed.carbs)}g Carb | ${Math.round(todayConsumed.fats)}g Fat`,
    `Today Remaining: ${remCal} kcal | ${remPro}g Pro | ${remCarb}g Carb | ${remFat}g Fat`,
    `7-Day Rolling Consistency (${loggedDays.length}/7 days logged): Avg ${avgCal} kcal/day, Avg ${avgPro}g protein/day${loggedDays.length > 0 ? `, Protein dips (<80% target): ${proteinDipDays} of ${loggedDays.length} days` : ""}`,
    trainingLine,
    `Taste Profile: Likes [${likedTags || likedIng || "balanced"}] | Dislikes [${dislikedTags || dislikedIng || "none"}]`,
  ];

  if (condensedNotes) lines.push(`Coach Protocol Notes: ${condensedNotes}`);
  if (condensedMemory) lines.push(`Coach Memory Summary: ${condensedMemory}`);

  return {
    dossierText: lines.join("\n"),
    profile,
  };
}