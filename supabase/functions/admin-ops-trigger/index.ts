import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { passesServerDietaryFilter } from "../_shared/exclusions.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function normalizeDisplayTier(
  subscriptionTier: string | null | undefined,
  trialTier: string | null | undefined,
  trialEndsAt: string | null | undefined
): "free" | "pro" | "athlete" {
  const nowMs = Date.now();
  if (trialTier && trialEndsAt && new Date(trialEndsAt).getTime() > nowMs) {
    const t = String(trialTier).toLowerCase();
    if (t === "athlete") return "athlete";
    if (t === "pro") return "pro";
  }
  const raw = String(subscriptionTier || "free").toLowerCase();
  if (raw === "athlete") return "athlete";
  if (raw === "pro") return "pro";
  return "free";
}

function getMondayOfWeek(dateInput?: string): string {
  const base = dateInput ? new Date(`${dateInput}T00:00:00Z`) : new Date();
  const day = base.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  base.setUTCDate(base.getUTCDate() + diff);
  return base.toISOString().slice(0, 10);
}

function getCurrentUkMonthStart(): string {
  const ukDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return `${ukDate.slice(0, 7)}-01`;
}

function resolveMonthStartDate(
  raw: unknown
): { ok: true; monthStart: string } | { ok: false; error: string } {
  const currentUkMonth = getCurrentUkMonthStart();
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { ok: true, monthStart: currentUkMonth };
  }
  const s = String(raw).trim();
  if (!/^\d{4}-\d{2}-01$/.test(s)) {
    return { ok: false, error: "Invalid month_start_date. Expected YYYY-MM-01." };
  }
  const [y, m] = s.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    return { ok: false, error: "Invalid calendar month in month_start_date." };
  }
  if (s > currentUkMonth) {
    return { ok: false, error: "Future months cannot be processed." };
  }
  return { ok: true, monthStart: s };
}

function shiftCalendarMonth(monthStart: string, deltaMonths: number): string {
  const [y, m] = monthStart.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

function formatUkMonthLabel(monthStart: string): string {
  const dt = new Date(`${monthStart}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return monthStart;
  return dt.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

async function deriveDeterministicUuid(seed: string): Promise<string> {
  const encoded = new TextEncoder().encode(seed);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const QA_WEIGHT_SLOTS = ["m0_d01", "m0_d06", "m0_d12", "m2_d10"] as const;

async function deriveQaWeightIds(targetUserId: string, monthStart: string): Promise<string[]> {
  return Promise.all(
    QA_WEIGHT_SLOTS.map((slot) =>
      deriveDeterministicUuid(`macrostack-qa-weight:${targetUserId}:${monthStart}:${slot}`)
    )
  );
}

function addDaysUtc(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getUkTodayDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isAllowedTestEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const atIdx = normalized.indexOf("@");
  if (atIdx <= 0) return false;
  const local = normalized.slice(0, atIdx);
  const domain = normalized.slice(atIdx + 1);
  return (
    local.includes("+") ||
    domain === "macrostack.co.uk" ||
    domain === "example.com"
  );
}

function parseVectorLiteral(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number);
    return nums.length === 1536 && nums.every(Number.isFinite) ? nums : null;
  }
  if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 1536) {
        const nums = parsed.map(Number);
        return nums.every(Number.isFinite) ? nums : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function computeWeeklyReportForUser(
  admin: ReturnType<typeof createClient>,
  targetUserId: string,
  weekStart: string,
  sendPush: boolean
): Promise<{
  ok: true;
  report: Record<string, unknown>;
  pushResult: unknown;
} | { ok: false; error: string }> {
  const weekEnd = addDaysUtc(weekStart, 6);

  const [{ data: targetProfile }, { data: logs }, { data: weights }] = await Promise.all([
    admin.from("profiles").select("target_calories, macro_variance").eq("id", targetUserId).maybeSingle(),
    admin
      .from("daily_logs")
      .select("calories, protein, carbs, fats, logged_at")
      .eq("user_id", targetUserId)
      .gte("logged_at", `${weekStart}T00:00:00Z`)
      .lte("logged_at", `${weekEnd}T23:59:59Z`),
    admin
      .from("weight_logs")
      .select("weight_kg, logged_at")
      .eq("user_id", targetUserId)
      .gte("logged_at", `${weekStart}T00:00:00Z`)
      .lte("logged_at", `${weekEnd}T23:59:59Z`)
      .order("logged_at", { ascending: true }),
  ]);

  const dayBuckets = new Map<string, { calories: number; protein: number; carbs: number; fats: number; weight_kg: number | null }>();
  for (let i = 0; i < 7; i++) {
    dayBuckets.set(addDaysUtc(weekStart, i), { calories: 0, protein: 0, carbs: 0, fats: 0, weight_kg: null });
  }
  for (const l of logs || []) {
    const cur = dayBuckets.get(String(l.logged_at).slice(0, 10));
    if (cur) {
      cur.calories += Number(l.calories) || 0;
      cur.protein += Number(l.protein) || 0;
      cur.carbs += Number(l.carbs) || 0;
      cur.fats += Number(l.fats) || 0;
    }
  }
  for (const w of weights || []) {
    const cur = dayBuckets.get(String(w.logged_at).slice(0, 10));
    if (cur) cur.weight_kg = Number(w.weight_kg);
  }

  const dailySeries = Array.from(dayBuckets.entries()).map(([date, v]) => ({
    date,
    calories: Math.round(v.calories),
    protein: Math.round(v.protein),
    carbs: Math.round(v.carbs),
    fats: Math.round(v.fats),
    weight_kg: v.weight_kg,
  }));
  const loggedDays = dailySeries.filter((d) => d.calories > 0);
  const daysLogged = loggedDays.length;
  const avgCalories = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / daysLogged) : 0;
  const avgProtein = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / daysLogged) : 0;
  const targetCal = Number(targetProfile?.target_calories) || 2000;
  const variance = (Number(targetProfile?.macro_variance) || 20) / 100;
  const onTargetDays = loggedDays.filter((d) => Math.abs(d.calories - targetCal) / targetCal <= variance).length;
  const adherencePct = daysLogged > 0 ? Math.round((onTargetDays / daysLogged) * 100) : 0;

  const weightStartKg = weights && weights.length > 0 ? Number(weights[0].weight_kg) : null;
  const weightEndKg = weights && weights.length > 0 ? Number(weights[weights.length - 1].weight_kg) : null;
  const weightDeltaKg = weightStartKg !== null && weightEndKg !== null ? Math.round((weightEndKg - weightStartKg) * 100) / 100 : null;

  const { data: reportRow, error: upsertErr } = await admin
    .from("weekly_reports")
    .upsert({
      user_id: targetUserId,
      week_start_date: weekStart,
      avg_calories: avgCalories,
      avg_protein: avgProtein,
      avg_steps: 0,
      weight_start_kg: weightStartKg,
      weight_end_kg: weightEndKg,
      weight_delta_kg: weightDeltaKg,
      days_logged: daysLogged,
      adherence_pct: adherencePct,
      daily_series: dailySeries,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,week_start_date" })
    .select()
    .single();

  if (upsertErr || !reportRow) {
    return { ok: false, error: "Failed to save weekly report." };
  }

  const formatShortUk = (iso: string) => {
    const dt = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  };
  const weekRangeLabel = `${formatShortUk(weekStart)} to ${formatShortUk(weekEnd)}`;

  let pushResult: unknown = null;
  if (sendPush) {
    const { data: tokenRows } = await admin
      .from("push_tokens")
      .select("token")
      .eq("user_id", targetUserId)
      .eq("is_active", true);
    const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
    if (tokens.length > 0) {
      pushResult = await sendExpoPushMessages(
        tokens,
        "MacroStack",
        `Your weekly review for ${weekRangeLabel} is ready to view.`,
        {
          route: "/weekly-report",
          week_start_date: weekStart,
        }
      );
    }
    await admin.from("notifications").insert({
      user_id: targetUserId,
      type: "weekly_report",
      title: "Weekly review ready",
      message: `Your weekly review for ${weekRangeLabel} is ready to view.`,
      action_payload: { route: "/weekly-report", week_start_date: weekStart },
      is_read: false,
    });
  }

  return { ok: true, report: reportRow as Record<string, unknown>, pushResult };
}

async function sendExpoPushMessages(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>
) {
  const validTokens = tokens
    .map((t) => t.trim())
    .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["));
  if (validTokens.length === 0) return { ok: true, sent: 0, status: 200, tickets: [] };

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (expoAccessToken) headers["Authorization"] = `Bearer ${expoAccessToken}`;

  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers,
    body: JSON.stringify(validTokens.map((to) => ({ to, sound: "default", title, body, data }))),
  });
  const ticketJson = await res.json().catch(() => ({}));
  return { ok: res.ok, sent: res.ok ? validTokens.length : 0, status: res.status, tickets: ticketJson };
}

type GoalPreset = "fat_loss" | "recomposition" | "lean_gain";

interface SeedFoodTemplate {
  meal_type: "Breakfast" | "Lunch" | "Dinner" | "Snack";
  food_name: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  serving_size: number;
  serving_unit: "g" | "ml" | "serving";
  allergens: string[];
  ingredients: string[];
}

const UK_SEED_FOOD_POOL: SeedFoodTemplate[] = [
  { meal_type: "Breakfast", food_name: "Porridge Oats with Whey & Blueberries", calories: 440, protein: 34, carbs: 54, fats: 9, serving_size: 1, serving_unit: "serving", allergens: ["dairy", "gluten"], ingredients: ["rolled oats", "whey protein", "blueberries", "semi-skimmed milk"] },
  { meal_type: "Breakfast", food_name: "Poached Eggs on Wholemeal Sourdough", calories: 420, protein: 24, carbs: 38, fats: 18, serving_size: 1, serving_unit: "serving", allergens: ["eggs", "gluten"], ingredients: ["eggs", "wholemeal sourdough", "butter", "spinach"] },
  { meal_type: "Breakfast", food_name: "Greek Yoghurt Bowl with Granola & Raspberries", calories: 390, protein: 28, carbs: 42, fats: 11, serving_size: 1, serving_unit: "serving", allergens: ["dairy", "gluten", "nuts"], ingredients: ["greek yoghurt", "granola", "raspberries", "almonds"] },
  { meal_type: "Breakfast", food_name: "Tofu Scramble with Spinach & Mushrooms", calories: 380, protein: 26, carbs: 28, fats: 16, serving_size: 1, serving_unit: "serving", allergens: ["soy"], ingredients: ["firm tofu", "spinach", "chestnut mushrooms", "olive oil"] },
  { meal_type: "Breakfast", food_name: "Smoked Salmon & Scrambled Eggs on Rye", calories: 460, protein: 32, carbs: 30, fats: 22, serving_size: 1, serving_unit: "serving", allergens: ["fish", "eggs", "gluten"], ingredients: ["smoked salmon", "eggs", "rye bread", "chives"] },
  { meal_type: "Lunch", food_name: "Grilled Chicken Breast, Basmati Rice & Tenderstem Broccoli", calories: 580, protein: 52, carbs: 62, fats: 11, serving_size: 1, serving_unit: "serving", allergens: [], ingredients: ["chicken breast", "basmati rice", "tenderstem broccoli", "olive oil"] },
  { meal_type: "Lunch", food_name: "Tuna & Sweetcorn Jacket Potato", calories: 520, protein: 38, carbs: 68, fats: 9, serving_size: 1, serving_unit: "serving", allergens: ["fish"], ingredients: ["tuna", "sweetcorn", "baking potato", "light mayonnaise"] },
  { meal_type: "Lunch", food_name: "Turkey Mince & Sweet Potato Burrito Bowl", calories: 560, protein: 46, carbs: 58, fats: 14, serving_size: 1, serving_unit: "serving", allergens: [], ingredients: ["turkey mince", "sweet potato", "black beans", "peppers"] },
  { meal_type: "Lunch", food_name: "Roasted Chickpea, Quinoa & Courgette Salad", calories: 510, protein: 22, carbs: 64, fats: 17, serving_size: 1, serving_unit: "serving", allergens: [], ingredients: ["chickpeas", "quinoa", "courgette", "olive oil", "lemon"] },
  { meal_type: "Lunch", food_name: "Halloumi, Couscous & Chargrilled Aubergine Bowl", calories: 590, protein: 28, carbs: 56, fats: 26, serving_size: 1, serving_unit: "serving", allergens: ["dairy", "gluten"], ingredients: ["halloumi", "couscous", "aubergine", "olive oil"] },
  { meal_type: "Dinner", food_name: "Baked Salmon, New Potatoes & Roasted Courgette", calories: 640, protein: 44, carbs: 48, fats: 28, serving_size: 1, serving_unit: "serving", allergens: ["fish"], ingredients: ["salmon fillet", "new potatoes", "courgette", "olive oil"] },
  { meal_type: "Dinner", food_name: "5% Lean Beef Mince Chilli with Brown Rice", calories: 610, protein: 48, carbs: 62, fats: 16, serving_size: 1, serving_unit: "serving", allergens: [], ingredients: ["lean beef mince", "kidney beans", "brown rice", "chopped tomatoes"] },
  { meal_type: "Dinner", food_name: "Chicken Tikka Masala with Pilau Rice", calories: 630, protein: 46, carbs: 64, fats: 18, serving_size: 1, serving_unit: "serving", allergens: ["dairy"], ingredients: ["chicken breast", "pilau rice", "greek yoghurt", "tomatoes"] },
  { meal_type: "Dinner", food_name: "Red Lentil & Aubergine Dahl with Basmati Rice", calories: 560, protein: 24, carbs: 84, fats: 12, serving_size: 1, serving_unit: "serving", allergens: [], ingredients: ["red lentils", "aubergine", "basmati rice", "coconut milk"] },
  { meal_type: "Dinner", food_name: "Cod Fillet, Crushed Peas & Sweet Potato Wedges", calories: 530, protein: 42, carbs: 58, fats: 12, serving_size: 1, serving_unit: "serving", allergens: ["fish"], ingredients: ["cod fillet", "garden peas", "sweet potato", "rapeseed oil"] },
  { meal_type: "Snack", food_name: "0% Fat Skyr & Mixed Berries", calories: 160, protein: 22, carbs: 14, fats: 1, serving_size: 200, serving_unit: "g", allergens: ["dairy"], ingredients: ["skyr", "strawberries", "blackberries"] },
  { meal_type: "Snack", food_name: "Roasted Almonds & Pink Lady Apple", calories: 210, protein: 6, carbs: 20, fats: 12, serving_size: 1, serving_unit: "serving", allergens: ["nuts"], ingredients: ["almonds", "apple"] },
  { meal_type: "Snack", food_name: "Rice Cakes with Smooth Peanut Butter", calories: 220, protein: 8, carbs: 22, fats: 11, serving_size: 1, serving_unit: "serving", allergens: ["peanuts"], ingredients: ["rice cakes", "peanut butter"] },
  { meal_type: "Snack", food_name: "Semi-Skimmed Flat White", calories: 115, protein: 8, carbs: 10, fats: 4, serving_size: 250, serving_unit: "ml", allergens: ["dairy"], ingredients: ["espresso", "semi-skimmed milk"] },
  { meal_type: "Snack", food_name: "Oat Milk Flat White", calories: 125, protein: 3, carbs: 16, fats: 5, serving_size: 250, serving_unit: "ml", allergens: ["gluten"], ingredients: ["espresso", "oat drink"] },
  { meal_type: "Snack", food_name: "Berry Electrolyte Hydration Drink", calories: 25, protein: 0, carbs: 6, fats: 0, serving_size: 500, serving_unit: "ml", allergens: [], ingredients: ["water", "electrolytes", "natural berry flavouring"] },
  { meal_type: "Snack", food_name: "Clear Whey Isolate Drink", calories: 90, protein: 20, carbs: 1, fats: 0, serving_size: 400, serving_unit: "ml", allergens: ["dairy"], ingredients: ["whey protein isolate", "water"] },
];

async function verifyFullHistorySafety(
  admin: ReturnType<typeof createClient>,
  targetUserId: string,
  confirmEmailRaw: unknown
): Promise<
  | { ok: true; email: string; profile: Record<string, unknown> }
  | { ok: false; status: number; error: string }
> {
  const [{ data: profile, error: profErr }, { data: authData, error: authErr }] = await Promise.all([
    admin.from("profiles").select("*").eq("id", targetUserId).maybeSingle(),
    admin.auth.admin.getUserById(targetUserId),
  ]);

  if (profErr || !profile) {
    return { ok: false, status: 404, error: "Target user profile not found." };
  }
  if (profile.beta_tester !== true) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Full history seeding and resets are restricted to beta tester accounts.",
    };
  }

  const targetEmail = authData?.user?.email?.trim() ?? "";
  if (authErr || !targetEmail || !isAllowedTestEmail(targetEmail)) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Target account email must use a test alias (+) or @macrostack.co.uk / @example.com domain.",
    };
  }

  const confirmEmail = typeof confirmEmailRaw === "string" ? confirmEmailRaw.trim() : "";
  if (!confirmEmail || confirmEmail.toLowerCase() !== targetEmail.toLowerCase()) {
    return {
      ok: false,
      status: 400,
      error: "Confirmation email does not match the target account email address.",
    };
  }

  return { ok: true, email: targetEmail, profile: profile as Record<string, unknown> };
}

async function clearUserHistoryData(
  admin: ReturnType<typeof createClient>,
  targetUserId: string
): Promise<Record<string, number>> {
  const countDeleted = (res: { data: unknown[] | null }) =>
    Array.isArray(res.data) ? res.data.length : 0;

  const [
    dailyRes,
    weightRes,
    mealPlansRes,
    dailyInstancesRes,
    shoppingRes,
    shoppingHistRes,
    swipesRes,
    prefsRes,
    bookmarksRes,
    healthMetricsRes,
    activityRes,
    weeklyReportsRes,
    monthlyReviewsRes,
    bodyMeasurementsRes,
    measurementRequestsRes,
    workoutSetsRes,
    workoutSessionsRes,
    notifsRes,
  ] = await Promise.all([
    admin.from("daily_logs").delete().eq("user_id", targetUserId).select("id"),
    admin.from("weight_logs").delete().eq("user_id", targetUserId).select("id"),
    admin.from("meal_plans").delete().eq("user_id", targetUserId).select("id"),
    admin.from("client_daily_meal_instances").delete().eq("user_id", targetUserId).select("id"),
    admin.from("shopping_lists").delete().eq("user_id", targetUserId).select("user_id"),
    admin.from("shopping_list_history").delete().eq("user_id", targetUserId).select("id"),
    admin.from("swipes").delete().eq("user_id", targetUserId).select("id"),
    admin.from("user_preferences").delete().eq("user_id", targetUserId).select("user_id"),
    admin.from("recipe_bookmarks").delete().eq("user_id", targetUserId).select("recipe_id"),
    admin.from("client_health_metrics").delete().eq("user_id", targetUserId).select("id"),
    admin.from("daily_activity_summaries").delete().eq("user_id", targetUserId).select("id"),
    admin.from("weekly_reports").delete().eq("user_id", targetUserId).select("id"),
    admin.from("monthly_reviews").delete().eq("user_id", targetUserId).select("id"),
    admin.from("body_measurements").delete().eq("user_id", targetUserId).select("id"),
    admin.from("coach_measurement_requests").delete().eq("client_id", targetUserId).select("id"),
    admin.from("workout_session_sets").delete().eq("user_id", targetUserId).select("id"),
    admin.from("workout_sessions").delete().eq("user_id", targetUserId).select("id"),
    admin
      .from("notifications")
      .delete()
      .eq("user_id", targetUserId)
      .in("type", ["weekly_report", "monthly_review", "body_measurement_request"])
      .select("id"),
  ]);

  await admin
    .from("profiles")
    .update({
      taste_profile: null,
      swipes_today: 0,
      last_swipe_date: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", targetUserId);

  return {
    daily_logs: countDeleted(dailyRes),
    weight_logs: countDeleted(weightRes),
    meal_plans: countDeleted(mealPlansRes),
    client_daily_meal_instances: countDeleted(dailyInstancesRes),
    shopping_lists: countDeleted(shoppingRes),
    shopping_list_history: countDeleted(shoppingHistRes),
    swipes: countDeleted(swipesRes),
    user_preferences: countDeleted(prefsRes),
    recipe_bookmarks: countDeleted(bookmarksRes),
    client_health_metrics: countDeleted(healthMetricsRes),
    daily_activity_summaries: countDeleted(activityRes),
    weekly_reports: countDeleted(weeklyReportsRes),
    monthly_reviews: countDeleted(monthlyReviewsRes),
    body_measurements: countDeleted(bodyMeasurementsRes),
    coach_measurement_requests: countDeleted(measurementRequestsRes),
    workout_session_sets: countDeleted(workoutSetsRes),
    workout_sessions: countDeleted(workoutSessionsRes),
    notifications: countDeleted(notifsRes),
  };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: "Server configuration error." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return jsonResponse({ error: "Missing Authorization header." }, 401);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerData, error: callerErr } = await admin.auth.getUser(token);
    const callerId = callerData?.user?.id;
    if (callerErr || !callerId) return jsonResponse({ error: "Invalid or expired token." }, 401);

    if (Deno.env.get("REQUIRE_ADMIN_MFA") !== "false") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for operational triggers." },
          403
        );
      }
    } else {
      console.warn("[admin-ops-trigger] REQUIRE_ADMIN_MFA is explicitly set to 'false'; AAL2 enforcement disabled.");
    }

    const { data: callerProfile } = await admin
      .from("profiles")
      .select("is_super_admin, is_banned")
      .eq("id", callerId)
      .maybeSingle();

    if (callerProfile?.is_super_admin !== true || callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Forbidden: Super-admin access required." }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, any>;
    const action = String(body?.action || "");
    const payload: Record<string, any> =
      body?.payload && typeof body.payload === "object" ? body.payload : body;

    const writeAuditLog = async (auditAction: string, targetUserId: string | null, details: Record<string, unknown>) => {
      await admin.from("admin_audit_logs").insert({
        admin_id: callerId,
        action: auditAction,
        target_user_id: targetUserId,
        details,
      });
    };

    if (action === "lookup_users") {
      const query = String(payload.query ?? "").trim();
      const betaOnly = Boolean(payload.beta_only);
      const limit = betaOnly
        ? Math.min(15, Math.max(1, Number(payload.limit ?? 15)))
        : Math.min(20, Math.max(1, Number(payload.limit ?? 20)));

      if (!betaOnly && query.length < 2) {
        return jsonResponse({ users: [] });
      }

      const { data: rows, error: rpcErr } = await admin.rpc("admin_search_ops_targets", {
        p_query: query,
        p_beta_only: betaOnly,
        p_limit: limit,
      });
      if (rpcErr) {
        console.error("[admin-ops-trigger] admin_search_ops_targets error:", rpcErr.message);
        return jsonResponse({ error: "Failed to lookup users." }, 500);
      }

      const results = (Array.isArray(rows) ? rows : []).map((r: any) => ({
        id: r.id,
        email: r.email ?? null,
        full_name: r.full_name ?? null,
        role: r.role ?? "client",
        account_number: r.account_number ?? null,
        trainer_id: r.trainer_id ?? null,
        client_state: r.client_state ?? "active",
        trainer_name: r.trainer_name ?? null,
        trainer_account_number: r.trainer_account_number ?? null,
        is_super_admin: Boolean(r.is_super_admin),
        subscription_tier: r.subscription_tier === "standard" ? "free" : (r.subscription_tier ?? "free"),
        effective_tier: normalizeDisplayTier(r.subscription_tier, r.trial_tier, r.trial_ends_at),
        trial_tier: r.trial_tier ?? null,
        trial_ends_at: r.trial_ends_at ?? null,
        push_token_count: Number(r.active_push_token_count ?? 0),
        beta_tester: Boolean(r.beta_tester),
      }));

      return jsonResponse({ users: results });
    }

    const targetUserId = String(payload?.target_user_id ?? payload?.targetUserId ?? "").trim();
    if (!targetUserId) return jsonResponse({ error: "target_user_id is required." }, 400);

    if (action === "get_user_ops_info") {
      if (!UUID_REGEX.test(targetUserId)) {
        return jsonResponse({ error: "Invalid target_user_id." }, 400);
      }
      const [profileRes, authRes, tokensRes] = await Promise.all([
        admin
          .from("profiles")
          .select("id, full_name, role, account_number, trainer_id, client_state, is_super_admin, subscription_tier, trial_tier, trial_ends_at, beta_tester")
          .eq("id", targetUserId)
          .maybeSingle(),
        admin.auth.admin.getUserById(targetUserId),
        admin.from("push_tokens").select("token").eq("user_id", targetUserId).eq("is_active", true),
      ]);
      if (profileRes.error || !profileRes.data) return jsonResponse({ error: "Target user profile not found." }, 404);
      const p = profileRes.data;
      let trainerName: string | null = null;
      let trainerAccountNumber: string | null = null;
      if (p.trainer_id) {
        const { data: trainerProf } = await admin
          .from("profiles")
          .select("full_name, account_number")
          .eq("id", p.trainer_id)
          .maybeSingle();
        trainerName = trainerProf?.full_name ?? null;
        trainerAccountNumber = trainerProf?.account_number ?? null;
      }
      return jsonResponse({
        user: {
          id: p.id,
          email: authRes.data?.user?.email ?? null,
          full_name: p.full_name ?? null,
          role: p.role ?? "client",
          account_number: p.account_number ?? null,
          trainer_id: p.trainer_id ?? null,
          client_state: p.client_state ?? "active",
          trainer_name: trainerName,
          trainer_account_number: trainerAccountNumber,
          is_super_admin: Boolean(p.is_super_admin),
          subscription_tier: (() => {
            const t = String(p.subscription_tier || "free").toLowerCase();
            return t === "standard" ? "free" : t;
          })(),
          effective_tier: normalizeDisplayTier(p.subscription_tier, p.trial_tier, p.trial_ends_at),
          trial_tier: p.trial_tier ?? null,
          trial_ends_at: p.trial_ends_at ?? null,
          push_token_count: (tokensRes.data ?? []).length,
          beta_tester: Boolean(p.beta_tester),
        },
      });
    }
    if (action === "generate_weekly_report") {
      const weekStart = getMondayOfWeek(
        typeof payload?.week_start_date === "string" ? payload.week_start_date : undefined
      );
      const sendPush = Boolean(payload?.send_push ?? true);

      const res = await computeWeeklyReportForUser(admin, targetUserId, weekStart, sendPush);
      if (!res.ok) return jsonResponse({ error: res.error }, 400);

      await writeAuditLog("generate_weekly_report", targetUserId, { week_start_date: weekStart, send_push: sendPush });
      return jsonResponse({
        success: true,
        target_user_id: targetUserId,
        week_start_date: weekStart,
        send_push: sendPush,
        days_logged: Number((res.report as { days_logged?: unknown })?.days_logged ?? 0),
      });
    }
    if (action === "send_test_push") {
      if (!UUID_REGEX.test(targetUserId)) {
        return jsonResponse({ error: "Invalid target_user_id." }, 400);
      }

      const { data: rateAllowed, error: rateErr } = await admin.rpc("increment_rate_limit", {
        p_user_id: callerId,
        p_endpoint: "admin_test_push",
        p_limit: 20,
        p_window_seconds: 60,
      });
      if (rateErr) {
        console.error("[admin-ops-trigger] rate limit error:", rateErr.message);
        return jsonResponse({ error: "Service temporarily unavailable." }, 503);
      }
      if (rateAllowed === false) {
        return jsonResponse({ error: "Rate limit exceeded. Please wait before sending more test pushes." }, 429);
      }

      const ALLOWED_PUSH_ROUTES = new Set([
        "/weekly-report",
        "/monthly-review",
        "/daily-blueprint",
        "/subscription",
        "/(tabs)",
        "/(onboarding)/taste-profile?mode=weekly",
      ]);

      const preset = typeof payload?.preset === "string" ? payload.preset.trim() : "";
      let title = typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim().slice(0, 80) : "MacroStack";
      let message = typeof payload?.body === "string" && payload.body.trim() ? payload.body.trim().slice(0, 200) : "Test notification from MacroStack Ops";
      let route = typeof payload?.route === "string" && payload.route.trim() ? payload.route.trim() : "/weekly-report";

      if (preset === "taste_check_in" || preset === "swipe_reminder") {
        title = "Taste Check-In";
        message = "5 quick swipes to keep your recipe recommendations tuned to your tastes.";
        route = "/(onboarding)/taste-profile?mode=weekly";
      } else if (!ALLOWED_PUSH_ROUTES.has(route)) {
        return jsonResponse({ error: "Invalid notification route." }, 400);
      }

      const { data: tokenRows, error: tokErr } = await admin.from("push_tokens").select("token, platform").eq("user_id", targetUserId).eq("is_active", true);
      if (tokErr) return jsonResponse({ error: "Failed to fetch push tokens." }, 400);

      const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
      const expoResponse = await sendExpoPushMessages(tokens, title, message, { route });
      await writeAuditLog("send_test_push", targetUserId, { preset: preset || null, route, token_count: tokens.length, expo_status: expoResponse.status });
      return jsonResponse({ success: expoResponse.ok, token_count: tokens.length, tokenCount: tokens.length, expo_response: expoResponse.tickets, expoResponse });
    }

    if (action === "set_user_tier") {
      const requestedTier = String(payload?.tier || "").toLowerCase();
      if (!["free", "pro"].includes(requestedTier)) {
        return jsonResponse({ error: "tier must be one of: free, pro." }, 400);
      }
      const dbTier = requestedTier;
      const displayTier = dbTier;

      const { data: updated, error: tierErr } = await admin
        .from("profiles")
        .update({
          subscription_tier: dbTier,
          subscription_status: dbTier === "free" ? "inactive" : "active",
          is_pro: dbTier !== "free",
          trial_tier: null,
          trial_ends_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetUserId)
        .select("id, subscription_tier, subscription_status, is_pro")
        .single();

      if (tierErr) return jsonResponse({ error: "Failed to update user tier." }, 400);
      await writeAuditLog("set_user_tier", targetUserId, { requested_tier: requestedTier, subscription_tier: dbTier });
      return jsonResponse({ success: true, target_user_id: targetUserId, subscription_tier: dbTier, effective_tier: displayTier, profile: updated });
    }

    if (action === "trigger_monthly_review") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: rpcData, error: rpcErr } = await admin.rpc("compute_monthly_review_for_user", {
        p_user_id: targetUserId,
        p_month_start: monthStartDate,
      });

      if (rpcErr || !rpcData) {
        console.error("[admin-ops-trigger] compute_monthly_review_for_user failed:", rpcErr);
        return jsonResponse({ error: "Failed to compute monthly review." }, 500);
      }

      const unlocked = Boolean((rpcData as Record<string, unknown>).unlocked);
      const status = typeof (rpcData as Record<string, unknown>).status === "string"
        ? String((rpcData as Record<string, unknown>).status)
        : undefined;
      const releaseDate = typeof (rpcData as Record<string, unknown>).release_date === "string"
        ? String((rpcData as Record<string, unknown>).release_date)
        : undefined;
      const daysUntilRelease = typeof (rpcData as Record<string, unknown>).days_until_release === "number"
        ? Number((rpcData as Record<string, unknown>).days_until_release)
        : undefined;
      const daysLogged = Number((rpcData as Record<string, unknown>).days_logged ?? 0);
      const review = ((rpcData as Record<string, unknown>).review ?? null) as Record<string, unknown> | null;

      let notificationSent = false;
      if (unlocked && review) {
        const consistencyPct = Number(review.consistency_pct ?? 0);
        const onTrackDays = Number(review.on_track_days ?? 0);
        const monthLabel = formatUkMonthLabel(monthStartDate);
        const message = `Your ${monthLabel} review is ready: ${consistencyPct}% Consistency with ${onTrackDays} On-Track Days across ${daysLogged} logged days.`;

        const { error: notifErr } = await admin.from("notifications").insert({
          user_id: targetUserId,
          type: "monthly_review",
          title: "Monthly MacroStack review ready",
          message,
          deep_link: `/monthly-review?month=${monthStartDate}`,
          action_payload: { route: "/monthly-review", month: monthStartDate },
          is_read: false,
        });
        notificationSent = !notifErr;
      }

      await writeAuditLog("trigger_monthly_review", targetUserId, {
        month_start_date: monthStartDate,
        unlocked,
        status,
        days_logged: daysLogged,
        notification_sent: notificationSent,
      });

      return jsonResponse({
        unlocked,
        status,
        release_date: releaseDate,
        days_until_release: daysUntilRelease,
        days_logged: daysLogged,
        month_start_date: monthStartDate,
        review,
        notification_sent: notificationSent,
      });
    }

    if (action === "clear_monthly_review_qa") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: targetProfile, error: profErr } = await admin
        .from("profiles")
        .select("id, beta_tester")
        .eq("id", targetUserId)
        .maybeSingle();

      if (profErr || !targetProfile) {
        return jsonResponse({ error: "Target user profile not found." }, 404);
      }
      if (targetProfile.beta_tester !== true) {
        return jsonResponse(
          { error: "Forbidden: QA data cleanup is restricted to beta tester accounts." },
          403
        );
      }

      const { data: deletedDaily } = await admin
        .from("daily_logs")
        .delete()
        .eq("user_id", targetUserId)
        .like("food_name", "[QA]%")
        .select("id");

      const qaWeightIdSet = new Set<string>(await deriveQaWeightIds(targetUserId, monthStartDate));
      const { data: auditRows } = await admin
        .from("admin_audit_logs")
        .select("details")
        .eq("action", "seed_monthly_review_qa")
        .eq("target_user_id", targetUserId);

      for (const row of auditRows ?? []) {
        const ids = (row as { details?: { qa_weight_log_ids?: unknown } })?.details?.qa_weight_log_ids;
        if (Array.isArray(ids)) {
          for (const id of ids) {
            if (typeof id === "string" && id.trim()) qaWeightIdSet.add(id.trim());
          }
        }
      }

      const qaWeightIds = Array.from(qaWeightIdSet);
      let clearedWeightLogs = 0;
      if (qaWeightIds.length > 0) {
        const { data: deletedWeights } = await admin
          .from("weight_logs")
          .delete()
          .eq("user_id", targetUserId)
          .in("id", qaWeightIds)
          .select("id");
        clearedWeightLogs = deletedWeights?.length ?? 0;
      }

      const { data: deletedReviews } = await admin
        .from("monthly_reviews")
        .delete()
        .eq("user_id", targetUserId)
        .eq("month_start_date", monthStartDate)
        .select("id");

      const { data: deletedNotifs } = await admin
        .from("notifications")
        .delete()
        .eq("user_id", targetUserId)
        .eq("type", "monthly_review")
        .or(`deep_link.eq./monthly-review?month=${monthStartDate},action_payload->>qa_seed.eq.true`)
        .select("id");

      const clearedDailyLogs = deletedDaily?.length ?? 0;
      const clearedReviews = deletedReviews?.length ?? 0;
      const clearedNotifications = deletedNotifs?.length ?? 0;

      await writeAuditLog("clear_monthly_review_qa", targetUserId, {
        month_start_date: monthStartDate,
        cleared_daily_logs: clearedDailyLogs,
        cleared_weight_logs: clearedWeightLogs,
        cleared_reviews: clearedReviews,
        cleared_notifications: clearedNotifications,
      });

      return jsonResponse({
        cleared_daily_logs: clearedDailyLogs,
        cleared_weight_logs: clearedWeightLogs,
        cleared_reviews: clearedReviews,
        cleared_notifications: clearedNotifications,
        month_start_date: monthStartDate,
      });
    }

    if (action === "seed_monthly_review_qa") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: targetProfile, error: profErr } = await admin
        .from("profiles")
        .select("id, beta_tester, target_calories, target_protein, weight")
        .eq("id", targetUserId)
        .maybeSingle();

      if (profErr || !targetProfile) {
        return jsonResponse({ error: "Target user profile not found." }, 404);
      }
      if (targetProfile.beta_tester !== true) {
        return jsonResponse(
          { error: "Forbidden: Synthetic QA seeding is restricted to beta tester accounts." },
          403
        );
      }

      await admin.from("daily_logs").delete().eq("user_id", targetUserId).like("food_name", "[QA]%");
      await admin
        .from("notifications")
        .delete()
        .eq("user_id", targetUserId)
        .eq("type", "monthly_review")
        .eq("deep_link", `/monthly-review?month=${monthStartDate}`);

      const targetCal = Math.max(1200, Number(targetProfile.target_calories) || 2000);
      const targetProt = Math.max(60, Number(targetProfile.target_protein) || 150);
      const monthPrefix = monthStartDate.slice(0, 7);

      const qaDailyRows: Array<Record<string, unknown>> = [];
      for (let day = 1; day <= 12; day++) {
        const dayStr = `${monthPrefix}-${String(day).padStart(2, "0")}`;
        const isOnTrackDay = day <= 9;
        const scale = isOnTrackDay ? 1.0 : day === 10 ? 0.62 : 1.38;
        const dayCal = Math.round(targetCal * scale);
        const dayProt = Math.round(targetProt * (isOnTrackDay ? 1.02 : 0.72));
        const bCal = Math.round(dayCal * 0.28);
        const lCal = Math.round(dayCal * 0.36);
        const dCal = Math.max(100, dayCal - bCal - lCal);
        const bProt = Math.round(dayProt * 0.26);
        const lProt = Math.round(dayProt * 0.38);
        const dProt = Math.max(10, dayProt - bProt - lProt);

        qaDailyRows.push(
          {
            user_id: targetUserId,
            meal_type: "Breakfast",
            food_name: "[QA] Porridge with Whey & Berries",
            calories: bCal,
            protein: bProt,
            carbs: Math.round((bCal * 0.52) / 4),
            fats: Math.round((bCal * 0.22) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T08:30:00Z`,
          },
          {
            user_id: targetUserId,
            meal_type: "Lunch",
            food_name: "[QA] Chicken Breast, Rice & Greens",
            calories: lCal,
            protein: lProt,
            carbs: Math.round((lCal * 0.48) / 4),
            fats: Math.round((lCal * 0.2) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T13:00:00Z`,
          },
          {
            user_id: targetUserId,
            meal_type: "Dinner",
            food_name: "[QA] Salmon, New Potatoes & Courgette",
            calories: dCal,
            protein: dProt,
            carbs: Math.round((dCal * 0.4) / 4),
            fats: Math.round((dCal * 0.32) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T19:15:00Z`,
          }
        );

        if (day % 2 === 1) {
          qaDailyRows.push({
            user_id: targetUserId,
            meal_type: "Snack",
            food_name: "[QA] Greek Yoghurt & Almonds",
            calories: 180,
            protein: 18,
            carbs: 10,
            fats: 7,
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T16:00:00Z`,
          });
        }
      }
      const prevMonth1 = shiftCalendarMonth(monthStartDate, -1).slice(0, 7);
      const prevMonth2 = shiftCalendarMonth(monthStartDate, -2).slice(0, 7);
      qaDailyRows.push(
        {
          user_id: targetUserId,
          meal_type: "Lunch",
          food_name: "[QA] Prior Month Baseline Meal",
          calories: Math.round(targetCal * 0.35),
          protein: Math.round(targetProt * 0.35),
          carbs: 55,
          fats: 16,
          serving_size: 1,
          serving_unit: "serving",
          logged_at: `${prevMonth1}-10T12:30:00Z`,
        },
        {
          user_id: targetUserId,
          meal_type: "Lunch",
          food_name: "[QA] Starting Month Baseline Meal",
          calories: Math.round(targetCal * 0.35),
          protein: Math.round(targetProt * 0.35),
          carbs: 55,
          fats: 16,
          serving_size: 1,
          serving_unit: "serving",
          logged_at: `${prevMonth2}-10T12:30:00Z`,
        }
      );

      const { error: dlInsertErr } = await admin.from("daily_logs").insert(qaDailyRows);
      if (dlInsertErr) {
        console.error("[admin-ops-trigger] QA daily_logs insert failed:", dlInsertErr);
        return jsonResponse({ error: "Failed to seed QA daily logs." }, 500);
      }

      const qaWeightIds = await deriveQaWeightIds(targetUserId, monthStartDate);
      const baseWeight = Math.min(290, Math.max(35, Number(targetProfile.weight) || 80));
      const qaWeightRows = [
        { id: qaWeightIds[0], user_id: targetUserId, weight_kg: Number((baseWeight + 0.5).toFixed(2)), logged_at: `${monthPrefix}-01T08:00:00Z` },
        { id: qaWeightIds[1], user_id: targetUserId, weight_kg: Number((baseWeight + 0.2).toFixed(2)), logged_at: `${monthPrefix}-06T08:00:00Z` },
        { id: qaWeightIds[2], user_id: targetUserId, weight_kg: Number((baseWeight - 0.3).toFixed(2)), logged_at: `${monthPrefix}-12T08:00:00Z` },
        { id: qaWeightIds[3], user_id: targetUserId, weight_kg: Number((baseWeight + 1.4).toFixed(2)), logged_at: `${prevMonth2}-10T08:00:00Z` },
      ];

      const { error: wlUpsertErr } = await admin.from("weight_logs").upsert(qaWeightRows, { onConflict: "id" });
      if (wlUpsertErr) {
        console.error("[admin-ops-trigger] QA weight_logs upsert failed:", wlUpsertErr);
        return jsonResponse({ error: "Failed to seed QA weight logs." }, 500);
      }

      const { data: rpcData, error: rpcErr } = await admin.rpc("compute_monthly_review_for_user", {
        p_user_id: targetUserId,
        p_month_start: monthStartDate,
      });
      if (rpcErr || !rpcData) {
        console.error("[admin-ops-trigger] QA compute_monthly_review_for_user failed:", rpcErr);
        return jsonResponse({ error: "Failed to compute seeded monthly review." }, 500);
      }

      const unlocked = Boolean((rpcData as Record<string, unknown>).unlocked);
      const status = typeof (rpcData as Record<string, unknown>).status === "string"
        ? String((rpcData as Record<string, unknown>).status)
        : undefined;
      const releaseDate = typeof (rpcData as Record<string, unknown>).release_date === "string"
        ? String((rpcData as Record<string, unknown>).release_date)
        : undefined;
      const daysUntilRelease = typeof (rpcData as Record<string, unknown>).days_until_release === "number"
        ? Number((rpcData as Record<string, unknown>).days_until_release)
        : undefined;
      const daysLogged = Number((rpcData as Record<string, unknown>).days_logged ?? 0);
      const review = ((rpcData as Record<string, unknown>).review ?? null) as Record<string, unknown> | null;

      let notificationSent = false;
      if (unlocked && review) {
        const consistencyPct = Number(review.consistency_pct ?? 0);
        const onTrackDays = Number(review.on_track_days ?? 0);
        const monthLabel = formatUkMonthLabel(monthStartDate);
        const message = `Your ${monthLabel} review is ready: ${consistencyPct}% Consistency with ${onTrackDays} On-Track Days across ${daysLogged} logged days.`;

        const { error: notifErr } = await admin.from("notifications").insert({
          user_id: targetUserId,
          type: "monthly_review",
          title: "Monthly MacroStack review ready",
          message,
          deep_link: `/monthly-review?month=${monthStartDate}`,
          action_payload: { route: "/monthly-review", month: monthStartDate, qa_seed: true },
          is_read: false,
        });
        notificationSent = !notifErr;
      }

      await writeAuditLog("seed_monthly_review_qa", targetUserId, {
        month_start_date: monthStartDate,
        seeded_daily_logs: qaDailyRows.length,
        seeded_weight_logs: qaWeightRows.length,
        qa_weight_log_ids: qaWeightIds,
        unlocked,
        status,
        days_logged: daysLogged,
        notification_sent: notificationSent,
      });

      return jsonResponse({
        unlocked,
        status,
        release_date: releaseDate,
        days_until_release: daysUntilRelease,
        days_logged: daysLogged,
        month_start_date: monthStartDate,
        seeded_daily_logs: qaDailyRows.length,
        seeded_weight_logs: qaWeightRows.length,
        review,
        notification_sent: notificationSent,
      });
    }

    if (action === "clear_full_user_history") {
      const safety = await verifyFullHistorySafety(admin, targetUserId, payload?.confirm_email);
      if (!safety.ok) return jsonResponse({ error: safety.error }, safety.status);

      const cleared = await clearUserHistoryData(admin, targetUserId);
      await writeAuditLog("clear_full_user_history", targetUserId, {
        email: safety.email,
        cleared,
      });

      return jsonResponse({
        success: true,
        target_user_id: targetUserId,
        email: safety.email,
        cleared,
      });
    }

    if (action === "seed_full_user_history") {
      const safety = await verifyFullHistorySafety(admin, targetUserId, payload?.confirm_email);
      if (!safety.ok) return jsonResponse({ error: safety.error }, safety.status);

      const weeksRaw = Number(payload?.weeks ?? 6);
      const weeks = weeksRaw === 4 || weeksRaw === 5 || weeksRaw === 6 ? weeksRaw : 6;
      const totalDays = weeks * 7;

      const rawPreset = String(payload?.goal_preset ?? "fat_loss");
      const goalPreset: GoalPreset =
        rawPreset === "recomposition" || rawPreset === "lean_gain" ? rawPreset : "fat_loss";
      const includeActivitySummaries = Boolean(payload?.include_activity_summaries ?? false);

      await clearUserHistoryData(admin, targetUserId);

      const p = safety.profile;
      const defaultTargets =
        goalPreset === "fat_loss"
          ? { cal: 2050, pro: 165, carb: 200, fat: 65, goal: "Fat Loss" }
          : goalPreset === "recomposition"
            ? { cal: 2300, pro: 175, carb: 235, fat: 72, goal: "Body Recomposition" }
            : { cal: 2750, pro: 180, carb: 330, fat: 78, goal: "Lean Muscle Gain" };

      const targetCal = Number(p.target_calories) || defaultTargets.cal;
      const targetProt = Number(p.target_protein) || defaultTargets.pro;
      const targetCarbs = Number(p.target_carbs) || defaultTargets.carb;
      const targetFats = Number(p.target_fats) || defaultTargets.fat;
      const baseWeight = Math.min(250, Math.max(40, Number(p.weight) || 82.4));

      const profileUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (!p.height) profileUpdates.height = 178;
      if (!p.weight) profileUpdates.weight = baseWeight;
      if (!p.age) profileUpdates.age = 31;
      if (!p.sex) profileUpdates.sex = "male";
      if (!p.activity_level) profileUpdates.activity_level = "moderately_active";
      if (!Array.isArray(p.goals) || p.goals.length === 0) {
        profileUpdates.goals = [defaultTargets.goal, "High Protein", "Consistent Routine"];
      }
      if (!p.target_calories) profileUpdates.target_calories = targetCal;
      if (!p.target_protein) profileUpdates.target_protein = targetProt;
      if (!p.target_carbs) profileUpdates.target_carbs = targetCarbs;
      if (!p.target_fats) profileUpdates.target_fats = targetFats;
      if (!p.meals_per_day) profileUpdates.meals_per_day = 4;
      if (!p.macro_variance) profileUpdates.macro_variance = 15;
      if (!Array.isArray(p.training_days) || p.training_days.length === 0) {
        profileUpdates.training_days = [1, 3, 5];
      }
      if (!Array.isArray(p.weigh_in_schedule) || p.weigh_in_schedule.length === 0) {
        profileUpdates.weigh_in_schedule = [0, 3];
      }
      if (!p.step_goal) profileUpdates.step_goal = 10000;

      await admin.from("profiles").update(profileUpdates).eq("id", targetUserId);

      let { data: activeSlots } = await admin
        .from("user_meal_slots")
        .select("id, name, base_category, calorie_share_pct, sort_order")
        .eq("user_id", targetUserId)
        .eq("is_active", true)
        .order("sort_order", { ascending: true });

      if (!activeSlots || activeSlots.length === 0) {
        const defaultSlotRows = [
          { user_id: targetUserId, name: "Breakfast", base_category: "breakfast", calorie_share_pct: 25, sort_order: 0, is_active: true },
          { user_id: targetUserId, name: "Lunch", base_category: "lunch", calorie_share_pct: 35, sort_order: 1, is_active: true },
          { user_id: targetUserId, name: "Dinner", base_category: "dinner", calorie_share_pct: 30, sort_order: 2, is_active: true },
          { user_id: targetUserId, name: "Snack", base_category: "snack", calorie_share_pct: 10, sort_order: 3, is_active: true },
        ];
        const { data: insertedSlots } = await admin
          .from("user_meal_slots")
          .insert(defaultSlotRows)
          .select("id, name, base_category, calorie_share_pct, sort_order");
        activeSlots = insertedSlots ?? [];
      }

      const slotByCat = new Map<string, { id: string; name: string }>();
      for (const s of activeSlots ?? []) {
        const cat = String(s.base_category || "").toLowerCase();
        if (!slotByCat.has(cat)) slotByCat.set(cat, { id: String(s.id), name: String(s.name) });
      }

      const { data: catalogRows } = await admin
        .from("recipes")
        .select("id, title, meal_types, allergens, ingredients, tags, calories, protein, carbs, fats, image_url, embedding")
        .eq("source", "macrostack_catalog")
        .eq("has_valid_image", true)
        .limit(120);

      const filteredRecipes = (catalogRows ?? []).filter((r) =>
        passesServerDietaryFilter(r, p.dietary_preferences, p.hard_exclusions)
      );

      const filteredFoodPool = UK_SEED_FOOD_POOL.filter((item) =>
        passesServerDietaryFilter(
          { title: item.food_name, allergens: item.allergens, ingredients: item.ingredients },
          p.dietary_preferences,
          p.hard_exclusions
        )
      );

      const poolByMeal = new Map<"Breakfast" | "Lunch" | "Dinner" | "Snack", SeedFoodTemplate[]>([
        ["Breakfast", []],
        ["Lunch", []],
        ["Dinner", []],
        ["Snack", []],
      ]);
      for (const item of filteredFoodPool) {
        poolByMeal.get(item.meal_type)?.push(item);
      }
      for (const r of filteredRecipes) {
        const mts = Array.isArray(r.meal_types) ? r.meal_types.map((m: string) => String(m).toLowerCase()) : [];
        const targetMeal: "Breakfast" | "Lunch" | "Dinner" | "Snack" = mts.includes("breakfast")
          ? "Breakfast"
          : mts.includes("lunch")
            ? "Lunch"
            : mts.includes("snack")
              ? "Snack"
              : "Dinner";
        const bucket = poolByMeal.get(targetMeal)!;
        if (bucket.length < 6) {
          bucket.push({
            meal_type: targetMeal,
            food_name: String(r.title || "Balanced UK Meal"),
            calories: Math.max(120, Math.round(Number(r.calories) || 450)),
            protein: Math.max(5, Math.round(Number(r.protein) || 30)),
            carbs: Math.max(5, Math.round(Number(r.carbs) || 45)),
            fats: Math.max(2, Math.round(Number(r.fats) || 14)),
            serving_size: 1,
            serving_unit: "serving",
            allergens: Array.isArray(r.allergens) ? r.allergens.map(String) : [],
            ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
          });
        }
      }

      const ukToday = getUkTodayDate();
      const startDate = addDaysUtc(ukToday, -(totalDays - 1));
      const dailyLogRows: Array<Record<string, unknown>> = [];
      const weightLogRows: Array<Record<string, unknown>> = [];
      const healthMetricRows: Array<Record<string, unknown>> = [];
      const activityRows: Array<Record<string, unknown>> = [];
      const weeklySlopePerDay =
        goalPreset === "fat_loss" ? -0.05 : goalPreset === "lean_gain" ? 0.025 : -0.008;
      const startWeight = Number((baseWeight - weeklySlopePerDay * (totalDays - 1)).toFixed(2));
      let latestWeight = baseWeight;

      const pickItem = (meal: "Breakfast" | "Lunch" | "Dinner" | "Snack", idx: number): SeedFoodTemplate => {
        const list = poolByMeal.get(meal) ?? [];
        if (list.length > 0) return list[idx % list.length];
        return UK_SEED_FOOD_POOL.find((x) => x.meal_type === meal) ?? UK_SEED_FOOD_POOL[0];
      };

      const seededWeekMondays = new Set<string>();
      const seededCompletedMonths = new Set<string>();
      const currentUkMonthStart = getCurrentUkMonthStart();

      for (let i = 0; i < totalDays; i++) {
        const dayStr = addDaysUtc(startDate, i);
        seededWeekMondays.add(getMondayOfWeek(dayStr));
        const monthStart = `${dayStr.slice(0, 7)}-01`;
        if (monthStart < currentUkMonthStart) {
          seededCompletedMonths.add(monthStart);
        }

        // Realistic variance: ~80% on-track, ~12% higher weekend/social, ~8% lighter day
        const mod = i % 13;
        const scale = mod === 5 ? 1.24 : mod === 10 ? 0.72 : 0.94 + ((i % 5) * 0.03);
        const meals: Array<{ type: "Breakfast" | "Lunch" | "Dinner" | "Snack"; hour: string }> = [
          { type: "Breakfast", hour: "08:15:00Z" },
          { type: "Lunch", hour: "13:05:00Z" },
          { type: "Dinner", hour: "19:20:00Z" },
          { type: "Snack", hour: "16:10:00Z" },
        ];

        const baseSum = meals.reduce((s, m, mIdx) => s + pickItem(m.type, i + mIdx).calories, 0) || 1800;
        const targetFactor = (targetCal * scale) / baseSum;

        for (let mIdx = 0; mIdx < meals.length; mIdx++) {
          const m = meals[mIdx];
          // Skip occasional snack for variety
          if (m.type === "Snack" && i % 4 === 2) continue;
          const tmpl = pickItem(m.type, i + mIdx);
          const slotMeta = slotByCat.get(m.type.toLowerCase());
          const itemScale = m.type === "Snack" ? 1 : targetFactor;

          dailyLogRows.push({
            user_id: targetUserId,
            meal_type: m.type,
            slot_id: slotMeta?.id ?? null,
            slot_label: slotMeta?.name ?? m.type,
            food_name: tmpl.food_name,
            calories: Math.max(20, Math.round(tmpl.calories * itemScale)),
            protein: Math.max(0, Math.round(tmpl.protein * itemScale)),
            carbs: Math.max(0, Math.round(tmpl.carbs * itemScale)),
            fats: Math.max(0, Math.round(tmpl.fats * itemScale)),
            serving_size: tmpl.serving_size,
            serving_unit: tmpl.serving_unit,
            logged_at: `${dayStr}T${m.hour}`,
          });
        }

        // Weigh-ins ~3x per week (Sun, Wed, Fri) + always today
        const dow = new Date(`${dayStr}T12:00:00Z`).getUTCDay();
        if (dow === 0 || dow === 3 || dow === 5 || i === totalDays - 1) {
          const wobble = ((i % 3) - 1) * 0.15;
          const w = Number(Math.max(40, startWeight + weeklySlopePerDay * i + wobble).toFixed(2));
          latestWeight = w;
          weightLogRows.push({
            user_id: targetUserId,
            weight_kg: w,
            logged_at: `${dayStr}T07:45:00Z`,
          });
        }

        const stepsRag = i % 9 === 4 ? "amber" : i % 17 === 6 ? "red" : "green";
        healthMetricRows.push({
          user_id: targetUserId,
          date: dayStr,
          steps_rag: stepsRag,
          synced_at: `${dayStr}T21:30:00Z`,
        });

        if (includeActivitySummaries) {
          const isTrainingDay = dow === 1 || dow === 3 || dow === 5;
          const steps = stepsRag === "green" ? 10400 + (i % 5) * 450 : stepsRag === "amber" ? 7200 + (i % 3) * 350 : 4100;
          activityRows.push({
            user_id: targetUserId,
            summary_date: dayStr,
            steps_total: steps,
            active_calories_kcal: isTrainingDay ? 520 + (i % 4) * 35 : 290 + (i % 3) * 25,
            total_calories_kcal: isTrainingDay ? 2550 : 2240,
            workout_count: isTrainingDay ? 1 : 0,
            workout_minutes: isTrainingDay ? 52 : 0,
            workout_types: isTrainingDay ? ["Strength Training"] : [],
            avg_heart_rate_bpm: isTrainingDay ? 132 : 72,
            max_heart_rate_bpm: isTrainingDay ? 168 : 112,
            resting_heart_rate_bpm: 56 + (i % 3),
            sleep_duration_minutes: 430 + (i % 4) * 15,
            source_summary: "Seeded QA Summary",
            synced_at: `${dayStr}T21:45:00Z`,
          });
        }
      }

      // Batched DB inserts for logs, weights, and metrics
      const batchOps: Array<PromiseLike<unknown>> = [
        admin.from("daily_logs").insert(dailyLogRows),
        admin.from("weight_logs").insert(weightLogRows),
        admin.from("profiles").update({ weight: latestWeight, updated_at: new Date().toISOString() }).eq("id", targetUserId),
        admin.from("client_health_metrics").upsert(healthMetricRows, { onConflict: "user_id,date" }),
      ];
      if (includeActivitySummaries && activityRows.length > 0) {
        batchOps.push(
          admin.from("daily_activity_summaries").upsert(activityRows, { onConflict: "user_id,summary_date" })
        );
      }
      await Promise.all(batchOps);

      // Meal plans (current & prior Monday) + today's daily meal instance
      const currentMonday = getMondayOfWeek(ukToday);
      const prevMonday = addDaysUtc(currentMonday, -7);
      const mealPlanRows: Array<Record<string, unknown>> = [];
      let dailySlotsSeeded = 0;

      if (filteredRecipes.length > 0) {
        const buildWeekMeals = (weekMon: string) => {
          const items: Array<Record<string, unknown>> = [];
          const types: Array<"Breakfast" | "Lunch" | "Dinner"> = ["Breakfast", "Lunch", "Dinner"];
          for (let d = 0; d < 7; d++) {
            for (let tIdx = 0; tIdx < types.length; tIdx++) {
              const r = filteredRecipes[(d * 3 + tIdx) % filteredRecipes.length];
              const mType = types[tIdx];
              const slotMeta = slotByCat.get(mType.toLowerCase());
              items.push({
                id: `${weekMon}-${d}-${mType.toLowerCase()}-${r.id}`,
                recipeId: String(r.id),
                title: String(r.title || "UK Balanced Meal"),
                dayIndex: d,
                mealType: mType,
                slotId: slotMeta?.id ?? null,
                slotLabel: slotMeta?.name ?? mType,
                servings: 1,
                calories: Math.round(Number(r.calories) || 480),
                protein: Math.round(Number(r.protein) || 34),
                carbs: Math.round(Number(r.carbs) || 48),
                fats: Math.round(Number(r.fats) || 15),
                ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
                image_url: r.image_url ?? null,
                addedAt: new Date().toISOString(),
              });
            }
          }
          return items;
        };

        const formatUkWeekTitle = (isoMonday: string) => {
          const dt = new Date(`${isoMonday}T12:00:00Z`);
          if (Number.isNaN(dt.getTime())) return `Week of ${isoMonday}`;
          return `Week of ${dt.toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
            timeZone: "UTC",
          })}`;
        };

        mealPlanRows.push(
          { user_id: targetUserId, week_start_date: prevMonday, title: formatUkWeekTitle(prevMonday), meals: buildWeekMeals(prevMonday) },
          { user_id: targetUserId, week_start_date: currentMonday, title: formatUkWeekTitle(currentMonday), meals: buildWeekMeals(currentMonday) }
        );
        await admin.from("meal_plans").upsert(mealPlanRows, { onConflict: "user_id,week_start_date" });

        const todaySlots = (activeSlots ?? []).slice(0, 4).map((s, idx) => {
          const r = filteredRecipes[idx % filteredRecipes.length];
          const baseCat = String(s.base_category || "lunch");
          const mType = (baseCat.charAt(0).toUpperCase() + baseCat.slice(1)) as "Breakfast" | "Lunch" | "Dinner" | "Snack";
          const pct = Number(s.calorie_share_pct) || 25;
          return {
            slot_id: String(s.id),
            meal_type: mType,
            label: String(s.name),
            recipe_id: r.id,
            title: String(r.title),
            servings: 1,
            calories: Math.round(Number(r.calories) || 450),
            protein: Math.round(Number(r.protein) || 32),
            carbs: Math.round(Number(r.carbs) || 45),
            fats: Math.round(Number(r.fats) || 14),
            ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
            image_url: r.image_url ?? null,
            target_calories: Math.round((targetCal * pct) / 100),
            target_protein: Math.round((targetProt * pct) / 100),
            target_carbs: Math.round((targetCarbs * pct) / 100),
            target_fats: Math.round((targetFats * pct) / 100),
            locked: false,
            allow_swaps: true,
            logged: true,
          };
        });
        dailySlotsSeeded = todaySlots.length;
        await admin.from("client_daily_meal_instances").upsert(
          {
            user_id: targetUserId,
            instance_date: ukToday,
            is_training_day: [1, 3, 5].includes(new Date(`${ukToday}T12:00:00Z`).getUTCDay()),
            target_calories: targetCal,
            target_protein: targetProt,
            target_carbs: targetCarbs,
            target_fats: targetFats,
            slots: todaySlots,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,instance_date" }
        );
      }

      const shopSections = [
        {
          aisle: "Fresh Produce",
          data: [
            { id: "fp-1", itemKey: "tenderstem-broccoli", text: "400g Tenderstem broccoli", checked: true },
            { id: "fp-2", itemKey: "courgette", text: "3 Courgettes", checked: true },
            { id: "fp-3", itemKey: "new-potatoes", text: "750g Baby new potatoes", checked: false },
            { id: "fp-4", itemKey: "blueberries", text: "300g Blueberries", checked: true },
          ],
        },
        {
          aisle: "Meat, Poultry & Fish",
          data: [
            { id: "mp-1", itemKey: "chicken-breast", text: "1.2kg Chicken breast fillets", checked: true },
            { id: "mp-2", itemKey: "salmon-fillets", text: "4 Salmon fillets", checked: false },
          ],
        },
        {
          aisle: "Dairy & Eggs",
          data: [
            { id: "de-1", itemKey: "free-range-eggs", text: "12 Large free-range eggs", checked: true },
            { id: "de-2", itemKey: "greek-yoghurt", text: "1kg 0% Fat Greek yoghurt", checked: false },
          ],
        },
        {
          aisle: "Bakery & Grains",
          data: [
            { id: "bg-1", itemKey: "rolled-oats", text: "1kg Rolled porridge oats", checked: true },
            { id: "bg-2", itemKey: "basmati-rice", text: "1kg Basmati rice", checked: false },
          ],
        },
      ];
      const totalShopItems = shopSections.reduce((s, sec) => s + sec.data.length, 0);
      const checkedShopItems = shopSections.reduce((s, sec) => s + sec.data.filter((x) => x.checked).length, 0);
      const shopRaw = shopSections.flatMap((sec) => sec.data.map((x) => x.text));

      await Promise.all([
        admin.from("shopping_lists").upsert(
          {
            user_id: targetUserId,
            raw_ingredients: shopRaw,
            sections: shopSections,
            total_items: totalShopItems,
            checked_items: checkedShopItems,
            adherence_rate: Math.round((checkedShopItems / totalShopItems) * 100),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        ),
        admin.from("shopping_list_history").insert([
          {
            user_id: targetUserId,
            title: `Week of ${new Date(`${addDaysUtc(currentMonday, -14)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`,
            raw_ingredients: shopRaw,
            sections: shopSections,
            total_items: totalShopItems,
            checked_items: totalShopItems - 1,
            adherence_rate: 90,
          },
          {
            user_id: targetUserId,
            title: `Week of ${new Date(`${prevMonday}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`,
            raw_ingredients: shopRaw,
            sections: shopSections,
            total_items: totalShopItems,
            checked_items: totalShopItems,
            adherence_rate: 100,
          },
        ]),
      ]);

      const swipeSample = filteredRecipes.slice(0, 16);
      const swipeRows: Array<Record<string, unknown>> = [];
      const likedIds: number[] = [];
      const dislikedIds: number[] = [];
      const likedTagsSet = new Set<string>();
      const dislikedTagsSet = new Set<string>();
      const vec = new Array<number>(1536).fill(0);
      let hasVecContrib = false;

      swipeSample.forEach((r, idx) => {
        const isLike = idx % 4 !== 3;
        const createdAt = `${addDaysUtc(ukToday, -Math.min(14, idx))}T18:00:00Z`;
        swipeRows.push({
          user_id: targetUserId,
          recipe_id: r.id,
          direction: isLike ? "right" : "left",
          created_at: createdAt,
        });
        if (isLike) {
          likedIds.push(Number(r.id));
          if (Array.isArray(r.tags)) r.tags.slice(0, 3).forEach((t: string) => likedTagsSet.add(String(t)));
        } else {
          dislikedIds.push(Number(r.id));
          if (Array.isArray(r.tags)) r.tags.slice(0, 2).forEach((t: string) => dislikedTagsSet.add(String(t)));
        }
        const emb = parseVectorLiteral(r.embedding);
        if (emb) {
          hasVecContrib = true;
          const weight = isLike ? 0.1 : -0.15;
          for (let j = 0; j < 1536; j++) vec[j] += emb[j] * weight;
        }
      });

      const bookmarkRows = likedIds.slice(0, 6).map((rid) => ({
        user_id: targetUserId,
        recipe_id: String(rid),
      }));
      const prefTagsObj: Record<string, number> = {};
      Array.from(likedTagsSet).forEach((t) => { prefTagsObj[t] = 2.5; });

      const opsAfterSwipes: Array<PromiseLike<unknown>> = [];
      if (swipeRows.length > 0) {
        opsAfterSwipes.push(admin.from("swipes").insert(swipeRows));
        opsAfterSwipes.push(
          admin.from("user_preferences").upsert(
            {
              user_id: targetUserId,
              liked_recipe_ids: likedIds,
              disliked_recipe_ids: dislikedIds,
              liked_tags: Array.from(likedTagsSet).slice(0, 10),
              disliked_tags: Array.from(dislikedTagsSet).slice(0, 5),
              preferred_tags: prefTagsObj,
              last_swipe_timestamp: new Date().toISOString(),
              look_alike_dictionary: {
                avgCalories: Math.round(targetCal / 4),
                avgProtein: Math.round(targetProt / 4),
                preferredTags: Array.from(likedTagsSet).slice(0, 6),
                preferredCuisines: ["British", "Mediterranean"],
                preferredIngredients: ["chicken", "salmon", "oats"],
              },
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" }
          )
        );
      }
      if (bookmarkRows.length > 0) {
        opsAfterSwipes.push(
          admin.from("recipe_bookmarks").upsert(bookmarkRows, { onConflict: "user_id,recipe_id" })
        );
      }
      if (hasVecContrib) {
        const mag = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
        if (mag > 0) {
          const normVec = `[${vec.map((v) => (v / mag).toFixed(6)).join(",")}]`;
          opsAfterSwipes.push(
            admin.from("profiles").update({ taste_profile: normVec }).eq("id", targetUserId)
          );
        }
      }
      await Promise.all(opsAfterSwipes);

      // Seed 6 weekly body measurement check-ins across 7 core UK sites before monthly review
      const measurementRows: Array<Record<string, unknown>> = [];
      const measurementBaselines: Array<{ site: string; startCm: number; weeklyDelta: number }> = [
        { site: "waist", startCm: 88.4, weeklyDelta: goalPreset === "fat_loss" ? -0.6 : goalPreset === "muscle_gain" ? 0.15 : -0.15 },
        { site: "chest", startCm: 101.2, weeklyDelta: goalPreset === "fat_loss" ? -0.25 : goalPreset === "muscle_gain" ? 0.35 : 0.05 },
        { site: "hips", startCm: 97.6, weeklyDelta: goalPreset === "fat_loss" ? -0.4 : goalPreset === "muscle_gain" ? 0.15 : -0.1 },
        { site: "left_arm", startCm: 34.8, weeklyDelta: goalPreset === "muscle_gain" ? 0.15 : -0.05 },
        { site: "right_arm", startCm: 35.1, weeklyDelta: goalPreset === "muscle_gain" ? 0.15 : -0.05 },
        { site: "left_thigh", startCm: 57.4, weeklyDelta: goalPreset === "fat_loss" ? -0.2 : 0.2 },
        { site: "right_thigh", startCm: 57.8, weeklyDelta: goalPreset === "fat_loss" ? -0.2 : 0.2 },
      ];
      const measurementWeeks = Math.min(6, Math.max(2, weeks));
      const todayAnchor = new Date();
      for (let wIdx = measurementWeeks - 1; wIdx >= 0; wIdx--) {
        const d = new Date(todayAnchor);
        d.setUTCDate(todayAnchor.getUTCDate() - wIdx * 7);
        const ukDate = d.toISOString().slice(0, 10);
        const stepIdx = measurementWeeks - 1 - wIdx;
        for (const base of measurementBaselines) {
          const val = Math.round((base.startCm + base.weeklyDelta * stepIdx) * 10) / 10;
          measurementRows.push({
            user_id: targetUserId,
            site: base.site,
            value_cm: Math.max(15, Math.min(250, val)),
            measured_date: ukDate,
          });
        }
      }
      if (measurementRows.length > 0) {
        await admin
          .from("body_measurements")
          .upsert(measurementRows, { onConflict: "user_id,site,measured_date" });
      }

      // Seed 6 weeks of completed resistance, class/conditioning & cardio sessions before monthly review
      let seededSessionsCount = 0;
      const { data: sysExercises } = await admin
        .from("exercises")
        .select("id, name")
        .eq("is_system", true)
        .eq("is_archived", false)
        .limit(6);

      const exList = Array.isArray(sysExercises) ? sysExercises : [];
      const trainingWeeks = Math.min(6, Math.max(2, weeks));
      for (let wIdx = trainingWeeks - 1; wIdx >= 0; wIdx--) {
        const offsets = [
          { dayOffset: 0, title: "Upper Body Strength", type: "resistance", mins: 52, kcal: null, rpe: null },
          { dayOffset: 2, title: "Lower Body Power", type: "resistance", mins: 56, kcal: null, rpe: null },
          { dayOffset: 4, title: "HIIT / Bootcamp", type: "class_conditioning", mins: 45, kcal: 410, rpe: 8.0 },
          { dayOffset: 5, title: "Indoor Cycling / Spin Class", type: "cardio", mins: 40, kcal: 360, rpe: 7.5 },
        ];
        for (const item of offsets) {
          const dt = new Date(todayAnchor);
          dt.setUTCDate(todayAnchor.getUTCDate() - wIdx * 7 - item.dayOffset);
          const sessDate = dt.toISOString().slice(0, 10);
          const startedAt = new Date(dt.getTime() - item.mins * 60_000).toISOString();
          const completedAt = dt.toISOString();
          const { data: sessRow } = await admin
            .from("workout_sessions")
            .insert({
              user_id: targetUserId,
              title: item.title,
              session_type: item.type,
              status: "completed",
              started_at: startedAt,
              completed_at: completedAt,
              session_date: sessDate,
              duration_seconds: item.mins * 60,
              estimated_kcal: item.kcal,
              rpe: item.rpe,
            })
            .select("id")
            .single();

          if (sessRow?.id) {
            seededSessionsCount += 1;
            if (item.type === "resistance" && exList.length > 0) {
              const setInserts: Array<Record<string, unknown>> = [];
              let setNum = 0;
              for (const ex of exList.slice(0, 3)) {
                for (let s = 1; s <= 3; s++) {
                  setNum += 1;
                  setInserts.push({
                    session_id: sessRow.id,
                    user_id: targetUserId,
                    exercise_id: ex.id,
                    set_number: setNum,
                    set_type: "working",
                    weight_kg: 60 + (trainingWeeks - 1 - wIdx) * 2.5,
                    reps: 10,
                    is_completed: true,
                    is_pb: wIdx === 0 && s === 1,
                    completed_at: completedAt,
                  });
                }
              }
              if (setInserts.length > 0) {
                await admin.from("workout_session_sets").insert(setInserts);
              }
            }
          }
        }
      }

      const sortedMondays = Array.from(seededWeekMondays).sort();
      const weeklyReportResults = await Promise.all(
        sortedMondays.map((mon) => computeWeeklyReportForUser(admin, targetUserId, mon, false))
      );
      const weeklyReportsCount = weeklyReportResults.filter((r) => r.ok).length;

      const sortedMonths = Array.from(seededCompletedMonths).sort();
      let monthlyReviewsCount = 0;
      let latestUnlockedMonth: string | null = null;
      for (const mStart of sortedMonths) {
        const { data: rpcRes } = await admin.rpc("compute_monthly_review_for_user", {
          p_user_id: targetUserId,
          p_month_start: mStart,
        });
        if (rpcRes && (rpcRes as Record<string, unknown>).unlocked) {
          monthlyReviewsCount += 1;
          latestUnlockedMonth = mStart;
        }
      }

      const notifRows: Array<Record<string, unknown>> = [
        {
          user_id: targetUserId,
          type: "weekly_report",
          title: "Weekly review ready",
          message: `Your weekly review for ${new Date(`${currentMonday}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} to ${new Date(`${addDaysUtc(currentMonday, 6)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} is ready to view.`,
          deep_link: `/weekly-report?weekStart=${currentMonday}`,
          action_payload: { route: "/weekly-report", week_start_date: currentMonday, full_history_seed: true },
          is_read: false,
        },
      ];
      if (latestUnlockedMonth) {
        notifRows.push({
          user_id: targetUserId,
          type: "monthly_review",
          title: "Monthly MacroStack review ready",
          message: `Your ${formatUkMonthLabel(latestUnlockedMonth)} review is ready.`,
          deep_link: `/monthly-review?month=${latestUnlockedMonth}`,
          action_payload: { route: "/monthly-review", month: latestUnlockedMonth, full_history_seed: true },
          is_read: false,
        });
      }
      await admin.from("notifications").insert(notifRows);

      const seededSummary = {
        weeks,
        goal_preset: goalPreset,
        include_activity_summaries: includeActivitySummaries,
        daily_logs: dailyLogRows.length,
        weight_logs: weightLogRows.length,
        meal_plans: mealPlanRows.length,
        daily_meal_slots: dailySlotsSeeded,
        swipes: swipeRows.length,
        bookmarks: bookmarkRows.length,
        health_metrics: healthMetricRows.length,
        activity_summaries: activityRows.length,
        weekly_reports: weeklyReportsCount,
        monthly_reviews: monthlyReviewsCount,
        body_measurements: measurementRows.length,
        workout_sessions: seededSessionsCount,
      };

      await writeAuditLog("seed_full_user_history", targetUserId, {
        email: safety.email,
        ...seededSummary,
      });

      return jsonResponse({
        success: true,
        target_user_id: targetUserId,
        email: safety.email,
        ...seededSummary,
      });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error("[admin-ops-trigger] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error." }, 500);
  }
});
