import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  fetchDailyLogsRange,
  getLocalDateString,
  parseLocalDateString,
} from "../../services/dailyLogsService";
import { DailyLog } from "../../types/database";
import { BottomSheetModal } from "../BottomSheetModal";

interface NutritionTrendsModalProps {
  visible: boolean;
  onClose: () => void;
  anchorDate: string;
  targetCalories: number;
  targetProtein: number;
}

interface DaySummary {
  dateStr: string;
  label: string;
  calories: number;
  protein: number;
}

export function NutritionTrendsModal({
  visible,
  onClose,
  anchorDate,
  targetCalories,
  targetProtein,
}: NutritionTrendsModalProps) {
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasProAccess, shouldShowPaywall } = useEntitlements();

  const [rangeDays, setRangeDays] = useState<7 | 30>(7);
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!visible || !profile?.id) return;
    let active = true;
    const load = async () => {
      setIsLoading(true);
      try {
        const end = parseLocalDateString(anchorDate);
        const start = new Date(end);
        start.setDate(start.getDate() - (rangeDays - 1));
        const data = await fetchDailyLogsRange(
          profile.id,
          getLocalDateString(start),
          anchorDate
        );
        if (active) setLogs(data);
      } catch (err) {
        console.warn("[NutritionTrendsModal] Failed to load logs:", err);
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [visible, profile?.id, anchorDate, rangeDays]);

  const dailySummaries = useMemo<DaySummary[]>(() => {
    const map = new Map<string, { calories: number; protein: number }>();
    for (const log of logs) {
      const d = getLocalDateString(new Date(log.logged_at));
      const cur = map.get(d) || { calories: 0, protein: 0 };
      cur.calories += Number(log.calories) || 0;
      cur.protein += Number(log.protein) || 0;
      map.set(d, cur);
    }

    const end = parseLocalDateString(anchorDate);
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
  }, [logs, anchorDate, rangeDays]);

  const stats = useMemo(() => {
    const loggedDays = dailySummaries.filter((d) => d.calories > 0);
    const count = loggedDays.length || 1;
    const avgCal = Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / count);
    const avgPro = Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / count);

    const variance = (profile?.macro_variance ?? 20) / 100;
    const onTargetDays = loggedDays.filter(
      (d) => targetCalories > 0 && Math.abs(d.calories - targetCalories) / targetCalories <= variance
    ).length;

    let streak = 0;
    for (let i = dailySummaries.length - 1; i >= 0; i--) {
      if (dailySummaries[i].calories > 0) streak++;
      else break;
    }

    return {
      loggedCount: loggedDays.length,
      avgCal,
      avgPro,
      adherencePct: loggedDays.length > 0 ? Math.round((onTargetDays / loggedDays.length) * 100) : 0,
      streak,
    };
  }, [dailySummaries, profile?.macro_variance, targetCalories]);

  const handleSelectRange = (next: 7 | 30) => {
    if (next === 30 && !hasProAccess) {
      if (shouldShowPaywall("pro")) {
        onClose();
        router.push("/upgrade" as any);
      }
      return;
    }
    setRangeDays(next);
  };

  const maxCal = Math.max(targetCalories * 1.2, ...dailySummaries.map((d) => d.calories), 1);
  const maxPro = Math.max(targetProtein * 1.2, ...dailySummaries.map((d) => d.protein), 1);
  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
        <View style={styles.header}>
          <View>
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>DAILY BLUEPRINT</Text>
            <Text style={[styles.title, { color: colors.text }]}>Nutrition Trends</Text>
          </View>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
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

        {isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            <View style={styles.kpiRow}>
              <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG CALORIES</Text>
                <Text style={[styles.kpiValue, { color: colors.text }]}>{stats.avgCal} kcal</Text>
              </View>
              <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>AVG PROTEIN</Text>
                <Text style={[styles.kpiValue, { color: colors.primaryText }]}>{stats.avgPro}g</Text>
              </View>
              <View style={[styles.kpiCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[styles.kpiLabel, { color: colors.textMuted }]}>STREAK</Text>
                <Text style={[styles.kpiValue, { color: colors.text }]}>{stats.streak}d</Text>
              </View>
            </View>

            <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={styles.chartHeader}>
                <Text style={[styles.chartTitle, { color: colors.text }]}>Calorie Consistency</Text>
                <Text style={[styles.chartMeta, { color: colors.primaryText }]}>{stats.adherencePct}% on target</Text>
              </View>
              <View style={styles.barsRow}>
                {dailySummaries.map((d) => {
                  const pct = Math.min(100, Math.round((d.calories / maxCal) * 100));
                  const barColor = d.calories === 0 ? colors.surfaceSubtle : d.calories > targetCalories * 1.15 ? colors.warning : colors.primary;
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

            <View style={[styles.chartCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={styles.chartHeader}>
                <Text style={[styles.chartTitle, { color: colors.text }]}>Protein Consistency</Text>
                <Text style={[styles.chartMeta, { color: colors.textSecondary }]}>Target {targetProtein}g/day</Text>
              </View>
              <View style={styles.barsRow}>
                {dailySummaries.map((d) => {
                  const pct = Math.min(100, Math.round((d.protein / maxPro) * 100));
                  const barColor = d.protein === 0 ? colors.surfaceSubtle : d.protein >= targetProtein * 0.9 ? colors.primary : "#38bdf8";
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
          </ScrollView>
        )}
      </View>
    </BottomSheetModal>
  );
}
const styles = StyleSheet.create({
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderBottomWidth: 0, padding: 20, paddingBottom: 24, gap: 14 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20, marginTop: 2 },
  rangeRow: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 3 },
  rangeBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 8, borderRadius: 9 },
  rangeText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  loadingBox: { height: 220, justifyContent: "center", alignItems: "center" },
  scrollBody: { gap: 12, paddingBottom: 12 },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiCard: { flex: 1, borderRadius: 14, borderWidth: 1, padding: 12, gap: 4 },
  kpiLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 9, letterSpacing: 0.5 },
  kpiValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, fontVariant: ["tabular-nums"] },
  chartCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  chartHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  chartTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  chartMeta: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  barsRow: { flexDirection: "row", alignItems: "flex-end", height: 90, gap: 4 },
  barCol: { flex: 1, alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 4 },
  barTrack: { width: "100%", flex: 1, borderRadius: 6, justifyContent: "flex-end", overflow: "hidden" },
  barFill: { width: "100%", borderRadius: 6 },
  barLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 10 },
});