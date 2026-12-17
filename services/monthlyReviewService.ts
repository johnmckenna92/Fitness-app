import { supabase } from "../lib/supabase";
import {
  ComputeMonthlyReviewResult,
  MonthlyReview,
  ProgressPhoto,
} from "../types/database";
import {
  fetchProgressPhotos,
  getSignedProgressPhotoUrls,
} from "./progressPhotosService";

export function getMonthStartDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

export function getMonthEndDate(monthStartDate: string): string {
  const [y, m] = monthStartDate.split("-").map(Number);
  const lastDay = new Date(y, m, 0);
  return `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, "0")}-${String(
    lastDay.getDate()
  ).padStart(2, "0")}`;
}

export function shiftMonthStart(monthStartDate: string, deltaMonths: number): string {
  const [y, m] = monthStartDate.split("-").map(Number);
  const dt = new Date(y, m - 1 + deltaMonths, 1);
  return getMonthStartDate(dt);
}

export function formatUkMonthLabel(monthStartDate: string): string {
  const dt = new Date(`${monthStartDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return monthStartDate;
  return dt.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function getCurrentUkMonthStart(date: Date = new Date()): string {
  const ukDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return `${ukDate.slice(0, 7)}-01`;
}

export function formatUkReleaseDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function shouldFetchMonthlyHeadline(review: MonthlyReview): boolean {
  return !review.headline || !review.headline.trim();
}

export function buildLocalFallbackHeadline(review: MonthlyReview): string {
  const label = formatUkMonthLabel(review.month_start_date);
  const deltaNote =
    typeof review.weight_delta_kg === "number" && Number.isFinite(review.weight_delta_kg)
      ? review.weight_delta_kg === 0
        ? "Body weight held steady across the month."
        : `Body weight shifted by ${review.weight_delta_kg > 0 ? "+" : ""}${review.weight_delta_kg.toFixed(1)} kg across the month.`
      : `Your longest logging run reached ${review.longest_streak_days} consecutive days.`;
  return `In ${label}, you recorded ${review.on_track_days} On-Track Days across ${review.days_logged} logged days (${review.consistency_pct}% Consistency). ${deltaNote}`;
}

export async function computeMonthlyReview(
  monthStartDate: string
): Promise<ComputeMonthlyReviewResult> {
  const { data, error } = await (supabase as any).rpc("compute_monthly_review", {
    p_month_start: monthStartDate,
  });

  if (error) {
    throw error;
  }

  return data as ComputeMonthlyReviewResult;
}

export async function fetchMonthlyReviewHeadline(
  monthStartDate: string
): Promise<{ headline: string; cached: boolean; fallback: boolean }> {
  const { data, error } = await supabase.functions.invoke("monthly-review-headline", {
    body: { month_start_date: monthStartDate },
  });

  if (error) {
    throw error;
  }

  const headline = typeof data?.headline === "string" ? data.headline.trim() : "";
  if (!headline) {
    throw new Error("Empty headline response.");
  }

  return {
    headline,
    cached: Boolean(data?.cached),
    fallback: Boolean(data?.fallback),
  };
}

export async function fetchMonthProgressPhotos(
  userId: string,
  monthStartDate: string,
  monthEndDate: string
): Promise<{ photos: ProgressPhoto[]; signedUrls: Record<string, string> }> {
  const allPhotos = await fetchProgressPhotos(userId);
  const monthPhotos = allPhotos.filter(
    (p) => p.check_in_date >= monthStartDate && p.check_in_date <= monthEndDate
  );

  if (monthPhotos.length === 0) {
    return { photos: [], signedUrls: {} };
  }

  const signedUrls = await getSignedProgressPhotoUrls(
    monthPhotos.map((p) => p.storage_path),
    300
  );

  return { photos: monthPhotos, signedUrls };
}
