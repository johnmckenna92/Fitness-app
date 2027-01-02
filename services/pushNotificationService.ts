import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { supabase } from "../lib/supabase";
import {
  dismissOngoingWorkoutNotification,
  OngoingWorkoutNotificationMode,
  OngoingWorkoutNotificationOptions,
  syncOngoingWorkoutNotification,
} from "../modules/workout-timer-notification";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";

export {
  dismissOngoingWorkoutNotification,
  syncOngoingWorkoutNotification,
};
export type {
  OngoingWorkoutNotificationMode,
  OngoingWorkoutNotificationOptions,
};

/**
 * Safely loads expo-notifications at runtime so Metro reloads on older dev-client APKs
 * (built before expo-notifications was added) never crash with missing native modules.
 */
export function getNotificationsModule(): typeof import("expo-notifications") | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-notifications");
    if (!mod || typeof mod.getExpoPushTokenAsync !== "function") {
      return null;
    }
    return mod;
  } catch {
    return null;
  }
}

export async function configureNotificationHandler(): Promise<void> {
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) return;

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    if (Platform.OS === "android" && typeof Notifications.setNotificationChannelAsync === "function") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Default",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
  } catch (err) {
    console.warn("[pushNotificationService] Notification handler setup skipped:", err);
  }
}

export async function getOsNotificationPermissionStatus(): Promise<
  "granted" | "denied" | "undetermined" | "unavailable"
> {
  if (Platform.OS === "web") return "unavailable";
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) return "unavailable";
    const { status } = await Notifications.getPermissionsAsync();
    if (status === "granted" || status === "denied" || status === "undetermined") {
      return status;
    }
    return "undetermined";
  } catch {
    return "unavailable";
  }
}

export async function requestOsNotificationPermission(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) return false;
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    if (existingStatus === "granted") return true;
    setIsIntentionalBackground(true);
    const { status } = await Notifications.requestPermissionsAsync();
    return status === "granted";
  } catch {
    return false;
  }
}

export async function deactivateDevicePushToken(userId: string): Promise<void> {
  if (!userId) return;
  await releaseDevicePushToken();
}

export async function releaseDevicePushToken(token?: string | null): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    await Promise.race([
      supabase.rpc("release_device_push_token" as any, {
        p_token: token ? token.trim() : null,
      }),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch (err) {
    console.warn("[pushNotificationService] releaseDevicePushToken warning:", err);
  }
}

export async function clearAllLocalNotificationsOnSignOut(): Promise<void> {
  if (Platform.OS === "web") return;
  dismissOngoingWorkoutNotification();
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) return;
    if (typeof Notifications.cancelAllScheduledNotificationsAsync === "function") {
      await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
    }
    if (typeof Notifications.dismissAllNotificationsAsync === "function") {
      await Notifications.dismissAllNotificationsAsync().catch(() => {});
    }
  } catch (err) {
    console.warn("[pushNotificationService] Failed clearing local notifications on sign-out:", err);
  }
}

export type PushTokenRegistrationStatus =
  | "registered"
  | "permission_denied"
  | "fcm_config_missing"
  | "network_error"
  | "rpc_rejected"
  | "unavailable";

export interface PushTokenRegistrationResult {
  status: PushTokenRegistrationStatus;
  token: string | null;
}

export async function registerDevicePushTokenWithStatus(
  userId: string,
  options?: { requestPermission?: boolean }
): Promise<PushTokenRegistrationResult> {
  if (!userId || Platform.OS === "web") {
    return { status: "unavailable", token: null };
  }

  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) {
      return { status: "unavailable", token: null };
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      if (!options?.requestPermission) {
        return { status: "permission_denied", token: null };
      }
      setIsIntentionalBackground(true);
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      return { status: "permission_denied", token: null };
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as any)?.easConfig?.projectId;

    if (!projectId) {
      return { status: "fcm_config_missing", token: null };
    }

    let token: string | undefined;
    try {
      const tokenRes = await Notifications.getExpoPushTokenAsync({ projectId });
      token = tokenRes?.data?.trim();
    } catch (tokenErr: any) {
      const msg = String(tokenErr?.message || "").toLowerCase();
      if (msg.includes("firebase") || msg.includes("fcm") || msg.includes("senderid") || msg.includes("credentials")) {
        console.warn("[pushNotificationService] Push registration status: fcm_config_missing");
        return { status: "fcm_config_missing", token: null };
      }
      console.warn("[pushNotificationService] Push registration status: network_error");
      return { status: "network_error", token: null };
    }

    if (!token) {
      console.warn("[pushNotificationService] Push registration status: fcm_config_missing");
      return { status: "fcm_config_missing", token: null };
    }

    const { error: rpcError } = await supabase.rpc("claim_device_push_token" as any, {
      p_token: token,
      p_platform: Platform.OS,
    });

    if (rpcError) {
      console.warn("[pushNotificationService] Push registration status: rpc_rejected");
      return { status: "rpc_rejected", token: null };
    }

    return { status: "registered", token };
  } catch {
    return { status: "network_error", token: null };
  }
}

export async function registerDevicePushToken(
  userId: string,
  options?: { requestPermission?: boolean }
): Promise<string | null> {
  const res = await registerDevicePushTokenWithStatus(userId, options);
  return res.token;
}

const WEIGH_IN_NOTIF_IDS_KEY_PREFIX = "@local_weigh_in_notif_ids_";
const WEIGH_IN_NOTIF_ID_PREFIX = "weigh_in_day_";
let weighInSyncQueue: Promise<void> = Promise.resolve();

async function sweepExistingWeighInNotifications(
  Notifications: NonNullable<ReturnType<typeof getNotificationsModule>>
): Promise<void> {
  if (typeof Notifications.getAllScheduledNotificationsAsync !== "function") return;
  if (typeof Notifications.cancelScheduledNotificationAsync !== "function") return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const toCancel = scheduled.filter((item: any) => {
      const id = String(item?.identifier ?? "");
      const title = String(item?.content?.title ?? "");
      return (
        id.startsWith(WEIGH_IN_NOTIF_ID_PREFIX) ||
        title === "Scheduled Weigh-In" ||
        title === "Morning Weigh-In"
      );
    });
    await Promise.all(
      toCancel.map((item: any) =>
        Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => {})
      )
    );
  } catch {
    // Non-blocking sweep
  }
}

export async function cancelLocalWeighInReminders(userId: string): Promise<void> {
  if (!userId || Platform.OS === "web") return;
  try {
    const Notifications = getNotificationsModule();
    const storageKey = `${WEIGH_IN_NOTIF_IDS_KEY_PREFIX}${userId}`;
    const raw = await AsyncStorage.getItem(storageKey);
    if (raw && Notifications && typeof Notifications.cancelScheduledNotificationAsync === "function") {
      const ids: unknown = JSON.parse(raw);
      if (Array.isArray(ids)) {
        await Promise.all(
          ids
            .filter((id): id is string => typeof id === "string" && id.length > 0)
            .map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {}))
        );
      }
    }
    if (Notifications) {
      await sweepExistingWeighInNotifications(Notifications);
    }
    await AsyncStorage.removeItem(storageKey);
  } catch (err) {
    console.warn("[pushNotificationService] Failed cancelling weigh-in reminders:", err);
  }
}

export async function suppressTodayWeighInReminder(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.cancelScheduledNotificationAsync !== "function") {
      return;
    }
    const todayWeekday = new Date().getDay();
    await Notifications.cancelScheduledNotificationAsync(`${WEIGH_IN_NOTIF_ID_PREFIX}${todayWeekday}`).catch(() => {});
  } catch {
    // Non-blocking
  }
}

export function syncLocalWeighInReminder(params: {
  userId: string;
  days: number[];
  time: string;
  hasLoggedToday?: boolean;
  muteWhenWeighingDaily?: boolean;
  weighInDaysLast7?: number;
}): Promise<void> {
  const run = weighInSyncQueue.then(async () => {
    const {
      userId,
      days,
      time,
      hasLoggedToday = false,
      muteWhenWeighingDaily = false,
      weighInDaysLast7 = 0,
    } = params;
    if (!userId || Platform.OS === "web") return;

    try {
      const Notifications = getNotificationsModule();
      if (!Notifications || typeof Notifications.scheduleNotificationAsync !== "function") {
        return;
      }

      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      if (existingStatus !== "granted") {
        return;
      }

      await cancelLocalWeighInReminders(userId);

      // Smart suppression for daily weighers (5+ of last 7 days) when opted in
      if (muteWhenWeighingDaily && weighInDaysLast7 >= 5) {
        return;
      }

      const todayWeekday = new Date().getDay();
      const uniqueDays = Array.from(
        new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
      ).filter((d) => !(hasLoggedToday && d === todayWeekday));
      if (uniqueDays.length === 0) return;

      const [hourStr, minuteStr] = (time || "08:00").split(":");
      const hour = Math.min(23, Math.max(0, parseInt(hourStr, 10) || 8));
      const minute = Math.min(59, Math.max(0, parseInt(minuteStr, 10) || 0));

      const weeklyTriggerType =
        (Notifications as any).SchedulableTriggerInputTypes?.WEEKLY ?? "weekly";

      const scheduledIds: string[] = [];
      for (const day of uniqueDays) {
        // expo-notifications weekly trigger uses weekday 1 (Sunday) .. 7 (Saturday)
        const expoWeekday = (day % 7) + 1;
        const deterministicId = `${WEIGH_IN_NOTIF_ID_PREFIX}${day}`;
        const id = await Notifications.scheduleNotificationAsync({
          identifier: deterministicId,
          content: {
            title: "Morning Weigh-In",
            body: "Log your morning weight to keep your trend up to date.",
            sound: true,
            data: { route: "/weight" },
          },
          trigger: {
            type: weeklyTriggerType,
            weekday: expoWeekday,
            hour,
            minute,
          } as any,
        });
        if (id) scheduledIds.push(id);
      }

      if (scheduledIds.length > 0) {
        await AsyncStorage.setItem(
          `${WEIGH_IN_NOTIF_IDS_KEY_PREFIX}${userId}`,
          JSON.stringify(scheduledIds)
        );
      }
    } catch (err) {
      console.warn("[pushNotificationService] Local weigh-in reminder sync skipped:", err);
    }
  });
  weighInSyncQueue = run.catch(() => {});
  return run;
}

const MEASUREMENT_NOTIF_ID_PREFIX = "measurement_check_in_";

export async function syncLocalMeasurementCheckInReminders(params: {
  userId: string;
  hasPendingZones: boolean;
  requestId?: string | null;
  days: number[];
  time: string;
}): Promise<void> {
  const { userId, hasPendingZones, requestId, days, time } = params;
  if (!userId || Platform.OS === "web") return;

  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.getAllScheduledNotificationsAsync !== "function") {
      return;
    }

    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const existing = scheduled.filter((item: any) =>
      String(item?.identifier ?? "").startsWith(MEASUREMENT_NOTIF_ID_PREFIX)
    );
    await Promise.all(
      existing.map((item: any) =>
        Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => {})
      )
    );

    if (!hasPendingZones || !requestId) return;

    const [{ status }, coachAlertsRaw] = await Promise.all([
      Notifications.getPermissionsAsync(),
      AsyncStorage.getItem("@app_notif_prefs_coach").catch(() => null),
    ]);
    if (status !== "granted" || coachAlertsRaw !== "true") return;

    const [hourStr, minuteStr] = (time || "08:00").split(":");
    const hour = Math.min(23, Math.max(0, parseInt(hourStr, 10) || 8));
    const minute = Math.min(59, Math.max(0, parseInt(minuteStr, 10) || 0));
    const primaryDay = days[0] ?? 0;
    const expoWeekday = (primaryDay % 7) + 1;
    const weeklyTriggerType =
      (Notifications as any).SchedulableTriggerInputTypes?.WEEKLY ?? "weekly";

    await Notifications.scheduleNotificationAsync({
      identifier: `${MEASUREMENT_NOTIF_ID_PREFIX}${requestId}`,
      content: {
        title: "Body Measurement Check-In",
        body: "Your coach requested a body measurement update. Tap to log your sites.",
        sound: true,
        data: { route: `/body-measurements?requestId=${requestId}` },
      },
      trigger: {
        type: weeklyTriggerType,
        weekday: expoWeekday,
        hour,
        minute,
      } as any,
    });
  } catch (err) {
    console.warn("[pushNotificationService] Measurement reminder sync skipped:", err);
  }
}

export const WEEKLY_TASTE_CHECK_IN_NOTIF_ID = "weekly_taste_check_in";

export async function cancelWeeklyTasteCheckInReminder(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.cancelScheduledNotificationAsync !== "function") {
      return;
    }
    await Notifications.cancelScheduledNotificationAsync(WEEKLY_TASTE_CHECK_IN_NOTIF_ID).catch(() => {});
  } catch {
    // Non-blocking
  }
}

export async function syncWeeklyTasteCheckInReminder(params: {
  userId: string;
  isDue: boolean;
}): Promise<void> {
  const { userId, isDue } = params;
  if (!userId || Platform.OS === "web") return;

  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.scheduleNotificationAsync !== "function") {
      return;
    }

    await cancelWeeklyTasteCheckInReminder();
    if (!isDue) return;

    const [{ status }, pushRaw, mealsRaw] = await Promise.all([
      Notifications.getPermissionsAsync(),
      AsyncStorage.getItem("@app_notif_prefs_push").catch(() => null),
      AsyncStorage.getItem("@app_notif_prefs_meals").catch(() => null),
    ]);

    if (status !== "granted") return;
    if (pushRaw !== "true" && mealsRaw !== "true") return;

    const weeklyTriggerType =
      (Notifications as any).SchedulableTriggerInputTypes?.WEEKLY ?? "weekly";

    await Notifications.scheduleNotificationAsync({
      identifier: WEEKLY_TASTE_CHECK_IN_NOTIF_ID,
      content: {
        title: "Taste Check-In",
        body: "5 quick swipes to keep your recipe recommendations tuned to your tastes.",
        sound: true,
        data: { route: "/(onboarding)/taste-profile?mode=weekly" },
      },
      trigger: {
        type: weeklyTriggerType,
        weekday: 1, // Sunday 18:00
        hour: 18,
        minute: 0,
      } as any,
    });
  } catch (err) {
    console.warn("[pushNotificationService] Weekly taste check-in sync skipped:", err);
  }
}

export const WORKOUT_REST_COMPLETE_NOTIF_ID = "workout_rest_complete";

export async function cancelWorkoutRestNotification(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.cancelScheduledNotificationAsync !== "function") {
      return;
    }
    await Notifications.cancelScheduledNotificationAsync(WORKOUT_REST_COMPLETE_NOTIF_ID).catch(() => {});
  } catch {
    // Non-blocking
  }
}

export async function scheduleWorkoutRestNotification(
  seconds: number,
  exerciseName: string
): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.scheduleNotificationAsync !== "function") {
      return;
    }

    await cancelWorkoutRestNotification();

    // Strict opt-in: only schedule when OS permission is already granted; never cold-prompt
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return;

    const clampedSeconds = Math.max(1, Math.round(seconds));
    const safeExerciseName = (exerciseName || "your exercise").trim().slice(0, 60);
    const timeIntervalTriggerType =
      (Notifications as any).SchedulableTriggerInputTypes?.TIME_INTERVAL ?? "timeInterval";

    await Notifications.scheduleNotificationAsync({
      identifier: WORKOUT_REST_COMPLETE_NOTIF_ID,
      content: {
        title: "Rest Complete",
        body: `Time for your next set of ${safeExerciseName}.`,
        sound: true,
        data: { route: "/workout/live?resume=1" },
      },
      trigger: {
        type: timeIntervalTriggerType,
        seconds: clampedSeconds,
        repeats: false,
      } as any,
    });
  } catch (err) {
    console.warn("[pushNotificationService] Workout rest notification skipped:", err);
  }
}

export function syncOngoingWorkoutFromDraft(
  draft: {
    title: string;
    started_at: string;
    rest_end_timestamp_ms?: number | null;
    rest_paused_remaining_seconds?: number | null;
    exercises?: {
      exercise_name: string;
      sets: { is_completed: boolean }[];
    }[];
  } | null,
  exerciseNameOverride?: string
): void {
  if (!draft) {
    dismissOngoingWorkoutNotification();
    return;
  }
  const fallbackExercise =
    draft.exercises?.find((ex) => ex.sets.some((s) => !s.is_completed))?.exercise_name ||
    draft.exercises?.[0]?.exercise_name ||
    "";
  const exerciseName = (exerciseNameOverride || fallbackExercise || "").trim();
  const workoutTitle = (draft.title || "Active Workout").trim();

  if (
    typeof draft.rest_paused_remaining_seconds === "number" &&
    draft.rest_paused_remaining_seconds > 0
  ) {
    syncOngoingWorkoutNotification({
      mode: "rest_paused",
      workoutTitle,
      exerciseName,
      pausedRemainingSeconds: Math.ceil(draft.rest_paused_remaining_seconds),
    });
    return;
  }

  if (draft.rest_end_timestamp_ms && draft.rest_end_timestamp_ms > Date.now()) {
    syncOngoingWorkoutNotification({
      mode: "rest_countdown",
      workoutTitle,
      exerciseName,
      targetEpochMs: draft.rest_end_timestamp_ms,
    });
    return;
  }

  const startMs = new Date(draft.started_at).getTime();
  syncOngoingWorkoutNotification({
    mode: "workout_active",
    workoutTitle,
    exerciseName,
    targetEpochMs: Number.isFinite(startMs) ? startMs : Date.now(),
  });
}
