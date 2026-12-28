import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { CustomAlert } from "../../components/CustomAlert";
import { EmptyState } from "../../components/EmptyState";
import { AppText } from "../../components/ui/AppText";
import { ProfileAvatarButton } from "../../components/ui/ProfileAvatarButton";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { fetchUserSavedStacks } from "../../services/stackService";
import { RecipeCatalogSkeleton } from "../../components/RecipeCatalogSkeleton";
import { RecipeCatalog } from "../../components/RecipeCatalog";
import { FilterState, RecipeFiltersModal } from "../../components/RecipeFiltersModal";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  RecipeSortOptions,
  fetchRecipesCatalog,
  getCachedRecipes,
  getUserPreferences,
  matchesRecipeFilter,
  setCachedRecipes,
} from "../../services/recipeService";
import { AddToPlannerSheet } from "../../components/planner/AddToPlannerSheet";
import { addMealsToPlanner, getWeekStartDate } from "../../services/mealPlannerService";
import { getMacrosPerServing } from "../../utils/formatters";
import { loadBookmarkedRecipes, toggleBookmark } from "../../services/bookmarkService";
import { MealType, Recipe } from "../../types/database";

function getWeekKey(): string {
  const d = new Date();
  const year = d.getFullYear();
  const startOfYear = new Date(year, 0, 1);
  const days = Math.floor((d.getTime() - startOfYear.getTime()) / (24 * 60 * 60 * 1000));
  const week = Math.ceil((days + startOfYear.getDay() + 1) / 7);
  return `${year}-W${week}`;
}

function isStackRecipe(recipe: Recipe): boolean {
  return (
    Array.isArray(recipe.tags) &&
    recipe.tags.some((t) => String(t).toLowerCase() === "macrostack_stack")
  );
}

type ViewMode = "catalog" | "saved";

const FILTER_CHIPS = [
  { id: "my_recipes", label: "My Recipes", group: "mine", value: "my_recipes" },
  { id: "fewest_ingredients", label: "Fewest Ingredients", group: "sort", value: "fewest_ingredients" },
  { id: "under_30_mins", label: "Under 30 Mins", group: "time", value: "under_30_mins" },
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
    params.mode === "saved" ? "saved" : "catalog"
  );
  const [prevModeParam, setPrevModeParam] = useState(params.mode);
  if (params.mode !== prevModeParam) {
    setPrevModeParam(params.mode);
    if (params.mode === "saved" || params.mode === "catalog") {
      setMode(params.mode);
    } else if (params.mode === "swipe") {
      setMode("catalog");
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
    under30Mins: false,
    dietaryPreference: null,
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [myRecipesOnly, setMyRecipesOnly] = useState(false);
  const [coachPicksOnly, setCoachPicksOnly] = useState(false);
  const catalogPoolRef = useRef<Recipe[]>([]);

  // Bookmarks & Saved Stacks State
  const [bookmarkedRecipes, setBookmarkedRecipes] = useState<Recipe[]>([]);
  const [savedStacks, setSavedStacks] = useState<Recipe[]>([]);

  const { profile, session } = useAuth();
  const hasActiveSession = Boolean(session?.access_token);
  const [prevHasSession, setPrevHasSession] = useState(hasActiveSession);
  const isMountedRef = useRef(true);
  const hasSessionRef = useRef(hasActiveSession);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    hasSessionRef.current = hasActiveSession;
  }, [hasActiveSession]);
  const {
    limits: tierLimits,
    hasProAccess,
    hasFeature,
    isActiveTrainerLinked,
    getLimitReachedMessage,
  } = useEntitlements();
  const hasStackPlannerAccess = hasFeature("flex_stack_builder");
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
    (prefs: Awaited<ReturnType<typeof getUserPreferences>>, overrideDietary?: string | null): RecipeSortOptions => ({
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
  const catalogRequestIdRef = useRef(0);

  // Custom Alert State (Zero native OS alerts)
  const [alert, setAlert] = useState({ visible: false, title: "", message: "" });

  if (hasActiveSession !== prevHasSession) {
    setPrevHasSession(hasActiveSession);
    if (!hasActiveSession) {
      if (alert.visible) setAlert({ visible: false, title: "", message: "" });
      if (catalogError !== null) setCatalogError(null);
      if (recipes.length > 0) setRecipes([]);
      if (isLoading) setIsLoading(false);
    }
  }

  useFocusEffect(
    useCallback(() => {
      if (!profile?.id || !hasSessionRef.current) {
        setBookmarkedRecipes([]);
        setSavedStacks([]);
        return;
      }
      void loadBookmarkedRecipes(profile.id).then((list) => {
        if (isMountedRef.current && hasSessionRef.current) setBookmarkedRecipes(list);
      });
      void fetchUserSavedStacks().then((res) => {
        if (isMountedRef.current && hasSessionRef.current && !res.error) setSavedStacks(res.stacks);
      });
    }, [profile])
  );

  const savedCombinedRecipes = useMemo(() => {
    const map = new Map<string, Recipe>();
    for (const s of savedStacks) map.set(String(s.id), s);
    for (const b of bookmarkedRecipes) {
      if (!map.has(String(b.id))) map.set(String(b.id), b);
    }
    return Array.from(map.values());
  }, [savedStacks, bookmarkedRecipes]);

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
      if (!hasSessionRef.current) {
        setIsLoading(false);
        setIsFetchingMore(false);
        isLoadingRef.current = false;
        isFetchingMoreRef.current = false;
        return;
      }
      const requestId = ++catalogRequestIdRef.current;
      const isReset = targetPage === 0;
      const isDefaultFeed =
        !currentFilters.mealType &&
        !currentFilters.protein &&
        currentFilters.sortBy === "recommended" &&
        !currentFilters.under30Mins &&
        !currentFilters.dietaryPreference;

      if (isReset && !isRefresh && isDefaultFeed && profile?.id) {
        const cached = await getCachedRecipes(profile.id);
        if (!isMountedRef.current || !hasSessionRef.current || requestId !== catalogRequestIdRef.current) return;
        if (cached && cached.length > 0) {
          const filteredCached = cached.filter((r) => !isStackRecipe(r));
          catalogPoolRef.current = filteredCached;
          setRecipes(filteredCached);
          setPage(0);
          setHasMore(filteredCached.length >= 200);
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
        if (!isMountedRef.current || !hasSessionRef.current || requestId !== catalogRequestIdRef.current) return;
        const sortOptions = buildSortOptions(prefs, currentFilters.dietaryPreference || null);

        const result = await fetchRecipesCatalog({
          mealType: currentFilters.mealType,
          protein: currentFilters.protein,
          sortBy: currentFilters.sortBy,
          under30Mins: Boolean(currentFilters.under30Mins),
          page: targetPage,
          pageSize: 200,
          sortOptions,
        });

        if (!isMountedRef.current || !hasSessionRef.current || requestId !== catalogRequestIdRef.current) return;

        if (result.error) {
          setCatalogError(result.error);
          setAlert({
            visible: true,
            title: "Unable to Load Recipes",
            message: result.error,
          });
        } else {
          setCatalogError(null);
        }

        const dedupeList = (items: Recipe[]) => {
          const map = new Map<string, Recipe>();
          for (const item of items) {
            if (isStackRecipe(item)) continue;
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
              if (isStackRecipe(r)) continue;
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
          console.error('[Recipes Fetch Error]:', error);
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

  // Debounced catalog refresh on filter changes (prevents network flooding & sign-out race)
  useEffect(() => {
    if (!hasActiveSession) {
      catalogRequestIdRef.current += 1;
      isLoadingRef.current = false;
      return;
    }
    const handler = setTimeout(() => {
      setPage(0);
      void loadCatalog(0, filters);
    }, 250);
    return () => clearTimeout(handler);
  }, [filters, loadCatalog, hasActiveSession]);

  const handleEndReached = useCallback(() => {
    if (isFetchingMoreRef.current || isLoadingRef.current || !hasMore) {
      return;
    }
    const nextPage = page + 1;
    setPage(nextPage);
    loadCatalog(nextPage, filters);
  }, [hasMore, page, filters, loadCatalog]);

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

  const [plannerTargetRecipe, setPlannerTargetRecipe] = useState<Recipe | null>(null);

  const handleAddToProtocol = (recipe: Recipe) => {
    if (isStackRecipe(recipe) && !hasStackPlannerAccess) {
      if (isActiveTrainerLinked) {
        setAlert({
          visible: true,
          title: "Tool Unavailable",
          message: "This tool is not currently enabled on your account.",
        });
      } else {
        router.push({ pathname: "/subscription", params: { feature: "stack_planner" } } as any);
      }
      return;
    }
    setPlannerTargetRecipe(recipe);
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
      setAlert({
        visible: true,
        title: "Unable to Add Meal",
        message: "Failed to add recipe to your weekly planner. Please try again.",
      });
    }
  };

  const hasCoachPicks = useMemo(
    () => isActiveTrainerLinked && recipes.some((r) => Boolean(r.is_coach_curated)),
    [isActiveTrainerLinked, recipes]
  );

  const displayedCatalogRecipes = useMemo(() => {
    let list = recipes;
    if (coachPicksOnly && isActiveTrainerLinked) {
      list = list.filter((r) => Boolean(r.is_coach_curated));
    }
    if (myRecipesOnly) {
      list = list.filter(
        (r) => r.source === "user_custom" || (profile?.id && r.user_id === profile.id)
      );
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((r) => {
        const titleMatch = String(r.title || r.name || "").toLowerCase().includes(q);
        if (titleMatch) return true;
        const ings = Array.isArray(r.ingredients) ? r.ingredients : [];
        return ings.some((ing) => String(ing).toLowerCase().includes(q));
      });
    }
    return list;
  }, [recipes, coachPicksOnly, isActiveTrainerLinked, myRecipesOnly, searchQuery, profile]);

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
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: 6,
          backgroundColor: colors.surface,
          gap: 8,
        }}
      >
        <AppText style={{ fontSize: 22, fontWeight: "800", letterSpacing: -0.4, color: colors.text, flex: 1 }}>
          Recipes
        </AppText>
        <View style={[s.headerActions, { marginRight: 2 }]}>
          <TouchableOpacity
            style={[s.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => router.push("/dietary-allergens" as any)}
            accessibilityLabel="Dietary Preferences"
            accessibilityRole="button"
          >
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
          </TouchableOpacity>

          {mode === "catalog" && (
            <TouchableOpacity
              style={[
                s.btn,
                {
                  backgroundColor: searchOpen || searchQuery.length > 0 ? colors.primarySoft : colors.surfaceSubtle,
                  borderColor: searchOpen || searchQuery.length > 0 ? colors.primaryBorder : colors.cardBorder,
                  width: 34,
                  height: 34,
                  alignItems: "center",
                  justifyContent: "center",
                },
              ]}
              onPress={() => setSearchOpen((prev) => !prev)}
              accessibilityLabel="Search Recipes"
              accessibilityRole="button"
            >
              <Ionicons name="search-outline" size={16} color={colors.primaryText} />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[s.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10 }]}
            onPress={() => setIsImportMenuOpen(true)}
            accessibilityLabel="Import Recipe"
            accessibilityRole="button"
          >
            <AppText style={{ fontSize: 11, fontWeight: "800", color: colors.text }}>Import</AppText>
          </TouchableOpacity>

          {mode === "catalog" && (() => {
            const activeFilterCount =
              (filters.mealType ? 1 : 0) +
              (filters.protein ? 1 : 0) +
              (filters.under30Mins ? 1 : 0) +
              (filters.sortBy !== "recommended" ? 1 : 0);
            return (
              <TouchableOpacity
                style={[
                  s.btn,
                  {
                    backgroundColor: activeFilterCount > 0 ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: activeFilterCount > 0 ? colors.primaryBorder : colors.cardBorder,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    paddingHorizontal: activeFilterCount > 0 ? 10 : 0,
                    width: activeFilterCount > 0 ? undefined : 34,
                    height: 34,
                  },
                ]}
                onPress={() => setIsFilterOpen(true)}
                accessibilityLabel="Filter Recipes"
              >
                <Ionicons name="filter-outline" size={16} color={colors.primaryText} />
                {activeFilterCount > 0 ? (
                  <AppText style={{ fontSize: 11, fontWeight: "800", color: colors.primaryText, fontVariant: ["tabular-nums"] }}>
                    {activeFilterCount}
                  </AppText>
                ) : null}
              </TouchableOpacity>
            );
          })()}
        </View>
        <ProfileAvatarButton />
      </View>
      <View style={[s.h, { borderBottomColor: colors.borderSubtle, backgroundColor: colors.surface, paddingVertical: 8 }]}>
        <View style={[s.modeToggle, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
          {(
            [
              { id: "catalog", label: "Discover" },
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
                <AppText style={[s.modeText, { color: active ? activeAccentTextColor : colors.textSecondary }]}>
                  {tab.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {mode === "catalog" && (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push("/build-stack" as any)}
          accessibilityRole="button"
          accessibilityLabel="Build Your Stack"
          style={[
            s.tasteCtaBar,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.borderSubtle,
              paddingVertical: 7,
            },
          ]}
        >
          <View style={s.tasteCtaLeft}>
            <Ionicons name="layers-outline" size={15} color={colors.primaryText} />
            <AppText style={[s.tasteCtaTitle, { color: colors.text, flex: 1 }]} numberOfLines={1}>
              Build Your Stack
            </AppText>
          </View>
          <View style={[s.tasteCtaPill, { backgroundColor: colors.primary }]}>
            <AppText style={[s.tasteCtaPillText, { color: colors.onPrimary }]}>Build</AppText>
          </View>
        </TouchableOpacity>
      )}


      {(mode === "catalog" || mode === "saved") && (
        <>
          {mode === "catalog" && (
            <>
              {(searchOpen || searchQuery.length > 0) && (
                <View style={[s.searchBarWrap, { backgroundColor: colors.surface, borderBottomColor: colors.borderSubtle }]}>
                  <View style={[s.searchInputBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Ionicons name="search-outline" size={16} color={colors.textMuted} />
                    <TextInput
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder="Search recipes or ingredients..."
                      placeholderTextColor={colors.textMuted}
                      maxLength={80}
                      returnKeyType="search"
                      autoFocus={searchOpen}
                      style={[s.searchInputField, { color: colors.text }]}
                    />
                    {searchQuery.length > 0 && (
                      <TouchableOpacity
                        onPress={() => setSearchQuery("")}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel="Clear search"
                      >
                        <Ionicons name="close-circle" size={16} color={colors.textMuted} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}
              <View style={[s.chipBarContainer, { backgroundColor: colors.surface, borderBottomColor: colors.borderSubtle }]}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.chipScrollContent}
                >
                  {(hasCoachPicks || coachPicksOnly) && (
                    <TouchableOpacity
                      key="coach_picks"
                      style={[
                        s.filterChip,
                        { backgroundColor: colors.card, borderColor: colors.cardBorder },
                        coachPicksOnly && { backgroundColor: colors.primary, borderColor: colors.primary },
                      ]}
                      activeOpacity={0.7}
                      onPress={() => setCoachPicksOnly((prev) => !prev)}
                    >
                      <AppText
                        style={[
                          s.filterChipText,
                          { color: colors.textSecondary },
                          coachPicksOnly && { color: activeAccentTextColor, fontWeight: "800" },
                        ]}
                      >
                        Coach Picks
                      </AppText>
                    </TouchableOpacity>
                  )}
                  {FILTER_CHIPS.map((chip) => {
                    const isActive =
                      chip.group === "mine"
                        ? myRecipesOnly
                        : chip.group === "protein"
                        ? filters.protein === chip.value
                        : chip.group === "mealType"
                        ? filters.mealType === chip.value
                        : chip.group === "time"
                        ? Boolean(filters.under30Mins)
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
                          if (chip.group === "mine") {
                            setMyRecipesOnly((prev) => !prev);
                          } else if (chip.group === "protein") {
                            setFilters((prev) => ({
                              ...prev,
                              protein: prev.protein === chip.value ? null : chip.value,
                            }));
                          } else if (chip.group === "mealType") {
                            setFilters((prev) => ({
                              ...prev,
                              mealType: prev.mealType === chip.value ? null : chip.value,
                            }));
                          } else if (chip.group === "time") {
                            setFilters((prev) => ({
                              ...prev,
                              under30Mins: !prev.under30Mins,
                            }));
                          } else {
                            setFilters((prev) => ({
                              ...prev,
                              sortBy: prev.sortBy === chip.value ? "recommended" : (chip.value as FilterState["sortBy"]),
                            }));
                          }
                        }}
                      >
                        <AppText
                          style={[
                            s.filterChipText,
                            { color: colors.textSecondary },
                            isActive && { color: activeAccentTextColor, fontWeight: "800" },
                          ]}
                        >
                          {chip.label}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            </>
          )}

          {isLoading && mode === "catalog" ? (
            <RecipeCatalogSkeleton count={8} />
          ) : (
            <RecipeCatalog
              recipes={mode === "saved" ? savedCombinedRecipes : displayedCatalogRecipes}
              onAddToProtocol={handleAddToProtocol}
              bookmarkedIds={bookmarkedIds}
              onToggleBookmark={handleToggleBookmark}
              hasStackPlannerAccess={hasStackPlannerAccess}
              isActiveTrainerLinked={isActiveTrainerLinked}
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
          setFilters({ mealType: null, protein: null, sortBy: "recommended", under30Mins: false, dietaryPreference: null })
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
            <AppText style={[s.importModalTitle, { color: colors.text }]}>Add or Import Recipe</AppText>
            <TouchableOpacity onPress={() => setIsImportMenuOpen(false)}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[s.importOptionRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => {
              setIsImportMenuOpen(false);
              router.push("/recipe/create" as any);
            }}
            activeOpacity={0.7}
          >
            <Ionicons name="create-outline" size={20} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <AppText style={[s.importOptionTitle, { color: colors.text }]}>Create Recipe</AppText>
              <AppText style={[s.importOptionSub, { color: colors.textSecondary }]}>
                {isActiveTrainerLinked && !hasFeature("smart_label_scanner")
                  ? "Build from UK foods or barcode scan."
                  : "Build from UK foods, barcode scan, or voice dictation."}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

          {(!isActiveTrainerLinked || hasFeature("smart_label_scanner")) && (
            <TouchableOpacity
              style={[s.importOptionRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
              onPress={() => {
                setIsImportMenuOpen(false);
                router.push("/recipe/import-ocr" as any);
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="camera-outline" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <AppText style={[s.importOptionTitle, { color: colors.text }]}>Smart Recipe Scanner</AppText>
                <AppText style={[s.importOptionSub, { color: colors.textSecondary }]}>
                  Scan nutrition labels, handwritten notes, or meal summaries.
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          )}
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
        buttonText="OK"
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
  modeText: { fontSize: 11, fontWeight: "800" },
  btn: {
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipBarContainer: {
    borderBottomWidth: 1,
  },
  searchBarWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  searchInputBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInputField: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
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
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  tasteCtaBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: 1,
    gap: 10,
  },
  tasteCtaLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    flex: 1,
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
    paddingVertical: 5,
    borderRadius: 9,
  },
  tasteCtaPillText: {
    fontSize: 11,
    fontWeight: "800",
  },
});
