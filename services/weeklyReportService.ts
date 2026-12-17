import { supabase } from "../lib/supabase";
import { parseLocalDateString } from "./dailyLogsService";

export function formatUkWeekRange(weekStartDate: string): string {
  const start = parseLocalDateString(weekStartDate);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  return `${fmt(start)} – ${fmt(end)}`;
}

export interface WeeklyReportDay {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  steps?: number;
  weight_kg?: number | null;
}

export interface WeeklyReportRow {
  id: string;
  user_id: string;
  week_start_date: string;
  avg_calories: number;
  avg_protein: number;
  avg_steps: number;
  weight_start_kg: number | null;
  weight_end_kg: number | null;
  weight_delta_kg: number | null;
  days_logged: number;
  adherence_pct: number;
  daily_series: WeeklyReportDay[];
  created_at: string;
  updated_at: string;
}

export async function fetchLatestWeeklyReport(
  userId: string
): Promise<WeeklyReportRow | null> {
  if (!userId) return null;

  const { data, error } = await supabase
    .from("weekly_reports" as any)
    .select("*")
    .eq("user_id", userId)
    .order("week_start_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn("[weeklyReportService] Failed to fetch weekly report:", error.message);
    return null;
  }

  return (data as unknown as WeeklyReportRow) ?? null;
}

export async function fetchWeeklyReportsHistory(
  userId: string,
  limit: number = 8
): Promise<WeeklyReportRow[]> {
  if (!userId) return [];

  const { data, error } = await supabase
    .from("weekly_reports" as any)
    .select("*")
    .eq("user_id", userId)
    .order("week_start_date", { ascending: false })
    .limit(limit);

  if (error) {
    console.warn("[weeklyReportService] Failed to fetch weekly reports history:", error.message);
    return [];
  }

  return (data ?? []) as unknown as WeeklyReportRow[];
}
