import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";

export const WEEKDAY_OPTIONS: { id: number; label: string; fullLabel: string }[] = [
  { id: 1, label: "Mon", fullLabel: "Monday" },
  { id: 2, label: "Tue", fullLabel: "Tuesday" },
  { id: 3, label: "Wed", fullLabel: "Wednesday" },
  { id: 4, label: "Thu", fullLabel: "Thursday" },
  { id: 5, label: "Fri", fullLabel: "Friday" },
  { id: 6, label: "Sat", fullLabel: "Saturday" },
  { id: 7, label: "Sun", fullLabel: "Sunday" },
];

interface WeekdayPillSelectorProps {
  selectedDays: number[];
  onToggleDay: (dayId: number) => void;
  disabled?: boolean;
}

export function WeekdayPillSelector({
  selectedDays,
  onToggleDay,
  disabled = false,
}: WeekdayPillSelectorProps) {
  const { colors } = useTheme();

  return (
    <View
      style={[styles.weekdayRow, disabled && styles.disabled]}
      pointerEvents={disabled ? "none" : "auto"}
    >
      {WEEKDAY_OPTIONS.map((day) => {
        const isSelected = selectedDays.includes(day.id);
        return (
          <TouchableOpacity
            key={day.id}
            onPress={() => onToggleDay(day.id)}
            disabled={disabled}
            activeOpacity={0.75}
            accessibilityRole="checkbox"
            accessibilityLabel={day.fullLabel}
            accessibilityState={{ checked: isSelected, disabled }}
            style={[
              styles.weekdayPill,
              {
                backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                borderColor: isSelected ? colors.primary : colors.borderSubtle,
              },
            ]}
          >
            <AppText
              style={[
                styles.weekdayText,
                { color: isSelected ? colors.onPrimary : colors.textSecondary },
              ]}
            >
              {day.label}
            </AppText>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  weekdayRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  disabled: {
    opacity: 0.55,
  },
  weekdayPill: {
    flexGrow: 1,
    minWidth: 42,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  weekdayText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
});
