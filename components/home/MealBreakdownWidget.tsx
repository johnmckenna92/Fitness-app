import * as Haptics from "expo-haptics";
import { router, useFocusEffect } from "expo-router";
import { ChevronDown, ChevronUp, Plus, Trash2, Utensils } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Toast from "react-native-toast-message";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { summarizeDailyLogs } from "../../services/dailyLogsService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { DailyLog, MealType, UserMealSlot } from "../../types/database";
import { EditFoodLogSheet } from "./EditFoodLogSheet";
import { triggerSaveTick } from "../ui/SaveTickOverlay";

export interface MealBreakdownWidgetProps {
  defaultExpanded?: boolean;
  showRagBadges?: boolean;
}

export default function MealBreakdownWidget({
  defaultExpanded = false,
  showRagBadges = true,
}: MealBreakdownWidgetProps) {
  const { profile } = useAuth();
  const { colors } = useTheme();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const loadDailyLogsForDate = useAppStore((s) => s.loadDailyLogsForDate);
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const loadUserMealSlots = useAppStore((s) => s.loadUserMealSlots);
  const removeDailyLogOptimistic = useAppStore((s) => s.removeDailyLogOptimistic);
  const updateDailyLogOptimistic = useAppStore((s) => s.updateDailyLogOptimistic);
  const { effectiveTargets } = useDailyBlueprint(selectedDate);

  const [editingEntry, setEditingEntry] = useState<DailyLog | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [expandedMeals, setExpandedMeals] = useState<Record<string, boolean>>({});

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      setExpandedMeals({});
      setExpandedItemIds({});
      setConfirmDeleteId(null);
      if (profile?.id) {
        void loadDailyLogsForDate(profile.id, selectedDate);
        void loadUserMealSlots(profile.id);
      }
      return () => {
        setExpandedMeals({});
        setExpandedItemIds({});
        setConfirmDeleteId(null);
      };
    }, [profile, selectedDate, loadDailyLogsForDate, loadUserMealSlots])
  );

  const logs = useMemo(() => dailyLogsByDate[selectedDate] ?? [], [dailyLogsByDate, selectedDate]);
  const { byMealType } = useMemo(() => summarizeDailyLogs(logs), [logs]);

  const activeSlots = useMemo<UserMealSlot[]>(() => {
    if (userMealSlots.length > 0) return userMealSlots;
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({ ...s, user_id: profile?.id || "" }));
  }, [userMealSlots, profile?.id]);

  const slotGroups = useMemo(() => {
    const primarySlotByCategory = new Map<string, string>();
    for (const s of activeSlots) {
      const cat = capitalizeBaseCategory(s.base_category);
      if (!primarySlotByCategory.has(cat)) primarySlotByCategory.set(cat, s.id);
    }

    return activeSlots.map((slot) => {
      const cat = capitalizeBaseCategory(slot.base_category);
      const isPrimaryForCat = primarySlotByCategory.get(cat) === slot.id;
      const slotLogs = logs.filter((item) => {
        if (item.slot_id) return item.slot_id === slot.id;
        return isPrimaryForCat && item.meal_type === cat;
      });
      const totals = slotLogs.reduce(
        (acc, it) => ({
          calories: acc.calories + (Number(it.calories) || 0),
          protein: acc.protein + (Number(it.protein) || 0),
          carbs: acc.carbs + (Number(it.carbs) || 0),
          fats: acc.fats + (Number(it.fats) || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fats: 0 }
      );
      return {
        key: slot.id,
        label: slot.name,
        mealType: cat,
        sharePct: Number(slot.calorie_share_pct) || 0,
        logs: slotLogs,
        totals,
      };
    });
  }, [activeSlots, logs]);
  void byMealType;

  const perMealTargetCalories = Math.round(effectiveTargets.calories / (profile?.meals_per_day || 4));
  void perMealTargetCalories;

  const toggleMeal = (slotKey: string) => {
    setExpandedMeals((prev) => ({ ...prev, [slotKey]: !(prev[slotKey] ?? defaultExpanded) }));
  };

  const toggleItem = (logId: string) => {
    setExpandedItemIds((prev) => ({ ...prev, [logId]: !prev[logId] }));
  };

  const handleDelete = async (logId: string) => {
    if (!profile?.id) return;
    if (deleteTimerRef.current) {
      clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    setConfirmDeleteId(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      await removeDailyLogOptimistic(profile.id, selectedDate, logId);
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Delete Failed", text2: err?.message || "Could not remove meal entry." });
    }
  };

  const handleDeleteTap = (logId: string) => {
    if (confirmDeleteId === logId) {
      void handleDelete(logId);
      return;
    }
    if (deleteTimerRef.current) {
      clearTimeout(deleteTimerRef.current);
    }
    void Haptics.selectionAsync().catch(() => {});
    setConfirmDeleteId(logId);
    deleteTimerRef.current = setTimeout(() => {
      setConfirmDeleteId((curr) => (curr === logId ? null : curr));
      deleteTimerRef.current = null;
    }, 3000);
  };

  const handleSaveEdit = async (
    logId: string,
    patch: {
      meal_type: MealType;
      serving_size: number;
      calories: number;
      protein: number;
      carbs: number;
      fats: number;
    }
  ) => {
    if (!profile?.id) return;
    try {
      await updateDailyLogOptimistic(profile.id, selectedDate, logId, patch);
      triggerSaveTick();
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Update Failed", text2: err?.message || "Could not update meal entry." });
    }
  };

  return (
    <>
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Utensils size={16} color={colors.primary} />
          <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>MEAL BREAKDOWN</Text>
        </View>
        <TouchableOpacity onPress={() => router.push("/(tabs)/log-food" as any)} activeOpacity={0.8} style={[styles.logBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
          <Text style={[styles.logBtnText, { color: colors.primaryText }]}>Log Meal</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.groupsContainer}>
        {slotGroups.map((group) => {
          const isExpanded = expandedMeals[group.key] ?? defaultExpanded;
          const mealCalories = Math.round(group.totals.calories);

          return (
            <View key={group.key} style={[styles.mealAccordion, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <TouchableOpacity onPress={() => toggleMeal(group.key)} activeOpacity={0.75} style={styles.accordionHeader}>
                <View style={styles.accordionLeft}>
                  <Text style={[styles.mealTitle, { color: colors.text }]}>{group.label}</Text>
                  <Text style={[styles.mealSub, { color: colors.textSecondary }]}>
                    {group.logs.length === 0
                      ? "No items"
                      : `${mealCalories} kcal · ${Math.round(group.totals.protein)}g protein`}
                  </Text>
                </View>
                <View style={[styles.accordionRight, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
                  <TouchableOpacity
                    onPress={(e) => {
                      e.stopPropagation();
                      router.push({
                        pathname: "/(tabs)/log-food",
                        params: { slotId: group.key, mealType: group.mealType },
                      } as any);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: colors.primarySoft,
                      borderWidth: 1,
                      borderColor: colors.primaryBorder,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                    accessibilityLabel={`Quick add to ${group.label}`}
                  >
                    <Plus size={14} color={colors.primaryText} />
                  </TouchableOpacity>
                  {isExpanded ? <ChevronUp size={18} color={colors.textMuted} /> : <ChevronDown size={18} color={colors.textMuted} />}
                </View>
              </TouchableOpacity>
              {isExpanded && (
                <View style={[styles.accordionBody, { borderTopColor: colors.borderSubtle }]}>
                  {group.logs.length > 0 && (
                    <Text style={[styles.groupDetailLine, { color: colors.textMuted }]}>
                      {Math.round(group.totals.carbs)}g carbs · {Math.round(group.totals.fats)}g fat · {group.logs.length} {group.logs.length === 1 ? "item" : "items"}
                    </Text>
                  )}
                  {group.logs.length === 0 ? (
                    <TouchableOpacity onPress={() => router.push("/(tabs)/log-food" as any)} activeOpacity={0.75} style={styles.emptyAddRow}>
                      <Plus size={14} color={colors.primaryText} />
                      <Text style={[styles.emptyAddText, { color: colors.primaryText }]}>Add {group.label}</Text>
                    </TouchableOpacity>
                  ) : (
                    group.logs.map((item) => {
                      const isServing = item.serving_unit === "serving" || (Number(item.serving_size) > 0 && Number(item.serving_size) <= 10 && !item.barcode);
                      const portionLabel = isServing
                        ? `${Number(item.serving_size) || 1} ${Number(item.serving_size) === 1 ? "serving" : "servings"}`
                        : `${item.serving_size}g`;
                      const isItemExpanded = Boolean(expandedItemIds[item.id]);
                      const isConfirming = confirmDeleteId === item.id;

                      return (
                        <View
                          key={item.id}
                          style={[styles.logItemBlock, { borderBottomColor: colors.borderSubtle }]}
                        >
                          <TouchableOpacity
                            onPress={() => toggleItem(item.id)}
                            activeOpacity={0.75}
                            style={styles.logRow}
                          >
                            <View style={styles.logInfo}>
                              <Text numberOfLines={1} style={[styles.foodName, { color: colors.text }]}>{item.food_name}</Text>
                              <Text style={[styles.foodMacros, { color: colors.textMuted }]}>
                                {Math.round(item.calories)} kcal · {Math.round(item.protein)}g protein
                              </Text>
                            </View>
                            <TouchableOpacity
                              onPress={() => handleDeleteTap(item.id)}
                              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                              style={[
                                styles.deleteBtn,
                                isConfirming && {
                                  backgroundColor: colors.destructive,
                                  borderRadius: 8,
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                },
                              ]}
                            >
                              {isConfirming ? (
                                <Text style={[styles.confirmDeleteText, { color: colors.surface }]}>
                                  Confirm
                                </Text>
                              ) : (
                                <Trash2 size={15} color={colors.destructive} />
                              )}
                            </TouchableOpacity>
                          </TouchableOpacity>

                          {isItemExpanded && (
                            <View style={styles.itemExpandedRow}>
                              <Text style={[styles.itemExpandedText, { color: colors.textSecondary }]}>
                                {portionLabel} · {Math.round(item.carbs)}g carbs · {Math.round(item.fats)}g fat
                              </Text>
                              <TouchableOpacity
                                onPress={() => setEditingEntry(item)}
                                activeOpacity={0.75}
                                style={[styles.editItemBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.card }]}
                              >
                                <Text style={[styles.editItemBtnText, { color: colors.primaryText }]}>Edit</Text>
                              </TouchableOpacity>
                            </View>
                          )}
                        </View>
                      );
                    })
                  )}
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
    <EditFoodLogSheet
      visible={Boolean(editingEntry)}
      entry={editingEntry}
      onClose={() => setEditingEntry(null)}
      onSave={handleSaveEdit}
      onDelete={handleDelete}
    />
    </>
  );
}
const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 20 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8 },
  logBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, borderWidth: 1 },
  logBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  groupsContainer: { gap: 10 },
  mealAccordion: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  accordionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 14, minHeight: 54 },
  accordionLeft: { flex: 1, marginRight: 10, gap: 2 },
  mealTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  mealSub: { fontFamily: FONT_FAMILY.medium, fontSize: 12, fontVariant: ["tabular-nums"] },
  accordionRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  ragBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  ragDot: { width: 6, height: 6, borderRadius: 3 },
  ragText: { fontFamily: FONT_FAMILY.bold, fontSize: 10 },
  accordionBody: { borderTopWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  emptyAddRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10 },
  emptyAddText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  logItemBlock: { borderBottomWidth: StyleSheet.hairlineWidth },
  logRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10 },
  logInfo: { flex: 1, marginRight: 10 },
  foodName: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  foodMacros: { fontFamily: FONT_FAMILY.medium, fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  deleteBtn: { padding: 6 },
  confirmDeleteText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  groupDetailLine: { fontFamily: FONT_FAMILY.medium, fontSize: 11, paddingTop: 4, paddingBottom: 6, fontVariant: ["tabular-nums"] },
  itemExpandedRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 10, gap: 8 },
  itemExpandedText: { flex: 1, fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  editItemBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  editItemBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
});
