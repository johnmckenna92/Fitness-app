import { Linking, Platform } from "react-native";
import { setIsIntentionalBackground } from "./intentionalBackground";

export type WearableSyncStatus =
  | "synced"
  | "permission_required"
  | "sdk_unavailable"
  | "provider_update_required"
  | "error";

export interface WearableSyncResult {
  steps: number;
  calories: number;
  status: WearableSyncStatus;
  dataOrigins?: string[];
  error?: string;
}

export interface HealthConnectStepSource {
  packageName: string;
  steps: number;
}

export interface FetchWearableOptions {
  interactive?: boolean;
}

/**
 * Requests permissions and fetches today's live steps and active calories.
 * Zero mock data: defaults strictly to 0 on null/failure.
 */
export async function fetchLiveWearableData(
  options: FetchWearableOptions = {}
): Promise<WearableSyncResult> {
  const { interactive = false } = options;

  if (Platform.OS === "ios") {
    return fetchAppleHealthData();
  }
  if (Platform.OS === "android") {
    return fetchHealthConnectData(interactive);
  }
  return {
    steps: 0,
    calories: 0,
    status: "error",
    error: "Wearable sync not supported on this platform.",
  };
}

/**
 * Opens OS settings for health permissions.
 * On Android, attempts to open Health Connect settings directly.
 * Suppresses biometric lock before opening external OS settings.
 */
export async function openWearablePermissionsSettings(): Promise<void> {
  setIsIntentionalBackground(true);
  if (Platform.OS === "android") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const healthConnect = require("react-native-health-connect");
      if (typeof healthConnect.openHealthConnectSettings === "function") {
        healthConnect.openHealthConnectSettings();
        return;
      }
    } catch (err) {
      console.warn("[wearableSync] Failed to open Health Connect settings:", err);
    }
  }
  try {
    await Linking.openSettings();
  } catch (err) {
    console.warn("[wearableSync] Failed to open app settings:", err);
  }
}

/**
 * Opens Health Connect's Data & Access / App Priority management screen on Android.
 * Falls back to Health Connect settings or app settings if unavailable.
 */
export async function openHealthConnectDataManagement(): Promise<void> {
  setIsIntentionalBackground(true);
  if (Platform.OS === "android") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const healthConnect = require("react-native-health-connect");
      if (typeof healthConnect.openHealthConnectDataManagement === "function") {
        healthConnect.openHealthConnectDataManagement();
        return;
      }
      if (typeof healthConnect.openHealthConnectSettings === "function") {
        healthConnect.openHealthConnectSettings();
        return;
      }
    } catch (err) {
      console.warn("[wearableSync] Failed to open Health Connect data management:", err);
    }
  }
  try {
    await Linking.openSettings();
  } catch (err) {
    console.warn("[wearableSync] Failed to open app settings:", err);
  }
}

async function fetchAppleHealthData(): Promise<WearableSyncResult> {
  return new Promise<WearableSyncResult>((resolve) => {
    let AppleHealthKit: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      AppleHealthKit = require("react-native-health").default || require("react-native-health");
    } catch (err: any) {
      return resolve({
        steps: 0,
        calories: 0,
        status: "error",
        error: "HealthKit module unavailable: " + (err?.message || "Not installed"),
      });
    }

    if (!AppleHealthKit || typeof AppleHealthKit.initHealthKit !== "function") {
      return resolve({
        steps: 0,
        calories: 0,
        status: "error",
        error: "HealthKit unavailable.",
      });
    }

    const permissions = {
      permissions: {
        read: [
          AppleHealthKit.Constants?.Permissions?.StepCount || "Steps",
          AppleHealthKit.Constants?.Permissions?.ActiveEnergyBurned || "ActiveEnergyBurned",
        ],
        write: [],
      },
    };

    AppleHealthKit.initHealthKit(permissions, (initErr: string | null) => {
      if (initErr) {
        return resolve({
          steps: 0,
          calories: 0,
          status: "permission_required",
          error: `HealthKit permission error: ${initErr}`,
        });
      }

      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

      AppleHealthKit.getStepCount({ date: startOfDay.toISOString(), includeManuallyAdded: true }, (stepErr: string | null, res: any) => {
        const rawSteps = stepErr || !res || typeof res.value !== "number" ? 0 : res.value;
        const steps = Math.max(0, Math.round(rawSteps));

        AppleHealthKit.getActiveEnergyBurned({ startDate: startOfDay.toISOString(), endDate: now.toISOString() }, (calsErr: string | null, calsRes: any) => {
          let calories = 0;
          if (!calsErr && Array.isArray(calsRes)) {
            calories = calsRes.reduce((sum: number, it: any) => sum + (typeof it?.value === "number" ? it.value : 0), 0);
          } else if (!calsErr && calsRes && typeof calsRes.value === "number") {
            calories = calsRes.value;
          }

          resolve({
            steps,
            calories: Math.max(0, Math.round(calories)),
            status: stepErr || calsErr ? "error" : "synced",
            error: stepErr || calsErr ? `HealthKit read error: ${stepErr || calsErr}` : undefined,
          });
        });
      });
    });
  });
}

async function readAllHealthConnectRecords(
  readRecords: any,
  recordType: string,
  timeRangeFilter: { operator: "between"; startTime: string; endTime: string }
): Promise<any[]> {
  const all: any[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const res = await readRecords(recordType, {
      timeRangeFilter,
      pageSize: 1000,
      ...(pageToken ? { pageToken } : {}),
    });
    const records = res?.records || res?.result || [];
    if (Array.isArray(records)) {
      all.push(...records);
    }
    pageToken = typeof res?.pageToken === "string" && res.pageToken.length > 0 ? res.pageToken : undefined;
    pages += 1;
  } while (pageToken && pages < 20);
  return all;
}

/**
 * Queries today's Health Connect step totals grouped per contributing dataOrigin package.
 * Strictly local-only for on-device diagnostics (never sent to Supabase).
 */
export async function fetchHealthConnectStepSourcesToday(): Promise<HealthConnectStepSource[]> {
  if (Platform.OS !== "android") return [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const healthConnect = require("react-native-health-connect");
    const { initialize, getGrantedPermissions, aggregateRecord, readRecords } = healthConnect || {};
    if (!initialize || !getGrantedPermissions || !readRecords) return [];

    const isInitialized = await initialize();
    if (!isInitialized) return [];

    const grantedList = await getGrantedPermissions().catch(() => []);
    const hasStepsPermission =
      Array.isArray(grantedList) &&
      grantedList.some(
        (p: any) => p?.recordType === "Steps" && (p?.accessType === "read" || p?.accessType === 1)
      );
    if (!hasStepsPermission) return [];

    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const timeRangeFilter = {
      operator: "between" as const,
      startTime: startOfDay.toISOString(),
      endTime: endOfDay.toISOString(),
    };

    const records = await readAllHealthConnectRecords(readRecords, "Steps", timeRangeFilter);
    const rawCountsByOrigin = new Map<string, number>();
    for (const rec of records) {
      const origin = rec?.metadata?.dataOrigin;
      if (typeof origin === "string" && origin.length > 0) {
        const count = typeof rec?.count === "number" ? rec.count : 0;
        rawCountsByOrigin.set(origin, (rawCountsByOrigin.get(origin) ?? 0) + count);
      }
    }

    const sources: HealthConnectStepSource[] = [];
    for (const [packageName, rawSum] of rawCountsByOrigin.entries()) {
      let originSteps = rawSum;
      if (typeof aggregateRecord === "function") {
        try {
          const aggRes = await aggregateRecord({
            recordType: "Steps",
            timeRangeFilter,
            dataOriginFilter: [packageName],
          });
          if (typeof aggRes?.COUNT_TOTAL === "number") {
            originSteps = aggRes.COUNT_TOTAL;
          }
        } catch {
          // Keep rawSum fallback for this origin
        }
      }
      sources.push({ packageName, steps: Math.max(0, Math.round(originSteps)) });
    }

    return sources.sort((a, b) => b.steps - a.steps);
  } catch (err) {
    console.warn("[wearableSync] fetchHealthConnectStepSourcesToday warning:", err);
    return [];
  }
}

async function fetchHealthConnectData(interactive: boolean): Promise<WearableSyncResult> {
  try {
    let healthConnect: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      healthConnect = require("react-native-health-connect");
    } catch (err: any) {
      return {
        steps: 0,
        calories: 0,
        status: "error",
        error: "Health Connect unavailable: " + (err?.message || "Not installed"),
      };
    }

    const {
      initialize,
      getSdkStatus,
      getGrantedPermissions,
      requestPermission,
      aggregateRecord,
      readRecords,
      SdkAvailabilityStatus,
    } = healthConnect;

    if (!initialize || !getGrantedPermissions || !requestPermission) {
      return {
        steps: 0,
        calories: 0,
        status: "error",
        error: "Health Connect APIs unavailable.",
      };
    }

    // 1. Check SDK availability status
    if (typeof getSdkStatus === "function" && SdkAvailabilityStatus) {
      try {
        const sdkStatus = await getSdkStatus();
        if (sdkStatus === SdkAvailabilityStatus.SDK_UNAVAILABLE) {
          return {
            steps: 0,
            calories: 0,
            status: "sdk_unavailable",
            error: "Health Connect is not available on this device.",
          };
        }
        if (sdkStatus === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
          return {
            steps: 0,
            calories: 0,
            status: "provider_update_required",
            error: "Health Connect requires an update via Google Play.",
          };
        }
      } catch (sdkErr: any) {
        console.warn("[wearableSync] getSdkStatus warning:", sdkErr?.message);
      }
    }

    // 2. Initialize Health Connect client
    const isInitialized = await initialize();
    if (!isInitialized) {
      return {
        steps: 0,
        calories: 0,
        status: "error",
        error: "Failed to initialize Health Connect.",
      };
    }

    // 3. Inspect currently granted permissions
    let grantedList: any[] = [];
    try {
      grantedList = await getGrantedPermissions();
    } catch (gpErr: any) {
      console.warn("[wearableSync] getGrantedPermissions warning:", gpErr?.message);
    }

    const isStepsGranted = (list: any[]) =>
      Array.isArray(list) &&
      list.some(
        (p: any) =>
          p?.recordType === "Steps" && (p?.accessType === "read" || p?.accessType === 1)
      );

    let hasStepsPermission = isStepsGranted(grantedList);

    // 4. If permissions are missing, only prompt if interactive is explicitly true
    if (!hasStepsPermission) {
      if (!interactive) {
        return {
          steps: 0,
          calories: 0,
          status: "permission_required",
          error: "Health Connect permission required.",
        };
      }

      // Suppress biometric lock before opening the native permission sheet
      setIsIntentionalBackground(true);

      const requested = await requestPermission([
        { accessType: "read", recordType: "Steps" },
        { accessType: "read", recordType: "ActiveCaloriesBurned" },
      ]);

      hasStepsPermission = isStepsGranted(requested);

      if (!hasStepsPermission) {
        return {
          steps: 0,
          calories: 0,
          status: "permission_required",
          error: "Health Connect permissions denied. Enable access in Health Connect Settings.",
        };
      }
    }

    // 5. Query daily aggregated metrics using full local calendar day [00:00:00.000, 23:59:59.999]
    // so bucketed tracker records near `now` are not clipped at the boundary.
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const timeRangeFilter = {
      operator: "between" as const,
      startTime: startOfDay.toISOString(),
      endTime: endOfDay.toISOString(),
    };

    let steps = 0;
    let dataOrigins: string[] = [];
    try {
      if (typeof aggregateRecord === "function") {
        const aggRes = await aggregateRecord({
          recordType: "Steps",
          timeRangeFilter,
        });
        if (Array.isArray(aggRes?.dataOrigins)) {
          dataOrigins = aggRes.dataOrigins.filter((o: unknown): o is string => typeof o === "string");
        }
        if (typeof aggRes?.COUNT_TOTAL === "number") {
          steps = aggRes.COUNT_TOTAL;
        } else {
          throw new Error("Missing COUNT_TOTAL");
        }
      } else {
        throw new Error("aggregateRecord not available");
      }
    } catch {
      // Fallback to paginated readRecords
      try {
        const records = await readAllHealthConnectRecords(readRecords, "Steps", timeRangeFilter);
        const originSet = new Set<string>(dataOrigins);
        steps = records.reduce((acc: number, it: any) => {
          if (typeof it?.metadata?.dataOrigin === "string") {
            originSet.add(it.metadata.dataOrigin);
          }
          return acc + (typeof it?.count === "number" ? it.count : 0);
        }, 0);
        dataOrigins = Array.from(originSet);
      } catch (e: any) {
        console.warn("[wearableSync] Steps read fallback error:", e);
      }
    }

    let calories = 0;
    try {
      if (typeof aggregateRecord === "function") {
        const aggRes = await aggregateRecord({
          recordType: "ActiveCaloriesBurned",
          timeRangeFilter,
        });
        const kcal = aggRes?.ACTIVE_CALORIES_TOTAL?.inKilocalories;
        if (typeof kcal === "number") {
          calories = kcal;
        } else {
          throw new Error("Missing ACTIVE_CALORIES_TOTAL");
        }
      } else {
        throw new Error("aggregateRecord not available");
      }
    } catch {
      // Fallback to paginated readRecords
      try {
        const records = await readAllHealthConnectRecords(
          readRecords,
          "ActiveCaloriesBurned",
          timeRangeFilter
        );
        calories = records.reduce((acc: number, it: any) => {
          const kcal =
            typeof it?.energy?.inKilocalories === "number"
              ? it.energy.inKilocalories
              : typeof it?.energy?.inCalories === "number"
              ? it.energy.inCalories / 1000
              : 0;
          return acc + kcal;
        }, 0);
      } catch (e: any) {
        console.warn("[wearableSync] Calories read fallback error:", e);
      }
    }

    return {
      steps: Math.max(0, Math.round(steps)),
      calories: Math.max(0, Math.round(calories)),
      status: "synced",
      dataOrigins,
    };
  } catch (err: any) {
    return {
      steps: 0,
      calories: 0,
      status: "error",
      error: err?.message || "Health Connect sync failed.",
    };
  }
}

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Backfills the last `days` (default 14) of daily step totals from Android Health Connect.
 * Stays within Health Connect's default 30-day historical read window (no extra permission needed).
 * Strictly local-only: callers persist to on-device cache, never to Supabase.
 */
export async function fetchHealthConnectStepsBackfill(
  days: number = 14
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  if (Platform.OS !== "android") return result;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const healthConnect = require("react-native-health-connect");
    const {
      initialize,
      getGrantedPermissions,
      aggregateGroupByPeriod,
      aggregateRecord,
      readRecords,
    } = healthConnect || {};

    if (!initialize || !getGrantedPermissions) return result;

    const isInitialized = await initialize();
    if (!isInitialized) return result;

    const grantedList = await getGrantedPermissions().catch(() => []);
    const hasStepsPermission =
      Array.isArray(grantedList) &&
      grantedList.some(
        (p: any) =>
          p?.recordType === "Steps" && (p?.accessType === "read" || p?.accessType === 1)
      );

    if (!hasStepsPermission) return result;

    const now = new Date();
    const safeDays = Math.min(Math.max(1, days), 30);

    // Pre-populate all calendar days in the window so sparse Health Connect buckets
    // (days with 0 steps omitted by aggregateGroupByPeriod) still map cleanly.
    for (let offset = safeDays - 1; offset >= 0; offset--) {
      const targetDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      result[toLocalDateKey(targetDay)] = 0;
    }

    const rangeStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - (safeDays - 1),
      0,
      0,
      0,
      0
    );
    const rangeEnd = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59,
      999
    );

    if (typeof aggregateGroupByPeriod === "function") {
      try {
        const buckets = await aggregateGroupByPeriod({
          recordType: "Steps",
          timeRangeFilter: {
            operator: "between",
            startTime: rangeStart.toISOString(),
            endTime: rangeEnd.toISOString(),
          },
          timeRangeSlicer: {
            period: "DAYS",
            length: 1,
          },
        });

        if (Array.isArray(buckets)) {
          for (const bucket of buckets) {
            const rawStart = typeof bucket?.startTime === "string" ? bucket.startTime : "";
            const parsedStart = rawStart ? new Date(rawStart) : null;
            const dateKey =
              parsedStart && !Number.isNaN(parsedStart.getTime())
                ? toLocalDateKey(parsedStart)
                : rawStart.slice(0, 10);
            if (dateKey && Object.prototype.hasOwnProperty.call(result, dateKey)) {
              const count =
                typeof bucket?.result?.COUNT_TOTAL === "number" ? bucket.result.COUNT_TOTAL : 0;
              result[dateKey] = Math.max(0, Math.round(count));
            }
          }
          return result;
        }
      } catch (groupErr) {
        console.warn("[wearableSync] aggregateGroupByPeriod fallback:", groupErr);
      }
    }

    for (let offset = 0; offset < safeDays; offset++) {
      const targetDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const startOfDay = new Date(
        targetDay.getFullYear(),
        targetDay.getMonth(),
        targetDay.getDate(),
        0,
        0,
        0,
        0
      );
      const endOfDay = new Date(
        targetDay.getFullYear(),
        targetDay.getMonth(),
        targetDay.getDate(),
        23,
        59,
        59,
        999
      );

      const timeRangeFilter = {
        operator: "between" as const,
        startTime: startOfDay.toISOString(),
        endTime: endOfDay.toISOString(),
      };

      let daySteps = 0;
      try {
        if (typeof aggregateRecord === "function") {
          const aggRes = await aggregateRecord({
            recordType: "Steps",
            timeRangeFilter,
          });
          if (typeof aggRes?.COUNT_TOTAL === "number") {
            daySteps = aggRes.COUNT_TOTAL;
          } else {
            throw new Error("Missing COUNT_TOTAL");
          }
        } else {
          throw new Error("aggregateRecord unavailable");
        }
      } catch {
        try {
          if (typeof readRecords === "function") {
            const records = await readAllHealthConnectRecords(readRecords, "Steps", timeRangeFilter);
            daySteps = records.reduce(
              (acc: number, it: any) => acc + (typeof it?.count === "number" ? it.count : 0),
              0
            );
          }
        } catch {
          daySteps = 0;
        }
      }

      result[toLocalDateKey(targetDay)] = Math.max(0, Math.round(daySteps));
    }
  } catch (err) {
    console.warn("[wearableSync] 14-day backfill warning:", err);
  }

  return result;
}

export const HEALTH_CONNECT_READ_PERMISSIONS = [
  { accessType: "read", recordType: "Steps" },
  { accessType: "read", recordType: "ExerciseSession" },
  { accessType: "read", recordType: "ActiveCaloriesBurned" },
  { accessType: "read", recordType: "TotalCaloriesBurned" },
  { accessType: "read", recordType: "HeartRate" },
  { accessType: "read", recordType: "RestingHeartRate" },
  { accessType: "read", recordType: "SleepSession" },
  { accessType: "read", recordType: "Weight" },
] as const;

export async function requestAllHealthConnectPermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const healthConnect = require("react-native-health-connect");
    const { initialize, requestPermission } = healthConnect || {};
    if (!initialize || !requestPermission) return false;
    const ok = await initialize();
    if (!ok) return false;
    setIsIntentionalBackground(true);
    const granted = await requestPermission([...HEALTH_CONNECT_READ_PERMISSIONS]);
    return Array.isArray(granted) && granted.some((p: any) => p?.recordType === "Steps");
  } catch (err) {
    console.warn("[wearableSync] requestAllHealthConnectPermissions warning:", err);
    return false;
  }
}

export async function syncFullHealthConnectToLocalStore(
  userId: string,
  options: { interactive?: boolean; days?: number } = {}
): Promise<{ status: WearableSyncStatus; daysSynced: number }> {
  if (!userId || Platform.OS !== "android") {
    return { status: "sdk_unavailable", daysSynced: 0 };
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const healthConnect = require("react-native-health-connect");
    const { initialize, getGrantedPermissions, aggregateRecord, readRecords } = healthConnect || {};
    if (!initialize || !getGrantedPermissions) {
      return { status: "error", daysSynced: 0 };
    }

    const ok = await initialize();
    if (!ok) return { status: "error", daysSynced: 0 };

    if (options.interactive) {
      await requestAllHealthConnectPermissions();
    }

    const grantedList: any[] = await getGrantedPermissions().catch(() => []);
    const hasRecord = (type: string) =>
      Array.isArray(grantedList) &&
      grantedList.some((p: any) => p?.recordType === type && (p?.accessType === "read" || p?.accessType === 1));

    if (!hasRecord("Steps")) {
      return { status: "permission_required", daysSynced: 0 };
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const localStore = require("../services/localHealthStore");
    const days = Math.min(Math.max(1, options.days ?? 14), 30);
    const now = new Date();
    const stepsByDate = await fetchHealthConnectStepsBackfill(days);

    const startRange = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);
    const endRange = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const fullFilter = { operator: "between" as const, startTime: startRange.toISOString(), endTime: endRange.toISOString() };

    const exerciseRecords = hasRecord("ExerciseSession") && readRecords
      ? await readAllHealthConnectRecords(readRecords, "ExerciseSession", fullFilter).catch(() => [])
      : [];
    const rhrRecords = hasRecord("RestingHeartRate") && readRecords
      ? await readAllHealthConnectRecords(readRecords, "RestingHeartRate", fullFilter).catch(() => [])
      : [];
    const sleepRecords = hasRecord("SleepSession") && readRecords
      ? await readAllHealthConnectRecords(readRecords, "SleepSession", fullFilter).catch(() => [])
      : [];
    const hrRecords = hasRecord("HeartRate") && readRecords
      ? await readAllHealthConnectRecords(readRecords, "HeartRate", fullFilter).catch(() => [])
      : [];

    const rhrByDate = new Map<string, number>();
    for (const r of rhrRecords) {
      const parsed = typeof r?.time === "string" ? new Date(r.time) : null;
      const d = parsed && !Number.isNaN(parsed.getTime()) ? toLocalDateKey(parsed) : "";
      const bpm = typeof r?.beatsPerMinute === "number" ? Math.round(r.beatsPerMinute) : 0;
      if (d && bpm > 0) rhrByDate.set(d, bpm);
    }

    const sleepByDate = new Map<string, number>();
    for (const s of sleepRecords) {
      const startMs = Date.parse(s?.startTime || "");
      const endMs = Date.parse(s?.endTime || "");
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        const d = toLocalDateKey(new Date(endMs));
        sleepByDate.set(d, (sleepByDate.get(d) ?? 0) + Math.round((endMs - startMs) / 60_000));
      }
    }

    const hrByDate = new Map<string, number[]>();
    for (const rec of hrRecords) {
      const samples = Array.isArray(rec?.samples) ? rec.samples : [];
      for (const sm of samples) {
        const parsed = typeof sm?.time === "string" ? new Date(sm.time) : null;
        const d = parsed && !Number.isNaN(parsed.getTime()) ? toLocalDateKey(parsed) : "";
        const bpm = typeof sm?.beatsPerMinute === "number" ? sm.beatsPerMinute : 0;
        if (d && bpm > 25) {
          const arr = hrByDate.get(d) ?? [];
          arr.push(bpm);
          hrByDate.set(d, arr);
        }
      }
    }

    for (let offset = 0; offset < days; offset++) {
      const dObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const dateStr = toLocalDateKey(dObj);
      const dayFilter = {
        operator: "between" as const,
        startTime: new Date(dObj.getFullYear(), dObj.getMonth(), dObj.getDate(), 0, 0, 0, 0).toISOString(),
        endTime: new Date(dObj.getFullYear(), dObj.getMonth(), dObj.getDate(), 23, 59, 59, 999).toISOString(),
      };

      let activeKcal = 0;
      if (hasRecord("ActiveCaloriesBurned") && typeof aggregateRecord === "function") {
        try {
          const agg = await aggregateRecord({ recordType: "ActiveCaloriesBurned", timeRangeFilter: dayFilter });
          activeKcal = Math.max(0, Math.round(agg?.ACTIVE_CALORIES_TOTAL?.inKilocalories || 0));
        } catch {
          // ignore
        }
      }

      let totalKcal: number | null = null;
      if (hasRecord("TotalCaloriesBurned") && typeof aggregateRecord === "function") {
        try {
          const agg = await aggregateRecord({ recordType: "TotalCaloriesBurned", timeRangeFilter: dayFilter });
          const val = agg?.ENERGY_TOTAL?.inKilocalories;
          if (typeof val === "number" && val > 0) totalKcal = Math.round(val);
        } catch {
          // ignore
        }
      }

      const dayHrs = hrByDate.get(dateStr) ?? [];
      await localStore.upsertDailyHealthMetrics(userId, {
        date: dateStr,
        steps: stepsByDate[dateStr] ?? 0,
        active_kcal: activeKcal,
        total_kcal: totalKcal,
        avg_hr_bpm: dayHrs.length > 0 ? Math.round(dayHrs.reduce((a, b) => a + b, 0) / dayHrs.length) : null,
        max_hr_bpm: dayHrs.length > 0 ? Math.round(Math.max(...dayHrs)) : null,
        resting_hr_bpm: rhrByDate.get(dateStr) ?? null,
        sleep_minutes: sleepByDate.get(dateStr) ?? null,
        weight_kg: null,
        data_origins_json: "[]",
      });
    }

    if (exerciseRecords.length > 0) {
      const mapped = exerciseRecords.map((ex: any, idx: number) => {
        const startMs = Date.parse(ex?.startTime || "");
        const endMs = Date.parse(ex?.endTime || "");
        const dur = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
          ? Math.max(1, Math.round((endMs - startMs) / 60_000))
          : 30;
        const typeLabel = String(ex?.exerciseType ?? "Workout").replace(/_/g, " ");
        return {
          id: ex?.metadata?.id ? `hc_${ex.metadata.id}` : `hc_${ex?.startTime || idx}`,
          source: "health_connect" as const,
          exercise_type: typeLabel,
          title: ex?.title || typeLabel,
          start_time: ex?.startTime || new Date().toISOString(),
          end_time: ex?.endTime || new Date().toISOString(),
          duration_minutes: dur,
          active_kcal: null,
          avg_hr_bpm: null,
          max_hr_bpm: null,
          notes: ex?.notes || null,
        };
      });
      await localStore.upsertHealthConnectWorkouts(userId, mapped);
    }

    return { status: "synced", daysSynced: days };
  } catch (err) {
    console.warn("[wearableSync] syncFullHealthConnectToLocalStore warning:", err);
    return { status: "error", daysSynced: 0 };
  }
}


