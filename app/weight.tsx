import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect } from "expo-router";
import { Calendar, CheckCircle2, Lock, Scale, Trash2, TrendingDown, TrendingUp } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, Polygon, Polyline, Stop } from "react-native-svg";
import { showAppAlert } from "../components/CustomAlert";
import { QUICK_WEIGHT_UNIT_KEY } from "../components/home/QuickWeightLogSheet";
import { AppText } from "../components/ui/AppText";
import { PendingSyncPill } from "../components/ui/PendingSyncPill";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import {
  WeightLogEntry,
  countDistinctWeightDaysLast7,
  deleteWeightLog,
  fetchRecentWeightLogs,
  getLocalDateString,
  parseLocalDateString,
  recordWeightLog,
} from "../services/dailyLogsService";
import { supabase } from "../lib/supabase";
import {
  suppressTodayWeighInReminder,
  syncLocalWeighInReminder,
} from "../services/pushNotificationService";
import { useAppStore } from "../store/useAppStore";
import {
  WeightUnit,
  kgToLbs,
  kgToStoneLbs,
  lbsToKg,
  stoneLbsToKg,
} from "../utils/conversions";
import {
  formatWeighInWeekday,
  getLocalWeighInSchedule,
  getNextScheduledWeighInDate,
  resolveWeighInScheduleConfig,
} from "../utils/weighInSchedule";

const CHART_HEIGHT = 148;

export default function WeightScreen() {
  const insets = useSafeAreaInsets();
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const { hasProAccess, isActiveTrainerLinked } = useEntitlements();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const loadWeightLogsForDate = useAppStore((s) => s.loadWeightLogsForDate);
  const invalidateDateCache = useAppStore((s) => s.invalidateDateCache);

  const userId = session?.user?.id || profile?.id;

  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [kgInput, setKgInput] = useState("");
  const [lbsInput, setLbsInput] = useState("");
  const [stInput, setStInput] = useState("");
  const [stLbsInput, setStLbsInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [history, setHistory] = useState<WeightLogEntry[]>([]);
  const [localDays, setLocalDays] = useState<number[] | null>(null);
  const [chartWidth, setChartWidth] = useState(300);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [visibleHistoryCount, setVisibleHistoryCount] = useState(10);

  const hydrateInputsFromKg = useCallback((kg: number) => {
    if (!(kg > 0)) return;
    setKgInput(kg.toFixed(1));
    setLbsInput(kgToLbs(kg).toFixed(1));
    const { stone, pounds } = kgToStoneLbs(kg);
    setStInput(String(stone));
    setStLbsInput(String(pounds));
  }, []);

  const loadData = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const [logs, savedLocalDays, savedUnit] = await Promise.all([
        fetchRecentWeightLogs(userId, 60),
        getLocalWeighInSchedule(userId),
        AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY),
      ]);
      setHistory(logs);
      setLocalDays(savedLocalDays);
      if (savedUnit === "kg" || savedUnit === "lbs" || savedUnit === "st") {
        setUnit(savedUnit);
      }
      const latestKg =
        logs.length > 0 ? Number(logs[0].weight_kg) || 0 : Number(profile?.weight) || 0;
      if (latestKg > 0) {
        hydrateInputsFromKg(latestKg);
      }
    } catch (err) {
      console.warn("[WeightScreen] Failed loading weight logs:", err);
    } finally {
      setIsLoading(false);
    }
  }, [userId, profile, hydrateInputsFromKg]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData])
  );

  const scheduleConfig = useMemo(
    () =>
      resolveWeighInScheduleConfig({
        profile,
        isActiveTrainerLinked,
        hasProAccess,
        localCustomDays: localDays,
      }),
    [profile, isActiveTrainerLinked, hasProAccess, localDays]
  );

  useEffect(() => {
    if (!userId) return;
    const todayStr = getLocalDateString();
    const hasLoggedToday = history.some(
      (h) => getLocalDateString(new Date(h.logged_at)) === todayStr
    );
    void countDistinctWeightDaysLast7(userId).then((daysLast7) => {
      void syncLocalWeighInReminder({
        userId,
        days: scheduleConfig.days,
        time: scheduleConfig.time,
        hasLoggedToday,
        muteWhenWeighingDaily: Boolean(profile?.mute_scheduled_weigh_in_when_daily),
        weighInDaysLast7: daysLast7,
      });
    });
  }, [
    userId,
    scheduleConfig.days,
    scheduleConfig.time,
    history,
    profile?.mute_scheduled_weigh_in_when_daily,
  ]);

  const handleSelectUnit = async (nextUnit: WeightUnit) => {
    setInlineError(null);
    setUnit(nextUnit);
    await AsyncStorage.setItem(QUICK_WEIGHT_UNIT_KEY, nextUnit).catch(() => {});
  };

  const resolveWeightKg = (): number => {
    if (unit === "kg") return parseFloat(kgInput) || 0;
    if (unit === "lbs") return lbsToKg(parseFloat(lbsInput) || 0);
    return stoneLbsToKg(parseFloat(stInput) || 0, parseFloat(stLbsInput) || 0);
  };

  const handleSaveWeight = async () => {
    Keyboard.dismiss();
    if (!userId) return;
    setInlineError(null);
    const weightKg = resolveWeightKg();
    if (!(weightKg > 0 && weightKg < 400)) {
      setInlineError("Please enter a valid body weight.");
      return;
    }

    setIsSaving(true);
    try {
      const todayStr = getLocalDateString();
      const targetDate = selectedDate || todayStr;
      const isToday = targetDate === todayStr;
      const loggedAtIso = isToday
        ? new Date().toISOString()
        : `${targetDate}T12:00:00.000Z`;

      const res = await recordWeightLog(userId, weightKg, loggedAtIso, {
        updateProfileBaseline: isToday,
      });

      if (isToday) {
        await suppressTodayWeighInReminder();
      }

      if (res.queued) {
        useAppStore.getState().applyOptimisticWeightLog(userId, targetDate, weightKg, loggedAtIso);
        await loadData();
      } else {
        invalidateDateCache(targetDate);
        await Promise.all([
          refreshProfile(),
          loadWeightLogsForDate(userId, targetDate, true),
          loadData(),
        ]);
      }
      triggerSaveTick();
    } catch {
      setInlineError("Could not record body weight. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const formatWeight = useCallback(
    (kg: number): string => {
      if (!(kg > 0)) return "--";
      if (unit === "lbs") return `${kgToLbs(kg).toFixed(1)} lbs`;
      if (unit === "st") {
        const { stone, pounds } = kgToStoneLbs(kg);
        return `${stone}st ${pounds}lbs`;
      }
      return `${kg.toFixed(1)} kg`;
    },
    [unit]
  );

  // Simple line chart (Free for all users)
  const chartData = useMemo(() => {
    const ordered = [...history].slice(0, 14).reverse();
    if (ordered.length < 2) return null;

    const vals = ordered.map((e) => Number(e.weight_kg));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = max - min || 1;
    const padX = 12;
    const padY = 14;
    const innerW = Math.max(120, chartWidth) - padX * 2;
    const innerH = CHART_HEIGHT - padY * 2;

    const coords = vals.map((v, idx) => ({
      x: padX + (idx / (vals.length - 1)) * innerW,
      y: padY + innerH - ((v - min) / range) * innerH,
    }));

    const first = coords[0];
    const last = coords[coords.length - 1];
    const baseline = CHART_HEIGHT - 8;
    const areaPoints = [
      `${first.x.toFixed(1)},${baseline}`,
      ...coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`),
      `${last.x.toFixed(1)},${baseline}`,
    ].join(" ");

    return {
      points: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" "),
      areaPoints,
      coords,
      min,
      max,
    };
  }, [history, chartWidth]);

  // Advanced analytics (Pro / Athlete / Active Coach-Linked)
  // Deduplicate/average same-day weigh-ins before computing pace & projection
  const analytics = useMemo(() => {
    if (history.length === 0) {
      return { sevenDayAvgKg: null, projectedFourWeekKg: null, weeklyRateKg: null };
    }

    const byDay = new Map<string, { sum: number; count: number }>();
    for (const h of history) {
      const kg = Number(h.weight_kg);
      if (!(kg > 0)) continue;
      const dayKey = getLocalDateString(new Date(h.logged_at));
      const existing = byDay.get(dayKey) || { sum: 0, count: 0 };
      existing.sum += kg;
      existing.count += 1;
      byDay.set(dayKey, existing);
    }

    const dailyAverages = Array.from(byDay.entries())
      .map(([dayKey, { sum, count }]) => ({
        dayKey,
        avgKg: sum / count,
        ms: parseLocalDateString(dayKey).getTime(),
      }))
      .sort((a, b) => b.ms - a.ms);

    if (dailyAverages.length === 0) {
      return { sevenDayAvgKg: null, projectedFourWeekKg: null, weeklyRateKg: null };
    }

    const anchorMs = dailyAverages[0].ms;
    const sevenDaysAgoMs = anchorMs - 7 * 24 * 60 * 60 * 1000;
    const recentSeven = dailyAverages.filter((d) => d.ms >= sevenDaysAgoMs);
    const sample = recentSeven.length > 0 ? recentSeven : dailyAverages.slice(0, 7);
    const sevenDayAvgKg =
      sample.reduce((sum, item) => sum + item.avgKg, 0) / sample.length;

    let weeklyRateKg: number | null = null;
    let projectedFourWeekKg: number | null = null;
    if (dailyAverages.length >= 2) {
      const windowDays = dailyAverages.slice(0, 14);
      const newest = windowDays[0];
      const oldest = windowDays[windowDays.length - 1];
      const spanDays = (newest.ms - oldest.ms) / (24 * 60 * 60 * 1000);
      if (spanDays >= 7) {
        const deltaKg = newest.avgKg - oldest.avgKg;
        weeklyRateKg = (deltaKg / spanDays) * 7;
        projectedFourWeekKg = newest.avgKg + weeklyRateKg * 4;
      }
    }

    return {
      sevenDayAvgKg,
      projectedFourWeekKg,
      weeklyRateKg,
    };
  }, [history]);

  const handleDeleteEntry = (entry: WeightLogEntry, isLatest: boolean) => {
    if (!userId) return;
    const dateLabel = new Date(entry.logged_at).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    showAppAlert(
      "Delete Weigh-In",
      `Remove ${formatWeight(Number(entry.weight_kg))} recorded on ${dateLabel}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await deleteWeightLog(userId, entry.id);
                invalidateDateCache(getLocalDateString(new Date(entry.logged_at)));
                const remaining = history.filter((h) => h.id !== entry.id);
                if (isLatest && remaining.length > 0) {
                  const nextLatestKg = Math.round(Number(remaining[0].weight_kg) * 10) / 10;
                  if (nextLatestKg > 0) {
                    await supabase
                      .from("profiles")
                      .update({ weight: nextLatestKg, updated_at: new Date().toISOString() })
                      .eq("id", userId);
                  }
                }
                const targetDate = selectedDate || getLocalDateString();
                await Promise.all([
                  refreshProfile(),
                  loadWeightLogsForDate(userId, targetDate, true),
                  loadData(),
                ]);
                triggerSaveTick();
              } catch {
                setInlineError("Could not delete weigh-in. Please try again.");
              }
            })();
          },
        },
      ]
    );
  };

  const ctaTextColor = colors.onPrimary;
  const latestKg =
    history.length > 0 ? Number(history[0].weight_kg) || 0 : Number(profile?.weight) || 0;
  const todayStr = getLocalDateString();
  const hasLoggedToday = history.some(
    (h) => getLocalDateString(new Date(h.logged_at)) === todayStr
  );
  const isTodayScheduledCheckIn = scheduleConfig.days.includes(new Date().getDay());
  const nextScheduled = useMemo(
    () => getNextScheduledWeighInDate(scheduleConfig.days),
    [scheduleConfig.days]
  );

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 8, borderBottomColor: colors.borderSubtle },
        ]}
      >
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)" as any))}
          style={[
            styles.backBtn,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder },
          ]}
          activeOpacity={0.75}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Body Weight</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scrollBody,
          { paddingBottom: Math.max(insets.bottom + 24, 36) },
        ]}
      >
        <PendingSyncPill userId={userId} />
        <View
          style={[
            styles.summaryCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.summaryTopRow}>
            <View style={styles.summaryLeft}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: colors.primarySoft,
                  },
                ]}
              >
                <Scale size={18} color={colors.primaryText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
                  CURRENT WEIGHT
                </Text>
                <Text style={[styles.currentWeightText, { color: colors.text }]}>
                  {formatWeight(latestKg)}
                </Text>
              </View>
            </View>
          </View>

          {isTodayScheduledCheckIn && hasLoggedToday ? (
            <View
              style={[
                styles.schedulePill,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primaryBorder,
                },
              ]}
            >
              <CheckCircle2 size={15} color={colors.primaryText} />
              <Text style={[styles.scheduleText, { color: colors.primaryText }]} numberOfLines={2}>
                Check-in complete · Next scheduled: {nextScheduled.dayName}
                {nextScheduled.dateLabel ? `, ${nextScheduled.dateLabel}` : ""}
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.schedulePill,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Calendar size={14} color={colors.primaryText} />
              <Text style={[styles.scheduleText, { color: colors.textSecondary }]} numberOfLines={2}>
                Reminder: {scheduleConfig.days.map(formatWeighInWeekday).join(", ")} at{" "}
                {scheduleConfig.time}
              </Text>
            </View>
          )}
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Log Weight</Text>
            <View
              style={[
                styles.unitSwitcher,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              {(["kg", "lbs", "st"] as WeightUnit[]).map((u) => {
                const active = unit === u;
                return (
                  <TouchableOpacity
                    key={u}
                    onPress={() => void handleSelectUnit(u)}
                    style={[
                      styles.unitBtn,
                      active && { backgroundColor: colors.primary },
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.unitBtnText,
                        { color: active ? ctaTextColor : colors.textSecondary },
                      ]}
                    >
                      {u.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {unit === "st" ? (
            <View style={styles.stoneRow}>
              <View
                style={[
                  styles.inputWrap,
                  {
                    flex: 1,
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                  },
                ]}
              >
                <TextInput
                  value={stInput}
                  onChangeText={setStInput}
                  keyboardType="numeric"
                  placeholder="12"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, { color: colors.text }]}
                />
                <Text style={[styles.inputSuffix, { color: colors.textMuted }]}>st</Text>
              </View>
              <View
                style={[
                  styles.inputWrap,
                  {
                    flex: 1,
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                  },
                ]}
              >
                <TextInput
                  value={stLbsInput}
                  onChangeText={setStLbsInput}
                  keyboardType="decimal-pad"
                  placeholder="6"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, { color: colors.text }]}
                />
                <Text style={[styles.inputSuffix, { color: colors.textMuted }]}>lbs</Text>
              </View>
            </View>
          ) : (
            <View
              style={[
                styles.inputWrap,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.inputBorder,
                },
              ]}
            >
              <TextInput
                value={unit === "kg" ? kgInput : lbsInput}
                onChangeText={(text) => {
                  if (inlineError) setInlineError(null);
                  if (unit === "kg") setKgInput(text);
                  else setLbsInput(text);
                }}
                keyboardType="decimal-pad"
                placeholder={unit === "kg" ? "75.0" : "165.0"}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { color: colors.text }]}
              />
              <Text style={[styles.inputSuffix, { color: colors.textMuted }]}>{unit}</Text>
            </View>
          )}

          {inlineError ? (
            <View
              style={[
                styles.inlineErrorBox,
                {
                  backgroundColor: colors.destructiveBg,
                  borderColor: colors.destructive,
                },
              ]}
            >
              <Ionicons name="alert-circle" size={16} color={colors.destructive} />
              <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
                {inlineError}
              </AppText>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handleSaveWeight}
            disabled={isSaving}
            activeOpacity={0.85}
            style={[
              styles.saveBtn,
              { backgroundColor: colors.primary },
              isSaving && { opacity: 0.65 },
            ]}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color={ctaTextColor} />
            ) : (
              <Text style={[styles.saveBtnText, { color: ctaTextColor }]}>
                Save Weight Entry
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => router.push("/body-measurements" as any)}
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.primaryBorder,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingVertical: 14,
            },
          ]}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <AppText style={[styles.cardTitle, { color: colors.text }]}>
              Body Measurements
            </AppText>
            <AppText style={[styles.cardMeta, { color: colors.textSecondary }]}>
              Track waist, chest, arms, and leg tape check-ins
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.primaryText} />
        </TouchableOpacity>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Weight Trend</Text>
            <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
              {(() => {
                const count = Math.min(14, history.length);
                return `Last ${count} ${count === 1 ? "entry" : "entries"}`;
              })()}
            </Text>
          </View>

          <View
            style={styles.chartWrap}
            onLayout={(e) => {
              const w = Math.floor(e.nativeEvent.layout.width);
              if (w > 80 && w !== chartWidth) setChartWidth(w);
            }}
          >
            {isLoading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : chartData ? (
              <View>
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                  <AppText style={{ fontFamily: FONT_FAMILY.semibold, fontSize: 11, color: colors.textMuted, fontVariant: ["tabular-nums"] }}>
                    Min {formatWeight(chartData.min)}
                  </AppText>
                  <AppText style={{ fontFamily: FONT_FAMILY.semibold, fontSize: 11, color: colors.textMuted, fontVariant: ["tabular-nums"] }}>
                    Max {formatWeight(chartData.max)}
                  </AppText>
                </View>
                <Svg width={chartWidth} height={CHART_HEIGHT}>
                  <Defs>
                    <LinearGradient id="weightPageGrad" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor={colors.primary} stopOpacity={0.28} />
                      <Stop offset="1" stopColor={colors.primary} stopOpacity={0.02} />
                    </LinearGradient>
                  </Defs>
                  <Polygon points={chartData.areaPoints} fill="url(#weightPageGrad)" />
                  <Polyline
                    points={chartData.points}
                    fill="none"
                    stroke={colors.primary}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {chartData.coords.map((pt, idx) => (
                    <Circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={idx === chartData.coords.length - 1 ? 4.5 : 3}
                      fill={colors.primary}
                    />
                  ))}
                </Svg>
              </View>
            ) : (
              <Text style={[styles.emptyChartText, { color: colors.textMuted }]}>
                Log at least two weigh-ins to view your trend chart.
              </Text>
            )}
          </View>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              Trend Analytics
            </Text>
            {!hasProAccess && !isActiveTrainerLinked && (
              <View
                style={[
                  styles.proPill,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <Lock size={11} color={colors.primaryText} />
                <Text style={[styles.proPillText, { color: colors.primaryText }]}>PRO</Text>
              </View>
            )}
          </View>

          {hasProAccess ? (
            <View style={styles.analyticsGrid}>
              <View
                style={[
                  styles.analyticsBox,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.analyticsLabel, { color: colors.textMuted }]}>
                  7-DAY AVERAGE
                </Text>
                <Text style={[styles.analyticsVal, { color: colors.text }]}>
                  {analytics.sevenDayAvgKg ? formatWeight(analytics.sevenDayAvgKg) : "--"}
                </Text>
              </View>
              <View
                style={[
                  styles.analyticsBox,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.analyticsLabel, { color: colors.textMuted }]}>
                  4-WEEK PROJECTION
                </Text>
                <Text style={[styles.analyticsVal, { color: colors.text }]}>
                  {analytics.projectedFourWeekKg
                    ? formatWeight(analytics.projectedFourWeekKg)
                    : "Building trend..."}
                </Text>
              </View>
              {analytics.weeklyRateKg !== null && (
                <View
                  style={[
                    styles.rateRow,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  {analytics.weeklyRateKg <= 0 ? (
                    <TrendingDown size={15} color={colors.primaryText} />
                  ) : (
                    <TrendingUp size={15} color={colors.warning} />
                  )}
                  <Text style={[styles.rateText, { color: colors.textSecondary }]}>
                    Pace: {analytics.weeklyRateKg > 0 ? "+" : ""}
                    {analytics.weeklyRateKg.toFixed(2)} kg / week
                  </Text>
                </View>
              )}
            </View>
          ) : (
            <View style={styles.lockedBox}>
              <Text style={[styles.lockedDesc, { color: colors.textSecondary }]}>
                Unlock 7-day rolling averages, 4-week trend projections, and weekly pace insights with Pro.
              </Text>
              <TouchableOpacity
                onPress={() => router.push("/subscription" as any)}
                activeOpacity={0.85}
                style={[styles.upgradeBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={[styles.upgradeBtnText, { color: ctaTextColor }]}>
                  View Plans
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.text, marginBottom: 4 }]}>
            Weigh-In History
          </Text>
          {history.length === 0 ? (
            <Text style={[styles.emptyChartText, { color: colors.textMuted }]}>
              No weigh-ins recorded yet.
            </Text>
          ) : (
            <View>
              <View style={[styles.historyHeaderRow, { borderBottomColor: colors.borderSubtle }]}>
                <AppText style={[styles.historyHeaderCell, { color: colors.textMuted, flex: 1 }]}>
                  DATE
                </AppText>
                <AppText style={[styles.historyHeaderCell, styles.historyWeightCol, { color: colors.textMuted }]}>
                  WEIGHT
                </AppText>
                <AppText style={[styles.historyHeaderCell, styles.historyChangeCol, { color: colors.textMuted }]}>
                  CHANGE
                </AppText>
                <View style={styles.historyActionSpacer} />
              </View>
              {history.slice(0, visibleHistoryCount).map((entry, idx, arr) => {
                const prevEntry = history[idx + 1];
                let deltaText = "—";
                let deltaColor = colors.textMuted;
                if (prevEntry) {
                  const diffKg = Number(entry.weight_kg) - Number(prevEntry.weight_kg);
                  const diffDisplay = unit === "lbs" || unit === "st" ? kgToLbs(diffKg) : diffKg;
                  const suffix = unit === "kg" ? "kg" : "lbs";
                  if (Math.abs(diffDisplay) < 0.05) {
                    deltaText = `0.0 ${suffix}`;
                  } else {
                    const sign = diffDisplay > 0 ? "+" : "";
                    deltaText = `${sign}${diffDisplay.toFixed(1)} ${suffix}`;
                    deltaColor = diffDisplay < 0 ? colors.primaryText : colors.textSecondary;
                  }
                }
                return (
                  <View
                    key={entry.id}
                    style={[
                      styles.historyRow,
                      idx < arr.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={[styles.historyDate, { color: colors.textSecondary, flex: 1 }]} numberOfLines={1}>
                      {new Date(entry.logged_at).toLocaleDateString("en-GB", {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                      })}
                    </Text>
                    <Text style={[styles.historyWeight, styles.historyWeightCol, { color: colors.text }]} numberOfLines={1}>
                      {formatWeight(Number(entry.weight_kg))}
                    </Text>
                    <AppText style={[styles.historyChange, styles.historyChangeCol, { color: deltaColor }]} numberOfLines={1}>
                      {deltaText}
                    </AppText>
                    <TouchableOpacity
                      onPress={() => handleDeleteEntry(entry, idx === 0)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel="Delete weigh-in"
                      style={styles.historyDeleteBtn}
                    >
                      <Trash2 size={15} color={colors.destructive} />
                    </TouchableOpacity>
                  </View>
                );
              })}
              {history.length > visibleHistoryCount && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setVisibleHistoryCount((c) => c + 15)}
                  style={[
                    styles.showOlderBtn,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText style={[styles.showOlderText, { color: colors.text }]}>
                    Show older entries ({history.length - visibleHistoryCount} more)
                  </AppText>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 17,
    letterSpacing: -0.2,
  },
  headerSpacer: { width: 38 },
  scrollBody: { paddingHorizontal: 16, paddingTop: 16, gap: 16 },
  summaryCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  summaryTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  summaryLeft: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  iconBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.7 },
  currentWeightText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 26,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  schedulePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  scheduleText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, flex: 1 },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  cardMeta: { fontFamily: FONT_FAMILY.medium, fontSize: 12 },
  unitSwitcher: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  unitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  unitBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  stoneRow: { flexDirection: "row", gap: 10 },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 52,
  },
  input: {
    flex: 1,
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 20,
    fontVariant: ["tabular-nums"],
  },
  inputSuffix: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  inlineErrorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  inlineErrorText: {
    flex: 1,
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
    lineHeight: 18,
  },
  saveBtn: {
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  chartWrap: {
    minHeight: CHART_HEIGHT,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyChartText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 13,
    textAlign: "center",
    paddingVertical: 16,
  },
  proPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  proPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  analyticsGrid: { gap: 10 },
  analyticsBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  analyticsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  analyticsVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, fontVariant: ["tabular-nums"] },
  rateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rateText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  lockedBox: { gap: 12 },
  lockedDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  upgradeBtn: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  upgradeBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  historyHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  historyHeaderCell: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 11,
    gap: 8,
  },
  historyWeightCol: {
    width: 82,
    textAlign: "right",
  },
  historyChangeCol: {
    width: 68,
    textAlign: "right",
  },
  historyActionSpacer: {
    width: 24,
  },
  historyDeleteBtn: {
    width: 24,
    alignItems: "flex-end",
  },
  historyDate: { fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  historyWeight: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 13.5,
    fontVariant: ["tabular-nums"],
  },
  historyChange: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  showOlderBtn: {
    marginTop: 10,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  showOlderText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
});

