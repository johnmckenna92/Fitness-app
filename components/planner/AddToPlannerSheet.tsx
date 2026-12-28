import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { getTodayMonIndex, getWeekDays, getWeekStartDate } from "../../services/mealPlannerService";
import {
  capitalizeBaseCategory,
  DEFAULT_USER_MEAL_SLOTS,
} from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { MealType, Recipe, UserMealSlot } from "../../types/database";
import { formatUkInt, getMacrosPerServing } from "../../utils/formatters";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText as Text } from "../ui/AppText";

interface AddToPlannerSheetProps {
  visible: boolean;
  recipe: Recipe | null;
  onClose: () => void;
  onConfirm: (selection: {
    dayIndices: number[];
    mealType: MealType;
    slotId?: string | null;
    slotLabel?: string | null;
    servings: number;
  }) => Promise<void> | void;
}

const SERVING_PRESETS = [0.5, 1, 1.5, 2, 3];

function normaliseCategoryToken(raw: string): "breakfast" | "lunch" | "dinner" | "snack" | null {
  const clean = raw.toLowerCase().trim().replace(/s$/, "");
  if (clean === "breakfast" || clean.includes("breakfast")) return "breakfast";
  if (clean === "lunch" || clean.includes("lunch")) return "lunch";
  if (clean === "dinner" || clean.includes("dinner")) return "dinner";
  if (clean === "snack" || clean.includes("snack")) return "snack";
  return null;
}

function getTimeOfDayCategory(): "breakfast" | "lunch" | "dinner" | "snack" {
  const hour = new Date().getHours();
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 18) return "snack";
  return "dinner";
}

function resolveDefaultSlotForRecipe(
  recipe: Recipe | null,
  slots: UserMealSlot[]
): UserMealSlot | null {
  if (slots.length === 0) return null;

  if (recipe) {
    const mealTypes = Array.isArray(recipe.meal_types) ? recipe.meal_types : [];
    for (const mt of mealTypes) {
      const cat = normaliseCategoryToken(String(mt));
      if (cat) {
        const match = slots.find((s) => s.base_category === cat);
        if (match) return match;
      }
    }

    const tagAndTitleTokens = [
      ...(Array.isArray(recipe.tags) ? recipe.tags : []),
      recipe.title || recipe.name || "",
    ];
    for (const token of tagAndTitleTokens) {
      const cat = normaliseCategoryToken(String(token));
      if (cat) {
        const match = slots.find((s) => s.base_category === cat);
        if (match) return match;
      }
    }
  }

  const timeCat = getTimeOfDayCategory();
  return slots.find((s) => s.base_category === timeCat) || slots[0];
}

export function AddToPlannerSheet({
  visible,
  recipe,
  onClose,
  onConfirm,
}: AddToPlannerSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { profile } = useAuth();
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const loadUserMealSlots = useAppStore((s) => s.loadUserMealSlots);
  const todayMonIndex = getTodayMonIndex();
  const weekDays = useMemo(() => getWeekDays(getWeekStartDate()), []);

  const activeSlots = useMemo<UserMealSlot[]>(() => {
    const filtered = userMealSlots
      .filter((s) => s.is_active !== false)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    if (filtered.length > 0) return filtered;
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({ ...s, user_id: profile?.id || "" }));
  }, [userMealSlots, profile?.id]);

  useEffect(() => {
    if (visible && profile?.id && userMealSlots.length === 0) {
      void loadUserMealSlots(profile.id);
    }
  }, [visible, profile?.id, userMealSlots.length, loadUserMealSlots]);

  const [selectedDays, setSelectedDays] = useState<number[]>([todayMonIndex]);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [prevRecipeId, setPrevRecipeId] = useState<string | number | null>(recipe?.id ?? null);
  const [selectedSlotId, setSelectedSlotId] = useState<string>(
    () => resolveDefaultSlotForRecipe(recipe, activeSlots)?.id || activeSlots[0]?.id || "default-dinner"
  );
  const [servings, setServings] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const currentRecipeId = recipe?.id ?? null;
  if (visible !== prevVisible || (visible && currentRecipeId !== prevRecipeId)) {
    setPrevVisible(visible);
    setPrevRecipeId(currentRecipeId);
    if (visible) {
      setSelectedDays([todayMonIndex]);
      const matched = resolveDefaultSlotForRecipe(recipe, activeSlots);
      if (matched) setSelectedSlotId(matched.id);
    }
  }

  const selectedSlot = useMemo(
    () => activeSlots.find((s) => s.id === selectedSlotId) || activeSlots[0],
    [activeSlots, selectedSlotId]
  );

  const toggleDay = (idx: number) => {
    setSelectedDays((prev) => {
      if (prev.includes(idx)) {
        if (prev.length === 1) return prev; // Keep at least 1 day selected
        return prev.filter((d) => d !== idx);
      }
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  const macros = recipe ? getMacrosPerServing(recipe) : { calories: 0, protein: 0 };
  const ctaTextColor = colors.onPrimary;

  const handleConfirm = async () => {
    if (!recipe || isSubmitting || selectedDays.length === 0 || !selectedSlot) return;
    setIsSubmitting(true);
    try {
      const mealType = capitalizeBaseCategory(selectedSlot.base_category);
      const slotId = selectedSlot.id.startsWith("default-") ? null : selectedSlot.id;
      await onConfirm({
        dayIndices: selectedDays,
        mealType,
        slotId,
        slotLabel: selectedSlot.name,
        servings,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={[
          styles.sheet,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
        contentContainerStyle={{
          padding: 20,
          paddingBottom: insets.bottom + 16,
          gap: 16,
        }}
      >
        <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
              WEEKLY MEAL PLANNER
            </Text>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
              {recipe?.title || "Add Recipe"}
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View style={styles.section}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            DAYS OF WEEK ({selectedDays.length} SELECTED)
          </Text>
          <View style={styles.dayRow}>
            {weekDays.map((d) => {
              const active = selectedDays.includes(d.dayIndex);
              return (
                <TouchableOpacity
                  key={d.dateStr}
                  onPress={() => toggleDay(d.dayIndex)}
                  activeOpacity={0.8}
                  style={[
                    styles.dayChip,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.dayChipText, { color: active ? ctaTextColor : colors.text }]}>
                    {d.shortLabel}
                  </Text>
                  <Text
                    style={[
                      styles.dayChipNum,
                      { color: active ? ctaTextColor : colors.textSecondary },
                    ]}
                  >
                    {d.dayNum}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <View style={styles.section}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>MEAL SLOT</Text>
          <View style={styles.slotWrap}>
            {activeSlots.map((slot) => {
              const active = selectedSlot?.id === slot.id;
              return (
                <TouchableOpacity
                  key={slot.id}
                  onPress={() => setSelectedSlotId(slot.id)}
                  activeOpacity={0.8}
                  style={[
                    styles.slotPill,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.slotChipText, { color: active ? ctaTextColor : colors.text }]} numberOfLines={1}>
                    {slot.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            SERVINGS · {formatUkInt(macros.calories * servings)} KCAL ·{" "}
            {formatUkInt(macros.protein * servings)}G PROTEIN
          </Text>
          <View style={styles.slotRow}>
            {SERVING_PRESETS.map((preset) => {
              const active = Math.abs(servings - preset) < 0.01;
              return (
                <TouchableOpacity
                  key={preset}
                  onPress={() => setServings(preset)}
                  activeOpacity={0.8}
                  style={[
                    styles.slotChip,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.slotChipText, { color: active ? ctaTextColor : colors.text }]}>
                    {preset}x
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <TouchableOpacity
          onPress={handleConfirm}
          disabled={isSubmitting}
          activeOpacity={0.85}
          style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color={ctaTextColor} />
          ) : (
            <Text style={[styles.confirmBtnText, { color: ctaTextColor }]}>
              {selectedDays.length === 1
                ? "Add to Planner"
                : `Add to ${selectedDays.length} Days`}
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginTop: 2 },
  section: { gap: 8 },
  label: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6 },
  dayRow: { flexDirection: "row", gap: 6 },
  dayChip: { flex: 1, minHeight: 46, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingVertical: 4, gap: 1 },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  dayChipNum: { fontFamily: FONT_FAMILY.semibold, fontSize: 10, fontVariant: ["tabular-nums"] },
  slotRow: { flexDirection: "row", gap: 8 },
  slotWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  slotPill: { minHeight: 40, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  slotChip: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  slotChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  confirmBtn: { height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  confirmBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});