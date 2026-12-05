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
