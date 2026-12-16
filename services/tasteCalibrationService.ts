import AsyncStorage from "@react-native-async-storage/async-storage";
import { fetchSwipeDeck, getUserPreferences } from "./recipeService";

export const TASTE_CALIBRATION_STATE_PREFIX = "@taste_calibration_state_";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const WEEKLY_CALIBRATION_COUNT = 5;

export interface TasteCalibrationState {
  lastCalibratedAt: number | null;
  snoozedUntil: number | null;
}

function getStorageKey(userId: string): string {
  return `${TASTE_CALIBRATION_STATE_PREFIX}${userId}`;
}

export async function loadTasteCalibrationState(userId: string): Promise<TasteCalibrationState> {
  try {
    const raw = await AsyncStorage.getItem(getStorageKey(userId));
    if (!raw) return { lastCalibratedAt: null, snoozedUntil: null };
    const parsed = JSON.parse(raw);
    return {
      lastCalibratedAt: typeof parsed?.lastCalibratedAt === "number" ? parsed.lastCalibratedAt : null,
      snoozedUntil: typeof parsed?.snoozedUntil === "number" ? parsed.snoozedUntil : null,
    };
  } catch {
    return { lastCalibratedAt: null, snoozedUntil: null };
  }
}

export async function markCalibrationCompleted(userId: string): Promise<void> {
  try {
    const next: TasteCalibrationState = {
      lastCalibratedAt: Date.now(),
      snoozedUntil: null,
    };
    await AsyncStorage.setItem(getStorageKey(userId), JSON.stringify(next));
  } catch {
    // Non-blocking
  }
}

export async function snoozeCalibrationWeek(userId: string): Promise<void> {
  try {
    const current = await loadTasteCalibrationState(userId);
    const next: TasteCalibrationState = {
      ...current,
      snoozedUntil: Date.now() + SEVEN_DAYS_MS,
    };
    await AsyncStorage.setItem(getStorageKey(userId), JSON.stringify(next));
  } catch {
    // Non-blocking
  }
}

export async function getCalibrationEligibility(params: {
  userId: string;
  dietaryPreferences?: string | string[] | null;
  hardExclusions?: string[] | null;
}): Promise<{ eligible: boolean; remainingUnrated: number }> {
  const { userId, dietaryPreferences, hardExclusions } = params;
  if (!userId) return { eligible: false, remainingUnrated: 0 };

  const state = await loadTasteCalibrationState(userId);
  const now = Date.now();

  if (state.snoozedUntil && now < state.snoozedUntil) {
    return { eligible: false, remainingUnrated: 0 };
  }
  if (state.lastCalibratedAt && now - state.lastCalibratedAt < SEVEN_DAYS_MS) {
    return { eligible: false, remainingUnrated: 0 };
  }

  try {
    const [deck, prefs] = await Promise.all([
      fetchSwipeDeck(WEEKLY_CALIBRATION_COUNT + 5, undefined, {
        dietaryPreferences: dietaryPreferences ?? null,
        hardExclusions: hardExclusions ?? null,
        strictDietaryFilter: true,
      }),
      getUserPreferences(userId),
    ]);

    const swipedIds = new Set([
      ...(prefs?.liked_recipe_ids || []).map(String),
      ...(prefs?.disliked_recipe_ids || []).map(String),
    ]);
    const unrated = deck.filter(
      (r) => r.user_id !== userId && !swipedIds.has(String(r.id))
    );
    return {
      eligible: unrated.length >= WEEKLY_CALIBRATION_COUNT,
      remainingUnrated: unrated.length,
    };
  } catch {
    return { eligible: false, remainingUnrated: 0 };
  }
}
