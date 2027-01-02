export type OfflineEntityType =
  | "shopping_list"
  | "body_measurement"
  | "workout_session"
  | "weight_log"
  | "daily_log";

export type OfflineOperation = "insert" | "upsert" | "delete";

export type OfflineMutationStatus =
  | "pending"
  | "syncing"
  | "synced"
  | "failed";

export interface OfflineMutationRow {
  client_mutation_id: string;
  user_id: string;
  entity_type: OfflineEntityType;
  operation: OfflineOperation;
  captured_date_uk: string;
  payload_json: string;
  status: OfflineMutationStatus;
  retry_count: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

let offlineDbInstance: any | null = null;
let offlineSchemaReady = false;

function getOfflineDb(): any | null {
  if (offlineDbInstance) return offlineDbInstance;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sqlite = require("expo-sqlite");
    if (typeof sqlite?.openDatabaseSync !== "function") return null;
    offlineDbInstance = sqlite.openDatabaseSync("macrostack_offline_v1.db");
    if (!offlineSchemaReady && offlineDbInstance) {
      offlineDbInstance.execSync(`
        CREATE TABLE IF NOT EXISTS offline_read_cache (
          user_id TEXT NOT NULL,
          cache_key TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, cache_key)
        );
        CREATE INDEX IF NOT EXISTS idx_offline_read_cache_user
          ON offline_read_cache (user_id);

        CREATE TABLE IF NOT EXISTS offline_mutation_queue (
          client_mutation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          operation TEXT NOT NULL,
          captured_date_uk TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          retry_count INTEGER NOT NULL DEFAULT 0,
          next_retry_at TEXT,
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, client_mutation_id)
        );
        CREATE INDEX IF NOT EXISTS idx_offline_queue_user_status
          ON offline_mutation_queue (user_id, status, next_retry_at, created_at ASC);
      `);
      offlineSchemaReady = true;
    }
    return offlineDbInstance;
  } catch (err) {
    console.warn("[offlineStore] SQLite unavailable:", err);
    return null;
  }
}

export function generateClientMutationId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getUkTodayIsoDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function sanitizeReadCachePayload<T>(cacheKey: string, payload: T): T {
  if (cacheKey === "profile_snapshot" && payload && typeof payload === "object" && !Array.isArray(payload)) {
    const clone = { ...(payload as Record<string, unknown>) };
    delete clone.access_token;
    delete clone.refresh_token;
    delete clone.provider_token;
    delete clone.provider_refresh_token;
    delete clone.resolvedAvatarUrl;
    delete clone.resolvedTrainerAvatarUrl;
    delete clone.signedUrl;
    return clone as T;
  }
  return payload;
}

export async function setOfflineReadCache<T>(
  userId: string,
  cacheKey: string,
  payload: T
): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId || !cacheKey) return;
  try {
    const safePayload = sanitizeReadCachePayload(cacheKey, payload);
    await db.runAsync(
      `INSERT INTO offline_read_cache (user_id, cache_key, payload_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, cache_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [userId, cacheKey, JSON.stringify(safePayload), new Date().toISOString()]
    );
  } catch (err) {
    console.warn("[offlineStore] setOfflineReadCache warning:", err);
  }
}

export async function getOfflineReadCache<T>(
  userId: string,
  cacheKey: string
): Promise<T | null> {
  const db = getOfflineDb();
  if (!db || !userId || !cacheKey) return null;
  try {
    const row = await db.getFirstAsync(
      `SELECT payload_json FROM offline_read_cache WHERE user_id = ? AND cache_key = ? LIMIT 1`,
      [userId, cacheKey]
    );
    if (!row || typeof row.payload_json !== "string") return null;
    return JSON.parse(row.payload_json) as T;
  } catch {
    return null;
  }
}

export async function enqueueOfflineMutation(params: {
  userId: string;
  entityType: OfflineEntityType;
  operation: OfflineOperation;
  capturedDateUk?: string;
  payload: Record<string, unknown>;
  clientMutationId?: string;
}): Promise<string | null> {
  const db = getOfflineDb();
  const { userId, entityType, operation, payload } = params;
  if (!db || !userId) return null;

  const now = new Date().toISOString();
  const capturedDateUk = params.capturedDateUk || getUkTodayIsoDate();
  const mutationId = params.clientMutationId || generateClientMutationId();

  try {
    if (entityType === "shopping_list") {
      await db.runAsync(
        `DELETE FROM offline_mutation_queue
         WHERE user_id = ? AND entity_type = ? AND status = 'pending'`,
        [userId, entityType]
      );
    } else if (entityType === "weight_log") {
      await db.runAsync(
        `DELETE FROM offline_mutation_queue
         WHERE user_id = ? AND entity_type = 'weight_log' AND captured_date_uk = ? AND status = 'pending'`,
        [userId, capturedDateUk]
      );
    } else if (entityType === "body_measurement") {
      const site = typeof payload.site === "string" ? payload.site : "";
      const measuredDate =
        typeof payload.measured_date === "string"
          ? payload.measured_date
          : capturedDateUk;
      if (site) {
        const pendingRows: OfflineMutationRow[] =
          (await db.getAllAsync(
            `SELECT client_mutation_id, payload_json FROM offline_mutation_queue
             WHERE user_id = ? AND entity_type = 'body_measurement' AND status = 'pending'`,
            [userId]
          )) || [];
        for (const r of pendingRows) {
          try {
            const p = JSON.parse(r.payload_json);
            if (p?.site === site && (p?.measured_date || capturedDateUk) === measuredDate) {
              await db.runAsync(
                `DELETE FROM offline_mutation_queue WHERE user_id = ? AND client_mutation_id = ?`,
                [userId, r.client_mutation_id]
              );
            }
          } catch {
            // Ignore malformed row
          }
        }
      }
    }

    await db.runAsync(
      `INSERT INTO offline_mutation_queue (
        client_mutation_id, user_id, entity_type, operation, captured_date_uk,
        payload_json, status, retry_count, next_retry_at, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, NULL, NULL, ?, ?)`,
      [
        mutationId,
        userId,
        entityType,
        operation,
        capturedDateUk,
        JSON.stringify(payload),
        now,
        now,
      ]
    );
    return mutationId;
  } catch (err) {
    console.warn("[offlineStore] enqueueOfflineMutation warning:", err);
    return null;
  }
}

export async function deleteOfflineWorkoutMutation(
  userId: string,
  clientMutationId: string
): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId || !clientMutationId) return;
  try {
    await db.runAsync(
      `DELETE FROM offline_mutation_queue
       WHERE user_id = ? AND entity_type = 'workout_session' AND client_mutation_id = ?`,
      [userId, clientMutationId]
    );
  } catch (err) {
    console.warn("[offlineStore] deleteOfflineWorkoutMutation warning:", err);
  }
}

export async function deleteOfflineDailyLogInsertMutation(
  userId: string,
  clientMutationId: string
): Promise<boolean> {
  const db = getOfflineDb();
  if (!db || !userId || !clientMutationId) return false;
  try {
    const existing = await db.getFirstAsync(
      `SELECT client_mutation_id FROM offline_mutation_queue
       WHERE user_id = ? AND entity_type = 'daily_log' AND operation = 'insert' AND client_mutation_id = ?
       LIMIT 1`,
      [userId, clientMutationId]
    );
    if (!existing) return false;
    await db.runAsync(
      `DELETE FROM offline_mutation_queue
       WHERE user_id = ? AND entity_type = 'daily_log' AND operation = 'insert' AND client_mutation_id = ?`,
      [userId, clientMutationId]
    );
    return true;
  } catch (err) {
    console.warn("[offlineStore] deleteOfflineDailyLogInsertMutation warning:", err);
    return false;
  }
}

export async function listDueOfflineMutations(
  userId: string,
  limit: number = 10,
  options?: { ignoreBackoff?: boolean }
): Promise<OfflineMutationRow[]> {
  const db = getOfflineDb();
  if (!db || !userId) return [];
  const safeLimit = Math.max(1, Math.min(20, Math.round(limit)));
  const nowIso = new Date().toISOString();
  const ignoreBackoff = Boolean(options?.ignoreBackoff);
  try {
    const rows = ignoreBackoff
      ? await db.getAllAsync(
          `SELECT * FROM offline_mutation_queue
           WHERE user_id = ?
             AND status IN ('pending', 'failed')
             AND retry_count < 5
           ORDER BY created_at ASC
           LIMIT ?`,
          [userId, safeLimit]
        )
      : await db.getAllAsync(
          `SELECT * FROM offline_mutation_queue
           WHERE user_id = ?
             AND status IN ('pending', 'failed')
             AND retry_count < 5
             AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC
           LIMIT ?`,
          [userId, nowIso, safeLimit]
        );
    return Array.isArray(rows) ? (rows as OfflineMutationRow[]) : [];
  } catch {
    return [];
  }
}
export async function countPendingOfflineMutations(userId: string): Promise<number> {
  const db = getOfflineDb();
  if (!db || !userId) return 0;
  try {
    const row = await db.getFirstAsync(
      `SELECT COUNT(*) AS cnt FROM offline_mutation_queue
       WHERE user_id = ? AND status IN ('pending', 'syncing', 'failed')`,
      [userId]
    );
    return Number(row?.cnt) || 0;
  } catch {
    return 0;
  }
}

export async function markMutationSyncing(
  userId: string,
  clientMutationId: string
): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId || !clientMutationId) return;
  try {
    await db.runAsync(
      `UPDATE offline_mutation_queue
       SET status = 'syncing', updated_at = ?
       WHERE user_id = ? AND client_mutation_id = ?`,
      [new Date().toISOString(), userId, clientMutationId]
    );
  } catch {
    // Non-blocking
  }
}

export async function markMutationSynced(
  userId: string,
  clientMutationId: string
): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId || !clientMutationId) return;
  try {
    await db.runAsync(
      `DELETE FROM offline_mutation_queue WHERE user_id = ? AND client_mutation_id = ?`,
      [userId, clientMutationId]
    );
  } catch {
    // Non-blocking
  }
}

const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

export async function markMutationFailed(
  userId: string,
  clientMutationId: string,
  prevRetryCount: number,
  reason: string
): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId || !clientMutationId) return;
  const nextRetry = prevRetryCount + 1;
  const delayMs = BACKOFF_MS[Math.min(BACKOFF_MS.length - 1, prevRetryCount)] ?? 300_000;
  const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
  const safeReason = reason.slice(0, 180);
  try {
    await db.runAsync(
      `UPDATE offline_mutation_queue
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = ?,
           updated_at = ?
       WHERE user_id = ? AND client_mutation_id = ?`,
      [nextRetry, nextRetryAt, safeReason, new Date().toISOString(), userId, clientMutationId]
    );
  } catch {
    // Non-blocking
  }
}

export async function resetStuckSyncingMutations(userId: string): Promise<void> {
  const db = getOfflineDb();
  if (!db || !userId) return;
  try {
    await db.runAsync(
      `UPDATE offline_mutation_queue
       SET status = 'pending', updated_at = ?
       WHERE user_id = ? AND status = 'syncing'`,
      [new Date().toISOString(), userId]
    );
  } catch {
    // Non-blocking
  }
}

export async function clearOfflineStoreForUser(userId?: string): Promise<void> {
  const db = getOfflineDb();
  if (!db) return;
  try {
    if (userId) {
      await db.runAsync(`DELETE FROM offline_read_cache WHERE user_id = ?`, [userId]);
      await db.runAsync(`DELETE FROM offline_mutation_queue WHERE user_id = ?`, [userId]);
    } else {
      await db.execSync(`
        DELETE FROM offline_read_cache;
        DELETE FROM offline_mutation_queue;
      `);
    }
  } catch (err) {
    console.warn("[offlineStore] clearOfflineStoreForUser warning:", err);
  }
}
