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
