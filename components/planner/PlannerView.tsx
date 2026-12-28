import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { ArrowLeftRight, BookmarkPlus, Calendar, History, Minus, Plus, RefreshCw, SlidersHorizontal, Trash2, Zap } from "lucide-react-native";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../ui/AppText";
import { OfflineNoticeBanner } from "../ui/OfflineNoticeBanner";
import { showAppAlert } from "../CustomAlert";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { fetchCategorySwapCandidates, SwapCandidate } from "../../services/mealEngineService";
import { getTodayMonIndex, getWeekDays, normaliseWeekPlanTitle } from "../../services/mealPlannerService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { PlannedMealItem, WeeklyMealPlan } from "../../types/database";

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
  onSaveWeek: (title: string) => Promise<void> | void;
  onDeleteSavedPlan?: (sourcePlan: WeeklyMealPlan) => Promise<void> | void;
  onSyncAndOptimiseToShop: () => Promise<void> | void;
  onAutoFillDay: (dayIndex: number, dateStr: string) => Promise<void> | void;
  onSwapMeal: (mealId: string, candidate: SwapCandidate) => Promise<void> | void;
  onClearWeek?: () => void;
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
  onSaveWeek,
  onDeleteSavedPlan,
  onSyncAndOptimiseToShop,
  onAutoFillDay,
  onSwapMeal,
  onClearWeek,
}: PlannerViewProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { isOffline } = useNetworkStatus();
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
  const todayMonIndex = getTodayMonIndex();
  const lastTodayMonIndexRef = useRef<number>(todayMonIndex);
  const [selectedDay, setSelectedDay] = useState<number>(todayMonIndex);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  useEffect(() => {
    if (lastTodayMonIndexRef.current !== todayMonIndex) {
      lastTodayMonIndexRef.current = todayMonIndex;
      setSelectedDay(todayMonIndex);
    }
  }, [todayMonIndex]);
  const [savedModalOpen, setSavedModalOpen] = useState(false);
  const [saveWeekModalOpen, setSaveWeekModalOpen] = useState(false);
  const [saveWeekTitle, setSaveWeekTitle] = useState("");
  const [isSavingWeek, setIsSavingWeek] = useState(false);

  const [swapTargetMeal, setSwapTargetMeal] = useState<PlannedMealItem | null>(null);
  const [swapBaseCategory, setSwapBaseCategory] = useState<string>("lunch");
  const [swapCandidates, setSwapCandidates] = useState<SwapCandidate[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);
  const [swapSearch, setSwapSearch] = useState("");
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    meal: PlannedMealItem;
    baseCategory: string;
  } | null>(null);

  const liveActionMeal = useMemo(() => {
    if (!actionTarget) return null;
    return plan.meals.find((m) => m.id === actionTarget.meal.id) || actionTarget.meal;
  }, [actionTarget, plan.meals]);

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
    } catch {
      setInlineNotice("Could not load meal alternatives right now. Please try again.");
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
        {isOffline && (
          <OfflineNoticeBanner
            title="You're offline"
            message={
              plan.meals.length > 0
                ? "Showing your saved weekly plan. Edits stay on your device until you reconnect."
                : "No cached plan for this week yet. Connect to load or auto-fill meals."
            }
          />
        )}
        {inlineNotice ? (
          <View
            style={[
              styles.inlineNoticeBanner,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <AppText style={[styles.inlineNoticeText, { color: colors.textSecondary }]}>
              {inlineNotice}
            </AppText>
            <TouchableOpacity
              onPress={() => setInlineNotice(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        ) : null}
        {/* Top Week Summary Card */}
        <View style={[styles.weekHeaderCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.weekHeaderTop}>
            <AppText style={[styles.weekTitle, { color: colors.text }]} numberOfLines={1}>
              {normaliseWeekPlanTitle(plan.title, plan.week_start_date)}
            </AppText>
            <View style={styles.weekHeaderActions}>
              <TouchableOpacity
                onPress={() => {
                  if (plan.meals.length === 0) {
                    setInlineNotice("Add or auto-fill meals before saving a weekly template.");
                    return;
                  }
                  setInlineNotice(null);
                  setSaveWeekTitle(plan.title || "My Weekly Plan");
                  setSaveWeekModalOpen(true);
                }}
                activeOpacity={0.75}
                style={[styles.savedBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              >
                <BookmarkPlus size={14} color={colors.primaryText} />
                <AppText style={[styles.savedBtnText, { color: colors.primaryText }]} numberOfLines={1}>
                  Save Week
                </AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => router.push("/build-stack" as any)}
                activeOpacity={0.75}
                style={[styles.savedBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <Ionicons name="layers-outline" size={14} color={colors.primaryText} />
                <AppText style={[styles.savedBtnText, { color: colors.text }]} numberOfLines={1}>
                  Stack
                </AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setSavedModalOpen(true)}
                activeOpacity={0.75}
                style={[styles.savedBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <History size={14} color={colors.primaryText} />
                <AppText style={[styles.savedBtnText, { color: colors.text }]} numberOfLines={1}>
                  Saved ({savedPlans.length})
                </AppText>
              </TouchableOpacity>
              {plan.meals.length > 0 && onClearWeek && (
                <TouchableOpacity
                  onPress={onClearWeek}
                  activeOpacity={0.75}
                  accessibilityLabel="Clear Week"
                  style={[styles.savedBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
                >
                  <Trash2 size={14} color={colors.destructive} />
                  <AppText style={[styles.savedBtnText, { color: colors.destructive }]} numberOfLines={1}>
                    Clear Week
                  </AppText>
                </TouchableOpacity>
              )}
            </View>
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
                  <AppText
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                    style={[styles.dayShort, { color: active ? ctaTextColor : colors.textMuted }]}
                  >
                    {d.shortLabel}
                  </AppText>
                  <AppText
                    numberOfLines={1}
                    style={[styles.dayNum, { color: active ? ctaTextColor : colors.text }]}
                  >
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
              <AppText style={[styles.macroSummaryText, { color: colors.textSecondary }]} numberOfLines={1}>
                <AppText style={{ color: colors.text, fontFamily: FONT_FAMILY.bold }}>
                  {Math.round(dayTotals.calories).toLocaleString("en-GB")} kcal
                </AppText>{" "}
                · {dayTotals.protein}g P · {dayTotals.carbs}g C · {dayTotals.fats}g F
              </AppText>
              <AppText style={[styles.macroSummaryCount, { color: colors.primaryText }]} numberOfLines={1}>
                {weekDays[selectedDay]?.shortLabel} · {plan.meals.length} {plan.meals.length === 1 ? "meal" : "meals"} this week
              </AppText>
            </View>
            {hasMealPlannerAccess && (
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
                    <AppText style={[styles.autoFillBtnText, { color: colors.primaryText }]} numberOfLines={1}>
                      Auto-Fill
                    </AppText>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        </View>
        {/* Meal Slots for Selected Day (driven by userMealSlots) */}
        {isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : (
          <View style={[styles.slotsCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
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
                  style={[
                    styles.slotSection,
                    slotIdx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                  ]}
                >
                  <View style={styles.slotHeader}>
                    <AppText style={[styles.slotTitle, { color: colors.primaryText }]} numberOfLines={1}>
                      {slot.name.toUpperCase()}
                    </AppText>
                    <TouchableOpacity
                      onPress={() => router.push("/(tabs)/recipes" as any)}
                      activeOpacity={0.75}
                      style={[styles.addMealBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    >
                      <Plus size={13} color={colors.primaryText} />
                      <AppText style={[styles.addMealBtnText, { color: colors.primaryText }]} numberOfLines={1}>
                        Add
                      </AppText>
                    </TouchableOpacity>
                  </View>

                  {slotMeals.length === 0 ? (
                    <AppText style={[styles.emptySlotText, { color: colors.textMuted }]}>
                      No meals planned
                    </AppText>
                  ) : (
                    <View style={[styles.mealsWrap, { borderTopColor: colors.borderSubtle }]}>
                      {slotMeals.map((item: PlannedMealItem, mealIdx: number) => {
                        const mult = Math.max(0.5, Number(item.servings) || 1);
                        return (
                          <View
                            key={item.id}
                            style={[
                              styles.mealRow,
                              mealIdx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                            ]}
                          >
                            <TouchableOpacity
                              style={styles.mealInfo}
                              activeOpacity={0.75}
                              onPress={() => {
                                const isSuper = String(item.title || "").includes("(Supercharged)");
                                router.push({
                                  pathname: "/recipe/[id]",
                                  params: {
                                    id: String(item.recipeId),
                                    ...(isSuper ? { supercharged: "1" } : {}),
                                  },
                                } as any);
                              }}
                            >
                              <AppText style={[styles.mealTitle, { color: colors.text }]} numberOfLines={2}>
                                {item.title}
                              </AppText>
                              <AppText style={[styles.mealMacros, { color: colors.textSecondary }]} numberOfLines={1}>
                                {Math.round(item.calories * mult)} kcal · {Math.round(item.protein * mult)}g P
                                {Math.abs(mult - 1) >= 0.01 ? ` · ${mult}x` : ""}
                              </AppText>
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => setActionTarget({ meal: item, baseCategory: slot.base_category })}
                              activeOpacity={0.75}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              accessibilityLabel={`Edit ${item.title}`}
                              style={[styles.rowActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                            >
                              <SlidersHorizontal size={13} color={colors.primaryText} />
                              <AppText style={[styles.rowActionBtnText, { color: colors.textSecondary }]}>Edit</AppText>
                            </TouchableOpacity>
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
      {/* Save Week Template Modal */}
      <Modal
        visible={saveWeekModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSaveWeekModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.savedHeader, { borderBottomColor: colors.borderSubtle }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <BookmarkPlus size={18} color={colors.primaryText} />
                <AppText style={[styles.savedTitle, { color: colors.text }]}>Save Weekly Plan</AppText>
              </View>
              <TouchableOpacity onPress={() => setSaveWeekModalOpen(false)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <AppText style={[styles.modalHint, { color: colors.textSecondary }]}>
              Save your {plan.meals.length} planned meals as a reusable weekly template.
            </AppText>
            <TextInput
              value={saveWeekTitle}
              onChangeText={setSaveWeekTitle}
              placeholder="e.g. High-Protein Cutting Week"
              placeholderTextColor={colors.textMuted}
              maxLength={60}
              style={[styles.swapSearchInput, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                onPress={() => setSaveWeekModalOpen(false)}
                disabled={isSavingWeek}
                style={[styles.modalCancelBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <AppText style={[styles.modalCancelText, { color: colors.textSecondary }]}>Cancel</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  if (isSavingWeek) return;
                  setIsSavingWeek(true);
                  try {
                    await onSaveWeek(saveWeekTitle.trim() || plan.title || "Saved Week");
                    setSaveWeekModalOpen(false);
                  } finally {
                    setIsSavingWeek(false);
                  }
                }}
                disabled={isSavingWeek}
                style={[styles.modalConfirmBtn, { backgroundColor: colors.primary }]}
              >
                {isSavingWeek ? (
                  <ActivityIndicator size="small" color={ctaTextColor} />
                ) : (
                  <AppText style={[styles.modalConfirmText, { color: ctaTextColor }]}>Save Template</AppText>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Saved Weekly Plans Modal */}
      <Modal
        visible={savedModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSavedModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder, maxHeight: "80%" }]}>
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
                  Tap &ldquo;Save Week&rdquo; to store your current weekly plan as a reusable template.
                </AppText>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {savedPlans.map((sp) => {
                  const isTemplate = String(sp.id || sp.week_start_date).startsWith("tpl_");
                  return (
                    <View
                      key={sp.id || sp.week_start_date}
                      style={[styles.savedPlanCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    >
                      <View style={{ flex: 1 }}>
                        <AppText style={[styles.savedPlanTitle, { color: colors.text }]} numberOfLines={1}>
                          {sp.title}
                        </AppText>
                        <AppText style={[styles.savedPlanMeta, { color: colors.textSecondary }]}>
                          {sp.meals.length} planned {sp.meals.length === 1 ? "meal" : "meals"}
                        </AppText>
                      </View>
                      {isTemplate && onDeleteSavedPlan ? (
                        <TouchableOpacity
                          onPress={() => void onDeleteSavedPlan(sp)}
                          accessibilityLabel={`Delete ${sp.title}`}
                          style={[styles.deleteTplBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
                        >
                          <Trash2 size={14} color={colors.destructive} />
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        onPress={async () => {
                          await onReuseWeek(sp);
                          setSavedModalOpen(false);
                        }}
                        activeOpacity={0.85}
                        style={[styles.reuseBtn, { backgroundColor: colors.primary }]}
                      >
                        <RefreshCw size={13} color={ctaTextColor} />
                        <AppText style={[styles.reuseBtnText, { color: ctaTextColor }]}>Apply</AppText>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Strict Category Swap Modal */}
      <Modal
        visible={Boolean(swapTargetMeal)}
        transparent
        animationType="fade"
        onRequestClose={() => setSwapTargetMeal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder, maxHeight: "82%" }]}>
            <View style={[styles.savedHeader, { borderBottomColor: colors.borderSubtle }]}>
              <View style={{ flex: 1 }}>
                <AppText style={[styles.savedTitle, { color: colors.text }]}>
                  Swap {capitalizeBaseCategory(swapBaseCategory as any)} Meal
                </AppText>
                <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }} numberOfLines={2}>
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
                        <AppText style={[styles.savedPlanTitle, { color: colors.text }]} numberOfLines={2}>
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
        </View>
      </Modal>
      {/* Non-Draggable Meal Action Modal (Servings, Swap, Remove) */}
      <Modal
        visible={Boolean(actionTarget && liveActionMeal)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          {actionTarget && liveActionMeal && (
            <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={[styles.savedHeader, { borderBottomColor: colors.borderSubtle }]}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <AppText style={[styles.savedTitle, { color: colors.text }]} numberOfLines={2}>
                    {liveActionMeal.title}
                  </AppText>
                  <AppText style={[styles.mealMacros, { color: colors.textSecondary, marginTop: 2 }]}>
                    {Math.round(liveActionMeal.calories * Math.max(0.5, Number(liveActionMeal.servings) || 1))} kcal ·{" "}
                    {Math.round(liveActionMeal.protein * Math.max(0.5, Number(liveActionMeal.servings) || 1))}g P
                  </AppText>
                </View>
                <TouchableOpacity onPress={() => setActionTarget(null)}>
                  <Ionicons name="close" size={22} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <View style={[styles.actionRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.actionRowLabel, { color: colors.text }]}>Servings</AppText>
                <View style={styles.servingsControls}>
                  <TouchableOpacity
                    onPress={() => onUpdateServings(liveActionMeal.id, Math.max(0.5, Number(liveActionMeal.servings) || 1) - 0.5)}
                    disabled={(Number(liveActionMeal.servings) || 1) <= 0.5}
                    style={[styles.stepperBtn, { borderColor: colors.borderSubtle, opacity: (Number(liveActionMeal.servings) || 1) <= 0.5 ? 0.35 : 1 }]}
                  >
                    <Minus size={14} color={colors.text} />
                  </TouchableOpacity>
                  <AppText style={[styles.servingsLabel, { color: colors.text }]}>
                    {Math.max(0.5, Number(liveActionMeal.servings) || 1)}x
                  </AppText>
                  <TouchableOpacity
                    onPress={() => onUpdateServings(liveActionMeal.id, Math.max(0.5, Number(liveActionMeal.servings) || 1) + 0.5)}
                    style={[styles.stepperBtn, { borderColor: colors.borderSubtle }]}
                  >
                    <Plus size={14} color={colors.text} />
                  </TouchableOpacity>
                </View>
              </View>

              {hasMealPlannerAccess && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    const target = actionTarget;
                    setActionTarget(null);
                    void handleOpenSwap(target.meal, target.baseCategory);
                  }}
                  style={[styles.sheetActionBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
                >
                  <ArrowLeftRight size={16} color={colors.primaryText} />
                  <AppText style={[styles.sheetActionBtnText, { color: colors.primaryText }]}>Swap Meal</AppText>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  const id = liveActionMeal.id;
                  setActionTarget(null);
                  onRemoveMeal(id);
                }}
                style={[styles.sheetActionBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
              >
                <Trash2 size={16} color={colors.destructive} />
                <AppText style={[styles.sheetActionBtnText, { color: colors.destructive }]}>Remove from Plan</AppText>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 4, gap: 12 },
  weekHeaderCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  weekHeaderTop: { gap: 8 },
  weekTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  weekHeaderActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  savedBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, flexShrink: 0 },
  savedBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  dayStrip: { flexDirection: "row", gap: 4 },
  dayPill: { flex: 1, minHeight: 52, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingVertical: 5, paddingHorizontal: 2, gap: 2 },
  dayShort: { fontFamily: FONT_FAMILY.bold, fontSize: 10, textTransform: "uppercase" },
  dayNum: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13.5, fontVariant: ["tabular-nums"] },
  dayDot: { width: 4, height: 4, borderRadius: 2, marginTop: 1 },
  macroSummaryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 8 },
  macroSummaryText: { fontFamily: FONT_FAMILY.regular, fontSize: 12, fontVariant: ["tabular-nums"] },
  macroSummaryCount: { fontFamily: FONT_FAMILY.bold, fontSize: 11, marginTop: 2 },
  loadingBox: { paddingVertical: 40, alignItems: "center" },
  slotsCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  slotSection: { paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
  slotHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  slotTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.9, flex: 1 },
  addMealBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, borderWidth: 1 },
  addMealBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  emptySlotText: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  mealsWrap: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 2 },
  mealRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10, gap: 10 },
  mealInfo: { flex: 1, gap: 3 },
  mealTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15, lineHeight: 20 },
  mealMacros: { fontFamily: FONT_FAMILY.medium, fontSize: 12, fontVariant: ["tabular-nums"] },
  rowActionBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  rowActionBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  servingsControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  autoFillBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 10, borderWidth: 1, flexShrink: 0 },
  autoFillBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12 },
  swapSearchInput: { height: 44, borderRadius: 11, borderWidth: 1, paddingHorizontal: 12, fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  stepperBtn: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  servingsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, minWidth: 32, textAlign: "center", fontVariant: ["tabular-nums"] },
  actionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  actionRowLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  sheetActionBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 46, borderRadius: 12, borderWidth: 1 },
  sheetActionBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "center", paddingHorizontal: 18 },
  modalCard: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 12 },
  modalHint: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  modalBtnRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  modalCancelBtn: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  modalCancelText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  modalConfirmBtn: { flex: 1, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  modalConfirmText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  savedHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 12, borderBottomWidth: 1 },
  savedTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  emptySavedBox: { paddingVertical: 28, alignItems: "center" },
  emptySavedText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  savedPlanCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, padding: 12, gap: 8 },
  savedPlanTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  savedPlanMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  deleteTplBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  reuseBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  reuseBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12 },
  inlineNoticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  inlineNoticeText: { fontFamily: FONT_FAMILY.medium, fontSize: 12.5, flex: 1, lineHeight: 17 },
});