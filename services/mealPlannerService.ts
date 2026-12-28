import AsyncStorage from "@react-native-async-storage/async-storage";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import { supabase } from "../lib/supabase";
import { MealType, PlannedMealItem, WeeklyMealPlan } from "../types/database";
import { getLocalDateString, parseLocalDateString } from "./dailyLogsService";

export const MEAL_PLAN_CACHE_PREFIX = "@meal_plan_cache_";
export const SAVED_TEMPLATES_PREFIX = "@saved_meal_plan_templates_v1_";
export const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const PLANNER_MEAL_SLOTS: MealType[] = ["Breakfast", "Lunch", "Dinner", "Snack"];

function getCacheKey(userId: string): string {
  return `${MEAL_PLAN_CACHE_PREFIX}${userId}`;
}

export function getTodayMonIndex(date: Date = new Date()): number {
  return (date.getDay() + 6) % 7;
}

export function getWeekStartDate(date: Date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return getLocalDateString(d);
}

export function getWeekDays(weekStartDate: string): Array<{
  dayIndex: number;
  shortLabel: string;
  dateStr: string;
  dayNum: number;
}> {
  const normalisedMonday = getWeekStartDate(parseLocalDateString(weekStartDate));
  const start = parseLocalDateString(normalisedMonday);
  return WEEKDAY_LABELS.map((shortLabel, dayIndex) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayIndex, 12, 0, 0, 0);
    return {
      dayIndex,
      shortLabel,
      dateStr: getLocalDateString(d),
      dayNum: d.getDate(),
    };
  });
}

export function formatWeekTitle(weekStartDate: string): string {
  const d = parseLocalDateString(weekStartDate);
  return `Week of ${d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
}

export function normaliseWeekPlanTitle(
  rawTitle: string | null | undefined,
  weekStartDate: string
): string {
  const trimmed = typeof rawTitle === "string" ? rawTitle.trim() : "";
  if (!trimmed || /^Week of \d{4}-\d{2}-\d{2}$/i.test(trimmed)) {
    return formatWeekTitle(weekStartDate);
  }
  return trimmed;
}

async function readLocalPlanMap(userId: string): Promise<Record<string, WeeklyMealPlan>> {
  try {
    const raw = await AsyncStorage.getItem(getCacheKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLocalPlan(userId: string, plan: WeeklyMealPlan): Promise<void> {
  try {
    const map = await readLocalPlanMap(userId);
    map[plan.week_start_date] = plan;
    await AsyncStorage.setItem(getCacheKey(userId), JSON.stringify(map));
  } catch (err) {
    console.warn("[mealPlannerService] Failed writing local plan cache:", err);
  }
}

export async function loadWeeklyMealPlan(
  userId?: string,
  weekStartDate: string = getWeekStartDate()
): Promise<WeeklyMealPlan> {
  const fallback: WeeklyMealPlan = {
    user_id: userId || "",
    week_start_date: weekStartDate,
    title: formatWeekTitle(weekStartDate),
    meals: [],
  };
  if (!userId) return fallback;

  const localMap = await readLocalPlanMap(userId);
  const rawLocalPlan = localMap[weekStartDate];
  const localPlan = rawLocalPlan
    ? {
        ...rawLocalPlan,
        title: normaliseWeekPlanTitle(rawLocalPlan.title, weekStartDate),
      }
    : undefined;

  if (await getIsDeviceOffline()) {
    return localPlan || fallback;
  }

  try {
    const { data, error } = await Promise.race([
      (supabase as any)
        .from("meal_plans")
        .select("*")
        .eq("user_id", userId)
        .eq("week_start_date", weekStartDate)
        .maybeSingle(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("meal_plans timeout")), 6000)
      ),
    ]);

    if (!error && data) {
      const cloudPlan: WeeklyMealPlan = {
        id: data.id,
        user_id: data.user_id,
        week_start_date: data.week_start_date,
        title: normaliseWeekPlanTitle(data.title, weekStartDate),
        meals: Array.isArray(data.meals) ? data.meals : [],
        updated_at: data.updated_at,
      };
      await writeLocalPlan(userId, cloudPlan);
      return cloudPlan;
    }
  } catch (err) {
    console.warn("[mealPlannerService] Cloud read fallback to local:", err);
  }

  return localPlan || fallback;
}
export async function saveWeeklyMealPlan(
  userId: string | undefined,
  weekStartDate: string,
  meals: PlannedMealItem[],
  title?: string
): Promise<WeeklyMealPlan> {
  const plan: WeeklyMealPlan = {
    user_id: userId || "",
    week_start_date: weekStartDate,
    title: title || formatWeekTitle(weekStartDate),
    meals,
    updated_at: new Date().toISOString(),
  };
  if (!userId) return plan;

  await writeLocalPlan(userId, plan);

  try {
    const { data } = await (supabase as any)
      .from("meal_plans")
      .upsert(
        {
          user_id: userId,
          week_start_date: weekStartDate,
          title: plan.title,
          meals: meals as any,
          updated_at: plan.updated_at,
        },
        { onConflict: "user_id,week_start_date" }
      )
      .select()
      .maybeSingle();

    if (data?.id) {
      plan.id = data.id;
    }
  } catch (err) {
    console.warn("[mealPlannerService] Cloud upsert skipped/failed:", err);
  }

  return plan;
}

export async function addMealsToPlanner(
  userId: string,
  weekStartDate: string,
  entries: Array<Omit<PlannedMealItem, "id" | "addedAt">>
): Promise<WeeklyMealPlan> {
  const current = await loadWeeklyMealPlan(userId, weekStartDate);
  const nowIso = new Date().toISOString();
  const newItems: PlannedMealItem[] = entries.map((entry, idx) => ({
    ...entry,
    id: `plan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    addedAt: nowIso,
  }));
  return saveWeeklyMealPlan(
    userId,
    weekStartDate,
    [...current.meals, ...newItems],
    current.title
  );
}

export async function addMealToPlanner(
  userId: string,
  weekStartDate: string,
  entry: Omit<PlannedMealItem, "id" | "addedAt">
): Promise<WeeklyMealPlan> {
  return addMealsToPlanner(userId, weekStartDate, [entry]);
}

export async function removeMealFromPlanner(
  userId: string,
  weekStartDate: string,
  mealId: string
): Promise<WeeklyMealPlan> {
  const current = await loadWeeklyMealPlan(userId, weekStartDate);
  const nextMeals = current.meals.filter((m) => m.id !== mealId);
  return saveWeeklyMealPlan(userId, weekStartDate, nextMeals, current.title);
}

export async function updatePlannedMealServings(
  userId: string,
  weekStartDate: string,
  mealId: string,
  servings: number
): Promise<WeeklyMealPlan> {
  const safeServings = Math.max(0.5, Math.min(20, Math.round(servings * 2) / 2));
  const current = await loadWeeklyMealPlan(userId, weekStartDate);
  const nextMeals = current.meals.map((m) =>
    m.id === mealId ? { ...m, servings: safeServings } : m
  );
  return saveWeeklyMealPlan(userId, weekStartDate, nextMeals, current.title);
}

export async function loadSavedWeeklyTemplates(userId?: string): Promise<WeeklyMealPlan[]> {
  if (!userId) return [];
  try {
    const raw = await AsyncStorage.getItem(`${SAVED_TEMPLATES_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveWeeklyPlanTemplate(
  userId: string,
  title: string,
  meals: PlannedMealItem[]
): Promise<WeeklyMealPlan[]> {
  const existing = await loadSavedWeeklyTemplates(userId);
  const template: WeeklyMealPlan = {
    id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    user_id: userId,
    week_start_date: `tpl_${Date.now()}`,
    title: title.trim() || "Saved Week",
    meals: meals.map((m) => ({ ...m })),
    updated_at: new Date().toISOString(),
  };
  const next = [template, ...existing].slice(0, 20);
  await AsyncStorage.setItem(`${SAVED_TEMPLATES_PREFIX}${userId}`, JSON.stringify(next));
  return next;
}

export async function deleteWeeklyPlanTemplate(
  userId: string,
  templateId: string
): Promise<WeeklyMealPlan[]> {
  const existing = await loadSavedWeeklyTemplates(userId);
  const next = existing.filter((t) => t.id !== templateId && t.week_start_date !== templateId);
  await AsyncStorage.setItem(`${SAVED_TEMPLATES_PREFIX}${userId}`, JSON.stringify(next));
  return next;
}

export async function fetchSavedWeeklyPlans(
  userId?: string,
  excludeWeekStart?: string
): Promise<WeeklyMealPlan[]> {
  if (!userId) return [];
  const templates = await loadSavedWeeklyTemplates(userId);
  let pastWeeks: WeeklyMealPlan[] = [];

  const loadLocalPastWeeks = async () => {
    const localMap = await readLocalPlanMap(userId);
    return Object.values(localMap)
      .filter((p) => p.meals.length > 0 && p.week_start_date !== excludeWeekStart)
      .map((p) => ({
        ...p,
        title: normaliseWeekPlanTitle(p.title, p.week_start_date),
      }))
      .sort((a, b) => (a.week_start_date < b.week_start_date ? 1 : -1));
  };

  if (await getIsDeviceOffline()) {
    pastWeeks = await loadLocalPastWeeks();
    return [...templates, ...pastWeeks];
  }

  try {
    const { data, error } = await Promise.race([
      (supabase as any)
        .from("meal_plans")
        .select("*")
        .eq("user_id", userId)
        .order("week_start_date", { ascending: false })
        .limit(24),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("fetchSavedWeeklyPlans timeout")), 6000)
      ),
    ]);

    if (!error && Array.isArray(data)) {
      pastWeeks = data
        .map((row: any) => ({
          id: row.id,
          user_id: row.user_id,
          week_start_date: row.week_start_date,
          title: normaliseWeekPlanTitle(row.title, row.week_start_date),
          meals: Array.isArray(row.meals) ? row.meals : [],
          updated_at: row.updated_at,
        }))
        .filter((p: WeeklyMealPlan) => p.meals.length > 0 && p.week_start_date !== excludeWeekStart);
    }
  } catch (err) {
    console.warn("[mealPlannerService] Failed fetching saved weekly plans:", err);
    pastWeeks = await loadLocalPastWeeks();
  }

  return [...templates, ...pastWeeks];
}

export async function reuseWeeklyPlan(
  userId: string,
  sourcePlan: WeeklyMealPlan,
  targetWeekStartDate: string
): Promise<WeeklyMealPlan> {
  const clonedMeals: PlannedMealItem[] = sourcePlan.meals.map((m, idx) => ({
    ...m,
    id: `plan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    addedAt: new Date().toISOString(),
  }));
  return saveWeeklyMealPlan(userId, targetWeekStartDate, clonedMeals, formatWeekTitle(targetWeekStartDate));
}

export function aggregatePlannerIngredients(meals: PlannedMealItem[]): string[] {
  const output: string[] = [];
  for (const meal of meals) {
    const mult = Math.max(0.5, Number(meal.servings) || 1);
    const ings = Array.isArray(meal.ingredients) ? meal.ingredients : [];
    for (const rawIng of ings) {
      const clean = String(rawIng).trim();
      if (!clean) continue;
      if (Math.abs(mult - 1) < 0.01) {
        output.push(clean);
      } else {
        const match = clean.match(/^(\d+(?:\.\d+)?)\s*(g|kg|ml|l|tbsp|tsp)?\s*(.*)$/i);
        if (match) {
          const qty = parseFloat(match[1]);
          const unit = match[2] || "";
          const rest = match[3] || "";
          const scaled = Number.isFinite(qty) ? Math.round(qty * mult * 100) / 100 : qty;
          const prefix = unit ? `${scaled}${unit}` : `${scaled}`;
          output.push(`${prefix} ${rest}`.trim());
        } else {
          output.push(`${clean} (x${mult})`);
        }
      }
    }
  }
  return output;
}