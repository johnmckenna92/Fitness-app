export interface LocalDailyHealthRow {
  user_id: string;
  date: string;
  steps: number;
  active_kcal: number;
  total_kcal: number | null;
  avg_hr_bpm: number | null;
  max_hr_bpm: number | null;
  resting_hr_bpm: number | null;
  sleep_minutes: number | null;
  weight_kg: number | null;
  data_origins_json: string;
  updated_at: string;
}

export interface LocalWorkoutRow {
  id: string;
  user_id: string;
  source: "health_connect" | "manual";
  exercise_type: string;
  title: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  active_kcal: number | null;
  avg_hr_bpm: number | null;
  max_hr_bpm: number | null;
  notes: string | null;
  created_at: string;
}

let dbInstance: any | null = null;
let schemaReady = false;

function getDb(): any | null {
  if (dbInstance) return dbInstance;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sqlite = require("expo-sqlite");
    if (typeof sqlite?.openDatabaseSync !== "function") return null;
    dbInstance = sqlite.openDatabaseSync("macrostack_local_health.db");
    if (!schemaReady && dbInstance) {
      dbInstance.execSync(`
        CREATE TABLE IF NOT EXISTS hc_daily_metrics (
          user_id TEXT NOT NULL,
          date TEXT NOT NULL,
          steps INTEGER NOT NULL DEFAULT 0,
          active_kcal INTEGER NOT NULL DEFAULT 0,
          total_kcal INTEGER,
          avg_hr_bpm INTEGER,
          max_hr_bpm INTEGER,
          resting_hr_bpm INTEGER,
          sleep_minutes INTEGER,
          weight_kg REAL,
          data_origins_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, date)
        );
        CREATE TABLE IF NOT EXISTS hc_workouts (
          id TEXT PRIMARY KEY NOT NULL,
          user_id TEXT NOT NULL,
          source TEXT NOT NULL,
          exercise_type TEXT NOT NULL,
          title TEXT NOT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          duration_minutes INTEGER NOT NULL DEFAULT 0,
          active_kcal INTEGER,
          avg_hr_bpm INTEGER,
          max_hr_bpm INTEGER,
          notes TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hc_workouts_user_start ON hc_workouts (user_id, start_time DESC);
        CREATE TABLE IF NOT EXISTS hc_heart_rate_samples (
          id TEXT PRIMARY KEY NOT NULL,
          user_id TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          bpm INTEGER NOT NULL,
          source TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hc_monthly_snapshots (
          user_id TEXT NOT NULL,
          month_start_date TEXT NOT NULL,
          active_days_with_steps INTEGER NOT NULL DEFAULT 0,
          total_steps INTEGER NOT NULL DEFAULT 0,
          avg_daily_steps INTEGER NOT NULL DEFAULT 0,
          workout_count INTEGER NOT NULL DEFAULT 0,
          total_workout_minutes INTEGER NOT NULL DEFAULT 0,
          avg_resting_hr INTEGER,
          avg_sleep_minutes INTEGER,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, month_start_date)
        );
      `);
      schemaReady = true;
    }
    return dbInstance;
  } catch (err) {
    console.warn("[localHealthStore] SQLite unavailable in this build:", err);
    return null;
  }
}

export async function upsertDailyHealthMetrics(
  userId: string,
  row: Omit<LocalDailyHealthRow, "user_id" | "updated_at">
): Promise<void> {
  const db = getDb();
  if (!db || !userId) return;
  try {
    await db.runAsync(
      `INSERT INTO hc_daily_metrics (
        user_id, date, steps, active_kcal, total_kcal, avg_hr_bpm, max_hr_bpm,
        resting_hr_bpm, sleep_minutes, weight_kg, data_origins_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET
        steps = excluded.steps,
        active_kcal = excluded.active_kcal,
        total_kcal = COALESCE(excluded.total_kcal, hc_daily_metrics.total_kcal),
        avg_hr_bpm = COALESCE(excluded.avg_hr_bpm, hc_daily_metrics.avg_hr_bpm),
        max_hr_bpm = COALESCE(excluded.max_hr_bpm, hc_daily_metrics.max_hr_bpm),
        resting_hr_bpm = COALESCE(excluded.resting_hr_bpm, hc_daily_metrics.resting_hr_bpm),
        sleep_minutes = COALESCE(excluded.sleep_minutes, hc_daily_metrics.sleep_minutes),
        weight_kg = COALESCE(excluded.weight_kg, hc_daily_metrics.weight_kg),
        data_origins_json = excluded.data_origins_json,
        updated_at = excluded.updated_at`,
      [
        userId,
        row.date,
        Math.max(0, Math.round(row.steps || 0)),
        Math.max(0, Math.round(row.active_kcal || 0)),
        row.total_kcal ?? null,
        row.avg_hr_bpm ?? null,
        row.max_hr_bpm ?? null,
        row.resting_hr_bpm ?? null,
        row.sleep_minutes ?? null,
        row.weight_kg ?? null,
        row.data_origins_json || "[]",
        new Date().toISOString(),
      ]
    );
  } catch (err) {
    console.warn("[localHealthStore] upsertDailyHealthMetrics warning:", err);
  }
}


export async function upsertHealthConnectWorkouts(
  userId: string,
  workouts: Omit<LocalWorkoutRow, "user_id" | "created_at">[]
): Promise<void> {
  const db = getDb();
  if (!db || !userId || workouts.length === 0) return;
  try {
    const now = new Date().toISOString();
    for (const w of workouts) {
      await db.runAsync(
        `INSERT INTO hc_workouts (
          id, user_id, source, exercise_type, title, start_time, end_time,
          duration_minutes, active_kcal, avg_hr_bpm, max_hr_bpm, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          exercise_type = excluded.exercise_type,
          title = excluded.title,
          start_time = excluded.start_time,
          end_time = excluded.end_time,
          duration_minutes = excluded.duration_minutes,
          active_kcal = COALESCE(excluded.active_kcal, hc_workouts.active_kcal),
          avg_hr_bpm = COALESCE(excluded.avg_hr_bpm, hc_workouts.avg_hr_bpm),
          max_hr_bpm = COALESCE(excluded.max_hr_bpm, hc_workouts.max_hr_bpm)`,
        [
          w.id,
          userId,
          w.source,
          w.exercise_type,
          w.title,
          w.start_time,
          w.end_time,
          Math.max(1, Math.round(w.duration_minutes || 0)),
          w.active_kcal ?? null,
          w.avg_hr_bpm ?? null,
          w.max_hr_bpm ?? null,
          w.notes ?? null,
          now,
        ]
      );
    }
  } catch (err) {
    console.warn("[localHealthStore] upsertHealthConnectWorkouts warning:", err);
  }
}

export function toLocalHealthDateKey(dateOrIso: Date | string = new Date()): string {
  const d = typeof dateOrIso === "string" ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, "0")}-${String(
      fallback.getDate()
    ).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export async function insertManualWorkout(
  userId: string,
  input: {
    exercise_type: string;
    title: string;
    duration_minutes: number;
    active_kcal?: number | null;
    avg_hr_bpm?: number | null;
    max_hr_bpm?: number | null;
    notes?: string | null;
    start_time?: string;
    dateStr?: string;
  }
): Promise<LocalWorkoutRow | null> {
  const db = getDb();
  if (!db || !userId) return null;
  let start: Date;
  if (input.start_time) {
    start = new Date(input.start_time);
  } else if (input.dateStr && /^\d{4}-\d{2}-\d{2}$/.test(input.dateStr)) {
    const [y, m, d] = input.dateStr.split("-").map(Number);
    const now = new Date();
    start = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), 0, 0);
  } else {
    start = new Date();
  }
  const durationMins = Math.max(1, Math.round(input.duration_minutes));
  const end = new Date(start.getTime() + durationMins * 60_000);
  const row: LocalWorkoutRow = {
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    user_id: userId,
    source: "manual",
    exercise_type: input.exercise_type,
    title: input.title.trim() || input.exercise_type,
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    duration_minutes: durationMins,
    active_kcal: input.active_kcal ?? null,
    avg_hr_bpm: input.avg_hr_bpm ?? null,
    max_hr_bpm: input.max_hr_bpm ?? null,
    notes: input.notes?.trim() || null,
    created_at: new Date().toISOString(),
  };

  try {
    await db.runAsync(
      `INSERT INTO hc_workouts (
        id, user_id, source, exercise_type, title, start_time, end_time,
        duration_minutes, active_kcal, avg_hr_bpm, max_hr_bpm, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.user_id, row.source, row.exercise_type, row.title,
        row.start_time, row.end_time, row.duration_minutes, row.active_kcal,
        row.avg_hr_bpm, row.max_hr_bpm, row.notes, row.created_at,
      ]
    );
    return row;
  } catch (err) {
    console.warn("[localHealthStore] insertManualWorkout warning:", err);
    return null;
  }
}

export async function deleteManualWorkout(userId: string, workoutId: string): Promise<void> {
  const db = getDb();
  if (!db || !userId) return;
  try {
    await db.runAsync(
      `DELETE FROM hc_workouts WHERE id = ? AND user_id = ? AND source = 'manual'`,
      [workoutId, userId]
    );
  } catch (err) {
    console.warn("[localHealthStore] deleteManualWorkout warning:", err);
  }
}

export async function getDailyMetricsRange(userId: string, days: number = 14): Promise<LocalDailyHealthRow[]> {
  const db = getDb();
  if (!db || !userId) return [];
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - Math.max(1, days - 1));
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(
      cutoff.getDate()
    ).padStart(2, "0")}`;
    const rows = await db.getAllAsync(
      `SELECT * FROM hc_daily_metrics WHERE user_id = ? AND date >= ? ORDER BY date DESC`,
      [userId, cutoffStr]
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.warn("[localHealthStore] getDailyMetricsRange warning:", err);
    return [];
  }
}

export async function getWorkoutsRange(userId: string, days: number = 14): Promise<LocalWorkoutRow[]> {
  const db = getDb();
  if (!db || !userId) return [];
  try {
    const cutoff = new Date(Date.now() - Math.max(1, days) * 86_400_000).toISOString();
    const rows = await db.getAllAsync(
      `SELECT * FROM hc_workouts WHERE user_id = ? AND start_time >= ? ORDER BY start_time DESC`,
      [userId, cutoff]
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.warn("[localHealthStore] getWorkoutsRange warning:", err);
    return [];
  }
}

export async function getDailyMetricsByDate(
  userId: string,
  dateStr: string
): Promise<LocalDailyHealthRow | null> {
  const db = getDb();
  if (!db || !userId || !dateStr) return null;
  try {
    const row = await db.getFirstAsync(
      `SELECT * FROM hc_daily_metrics WHERE user_id = ? AND date = ? LIMIT 1`,
      [userId, dateStr]
    );
    return row ?? null;
  } catch (err) {
    console.warn("[localHealthStore] getDailyMetricsByDate warning:", err);
    return null;
  }
}

export async function getWorkoutsForDate(
  userId: string,
  dateStr: string
): Promise<LocalWorkoutRow[]> {
  const db = getDb();
  if (!db || !userId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
  try {
    const [y, m, d] = dateStr.split("-").map(Number);
    const startLocal = new Date(y, m - 1, d, 0, 0, 0, 0);
    const nextLocal = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
    const padStart = new Date(startLocal.getTime() - 86_400_000).toISOString();
    const padEnd = new Date(nextLocal.getTime() + 86_400_000).toISOString();
    const rows = await db.getAllAsync(
      `SELECT * FROM hc_workouts WHERE user_id = ? AND start_time >= ? AND start_time <= ? ORDER BY start_time DESC`,
      [userId, padStart, padEnd]
    );
    const list: LocalWorkoutRow[] = Array.isArray(rows) ? rows : [];
    return list.filter((w) => toLocalHealthDateKey(w.start_time) === dateStr);
  } catch (err) {
    console.warn("[localHealthStore] getWorkoutsForDate warning:", err);
    return [];
  }
}

export interface MonthlyLocalActivitySummary {
  activeDaysWithSteps: number;
  totalSteps: number;
  avgDailySteps: number;
  avgStepsPerActiveDay: number;
  workoutCount: number;
  totalWorkoutMinutes: number;
  workoutMinutes: number;
  avgRestingHr: number | null;
  avgSleepMinutes: number | null;
}

function getCurrentUkMonthStartKey(): string {
  const ukDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return `${ukDate.slice(0, 7)}-01`;
}

export async function getMonthlyLocalActivitySummary(
  userId: string,
  monthStartDate: string,
  monthEndDate: string
): Promise<MonthlyLocalActivitySummary> {
  const empty: MonthlyLocalActivitySummary = {
    activeDaysWithSteps: 0,
    totalSteps: 0,
    avgDailySteps: 0,
    avgStepsPerActiveDay: 0,
    workoutCount: 0,
    totalWorkoutMinutes: 0,
    workoutMinutes: 0,
    avgRestingHr: null,
    avgSleepMinutes: null,
  };
  const db = getDb();
  if (!db || !userId) return empty;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monthStartDate) || !/^\d{4}-\d{2}-\d{2}$/.test(monthEndDate)) {
    return empty;
  }

  try {
    const metricRows = await db.getAllAsync(
      `SELECT date, steps, resting_hr_bpm, sleep_minutes FROM hc_daily_metrics WHERE user_id = ? AND date >= ? AND date <= ?`,
      [userId, monthStartDate, monthEndDate]
    );
    const metrics: {
      date: string;
      steps: number;
      resting_hr_bpm: number | null;
      sleep_minutes: number | null;
    }[] = Array.isArray(metricRows) ? metricRows : [];

    let activeDaysWithSteps = 0;
    let totalSteps = 0;
    let hrDays = 0;
    let totalRestingHr = 0;
    let sleepDays = 0;
    let totalSleepMinutes = 0;

    for (const row of metrics) {
      const s = Number(row.steps) || 0;
      if (s > 0) {
        activeDaysWithSteps += 1;
        totalSteps += s;
      }
      const rhr = Number(row.resting_hr_bpm) || 0;
      if (rhr > 0) {
        hrDays += 1;
        totalRestingHr += rhr;
      }
      const sleep = Number(row.sleep_minutes) || 0;
      if (sleep > 0) {
        sleepDays += 1;
        totalSleepMinutes += sleep;
      }
    }

    const [sy, sm, sd] = monthStartDate.split("-").map(Number);
    const [ey, em, ed] = monthEndDate.split("-").map(Number);
    const padStart = new Date(sy, sm - 1, sd - 1, 0, 0, 0, 0).toISOString();
    const padEnd = new Date(ey, em - 1, ed + 2, 0, 0, 0, 0).toISOString();

    const workoutRows = await db.getAllAsync(
      `SELECT start_time, duration_minutes FROM hc_workouts WHERE user_id = ? AND start_time >= ? AND start_time <= ?`,
      [userId, padStart, padEnd]
    );
    const workouts: { start_time: string; duration_minutes: number }[] = Array.isArray(workoutRows)
      ? workoutRows
      : [];

    let workoutCount = 0;
    let totalWorkoutMinutes = 0;
    for (const w of workouts) {
      const key = toLocalHealthDateKey(w.start_time);
      if (key >= monthStartDate && key <= monthEndDate) {
        workoutCount += 1;
        totalWorkoutMinutes += Math.max(0, Number(w.duration_minutes) || 0);
      }
    }

    const avgDailySteps =
      activeDaysWithSteps > 0 ? Math.round(totalSteps / activeDaysWithSteps) : 0;
    const avgRestingHr = hrDays > 0 ? Math.round(totalRestingHr / hrDays) : null;
    const avgSleepMinutes = sleepDays > 0 ? Math.round(totalSleepMinutes / sleepDays) : null;
    const hasLiveData =
      activeDaysWithSteps > 0 ||
      workoutCount > 0 ||
      avgRestingHr !== null ||
      avgSleepMinutes !== null;

    const isCompletedMonth = monthStartDate < getCurrentUkMonthStartKey();

    if (isCompletedMonth && hasLiveData) {
      await db.runAsync(
        `INSERT INTO hc_monthly_snapshots (
          user_id, month_start_date, active_days_with_steps, total_steps, avg_daily_steps,
          workout_count, total_workout_minutes, avg_resting_hr, avg_sleep_minutes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, month_start_date) DO UPDATE SET
          active_days_with_steps = excluded.active_days_with_steps,
          total_steps = excluded.total_steps,
          avg_daily_steps = excluded.avg_daily_steps,
          workout_count = excluded.workout_count,
          total_workout_minutes = excluded.total_workout_minutes,
          avg_resting_hr = excluded.avg_resting_hr,
          avg_sleep_minutes = excluded.avg_sleep_minutes,
          updated_at = excluded.updated_at`,
        [
          userId,
          monthStartDate,
          activeDaysWithSteps,
          totalSteps,
          avgDailySteps,
          workoutCount,
          totalWorkoutMinutes,
          avgRestingHr,
          avgSleepMinutes,
          new Date().toISOString(),
        ]
      );
    } else if (isCompletedMonth && !hasLiveData) {
      const snap = await db.getFirstAsync(
        `SELECT * FROM hc_monthly_snapshots WHERE user_id = ? AND month_start_date = ? LIMIT 1`,
        [userId, monthStartDate]
      );
      if (snap) {
        const snapAvgSteps = Number(snap.avg_daily_steps) || 0;
        const snapWorkoutMins = Number(snap.total_workout_minutes) || 0;
        return {
          activeDaysWithSteps: Number(snap.active_days_with_steps) || 0,
          totalSteps: Number(snap.total_steps) || 0,
          avgDailySteps: snapAvgSteps,
          avgStepsPerActiveDay: snapAvgSteps,
          workoutCount: Number(snap.workout_count) || 0,
          totalWorkoutMinutes: snapWorkoutMins,
          workoutMinutes: snapWorkoutMins,
          avgRestingHr:
            snap.avg_resting_hr !== null && snap.avg_resting_hr !== undefined
              ? Number(snap.avg_resting_hr)
              : null,
          avgSleepMinutes:
            snap.avg_sleep_minutes !== null && snap.avg_sleep_minutes !== undefined
              ? Number(snap.avg_sleep_minutes)
              : null,
        };
      }
    }

    return {
      activeDaysWithSteps,
      totalSteps,
      avgDailySteps,
      avgStepsPerActiveDay: avgDailySteps,
      workoutCount,
      totalWorkoutMinutes,
      workoutMinutes: totalWorkoutMinutes,
      avgRestingHr,
      avgSleepMinutes,
    };
  } catch (err) {
    console.warn("[localHealthStore] getMonthlyLocalActivitySummary warning:", err);
    return empty;
  }
}

export async function clearLocalHealthStore(userId?: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    if (userId) {
      await db.runAsync(`DELETE FROM hc_daily_metrics WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM hc_workouts WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM hc_heart_rate_samples WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM hc_monthly_snapshots WHERE user_id = ?`, [userId]);
    } else {
      await db.execAsync(
        `DELETE FROM hc_daily_metrics; DELETE FROM hc_workouts; DELETE FROM hc_heart_rate_samples; DELETE FROM hc_monthly_snapshots;`
      );
    }
  } catch (err) {
    console.warn("[localHealthStore] clearLocalHealthStore warning:", err);
  }
}
