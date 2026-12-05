import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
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

const GOAL_OPTIONS = [
  "Build Muscle",
  "Lose Fat",
  "Recomp",
  "Increase Strength",
  "Improve Endurance",
  "Maintenance",
  "Postpartum Recovery",
  "Event Prep",
  "General Health",
  "Injury Recovery",
  "Athletic Performance",
];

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
  onToggleGoal: (goal: string) => void;
  macroVariance: number;
  onSelectVariance: (val: number) => void;
  isProUser: boolean;
  userTier?: "CORE" | "PRO" | "ATHLETE";
  isTrainerLinked?: boolean;
  dietaryPreferences: string[];
  onToggleDietaryPreference: (pref: string) => void;
  hardExclusions: string[];
  onAddHardExclusion: (term: string) => void;
  onRemoveHardExclusion: (term: string) => void;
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
  onToggleGoal,
  macroVariance,
  onSelectVariance,
  isProUser,
  isTrainerLinked = false,
  dietaryPreferences,
  onToggleDietaryPreference,
  hardExclusions,
  onAddHardExclusion,
  onRemoveHardExclusion,
}: NutritionTargetsCardProps) {
  const { colors, isDark } = useTheme();
  const [exclusionInput, setExclusionInput] = useState("");

  const handleSubmitExclusion = () => {
    const raw = exclusionInput.trim();
    if (!raw) return;
    onAddHardExclusion(raw);
    setExclusionInput("");
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.12)" }]}>
            <Ionicons name="nutrition-outline" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Nutritional Targets & Preferences</Text>
        </View>

        {isTrainerLinked && (
          <View
            style={[
              styles.managedBadge,
              {
                backgroundColor: isDark
                  ? "rgba(16, 185, 129, 0.15)"
                  : "rgba(16, 185, 129, 0.1)",
              },
            ]}
          >
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <Text style={[styles.managedBadgeText, { color: colors.success }]}>MANAGED BY COACH</Text>
          </View>
        )}
      </View>

      <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
        Daily caloric and macronutrient targets
      </Text>

      {/* Macros 2x2 Grid */}
      <View style={styles.macroGrid}>
        <View style={styles.macroRow}>
          <View style={styles.macroCol}>
            <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>CALORIES (KCAL)</Text>
            <TextInput
              style={[
                styles.macroInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.borderSubtle,
                  color: colors.text,
                  opacity: isTrainerLinked ? 0.65 : 1,
                },
              ]}
              value={calories}
              onChangeText={onCaloriesChange}
              keyboardType="numeric"
              placeholder="2200"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>

          <View style={styles.macroCol}>
            <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>PROTEIN (G)</Text>
            <TextInput
              style={[
                styles.macroInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.borderSubtle,
                  color: colors.text,
                  opacity: isTrainerLinked ? 0.65 : 1,
                },
              ]}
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
            <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>CARBS (G)</Text>
            <TextInput
              style={[
                styles.macroInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.borderSubtle,
                  color: colors.text,
                  opacity: isTrainerLinked ? 0.65 : 1,
                },
              ]}
              value={carbs}
              onChangeText={onCarbsChange}
              keyboardType="numeric"
              placeholder="200"
              placeholderTextColor={colors.textMuted}
              editable={!isTrainerLinked}
            />
          </View>

          <View style={styles.macroCol}>
            <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>FATS (G)</Text>
            <TextInput
              style={[
                styles.macroInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.borderSubtle,
                  color: colors.text,
                  opacity: isTrainerLinked ? 0.65 : 1,
                },
              ]}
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
          <Text style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            DAILY STEP GOAL
          </Text>
        </View>
        {isTrainerLinked && (
          <View
            style={[
              styles.managedBadge,
              {
                backgroundColor: isDark
                  ? "rgba(16, 185, 129, 0.15)"
                  : "rgba(16, 185, 129, 0.1)",
              },
            ]}
          >
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <Text style={[styles.managedBadgeText, { color: colors.success }]}>COACH MANAGED</Text>
          </View>
        )}
      </View>
      <Text style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 10 }]}>
        {isTrainerLinked
          ? "Daily movement target calibrated by your coach (1,000 – 100,000 steps)."
          : "Set your daily step target for on-device compliance pacing (1,000 – 100,000)."}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <TextInput
          style={[
            styles.macroInput,
            {
              flex: 1,
              backgroundColor: isDark ? "#18181b" : "#f4f4f5",
              borderColor: isTrainerLinked
                ? (isDark ? "rgba(148, 163, 184, 0.15)" : "rgba(148, 163, 184, 0.25)")
                : colors.borderSubtle,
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
        <Text style={[styles.macroUnit, { color: colors.textMuted, marginTop: 0, fontSize: 12 }]}>
          steps / day
        </Text>
      </View>
      <View style={styles.divider} />

      {/* Fitness Goals */}
      <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>FITNESS GOALS</Text>
      <View
        style={[
          styles.goalsStack,
          isTrainerLinked && { opacity: 0.5 },
        ]}
        className={isTrainerLinked ? "opacity-50" : undefined}
        pointerEvents={isTrainerLinked ? "none" : "auto"}
      >
        {GOAL_OPTIONS.map((goal) => {
          const isSelected = goals.includes(goal);
          return (
            <TouchableOpacity
              key={goal}
              disabled={isTrainerLinked}
              {...({ editable: !isTrainerLinked } as any)}
              accessibilityState={{ disabled: isTrainerLinked }}
              style={[
                styles.goalRow,
                {
                  backgroundColor: isSelected
                    ? isDark
                      ? "rgba(16, 185, 129, 0.15)"
                      : "#059669"
                    : isDark
                      ? colors.background
                      : "#f1f5f9",
                  borderColor: isSelected ? "#10b981" : colors.borderSubtle,
                },
              ]}
              onPress={() => onToggleGoal(goal)}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color: isSelected
                      ? isDark
                        ? "#34d399"
                        : "#ffffff"
                      : colors.textSecondary,
                  },
                ]}
              >
                {goal}
              </Text>
              {isSelected ? (
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color={isDark ? "#34d399" : "#ffffff"}
                />
              ) : (
                <Ionicons
                  name="ellipse-outline"
                  size={18}
                  color={colors.textMuted}
                />
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.divider} />

      {/* Macro Flexibility Window */}
      <View style={styles.varianceHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="speedometer-outline" size={15} color={isDark ? "#34d399" : "#15803d"} />
          <Text style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            MACRO FLEXIBILITY WINDOW
          </Text>
        </View>
        {isTrainerLinked ? (
          <View
            style={[
              styles.managedBadge,
              {
                backgroundColor: isDark
                  ? "rgba(16, 185, 129, 0.15)"
                  : "rgba(16, 185, 129, 0.1)",
              },
            ]}
          >
            <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
            <Text style={[styles.managedBadgeText, { color: colors.success }]}>COACH MANAGED</Text>
          </View>
        ) : (
          <View style={[styles.proBadge, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.1)" }]}>
            <Text style={[styles.proText, { color: colors.primary }]}>± {macroVariance}%</Text>
          </View>
        )}
      </View>
      <Text style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 12 }]}>
        {isTrainerLinked
          ? "Target tolerance before nutrition check alerts flag a discrepancy. Calibrated by your coach."
          : "Allowed macro variance tolerance before compliance warnings trigger."}
      </Text>

      {isTrainerLinked ? (
        <View
          style={[styles.varianceBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(16, 185, 129, 0.15)" : "rgba(16, 185, 129, 0.12)" }]}>
              <Ionicons name="analytics" size={18} color={colors.success} />
            </View>
            <View>
              <Text style={{ fontSize: 10, fontWeight: "800", color: colors.textSecondary, textTransform: "uppercase" }}>
                Allowed Tolerance
              </Text>
              <Text style={{ fontSize: 15, fontWeight: "800", color: colors.success }}>
                ± {macroVariance}% Variance
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: isDark ? "#27272a" : "#e4e4e7" }}>
            <Ionicons name="shield-checkmark" size={12} color={colors.success} />
            <Text style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Read-Only</Text>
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
                        ? "rgba(16, 185, 129, 0.15)"
                        : "#059669"
                      : colors.inputBg,
                    borderColor: isSelected ? "#10b981" : colors.borderSubtle,
                  },
                ]}
                onPress={() => onSelectVariance(v)}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.varianceText,
                    {
                      color: isSelected
                        ? isDark
                          ? "#34d399"
                          : "#ffffff"
                        : colors.text,
                    },
                  ]}
                >
                  ±{v}%
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <View style={styles.divider} />

      {/* Dietary Requirements & Allergens (Always User-Editable) */}
      <View style={styles.varianceHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="shield-checkmark-outline" size={15} color={colors.primary} />
          <Text style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            DIETARY REQUIREMENTS & ALLERGENS
          </Text>
        </View>
      </View>
      <Text style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 12 }]}>
        Recipes matching these dietary rules or allergens are automatically excluded from Discover and Swipe.
      </Text>

      <View style={styles.dietaryChipsWrap}>
        {DIETARY_PREFERENCE_OPTIONS.map((option) => {
          const isSelected = dietaryPreferences.some(
            (p) => p.toLowerCase() === option.toLowerCase()
          );
          return (
            <TouchableOpacity
              key={option}
              style={[
                styles.dietaryChip,
                {
                  backgroundColor: isSelected
                    ? isDark
                      ? "rgba(16, 185, 129, 0.16)"
                      : colors.primary
                    : colors.surfaceSubtle,
                  borderColor: isSelected ? colors.primary : colors.borderSubtle,
                },
              ]}
              onPress={() => onToggleDietaryPreference(option)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
            >
              <Text
                style={[
                  styles.dietaryChipText,
                  {
                    color: isSelected
                      ? isDark
                        ? colors.primaryText
                        : colors.surface
                      : colors.textSecondary,
                  },
                ]}
              >
                {option}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.divider} />

      {/* Custom Ingredient Exclusions (Always User-Editable) */}
      <Text style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 4 }]}>
        CUSTOM INGREDIENT EXCLUSIONS
      </Text>
      <Text style={[styles.varianceSubtext, { color: colors.textMuted, marginBottom: 10 }]}>
        Add specific ingredients you dislike or want to avoid (comma-separated or one by one).
      </Text>

      <View style={styles.exclusionInputRow}>
        <TextInput
          style={[
            styles.exclusionInput,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.borderSubtle,
              color: colors.text,
            },
          ]}
          value={exclusionInput}
          onChangeText={setExclusionInput}
          placeholder="e.g. mushrooms, coriander, tuna"
          placeholderTextColor={colors.textMuted}
          maxLength={40}
          returnKeyType="done"
          onSubmitEditing={handleSubmitExclusion}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity
          style={[
            styles.exclusionAddBtn,
            {
              backgroundColor: exclusionInput.trim() ? colors.primary : colors.surfaceSubtle,
              borderColor: exclusionInput.trim() ? colors.primary : colors.borderSubtle,
            },
          ]}
          onPress={handleSubmitExclusion}
          disabled={!exclusionInput.trim()}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Add ingredient exclusion"
        >
          <Text
            style={[
              styles.exclusionAddText,
              {
                color: exclusionInput.trim()
                  ? isDark
                    ? colors.background
                    : colors.surface
                  : colors.textMuted,
              },
            ]}
          >
            Add
          </Text>
        </TouchableOpacity>
      </View>

      {hardExclusions.length > 0 && (
        <View style={styles.exclusionChipsWrap}>
          {hardExclusions.map((term) => (
            <TouchableOpacity
              key={term}
              style={[
                styles.exclusionChip,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
              onPress={() => onRemoveHardExclusion(term)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${term}`}
            >
              <Text style={[styles.exclusionChipText, { color: colors.text }]}>{term}</Text>
              <Ionicons name="close-circle" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ))}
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
