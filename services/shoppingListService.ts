import AsyncStorage from "@react-native-async-storage/async-storage";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import { supabase } from "../lib/supabase";
import { ChecklistSection } from "../types/database";
import {
  enqueueOfflineMutation,
  generateClientMutationId,
  getOfflineReadCache,
  getUkTodayIsoDate,
  setOfflineReadCache,
} from "./offlineStore";
import {
  flushOfflineQueue,
  isNetworkOrTimeoutError,
  notifyOfflineQueueChanged,
} from "./offlineSyncEngine";

export const SHOPPING_RAW_STORAGE_PREFIX = "@shopping_list_raw_";
export const SHOPPING_CHECKLIST_STORAGE_PREFIX = "@shopping_list_local_cache_";
export const SHOPPING_RAW_CHECKED_STORAGE_PREFIX = "@shopping_list_raw_checked_v1_";
export const SHOPPING_OPT_HASH_STORAGE_PREFIX = "@shopping_list_opt_hash_v1_";
export const ACTIVE_SHOP_STAPLES_PREFIX = "@active_shop_staples_";
export const ACTIVE_SHOP_ADDED_RECIPES_PREFIX = "@active_shop_added_recipes_v1_";
export const SHOPPING_HISTORY_STORAGE_PREFIX = "@shopping_list_history_v1_";
export const SHOPPING_CLEARED_SIG_PREFIX = "@shopping_list_cleared_sig_";
export const SHOPPING_WEEK_START_PREFIX = "@shopping_list_week_start_";

let pendingCloudSyncTimer: ReturnType<typeof setTimeout> | null = null;

export async function getShopWeekStartDate(userId?: string): Promise<string | null> {
  if (!userId) return null;
  try {
    return await AsyncStorage.getItem(`${SHOPPING_WEEK_START_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export async function saveShopWeekStartDate(weekStartDate: string, userId?: string): Promise<void> {
  if (!userId || !weekStartDate) return;
  try {
    await AsyncStorage.setItem(`${SHOPPING_WEEK_START_PREFIX}${userId}`, weekStartDate);
  } catch {
    // Non-blocking
  }
}

export function cancelPendingShoppingListSync(): void {
  if (pendingCloudSyncTimer) {
    clearTimeout(pendingCloudSyncTimer);
    pendingCloudSyncTimer = null;
  }
}

export async function getClearedShopSignature(userId?: string): Promise<string | null> {
  if (!userId) return null;
  try {
    return await AsyncStorage.getItem(`${SHOPPING_CLEARED_SIG_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export async function saveClearedShopSignature(signature: string, userId?: string): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(`${SHOPPING_CLEARED_SIG_PREFIX}${userId}`, signature);
  } catch {
    // Non-blocking
  }
}

export async function clearClearedShopSignature(userId?: string): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.removeItem(`${SHOPPING_CLEARED_SIG_PREFIX}${userId}`);
  } catch {
    // Non-blocking
  }
}

export function computeIngredientsHash(rawIngredients: string[]): string {
  const normalized = rawIngredients
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|");
  let hash = 5381;
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(i)) | 0;
  }
  return `${rawIngredients.length}:${hash >>> 0}`;
}

export async function getLastOptimizedHash(userId?: string): Promise<string | null> {
  if (!userId) return null;
  try {
    return await AsyncStorage.getItem(`${SHOPPING_OPT_HASH_STORAGE_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export async function saveLastOptimizedHash(
  hash: string,
  userId?: string
): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(`${SHOPPING_OPT_HASH_STORAGE_PREFIX}${userId}`, hash);
  } catch {
    // Non-blocking
  }
}

export async function clearLastOptimizedHash(userId?: string): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.removeItem(`${SHOPPING_OPT_HASH_STORAGE_PREFIX}${userId}`);
  } catch {
    // Non-blocking
  }
}

function getRawStorageKey(userId: string): string {
  return `${SHOPPING_RAW_STORAGE_PREFIX}${userId}`;
}

function getChecklistStorageKey(userId: string): string {
  return `${SHOPPING_CHECKLIST_STORAGE_PREFIX}${userId}`;
}

function getStaplesStorageKey(userId: string): string {
  return `${ACTIVE_SHOP_STAPLES_PREFIX}${userId}`;
}

function getAddedRecipesStorageKey(userId: string): string {
  return `${ACTIVE_SHOP_ADDED_RECIPES_PREFIX}${userId}`;
}

export async function loadAddedRecipeIngredients(userId?: string): Promise<string[]> {
  if (!userId) return [];
  try {
    const raw = await AsyncStorage.getItem(getAddedRecipesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function saveAddedRecipeIngredients(
  ingredients: string[],
  userId?: string
): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(getAddedRecipesStorageKey(userId), JSON.stringify(ingredients));
  } catch (err) {
    console.warn("[shoppingListService] Failed to save added recipe ingredients:", err);
  }
}

export async function clearAddedRecipeIngredients(userId?: string): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.removeItem(getAddedRecipesStorageKey(userId));
  } catch (err) {
    console.warn("[shoppingListService] Failed to clear added recipe ingredients:", err);
  }
}

function getRawCheckedStorageKey(userId: string): string {
  return `${SHOPPING_RAW_CHECKED_STORAGE_PREFIX}${userId}`;
}

export async function loadManualStaples(userId?: string): Promise<string[]> {
  if (!userId) return [];
  try {
    const raw = await AsyncStorage.getItem(getStaplesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function saveManualStaples(
  staples: string[],
  userId?: string
): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(getStaplesStorageKey(userId), JSON.stringify(staples));
  } catch (err) {
    console.warn("[shoppingListService] Failed to save manual staples:", err);
  }
}

export async function loadRawCheckedState(
  userId?: string
): Promise<Record<string, boolean>> {
  if (!userId) return {};
  try {
    const val = await AsyncStorage.getItem(getRawCheckedStorageKey(userId));
    if (val) {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, boolean>;
      }
    }
  } catch (err) {
    console.warn("[shoppingListService] Failed to load raw checked state:", err);
  }
  return {};
}

export async function saveRawCheckedState(
  checkedMap: Record<string, boolean>,
  userId?: string
): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(
      getRawCheckedStorageKey(userId),
      JSON.stringify(checkedMap)
    );
  } catch (err) {
    console.warn("[shoppingListService] Failed to save raw checked state:", err);
  }
}

export async function clearRawCheckedState(userId?: string): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.removeItem(getRawCheckedStorageKey(userId));
  } catch (err) {
    console.warn("[shoppingListService] Failed to clear raw checked state:", err);
  }
}

export interface ShoppingAnalyticsSummary {
  totalItems: number;
  checkedItems: number;
  adherenceRate: number;
  lastUpdated: string | null;
  sections: ChecklistSection[];
  rawIngredients: string[];
}

/**
 * Loads the user's shopping list with an offline-first hybrid pattern:
 * 1. Reads local AsyncStorage instantly for zero-latency UI rendering.
 * 2. In the background or if online, checks Supabase 'shopping_lists' for newer cloud state.
 */
export async function loadShoppingList(userId?: string): Promise<{
  rawIngredients: string[];
  sections: ChecklistSection[];
  fromCloud: boolean;
}> {
  if (!userId) {
    return { rawIngredients: [], sections: [], fromCloud: false };
  }

  let localRaw: string[] = [];
  let localSections: ChecklistSection[] = [];

  try {
    const rawVal = await AsyncStorage.getItem(getRawStorageKey(userId));
    if (rawVal) localRaw = JSON.parse(rawVal);
    const secVal = await AsyncStorage.getItem(getChecklistStorageKey(userId));
    if (secVal) localSections = JSON.parse(secVal);
    const cached = await getOfflineReadCache<{
      rawIngredients: string[];
      sections: ChecklistSection[];
    }>(userId, "shopping_list");
    if (localRaw.length === 0 && localSections.length === 0 && cached) {
      localRaw = Array.isArray(cached.rawIngredients) ? cached.rawIngredients : [];
      localSections = Array.isArray(cached.sections) ? cached.sections : [];
    }
  } catch (err) {
    console.warn("[shoppingListService] Local read error:", err);
  }

  if (await getIsDeviceOffline()) {
    return { rawIngredients: localRaw, sections: localSections, fromCloud: false };
  }

  try {
    const { data, error } = await Promise.race([
      supabase
        .from("shopping_lists")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("shopping_lists timeout")), 6000)
      ),
    ]);

    if (!error && data) {
      const cloudSections = Array.isArray(data.sections)
        ? (data.sections as unknown as ChecklistSection[])
        : [];
      const cloudRaw = Array.isArray(data.raw_ingredients)
        ? (data.raw_ingredients as string[])
        : [];

      // If cloud has data, update local cache to mirror synced state
      if (cloudSections.length > 0 || cloudRaw.length > 0) {
        await AsyncStorage.setItem(getRawStorageKey(userId), JSON.stringify(cloudRaw));
        await AsyncStorage.setItem(
          getChecklistStorageKey(userId),
          JSON.stringify(cloudSections)
        );
        void setOfflineReadCache(userId, "shopping_list", {
          rawIngredients: cloudRaw,
          sections: cloudSections,
        });
        return {
          rawIngredients: cloudRaw,
          sections: cloudSections,
          fromCloud: true,
        };
      } else if (localSections.length > 0 || localRaw.length > 0) {
        // If local has data but cloud is empty, sync local state up to cloud
        await saveShoppingList(localRaw, localSections, userId);
      }
    }
  } catch (err) {
    console.warn("[shoppingListService] Cloud sync fallback to local:", err);
  }

  return { rawIngredients: localRaw, sections: localSections, fromCloud: false };
}

/**
 * Saves shopping list changes.
 * Updates local AsyncStorage + SQLite read cache immediately, then syncs or queues safely.
 */
export async function saveShoppingList(
  rawIngredients: string[],
  sections: ChecklistSection[],
  userId?: string
): Promise<void> {
  if (!userId) return;

  // 1. Optimistic local persistence for offline reliability
  try {
    await AsyncStorage.setItem(getRawStorageKey(userId), JSON.stringify(rawIngredients));
    await AsyncStorage.setItem(
      getChecklistStorageKey(userId),
      JSON.stringify(sections)
    );
    await setOfflineReadCache(userId, "shopping_list", {
      rawIngredients,
      sections,
    });
  } catch (err) {
    console.warn("[shoppingListService] Local save failure:", err);
  }

  // 2. Compute metrics for trainer analytics
  const allItems = sections.flatMap((sec) => sec.data || []);
  const totalItems = allItems.length;
  const checkedItems = allItems.filter((it) => it.checked).length;
  const adherenceRate = totalItems > 0 ? Number(((checkedItems / totalItems) * 100).toFixed(2)) : 0;
  const mutationId = generateClientMutationId();
  const clientUpdatedAt = new Date().toISOString();

  // 3. Debounced upsert to Supabase; enqueue in SQLite if offline/network error
  cancelPendingShoppingListSync();
  pendingCloudSyncTimer = setTimeout(() => {
    pendingCloudSyncTimer = null;
    void (async () => {
      try {
        const { error } = await supabase.from("shopping_lists").upsert(
          {
            user_id: userId,
            raw_ingredients: rawIngredients,
            sections: sections as any,
            total_items: totalItems,
            checked_items: checkedItems,
            adherence_rate: adherenceRate,
            client_mutation_id: mutationId,
            client_updated_at: clientUpdatedAt,
            updated_at: clientUpdatedAt,
          } as any,
          { onConflict: "user_id" }
        );
        if (error) {
          throw error;
        }
        void flushOfflineQueue(userId);
      } catch (err) {
        if (isNetworkOrTimeoutError(err)) {
          await enqueueOfflineMutation({
            userId,
            entityType: "shopping_list",
            operation: "upsert",
            capturedDateUk: getUkTodayIsoDate(),
            clientMutationId: mutationId,
            payload: {
              raw_ingredients: rawIngredients,
              sections,
              total_items: totalItems,
              checked_items: checkedItems,
            },
          });
          notifyOfflineQueueChanged();
        }
      }
    })();
  }, 600);
}

/**
 * Appends single-recipe ingredients to the user's manual added-recipes list and consolidates
 * into the active shopping list without resurrecting cleared Weekly Plan items.
 */
export async function appendAddedRecipeIngredients(
  newIngredients: string[],
  userId?: string
): Promise<void> {
  if (!userId || newIngredients.length === 0) return;
  const cleanNew = newIngredients.map((s) => String(s).trim()).filter(Boolean);
  if (cleanNew.length === 0) return;

  const [currentAdded, currentShop] = await Promise.all([
    loadAddedRecipeIngredients(userId),
    loadShoppingList(userId),
  ]);
  const nextAdded = [...currentAdded, ...cleanNew];
  await saveAddedRecipeIngredients(nextAdded, userId);

  const updatedRaw = [...currentShop.rawIngredients, ...cleanNew];
  const { consolidateShoppingList } = await import("../utils/ukShoppingConsolidator");
  const nextSections = consolidateShoppingList(updatedRaw);
  await saveShoppingList(updatedRaw, nextSections, userId);
}

/**
 * Appends new raw ingredients to the user's shopping list (local cache + Supabase).
 */
export async function appendRawIngredients(
  newIngredients: string[],
  userId?: string
): Promise<void> {
  return appendAddedRecipeIngredients(newIngredients, userId);
}

/**
 * Archives non-empty active shopping list to local history and clears active shop
 * both locally and on Supabase.
 */
export async function clearShoppingList(userId?: string): Promise<void> {
  if (!userId) return;
  cancelPendingShoppingListSync();

  try {
    const [rawVal, secVal] = await Promise.all([
      AsyncStorage.getItem(getRawStorageKey(userId)),
      AsyncStorage.getItem(getChecklistStorageKey(userId)),
    ]);
    const parsedRaw: string[] = rawVal ? JSON.parse(rawVal) : [];
    const parsedSections: ChecklistSection[] = secVal ? JSON.parse(secVal) : [];
    const allItems = parsedSections.flatMap((s) => s.data || []);

    if (allItems.length > 0 || parsedRaw.length > 0) {
      const historyKey = `${SHOPPING_HISTORY_STORAGE_PREFIX}${userId}`;
      const existingHistoryRaw = await AsyncStorage.getItem(historyKey);
      const existingHistory: any[] = existingHistoryRaw ? JSON.parse(existingHistoryRaw) : [];
      const totalItems = allItems.length || parsedRaw.length;
      const checkedItems = allItems.filter((i) => i.checked).length;
      const entry = {
        id: `shop_${Date.now()}`,
        created_at: new Date().toISOString(),
        raw_ingredients: parsedRaw,
        sections: parsedSections,
        total_items: totalItems,
        checked_items: checkedItems,
        adherence_rate: totalItems > 0 ? Number(((checkedItems / totalItems) * 100).toFixed(2)) : 0,
      };
      const nextHistory = [entry, ...(Array.isArray(existingHistory) ? existingHistory : [])].slice(0, 20);
      await AsyncStorage.setItem(historyKey, JSON.stringify(nextHistory));
    }

    await AsyncStorage.removeItem(getRawStorageKey(userId));
    await AsyncStorage.removeItem(getChecklistStorageKey(userId));
    await AsyncStorage.removeItem(getRawCheckedStorageKey(userId));
    await clearAddedRecipeIngredients(userId);
    await clearLastOptimizedHash(userId);
    await setOfflineReadCache(userId, "shopping_list", {
      rawIngredients: [],
      sections: [],
    });
  } catch (err) {
    console.warn("[shoppingListService] Local clear/archive error:", err);
  }

  try {
    await supabase.from("shopping_lists").delete().eq("user_id", userId);
  } catch (err) {
    console.warn("[shoppingListService] Cloud delete error:", err);
  }
}

/**
 * Trainer Analytics: Retrieves a client's shopping list and procurement adherence.
 */
export async function fetchClientShoppingList(
  clientId: string
): Promise<ShoppingAnalyticsSummary | null> {
  try {
    const { data, error } = await supabase
      .from("shopping_lists")
      .select("*")
      .eq("user_id", clientId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const sections = Array.isArray(data.sections) ? (data.sections as unknown as ChecklistSection[]) : [];
    const raw = Array.isArray(data.raw_ingredients) ? (data.raw_ingredients as string[]) : [];

    return {
      totalItems: Number(data.total_items) || 0,
      checkedItems: Number(data.checked_items) || 0,
      adherenceRate: Number(data.adherence_rate) || 0,
      lastUpdated: data.updated_at || null,
      sections,
      rawIngredients: raw,
    };
  } catch (err) {
    console.error("[shoppingListService] fetchClientShoppingList error:", err);
    return null;
  }
}
