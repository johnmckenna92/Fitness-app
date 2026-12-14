import { router, useFocusEffect } from "expo-router";
import { BarChart2, Info, Plus, Target } from "lucide-react-native";
import React, { useCallback, useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { summarizeDailyLogs } from "../../services/dailyLogsService";
import { useAppStore } from "../../store/useAppStore";

export interface MacrosWidgetProps {
  showRemaining?: boolean;
  variant?: "ring" | "bar";
}

const RING_SIZE = 152;
const STROKE_WIDTH = 13;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function MacrosWidget({ showRemaining = true, variant = "ring" }: MacrosWidgetProps) {
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const loadDailyLogsForDate = useAppStore((s) => s.loadDailyLogsForDate);

  const [showDynamicInfo, setShowDynamicInfo] = useState(false);

  const { isToday, trainingStatus, effectiveTargets: targets, dynamicKcalDelta, isDynamicActivityActive, rollingAvgSteps } = useDailyBlueprint(selectedDate);

  useFocusEffect(
    useCallback(() => {
      if (profile?.id) void loadDailyLogsForDate(profile.id, selectedDate);
    }, [profile, selectedDate, loadDailyLogsForDate])
  );

  const logsForDate = useMemo(() => dailyLogsByDate[selectedDate] ?? [], [dailyLogsByDate, selectedDate]);
  const { totals: consumed } = useMemo(() => summarizeDailyLogs(logsForDate), [logsForDate]);

  const trainingBadgeLabel = trainingStatus === "adaptive" ? "TRAINING · DETECTED" : trainingStatus === "scheduled" ? "TRAINING · SCHEDULED" : "REST DAY";

  const consumedCalories = Math.round(consumed.calories);
  const consumedProtein = Math.round(consumed.protein);
  const consumedCarbs = Math.round(consumed.carbs);
  const consumedFats = Math.round(consumed.fats);

  const targetCalories = Math.round(targets.calories) || 2000;
  const targetProtein = Math.round(targets.protein) || 140;
  const targetCarbs = Math.round(targets.carbs) || 200;
  const targetFats = Math.round(targets.fats) || 65;

  const caloriesRemaining = Math.max(0, targetCalories - consumedCalories);
  const overCalories = Math.max(0, consumedCalories - targetCalories);
  const clampedRatio = Math.min(1, Math.max(0, consumedCalories / targetCalories));
  const calPercent = Math.round(clampedRatio * 100);
  const strokeDashoffset = CIRCUMFERENCE * (1 - clampedRatio);

  const varianceRatio = (profile?.macro_variance ?? 20) / 100;
  const isOverTarget = consumedCalories > targetCalories;
  const isSignificantlyOver = consumedCalories > targetCalories * (1 + varianceRatio);

  const statusPill = useMemo(() => {
    if (isSignificantlyOver) {
      return { color: colors.error, label: `Over Target (${calPercent}%)`, isNeutral: false };
    }
    if (isOverTarget) {
      return { color: colors.warning, label: `Over Target (${calPercent}%)`, isNeutral: false };
    }
    if (logsForDate.length === 0 || consumedCalories === 0) {
      return { color: colors.textMuted, label: "0% Logged", isNeutral: true };
    }
    if (Math.abs(consumedCalories - targetCalories) / targetCalories <= varianceRatio) {
      return { color: colors.success, label: `On Target (${calPercent}%)`, isNeutral: false };
    }
    return { color: colors.textSecondary, label: `${calPercent}% Logged`, isNeutral: true };
  }, [isSignificantlyOver, isOverTarget, logsForDate.length, consumedCalories, targetCalories, varianceRatio, calPercent, colors]);

  const ringStrokeColor = overCalories > 0 ? colors.warning : logsForDate.length > 0 ? colors.primary : colors.borderSubtle;

  const macroBars = [
    { label: "Protein", consumed: consumedProtein, target: targetProtein, color: colors.primary },
    { label: "Carbs", consumed: consumedCarbs, target: targetCarbs, color: "#38bdf8" },
    { label: "Fats", consumed: consumedFats, target: targetFats, color: "#f59e0b" },
  ];

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => router.push("/daily-blueprint" as any)}
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
      >
        <View style={styles.headerRow}>
          <View style={styles.titleGroup}>
            <Target size={16} color={colors.primary} />
            <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>{isToday ? "DAILY BLUEPRINT" : `BLUEPRINT · ${selectedDate}`}</Text>
            <BarChart2 size={13} color={colors.textMuted} />
          </View>
          <View style={[styles.trainingBadge, { backgroundColor: colors.surfaceSubtle, borderColor: trainingStatus === "rest" ? colors.borderSubtle : colors.primary }]}>
            <Text style={[styles.trainingBadgeText, { color: trainingStatus === "rest" ? colors.textSecondary : colors.primaryText }]}>{trainingBadgeLabel}</Text>
          </View>
        </View>

      {isDynamicActivityActive && dynamicKcalDelta !== 0 && (
        <View style={{ marginBottom: 12 }}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => setShowDynamicInfo((v) => !v)}
            style={[
              styles.dynamicPill,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
                marginBottom: 0,
              },
            ]}
          >
            <Text style={[styles.dynamicText, { color: colors.primaryText }]}>
              Dynamic Activity: {dynamicKcalDelta > 0 ? `+${dynamicKcalDelta}` : dynamicKcalDelta} kcal
            </Text>
            <Info size={12} color={colors.primaryText} />
          </TouchableOpacity>
          {showDynamicInfo && (
            <Text style={[styles.dynamicExplainText, { color: colors.textSecondary }]}>
              Based on your completed 7-day avg of {rollingAvgSteps.toLocaleString()} steps/day (capped at ±300 kcal).
            </Text>
          )}
        </View>
      )}

      {variant === "ring" ? (
        <View style={styles.ringSection}>
          <View style={styles.ringContainer}>
            <Svg width={RING_SIZE} height={RING_SIZE}>
              <Circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RADIUS} stroke={colors.surfaceSubtle} strokeWidth={STROKE_WIDTH} fill="none" />
              <Circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RADIUS} stroke={ringStrokeColor} strokeWidth={STROKE_WIDTH} fill="none" strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`} strokeDashoffset={strokeDashoffset} strokeLinecap="round" rotation="-90" origin={`${RING_SIZE / 2}, ${RING_SIZE / 2}`} />
            </Svg>
            <View style={styles.ringCenter}>
              <Text style={[styles.ringHeadline, { color: colors.text }]}>{showRemaining ? (overCalories > 0 ? `+${overCalories}` : caloriesRemaining) : consumedCalories}</Text>
              <Text style={[styles.ringSublabel, { color: colors.textSecondary }]}>{showRemaining ? (overCalories > 0 ? "kcal over" : "kcal left") : "kcal logged"}</Text>
            </View>
          </View>
          <View style={styles.summaryStats}>
            <View style={styles.statBlock}>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>CONSUMED</Text>
              <Text style={[styles.statValue, { color: colors.text }]}>{consumedCalories} <Text style={styles.statUnit}>kcal</Text></Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: colors.borderSubtle }]} />
            <View style={styles.statBlock}>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>TARGET</Text>
              <Text style={[styles.statValue, { color: colors.text }]}>{targetCalories} <Text style={styles.statUnit}>kcal</Text></Text>
            </View>
            <View style={[styles.ragPill, { borderColor: statusPill.isNeutral ? colors.borderSubtle : statusPill.color, backgroundColor: colors.surfaceSubtle }]}>
              {!statusPill.isNeutral && <View style={[styles.ragDot, { backgroundColor: statusPill.color }]} />}
              <Text style={[styles.ragLabel, { color: statusPill.color }]}>{statusPill.label}</Text>
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.barFallbackContainer}>
          <View style={[styles.progressBarBg, { backgroundColor: colors.surfaceSubtle }]}>
            <View style={[styles.progressBarFill, { width: `${calPercent}%`, backgroundColor: colors.primary }]} />
          </View>
          <View style={styles.progressLabelRow}>
            <Text style={[styles.barText, { color: colors.textSecondary }]}>{consumedCalories} / {targetCalories} kcal ({calPercent}%)</Text>
            {showRemaining && <Text style={[styles.barRemaining, { color: colors.primaryText }]}>{caloriesRemaining} kcal left</Text>}
          </View>
        </View>
      )}

      <View style={styles.macroBarsContainer}>
        {macroBars.map((m) => {
          const pct = Math.min(100, Math.round((m.consumed / (m.target || 1)) * 100));
          return (
            <View key={m.label} style={styles.macroBarItem}>
              <View style={styles.macroBarHeader}>
                <Text style={[styles.macroBarLabel, { color: colors.textSecondary }]}>{m.label}</Text>
                <Text style={[styles.macroBarValue, { color: colors.text }]}>
                  {m.consumed}g <Text style={{ color: colors.textMuted, fontFamily: FONT_FAMILY.medium }}>/ {m.target}g</Text>
                </Text>
              </View>
              <View style={[styles.macroTrack, { backgroundColor: colors.surfaceSubtle }]}>
                <View style={[styles.macroFill, { width: `${pct}%`, backgroundColor: m.color }]} />
              </View>
            </View>
          );
        })}
      </View>

      <TouchableOpacity
        activeOpacity={0.85}
        onPress={(e) => {
          e.stopPropagation();
          router.push("/(tabs)/log-food" as any);
        }}
        style={[
          styles.logFoodCta,
          { backgroundColor: colors.primary },
        ]}
      >
        <Plus size={16} color={isDark ? colors.background : "#ffffff"} />
        <Text
          style={[
            styles.logFoodCtaText,
            { color: isDark ? colors.background : "#ffffff" },
          ]}
        >
          Log Food
        </Text>
      </TouchableOpacity>
      </TouchableOpacity>
    </>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 20 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8 },
  trainingBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, borderWidth: 1 },
  trainingBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.4 },
  dynamicPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1, marginBottom: 12 },
  dynamicText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  dynamicExplainText: { fontFamily: FONT_FAMILY.medium, fontSize: 11, marginTop: 6, lineHeight: 15 },
  ringSection: { flexDirection: "row", alignItems: "center", gap: 18, marginBottom: 18 },
  ringContainer: { width: RING_SIZE, height: RING_SIZE, alignItems: "center", justifyContent: "center" },
  ringCenter: { position: "absolute", alignItems: "center", justifyContent: "center" },
  ringHeadline: { fontFamily: FONT_FAMILY.extrabold, fontSize: 30, letterSpacing: -0.8, fontVariant: ["tabular-nums"] },
  ringSublabel: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, marginTop: 2 },
  summaryStats: { flex: 1, gap: 8 },
  statBlock: { gap: 1 },
  statLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  statValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, fontVariant: ["tabular-nums"] },
  statUnit: { fontFamily: FONT_FAMILY.medium, fontSize: 12 },
  statDivider: { height: 1, width: "100%" },
  ragPill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10, borderWidth: 1, marginTop: 2 },
  ragDot: { width: 7, height: 7, borderRadius: 3.5 },
  ragLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  barFallbackContainer: { marginBottom: 16 },
  progressBarBg: { height: 10, borderRadius: 5, overflow: "hidden" },
  progressBarFill: { height: "100%", borderRadius: 5 },
  progressLabelRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  barText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  barRemaining: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  macroBarsContainer: { gap: 12 },
  macroBarItem: { gap: 5 },
  macroBarHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  macroBarLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  macroBarValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  macroTrack: { height: 7, borderRadius: 4, overflow: "hidden" },
  macroFill: { height: "100%", borderRadius: 4 },
  logFoodCta: {
    marginTop: 16,
    height: 44,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  logFoodCtaText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
});
