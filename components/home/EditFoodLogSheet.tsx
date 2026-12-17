import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { MEAL_CATEGORIES } from "../../services/dailyLogsService";
import { DailyLog, MealType } from "../../types/database";
import { resolveDisplayServingUnit } from "../../utils/logServingUnit";
import { BottomSheetModal } from "../BottomSheetModal";

interface EditFoodLogSheetProps {
  visible: boolean;
  entry: DailyLog | null;
  onClose: () => void;
  onSave: (
    logId: string,
    patch: {
      meal_type: MealType;
      serving_size: number;
      calories: number;
      protein: number;
      carbs: number;
      fats: number;
    }
  ) => Promise<void>;
  onDelete?: (logId: string) => Promise<void>;
}

export function EditFoodLogSheet({
  visible,
  entry,
  onClose,
  onSave,
  onDelete,
}: EditFoodLogSheetProps) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [mealType, setMealType] = useState<MealType>("Breakfast");
  const [portionInput, setPortionInput] = useState("1");
  const [isSaving, setIsSaving] = useState(false);

  const displayUnit = resolveDisplayServingUnit(entry);
  const isServingMode = displayUnit === "serving";
  const isMlMode = displayUnit === "ml";

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!entry) return;
    const normalized: MealType =
      entry.meal_type === "Breakfast" ||
      entry.meal_type === "Lunch" ||
      entry.meal_type === "Dinner" ||
      entry.meal_type === "Snack"
        ? entry.meal_type
        : "Snack";
    setMealType(normalized);
    setPortionInput(String(Number(entry.serving_size) || 1));
  }, [entry]);

  if (!entry) {
    return <BottomSheetModal visible={false} onClose={onClose}><View /></BottomSheetModal>;
  }

  const origPortion = Math.max(0.1, Number(entry.serving_size) || 1);
  const parsedPortion = parseFloat(portionInput.replace(",", "."));
  const safePortion = Number.isFinite(parsedPortion) && parsedPortion > 0 ? parsedPortion : origPortion;
  const ratio = safePortion / origPortion;

  const liveCal = Math.round((Number(entry.calories) || 0) * ratio);
  const livePro = Math.round((Number(entry.protein) || 0) * ratio);
  const liveCarb = Math.round((Number(entry.carbs) || 0) * ratio);
  const liveFat = Math.round((Number(entry.fats) || 0) * ratio);
  const presets = isServingMode
    ? [0.5, 1, 1.5, 2]
    : isMlMode
      ? [100, 250, 330, 500]
      : [50, 100, 150, 200];

  const handleSave = async () => {
    if (!Number.isFinite(parsedPortion) || parsedPortion <= 0) return;
    setIsSaving(true);
    try {
      await onSave(entry.id, {
        meal_type: mealType,
        serving_size: parsedPortion,
        calories: liveCal,
        protein: livePro,
        carbs: liveCarb,
        fats: liveFat,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete) return;
    setIsSaving(true);
    try {
      await onDelete(entry.id);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.surface,
            borderColor: colors.cardBorder,
            paddingBottom: Math.max(insets.bottom, 12) + 16,
          },
        ]}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>EDIT LOGGED ENTRY</Text>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{entry.food_name}</Text>
          </View>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View style={[styles.macroStrip, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <View style={styles.macroCell}>
            <Text style={[styles.macroVal, { color: colors.text }]}>{liveCal}</Text>
            <Text style={[styles.macroLbl, { color: colors.textMuted }]}>KCAL</Text>
          </View>
          <View style={styles.macroCell}>
            <Text style={[styles.macroVal, { color: colors.primaryText }]}>{livePro}g</Text>
            <Text style={[styles.macroLbl, { color: colors.textMuted }]}>PROTEIN</Text>
          </View>
          <View style={styles.macroCell}>
            <Text style={[styles.macroVal, { color: colors.text }]}>{liveCarb}g</Text>
            <Text style={[styles.macroLbl, { color: colors.textMuted }]}>CARBS</Text>
          </View>
          <View style={styles.macroCell}>
            <Text style={[styles.macroVal, { color: colors.text }]}>{liveFat}g</Text>
            <Text style={[styles.macroLbl, { color: colors.textMuted }]}>FAT</Text>
          </View>
        </View>

        <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
          {isServingMode ? "SERVINGS" : isMlMode ? "PORTION (ML)" : "PORTION (GRAMS)"}
        </Text>
        <View style={styles.portionRow}>
          <TextInput
            style={[styles.portionInput, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            value={portionInput}
            onChangeText={setPortionInput}
            keyboardType="decimal-pad"
            placeholder={isServingMode ? "1" : "100"}
            placeholderTextColor={colors.textMuted}
          />
          <View style={styles.presetRow}>
            {presets.map((p) => {
              const active = Math.abs(safePortion - p) < 0.01;
              return (
                <TouchableOpacity
                  key={p}
                  onPress={() => setPortionInput(String(p))}
                  style={[styles.presetBtn, { backgroundColor: active ? colors.primary : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.presetText, { color: active ? "#0a0a0a" : colors.textSecondary }]}>
                    {isServingMode ? `${p}` : isMlMode ? `${p}ml` : `${p}g`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>MEAL SLOT</Text>
        <View style={styles.mealRow}>
          {MEAL_CATEGORIES.map((slot) => {
            const active = mealType === slot;
            return (
              <TouchableOpacity
                key={slot}
                onPress={() => setMealType(slot)}
                activeOpacity={0.75}
                style={[styles.mealChip, { backgroundColor: active ? (isDark ? `${colors.primary}2E` : colors.primary) : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
              >
                <Text style={[styles.mealChipText, { color: active ? (isDark ? colors.primaryText : "#ffffff") : colors.textSecondary }]}>
                  {slot}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.actionsRow}>
          {onDelete && (
            <TouchableOpacity onPress={handleDelete} disabled={isSaving} style={[styles.deleteBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]} activeOpacity={0.8}>
              <Ionicons name="trash-outline" size={18} color={colors.destructive} />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={handleSave} disabled={isSaving || !Number.isFinite(parsedPortion) || parsedPortion <= 0} style={[styles.saveBtn, { backgroundColor: colors.primary }]} activeOpacity={0.85}>
            {isSaving ? <ActivityIndicator size="small" color="#0a0a0a" /> : <Text style={styles.saveBtnText}>Save Changes</Text>}
          </TouchableOpacity>
        </View>
      </View>
    </BottomSheetModal>
  );
}
const styles = StyleSheet.create({
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderBottomWidth: 0, padding: 22, paddingBottom: 28, gap: 12 },
  header: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginTop: 2 },
  macroStrip: { flexDirection: "row", borderRadius: 14, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 8 },
  macroCell: { flex: 1, alignItems: "center", gap: 2 },
  macroVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15, fontVariant: ["tabular-nums"] },
  macroLbl: { fontFamily: FONT_FAMILY.bold, fontSize: 9, letterSpacing: 0.5 },
  sectionLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6, marginTop: 2 },
  portionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  portionInput: { width: 78, height: 46, borderRadius: 12, borderWidth: 1, textAlign: "center", fontFamily: FONT_FAMILY.extrabold, fontSize: 16, fontVariant: ["tabular-nums"] },
  presetRow: { flex: 1, flexDirection: "row", gap: 6 },
  presetBtn: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  presetText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  mealRow: { flexDirection: "row", gap: 8 },
  mealChip: { flex: 1, height: 40, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  mealChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  actionsRow: { flexDirection: "row", gap: 10, marginTop: 6 },
  deleteBtn: { width: 52, height: 50, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  saveBtn: { flex: 1, height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15, color: "#0a0a0a" },
});