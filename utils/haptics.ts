import * as Haptics from "expo-haptics";

export type HapticKind = "selection" | "light" | "medium" | "success" | "warning";

let hapticsEnabled = true;

export function setHapticsEnabledFlag(enabled: boolean): void {
  hapticsEnabled = enabled;
}

export function getHapticsEnabledFlag(): boolean {
  return hapticsEnabled;
}

export function triggerHaptic(kind: HapticKind = "selection"): void {
  if (!hapticsEnabled) return;
  try {
    switch (kind) {
      case "selection":
        void Haptics.selectionAsync().catch(() => {});
        break;
      case "light":
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        break;
      case "medium":
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        break;
      case "success":
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        break;
      case "warning":
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        break;
    }
  } catch {
    // Ignore haptic errors on unsupported devices
  }
}
