import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { supabase } from "../lib/supabase";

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

export async function registerDevicePushToken(userId: string): Promise<string | null> {
  if (!userId || Platform.OS === "web") return null;

  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) return null;

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as any)?.easConfig?.projectId;

    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = tokenRes?.data?.trim();
    if (!token) return null;

    const { error: rpcError } = await supabase.rpc("register_push_token" as any, {
      p_token: token,
      p_platform: Platform.OS,
    });

    if (rpcError) {
      console.warn("[pushNotificationService] register_push_token RPC warning:", rpcError.message);
    }

    return token;
  } catch (err) {
    console.warn("[pushNotificationService] Token registration skipped:", err);
    return null;
  }
}

const WEIGH_IN_NOTIF_IDS_KEY_PREFIX = "@local_weigh_in_notif_ids_";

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
    await AsyncStorage.removeItem(storageKey);
  } catch (err) {
    console.warn("[pushNotificationService] Failed cancelling weigh-in reminders:", err);
  }
}

export async function syncLocalWeighInReminder(params: {
  userId: string;
  days: number[];
  time: string;
}): Promise<void> {
  const { userId, days, time } = params;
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

    const uniqueDays = Array.from(
      new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
    );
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
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: "Scheduled Weigh-In",
          body: "Log your morning weight to keep your protocol on track.",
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
}
