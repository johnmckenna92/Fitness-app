import { router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  ListChecks,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Share2,
  Timer,
  Trash2,
  Trophy,
  Video,
  X,
} from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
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
import { ExerciseThumbnail } from "../../components/training/ExerciseThumbnail";
import {
  ExerciseVisualModal,
  type ExerciseVisualPreviewTarget,
} from "../../components/training/ExerciseVisualModal";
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
import {
  cancelWorkoutRestNotification,
  dismissOngoingWorkoutNotification,
  scheduleWorkoutRestNotification,
  syncOngoingWorkoutFromDraft,
} from "../../services/pushNotificationService";
import { fetchUserTrainingOverview, isValidExternalFormUrl } from "../../services/trainingService";
import type { Exercise, WorkoutSessionSetInput, WorkoutSetType } from "../../types/training";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function sanitiseWeightInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned.slice(0, 6);
  const intPart = cleaned.slice(0, dotIdx);
  const decPart = cleaned.slice(dotIdx + 1).replace(/\./g, "").slice(0, 2);
  return `${intPart}.${decPart}`.slice(0, 6);
}

function sanitiseRepsInput(raw: string): string {
  return raw.replace(/[^0-9]/g, "").slice(0, 3);
}

function clampWeightKg(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1000, Math.round(val * 100) / 100));
}

function clampReps(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.max(1, Math.min(500, Math.round(val)));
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

function findNextIncompleteSetId(ex: ActiveWorkoutExerciseDraft | null | undefined): string | null {
  if (!ex) return null;
  const firstIncomplete = ex.sets.find((s) => !s.is_completed);
  return firstIncomplete ? firstIncomplete.id : null;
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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [activeExerciseLocalId, setActiveExerciseLocalId] = useState<string | null>(null);
  const [focusedSetId, setFocusedSetId] = useState<string | null>(null);
  const [restCardMinimised, setRestCardMinimised] = useState(false);
  const [validationError, setValidationError] = useState<{ field: "weight" | "reps"; message: string } | null>(null);
  const [editingSetModal, setEditingSetModal] = useState<{
    exerciseLocalId: string;
    setId: string;
    setIndex: number;
    setType: WorkoutSetType;
    weight_kg: string;
    reps: string;
  } | null>(null);
  const [editValidationError, setEditValidationError] = useState<{ field: "weight" | "reps"; message: string } | null>(null);
  const [swapTargetLocalId, setSwapTargetLocalId] = useState<string | null>(null);
  const [addExerciseOpen, setAddExerciseOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [programmeOverviewOpen, setProgrammeOverviewOpen] = useState(false);
  const [visualPreview, setVisualPreview] = useState<ExerciseVisualPreviewTarget | null>(null);
  const [exerciseMenuLocalId, setExerciseMenuLocalId] = useState<string | null>(null);
  const [expandedNoteIds, setExpandedNoteIds] = useState<Record<string, boolean>>({});
  const [exerciseSearch, setExerciseSearch] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [completedSummary, setCompletedSummary] = useState<{
    title: string;
    dateLabel: string;
    durationMinutes: number;
    workingSetsCount: number;
    totalVolumeKg: number;
    pbCount: number;
    completedExercisesCount: number;
    totalExercisesCount: number;
  } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const draftRef = useRef<ActiveWorkoutDraft | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const prevRestRemainingRef = useRef<number>(0);
  const activeExerciseNameRef = useRef<string>("");

  const syncTimers = useCallback(() => {
    const cur = draftRef.current;
    if (!cur) return;
    const startMs = new Date(cur.started_at).getTime();
    if (Number.isFinite(startMs)) {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }
    let nextRest = 0;
    if (typeof cur.rest_paused_remaining_seconds === "number" && cur.rest_paused_remaining_seconds > 0) {
      nextRest = Math.ceil(cur.rest_paused_remaining_seconds);
    } else if (cur.rest_end_timestamp_ms && cur.rest_end_timestamp_ms > Date.now()) {
      nextRest = Math.ceil((cur.rest_end_timestamp_ms - Date.now()) / 1000);
    }
    if (prevRestRemainingRef.current > 0 && nextRest === 0 && !cur.rest_paused_remaining_seconds) {
      void cancelWorkoutRestNotification();
      syncOngoingWorkoutFromDraft(
        {
          ...cur,
          rest_end_timestamp_ms: null,
          rest_paused_remaining_seconds: null,
        },
        activeExerciseNameRef.current
      );
    }
    prevRestRemainingRef.current = nextRest;
    setRestRemaining(nextRest);
  }, []);

  useEffect(() => {
    const interval = setInterval(syncTimers, 1000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncTimers();
        if (draftRef.current) {
          syncOngoingWorkoutFromDraft(draftRef.current, activeExerciseNameRef.current);
        }
      }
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
              equipment: ex.exercise?.equipment,
              external_form_url: ex.exercise?.external_form_url ?? null,
              thumbnail_url: ex.exercise?.image_url ?? null,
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
        const firstIncompleteEx = nextDraft.exercises.find((e) => e.sets.some((s) => !s.is_completed));
        const initialEx = firstIncompleteEx || nextDraft.exercises[0] || null;
        if (initialEx) {
          setActiveExerciseLocalId(initialEx.local_id);
          setFocusedSetId(findNextIncompleteSetId(initialEx) || initialEx.sets[0]?.id || null);
          activeExerciseNameRef.current = initialEx.exercise_name;
        }
        syncOngoingWorkoutFromDraft(nextDraft, initialEx?.exercise_name);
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

  const activeExercise = useMemo(() => {
    if (!draft || draft.exercises.length === 0) return null;
    if (activeExerciseLocalId) {
      const found = draft.exercises.find((e) => e.local_id === activeExerciseLocalId);
      if (found) return found;
    }
    return draft.exercises[0];
  }, [draft, activeExerciseLocalId]);

  useEffect(() => {
    activeExerciseNameRef.current = activeExercise?.exercise_name || "";
  }, [activeExercise]);

  const activeCatalogueExercise = useMemo(() => {
    if (!activeExercise) return null;
    return catalogue.find((c) => c.id === activeExercise.exercise_id) || null;
  }, [activeExercise, catalogue]);

  const activeEquipment = activeExercise?.equipment || activeCatalogueExercise?.equipment || "";
  const isBodyweightExercise = activeEquipment === "bodyweight";
  const activeFormUrl =
    activeExercise?.external_form_url ?? activeCatalogueExercise?.external_form_url ?? null;

  const activeSet = useMemo(() => {
    if (!activeExercise || activeExercise.sets.length === 0) return null;
    if (focusedSetId) {
      const found = activeExercise.sets.find((s) => s.id === focusedSetId && !s.is_completed);
      if (found) return found;
    }
    return activeExercise.sets.find((s) => !s.is_completed) || null;
  }, [activeExercise, focusedSetId]);

  const nextIncompleteExercise = useMemo(() => {
    if (!draft || !activeExercise) return null;
    const curIdx = draft.exercises.findIndex((e) => e.local_id === activeExercise.local_id);
    for (let i = curIdx + 1; i < draft.exercises.length; i++) {
      if (draft.exercises[i].sets.some((s) => !s.is_completed)) return draft.exercises[i];
    }
    for (let i = 0; i < curIdx; i++) {
      if (draft.exercises[i].sets.some((s) => !s.is_completed)) return draft.exercises[i];
    }
    return null;
  }, [draft, activeExercise]);

  const handleSelectExercise = (ex: ActiveWorkoutExerciseDraft) => {
    setValidationError(null);
    setActiveExerciseLocalId(ex.local_id);
    setFocusedSetId(findNextIncompleteSetId(ex));
    activeExerciseNameRef.current = ex.exercise_name;
    if (draftRef.current) {
      syncOngoingWorkoutFromDraft(draftRef.current, ex.exercise_name);
    }
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleSaveOrCompleteActiveSet = () => {
    if (!activeExercise || !activeSet) return;
    const rawWeight = activeSet.weight_kg.trim();
    const rawReps = activeSet.reps.trim();

    if (!rawReps) {
      setValidationError({ field: "reps", message: "Enter reps between 1 and 500" });
      return;
    }
    const parsedReps = Number(rawReps);
    if (!Number.isFinite(parsedReps) || !Number.isInteger(parsedReps) || parsedReps < 1 || parsedReps > 500) {
      setValidationError({ field: "reps", message: "Enter reps between 1 and 500" });
      return;
    }

    let finalWeightStr = rawWeight;
    if (rawWeight === "") {
      finalWeightStr = isBodyweightExercise ? "0" : "";
    } else {
      const parsedWeight = Number(rawWeight);
      if (!Number.isFinite(parsedWeight) || parsedWeight < 0 || parsedWeight > 1000) {
        setValidationError({ field: "weight", message: "Enter weight between 0 and 1000 kg" });
        return;
      }
      finalWeightStr = String(clampWeightKg(parsedWeight));
    }

    setValidationError(null);
    const safeRest = Math.max(15, activeExercise.rest_seconds || 90);
    const targetExId = activeExercise.local_id;
    const targetSetId = activeSet.id;
    const isWorking = activeSet.set_type !== "warmup";
    let nextFocusId: string | null = null;

    const restEndMs = Date.now() + safeRest * 1000;
    updateDraft((prev) => {
      const exercises = prev.exercises.map((ex) => {
        if (ex.local_id !== targetExId) return ex;
        const targetIdx = ex.sets.findIndex((s) => s.id === targetSetId);
        const sets = ex.sets.map((s, idx) => {
          if (s.id === targetSetId) {
            return {
              ...s,
              weight_kg: finalWeightStr,
              reps: String(parsedReps),
              is_completed: true,
              is_pb: computeIsPb(ex.exercise_id, s.set_type, finalWeightStr, String(parsedReps), ghostMap),
            };
          }
          if (
            isWorking &&
            idx > targetIdx &&
            !s.is_completed &&
            s.set_type !== "warmup" &&
            s.weight_kg.trim() === "" &&
            s.reps.trim() === ""
          ) {
            return { ...s, weight_kg: finalWeightStr, reps: String(parsedReps) };
          }
          return s;
        });
        const nextIncomplete = sets.find((s) => !s.is_completed);
        nextFocusId = nextIncomplete ? nextIncomplete.id : null;
        return { ...ex, sets };
      });

      return {
        ...prev,
        exercises,
        rest_end_timestamp_ms: restEndMs,
        rest_paused_remaining_seconds: null,
        rest_total_seconds: safeRest,
      };
    });

    setFocusedSetId(nextFocusId);
    setRestCardMinimised(false);
    Keyboard.dismiss();
    void scheduleWorkoutRestNotification(safeRest, activeExercise.exercise_name);
    if (draft) {
      syncOngoingWorkoutFromDraft(
        {
          ...draft,
          rest_end_timestamp_ms: restEndMs,
          rest_paused_remaining_seconds: null,
        },
        activeExercise.exercise_name
      );
    }
    setTimeout(syncTimers, 20);
  };

  const activeRestExerciseName = useMemo(() => {
    if (!draft) return "your exercise";
    const nextEx = draft.exercises.find((ex) => ex.sets.some((s) => !s.is_completed));
    return nextEx?.exercise_name || draft.title || "your exercise";
  }, [draft]);

  const isRestPaused = Boolean(
    draft?.rest_paused_remaining_seconds && draft.rest_paused_remaining_seconds > 0
  );

  const handleAdjustRest = (deltaSeconds: number) => {
    if (!draft) return;
    const notifExercise = activeExercise?.exercise_name || activeRestExerciseName;
    if (isRestPaused) {
      const nextRem = Math.max(0, (draft.rest_paused_remaining_seconds || 0) + deltaSeconds);
      if (nextRem <= 0) {
        updateDraft((prev) => ({
          ...prev,
          rest_end_timestamp_ms: null,
          rest_paused_remaining_seconds: null,
        }));
        setRestRemaining(0);
        void cancelWorkoutRestNotification();
        syncOngoingWorkoutFromDraft(
          { ...draft, rest_end_timestamp_ms: null, rest_paused_remaining_seconds: null },
          notifExercise
        );
      } else {
        updateDraft((prev) => ({
          ...prev,
          rest_paused_remaining_seconds: nextRem,
        }));
        setRestRemaining(nextRem);
        syncOngoingWorkoutFromDraft(
          { ...draft, rest_end_timestamp_ms: null, rest_paused_remaining_seconds: nextRem },
          notifExercise
        );
      }
      return;
    }

    const currentRem = draft.rest_end_timestamp_ms
      ? Math.max(0, Math.ceil((draft.rest_end_timestamp_ms - Date.now()) / 1000))
      : 0;
    const nextRem = Math.max(0, currentRem + deltaSeconds);
    if (nextRem <= 0) {
      updateDraft((prev) => ({
        ...prev,
        rest_end_timestamp_ms: null,
        rest_paused_remaining_seconds: null,
      }));
      setRestRemaining(0);
      void cancelWorkoutRestNotification();
      syncOngoingWorkoutFromDraft(
        { ...draft, rest_end_timestamp_ms: null, rest_paused_remaining_seconds: null },
        notifExercise
      );
    } else {
      const nextEndMs = Date.now() + nextRem * 1000;
      updateDraft((prev) => ({
        ...prev,
        rest_end_timestamp_ms: nextEndMs,
        rest_paused_remaining_seconds: null,
      }));
      setRestRemaining(nextRem);
      void scheduleWorkoutRestNotification(nextRem, activeRestExerciseName);
      syncOngoingWorkoutFromDraft(
        { ...draft, rest_end_timestamp_ms: nextEndMs, rest_paused_remaining_seconds: null },
        notifExercise
      );
    }
  };

  const handleTogglePauseRest = () => {
    if (!draft) return;
    const notifExercise = activeExercise?.exercise_name || activeRestExerciseName;
    if (isRestPaused) {
      const rem = Math.max(1, draft.rest_paused_remaining_seconds || restRemaining || 90);
      const nextEndMs = Date.now() + rem * 1000;
      updateDraft((prev) => ({
        ...prev,
        rest_end_timestamp_ms: nextEndMs,
        rest_paused_remaining_seconds: null,
      }));
      setRestRemaining(rem);
      void scheduleWorkoutRestNotification(rem, activeRestExerciseName);
      syncOngoingWorkoutFromDraft(
        { ...draft, rest_end_timestamp_ms: nextEndMs, rest_paused_remaining_seconds: null },
        notifExercise
      );
    } else if (restRemaining > 0) {
      updateDraft((prev) => ({
        ...prev,
        rest_end_timestamp_ms: null,
        rest_paused_remaining_seconds: restRemaining,
      }));
      void cancelWorkoutRestNotification();
      syncOngoingWorkoutFromDraft(
        { ...draft, rest_end_timestamp_ms: null, rest_paused_remaining_seconds: restRemaining },
        notifExercise
      );
    }
  };

  const handleSkipRest = () => {
    updateDraft((prev) => ({
      ...prev,
      rest_end_timestamp_ms: null,
      rest_paused_remaining_seconds: null,
    }));
    setRestRemaining(0);
    void cancelWorkoutRestNotification();
    if (draft) {
      syncOngoingWorkoutFromDraft(
        { ...draft, rest_end_timestamp_ms: null, rest_paused_remaining_seconds: null },
        activeExercise?.exercise_name || activeRestExerciseName
      );
    }
  };

  const handleUpdateActiveSetField = (field: "weight" | "reps", raw: string) => {
    if (!activeExercise || !activeSet) return;
    if (validationError?.field === field) setValidationError(null);
    const cleaned = field === "weight" ? sanitiseWeightInput(raw) : sanitiseRepsInput(raw);
    const exId = activeExercise.local_id;
    const setId = activeSet.id;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) =>
                s.id !== setId
                  ? s
                  : {
                      ...s,
                      weight_kg: field === "weight" ? cleaned : s.weight_kg,
                      reps: field === "reps" ? cleaned : s.reps,
                    }
              ),
            }
      ),
    }));
  };

  const handleNudgeWeight = (delta: number) => {
    if (!activeExercise || !activeSet) return;
    if (validationError?.field === "weight") setValidationError(null);
    const current = Number(activeSet.weight_kg);
    const base = Number.isFinite(current) && activeSet.weight_kg.trim() !== "" ? current : 0;
    const next = clampWeightKg(base + delta);
    const exId = activeExercise.local_id;
    const setId = activeSet.id;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) => (s.id === setId ? { ...s, weight_kg: String(next) } : s)),
            }
      ),
    }));
  };

  const handleNudgeReps = (delta: number) => {
    if (!activeExercise || !activeSet) return;
    if (validationError?.field === "reps") setValidationError(null);
    const current = Number(activeSet.reps);
    const base =
      Number.isFinite(current) && activeSet.reps.trim() !== ""
        ? current
        : activeExercise.rep_range_min || 8;
    const next = clampReps(base + delta);
    const exId = activeExercise.local_id;
    const setId = activeSet.id;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) => (s.id === setId ? { ...s, reps: String(next) } : s)),
            }
      ),
    }));
  };

  const handleUseLastForActiveSet = (weightKg: number | null, reps: number | null) => {
    if (!activeExercise || !activeSet) return;
    setValidationError(null);
    const exId = activeExercise.local_id;
    const setId = activeSet.id;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) =>
                s.id === setId
                  ? {
                      ...s,
                      weight_kg: weightKg !== null ? String(clampWeightKg(weightKg)) : s.weight_kg,
                      reps: reps !== null ? String(clampReps(reps)) : s.reps,
                    }
                  : s
              ),
            }
      ),
    }));
  };

  const handleToggleWarmupActiveSet = () => {
    if (!activeExercise || !activeSet) return;
    const exId = activeExercise.local_id;
    const setId = activeSet.id;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) =>
                s.id === setId
                  ? { ...s, set_type: s.set_type === "warmup" ? "working" : "warmup" }
                  : s
              ),
            }
      ),
    }));
    setExerciseMenuLocalId(null);
  };

  const handleOpenFormVideo = async (url: string | null | undefined) => {
    if (!isValidExternalFormUrl(url) || !url) return;
    setIsIntentionalBackground(true);
    await WebBrowser.openBrowserAsync(url);
  };

  const handleStartManualRest = (seconds: number = 90) => {
    const restEndMs = Date.now() + seconds * 1000;
    updateDraft((prev) => ({
      ...prev,
      rest_end_timestamp_ms: restEndMs,
      rest_paused_remaining_seconds: null,
      rest_total_seconds: seconds,
    }));
    setRestCardMinimised(false);
    Keyboard.dismiss();
    setRestRemaining(seconds);
    void scheduleWorkoutRestNotification(seconds, activeRestExerciseName);
    if (draft) {
      syncOngoingWorkoutFromDraft(
        {
          ...draft,
          rest_end_timestamp_ms: restEndMs,
          rest_paused_remaining_seconds: null,
        },
        activeExercise?.exercise_name || activeRestExerciseName
      );
    }
  };

  const handleAddSet = (ex: ActiveWorkoutExerciseDraft) => {
    const exEquipment = ex.equipment || catalogue.find((c) => c.id === ex.exercise_id)?.equipment || "";
    const isBw = exEquipment === "bodyweight";
    let carryWeight = "";
    let carryReps = "";
    for (let i = ex.sets.length - 1; i >= 0; i--) {
      const candidate = ex.sets[i];
      if (candidate.set_type === "warmup") continue;
      const rawR = candidate.reps.trim();
      const parsedR = Number(rawR);
      const repsValid = rawR !== "" && Number.isInteger(parsedR) && parsedR >= 1 && parsedR <= 500;
      const rawW = candidate.weight_kg.trim();
      const parsedW = Number(rawW);
      const weightValid =
        (isBw && rawW === "") ||
        (rawW !== "" && Number.isFinite(parsedW) && parsedW >= 0 && parsedW <= 1000);
      if (weightValid && repsValid) {
        carryWeight = rawW;
        carryReps = rawR;
        break;
      }
    }

    const newSetId = `${ex.exercise_id}-${ex.sets.length}-${generateClientMutationId()}`;
    const allPriorCompleted = ex.sets.every((s) => s.is_completed);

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
                  id: newSetId,
                  set_number: item.sets.length + 1,
                  set_type: "working",
                  weight_kg: carryWeight,
                  reps: carryReps,
                  is_completed: false,
                  is_pb: false,
                },
              ],
            }
      ),
    }));

    if (allPriorCompleted) {
      setValidationError(null);
      setFocusedSetId(newSetId);
    }
  };

  const handleDeleteUncompletedSet = (exerciseLocalId: string, setId: string) => {
    const targetEx = draft?.exercises.find((item) => item.local_id === exerciseLocalId);
    if (!targetEx || targetEx.sets.length <= 1) return;
    const targetSet = targetEx.sets.find((s) => s.id === setId);
    if (!targetSet || targetSet.is_completed) return;

    const remaining = targetEx.sets
      .filter((s) => s.id !== setId)
      .map((s, idx) => ({ ...s, set_number: idx + 1 }));

    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((item) =>
        item.local_id !== exerciseLocalId ? item : { ...item, sets: remaining }
      ),
    }));

    setValidationError(null);
    if (focusedSetId === setId) {
      const nextInc = remaining.find((s) => !s.is_completed);
      setFocusedSetId(nextInc ? nextInc.id : null);
    }
  };

  const handleOpenEditSetModal = (ex: ActiveWorkoutExerciseDraft, s: ActiveWorkoutSetDraft, sIdx: number) => {
    setEditValidationError(null);
    setEditingSetModal({
      exerciseLocalId: ex.local_id,
      setId: s.id,
      setIndex: sIdx,
      setType: s.set_type,
      weight_kg: s.weight_kg,
      reps: s.reps,
    });
  };

  const handleUpdateEditModalField = (field: "weight" | "reps", raw: string) => {
    if (editValidationError?.field === field) setEditValidationError(null);
    const cleaned = field === "weight" ? sanitiseWeightInput(raw) : sanitiseRepsInput(raw);
    setEditingSetModal((prev) =>
      prev
        ? {
            ...prev,
            weight_kg: field === "weight" ? cleaned : prev.weight_kg,
            reps: field === "reps" ? cleaned : prev.reps,
          }
        : null
    );
  };

  const handleNudgeEditModalWeight = (delta: number) => {
    if (!editingSetModal) return;
    if (editValidationError?.field === "weight") setEditValidationError(null);
    const current = Number(editingSetModal.weight_kg);
    const base = Number.isFinite(current) && editingSetModal.weight_kg.trim() !== "" ? current : 0;
    const next = clampWeightKg(base + delta);
    setEditingSetModal((prev) => (prev ? { ...prev, weight_kg: String(next) } : null));
  };

  const handleNudgeEditModalReps = (delta: number) => {
    if (!editingSetModal) return;
    if (editValidationError?.field === "reps") setEditValidationError(null);
    const targetEx = draft?.exercises.find((e) => e.local_id === editingSetModal.exerciseLocalId);
    const current = Number(editingSetModal.reps);
    const base =
      Number.isFinite(current) && editingSetModal.reps.trim() !== ""
        ? current
        : targetEx?.rep_range_min || 8;
    const next = clampReps(base + delta);
    setEditingSetModal((prev) => (prev ? { ...prev, reps: String(next) } : null));
  };

  const handleSaveEditSetModal = () => {
    if (!editingSetModal || !draft) return;
    const targetEx = draft.exercises.find((e) => e.local_id === editingSetModal.exerciseLocalId);
    if (!targetEx) return;
    const exEquipment = targetEx.equipment || catalogue.find((c) => c.id === targetEx.exercise_id)?.equipment || "";
    const isBw = exEquipment === "bodyweight";

    const rawWeight = editingSetModal.weight_kg.trim();
    const rawReps = editingSetModal.reps.trim();

    if (!rawReps) {
      setEditValidationError({ field: "reps", message: "Enter reps between 1 and 500" });
      return;
    }
    const parsedReps = Number(rawReps);
    if (!Number.isFinite(parsedReps) || !Number.isInteger(parsedReps) || parsedReps < 1 || parsedReps > 500) {
      setEditValidationError({ field: "reps", message: "Enter reps between 1 and 500" });
      return;
    }

    let finalWeightStr = rawWeight;
    if (rawWeight === "") {
      finalWeightStr = isBw ? "0" : "";
    } else {
      const parsedWeight = Number(rawWeight);
      if (!Number.isFinite(parsedWeight) || parsedWeight < 0 || parsedWeight > 1000) {
        setEditValidationError({ field: "weight", message: "Enter weight between 0 and 1000 kg" });
        return;
      }
      finalWeightStr = String(clampWeightKg(parsedWeight));
    }

    const { exerciseLocalId, setId } = editingSetModal;
    updateDraft((prev) => ({
      ...prev,
      exercises: prev.exercises.map((ex) =>
        ex.local_id !== exerciseLocalId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) =>
                s.id !== setId
                  ? s
                  : {
                      ...s,
                      weight_kg: finalWeightStr,
                      reps: String(parsedReps),
                      is_pb: computeIsPb(ex.exercise_id, s.set_type, finalWeightStr, String(parsedReps), ghostMap),
                    }
              ),
            }
      ),
    }));

    setEditValidationError(null);
    setEditingSetModal(null);
  };

  const handleDeleteCompletedSetFromModal = () => {
    if (!editingSetModal || !draft) return;
    const targetEx = draft.exercises.find((e) => e.local_id === editingSetModal.exerciseLocalId);
    if (!targetEx || targetEx.sets.length <= 1) return;

    const { exerciseLocalId, setId, setIndex, setType } = editingSetModal;
    const label = setType === "warmup" ? "Warm-Up Set" : `Set ${setIndex + 1}`;
    showAppAlert("Delete Set", `Remove ${label} from ${targetEx.exercise_name}?`, [
      { text: "Keep", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          updateDraft((prev) => ({
            ...prev,
            exercises: prev.exercises.map((ex) =>
              ex.local_id !== exerciseLocalId
                ? ex
                : {
                    ...ex,
                    sets: ex.sets
                      .filter((s) => s.id !== setId)
                      .map((s, idx) => ({ ...s, set_number: idx + 1 })),
                  }
            ),
          }));
          setEditValidationError(null);
          setEditingSetModal(null);
        },
      },
    ]);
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
                equipment: chosen.equipment,
                external_form_url: chosen.external_form_url ?? null,
                thumbnail_url: chosen.image_url ?? null,
                coach_cue: chosen.coach_cue,
                sets: ex.sets.map((s) => ({ ...s, is_pb: false })),
              }
        ),
      }));
      setSwapTargetLocalId(null);
    } else if (addExerciseOpen) {
      const uid = generateClientMutationId();
      const newLocalId = `${chosen.id}-${uid}`;
      const newSetId = `${chosen.id}-0-${uid}`;
      updateDraft((prev) => ({
        ...prev,
        exercises: [
          ...prev.exercises,
          {
            local_id: newLocalId,
            exercise_id: chosen.id,
            planned_exercise_id: null,
            exercise_name: chosen.name,
            primary_muscle: chosen.primary_muscle,
            equipment: chosen.equipment,
            external_form_url: chosen.external_form_url ?? null,
            thumbnail_url: chosen.image_url ?? null,
            rest_seconds: 90,
            target_sets: 3,
            rep_range_min: 8,
            rep_range_max: 12,
            coach_cue: chosen.coach_cue,
            exercise_note: "",
            sets: [0, 1, 2].map((i) => ({
              id: i === 0 ? newSetId : `${chosen.id}-${i}-${uid}`,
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
      setActiveExerciseLocalId(newLocalId);
      setFocusedSetId(newSetId);
      setAddExerciseOpen(false);
    }
    setExerciseSearch("");
    if (userId && !ghostMap[chosen.id]) {
      const extra = await getExerciseGhostHistory(userId, [chosen.id]);
      setGhostMap((prev) => ({ ...prev, ...extra }));
    }
  };

  const executeDiscardWorkout = useCallback(async () => {
    dismissOngoingWorkoutNotification();
    await cancelWorkoutRestNotification();
    if (userId) await clearActiveWorkoutDraft(userId);
    router.back();
  }, [userId]);

  const executeFinishWorkout = async () => {
    if (!draft || !userId || finishing) return;
    setFinishing(true);
    try {
      dismissOngoingWorkoutNotification();
      await cancelWorkoutRestNotification();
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
      let completedExercisesCount = 0;

      for (const ex of draft.exercises) {
        let exHasCompleted = false;
        for (const s of ex.sets) {
          if (!s.is_completed) continue;
          exHasCompleted = true;
          globalSetNum += 1;
          const rawW = s.weight_kg.trim() ? Number(s.weight_kg) : null;
          const rawR = s.reps.trim() ? Number(s.reps) : null;
          const w = rawW !== null && Number.isFinite(rawW) ? clampWeightKg(rawW) : null;
          const r = rawR !== null && Number.isFinite(rawR) ? clampReps(rawR) : null;
          const isPb = s.is_pb || computeIsPb(ex.exercise_id, s.set_type, s.weight_kg, s.reps, ghostMap);
          if (s.set_type !== "warmup") {
            workingSetsCount += 1;
            if (w !== null && r !== null && w > 0 && r > 0) {
              totalVolumeKg += w * r;
            }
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
            weight_kg: w,
            reps: r,
            is_completed: true,
            is_pb: isPb,
            exercise_note: ex.exercise_note.trim() ? ex.exercise_note.trim().slice(0, 280) : null,
            completed_at: completedAt,
          });
        }
        if (exHasCompleted) completedExercisesCount += 1;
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
        totalVolumeKg: Math.round(totalVolumeKg),
        pbCount,
        completedExercisesCount,
        totalExercisesCount: draft.exercises.length,
      });
    } finally {
      setFinishing(false);
    }
  };

  const handleFinishWorkout = () => {
    if (!draft || !userId || finishing) return;
    const completedCount = draft.exercises.reduce(
      (sum, ex) => sum + ex.sets.filter((s) => s.is_completed).length,
      0
    );
    if (completedCount === 0) {
      showAppAlert("No sets logged yet", "You have not ticked off any sets in this session.", [
        { text: "Keep Training", style: "cancel" },
        { text: "Save Anyway", onPress: () => void executeFinishWorkout() },
        {
          text: "Discard Session",
          style: "destructive",
          onPress: () => void executeDiscardWorkout(),
        },
      ]);
      return;
    }
    showAppAlert("Finish Workout?", "Save this session and complete your workout?", [
      { text: "Keep Training", style: "cancel" },
      { text: "Finish Workout", onPress: () => void executeFinishWorkout() },
    ]);
  };

  const handleDiscardWorkout = () => {
    setHeaderMenuOpen(false);
    showAppAlert("Discard Workout", "Discard this in-progress session? Logged sets will not be saved.", [
      { text: "Keep Training", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => void executeDiscardWorkout(),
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
              {completedSummary.pbCount >= 1 ? (
                <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>PERSONAL BESTS</AppText>
                  <AppText style={[styles.tileVal, { color: colors.primaryText }]}>{completedSummary.pbCount}</AppText>
                </View>
              ) : (
                <View style={[styles.summaryTile, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <AppText style={[styles.tileLabel, { color: colors.textMuted }]}>EXERCISES</AppText>
                  <AppText style={[styles.tileVal, { color: colors.text }]}>
                    {completedSummary.completedExercisesCount} / {completedSummary.totalExercisesCount}
                  </AppText>
                </View>
              )}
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
              onPress={() => router.replace("/(tabs)/training" as any)}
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
          completedExercisesCount={completedSummary.completedExercisesCount}
          totalExercisesCount={completedSummary.totalExercisesCount}
        />
      </View>
    );
  }

  const restProgress =
    restRemaining > 0 && draft
      ? Math.max(0, Math.min(1, restRemaining / Math.max(1, draft.rest_total_seconds || 90)))
      : 0;

  const allWorkoutSetsCompleted = Boolean(
    draft &&
      draft.exercises.length > 0 &&
      draft.exercises.every((ex) => ex.sets.every((s) => s.is_completed))
  );

  const currentExerciseAllDone = Boolean(
    activeExercise && activeExercise.sets.every((s) => s.is_completed)
  );

  const showExpandedRestCard = restRemaining > 0 && !restCardMinimised;

  const stickyBottomOffset =
    Platform.OS === "ios" ? (keyboardHeight > 0 ? keyboardHeight : insets.bottom) : insets.bottom;

  return (
    <View style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          accessibilityLabel="Minimise workout"
        >
          <ChevronDown size={18} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>LIVE WORKOUT</AppText>
          <AppText numberOfLines={1} style={[styles.headerTitle, { color: colors.text }]}>
            {draft?.title || "Workout"}
          </AppText>
        </View>
        <View style={[styles.clockPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <AppText style={[styles.clockText, { color: colors.text }]}>{formatClock(elapsedSeconds)}</AppText>
        </View>
        <TouchableOpacity
          onPress={() => setHeaderMenuOpen(true)}
          disabled={!draft}
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          accessibilityLabel="Workout options"
        >
          <MoreHorizontal size={18} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleFinishWorkout}
          disabled={finishing || !draft}
          style={[styles.finishBtn, { backgroundColor: colors.primary, opacity: finishing ? 0.6 : 1 }]}
        >
          <AppText style={[styles.finishText, { color: colors.onPrimary }]}>
            {finishing ? "Saving" : "Finish"}
          </AppText>
        </TouchableOpacity>
      </View>

      {restRemaining > 0 && restCardMinimised ? (
        <View
          style={[
            styles.restBannerWrap,
            {
              backgroundColor: isRestPaused ? colors.surfaceSubtle : colors.primarySoft,
              borderBottomColor: isRestPaused ? colors.borderSubtle : colors.primaryBorder,
            },
          ]}
        >
          <View style={styles.restBar}>
            <TouchableOpacity
              onPress={() => setRestCardMinimised(false)}
              activeOpacity={0.8}
              accessibilityLabel="Expand rest timer"
              style={styles.rowCenter}
            >
              <Timer size={14} color={isRestPaused ? colors.textSecondary : colors.primaryText} />
              <AppText style={[styles.restLabel, { color: isRestPaused ? colors.textSecondary : colors.primaryText }]}>
                {isRestPaused ? "Paused" : "Rest"} · {formatClock(restRemaining)}
              </AppText>
            </TouchableOpacity>
            <View style={styles.rowCenter}>
              <TouchableOpacity
                onPress={() => handleAdjustRest(-15)}
                style={[styles.restAction, { borderColor: colors.borderSubtle, backgroundColor: colors.surface }]}
              >
                <AppText style={[styles.restActionText, { color: colors.textSecondary }]}>-15s</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleAdjustRest(15)}
                style={[styles.restAction, { borderColor: colors.borderSubtle, backgroundColor: colors.surface }]}
              >
                <AppText style={[styles.restActionText, { color: colors.primaryText }]}>+15s</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleTogglePauseRest}
                accessibilityLabel={isRestPaused ? "Resume rest" : "Pause rest"}
                style={[styles.restIconAction, { borderColor: colors.borderSubtle, backgroundColor: colors.surface }]}
              >
                {isRestPaused ? (
                  <Play size={13} color={colors.primaryText} />
                ) : (
                  <Pause size={13} color={colors.text} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSkipRest}
                style={[styles.restAction, { borderColor: colors.borderSubtle, backgroundColor: colors.surface }]}
              >
                <AppText style={[styles.restActionText, { color: colors.textSecondary }]}>Skip</AppText>
              </TouchableOpacity>
            </View>
          </View>
          <View style={[styles.restTrack, { backgroundColor: colors.borderSubtle }]}>
            <View
              style={[
                styles.restTrackFill,
                {
                  width: `${Math.round(restProgress * 100)}%`,
                  backgroundColor: isRestPaused ? colors.textMuted : colors.primary,
                },
              ]}
            />
          </View>
        </View>
      ) : null}

      {!loading && draft && draft.exercises.length > 0 ? (
        <View style={[styles.stepperWrap, { borderBottomColor: colors.borderSubtle }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stepperContent}
            keyboardShouldPersistTaps="handled"
          >
            {draft.exercises.map((ex, idx) => {
              const isSelected = activeExercise?.local_id === ex.local_id;
              const isDone = ex.sets.every((s) => s.is_completed);
              return (
                <TouchableOpacity
                  key={ex.local_id}
                  onPress={() => handleSelectExercise(ex)}
                  activeOpacity={0.85}
                  style={[
                    styles.stepperPill,
                    {
                      backgroundColor: isSelected ? colors.primarySoft : colors.surface,
                      borderColor: isSelected || isDone ? colors.primaryBorder : colors.borderSubtle,
                    },
                  ]}
                >
                  {isDone ? (
                    <View style={[styles.stepperDoneBadge, { backgroundColor: colors.primary }]}>
                      <Check size={11} color={colors.onPrimary} />
                    </View>
                  ) : (
                    <AppText
                      style={[
                        styles.stepperNum,
                        { color: isSelected ? colors.primaryText : colors.textMuted },
                      ]}
                    >
                      {idx + 1}
                    </AppText>
                  )}
                  <AppText
                    numberOfLines={1}
                    style={[
                      styles.stepperName,
                      { color: isSelected ? colors.primaryText : colors.text },
                    ]}
                  >
                    {ex.exercise_name}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.scroll, { paddingBottom: stickyBottomOffset + 96 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {loading || !draft ? (
          <TrainingSkeleton />
        ) : !activeExercise ? (
          <View style={[styles.exCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.exTitle, { color: colors.text }]}>No exercises yet</AppText>
            <TouchableOpacity
              onPress={() => setAddExerciseOpen(true)}
              style={[styles.secondaryBtn, { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft }]}
            >
              <Plus size={16} color={colors.primaryText} />
              <AppText style={[styles.secondaryBtnText, { color: colors.primaryText }]}>Add Exercise</AppText>
            </TouchableOpacity>
          </View>
        ) : (
          (() => {
            const ex = activeExercise;
            const ghost = ghostMap[ex.exercise_id];
            const isNoteOpen = Boolean(expandedNoteIds[ex.local_id]);
            const hasNote = ex.exercise_note.trim().length > 0;
            const hasFormUrl = isValidExternalFormUrl(activeFormUrl);
            const activeSetIdx = activeSet ? ex.sets.findIndex((s) => s.id === activeSet.id) : -1;
            const ghostForActive =
              activeSetIdx >= 0
                ? ghost?.last_sets[activeSetIdx] ?? ghost?.last_sets[ghost.last_sets.length - 1]
                : undefined;

            const upNextRestSummary = (() => {
              if (activeSet && activeSetIdx >= 0) {
                const wNum = Number(activeSet.weight_kg);
                const hasPreview = activeSet.weight_kg.trim() !== "" || activeSet.reps.trim() !== "";
                const wLabel =
                  isBodyweightExercise && (!activeSet.weight_kg.trim() || wNum === 0)
                    ? "Bodyweight"
                    : `${activeSet.weight_kg || "-"} kg`;
                const rLabel = activeSet.reps.trim() || "-";
                const base = `Up next: Set ${activeSetIdx + 1} of ${ex.sets.length}`;
                return hasPreview ? `${base} · ${wLabel} × ${rLabel}` : base;
              }
              if (nextIncompleteExercise && !allWorkoutSetsCompleted) {
                return `Up next: ${nextIncompleteExercise.exercise_name}`;
              }
              return "All sets complete";
            })();

            const renderExpandedRestCard = () => (
              <View
                style={[
                  styles.restFocusCard,
                  {
                    backgroundColor: isRestPaused ? colors.surfaceSubtle : colors.primarySoft,
                    borderColor: isRestPaused ? colors.borderSubtle : colors.primaryBorder,
                  },
                ]}
              >
                <View style={styles.restFocusTopRow}>
                  <View
                    style={[
                      styles.restStatusPill,
                      { backgroundColor: isRestPaused ? colors.textMuted : colors.primary },
                    ]}
                  >
                    <Timer size={12} color={colors.onPrimary} />
                    <AppText style={[styles.restStatusPillText, { color: colors.onPrimary }]}>
                      {isRestPaused ? "PAUSED" : "RESTING"}
                    </AppText>
                  </View>
                  <TouchableOpacity
                    onPress={() => setRestCardMinimised(true)}
                    activeOpacity={0.8}
                    style={[
                      styles.hideTimerPill,
                      { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <AppText style={[styles.hideTimerText, { color: colors.textSecondary }]}>
                      Hide timer
                    </AppText>
                  </TouchableOpacity>
                </View>

                <AppText
                  style={[
                    styles.restBigClock,
                    { color: isRestPaused ? colors.textSecondary : colors.text },
                  ]}
                >
                  {formatClock(restRemaining)}
                </AppText>

                <View style={[styles.restBigTrack, { backgroundColor: colors.borderSubtle }]}>
                  <View
                    style={[
                      styles.restBigTrackFill,
                      {
                        width: `${Math.round(restProgress * 100)}%`,
                        backgroundColor: isRestPaused ? colors.textMuted : colors.primary,
                      },
                    ]}
                  />
                </View>

                <AppText numberOfLines={1} style={[styles.restUpNextText, { color: colors.textSecondary }]}>
                  {upNextRestSummary}
                </AppText>

                <View style={styles.restFocusControls}>
                  <TouchableOpacity
                    onPress={() => handleAdjustRest(-15)}
                    activeOpacity={0.8}
                    style={[
                      styles.restControlBtn,
                      { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <AppText style={[styles.restControlText, { color: colors.textSecondary }]}>−15s</AppText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleTogglePauseRest}
                    activeOpacity={0.8}
                    style={[
                      styles.restControlBtn,
                      { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    ]}
                  >
                    {isRestPaused ? (
                      <Play size={14} color={colors.primaryText} />
                    ) : (
                      <Pause size={14} color={colors.text} />
                    )}
                    <AppText
                      style={[
                        styles.restControlText,
                        { color: isRestPaused ? colors.primaryText : colors.text },
                      ]}
                    >
                      {isRestPaused ? "Resume" : "Pause"}
                    </AppText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleAdjustRest(15)}
                    activeOpacity={0.8}
                    style={[
                      styles.restControlBtn,
                      { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <AppText style={[styles.restControlText, { color: colors.primaryText }]}>+15s</AppText>
                  </TouchableOpacity>
                </View>
              </View>
            );

            const activeImageUrl = ex.thumbnail_url ?? activeCatalogueExercise?.image_url ?? null;

            return (
              <View style={[styles.exCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <View style={styles.exHeader}>
                  <ExerciseThumbnail
                    uri={activeImageUrl}
                    size="md"
                    alt={ex.exercise_name}
                    onPress={() =>
                      setVisualPreview({
                        name: ex.exercise_name,
                        primaryMuscle: ex.primary_muscle,
                        equipment: activeEquipment,
                        imageUrl: activeImageUrl,
                        coachCue: ex.coach_cue,
                        externalFormUrl: activeFormUrl,
                      })
                    }
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <AppText style={[styles.exTitle, { color: colors.text }]}>{ex.exercise_name}</AppText>
                    <AppText style={[styles.exSub, { color: colors.textSecondary }]}>
                      {ex.target_sets} sets of {ex.rep_range_min}–{ex.rep_range_max} reps · {ex.rest_seconds}s rest
                      {ex.planned_exercise_id && ex.planned_exercise_id !== ex.exercise_id ? " · Swapped" : ""}
                    </AppText>
                  </View>
                  <View style={styles.exHeaderActions}>
                    <TouchableOpacity
                      onPress={() => setSwapTargetLocalId(ex.local_id)}
                      style={[styles.swapPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    >
                      <ArrowLeftRight size={13} color={colors.primaryText} />
                      <AppText style={[styles.swapPillText, { color: colors.text }]}>Swap</AppText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setExerciseMenuLocalId(ex.local_id)}
                      style={[styles.exIconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                      accessibilityLabel={`More options for ${ex.exercise_name}`}
                    >
                      <MoreHorizontal size={15} color={colors.text} />
                    </TouchableOpacity>
                  </View>
                </View>

                {ex.coach_cue || hasFormUrl ? (
                  <View style={[styles.cueBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    {ex.coach_cue ? (
                      <AppText style={[styles.cueText, { color: colors.textSecondary }]}>{ex.coach_cue}</AppText>
                    ) : null}
                    {hasFormUrl ? (
                      <TouchableOpacity
                        onPress={() => void handleOpenFormVideo(activeFormUrl)}
                        activeOpacity={0.85}
                        style={[styles.watchFormChip, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                      >
                        <Video size={13} color={colors.primaryText} />
                        <AppText style={[styles.watchFormText, { color: colors.primaryText }]}>Watch form</AppText>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}

                {ex.sets.map((s, sIdx) => {
                  if (s.is_completed) {
                    const wNum = Number(s.weight_kg);
                    const weightLabel =
                      isBodyweightExercise && (!s.weight_kg.trim() || wNum === 0)
                        ? "Bodyweight"
                        : `${s.weight_kg || "0"} kg`;
                    return (
                      <TouchableOpacity
                        key={s.id}
                        onPress={() => handleOpenEditSetModal(ex, s, sIdx)}
                        activeOpacity={0.8}
                        style={[
                          styles.collapsedSetRow,
                          { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                        ]}
                      >
                        <View style={[styles.collapsedCheck, { backgroundColor: colors.primary }]}>
                          {s.is_pb ? (
                            <Trophy size={11} color={colors.onPrimary} />
                          ) : (
                            <Check size={12} color={colors.onPrimary} />
                          )}
                        </View>
                        <AppText style={[styles.collapsedSetText, { color: colors.text }]}>
                          {s.set_type === "warmup" ? "Warm-Up" : `Set ${sIdx + 1}`} · {weightLabel} × {s.reps} reps
                        </AppText>
                        <AppText style={[styles.collapsedEditHint, { color: colors.primaryText }]}>Edit</AppText>
                      </TouchableOpacity>
                    );
                  }

                  if (activeSet && s.id === activeSet.id) {
                    if (showExpandedRestCard) {
                      return <React.Fragment key={s.id}>{renderExpandedRestCard()}</React.Fragment>;
                    }
                    return (
                      <View
                        key={s.id}
                        style={[
                          styles.focusCard,
                          { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                        ]}
                      >
                        <View style={styles.focusHeaderRow}>
                          <View style={[styles.currentSetBadge, { backgroundColor: colors.primary }]}>
                            <AppText style={[styles.currentSetBadgeText, { color: colors.onPrimary }]}>
                              {s.set_type === "warmup"
                                ? `WARM-UP · ${sIdx + 1} OF ${ex.sets.length}`
                                : `CURRENT SET · ${sIdx + 1} OF ${ex.sets.length}`}
                            </AppText>
                          </View>
                          {ex.sets.length > 1 ? (
                            <TouchableOpacity
                              onPress={() => handleDeleteUncompletedSet(ex.local_id, s.id)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              accessibilityLabel={`Delete ${s.set_type === "warmup" ? "Warm-Up Set" : `Set ${sIdx + 1}`}`}
                              style={[
                                styles.deleteSetIconBtn,
                                { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                              ]}
                            >
                              <Trash2 size={14} color={colors.textSecondary} />
                            </TouchableOpacity>
                          ) : null}
                        </View>

                        {ghostForActive &&
                        (ghostForActive.weight_kg !== null || ghostForActive.reps !== null) ? (
                          <View style={styles.ghostRow}>
                            <AppText style={[styles.ghostText, { color: colors.textSecondary }]}>
                              Last time:{" "}
                              {ghostForActive.weight_kg !== null ? `${ghostForActive.weight_kg} kg` : "Bodyweight"}
                              {ghostForActive.reps !== null ? ` × ${ghostForActive.reps}` : ""}
                            </AppText>
                            <TouchableOpacity
                              onPress={() =>
                                handleUseLastForActiveSet(ghostForActive.weight_kg, ghostForActive.reps)
                              }
                              activeOpacity={0.8}
                              style={[
                                styles.useLastChip,
                                { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                              ]}
                            >
                              <AppText style={[styles.useLastText, { color: colors.primaryText }]}>Use last</AppText>
                            </TouchableOpacity>
                          </View>
                        ) : null}
                    <View style={styles.inputPairRow}>
                      <View style={styles.inputCol}>
                        <AppText style={[styles.inputLabel, { color: colors.textMuted }]}>
                          {isBodyweightExercise ? "ADDED KG (OPT)" : "WEIGHT (KG)"}
                        </AppText>
                        <TextInput
                          value={activeSet.weight_kg}
                          onChangeText={(val) => handleUpdateActiveSetField("weight", val)}
                          keyboardType="decimal-pad"
                          maxLength={6}
                          placeholder={isBodyweightExercise ? "Bodyweight" : "-"}
                          placeholderTextColor={colors.textMuted}
                          style={[
                            styles.focusInput,
                            {
                              backgroundColor: colors.surface,
                              borderColor:
                                validationError?.field === "weight"
                                  ? colors.destructive
                                  : colors.borderSubtle,
                              color: colors.text,
                            },
                          ]}
                        />
                        <View style={styles.nudgeRow}>
                          <TouchableOpacity
                            onPress={() => handleNudgeWeight(-2.5)}
                            activeOpacity={0.8}
                            style={[styles.nudgeBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                          >
                            <AppText style={[styles.nudgeText, { color: colors.textSecondary }]}>−2.5</AppText>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleNudgeWeight(2.5)}
                            activeOpacity={0.8}
                            style={[styles.nudgeBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                          >
                            <AppText style={[styles.nudgeText, { color: colors.primaryText }]}>+2.5</AppText>
                          </TouchableOpacity>
                        </View>
                      </View>

                      <View style={styles.inputCol}>
                        <AppText style={[styles.inputLabel, { color: colors.textMuted }]}>REPS</AppText>
                        <TextInput
                          value={activeSet.reps}
                          onChangeText={(val) => handleUpdateActiveSetField("reps", val)}
                          keyboardType="number-pad"
                          maxLength={3}
                          placeholder="-"
                          placeholderTextColor={colors.textMuted}
                          style={[
                            styles.focusInput,
                            {
                              backgroundColor: colors.surface,
                              borderColor:
                                validationError?.field === "reps"
                                  ? colors.destructive
                                  : colors.borderSubtle,
                              color: colors.text,
                            },
                          ]}
                        />
                        <View style={styles.nudgeRow}>
                          <TouchableOpacity
                            onPress={() => handleNudgeReps(-1)}
                            activeOpacity={0.8}
                            style={[styles.nudgeBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                          >
                            <AppText style={[styles.nudgeText, { color: colors.textSecondary }]}>−1</AppText>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleNudgeReps(1)}
                            activeOpacity={0.8}
                            style={[styles.nudgeBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                          >
                            <AppText style={[styles.nudgeText, { color: colors.primaryText }]}>+1</AppText>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                    {validationError ? (
                      <AppText style={[styles.errorText, { color: colors.destructive }]}>
                        {validationError.message}
                      </AppText>
                    ) : null}
                    </View>
                  );
                }

                const wNum = Number(s.weight_kg);
                const hasPrefill = s.weight_kg.trim() !== "" || s.reps.trim() !== "";
                const upNextText = hasPrefill
                  ? `Up next · ${
                      isBodyweightExercise && (!s.weight_kg.trim() || wNum === 0)
                        ? "Bodyweight"
                        : `${s.weight_kg || "-"} kg`
                    } × ${s.reps || "-"}`
                  : "Up next · Not logged";

                return (
                  <TouchableOpacity
                    key={s.id}
                    onPress={() => {
                      setValidationError(null);
                      setFocusedSetId(s.id);
                      setRestCardMinimised(true);
                    }}
                    activeOpacity={0.8}
                    style={[styles.upcomingSetRow, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                  >
                    <View style={[styles.pendingCircle, { borderColor: colors.border }]} />
                    <View style={styles.upcomingSetTextCol}>
                      <AppText style={[styles.upcomingSetTitle, { color: colors.text }]}>
                        {s.set_type === "warmup" ? "Warm-Up" : `Set ${sIdx + 1}`}
                      </AppText>
                      <AppText style={[styles.upcomingSetMeta, { color: colors.textMuted }]}>{upNextText}</AppText>
                    </View>
                    {ex.sets.length > 1 ? (
                      <TouchableOpacity
                        onPress={() => handleDeleteUncompletedSet(ex.local_id, s.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel={`Delete ${s.set_type === "warmup" ? "Warm-Up Set" : `Set ${sIdx + 1}`}`}
                        style={[
                          styles.deleteSetIconBtn,
                          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                        ]}
                      >
                        <Trash2 size={13} color={colors.textMuted} />
                      </TouchableOpacity>
                    ) : null}
                  </TouchableOpacity>
                );
              })}

              {currentExerciseAllDone && showExpandedRestCard ? renderExpandedRestCard() : null}

              <View style={[styles.exFooterDivider, { borderTopColor: colors.borderSubtle }]}>
                <View style={styles.exFooterRow}>
                  <TouchableOpacity
                    onPress={() => handleAddSet(ex)}
                    style={[styles.addSetBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
                  >
                    <Plus size={13} color={colors.text} />
                    <AppText style={[styles.smallBtnText, { color: colors.text }]}>Add Set</AppText>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() =>
                      setExpandedNoteIds((prev) => ({ ...prev, [ex.local_id]: !prev[ex.local_id] }))
                    }
                    style={[
                      styles.noteToggleBtn,
                      {
                        borderColor: isNoteOpen || hasNote ? colors.primaryBorder : colors.borderSubtle,
                        backgroundColor: isNoteOpen || hasNote ? colors.primarySoft : colors.surfaceSubtle,
                      },
                    ]}
                  >
                    <FileText size={13} color={isNoteOpen || hasNote ? colors.primaryText : colors.textSecondary} />
                    <AppText style={[styles.smallBtnText, { color: isNoteOpen || hasNote ? colors.primaryText : colors.textSecondary }]}>
                      Exercise note for coach
                    </AppText>
                  </TouchableOpacity>
                </View>
              </View>

                {isNoteOpen ? (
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
                    placeholder="Add a note for your coach or next week..."
                    placeholderTextColor={colors.textMuted}
                    style={[styles.noteInput, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
                  />
                ) : null}
              </View>
            );
          })()
        )}
      </ScrollView>

      {!loading && draft && activeExercise ? (
        <View
          style={[
            styles.stickyCtaBar,
            {
              bottom: stickyBottomOffset,
              backgroundColor: colors.surface,
              borderTopColor: colors.borderSubtle,
            },
          ]}
        >
          {showExpandedRestCard ? (
            activeSet ? (
              <TouchableOpacity
                onPress={handleSkipRest}
                activeOpacity={0.85}
                style={[styles.stickyCtaBtn, { backgroundColor: colors.primary }]}
              >
                <AppText numberOfLines={1} style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                  Skip Rest · Start Set {activeExercise.sets.findIndex((s) => s.id === activeSet.id) + 1}
                </AppText>
                <ChevronRight size={17} color={colors.onPrimary} />
              </TouchableOpacity>
            ) : currentExerciseAllDone && nextIncompleteExercise && !allWorkoutSetsCompleted ? (
              <TouchableOpacity
                onPress={() => {
                  handleSkipRest();
                  handleSelectExercise(nextIncompleteExercise);
                }}
                activeOpacity={0.85}
                style={[styles.stickyCtaBtn, { backgroundColor: colors.primary }]}
              >
                <AppText numberOfLines={1} style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                  Skip Rest · Next: {nextIncompleteExercise.exercise_name}
                </AppText>
                <ChevronRight size={17} color={colors.onPrimary} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => {
                  handleSkipRest();
                  handleFinishWorkout();
                }}
                disabled={finishing}
                activeOpacity={0.85}
                style={[styles.stickyCtaBtn, { backgroundColor: colors.primary, opacity: finishing ? 0.6 : 1 }]}
              >
                <Check size={17} color={colors.onPrimary} />
                <AppText style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                  {finishing ? "Saving Workout..." : "Skip Rest · Finish Workout"}
                </AppText>
              </TouchableOpacity>
            )
          ) : activeSet ? (
            <TouchableOpacity
              onPress={handleSaveOrCompleteActiveSet}
              activeOpacity={0.85}
              style={[styles.stickyCtaBtn, { backgroundColor: colors.primary }]}
            >
              <Check size={17} color={colors.onPrimary} />
              <AppText style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                Complete Set {activeExercise.sets.findIndex((s) => s.id === activeSet.id) + 1} of {activeExercise.sets.length}
              </AppText>
            </TouchableOpacity>
          ) : currentExerciseAllDone && nextIncompleteExercise && !allWorkoutSetsCompleted ? (
            <TouchableOpacity
              onPress={() => handleSelectExercise(nextIncompleteExercise)}
              activeOpacity={0.85}
              style={[styles.stickyCtaBtn, { backgroundColor: colors.primary }]}
            >
              <AppText numberOfLines={1} style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                Next: {nextIncompleteExercise.exercise_name}
              </AppText>
              <ChevronRight size={17} color={colors.onPrimary} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={handleFinishWorkout}
              disabled={finishing}
              activeOpacity={0.85}
              style={[styles.stickyCtaBtn, { backgroundColor: colors.primary, opacity: finishing ? 0.6 : 1 }]}
            >
              <Check size={17} color={colors.onPrimary} />
              <AppText style={[styles.stickyCtaText, { color: colors.onPrimary }]}>
                {finishing ? "Saving Workout..." : "Finish Workout"}
              </AppText>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

      <BottomSheetModal
        visible={Boolean(swapTargetLocalId) || addExerciseOpen}
        onClose={() => {
          setSwapTargetLocalId(null);
          setAddExerciseOpen(false);
          setExerciseSearch("");
        }}
      >
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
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
              <X size={22} color={colors.textMuted} />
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
          <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
            {filteredCatalogue.map((item) => (
              <TouchableOpacity
                key={item.id}
                onPress={() => void handleSwapOrAddExercise(item)}
                style={[styles.catRow, { borderBottomColor: colors.borderSubtle }]}
              >
                <ExerciseThumbnail uri={item.image_url} size="md" alt={item.name} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <AppText numberOfLines={1} style={{ fontFamily: FONT_FAMILY.semibold, fontSize: 14, color: colors.text }}>
                    {item.name}
                  </AppText>
                  <AppText numberOfLines={1} style={{ fontSize: 12, color: colors.textMuted, textTransform: "capitalize" }}>
                    {item.primary_muscle} · {item.equipment}
                  </AppText>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </BottomSheetModal>

      <BottomSheetModal visible={headerMenuOpen} onClose={() => setHeaderMenuOpen(false)}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.sheetHeader}>
            <AppText style={[styles.sheetTitle, { color: colors.text }]}>Workout Options</AppText>
            <TouchableOpacity onPress={() => setHeaderMenuOpen(false)}>
              <X size={22} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            onPress={() => {
              setHeaderMenuOpen(false);
              setProgrammeOverviewOpen(true);
            }}
            style={[styles.menuRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <ListChecks size={16} color={colors.primaryText} />
            <AppText style={[styles.menuRowText, { color: colors.text }]}>Programme Overview</AppText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setHeaderMenuOpen(false);
              setAddExerciseOpen(true);
            }}
            style={[styles.menuRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <Plus size={16} color={colors.primaryText} />
            <AppText style={[styles.menuRowText, { color: colors.text }]}>Add Exercise</AppText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setHeaderMenuOpen(false);
              handleStartManualRest(activeExercise?.rest_seconds || 90);
            }}
            style={[styles.menuRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <Timer size={16} color={colors.primaryText} />
            <AppText style={[styles.menuRowText, { color: colors.text }]}>Start Rest Timer</AppText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleDiscardWorkout}
            style={[styles.menuRow, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
          >
            <Trash2 size={16} color={colors.destructive} />
            <AppText style={[styles.menuRowText, { color: colors.destructive }]}>Discard Workout</AppText>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      <BottomSheetModal visible={programmeOverviewOpen} onClose={() => setProgrammeOverviewOpen(false)}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.sheetHeader}>
            <AppText style={[styles.sheetTitle, { color: colors.text }]}>Programme Overview</AppText>
            <TouchableOpacity onPress={() => setProgrammeOverviewOpen(false)}>
              <X size={22} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ maxHeight: 340 }}>
            {(draft?.exercises || []).map((ex, idx) => {
              const doneCount = ex.sets.filter((s) => s.is_completed).length;
              const isSelected = activeExercise?.local_id === ex.local_id;
              const thumbUrl =
                ex.thumbnail_url ?? catalogue.find((c) => c.id === ex.exercise_id)?.image_url ?? null;
              return (
                <TouchableOpacity
                  key={ex.local_id}
                  onPress={() => {
                    setProgrammeOverviewOpen(false);
                    handleSelectExercise(ex);
                  }}
                  style={[
                    styles.catRow,
                    {
                      borderBottomColor: colors.borderSubtle,
                      minHeight: 64,
                      justifyContent: "space-between",
                    },
                  ]}
                >
                  <ExerciseThumbnail uri={thumbUrl} size="sm" alt={ex.exercise_name} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontFamily: FONT_FAMILY.semibold,
                        fontSize: 14,
                        color: isSelected ? colors.primaryText : colors.text,
                      }}
                    >
                      {idx + 1}. {ex.exercise_name}
                    </AppText>
                    <AppText style={{ fontSize: 12, color: colors.textMuted, fontVariant: ["tabular-nums"] }}>
                      {doneCount} / {ex.sets.length} sets completed
                    </AppText>
                  </View>
                  <ChevronRight size={16} color={isSelected ? colors.primaryText : colors.textMuted} />
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </BottomSheetModal>

      <BottomSheetModal visible={Boolean(exerciseMenuLocalId)} onClose={() => setExerciseMenuLocalId(null)}>
        {(() => {
          const targetEx = draft?.exercises.find((item) => item.local_id === exerciseMenuLocalId) || null;
          if (!targetEx) return <View />;
          const hasCompletedInEx = targetEx.sets.some((st) => st.is_completed);
          return (
            <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
              <View style={styles.sheetHeader}>
                <AppText numberOfLines={1} style={[styles.sheetTitle, { color: colors.text, flex: 1 }]}>
                  {targetEx.exercise_name}
                </AppText>
                <TouchableOpacity onPress={() => setExerciseMenuLocalId(null)}>
                  <X size={22} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              {activeSet && targetEx.local_id === activeExercise?.local_id ? (
                <TouchableOpacity
                  onPress={handleToggleWarmupActiveSet}
                  style={[styles.menuRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                >
                  <AppText style={[styles.menuRowText, { color: colors.text }]}>
                    {activeSet.set_type === "warmup" ? "Mark as Working Set" : "Mark as Warm-Up Set"}
                  </AppText>
                </TouchableOpacity>
              ) : null}
              {targetEx.sets.length > 1 ? (
                <TouchableOpacity
                  onPress={() => {
                    const idToTrim = targetEx.local_id;
                    const lastSet = targetEx.sets[targetEx.sets.length - 1];
                    setExerciseMenuLocalId(null);
                    const doTrim = () => {
                      updateDraft((prev) => ({
                        ...prev,
                        exercises: prev.exercises.map((item) =>
                          item.local_id !== idToTrim ? item : { ...item, sets: item.sets.slice(0, -1) }
                        ),
                      }));
                      if (lastSet && focusedSetId === lastSet.id) {
                        const nextInc = targetEx.sets.slice(0, -1).find((s) => !s.is_completed);
                        setFocusedSetId(nextInc ? nextInc.id : null);
                      }
                    };
                    if (lastSet?.is_completed) {
                      showAppAlert(
                        "Remove Last Set",
                        `Remove logged ${lastSet.set_type === "warmup" ? "Warm-Up Set" : `Set ${targetEx.sets.length}`} from ${targetEx.exercise_name}?`,
                        [
                          { text: "Keep", style: "cancel" },
                          { text: "Remove", style: "destructive", onPress: doTrim },
                        ]
                      );
                    } else {
                      doTrim();
                    }
                  }}
                  style={[styles.menuRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                >
                  <Trash2 size={16} color={colors.textSecondary} />
                  <AppText style={[styles.menuRowText, { color: colors.text }]}>Remove Last Set</AppText>
                </TouchableOpacity>
              ) : null}
              {(draft?.exercises.length ?? 0) > 1 ? (
                <TouchableOpacity
                  onPress={() => {
                    const idToRemove = targetEx.local_id;
                    const nameToRemove = targetEx.exercise_name;
                    setExerciseMenuLocalId(null);
                    const doRemove = () =>
                      updateDraft((prev) => ({
                        ...prev,
                        exercises: prev.exercises.filter((item) => item.local_id !== idToRemove),
                      }));
                    if (hasCompletedInEx) {
                      showAppAlert("Remove Exercise", `Remove "${nameToRemove}" and its logged sets?`, [
                        { text: "Keep", style: "cancel" },
                        { text: "Remove", style: "destructive", onPress: doRemove },
                      ]);
                    } else {
                      doRemove();
                    }
                  }}
                  style={[styles.menuRow, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
                >
                  <Trash2 size={16} color={colors.destructive} />
                  <AppText style={[styles.menuRowText, { color: colors.destructive }]}>Remove Exercise</AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        })()}
      </BottomSheetModal>
      <BottomSheetModal
        visible={Boolean(editingSetModal)}
        onClose={() => {
          setEditValidationError(null);
          setEditingSetModal(null);
        }}
      >
        {(() => {
          if (!editingSetModal || !draft) return <View />;
          const targetEx = draft.exercises.find((e) => e.local_id === editingSetModal.exerciseLocalId);
          if (!targetEx) return <View />;
          const exEquip =
            targetEx.equipment || catalogue.find((c) => c.id === targetEx.exercise_id)?.equipment || "";
          const isBw = exEquip === "bodyweight";
          const canDeleteSet = targetEx.sets.length > 1;
          const modalTitle =
            editingSetModal.setType === "warmup"
              ? "Edit Warm-Up Set"
              : `Edit Set ${editingSetModal.setIndex + 1}`;
          return (
            <View
              style={[
                styles.sheet,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.cardBorder,
                  paddingBottom: Math.max(insets.bottom, 16) + 8,
                },
              ]}
            >
              <View style={styles.sheetHeader}>
                <AppText style={[styles.sheetTitle, { color: colors.text }]}>{modalTitle}</AppText>
                <TouchableOpacity
                  onPress={() => {
                    setEditValidationError(null);
                    setEditingSetModal(null);
                  }}
                >
                  <X size={22} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" bounces={false} showsVerticalScrollIndicator={false}>
                <View style={{ gap: 12, paddingTop: 4 }}>
                  <View style={styles.inputPairRow}>
                    <View style={styles.inputCol}>
                      <AppText style={[styles.inputLabel, { color: colors.textMuted }]}>
                        {isBw ? "ADDED KG (OPT)" : "WEIGHT (KG)"}
                      </AppText>
                      <TextInput
                        value={editingSetModal.weight_kg}
                        onChangeText={(val) => handleUpdateEditModalField("weight", val)}
                        keyboardType="decimal-pad"
                        maxLength={6}
                        placeholder={isBw ? "Bodyweight" : "-"}
                        placeholderTextColor={colors.textMuted}
                        style={[
                          styles.focusInput,
                          {
                            backgroundColor: colors.surfaceSubtle,
                            borderColor:
                              editValidationError?.field === "weight"
                                ? colors.destructive
                                : colors.borderSubtle,
                            color: colors.text,
                          },
                        ]}
                      />
                      <View style={styles.nudgeRow}>
                        <TouchableOpacity
                          onPress={() => handleNudgeEditModalWeight(-2.5)}
                          activeOpacity={0.8}
                          style={[styles.nudgeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                        >
                          <AppText style={[styles.nudgeText, { color: colors.textSecondary }]}>−2.5</AppText>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleNudgeEditModalWeight(2.5)}
                          activeOpacity={0.8}
                          style={[styles.nudgeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                        >
                          <AppText style={[styles.nudgeText, { color: colors.primaryText }]}>+2.5</AppText>
                        </TouchableOpacity>
                      </View>
                    </View>
                    <View style={styles.inputCol}>
                      <AppText style={[styles.inputLabel, { color: colors.textMuted }]}>REPS</AppText>
                      <TextInput
                        value={editingSetModal.reps}
                        onChangeText={(val) => handleUpdateEditModalField("reps", val)}
                        keyboardType="number-pad"
                        maxLength={3}
                        placeholder="-"
                        placeholderTextColor={colors.textMuted}
                        style={[
                          styles.focusInput,
                          {
                            backgroundColor: colors.surfaceSubtle,
                            borderColor:
                              editValidationError?.field === "reps"
                                ? colors.destructive
                                : colors.borderSubtle,
                            color: colors.text,
                          },
                        ]}
                      />
                      <View style={styles.nudgeRow}>
                        <TouchableOpacity
                          onPress={() => handleNudgeEditModalReps(-1)}
                          activeOpacity={0.8}
                          style={[styles.nudgeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                        >
                          <AppText style={[styles.nudgeText, { color: colors.textSecondary }]}>−1</AppText>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleNudgeEditModalReps(1)}
                          activeOpacity={0.8}
                          style={[styles.nudgeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                        >
                          <AppText style={[styles.nudgeText, { color: colors.primaryText }]}>+1</AppText>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>

                  {editValidationError ? (
                    <AppText style={[styles.errorText, { color: colors.destructive }]}>
                      {editValidationError.message}
                    </AppText>
                  ) : null}

                  <TouchableOpacity
                    onPress={handleSaveEditSetModal}
                    activeOpacity={0.85}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  >
                    <Check size={16} color={colors.onPrimary} />
                    <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>Save Changes</AppText>
                  </TouchableOpacity>

                  <View style={styles.editModalActionRow}>
                    <TouchableOpacity
                      onPress={() => {
                        setEditValidationError(null);
                        setEditingSetModal(null);
                      }}
                      activeOpacity={0.8}
                      style={[
                        styles.secondaryBtn,
                        { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                      ]}
                    >
                      <AppText style={[styles.secondaryBtnText, { color: colors.text }]}>Cancel</AppText>
                    </TouchableOpacity>
                    {canDeleteSet ? (
                      <TouchableOpacity
                        onPress={handleDeleteCompletedSetFromModal}
                        activeOpacity={0.8}
                        style={[
                          styles.secondaryBtn,
                          { flex: 1, backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle },
                        ]}
                      >
                        <Trash2 size={15} color={colors.destructive} />
                        <AppText style={[styles.secondaryBtnText, { color: colors.destructive }]}>Delete Set</AppText>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              </ScrollView>
            </View>
          );
        })()}
      </BottomSheetModal>

      <ExerciseVisualModal
        visible={Boolean(visualPreview)}
        exercise={visualPreview}
        onClose={() => setVisualPreview(null)}
      />

    </View>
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
  restBannerWrap: { borderBottomWidth: 1 },
  restBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 8 },
  restTrack: { height: 2, width: "100%" },
  restTrackFill: { height: 2 },
  rowCenter: { flexDirection: "row", alignItems: "center", gap: 6 },
  restLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  restAction: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  restIconAction: { borderRadius: 8, borderWidth: 1, width: 28, height: 26, alignItems: "center", justifyContent: "center" },
  restActionText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  stepperWrap: { borderBottomWidth: 1 },
  stepperContent: { paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  stepperPill: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7, maxWidth: 185 },
  stepperDoneBadge: { width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  stepperNum: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, fontVariant: ["tabular-nums"] },
  stepperName: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5, flexShrink: 1 },
  scroll: { padding: 16, gap: 14 },
  exCard: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 12 },
  exHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  exTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  exSub: { fontSize: 12.5, marginTop: 2, fontVariant: ["tabular-nums"] },
  exHeaderActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  swapPill: { flexDirection: "row", alignItems: "center", gap: 5, height: 32, borderRadius: 9, borderWidth: 1, paddingHorizontal: 10 },
  swapPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  exIconBtn: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  cueBox: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  cueText: { fontSize: 12.5, lineHeight: 18 },
  watchFormChip: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  watchFormText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  collapsedSetRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  collapsedCheck: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  collapsedSetText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 13.5, fontVariant: ["tabular-nums"] },
  collapsedEditHint: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  focusCard: { borderRadius: 14, borderWidth: 1.5, padding: 14, gap: 12 },
  focusHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  currentSetBadge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  currentSetBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10.5, letterSpacing: 0.6, fontVariant: ["tabular-nums"] },
  deleteSetIconBtn: { width: 30, height: 30, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  restFocusCard: { borderRadius: 16, borderWidth: 1.5, padding: 16, gap: 12 },
  restFocusTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  restStatusPill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  restStatusPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10.5, letterSpacing: 0.6 },
  hideTimerPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  hideTimerText: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5 },
  restBigClock: { fontFamily: FONT_FAMILY.extrabold, fontSize: 48, lineHeight: 54, textAlign: "center", fontVariant: ["tabular-nums"] },
  restBigTrack: { height: 8, borderRadius: 4, width: "100%", overflow: "hidden" },
  restBigTrackFill: { height: 8, borderRadius: 4 },
  restUpNextText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13, textAlign: "center", fontVariant: ["tabular-nums"] },
  restFocusControls: { flexDirection: "row", gap: 8 },
  restControlBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, height: 40, borderRadius: 10, borderWidth: 1 },
  restControlText: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  editModalActionRow: { flexDirection: "row", gap: 10 },
  ghostRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  ghostText: { fontSize: 12.5, fontVariant: ["tabular-nums"] },
  useLastChip: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  useLastText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inputPairRow: { flexDirection: "row", gap: 12 },
  inputCol: { flex: 1, gap: 6 },
  inputLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10.5, letterSpacing: 0.6 },
  focusInput: { minHeight: 48, borderRadius: 12, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 0, textAlign: "center", textAlignVertical: "center", includeFontPadding: false, fontFamily: FONT_FAMILY.extrabold, fontSize: 18, fontVariant: ["tabular-nums"] },
  nudgeRow: { flexDirection: "row", gap: 8 },
  nudgeBtn: { flex: 1, height: 34, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  nudgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  errorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12.5 },
  upcomingSetRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  pendingCircle: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5 },
  upcomingSetTextCol: { flex: 1, minWidth: 0, gap: 1 },
  upcomingSetTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5, fontVariant: ["tabular-nums"] },
  upcomingSetMeta: { fontSize: 12, fontVariant: ["tabular-nums"] },
  exFooterDivider: { borderTopWidth: 1, paddingTop: 12, marginTop: 2 },
  exFooterRow: { flexDirection: "row", gap: 8 },
  addSetBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 10, borderWidth: 1, paddingVertical: 9 },
  noteToggleBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 10, borderWidth: 1, paddingVertical: 9 },
  smallBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  noteInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, textAlignVertical: "center", includeFontPadding: false },
  stickyCtaBar: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, paddingHorizontal: 16, paddingVertical: 12 },
  stickyCtaBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 50, borderRadius: 14, paddingHorizontal: 18 },
  stickyCtaText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15, flexShrink: 1 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12 },
  menuRowText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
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
  catRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, minHeight: 72, borderBottomWidth: 1, gap: 12 },
});
