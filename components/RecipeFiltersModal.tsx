import { Ionicons } from "@expo/vector-icons";
import React, { useMemo, useState } from "react";
import { ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../ctx/ThemeContext";
import { BottomSheetModal } from "./BottomSheetModal";
import { AppText as Text } from "./ui/AppText";

export type RecipeSortOption = "recommended" | "fewest_ingredients" | "highest_protein";

export interface FilterState {
  mealType: string | null;
  protein: string | null;
  sortBy: RecipeSortOption;
  under30Mins?: boolean;
  dietaryPreference?: string | null;
}

interface Props {
  visible: boolean;
  filters: FilterState;
  onClose: () => void;
  onApply: (f: FilterState) => void;
  onReset: () => void;
  getMatchingCount?: (f: FilterState) => number;
}

const MEAL_TYPES = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snack" },
];

const PROTEINS = [
  { id: "chicken", label: "Chicken" },
  { id: "beef", label: "Beef" },
  { id: "fish", label: "Fish" },
  { id: "plant-based", label: "Plant-Based" },
];

const SORT_OPTIONS: { id: RecipeSortOption; label: string }[] = [
  { id: "recommended", label: "Recommended" },
  { id: "fewest_ingredients", label: "Fewest Ingredients" },
  { id: "highest_protein", label: "Highest Protein" },
];

export function RecipeFiltersModal({ visible, filters, onClose, onApply, onReset, getMatchingCount }: Props) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const [local, setLocal] = useState<FilterState>(filters);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [prevFilters, setPrevFilters] = useState(filters);
  if ((visible && !prevVisible) || (visible && filters !== prevFilters)) {
    setPrevVisible(visible);
    setPrevFilters(filters);
    setLocal(filters);
  } else if (visible !== prevVisible) {
    setPrevVisible(visible);
  }

  const matchingCount = useMemo(() => (getMatchingCount ? getMatchingCount(local) : null), [getMatchingCount, local]);

  const handleApply = () => {
    onApply(local);
    onClose();
  };

  const handleReset = () => {
    const resetFilters: FilterState = { mealType: null, protein: null, sortBy: "recommended", under30Mins: false, dietaryPreference: null };
    setLocal(resetFilters);
    onReset();
    onClose();
  };

  const activeTextColor = isDark ? colors.background : colors.surface;

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View style={[s.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={[s.header, { borderBottomColor: colors.borderSubtle }]}>
          <View>
            <Text style={[s.eyebrow, { color: colors.primaryText }]}>FILTER & SORT</Text>
            <Text style={[s.title, { color: colors.text }]}>Recipe Filters</Text>
          </View>
          <TouchableOpacity style={[s.closeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]} onPress={onClose} activeOpacity={0.7}>
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
        <ScrollView style={s.body} showsVerticalScrollIndicator={false} contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
          <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>MEAL TYPE</Text>
          <View style={s.chipWrap}>
            {MEAL_TYPES.map((item) => {
              const isSelected = local.mealType === item.id;
              return (
                <TouchableOpacity key={item.id} style={[s.chip, { backgroundColor: colors.card, borderColor: colors.cardBorder }, isSelected && { backgroundColor: colors.primary, borderColor: colors.primary }]} activeOpacity={0.75} onPress={() => setLocal((p) => ({ ...p, mealType: isSelected ? null : item.id }))}>
                  <Text style={[s.chipText, { color: colors.textSecondary }, isSelected && { color: activeTextColor, fontWeight: "800" }]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>PROTEIN</Text>
          <View style={s.chipWrap}>
            {PROTEINS.map((item) => {
              const isSelected = local.protein === item.id;
              return (
                <TouchableOpacity key={item.id} style={[s.chip, { backgroundColor: colors.card, borderColor: colors.cardBorder }, isSelected && { backgroundColor: colors.primary, borderColor: colors.primary }]} activeOpacity={0.75} onPress={() => setLocal((p) => ({ ...p, protein: isSelected ? null : item.id }))}>
                  <Text style={[s.chipText, { color: colors.textSecondary }, isSelected && { color: activeTextColor, fontWeight: "800" }]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>PREP TIME</Text>
          <View style={s.chipWrap}>
            <TouchableOpacity
              style={[
                s.chip,
                { backgroundColor: colors.card, borderColor: colors.cardBorder },
                Boolean(local.under30Mins) && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              activeOpacity={0.75}
              onPress={() => setLocal((p) => ({ ...p, under30Mins: !p.under30Mins }))}
            >
              <Text
                style={[
                  s.chipText,
                  { color: colors.textSecondary },
                  Boolean(local.under30Mins) && { color: activeTextColor, fontWeight: "800" },
                ]}
              >
                Under 30 Mins
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>SORT</Text>
          <View style={s.chipWrap}>
            {SORT_OPTIONS.map((item) => {
              const isSelected = local.sortBy === item.id;
              return (
                <TouchableOpacity key={item.id} style={[s.chip, { backgroundColor: colors.card, borderColor: colors.cardBorder }, isSelected && { backgroundColor: colors.primary, borderColor: colors.primary }]} activeOpacity={0.75} onPress={() => setLocal((p) => ({ ...p, sortBy: isSelected && item.id !== "recommended" ? "recommended" : item.id }))}>
                  <Text style={[s.chipText, { color: colors.textSecondary }, isSelected && { color: activeTextColor, fontWeight: "800" }]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
        <View style={[s.footer, { borderTopColor: colors.borderSubtle }]}>
          <TouchableOpacity style={[s.resetBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]} activeOpacity={0.8} onPress={handleReset}>
            <Text style={[s.resetText, { color: colors.textSecondary }]}>Reset</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.applyBtn, { backgroundColor: colors.primary }]} activeOpacity={0.85} onPress={handleApply}>
            <Text style={[s.applyText, { color: activeTextColor }]}>{matchingCount !== null ? `Apply (${matchingCount})` : "Apply"}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </BottomSheetModal>
  );
}

const s = StyleSheet.create({
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, paddingHorizontal: 20, paddingTop: 20 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 14, borderBottomWidth: 1 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8, marginBottom: 2 },
  title: { fontSize: 20, fontWeight: "800", letterSpacing: -0.3 },
  closeBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  body: { maxHeight: 420 },
  scrollContent: { paddingTop: 8, paddingBottom: 16 },
  sectionLabel: { fontSize: 12, fontWeight: "800", letterSpacing: 0.7, marginTop: 16, marginBottom: 10 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, borderWidth: 1, justifyContent: "center", alignItems: "center" },
  chipText: { fontSize: 14, fontWeight: "600" },
  footer: { flexDirection: "row", gap: 10, paddingTop: 14, borderTopWidth: 1 },
  resetBtn: { flex: 1, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  resetText: { fontSize: 14, fontWeight: "700" },
  applyBtn: { flex: 2, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  applyText: { fontSize: 15, fontWeight: "800" },
});
