import { BarChart3, CalendarRange, ChevronRight } from "lucide-react-native";
import { router } from "expo-router";
import React, { useMemo } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { getWeekStartDate } from "../../services/mealPlannerService";
import { formatUkMonthLabel, getMonthStartDate } from "../../services/monthlyReviewService";
import { formatUkWeekRange } from "../../services/weeklyReportService";
import { AppText } from "../ui/AppText";

export default function WeeklyReviewWidget() {
  const { colors } = useTheme();
  const weekRangeLabel = useMemo(() => formatUkWeekRange(getWeekStartDate()), []);
  const monthLabel = useMemo(() => formatUkMonthLabel(getMonthStartDate()), []);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push("/weekly-report" as any)}
        style={styles.row}
      >
        <View style={styles.left}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
            <BarChart3 size={18} color={colors.primaryText} />
          </View>
          <View style={styles.textGroup}>
            <AppText numberOfLines={1} style={[styles.eyebrow, { color: colors.primaryText }]}>
              WEEKLY REVIEW
            </AppText>
            <AppText numberOfLines={1} style={[styles.title, { color: colors.text }]}>
              Summary &amp; Trends
            </AppText>
            <AppText numberOfLines={1} style={[styles.dateRange, { color: colors.textSecondary }]}>
              {weekRangeLabel}
            </AppText>
          </View>
        </View>
        <ChevronRight size={18} color={colors.textMuted} />
      </TouchableOpacity>

      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push("/monthly-review" as any)}
        style={styles.row}
      >
        <View style={styles.left}>
          <View style={[styles.iconCircle, { backgroundColor: colors.surfaceSubtle }]}>
            <CalendarRange size={18} color={colors.primaryText} />
          </View>
          <View style={styles.textGroup}>
            <AppText numberOfLines={1} style={[styles.eyebrow, { color: colors.primaryText }]}>
              MONTHLY REVIEW
            </AppText>
            <AppText numberOfLines={1} style={[styles.title, { color: colors.text }]}>
              MacroStack Statement
            </AppText>
            <AppText numberOfLines={1} style={[styles.dateRange, { color: colors.textSecondary }]}>
              {monthLabel}
            </AppText>
          </View>
        </View>
        <ChevronRight size={18} color={colors.textMuted} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 4,
  },
  divider: {
    height: 1,
    width: "100%",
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
  dateRange: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
});
