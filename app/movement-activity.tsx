import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { Activity, ChevronLeft, ChevronRight, Flame, Footprints, Heart, Moon, Plus, RefreshCw, Shield, Trash2, X } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { showAppAlert } from "../components/CustomAlert";
import { AppText as Text } from "../components/ui/AppText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { getLocalDateString, parseLocalDateString } from "../services/dailyLogsService";
import {
  deleteManualWorkout,
  getDailyMetricsByDate,
  getDailyMetricsRange,
  getWorkoutsForDate,
  getWorkoutsRange,
  insertManualWorkout,
  LocalDailyHealthRow,
  LocalWorkoutRow,
  toLocalHealthDateKey,
} from "../services/localHealthStore";
import { useAppStore } from "../store/useAppStore";
import { syncDailyActivitySummariesIfConsented } from "../utils/healthSync";
import {
  fetchLiveWearableData,
  requestAllHealthConnectPermissions,
  syncFullHealthConnectToLocalStore,
  WearableSyncStatus,
} from "../utils/wearableSync";

const WORKOUT_TYPES = ["Strength", "Running", "Cycling", "Walking", "HIIT", "Mobility"];

function formatMovementDateLabel(dateStr: string, todayStr: string): string {
  const parsed = parseLocalDateString(dateStr);
  const formatted = parsed.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return dateStr === todayStr ? `Today · ${formatted}` : formatted;
}

export default function MovementActivityScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();

  const todayStr = getLocalDateString();
  const [viewDate, setViewDate] = useState<string>(() => useAppStore.getState().selectedDate || getLocalDateString());
  const localSteps = useAppStore((s) => s.localSteps);
  const dailyStepsByDate = useAppStore((s) => s.dailyStepsByDate);
  const isToday = viewDate === todayStr;

  const userId = profile?.id || "";
  const [selectedRow, setSelectedRow] = useState<LocalDailyHealthRow | null>(null);
  const [dayWorkouts, setDayWorkouts] = useState<LocalWorkoutRow[]>([]);
  const [weeklyRows, setWeeklyRows] = useState<LocalDailyHealthRow[]>([]);
  const [weeklyWorkouts, setWeeklyWorkouts] = useState<LocalWorkoutRow[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [sdkStatus, setSdkStatus] = useState<WearableSyncStatus | null>(null);
  const [connectingHealth, setConnectingHealth] = useState(false);

  const shareWithCoach = Boolean((profile as any)?.share_activity_with_coach);
  const lastFocusSyncRef = useRef<number>(0);

  const [workoutSheetOpen, setWorkoutSheetOpen] = useState(false);
  const [wType, setWType] = useState("Strength");
  const [wTitle, setWTitle] = useState("");
  const [wDuration, setWDuration] = useState("45");
  const [wKcal, setWKcal] = useState("280");
  const [wAvgHr, setWAvgHr] = useState("");
  const [isSavingWorkout, setIsSavingWorkout] = useState(false);

  const loadLocal = useCallback(async () => {
    if (!userId) return;
    const [dayMetric, dayW, dRange, wRange] = await Promise.all([
      getDailyMetricsByDate(userId, viewDate),
      getWorkoutsForDate(userId, viewDate),
      getDailyMetricsRange(userId, 7),
      getWorkoutsRange(userId, 7),
    ]);
    setSelectedRow(dayMetric);
    setDayWorkouts(dayW);
    setWeeklyRows(dRange);
    setWeeklyWorkouts(wRange);
  }, [userId, viewDate]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void Promise.all([
      getDailyMetricsByDate(userId, viewDate),
      getWorkoutsForDate(userId, viewDate),
      getDailyMetricsRange(userId, 7),
      getWorkoutsRange(userId, 7),
    ]).then(([dayMetric, dayW, dRange, wRange]) => {
      if (!active) return;
      setSelectedRow(dayMetric);
      setDayWorkouts(dayW);
      setWeeklyRows(dRange);
      setWeeklyWorkouts(wRange);
    });
    return () => {
      active = false;
    };
  }, [userId, viewDate]);

  useEffect(() => {
    let active = true;
    void fetchLiveWearableData({ interactive: false }).then((res) => {
      if (active) setSdkStatus(res.status);
    });
    return () => {
      active = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void loadLocal();

      const now = Date.now();
      if (now - lastFocusSyncRef.current < 30_000) return;
      lastFocusSyncRef.current = now;

      let active = true;
      void fetchLiveWearableData({ interactive: false }).then(async (check) => {
        if (!active) return;
        setSdkStatus(check.status);
        if (check.status === "synced") {
          const res = await syncFullHealthConnectToLocalStore(userId, { interactive: false, days: 14 });
          if (!active) return;
          setSdkStatus(res.status);
          await loadLocal();
        }
      });

      return () => {
        active = false;
      };
    }, [userId, loadLocal])
  );

  const handleSyncNow = async (interactive: boolean) => {
    if (!userId || syncing) return;
    setSyncing(true);
    try {
      const res = await syncFullHealthConnectToLocalStore(userId, { interactive, days: 14 });
      setSdkStatus(res.status);
      await loadLocal();
      if (shareWithCoach && profile) {
        await syncDailyActivitySummariesIfConsented(userId, profile as any);
      }
      if (res.status === "synced") {
        triggerSaveTick();
      } else if (res.status === "permission_required") {
        Toast.show({ type: "info", text1: "Permissions Needed", text2: "Grant Health Connect access to sync activity." });
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleConnectHealth = async () => {
    if (connectingHealth) return;
    setConnectingHealth(true);
    try {
      const granted = await requestAllHealthConnectPermissions();
      if (granted && userId) {
        const res = await syncFullHealthConnectToLocalStore(userId, { interactive: false, days: 14 });
        setSdkStatus(res.status);
        await loadLocal();
        triggerSaveTick();
      } else {
        const check = await fetchLiveWearableData({ interactive: false });
        setSdkStatus(check.status);
        Toast.show({
          type: "info",
          text1: "Permissions Needed",
          text2: "Open Health Connect Settings if the prompt did not appear.",
        });
      }
    } finally {
      setConnectingHealth(false);
    }
  };

  const parsedDuration = parseInt(wDuration.trim(), 10);
  const parsedKcal = wKcal.trim() === "" ? 0 : parseInt(wKcal.trim(), 10);
  const parsedHr = wAvgHr.trim() === "" ? null : parseInt(wAvgHr.trim(), 10);

  const isDurationValid = Number.isFinite(parsedDuration) && parsedDuration >= 1 && parsedDuration <= 600;
  const isKcalValid = Number.isFinite(parsedKcal) && parsedKcal >= 0 && parsedKcal <= 5000;
  const isHrValid = parsedHr === null || (Number.isFinite(parsedHr) && parsedHr >= 30 && parsedHr <= 230);
  const isWorkoutFormValid = isDurationValid && isKcalValid && isHrValid;

  const handleSaveWorkout = async () => {
    if (!userId || !isWorkoutFormValid || isSavingWorkout) return;
    setIsSavingWorkout(true);
    try {
      const created = await insertManualWorkout(userId, {
        exercise_type: wType,
        title: wTitle.trim() || `${wType} Session`,
        duration_minutes: parsedDuration,
        active_kcal: wKcal.trim() === "" ? null : parsedKcal,
        avg_hr_bpm: parsedHr,
        dateStr: viewDate,
      });
      if (created) {
        setWorkoutSheetOpen(false);
        setWTitle("");
        await loadLocal();
        if (shareWithCoach && profile) {
          await syncDailyActivitySummariesIfConsented(userId, profile as any);
        }
        triggerSaveTick();
      }
    } finally {
      setIsSavingWorkout(false);
    }
  };

  const shiftViewDate = (deltaDays: number) => {
    const parsed = parseLocalDateString(viewDate);
    parsed.setDate(parsed.getDate() + deltaDays);
    const nextStr = getLocalDateString(parsed);
    if (nextStr > todayStr) return;
    setViewDate(nextStr);
  };

  const stepGoal = profile?.step_goal ?? 10000;
  const daySteps = isToday
    ? Math.max(selectedRow?.steps ?? 0, localSteps)
    : Math.max(selectedRow?.steps ?? 0, dailyStepsByDate[viewDate] ?? 0);
  const pct = Math.min(100, Math.round((daySteps / Math.max(1, stepGoal)) * 100));
  const sleepHrs = selectedRow?.sleep_minutes ? (selectedRow.sleep_minutes / 60).toFixed(1) : "—";

  const dayManualKcal = useMemo(
    () =>
      dayWorkouts
        .filter((w) => w.source === "manual")
        .reduce((sum, w) => sum + (Number(w.active_kcal) || 0), 0),
    [dayWorkouts]
  );
  const displayDayActiveKcal = (selectedRow?.active_kcal ?? 0) + dayManualKcal;
  const displayDayTotalKcal =
    selectedRow?.total_kcal != null
      ? selectedRow.total_kcal + dayManualKcal
      : dayManualKcal > 0
      ? dayManualKcal
      : null;
  const formattedShortViewDate = useMemo(
    () =>
      parseLocalDateString(viewDate).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      }),
    [viewDate]
  );

  const weeklySummary = useMemo(() => {
    const stepDays = weeklyRows.filter((r) => r.steps > 0);
    const avgSteps =
      stepDays.length > 0
        ? Math.round(stepDays.reduce((s, r) => s + r.steps, 0) / stepDays.length)
        : 0;
    const activeByDate = new Map<string, number>();
    for (const r of weeklyRows) {
      if ((r.active_kcal || 0) > 0) {
        activeByDate.set(r.date, (activeByDate.get(r.date) ?? 0) + r.active_kcal);
      }
    }
    for (const w of weeklyWorkouts) {
      if (w.source === "manual" && (w.active_kcal || 0) > 0) {
        const dKey = toLocalHealthDateKey(w.start_time);
        activeByDate.set(dKey, (activeByDate.get(dKey) ?? 0) + (Number(w.active_kcal) || 0));
      }
    }
    const activeVals = Array.from(activeByDate.values()).filter((v) => v > 0);
    const avgActiveKcal =
      activeVals.length > 0
        ? Math.round(activeVals.reduce((s, v) => s + v, 0) / activeVals.length)
        : 0;
    const totalWorkoutMins = weeklyWorkouts.reduce((s, w) => s + (w.duration_minutes || 0), 0);
    return {
      avgSteps,
      avgActiveKcal,
      workoutCount: weeklyWorkouts.length,
      totalWorkoutMins,
    };
  }, [weeklyRows, weeklyWorkouts]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
        >
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Movement & Recovery</Text>
        <TouchableOpacity
          onPress={() => void handleSyncNow(true)}
          disabled={syncing}
          style={[styles.iconBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
        >
          {syncing ? <ActivityIndicator size="small" color={colors.primaryText} /> : <RefreshCw size={16} color={colors.primaryText} />}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 20 }]} showsVerticalScrollIndicator={false}>
        {/* Date Switcher */}
        <View style={[styles.dateBar, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <TouchableOpacity
            onPress={() => shiftViewDate(-1)}
            accessibilityLabel="Previous day"
            style={[styles.dateNavBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <ChevronLeft size={16} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.dateCenterWrap}>
            <Text style={[styles.dateLabel, { color: colors.text }]} numberOfLines={1}>
              {formatMovementDateLabel(viewDate, todayStr)}
            </Text>
            {!isToday && (
              <TouchableOpacity
                onPress={() => setViewDate(todayStr)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Jump to today"
                style={[styles.todayPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              >
                <Text style={[styles.todayPillText, { color: colors.primaryText }]}>Today</Text>
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            onPress={() => shiftViewDate(1)}
            disabled={isToday}
            accessibilityLabel="Next day"
            style={[
              styles.dateNavBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, opacity: isToday ? 0.35 : 1 },
            ]}
          >
            <ChevronRight size={16} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* Prominent Top Log Workout CTA */}
        <TouchableOpacity
          onPress={() => setWorkoutSheetOpen(true)}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Log manual workout"
          style={[
            styles.topLogWorkoutBtn,
            { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
          ]}
        >
          <Plus size={16} color={colors.primaryText} />
          <Text style={[styles.topLogWorkoutText, { color: colors.primaryText }]}>
            Log Workout
          </Text>
        </TouchableOpacity>

        {/* Steps Card */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <View style={styles.rowCenter}>
              <Footprints size={16} color={colors.primaryText} />
              <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
                {isToday ? "TODAY'S STEPS" : `STEPS · ${formattedShortViewDate.toUpperCase()}`}
              </Text>
            </View>
            <Text style={[styles.pctText, { color: colors.primaryText }]}>{pct}% of goal</Text>
          </View>
          <Text style={[styles.bigMetric, { color: colors.text }]}>
            {daySteps.toLocaleString()} <Text style={[styles.unitText, { color: colors.textMuted }]}>/ {stepGoal.toLocaleString()}</Text>
          </Text>
          <View style={[styles.track, { backgroundColor: colors.surfaceSubtle }]}>
            <View style={[styles.fill, { width: `${pct}%`, backgroundColor: colors.primary }]} />
          </View>
          {Platform.OS === "android" && sdkStatus === "permission_required" && (
            <TouchableOpacity
              onPress={() => void handleConnectHealth()}
              disabled={connectingHealth}
              activeOpacity={0.85}
              style={[styles.connectBtn, { backgroundColor: colors.primary }]}
            >
              {connectingHealth ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={[styles.connectBtnText, { color: colors.onPrimary }]}>
                  Connect Health Connect
                </Text>
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* Recovery & Expenditure Grid */}
        <View style={styles.grid}>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Flame size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>ACTIVE KCAL</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>{displayDayActiveKcal.toLocaleString()} kcal</Text>
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Activity size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>TOTAL KCAL</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>
              {displayDayTotalKcal != null ? `${displayDayTotalKcal.toLocaleString()} kcal` : "—"}
            </Text>
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Heart size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>RESTING HR</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>
              {selectedRow?.resting_hr_bpm ? `${selectedRow.resting_hr_bpm} bpm` : "—"}
            </Text>
            {!selectedRow?.resting_hr_bpm && (
              <Text style={[styles.wearableSub, { color: colors.textMuted }]}>Via wearable sync</Text>
            )}
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Moon size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>SLEEP</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>
              {sleepHrs === "—" ? "—" : `${sleepHrs} hrs`}
            </Text>
            {sleepHrs === "—" && (
              <Text style={[styles.wearableSub, { color: colors.textMuted }]}>Via wearable sync</Text>
            )}
          </View>
        </View>

        {/* Workouts (Selected Day Only) */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
              {isToday ? "TODAY'S WORKOUTS (LOCAL)" : `WORKOUTS · ${formattedShortViewDate.toUpperCase()}`}
            </Text>
          </View>
          {dayWorkouts.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No workouts logged or synced for {isToday ? "today" : formattedShortViewDate}.
            </Text>
          ) : (
            dayWorkouts.map((w) => {
              const startDt = new Date(w.start_time);
              const ukTime = !Number.isNaN(startDt.getTime())
                ? startDt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
                : null;
              return (
                <View key={w.id} style={[styles.workoutRow, { borderTopColor: colors.borderSubtle }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.workoutTitle, { color: colors.text }]}>{w.title}</Text>
                    <Text style={[styles.workoutSub, { color: colors.textSecondary }]}>
                      {ukTime ? `${ukTime} · ` : ""}
                      {w.duration_minutes} min
                      {w.active_kcal ? ` · ${w.active_kcal} kcal` : ""}
                      {w.avg_hr_bpm ? ` · ${w.avg_hr_bpm} bpm` : ""}
                    </Text>
                  </View>
                  {w.source === "manual" && (
                    <TouchableOpacity
                      onPress={() => {
                        showAppAlert(
                          "Delete Workout",
                          `Remove "${w.title}" from your local activity log?`,
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Delete",
                              style: "destructive",
                              onPress: () => {
                                void (async () => {
                                  await deleteManualWorkout(userId, w.id);
                                  await loadLocal();
                                })();
                              },
                            },
                          ]
                        );
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={`Delete ${w.title}`}
                    >
                      <Trash2 size={15} color={colors.destructive} />
                    </TouchableOpacity>
                  )}
                </View>
              );
            })
          )}
        </View>

        {/* 7-Day Activity Summary (Clearly Separated) */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>7-DAY ACTIVITY TREND</Text>
          <View style={styles.trendRow}>
            <View style={[styles.trendTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Text style={[styles.tileLabel, { color: colors.textMuted }]}>AVG STEPS</Text>
              <Text style={[styles.trendVal, { color: colors.text }]}>{weeklySummary.avgSteps.toLocaleString()}</Text>
            </View>
            <View style={[styles.trendTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Text style={[styles.tileLabel, { color: colors.textMuted }]}>AVG ACTIVE</Text>
              <Text style={[styles.trendVal, { color: colors.text }]}>{weeklySummary.avgActiveKcal} kcal</Text>
            </View>
            <View style={[styles.trendTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Text style={[styles.tileLabel, { color: colors.textMuted }]}>WORKOUTS</Text>
              <Text style={[styles.trendVal, { color: colors.text }]}>
                {weeklySummary.workoutCount} ({weeklySummary.totalWorkoutMins}m)
              </Text>
            </View>
          </View>
        </View>

        {/* Compact link to dedicated Health Sync & Privacy screen */}
        <TouchableOpacity
          onPress={() => router.push("/health-sync" as any)}
          activeOpacity={0.8}
          style={[styles.privacyLinkCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
        >
          <View style={styles.privacyLinkLeft}>
            <View style={[styles.privacyIconCircle, { backgroundColor: colors.primarySoft }]}>
              <Shield size={16} color={colors.primaryText} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.toggleTitle, { color: colors.text }]}>Health Sync & Privacy</Text>
              <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                Permissions, Enhanced Context & coach sharing controls
              </Text>
            </View>
          </View>
          <ChevronRight size={18} color={colors.textMuted} />
        </TouchableOpacity>
      </ScrollView>

      <Modal
        visible={workoutSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setWorkoutSheetOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder, maxHeight: "88%" }]}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.modalScrollContent, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}
            >
              <View style={styles.modalHeader}>
                <Text style={[styles.sheetTitle, { color: colors.text }]}>Log Manual Workout</Text>
                <TouchableOpacity
                  onPress={() => setWorkoutSheetOpen(false)}
                  accessibilityLabel="Close log workout modal"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={[styles.modalCloseBtn, { backgroundColor: colors.surfaceSubtle }]}
                >
                  <X size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <View style={styles.chipsWrap}>
                {WORKOUT_TYPES.map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setWType(t)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: wType === t ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: wType === t ? colors.primary : colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: wType === t ? colors.primaryText : colors.textSecondary }]}>
                      {t}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>SESSION TITLE</Text>
                <TextInput
                  value={wTitle}
                  onChangeText={setWTitle}
                  maxLength={80}
                  placeholder="e.g. Lower Body Hypertrophy"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
                />
              </View>

              <View style={styles.inputRow}>
                <View style={[styles.fieldGroup, styles.inputFlex]}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>DURATION (MINS)</Text>
                  <TextInput
                    value={wDuration}
                    onChangeText={setWDuration}
                    keyboardType="number-pad"
                    maxLength={3}
                    placeholder="45"
                    placeholderTextColor={colors.textMuted}
                    style={[styles.input, { backgroundColor: colors.inputBg, borderColor: isDurationValid ? colors.inputBorder : colors.destructive, color: colors.text }]}
                  />
                </View>
                <View style={[styles.fieldGroup, styles.inputFlex]}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>ACTIVE KCAL</Text>
                  <TextInput
                    value={wKcal}
                    onChangeText={setWKcal}
                    keyboardType="number-pad"
                    maxLength={4}
                    placeholder="280"
                    placeholderTextColor={colors.textMuted}
                    style={[styles.input, { backgroundColor: colors.inputBg, borderColor: isKcalValid ? colors.inputBorder : colors.destructive, color: colors.text }]}
                  />
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>AVG HR (BPM)</Text>
                <TextInput
                  value={wAvgHr}
                  onChangeText={setWAvgHr}
                  keyboardType="number-pad"
                  maxLength={3}
                  placeholder="Optional, e.g. 138"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, { backgroundColor: colors.inputBg, borderColor: isHrValid ? colors.inputBorder : colors.destructive, color: colors.text }]}
                />
              </View>

              <TouchableOpacity
                onPress={() => void handleSaveWorkout()}
                disabled={!isWorkoutFormValid || isSavingWorkout}
                activeOpacity={0.85}
                style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: !isWorkoutFormValid || isSavingWorkout ? 0.5 : 1 }]}
              >
                {isSavingWorkout ? (
                  <ActivityIndicator size="small" color={isDark ? colors.background : colors.onPrimary} />
                ) : (
                  <Text style={[styles.saveBtnText, { color: isDark ? colors.background : colors.onPrimary }]}>
                    Save Workout Locally
                  </Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  scroll: { padding: 20, gap: 16 },
  dateBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 16, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  dateNavBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dateCenterWrap: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  dateLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  todayPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  todayPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  topLogWorkoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 46, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
  topLogWorkoutText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  trendRow: { flexDirection: "row", gap: 8 },
  trendTile: { flex: 1, borderRadius: 14, borderWidth: 1, padding: 10, gap: 4 },
  trendVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, fontVariant: ["tabular-nums"] },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowCenter: { flexDirection: "row", alignItems: "center", gap: 8 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  pctText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  bigMetric: { fontFamily: FONT_FAMILY.extrabold, fontSize: 28, fontVariant: ["tabular-nums"] },
  unitText: { fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4 },
  linkRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 2 },
  linkText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  connectBtn: { minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 4 },
  connectBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  statTile: { width: "48%", borderRadius: 18, borderWidth: 1, padding: 14, gap: 6 },
  tileLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  tileVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, fontVariant: ["tabular-nums"] },
  wearableSub: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  addBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13 },
  workoutRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, paddingTop: 10, gap: 10 },
  workoutTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  workoutSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  toggleTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17, marginTop: 2 },
  privacyLinkCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 20, borderWidth: 1, padding: 16, gap: 12 },
  privacyLinkLeft: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  privacyIconCircle: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.65)", justifyContent: "center", padding: 16 },
  modalCard: { borderRadius: 22, borderWidth: 1, overflow: "hidden" },
  modalScrollContent: { padding: 20, gap: 14 },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  modalCloseBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  sheetTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, flex: 1 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  fieldGroup: { gap: 6 },
  fieldLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6 },
  input: { minHeight: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  inputRow: { flexDirection: "row", gap: 12 },
  inputFlex: { flex: 1 },
  saveBtn: { minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
