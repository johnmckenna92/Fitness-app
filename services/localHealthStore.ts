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
  }
): Promise<LocalWorkoutRow | null> {
  const db = getDb();
  if (!db || !userId) return null;
  const start = input.start_time ? new Date(input.start_time) : new Date();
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

export async function clearLocalHealthStore(userId?: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    if (userId) {
      await db.runAsync(`DELETE FROM hc_daily_metrics WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM hc_workouts WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM hc_heart_rate_samples WHERE user_id = ?`, [userId]);
    } else {
      await db.execAsync(`DELETE FROM hc_daily_metrics; DELETE FROM hc_workouts; DELETE FROM hc_heart_rate_samples;`);
    }
  } catch (err) {
    console.warn("[localHealthStore] clearLocalHealthStore warning:", err);
  }
}
