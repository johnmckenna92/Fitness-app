import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Activity, Flame, Footprints, Heart, Moon, Plus, RefreshCw, Shield, Trash2 } from "lucide-react-native";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { AppText as Text } from "../components/ui/AppText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { BottomSheetModal } from "../components/BottomSheetModal";
import { showAppAlert } from "../components/CustomAlert";
import { ConsentDisclosureModal, HealthConsentMode } from "../components/health/ConsentDisclosureModal";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { supabase } from "../lib/supabase";
import {
  deleteManualWorkout,
  getDailyMetricsRange,
  getWorkoutsRange,
  insertManualWorkout,
  LocalDailyHealthRow,
  LocalWorkoutRow,
} from "../services/localHealthStore";
import {
  deleteSharedDailyActivitySummaries,
  syncDailyActivitySummariesIfConsented,
} from "../utils/healthSync";
import {
  openWearablePermissionsSettings,
  syncFullHealthConnectToLocalStore,
} from "../utils/wearableSync";

const WORKOUT_TYPES = ["Strength", "Running", "Cycling", "Walking", "HIIT", "Mobility"];

export default function MovementActivityScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile, refreshProfile } = useAuth();
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();

  const userId = profile?.id || "";
  const [dailyRows, setDailyRows] = useState<LocalDailyHealthRow[]>([]);
  const [workouts, setWorkouts] = useState<LocalWorkoutRow[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [enhancedContext, setEnhancedContext] = useState<boolean>(
    Boolean((profile as any)?.enhanced_coach_context_enabled)
  );
  const [shareWithCoach, setShareWithCoach] = useState<boolean>(
    Boolean((profile as any)?.share_activity_with_coach)
  );
  const [disclosureMode, setDisclosureMode] = useState<HealthConsentMode | null>(null);

  const [workoutSheetOpen, setWorkoutSheetOpen] = useState(false);
  const [wType, setWType] = useState("Strength");
  const [wTitle, setWTitle] = useState("");
  const [wDuration, setWDuration] = useState("45");
  const [wKcal, setWKcal] = useState("280");
  const [wAvgHr, setWAvgHr] = useState("");

  const loadLocal = useCallback(async () => {
    if (!userId) return;
    const [d, w] = await Promise.all([getDailyMetricsRange(userId, 14), getWorkoutsRange(userId, 14)]);
    setDailyRows(d);
    setWorkouts(w);
  }, [userId]);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  useEffect(() => {
    setEnhancedContext(Boolean((profile as any)?.enhanced_coach_context_enabled));
    setShareWithCoach(Boolean((profile as any)?.share_activity_with_coach));
  }, [profile]);

  const handleSyncNow = async (interactive: boolean) => {
    if (!userId || syncing) return;
    setSyncing(true);
    try {
      const res = await syncFullHealthConnectToLocalStore(userId, { interactive, days: 14 });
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


  const updateConsent = async (mode: HealthConsentMode, nextVal: boolean) => {
    if (!userId) return;
    const nowIso = new Date().toISOString();
    const patch =
      mode === "enhanced_context"
        ? {
            enhanced_coach_context_enabled: nextVal,
            enhanced_coach_context_consented_at: nextVal ? nowIso : null,
          }
        : {
            share_activity_with_coach: nextVal,
            share_activity_with_coach_consented_at: nextVal ? nowIso : null,
          };

    const { error } = await supabase.from("profiles").update(patch as any).eq("id", userId);
    if (error) {
      Toast.show({ type: "error", text1: "Update Failed", text2: error.message });
      return;
    }

    if (mode === "enhanced_context") {
      setEnhancedContext(nextVal);
    } else {
      setShareWithCoach(nextVal);
      if (nextVal) {
        await syncDailyActivitySummariesIfConsented(userId, { ...(profile as any), share_activity_with_coach: true });
      }
    }
    await refreshProfile();
  };

  const handleToggleEnhanced = (nextVal: boolean) => {
    if (nextVal) setDisclosureMode("enhanced_context");
    else void updateConsent("enhanced_context", false);
  };

  const handleToggleCoachShare = (nextVal: boolean) => {
    if (nextVal) setDisclosureMode("coach_share");
    else void updateConsent("coach_share", false);
  };

  const handleDeleteCloudSummaries = () => {
    if (!userId) return;
    showAppAlert(
      "Delete Shared Activity Summaries?",
      "This permanently removes all daily activity rollups previously shared with your coach. Your local device history remains intact.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Cloud Summaries",
          style: "destructive",
          onPress: async () => {
            const ok = await deleteSharedDailyActivitySummaries(userId);
            if (ok) {
              triggerSaveTick();
            }
          },
        },
      ]
    );
  };

  const handleSaveWorkout = async () => {
    if (!userId) return;
    const dur = Math.max(1, parseInt(wDuration, 10) || 45);
    const kcal = wKcal ? parseInt(wKcal, 10) || null : null;
    const hr = wAvgHr ? parseInt(wAvgHr, 10) || null : null;
    const created = await insertManualWorkout(userId, {
      exercise_type: wType,
      title: wTitle.trim() || `${wType} Session`,
      duration_minutes: dur,
      active_kcal: kcal,
      avg_hr_bpm: hr,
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
  };

  const latest = dailyRows[0];
  const stepGoal = profile?.step_goal ?? 10000;
  const todaySteps = latest?.steps ?? 0;
  const pct = Math.min(100, Math.round((todaySteps / Math.max(1, stepGoal)) * 100));
  const sleepHrs = latest?.sleep_minutes ? (latest.sleep_minutes / 60).toFixed(1) : "—";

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
        {/* Steps Card */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <View style={styles.rowCenter}>
              <Footprints size={16} color={colors.primaryText} />
              <Text style={[styles.eyebrow, { color: colors.primaryText }]}>DAILY STEPS</Text>
            </View>
            <Text style={[styles.pctText, { color: colors.primaryText }]}>{pct}% of goal</Text>
          </View>
          <Text style={[styles.bigMetric, { color: colors.text }]}>
            {todaySteps.toLocaleString()} <Text style={[styles.unitText, { color: colors.textMuted }]}>/ {stepGoal.toLocaleString()}</Text>
          </Text>
          <View style={[styles.track, { backgroundColor: colors.surfaceSubtle }]}>
            <View style={[styles.fill, { width: `${pct}%`, backgroundColor: colors.primary }]} />
          </View>
          <View style={styles.linkRow}>
            <TouchableOpacity onPress={() => router.push("/health-permissions-rationale" as any)}>
              <Text style={[styles.linkText, { color: colors.primaryText }]}>Privacy & Permissions</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => void openWearablePermissionsSettings()}>
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>Health Connect Settings</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Recovery & Expenditure Grid */}
        <View style={styles.grid}>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Flame size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>ACTIVE KCAL</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>{latest?.active_kcal ?? 0} kcal</Text>
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Activity size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>TOTAL KCAL</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>{latest?.total_kcal ?? "—"}</Text>
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Heart size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>RESTING HR</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>{latest?.resting_hr_bpm ? `${latest.resting_hr_bpm} bpm` : "—"}</Text>
          </View>
          <View style={[styles.statTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Moon size={15} color={colors.primaryText} />
            <Text style={[styles.tileLabel, { color: colors.textMuted }]}>SLEEP</Text>
            <Text style={[styles.tileVal, { color: colors.text }]}>{sleepHrs === "—" ? "—" : `${sleepHrs} hrs`}</Text>
          </View>
        </View>

        {/* Workouts */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>RECENT WORKOUTS (LOCAL)</Text>
            <TouchableOpacity
              onPress={() => setWorkoutSheetOpen(true)}
              style={[styles.addBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
            >
              <Plus size={14} color={colors.primaryText} />
              <Text style={[styles.addBtnText, { color: colors.primaryText }]}>Log Workout</Text>
            </TouchableOpacity>
          </View>
          {workouts.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No workouts synced or logged yet in the last 14 days.
            </Text>
          ) : (
            workouts.slice(0, 8).map((w) => (
              <View key={w.id} style={[styles.workoutRow, { borderTopColor: colors.borderSubtle }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.workoutTitle, { color: colors.text }]}>{w.title}</Text>
                  <Text style={[styles.workoutSub, { color: colors.textSecondary }]}>
                    {w.start_time.slice(0, 10)} · {w.duration_minutes} min
                    {w.active_kcal ? ` · ${w.active_kcal} kcal` : ""}
                    {w.avg_hr_bpm ? ` · ${w.avg_hr_bpm} bpm` : ""}
                  </Text>
                </View>
                {w.source === "manual" && (
                  <TouchableOpacity
                    onPress={async () => {
                      await deleteManualWorkout(userId, w.id);
                      await loadLocal();
                    }}
                  >
                    <Trash2 size={15} color={colors.destructive} />
                  </TouchableOpacity>
                )}
              </View>
            ))
          )}
        </View>

        {/* Opt-In Privacy Controls */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.rowCenter}>
            <Shield size={15} color={colors.primaryText} />
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>DATA & PRIVACY OPT-INS (OFF BY DEFAULT)</Text>
          </View>

          <View style={styles.toggleRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.toggleTitle, { color: colors.text }]}>
                Enhanced Context in Coach Chat
              </Text>
              <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                Include a minimised 7-day activity & recovery summary transiently in Coach Chat and Fix My Meal. Never stored on servers.
              </Text>
            </View>
            <Switch
              value={enhancedContext}
              onValueChange={handleToggleEnhanced}
              trackColor={{ false: colors.surfaceSubtle, true: colors.primary }}
              thumbColor="#ffffff"
            />
          </View>

          {isActiveTrainerLinked && (
            <>
              <View style={[styles.toggleRow, { borderTopWidth: 1, borderTopColor: colors.borderSubtle, paddingTop: 12 }]}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={[styles.toggleTitle, { color: colors.text }]}>
                    Share Daily Activity Summaries with My Coach
                  </Text>
                  <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                    Syncs daily step, workout, and recovery rollups to your assigned coach.
                  </Text>
                </View>
                <Switch
                  value={shareWithCoach}
                  onValueChange={handleToggleCoachShare}
                  trackColor={{ false: colors.surfaceSubtle, true: colors.primary }}
                  thumbColor="#ffffff"
                />
              </View>
              <TouchableOpacity
                onPress={handleDeleteCloudSummaries}
                activeOpacity={0.8}
                style={[styles.deleteCloudBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
              >
                <Trash2 size={14} color={colors.destructive} />
                <Text style={[styles.deleteCloudText, { color: colors.destructive }]}>
                  Delete previously shared summaries
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>

      <BottomSheetModal visible={workoutSheetOpen} onClose={() => setWorkoutSheetOpen(false)}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <Text style={[styles.sheetTitle, { color: colors.text }]}>Log Manual Workout</Text>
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
          <TextInput
            value={wTitle}
            onChangeText={setWTitle}
            placeholder="Session title (e.g. Lower Body Hypertrophy)"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
          />
          <View style={styles.inputRow}>
            <TextInput
              value={wDuration}
              onChangeText={setWDuration}
              keyboardType="numeric"
              placeholder="Mins"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, styles.inputFlex, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            />
            <TextInput
              value={wKcal}
              onChangeText={setWKcal}
              keyboardType="numeric"
              placeholder="Active kcal"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, styles.inputFlex, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            />
            <TextInput
              value={wAvgHr}
              onChangeText={setWAvgHr}
              keyboardType="numeric"
              placeholder="Avg HR"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, styles.inputFlex, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            />
          </View>
          <TouchableOpacity
            onPress={() => void handleSaveWorkout()}
            style={[styles.saveBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.saveBtnText, { color: isDark ? colors.background : colors.onPrimary }]}>
              Save Workout Locally
            </Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      <ConsentDisclosureModal
        visible={Boolean(disclosureMode)}
        mode={disclosureMode || "enhanced_context"}
        onCancel={() => setDisclosureMode(null)}
        onConfirm={() => {
          const mode = disclosureMode;
          setDisclosureMode(null);
          if (mode) void updateConsent(mode, true);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  scroll: { padding: 20, gap: 16 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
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
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  statTile: { width: "48%", borderRadius: 18, borderWidth: 1, padding: 14, gap: 6 },
  tileLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  tileVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, fontVariant: ["tabular-nums"] },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  addBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13 },
  workoutRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, paddingTop: 10, gap: 10 },
  workoutTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  workoutSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  toggleTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17, marginTop: 2 },
  deleteCloudBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 42, borderRadius: 12, borderWidth: 1 },
  deleteCloudText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20, paddingBottom: 32, gap: 12 },
  sheetTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  input: { height: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  inputRow: { flexDirection: "row", gap: 8 },
  inputFlex: { flex: 1 },
  saveBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
