import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "expo-router";
import { Plus, Scale, TrendingDown, TrendingUp } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Polygon, Polyline, Stop } from "react-native-svg";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import {
  parseLocalDateString,
} from "../../services/dailyLogsService";
import { useAppStore } from "../../store/useAppStore";
import {
  WeightUnit,
  kgToLbs,
  kgToStoneLbs,
} from "../../utils/conversions";
import {
  QUICK_WEIGHT_UNIT_KEY,
  QuickWeightLogSheet,
} from "./QuickWeightLogSheet";

export interface WeightProgressWidgetProps {
  showDelta?: boolean;
  unitOverride?: "metric" | "imperial";
  compact?: boolean;
}

const DEFAULT_SPARKLINE_W = 120;
const SPARKLINE_H = 34;

export default function WeightProgressWidget({ showDelta = true }: WeightProgressWidgetProps) {
  const { profile, session } = useAuth();
  const { colors, isDark } = useTheme();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const weightLogsByDate = useAppStore((s) => s.weightLogsByDate);
  const loadWeightLogsForDate = useAppStore((s) => s.loadWeightLogsForDate);
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [sheetVisible, setSheetVisible] = useState(false);
  const [chartWidth, setChartWidth] = useState(DEFAULT_SPARKLINE_W);

  const history = useMemo(() => weightLogsByDate[selectedDate] ?? [], [weightLogsByDate, selectedDate]);

  useEffect(() => {
    AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY)
      .then((saved) => {
        if (saved === "kg" || saved === "lbs" || saved === "st") setUnit(saved);
      })
      .catch(() => {});
  }, []);

  const userId = session?.user?.id;

  const loadWeightHistory = useCallback(async () => {
    if (!userId) return;
    await loadWeightLogsForDate(userId, selectedDate, true);
  }, [userId, selectedDate, loadWeightLogsForDate]);

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    void loadWeightLogsForDate(userId, selectedDate);
  }, [userId, selectedDate, loadWeightLogsForDate]));

  const currentKg = history.length > 0
    ? Number(history[0].weight_kg) || 0
    : Number(profile?.weight) || 0;

  let displayWeight = "--";
  let unitLabel: string = unit;
  if (currentKg > 0) {
    if (unit === "lbs") {
      displayWeight = kgToLbs(currentKg).toFixed(1);
    } else if (unit === "st") {
      const { stone, pounds } = kgToStoneLbs(currentKg);
      displayWeight = `${stone}st ${pounds}`;
      unitLabel = "lbs";
    } else {
      displayWeight = currentKg.toFixed(1);
    }
  }

  const sevenDayCutoff = useMemo(() => {
    const anchor = parseLocalDateString(selectedDate).getTime();
    return anchor - 7 * 24 * 60 * 60 * 1000;
  }, [selectedDate]);

  const sevenDayEntries = useMemo(() => {
    const recent = history.filter((h) => new Date(h.logged_at).getTime() >= sevenDayCutoff);
    return recent.length >= 2 ? recent : history.slice(0, 7);
  }, [history, sevenDayCutoff]);

  let deltaDisplay: { value: string; isLoss: boolean } | null = null;
  if (showDelta && sevenDayEntries.length >= 2) {
    const newest = Number(sevenDayEntries[0].weight_kg);
    const oldest = Number(sevenDayEntries[sevenDayEntries.length - 1].weight_kg);
    const diffKg = newest - oldest;
    if (Math.abs(diffKg) >= 0.05) {
      const diffInUnit = unit === "lbs" || unit === "st" ? diffKg * 2.20462262185 : diffKg;
      const deltaUnit = unit === "st" ? "lbs" : unit;
      deltaDisplay = {
        value: `${diffInUnit > 0 ? "+" : ""}${diffInUnit.toFixed(1)} ${deltaUnit}`,
        isLoss: diffInUnit < 0,
      };
    }
  }

  const sparkline = useMemo(() => {
    const ordered = [...history].slice(0, 14).reverse();
    if (ordered.length < 2) return null;
    const vals = ordered.map((e) => Number(e.weight_kg));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = max - min || 1;
    const padX = 4;
    const padY = 5;
    const innerW = Math.max(40, chartWidth) - padX * 2;
    const innerH = SPARKLINE_H - padY * 2;

    const coords = vals.map((v, idx) => {
      const x = padX + (idx / (vals.length - 1)) * innerW;
      const y = padY + innerH - ((v - min) / range) * innerH;
      return { x, y };
    });

    const last = coords[coords.length - 1];
    const first = coords[0];
    const baselineY = SPARKLINE_H - 2;
    const areaPoints = [
      `${first.x.toFixed(1)},${baselineY}`,
      ...coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`),
      `${last.x.toFixed(1)},${baselineY}`,
    ].join(" ");

    return {
      points: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" "),
      areaPoints,
      last,
    };
  }, [history, chartWidth]);

  return (
    <>
      <TouchableOpacity
        onPress={() => setSheetVisible(true)}
        activeOpacity={0.85}
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.topRow}>
          <View style={styles.titleRow}>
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
              <Scale size={15} color={colors.primaryText} />
            </View>
            <Text style={[styles.eyebrow, { color: colors.textSecondary }]} numberOfLines={1}>
              BODY WEIGHT
            </Text>
          </View>
          <View style={[styles.addBtn, { backgroundColor: colors.surfaceSubtle }]}>
            <Plus size={13} color={colors.primaryText} />
          </View>
        </View>

        <View style={styles.valueRow}>
          <Text style={[styles.weightValue, { color: colors.text }]}>{displayWeight}</Text>
          <Text style={[styles.weightUnit, { color: colors.textMuted }]}>{unitLabel}</Text>
        </View>

        <View
          style={styles.sparklineWrap}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 20 && w !== chartWidth) setChartWidth(w);
          }}
        >
          {sparkline ? (
            <Svg width={chartWidth} height={SPARKLINE_H}>
              <Defs>
                <LinearGradient id="weightGrad" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={colors.primary} stopOpacity={0.28} />
                  <Stop offset="1" stopColor={colors.primary} stopOpacity={0.02} />
                </LinearGradient>
              </Defs>
              <Polygon points={sparkline.areaPoints} fill="url(#weightGrad)" />
              <Polyline
                points={sparkline.points}
                fill="none"
                stroke={colors.primary}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Circle
                cx={sparkline.last.x}
                cy={sparkline.last.y}
                r={3}
                fill={colors.primary}
              />
            </Svg>
          ) : (
            <Svg width={chartWidth} height={SPARKLINE_H}>
              <Line
                x1={4}
                y1={SPARKLINE_H / 2}
                x2={Math.max(40, chartWidth - 4)}
                y2={SPARKLINE_H / 2}
                stroke={colors.borderSubtle}
                strokeWidth={1.5}
                strokeDasharray="4,4"
              />
              <Circle
                cx={Math.max(20, chartWidth / 2)}
                cy={SPARKLINE_H / 2}
                r={3}
                fill={colors.primary}
              />
            </Svg>
          )}
        </View>

        <View style={styles.footerRow}>
          {deltaDisplay ? (
            <View
              style={[
                styles.deltaPill,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              {deltaDisplay.isLoss ? (
                <TrendingDown size={11} color={colors.success} />
              ) : (
                <TrendingUp size={11} color={colors.warning} />
              )}
              <Text style={[styles.deltaText, { color: colors.text }]}>{deltaDisplay.value}</Text>
            </View>
          ) : (
            <View
              style={[
                styles.deltaPill,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              <Text style={[styles.deltaText, { color: colors.textMuted }]}>7d trend</Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
      <QuickWeightLogSheet
        visible={sheetVisible}
        onClose={() => setSheetVisible(false)}
        selectedDate={selectedDate}
        initialWeightKg={currentKg}
        onUnitChanged={(u) => setUnit(u)}
        onSaved={loadWeightHistory}
      />
    </>
  );
}
const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: 24,
    borderWidth: 1,
    padding: 15,
    justifyContent: "space-between",
    gap: 8,
  },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  iconCircle: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6, flexShrink: 1 },
  addBtn: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  valueRow: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  weightValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, fontVariant: ["tabular-nums"] },
  weightUnit: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  sparklineWrap: { height: SPARKLINE_H, justifyContent: "center" },
  tapHint: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  footerRow: { flexDirection: "row", alignItems: "center" },
  deltaPill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  deltaText: { fontFamily: FONT_FAMILY.bold, fontSize: 10, fontVariant: ["tabular-nums"] },
});
