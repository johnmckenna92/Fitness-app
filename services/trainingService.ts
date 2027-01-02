import { getIsDeviceOffline } from '../hooks/useNetworkStatus';
import { supabase } from '../lib/supabase';
import {
  Exercise,
  HydratedProgrammeDay,
  HydratedProgrammeExercise,
  HydratedWorkoutProgramme,
  WorkoutProgramme,
  WorkoutProgrammeDay,
  WorkoutProgrammeExercise,
  WorkoutSessionSummary,
} from '../types/training';
import {
  getLocalCompletedWorkouts,
  removeLocalCompletedWorkout,
  saveLocalCompletedWorkouts,
} from './localWorkoutStore';
import { getOfflineReadCache, setOfflineReadCache } from './offlineStore';
import { isNetworkOrTimeoutError } from './offlineSyncEngine';

const ALLOWED_FORM_URL_REGEX =
  /^https:\/\/((www|m)\.)?(youtube\.com|youtu\.be)\/|^https:\/\/((www|player)\.)?vimeo\.com\//i;

export function isValidExternalFormUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return ALLOWED_FORM_URL_REGEX.test(url.trim());
}

async function hydrateProgrammes(programmes: WorkoutProgramme[]): Promise<HydratedWorkoutProgramme[]> {
  if (programmes.length === 0) return [];
  const progIds = programmes.map((p) => p.id);

  const { data: daysData, error: daysErr } = await (supabase as any)
    .from('workout_programme_days')
    .select('*')
    .in('programme_id', progIds)
    .order('sort_order', { ascending: true })
    .order('day_index', { ascending: true });

  if (daysErr) {
    throw new Error('Could not load programme days.');
  }
  const days: WorkoutProgrammeDay[] = daysData || [];
  const dayIds = days.map((d) => d.id);

  let exItems: WorkoutProgrammeExercise[] = [];
  if (dayIds.length > 0) {
    const { data: exData, error: exErr } = await (supabase as any)
      .from('workout_programme_exercises')
      .select('*')
      .in('programme_day_id', dayIds)
      .order('sort_order', { ascending: true });

    if (exErr) {
      throw new Error('Could not load programme exercises.');
    }
    exItems = exData || [];
  }

  const exerciseIds = Array.from(new Set(exItems.map((e) => e.exercise_id)));
  const exerciseMap = new Map<string, Exercise>();
  if (exerciseIds.length > 0) {
    const { data: exRows } = await (supabase as any)
      .from('exercises')
      .select('*')
      .in('id', exerciseIds);

    for (const row of (exRows || []) as Exercise[]) {
      exerciseMap.set(row.id, row);
    }
  }

  const exercisesByDay = new Map<string, HydratedProgrammeExercise[]>();
  for (const item of exItems) {
    const list = exercisesByDay.get(item.programme_day_id) || [];
    list.push({
      ...item,
      exercise: exerciseMap.get(item.exercise_id) || null,
    });
    exercisesByDay.set(item.programme_day_id, list);
  }

  const daysByProgramme = new Map<string, HydratedProgrammeDay[]>();
  for (const d of days) {
    const list = daysByProgramme.get(d.programme_id) || [];
    list.push({
      ...d,
      exercises: exercisesByDay.get(d.id) || [],
    });
    daysByProgramme.set(d.programme_id, list);
  }

  return programmes.map((p) => ({
    ...p,
    days: daysByProgramme.get(p.id) || [],
  }));
}

export type SessionHistoryFilter = 'all' | 'strength' | 'cardio_classes';

const SESSION_PAGE_SIZE = 10;

async function hydrateCloudSessionsWithStats(
  userId: string,
  rawCloudSessions: WorkoutSessionSummary[],
  localById: Map<string, WorkoutSessionSummary>
): Promise<WorkoutSessionSummary[]> {
  if (rawCloudSessions.length === 0) return [];

  const statsBySessionId = new Map<
    string,
    { workingSets: number; totalVolumeKg: number; pbCount: number; exerciseIds: Set<string>; totalCompleted: number }
  >();

  const resistanceIds = rawCloudSessions
    .filter((s) => !s.session_type || s.session_type === 'resistance')
    .map((s) => s.id);

  if (resistanceIds.length > 0) {
    try {
      const { data: setRows, error: setsErr } = await (supabase as any)
        .from('workout_session_sets')
        .select('session_id, exercise_id, set_type, weight_kg, reps, is_pb')
        .eq('user_id', userId)
        .in('session_id', resistanceIds)
        .eq('is_completed', true);

      if (!setsErr && Array.isArray(setRows)) {
        for (const row of setRows) {
          const sid = row.session_id as string;
          if (!sid) continue;
          let agg = statsBySessionId.get(sid);
          if (!agg) {
            agg = {
              workingSets: 0,
              totalVolumeKg: 0,
              pbCount: 0,
              exerciseIds: new Set<string>(),
              totalCompleted: 0,
            };
            statsBySessionId.set(sid, agg);
          }
          agg.totalCompleted += 1;
          if (row.exercise_id) agg.exerciseIds.add(String(row.exercise_id));
          if (row.is_pb) agg.pbCount += 1;
          if (row.set_type === 'warmup') continue;
          agg.workingSets += 1;
          const rawW = row.weight_kg !== null && row.weight_kg !== undefined ? Number(row.weight_kg) : 0;
          const rawR = row.reps !== null && row.reps !== undefined ? Number(row.reps) : 0;
          const w = Number.isFinite(rawW) ? Math.max(0, Math.min(1000, Math.round(rawW * 100) / 100)) : 0;
          const r = Number.isFinite(rawR) ? Math.max(0, Math.min(500, Math.round(rawR))) : 0;
          if (w > 0 && r > 0) {
            agg.totalVolumeKg += w * r;
          }
        }
      }
    } catch {
      // Secondary set-stats query failure falls back gracefully to cached local counts
    }
  }

  return rawCloudSessions.map((s) => {
    const agg = statsBySessionId.get(s.id);
    if (agg) {
      return {
        ...s,
        sets_count: agg.totalCompleted,
        working_sets_count: agg.workingSets,
        total_volume_kg: Math.round(agg.totalVolumeKg),
        pb_count: agg.pbCount,
        exercises_count: agg.exerciseIds.size,
        is_pending_sync: false,
      };
    }
    const fallback =
      localById.get(s.id) ||
      (s.client_offline_id ? localById.get(s.client_offline_id) : undefined);
    if (fallback) {
      return {
        ...s,
        sets_count: fallback.sets_count,
        working_sets_count: fallback.working_sets_count,
        total_volume_kg: fallback.total_volume_kg,
        pb_count: fallback.pb_count,
        exercises_count: fallback.exercises_count,
        is_pending_sync: false,
      };
    }
    return { ...s, is_pending_sync: false };
  });
}

export interface UserTrainingOverview {
  activeCoachProgramme: HydratedWorkoutProgramme | null;
  standaloneProgrammes: HydratedWorkoutProgramme[];
  historicalCoachProgrammes: HydratedWorkoutProgramme[];
  recentSessions: WorkoutSessionSummary[];
  hasMoreSessions: boolean;
}

export async function fetchUserTrainingOverview(
  userId: string,
  isActiveTrainerLinked: boolean
): Promise<UserTrainingOverview> {
  const buildOfflineOverview = async (): Promise<UserTrainingOverview> => {
    const [cached, localSessions] = await Promise.all([
      getOfflineReadCache<UserTrainingOverview>(userId, 'training_overview'),
      getLocalCompletedWorkouts(userId),
    ]);
    const baseSessions = cached?.recentSessions || [];
    const cachedIds = new Set(baseSessions.map((s) => s.id));
    const cachedOfflineIds = new Set(
      baseSessions.map((s) => s.client_offline_id).filter(Boolean)
    );
    const pendingLocal = localSessions.filter(
      (s) =>
        !cachedIds.has(s.id) &&
        (!s.client_offline_id || !cachedOfflineIds.has(s.client_offline_id))
    );
    return {
      activeCoachProgramme: cached?.activeCoachProgramme ?? null,
      standaloneProgrammes: cached?.standaloneProgrammes ?? [],
      historicalCoachProgrammes: cached?.historicalCoachProgrammes ?? [],
      recentSessions: [...pendingLocal, ...baseSessions],
      hasMoreSessions: Boolean(cached?.hasMoreSessions),
    };
  };

  if (await getIsDeviceOffline()) {
    return buildOfflineOverview();
  }

  try {
    const overview = await Promise.race([
      (async (): Promise<UserTrainingOverview> => {
        const [{ data: progRows, error: progErr }, { data: sessionRows, error: sessErr }] =
          await Promise.all([
            (supabase as any)
              .from('workout_programmes')
              .select('*')
              .eq('client_id', userId)
              .eq('is_template', false)
              .order('is_active', { ascending: false })
              .order('updated_at', { ascending: false }),
            (supabase as any)
              .from('workout_sessions')
              .select('*')
              .eq('user_id', userId)
              .eq('status', 'completed')
              .order('session_date', { ascending: false })
              .order('completed_at', { ascending: false })
              .limit(SESSION_PAGE_SIZE + 1),
          ]);

        if (progErr) throw progErr;
        if (sessErr) throw sessErr;

        const hydrated = await hydrateProgrammes((progRows || []) as WorkoutProgramme[]);

        const coachAssigned = hydrated.filter((p) => p.trainer_id !== null);
        const standaloneProgrammes = hydrated.filter((p) => p.trainer_id === null);

        const activeCoachProgramme = isActiveTrainerLinked
          ? coachAssigned.find((p) => p.is_active) || coachAssigned[0] || null
          : null;

        const historicalCoachProgrammes = isActiveTrainerLinked
          ? coachAssigned.filter((p) => p.id !== activeCoachProgramme?.id)
          : coachAssigned;

        const allFetched = (sessionRows || []) as WorkoutSessionSummary[];
        const hasMoreSessions = allFetched.length > SESSION_PAGE_SIZE;
        const rawCloudSessions = allFetched.slice(0, SESSION_PAGE_SIZE);

        const localSessions = await getLocalCompletedWorkouts(userId);
        const localById = new Map<string, WorkoutSessionSummary>();
        for (const ls of localSessions) {
          if (ls.id) localById.set(ls.id, ls);
          if (ls.client_offline_id) localById.set(ls.client_offline_id, ls);
        }

        const cloudSessions = await hydrateCloudSessionsWithStats(
          userId,
          rawCloudSessions,
          localById
        );
        const cloudOfflineIds = new Set(
          cloudSessions.map((s) => s.client_offline_id).filter(Boolean)
        );
        const cloudIds = new Set(cloudSessions.map((s) => s.id));
        const pendingLocal = localSessions.filter(
          (s) =>
            s.is_pending_sync &&
            !cloudIds.has(s.id) &&
            (!s.client_offline_id || !cloudOfflineIds.has(s.client_offline_id))
        );
        const mergedSessions = [...pendingLocal, ...cloudSessions];
        void saveLocalCompletedWorkouts(userId, mergedSessions);

        return {
          activeCoachProgramme,
          standaloneProgrammes,
          historicalCoachProgrammes,
          recentSessions: mergedSessions,
          hasMoreSessions,
        };
      })(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('training_overview timeout')), 6000)
      ),
    ]);

    void setOfflineReadCache(userId, 'training_overview', overview);
    return overview;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      return buildOfflineOverview();
    }
    throw new Error('Could not load your training programmes.');
  }
}

export async function fetchWorkoutSessionsPage(params: {
  userId: string;
  offset: number;
  limit?: number;
  filter: SessionHistoryFilter;
}): Promise<{ sessions: WorkoutSessionSummary[]; hasMore: boolean }> {
  const { userId, offset, limit = SESSION_PAGE_SIZE, filter } = params;
  if (!userId) return { sessions: [], hasMore: false };

  let query = (supabase as any)
    .from('workout_sessions')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'completed');

  if (filter === 'strength') {
    query = query.eq('session_type', 'resistance');
  } else if (filter === 'cardio_classes') {
    query = query.in('session_type', ['cardio', 'class_conditioning']);
  }

  const { data, error } = await query
    .order('session_date', { ascending: false })
    .order('completed_at', { ascending: false })
    .range(offset, offset + limit);

  if (error) {
    throw error;
  }

  const rows = (data || []) as WorkoutSessionSummary[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);

  const localSessions = await getLocalCompletedWorkouts(userId);
  const localById = new Map<string, WorkoutSessionSummary>();
  for (const ls of localSessions) {
    if (ls.id) localById.set(ls.id, ls);
    if (ls.client_offline_id) localById.set(ls.client_offline_id, ls);
  }

  const hydrated = await hydrateCloudSessionsWithStats(userId, pageRows, localById);
  return { sessions: hydrated, hasMore };
}


export async function fetchAccessibleExercisesForMobile(): Promise<Exercise[]> {
  const { data, error } = await (supabase as any)
    .from('exercises')
    .select('*')
    .eq('is_archived', false)
    .order('is_system', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    throw new Error('Could not load the exercise library.');
  }
  return (data || []) as Exercise[];
}

export interface StandaloneExerciseInput {
  exercise_id: string;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  rest_seconds: number;
  superset_group?: string | null;
}

export interface StandaloneDayInput {
  title: string;
  exercises: StandaloneExerciseInput[];
}

export async function saveStandaloneRoutine(params: {
  userId: string;
  programmeId?: string;
  title: string;
  description?: string | null;
  days: StandaloneDayInput[];
}): Promise<HydratedWorkoutProgramme> {
  let progId = params.programmeId;

  if (progId) {
    const { error: updErr } = await (supabase as any)
      .from('workout_programmes')
      .update({
        title: params.title.trim(),
        description: params.description?.trim() || null,
        days_per_week: Math.max(1, Math.min(7, params.days.length)),
        updated_at: new Date().toISOString(),
      })
      .eq('id', progId)
      .eq('client_id', params.userId)
      .is('trainer_id', null);

    if (updErr) throw new Error('Could not update routine.');

    const { error: delErr } = await (supabase as any)
      .from('workout_programme_days')
      .delete()
      .eq('programme_id', progId);
    if (delErr) throw new Error('Could not update routine days.');
  } else {
    const { data: inserted, error: insErr } = await (supabase as any)
      .from('workout_programmes')
      .insert({
        is_template: false,
        trainer_id: null,
        client_id: params.userId,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        days_per_week: Math.max(1, Math.min(7, params.days.length)),
        is_active: true,
      })
      .select('*')
      .single();

    if (insErr || !inserted) throw new Error('Could not create routine.');
    progId = inserted.id;
  }

  for (let dIdx = 0; dIdx < params.days.length; dIdx++) {
    const day = params.days[dIdx];
    const { data: insertedDay, error: dayErr } = await (supabase as any)
      .from('workout_programme_days')
      .insert({
        programme_id: progId,
        day_index: Math.min(6, dIdx),
        title: day.title.trim() || `Day ${dIdx + 1}`,
        sort_order: dIdx,
      })
      .select('*')
      .single();

    if (dayErr || !insertedDay) throw new Error('Could not save routine day.');

    if (day.exercises.length > 0) {
      const rows = day.exercises.map((ex, eIdx) => ({
        programme_day_id: insertedDay.id,
        exercise_id: ex.exercise_id,
        sort_order: eIdx,
        superset_group: ex.superset_group || null,
        target_sets: Math.max(1, Math.min(20, ex.target_sets || 3)),
        rep_range_min: Math.max(1, Math.min(100, ex.rep_range_min || 8)),
        rep_range_max: Math.max(
          Math.max(1, ex.rep_range_min || 8),
          Math.min(100, ex.rep_range_max || 12)
        ),
        rest_seconds: Math.max(15, Math.min(600, ex.rest_seconds || 90)),
      }));

      const { error: exErr } = await (supabase as any)
        .from('workout_programme_exercises')
        .insert(rows);
      if (exErr) throw new Error('Could not save routine exercises.');
    }
  }

  const { data: freshProg, error: freshErr } = await (supabase as any)
    .from('workout_programmes')
    .select('*')
    .eq('id', progId)
    .single();

  if (freshErr || !freshProg) throw new Error('Could not load saved routine.');
  const [hydrated] = await hydrateProgrammes([freshProg as WorkoutProgramme]);
  return hydrated;
}

export async function deleteStandaloneRoutine(userId: string, programmeId: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('workout_programmes')
    .delete()
    .eq('id', programmeId)
    .eq('client_id', userId)
    .is('trainer_id', null);

  if (error) throw new Error('Could not delete routine.');
}

export async function deleteWorkoutSession(params: {
  userId: string;
  sessionId: string;
  clientOfflineId?: string | null;
  isPendingSync?: boolean;
}): Promise<void> {
  const { userId, sessionId, clientOfflineId, isPendingSync } = params;
  if (!userId || !sessionId) return;

  const isLocalOnly = Boolean(isPendingSync && (!sessionId || sessionId === clientOfflineId));
  if (!isLocalOnly) {
    const { error } = await (supabase as any)
      .from('workout_sessions')
      .delete()
      .eq('id', sessionId)
      .eq('user_id', userId);
    if (error) {
      throw new Error('Could not delete workout session. Check your connection and try again.');
    }
  }

  await removeLocalCompletedWorkout(userId, { sessionId, clientOfflineId });
}
