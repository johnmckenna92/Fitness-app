import { useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { CustomAlert, showAppAlert } from "../../components/CustomAlert";
import { PlannerView } from "../../components/planner/PlannerView";
import { ShopView } from "../../components/planner/ShopView";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { AisleGroup, optimizeShoppingList } from "../../lib/gemini";
import { getOrGenerateDailyInstance, SwapCandidate } from "../../services/mealEngineService";
import {
  aggregatePlannerIngredients,
  fetchSavedWeeklyPlans,
  formatWeekTitle,
  getWeekStartDate,
  loadWeeklyMealPlan,
  removeMealFromPlanner,
  reuseWeeklyPlan,
  saveWeeklyMealPlan,
  updatePlannedMealServings,
} from "../../services/mealPlannerService";
import {
  clearClearedShopSignature,
  clearShoppingList,
  computeIngredientsHash,
  getClearedShopSignature,
  loadManualStaples,
  loadShoppingList,
  saveClearedShopSignature,
  saveLastOptimizedHash,
  saveManualStaples,
  saveShoppingList,
} from "../../services/shoppingListService";
import { ChecklistSection, PlannedMealItem, WeeklyMealPlan } from "../../types/database";

function autoGroupIngredientsByAisle(rawIngredients: string[]): ChecklistSection[] {
  const buckets: Record<string, string[]> = {
    "Produce & Fresh": [],
    "Meat, Fish & Poultry": [],
    "Dairy & Eggs": [],
    "Tins, Grains & Pantry": [],
    "Bakery & Other": [],
  };

  for (const item of rawIngredients) {
    const clean = item.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (/(chicken|beef|pork|mince|steak|salmon|cod|tuna|prawn|turkey|bacon|sausage|lamb|fish)/.test(lower)) {
      buckets["Meat, Fish & Poultry"].push(clean);
    } else if (/(milk|cheese|cheddar|mozzarella|yoghurt|yogurt|butter|cream|egg|skyr|feta|whey)/.test(lower)) {
      buckets["Dairy & Eggs"].push(clean);
    } else if (/(apple|banana|onion|garlic|tomato|pepper|spinach|broccoli|carrot|courgette|aubergine|potato|lettuce|berry|berries|lemon|lime|avocado|mushroom|herb|coriander|parsley)/.test(lower)) {
      buckets["Produce & Fresh"].push(clean);
    } else if (/(rice|pasta|oat|flour|oil|olive|tin|can|bean|lentil|sauce|spice|salt|pepper|stock|honey|sugar|vinegar|noodle|quinoa|chickpea)/.test(lower)) {
      buckets["Tins, Grains & Pantry"].push(clean);
    } else {
      buckets["Bakery & Other"].push(clean);
    }
  }

  return Object.entries(buckets)
    .filter(([, items]) => items.length > 0)
    .map(([aisle, items], gIdx) => ({
      aisle,
      data: items.map((text, idx) => ({
        id: `auto-${gIdx}-${idx}-${text}`,
        text,
        checked: false,
      })),
    }));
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
  const [isLoadingShop, setIsLoadingShop] = useState(false);
  const [isSyncingShop, setIsSyncingShop] = useState(false);
  const [alert, setAlert] = useState({ visible: false, title: "", message: "" });

  const [clearedSignature, setClearedSignature] = useState<string | null>(null);

  const loadAllData = useCallback(async () => {
    if (!userId) return;
    setIsLoadingPlanner(true);
    setIsLoadingShop(true);
    try {
      const [loadedPlan, loadedSaved, shopRes, loadedStaples, savedClearedSig] = await Promise.all([
        loadWeeklyMealPlan(userId, weekStartDate),
        fetchSavedWeeklyPlans(userId, weekStartDate),
        loadShoppingList(userId),
        loadManualStaples(userId),
        getClearedShopSignature(userId),
      ]);
      setPlan(loadedPlan);
      setSavedPlans(loadedSaved);
      setClearedSignature(savedClearedSig);
      setRaw(shopRes.rawIngredients);
      if (shopRes.sections.length === 0 && shopRes.rawIngredients.length > 0) {
        const auto = autoGroupIngredientsByAisle(shopRes.rawIngredients);
        setSections(auto);
        void saveShoppingList(shopRes.rawIngredients, auto, userId);
      } else {
        setSections(shopRes.sections);
      }
      setStaples(loadedStaples);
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

  const lastAutoHashRef = useRef<string>("");
  const sectionsRef = useRef<ChecklistSection[]>(sections);
  sectionsRef.current = sections;

  useEffect(() => {
    if (activeSegment !== "shop" || !userId || isLoadingPlanner || isLoadingShop) return;
    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const combinedRaw = [...plannerIngs, ...staples];
    if (combinedRaw.length === 0) return;
    const currentHash = computeIngredientsHash(combinedRaw);
    if (clearedSignature && clearedSignature === currentHash && sectionsRef.current.length === 0) {
      return;
    }
    if (currentHash === lastAutoHashRef.current && sectionsRef.current.length > 0) return;
    lastAutoHashRef.current = currentHash;

    // Immediate deterministic UK aisle grouping, followed by background UK pack optimisation
    const prevCheckedByText = new Set(
      sectionsRef.current.flatMap((s) => s.data).filter((it) => it.checked).map((it) => it.text.trim().toLowerCase())
    );
    const immediateSections = autoGroupIngredientsByAisle(combinedRaw).map((sec) => ({
      ...sec,
      data: sec.data.map((it) => ({ ...it, checked: prevCheckedByText.has(it.text.trim().toLowerCase()) })),
    }));
    setRaw(combinedRaw);
    setSections(immediateSections);
    void saveShoppingList(combinedRaw, immediateSections, userId);

    setIsSyncingShop(true);
    optimizeShoppingList(combinedRaw)
      .then((aisleGroups) => {
        const nextSections: ChecklistSection[] = aisleGroups.map((group, gIdx) => ({
          aisle: group.aisle,
          data: group.items.map((item, idx) => ({
            id: `${gIdx}-${idx}-${item}`,
            text: item,
            checked: prevCheckedByText.has(item.trim().toLowerCase()),
          })),
        }));
        setSections(nextSections);
        void saveShoppingList(combinedRaw, nextSections, userId);
        void saveLastOptimizedHash(currentHash, userId);
      })
      .catch(() => {
        // Keep immediate deterministic grouping on offline/quota limit
      })
      .finally(() => {
        setIsSyncingShop(false);
      });
  }, [activeSegment, userId, plan.meals, staples, isLoadingPlanner, isLoadingShop, clearedSignature]);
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

  const handleAutoFillDay = async (dayIndex: number, dateStr: string) => {
    if (!userId || isAutoFilling) return;
    setIsAutoFilling(true);
    try {
      const inst = await getOrGenerateDailyInstance({
        userId,
        dateStr,
        isTrainingDay,
        effectiveTargets,
        forceRegenerate: true,
      });
      if (!inst || !Array.isArray(inst.slots) || inst.slots.length === 0) {
        Toast.show({ type: "info", text1: "No Suggestions Available", text2: "Check your dietary filters and try again." });
        return;
      }
      const nowIso = new Date().toISOString();
      const generatedForDay: PlannedMealItem[] = inst.slots
        .filter((s) => s.recipe_id)
        .map((s, idx) => ({
          id: `plan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          recipeId: String(s.recipe_id!),
          title: s.title,
          imageUrl: s.image_url || undefined,
          dayIndex,
          mealType: s.meal_type,
          slotId: (s as any).user_slot_id || undefined,
          slotLabel: s.label,
          servings: Math.max(0.5, Number(s.servings) || 1),
          calories: Number(s.calories) || 0,
          protein: Number(s.protein) || 0,
          carbs: Number(s.carbs) || 0,
          fats: Number(s.fats) || 0,
          ingredients: Array.isArray(s.ingredients) ? s.ingredients : [],
          addedAt: nowIso,
        }));

      const keptMeals = plan.meals.filter((m) => m.dayIndex !== dayIndex);
      const updated = await saveWeeklyMealPlan(
        userId,
        weekStartDate,
        [...keptMeals, ...generatedForDay],
        plan.title
      );
      setPlan(updated);
      triggerSaveTick();
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Auto-Fill Failed", text2: err?.message || "Could not generate day plan." });
    } finally {
      setIsAutoFilling(false);
    }
  };

  const handleSwapMeal = async (mealId: string, candidate: SwapCandidate) => {
    if (!userId) return;
    const nextMeals = plan.meals.map((m) =>
      m.id === mealId
        ? {
            ...m,
            recipeId: String(candidate.recipe_id),
            title: candidate.title,
            imageUrl: candidate.image_url || undefined,
            servings: Math.max(0.5, Number(candidate.servings) || 1),
            calories: candidate.calories,
            protein: candidate.protein,
            carbs: candidate.carbs,
            fats: candidate.fats,
            ingredients: candidate.ingredients,
          }
        : m
    );
    const updated = await saveWeeklyMealPlan(userId, weekStartDate, nextMeals, plan.title);
    setPlan(updated);
    triggerSaveTick();
  };

  const handleSyncAndOptimiseFromPlanner = async () => {
    if (!userId) return;
    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const combinedRaw = [...plannerIngs, ...staples];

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
    lastAutoHashRef.current = computeIngredientsHash(combinedRaw);
    setActiveSegment("shop");
    setRaw(combinedRaw);
    setIsSyncingShop(true);

    const prevCheckedByText = new Set(
      sections
        .flatMap((s) => s.data)
        .filter((it) => it.checked)
        .map((it) => it.text.trim().toLowerCase())
    );

    try {
      const aisleGroups: AisleGroup[] = await optimizeShoppingList(combinedRaw);
      const nextSections: ChecklistSection[] = aisleGroups.map((group, gIdx) => ({
        aisle: group.aisle,
        data: group.items.map((item, idx) => ({
          id: `${gIdx}-${idx}-${item}`,
          text: item,
          checked: prevCheckedByText.has(item.trim().toLowerCase()),
        })),
      }));
      const nextHash = computeIngredientsHash(combinedRaw);
      setSections(nextSections);
      await Promise.all([
        saveShoppingList(combinedRaw, nextSections, userId),
        saveLastOptimizedHash(nextHash, userId),
      ]);
      triggerSaveTick();
    } catch {
      const fallbackSections = autoGroupIngredientsByAisle(combinedRaw).map((sec) => ({
        ...sec,
        data: sec.data.map((it) => ({
          ...it,
          checked: prevCheckedByText.has(it.text.trim().toLowerCase()),
        })),
      }));
      setSections(fallbackSections);
      await saveShoppingList(combinedRaw, fallbackSections, userId);
      Toast.show({
        type: "info",
        text1: "Grouped by Aisle",
        text2: "Synced planner items using local UK aisle grouping.",
      });
    } finally {
      setIsSyncingShop(false);
    }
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

    const nextRaw = [...raw, text];
    setRaw(nextRaw);
    const updatedSections = [...sections];
    const otherIdx = updatedSections.findIndex((s) => s.aisle === "Bakery & Other");
    const newItem = { id: `staple-${Date.now()}-${text}`, text, checked: false };
    if (otherIdx >= 0) {
      updatedSections[otherIdx] = {
        ...updatedSections[otherIdx],
        data: [...updatedSections[otherIdx].data, newItem],
      };
    } else {
      updatedSections.push({ aisle: "Bakery & Other", data: [newItem] });
    }
    setSections(updatedSections);
    void saveShoppingList(nextRaw, updatedSections, userId);
  };

  const handleRemoveStaple = (text: string) => {
    if (!userId) return;
    const nextStaples = staples.filter((s) => s !== text);
    setStaples(nextStaples);
    void saveManualStaples(nextStaples, userId);
  };

  const handleClearShop = () => {
    showAppAlert("Clear Active Shop", "Remove all items from your current Active Shop?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear Shop",
        style: "destructive",
        onPress: async () => {
          const plannerIngs = aggregatePlannerIngredients(plan.meals);
          const sig = computeIngredientsHash([...plannerIngs, ...staples]);
          setClearedSignature(sig);
          lastAutoHashRef.current = sig;
          setRaw([]);
          setSections([]);
          await Promise.all([
            saveClearedShopSignature(sig, userId),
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
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>MEAL PREP</AppText>
        <AppText style={[styles.headerTitle, { color: colors.text }]}>Planner &amp; Shop</AppText>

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

      {activeSegment === "planner" ? (
        <PlannerView
          plan={plan}
          savedPlans={savedPlans}
          isLoading={isLoadingPlanner}
          isSyncingToShop={isSyncingShop}
          isAutoFilling={isAutoFilling}
          hasMealPlannerAccess={hasMealPlannerAccess}
          onUpdateServings={handleUpdateServings}
          onRemoveMeal={handleRemoveMeal}
          onReuseWeek={handleReuseWeek}
          onSyncAndOptimiseToShop={handleSyncAndOptimiseFromPlanner}
          onAutoFillDay={handleAutoFillDay}
          onSwapMeal={handleSwapMeal}
        />
      ) : (
        <ShopView
          sections={sections}
          staples={staples}
          isLoading={isLoadingShop}
          isSyncing={isSyncingShop}
          hasPlannedMeals={plan.meals.length > 0}
          onToggleItem={handleToggleItem}
          onAddStaple={handleAddStaple}
          onRemoveStaple={handleRemoveStaple}
          onSyncFromPlanner={handleSyncAndOptimiseFromPlanner}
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
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 1.2,
  },
  headerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 24,
    letterSpacing: -0.4,
  },
  segmentBar: {
    flexDirection: "row",
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
    marginTop: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 13,
  },
});