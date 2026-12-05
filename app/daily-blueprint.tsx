import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Footprints, Target } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MealBreakdownWidget from "../components/home/MealBreakdownWidget";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useDailyBlueprint } from "../hooks/useDailyBlueprint";
import { useEntitlements } from "../hooks/useEntitlements";
import { fetchDailyLogsRange, getLocalDateString, parseLocalDateString, summarizeDailyLogs } from "../services/dailyLogsService";
import { useAppStore } from "../store/useAppStore";
import { DailyLog } from "../types/database";
import { getRollingActivityCache } from "../utils/dynamicActivity";

interface DaySummary {
  dateStr: string;
  label: string;
  calories: number;
  protein: number;
}

export default function DailyBlueprintScreen() {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasProAccess, shouldShowPaywall } = useEntitlements();

  const selectedDate = useAppStore((s) => s.selectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const loadDailyLogsForDate = useAppStore((s) => s.loadDailyLogsForDate);
  const localSteps = useAppStore((s) => s.localSteps);
  const dailyStepsByDate = useAppStore((s) => s.dailyStepsByDate);

  const { isToday, trainingStatus, effectiveTargets, dynamicKcalDelta, isDynamicActivityActive, rollingAvgSteps } =
    useDailyBlueprint(selectedDate);

  const [rangeDays, setRangeDays] = useState<7 | 30>(7);
  const [trendLogs, setTrendLogs] = useState<DailyLog[]>([]);
  const [isLoadingTrends, setIsLoadingTrends] = useState(false);
  const [fallbackSteps, setFallbackSteps] = useState<number>(0);

  useFocusEffect(
    useCallback(() => {
      if (profile?.id) void loadDailyLogsForDate(profile.id, selectedDate);
    }, [profile, selectedDate, loadDailyLogsForDate])
  );

  useEffect(() => {
    if (isToday || !profile?.id || typeof dailyStepsByDate[selectedDate] === "number") return;
    let mounted = true;
    getRollingActivityCache(profile.id).then((cache) => {
      if (mounted) setFallbackSteps(cache.days[selectedDate]?.steps ?? 0);
    });
    return () => {
      mounted = false;
    };
  }, [isToday, profile?.id, selectedDate, dailyStepsByDate]);

  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    const load = async () => {
      setIsLoadingTrends(true);
      try {
        const end = parseLocalDateString(selectedDate);
        const start = new Date(end);
        start.setDate(start.getDate() - (rangeDays - 1));
        const data = await fetchDailyLogsRange(profile.id, getLocalDateString(start), selectedDate);
        if (active) setTrendLogs(data);
      } catch (err) {
        console.warn("[DailyBlueprint] Failed to load trend logs:", err);
      } finally {
        if (active) setIsLoadingTrends(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [profile?.id, selectedDate, rangeDays]);

  const logsForDate = useMemo(() => dailyLogsByDate[selectedDate] ?? [], [dailyLogsByDate, selectedDate]);
  const { totals: consumed } = useMemo(() => summarizeDailyLogs(logsForDate), [logsForDate]);

  const targetCal = Math.round(effectiveTargets.calories) || 2000;
  const targetPro = Math.round(effectiveTargets.protein) || 140;
  const targetCarbs = Math.round(effectiveTargets.carbs) || 200;
  const targetFats = Math.round(effectiveTargets.fats) || 65;

  const consumedCal = Math.round(consumed.calories);
  const consumedPro = Math.round(consumed.protein);
  const consumedCarbs = Math.round(consumed.carbs);
  const consumedFats = Math.round(consumed.fats);

  const stepsForDate = isToday ? localSteps : (dailyStepsByDate[selectedDate] ?? fallbackSteps);
  const stepGoal = profile?.step_goal ?? 10000;
  const stepPct = Math.min(100, Math.round((stepsForDate / Math.max(1, stepGoal)) * 100));
  const dailySummaries = useMemo<DaySummary[]>(() => {
    const map = new Map<string, { calories: number; protein: number }>();
    for (const log of trendLogs) {
      const d = getLocalDateString(new Date(log.logged_at));
      const cur = map.get(d) || { calories: 0, protein: 0 };
      cur.calories += Number(log.calories) || 0;
      cur.protein += Number(log.protein) || 0;
      map.set(d, cur);
    }
    const end = parseLocalDateString(selectedDate);
    const result: DaySummary[] = [];
    for (let i = rangeDays - 1; i >= 0; i--) {
      const d = new Date(end);
      d.setDate(d.getDate() - i);
      const dateStr = getLocalDateString(d);
      const totals = map.get(dateStr) || { calories: 0, protein: 0 };
      result.push({
        dateStr,
        label: d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 1),
        calories: Math.round(totals.calories),
        protein: Math.round(totals.protein),
      });
    }
    return result;
  }, [trendLogs, selectedDate, rangeDays]);

  const stats = useMemo(() => {
    const loggedDays = dailySummaries.filter((d) => d.calories > 0);
    const count = loggedDays.length || 1;
    const avgCal = Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / count);
    const avgPro = Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / count);
    const variance = (profile?.macro_variance ?? 20) / 100;
    const onTargetDays = loggedDays.filter(
      (d) => targetCal > 0 && Math.abs(d.calories - targetCal) / targetCal <= variance
    ).length;
    return {
      avgCal,
      avgPro,
      adherencePct: loggedDays.length > 0 ? Math.round((onTargetDays / loggedDays.length) * 100) : 0,
    };
  }, [dailySummaries, profile?.macro_variance, targetCal]);

  const handleSelectRange = (next: 7 | 30) => {
    if (next === 30 && !hasProAccess) {
      if (shouldShowPaywall("pro")) router.push("/subscription" as any);
      return;
    }
    setRangeDays(next);
  };

  const maxCal = Math.max(targetCal * 1.2, ...dailySummaries.map((d) => d.calories), 1);
  const maxPro = Math.max(targetPro * 1.2, ...dailySummaries.map((d) => d.protein), 1);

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
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>{isToday ? "TODAY" : selectedDate}</Text>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Daily Blueprint</Text>
        </View>
        <View style={{ width: 38 }} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(insets.bottom, 20) + 20 }]}>
        {/* Macro Summary + Remaining */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <View style={styles.titleRow}>
              <Target size={16} color={colors.primary} />
              <Text style={[styles.cardTitle, { color: colors.text }]}>Remaining Targets</Text>
            </View>
            <View style={[styles.badge, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Text style={[styles.badgeText, { color: trainingStatus === "rest" ? colors.textSecondary : colors.primaryText }]}>
                {trainingStatus === "adaptive" ? "TRAINING · DETECTED" : trainingStatus === "scheduled" ? "TRAINING" : "REST DAY"}
              </Text>
            </View>
          </View>
          {isDynamicActivityActive && dynamicKcalDelta !== 0 && (
            <Text style={[styles.dynamicNote, { color: colors.primaryText }]}>
              Dynamic Activity: {dynamicKcalDelta > 0 ? `+${dynamicKcalDelta}` : dynamicKcalDelta} kcal (7-day avg {rollingAvgSteps.toLocaleString()} steps)
            </Text>
          )}
          <View style={styles.macroGrid}>
            {[
              { label: "Calories", consumed: consumedCal, target: targetCal, unit: "kcal" },
              { label: "Protein", consumed: consumedPro, target: targetPro, unit: "g" },
              { label: "Carbs", consumed: consumedCarbs, target: targetCarbs, unit: "g" },
              { label: "Fats", consumed: consumedFats, target: targetFats, unit: "g" },
            ].map((m) => {
              const rem = Math.max(0, m.target - m.consumed);
              return (
                <View key={m.label} style={[styles.macroBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <Text style={[styles.macroLabel, { color: colors.textMuted }]}>{m.label.toUpperCase()}</Text>
                  <Text style={[styles.macroRem, { color: colors.text }]}>{rem} {m.unit} left</Text>
                  <Text style={[styles.macroSub, { color: colors.textSecondary }]}>{m.consumed} / {m.target} {m.unit}</Text>
                </View>
              );
            })}
          </View>
        </View>
        {/* Step & Activity Context */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <View style={styles.titleRow}>
              <Footprints size={16} color={colors.primaryText} />
              <Text style={[styles.cardTitle, { color: colors.text }]}>Movement & Activity</Text>
            </View>
            <Text style={[styles.stepPct, { color: colors.primaryText }]}>{stepPct}% of goal</Text>
          </View>
          <Text style={[styles.stepHeadline, { color: colors.text }]}>
            {stepsForDate.toLocaleString()} <Text style={[styles.stepTarget, { color: colors.textMuted }]}>/ {stepGoal.toLocaleString()} steps</Text>
          </Text>
          <View style={[styles.track, { backgroundColor: colors.surfaceSubtle }]}>
            <View style={[styles.fill, { width: `${stepPct}%`, backgroundColor: colors.primary }]} />
          </View>
        </View>

        {/* Meal-by-Meal Macro Split */}
        <MealBreakdownWidget defaultExpanded={false} showRagBadges={false} />

        {/* 7 / 30-Day Adherence Trends */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Adherence Trends</Text>
            <Text style={[styles.stepPct, { color: colors.primaryText }]}>{stats.adherencePct}% on target</Text>
          </View>
          <View style={[styles.rangeRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <TouchableOpacity onPress={() => handleSelectRange(7)} style={[styles.rangeBtn, rangeDays === 7 && { backgroundColor: colors.card }]}>
              <Text style={[styles.rangeText, { color: rangeDays === 7 ? colors.primaryText : colors.textSecondary }]}>7 Days</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleSelectRange(30)} style={[styles.rangeBtn, rangeDays === 30 && { backgroundColor: colors.card }]}>
              {!hasProAccess && <Ionicons name="lock-closed" size={12} color={colors.textMuted} style={{ marginRight: 5 }} />}
              <Text style={[styles.rangeText, { color: rangeDays === 30 ? colors.primaryText : colors.textSecondary }]}>
                30 Days {!hasProAccess ? "· Pro" : ""}
              </Text>
            </TouchableOpacity>
          </View>
          {isLoadingTrends ? (
            <View style={{ height: 140, justifyContent: "center", alignItems: "center" }}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              <View>
                <View style={styles.chartMetaRow}>
                  <Text style={[styles.chartLabel, { color: colors.textSecondary }]}>Calories</Text>
                  <Text style={[styles.chartMeta, { color: colors.textMuted }]}>Avg {stats.avgCal} kcal</Text>
                </View>
                <View style={styles.barsRow}>
                  {dailySummaries.map((d) => {
                    const pct = Math.min(100, Math.round((d.calories / maxCal) * 100));
                    const barColor = d.calories === 0 ? colors.surfaceSubtle : d.calories > targetCal * 1.15 ? colors.warning : colors.primary;
                    return (
                      <View key={`cal-${d.dateStr}`} style={styles.barCol}>
                        <View style={[styles.barTrack, { backgroundColor: isDark ? colors.background : "#f1f5f9" }]}>
                          <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: barColor }]} />
                        </View>
                        {rangeDays === 7 && <Text style={[styles.barLabel, { color: colors.textMuted }]}>{d.label}</Text>}
                      </View>
                    );
                  })}
                </View>
              </View>
              <View>
                <View style={styles.chartMetaRow}>
                  <Text style={[styles.chartLabel, { color: colors.textSecondary }]}>Protein</Text>
                  <Text style={[styles.chartMeta, { color: colors.textMuted }]}>Avg {stats.avgPro}g / {targetPro}g</Text>
                </View>
                <View style={styles.barsRow}>
                  {dailySummaries.map((d) => {
                    const pct = Math.min(100, Math.round((d.protein / maxPro) * 100));
                    const barColor = d.protein === 0 ? colors.surfaceSubtle : d.protein >= targetPro * 0.9 ? colors.primary : "#38bdf8";
                    return (
                      <View key={`pro-${d.dateStr}`} style={styles.barCol}>
                        <View style={[styles.barTrack, { backgroundColor: isDark ? colors.background : "#f1f5f9" }]}>
                          <View style={[styles.barFill, { height: `${Math.max(6, pct)}%`, backgroundColor: barColor }]} />
                        </View>
                        {rangeDays === 7 && <Text style={[styles.barLabel, { color: colors.textMuted }]}>{d.label}</Text>}
                      </View>
                    );
                  })}
                </View>
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, letterSpacing: -0.2 },
  scrollBody: { padding: 16, gap: 16 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  badgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.4 },
  dynamicNote: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  macroBox: { width: "48%", borderRadius: 14, borderWidth: 1, padding: 12, gap: 3 },
  macroLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  macroRem: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, fontVariant: ["tabular-nums"] },
  macroSub: { fontFamily: FONT_FAMILY.medium, fontSize: 12, fontVariant: ["tabular-nums"] },
  stepPct: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  stepHeadline: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, fontVariant: ["tabular-nums"] },
  stepTarget: { fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4 },
  rangeRow: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 3 },
  rangeBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 8, borderRadius: 9 },
  rangeText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  chartMetaRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
  chartLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  chartMeta: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  barsRow: { flexDirection: "row", alignItems: "flex-end", height: 84, gap: 4 },
  barCol: { flex: 1, alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 4 },
  barTrack: { width: "100%", flex: 1, borderRadius: 6, justifyContent: "flex-end", overflow: "hidden" },
  barFill: { width: "100%", borderRadius: 6 },
  barLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 10 },
});
