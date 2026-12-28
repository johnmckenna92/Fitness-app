import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export const OFFLINE_GRACE_WINDOW_MS = 72 * 60 * 60 * 1000; // 72 hours
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

const LAST_VERIFIED_PREFIX = "ms_auth_last_verified_";
const CLOCK_HWM_PREFIX = "ms_auth_clock_hwm_";

export type OfflineGraceReason = "grace_expired" | "clock_tamper";

export interface OfflineGraceEvaluation {
  allowed: boolean;
  reason: OfflineGraceReason | null;
}

async function getSecureItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function setSecureItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Non-blocking
  }
}

async function deleteSecureItem(key: string): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(key);
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Non-blocking
  }
}

export async function recordOnlineAuthVerification(userId: string): Promise<void> {
  if (!userId) return;
  const now = Date.now();
  const hwmKey = `${CLOCK_HWM_PREFIX}${userId}`;
  const verifiedKey = `${LAST_VERIFIED_PREFIX}${userId}`;
  const existingHwmRaw = await getSecureItem(hwmKey);
  const existingHwm = existingHwmRaw ? Number(existingHwmRaw) : 0;
  const nextHwm = Number.isFinite(existingHwm) && existingHwm > now ? existingHwm : now;

  await Promise.all([
    setSecureItem(verifiedKey, String(now)),
    setSecureItem(hwmKey, String(nextHwm)),
  ]);
}

export async function evaluateOfflineGrace(userId: string): Promise<OfflineGraceEvaluation> {
  if (!userId) {
    return { allowed: false, reason: "grace_expired" };
  }
  const now = Date.now();
  const verifiedKey = `${LAST_VERIFIED_PREFIX}${userId}`;
  const hwmKey = `${CLOCK_HWM_PREFIX}${userId}`;

  const [verifiedRaw, hwmRaw] = await Promise.all([
    getSecureItem(verifiedKey),
    getSecureItem(hwmKey),
  ]);

  const lastVerified = verifiedRaw ? Number(verifiedRaw) : NaN;
  const clockHwm = hwmRaw ? Number(hwmRaw) : NaN;

  if (Number.isFinite(clockHwm) && now < clockHwm - CLOCK_SKEW_TOLERANCE_MS) {
    return { allowed: false, reason: "clock_tamper" };
  }

  if (!Number.isFinite(lastVerified) || lastVerified <= 0) {
    return { allowed: false, reason: "grace_expired" };
  }

  if (now - lastVerified > OFFLINE_GRACE_WINDOW_MS) {
    return { allowed: false, reason: "grace_expired" };
  }

  const nextHwm = Number.isFinite(clockHwm) ? Math.max(clockHwm, now) : now;
  await setSecureItem(hwmKey, String(nextHwm));
  return { allowed: true, reason: null };
}

export async function clearOfflineAuthGrace(userId?: string | null): Promise<void> {
  if (!userId) return;
  await Promise.all([
    deleteSecureItem(`${LAST_VERIFIED_PREFIX}${userId}`),
    deleteSecureItem(`${CLOCK_HWM_PREFIX}${userId}`),
  ]);
}
