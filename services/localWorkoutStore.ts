import { supabase } from "../lib/supabase";
import type {
  Exercise,
  ExerciseGhostSet,
  WorkoutSessionSetInput,
  WorkoutSessionSummary,
  WorkoutSessionType,
  WorkoutSetType,
} from "../types/training";
import {
  deleteOfflineWorkoutMutation,
  enqueueOfflineMutation,
  generateClientMutationId,
  getOfflineReadCache,
  getUkTodayIsoDate,
  setOfflineReadCache,
} from "./offlineStore";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import {
  flushOfflineQueue,
  isNetworkOrTimeoutError,
  notifyOfflineQueueChanged,
} from "./offlineSyncEngine";

const ACTIVE_DRAFT_CACHE_KEY = "active_workout_draft";
const COMPLETED_WORKOUTS_CACHE_KEY = "local_completed_workouts";
const GHOST_HISTORY_CACHE_KEY = "exercise_ghost_history";
const EXERCISE_CATALOGUE_CACHE_KEY = "exercise_catalogue_cache";

const draftListeners = new Set<() => void>();

export function subscribeActiveWorkoutDraftChanges(cb: () => void): () => void {
  draftListeners.add(cb);
  return () => {
    draftListeners.delete(cb);
  };
}

function notifyActiveWorkoutDraftChanged(): void {
  for (const cb of draftListeners) {
    try {
      cb();
    } catch {
      // Ignore listener errors
    }
  }
}

export interface ActiveWorkoutSetDraft {
  id: string;
  set_number: number;
  set_type: WorkoutSetType;
  weight_kg: string;
  reps: string;
  is_completed: boolean;
  is_pb: boolean;
}

export interface ActiveWorkoutExerciseDraft {
  local_id: string;
  exercise_id: string;
  planned_exercise_id: string | null;
  exercise_name: string;
  primary_muscle: string;
  equipment?: string;
  external_form_url?: string | null;
  thumbnail_url?: string | null;
  rest_seconds: number;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  coach_cue: string | null;
  exercise_note: string;
  sets: ActiveWorkoutSetDraft[];
}

export interface ActiveWorkoutDraft {
  user_id: string;
  client_offline_id: string;
  programme_id: string | null;
  programme_day_id: string | null;
  trainer_id: string | null;
  title: string;
  started_at: string;
  rest_end_timestamp_ms: number | null;
  rest_paused_remaining_seconds?: number | null;
  rest_total_seconds: number;
  exercises: ActiveWorkoutExerciseDraft[];
  updated_at: string;
}

export interface ExerciseGhostHistoryMap {
  [exerciseId: string]: {
    best_weight_kg: number;
    best_epley_1rm: number;
    last_sets: ExerciseGhostSet[];
  };
}

export interface QueuedWorkoutMutationPayload {
  session: {
    client_offline_id: string;
    programme_id: string | null;
    programme_day_id: string | null;
    trainer_id: string | null;
    title: string;
    session_type: WorkoutSessionType;
    status: "completed";
    started_at: string;
    completed_at: string;
    session_date: string;
    duration_seconds: number;
    estimated_kcal: number | null;
    rpe: number | null;
    notes: string | null;
  };
  sets: WorkoutSessionSetInput[];
}

export async function getActiveWorkoutDraft(
  userId: string
): Promise<ActiveWorkoutDraft | null> {
  if (!userId) return null;
  const draft = await getOfflineReadCache<ActiveWorkoutDraft>(
    userId,
    ACTIVE_DRAFT_CACHE_KEY
  );
  if (!draft || draft.user_id !== userId) return null;
  return draft;
}

export async function saveActiveWorkoutDraft(
  userId: string,
  draft: ActiveWorkoutDraft
): Promise<void> {
  if (!userId || draft.user_id !== userId) return;
  await setOfflineReadCache(userId, ACTIVE_DRAFT_CACHE_KEY, {
    ...draft,
    updated_at: new Date().toISOString(),
  });
  notifyActiveWorkoutDraftChanged();
}

export async function clearActiveWorkoutDraft(userId: string): Promise<void> {
  if (!userId) return;
  await setOfflineReadCache<ActiveWorkoutDraft | null>(
    userId,
    ACTIVE_DRAFT_CACHE_KEY,
    null
  );
  notifyActiveWorkoutDraftChanged();
}

export async function getLocalCompletedWorkouts(
  userId: string
): Promise<WorkoutSessionSummary[]> {
  if (!userId) return [];
  const rows = await getOfflineReadCache<WorkoutSessionSummary[]>(
    userId,
    COMPLETED_WORKOUTS_CACHE_KEY
  );
  return Array.isArray(rows) ? rows : [];
}

export async function saveLocalCompletedWorkouts(
  userId: string,
  rows: WorkoutSessionSummary[]
): Promise<void> {
  if (!userId) return;
  await setOfflineReadCache(userId, COMPLETED_WORKOUTS_CACHE_KEY, rows.slice(0, 50));
}

export async function hasCompletedWorkoutOnDate(
  userId: string,
  dateStr: string
): Promise<boolean> {
  if (!userId || !dateStr) return false;
  const local = await getLocalCompletedWorkouts(userId);
  if (local.some((s) => s.status === "completed" && s.session_date === dateStr)) {
    return true;
  }
  try {
    const { data, error } = await (supabase as any)
      .from("workout_sessions")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .eq("session_date", dateStr)
      .limit(1);
    if (!error && Array.isArray(data) && data.length > 0) {
      return true;
    }
  } catch {
    // Offline fallback relies on local cache
  }
  return false;
}

export async function getCachedExerciseCatalogue(
  userId: string
): Promise<Exercise[]> {
  if (!userId) return [];
  try {
    const { data, error } = await (supabase as any)
      .from("exercises")
      .select("*")
      .eq("is_archived", false)
      .order("is_system", { ascending: true })
      .order("name", { ascending: true });
    if (!error && Array.isArray(data)) {
      await setOfflineReadCache(userId, EXERCISE_CATALOGUE_CACHE_KEY, data);
      return data as Exercise[];
    }
  } catch {
    // Fall back to SQLite cache
  }
  const cached = await getOfflineReadCache<Exercise[]>(
    userId,
    EXERCISE_CATALOGUE_CACHE_KEY
  );
  return Array.isArray(cached) ? cached : [];
}

export async function getExerciseGhostHistory(
  userId: string,
  exerciseIds: string[]
): Promise<ExerciseGhostHistoryMap> {
  if (!userId) return {};
  const cached =
    (await getOfflineReadCache<ExerciseGhostHistoryMap>(
      userId,
      GHOST_HISTORY_CACHE_KEY
    )) || {};

  if (exerciseIds.length === 0) return cached;

  try {
    const { data, error } = await (supabase as any)
      .from("workout_session_sets")
      .select("exercise_id, session_id, set_number, set_type, weight_kg, reps, is_completed, completed_at")
      .eq("user_id", userId)
      .in("exercise_id", exerciseIds)
      .eq("is_completed", true)
      .order("completed_at", { ascending: false })
      .limit(200);

    if (error || !Array.isArray(data)) return cached;

    const nextMap: ExerciseGhostHistoryMap = { ...cached };
    const byExercise = new Map<string, any[]>();
    for (const row of data) {
      const list = byExercise.get(row.exercise_id) || [];
      list.push(row);
      byExercise.set(row.exercise_id, list);
    }

    for (const [exId, rows] of byExercise.entries()) {
      const latestSessionId = rows[0]?.session_id;
      const lastSets: ExerciseGhostSet[] = rows
        .filter((r) => r.session_id === latestSessionId)
        .sort((a, b) => Number(a.set_number) - Number(b.set_number))
        .map((r) => ({
          set_number: Number(r.set_number),
          weight_kg: r.weight_kg !== null ? Number(r.weight_kg) : null,
          reps: r.reps !== null ? Number(r.reps) : null,
          set_type: (r.set_type || "working") as WorkoutSetType,
        }));

      let bestWeight = 0;
      let bestEpley = 0;
      for (const r of rows) {
        if (r.set_type === "warmup") continue;
        const w = Number(r.weight_kg) || 0;
        const reps = Number(r.reps) || 0;
        if (w > 0 && reps > 0) {
          if (w > bestWeight) bestWeight = w;
          const epley = w * (1 + reps / 30);
          if (epley > bestEpley) bestEpley = epley;
        }
      }

      nextMap[exId] = {
        best_weight_kg: bestWeight,
        best_epley_1rm: bestEpley,
        last_sets: lastSets,
      };
    }

    await setOfflineReadCache(userId, GHOST_HISTORY_CACHE_KEY, nextMap);
    return nextMap;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      return cached;
    }
    return cached;
  }
}

export async function queueCompletedWorkoutSession(params: {
  userId: string;
  session: QueuedWorkoutMutationPayload["session"];
  sets: WorkoutSessionSetInput[];
}): Promise<WorkoutSessionSummary> {
  const { userId, session, sets } = params;
  const offlineId = session.client_offline_id || generateClientMutationId();
  const safeSession: QueuedWorkoutMutationPayload["session"] = {
    ...session,
    client_offline_id: offlineId,
    title: session.title.trim().slice(0, 120) || "Workout Session",
    session_date: session.session_date || getUkTodayIsoDate(),
    duration_seconds: Math.max(0, Math.min(86400, Math.round(session.duration_seconds || 0))),
  };

  const payload: QueuedWorkoutMutationPayload = {
    session: safeSession,
    sets,
  };

  await enqueueOfflineMutation({
    userId,
    entityType: "workout_session",
    operation: "upsert",
    capturedDateUk: safeSession.session_date,
    clientMutationId: offlineId,
    payload: payload as unknown as Record<string, unknown>,
  });

  let workingSetsCount = 0;
  let totalVolumeKg = 0;
  let pbCount = 0;
  const completedExerciseIds = new Set<string>();
  for (const s of sets) {
    if (!s.is_completed) continue;
    completedExerciseIds.add(s.exercise_id);
    if (s.is_pb) pbCount += 1;
    if (s.set_type === "warmup") continue;
    workingSetsCount += 1;
    const rawW = s.weight_kg;
    const rawR = s.reps;
    const clampedW =
      rawW !== null && Number.isFinite(rawW)
        ? Math.max(0, Math.min(1000, Math.round(rawW * 100) / 100))
        : 0;
    const clampedR =
      rawR !== null && Number.isFinite(rawR)
        ? Math.max(0, Math.min(500, Math.round(rawR)))
        : 0;
    if (clampedW > 0 && clampedR > 0) {
      totalVolumeKg += clampedW * clampedR;
    }
  }

  const localSummary: WorkoutSessionSummary = {
    id: offlineId,
    user_id: userId,
    programme_id: safeSession.programme_id,
    programme_day_id: safeSession.programme_day_id,
    trainer_id: safeSession.trainer_id,
    title: safeSession.title,
    session_type: safeSession.session_type,
    status: "completed",
    started_at: safeSession.started_at,
    completed_at: safeSession.completed_at,
    session_date: safeSession.session_date,
    duration_seconds: safeSession.duration_seconds,
    estimated_kcal: safeSession.estimated_kcal,
    rpe: safeSession.rpe,
    notes: safeSession.notes,
    client_offline_id: offlineId,
    sets_count: sets.length,
    working_sets_count: workingSetsCount,
    total_volume_kg: Math.round(totalVolumeKg),
    pb_count: pbCount,
    exercises_count: completedExerciseIds.size,
    is_pending_sync: true,
  };

  const existing = await getLocalCompletedWorkouts(userId);
  const nextLocal = [
    localSummary,
    ...existing.filter((item) => item.client_offline_id !== offlineId && item.id !== offlineId),
  ];
  await saveLocalCompletedWorkouts(userId, nextLocal);

  notifyOfflineQueueChanged();
  if (!(await getIsDeviceOffline())) {
    void flushOfflineQueue(userId);
  }
  return localSummary;
}

export async function markWorkoutSyncedInLocalCache(
  userId: string,
  clientOfflineId: string,
  serverSessionId: string
): Promise<void> {
  if (!userId || !clientOfflineId) return;
  const existing = await getLocalCompletedWorkouts(userId);
  const updated = existing.map((item) =>
    item.client_offline_id === clientOfflineId || item.id === clientOfflineId
      ? { ...item, id: serverSessionId, is_pending_sync: false }
      : item
  );
  await saveLocalCompletedWorkouts(userId, updated);

  const overview = await getOfflineReadCache<{
    activeCoachProgramme: unknown;
    standaloneProgrammes: unknown[];
    historicalCoachProgrammes: unknown[];
    recentSessions: WorkoutSessionSummary[];
    hasMoreSessions?: boolean;
  }>(userId, "training_overview");
  if (overview && Array.isArray(overview.recentSessions)) {
    const nextRecent = overview.recentSessions.map((item) =>
      item.client_offline_id === clientOfflineId || item.id === clientOfflineId
        ? { ...item, id: serverSessionId, is_pending_sync: false }
        : item
    );
    await setOfflineReadCache(userId, "training_overview", {
      ...overview,
      recentSessions: nextRecent,
    });
  }
}

export async function removeLocalCompletedWorkout(
  userId: string,
  params: { sessionId?: string; clientOfflineId?: string | null }
): Promise<void> {
  if (!userId) return;
  const { sessionId, clientOfflineId } = params;
  if (clientOfflineId) {
    await deleteOfflineWorkoutMutation(userId, clientOfflineId);
  } else if (sessionId) {
    await deleteOfflineWorkoutMutation(userId, sessionId);
  }

  const existing = await getLocalCompletedWorkouts(userId);
  const filtered = existing.filter((item) => {
    if (sessionId && item.id === sessionId) return false;
    if (clientOfflineId && (item.client_offline_id === clientOfflineId || item.id === clientOfflineId)) {
      return false;
    }
    return true;
  });
  await saveLocalCompletedWorkouts(userId, filtered);

  const overview = await getOfflineReadCache<{
    activeCoachProgramme: unknown;
    standaloneProgrammes: unknown[];
    historicalCoachProgrammes: unknown[];
    recentSessions: WorkoutSessionSummary[];
  }>(userId, "training_overview");
  if (overview && Array.isArray(overview.recentSessions)) {
    const nextRecent = overview.recentSessions.filter((item) => {
      if (sessionId && item.id === sessionId) return false;
      if (clientOfflineId && (item.client_offline_id === clientOfflineId || item.id === clientOfflineId)) {
        return false;
      }
      return true;
    });
    await setOfflineReadCache(userId, "training_overview", {
      ...overview,
      recentSessions: nextRecent,
    });
  }

  notifyOfflineQueueChanged();
}
