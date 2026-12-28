import React from "react";
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WifiOff } from "lucide-react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { OfflineGraceReason } from "../../services/offlineAuthGrace";
import { countPendingOfflineMutations } from "../../services/offlineStore";
import { showAppAlert } from "../CustomAlert";
import { AppText } from "../ui/AppText";

interface OfflineGraceExpiredViewProps {
  userId?: string | null;
  reason?: OfflineGraceReason | null;
  checking?: boolean;
  onRetry: () => void;
  onSignOut: () => void;
}

export function OfflineGraceExpiredView({
  userId,
  reason,
  checking = false,
  onRetry,
  onSignOut,
}: OfflineGraceExpiredViewProps) {
  const { colors } = useTheme();

  const subtitle =
    reason === "clock_tamper"
      ? "Your device clock appears to have changed while offline. Connect to the internet to verify your account. Your queued workouts and logs remain safely stored on this device."
      : "Offline access requires a quick account check every 72 hours. Connect to the internet to continue. Your queued workouts and logs remain safely stored on this device.";

  const handleSignOutPress = async () => {
    const pendingCount = userId
      ? await countPendingOfflineMutations(userId).catch(() => 0)
      : 0;
    if (pendingCount > 0) {
      showAppAlert(
        "Unsynced Changes on Device",
        `You have ${pendingCount} offline ${pendingCount === 1 ? "change" : "changes"} waiting to sync. Signing out now will discard them from this device.`,
        [
          { text: "Keep Waiting", style: "cancel" },
          { text: "Sign Out & Discard", style: "destructive", onPress: onSignOut },
        ]
      );
      return;
    }
    showAppAlert("Sign Out", "Are you sure you want to sign out of MacroStack?", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign Out", style: "destructive", onPress: onSignOut },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
      >
        <View
          style={[
            styles.iconCircle,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          <WifiOff size={26} color={colors.text} />
        </View>

        <AppText style={[styles.title, { color: colors.text }]}>
          Connect to the internet to verify your account
        </AppText>
        <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
          {subtitle}
        </AppText>

        <TouchableOpacity
          style={[
            styles.primaryBtn,
            { backgroundColor: colors.primary },
            checking && styles.btnDisabled,
          ]}
          onPress={onRetry}
          disabled={checking}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Verify connection and continue"
        >
          {checking ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              Try Again
            </AppText>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: colors.borderSubtle }]}
          onPress={() => void handleSignOutPress()}
          disabled={checking}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
        >
          <AppText style={[styles.secondaryBtnText, { color: colors.destructive }]}>
            Sign Out
          </AppText>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 19,
    lineHeight: 25,
    textAlign: "center",
    marginBottom: 10,
  },
  subtitle: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginBottom: 22,
  },
  primaryBtn: {
    width: "100%",
    height: 48,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
  },
  btnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
  },
  secondaryBtn: {
    width: "100%",
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  secondaryBtnText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 14,
  },
});
