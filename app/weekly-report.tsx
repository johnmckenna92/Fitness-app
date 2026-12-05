import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Lock } from "lucide-react-native";
import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Polyline } from "react-native-svg";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { fetchWeeklyReportsHistory, WeeklyReportRow } from "../services/weeklyReportService";
import { getRollingActivityCache } from "../utils/dynamicActivity";

export default function WeeklyReportScreen() {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasProAccess, shouldShowPaywall } = useEntitlements();

  const [reports, setReports] = useState<WeeklyReportRow[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [localStepsByDate, setLocalStepsByDate] = useState<Record<string, number>>({});

  useFocusEffect(
    useCallback(() => {
      if (!profile?.id) return;
      let active = true;
      setIsLoading(true);
      Promise.all([
        fetchWeeklyReportsHistory(profile.id, 8),
        getRollingActivityCache(profile.id),
      ])
        .then(([rows, activityCache]) => {
          if (!active) return;
          setReports(rows);
          const stepsMap: Record<string, number> = {};
          for (const [d, sample] of Object.entries(activityCache.days || {})) {
            stepsMap[d] = sample.steps;
          }
          setLocalStepsByDate(stepsMap);
        })
        .finally(() => {
          if (active) setIsLoading(false);
        });
      return () => {
        active = false;
      };
    }, [profile])
  );

  const report = reports[selectedIndex] ?? null;

  // Preserve Zero-Medical-Data rule: hydrate step KPI & daily series on-device from RollingActivityCache when server avg_steps is 0
  const hydratedSeries = useMemo(() => {
    if (!report?.daily_series) return [];
    return report.daily_series.map((d) => ({
      ...d,
      steps: typeof d.steps === "number" && d.steps > 0 ? d.steps : (localStepsByDate[d.date] ?? 0),
    }));
  }, [report, localStepsByDate]);

  const effectiveAvgSteps = useMemo(() => {
    if (!report) return 0;
    if (report.avg_steps > 0) return report.avg_steps;
    const withSteps = hydratedSeries.filter((d) => (d.steps ?? 0) > 0);
    if (withSteps.length === 0) return 0;
    return Math.round(withSteps.reduce((s, d) => s + (d.steps ?? 0), 0) / withSteps.length);
  }, [report, hydratedSeries]);

  const weightDeltaLabel = useMemo(() => {
    if (!report || report.weight_delta_kg === null || report.weight_delta_kg === undefined) return "—";
    const sign = report.weight_delta_kg > 0 ? "+" : "";
    return `${sign}${Number(report.weight_delta_kg).toFixed(1)} kg`;
  }, [report]);
  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)" as any))}
          style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
          activeOpacity={0.75}
        >
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </TouchableOpacity>
        <View style={{ alignItems: "center" }}>
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>PROGRESS SNAPSHOT</Text>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Weekly Review</Text>
        </View>
        <View style={{ width: 38 }} />
      </View>
      {isLoading ? (
        <View style={styles.centerBox}><ActivityIndicator size="large" color={colors.primary} /></View>
      ) : !report ? (
        <View style={styles.centerBox}>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>No Weekly Review Yet</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
            Log your meals and weigh-ins during the week to unlock your deterministic weekly summary.
          </Text>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(insets.bottom, 20) + 20 }]}>
          {reports.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekPills}>
              {reports.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => setSelectedIndex(idx)}
                    style={[styles.weekPill, { backgroundColor: colors.card, borderColor: active ? colors.primary : colors.cardBorder }, active && { backgroundColor: colors.primary }]}
                  >
                    <Text style={[styles.weekPillText, { color: active ? (isDark ? colors.background : colors.surface) : colors.textSecondary }]}>
                      Week of {item.week_start_date}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG CALORIES</Text>
              <Text style={[styles.kpiValue, { color: colors.text }]}>{report.avg_calories.toLocaleString()} kcal</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG PROTEIN</Text>
              <Text style={[styles.kpiValue, { color: colors.primaryText }]}>{report.avg_protein} g</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG STEPS</Text>
              <Text style={[styles.kpiValue, { color: colors.text }]}>{effectiveAvgSteps > 0 ? effectiveAvgSteps.toLocaleString() : "—"}</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>WEIGHT DELTA</Text>
              <Text style={[styles.kpiValue, { color: colors.text }]}>{weightDeltaLabel}</Text>
            </View>
          </View>
          <View style={[styles.summaryBar, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Text style={[styles.summaryText, { color: colors.textSecondary }]}>{report.days_logged} / 7 days logged</Text>
            <Text style={[styles.summaryAdherence, { color: colors.primaryText }]}>{report.adherence_pct}% target adherence</Text>
          </View>
          {!hasProAccess ? (
            <View style={[styles.lockedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={[styles.lockCircle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary }]}>
                <Lock size={22} color={colors.primaryText} />
              </View>
              <Text style={[styles.lockedTitle, { color: colors.text }]}>Unlock Deeper Weekly Trend Graphs</Text>
              <Text style={[styles.lockedSub, { color: colors.textSecondary }]}>
                Upgrade to Pro or Athlete to inspect weight vs. calorie curves, macro consistency, and daily step trends.
              </Text>
              <View style={styles.blurredPreviewRow}>
                {[42, 68, 55, 82, 74, 90, 65].map((h, i) => (
                  <View key={i} style={[styles.blurredBar, { height: h, backgroundColor: colors.surfaceSubtle }]} />
                ))}
              </View>
              {shouldShowPaywall("pro") && (
                <TouchableOpacity
                  style={[styles.upgradeBtn, { backgroundColor: colors.primary }]}
                  onPress={() => router.push("/subscription" as any)}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.upgradeBtnText, { color: isDark ? colors.background : colors.surface }]}>
                    View Membership Plans
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <WeeklyTrendCharts
              series={hydratedSeries}
              targetCalories={profile?.target_calories ?? 2000}
              targetProtein={profile?.target_protein ?? 150}
              stepGoal={profile?.step_goal ?? 10000}
              colors={colors}
              isDark={isDark}
            />
          )}
        </ScrollView>
      )}
    </View>
  );
}

function WeeklyTrendCharts({
  series,
  targetCalories,
  targetProtein,
  stepGoal,
  colors,
  isDark,
}: {
  series: { date: string; calories: number; protein: number; steps?: number; weight_kg?: number | null }[];
  targetCalories: number;
  targetProtein: number;
  stepGoal: number;
  colors: any;
  isDark: boolean;
}) {
  const maxCal = Math.max(targetCalories * 1.2, ...series.map((d) => d.calories), 1);
  const maxPro = Math.max(targetProtein * 1.2, ...series.map((d) => d.protein), 1);
  const maxSteps = Math.max(stepGoal * 1.1, ...series.map((d) => d.steps ?? 0), 1);

  const weights = series.map((d) => d.weight_kg).filter((w): w is number => typeof w === "number" && w > 0);
  const minW = weights.length > 0 ? Math.min(...weights) - 0.5 : 0;
  const maxW = weights.length > 0 ? Math.max(...weights) + 0.5 : 1;
  const weightPoints = useMemo(() => {
    const valid = series
      .map((d, idx) => ({ w: d.weight_kg, idx }))
      .filter((x): x is { w: number; idx: number } => typeof x.w === "number" && x.w > 0);
    if (valid.length < 2) return "";
    const wSpan = Math.max(0.5, maxW - minW);
    return valid
      .map((pt) => {
        const x = (pt.idx / Math.max(1, series.length - 1)) * 260 + 10;
        const y = 68 - ((pt.w - minW) / wSpan) * 52;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [series, minW, maxW]);

  return (
    <View style={{ gap: 14 }}>
      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Text style={[styles.chartTitle, { color: colors.text }]}>Calorie & Weight Trend</Text>
        {weightPoints ? (
          <Svg width="100%" height={76} viewBox="0 0 280 76">
            <Polyline fill="none" stroke={colors.primary} strokeWidth="2.5" points={weightPoints} />
          </Svg>
        ) : (
          <Text style={[styles.chartHint, { color: colors.textMuted }]}>Log 2+ weigh-ins during the week to plot weight trend.</Text>
        )}
        <View style={styles.barsRow}>
          {series.map((d) => {
            const pct = Math.min(100, Math.round((d.calories / maxCal) * 100));
            return (
              <View key={`cal-${d.date}`} style={styles.barCol}>
                <View style={[styles.barTrack, { backgroundColor: isDark ? colors.background : "#f1f5f9" }]}>
                  <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: d.calories > 0 ? colors.primary : colors.surfaceSubtle }]} />
                </View>
                <Text style={[styles.barLabel, { color: colors.textMuted }]}>{d.date.slice(8)}</Text>
              </View>
            );
          })}
        </View>
      </View>

      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Text style={[styles.chartTitle, { color: colors.text }]}>Macro Consistency (Protein)</Text>
        <View style={styles.barsRow}>
          {series.map((d) => {
            const pct = Math.min(100, Math.round((d.protein / maxPro) * 100));
            return (
              <View key={`pro-${d.date}`} style={styles.barCol}>
                <View style={[styles.barTrack, { backgroundColor: isDark ? colors.background : "#f1f5f9" }]}>
                  <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: d.protein >= targetProtein * 0.9 ? colors.primary : "#38bdf8" }]} />
                </View>
                <Text style={[styles.barLabel, { color: colors.textMuted }]}>{d.date.slice(8)}</Text>
              </View>
            );
          })}
        </View>
      </View>

      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Text style={[styles.chartTitle, { color: colors.text }]}>Step Trend</Text>
        <View style={styles.barsRow}>
          {series.map((d) => {
            const s = d.steps ?? 0;
            const pct = Math.min(100, Math.round((s / maxSteps) * 100));
            return (
              <View key={`stp-${d.date}`} style={styles.barCol}>
                <View style={[styles.barTrack, { backgroundColor: isDark ? colors.background : "#f1f5f9" }]}>
                  <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: s >= stepGoal ? colors.primary : "#f59e0b" }]} />
                </View>
                <Text style={[styles.barLabel, { color: colors.textMuted }]}>{d.date.slice(8)}</Text>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, letterSpacing: -0.2 },
  centerBox: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 8 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlign: "center", lineHeight: 20 },
  scrollBody: { padding: 16, gap: 14 },
  weekPills: { gap: 8, paddingBottom: 4 },
  weekPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderWidth: 1 },
  weekPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  kpiCard: { width: "48%", borderRadius: 16, borderWidth: 1, padding: 14, gap: 4 },
  kpiLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  kpiValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, fontVariant: ["tabular-nums"] },
  summaryBar: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  summaryText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  summaryAdherence: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  lockedCard: { borderRadius: 20, borderWidth: 1, padding: 20, alignItems: "center", gap: 10 },
  lockCircle: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  lockedTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, textAlign: "center" },
  lockedSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  blurredPreviewRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, height: 96, width: "100%", justifyContent: "center", opacity: 0.45, marginVertical: 6 },
  blurredBar: { width: 24, borderRadius: 6 },
  upgradeBtn: { width: "100%", minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  upgradeBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  chartCard: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10 },
  chartTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  chartHint: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  barsRow: { flexDirection: "row", alignItems: "flex-end", height: 84, gap: 6 },
  barCol: { flex: 1, alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 4 },
  barTrack: { width: "100%", flex: 1, borderRadius: 6, justifyContent: "flex-end", overflow: "hidden" },
  barFill: { width: "100%", borderRadius: 6 },
  barLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 10 },
});
