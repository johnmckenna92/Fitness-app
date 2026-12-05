import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Calendar, History, Minus, Plus, RefreshCw, ShoppingBag, Trash2 } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import {
  PLANNER_MEAL_SLOTS,
  getWeekDays,
} from "../../services/mealPlannerService";
import { PlannedMealItem, WeeklyMealPlan } from "../../types/database";
import { BottomSheetModal } from "../BottomSheetModal";

interface PlannerViewProps {
  plan: WeeklyMealPlan;
  savedPlans: WeeklyMealPlan[];
  isLoading: boolean;
  isSyncingToShop: boolean;
  onUpdateServings: (mealId: string, nextServings: number) => void;
  onRemoveMeal: (mealId: string) => void;
  onReuseWeek: (sourcePlan: WeeklyMealPlan) => Promise<void> | void;
  onSyncAndOptimiseToShop: () => Promise<void> | void;
}

export function PlannerView({
  plan,
  savedPlans,
  isLoading,
  isSyncingToShop,
  onUpdateServings,
  onRemoveMeal,
  onReuseWeek,
  onSyncAndOptimiseToShop,
}: PlannerViewProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const todayMonIndex = (new Date().getDay() + 6) % 7;
  const [selectedDay, setSelectedDay] = useState<number>(todayMonIndex);
  const [savedModalOpen, setSavedModalOpen] = useState(false);

  const weekDays = useMemo(() => getWeekDays(plan.week_start_date), [plan.week_start_date]);

  const dayMeals = useMemo(
    () => plan.meals.filter((m) => m.dayIndex === selectedDay),
    [plan.meals, selectedDay]
  );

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

  const ctaTextColor = colors.background;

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
              <Text style={[styles.eyebrow, { color: colors.primaryText }]}>THIS WEEK&apos;S PLAN</Text>
              <Text style={[styles.weekTitle, { color: colors.text }]}>{plan.title}</Text>
            </View>
            <TouchableOpacity
              onPress={() => setSavedModalOpen(true)}
              activeOpacity={0.75}
              style={[styles.savedBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <History size={14} color={colors.primaryText} />
              <Text style={[styles.savedBtnText, { color: colors.text }]}>
                Saved Plans ({savedPlans.length})
              </Text>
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
                  <Text style={[styles.dayShort, { color: active ? ctaTextColor : colors.textMuted }]}>
                    {d.shortLabel}
                  </Text>
                  <Text style={[styles.dayNum, { color: active ? ctaTextColor : colors.text }]}>
                    {d.dayNum}
                  </Text>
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

          {/* Day Macro Summary */}
          <View style={[styles.macroSummaryRow, { borderTopColor: colors.borderSubtle }]}>
            <Text style={[styles.macroSummaryText, { color: colors.textSecondary }]}>
              {weekDays[selectedDay]?.shortLabel} Planned:{" "}
              <Text style={{ color: colors.text, fontFamily: FONT_FAMILY.bold }}>
                {dayTotals.calories} kcal
              </Text>{" "}
              · {dayTotals.protein}g P · {dayTotals.carbs}g C · {dayTotals.fats}g F
            </Text>
            <Text style={[styles.macroSummaryCount, { color: colors.primaryText }]}>
              {plan.meals.length} {plan.meals.length === 1 ? "meal" : "meals"} this week
            </Text>
          </View>
        </View>
        {/* Sync & Optimise CTA */}
        <TouchableOpacity
          onPress={onSyncAndOptimiseToShop}
          disabled={isSyncingToShop || plan.meals.length === 0}
          activeOpacity={0.85}
          style={[
            styles.syncShopBtn,
            {
              backgroundColor: plan.meals.length > 0 ? colors.primary : colors.surfaceSubtle,
              borderColor: plan.meals.length > 0 ? colors.primary : colors.borderSubtle,
              borderWidth: 1,
              opacity: isSyncingToShop ? 0.7 : 1,
            },
          ]}
        >
          {isSyncingToShop ? (
            <ActivityIndicator size="small" color={ctaTextColor} />
          ) : (
            <ShoppingBag size={16} color={plan.meals.length > 0 ? ctaTextColor : colors.textMuted} />
          )}
          <Text
            style={[
              styles.syncShopBtnText,
              { color: plan.meals.length > 0 ? ctaTextColor : colors.textMuted },
            ]}
          >
            {isSyncingToShop
              ? "Optimising Active Shop..."
              : "Sync & Optimise from Planner"}
          </Text>
        </TouchableOpacity>

        {/* Meal Slots for Selected Day */}
        {isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : (
          <View style={styles.slotsList}>
            {PLANNER_MEAL_SLOTS.map((slot) => {
              const slotMeals = dayMeals.filter((m) => m.mealType === slot);
              return (
                <View
                  key={slot}
                  style={[styles.slotCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                >
                  <View style={styles.slotHeader}>
                    <Text style={[styles.slotTitle, { color: colors.text }]}>{slot}</Text>
                    <TouchableOpacity
                      onPress={() => router.push("/(tabs)/recipes" as any)}
                      activeOpacity={0.75}
                      style={[styles.addMealBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    >
                      <Plus size={13} color={colors.primaryText} />
                      <Text style={[styles.addMealBtnText, { color: colors.primaryText }]}>Add Recipe</Text>
                    </TouchableOpacity>
                  </View>

                  {slotMeals.length === 0 ? (
                    <Text style={[styles.emptySlotText, { color: colors.textMuted }]}>
                      No meals planned for {slot.toLowerCase()}.
                    </Text>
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
                              <Text style={[styles.mealTitle, { color: colors.text }]} numberOfLines={1}>
                                {item.title}
                              </Text>
                              <Text style={[styles.mealMacros, { color: colors.textSecondary }]}>
                                {Math.round(item.calories * mult)} kcal · {Math.round(item.protein * mult)}g P
                              </Text>
                            </TouchableOpacity>

                            <View style={styles.servingsControls}>
                              <TouchableOpacity
                                onPress={() => onUpdateServings(item.id, mult - 0.5)}
                                disabled={mult <= 0.5}
                                style={[styles.stepperBtn, { borderColor: colors.borderSubtle, opacity: mult <= 0.5 ? 0.35 : 1 }]}
                              >
                                <Minus size={12} color={colors.text} />
                              </TouchableOpacity>
                              <Text style={[styles.servingsLabel, { color: colors.text }]}>{mult}x</Text>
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
              <Text style={[styles.savedTitle, { color: colors.text }]}>Saved Weekly Plans</Text>
            </View>
            <TouchableOpacity onPress={() => setSavedModalOpen(false)}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {savedPlans.length === 0 ? (
            <View style={styles.emptySavedBox}>
              <Text style={[styles.emptySavedText, { color: colors.textMuted }]}>
                Past weekly plans will appear here so you can reuse them with one tap.
              </Text>
            </View>
          ) : (
            savedPlans.map((sp) => (
              <View
                key={sp.week_start_date}
                style={[styles.savedPlanCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.savedPlanTitle, { color: colors.text }]}>{sp.title}</Text>
                  <Text style={[styles.savedPlanMeta, { color: colors.textSecondary }]}>
                    {sp.meals.length} planned {sp.meals.length === 1 ? "meal" : "meals"}
                  </Text>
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
                  <Text style={[styles.reuseBtnText, { color: ctaTextColor }]}>Reuse Week</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </ScrollView>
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