import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, Lock } from "lucide-react-native";
import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Polyline } from "react-native-svg";
import { AppText as Text } from "../components/ui/AppText";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { fetchWeeklyReportsHistory, formatUkWeekRange, WeeklyReportRow } from "../services/weeklyReportService";
import { parseLocalDateString } from "../services/dailyLogsService";
import { getWeekStartDate } from "../services/mealPlannerService";
import { getRollingActivityCache } from "../utils/dynamicActivity";

function shiftUkWeekStart(weekStartIso: string, deltaWeeks: number): string {
  const base = parseLocalDateString(weekStartIso);
  const shifted = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + deltaWeeks * 7,
    12,
    0,
    0,
    0
  );
  return getWeekStartDate(shifted);
}

function formatUkWeekdayShort(isoDate: string): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(8);
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    timeZone: "Europe/London",
  }).format(dt);
}

export default function WeeklyReportScreen() {
  const insets = useSafeAreaInsets();
  const { weekStart } = useLocalSearchParams<{ weekStart?: string }>();
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasProAccess, shouldShowPaywall } = useEntitlements();

  const currentUkWeekStart = useMemo(() => getWeekStartDate(new Date()), []);
  const initialWeekStart = useMemo(() => {
    if (typeof weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(weekStart.trim())) {
      const normalised = getWeekStartDate(parseLocalDateString(weekStart.trim()));
      return normalised <= currentUkWeekStart ? normalised : currentUkWeekStart;
    }
    return currentUkWeekStart;
  }, [weekStart, currentUkWeekStart]);

  const [reports, setReports] = useState<WeeklyReportRow[]>([]);
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(initialWeekStart);
  const [isLoading, setIsLoading] = useState(true);
  const [localStepsByDate, setLocalStepsByDate] = useState<Record<string, number>>({});

  useFocusEffect(
    useCallback(() => {
      if (!profile?.id) return;
      let active = true;
      setIsLoading(true);
      Promise.all([
        fetchWeeklyReportsHistory(profile.id, 12),
        getRollingActivityCache(profile.id),
      ])
        .then(([rows, activityCache]) => {
          if (!active) return;
          setReports(rows);
          if (typeof weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(weekStart.trim())) {
            const normalised = getWeekStartDate(parseLocalDateString(weekStart.trim()));
            setSelectedWeekStart(normalised <= currentUkWeekStart ? normalised : currentUkWeekStart);
          } else if (rows.length > 0) {
            setSelectedWeekStart(rows[0].week_start_date);
          } else {
            setSelectedWeekStart(currentUkWeekStart);
          }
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
    }, [profile, weekStart, currentUkWeekStart])
  );

  const report = useMemo(
    () => reports.find((r) => r.week_start_date === selectedWeekStart) ?? null,
    [reports, selectedWeekStart]
  );
  const canGoNextWeek = selectedWeekStart < currentUkWeekStart;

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
    if (!report || report.weight_delta_kg === null || report.weight_delta_kg === undefined) return "-";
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
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(insets.bottom, 20) + 20 }]}>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push("/monthly-review" as any)}
            style={[styles.weekNavBar, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.kpiLabel, { color: colors.primaryText }]}>MONTHLY REVIEW</Text>
              <Text style={[styles.summaryText, { color: colors.text }]}>Open Monthly MacroStack Review</Text>
            </View>
            <ChevronRight size={16} color={colors.primaryText} />
          </TouchableOpacity>
          <View style={[styles.weekNavBar, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <TouchableOpacity
              onPress={() => setSelectedWeekStart((w) => shiftUkWeekStart(w, -1))}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Previous week"
              style={[
                styles.weekNavBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                },
              ]}
            >
              <ChevronLeft size={16} color={colors.text} />
            </TouchableOpacity>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[styles.weekRangeText, { color: colors.text }]}
            >
              {formatUkWeekRange(selectedWeekStart)}
            </Text>
            <TouchableOpacity
              onPress={() => canGoNextWeek && setSelectedWeekStart((w) => shiftUkWeekStart(w, 1))}
              disabled={!canGoNextWeek}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Next week"
              style={[
                styles.weekNavBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: canGoNextWeek ? colors.border : colors.borderSubtle,
                  opacity: canGoNextWeek ? 1 : 0.4,
                },
              ]}
            >
              <ChevronRight size={16} color={canGoNextWeek ? colors.text : colors.textMuted} />
            </TouchableOpacity>
          </View>
          {!report ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text style={[styles.emptyTitle, { color: colors.text }]}>No Weekly Review Yet</Text>
              <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
                Log your meals and weigh-ins during the week to unlock your weekly summary.
              </Text>
            </View>
          ) : (
            <>
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text numberOfLines={1} style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG CALORIES</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.kpiValue, { color: colors.text }]}>{report.avg_calories.toLocaleString("en-GB")} kcal</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text numberOfLines={1} style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG PROTEIN</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.kpiValue, { color: colors.primaryText }]}>{report.avg_protein} g</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text numberOfLines={1} style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG STEPS</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.kpiValue, { color: colors.text }]}>{effectiveAvgSteps > 0 ? effectiveAvgSteps.toLocaleString("en-GB") : "-"}</Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Text numberOfLines={1} style={[styles.kpiLabel, { color: colors.textMuted }]}>WEIGHT DELTA</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.kpiValue, { color: colors.text }]}>{weightDeltaLabel}</Text>
            </View>
          </View>
          <View style={[styles.summaryBar, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Text style={[styles.summaryText, { color: colors.textSecondary }]}>{report.days_logged} / 7 days logged</Text>
            {report.days_logged < 3 ? (
              <Text style={[styles.summaryAdherence, { color: colors.textSecondary }]}>
                {Math.round((report.adherence_pct / 100) * report.days_logged)} of {report.days_logged} logged{" "}
                {report.days_logged === 1 ? "day" : "days"} on nutrition target
              </Text>
            ) : (
              <Text style={[styles.summaryAdherence, { color: colors.primaryText }]}>
                {report.adherence_pct}% nutrition target consistency
              </Text>
            )}
          </View>
          {!hasProAccess ? (
            <View style={[styles.lockedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={[styles.lockCircle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary }]}>
                <Lock size={22} color={colors.primaryText} />
              </View>
              <Text style={[styles.lockedTitle, { color: colors.text }]}>Unlock Deeper Weekly Trend Graphs</Text>
              <Text style={[styles.lockedSub, { color: colors.textSecondary }]}>
                Upgrade to Pro to inspect weight vs. calorie curves, macro consistency, and daily step trends.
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
            </>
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
  const calTargetBottomPct = Math.min(94, Math.max(8, Math.round((targetCalories / maxCal) * 100)));
  const proTargetBottomPct = Math.min(94, Math.max(8, Math.round((targetProtein / maxPro) * 100)));
  const stepTargetBottomPct = Math.min(94, Math.max(8, Math.round((stepGoal / maxSteps) * 100)));

  const weights = series.map((d) => d.weight_kg).filter((w): w is number => typeof w === "number" && w > 0);
  const minW = weights.length > 0 ? Math.min(...weights) - 0.5 : 0;
  const maxW = weights.length > 0 ? Math.max(...weights) + 0.5 : 1;
  const weightPlot = useMemo(() => {
    const valid = series
      .map((d, idx) => ({ w: d.weight_kg, idx }))
      .filter((x): x is { w: number; idx: number } => typeof x.w === "number" && x.w > 0);
    if (valid.length < 2) return null;
    const wSpan = Math.max(0.5, maxW - minW);
    const coords = valid.map((pt) => {
      const x = (pt.idx / Math.max(1, series.length - 1)) * 260 + 10;
      const y = 68 - ((pt.w - minW) / wSpan) * 52;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), w: pt.w };
    });
    return {
      points: coords.map((c) => `${c.x},${c.y}`).join(" "),
      first: coords[0],
      last: coords[coords.length - 1],
    };
  }, [series, minW, maxW]);

  return (
    <View style={{ gap: 14 }}>
      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.chartHeaderRow}>
          <Text style={[styles.chartTitle, { color: colors.text }]}>Calorie &amp; Weight Trend</Text>
          <Text style={[styles.chartMetaTag, { color: colors.textMuted }]}>
            Target {targetCalories.toLocaleString("en-GB")} kcal
            {weightPlot ? ` · ${weightPlot.first.w.toFixed(1)} -> ${weightPlot.last.w.toFixed(1)} kg` : ""}
          </Text>
        </View>
        {weightPlot ? (
          <Svg width="100%" height={76} viewBox="0 0 280 76">
            <Polyline fill="none" stroke={colors.primary} strokeWidth="2.5" points={weightPlot.points} />
            <Circle cx={weightPlot.first.x} cy={weightPlot.first.y} r="3.5" fill={colors.primary} />
            <Circle cx={weightPlot.last.x} cy={weightPlot.last.y} r="3.5" fill={colors.primary} />
          </Svg>
        ) : (
          <Text style={[styles.chartHint, { color: colors.textMuted }]}>Log 2+ weigh-ins during the week to plot weight trend.</Text>
        )}
        <View style={styles.chartPlotWrap}>
          <View style={styles.barsRow}>
            {series.map((d) => {
              const pct = Math.min(100, Math.round((d.calories / maxCal) * 100));
              return (
                <View key={`cal-${d.date}`} style={styles.barCol}>
                  <View style={[styles.barTrack, { backgroundColor: colors.surfaceSubtle }]}>
                    <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: d.calories > 0 ? colors.primary : colors.borderSubtle }]} />
                  </View>
                  <Text style={[styles.barLabel, { color: colors.textMuted }]}>{formatUkWeekdayShort(d.date)}</Text>
                </View>
              );
            })}
          </View>
          <View pointerEvents="none" style={styles.targetLineOverlay}>
            <View style={[styles.targetDashedLine, { bottom: `${calTargetBottomPct}%`, borderColor: colors.textMuted }]} />
          </View>
        </View>
      </View>

      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.chartHeaderRow}>
          <Text style={[styles.chartTitle, { color: colors.text }]}>Macro Consistency (Protein)</Text>
          <Text style={[styles.chartMetaTag, { color: colors.textMuted }]}>Target {targetProtein} g</Text>
        </View>
        <View style={styles.chartPlotWrap}>
          <View style={styles.barsRow}>
            {series.map((d) => {
              const pct = Math.min(100, Math.round((d.protein / maxPro) * 100));
              return (
                <View key={`pro-${d.date}`} style={styles.barCol}>
                  <View style={[styles.barTrack, { backgroundColor: colors.surfaceSubtle }]}>
                    <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: d.protein >= targetProtein * 0.9 ? colors.primary : colors.primaryLight }]} />
                  </View>
                  <Text style={[styles.barLabel, { color: colors.textMuted }]}>{formatUkWeekdayShort(d.date)}</Text>
                </View>
              );
            })}
          </View>
          <View pointerEvents="none" style={styles.targetLineOverlay}>
            <View style={[styles.targetDashedLine, { bottom: `${proTargetBottomPct}%`, borderColor: colors.textMuted }]} />
          </View>
        </View>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>Hit (≥ 90%)</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primaryLight }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>Below target</Text>
          </View>
        </View>
      </View>

      <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.chartHeaderRow}>
          <Text style={[styles.chartTitle, { color: colors.text }]}>Step Trend</Text>
          <Text style={[styles.chartMetaTag, { color: colors.textMuted }]}>Goal {stepGoal.toLocaleString("en-GB")}</Text>
        </View>
        <View style={styles.chartPlotWrap}>
          <View style={styles.barsRow}>
            {series.map((d) => {
              const s = d.steps ?? 0;
              const pct = Math.min(100, Math.round((s / maxSteps) * 100));
              return (
                <View key={`stp-${d.date}`} style={styles.barCol}>
                  <View style={[styles.barTrack, { backgroundColor: colors.surfaceSubtle }]}>
                    <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: s >= stepGoal ? colors.primary : colors.warning }]} />
                  </View>
                  <Text style={[styles.barLabel, { color: colors.textMuted }]}>{formatUkWeekdayShort(d.date)}</Text>
                </View>
              );
            })}
          </View>
          <View pointerEvents="none" style={styles.targetLineOverlay}>
            <View style={[styles.targetDashedLine, { bottom: `${stepTargetBottomPct}%`, borderColor: colors.textMuted }]} />
          </View>
        </View>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>Goal met</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.warning }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>Under goal</Text>
          </View>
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
  emptyCard: { borderRadius: 20, borderWidth: 1, paddingVertical: 32, paddingHorizontal: 24, alignItems: "center", gap: 8 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlign: "center", lineHeight: 20 },
  scrollBody: { padding: 16, gap: 12 },
  weekNavBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 8 },
  weekNavBtn: { width: 32, height: 32, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  weekRangeText: { flex: 1, textAlign: "center", fontFamily: FONT_FAMILY.bold, fontSize: 13.5, fontVariant: ["tabular-nums"] },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  kpiCard: { flexBasis: "47%", flexGrow: 1, borderRadius: 16, borderWidth: 1, padding: 13, gap: 4 },
  kpiLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  kpiValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, fontVariant: ["tabular-nums"] },
  summaryBar: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6 },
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
  chartHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  chartTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  chartMetaTag: { fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
  chartHint: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  chartPlotWrap: { position: "relative" },
  targetLineOverlay: { position: "absolute", left: 0, right: 0, top: 0, bottom: 16 },
  targetDashedLine: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderStyle: "dashed", opacity: 0.7 },
  targetTag: { position: "absolute", right: 0, top: -15, fontFamily: FONT_FAMILY.bold, fontSize: 10, paddingHorizontal: 4, fontVariant: ["tabular-nums"] },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 2 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  barsRow: { flexDirection: "row", alignItems: "flex-end", height: 84, gap: 6 },
  barCol: { flex: 1, alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 4 },
  barTrack: { width: "100%", flex: 1, borderRadius: 6, justifyContent: "flex-end", overflow: "hidden" },
  barFill: { width: "100%", borderRadius: 6 },
  barLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 10 },
});
