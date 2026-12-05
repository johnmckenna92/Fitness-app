import { router } from "expo-router";
import { ArrowRight, MessageSquare, RefreshCw, Zap } from "lucide-react-native";
import React, { useMemo } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { getLocalDateString, summarizeDailyLogs } from "../../services/dailyLogsService";
import { useAppStore } from "../../store/useAppStore";

export interface CoachInsightWidgetProps {
  showQuickSwap?: boolean;
  compact?: boolean;
}

export default function CoachInsightWidget({
  showQuickSwap = true,
  compact = false,
}: CoachInsightWidgetProps) {
  const { colors, isDark } = useTheme();
  const { hasFeature } = useEntitlements();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const { effectiveTargets } = useDailyBlueprint(selectedDate);

  const isEntitled = hasFeature("intelligent_coach_chat");
  const logs = useMemo(
    () => dailyLogsByDate[selectedDate] ?? [],
    [dailyLogsByDate, selectedDate]
  );
  const { totals } = useMemo(() => summarizeDailyLogs(logs), [logs]);

  const proteinGap = Math.max(0, Math.round(effectiveTargets.protein - totals.protein));
  const caloriesLeft = Math.max(0, Math.round(effectiveTargets.calories - totals.calories));

  const insight = useMemo(() => {
    if (logs.length === 0) {
      return {
        headline: "Plan Your First Meal",
        body: `Target ${Math.round(effectiveTargets.calories)} kcal and ${Math.round(effectiveTargets.protein)}g protein for this day.`,
      };
    }
    if (proteinGap >= 30 && caloriesLeft >= 200) {
      return {
        headline: `Protein Gap: ${proteinGap}g Remaining`,
        body: `Use Smart Meal Swap or ask Intelligent Coach for a high-protein option under ${caloriesLeft} kcal.`,
      };
    }
    if (caloriesLeft === 0 && totals.calories > effectiveTargets.calories * 1.15) {
      return {
        headline: "Calorie Ceiling Reached",
        body: "Tap Intelligent Coach to rebalance tomorrow's macro targets or review meal swaps.",
      };
    }
    return {
      headline: "On Pace With Your Blueprint",
      body: "Need a quick adjustment or dining-out swap? Intelligent Coach is ready.",
    };
  }, [logs.length, proteinGap, caloriesLeft, totals.calories, effectiveTargets.calories, effectiveTargets.protein]);

  const isToday = selectedDate === getLocalDateString();
  if (!isEntitled || !isToday) {
    return null;
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: isDark
                  ? "rgba(74, 222, 128, 0.14)"
                  : "rgba(16, 185, 129, 0.12)",
              },
            ]}
          >
            <Zap size={16} color={colors.primary} />
          </View>
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
            INTELLIGENT COACH
          </Text>
        </View>

        <View
          style={[
            styles.proPill,
            {
              backgroundColor: isDark
                ? "rgba(74, 222, 128, 0.14)"
                : "rgba(16, 185, 129, 0.1)",
            },
          ]}
        >
          <Text style={[styles.proPillText, { color: colors.primaryText }]}>
            PRO COACH
          </Text>
        </View>
      </View>

      <Text style={[styles.headline, { color: colors.text }]}>
        {insight.headline}
      </Text>
      {!compact && (
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          {insight.body}
        </Text>
      )}

      <View style={styles.actionsRow}>
        <TouchableOpacity
          onPress={() => router.push("/coach/chat" as any)}
          activeOpacity={0.85}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          <MessageSquare size={16} color={colors.background} />
          <Text style={styles.primaryBtnText}>Ask Coach</Text>
        </TouchableOpacity>

        {showQuickSwap && (
          <TouchableOpacity
            onPress={() => router.push("/fix-meal" as any)}
            activeOpacity={0.85}
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <RefreshCw size={15} color={colors.text} />
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
              Smart Swap
            </Text>
            <ArrowRight size={14} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 0.8,
  },
  proPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  proPillText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.4,
  },
  headline: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 13,
    color: "#0a0a0a",
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
});
