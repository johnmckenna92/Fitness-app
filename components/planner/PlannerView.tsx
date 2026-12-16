import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { ArrowLeftRight, Calendar, History, Minus, Plus, RefreshCw, Trash2, Zap } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { AppText } from "../ui/AppText";
import { showAppAlert } from "../CustomAlert";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { fetchCategorySwapCandidates, SwapCandidate } from "../../services/mealEngineService";
import { getWeekDays } from "../../services/mealPlannerService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { PlannedMealItem, WeeklyMealPlan } from "../../types/database";
import { BottomSheetModal } from "../BottomSheetModal";

interface PlannerViewProps {
  plan: WeeklyMealPlan;
  savedPlans: WeeklyMealPlan[];
  isLoading: boolean;
  isSyncingToShop: boolean;
  isAutoFilling?: boolean;
  hasMealPlannerAccess?: boolean;
  onUpdateServings: (mealId: string, nextServings: number) => void;
  onRemoveMeal: (mealId: string) => void;
  onReuseWeek: (sourcePlan: WeeklyMealPlan) => Promise<void> | void;
  onSyncAndOptimiseToShop: () => Promise<void> | void;
  onAutoFillDay: (dayIndex: number, dateStr: string) => Promise<void> | void;
  onSwapMeal: (mealId: string, candidate: SwapCandidate) => Promise<void> | void;
}

export function PlannerView({
  plan,
  savedPlans,
  isLoading,
  isSyncingToShop,
  isAutoFilling = false,
  hasMealPlannerAccess = false,
  onUpdateServings,
  onRemoveMeal,
  onReuseWeek,
  onSyncAndOptimiseToShop,
  onAutoFillDay,
  onSwapMeal,
}: PlannerViewProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const activeSlots = useMemo(
    () =>
      userMealSlots.length > 0
        ? userMealSlots
        : DEFAULT_USER_MEAL_SLOTS.map((s) => ({ ...s, user_id: "" })),
    [userMealSlots]
  );
  void isSyncingToShop;
  void onSyncAndOptimiseToShop;
  const todayMonIndex = (new Date().getDay() + 6) % 7;
  const [selectedDay, setSelectedDay] = useState<number>(todayMonIndex);
  const [savedModalOpen, setSavedModalOpen] = useState(false);

  const [swapTargetMeal, setSwapTargetMeal] = useState<PlannedMealItem | null>(null);
  const [swapBaseCategory, setSwapBaseCategory] = useState<string>("lunch");
  const [swapCandidates, setSwapCandidates] = useState<SwapCandidate[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);
  const [swapSearch, setSwapSearch] = useState("");
  const [swappingId, setSwappingId] = useState<string | null>(null);

  const weekDays = useMemo(() => getWeekDays(plan.week_start_date), [plan.week_start_date]);

  const dayMeals = useMemo(
    () => plan.meals.filter((m) => m.dayIndex === selectedDay),
    [plan.meals, selectedDay]
  );

  const handleOpenSwap = async (item: PlannedMealItem, baseCategory: string) => {
    setSwapTargetMeal(item);
    setSwapBaseCategory(baseCategory);
    setSwapSearch("");
    setSwapLoading(true);
    try {
      const mult = Math.max(0.5, Number(item.servings) || 1);
      const list = await fetchCategorySwapCandidates({
        baseCategory,
        targetCalories: Math.round((item.calories || 500) * mult),
        targetProtein: Math.round((item.protein || 35) * mult),
        excludeRecipeId: item.recipeId,
      });
      setSwapCandidates(list);
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Swap Unavailable", text2: err?.message || "Could not load alternatives." });
      setSwapCandidates([]);
    } finally {
      setSwapLoading(false);
    }
  };

  const handleSearchSwap = async (q: string) => {
    setSwapSearch(q);
    if (!swapTargetMeal) return;
    setSwapLoading(true);
    try {
      const mult = Math.max(0.5, Number(swapTargetMeal.servings) || 1);
      const list = await fetchCategorySwapCandidates({
        baseCategory: swapBaseCategory,
        targetCalories: Math.round((swapTargetMeal.calories || 500) * mult),
        targetProtein: Math.round((swapTargetMeal.protein || 35) * mult),
        excludeRecipeId: swapTargetMeal.recipeId,
        query: q,
      });
      setSwapCandidates(list);
    } catch {
      // Keep existing list on transient error
    } finally {
      setSwapLoading(false);
    }
  };

  const handleConfirmAutoFill = () => {
    const selectedDayObj = weekDays[selectedDay];
    if (!selectedDayObj) return;
    if (!hasMealPlannerAccess) {
      router.push("/subscription" as any);
      return;
    }
    if (dayMeals.length > 0) {
      showAppAlert(
        `Replace ${selectedDayObj.shortLabel} Meals?`,
        `Auto-Fill Day will replace the ${dayMeals.length} planned meal${dayMeals.length === 1 ? "" : "s"} on ${selectedDayObj.shortLabel} with category-matched meals.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Auto-Fill Day",
            onPress: () => void onAutoFillDay(selectedDay, selectedDayObj.dateStr),
          },
        ]
      );
      return;
    }
    void onAutoFillDay(selectedDay, selectedDayObj.dateStr);
  };

  const dayTotals = useMemo(
    () =>
      dayMeals.reduce(
        (acc, m) => {
          const mult = Math.max(0.5, Number(m.servings) || 1);
          return {
            calories: acc.calories + Math.round((m.calories || 0) * mult),
            protein: acc.protein + Math.round((m.protein || 0) * mult),
            carbs: acc.carbs + Math.round((m.carbs || 0) * mult),
            fats: acc.fats + Math.round((m.fats || 0) * mult),
          };
        },
        { calories: 0, protein: 0, carbs: 0, fats: 0 }
      ),
    [dayMeals]
  );

  const ctaTextColor = colors.onPrimary;

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Week Summary Card */}
        <View style={[styles.weekHeaderCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.weekHeaderTop}>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>THIS WEEK&apos;S PLAN</AppText>
              <AppText style={[styles.weekTitle, { color: colors.text }]}>{plan.title}</AppText>
            </View>
            <TouchableOpacity
              onPress={() => setSavedModalOpen(true)}
              activeOpacity={0.75}
              style={[styles.savedBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <History size={14} color={colors.primaryText} />
              <AppText style={[styles.savedBtnText, { color: colors.text }]}>
                Saved Plans ({savedPlans.length})
              </AppText>
            </TouchableOpacity>
          </View>

          {/* Mon-Sun Strip */}
          <View style={styles.dayStrip}>
            {weekDays.map((d) => {
              const active = selectedDay === d.dayIndex;
              const count = plan.meals.filter((m) => m.dayIndex === d.dayIndex).length;
              return (
                <TouchableOpacity
                  key={d.dateStr}
                  onPress={() => setSelectedDay(d.dayIndex)}
                  activeOpacity={0.8}
                  style={[
                    styles.dayPill,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText style={[styles.dayShort, { color: active ? ctaTextColor : colors.textMuted }]}>
                    {d.shortLabel}
                  </AppText>
                  <AppText style={[styles.dayNum, { color: active ? ctaTextColor : colors.text }]}>
                    {d.dayNum}
                  </AppText>
                  {count > 0 && (
                    <View
                      style={[
                        styles.dayDot,
                        { backgroundColor: active ? ctaTextColor : colors.primary },
                      ]}
                    />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Day Macro Summary + Auto-Fill Day */}
          <View style={[styles.macroSummaryRow, { borderTopColor: colors.borderSubtle }]}>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.macroSummaryText, { color: colors.textSecondary }]}>
                {weekDays[selectedDay]?.shortLabel} Planned:{" "}
                <AppText style={{ color: colors.text, fontFamily: FONT_FAMILY.bold }}>
                  {dayTotals.calories} kcal
                </AppText>{" "}
                · {dayTotals.protein}g P · {dayTotals.carbs}g C · {dayTotals.fats}g F
              </AppText>
              <AppText style={[styles.macroSummaryCount, { color: colors.primaryText, marginTop: 2 }]}>
                {plan.meals.length} {plan.meals.length === 1 ? "meal" : "meals"} this week
              </AppText>
            </View>
            <TouchableOpacity
              onPress={handleConfirmAutoFill}
              disabled={isAutoFilling}
              activeOpacity={0.85}
              style={[
                styles.autoFillBtn,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                isAutoFilling && { opacity: 0.6 },
              ]}
            >
              {isAutoFilling ? (
                <ActivityIndicator size="small" color={colors.primaryText} />
              ) : (
                <>
                  <Zap size={13} color={colors.primaryText} />
                  <AppText style={[styles.autoFillBtnText, { color: colors.primaryText }]}>
                    Auto-Fill Day
                  </AppText>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
        {/* Meal Slots for Selected Day (driven by userMealSlots) */}
        {isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : (
          <View style={styles.slotsList}>
            {activeSlots.map((slot, slotIdx) => {
              const cat = capitalizeBaseCategory(slot.base_category);
              const isPrimaryForCat =
                activeSlots.findIndex((s) => capitalizeBaseCategory(s.base_category) === cat) === slotIdx;
              const slotMeals = dayMeals.filter((m: any) =>
                m.slotId ? m.slotId === slot.id : m.mealType === slot.name || (isPrimaryForCat && m.mealType === cat)
              );
              return (
                <View
                  key={slot.id}
                  style={[styles.slotCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                >
                  <View style={styles.slotHeader}>
                    <AppText style={[styles.slotTitle, { color: colors.text }]}>{slot.name}</AppText>
                    <TouchableOpacity
                      onPress={() => router.push("/(tabs)/recipes" as any)}
                      activeOpacity={0.75}
                      style={[styles.addMealBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    >
                      <Plus size={13} color={colors.primaryText} />
                      <AppText style={[styles.addMealBtnText, { color: colors.primaryText }]}>Add Recipe</AppText>
                    </TouchableOpacity>
                  </View>

                  {slotMeals.length === 0 ? (
                    <AppText style={[styles.emptySlotText, { color: colors.textMuted }]}>
                      No meals planned for {slot.name.toLowerCase()}.
                    </AppText>
                  ) : (
                    <View style={styles.mealsWrap}>
                      {slotMeals.map((item: PlannedMealItem) => {
                        const mult = Math.max(0.5, Number(item.servings) || 1);
                        return (
                          <View
                            key={item.id}
                            style={[
                              styles.mealRow,
                              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                            ]}
                          >
                            <TouchableOpacity
                              style={styles.mealInfo}
                              activeOpacity={0.75}
                              onPress={() => router.push(`/recipe/${item.recipeId}` as any)}
                            >
                              <AppText style={[styles.mealTitle, { color: colors.text }]} numberOfLines={1}>
                                {item.title}
                              </AppText>
                              <AppText style={[styles.mealMacros, { color: colors.textSecondary }]}>
                                {Math.round(item.calories * mult)} kcal · {Math.round(item.protein * mult)}g P
                              </AppText>
                            </TouchableOpacity>

                            <View style={styles.servingsControls}>
                              <TouchableOpacity
                                onPress={() => void handleOpenSwap(item, slot.base_category)}
                                style={[styles.swapPillBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                              >
                                <ArrowLeftRight size={11} color={colors.primaryText} />
                                <AppText style={[styles.swapPillText, { color: colors.primaryText }]}>Swap</AppText>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => onUpdateServings(item.id, mult - 0.5)}
                                disabled={mult <= 0.5}
                                style={[styles.stepperBtn, { borderColor: colors.borderSubtle, opacity: mult <= 0.5 ? 0.35 : 1 }]}
                              >
                                <Minus size={12} color={colors.text} />
                              </TouchableOpacity>
                              <AppText style={[styles.servingsLabel, { color: colors.text }]}>{mult}x</AppText>
                              <TouchableOpacity
                                onPress={() => onUpdateServings(item.id, mult + 0.5)}
                                style={[styles.stepperBtn, { borderColor: colors.borderSubtle }]}
                              >
                                <Plus size={12} color={colors.text} />
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => onRemoveMeal(item.id)}
                                style={styles.removeBtn}
                                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                              >
                                <Trash2 size={15} color={colors.destructive} />
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
      <BottomSheetModal visible={savedModalOpen} onClose={() => setSavedModalOpen(false)}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={[styles.savedSheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}
          contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 16, gap: 12 }}
        >
          <View style={[styles.savedHeader, { borderBottomColor: colors.borderSubtle }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Calendar size={18} color={colors.primaryText} />
              <AppText style={[styles.savedTitle, { color: colors.text }]}>Saved Weekly Plans</AppText>
            </View>
            <TouchableOpacity onPress={() => setSavedModalOpen(false)}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {savedPlans.length === 0 ? (
            <View style={styles.emptySavedBox}>
              <AppText style={[styles.emptySavedText, { color: colors.textMuted }]}>
                Past weekly plans will appear here so you can reuse them with one tap.
              </AppText>
            </View>
          ) : (
            savedPlans.map((sp) => (
              <View
                key={sp.week_start_date}
                style={[styles.savedPlanCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <View style={{ flex: 1 }}>
                  <AppText style={[styles.savedPlanTitle, { color: colors.text }]}>{sp.title}</AppText>
                  <AppText style={[styles.savedPlanMeta, { color: colors.textSecondary }]}>
                    {sp.meals.length} planned {sp.meals.length === 1 ? "meal" : "meals"}
                  </AppText>
                </View>
                <TouchableOpacity
                  onPress={async () => {
                    await onReuseWeek(sp);
                    setSavedModalOpen(false);
                  }}
                  activeOpacity={0.85}
                  style={[styles.reuseBtn, { backgroundColor: colors.primary }]}
                >
                  <RefreshCw size={13} color={ctaTextColor} />
                  <AppText style={[styles.reuseBtnText, { color: ctaTextColor }]}>Reuse Week</AppText>
                </TouchableOpacity>
              </View>
            ))
          )}
        </ScrollView>
      </BottomSheetModal>

      {/* Strict Category Swap Bottom Sheet */}
      <BottomSheetModal visible={Boolean(swapTargetMeal)} onClose={() => setSwapTargetMeal(null)}>
        <View style={[styles.savedSheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, padding: 20, paddingBottom: insets.bottom + 16, gap: 12, maxHeight: "82%" }]}>
          <View style={[styles.savedHeader, { borderBottomColor: colors.borderSubtle }]}>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.savedTitle, { color: colors.text }]}>
                Swap {capitalizeBaseCategory(swapBaseCategory as any)} Meal
              </AppText>
              <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }} numberOfLines={1}>
                Replacing {swapTargetMeal?.title}
              </AppText>
            </View>
            <TouchableOpacity onPress={() => setSwapTargetMeal(null)}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <TextInput
            value={swapSearch}
            onChangeText={(t) => void handleSearchSwap(t)}
            placeholder={`Search ${swapBaseCategory} alternatives...`}
            placeholderTextColor={colors.textMuted}
            style={[styles.swapSearchInput, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            maxLength={80}
          />

          {swapLoading ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 24 }} />
          ) : swapCandidates.length === 0 ? (
            <View style={styles.emptySavedBox}>
              <AppText style={[styles.emptySavedText, { color: colors.textMuted }]}>
                No matching {swapBaseCategory} alternatives found for your dietary profile.
              </AppText>
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {swapCandidates.map((cand) => {
                const isBusy = swappingId === String(cand.recipe_id);
                return (
                  <TouchableOpacity
                    key={String(cand.recipe_id)}
                    disabled={Boolean(swappingId)}
                    onPress={async () => {
                      if (!swapTargetMeal) return;
                      setSwappingId(String(cand.recipe_id));
                      try {
                        await onSwapMeal(swapTargetMeal.id, cand);
                        setSwapTargetMeal(null);
                      } finally {
                        setSwappingId(null);
                      }
                    }}
                    activeOpacity={0.8}
                    style={[styles.savedPlanCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <View style={{ flex: 1 }}>
                      <AppText style={[styles.savedPlanTitle, { color: colors.text }]} numberOfLines={1}>
                        {cand.title}
                      </AppText>
                      <AppText style={[styles.savedPlanMeta, { color: colors.textSecondary }]}>
                        {cand.calories} kcal · {cand.protein}g P · {cand.servings}x
                      </AppText>
                    </View>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <View style={[styles.reuseBtn, { backgroundColor: colors.primary }]}>
                        <AppText style={[styles.reuseBtnText, { color: ctaTextColor }]}>Select</AppText>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
        </View>
      </BottomSheetModal>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 4, gap: 14 },
  weekHeaderCard: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 12 },
  weekHeaderTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  weekTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, marginTop: 2 },
  savedBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  savedBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  dayStrip: { flexDirection: "row", gap: 6 },
  dayPill: { flex: 1, minHeight: 54, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingVertical: 6, gap: 2 },
  dayShort: { fontFamily: FONT_FAMILY.bold, fontSize: 10, textTransform: "uppercase" },
  dayNum: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, fontVariant: ["tabular-nums"] },
  dayDot: { width: 5, height: 5, borderRadius: 2.5, marginTop: 1 },
  macroSummaryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, paddingTop: 10, gap: 8 },
  macroSummaryText: { fontFamily: FONT_FAMILY.regular, fontSize: 12, flex: 1 },
  macroSummaryCount: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  syncShopBtn: { height: 48, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  syncShopBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  loadingBox: { paddingVertical: 40, alignItems: "center" },
  slotsList: { gap: 12 },
  slotCard: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 10 },
  slotHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  slotTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  addMealBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, borderWidth: 1 },
  addMealBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  emptySlotText: { fontFamily: FONT_FAMILY.regular, fontSize: 12, fontStyle: "italic" },
  mealsWrap: { gap: 8 },
  mealRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 12, borderWidth: 1, padding: 10, gap: 8 },
  mealInfo: { flex: 1, gap: 2 },
  mealTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  mealMacros: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  servingsControls: { flexDirection: "row", alignItems: "center", gap: 6 },
  autoFillBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  autoFillBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12 },
  swapPillBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  swapPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  swapSearchInput: { height: 42, borderRadius: 11, borderWidth: 1, paddingHorizontal: 12, fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  stepperBtn: { width: 26, height: 26, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  servingsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, minWidth: 26, textAlign: "center" },
  removeBtn: { paddingLeft: 4 },
  savedSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1 },
  savedHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 12, borderBottomWidth: 1 },
  savedTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  emptySavedBox: { paddingVertical: 28, alignItems: "center" },
  emptySavedText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  savedPlanCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, padding: 12, gap: 10 },
  savedPlanTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  savedPlanMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  reuseBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  reuseBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12 },
});