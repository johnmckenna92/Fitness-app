import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  RefreshControl,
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
import { LogCardioClassModal } from "../../components/training/LogCardioClassModal";
import { TrainingSkeleton } from "../../components/training/TrainingSkeleton";
import { WorkoutShareModal } from "../../components/training/WorkoutShareModal";
import { AppText } from "../../components/ui/AppText";
import { ProfileAvatarButton } from "../../components/ui/ProfileAvatarButton";
import { PendingSyncPill } from "../../components/ui/PendingSyncPill";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { getIsDeviceOffline, useNetworkStatus } from "../../hooks/useNetworkStatus";
import {
  flushOfflineQueue,
  sanitiseUserFacingError,
  subscribeOfflineQueueChanges,
} from "../../services/offlineSyncEngine";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { getWorkoutsRange, toLocalHealthDateKey } from "../../services/localHealthStore";
import {
  type ActiveWorkoutDraft,
  getActiveWorkoutDraft,
  getLocalCompletedWorkouts,
} from "../../services/localWorkoutStore";
import { getUkTodayIsoDate } from "../../services/offlineStore";
import { getUnreadCount } from "../../services/notificationService";
import {
  deleteStandaloneRoutine,
  deleteWorkoutSession,
  fetchAccessibleExercisesForMobile,
  fetchUserTrainingOverview,
  fetchWorkoutSessionsPage,
  isValidExternalFormUrl,
  saveStandaloneRoutine,
  type SessionHistoryFilter,
  type StandaloneDayInput,
  type UserTrainingOverview,
} from "../../services/trainingService";
import { useAppStore } from "../../store/useAppStore";
import type { Exercise, HydratedWorkoutProgramme, WorkoutSessionSummary } from "../../types/training";
import { setIsIntentionalBackground } from "../_layout";

function formatProgrammeExercisePrescription(item: {
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  rest_seconds: number;
  exercise?: { equipment?: string | null } | null;
}): string {
  if (item.exercise?.equipment === "cardio" && item.rep_range_min === item.rep_range_max) {
    const mins = `${item.rep_range_min} min`;
    if (item.target_sets > 1) {
      return `${item.target_sets} × ${mins} · ${item.rest_seconds}s rest`;
    }
    return mins;
  }
  return `${item.target_sets}×${item.rep_range_min}–${item.rep_range_max} · ${item.rest_seconds}s`;
}

function formatUkSessionDate(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "-";
  const todayStr = getUkTodayIsoDate();
  if (isoDate === todayStr) return "Today";

  const [y, m, d] = todayStr.split("-").map(Number);
  const yesterdayUtc = new Date(Date.UTC(y, m - 1, d - 1));
  const yesterdayStr = yesterdayUtc.toISOString().slice(0, 10);
  if (isoDate === yesterdayStr) return "Yesterday";

  const [sy, sm, sd] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(sy, sm - 1, sd, 12, 0, 0));
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
}

export default function TrainingHubScreen() {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const { isOffline } = useNetworkStatus();
  const { isActiveTrainerLinked, hasProAccess } = useEntitlements();

  const userId = profile?.id;
  const coachName = profile?.trainer?.full_name?.trim() || "Your Coach";

  const [overview, setOverview] = useState<UserTrainingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedDayIdx, setSelectedDayIdx] = useState(0);
  const [expandedExerciseIds, setExpandedExerciseIds] = useState<Record<string, boolean>>({});
  const [visualPreview, setVisualPreview] = useState<ExerciseVisualPreviewTarget | null>(null);
  const [showCoachHistory, setShowCoachHistory] = useState(false);
  const [activeDraft, setActiveDraft] = useState<ActiveWorkoutDraft | null>(null);
  const [selectedSession, setSelectedSession] = useState<{
    id: string;
    clientOfflineId: string | null;
    isPendingSync: boolean;
    isWearable: boolean;
    title: string;
    date: string;
    dateLabel: string;
    sessionType: string;
    durationMinutes: number;
    estimatedKcal: number | null;
    rpe: number | null;
    setsCount: number;
    workingSetsCount: number;
    totalVolumeKg: number;
    pbCount: number;
    exercisesCount: number;
  } | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);
  const [wearableWorkouts, setWearableWorkouts] = useState<
    { id: string; title: string; date: string; durationMins: number; activeKcal: number | null; source: "health_connect" | "manual" }[]
  >([]);

  // Recent Sessions filter & pagination state
  const [sessionFilter, setSessionFilter] = useState<SessionHistoryFilter | "wearable">("all");
  const [extraAllCloudSessions, setExtraAllCloudSessions] = useState<WorkoutSessionSummary[]>([]);
  const [hasMoreAllCloud, setHasMoreAllCloud] = useState(false);
  const [filteredCloudSessions, setFilteredCloudSessions] = useState<WorkoutSessionSummary[]>([]);
  const [hasMoreFilteredCloud, setHasMoreFilteredCloud] = useState(false);
  const [loadingFilterPage, setLoadingFilterPage] = useState(false);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const [wearablePageLimit, setWearablePageLimit] = useState(10);

  // Class & Conditioning modal state
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [shareSession, setShareSession] = useState<{
    title: string;
    dateLabel: string;
    sessionType: string;
    durationMinutes: number;
    estimatedKcal?: number | null;
    rpe?: number | null;
    setsCount?: number;
    workingSetsCount?: number;
    totalVolumeKg?: number;
    pbCount?: number;
    exercisesCount?: number;
  } | null>(null);

  // Standalone routine builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingRoutineId, setEditingRoutineId] = useState<string | undefined>(undefined);
  const [routineTitle, setRoutineTitle] = useState("");
  const [routineDays, setRoutineDays] = useState<StandaloneDayInput[]>([
    { title: "Day 1", exercises: [] },
  ]);
  const [activeBuilderDayIdx, setActiveBuilderDayIdx] = useState(0);
  const [exerciseLibrary, setExerciseLibrary] = useState<Exercise[]>([]);
  const [exerciseSearch, setExerciseSearch] = useState("");
  const [showPicker, setShowPicker] = useState(false);
  const [savingRoutine, setSavingRoutine] = useState(false);

  const loadData = useCallback(async () => {
    if (!userId) return;
    setErrorMsg(null);
    try {
      const [res, draftRes] = await Promise.all([
        fetchUserTrainingOverview(userId, isActiveTrainerLinked),
        getActiveWorkoutDraft(userId).catch(() => null),
      ]);
      setOverview(res);
      setExtraAllCloudSessions([]);
      setHasMoreAllCloud(Boolean(res.hasMoreSessions));
      setActiveDraft(draftRes);
    } catch (err: unknown) {
      setErrorMsg(sanitiseUserFacingError(err, "Could not load your training programmes."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }

    // Decouple non-critical badge & wearable queries from the skeleton gate
    void getIsDeviceOffline().then((offline) => {
      if (offline) return;
      return getUnreadCount(userId)
        .then((unread) => {
          useAppStore.getState().setUnreadNotificationCount(unread);
        })
        .catch(() => {});
    });

    void getWorkoutsRange(userId, 90)
      .then((hcWorkouts) => {
        setWearableWorkouts(
          hcWorkouts.map((w) => ({
            id: w.id,
            title: w.title,
            date: toLocalHealthDateKey(w.start_time),
            durationMins: w.duration_minutes,
            activeKcal: w.active_kcal,
            source: w.source,
          }))
        );
      })
      .catch(() => {});
  }, [userId, isActiveTrainerLinked]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData])
  );

  // Reconcile pending sync status in React state as soon as flushOfflineQueue finishes
  useEffect(() => {
    if (!userId) return;
    const unsub = subscribeOfflineQueueChanges(() => {
      void getLocalCompletedWorkouts(userId).then((localRows) => {
        const localByOfflineId = new Map<string, WorkoutSessionSummary>();
        for (const r of localRows) {
          if (r.client_offline_id) localByOfflineId.set(r.client_offline_id, r);
          if (r.id) localByOfflineId.set(r.id, r);
        }
        const reconcile = (list: WorkoutSessionSummary[]) =>
          list.map((s) => {
            if (!s.is_pending_sync) return s;
            const match =
              (s.client_offline_id ? localByOfflineId.get(s.client_offline_id) : undefined) ||
              localByOfflineId.get(s.id);
            if (match && !match.is_pending_sync) {
              return { ...s, id: match.id, is_pending_sync: false };
            }
            return s;
          });
        setOverview((prev) =>
          prev ? { ...prev, recentSessions: reconcile(prev.recentSessions) } : prev
        );
        setFilteredCloudSessions((prev) => reconcile(prev));
      });
    });
    return unsub;
  }, [userId]);

  const activeProgramme: HydratedWorkoutProgramme | null = isActiveTrainerLinked
    ? overview?.activeCoachProgramme || overview?.standaloneProgrammes?.[0] || null
    : overview?.standaloneProgrammes?.[0] || overview?.historicalCoachProgrammes?.[0] || null;

  const isViewingCoachAssigned = Boolean(activeProgramme && activeProgramme.trainer_id !== null);
  const standaloneCount = overview?.standaloneProgrammes.length ?? 0;
  const canCreateStandaloneRoutine =
    !isActiveTrainerLinked && (hasProAccess || standaloneCount < 1);

  const handleOpenFormVideo = async (url: string | null | undefined) => {
    if (!isValidExternalFormUrl(url) || !url) return;
    setIsIntentionalBackground(true);
    await WebBrowser.openBrowserAsync(url);
  };

  const openRoutineBuilder = async (existing?: HydratedWorkoutProgramme) => {
    if (!existing && !canCreateStandaloneRoutine) {
      router.push("/subscription" as any);
      return;
    }
    setEditingRoutineId(existing?.id);
    setRoutineTitle(existing?.title || "");
    setRoutineDays(
      existing && existing.days.length > 0
        ? existing.days.map((d) => ({
            title: d.title,
            exercises: d.exercises.map((ex) => ({
              exercise_id: ex.exercise_id,
              target_sets: ex.target_sets,
              rep_range_min: ex.rep_range_min,
              rep_range_max: ex.rep_range_max,
              rest_seconds: ex.rest_seconds,
              superset_group: ex.superset_group,
            })),
          }))
        : [{ title: "Day 1", exercises: [] }]
    );
    setActiveBuilderDayIdx(0);
    setShowPicker(false);
    setBuilderOpen(true);

    if (exerciseLibrary.length === 0) {
      try {
        const exs = await fetchAccessibleExercisesForMobile();
        setExerciseLibrary(exs);
      } catch {
        setErrorMsg("Could not load exercise library.");
      }
    }
  };

  const handleSaveRoutine = async () => {
    if (!userId || !routineTitle.trim() || savingRoutine) return;
    setSavingRoutine(true);
    try {
      await saveStandaloneRoutine({
        userId,
        programmeId: editingRoutineId,
        title: routineTitle,
        days: routineDays,
      });
      setBuilderOpen(false);
      triggerSaveTick();
      await loadData();
    } catch {
      setErrorMsg("Could not save routine.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const handleDeleteRoutine = (prog: HydratedWorkoutProgramme) => {
    if (!userId) return;
    showAppAlert("Delete Routine", `Remove "${prog.title}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await deleteStandaloneRoutine(userId, prog.id);
              triggerSaveTick();
              await loadData();
            } catch {
              setErrorMsg("Could not delete routine.");
            }
          })();
        },
      },
    ]);
  };

  const selectedDay = activeProgramme?.days[selectedDayIdx] || activeProgramme?.days[0] || null;
  const filteredExercises = exerciseLibrary.filter((ex) => {
    const q = exerciseSearch.trim().toLowerCase();
    if (!q) return true;
    return ex.name.toLowerCase().includes(q) || ex.primary_muscle.toLowerCase().includes(q);
  });

  const handleSelectSessionFilter = async (
    nextFilter: SessionHistoryFilter | "wearable"
  ) => {
    setSessionFilter(nextFilter);
    if (nextFilter === "wearable") {
      setWearablePageLimit(10);
      return;
    }
    if (nextFilter === "all" || !userId) return;
    if (await getIsDeviceOffline()) return;

    setLoadingFilterPage(true);
    try {
      const { sessions, hasMore } = await fetchWorkoutSessionsPage({
        userId,
        offset: 0,
        limit: 10,
        filter: nextFilter,
      });
      setFilteredCloudSessions(sessions);
      setHasMoreFilteredCloud(hasMore);
    } catch {
      // Offline / transient error falls back gracefully to local cache filtering
    } finally {
      setLoadingFilterPage(false);
    }
  };

  const allCloudCount = useMemo(() => {
    const base = (overview?.recentSessions ?? []).filter((s) => !s.is_pending_sync);
    const seen = new Set(base.map((s) => s.id));
    let count = base.length;
    for (const s of extraAllCloudSessions) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        count += 1;
      }
    }
    return count;
  }, [overview?.recentSessions, extraAllCloudSessions]);

  const handleLoadMoreSessions = async () => {
    if (!userId || loadingMoreSessions) return;
    if (sessionFilter === "wearable") {
      setWearablePageLimit((prev) => prev + 10);
      return;
    }
    if (await getIsDeviceOffline()) return;

    setLoadingMoreSessions(true);
    try {
      if (sessionFilter === "all") {
        const { sessions, hasMore } = await fetchWorkoutSessionsPage({
          userId,
          offset: allCloudCount,
          limit: 10,
          filter: "all",
        });
        setExtraAllCloudSessions((prev) => {
          const existingIds = new Set([
            ...(overview?.recentSessions ?? []).map((x) => x.id),
            ...prev.map((x) => x.id),
          ]);
          return [...prev, ...sessions.filter((x) => !existingIds.has(x.id))];
        });
        setHasMoreAllCloud(hasMore);
      } else {
        const { sessions, hasMore } = await fetchWorkoutSessionsPage({
          userId,
          offset: filteredCloudSessions.length,
          limit: 10,
          filter: sessionFilter,
        });
        setFilteredCloudSessions((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          return [...prev, ...sessions.filter((x) => !existingIds.has(x.id))];
        });
        setHasMoreFilteredCloud(hasMore);
      }
    } catch {
      // Keep current list on transient error
    } finally {
      setLoadingMoreSessions(false);
    }
  };

  const unifiedRecentSessions = useMemo(() => {
    const mapSummary = (s: WorkoutSessionSummary) => ({
      id: s.id,
      clientOfflineId: s.client_offline_id ?? null,
      title: s.title,
      date: s.session_date,
      sessionType: s.session_type || "resistance",
      durationMinutes: s.duration_seconds ? Math.max(1, Math.round(s.duration_seconds / 60)) : 0,
      estimatedKcal: s.estimated_kcal ?? null,
      rpe: s.rpe ?? null,
      isPendingSync: Boolean(s.is_pending_sync),
      isWearable: false,
      localSource: null as "health_connect" | "manual" | null,
      setsCount: s.sets_count ?? 0,
      workingSetsCount: s.working_sets_count ?? s.sets_count ?? 0,
      totalVolumeKg: s.total_volume_kg ?? 0,
      pbCount: s.pb_count ?? 0,
      exercisesCount: s.exercises_count ?? 0,
    });

    const mapWearable = (w: {
      id: string;
      title: string;
      date: string;
      durationMins: number;
      activeKcal: number | null;
      source: "health_connect" | "manual";
    }) => ({
      id: w.id,
      clientOfflineId: null,
      title: w.title,
      date: w.date,
      sessionType: w.source === "manual" ? "local_manual" : "wearable",
      durationMinutes: w.durationMins,
      estimatedKcal: w.activeKcal,
      rpe: null,
      isPendingSync: false,
      isWearable: true,
      localSource: w.source,
      setsCount: 0,
      workingSetsCount: 0,
      totalVolumeKg: 0,
      pbCount: 0,
      exercisesCount: 0,
    });

    if (sessionFilter === "wearable") {
      return wearableWorkouts
        .map(mapWearable)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, wearablePageLimit);
    }

    if (sessionFilter === "strength" || sessionFilter === "cardio_classes") {
      const matchesFilter = (s: WorkoutSessionSummary) => {
        const st = s.session_type || "resistance";
        return sessionFilter === "strength"
          ? st === "resistance"
          : st === "cardio" || st === "class_conditioning";
      };

      const pendingFromOverview = (overview?.recentSessions ?? []).filter(
        (s) => s.is_pending_sync && matchesFilter(s)
      );
      const baseCloud =
        filteredCloudSessions.length > 0
          ? filteredCloudSessions
          : (overview?.recentSessions ?? []).filter(
              (s) => !s.is_pending_sync && matchesFilter(s)
            );

      const seenIds = new Set<string>();
      const seenOfflineIds = new Set<string>();
      const combined: ReturnType<typeof mapSummary>[] = [];

      for (const s of [...pendingFromOverview, ...baseCloud]) {
        if (seenIds.has(s.id)) continue;
        if (s.client_offline_id && seenOfflineIds.has(s.client_offline_id)) continue;
        seenIds.add(s.id);
        if (s.client_offline_id) seenOfflineIds.add(s.client_offline_id);
        combined.push(mapSummary(s));
      }

      return combined.sort((a, b) => b.date.localeCompare(a.date));
    }

    const seenIds = new Set<string>();
    const seenOfflineIds = new Set<string>();
    const cloudAndLocal: ReturnType<typeof mapSummary>[] = [];
    for (const s of [...(overview?.recentSessions ?? []), ...extraAllCloudSessions]) {
      if (seenIds.has(s.id)) continue;
      if (s.client_offline_id && seenOfflineIds.has(s.client_offline_id)) continue;
      seenIds.add(s.id);
      if (s.client_offline_id) seenOfflineIds.add(s.client_offline_id);
      cloudAndLocal.push(mapSummary(s));
    }

    const existingKeys = new Set(
      cloudAndLocal.map((s) => `${s.date}:${s.title.toLowerCase().slice(0, 12)}`)
    );
    const hcFiltered = wearableWorkouts
      .filter((w) => !existingKeys.has(`${w.date}:${w.title.toLowerCase().slice(0, 12)}`))
      .map(mapWearable);

    return [...cloudAndLocal, ...hcFiltered].sort((a, b) => b.date.localeCompare(a.date));
  }, [
    sessionFilter,
    overview?.recentSessions,
    extraAllCloudSessions,
    filteredCloudSessions,
    wearableWorkouts,
    wearablePageLimit,
  ]);

  const showLoadMoreSessions = useMemo(() => {
    if (sessionFilter === "wearable") return wearableWorkouts.length > wearablePageLimit;
    if (sessionFilter === "all") return hasMoreAllCloud;
    return hasMoreFilteredCloud;
  }, [sessionFilter, wearableWorkouts.length, wearablePageLimit, hasMoreAllCloud, hasMoreFilteredCloud]);

  return (
    <View style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <View style={{ flex: 1 }}>
          <AppText style={[styles.headerSubtitle, { color: colors.primaryText }]}>TRAINING</AppText>
          <AppText style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
            Your Programme
          </AppText>
        </View>
        <ProfileAvatarButton />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 132 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void (async () => {
                if (userId) {
                  await flushOfflineQueue(userId);
                }
                await loadData();
              })();
            }}
            tintColor={colors.primary}
          />
        }
      >
        <PendingSyncPill userId={userId} />
        {isOffline && (
          <OfflineNoticeBanner
            title="You're offline"
            message={
              activeProgramme || (overview?.recentSessions?.length ?? 0) > 0
                ? "Showing your saved programmes and sessions. Completed workouts will sync automatically when you reconnect."
                : "No cached training programme yet. Connect to load your programme, or log a workout offline."
            }
          />
        )}
        {activeDraft ? (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push("/workout/live?resume=1" as any)}
            style={[styles.banner, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}
          >
            <View style={{ flex: 1 }}>
              <AppText style={{ fontFamily: FONT_FAMILY.extrabold, fontSize: 12.5, color: colors.primaryText }}>
                WORKOUT IN PROGRESS
              </AppText>
              <AppText style={{ fontSize: 12, color: colors.text }}>
                Resume {activeDraft.title}
              </AppText>
            </View>
            <Ionicons name="play-circle" size={22} color={colors.primaryText} />
          </TouchableOpacity>
        ) : null}
        {errorMsg ? (
          <View style={[styles.banner, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}>
            <AppText style={{ color: colors.destructive, fontSize: 13 }}>{errorMsg}</AppText>
          </View>
        ) : null}
        {loading ? (
          <TrainingSkeleton />
        ) : !activeProgramme ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, alignItems: "center", paddingVertical: 32 }]}>
            <Ionicons name="barbell-outline" size={34} color={colors.primary} />
            <AppText style={[styles.emptyTitle, { color: colors.text }]}>
              {isActiveTrainerLinked ? "No Programme Assigned Yet" : "Build Your First Routine"}
            </AppText>
            <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
              {isActiveTrainerLinked
                ? `${coachName} has not assigned a training programme yet. It will appear here automatically once ready.`
                : "Create a structured training split with sets, rep ranges, and rest timers."}
            </AppText>
            {!isActiveTrainerLinked && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void openRoutineBuilder()}
                style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 14 }]}
              >
                <Ionicons name="add" size={18} color={colors.onPrimary} />
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>New Routine</AppText>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
              <View style={{ flex: 1 }}>
                {isViewingCoachAssigned && (
                  <View style={[styles.badge, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <AppText style={[styles.badgeText, { color: colors.primaryText }]}>
                      {isActiveTrainerLinked ? `Assigned by ${coachName}` : "Saved Coach Programme"}
                    </AppText>
                  </View>
                )}
                <AppText style={[styles.progTitle, { color: colors.text }]}>{activeProgramme.title}</AppText>
                {activeProgramme.description ? (
                  <AppText style={[styles.progDesc, { color: colors.textSecondary }]}>
                    {activeProgramme.description}
                  </AppText>
                ) : null}
              </View>
              {!isActiveTrainerLinked && activeProgramme.trainer_id === null && (
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => void openRoutineBuilder(activeProgramme)}
                    style={[styles.iconActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    accessibilityLabel="Edit Routine"
                  >
                    <Ionicons name="pencil-outline" size={16} color={colors.text} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleDeleteRoutine(activeProgramme)}
                    style={[styles.iconActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                    accessibilityLabel="Delete Routine"
                  >
                    <Ionicons name="trash-outline" size={16} color={colors.destructive} />
                  </TouchableOpacity>
                </View>
              )}
            </View>
            {activeProgramme.days.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 12 }}>
                {activeProgramme.days.map((d, idx) => {
                  const active = idx === selectedDayIdx;
                  return (
                    <TouchableOpacity
                      key={d.id}
                      activeOpacity={0.8}
                      onPress={() => {
                        setSelectedDayIdx(idx);
                      }}
                      style={[
                        styles.dayChip,
                        {
                          backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                          borderColor: active ? colors.primary : colors.borderSubtle,
                        },
                      ]}
                    >
                      <AppText style={[styles.dayChipText, { color: active ? colors.onPrimary : colors.text }]}>
                        {d.title}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {selectedDay && (
              <View style={{ gap: 8 }}>
                {selectedDay.exercises.length === 0 ? (
                  <AppText style={{ color: colors.textMuted, fontSize: 13, paddingVertical: 12 }}>
                    No exercises prescribed for this day.
                  </AppText>
                ) : (
                  selectedDay.exercises.map((item) => {
                    const cue = item.coach_cue_override || item.exercise?.coach_cue;
                    const formUrl = item.exercise?.external_form_url;
                    const hasExtra = Boolean(cue || isValidExternalFormUrl(formUrl));
                    const isExpanded = Boolean(expandedExerciseIds[item.id]);
                    return (
                      <TouchableOpacity
                        key={item.id}
                        activeOpacity={hasExtra ? 0.75 : 1}
                        disabled={!hasExtra}
                        onPress={() =>
                          setExpandedExerciseIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        style={[styles.exerciseRowCompact, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                          <ExerciseThumbnail
                            uri={item.exercise?.image_url}
                            size="sm"
                            alt={item.exercise?.name || "Exercise"}
                            onPress={() =>
                              setVisualPreview({
                                name: item.exercise?.name || "Exercise",
                                primaryMuscle: item.exercise?.primary_muscle,
                                equipment: item.exercise?.equipment,
                                imageUrl: item.exercise?.image_url,
                                coachCue: cue,
                                externalFormUrl: formUrl,
                              })
                            }
                          />
                          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                            <AppText numberOfLines={1} style={[styles.exerciseName, { color: colors.text }]}>
                              {item.superset_group ? `${item.superset_group} · ` : ""}
                              {item.exercise?.name || "Exercise"}
                            </AppText>
                            <AppText style={[styles.exerciseMeta, { color: colors.primaryText, fontVariant: ["tabular-nums"] }]}>
                              {formatProgrammeExercisePrescription(item)}
                            </AppText>
                          </View>
                          {hasExtra ? (
                            <Ionicons
                              name={isExpanded ? "chevron-up" : "chevron-down"}
                              size={16}
                              color={colors.textMuted}
                            />
                          ) : null}
                        </View>
                        {isExpanded && cue ? (
                          <AppText style={[styles.exerciseCue, { color: colors.textSecondary, marginTop: 8 }]}>{cue}</AppText>
                        ) : null}
                        {isExpanded && isValidExternalFormUrl(formUrl) && (
                          <TouchableOpacity
                            onPress={() => void handleOpenFormVideo(formUrl)}
                            style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 }}
                          >
                            <Ionicons name="play-circle-outline" size={14} color={colors.primary} />
                            <AppText style={{ fontSize: 12, fontFamily: FONT_FAMILY.semibold, color: colors.primaryText }}>
                              Watch Form Guide
                            </AppText>
                          </TouchableOpacity>
                        )}
                      </TouchableOpacity>
                    );
                  })
                )}

                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() =>
                    router.push(
                      `/workout/live?programmeId=${activeProgramme.id}&dayId=${selectedDay.id}` as any
                    )
                  }
                  style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 6 }]}
                >
                  <Ionicons name="play" size={16} color={colors.onPrimary} />
                  <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                    Start Workout
                  </AppText>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.sectionTitle, { color: colors.text }]}>Cardio &amp; Classes</AppText>
              <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                Log runs, cycling, studio classes, or conditioning.
              </AppText>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setClassModalOpen(true)}
              style={[styles.secondaryBtn, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
            >
              <AppText style={{ fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.primaryText }}>
                Log Activity
              </AppText>
            </TouchableOpacity>
          </View>
        </View>
        {!isActiveTrainerLinked && standaloneCount > 0 && (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <AppText style={[styles.sectionTitle, { color: colors.text }]}>My Routines</AppText>
                <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                  {hasProAccess
                    ? "Create unlimited self-built routines."
                    : `Free plan includes 1 self-built routine (${standaloneCount}/1 used).`}
                </AppText>
              </View>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void openRoutineBuilder()}
                style={[styles.secondaryBtn, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
              >
                <AppText style={{ fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.primaryText }}>
                  {canCreateStandaloneRoutine ? "New Routine" : "Unlock Unlimited"}
                </AppText>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {(overview?.historicalCoachProgrammes?.length ?? 0) > 0 && (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <TouchableOpacity
              onPress={() => setShowCoachHistory((prev) => !prev)}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <AppText style={[styles.sectionTitle, { color: colors.text }]}>
                Previous Coach Programmes ({overview?.historicalCoachProgrammes.length})
              </AppText>
              <Ionicons
                name={showCoachHistory ? "chevron-up" : "chevron-down"}
                size={18}
                color={colors.textMuted}
              />
            </TouchableOpacity>
            {showCoachHistory && (
              <View style={{ gap: 8, marginTop: 10 }}>
                {overview?.historicalCoachProgrammes.map((hist) => (
                  <View
                    key={hist.id}
                    style={[styles.exerciseRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <AppText style={{ fontFamily: FONT_FAMILY.bold, fontSize: 13.5, color: colors.text }}>
                      {hist.title}
                    </AppText>
                    <AppText style={{ fontSize: 12, color: colors.textSecondary, fontVariant: ["tabular-nums"] }}>
                      {hist.days.length} {hist.days.length === 1 ? "day" : "days"} / week · Read-only history
                    </AppText>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionTitle, { color: colors.text, marginBottom: 10 }]}>Recent Sessions</AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, marginBottom: 12 }}
          >
            {(
              [
                { key: "all", label: "All" },
                { key: "strength", label: "Strength" },
                { key: "cardio_classes", label: "Cardio & Classes" },
                { key: "wearable", label: "Wearable" },
              ] as const
            ).map((f) => {
              const active = sessionFilter === f.key;
              return (
                <TouchableOpacity
                  key={f.key}
                  activeOpacity={0.8}
                  onPress={() => void handleSelectSessionFilter(f.key)}
                  style={[
                    styles.dayChip,
                    {
                      backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText
                    style={[
                      styles.dayChipText,
                      { color: active ? colors.onPrimary : colors.text },
                    ]}
                  >
                    {f.label}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          {loadingFilterPage ? (
            <AppText style={{ fontSize: 13, color: colors.textSecondary, paddingVertical: 8 }}>
              Loading sessions...
            </AppText>
          ) : unifiedRecentSessions.length === 0 ? (
            <AppText style={{ fontSize: 13, color: colors.textSecondary }}>
              {sessionFilter === "strength"
                ? "No strength sessions logged yet."
                : sessionFilter === "cardio_classes"
                ? "No cardio or class sessions logged yet."
                : sessionFilter === "wearable"
                ? "No Health Connect workouts synced on this device yet."
                : "Completed workouts will appear here once you log your first session."}
            </AppText>
          ) : (
            <View style={{ gap: 8 }}>
              {unifiedRecentSessions.map((sess) => {
                const typeBadge = sess.isWearable
                  ? sess.localSource === "manual"
                    ? "Local Log"
                    : "Wearable · On-device"
                  : sess.sessionType === "class_conditioning"
                  ? "Class"
                  : sess.sessionType === "cardio"
                  ? "Cardio"
                  : "Resistance";
                return (
                  <TouchableOpacity
                    key={sess.id}
                    activeOpacity={0.8}
                    onPress={() =>
                      setSelectedSession({
                        id: sess.id,
                        clientOfflineId: sess.clientOfflineId,
                        isPendingSync: sess.isPendingSync,
                        isWearable: sess.isWearable,
                        title: sess.title,
                        date: sess.date,
                        dateLabel: formatUkSessionDate(sess.date),
                        sessionType: sess.sessionType,
                        durationMinutes: sess.durationMinutes || 45,
                        estimatedKcal: sess.estimatedKcal,
                        rpe: sess.rpe,
                        setsCount: sess.setsCount,
                        workingSetsCount: sess.workingSetsCount,
                        totalVolumeKg: sess.totalVolumeKg,
                        pbCount: sess.pbCount,
                        exercisesCount: sess.exercisesCount,
                      })
                    }
                    style={[styles.exerciseRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <AppText numberOfLines={1} style={{ fontFamily: FONT_FAMILY.bold, fontSize: 13.5, color: colors.text, flex: 1 }}>
                        {sess.title}
                      </AppText>
                      <View style={[styles.badge, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, marginBottom: 0 }]}>
                        <AppText style={[styles.badgeText, { color: colors.primaryText }]}>{typeBadge}</AppText>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <AppText style={{ fontSize: 12, color: colors.textSecondary, fontVariant: ["tabular-nums"] }}>
                        {sess.durationMinutes > 0 ? `${sess.durationMinutes} min` : "Logged"}
                        {sess.sessionType === "resistance" && sess.workingSetsCount > 0 ? ` · ${sess.workingSetsCount} sets` : ""}
                        {sess.sessionType === "resistance" && sess.workingSetsCount > 0 && sess.totalVolumeKg > 0
                          ? ` · ${Math.round(sess.totalVolumeKg).toLocaleString("en-GB")} kg`
                          : ""}
                        {sess.estimatedKcal ? ` · ${sess.estimatedKcal} kcal` : ""}
                        {sess.rpe ? ` · RPE ${sess.rpe.toFixed(1)}` : ""}
                        {sess.isPendingSync ? " · Saved on device" : ""}
                      </AppText>
                      <AppText style={{ fontSize: 12, color: colors.textMuted, fontVariant: ["tabular-nums"] }}>
                        {formatUkSessionDate(sess.date)}
                      </AppText>
                    </View>
                  </TouchableOpacity>
                );
              })}
              {showLoadMoreSessions ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={loadingMoreSessions}
                  onPress={() => void handleLoadMoreSessions()}
                  style={[
                    styles.secondaryBtn,
                    {
                      borderColor: colors.borderSubtle,
                      backgroundColor: colors.surfaceSubtle,
                      alignItems: "center",
                      marginTop: 4,
                    },
                  ]}
                >
                  <AppText style={{ fontSize: 12.5, fontFamily: FONT_FAMILY.bold, color: colors.text }}>
                    {loadingMoreSessions ? "Loading..." : "Show more"}
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </View>
      </ScrollView>
      <BottomSheetModal visible={builderOpen} onClose={() => setBuilderOpen(false)}>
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
            <AppText style={[styles.sectionTitle, { color: colors.text }]}>
              {editingRoutineId ? "Edit Routine" : "New Routine"}
            </AppText>
            <TouchableOpacity
              onPress={() => setBuilderOpen(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Close routine builder"
            >
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <TextInput
            value={routineTitle}
            onChangeText={setRoutineTitle}
            maxLength={120}
            placeholder="Routine Title (e.g. Full Body 3x)"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
          />

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {routineDays.map((d, idx) => (
                <TouchableOpacity
                  key={idx}
                  onPress={() => setActiveBuilderDayIdx(idx)}
                  style={[
                    styles.dayChip,
                    {
                      backgroundColor: idx === activeBuilderDayIdx ? colors.primary : colors.surfaceSubtle,
                      borderColor: idx === activeBuilderDayIdx ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText style={[styles.dayChipText, { color: idx === activeBuilderDayIdx ? colors.onPrimary : colors.text }]}>
                    {d.title}
                  </AppText>
                </TouchableOpacity>
              ))}
              {routineDays.length < 7 && (
                <TouchableOpacity
                  onPress={() => {
                    const nextIdx = routineDays.length;
                    setRoutineDays((prev) => [...prev, { title: `Day ${nextIdx + 1}`, exercises: [] }]);
                    setActiveBuilderDayIdx(nextIdx);
                  }}
                  style={[styles.dayChip, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
                >
                  <AppText style={[styles.dayChipText, { color: colors.primaryText }]}>+ Day</AppText>
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>
          {showPicker ? (
            <View style={{ marginTop: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <AppText style={{ fontSize: 12, fontFamily: FONT_FAMILY.extrabold, color: colors.textSecondary, letterSpacing: 0.5 }}>
                  CHOOSE EXERCISE
                </AppText>
                <TouchableOpacity
                  onPress={() => {
                    setShowPicker(false);
                    setExerciseSearch("");
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <AppText style={{ fontSize: 13, fontFamily: FONT_FAMILY.bold, color: colors.primaryText }}>
                    Cancel
                  </AppText>
                </TouchableOpacity>
              </View>
              <TextInput
                value={exerciseSearch}
                onChangeText={setExerciseSearch}
                maxLength={60}
                placeholder="Search UK exercises..."
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text, marginBottom: 8 }]}
              />
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 320 }}>
                {filteredExercises.slice(0, 40).map((ex) => (
                  <TouchableOpacity
                    key={ex.id}
                    onPress={() => {
                      setRoutineDays((prev) =>
                        prev.map((d, i) =>
                          i !== activeBuilderDayIdx
                            ? d
                            : {
                                ...d,
                                exercises: [
                                  ...d.exercises,
                                  { exercise_id: ex.id, target_sets: 3, rep_range_min: 8, rep_range_max: 12, rest_seconds: 90 },
                                ],
                              }
                        )
                      );
                      setShowPicker(false);
                      setExerciseSearch("");
                    }}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle }}
                  >
                    <ExerciseThumbnail uri={ex.image_url} size="sm" alt={ex.name} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <AppText numberOfLines={1} style={{ fontSize: 13.5, fontFamily: FONT_FAMILY.semibold, color: colors.text }}>{ex.name}</AppText>
                      <AppText numberOfLines={1} style={{ fontSize: 11.5, color: colors.textMuted, textTransform: "capitalize" }}>{ex.primary_muscle} · {ex.equipment}</AppText>
                    </View>
                    <Ionicons name="add-circle-outline" size={20} color={colors.primaryText} />
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          ) : (
            <View style={{ marginTop: 12, gap: 8 }}>
              <TouchableOpacity
                onPress={() => setShowPicker(true)}
                style={[styles.secondaryBtn, { borderColor: colors.primary, backgroundColor: colors.primarySoft, alignSelf: "flex-start", minHeight: 40, justifyContent: "center" }]}
              >
                <AppText style={{ fontSize: 12.5, fontFamily: FONT_FAMILY.bold, color: colors.primaryText }}>Add Exercise</AppText>
              </TouchableOpacity>
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 240 }}>
                {(routineDays[activeBuilderDayIdx]?.exercises || []).map((ex, eIdx) => {
                  const match = exerciseLibrary.find((item) => item.id === ex.exercise_id);
                  return (
                    <View key={`${ex.exercise_id}-${eIdx}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 6 }}>
                      <ExerciseThumbnail uri={match?.image_url} size="sm" alt={match?.name || "Exercise"} />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <AppText numberOfLines={1} style={{ fontSize: 13.5, fontFamily: FONT_FAMILY.semibold, color: colors.text }}>
                          {match?.name || "Exercise"}
                        </AppText>
                        <AppText style={{ fontSize: 11.5, color: colors.textMuted, fontVariant: ["tabular-nums"] }}>
                          {ex.target_sets}×{ex.rep_range_min}–{ex.rep_range_max}
                        </AppText>
                      </View>
                      <TouchableOpacity
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel="Remove exercise"
                        onPress={() =>
                          setRoutineDays((prev) =>
                            prev.map((d, i) =>
                              i !== activeBuilderDayIdx ? d : { ...d, exercises: d.exercises.filter((_, j) => j !== eIdx) }
                            )
                          )
                        }
                      >
                        <Ionicons name="trash-outline" size={18} color={colors.destructive} />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}
          <TouchableOpacity
            disabled={!routineTitle.trim() || savingRoutine}
            onPress={() => void handleSaveRoutine()}
            style={[
              styles.primaryBtn,
              { marginTop: 16 },
              !routineTitle.trim() || savingRoutine
                ? {
                    backgroundColor: colors.surfaceSubtle,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }
                : { backgroundColor: colors.primary },
            ]}
          >
            <AppText
              style={[
                styles.primaryBtnText,
                { color: !routineTitle.trim() || savingRoutine ? colors.textMuted : colors.onPrimary },
              ]}
            >
              {savingRoutine ? "Saving..." : "Save Routine"}
            </AppText>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      <LogCardioClassModal
        visible={classModalOpen}
        userId={userId || ""}
        trainerId={isActiveTrainerLinked ? profile?.trainer_id ?? null : null}
        onClose={() => setClassModalOpen(false)}
        onSaved={() => {
          triggerSaveTick();
          void loadData();
        }}
      />

      {shareSession ? (
        <WorkoutShareModal
          visible={Boolean(shareSession)}
          onClose={() => setShareSession(null)}
          title={shareSession.title}
          sessionDateLabel={shareSession.dateLabel}
          sessionType={shareSession.sessionType}
          durationMinutes={shareSession.durationMinutes}
          workingSetsCount={shareSession.workingSetsCount ?? shareSession.setsCount ?? 0}
          totalVolumeKg={shareSession.totalVolumeKg ?? 0}
          pbCount={shareSession.pbCount ?? 0}
          completedExercisesCount={shareSession.exercisesCount ?? 0}
          estimatedKcal={shareSession.estimatedKcal}
          rpe={shareSession.rpe}
        />
      ) : null}

      <BottomSheetModal visible={Boolean(selectedSession)} onClose={() => setSelectedSession(null)}>
        {selectedSession ? (
          <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12 }]}>
            <View style={[styles.sheetHeader, { marginBottom: 0 }]}>
              <View style={{ flex: 1 }}>
                <AppText style={[styles.headerSubtitle, { color: colors.primaryText }]}>
                  {selectedSession.dateLabel.toUpperCase()}
                </AppText>
                <AppText numberOfLines={1} style={[styles.sectionTitle, { color: colors.text, fontSize: 17 }]}>
                  {selectedSession.title}
                </AppText>
              </View>
              <TouchableOpacity onPress={() => setSelectedSession(null)}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            <AppText style={{ fontSize: 13, color: colors.textSecondary, fontVariant: ["tabular-nums"] }}>
              {selectedSession.durationMinutes > 0 ? `${selectedSession.durationMinutes} min` : "Logged"}
              {selectedSession.sessionType === "resistance" && selectedSession.workingSetsCount > 0 ? ` · ${selectedSession.workingSetsCount} sets` : ""}
              {selectedSession.sessionType === "resistance" && selectedSession.workingSetsCount > 0 && selectedSession.totalVolumeKg > 0
                ? ` · ${Math.round(selectedSession.totalVolumeKg).toLocaleString("en-GB")} kg`
                : ""}
              {selectedSession.estimatedKcal ? ` · ${selectedSession.estimatedKcal} kcal` : ""}
              {selectedSession.rpe ? ` · RPE ${selectedSession.rpe.toFixed(1)}` : ""}
            </AppText>
            {selectedSession.isWearable ? (
              <AppText style={{ fontSize: 12, color: colors.textMuted }}>
                {selectedSession.sessionType === "local_manual"
                  ? "Saved locally on this device."
                  : "Synced from Health Connect · Stored on this device only."}
              </AppText>
            ) : null}
            <TouchableOpacity
              onPress={() => {
                const target = selectedSession;
                setSelectedSession(null);
                setShareSession({
                  title: target.title,
                  dateLabel: target.dateLabel,
                  sessionType: target.sessionType,
                  durationMinutes: target.durationMinutes,
                  estimatedKcal: target.estimatedKcal,
                  rpe: target.rpe,
                  setsCount: target.setsCount,
                  workingSetsCount: target.workingSetsCount,
                  totalVolumeKg: target.totalVolumeKg,
                  pbCount: target.pbCount,
                  exercisesCount: target.exercisesCount,
                });
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Ionicons name="share-social-outline" size={16} color={colors.onPrimary} />
              <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>Share Workout</AppText>
            </TouchableOpacity>
            {!selectedSession.isWearable ? (
              <TouchableOpacity
                disabled={deletingSession}
                onPress={() => {
                  const target = selectedSession;
                  showAppAlert("Delete Session", `Remove "${target.title}" from your session history?`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => {
                        void (async () => {
                          if (!userId) return;
                          setDeletingSession(true);
                          try {
                            await deleteWorkoutSession({
                              userId,
                              sessionId: target.id,
                              clientOfflineId: target.clientOfflineId,
                              isPendingSync: target.isPendingSync,
                            });
                            setSelectedSession(null);
                            triggerSaveTick();
                            await loadData();
                          } catch (err: unknown) {
                            setErrorMsg(
                              sanitiseUserFacingError(err, "Could not delete workout session.")
                            );
                          } finally {
                            setDeletingSession(false);
                          }
                        })();
                      },
                    },
                  ]);
                }}
                style={[styles.secondaryBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.destructiveBg, alignItems: "center" }]}
              >
                <AppText style={{ fontSize: 13.5, fontFamily: FONT_FAMILY.bold, color: colors.destructive }}>
                  {deletingSession ? "Deleting..." : "Delete Session"}
                </AppText>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          <View />
        )}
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
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, gap: 12 },
  headerSubtitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10.5, letterSpacing: 1.1 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, letterSpacing: -0.4 },
  scrollContent: { padding: 16, gap: 14 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16 },
  badge: { alignSelf: "flex-start", borderRadius: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 6 },
  badgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 10.5 },
  progTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, letterSpacing: -0.3 },
  progDesc: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  dayChip: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5 },
  exerciseRow: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  exerciseRowCompact: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, minHeight: 68, justifyContent: "center" },
  exerciseName: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5 },
  exerciseMeta: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  exerciseCue: { fontSize: 12, lineHeight: 17 },
  fieldLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6, marginBottom: 4 },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 46, borderRadius: 12, paddingHorizontal: 16 },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  secondaryBtn: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  iconActionBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  sectionTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, marginTop: 10, textAlign: "center" },
  emptySub: { fontSize: 13, textAlign: "center", lineHeight: 19, marginTop: 4 },
  banner: { borderRadius: 12, borderWidth: 1, padding: 12 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20 },
  sheetHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  input: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, textAlignVertical: "center", includeFontPadding: false },
});
