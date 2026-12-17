import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import {
  FOCUS_AREA_OPTIONS,
  FocusAreaOption,
  PRIMARY_NUTRITION_GOALS,
  PrimaryNutritionGoal,
} from "../../constants/goalsAndActivity";
import { useTheme } from "../../ctx/ThemeContext";

interface GoalSelectorSectionProps {
  primaryGoal: PrimaryNutritionGoal;
  onSelectPrimaryGoal: (goal: PrimaryNutritionGoal) => void;
  focusAreas: FocusAreaOption[];
  onToggleFocusArea: (area: FocusAreaOption) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function GoalSelectorSection({
  primaryGoal,
  onSelectPrimaryGoal,
  focusAreas,
  onToggleFocusArea,
  disabled = false,
  compact = false,
}: GoalSelectorSectionProps) {
  const { colors, isDark } = useTheme();

  return (
    <View
      style={[styles.container, disabled && styles.disabledWrap]}
      pointerEvents={disabled ? "none" : "auto"}
    >
      <View style={styles.sectionHeader}>
        <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
          PRIMARY NUTRITION GOAL *
        </AppText>
        <AppText style={[styles.sectionHint, { color: colors.textMuted }]}>
          Sets your calorie and macro baseline
        </AppText>
      </View>

      <View style={styles.primaryList}>
        {PRIMARY_NUTRITION_GOALS.map((goal) => {
          const isSelected = primaryGoal === goal.id;
          return (
            <TouchableOpacity
              key={goal.id}
              disabled={disabled}
              onPress={() => onSelectPrimaryGoal(goal.id)}
              activeOpacity={0.75}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected, disabled }}
              style={[
                styles.primaryCard,
                compact && styles.primaryCardCompact,
                {
                  backgroundColor: isSelected ? colors.primarySoft : colors.surface,
                  borderColor: isSelected ? colors.primary : colors.cardBorder,
                },
              ]}
            >
              <View style={styles.cardTextCol}>
                <AppText
                  style={[
                    styles.cardTitle,
                    { color: isSelected ? colors.primaryText : colors.text },
                  ]}
                >
                  {goal.title}
                </AppText>
                <AppText
                  style={[
                    styles.cardSubtitle,
                    { color: isSelected ? colors.text : colors.textSecondary },
                  ]}
                >
                  {goal.subtitle}
                </AppText>
              </View>
              <View
                style={[
                  styles.radioOuter,
                  { borderColor: isSelected ? colors.primary : colors.border },
                ]}
              >
                {isSelected && (
                  <View style={[styles.radioInner, { backgroundColor: colors.primary }]} />
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.focusHeader}>
        <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
          FOCUS AREAS (OPTIONAL)
        </AppText>
        <AppText style={[styles.sectionHint, { color: colors.textMuted }]}>
          Select any training or wellbeing priorities
        </AppText>
      </View>

      <View style={styles.focusWrap}>
        {FOCUS_AREA_OPTIONS.map((area) => {
          const isSelected = focusAreas.includes(area);
          return (
            <TouchableOpacity
              key={area}
              disabled={disabled}
              onPress={() => onToggleFocusArea(area)}
              activeOpacity={0.75}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected, disabled }}
              style={[
                styles.focusChip,
                {
                  backgroundColor: isSelected
                    ? isDark
                      ? colors.primarySoft
                      : colors.primary
                    : colors.surfaceSubtle,
                  borderColor: isSelected ? colors.primary : colors.borderSubtle,
                },
              ]}
            >
              {isSelected && (
                <Ionicons
                  name="checkmark"
                  size={14}
                  color={isDark ? colors.primaryText : colors.onPrimary}
                />
              )}
              <AppText
                style={[
                  styles.focusChipText,
                  {
                    color: isSelected
                      ? isDark
                        ? colors.primaryText
                        : colors.onPrimary
                      : colors.textSecondary,
                  },
                ]}
              >
                {area}
              </AppText>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  disabledWrap: {
    opacity: 0.55,
  },
  sectionHeader: {
    gap: 2,
  },
  focusHeader: {
    gap: 2,
    marginTop: 6,
  },
  sectionLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  sectionHint: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  primaryList: {
    gap: 10,
  },
  primaryCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    gap: 12,
  },
  primaryCardCompact: {
    minHeight: 50,
    paddingVertical: 10,
  },
  cardTextCol: {
    flex: 1,
    flexShrink: 1,
    gap: 2,
  },
  cardTitle: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
    lineHeight: 20,
  },
  cardSubtitle: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  focusWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  focusChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  focusChipText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
  },
});
