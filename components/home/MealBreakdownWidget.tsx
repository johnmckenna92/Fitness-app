import { router, useFocusEffect } from "expo-router";
import { ChevronDown, ChevronUp, Plus, Trash2, Utensils } from "lucide-react-native";
import React, { useCallback, useMemo, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { showAppAlert } from "../CustomAlert";
import { AppText as Text } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { summarizeDailyLogs } from "../../services/dailyLogsService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { DailyLog, MealType, UserMealSlot } from "../../types/database";
import { triggerHaptic } from "../../utils/haptics";
import { formatLoggedPortion } from "../../utils/logServingUnit";
import { EditFoodLogSheet } from "./EditFoodLogSheet";
import { PendingSyncPill } from "../ui/PendingSyncPill";
import { triggerSaveTick } from "../ui/SaveTickOverlay";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";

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
  const [expandedMeals, setExpandedMeals] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      setExpandedMeals({});
      setExpandedItemIds({});
      if (profile?.id) {
        void loadDailyLogsForDate(profile.id, selectedDate);
        void loadUserMealSlots(profile.id);
      }
      return () => {
        setExpandedMeals({});
        setExpandedItemIds({});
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

    const matchedIds = new Set<string>();
    const groups = activeSlots.map((slot) => {
      const cat = capitalizeBaseCategory(slot.base_category);
      const isPrimaryForCat = primarySlotByCategory.get(cat) === slot.id;
      const slotLogs = logs.filter((item) => {
        const matches = item.slot_id
          ? item.slot_id === slot.id
          : isPrimaryForCat && item.meal_type === cat;
        if (matches) matchedIds.add(item.id);
        return matches;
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
        isRemovedSlot: false,
      };
    });

    const orphanedLogs = logs.filter((item) => !matchedIds.has(item.id));
    if (orphanedLogs.length > 0) {
      const totals = orphanedLogs.reduce(
        (acc, it) => ({
          calories: acc.calories + (Number(it.calories) || 0),
          protein: acc.protein + (Number(it.protein) || 0),
          carbs: acc.carbs + (Number(it.carbs) || 0),
          fats: acc.fats + (Number(it.fats) || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fats: 0 }
      );
      groups.push({
        key: "__removed_slot__",
        label: "Removed slot",
        mealType: "Snack" as MealType,
        sharePct: 0,
        logs: orphanedLogs,
        totals,
        isRemovedSlot: true,
      });
    }

    return groups;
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
    setActionError(null);
    triggerHaptic("light");
    try {
      await removeDailyLogOptimistic(profile.id, selectedDate, logId);
    } catch (err: unknown) {
      setActionError(sanitiseUserFacingError(err, "Could not remove meal entry."));
    }
  };

  const handleDeleteTap = (logId: string, foodName: string, slotLabel: string) => {
    triggerHaptic("selection");
    showAppAlert(
      "Remove Food Item",
      `Remove "${foodName}" from ${slotLabel}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void handleDelete(logId);
          },
        },
      ]
    );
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
    setActionError(null);
    try {
      await updateDailyLogOptimistic(profile.id, selectedDate, logId, patch);
      triggerSaveTick();
    } catch (err: unknown) {
      setActionError(sanitiseUserFacingError(err, "Could not update meal entry."));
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
        <PendingSyncPill userId={profile?.id} />
      </View>
      {actionError ? (
        <Text style={[styles.inlineError, { color: colors.destructive }]}>{actionError}</Text>
      ) : null}

      <View style={[styles.groupsContainer, { borderColor: colors.borderSubtle }]}>
        {slotGroups.map((group, groupIdx) => {
          const isExpanded = expandedMeals[group.key] ?? defaultExpanded;
          const mealCalories = Math.round(group.totals.calories);

          return (
            <View
              key={group.key}
              style={[
                styles.mealAccordion,
                groupIdx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
              ]}
            >
              <TouchableOpacity onPress={() => toggleMeal(group.key)} activeOpacity={0.75} style={styles.accordionHeader}>
                <View style={styles.accordionLeft}>
                  <Text numberOfLines={1} style={[styles.mealTitle, { color: colors.text }]}>{group.label}</Text>
                  <Text numberOfLines={1} style={[styles.mealSub, { color: colors.textSecondary }]}>
                    {group.logs.length === 0
                      ? "No items"
                      : `${mealCalories} kcal · ${Math.round(group.totals.protein)}g protein`}
                  </Text>
                </View>
                <View style={styles.accordionRight}>
                  {!group.isRemovedSlot ? (
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation();
                        router.push({
                          pathname: "/(tabs)/log-food",
                          params: {
                            slotId: group.key,
                            mealType: group.mealType,
                            slotLabel: group.label,
                          },
                        } as any);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 15,
                        backgroundColor: colors.primarySoft,
                        borderWidth: 1,
                        borderColor: colors.primaryBorder,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                      accessibilityLabel={`Quick add to ${group.label}`}
                    >
                      <Plus size={15} color={colors.primaryText} />
                    </TouchableOpacity>
                  ) : null}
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
                    <Text style={[styles.emptySlotNote, { color: colors.textMuted }]}>
                      No items logged yet. Tap + above to add {group.label.toLowerCase()}.
                    </Text>
                  ) : (
                    group.logs.map((item) => {
                      const portionLabel = formatLoggedPortion(item);
                      const isItemExpanded = Boolean(expandedItemIds[item.id]);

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
                              onPress={() => handleDeleteTap(item.id, item.food_name, group.label)}
                              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                              style={styles.deleteBtn}
                              accessibilityLabel={`Delete ${item.food_name}`}
                            >
                              <Trash2 size={15} color={colors.destructive} />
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
  card: { borderRadius: 20, borderWidth: 1, padding: 16 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8 },
  logBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, borderWidth: 1 },
  logBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inlineError: { fontFamily: FONT_FAMILY.medium, fontSize: 12, marginBottom: 8 },
  groupsContainer: { borderTopWidth: StyleSheet.hairlineWidth },
  mealAccordion: {},
  accordionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12, minHeight: 52 },
  accordionLeft: { flex: 1, marginRight: 10, gap: 2 },
  mealTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  mealSub: { fontFamily: FONT_FAMILY.medium, fontSize: 12, fontVariant: ["tabular-nums"] },
  accordionRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  accordionBody: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6, paddingBottom: 10 },
  emptySlotNote: { fontFamily: FONT_FAMILY.regular, fontSize: 12, paddingVertical: 6 },
  logItemBlock: { borderBottomWidth: StyleSheet.hairlineWidth },
  logRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 9 },
  logInfo: { flex: 1, marginRight: 10 },
  foodName: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  foodMacros: { fontFamily: FONT_FAMILY.medium, fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  deleteBtn: { padding: 6 },
  confirmDeleteText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  groupDetailLine: { fontFamily: FONT_FAMILY.medium, fontSize: 11, paddingTop: 2, paddingBottom: 6, fontVariant: ["tabular-nums"] },
  itemExpandedRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 10, gap: 8 },
  itemExpandedText: { flex: 1, fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  editItemBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  editItemBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
});
