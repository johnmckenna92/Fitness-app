import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect } from "expo-router";
import { Camera, ChevronLeft, ChevronRight, Footprints, Ruler, Scale } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import {
  formatMeasurementValue,
  MEASUREMENT_UNIT_PREFIX,
  MeasurementUnit,
} from "../../constants/bodyMeasurements";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  computeRequestCycleProgress,
  fetchActiveMeasurementRequests,
  fetchBodyMeasurements,
  getUkTodayDateString,
  RequestCycleProgress,
} from "../../services/bodyMeasurementsService";
import {
  getLocalDateString,
  parseLocalDateString,
  summarizeDailyLogs,
} from "../../services/dailyLogsService";
import { syncLocalMeasurementCheckInReminders } from "../../services/pushNotificationService";
import { useAppStore } from "../../store/useAppStore";
import { kgToLbs, kgToStoneLbs, WeightUnit } from "../../utils/conversions";
import { resolveWeighInScheduleConfig } from "../../utils/weighInSchedule";
import { QUICK_WEIGHT_UNIT_KEY } from "./QuickWeightLogSheet";

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RING_SIZE = 120;
const STROKE_WIDTH = 11;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function TodayOverviewWidget() {
  const { profile, session } = useAuth();
  const profileId = profile?.id;
  const { colors } = useTheme();
  const { hasProAccess, isActiveTrainerLinked } = useEntitlements();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const setSelectedDate = useAppStore((s) => s.setSelectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const loadDailyLogsForDate = useAppStore((s) => s.loadDailyLogsForDate);
  const weightLogsByDate = useAppStore((s) => s.weightLogsByDate);
  const loadWeightLogsForDate = useAppStore((s) => s.loadWeightLogsForDate);
  const localSteps = useAppStore((s) => s.localSteps);
  const dailyStepsByDate = useAppStore((s) => s.dailyStepsByDate);

  const todayStr = getLocalDateString();
  const [weekOffset, setWeekOffset] = useState(0);
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("kg");
  const [measurementUnit, setMeasurementUnit] = useState<MeasurementUnit>("cm");
  const [measurementProgress, setMeasurementProgress] = useState<RequestCycleProgress | null>(null);
  const [latestWaistCm, setLatestWaistCm] = useState<number | null>(null);

  const { isToday, trainingStatus, effectiveTargets: targets } = useDailyBlueprint(selectedDate);

  useEffect(() => {
    AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY)
      .then((saved) => {
        if (saved === "kg" || saved === "lbs" || saved === "st") setWeightUnit(saved);
      })
      .catch(() => {});
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (profileId) {
        void loadDailyLogsForDate(profileId, selectedDate);
        void loadWeightLogsForDate(profileId, selectedDate);
        void Promise.all([
          AsyncStorage.getItem(`${MEASUREMENT_UNIT_PREFIX}${profileId}`).catch(() => null),
          AsyncStorage.getItem("@user_units_system").catch(() => null),
          fetchBodyMeasurements(profileId, 30).catch(() => []),
          fetchActiveMeasurementRequests(profileId).catch(() => []),
        ]).then(([savedUnit, systemUnit, mRows, reqRows]) => {
          if (savedUnit === "cm" || savedUnit === "in") {
            setMeasurementUnit(savedUnit);
          } else if (systemUnit === "imperial") {
            setMeasurementUnit("in");
          } else {
            setMeasurementUnit("cm");
          }
          const waistRow = mRows.find((r) => r.site === "waist");
          setLatestWaistCm(waistRow ? Number(waistRow.value_cm) : null);
          const primaryReq = reqRows[0] ?? null;
          if (primaryReq) {
            const prog = computeRequestCycleProgress(primaryReq, mRows, getUkTodayDateString());
            setMeasurementProgress(prog);
            const sched = resolveWeighInScheduleConfig({
              profile,
              isActiveTrainerLinked,
              hasProAccess,
            });
            void syncLocalMeasurementCheckInReminders({
              userId: profileId,
              hasPendingZones: !prog.isCompleteForCycle,
              requestId: primaryReq.id,
              days: sched.days,
              time: sched.time,
            });
          } else {
            setMeasurementProgress(null);
            void syncLocalMeasurementCheckInReminders({
              userId: profileId,
              hasPendingZones: false,
              days: [0],
              time: "08:00",
            });
          }
        });
      }
    }, [profileId, selectedDate, loadDailyLogsForDate, loadWeightLogsForDate, profile, isActiveTrainerLinked, hasProAccess])
  );

  const days = useMemo(() => {
    const anchor = parseLocalDateString(todayStr);
    anchor.setDate(anchor.getDate() + weekOffset * 7);
    const list: { dateStr: string; dayLabel: string; dayNum: number; isFuture: boolean; isToday: boolean }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(anchor);
      d.setDate(anchor.getDate() - i);
      const dateStr = getLocalDateString(d);
      list.push({
        dateStr,
        dayLabel: WEEKDAY_SHORT[d.getDay()],
        dayNum: d.getDate(),
        isFuture: dateStr > todayStr,
        isToday: dateStr === todayStr,
      });
    }
    return list;
  }, [todayStr, weekOffset]);

  const logsForDate = useMemo(() => dailyLogsByDate[selectedDate] ?? [], [dailyLogsByDate, selectedDate]);
  const { totals: consumed } = useMemo(() => summarizeDailyLogs(logsForDate), [logsForDate]);

  const consumedCalories = Math.round(consumed.calories);
  const targetCalories = Math.round(targets.calories) || 2000;
  const caloriesRemaining = Math.max(0, targetCalories - consumedCalories);
  const overCalories = Math.max(0, consumedCalories - targetCalories);
  const clampedRatio = Math.min(1, Math.max(0, consumedCalories / targetCalories));
  const strokeDashoffset = CIRCUMFERENCE * (1 - clampedRatio);
  const ringStrokeColor = overCalories > 0 ? colors.warning : logsForDate.length > 0 ? colors.primary : colors.borderSubtle;

  const macroBars = [
    { label: "Protein", consumed: Math.round(consumed.protein), target: Math.round(targets.protein) || 140, color: colors.primary },
    { label: "Carbs", consumed: Math.round(consumed.carbs), target: Math.round(targets.carbs) || 200, color: colors.primaryDark },
    { label: "Fats", consumed: Math.round(consumed.fats), target: Math.round(targets.fats) || 65, color: colors.warning },
  ];

  const displayedSteps = isToday ? localSteps : (dailyStepsByDate[selectedDate] ?? 0);
  const stepGoal = profile?.step_goal ?? 10000;

  const weightHistory = useMemo(() => weightLogsByDate[selectedDate] ?? [], [weightLogsByDate, selectedDate]);
  const currentKg = weightHistory.length > 0 ? Number(weightHistory[0].weight_kg) || 0 : Number(profile?.weight) || 0;
  let weightDisplay = "--";
  if (currentKg > 0) {
    if (weightUnit === "lbs") weightDisplay = `${kgToLbs(currentKg).toFixed(1)} lbs`;
    else if (weightUnit === "st") {
      const { stone, pounds } = kgToStoneLbs(currentKg);
      weightDisplay = `${stone}st ${pounds}`;
    } else {
      weightDisplay = `${currentKg.toFixed(1)} kg`;
    }
  }
  void session;


  const trainingLabel =
    trainingStatus === "adaptive" ? "TRAINING · DETECTED" : trainingStatus === "scheduled" ? "TRAINING" : "REST DAY";

  const selectedDateLabel = useMemo(() => {
    if (isToday) return "TODAY OVERVIEW";
    const parsed = parseLocalDateString(selectedDate);
    return `OVERVIEW · ${parsed
      .toLocaleDateString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
      })
      .toUpperCase()}`;
  }, [isToday, selectedDate]);

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.topRow}>
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]} numberOfLines={1}>
          {selectedDateLabel}
        </AppText>
        <View style={styles.controlsRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.navigate("/(tabs)/training" as any)}
            accessibilityRole="button"
            accessibilityLabel="Open Training"
            style={[styles.trainingPill, { backgroundColor: colors.surfaceSubtle, borderColor: trainingStatus === "rest" ? colors.borderSubtle : colors.primary }]}
          >
            <AppText style={[styles.trainingPillText, { color: trainingStatus === "rest" ? colors.textSecondary : colors.primaryText }]}>
              {trainingLabel}
            </AppText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setWeekOffset((w) => w - 1)}
            style={[styles.navBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <ChevronLeft size={14} color={colors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => { if (weekOffset < 0) setWeekOffset((w) => w + 1); }}
            disabled={weekOffset >= 0}
            style={[styles.navBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, opacity: weekOffset >= 0 ? 0.35 : 1 }]}
          >
            <ChevronRight size={14} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.pillsRow}>
        {days.map((item) => {
          const isSelected = item.dateStr === selectedDate;
          const isDisabled = item.isFuture;
          return (
            <TouchableOpacity
              key={item.dateStr}
              disabled={isDisabled}
              onPress={() => setSelectedDate(item.dateStr)}
              style={[
                styles.dayPill,
                {
                  backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                  borderColor: isSelected ? colors.primary : item.isToday ? colors.primaryDark : colors.borderSubtle,
                  opacity: isDisabled ? 0.35 : 1,
                },
              ]}
            >
              <AppText style={[styles.dayLabel, { color: isSelected ? colors.onPrimary : colors.textMuted }]}>
                {item.dayLabel}
              </AppText>
              <AppText style={[styles.dayNum, { color: isSelected ? colors.onPrimary : colors.text }]}>
                {item.dayNum}
              </AppText>
            </TouchableOpacity>
          );
        })}
      </View>

      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push("/daily-blueprint" as any)}
        style={styles.macrosSection}
      >
        <View style={styles.ringContainer}>
          <Svg width={RING_SIZE} height={RING_SIZE}>
            <Circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RADIUS} stroke={colors.surfaceSubtle} strokeWidth={STROKE_WIDTH} fill="none" />
            <Circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RADIUS} stroke={ringStrokeColor} strokeWidth={STROKE_WIDTH} fill="none" strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`} strokeDashoffset={strokeDashoffset} strokeLinecap="round" rotation="-90" origin={`${RING_SIZE / 2}, ${RING_SIZE / 2}`} />
          </Svg>
          <View style={styles.ringCenter}>
            <AppText style={[styles.ringHeadline, { color: colors.text }]}>
              {overCalories > 0 ? `+${overCalories.toLocaleString("en-GB")}` : caloriesRemaining.toLocaleString("en-GB")}
            </AppText>
            <AppText style={[styles.ringSublabel, { color: colors.textSecondary }]}>
              {overCalories > 0 ? "kcal over" : "kcal left"}
            </AppText>
          </View>
        </View>

        <View style={styles.macroBarsCol}>
          {macroBars.map((m) => {
            const pct = Math.min(100, Math.round((m.consumed / (m.target || 1)) * 100));
            return (
              <View key={m.label} style={styles.macroBarItem}>
                <View style={styles.macroBarHeader}>
                  <AppText style={[styles.macroBarLabel, { color: colors.textSecondary }]}>{m.label}</AppText>
                  <AppText style={[styles.macroBarValue, { color: colors.text }]}>
                    {m.consumed}g <AppText style={{ color: colors.textMuted }}>/ {m.target}g</AppText>
                  </AppText>
                </View>
                <View style={[styles.macroTrack, { backgroundColor: colors.surfaceSubtle }]}>
                  <View style={[styles.macroFill, { width: `${pct}%`, backgroundColor: m.color }]} />
                </View>
              </View>
            );
          })}
        </View>
      </TouchableOpacity>

      {/* 2x2 Telemetry Grid: Steps, Weight, Measurements, Photos */}
      <View style={[styles.telemetryGrid, { borderTopColor: colors.borderSubtle }]}>
        {measurementProgress && !measurementProgress.isCompleteForCycle && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() =>
              router.push({
                pathname: "/body-measurements",
                params: { requestId: measurementProgress.request.id },
              } as any)
            }
            style={[styles.dueBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
          >
            <Ruler size={14} color={colors.primaryText} />
            <AppText numberOfLines={1} style={[styles.dueBannerText, { color: colors.primaryText }]}>
              Coach check-in due: {measurementProgress.completedCount}/{measurementProgress.totalCount} sites logged
            </AppText>
          </TouchableOpacity>
        )}

        <View style={styles.telemetryRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/movement-activity" as any)}
            accessibilityRole="button"
            accessibilityLabel={`Open Movement and Activity, ${displayedSteps.toLocaleString("en-GB")} of ${stepGoal.toLocaleString("en-GB")} steps`}
            style={[styles.telemetryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <View style={styles.telemetryHeader}>
              <Footprints size={12} color={colors.primaryText} />
              <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryLabel, { color: colors.textSecondary }]}>
                STEPS
              </AppText>
            </View>
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryVal, { color: colors.text }]}>
              {displayedSteps.toLocaleString("en-GB")}
            </AppText>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/weight" as any)}
            accessibilityRole="button"
            accessibilityLabel="Open Body Weight Log"
            style={[styles.telemetryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <View style={styles.telemetryHeader}>
              <Scale size={12} color={colors.primaryText} />
              <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryLabel, { color: colors.textSecondary }]}>
                WEIGHT
              </AppText>
            </View>
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryVal, { color: colors.text }]}>
              {weightDisplay}
            </AppText>
          </TouchableOpacity>
        </View>

        <View style={styles.telemetryRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/body-measurements" as any)}
            accessibilityRole="button"
            accessibilityLabel="Open Body Measurements"
            style={[
              styles.telemetryTile,
              {
                backgroundColor:
                  measurementProgress && !measurementProgress.isCompleteForCycle
                    ? colors.primarySoft
                    : colors.surfaceSubtle,
                borderColor:
                  measurementProgress && !measurementProgress.isCompleteForCycle
                    ? colors.primaryBorder
                    : colors.borderSubtle,
              },
            ]}
          >
            <View style={styles.telemetryHeader}>
              <Ruler size={12} color={colors.primaryText} />
              <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryLabel, { color: colors.textSecondary }]}>
                MEASUREMENTS
              </AppText>
            </View>
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryVal, { color: colors.text }]}>
              {measurementProgress && !measurementProgress.isCompleteForCycle
                ? `${measurementProgress.completedCount}/${measurementProgress.totalCount} sites`
                : latestWaistCm !== null
                ? formatMeasurementValue(latestWaistCm, measurementUnit)
                : "Body Map"}
            </AppText>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/progress-photos" as any)}
            accessibilityRole="button"
            accessibilityLabel="Open Progress Photos"
            style={[styles.telemetryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <View style={styles.telemetryHeader}>
              <Camera size={12} color={colors.primaryText} />
              <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryLabel, { color: colors.textSecondary }]}>
                PHOTOS
              </AppText>
            </View>
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.telemetryVal, { color: colors.text }]}>
              Timeline
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 16, gap: 12 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  controlsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  trainingPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  trainingPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.4 },
  navBtn: { width: 28, height: 28, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  pillsRow: { flexDirection: "row", justifyContent: "space-between", gap: 5 },
  dayPill: { flex: 1, minHeight: 46, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingVertical: 4, gap: 1 },
  dayLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 9, textTransform: "uppercase" },
  dayNum: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  macrosSection: { flexDirection: "row", alignItems: "center", gap: 14 },
  ringContainer: { width: RING_SIZE, height: RING_SIZE, alignItems: "center", justifyContent: "center" },
  ringCenter: { position: "absolute", alignItems: "center", justifyContent: "center" },
  ringHeadline: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, letterSpacing: -0.6, fontVariant: ["tabular-nums"] },
  ringSublabel: { fontFamily: FONT_FAMILY.semibold, fontSize: 11 },
  macroBarsCol: { flex: 1, gap: 8 },
  macroBarItem: { gap: 3 },
  macroBarHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  macroBarLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  macroBarValue: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, fontVariant: ["tabular-nums"] },
  macroTrack: { height: 6, borderRadius: 3, overflow: "hidden" },
  macroFill: { height: "100%", borderRadius: 3 },
  telemetryGrid: { gap: 8, borderTopWidth: 1, paddingTop: 12 },
  dueBanner: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  dueBannerText: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
  telemetryRow: { flexDirection: "row", gap: 8 },
  telemetryTile: { flex: 1, minWidth: 0, borderRadius: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 10, gap: 4 },
  telemetryHeader: { flexDirection: "row", alignItems: "center", gap: 4 },
  telemetryLabel: { flex: 1, fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.4 },
  telemetryVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, fontVariant: ["tabular-nums"] },
});
