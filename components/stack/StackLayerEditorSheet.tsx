import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ResolvedStackLayer,
  STACK_SLOT_META,
  StackIngredient,
  StackLayerSlot,
} from "../../constants/stackCatalogue";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";

export interface StackLayerEditorSheetProps {
  visible: boolean;
  slot: StackLayerSlot | null;
  activeLayer: ResolvedStackLayer | null;
  candidates: StackIngredient[];
  lighterSwapOption: StackIngredient | null;
  onClose: () => void;
  onRemoveOptional: (slot: StackLayerSlot) => void;
  onStepGrams: (slot: StackLayerSlot, deltaDir: -1 | 1) => void;
  onSelectIngredient: (slot: StackLayerSlot, ingredientId: string) => void;
}

export function StackLayerEditorSheet({
  visible,
  slot,
  activeLayer,
  candidates,
  lighterSwapOption,
  onClose,
  onRemoveOptional,
  onStepGrams,
  onSelectIngredient,
}: StackLayerEditorSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  return (
    <BottomSheetModal visible={visible} onClose={onClose} enableSwipeToDismiss>
      {slot ? (
        <View
          style={[
            styles.sheetBody,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <AppText style={[styles.title, { color: colors.text }]}>
              {STACK_SLOT_META[slot].label}
            </AppText>
            <View style={styles.headerRight}>
              {activeLayer && !STACK_SLOT_META[slot].required ? (
                <TouchableOpacity onPress={() => onRemoveOptional(slot)} activeOpacity={0.75}>
                  <AppText style={[styles.removeText, { color: colors.destructive }]}>
                    Remove
                  </AppText>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={onClose}
                activeOpacity={0.75}
                accessibilityLabel="Close layer customiser"
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>
          {activeLayer ? (
            <View style={styles.portionRow}>
              <View style={{ flex: 1 }}>
                <AppText style={[styles.portionLabel, { color: colors.textSecondary }]}>
                  Portion Weight
                </AppText>
                <AppText style={[styles.portionValue, { color: colors.text }]}>
                  {activeLayer.grams}g · {activeLayer.calories} kcal · {activeLayer.protein}g P
                </AppText>
              </View>
              <View style={styles.stepperGroup}>
                <TouchableOpacity
                  onPress={() => onStepGrams(slot, -1)}
                  activeOpacity={0.8}
                  accessibilityLabel="Decrease portion"
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Ionicons name="remove" size={16} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => onStepGrams(slot, 1)}
                  activeOpacity={0.8}
                  accessibilityLabel="Increase portion"
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Ionicons name="add" size={16} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {lighterSwapOption && activeLayer ? (
            <TouchableOpacity
              onPress={() => onSelectIngredient(slot, lighterSwapOption.id)}
              activeOpacity={0.85}
              style={[
                styles.swapChip,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
              ]}
            >
              <Ionicons name="swap-horizontal" size={14} color={colors.primaryText} />
              <AppText style={[styles.swapChipText, { color: colors.primaryText }]}>
                1-tap lighter swap: {lighterSwapOption.name}
              </AppText>
            </TouchableOpacity>
          ) : null}

          <ScrollView style={{ maxHeight: 250 }} showsVerticalScrollIndicator={false}>
            <View style={styles.candidateList}>
              {candidates.map((cand) => {
                const selected = activeLayer?.ingredient.id === cand.id;
                const sampleCalories = Math.round((cand.per100g.calories * cand.portionG) / 100);
                const sampleProtein = Math.round((cand.per100g.protein * cand.portionG) / 100);
                const kcalDiff = activeLayer ? sampleCalories - activeLayer.calories : 0;
                const protDiff = activeLayer ? sampleProtein - activeLayer.protein : 0;
                const deltaLabel =
                  !selected && activeLayer
                    ? `${kcalDiff >= 0 ? "+" : ""}${kcalDiff} kcal · ${protDiff >= 0 ? "+" : ""}${protDiff}g P`
                    : null;
                return (
                  <TouchableOpacity
                    key={cand.id}
                    onPress={() => onSelectIngredient(slot, cand.id)}
                    activeOpacity={0.8}
                    style={[
                      styles.candidateRow,
                      {
                        backgroundColor: selected ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: selected ? colors.primary : colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <AppText
                        style={[
                          styles.candidateName,
                          { color: selected ? colors.primaryText : colors.text },
                        ]}
                      >
                        {cand.name}
                      </AppText>
                      <AppText style={[styles.candidateMeta, { color: colors.textSecondary }]}>
                        {cand.portionLabel} · {sampleCalories} kcal · {sampleProtein}g P
                      </AppText>
                      {deltaLabel ? (
                        <AppText
                          style={[
                            styles.deltaText,
                            { color: kcalDiff < 0 ? colors.primaryText : colors.textMuted },
                          ]}
                        >
                          {deltaLabel}
                        </AppText>
                      ) : null}
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={18} color={colors.primaryText} />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      ) : null}
    </BottomSheetModal>
  );
}
const styles = StyleSheet.create({
  sheetBody: { borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, paddingHorizontal: 18, paddingTop: 14, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 14 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  removeText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  portionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  portionLabel: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  portionValue: { fontFamily: FONT_FAMILY.bold, fontSize: 14, fontVariant: ["tabular-nums"] },
  stepperGroup: { flexDirection: "row", gap: 8 },
  stepBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  swapChip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  swapChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, flex: 1 },
  candidateList: { gap: 8 },
  candidateRow: { flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  candidateName: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  candidateMeta: { fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  deltaText: { fontFamily: FONT_FAMILY.bold, fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
});
