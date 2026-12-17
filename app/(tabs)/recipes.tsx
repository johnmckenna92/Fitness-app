import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { CustomAlert } from "../../components/CustomAlert";
import { EmptyState } from "../../components/EmptyState";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import {
  getCalibrationEligibility,
  snoozeCalibrationWeek,
} from "../../services/tasteCalibrationService";
import {
  RecipeCatalogSkeleton,
  RecipeSwipeSkeleton,
} from "../../components/RecipeCatalogSkeleton";
import { RecipeCatalog } from "../../components/RecipeCatalog";
import { FilterState, RecipeFiltersModal } from "../../components/RecipeFiltersModal";
import { RecipeSwipeDeck } from "../../components/RecipeSwipeDeck";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  RecipeSortOptions,
  fetchRecipesCatalog,
  fetchSwipeDeck,
  getCachedRecipes,
  getUserPreferences,
  invalidateRecipeCache,
  matchesRecipeFilter,
  recordRecipeSwipe,
  setCachedRecipes,
  warmRecipeCache,
} from "../../services/recipeService";
import { AddToPlannerSheet } from "../../components/planner/AddToPlannerSheet";
import { addMealsToPlanner, getWeekStartDate } from "../../services/mealPlannerService";
import { getMacrosPerServing } from "../../utils/formatters";
import { loadBookmarkedRecipes, toggleBookmark } from "../../services/bookmarkService";
import {
  SwipeLimitStatus,
  getDailySwipeStatus,
  recordDailySwipe,
} from "../../services/subscriptionService";
import { MealType, Recipe, UnifiedRecipe, UserPreferences } from "../../types/database";

function getWeekKey(): string {
  const d = new Date();
  const year = d.getFullYear();
  const startOfYear = new Date(year, 0, 1);
  const days = Math.floor((d.getTime() - startOfYear.getTime()) / (24 * 60 * 60 * 1000));
  const week = Math.ceil((days + startOfYear.getDay() + 1) / 7);
  return `${year}-W${week}`;
}

type ViewMode = "catalog" | "swipe" | "saved";

const FILTER_CHIPS = [
  { id: "fewest_ingredients", label: "Fewest Ingredients", group: "sort", value: "fewest_ingredients" },
  { id: "under_30_mins", label: "Under 30 Mins", group: "sort", value: "under_30_mins" },
  { id: "highest_protein", label: "Highest Protein", group: "sort", value: "highest_protein" },
  { id: "chicken", label: "Chicken", group: "protein", value: "chicken" },
  { id: "beef", label: "Beef", group: "protein", value: "beef" },
  { id: "fish", label: "Fish", group: "protein", value: "fish" },
  { id: "plant-based", label: "Plant-Based", group: "protein", value: "plant-based" },
  { id: "breakfast", label: "Breakfast", group: "mealType", value: "breakfast" },
  { id: "lunch", label: "Lunch", group: "mealType", value: "lunch" },
  { id: "dinner", label: "Dinner", group: "mealType", value: "dinner" },
  { id: "snack", label: "Snack", group: "mealType", value: "snack" },
] as const;

export default function RecipesCatalogScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode?: string }>();
  const { colors, isDark } = useTheme();
  const activeAccentTextColor = isDark ? colors.background : colors.text;
  const [mode, setMode] = useState<ViewMode>(
    params.mode === "swipe" ? "swipe" : params.mode === "saved" ? "saved" : "catalog"
  );
  const [prevModeParam, setPrevModeParam] = useState(params.mode);
  if (params.mode !== prevModeParam) {
    setPrevModeParam(params.mode);
    if (params.mode === "swipe" || params.mode === "saved" || params.mode === "catalog") {
      setMode(params.mode);
    }
  }

  // Catalog State
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isImportMenuOpen, setIsImportMenuOpen] = useState(false);
  const [filters, setFilters] = useState<FilterState>({
    mealType: null,
    protein: null,
    sortBy: "recommended",
    dietaryPreference: null,
  });
  const catalogPoolRef = useRef<Recipe[]>([]);

  // Bookmarks State
  const [bookmarkedRecipes, setBookmarkedRecipes] = useState<Recipe[]>([]);

  // Swipe Protocol State
  const [deck, setDeck] = useState<UnifiedRecipe[]>([]);
  const [isDeckLoading, setIsDeckLoading] = useState(false);
  const [userPrefs, setUserPrefs] = useState<UserPreferences | null>(null);

  const { profile, refreshProfile } = useAuth();
  const {
    tier,
    limits: tierLimits,
    hasProAccess,
    isActiveTrainerLinked,
    getLimitReachedMessage,
    shouldShowPaywall,
  } = useEntitlements();
  const { effectiveTargets: dailyTargets } = useDailyBlueprint();
  const dietaryPreferences = profile?.dietary_preferences ?? null;
  const hardExclusions = profile?.hard_exclusions ?? null;
  const dietaryKey = JSON.stringify(dietaryPreferences ?? null);
  const exclusionsKey = JSON.stringify(hardExclusions ?? null);
  const mealsPerDay = profile?.meals_per_day || 3;

  useEffect(() => {
    catalogPoolRef.current = [];
  }, [dietaryKey, exclusionsKey]);

  const buildSortOptions = useCallback(
    (prefs: UserPreferences | null, overrideDietary?: string | null): RecipeSortOptions => ({
      preferences: prefs,
      macroGoals: {
        targetCalories: dailyTargets.calories,
        targetProtein: dailyTargets.protein,
        targetCarbs: dailyTargets.carbs,
        targetFats: dailyTargets.fats,
        mealsPerDay,
      },
      dietaryPreferences: overrideDietary || dietaryPreferences || null,
      hardExclusions,
      isPro: hasProAccess,
      strictDietaryFilter: true,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      dailyTargets.calories,
      dailyTargets.protein,
      dailyTargets.carbs,
      dailyTargets.fats,
      dietaryKey,
      exclusionsKey,
      hasProAccess,
      mealsPerDay,
    ]
  );

  const isFetchingMoreRef = useRef(false);
  const isLoadingRef = useRef(false);
  const hasAttemptedDeckLoadRef = useRef(false);
  const refillInFlightRef = useRef(false);
  const deckExhaustedRef = useRef(false);
  const sessionSwipedIdsRef = useRef<Set<string>>(new Set());
  const catalogRequestIdRef = useRef(0);

  // Subscription & Daily Swipe Limit State
  const [swipeStatus, setSwipeStatus] = useState<SwipeLimitStatus | null>(null);
  const [isLimitReached, setIsLimitReached] = useState(false);

  // Custom Alert State (Zero native OS alerts)
  const [alert, setAlert] = useState({ visible: false, title: "", message: "" });
  const [showTasteCta, setShowTasteCta] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!profile?.id) {
        setShowTasteCta(false);
        setBookmarkedRecipes([]);
        return;
      }
      void getCalibrationEligibility({
        userId: profile.id,
        dietaryPreferences: profile.dietary_preferences,
        hardExclusions: profile.hard_exclusions,
      }).then(({ eligible }) => {
        setShowTasteCta(eligible);
      });
      void loadBookmarkedRecipes(profile.id).then(setBookmarkedRecipes);
    }, [profile])
  );

  const bookmarkedIds = useMemo(
    () => new Set(bookmarkedRecipes.map((r) => String(r.id))),
    [bookmarkedRecipes]
  );

  const handleToggleBookmark = useCallback(
    async (recipe: Recipe) => {
      if (!profile?.id) return;
      const res = await toggleBookmark(profile.id, recipe);
      setBookmarkedRecipes(res.recipes);
    },
    [profile]
  );

  // 1. Hydrate Catalog (24h lazy local cache for instant default feed)
  const loadCatalog = useCallback(
    async (targetPage: number, currentFilters: FilterState, isRefresh = false) => {
      const requestId = ++catalogRequestIdRef.current;
      const isReset = targetPage === 0;
      const isDefaultFeed =
        !currentFilters.mealType &&
        !currentFilters.protein &&
        currentFilters.sortBy === "recommended" &&
        !currentFilters.dietaryPreference;

      if (isReset && !isRefresh && isDefaultFeed && profile?.id) {
        const cached = await getCachedRecipes(profile.id);
        if (requestId !== catalogRequestIdRef.current) return;
        if (cached && cached.length > 0) {
          catalogPoolRef.current = cached;
          setRecipes(cached);
          setPage(0);
          setHasMore(cached.length >= 150);
          setCatalogError(null);
          setIsLoading(false);
          isLoadingRef.current = false;
          return;
        }
      }

      if (isReset) {
        if (!isRefresh) {
          setIsLoading(true);
          isLoadingRef.current = true;
        }
      } else {
        setIsFetchingMore(true);
        isFetchingMoreRef.current = true;
      }

      try {
        const prefs = await getUserPreferences(profile?.id);
        if (requestId !== catalogRequestIdRef.current) return;
        setUserPrefs(prefs);
        const sortOptions = buildSortOptions(prefs, currentFilters.dietaryPreference || null);

        const result = await fetchRecipesCatalog({
          mealType: currentFilters.mealType,
          protein: currentFilters.protein,
          sortBy: currentFilters.sortBy,
          page: targetPage,
          pageSize: 150,
          sortOptions,
        });

        if (requestId !== catalogRequestIdRef.current) return;

        if (result.error) {
          setCatalogError(result.error);
          setAlert({
            visible: true,
            title: "CATALOG RETRIEVAL NOTICE",
            message: result.error,
          });
        } else {
          setCatalogError(null);
        }

        const dedupeList = (items: Recipe[]) => {
          const map = new Map<string, Recipe>();
          for (const item of items) {
            map.set(String(item.id), item);
          }
          return Array.from(map.values());
        };

        if (isReset) {
          const uniqueData = dedupeList(result.data);
          setRecipes(uniqueData);
          setPage(0);
          if (uniqueData.length > 0) {
            const existingMap = new Map(catalogPoolRef.current.map((r) => [String(r.id), r]));
            for (const r of uniqueData) existingMap.set(String(r.id), r);
            catalogPoolRef.current = Array.from(existingMap.values());
          }
          if (isDefaultFeed && !result.error && uniqueData.length > 0 && profile?.id) {
            await setCachedRecipes(profile.id, uniqueData);
          }
          setHasMore(result.hasMore);
        } else {
          let addedCount = 0;
          setRecipes((prev) => {
            const existingMap = new Map(prev.map((r) => [String(r.id), r]));
            const beforeSize = existingMap.size;
            for (const r of result.data) {
              if (!existingMap.has(String(r.id))) {
                existingMap.set(String(r.id), r);
              }
            }
            addedCount = existingMap.size - beforeSize;
            return Array.from(existingMap.values());
          });
          setHasMore(result.hasMore && addedCount > 0);
        }
      } catch (error) {
        if (requestId === catalogRequestIdRef.current) {
          console.error('[Profile Fetch Error]:', error);
          setIsLoading(false);
        }
      } finally {
        if (requestId === catalogRequestIdRef.current) {
          setIsLoading(false);
          setIsFetchingMore(false);
          isLoadingRef.current = false;
          isFetchingMoreRef.current = false;
        }
      }
    },
    [buildSortOptions, profile]
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await loadCatalog(0, filters, true);
    } finally {
      setIsRefreshing(false);
    }
  }, [loadCatalog, filters]);

  // Debounced catalog refresh on filter changes (prevents network flooding)
  useEffect(() => {
    const handler = setTimeout(() => {
      setPage(0);
      void loadCatalog(0, filters);
    }, 250);
    return () => clearTimeout(handler);
  }, [filters, loadCatalog]);

  // 2. Hydrate Swipe Deck & Preferences (exclude user-owned & already swiped)
  const filterUniqueDeck = useCallback(
    (items: UnifiedRecipe[], prefs: UserPreferences | null) => {
      const swipedIds = new Set([
        ...(prefs?.liked_recipe_ids || []).map(String),
        ...(prefs?.disliked_recipe_ids || []).map(String),
      ]);
      const seen = new Set<string>();
      return items.filter((r) => {
        const idStr = String(r.id);
        if (seen.has(idStr)) return false;
        seen.add(idStr);
        if (profile?.id && r.user_id === profile.id) return false;
        if (swipedIds.has(idStr)) return false;
        return true;
      });
    },
    [profile]
  );

  const loadDeck = useCallback(async () => {
    setIsDeckLoading(true);
    deckExhaustedRef.current = false;
    try {
      const prefs = await getUserPreferences(profile?.id);
      setUserPrefs(prefs);
      const sortOptions = buildSortOptions(prefs);
      const excludeIds = Array.from(sessionSwipedIdsRef.current);

      const fetchedDeck = await fetchSwipeDeck(
        30,
        {
          targetCalories: dailyTargets.calories,
          targetProtein: dailyTargets.protein,
          targetCarbs: dailyTargets.carbs,
          targetFats: dailyTargets.fats,
          mealsPerDay: profile?.meals_per_day || 3,
        },
        sortOptions,
        excludeIds
      );
      const filtered = filterUniqueDeck(fetchedDeck, prefs).filter(
        (r) => !sessionSwipedIdsRef.current.has(String(r.id))
      );
      if (filtered.length === 0) {
        deckExhaustedRef.current = true;
      }
      setDeck(filtered);
    } catch (error) {
      console.error('[Profile Fetch Error]:', error);
      setIsLoading(false);
      setIsDeckLoading(false);
    } finally {
      setIsDeckLoading(false);
    }
  }, [buildSortOptions, dailyTargets, profile, filterUniqueDeck]);

  useEffect(() => {
    if (mode === "swipe" && deck.length === 0 && !isDeckLoading && !hasAttemptedDeckLoadRef.current) {
      hasAttemptedDeckLoadRef.current = true;
      loadDeck();
    }
  }, [mode, deck.length, isDeckLoading, loadDeck]);

  const handleEndReached = useCallback(() => {
    if (isFetchingMoreRef.current || isLoadingRef.current || !hasMore) {
      return;
    }
    const nextPage = page + 1;
    setPage(nextPage);
    loadCatalog(nextPage, filters);
  }, [hasMore, page, filters, loadCatalog]);

  const refreshSwipeLimit = useCallback(async () => {
    try {
      const status = await getDailySwipeStatus(profile?.id, tier, profile?.trainer_id);
      setSwipeStatus(status);
      setIsLimitReached(!status.allowed);
    } catch (error) {
      console.error('[Profile Fetch Error]:', error);
      setIsLoading(false);
      setIsDeckLoading(false);
    }
  }, [profile, tier]);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (mode === "swipe") {
      refreshSwipeLimit();
    }
  }, [mode, refreshSwipeLimit]);

  const checkAndIncrementWeeklyRecipes = async (recipeId: number | string): Promise<boolean> => {
    if (tierLimits.maxShoppingListWeekly === Infinity) return true;
    const numId = Number(recipeId) || 0;
    const userKeyPrefix = profile?.id ? `${profile.id}_` : "anon_";
    const key = `@weekly_recipes_added_${userKeyPrefix}${getWeekKey()}`;
    const raw = await AsyncStorage.getItem(key);
    const addedIds: number[] = raw ? JSON.parse(raw) : [];
    if (addedIds.includes(numId)) {
      return true;
    }
    if (addedIds.length >= tierLimits.maxShoppingListWeekly) {
      setAlert({
        visible: true,
        title: "TIER LIMIT REACHED",
        message: getLimitReachedMessage("recipes", tierLimits.maxShoppingListWeekly),
      });
      return false;
    }
    await AsyncStorage.setItem(key, JSON.stringify([...addedIds, numId]));
    return true;
  };

  const handleSwipeAction = async (
    recipe: Recipe | UnifiedRecipe,
    action: "like" | "dislike"
  ) => {
    if (swipeStatus && !swipeStatus.allowed) {
      setIsLimitReached(true);
      return;
    }
    const status = await recordDailySwipe(profile?.id, tier, profile?.trainer_id);
    setSwipeStatus(status);
    if (status.limit === 0) {
      setIsLimitReached(true);
      return;
    }

    sessionSwipedIdsRef.current.add(String(recipe.id));
    setDeck((prev) => prev.filter((r) => String(r.id) !== String(recipe.id)));
    const updated = await recordRecipeSwipe(recipe, action);
    setUserPrefs(updated);

    if (status.swipesToday === 5 && profile?.id) {
      await invalidateRecipeCache(profile.id);
      void warmRecipeCache(profile.id, buildSortOptions(updated)).then((fresh) => {
        if (fresh.length > 0 && !filters.mealType && !filters.protein && filters.sortBy === "recommended") {
          setRecipes(fresh);
        }
      });
    }

    if (status.remaining <= 0) {
      setIsLimitReached(true);
    } else if (deck.length <= 5 && !refillInFlightRef.current && !deckExhaustedRef.current) {
      refillInFlightRef.current = true;
      try {
        const excludeIds = Array.from(
          new Set([
            ...deck.map((r) => String(r.id)),
            ...Array.from(sessionSwipedIdsRef.current),
          ])
        );
        const more = await fetchSwipeDeck(
          25,
          {
            targetCalories: dailyTargets.calories,
            targetProtein: dailyTargets.protein,
            targetCarbs: dailyTargets.carbs,
            targetFats: dailyTargets.fats,
            mealsPerDay: profile?.meals_per_day || 3,
          },
          buildSortOptions(updated),
          excludeIds
        );
        const freshCandidates = filterUniqueDeck(more, updated).filter(
          (item) => !sessionSwipedIdsRef.current.has(String(item.id))
        );
        if (freshCandidates.length === 0) {
          deckExhaustedRef.current = true;
        }
        setDeck((prev) => {
          const existingIds = new Set(prev.map((p) => String(p.id)));
          const freshUnique = freshCandidates.filter(
            (item) => !existingIds.has(String(item.id))
          );
          return [...prev, ...freshUnique];
        });
      } finally {
        refillInFlightRef.current = false;
      }
    }
  };

  const handleSwipeRight = (recipe: Recipe | UnifiedRecipe) => handleSwipeAction(recipe, "like");
  const handleSwipeLeft = (recipe: Recipe | UnifiedRecipe) => handleSwipeAction(recipe, "dislike");

  const handleUpgrade = () => {
    if (isActiveTrainerLinked) return;
    router.push("/subscription" as any);
  };

  const [plannerTargetRecipe, setPlannerTargetRecipe] = useState<Recipe | null>(null);

  const handleAddToProtocol = (recipe: Recipe | UnifiedRecipe) => {
    setPlannerTargetRecipe(recipe as Recipe);
  };

  const handleConfirmAddToPlanner = async ({
    dayIndices,
    mealType,
    slotId,
    slotLabel,
    servings,
  }: {
    dayIndices: number[];
    mealType: MealType;
    slotId?: string | null;
    slotLabel?: string | null;
    servings: number;
  }) => {
    const recipe = plannerTargetRecipe;
    if (!recipe || !profile?.id || dayIndices.length === 0) return;
    try {
      const allowed = await checkAndIncrementWeeklyRecipes(recipe.id);
      if (!allowed) {
        setPlannerTargetRecipe(null);
        return;
      }

      const title = recipe.title || recipe.name || "Meal";
      const macros = getMacrosPerServing(recipe);
      const rawIngs: string[] =
        recipe.ingredients && recipe.ingredients.length > 0
          ? recipe.ingredients
          : [`${title} ingredients`];

      await addMealsToPlanner(
        profile.id,
        getWeekStartDate(),
        dayIndices.map((dayIndex) => ({
          recipeId: String(recipe.id),
          title,
          dayIndex,
          mealType,
          slotId: slotId ?? null,
          slotLabel: slotLabel ?? null,
          servings,
          calories: macros.calories,
          protein: macros.protein,
          carbs: macros.carbs,
          fats: macros.fats,
          ingredients: rawIngs,
          image_url: recipe.images?.[0] || recipe.image_url || null,
        }))
      );

      setPlannerTargetRecipe(null);
      triggerSaveTick();
    } catch {
      Toast.show({
        type: "error",
        text1: "Planner Error",
        text2: "Failed to add recipe to weekly planner.",
      });
    }
  };

  const isRateLimited =
    catalogError === "429 Too Many Requests" ||
    catalogError?.includes("429") ||
    catalogError?.toLowerCase().includes("too many requests");

  const emptyTitle = catalogError ? "Connection Error" : "No Meals Found";
  const emptySubtext = isRateLimited
    ? "Refreshing too quickly. Please wait a moment."
    : "Pull down to refresh or check back soon.";
  const emptyIcon = catalogError ? ("ServerCrash" as const) : ("SearchX" as const);

  return (
    <View style={[s.c, { paddingTop: insets.top, backgroundColor: colors.background }]}>
      <View style={[s.h, { borderBottomColor: colors.borderSubtle, backgroundColor: colors.surface }]}>
        <View style={[s.modeToggle, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
          {(
            [
              { id: "catalog", label: "Discover" },
              { id: "swipe", label: "Swipe" },
              { id: "saved", label: "Saved" },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[s.modeBtn, { flex: 1, minWidth: 0, paddingHorizontal: 8 }, active && { backgroundColor: colors.primary }]}
                onPress={() => {
                  setMode(tab.id);
                }}
              >
                <Text style={[s.modeText, { color: active ? activeAccentTextColor : colors.textSecondary }]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={[s.headerActions, { marginLeft: 8 }]}>
          <TouchableOpacity
            style={[s.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => router.push("/dietary-allergens" as any)}
            accessibilityLabel="Dietary Preferences"
            accessibilityRole="button"
          >
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10 }]}
            onPress={() => setIsImportMenuOpen(true)}
            accessibilityLabel="Import Recipe"
            accessibilityRole="button"
          >
            <Ionicons name="add" size={16} color={colors.primary} />
            <Text style={{ fontSize: 11, fontWeight: "800", color: colors.text }}>Import</Text>
          </TouchableOpacity>

          {mode === "catalog" && (
            <TouchableOpacity
              style={[s.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
              onPress={() => setIsFilterOpen(true)}
              accessibilityLabel="Filter Recipes"
            >
              <Ionicons name="filter-outline" size={16} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {showTasteCta && (
        <View
          style={[
            s.tasteCtaBar,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.borderSubtle,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push("/(onboarding)/taste-profile?mode=weekly" as any)}
            style={s.tasteCtaLeft}
          >
            <View style={[s.tasteCtaIcon, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name="flame-outline" size={15} color={colors.primaryText} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[s.tasteCtaTitle, { color: colors.text }]} numberOfLines={1}>
                Weekly Taste Check-In
              </AppText>
              <AppText style={[s.tasteCtaSub, { color: colors.textSecondary }]} numberOfLines={1}>
                5 quick swipes to refine your recommendations
              </AppText>
            </View>
          </TouchableOpacity>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <TouchableOpacity
              onPress={() => {
                setShowTasteCta(false);
                if (profile?.id) void snoozeCalibrationWeek(profile.id);
              }}
              style={{ paddingHorizontal: 8, paddingVertical: 6 }}
            >
              <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.textMuted }}>Later</AppText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push("/(onboarding)/taste-profile?mode=weekly" as any)}
              style={[s.tasteCtaPill, { backgroundColor: colors.primary }]}
            >
              <AppText style={[s.tasteCtaPillText, { color: colors.onPrimary }]}>Start (5)</AppText>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {mode === "swipe" && (
        <View style={s.swipeContainer}>
          <View style={[s.prefBar, { backgroundColor: colors.surface, borderBottomColor: colors.borderSubtle }]}>
            <View style={s.prefInfo}>
              <Ionicons name="flame" size={14} color={colors.primary} />
              <Text style={[s.prefText, { color: colors.textSecondary }]}>
                {userPrefs?.look_alike_dictionary?.totalSwiped || 0} swiped • Avg{" "}
                {userPrefs?.look_alike_dictionary?.avgProtein || 0}g protein
              </Text>
            </View>
            {swipeStatus && swipeStatus.limit > 0 && (
              <View style={[s.quotaBadge, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                <Text style={[s.quotaText, { color: colors.textSecondary }]}>
                  {swipeStatus.remaining} / {swipeStatus.limit} left today
                </Text>
              </View>
            )}
            <TouchableOpacity onPress={loadDeck} style={s.refreshBtn}>
              <Ionicons name="refresh" size={14} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {isDeckLoading ? (
            <RecipeSwipeSkeleton />
          ) : isLimitReached ? (
            swipeStatus && swipeStatus.swipesToday >= 5 ? (
              <View style={s.paywallContainer}>
                <View
                  style={[
                    s.paywallIconCircle,
                    { backgroundColor: colors.primary + "18", borderColor: colors.primary },
                  ]}
                >
                  <Ionicons name="checkmark-circle" size={34} color={colors.primary} />
                </View>
                <Text style={[s.paywallTitle, { color: colors.text }]}>
                  Daily Taste Calibration Complete (5/5)
                </Text>
                <Text style={[s.paywallSub, { color: colors.textSecondary }]}>
                  Your recipe feed has been refreshed with today&apos;s taste preferences. Come back tomorrow for 5 more calibration swipes.
                </Text>
                <TouchableOpacity
                  style={[s.reloadDeckBtn, { backgroundColor: colors.primary }]}
                  onPress={() => setMode("catalog")}
                  activeOpacity={0.8}
                >
                  <Ionicons name="grid-outline" size={16} color={activeAccentTextColor} />
                  <Text style={[s.reloadDeckText, { color: activeAccentTextColor }]}>
                    VIEW CALIBRATED FEED
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
            <View style={s.paywallContainer}>
              <View
                style={[
                  s.paywallIconCircle,
                  { backgroundColor: colors.primary + "18", borderColor: colors.primary },
                ]}
              >
                <Ionicons name="lock-closed" size={32} color={colors.primary} />
              </View>
              <Text style={[s.paywallTitle, { color: colors.text }]}>Daily Limit Reached</Text>
              <Text style={[s.paywallSub, { color: colors.textSecondary }]}>
                {getLimitReachedMessage("swipes")}
              </Text>

              {shouldShowPaywall() && !isActiveTrainerLinked && (
                <View style={s.paywallActions}>
                  {tier !== "pro" && (
                    <TouchableOpacity
                      style={[s.upgradeProBtn, { backgroundColor: colors.primary, shadowColor: colors.primary }]}
                      onPress={handleUpgrade}
                      activeOpacity={0.8}
                    >
                      <View style={s.btnContentRow}>
                        <Text style={s.upgradeProBtnText}>Upgrade to Pro</Text>
                        <Text style={s.btnSubText}>20 Daily Swipes • Unlimited Recipes</Text>
                      </View>
                      <Ionicons name="arrow-forward" size={18} color={colors.background} />
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={s.viewPlansBtn}
                    onPress={() => router.push("/subscription" as any)}
                    activeOpacity={0.7}
                  >
                    <Text style={s.viewPlansText}>View Full Plan Pricing & Features</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
            )
          ) : deck.length === 0 ? (
            <ScrollView
              contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
              refreshControl={
                <RefreshControl
                  refreshing={isDeckLoading}
                  onRefresh={loadDeck}
                  tintColor={colors.tint || colors.primary}
                  colors={[colors.tint || colors.primary]}
                />
              }
            >
              <EmptyState
                icon="SearchX"
                title="You're all caught up"
                subtext="You've reviewed all available recipes for now. Refresh to check for more."
                buttonText="Refresh Recipes"
                onRetry={loadDeck}
              />
            </ScrollView>
          ) : (
            <View style={s.deckArea}>
              <RecipeSwipeDeck
                recipes={deck}
                onSwipeRight={handleSwipeRight}
                onSwipeLeft={handleSwipeLeft}
                onAddToProtocol={handleAddToProtocol}
                onDeckEmpty={loadDeck}
              />
            </View>
          )}
        </View>
      )}

      {(mode === "catalog" || mode === "saved") && (
        <>
          {mode === "catalog" && (
            <View style={[s.chipBarContainer, { backgroundColor: colors.surface, borderBottomColor: colors.borderSubtle }]}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={s.chipScrollContent}
              >
                {FILTER_CHIPS.map((chip) => {
                  const isActive =
                    chip.group === "protein"
                      ? filters.protein === chip.value
                      : chip.group === "mealType"
                      ? filters.mealType === chip.value
                      : filters.sortBy === chip.value;

                  return (
                    <TouchableOpacity
                      key={chip.id}
                      style={[
                        s.filterChip,
                        { backgroundColor: colors.card, borderColor: colors.cardBorder },
                        isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                      ]}
                      activeOpacity={0.7}
                      onPress={() => {
                        if (chip.group === "protein") {
                          setFilters((prev) => ({
                            ...prev,
                            protein: prev.protein === chip.value ? null : chip.value,
                          }));
                        } else if (chip.group === "mealType") {
                          setFilters((prev) => ({
                            ...prev,
                            mealType: prev.mealType === chip.value ? null : chip.value,
                          }));
                        } else {
                          setFilters((prev) => ({
                            ...prev,
                            sortBy: prev.sortBy === chip.value ? "recommended" : (chip.value as FilterState["sortBy"]),
                          }));
                        }
                      }}
                    >
                      <Text
                        style={[
                          s.filterChipText,
                          { color: colors.textSecondary },
                          isActive && { color: activeAccentTextColor, fontWeight: "800" },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {isLoading && mode === "catalog" ? (
            <RecipeCatalogSkeleton count={8} />
          ) : (
            <RecipeCatalog
              recipes={mode === "saved" ? bookmarkedRecipes : recipes}
              onAddToProtocol={handleAddToProtocol}
              bookmarkedIds={bookmarkedIds}
              onToggleBookmark={handleToggleBookmark}
              onEndReached={mode === "saved" ? undefined : handleEndReached}
              isFetchingMore={mode === "catalog" && isFetchingMore}
              refreshing={mode === "catalog" && isRefreshing}
              onRefresh={mode === "saved" ? undefined : handleRefresh}
              ListEmptyComponent={
                mode === "saved" ? (
                  <EmptyState
                    icon="SearchX"
                    title="No Saved Recipes Yet"
                    subtext="Tap the bookmark icon on any recipe to save it here for instant offline access."
                    buttonText="BROWSE RECIPES"
                    onRetry={() => {
                      setMode("catalog");
                    }}
                  />
                ) : (
                  <EmptyState
                    icon={emptyIcon}
                    title={emptyTitle}
                    subtext={emptySubtext}
                    onRetry={handleRefresh}
                  />
                )
              }
            />
          )}
        </>
      )}

      <RecipeFiltersModal
        visible={isFilterOpen}
        filters={filters}
        onClose={() => setIsFilterOpen(false)}
        onApply={(f) => setFilters(f)}
        onReset={() =>
          setFilters({ mealType: null, protein: null, sortBy: "recommended", dietaryPreference: null })
        }
        getMatchingCount={(candidate) => {
          const pool = catalogPoolRef.current.length > 0 ? catalogPoolRef.current : recipes;
          return pool.filter((r) => matchesRecipeFilter(r, candidate)).length;
        }}
      />

      {/* Import Recipe Bottom Sheet */}
      <BottomSheetModal
        visible={isImportMenuOpen}
        onClose={() => setIsImportMenuOpen(false)}
      >
        <View
          style={[
            s.importModalCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              borderBottomLeftRadius: 0,
              borderBottomRightRadius: 0,
              borderBottomWidth: 0,
              maxWidth: undefined,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={s.importModalHeader}>
            <Text style={[s.importModalTitle, { color: colors.text }]}>Add or Import Recipe</Text>
            <TouchableOpacity onPress={() => setIsImportMenuOpen(false)}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[s.importOptionRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => {
              setIsImportMenuOpen(false);
              router.push("/recipe/import-url" as any);
            }}
            activeOpacity={0.7}
          >
            <View style={[s.importOptionIcon, { backgroundColor: colors.primaryLight + "25" }]}>
              <Ionicons name="globe-outline" size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.importOptionTitle, { color: colors.text }]}>Extract from Web URL</Text>
              <Text style={[s.importOptionSub, { color: colors.textSecondary }]}>
                Paste any recipe URL to extract ingredients, macros & instructions.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.importOptionRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => {
              setIsImportMenuOpen(false);
              router.push("/recipe/import-ocr" as any);
            }}
            activeOpacity={0.7}
          >
            <View style={[s.importOptionIcon, { backgroundColor: colors.primaryLight + "25" }]}>
              <Ionicons name="camera-outline" size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.importOptionTitle, { color: colors.text }]}>Scan Recipe Image / Label</Text>
              <Text style={[s.importOptionSub, { color: colors.textSecondary }]}>
                Snap photos of cookbook pages, printouts, or packaging.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      <AddToPlannerSheet
        visible={Boolean(plannerTargetRecipe)}
        recipe={plannerTargetRecipe}
        onClose={() => setPlannerTargetRecipe(null)}
        onConfirm={handleConfirmAddToPlanner}
      />

      <CustomAlert
        visible={alert.visible}
        title={alert.title}
        message={alert.message}
        buttonText="ACKNOWLEDGE"
        onClose={() => setAlert({ visible: false, title: "", message: "" })}
      />
    </View>
  );
}

const s = StyleSheet.create({
  c: { flex: 1 },
  h: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  sub: { fontSize: 10, fontWeight: "700", letterSpacing: 1 },
  t: { fontSize: 20, fontWeight: "800" },
  headerActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  importModalCard: {
    width: "100%",
    maxWidth: 400,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  importModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  importModalTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  importOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  importOptionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  importOptionTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  importOptionSub: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  modeToggle: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
  },
  modeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 6,
    gap: 6,
    minWidth: 78,
  },
  modeBtnActive: {},
  modeText: { fontSize: 11, fontWeight: "800" },
  modeTextActive: { color: "#0a0a0a" },
  btn: {
    backgroundColor: "#171717",
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#262626",
  },
  importWebBar: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  importWebCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  importWebLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  importWebIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: "center",
    alignItems: "center",
  },
  importWebTitle: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  importWebSub: {
    fontSize: 11,
    marginTop: 1,
  },
  importWebRight: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 8,
  },
  swipeContainer: { flex: 1 },
  prefBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#171717",
    borderBottomWidth: 1,
    borderBottomColor: "#262626",
  },
  prefInfo: { flexDirection: "row", alignItems: "center", gap: 6 },
  prefText: { fontSize: 11, fontWeight: "700", color: "#cbd5e1" },
  refreshBtn: { padding: 4 },
  deckArea: { flex: 1, position: "relative" },
  emptyDeck: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },
  emptyDeckTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#f8fafc",
    marginBottom: 8,
  },
  emptyDeckSub: {
    fontSize: 13,
    color: "#94a3b8",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 20,
  },
  reloadDeckBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    gap: 6,
  },
  reloadDeckText: {
    color: "#0a0a0a",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  chipBarContainer: {
    borderBottomWidth: 1,
    borderBottomColor: "#262626",
    backgroundColor: "#0a0a0a",
  },
  chipScrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    alignItems: "center",
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
  },
  filterChipActive: {},
  filterChipText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#94a3b8",
    letterSpacing: 0.2,
  },
  filterChipTextActive: {
    color: "#0a0a0a",
  },
  pills: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#262626",
  },
  pill: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  pText: { fontSize: 9, fontWeight: "700" },
  list: { padding: 8, paddingBottom: 30 },
  quotaBadge: {
    backgroundColor: "#171717",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  quotaText: {
    color: "#cbd5e1",
    fontSize: 10,
    fontWeight: "700",
  },
  paywallContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
  },
  paywallIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  paywallTitle: {
    fontSize: 22,
    fontWeight: "900",
    color: "#f8fafc",
    marginBottom: 10,
    letterSpacing: -0.4,
    textAlign: "center",
  },
  paywallSub: {
    fontSize: 14,
    color: "#94a3b8",
    textAlign: "center",
    lineHeight: 21,
    marginBottom: 28,
    maxWidth: 320,
  },
  paywallActions: {
    width: "100%",
    maxWidth: 340,
    gap: 12,
  },
  upgradeProBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  btnContentRow: {
    flexDirection: "column",
    alignItems: "flex-start",
  },
  upgradeProBtnText: {
    color: "#0a0a0a",
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  btnSubText: {
    color: "#1e1b4b",
    fontSize: 11,
    fontWeight: "700",
    marginTop: 2,
  },
  upgradeAthleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#171717",
    borderWidth: 1.5,
    borderColor: "#f59e0b",
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 12,
    shadowColor: "#f59e0b",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  upgradeAthleteBtnText: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  athleteBtnSubText: {
    color: "#f59e0b",
    fontSize: 11,
    fontWeight: "700",
    marginTop: 2,
  },
  viewPlansBtn: {
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  viewPlansText: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  footerLoading: { paddingVertical: 16, alignItems: "center" },
  footerText: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  tasteCtaBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  tasteCtaLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  tasteCtaIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  tasteCtaTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  tasteCtaSub: {
    fontSize: 11,
    marginTop: 1,
  },
  tasteCtaPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  tasteCtaPillText: {
    color: "#0a0a0a",
    fontSize: 11,
    fontWeight: "800",
  },
});

