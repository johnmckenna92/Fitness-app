import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../lib/supabase";
import { Recipe } from "../types/database";

export const BOOKMARKS_STORAGE_PREFIX = "@bookmarked_recipes_";
const inFlightToggles = new Set<string>();

function getBookmarksKey(userId: string): string {
  return `${BOOKMARKS_STORAGE_PREFIX}${userId}`;
}

function dedupeRecipesById(items: Recipe[]): Recipe[] {
  const seen = new Set<string>();
  const unique: Recipe[] = [];
  for (const r of items) {
    if (!r || r.id === undefined || r.id === null) continue;
    const idStr = String(r.id);
    if (seen.has(idStr)) continue;
    seen.add(idStr);
    unique.push(r);
  }
  return unique;
}

export async function loadBookmarkedRecipes(userId?: string): Promise<Recipe[]> {
  if (!userId) return [];

  let localBookmarks: Recipe[] = [];
  try {
    const raw = await AsyncStorage.getItem(getBookmarksKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localBookmarks = dedupeRecipesById(parsed as Recipe[]);
        if (localBookmarks.length !== parsed.length) {
          await AsyncStorage.setItem(getBookmarksKey(userId), JSON.stringify(localBookmarks));
        }
      }
    }
  } catch (err) {
    console.warn("[bookmarkService] Local read error:", err);
  }

  // Background check against Supabase recipe_bookmarks to reconcile deletions/additions
  try {
    const { data, error } = await (supabase as any)
      .from("recipe_bookmarks")
      .select("recipe_id")
      .eq("user_id", userId);

    if (!error && Array.isArray(data)) {
      const cloudIds = new Set(data.map((row: any) => String(row.recipe_id)));
      if (cloudIds.size === 0 && localBookmarks.length > 0) {
        // Keep local cache if cloud table hasn't been synced yet
        return localBookmarks;
      }
      if (localBookmarks.length > 0) {
        const filtered = dedupeRecipesById(
          localBookmarks.filter((r) => cloudIds.has(String(r.id)))
        );
        if (filtered.length !== localBookmarks.length) {
          await AsyncStorage.setItem(getBookmarksKey(userId), JSON.stringify(filtered));
          return filtered;
        }
      }
    }
  } catch (err) {
    console.warn("[bookmarkService] Cloud sync skipped:", err);
  }

  return localBookmarks;
}

export async function toggleBookmark(
  userId: string,
  recipe: Recipe
): Promise<{ bookmarked: boolean; recipes: Recipe[] }> {
  const recipeIdStr = String(recipe.id);
  const lockKey = `${userId}:${recipeIdStr}`;
  if (inFlightToggles.has(lockKey)) {
    const current = await loadBookmarkedRecipes(userId);
    return {
      bookmarked: current.some((r) => String(r.id) === recipeIdStr),
      recipes: current,
    };
  }

  inFlightToggles.add(lockKey);
  try {
    const existing = await loadBookmarkedRecipes(userId);
    const exists = existing.some((r) => String(r.id) === recipeIdStr);

    const nextRecipes = dedupeRecipesById(
      exists
        ? existing.filter((r) => String(r.id) !== recipeIdStr)
        : [recipe, ...existing]
    );

    try {
      await AsyncStorage.setItem(getBookmarksKey(userId), JSON.stringify(nextRecipes));
    } catch (err) {
      console.warn("[bookmarkService] Local save error:", err);
    }

    try {
      if (exists) {
        await (supabase as any)
          .from("recipe_bookmarks")
          .delete()
          .eq("user_id", userId)
          .eq("recipe_id", recipeIdStr);
      } else {
        await (supabase as any).from("recipe_bookmarks").upsert(
          {
            user_id: userId,
            recipe_id: recipeIdStr,
          },
          { onConflict: "user_id,recipe_id" }
        );
      }
    } catch (err) {
      console.warn("[bookmarkService] Cloud toggle skipped:", err);
    }

    return { bookmarked: !exists, recipes: nextRecipes };
  } finally {
    inFlightToggles.delete(lockKey);
  }
}
