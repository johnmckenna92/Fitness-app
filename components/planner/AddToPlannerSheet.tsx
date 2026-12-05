import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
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
  WEEKDAY_LABELS,
} from "../../services/mealPlannerService";
import { MealType, Recipe } from "../../types/database";
import { getMacrosPerServing } from "../../utils/formatters";
import { BottomSheetModal } from "../BottomSheetModal";

interface AddToPlannerSheetProps {
  visible: boolean;
  recipe: Recipe | null;
  onClose: () => void;
  onConfirm: (selection: {
    dayIndices: number[];
    mealType: MealType;
    servings: number;
  }) => Promise<void> | void;
}

const SERVING_PRESETS = [0.5, 1, 1.5, 2, 3];

export function AddToPlannerSheet({
  visible,
  recipe,
  onClose,
  onConfirm,
}: AddToPlannerSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const todayMonIndex = (new Date().getDay() + 6) % 7;

  const [selectedDays, setSelectedDays] = useState<number[]>([todayMonIndex]);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [mealType, setMealType] = useState<MealType>("Dinner");
  const [servings, setServings] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setSelectedDays([todayMonIndex]);
    }
  }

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
  const ctaTextColor = colors.background;

  const handleConfirm = async () => {
    if (!recipe || isSubmitting || selectedDays.length === 0) return;
    setIsSubmitting(true);
    try {
      await onConfirm({ dayIndices: selectedDays, mealType, servings });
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
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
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
            {WEEKDAY_LABELS.map((label, idx) => {
              const active = selectedDays.includes(idx);
              return (
                <TouchableOpacity
                  key={label}
                  onPress={() => toggleDay(idx)}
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
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <View style={styles.section}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>MEAL SLOT</Text>
          <View style={styles.slotRow}>
            {PLANNER_MEAL_SLOTS.map((slot) => {
              const active = mealType === slot;
              return (
                <TouchableOpacity
                  key={slot}
                  onPress={() => setMealType(slot)}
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
                    {slot}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            SERVINGS · {Math.round(macros.calories * servings)} KCAL ·{" "}
            {Math.round(macros.protein * servings)}G PROTEIN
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
  dayChip: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  slotRow: { flexDirection: "row", gap: 8 },
  slotChip: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  slotChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  confirmBtn: { height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  confirmBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});