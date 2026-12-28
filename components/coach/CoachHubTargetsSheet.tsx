import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { DailyTargets } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { formatUkInt } from "../../utils/formatters";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";

interface CoachHubTargetsSheetProps {
  visible: boolean;
  onClose: () => void;
  trainingTargets: DailyTargets;
  restTargets: DailyTargets;
  isTrainingDayToday: boolean;
}

function MacroRow({
  label,
  value,
  unit,
  color,
  mutedColor,
}: {
  label: string;
  value: number;
  unit: string;
  color: string;
  mutedColor: string;
}) {
  return (
    <View style={styles.macroCell}>
      <AppText style={[styles.macroValue, { color }]}>
        {formatUkInt(value)}
        <AppText style={[styles.macroUnit, { color: mutedColor }]}>{unit}</AppText>
      </AppText>
      <AppText style={[styles.macroLabel, { color: mutedColor }]}>{label}</AppText>
    </View>
  );
}

export function CoachHubTargetsSheet({
  visible,
  onClose,
  trainingTargets,
  restTargets,
  isTrainingDayToday,
}: CoachHubTargetsSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const hasSplit =
    trainingTargets.calories !== restTargets.calories ||
    trainingTargets.carbs !== restTargets.carbs ||
    trainingTargets.protein !== restTargets.protein ||
    trainingTargets.fats !== restTargets.fats;

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.surface,
            borderColor: colors.cardBorder,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
          <View style={{ flex: 1 }}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
              COACH-SET TARGETS
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              Daily Macro Breakdown
            </AppText>
          </View>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Close targets"
          >
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.block,
            {
              backgroundColor: colors.surfaceSubtle,
              borderColor: isTrainingDayToday ? colors.primaryBorder : colors.borderSubtle,
            },
          ]}
        >
          <View style={styles.blockHeader}>
            <AppText style={[styles.blockTitle, { color: colors.text }]}>
              {hasSplit ? "Training Day Baseline" : "Daily Baseline"}
            </AppText>
            {isTrainingDayToday && (
              <View style={[styles.todayPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                <AppText style={[styles.todayPillText, { color: colors.primaryText }]}>
                  TODAY
                </AppText>
              </View>
            )}
          </View>
          <View style={styles.macroRow}>
            <MacroRow label="CALORIES" value={trainingTargets.calories} unit=" kcal" color={colors.text} mutedColor={colors.textMuted} />
            <MacroRow label="PROTEIN" value={trainingTargets.protein} unit="g" color={colors.primaryText} mutedColor={colors.textMuted} />
            <MacroRow label="CARBS" value={trainingTargets.carbs} unit="g" color={colors.text} mutedColor={colors.textMuted} />
            <MacroRow label="FATS" value={trainingTargets.fats} unit="g" color={colors.text} mutedColor={colors.textMuted} />
          </View>
        </View>

        {hasSplit && (
          <View
            style={[
              styles.block,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: !isTrainingDayToday ? colors.primaryBorder : colors.borderSubtle,
              },
            ]}
          >
            <View style={styles.blockHeader}>
              <AppText style={[styles.blockTitle, { color: colors.text }]}>
                Rest Day
              </AppText>
              {!isTrainingDayToday && (
                <View style={[styles.todayPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                  <AppText style={[styles.todayPillText, { color: colors.primaryText }]}>
                    TODAY
                  </AppText>
                </View>
              )}
            </View>
            <View style={styles.macroRow}>
              <MacroRow label="CALORIES" value={restTargets.calories} unit=" kcal" color={colors.text} mutedColor={colors.textMuted} />
              <MacroRow label="PROTEIN" value={restTargets.protein} unit="g" color={colors.primaryText} mutedColor={colors.textMuted} />
              <MacroRow label="CARBS" value={restTargets.carbs} unit="g" color={colors.text} mutedColor={colors.textMuted} />
              <MacroRow label="FATS" value={restTargets.fats} unit="g" color={colors.text} mutedColor={colors.textMuted} />
            </View>
          </View>
        )}

        <AppText style={[styles.note, { color: colors.textSecondary }]}>
          Targets are managed by your coach. Any daily activity or weekend flex adjustments apply on top of these baselines.
        </AppText>
      </View>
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
    padding: 20,
    gap: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginTop: 2 },
  block: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  blockHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  blockTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  todayPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  todayPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  macroRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  macroCell: { flex: 1, gap: 2 },
  macroValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15, fontVariant: ["tabular-nums"] },
  macroUnit: { fontFamily: FONT_FAMILY.semibold, fontSize: 11 },
  macroLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 10, letterSpacing: 0.4 },
  note: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17 },
});

