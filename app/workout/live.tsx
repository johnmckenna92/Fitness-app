import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { ArrowLeftRight, Check, Plus, Share2, Timer, Trash2, Trophy } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { showAppAlert } from "../../components/CustomAlert";
import { TrainingSkeleton } from "../../components/training/TrainingSkeleton";
import { WorkoutShareModal } from "../../components/training/WorkoutShareModal";
import { AppText } from "../../components/ui/AppText";
import { PendingSyncPill } from "../../components/ui/PendingSyncPill";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  ActiveWorkoutDraft,
  ActiveWorkoutExerciseDraft,
  ActiveWorkoutSetDraft,
  clearActiveWorkoutDraft,
  ExerciseGhostHistoryMap,
  getActiveWorkoutDraft,
  getCachedExerciseCatalogue,
  getExerciseGhostHistory,
  queueCompletedWorkoutSession,
  saveActiveWorkoutDraft,
} from "../../services/localWorkoutStore";
import { generateClientMutationId, getUkTodayIsoDate } from "../../services/offlineStore";
import { fetchUserTrainingOverview } from "../../services/trainingService";
import type { Exercise, WorkoutSessionSetInput, WorkoutSetType } from "../../types/training";

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function nextSetType(current: WorkoutSetType): WorkoutSetType {
  if (current === "working") return "warmup";
  if (current === "warmup") return "drop";
  if (current === "drop") return "failure";
  return "working";
}

function setTypeBadgeText(setType: WorkoutSetType, workingIndex: number): string {
  if (setType === "warmup") return "W";
  if (setType === "drop") return "D";
  if (setType === "failure") return "F";
  return String(workingIndex);
}

function computeIsPb(
  exerciseId: string,
  setType: WorkoutSetType,
  weightStr: string,
  repsStr: string,
  ghostMap: ExerciseGhostHistoryMap
): boolean {
  if (setType === "warmup") return false;
  const weight = Number(weightStr);
  const reps = Number(repsStr);
  if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(reps) || reps <= 0) return false;
  const prev = ghostMap[exerciseId];
  if (!prev || prev.best_epley_1rm <= 0) return false;
  return weight * (1 + reps / 30) > prev.best_epley_1rm || weight > prev.best_weight_kg;
}

export default function LiveWorkoutScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ programmeId?: string; dayId?: string; resume?: string }>();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();
  const userId = profile?.id ?? "";

  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<ActiveWorkoutDraft | null>(null);
  const [ghostMap, setGhostMap] = useState<ExerciseGhostHistoryMap>({});
  const [catalogue, setCatalogue] = useState<Exercise[]>([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [restRemaining, setRestRemaining] = useState(0);
  const [swapTargetLocalId, setSwapTargetLocalId] = useState<string | null>(null);
  const [addExerciseOpen, setAddExerciseOpen] = useState(false);
  const [exerciseSearch, setExerciseSearch] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [completedSummary, setCompletedSummary] = useState<{
    title: string;
    dateLabel: string;
    durationMinutes: number;
    workingSetsCount: number;
    totalVolumeKg: number;
    pbCount: number;
  } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const draftRef = useRef<ActiveWorkoutDraft | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const syncTimers = useCallback(() => {
    const cur = draftRef.current;
    if (!cur) return;
    const startMs = new Date(cur.started_at).getTime();
    if (Number.isFinite(startMs)) {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }
    if (cur.rest_end_timestamp_ms && cur.rest_end_timestamp_ms > Date.now()) {
      setRestRemaining(Math.ceil((cur.rest_end_timestamp_ms - Date.now()) / 1000));
    } else {
      setRestRemaining(0);
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(syncTimers, 1000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") syncTimers();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [syncTimers]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        const [existingDraft, exCat] = await Promise.all([
          getActiveWorkoutDraft(userId),
          getCachedExerciseCatalogue(userId),
        ]);
        if (!active) return;
        setCatalogue(exCat);

        let nextDraft = existingDraft;
        if (!nextDraft || (params.dayId && nextDraft.programme_day_id !== params.dayId && params.resume !== "1")) {
          const overview = await fetchUserTrainingOverview(userId, isActiveTrainerLinked).catch(() => null);
          const allProgs = [
            ...(overview?.activeCoachProgramme ? [overview.activeCoachProgramme] : []),
            ...(overview?.standaloneProgrammes ?? []),
          ];
          const matchedProg =
            (params.programmeId ? allProgs.find((p) => p.id === params.programmeId) : allProgs[0]) || null;
          const matchedDay =
            (params.dayId
              ? matchedProg?.days.find((d) => d.id === params.dayId)
              : matchedProg?.days[0]) || null;

          const exercises: ActiveWorkoutExerciseDraft[] = (matchedDay?.exercises || []).map((ex, idx) => {
            const count = Math.max(1, ex.target_sets || 3);
            const sets: ActiveWorkoutSetDraft[] = Array.from({ length: count }, (_, sIdx) => ({
              id: `${ex.id}-${sIdx}-${Date.now()}`,
              set_number: sIdx + 1,
              set_type: "working",
              weight_kg: "",
              reps: "",
              is_completed: false,
              is_pb: false,
            }));
            return {
              local_id: `${ex.id}-${idx}`,
              exercise_id: ex.exercise_id,
              planned_exercise_id: ex.exercise_id,
              exercise_name: ex.exercise?.name || "Exercise",
              primary_muscle: ex.exercise?.primary_muscle || "",
              rest_seconds: ex.rest_seconds || 90,
              target_sets: count,
              rep_range_min: ex.rep_range_min || 8,
              rep_range_max: ex.rep_range_max || 12,
              coach_cue: ex.coach_cue_override || ex.exercise?.coach_cue || null,
              exercise_note: "",
              sets,
            };
          });

          nextDraft = {
            user_id: userId,
            client_offline_id: generateClientMutationId(),
            programme_id: matchedProg?.id ?? null,
            programme_day_id: matchedDay?.id ?? null,
            trainer_id: matchedProg?.trainer_id ?? null,
            title: matchedDay?.title || matchedProg?.title || "Freeform Workout",
            started_at: new Date().toISOString(),
            rest_end_timestamp_ms: null,
            rest_total_seconds: 90,
            exercises,
            updated_at: new Date().toISOString(),
          };
          await saveActiveWorkoutDraft(userId, nextDraft);
        }

        if (!active) return;
        setDraft(nextDraft);
        const exIds = Array.from(new Set(nextDraft.exercises.map((e) => e.exercise_id)));
        const ghosts = await getExerciseGhostHistory(userId, exIds);
        if (active) setGhostMap(ghosts);
      } finally {
        if (active) {
          setLoading(false);
          syncTimers();
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [userId, params.programmeId, params.dayId, params.resume, isActiveTrainerLinked, syncTimers]);

  const updateDraft = useCallback(
    (updater: (prev: ActiveWorkoutDraft) => ActiveWorkoutDraft) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        if (userId) void saveActiveWorkoutDraft(userId, next);
        return next;
      });
    },
    [userId]
  );

  const handleToggleSetComplete = (exLocalId: string, setId: string, restSeconds: number) => {
    updateDraft((prev) => {
      let triggeredRest = false;
      const exercises = prev.exercises.map((ex) => {
        if (ex.local_id !== exLocalId) return ex;
        const sets = ex.sets.map((s) => {
          if (s.id !== setId) return s;
          const nextDone = !s.is_completed;
          if (nextDone) triggeredRest = true;
          return {
            ...s,
            is_completed: nextDone,
            is_pb: nextDone ? computeIsPb(ex.exercise_id, s.set_type, s.weight_kg, s.reps, ghostMap) : false,
          };
        });
        return { ...ex, sets };
      });
      const restMs = triggeredRest ? Date.now() + Math.max(15, restSeconds) * 1000 : prev.rest_end_timestamp_ms;
      return {
        ...prev,
        exercises,
        rest_end_timestamp_ms: restMs,
        rest_total_seconds: triggeredRest ? Math.max(15, restSeconds) : prev.rest_total_seconds,
      };
    });
    setTimeout(syncTimers, 20);
  };

  const handleSwapOrAddExercise = async (chosen: Exercise) => {
    if (swapTargetLocalId) {
      updateDraft((prev) => ({
        ...prev,
        exercises: prev.exercises.map((ex) =>
          ex.local_id !== swapTargetLocalId
            ? ex
            : {
                ...ex,
                exercise_id: chosen.id,
                exercise_name: chosen.name,
                primary_muscle: chosen.primary_muscle,
                coach_cue: chosen.coach_cue,
                sets: ex.sets.map((s) => ({ ...s, is_pb: false })),
              }
        ),
      }));
      setSwapTargetLocalId(null);
    } else if (addExerciseOpen) {
      updateDraft((prev) => ({
        ...prev,
        exercises: [
          ...prev.exercises,
          {
            local_id: `${chosen.id}-${Date.now()}`,
            exercise_id: chosen.id,
            planned_exercise_id: null,
            exercise_name: chosen.name,
            primary_muscle: chosen.primary_muscle,
            rest_seconds: 90,
            target_sets: 3,
            rep_range_min: 8,
            rep_range_max: 12,
            coach_cue: chosen.coach_cue,
            exercise_note: "",
            sets: [0, 1, 2].map((i) => ({
              id: `${chosen.id}-${i}-${Date.now()}`,
              set_number: i + 1,
              set_type: "working",
              weight_kg: "",
              reps: "",
              is_completed: false,
              is_pb: false,
            })),
          },
        ],
      }));
      setAddExerciseOpen(false);
    }
    setExerciseSearch("");
    if (userId && !ghostMap[chosen.id]) {
      const extra = await getExerciseGhostHistory(userId, [chosen.id]);
      setGhostMap((prev) => ({ ...prev, ...extra }));
    }
  };

  const handleFinishWorkout = async () => {
    if (!draft || !userId || finishing) return;
    setFinishing(true);
    try {
      const completedAt = new Date().toISOString();
      const durationSeconds = Math.max(
        60,
        Math.round((Date.now() - new Date(draft.started_at).getTime()) / 1000)
      );
      const setsPayload: WorkoutSessionSetInput[] = [];
      let workingSetsCount = 0;
      let totalVolumeKg = 0;
      let pbCount = 0;
      let globalSetNum = 0;

      for (const ex of draft.exercises) {
        for (const s of ex.sets) {
          if (!s.is_completed) continue;
          globalSetNum += 1;
          const w = s.weight_kg.trim() ? Number(s.weight_kg) : null;
          const r = s.reps.trim() ? Math.round(Number(s.reps)) : null;
          const isPb = s.is_pb || computeIsPb(ex.exercise_id, s.set_type, s.weight_kg, s.reps, ghostMap);
          if (s.set_type !== "warmup") {
            workingSetsCount += 1;
            if (w && r && w > 0 && r > 0) totalVolumeKg += w * r;
          }
          if (isPb) pbCount += 1;
          setsPayload.push({
            exercise_id: ex.exercise_id,
            planned_exercise_id:
              ex.planned_exercise_id && ex.planned_exercise_id !== ex.exercise_id
                ? ex.planned_exercise_id
                : null,
            set_number: Math.min(50, globalSetNum),
            set_type: s.set_type,
            weight_kg: w !== null && Number.isFinite(w) ? Math.max(0, Math.min(1000, w)) : null,
            reps: r !== null && Number.isFinite(r) ? Math.max(0, Math.min(500, r)) : null,
            is_completed: true,
            is_pb: isPb,
            exercise_note: ex.exercise_note.trim() ? ex.exercise_note.trim().slice(0, 280) : null,
            completed_at: completedAt,
          });
        }
      }

      await queueCompletedWorkoutSession({
        userId,
        session: {
          client_offline_id: draft.client_offline_id,
          programme_id: draft.programme_id,
          programme_day_id: draft.programme_day_id,
          trainer_id: draft.trainer_id,
          title: draft.title,
          session_type: "resistance",
          status: "completed",
          started_at: draft.started_at,
          completed_at: completedAt,
          session_date: getUkTodayIsoDate(),
          duration_seconds: durationSeconds,
          estimated_kcal: null,
          rpe: null,
          notes: null,
        },
        sets: setsPayload,
      });

      await clearActiveWorkoutDraft(userId);
      triggerSaveTick();
      setCompletedSummary({
        title: draft.title,
        dateLabel: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
        durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
        workingSetsCount,
        totalVolumeKg,
        pbCount,
      });
    } finally {
      setFinishing(false);
    }
  };

  const handleDiscardWorkout = () => {
    showAppAlert("Discard Workout", "Discard this in-progress session? Logged sets will not be saved.", [
      { text: "Keep Training", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          void (async () => {
            if (userId) await clearActiveWorkoutDraft(userId);
            router.back();
          })();
        },
      },
    ]);
  };

  const filteredCatalogue = useMemo(() => {
    const q = exerciseSearch.trim().toLowerCase();
    if (!q) return catalogue.slice(0, 40);
    return catalogue
      .filter((e) => e.name.toLowerCase().includes(q) || e.primary_muscle.toLowerCase().includes(q))
      .slice(0, 40);
  }, [catalogue, exerciseSearch]);


  if (completedSummary) {
    return (
      <View style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
        <View style={styles.summaryWrap}>
          <View style={[styles.summaryCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.summaryIcon, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <Check size={28} color={colors.primaryText} />
            </View>
            <AppText style={[styles.summaryTitle, { color: colors.text }]}>Session Logged</AppText>
            <AppText style={[styles.summarySub, { color: colors.textSecondary }]}>
              {completedSummary.title} · {completedSummary.dateLabel}
            </AppText>
            <PendingSyncPill userId={userId} />
            <View style={styles.summaryGrid}>
              <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>DURATION</AppText>
                <AppText style={[styles.tileVal, { color: colors.text }]}>{completedSummary.durationMinutes} min</AppText>
              </View>
              <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>WORKING SETS</AppText>
                <AppText style={[styles.tileVal, { color: colors.text }]}>{completedSummary.workingSetsCount}</AppText>
              </View>
              <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>VOLUME</AppText>
                <AppText style={[styles.tileVal, { color: colors.text }]}>
                  {Math.round(completedSummary.totalVolumeKg).toLocaleString("en-GB")} kg
                </AppText>
              </View>
              <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>PERSONAL BESTS</AppText>
                <AppText style={[styles.tileVal, { color: colors.primaryText }]}>{completedSummary.pbCount}</AppText>
              </View>
            </View>
            <TouchableOpacity
              onPress={() => setShareOpen(true)}
              activeOpacity={0.85}
              style={[styles.secondaryBtn, { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft, width: "100%" }]}
            >
              <Share2 size={16} color={colors.primaryText} />
              <AppText style={[styles.secondaryBtnText, { color: colors.primaryText }]}>Share Workout</AppText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.back()}
              activeOpacity={0.85}
              style={[styles.primaryBtn, { backgroundColor: colors.primary, width: "100%" }]}
            >
              <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>Back to Training</AppText>
            </TouchableOpacity>
          </View>
        </View>
        <WorkoutShareModal
          visible={shareOpen}
          onClose={() => setShareOpen(false)}
          title={completedSummary.title}
          sessionDateLabel={completedSummary.dateLabel}
          sessionType="resistance"
          durationMinutes={completedSummary.durationMinutes}
          workingSetsCount={completedSummary.workingSetsCount}
          totalVolumeKg={completedSummary.totalVolumeKg}
          pbCount={completedSummary.pbCount}
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={handleDiscardWorkout}
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          accessibilityLabel="Discard workout"
        >
          <Ionicons name="close" size={18} color={colors.destructive} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>LIVE WORKOUT</AppText>
          <AppText numberOfLines={1} style={[styles.headerTitle, { color: colors.text }]}>
            {draft?.title || "Workout"}
          </AppText>
        </View>
        <View style={[styles.clockPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <AppText style={[styles.clockText, { color: colors.text }]}>{formatClock(elapsedSeconds)}</AppText>
        </View>
        <TouchableOpacity
          onPress={() => void handleFinishWorkout()}
          disabled={finishing || !draft}
          style={[styles.finishBtn, { backgroundColor: colors.primary, opacity: finishing ? 0.6 : 1 }]}
        >
          <AppText style={[styles.finishText, { color: colors.onPrimary }]}>
            {finishing ? "Saving" : "Finish"}
          </AppText>
        </TouchableOpacity>
      </View>

      {restRemaining > 0 ? (
        <View style={[styles.restBar, { backgroundColor: colors.primarySoft, borderBottomColor: colors.primaryBorder }]}>
          <View style={styles.rowCenter}>
            <Timer size={15} color={colors.primaryText} />
            <AppText style={[styles.restLabel, { color: colors.primaryText }]}>
              Rest Timer · {formatClock(restRemaining)}
            </AppText>
          </View>
          <View style={styles.rowCenter}>
            <TouchableOpacity
              onPress={() =>
                updateDraft((prev) => ({
                  ...prev,
                  rest_end_timestamp_ms: (prev.rest_end_timestamp_ms || Date.now()) + 15_000,
                }))
              }
              style={[styles.restAction, { borderColor: colors.primaryBorder, backgroundColor: colors.surface }]}
            >
              <AppText style={[styles.restActionText, { color: colors.primaryText }]}>+15s</AppText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                updateDraft((prev) => ({ ...prev, rest_end_timestamp_ms: null }));
                setRestRemaining(0);
              }}
              style={[styles.restAction, { borderColor: colors.primaryBorder, backgroundColor: colors.surface }]}
            >
              <AppText style={[styles.restActionText, { color: colors.textSecondary }]}>Skip</AppText>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {loading || !draft ? (
          <TrainingSkeleton />
        ) : (
          <>
            {draft.exercises.map((ex) => {
              const ghost = ghostMap[ex.exercise_id];
              let workingIdx = 0;
              return (
                <View key={ex.local_id} style={[styles.exCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                  <View style={styles.exHeader}>
                    <View style={{ flex: 1 }}>
                      <AppText style={[styles.exTitle, { color: colors.text }]}>{ex.exercise_name}</AppText>
                      <AppText style={[styles.exSub, { color: colors.textSecondary }]}>
                        Target {ex.target_sets}×{ex.rep_range_min}–{ex.rep_range_max} · Rest {ex.rest_seconds}s
                        {ex.planned_exercise_id && ex.planned_exercise_id !== ex.exercise_id ? " · Swapped" : ""}
                      </AppText>
                    </View>
                    <TouchableOpacity
                      onPress={() => setSwapTargetLocalId(ex.local_id)}
                      style={[styles.swapBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                      accessibilityLabel={`Swap ${ex.exercise_name}`}
                    >
                      <ArrowLeftRight size={14} color={colors.primaryText} />
                      <AppText style={[styles.swapText, { color: colors.primaryText }]}>Swap</AppText>
                    </TouchableOpacity>
                  </View>

                  {ex.coach_cue ? (
                    <AppText style={[styles.cueText, { color: colors.textMuted }]}>{ex.coach_cue}</AppText>
                  ) : null}

                  <View style={styles.setHeaderRow}>
                    <AppText style={[styles.colSet, { color: colors.textMuted }]}>SET</AppText>
                    <AppText style={[styles.colPrev, { color: colors.textMuted }]}>PREV</AppText>
                    <AppText style={[styles.colInput, { color: colors.textMuted }]}>KG</AppText>
                    <AppText style={[styles.colInput, { color: colors.textMuted }]}>REPS</AppText>
                    <View style={styles.colDone} />
                  </View>

                  {ex.sets.map((s, sIdx) => {
                    if (s.set_type === "working") workingIdx += 1;
                    const ghostSet = ghost?.last_sets[sIdx];
                    const prevLabel =
                      ghostSet && ghostSet.weight_kg !== null && ghostSet.reps !== null
                        ? `${ghostSet.weight_kg}×${ghostSet.reps}`
                        : "—";
                    return (
                      <View
                        key={s.id}
                        style={[
                          styles.setRow,
                          {
                            backgroundColor: s.is_completed ? colors.primarySoft : colors.surfaceSubtle,
                            borderColor: s.is_completed ? colors.primaryBorder : colors.borderSubtle,
                          },
                        ]}
                      >
                        <TouchableOpacity
                          onPress={() =>
                            updateDraft((prev) => ({
                              ...prev,
                              exercises: prev.exercises.map((item) =>
                                item.local_id !== ex.local_id
                                  ? item
                                  : {
                                      ...item,
                                      sets: item.sets.map((st) =>
                                        st.id === s.id ? { ...st, set_type: nextSetType(st.set_type) } : st
                                      ),
                                    }
                              ),
                            }))
                          }
                          style={[styles.typeBadge, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                        >
                          <AppText style={[styles.typeBadgeText, { color: s.set_type === "warmup" ? colors.warning : colors.text }]}>
                            {setTypeBadgeText(s.set_type, workingIdx || sIdx + 1)}
                          </AppText>
                        </TouchableOpacity>
                        <AppText style={[styles.colPrevVal, { color: colors.textMuted }]}>{prevLabel}</AppText>
                        <TextInput
                          value={s.weight_kg}
                          onChangeText={(val) =>
                            updateDraft((prev) => ({
                              ...prev,
                              exercises: prev.exercises.map((item) =>
                                item.local_id !== ex.local_id
                                  ? item
                                  : {
                                      ...item,
                                      sets: item.sets.map((st) => (st.id === s.id ? { ...st, weight_kg: val } : st)),
                                    }
                              ),
                            }))
                          }
                          keyboardType="decimal-pad"
                          maxLength={7}
                          placeholder={ghostSet?.weight_kg ? String(ghostSet.weight_kg) : "0"}
                          placeholderTextColor={colors.textMuted}
                          style={[styles.numInput, { backgroundColor: colors.surface, borderColor: colors.borderSubtle, color: colors.text }]}
                        />
                        <TextInput
                          value={s.reps}
                          onChangeText={(val) =>
                            updateDraft((prev) => ({
                              ...prev,
                              exercises: prev.exercises.map((item) =>
                                item.local_id !== ex.local_id
                                  ? item
                                  : {
                                      ...item,
                                      sets: item.sets.map((st) => (st.id === s.id ? { ...st, reps: val } : st)),
                                    }
                              ),
                            }))
                          }
                          keyboardType="number-pad"
                          maxLength={4}
                          placeholder={ghostSet?.reps ? String(ghostSet.reps) : "0"}
                          placeholderTextColor={colors.textMuted}
                          style={[styles.numInput, { backgroundColor: colors.surface, borderColor: colors.borderSubtle, color: colors.text }]}
                        />
                        <TouchableOpacity
                          onPress={() => handleToggleSetComplete(ex.local_id, s.id, ex.rest_seconds)}
                          style={[
                            styles.doneBtn,
                            {
                              backgroundColor: s.is_completed ? colors.primary : colors.surface,
                              borderColor: s.is_completed ? colors.primary : colors.borderSubtle,
                            },
                          ]}
                        >
                          {s.is_pb ? (
                            <Trophy size={14} color={colors.onPrimary} />
                          ) : (
                            <Check size={15} color={s.is_completed ? colors.onPrimary : colors.textMuted} />
                          )}
                        </TouchableOpacity>
                      </View>
                    );
                  })}

                  <View style={styles.exFooter}>
                    <TouchableOpacity
                      onPress={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          exercises: prev.exercises.map((item) =>
                            item.local_id !== ex.local_id
                              ? item
                              : {
                                  ...item,
                                  sets: [
                                    ...item.sets,
                                    {
                                      id: `${item.exercise_id}-${item.sets.length}-${Date.now()}`,
                                      set_number: item.sets.length + 1,
                                      set_type: "working",
                                      weight_kg: item.sets[item.sets.length - 1]?.weight_kg || "",
                                      reps: item.sets[item.sets.length - 1]?.reps || "",
                                      is_completed: false,
                                      is_pb: false,
                                    },
                                  ],
                                }
                          ),
                        }))
                      }
                      style={[styles.smallBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
                    >
                      <Plus size={13} color={colors.text} />
                      <AppText style={[styles.smallBtnText, { color: colors.text }]}>Add Set</AppText>
                    </TouchableOpacity>
                    {ex.sets.length > 1 ? (
                      <TouchableOpacity
                        onPress={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            exercises: prev.exercises.map((item) =>
                              item.local_id !== ex.local_id ? item : { ...item, sets: item.sets.slice(0, -1) }
                            ),
                          }))
                        }
                        style={[styles.smallBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
                      >
                        <Trash2 size={13} color={colors.textMuted} />
                        <AppText style={[styles.smallBtnText, { color: colors.textMuted }]}>Remove</AppText>
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <TextInput
                    value={ex.exercise_note}
                    onChangeText={(txt) =>
                      updateDraft((prev) => ({
                        ...prev,
                        exercises: prev.exercises.map((item) =>
                          item.local_id !== ex.local_id ? item : { ...item, exercise_note: txt }
                        ),
                      }))
                    }
                    maxLength={280}
                    placeholder="Session note for coach or next week..."
                    placeholderTextColor={colors.textMuted}
                    style={[styles.noteInput, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
                  />
                </View>
              );
            })}

            <TouchableOpacity
              onPress={() => setAddExerciseOpen(true)}
              style={[styles.secondaryBtn, { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft }]}
            >
              <Plus size={16} color={colors.primaryText} />
              <AppText style={[styles.secondaryBtnText, { color: colors.primaryText }]}>Add Exercise</AppText>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>

      <BottomSheetModal
        visible={Boolean(swapTargetLocalId) || addExerciseOpen}
        onClose={() => {
          setSwapTargetLocalId(null);
          setAddExerciseOpen(false);
          setExerciseSearch("");
        }}
      >
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <View style={styles.sheetHeader}>
            <AppText style={[styles.sheetTitle, { color: colors.text }]}>
              {swapTargetLocalId ? "Swap Exercise" : "Add Exercise"}
            </AppText>
            <TouchableOpacity
              onPress={() => {
                setSwapTargetLocalId(null);
                setAddExerciseOpen(false);
                setExerciseSearch("");
              }}
            >
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          <TextInput
            value={exerciseSearch}
            onChangeText={setExerciseSearch}
            maxLength={60}
            placeholder="Search UK exercises..."
            placeholderTextColor={colors.textMuted}
            style={[styles.searchInput, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
          />
          <ScrollView style={{ maxHeight: 280 }} keyboardShouldPersistTaps="handled">
            {filteredCatalogue.map((item) => (
              <TouchableOpacity
                key={item.id}
                onPress={() => void handleSwapOrAddExercise(item)}
                style={[styles.catRow, { borderBottomColor: colors.borderSubtle }]}
              >
                <AppText style={{ fontFamily: FONT_FAMILY.semibold, fontSize: 13.5, color: colors.text }}>{item.name}</AppText>
                <AppText style={{ fontSize: 11.5, color: colors.textMuted }}>{item.primary_muscle} · {item.equipment}</AppText>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </BottomSheetModal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1 },
  iconBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  clockPill: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  clockText: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  finishBtn: { borderRadius: 10, paddingHorizontal: 14, height: 36, alignItems: "center", justifyContent: "center" },
  finishText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  restBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1 },
  rowCenter: { flexDirection: "row", alignItems: "center", gap: 6 },
  restLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  restAction: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  restActionText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  scroll: { padding: 16, gap: 14 },
  exCard: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 10 },
  exHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  exTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  exSub: { fontSize: 12, marginTop: 2, fontVariant: ["tabular-nums"] },
  swapBtn: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  swapText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  cueText: { fontSize: 12, lineHeight: 17 },
  setHeaderRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  colSet: { width: 34, fontFamily: FONT_FAMILY.extrabold, fontSize: 10, textAlign: "center" },
  colPrev: { width: 58, fontFamily: FONT_FAMILY.extrabold, fontSize: 10, textAlign: "center" },
  colInput: { flex: 1, fontFamily: FONT_FAMILY.extrabold, fontSize: 10, textAlign: "center" },
  colDone: { width: 36 },
  setRow: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, borderWidth: 1, padding: 6 },
  typeBadge: { width: 34, height: 34, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  typeBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12.5, fontVariant: ["tabular-nums"] },
  colPrevVal: { width: 58, fontSize: 12, textAlign: "center", fontVariant: ["tabular-nums"] },
  numInput: { flex: 1, height: 36, borderRadius: 8, borderWidth: 1, textAlign: "center", fontFamily: FONT_FAMILY.bold, fontSize: 14, fontVariant: ["tabular-nums"] },
  doneBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  exFooter: { flexDirection: "row", gap: 8 },
  smallBtn: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  smallBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  noteInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12.5 },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 46, borderRadius: 12, paddingHorizontal: 16 },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  secondaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16 },
  secondaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5 },
  summaryWrap: { flex: 1, justifyContent: "center", padding: 20 },
  summaryCard: { borderRadius: 22, borderWidth: 1, padding: 22, alignItems: "center", gap: 12 },
  summaryIcon: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  summaryTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22 },
  summarySub: { fontSize: 13, textAlign: "center" },
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, width: "100%", marginVertical: 4 },
  summaryTile: { flexBasis: "47%", flexGrow: 1, borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  tileLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  tileVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, fontVariant: ["tabular-nums"] },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20, gap: 10 },
  sheetHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sheetTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  searchInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  catRow: { paddingVertical: 10, borderBottomWidth: 1, gap: 2 },
});
