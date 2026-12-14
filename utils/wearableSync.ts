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
            const dateKey = rawStart.slice(0, 10);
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
