import AsyncStorage from "@react-native-async-storage/async-storage";
import { fetchSwipeDeck, getUserPreferences } from "./recipeService";

export const TASTE_CALIBRATION_STATE_PREFIX = "@taste_calibration_state_";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const ESTABLISHED_SWIPE_THRESHOLD = 25;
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

  const [state, prefs] = await Promise.all([
    loadTasteCalibrationState(userId),
    getUserPreferences(userId).catch(() => null),
  ]);
  const now = Date.now();

  if (state.snoozedUntil && now < state.snoozedUntil) {
    return { eligible: false, remainingUnrated: 0 };
  }

  const totalSwiped = Math.max(
    prefs?.look_alike_dictionary?.totalSwiped || 0,
    (prefs?.liked_recipe_ids?.length || 0) + (prefs?.disliked_recipe_ids?.length || 0)
  );
  const cadenceMs =
    totalSwiped >= ESTABLISHED_SWIPE_THRESHOLD ? FOURTEEN_DAYS_MS : SEVEN_DAYS_MS;

  if (state.lastCalibratedAt && now - state.lastCalibratedAt < cadenceMs) {
    return { eligible: false, remainingUnrated: 0 };
  }

  try {
    const deck = await fetchSwipeDeck(WEEKLY_CALIBRATION_COUNT + 5, undefined, {
      dietaryPreferences: dietaryPreferences ?? null,
      hardExclusions: hardExclusions ?? null,
      strictDietaryFilter: true,
    });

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

type TasteBucketKey = "breakfast" | "lunch" | "dinner" | "snack";
const BUCKET_ORDER: TasteBucketKey[] = ["breakfast", "lunch", "dinner", "snack"];

function classifyRecipeBucket(recipe: {
  meal_types?: string[] | null;
  tags?: string[] | null;
}): TasteBucketKey | null {
  const tokens = [
    ...(Array.isArray(recipe.meal_types) ? recipe.meal_types : []),
    ...(Array.isArray(recipe.tags) ? recipe.tags : []),
  ].map((t) => String(t).toLowerCase().trim());

  for (const token of tokens) {
    if (token === "breakfast" || token === "breakfasts") return "breakfast";
    if (token === "lunch" || token === "lunches") return "lunch";
    if (token === "dinner" || token === "dinners") return "dinner";
    if (token === "snack" || token === "snacks") return "snack";
  }
  return null;
}

/**
 * Selects a balanced 2/2/2/2 (8-card) taste check-in deck across Breakfast, Lunch,
 * Dinner, and Snacks. If strict exclusions shrink any category below 2, remaining
 * slots are backfilled from other eligible unique recipes up to totalTarget (8).
 */
export function buildBalancedTasteDeck<
  T extends { id: string | number; meal_types?: string[] | null; tags?: string[] | null }
>(pool: T[], perCategory: number = 2): T[] {
  const totalTarget = perCategory * BUCKET_ORDER.length;
  const buckets: Record<TasteBucketKey, T[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snack: [],
  };
  const leftovers: T[] = [];
  const seenIds = new Set<string>();

  for (const item of pool) {
    const idStr = String(item.id);
    if (seenIds.has(idStr)) continue;
    seenIds.add(idStr);
    const bucket = classifyRecipeBucket(item);
    if (bucket && buckets[bucket].length < perCategory) {
      buckets[bucket].push(item);
    } else {
      leftovers.push(item);
    }
  }

  const interleaved: T[] = [];
  const pickedIds = new Set<string>();

  for (let round = 0; round < perCategory; round++) {
    for (const key of BUCKET_ORDER) {
      const candidate = buckets[key][round];
      if (candidate) {
        const idStr = String(candidate.id);
        if (!pickedIds.has(idStr)) {
          pickedIds.add(idStr);
          interleaved.push(candidate);
        }
      }
    }
  }

  for (const extra of leftovers) {
    if (interleaved.length >= totalTarget) break;
    const idStr = String(extra.id);
    if (!pickedIds.has(idStr)) {
      pickedIds.add(idStr);
      interleaved.push(extra);
    }
  }

  return interleaved.slice(0, totalTarget);
}
