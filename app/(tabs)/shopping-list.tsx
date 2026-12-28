import { useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CustomAlert, showAppAlert } from "../../components/CustomAlert";
import { PlannerView } from "../../components/planner/PlannerView";
import { ShopView } from "../../components/planner/ShopView";
import { AppText } from "../../components/ui/AppText";
import { PendingSyncPill } from "../../components/ui/PendingSyncPill";
import { ProfileAvatarButton } from "../../components/ui/ProfileAvatarButton";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { getOrGenerateDailyInstance, SwapCandidate } from "../../services/mealEngineService";
import {
  aggregatePlannerIngredients,
  deleteWeeklyPlanTemplate,
  fetchSavedWeeklyPlans,
  formatWeekTitle,
  getWeekStartDate,
  loadWeeklyMealPlan,
  removeMealFromPlanner,
  reuseWeeklyPlan,
  saveWeeklyMealPlan,
  saveWeeklyPlanTemplate,
  updatePlannedMealServings,
} from "../../services/mealPlannerService";
import {
  clearClearedShopSignature,
  clearShoppingList,
  computeIngredientsHash,
  getClearedShopSignature,
  getShopWeekStartDate,
  loadAddedRecipeIngredients,
  loadManualStaples,
  loadShoppingList,
  saveClearedShopSignature,
  saveManualStaples,
  saveShoppingList,
  saveShopWeekStartDate,
} from "../../services/shoppingListService";
import { ChecklistSection, PlannedMealItem, WeeklyMealPlan } from "../../types/database";
import { consolidateShoppingList, deriveShoppingItemKey } from "../../utils/ukShoppingConsolidator";

function collectCheckedKeys(sections: ChecklistSection[]): Set<string> {
  const keys = new Set<string>();
  for (const sec of sections) {
    for (const it of sec.data || []) {
      if (it.checked) {
        keys.add(it.itemKey || deriveShoppingItemKey(it.text));
      }
    }
  }
  return keys;
}

export default function PlannerAndShopScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const { hasFeature } = useEntitlements();
  const { isTrainingDay, effectiveTargets } = useDailyBlueprint();
  const hasMealPlannerAccess = hasFeature("ai_meal_planner");
  const userId = profile?.id;

  const [activeSegment, setActiveSegment] = useState<"planner" | "shop">(
    params.tab === "shop" ? "shop" : "planner"
  );
  const [prevTabParam, setPrevTabParam] = useState(params.tab);
  if (params.tab !== prevTabParam) {
    setPrevTabParam(params.tab);
    if (params.tab === "shop" || params.tab === "planner") {
      setActiveSegment(params.tab);
    } else if (params.tab === "today") {
      setActiveSegment("planner");
    }
  }

  const [isAutoFilling, setIsAutoFilling] = useState(false);

  const weekStartDate = getWeekStartDate();
  const [plan, setPlan] = useState<WeeklyMealPlan>({
    user_id: userId || "",
    week_start_date: weekStartDate,
    title: formatWeekTitle(weekStartDate),
    meals: [],
  });
  const [savedPlans, setSavedPlans] = useState<WeeklyMealPlan[]>([]);
  const [isLoadingPlanner, setIsLoadingPlanner] = useState(false);

  const [raw, setRaw] = useState<string[]>([]);
  const [sections, setSections] = useState<ChecklistSection[]>([]);
  const [staples, setStaples] = useState<string[]>([]);
  const [addedRecipeIngs, setAddedRecipeIngs] = useState<string[]>([]);
  const [isLoadingShop, setIsLoadingShop] = useState(false);
  const [alert, setAlert] = useState({ visible: false, title: "", message: "" });

  const [clearedSignature, setClearedSignature] = useState<string | null>(null);
  const [isStalePreviousWeek, setIsStalePreviousWeek] = useState(false);

  const loadAllData = useCallback(async () => {
    if (!userId) return;
    setIsLoadingPlanner(true);
    setIsLoadingShop(true);
    try {
      const [loadedPlan, loadedSaved, shopRes, loadedStaples, loadedAddedRecipes, savedClearedSig, shopWeekStart] = await Promise.all([
        loadWeeklyMealPlan(userId, weekStartDate),
        fetchSavedWeeklyPlans(userId, weekStartDate),
        loadShoppingList(userId),
        loadManualStaples(userId),
        loadAddedRecipeIngredients(userId),
        getClearedShopSignature(userId),
        getShopWeekStartDate(userId),
      ]);
      setPlan(loadedPlan);
      setSavedPlans(loadedSaved);
      setClearedSignature(savedClearedSig);
      setStaples(loadedStaples);
      setAddedRecipeIngs(loadedAddedRecipes);

      const hasExistingItems = shopRes.sections.length > 0 || shopRes.rawIngredients.length > 0;
      const isEmptyNewWeek = loadedPlan.meals.length === 0;

      if (isEmptyNewWeek && hasExistingItems && shopWeekStart && shopWeekStart < weekStartDate) {
        // Week rolled over with 0 meals planned: archive prior week & reset to manual staples only
        await clearShoppingList(userId);
        await saveShopWeekStartDate(weekStartDate, userId);
        const nextRaw = [...loadedStaples];
        const nextSections = nextRaw.length > 0 ? consolidateShoppingList(nextRaw) : [];
        setRaw(nextRaw);
        setSections(nextSections);
        setIsStalePreviousWeek(false);
        await saveShoppingList(nextRaw, nextSections, userId);
      } else {
        setRaw(shopRes.rawIngredients);
        if (shopRes.sections.length === 0 && shopRes.rawIngredients.length > 0) {
          const consolidated = consolidateShoppingList(shopRes.rawIngredients);
          setSections(consolidated);
          void saveShoppingList(shopRes.rawIngredients, consolidated, userId);
        } else {
          setSections(shopRes.sections);
        }
        const looksStaleLegacy =
          isEmptyNewWeek &&
          !shopWeekStart &&
          hasExistingItems &&
          shopRes.rawIngredients.length > loadedStaples.length;
        setIsStalePreviousWeek(looksStaleLegacy);
      }
    } catch (err) {
      console.warn("[planner-shop] Failed loading data:", err);
    } finally {
      setIsLoadingPlanner(false);
      setIsLoadingShop(false);
    }
  }, [userId, weekStartDate]);

  useFocusEffect(
    useCallback(() => {
      void loadAllData();
    }, [loadAllData])
  );

  const lastSyncedSigRef = useRef<string>("");
  const sectionsRef = useRef<ChecklistSection[]>(sections);
  useEffect(() => {
    sectionsRef.current = sections;
  }, [sections]);

  useEffect(() => {
    if (activeSegment !== "shop" || !userId || isLoadingPlanner || isLoadingShop) return;
    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const planSig = computeIngredientsHash(plannerIngs);
    const isPlanCleared = Boolean(clearedSignature && clearedSignature === planSig);
    const activePlanIngs = isPlanCleared ? [] : plannerIngs;
    const combinedRaw = [...activePlanIngs, ...addedRecipeIngs, ...staples];

    if (combinedRaw.length === 0) {
      if (sectionsRef.current.length > 0) {
        setRaw([]);
        setSections([]);
      }
      return;
    }

    const currentSig = computeIngredientsHash(combinedRaw);
    // Rebuild if signature changed OR if cached sections have unconsolidated legacy items without itemKey
    const hasUnconsolidatedCache =
      sectionsRef.current.length > 0 &&
      sectionsRef.current.some((s) => (s.data || []).some((it) => !it.itemKey));
    if (currentSig === lastSyncedSigRef.current && sectionsRef.current.length > 0 && !hasUnconsolidatedCache) {
      return;
    }
    lastSyncedSigRef.current = currentSig;

    const prevCheckedKeys = collectCheckedKeys(sectionsRef.current);
    const consolidatedSections = consolidateShoppingList(combinedRaw, prevCheckedKeys);
    setRaw(combinedRaw);
    setSections(consolidatedSections);
    setIsStalePreviousWeek(false);
    void saveShopWeekStartDate(weekStartDate, userId);
    void saveShoppingList(combinedRaw, consolidatedSections, userId);
  }, [activeSegment, userId, weekStartDate, plan.meals, staples, addedRecipeIngs, isLoadingPlanner, isLoadingShop, clearedSignature]);
  const handleUpdateServings = async (mealId: string, nextServings: number) => {
    if (!userId) return;
    const updated = await updatePlannedMealServings(userId, weekStartDate, mealId, nextServings);
    setPlan(updated);
  };

  const handleRemoveMeal = async (mealId: string) => {
    if (!userId) return;
    const updated = await removeMealFromPlanner(userId, weekStartDate, mealId);
    setPlan(updated);
  };

  const handleReuseWeek = async (sourcePlan: WeeklyMealPlan) => {
    if (!userId) return;
    const updated = await reuseWeeklyPlan(userId, sourcePlan, weekStartDate);
    setPlan(updated);
    triggerSaveTick();
  };

  const handleSaveWeekTemplate = async (title: string) => {
    if (!userId || plan.meals.length === 0) return;
    await saveWeeklyPlanTemplate(userId, title, plan.meals);
    const refreshed = await fetchSavedWeeklyPlans(userId, weekStartDate);
    setSavedPlans(refreshed);
    triggerSaveTick();
  };

  const handleDeleteSavedTemplate = async (target: WeeklyMealPlan) => {
    if (!userId) return;
    const key = target.id || target.week_start_date;
    await deleteWeeklyPlanTemplate(userId, key);
    const refreshed = await fetchSavedWeeklyPlans(userId, weekStartDate);
    setSavedPlans(refreshed);
  };

  const handleAutoFillDay = async (dayIndex: number, dateStr: string) => {
    if (!userId || isAutoFilling) return;
    setIsAutoFilling(true);
    try {
      const avoidRecipeIds = Array.from(
        new Set(
          plan.meals
            .filter((m) => m.dayIndex !== dayIndex && m.recipeId)
            .map((m) => String(m.recipeId))
        )
      );

      // Compute training day status for the target weekday (0=Mon..6=Sun)
      const jsWeekday = (dayIndex + 1) % 7; // Convert Mon=0..Sun=6 to JS Sun=0..Sat=6
      const todayMonIndex = (new Date().getDay() + 6) % 7;
      const profileTrainingDays = Array.isArray(profile?.training_days) ? profile.training_days : [1, 3, 5];
      const dayIsTrainingDay =
        dayIndex === todayMonIndex ? isTrainingDay : profileTrainingDays.includes(jsWeekday);

      const baseCal = Number(profile?.target_calories) || effectiveTargets.calories;
      const basePro = Number(profile?.target_protein) || effectiveTargets.protein;
      const baseCarbs = Number(profile?.target_carbs) || effectiveTargets.carbs;
      const baseFats = Number(profile?.target_fats) || effectiveTargets.fats;
      const dayTargets =
        dayIndex === todayMonIndex
          ? effectiveTargets
          : (() => {
              const cals = dayIsTrainingDay
                ? Math.round(baseCal + baseCarbs * 0.15 * 4)
                : Math.round(baseCal - baseCarbs * 0.2 * 4);
              const carbs = dayIsTrainingDay
                ? Math.round(baseCarbs * 1.15)
                : Math.round(baseCarbs * 0.8);
              return {
                ...effectiveTargets,
                calories: cals,
                protein: basePro,
                carbs,
                fats: baseFats,
                target_calories: cals,
                target_protein: basePro,
                target_carbs: carbs,
                target_fats: baseFats,
              };
            })();

      const inst = await getOrGenerateDailyInstance({
        userId,
        dateStr,
        isTrainingDay: dayIsTrainingDay,
        effectiveTargets: dayTargets,
        forceRegenerate: true,
        avoidRecipeIds,
      });
      if (!inst || !Array.isArray(inst.slots) || inst.slots.length === 0) {
        setAlert({
          visible: true,
          title: "No Suggestions Available",
          message: "Check your dietary filters and try again.",
        });
        return;
      }
      const nowIso = new Date().toISOString();
      const generatedForDay: PlannedMealItem[] = inst.slots
        .filter((s) => s.recipe_id)
        .map((s: any, idx) => {
          const mult = Math.max(0.5, Number(s.servings) || 1);
          const perServingCal =
            typeof s.base_calories === "number" && s.base_calories > 0
              ? Math.round(s.base_calories)
              : Math.round((Number(s.calories) || 0) / mult);
          const perServingPro =
            typeof s.base_protein === "number" && s.base_protein >= 0
              ? Math.round(s.base_protein)
              : Math.round((Number(s.protein) || 0) / mult);
          const perServingCarb =
            typeof s.base_carbs === "number" && s.base_carbs >= 0
              ? Math.round(s.base_carbs)
              : Math.round((Number(s.carbs) || 0) / mult);
          const perServingFat =
            typeof s.base_fats === "number" && s.base_fats >= 0
              ? Math.round(s.base_fats)
              : Math.round((Number(s.fats) || 0) / mult);
          return {
            id: `plan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            recipeId: String(s.recipe_id!),
            title: s.title,
            imageUrl: s.image_url || undefined,
            dayIndex,
            mealType: s.meal_type,
            slotId: s.user_slot_id || undefined,
            slotLabel: s.label,
            servings: mult,
            calories: perServingCal,
            protein: perServingPro,
            carbs: perServingCarb,
            fats: perServingFat,
            ingredients: Array.isArray(s.ingredients) ? s.ingredients : [],
            addedAt: nowIso,
          };
        });

      const keptMeals = plan.meals.filter((m) => m.dayIndex !== dayIndex);
      const updated = await saveWeeklyMealPlan(
        userId,
        weekStartDate,
        [...keptMeals, ...generatedForDay],
        plan.title
      );
      setPlan(updated);
      triggerSaveTick();
    } catch {
      setAlert({
        visible: true,
        title: "Auto-Fill Unavailable",
        message: "Could not generate a day plan right now. Please try again.",
      });
    } finally {
      setIsAutoFilling(false);
    }
  };

  const handleSwapMeal = async (mealId: string, candidate: SwapCandidate) => {
    if (!userId) return;
    const mult = Math.max(0.5, Number(candidate.servings) || 1);
    const candAny = candidate as any;
    const perServingCal =
      typeof candAny.base_calories === "number" && candAny.base_calories > 0
        ? Math.round(candAny.base_calories)
        : Math.round((Number(candidate.calories) || 0) / mult);
    const perServingPro =
      typeof candAny.base_protein === "number" && candAny.base_protein >= 0
        ? Math.round(candAny.base_protein)
        : Math.round((Number(candidate.protein) || 0) / mult);
    const perServingCarb =
      typeof candAny.base_carbs === "number" && candAny.base_carbs >= 0
        ? Math.round(candAny.base_carbs)
        : Math.round((Number(candidate.carbs) || 0) / mult);
    const perServingFat =
      typeof candAny.base_fats === "number" && candAny.base_fats >= 0
        ? Math.round(candAny.base_fats)
        : Math.round((Number(candidate.fats) || 0) / mult);

    const nextMeals = plan.meals.map((m) =>
      m.id === mealId
        ? {
            ...m,
            recipeId: String(candidate.recipe_id),
            title: candidate.title,
            imageUrl: candidate.image_url || undefined,
            servings: mult,
            calories: perServingCal,
            protein: perServingPro,
            carbs: perServingCarb,
            fats: perServingFat,
            ingredients: candidate.ingredients,
          }
        : m
    );
    const updated = await saveWeeklyMealPlan(userId, weekStartDate, nextMeals, plan.title);
    setPlan(updated);
    triggerSaveTick();
  };

  const handleRegenerateFromPlan = async () => {
    if (!userId) return;
    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const combinedRaw = [...plannerIngs, ...addedRecipeIngs, ...staples];

    if (combinedRaw.length === 0) {
      setAlert({
        visible: true,
        title: "NOTHING TO SYNC",
        message: "Schedule meals in your Weekly Plan or add staples in Active Shop first.",
      });
      return;
    }

    await clearClearedShopSignature(userId);
    setClearedSignature(null);
    const nextSig = computeIngredientsHash(combinedRaw);
    lastSyncedSigRef.current = nextSig;

    const prevCheckedKeys = collectCheckedKeys(sectionsRef.current);
    const consolidatedSections = consolidateShoppingList(combinedRaw, prevCheckedKeys);
    setActiveSegment("shop");
    setRaw(combinedRaw);
    setSections(consolidatedSections);
    setIsStalePreviousWeek(false);
    await saveShopWeekStartDate(weekStartDate, userId);
    await saveShoppingList(combinedRaw, consolidatedSections, userId);
    triggerSaveTick();
  };

  const handleClearWeek = () => {
    if (!userId || plan.meals.length === 0) return;
    showAppAlert(
      "Clear Weekly Plan",
      `Remove all ${plan.meals.length} planned meal${plan.meals.length === 1 ? "" : "s"} from this week?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear Week",
          style: "destructive",
          onPress: async () => {
            const updated = await saveWeeklyMealPlan(userId, weekStartDate, [], plan.title);
            setPlan(updated);
            triggerSaveTick();
          },
        },
      ]
    );
  };

  const handleClearStaleWeek = async () => {
    if (!userId) return;
    await clearShoppingList(userId);
    await saveShopWeekStartDate(weekStartDate, userId);
    const nextRaw = [...staples];
    const nextSections = nextRaw.length > 0 ? consolidateShoppingList(nextRaw) : [];
    lastSyncedSigRef.current = computeIngredientsHash(nextRaw);
    setRaw(nextRaw);
    setSections(nextSections);
    setIsStalePreviousWeek(false);
    await saveShoppingList(nextRaw, nextSections, userId);
    triggerSaveTick();
  };
  const handleToggleItem = (sectionIndex: number, itemId: string) => {
    const nextSections = sections.map((sec, idx) =>
      idx !== sectionIndex
        ? sec
        : {
            ...sec,
            data: sec.data.map((it) =>
              it.id === itemId ? { ...it, checked: !it.checked } : it
            ),
          }
    );
    setSections(nextSections);
    void saveShoppingList(raw, nextSections, userId);
  };

  const handleAddStaple = (text: string) => {
    if (!userId) return;
    if (staples.some((s) => s.toLowerCase() === text.toLowerCase())) return;
    const nextStaples = [...staples, text];
    setStaples(nextStaples);
    void saveManualStaples(nextStaples, userId);

    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const planSig = computeIngredientsHash(plannerIngs);
    const activePlanIngs = clearedSignature && clearedSignature === planSig ? [] : plannerIngs;
    const nextRaw = [...activePlanIngs, ...addedRecipeIngs, ...nextStaples];
    const nextSig = computeIngredientsHash(nextRaw);
    lastSyncedSigRef.current = nextSig;

    const prevCheckedKeys = collectCheckedKeys(sectionsRef.current);
    const nextSections = consolidateShoppingList(nextRaw, prevCheckedKeys);
    setRaw(nextRaw);
    setSections(nextSections);
    void saveShoppingList(nextRaw, nextSections, userId);
  };

  const handleRemoveStaple = (text: string) => {
    if (!userId) return;
    const nextStaples = staples.filter((s) => s !== text);
    setStaples(nextStaples);
    void saveManualStaples(nextStaples, userId);

    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const planSig = computeIngredientsHash(plannerIngs);
    const activePlanIngs = clearedSignature && clearedSignature === planSig ? [] : plannerIngs;
    const nextRaw = [...activePlanIngs, ...addedRecipeIngs, ...nextStaples];
    const nextSig = computeIngredientsHash(nextRaw);
    lastSyncedSigRef.current = nextSig;

    if (nextRaw.length === 0) {
      setRaw([]);
      setSections([]);
      void saveShoppingList([], [], userId);
      return;
    }

    const prevCheckedKeys = collectCheckedKeys(sectionsRef.current);
    const nextSections = consolidateShoppingList(nextRaw, prevCheckedKeys);
    setRaw(nextRaw);
    setSections(nextSections);
    void saveShoppingList(nextRaw, nextSections, userId);
  };

  const handleClearShop = () => {
    showAppAlert("Clear Active Shop", "Remove all items from your current Active Shop?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear Shop",
        style: "destructive",
        onPress: async () => {
          const plannerIngs = aggregatePlannerIngredients(plan.meals);
          const planSig = computeIngredientsHash(plannerIngs);
          setClearedSignature(planSig);
          lastSyncedSigRef.current = "";
          setAddedRecipeIngs([]);
          setRaw([]);
          setSections([]);
          await Promise.all([
            saveClearedShopSignature(planSig, userId),
            clearShoppingList(userId),
          ]);
          triggerSaveTick();
        },
      },
    ]);
  };

  const ctaTextColor = colors.onPrimary;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <AppText style={[styles.headerTitle, { color: colors.text, flex: 1 }]} numberOfLines={1}>
            Planner &amp; Shop
          </AppText>
          <ProfileAvatarButton />
        </View>

        <View
          style={[
            styles.segmentBar,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          {(["planner", "shop"] as const).map((seg) => {
            const active = activeSegment === seg;
            return (
              <TouchableOpacity
                key={seg}
                activeOpacity={0.85}
                onPress={() => setActiveSegment(seg)}
                style={[
                  styles.segmentBtn,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <AppText
                  numberOfLines={1}
                  style={[
                    styles.segmentBtnText,
                    { color: active ? ctaTextColor : colors.textSecondary },
                  ]}
                >
                  {seg === "planner" ? "Weekly Plan" : "Shop"}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {activeSegment === "shop" && userId ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 6 }}>
          <PendingSyncPill userId={userId} />
        </View>
      ) : null}

      {activeSegment === "planner" ? (
        <PlannerView
          plan={plan}
          savedPlans={savedPlans}
          isLoading={isLoadingPlanner}
          isSyncingToShop={false}
          isAutoFilling={isAutoFilling}
          hasMealPlannerAccess={hasMealPlannerAccess}
          onUpdateServings={handleUpdateServings}
          onRemoveMeal={handleRemoveMeal}
          onReuseWeek={handleReuseWeek}
          onSaveWeek={handleSaveWeekTemplate}
          onDeleteSavedPlan={handleDeleteSavedTemplate}
          onSyncAndOptimiseToShop={handleRegenerateFromPlan}
          onAutoFillDay={handleAutoFillDay}
          onSwapMeal={handleSwapMeal}
          onClearWeek={handleClearWeek}
        />
      ) : (
        <ShopView
          sections={sections}
          staples={staples}
          isLoading={isLoadingShop}
          hasPlannedMeals={plan.meals.length > 0}
          isPlanSuppressed={Boolean(
            clearedSignature &&
              plan.meals.length > 0 &&
              clearedSignature === computeIngredientsHash(aggregatePlannerIngredients(plan.meals))
          )}
          isStalePreviousWeek={isStalePreviousWeek}
          onClearStaleWeek={() => void handleClearStaleWeek()}
          onToggleItem={handleToggleItem}
          onAddStaple={handleAddStaple}
          onRemoveStaple={handleRemoveStaple}
          onRegenerateFromPlan={handleRegenerateFromPlan}
          onClearShop={handleClearShop}
        />
      )}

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
const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
  },
  headerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 22,
    letterSpacing: -0.3,
  },
  segmentBar: {
    flexDirection: "row",
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  segmentBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 13,
  },
});