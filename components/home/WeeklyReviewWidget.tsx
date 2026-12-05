import { BarChart3, ChevronRight } from "lucide-react-native";
import { router } from "expo-router";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";

export default function WeeklyReviewWidget() {
  const { colors, isDark } = useTheme();

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push("/weekly-report" as any)}
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.left}>
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: isDark
                ? "rgba(16, 185, 129, 0.14)"
                : "rgba(22, 163, 74, 0.1)",
            },
          ]}
        >
          <BarChart3 size={18} color={colors.primaryText} />
        </View>
        <View style={styles.textGroup}>
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
            WEEKLY REVIEW
          </Text>
          <Text style={[styles.title, { color: colors.text }]}>
            View Weekly Summary & Trends
          </Text>
        </View>
      </View>
      <ChevronRight size={18} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
});
