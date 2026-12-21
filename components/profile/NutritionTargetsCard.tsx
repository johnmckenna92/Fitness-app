import React from "react";
import {
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { GoalSelectorSection } from "./GoalSelectorSection";
import { AppText } from "../ui/AppText";
import {
  FocusAreaOption,
  parseProfileGoals,
  PrimaryNutritionGoal,
  serializeProfileGoals,
} from "../../constants/goalsAndActivity";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";

export const DIETARY_PREFERENCE_OPTIONS = [
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Gluten-Free",
  "Dairy-Free",
  "Nut-Free",
  "Egg-Free",
  "Fish & Shellfish-Free",
  "Soy-Free",
] as const;

interface NutritionTargetsCardProps {
  calories: string;
  onCaloriesChange: (val: string) => void;
  protein: string;
  onProteinChange: (val: string) => void;
  carbs: string;
  onCarbsChange: (val: string) => void;
  fats: string;
  onFatsChange: (val: string) => void;
  stepGoal: string;
  onStepGoalChange: (val: string) => void;
  goals: string[];
  onChangeGoals?: (nextGoals: string[]) => void;
  onToggleGoal: (goal: string) => void;
  macroVariance: number;
  onSelectVariance: (val: number) => void;
  isProUser: boolean;
  userTier?: "CORE" | "PRO" | "ATHLETE";
  isTrainerLinked?: boolean;
}

export function NutritionTargetsCard({
  calories,
  onCaloriesChange,
  protein,
  onProteinChange,
  carbs,
  onCarbsChange,
  fats,
  onFatsChange,
  stepGoal,
  onStepGoalChange,
  goals,
  onChangeGoals,
  onToggleGoal,
  macroVariance,
  onSelectVariance,
  isTrainerLinked = false,
}: NutritionTargetsCardProps) {
  const { colors, isDark } = useTheme();
  const parsedGoals = parseProfileGoals(goals);

  const handleSelectPrimaryGoal = (nextPrimary: PrimaryNutritionGoal) => {
    if (onChangeGoals) {
      onChangeGoals(serializeProfileGoals(nextPrimary, parsedGoals.focusAreas));
    } else {
      onToggleGoal(nextPrimary);
    }
  };

  const handleToggleFocusArea = (area: FocusAreaOption) => {
    const nextFocus = parsedGoals.focusAreas.includes(area)
      ? parsedGoals.focusAreas.filter((f) => f !== area)
      : [...parsedGoals.focusAreas, area];
    if (onChangeGoals) {
      onChangeGoals(serializeProfileGoals(parsedGoals.primaryGoal, nextFocus));
    } else {
      onToggleGoal(area);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <AppText style={[styles.sectionSubtitle, { color: colors.textSecondary, flex: 1, marginBottom: 0 }]}>
          Daily caloric and macronutrient targets
        </AppText>

        {isTrainerLinked && (
          <View style={[styles.managedBadge, { backgroundColor: colors.primaryMuted }]}>
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <AppText style={[styles.managedBadgeText, { color: colors.success }]}>COACH MANAGED</AppText>
          </View>
        )}
      </View>

      {/* Macros 2x2 Grid */}
      <View style={styles.macroGrid}>
        <View style={styles.macroRow}>
          <View style={styles.macroCol}>
            <AppText style={[styles.macroLabel, { color: colors.textSecondary }]}>CALORIES (KCAL)</AppText>
            <TextInput
              style={[styles.macroInput, { backgroundColor: colors.inputBg, borderColor: colors.borderSubtle, color: colors.text, opacity: isTrainerLinked ? 0.65 : 1 }]}
              value={calories}
              onChangeText={onCaloriesChange}
              keyboardType="numeric"
              placeholder="2200"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>

          <View style={styles.macroCol}>
            <AppText style={[styles.macroLabel, { color: colors.textSecondary }]}>PROTEIN (G)</AppText>
            <TextInput
              style={[styles.macroInput, { backgroundColor: colors.inputBg, borderColor: colors.borderSubtle, color: colors.text, opacity: isTrainerLinked ? 0.65 : 1 }]}
              value={protein}
              onChangeText={onProteinChange}
              keyboardType="numeric"
              placeholder="140"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>
        </View>

        <View style={styles.macroRow}>
          <View style={styles.macroCol}>
            <AppText style={[styles.macroLabel, { color: colors.textSecondary }]}>CARBS (G)</AppText>
            <TextInput
              style={[styles.macroInput, { backgroundColor: colors.inputBg, borderColor: colors.borderSubtle, color: colors.text, opacity: isTrainerLinked ? 0.65 : 1 }]}
              value={carbs}
              onChangeText={onCarbsChange}
              keyboardType="numeric"
              placeholder="200"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>

          <View style={styles.macroCol}>
            <AppText style={[styles.macroLabel, { color: colors.textSecondary }]}>FATS (G)</AppText>
            <TextInput
              style={[styles.macroInput, { backgroundColor: colors.inputBg, borderColor: colors.borderSubtle, color: colors.text, opacity: isTrainerLinked ? 0.65 : 1 }]}
              value={fats}
              onChangeText={onFatsChange}
              keyboardType="numeric"
              placeholder="65"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>
        </View>
      </View>
      <View style={styles.divider} />

      {/* Daily Step Goal */}
      <View style={styles.varianceHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="footsteps-outline" size={15} color={colors.primary} />
          <AppText style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            DAILY STEP GOAL
          </AppText>
        </View>
        {isTrainerLinked && (
          <View style={[styles.managedBadge, { backgroundColor: colors.primaryMuted }]}>
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <AppText style={[styles.managedBadgeText, { color: colors.success }]}>COACH MANAGED</AppText>
          </View>
        )}
      </View>
      <AppText style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 10 }]}>
        {isTrainerLinked
          ? "Daily movement target calibrated by your coach (1,000 – 100,000 steps)."
          : "Set your daily step target for daily movement pacing (1,000 – 100,000)."}
      </AppText>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <TextInput
          style={[
            styles.macroInput,
            {
              flex: 1,
              backgroundColor: isTrainerLinked ? colors.surfaceSubtle : colors.inputBg,
              borderColor: isTrainerLinked ? colors.borderSubtle : colors.inputBorder,
              color: colors.text,
              opacity: isTrainerLinked ? 0.65 : 1,
            },
          ]}
          value={stepGoal}
          onChangeText={(val) => onStepGoalChange(val.replace(/[^0-9]/g, ""))}
          keyboardType="numeric"
          placeholder="10000"
          placeholderTextColor={colors.textMuted}
          editable={!isTrainerLinked}
          maxLength={6}
        />
        <AppText style={[styles.macroUnit, { color: colors.textMuted, marginTop: 0, fontSize: 12 }]}>
          steps / day
        </AppText>
      </View>
      <View style={styles.divider} />

      {/* Primary Nutrition Goal locked when coach-managed; Focus Areas remain client-editable */}
      <GoalSelectorSection
        primaryGoal={parsedGoals.primaryGoal}
        onSelectPrimaryGoal={handleSelectPrimaryGoal}
        focusAreas={parsedGoals.focusAreas}
        onToggleFocusArea={handleToggleFocusArea}
        disabled={false}
        primaryGoalLocked={isTrainerLinked}
        compact
      />

      {isTrainerLinked && (
        <TouchableOpacity
          onPress={() => router.push("/coach-hub?tab=info" as any)}
          activeOpacity={0.85}
          style={[
            styles.coachHubBtn,
            { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
          ]}
        >
          <Ionicons name="person-circle-outline" size={16} color={colors.primaryText} />
          <AppText style={[styles.coachHubBtnText, { color: colors.primaryText }]}>
            Contact Coach in Coach Hub
          </AppText>
        </TouchableOpacity>
      )}

      <View style={styles.divider} />

      {/* Macro Flexibility Window */}
      <View style={styles.varianceHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="speedometer-outline" size={15} color={colors.primaryText} />
          <AppText style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            MACRO FLEXIBILITY WINDOW
          </AppText>
        </View>
        {isTrainerLinked ? (
          <View style={[styles.managedBadge, { backgroundColor: colors.primaryMuted }]}>
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <AppText style={[styles.managedBadgeText, { color: colors.success }]}>COACH MANAGED</AppText>
          </View>
        ) : (
          <View style={[styles.proBadge, { backgroundColor: colors.primaryMuted }]}>
            <AppText style={[styles.proText, { color: colors.primary }]}>± {macroVariance}%</AppText>
          </View>
        )}
      </View>
      <AppText style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 12 }]}>
        {isTrainerLinked
          ? "Target tolerance before nutrition check alerts flag a discrepancy. Calibrated by your coach."
          : "Allowed macro variance tolerance before on-track warnings trigger."}
      </AppText>

      {isTrainerLinked ? (
        <View style={[styles.varianceBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
              <Ionicons name="analytics" size={18} color={colors.success} />
            </View>
            <View>
              <AppText style={{ fontSize: 10, fontWeight: "800", color: colors.textSecondary, textTransform: "uppercase" }}>
                Allowed Tolerance
              </AppText>
              <AppText style={{ fontSize: 15, fontWeight: "800", color: colors.success }}>
                ± {macroVariance}% Variance
              </AppText>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: isDark ? colors.surface : colors.surfaceSubtle }}>
            <Ionicons name="shield-checkmark" size={12} color={colors.success} />
            <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Read-Only</AppText>
          </View>
        </View>
      ) : (
        <View style={styles.varianceRow}>
          {[5, 10, 15, 20].map((v) => {
            const isSelected = macroVariance === v;
            return (
              <TouchableOpacity
                key={v}
                style={[
                  styles.variancePill,
                  {
                    backgroundColor: isSelected
                      ? isDark
                        ? colors.primaryMuted
                        : colors.primary
                      : colors.inputBg,
                    borderColor: isSelected ? colors.primary : colors.borderSubtle,
                  },
                ]}
                onPress={() => onSelectVariance(v)}
                activeOpacity={0.7}
              >
                <AppText
                  style={[
                    styles.varianceText,
                    {
                      color: isSelected
                        ? isDark
                          ? colors.primaryText
                          : colors.onPrimary
                        : colors.text,
                    },
                  ]}
                >
                  ±{v}%
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 22, elevation: 3 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  iconCircle: { width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, letterSpacing: -0.2, flexShrink: 1 },
  sectionSubtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, marginBottom: 18, marginLeft: 48 },
  macroGrid: { gap: 12 },
  macroRow: { flexDirection: "row", gap: 12 },
  macroCol: { flex: 1 },
  macroLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.5, marginBottom: 6 },
  macroInput: { width: "100%", height: 50, borderRadius: 14, borderWidth: 1, textAlign: "center", fontFamily: FONT_FAMILY.extrabold, fontSize: 16, fontVariant: ["tabular-nums"] },
  macroUnit: { fontFamily: FONT_FAMILY.semibold, fontSize: 11, marginTop: 4 },
  divider: { height: 1, backgroundColor: "rgba(148, 163, 184, 0.15)", marginVertical: 16 },
  inputLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6, marginBottom: 10 },
  goalsStack: { flexDirection: "column", gap: 8 },
  goalRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  chipText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  varianceHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  proBadge: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  proText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  varianceSubtext: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginBottom: 12 },
  varianceRow: { flexDirection: "row", gap: 10 },
  variancePill: { flex: 1, minHeight: 44, paddingVertical: 10, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  varianceText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  managedBadge: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  managedBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 9, letterSpacing: 0.3 },
  coachHubBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    marginTop: 12,
  },
  coachHubBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5 },
  varianceBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  dietaryChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  dietaryChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  dietaryChipText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 14,
  },
  exclusionInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  exclusionInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
  },
  exclusionAddBtn: {
    minWidth: 64,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  exclusionAddText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  exclusionChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 12,
  },
  exclusionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  exclusionChipText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
  },
});
