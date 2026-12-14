import { Ionicons } from "@expo/vector-icons";
import { ArrowLeftRight, CheckCircle2, Lock, Plus, RefreshCw, Sparkles } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import {
  addDynamicMealSlot,
  applySlotSwap,
  fetchSwapCandidates,
  SwapCandidate,
  toggleSlotLogged,
} from "../../services/mealEngineService";
import { insertDailyLog } from "../../services/dailyLogsService";
import {
  ClientDailyMealInstance,
  DailyMealSlot,
  DynamicSlotMode,
  MealType,
} from "../../types/database";
import { BottomSheetModal } from "../BottomSheetModal";

interface DailyInstanceViewProps {
  userId: string;
  instance: ClientDailyMealInstance | null;
  isLoading: boolean;
  hasMealPlannerAccess: boolean;
  onInstanceUpdated: (next: ClientDailyMealInstance) => void;
  onRefresh: (forceRegenerate?: boolean) => Promise<void>;
}

const MEAL_TYPE_OPTIONS: MealType[] = ["Breakfast", "Lunch", "Dinner", "Snack"];

export function DailyInstanceView({
  userId,
  instance,
  isLoading,
  hasMealPlannerAccess,
  onInstanceUpdated,
  onRefresh,
}: DailyInstanceViewProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [swapSlot, setSwapSlot] = useState<DailyMealSlot | null>(null);
  const [candidates, setCandidates] = useState<SwapCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [applyingSwap, setApplyingSwap] = useState(false);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addMode, setAddMode] = useState<DynamicSlotMode>("rebalance_remaining");
  const [addMealType, setAddMealType] = useState<MealType>("Snack");
  const [addTitle, setAddTitle] = useState("");
  const [addCalories, setAddCalories] = useState("250");
  const [addProtein, setAddProtein] = useState("20");
  const [addCarbs, setAddCarbs] = useState("25");
  const [addFats, setAddFats] = useState("8");
  const [addingSlot, setAddingSlot] = useState(false);

  const totals = useMemo(() => {
    const slots = instance?.slots || [];
    return slots.reduce(
      (acc, s) => ({
        calories: acc.calories + (Number(s.calories) || 0),
        protein: acc.protein + (Number(s.protein) || 0),
        carbs: acc.carbs + (Number(s.carbs) || 0),
        fats: acc.fats + (Number(s.fats) || 0),
      }),
      { calories: 0, protein: 0, carbs: 0, fats: 0 }
    );
  }, [instance]);

  const openSwapModal = async (slot: DailyMealSlot) => {
    if (!instance) return;
    setSwapSlot(slot);
    setCandidates([]);
    setLoadingCandidates(true);
    try {
      const res = await fetchSwapCandidates({ instanceId: instance.id, slotId: slot.slot_id });
      setCandidates(res.candidates);
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Swap Unavailable", text2: err?.message || "Could not load candidates." });
    } finally {
      setLoadingCandidates(false);
    }
  };

  const handleApplySwap = async (cand: SwapCandidate) => {
    if (!instance || !swapSlot) return;
    setApplyingSwap(true);
    try {
      const updated = await applySlotSwap({
        userId,
        instanceId: instance.id,
        slotId: swapSlot.slot_id,
        recipeId: cand.recipe_id,
        servings: cand.servings,
      });
      onInstanceUpdated(updated);
      setSwapSlot(null);
      Toast.show({ type: "success", text1: "Meal Swapped", text2: `Updated to ${cand.title} (±10% bounds).` });
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Swap Failed", text2: err?.message || "Could not swap meal." });
    } finally {
      setApplyingSwap(false);
    }
  };

  const handleLogSlot = async (slot: DailyMealSlot) => {
    if (!instance) return;
    try {
      if (!slot.logged) {
        await insertDailyLog(userId, {
          meal_type: slot.meal_type,
          food_name: slot.title,
          calories: slot.calories,
          protein: slot.protein,
          carbs: slot.carbs,
          fats: slot.fats,
          serving_size: slot.servings || 1,
        });
      }
      const updated = await toggleSlotLogged({
        userId,
        instanceId: instance.id,
        slotId: slot.slot_id,
        logged: !slot.logged,
      });
      onInstanceUpdated(updated);
      Toast.show({
        type: "success",
        text1: !slot.logged ? "Logged to Diary" : "Marked Unlogged",
        text2: slot.title,
      });
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Log Failed", text2: err?.message || "Could not log meal." });
    }
  };

  const handleAddDynamicSlot = async () => {
    if (!instance) return;
    const title = addTitle.trim() || `${addMealType} Addition`;
    setAddingSlot(true);
    try {
      const updated = await addDynamicMealSlot({
        userId,
        instanceId: instance.id,
        mode: addMode,
        mealType: addMealType,
        title,
        calories: Number(addCalories) || 250,
        protein: Number(addProtein) || 20,
        carbs: Number(addCarbs) || 25,
        fats: Number(addFats) || 8,
      });
      onInstanceUpdated(updated);
      setAddModalOpen(false);
      setAddTitle("");
      Toast.show({
        type: "success",
        text1: addMode === "rebalance_remaining" ? "Added & Rebalanced (Option A)" : "Added Extra Allowance (Option B)",
      });
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Add Slot Failed", text2: err?.message || "Could not add meal slot." });
    } finally {
      setAddingSlot(false);
    }
  };

  if (!hasMealPlannerAccess) {
    return (
      <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Sparkles size={22} color={colors.primaryText} />
        <Text style={[styles.emptyTitle, { color: colors.text }]}>Smart Kitchen Meal Engine</Text>
        <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>
          Coach-assigned daily meal plans with ±10% macro swaps and dynamic slot additions are included with Smart Kitchen.
        </Text>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    );
  }

  if (!instance) {
    return (
      <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Text style={[styles.emptyTitle, { color: colors.text }]}>No Coach Template Assigned</Text>
        <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>
          When your coach assigns a daily meal template, today&apos;s meals will appear here scaled to your training or rest day targets.
        </Text>
        <TouchableOpacity
          onPress={() => void onRefresh(false)}
          style={[styles.refreshBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
        >
          <RefreshCw size={14} color={colors.primaryText} />
          <Text style={[styles.refreshBtnText, { color: colors.text }]}>Check Again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const ctaText = colors.background;

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.summaryCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.summaryTop}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
                {instance.is_training_day ? "TRAINING DAY PROTOCOL" : "REST DAY PROTOCOL"}
              </Text>
              <Text style={[styles.summaryTitle, { color: colors.text }]}>
                {totals.calories} / {instance.target_calories} kcal
              </Text>
              <Text style={[styles.summarySub, { color: colors.textSecondary }]}>
                {totals.protein}g P · {totals.carbs}g C · {totals.fats}g F
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => void onRefresh(true)}
              style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <RefreshCw size={15} color={colors.primaryText} />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            onPress={() => setAddModalOpen(true)}
            activeOpacity={0.85}
            style={[styles.addSlotCta, { backgroundColor: colors.primary }]}
          >
            <Plus size={15} color={ctaText} />
            <Text style={[styles.addSlotCtaText, { color: ctaText }]}>Add Dynamic Meal Slot (Option A / B)</Text>
          </TouchableOpacity>
        </View>

        {instance.slots.map((slot) => (
          <View key={slot.slot_id} style={[styles.slotCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.slotTop}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={[styles.slotLabel, { color: colors.primaryText }]}>{slot.label.toUpperCase()}</Text>
                  {slot.option_group && (
                    <View style={[styles.badge, { backgroundColor: colors.surfaceSubtle }]}>
                      <Text style={[styles.badgeText, { color: colors.text }]}>Option {slot.option_group}</Text>
                    </View>
                  )}
                  {slot.locked && <Lock size={12} color={colors.textMuted} />}
                </View>
                <Text style={[styles.slotTitle, { color: colors.text }]}>{slot.title}</Text>
                <Text style={[styles.slotMacros, { color: colors.textSecondary }]}>
                  {slot.calories} kcal · {slot.protein}g P · {slot.carbs}g C · {slot.fats}g F ({slot.servings}x)
                </Text>
              </View>
            </View>

            <View style={styles.slotActions}>
              {!slot.locked && slot.allow_swaps && (
                <TouchableOpacity
                  onPress={() => void openSwapModal(slot)}
                  style={[styles.actionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                >
                  <ArrowLeftRight size={13} color={colors.primaryText} />
                  <Text style={[styles.actionBtnText, { color: colors.text }]}>Swap (±10%)</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => void handleLogSlot(slot)}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: slot.logged ? colors.primary : colors.surfaceSubtle,
                    borderColor: slot.logged ? colors.primary : colors.borderSubtle,
                  },
                ]}
              >
                <CheckCircle2 size={13} color={slot.logged ? ctaText : colors.primaryText} />
                <Text style={[styles.actionBtnText, { color: slot.logged ? ctaText : colors.text }]}>
                  {slot.logged ? "Logged" : "Log Meal"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Bounded ±10% Swap Modal */}
      <BottomSheetModal visible={Boolean(swapSlot)} onClose={() => setSwapSlot(null)}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}
          contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 16, gap: 12 }}
        >
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>Swap {swapSlot?.label}</Text>
              <Text style={[styles.sheetSub, { color: colors.textSecondary }]}>
                Bounded ±10% of {swapSlot?.target_calories} kcal · {swapSlot?.target_protein}g P
              </Text>
            </View>
            <TouchableOpacity onPress={() => setSwapSlot(null)}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {loadingCandidates ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 24 }} />
          ) : candidates.length === 0 ? (
            <Text style={[styles.emptyDesc, { color: colors.textMuted, paddingVertical: 16 }]}>
              No exact ±10% swap candidates found in the catalogue for this slot yet.
            </Text>
          ) : (
            candidates.map((cand) => (
              <TouchableOpacity
                key={String(cand.recipe_id)}
                disabled={applyingSwap}
                onPress={() => void handleApplySwap(cand)}
                style={[styles.candRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.candTitle, { color: colors.text }]}>{cand.title}</Text>
                  <Text style={[styles.candMacros, { color: colors.textSecondary }]}>
                    {cand.calories} kcal · {cand.protein}g P · {cand.carbs}g C · {cand.fats}g F ({cand.servings}x)
                  </Text>
                </View>
                <ArrowLeftRight size={15} color={colors.primaryText} />
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      </BottomSheetModal>

      {/* Option A / B Dynamic Slot Modal */}
      <BottomSheetModal visible={addModalOpen} onClose={() => setAddModalOpen(false)}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}
          contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 16, gap: 12 }}
        >
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>Add Dynamic Meal Slot</Text>
            <TouchableOpacity onPress={() => setAddModalOpen(false)}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.modeRow}>
            {(
              [
                { key: "rebalance_remaining", label: "Option A: Rebalance Day" },
                { key: "extra_allowance", label: "Option B: Extra Allowance" },
              ] as const
            ).map((opt) => {
              const active = addMode === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setAddMode(opt.key)}
                  style={[
                    styles.modePill,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.modePillText, { color: active ? ctaText : colors.text }]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.modeRow}>
            {MEAL_TYPE_OPTIONS.map((mt) => {
              const active = addMealType === mt;
              return (
                <TouchableOpacity
                  key={mt}
                  onPress={() => setAddMealType(mt)}
                  style={[
                    styles.typeChip,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.modePillText, { color: active ? ctaText : colors.text }]}>{mt}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TextInput
            value={addTitle}
            onChangeText={setAddTitle}
            placeholder="Meal name (e.g. Post-Workout Shake)"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          />

          <View style={styles.macroInputs}>
            {[
              { label: "kcal", val: addCalories, set: setAddCalories },
              { label: "P (g)", val: addProtein, set: setAddProtein },
              { label: "C (g)", val: addCarbs, set: setAddCarbs },
              { label: "F (g)", val: addFats, set: setAddFats },
            ].map((f) => (
              <View key={f.label} style={{ flex: 1 }}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>{f.label}</Text>
                <TextInput
                  value={f.val}
                  onChangeText={f.set}
                  keyboardType="numeric"
                  style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                />
              </View>
            ))}
          </View>

          <TouchableOpacity
            disabled={addingSlot}
            onPress={() => void handleAddDynamicSlot()}
            style={[styles.addSlotCta, { backgroundColor: colors.primary }]}
          >
            {addingSlot ? (
              <ActivityIndicator size="small" color={ctaText} />
            ) : (
              <Text style={[styles.addSlotCtaText, { color: ctaText }]}>Confirm Addition</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </BottomSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scrollContent: { padding: 16, gap: 12 },
  centerBox: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyCard: { margin: 16, padding: 20, borderRadius: 16, borderWidth: 1, alignItems: "center", gap: 10 },
  emptyTitle: { fontSize: 16, fontFamily: FONT_FAMILY.bold, textAlign: "center" },
  emptyDesc: { fontSize: 13, fontFamily: FONT_FAMILY.regular, textAlign: "center", lineHeight: 19 },
  refreshBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  refreshBtnText: { fontSize: 13, fontFamily: FONT_FAMILY.semibold },
  summaryCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  summaryTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  eyebrow: { fontSize: 11, fontFamily: FONT_FAMILY.bold, letterSpacing: 0.8 },
  summaryTitle: { fontSize: 20, fontFamily: FONT_FAMILY.bold, marginTop: 2 },
  summarySub: { fontSize: 13, fontFamily: FONT_FAMILY.medium, marginTop: 2 },
  iconBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  addSlotCta: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 11, borderRadius: 12 },
  addSlotCtaText: { fontSize: 13, fontFamily: FONT_FAMILY.bold },
  slotCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  slotTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  slotLabel: { fontSize: 11, fontFamily: FONT_FAMILY.bold, letterSpacing: 0.6 },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  badgeText: { fontSize: 10, fontFamily: FONT_FAMILY.bold },
  slotTitle: { fontSize: 15, fontFamily: FONT_FAMILY.bold, marginTop: 2 },
  slotMacros: { fontSize: 12, fontFamily: FONT_FAMILY.regular, marginTop: 2 },
  slotActions: { flexDirection: "row", gap: 8 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, borderWidth: 1 },
  actionBtnText: { fontSize: 12, fontFamily: FONT_FAMILY.semibold },
  sheet: { maxHeight: "82%", borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  sheetTitle: { fontSize: 17, fontFamily: FONT_FAMILY.bold },
  sheetSub: { fontSize: 12, fontFamily: FONT_FAMILY.regular, marginTop: 2 },
  candRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, borderWidth: 1 },
  candTitle: { fontSize: 14, fontFamily: FONT_FAMILY.semibold },
  candMacros: { fontSize: 12, fontFamily: FONT_FAMILY.regular, marginTop: 2 },
  modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modePill: { flex: 1, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, alignItems: "center" },
  typeChip: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1 },
  modePillText: { fontSize: 12, fontFamily: FONT_FAMILY.semibold },
  inputLabel: { fontSize: 11, fontFamily: FONT_FAMILY.medium, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, fontFamily: FONT_FAMILY.regular },
  macroInputs: { flexDirection: "row", gap: 8 },
});
