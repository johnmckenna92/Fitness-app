import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type OngoingWorkoutNotificationMode =
  | "rest_countdown"
  | "rest_paused"
  | "workout_active";

export interface OngoingWorkoutNotificationOptions {
  mode: OngoingWorkoutNotificationMode;
  workoutTitle: string;
  exerciseName?: string;
  targetEpochMs?: number;
  pausedRemainingSeconds?: number;
}

interface NativeWorkoutTimerNotificationModule {
  showOrUpdate: (options: OngoingWorkoutNotificationOptions) => void;
  dismiss: () => void;
}

let cachedModule: NativeWorkoutTimerNotificationModule | null | undefined;

function getNativeModule(): NativeWorkoutTimerNotificationModule | null {
  if (Platform.OS !== "android") return null;
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule =
      requireOptionalNativeModule<NativeWorkoutTimerNotificationModule>(
        "WorkoutTimerNotification"
      ) ?? null;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export function syncOngoingWorkoutNotification(
  options: OngoingWorkoutNotificationOptions
): void {
  try {
    const mod = getNativeModule();
    if (!mod || typeof mod.showOrUpdate !== "function") return;
    mod.showOrUpdate({
      mode: options.mode,
      workoutTitle: (options.workoutTitle || "Active Workout").trim().slice(0, 60),
      exerciseName: (options.exerciseName || "").trim().slice(0, 60),
      targetEpochMs: options.targetEpochMs,
      pausedRemainingSeconds: options.pausedRemainingSeconds,
    });
  } catch {
    // Graceful no-op on unsupported platforms or older binaries
  }
}

export function dismissOngoingWorkoutNotification(): void {
  try {
    const mod = getNativeModule();
    if (!mod || typeof mod.dismiss !== "function") return;
    mod.dismiss();
  } catch {
    // Graceful no-op
  }
}
