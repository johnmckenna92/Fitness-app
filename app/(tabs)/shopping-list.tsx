import { useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { CustomAlert, showAppAlert } from "../../components/CustomAlert";
import { DailyInstanceView } from "../../components/planner/DailyInstanceView";
import { PlannerView } from "../../components/planner/PlannerView";
import { ShopView } from "../../components/planner/ShopView";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { AisleGroup, optimizeShoppingList } from "../../lib/gemini";
import { getOrGenerateDailyInstance } from "../../services/mealEngineService";
import {
  aggregatePlannerIngredients,
  fetchSavedWeeklyPlans,
  formatWeekTitle,
  getWeekStartDate,
  loadWeeklyMealPlan,
  removeMealFromPlanner,
  reuseWeeklyPlan,
  updatePlannedMealServings,
} from "../../services/mealPlannerService";
import {
  clearShoppingList,
  computeIngredientsHash,
  loadManualStaples,
  loadShoppingList,
  saveLastOptimizedHash,
  saveManualStaples,
  saveShoppingList,
} from "../../services/shoppingListService";
import { ChecklistSection, ClientDailyMealInstance, WeeklyMealPlan } from "../../types/database";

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
  const { targetDate, isTrainingDay, effectiveTargets } = useDailyBlueprint();
  const hasMealPlannerAccess = hasFeature("ai_meal_planner");
  const userId = profile?.id;

  const [activeSegment, setActiveSegment] = useState<"today" | "planner" | "shop">(
    params.tab === "shop" ? "shop" : params.tab === "today" ? "today" : "planner"
  );
  const [prevTabParam, setPrevTabParam] = useState(params.tab);
  if (params.tab !== prevTabParam) {
    setPrevTabParam(params.tab);
    if (params.tab === "shop" || params.tab === "planner" || params.tab === "today") {
      setActiveSegment(params.tab);
    }
  }

  const [dailyInstance, setDailyInstance] = useState<ClientDailyMealInstance | null>(null);
  const [isLoadingDaily, setIsLoadingDaily] = useState(false);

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

  const loadAllData = useCallback(async () => {
    if (!userId) return;
    setIsLoadingPlanner(true);
    setIsLoadingShop(true);
    try {
      const [loadedPlan, loadedSaved, shopRes, loadedStaples] = await Promise.all([
        loadWeeklyMealPlan(userId, weekStartDate),
        fetchSavedWeeklyPlans(userId, weekStartDate),
        loadShoppingList(userId),
        loadManualStaples(userId),
      ]);
      setPlan(loadedPlan);
      setSavedPlans(loadedSaved);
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

  const refreshDailyInstance = useCallback(
    async (forceRegenerate = false) => {
      if (!userId || !hasMealPlannerAccess) return;
      setIsLoadingDaily(true);
      try {
        const inst = await getOrGenerateDailyInstance({
          userId,
          dateStr: targetDate,
          isTrainingDay,
          effectiveTargets,
          forceRegenerate,
        });
        setDailyInstance(inst);
      } catch (err) {
        console.warn("[planner-shop] Failed loading daily instance:", err);
      } finally {
        setIsLoadingDaily(false);
      }
    },
    [userId, hasMealPlannerAccess, targetDate, isTrainingDay, effectiveTargets]
  );

  useFocusEffect(
    useCallback(() => {
      void loadAllData();
      void refreshDailyInstance(false);
    }, [loadAllData, refreshDailyInstance])
  );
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

  const handleSyncAndOptimiseFromPlanner = async () => {
    if (!userId) return;
    const plannerIngs = aggregatePlannerIngredients(plan.meals);
    const combinedRaw = [...plannerIngs, ...staples];

    if (combinedRaw.length === 0) {
      setAlert({
        visible: true,
        title: "NOTHING TO SYNC",
        message: "Schedule meals in your Planner or add staples in Active Shop first.",
      });
      return;
    }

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
          setRaw([]);
          setSections([]);
          await clearShoppingList(userId);
        },
      },
    ]);
  };

  const ctaTextColor = colors.background;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={[styles.eyebrow, { color: colors.primaryText }]}>MEAL PREP</Text>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Planner &amp; Shop</Text>

        <View
          style={[
            styles.segmentBar,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          {(["today", "planner", "shop"] as const).map((seg) => {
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
                <Text
                  style={[
                    styles.segmentBtnText,
                    { color: active ? ctaTextColor : colors.textSecondary },
                  ]}
                >
                  {seg === "today" ? "Today" : seg === "planner" ? "Planner" : "Shop"}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {activeSegment === "today" ? (
        <DailyInstanceView
          userId={userId || ""}
          instance={dailyInstance}
          isLoading={isLoadingDaily}
          hasMealPlannerAccess={hasMealPlannerAccess}
          onInstanceUpdated={setDailyInstance}
          onRefresh={refreshDailyInstance}
        />
      ) : activeSegment === "planner" ? (
        <PlannerView
          plan={plan}
          savedPlans={savedPlans}
          isLoading={isLoadingPlanner}
          isSyncingToShop={isSyncingShop}
          onUpdateServings={handleUpdateServings}
          onRemoveMeal={handleRemoveMeal}
          onReuseWeek={handleReuseWeek}
          onSyncAndOptimiseToShop={handleSyncAndOptimiseFromPlanner}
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