import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../components/BottomSheetModal";
import { showAppAlert } from "../components/CustomAlert";
import { AddToPlannerSheet } from "../components/planner/AddToPlannerSheet";
import { StackLayerEditorSheet } from "../components/stack/StackLayerEditorSheet";
import { StackLayerVisual, type LayerChangeBadge } from "../components/stack/StackLayerVisual";
import { StackShareModal } from "../components/stack/StackShareModal";
import { WeeklyFlexReserveSheet } from "../components/stack/WeeklyFlexReserveSheet";
import { AppText } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import {
  buildStarterSelectionForArchetype,
  STACK_ARCHETYPES,
  STACK_CATALOGUE,
  STACK_SLOT_META,
  STACK_SLOT_ORDER,
  STACK_STUDIO_ASSETS,
  StackArchetypeId,
  StackLayerSlot,
  StackSelectionItem,
  sumStackMacros,
} from "../constants/stackCatalogue";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useDailyBlueprint } from "../hooks/useDailyBlueprint";
import { useEntitlements } from "../hooks/useEntitlements";
import {
  fetchDailyLogs,
  getLocalDateString,
  summarizeDailyLogs,
} from "../services/dailyLogsService";
import { addMealsToPlanner, getWeekStartDate } from "../services/mealPlannerService";
import {
  deleteSavedStack,
  fetchUserSavedStacks,
  saveStackAsRecipe,
  sendStackToShoppingList,
} from "../services/stackService";
import { MealType, Recipe } from "../types/database";
import {
  filterEligibleStackCatalogue,
  getEligibleForArchetypeAndSlot,
  resolveSafeSwap,
} from "../utils/stackDietaryFilter";
import {
  fitStackToBudget,
  resolveSelectionLayers,
  StackBudgetTarget,
  StackSolveResult,
} from "../utils/stackSolver";

type BudgetMode = "remaining_today" | "meal_slot" | "weekend_flex";

const BUDGET_MODE_LABELS: Record<BudgetMode, string> = {
  meal_slot: "Meal Target",
  remaining_today: "Remaining Today",
  weekend_flex: "Weekend Flex",
};

const ALLOWED_ARCHETYPE_IDS = new Set<StackArchetypeId>(
  STACK_ARCHETYPES.map((a) => a.id)
);
const CATALOGUE_BY_NAME_LOWER = new Map(
  STACK_CATALOGUE.map((item) => [item.name.toLowerCase(), item])
);

const CAROUSEL_ITEM_WIDTH = 196;
const CAROUSEL_ITEM_GAP = 12;
const CAROUSEL_SNAP_INTERVAL = CAROUSEL_ITEM_WIDTH + CAROUSEL_ITEM_GAP;

export default function BuildStackScreen() {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { stackId } = useLocalSearchParams<{ stackId?: string }>();
  const { colors } = useTheme();
  const { profile } = useAuth();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();
  const {
    effectiveTargets,
    isFlexReserveActive,
    weekendFlexBudgetKcal,
  } = useDailyBlueprint();

  const hasFullStackAccess = hasFeature("flex_stack_builder");

  const eligibleCatalogue = useMemo(
    () =>
      filterEligibleStackCatalogue(
        STACK_CATALOGUE,
        profile?.dietary_preferences ?? null,
        profile?.hard_exclusions ?? null
      ),
    [profile?.dietary_preferences, profile?.hard_exclusions]
  );

  const eligibleById = useMemo(
    () => new Map(eligibleCatalogue.map((i) => [i.id, i])),
    [eligibleCatalogue]
  );
  const allById = useMemo(
    () => new Map(STACK_CATALOGUE.map((i) => [i.id, i])),
    []
  );

  const [archetype, setArchetype] = useState<StackArchetypeId>("burger");
  const [selection, setSelection] = useState<StackSelectionItem[]>(() =>
    buildStarterSelectionForArchetype("burger", eligibleCatalogue)
  );
  const [stackTitle, setStackTitle] = useState<string>(
    STACK_ARCHETYPES[0].defaultTitle
  );
  const [loadedRecipeId, setLoadedRecipeId] = useState<string | number | null>(
    null
  );
  const [activeLayerSlot, setActiveLayerSlot] = useState<StackLayerSlot | null>(
    null
  );
  const [saveSheetVisible, setSaveSheetVisible] = useState(false);
  const [budgetMode, setBudgetMode] = useState<BudgetMode>("meal_slot");
  const [budgetSheetVisible, setBudgetSheetVisible] = useState(false);
  const [todayLoggedCalories, setTodayLoggedCalories] = useState(0);
  const [todayLoggedProtein, setTodayLoggedProtein] = useState(0);
  const [carouselScrollX] = useState(() => new Animated.Value(0));

  const [savedStacks, setSavedStacks] = useState<Recipe[]>([]);
  const [savedStackCount, setSavedStackCount] = useState(0);
  const [savedSheetVisible, setSavedSheetVisible] = useState(false);
  const [fitDetailsExpanded, setFitDetailsExpanded] = useState(false);
  const hasAppliedInitialStackIdRef = useRef(false);

  const [undoSelection, setUndoSelection] = useState<StackSelectionItem[] | null>(
    null
  );
  const [fitResult, setFitResult] = useState<StackSolveResult | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineInfo, setInlineInfo] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isSendingToShop, setIsSendingToShop] = useState(false);
  const [plannerSheetVisible, setPlannerSheetVisible] = useState(false);
  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [flexSheetVisible, setFlexSheetVisible] = useState(false);

  const refreshSavedStacks = useCallback(async () => {
    const stacksRes = await fetchUserSavedStacks();
    setSavedStacks(stacksRes.stacks);
    setSavedStackCount(stacksRes.count);
  }, []);

  useEffect(() => {
    const userId = profile?.id;
    if (!userId) return;
    let active = true;
    void Promise.all([
      fetchDailyLogs(userId, getLocalDateString()).catch(() => []),
      fetchUserSavedStacks(),
    ]).then(([logs, stacksRes]) => {
      if (!active) return;
      const summary = summarizeDailyLogs(logs);
      setTodayLoggedCalories(summary.totals.calories);
      setTodayLoggedProtein(summary.totals.protein);
      setSavedStacks(stacksRes.stacks);
      setSavedStackCount(stacksRes.count);
    });
    return () => {
      active = false;
    };
  }, [profile?.id]);

  const layers = useMemo(
    () => resolveSelectionLayers(selection, eligibleById),
    [selection, eligibleById]
  );
  const totals = useMemo(() => sumStackMacros(layers), [layers]);

  const availableSlots = useMemo(
    () =>
      STACK_SLOT_ORDER.filter(
        (slot) =>
          getEligibleForArchetypeAndSlot(eligibleCatalogue, archetype, slot)
            .length > 0
      ),
    [eligibleCatalogue, archetype]
  );

  const currentBudget: StackBudgetTarget = useMemo(() => {
    const mealsPerDay = Math.max(2, Number(profile?.meals_per_day) || 4);
    const mealSlotCal = Math.max(
      350,
      Math.round(effectiveTargets.calories / mealsPerDay)
    );
    const mealSlotProt = Math.max(
      25,
      Math.round(effectiveTargets.protein / mealsPerDay)
    );

    if (budgetMode === "remaining_today") {
      return {
        calories: Math.max(250, effectiveTargets.calories - todayLoggedCalories),
        protein: Math.max(20, effectiveTargets.protein - todayLoggedProtein),
      };
    }
    if (budgetMode === "weekend_flex") {
      const reserve =
        isFlexReserveActive && weekendFlexBudgetKcal > 0
          ? weekendFlexBudgetKcal
          : 500;
      return {
        calories: mealSlotCal + reserve,
        protein: mealSlotProt,
      };
    }
    return {
      calories: mealSlotCal,
      protein: mealSlotProt,
    };
  }, [
    budgetMode,
    effectiveTargets.calories,
    effectiveTargets.protein,
    todayLoggedCalories,
    todayLoggedProtein,
    profile?.meals_per_day,
    isFlexReserveActive,
    weekendFlexBudgetKcal,
  ]);

  const budgetRatio =
    currentBudget.calories > 0 ? totals.calories / currentBudget.calories : 1;
  const isOverBudget = totals.calories > currentBudget.calories;
  const budgetToneColor = isOverBudget ? colors.destructive : colors.primary;
  const budgetTextColor = isOverBudget ? colors.destructive : colors.primaryText;
  const canConfigureFlexReserve = Boolean(
    !isActiveTrainerLinked || profile?.self_managed_macros || profile?.allow_flex_reserve
  );
  const targetProtein = currentBudget.protein ?? 0;
  const isLowProtein = targetProtein > 0 && totals.protein < Math.round(targetProtein * 0.75);

  const activeArchetypeMeta = useMemo(
    () => STACK_ARCHETYPES.find((a) => a.id === archetype) || STACK_ARCHETYPES[0],
    [archetype]
  );

  const classicStarter = useMemo(
    () => buildStarterSelectionForArchetype(archetype, eligibleCatalogue),
    [archetype, eligibleCatalogue]
  );
  const classicTotals = useMemo(
    () => sumStackMacros(resolveSelectionLayers(classicStarter, eligibleById)),
    [classicStarter, eligibleById]
  );
  const liveStackSubtitle = useMemo(() => {
    const starterBySlot = new Map(classicStarter.map((s) => [s.slot, s.ingredientId]));
    let swappedCount = 0;
    for (const item of selection) {
      if (starterBySlot.get(item.slot) !== item.ingredientId) {
        swappedCount += 1;
      }
    }
    const kcalDelta = Math.round(totals.calories - classicTotals.calories);
    const layerLabel = `${layers.length} ${layers.length === 1 ? "layer" : "layers"}`;
    if (swappedCount === 0 && kcalDelta === 0) {
      return `${layerLabel} · Classic build`;
    }
    const parts = [layerLabel];
    if (swappedCount > 0) parts.push(`${swappedCount} swapped`);
    if (kcalDelta !== 0) {
      parts.push(`${kcalDelta > 0 ? `+${kcalDelta}` : kcalDelta} kcal from classic`);
    }
    return parts.join(" · ");
  }, [classicStarter, selection, totals.calories, classicTotals.calories, layers.length]);

  const FEATURE_PARAM_MAP: Record<string, string> = {
    "Fit My Limits": "fit_limits",
    "Weekly Flex Reserve": "flex_reserve",
    "Planner Export": "stack_planner",
    "Shopping List Export": "stack_planner",
    "Share Card": "stack_planner",
    "Unlimited Saved Stacks": "saved_stacks",
  };

  const showEntitlementNotice = (featureLabel: string) => {
    setInlineError(null);
    if (isActiveTrainerLinked) {
      showAppAlert(
        "Smart Kitchen Suite",
        `${featureLabel} is included with the Smart Kitchen coaching suite. Speak with your coach in Coach Hub to enable it.`
      );
    } else {
      router.push({
        pathname: "/subscription",
        params: { feature: FEATURE_PARAM_MAP[featureLabel] || "stack_planner" },
      } as any);
    }
  };

  const showProBadges = !hasFullStackAccess && !isActiveTrainerLinked;

  const handleSelectArchetype = (nextId: StackArchetypeId) => {
    setArchetype(nextId);
    setSelection(buildStarterSelectionForArchetype(nextId, eligibleCatalogue));
    const meta = STACK_ARCHETYPES.find((a) => a.id === nextId);
    setStackTitle(meta?.defaultTitle || "Custom Stack");
    setLoadedRecipeId(null);
    setUndoSelection(null);
    setFitResult(null);
    setInlineError(null);
    setInlineInfo(null);
  };

  const handleSelectIngredient = (slot: StackLayerSlot, ingredientId: string) => {
    const ing = eligibleById.get(ingredientId);
    if (!ing) return;
    setFitResult(null);
    setInlineError(null);
    setSelection((prev) => {
      const idx = prev.findIndex((p) => p.slot === slot);
      if (idx === -1) {
        return [...prev, { slot, ingredientId, grams: ing.portionG }];
      }
      const next = [...prev];
      next[idx] = { slot, ingredientId, grams: ing.portionG };
      return next;
    });
  };

  const handleRemoveOptionalSlot = (slot: StackLayerSlot) => {
    if (STACK_SLOT_META[slot].required) return;
    setFitResult(null);
    setSelection((prev) => prev.filter((p) => p.slot !== slot));
    setActiveLayerSlot(null);
  };

  const handleStepGrams = (slot: StackLayerSlot, deltaDir: -1 | 1) => {
    setFitResult(null);
    setSelection((prev) =>
      prev.map((item) => {
        if (item.slot !== slot) return item;
        const ing = eligibleById.get(item.ingredientId);
        if (!ing) return item;
        const step = Math.max(5, ing.stepG);
        const nextG = Math.min(
          ing.maxG,
          Math.max(ing.minG, item.grams + deltaDir * step)
        );
        return { ...item, grams: nextG };
      })
    );
  };

  const handleFitMyLimits = () => {
    if (!hasFullStackAccess) {
      showEntitlementNotice("Fit My Limits");
      return;
    }
    setInlineError(null);
    const snapshot = selection.map((s) => ({ ...s }));
    const res = fitStackToBudget(
      selection,
      currentBudget,
      eligibleCatalogue,
      STACK_CATALOGUE
    );
    setUndoSelection(snapshot);
    setSelection(res.fittedSelection);
    setFitResult(res);
  };

  const handleUndoFit = () => {
    if (!undoSelection) return;
    setSelection(undoSelection);
    setUndoSelection(null);
    setFitResult(null);
  };

  const handleSaveStack = async (options?: {
    silent?: boolean;
    asNew?: boolean;
  }): Promise<Recipe | null> => {
    const silent = Boolean(options?.silent);
    const targetExistingId = options?.asNew ? null : loadedRecipeId;
    if (isSaving || layers.length === 0) return null;
    if (!targetExistingId && !hasFullStackAccess && savedStackCount >= 1) {
      showEntitlementNotice("Saving more than 1 Stack");
      return null;
    }

    setIsSaving(true);
    setInlineError(null);
    setInlineInfo(null);
    try {
      const res = await saveStackAsRecipe({
        existingRecipeId: targetExistingId,
        title: stackTitle,
        archetype,
        layers,
      });
      if (res.limitCode) {
        showEntitlementNotice("Saving more than 1 Stack");
        return null;
      }
      if (res.error || !res.recipe) {
        setInlineError(res.error || "Could not save your Stack right now.");
        return null;
      }
      setLoadedRecipeId(res.recipe.id);
      if (!silent) {
        setSaveSheetVisible(false);
        triggerSaveTick();
        setInlineInfo(targetExistingId ? "Updated your saved Stack." : "Stack saved to your custom recipes.");
      }
      void refreshSavedStacks();
      return res.recipe;
    } finally {
      setIsSaving(false);
    }
  };

  const [plannerRecipe, setPlannerRecipe] = useState<Recipe | null>(null);

  const handleOpenPlanner = () => {
    if (!hasFullStackAccess) {
      showEntitlementNotice("Add to Planner");
      return;
    }
    const previewRecipe: Recipe = {
      id: loadedRecipeId ?? "pending-stack",
      title: stackTitle.trim() || activeArchetypeMeta.defaultTitle,
      calories: totals.calories,
      protein: totals.protein,
      carbs: totals.carbs,
      fats: totals.fats,
      servings: 1,
      ingredients: layers.map((l) => `${l.grams}g ${l.ingredient.name}`),
      tags: ["macrostack_stack", `stack_${archetype}`],
    } as Recipe;
    setPlannerRecipe(previewRecipe);
    setPlannerSheetVisible(true);
  };

  const handleConfirmPlanner = async (sel: {
    dayIndices: number[];
    mealType: MealType;
    slotId?: string | null;
    slotLabel?: string | null;
    servings: number;
  }) => {
    if (!profile?.id) return;
    const saved = await handleSaveStack({ silent: true });
    if (!saved) {
      setPlannerSheetVisible(false);
      return;
    }
    await addMealsToPlanner(
      profile.id,
      getWeekStartDate(),
      sel.dayIndices.map((dayIndex) => ({
        dayIndex,
        mealType: sel.mealType,
        slotId: sel.slotId ?? null,
        slotLabel: sel.slotLabel ?? null,
        recipeId: String(saved.id),
        title: saved.title || stackTitle,
        calories: totals.calories,
        protein: totals.protein,
        carbs: totals.carbs,
        fats: totals.fats,
        servings: sel.servings,
        ingredients: saved.ingredients || [],
      }))
    );
    setPlannerSheetVisible(false);
    triggerSaveTick();
    setInlineInfo("Added Stack to your weekly meal planner.");
  };

  const handleSendToShop = async () => {
    if (!hasFullStackAccess) {
      showEntitlementNotice("Shopping List Export");
      return;
    }
    if (!profile?.id || isSendingToShop || layers.length === 0) return;
    setIsSendingToShop(true);
    setInlineError(null);
    try {
      await sendStackToShoppingList(layers, profile.id);
      triggerSaveTick();
      setInlineInfo("Ingredients sent to your shopping list.");
    } catch {
      setInlineError("Could not send ingredients to your shopping list.");
    } finally {
      setIsSendingToShop(false);
    }
  };

  const handleOpenShare = () => {
    if (!hasFullStackAccess) {
      showEntitlementNotice("Obsidian Stack Share Card");
      return;
    }
    setShareModalVisible(true);
  };

  const handleLoadSavedStack = useCallback((recipe: Recipe) => {
    const archTag = (recipe.tags || []).find((t) => typeof t === "string" && t.startsWith("stack_"));
    const rawArch = archTag ? archTag.replace("stack_", "") : "";
    const nextArch: StackArchetypeId = ALLOWED_ARCHETYPE_IDS.has(rawArch as StackArchetypeId)
      ? (rawArch as StackArchetypeId)
      : "burger";

    setArchetype(nextArch);
    setStackTitle(recipe.title || "Custom Stack");
    setLoadedRecipeId(recipe.id);

    const parsedSelection: StackSelectionItem[] = [];
    const seenSlots = new Set<StackLayerSlot>();
    for (const rawIng of recipe.ingredients || []) {
      const m = String(rawIng).match(/^(\d+)g\s+(.+)$/i);
      const grams = m ? Number(m[1]) : 100;
      const name = (m ? m[2] : String(rawIng)).trim().toLowerCase();
      const matched = CATALOGUE_BY_NAME_LOWER.get(name);
      if (
        matched &&
        eligibleById.has(matched.id) &&
        !seenSlots.has(matched.slot)
      ) {
        seenSlots.add(matched.slot);
        parsedSelection.push({
          slot: matched.slot,
          ingredientId: matched.id,
          grams: Math.min(matched.maxG, Math.max(matched.minG, Math.round(grams))),
        });
      }
    }

    if (parsedSelection.length > 0) {
      setSelection(parsedSelection);
    } else {
      setSelection(buildStarterSelectionForArchetype(nextArch, eligibleCatalogue));
    }
    setUndoSelection(null);
    setFitResult(null);
    setFitDetailsExpanded(false);
    setSavedSheetVisible(false);
    setInlineInfo("Loaded saved Stack.");
  }, [eligibleCatalogue, eligibleById]);

  useEffect(() => {
    if (!stackId || hasAppliedInitialStackIdRef.current || savedStacks.length === 0) return;
    const match = savedStacks.find((s) => String(s.id) === String(stackId));
    if (match) {
      hasAppliedInitialStackIdRef.current = true;
      queueMicrotask(() => handleLoadSavedStack(match));
    }
  }, [stackId, savedStacks, handleLoadSavedStack]);

  const activeSlotLayer = useMemo(
    () => layers.find((l) => l.slot === activeLayerSlot) || null,
    [layers, activeLayerSlot]
  );

  const activeSlotCandidates = useMemo(() => {
    if (!activeLayerSlot) return [];
    return getEligibleForArchetypeAndSlot(
      eligibleCatalogue,
      archetype,
      activeLayerSlot
    );
  }, [eligibleCatalogue, archetype, activeLayerSlot]);

  const lighterSwapOption = useMemo(() => {
    if (!activeSlotLayer) return null;
    return resolveSafeSwap(
      activeSlotLayer.ingredient.id,
      "lighter",
      eligibleById,
      allById
    );
  }, [activeSlotLayer, eligibleById, allById]);

  const layerChangeMap = useMemo(() => {
    if (!fitResult) return undefined;
    const map = new Map<StackLayerSlot, LayerChangeBadge>();
    for (const sw of fitResult.swapsApplied) {
      map.set(sw.slot, {
        kind: "swapped",
        summary: `from ${sw.fromName} · -${sw.kcalSaved} kcal`,
      });
    }
    for (const tr of fitResult.trimsApplied) {
      map.set(tr.slot, {
        kind: "trimmed",
        summary: `from ${tr.fromGrams}g · -${tr.kcalSaved} kcal`,
      });
    }
    return map.size > 0 ? map : undefined;
  }, [fitResult]);

  const { width: windowWidth } = useWindowDimensions();
  const carouselRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const skipNextCarouselScrollRef = useRef(false);
  const carouselSidePadding = Math.max(
    16,
    Math.round((windowWidth - CAROUSEL_ITEM_WIDTH) / 2)
  );

  useEffect(() => {
    if (skipNextCarouselScrollRef.current) {
      skipNextCarouselScrollRef.current = false;
      return;
    }
    const idx = STACK_ARCHETYPES.findIndex((a) => a.id === archetype);
    if (idx >= 0) {
      carouselRef.current?.scrollTo({
        x: idx * CAROUSEL_SNAP_INTERVAL,
        animated: true,
      });
    }
  }, [archetype]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Build Your Stack"
        rightElement={
          savedStacks.length > 0 ? (
            <TouchableOpacity
              onPress={() => setSavedSheetVisible(true)}
              activeOpacity={0.8}
              style={[
                styles.headerFlexBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Ionicons name="bookmark-outline" size={13} color={colors.primaryText} />
              <AppText style={[styles.headerFlexText, { color: colors.text }]}>
                Saved ({savedStacks.length})
              </AppText>
            </TouchableOpacity>
          ) : undefined
        }
      />

      {/* Pinned Macro Budget Bar */}
      <View
        style={[
          styles.budgetCard,
          { backgroundColor: colors.surface, borderBottomColor: colors.borderSubtle },
        ]}
      >
        <View style={styles.budgetStatsRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={styles.targetChipsRow}>
              <TouchableOpacity
                onPress={() => setBudgetSheetVisible(true)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`Target mode: ${BUDGET_MODE_LABELS[budgetMode]}`}
                style={[
                  styles.compactTargetPill,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                ]}
              >
                <AppText style={[styles.compactTargetText, { color: colors.textSecondary }]} numberOfLines={1}>
                  {BUDGET_MODE_LABELS[budgetMode]} · {currentBudget.calories.toLocaleString("en-GB")} kcal
                </AppText>
                <ChevronDown size={13} color={colors.textSecondary} />
              </TouchableOpacity>
              {(!isActiveTrainerLinked || hasFullStackAccess) && canConfigureFlexReserve ? (
                <TouchableOpacity
                  onPress={() => setFlexSheetVisible(true)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Configure Weekly Flex Reserve"
                  style={[
                    styles.compactTargetPill,
                    {
                      backgroundColor: isFlexReserveActive ? colors.primarySoft : colors.surfaceSubtle,
                      borderColor: isFlexReserveActive ? colors.primaryBorder : colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText
                    style={[
                      styles.compactTargetText,
                      { color: isFlexReserveActive ? colors.primaryText : colors.textSecondary },
                    ]}
                    numberOfLines={1}
                  >
                    {isFlexReserveActive ? `Flex +${weekendFlexBudgetKcal}` : "Flex Reserve"}
                  </AppText>
                  {showProBadges ? (
                    <Ionicons name="lock-closed" size={11} color={colors.primaryText} />
                  ) : null}
                </TouchableOpacity>
              ) : null}
            </View>
            <AppText style={[styles.budgetKcal, { color: budgetTextColor }]}>
              {totals.calories.toLocaleString("en-GB")} / {currentBudget.calories.toLocaleString("en-GB")} kcal
            </AppText>
            <AppText style={[styles.budgetMacros, { color: colors.textSecondary }]}>
              {totals.protein}g P · {totals.carbs}g C · {totals.fats}g F
              {isLowProtein ? " · Low protein" : ""}
            </AppText>
          </View>

          <View style={styles.fitActionsRow}>
            {undoSelection ? (
              <TouchableOpacity
                onPress={handleUndoFit}
                activeOpacity={0.8}
                style={[
                  styles.undoBtn,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                ]}
              >
                <AppText style={[styles.undoBtnText, { color: colors.text }]}>Undo Fit</AppText>
              </TouchableOpacity>
            ) : null}

            {isOverBudget && (!isActiveTrainerLinked || hasFullStackAccess) ? (
              <TouchableOpacity
                onPress={handleFitMyLimits}
                activeOpacity={0.85}
                style={[styles.fitBtn, { backgroundColor: colors.destructive }]}
              >
                <Ionicons name="options-outline" size={14} color={colors.onPrimary} />
                <AppText style={[styles.fitBtnText, { color: colors.onPrimary }]}>
                  Fit My Limits
                </AppText>
                {showProBadges ? (
                  <View style={[styles.miniProTag, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
                    <AppText style={[styles.miniProTagText, { color: colors.text }]}>PRO</AppText>
                  </View>
                ) : null}
              </TouchableOpacity>
            ) : !isOverBudget ? (
              <View
                style={[
                  styles.withinBudgetPill,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                ]}
              >
                <Ionicons name="checkmark-circle" size={13} color={colors.primaryText} />
                <AppText style={[styles.withinBudgetText, { color: colors.primaryText }]}>
                  Within Budget
                </AppText>
              </View>
            ) : null}
          </View>
        </View>

        <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: budgetToneColor,
                width: `${Math.min(100, Math.round(budgetRatio * 100))}%`,
              },
            ]}
          />
        </View>

        {fitResult ? (
          <View
            style={[
              styles.fitDiffBox,
              { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setFitDetailsExpanded((prev) => !prev)}
              style={styles.fitDiffHeader}
            >
              <AppText style={[styles.fitDiffTitle, { color: colors.primaryText }]} numberOfLines={1}>
                {fitResult.summaryText} ({fitResult.beforeTotals.calories.toLocaleString("en-GB")} → {fitResult.afterTotals.calories.toLocaleString("en-GB")})
              </AppText>
              {(fitResult.swapsApplied.length > 0 || fitResult.trimsApplied.length > 0) ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                  <AppText style={[styles.fitDiffDelta, { color: colors.primaryText }]}>
                    {fitDetailsExpanded ? "Hide" : "Details"}
                  </AppText>
                  {fitDetailsExpanded ? (
                    <ChevronUp size={14} color={colors.primaryText} />
                  ) : (
                    <ChevronDown size={14} color={colors.primaryText} />
                  )}
                </View>
              ) : null}
            </TouchableOpacity>
            {fitDetailsExpanded ? (
              <View style={{ gap: 3, marginTop: 4 }}>
                {fitResult.swapsApplied.map((sw) => (
                  <AppText key={`sw-${sw.slot}`} style={[styles.fitDiffLine, { color: colors.text }]} numberOfLines={1}>
                    • {sw.fromName} → {sw.toName} (-{sw.kcalSaved} kcal)
                  </AppText>
                ))}
                {fitResult.trimsApplied.map((tr) => (
                  <AppText key={`tr-${tr.slot}`} style={[styles.fitDiffLine, { color: colors.text }]} numberOfLines={1}>
                    • {tr.name}: {tr.fromGrams}g → {tr.toGrams}g (-{tr.kcalSaved} kcal)
                  </AppText>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 120 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Single Snap-Centred 10-Meal Carousel */}
        <View style={styles.carouselSection}>
          <Animated.ScrollView
            ref={carouselRef as any}
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={CAROUSEL_SNAP_INTERVAL}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            contentContainerStyle={{
              paddingHorizontal: carouselSidePadding,
              gap: CAROUSEL_ITEM_GAP,
            }}
            onScroll={Animated.event(
              [{ nativeEvent: { contentOffset: { x: carouselScrollX } } }],
              { useNativeDriver: true }
            )}
            scrollEventThrottle={16}
            onMomentumScrollEnd={(ev) => {
              const idx = Math.round(
                ev.nativeEvent.contentOffset.x / CAROUSEL_SNAP_INTERVAL
              );
              const clamped = Math.max(0, Math.min(STACK_ARCHETYPES.length - 1, idx));
              const target = STACK_ARCHETYPES[clamped];
              if (target && target.id !== archetype) {
                skipNextCarouselScrollRef.current = true;
                handleSelectArchetype(target.id);
              }
            }}
          >
            {STACK_ARCHETYPES.map((item, index) => {
              const inputRange = [
                (index - 1) * CAROUSEL_SNAP_INTERVAL,
                index * CAROUSEL_SNAP_INTERVAL,
                (index + 1) * CAROUSEL_SNAP_INTERVAL,
              ];
              const scale = carouselScrollX.interpolate({
                inputRange,
                outputRange: [0.84, 1, 0.84],
                extrapolate: "clamp",
              });
              const opacity = carouselScrollX.interpolate({
                inputRange,
                outputRange: [0.55, 1, 0.55],
                extrapolate: "clamp",
              });
              const isSelected = item.id === archetype;
              return (
                <Animated.View
                  key={item.id}
                  style={[
                    styles.carouselSlide,
                    {
                      width: CAROUSEL_ITEM_WIDTH,
                      opacity,
                      transform: [{ scale }],
                    },
                  ]}
                >
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => {
                      if (!isSelected) {
                        handleSelectArchetype(item.id);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${item.label}`}
                    style={[
                      styles.carouselCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: isSelected ? colors.primaryBorder : colors.cardBorder,
                      },
                    ]}
                  >
                    <Image
                      source={STACK_STUDIO_ASSETS[item.id]}
                      recyclingKey={item.id}
                      style={styles.carouselImage}
                      contentFit="contain"
                      transition={0}
                      cachePolicy="memory"
                    />
                    <AppText
                      style={[
                        styles.carouselChipLabel,
                        { color: isSelected ? colors.primaryText : colors.textSecondary },
                      ]}
                      numberOfLines={1}
                    >
                      {item.shortLabel}
                    </AppText>
                  </TouchableOpacity>
                </Animated.View>
              );
            })}
          </Animated.ScrollView>

          <View style={styles.heroMeta}>
            <AppText style={[styles.heroTitle, { color: colors.text }]} numberOfLines={1}>
              {activeArchetypeMeta.label}
            </AppText>
            <AppText style={[styles.heroSub, { color: colors.textSecondary }]} numberOfLines={2}>
              {liveStackSubtitle}
            </AppText>
          </View>
        </View>

        {/* Interactive Layered Stack Visual */}
        <View style={styles.sectionBlock}>
          <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
            STACK LAYERS (TAP ANY LAYER TO CUSTOMISE)
          </AppText>
          <StackLayerVisual
            archetype={archetype}
            layers={layers}
            activeLayerSlot={activeLayerSlot}
            availableSlots={availableSlots}
            layerChangeMap={layerChangeMap}
            onSelectLayer={(slot) => setActiveLayerSlot(slot)}
          />
        </View>

        {inlineError ? (
          <AppText style={[styles.inlineError, { color: colors.destructive }]}>
            {inlineError}
          </AppText>
        ) : null}

        {inlineInfo ? (
          <AppText style={[styles.inlineInfo, { color: colors.primaryText }]}>
            {inlineInfo}
          </AppText>
        ) : null}
      </ScrollView>

      {/* Action Footer */}
      <View
        style={[
          styles.footer,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.borderSubtle,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => setSaveSheetVisible(true)}
          disabled={isSaving || layers.length === 0}
          activeOpacity={0.85}
          style={[styles.primaryFooterBtn, { backgroundColor: colors.primary }]}
        >
          <AppText style={[styles.primaryFooterText, { color: colors.onPrimary }]}>
            {loadedRecipeId ? "Update Stack" : "Save Stack"}
          </AppText>
        </TouchableOpacity>

        {(!isActiveTrainerLinked || hasFullStackAccess) && (
          <View style={styles.secondaryFooterRow}>
            <TouchableOpacity
              onPress={() => void handleOpenPlanner()}
              activeOpacity={0.8}
              style={[
                styles.secondaryFooterBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Ionicons name="calendar-outline" size={15} color={colors.text} />
              <AppText style={[styles.secondaryFooterText, { color: colors.text }]}>
                Planner
              </AppText>
              {showProBadges ? (
                <Ionicons name="lock-closed" size={11} color={colors.primaryText} />
              ) : null}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => void handleSendToShop()}
              disabled={isSendingToShop}
              activeOpacity={0.8}
              style={[
                styles.secondaryFooterBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Ionicons name="cart-outline" size={15} color={colors.text} />
              <AppText style={[styles.secondaryFooterText, { color: colors.text }]}>
                Shop List
              </AppText>
              {showProBadges ? (
                <Ionicons name="lock-closed" size={11} color={colors.primaryText} />
              ) : null}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleOpenShare}
              activeOpacity={0.8}
              style={[
                styles.secondaryFooterBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Ionicons name="share-social-outline" size={15} color={colors.text} />
              <AppText style={[styles.secondaryFooterText, { color: colors.text }]}>
                Share
              </AppText>
              {showProBadges ? (
                <Ionicons name="lock-closed" size={11} color={colors.primaryText} />
              ) : null}
            </TouchableOpacity>
          </View>
        )}
      </View>

      <AddToPlannerSheet
        visible={plannerSheetVisible}
        recipe={plannerRecipe}
        onClose={() => setPlannerSheetVisible(false)}
        onConfirm={handleConfirmPlanner}
      />

      <StackShareModal
        visible={shareModalVisible}
        onClose={() => setShareModalVisible(false)}
        title={stackTitle}
        archetype={archetype}
        layers={layers}
      />

      <WeeklyFlexReserveSheet
        visible={flexSheetVisible}
        onClose={() => setFlexSheetVisible(false)}
        onUpgradePress={() => {
          setFlexSheetVisible(false);
          router.push({ pathname: "/subscription", params: { feature: "flex_reserve" } } as any);
        }}
      />

      <StackLayerEditorSheet
        visible={Boolean(activeLayerSlot)}
        slot={activeLayerSlot}
        activeLayer={activeSlotLayer}
        candidates={activeSlotCandidates}
        lighterSwapOption={lighterSwapOption}
        onClose={() => setActiveLayerSlot(null)}
        onRemoveOptional={handleRemoveOptionalSlot}
        onStepGrams={handleStepGrams}
        onSelectIngredient={handleSelectIngredient}
      />

      {/* Save Stack Bottom Sheet */}
      <BottomSheetModal
        visible={saveSheetVisible}
        onClose={() => setSaveSheetVisible(false)}
        enableSwipeToDismiss
      >
        <View
          style={[
            styles.sheetBody,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.drawerHeader}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText style={[styles.drawerTitle, { color: colors.text }]}>
                {loadedRecipeId ? "Update Stack" : "Save Stack"}
              </AppText>
              {loadedRecipeId ? (
                <View style={[styles.editingBadge, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                  <AppText style={[styles.editingBadgeText, { color: colors.primaryText }]}>
                    Editing saved Stack
                  </AppText>
                </View>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={() => setSaveSheetVisible(false)}
              activeOpacity={0.75}
              accessibilityLabel="Close save stack sheet"
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
            STACK NAME
          </AppText>
          <TextInput
            value={stackTitle}
            onChangeText={setStackTitle}
            maxLength={60}
            placeholder="Name your Stack"
            placeholderTextColor={colors.textMuted}
            style={[
              styles.titleInput,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                color: colors.text,
              },
            ]}
          />

          <AppText style={[styles.budgetMacros, { color: colors.textSecondary }]}>
            {totals.calories} kcal · {totals.protein}g P · {totals.carbs}g C · {totals.fats}g F
          </AppText>

          <TouchableOpacity
            onPress={() => void handleSaveStack()}
            disabled={isSaving || layers.length === 0}
            activeOpacity={0.85}
            style={[styles.primaryFooterBtn, { backgroundColor: colors.primary }]}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <AppText style={[styles.primaryFooterText, { color: colors.onPrimary }]}>
                {loadedRecipeId ? "Update Stack" : "Confirm Save"}
              </AppText>
            )}
          </TouchableOpacity>
          {loadedRecipeId ? (
            <TouchableOpacity
              onPress={() => void handleSaveStack({ asNew: true })}
              disabled={isSaving || layers.length === 0}
              activeOpacity={0.8}
              style={[
                styles.secondarySaveBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              <AppText style={[styles.secondarySaveBtnText, { color: colors.text }]}>
                Save as New Stack
              </AppText>
            </TouchableOpacity>
          ) : null}
        </View>
      </BottomSheetModal>

      {/* Saved Stacks Picker Bottom Sheet */}
      <BottomSheetModal
        visible={savedSheetVisible}
        onClose={() => setSavedSheetVisible(false)}
        enableSwipeToDismiss
      >
        <View
          style={[
            styles.sheetBody,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              minHeight: 340,
              maxHeight: Math.round(windowHeight * 0.72),
            },
          ]}
        >
          <View style={styles.drawerHeader}>
            <AppText style={[styles.drawerTitle, { color: colors.text }]}>
              Saved Stacks ({savedStacks.length})
            </AppText>
            <TouchableOpacity
              onPress={() => setSavedSheetVisible(false)}
              activeOpacity={0.75}
              accessibilityLabel="Close saved stacks"
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {savedStacks.map((s) => {
              const isLoaded = loadedRecipeId === s.id;
              const archTag = (s.tags || []).find((t) => typeof t === "string" && t.startsWith("stack_"));
              const rawArch = archTag ? archTag.replace("stack_", "") : "";
              const archLabel = STACK_ARCHETYPES.find((a) => a.id === rawArch)?.shortLabel || "Stack";
              return (
                <TouchableOpacity
                  key={String(s.id)}
                  onPress={() => handleLoadSavedStack(s)}
                  activeOpacity={0.8}
                  style={[
                    styles.candidateRow,
                    {
                      backgroundColor: isLoaded ? colors.primarySoft : colors.surfaceSubtle,
                      borderColor: isLoaded ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <AppText style={[styles.candidateName, { color: colors.text, flexShrink: 1 }]} numberOfLines={1}>
                        {s.title}
                      </AppText>
                      <View style={[styles.savedArchPill, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
                        <AppText style={[styles.savedArchText, { color: colors.textSecondary }]}>
                          {archLabel}
                        </AppText>
                      </View>
                    </View>
                    <AppText style={[styles.candidateMeta, { color: colors.textSecondary }]}>
                      {s.calories} kcal · {s.protein}g P · {s.carbs}g C · {s.fats}g F
                    </AppText>
                  </View>
                  {isLoaded ? (
                    <Ionicons name="checkmark-circle" size={18} color={colors.primaryText} />
                  ) : null}
                  <TouchableOpacity
                    onPress={() => {
                      showAppAlert("Delete Stack", `Remove "${s.title}" from your saved Stacks?`, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: () => {
                            void (async () => {
                              const res = await deleteSavedStack(s.id, profile?.id);
                              if (!res.ok) {
                                setInlineError(res.error || "Could not delete your Stack right now.");
                                return;
                              }
                              if (loadedRecipeId === s.id) {
                                setLoadedRecipeId(null);
                              }
                              triggerSaveTick();
                              setInlineInfo("Deleted saved Stack.");
                              void refreshSavedStacks();
                            })();
                          },
                        },
                      ]);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel={`Delete ${s.title}`}
                    style={[styles.savedDeleteBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                  >
                    <Trash2 size={14} color={colors.destructive} />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </BottomSheetModal>

      {/* Target Mode Selector Bottom Sheet */}
      <BottomSheetModal
        visible={budgetSheetVisible}
        onClose={() => setBudgetSheetVisible(false)}
        enableSwipeToDismiss
      >
        <View
          style={[
            styles.sheetBody,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.drawerHeader}>
            <AppText style={[styles.drawerTitle, { color: colors.text }]}>
              Stack Macro Target
            </AppText>
            <TouchableOpacity
              onPress={() => setBudgetSheetVisible(false)}
              activeOpacity={0.75}
              accessibilityLabel="Close target selector"
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {(
            [
              {
                id: "meal_slot" as const,
                label: "Meal Target",
                desc: "Matches your average single meal allowance.",
              },
              {
                id: "remaining_today" as const,
                label: "Remaining Today",
                desc: "Fits into whatever calories and protein you have left today.",
              },
              {
                id: "weekend_flex" as const,
                label: "Weekend Flex",
                desc: isFlexReserveActive
                  ? `Includes your +${weekendFlexBudgetKcal} kcal banked Weekly Flex Reserve.`
                  : "Adds a +500 kcal weekend allowance to your meal target.",
              },
            ]
          ).map((opt) => {
            const active = budgetMode === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => {
                  setBudgetMode(opt.id);
                  setBudgetSheetVisible(false);
                }}
                activeOpacity={0.8}
                style={[
                  styles.candidateRow,
                  {
                    backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: active ? colors.primary : colors.borderSubtle,
                  },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText style={[styles.candidateName, { color: colors.text }]}>
                    {opt.label}
                  </AppText>
                  <AppText style={[styles.candidateMeta, { color: colors.textSecondary }]}>
                    {opt.desc}
                  </AppText>
                </View>
                {active ? (
                  <Ionicons name="checkmark-circle" size={18} color={colors.primaryText} />
                ) : null}
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            onPress={() => {
              setBudgetSheetVisible(false);
              setFlexSheetVisible(true);
            }}
            activeOpacity={0.8}
            style={[
              styles.flexInlineRow,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <AppText style={[styles.flexInlineText, { color: colors.textSecondary }]} numberOfLines={1}>
              {isFlexReserveActive
                ? `Weekly Flex Reserve: +${weekendFlexBudgetKcal} kcal banked`
                : "Configure Weekly Flex Reserve"}
            </AppText>
            <AppText style={[styles.flexInlineLink, { color: colors.primaryText }]}>
              Configure
            </AppText>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerFlexBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  headerFlexText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  budgetCard: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  compactTargetPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  targetChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  editingBadge: {
    alignSelf: "flex-start",
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  editingBadgeText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10.5,
  },
  secondarySaveBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  secondarySaveBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13.5,
  },
  savedArchPill: {
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  savedArchText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10,
  },
  savedDeleteBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  compactTargetText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  carouselSection: {
    gap: 10,
  },
  carouselSlide: {
    alignItems: "center",
  },
  carouselCard: {
    width: "100%",
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: "center",
    gap: 6,
  },
  carouselImage: {
    width: 148,
    height: 148,
  },
  carouselChipLabel: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  heroMeta: {
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 2,
  },
  heroTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 17,
  },
  heroSub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 16,
  },
  budgetStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  budgetKcal: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
    fontVariant: ["tabular-nums"],
  },
  budgetMacros: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  fitActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  undoBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  undoBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  fitBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  fitBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 16,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionLabel: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  titleInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 14,
  },
  flexInlineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  flexInlineText: {
    flex: 1,
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  flexInlineLink: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  withinBudgetPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  withinBudgetText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  fitDiffBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 4,
  },
  fitDiffHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  fitDiffTitle: {
    flex: 1,
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  fitDiffDelta: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  fitDiffLine: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  sheetBody: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: 12,
  },
  drawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  drawerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
  },
  candidateRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  candidateName: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
  candidateMeta: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  noticeCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  noticeText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  noticeBtn: {
    alignSelf: "flex-start",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  noticeBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  inlineError: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12,
  },
  inlineInfo: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12,
  },
  footer: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
  },
  primaryFooterBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryFooterText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  secondaryFooterRow: {
    flexDirection: "row",
    gap: 8,
  },
  secondaryFooterBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  secondaryFooterText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  miniProTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1,
  },
  miniProTagText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.4,
  },
});

