import AsyncStorage from "@react-native-async-storage/async-storage";
import { Profile } from "../ctx/AuthContext";

const DEFAULT_FREE_WEIGH_IN_DAYS: number[] = [0]; // Sundays

function normalizeWeekdayArray(days: unknown): number[] | null {
  if (!Array.isArray(days) || days.length === 0) return null;
  const cleaned = Array.from(
    new Set(
      days
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
  );
  return cleaned.length > 0 ? cleaned : null;
}

export async function getLocalWeighInSchedule(
  userId: string
): Promise<number[] | null> {
  if (!userId) return null;
  try {
    const raw = await AsyncStorage.getItem(`@weigh_in_schedule_${userId}`);
    if (!raw) return null;
    return normalizeWeekdayArray(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function saveLocalWeighInSchedule(
  userId: string,
  days: number[]
): Promise<void> {
  if (!userId) return;
  const cleaned = normalizeWeekdayArray(days) ?? DEFAULT_FREE_WEIGH_IN_DAYS;
  await AsyncStorage.setItem(
    `@weigh_in_schedule_${userId}`,
    JSON.stringify(cleaned)
  );
}

export function resolveWeighInDays(params: {
  profile: Profile | null | undefined;
  isActiveTrainerLinked: boolean;
  hasProAccess: boolean;
  localCustomDays?: number[] | null;
}): number[] {
  const { profile, isActiveTrainerLinked, hasProAccess, localCustomDays } =
    params;

  if (isActiveTrainerLinked) {
    return (
      normalizeWeekdayArray(profile?.trainer_weigh_in_schedule) ??
      DEFAULT_FREE_WEIGH_IN_DAYS
    );
  }

  if (hasProAccess) {
    return (
      normalizeWeekdayArray(profile?.weigh_in_schedule) ??
      normalizeWeekdayArray(localCustomDays) ??
      DEFAULT_FREE_WEIGH_IN_DAYS
    );
  }

  return DEFAULT_FREE_WEIGH_IN_DAYS;
}

export function isWeighInDueToday(
  scheduledDays: number[],
  hasLoggedToday: boolean,
  now: Date = new Date()
): boolean {
  if (hasLoggedToday) return false;
  const todayWeekday = now.getDay(); // 0 = Sun ... 6 = Sat
  return scheduledDays.includes(todayWeekday);
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function formatWeighInWeekday(day: number): string {
  return WEEKDAY_NAMES[((day % 7) + 7) % 7] ?? "Sunday";
}

export function normalizeWeighInTime(raw: string | null | undefined): string {
  if (typeof raw === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.trim())) {
    return raw.trim();
  }
  return "08:00";
}

export function resolveWeighInScheduleConfig(params: {
  profile: Profile | null | undefined;
  isActiveTrainerLinked: boolean;
  hasProAccess: boolean;
  localCustomDays?: number[] | null;
}): { days: number[]; primaryDay: number; time: string } {
  const { profile } = params;
  const days = resolveWeighInDays(params);
  const explicitDay =
    typeof profile?.weigh_in_day === "number" &&
    Number.isInteger(profile.weigh_in_day) &&
    profile.weigh_in_day >= 0 &&
    profile.weigh_in_day <= 6
      ? profile.weigh_in_day
      : null;

  const primaryDay = explicitDay ?? days[0] ?? 0;
  const effectiveDays = days.includes(primaryDay) ? days : [primaryDay, ...days];
  const time = normalizeWeighInTime(profile?.weigh_in_time);

  return { days: effectiveDays, primaryDay, time };
}

export function getNextScheduledWeighInDate(
  scheduledDays: number[],
  now: Date = new Date()
): { dayName: string; dateLabel: string } {
  const validDays = scheduledDays.length > 0 ? scheduledDays : DEFAULT_FREE_WEIGH_IN_DAYS;
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = new Date(now);
    candidate.setDate(now.getDate() + offset);
    if (validDays.includes(candidate.getDay())) {
      const dayName = formatWeighInWeekday(candidate.getDay());
      const dateLabel = candidate.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      });
      return { dayName, dateLabel };
    }
  }
  return { dayName: "Sunday", dateLabel: "" };
}
