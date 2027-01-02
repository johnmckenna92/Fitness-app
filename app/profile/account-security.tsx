import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { showAppAlert } from "../../components/CustomAlert";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { supabase } from "../../lib/supabase";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";

const BIOMETRICS_STORAGE_KEY = "@app_prefs_biometrics_enabled";

export default function AccountSecurityScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session, profile, refreshProfile, signOut } = useAuth();
  const { colors } = useTheme();
  const [isDeleting, setIsDeleting] = useState(false);
  const [isCancellingDeletion, setIsCancellingDeletion] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetCooldownSeconds, setResetCooldownSeconds] = useState(0);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [biometricsEnabled, setBiometricsEnabled] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);

  useEffect(() => {
    if (resetCooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setResetCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resetCooldownSeconds]);

  const isPendingDeletion = profile?.account_status === "pending_deletion";
  const deletedAtRaw = profile?.deleted_at;
  const formattedDeletionDate = React.useMemo(() => {
    if (!deletedAtRaw) return null;
    const parsed = new Date(deletedAtRaw);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }, [deletedAtRaw]);

  useEffect(() => {
    AsyncStorage.getItem(BIOMETRICS_STORAGE_KEY).then((val) => {
      setBiometricsEnabled(val === "true");
    });
  }, []);

  const handleToggleBiometrics = async (val: boolean) => {
    setBiometricsEnabled(val);
    try {
      await AsyncStorage.setItem(BIOMETRICS_STORAGE_KEY, val ? "true" : "false");
      await AsyncStorage.setItem("@app_prefs_biometrics_prompted", "true");
      triggerSaveTick();
    } catch (err) {
      console.warn("Error updating biometrics pref:", err);
    }
  };

  const handleDeleteAccount = () => {
    setSecurityError(null);
    showAppAlert(
      "Schedule Account Deletion",
      "Your account will be scheduled for permanent deletion in 30 days. You can cancel by signing back in before then.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Schedule Deletion",
          style: "destructive",
          onPress: async () => {
            const userId = session?.user?.id;
            if (!userId) return;
            try {
              setIsDeleting(true);
              const { error } = await (supabase as any).rpc("schedule_account_deletion");

              if (error) throw error;

              // Non-blocking security confirmation email & Day-0 Stripe pause while session is still active
              await Promise.allSettled([
                supabase.functions.invoke("send-security-email", {
                  body: { event: "account_deletion_scheduled" },
                }),
                supabase.functions.invoke("stripe-portal", {
                  body: { action: "pause_subscriptions_for_deletion" },
                }),
              ]);

              await signOut();
              router.replace("/(auth)/login");
            } catch (err: any) {
              console.error("[AccountSecurity] Deletion error:", err);
              setSecurityError("Could not schedule account deletion right now. Please try again.");
            } finally {
              setIsDeleting(false);
            }
          },
        },
      ]
    );
  };

  const handleCancelDeletion = async () => {
    if (isCancellingDeletion) return;
    setSecurityError(null);
    try {
      setIsCancellingDeletion(true);
      const { error } = await (supabase as any).rpc("cancel_account_deletion");
      if (error) throw error;
      void supabase.functions
        .invoke("stripe-portal", {
          body: { action: "resume_subscriptions_on_reactivation" },
        })
        .catch(() => {});
      await refreshProfile();
      triggerSaveTick();
    } catch (err: any) {
      console.error("[AccountSecurity] Cancel deletion error:", err);
      setSecurityError("Could not cancel scheduled deletion right now. Please try again.");
    } finally {
      setIsCancellingDeletion(false);
    }
  };

  const handleSendPasswordReset = async () => {
    const email = session?.user?.email?.trim();
    if (isSendingReset || resetCooldownSeconds > 0) return;

    setResetError(null);
    setResetSuccessMessage(null);

    if (!email) {
      setResetError("No email address is linked to this account.");
      return;
    }

    try {
      setIsSendingReset(true);
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: "https://macrostack.co.uk/auth/confirm",
      });
      if (error) throw error;
      setResetSuccessMessage(
        `We've sent a password reset link to ${email}. Check your inbox and spam folder.`
      );
      setResetCooldownSeconds(60);
    } catch (err) {
      console.error("[AccountSecurity] Reset password error:", err);
      setResetError("Could not send the password reset email right now. Please try again.");
    } finally {
      setIsSendingReset(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Account & Security"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* BIOMETRICS & APP LOCK */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
              <Ionicons name="finger-print-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>Biometric Unlock</AppText>
              <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                {biometricsEnabled
                  ? "On — Biometrics with Device PIN fallback active"
                  : "Off — App opens without biometric lock"}
              </AppText>
            </View>
            <Switch
              value={biometricsEnabled}
              onValueChange={handleToggleBiometrics}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={biometricsEnabled ? colors.onPrimary : colors.textMuted}
            />
          </View>
        </View>

        {/* PASSWORD */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
              <Ionicons name="key-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>Password</AppText>
              <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                Send a password reset link to:
              </AppText>
              <AppText
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{ fontSize: 12, color: colors.text, fontWeight: "600", marginTop: 2 }}
              >
                {session?.user?.email || "your email"}
              </AppText>
            </View>
          </View>
          {resetSuccessMessage ? (
            <View
              style={[
                styles.feedbackBanner,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
              ]}
            >
              <Ionicons name="checkmark-circle-outline" size={16} color={colors.primaryText} />
              <AppText style={[styles.feedbackText, { color: colors.primaryText }]}>
                {resetSuccessMessage}
              </AppText>
            </View>
          ) : null}
          {resetError ? (
            <View
              style={[
                styles.feedbackBanner,
                { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
              ]}
            >
              <Ionicons name="alert-circle-outline" size={16} color={colors.destructive} />
              <AppText style={[styles.feedbackText, { color: colors.destructive }]}>
                {resetError}
              </AppText>
            </View>
          ) : null}
          <TouchableOpacity
            style={[
              styles.safeBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                opacity: isSendingReset || resetCooldownSeconds > 0 ? 0.65 : 1,
              },
            ]}
            onPress={() => void handleSendPasswordReset()}
            disabled={isSendingReset || resetCooldownSeconds > 0}
            activeOpacity={0.75}
          >
            {isSendingReset ? (
              <ActivityIndicator size="small" color={colors.primaryText} />
            ) : (
              <>
                <Ionicons name="mail-outline" size={17} color={colors.primaryText} style={{ marginRight: 8 }} />
                <AppText style={[styles.safeBtnText, { color: colors.text, fontVariant: ["tabular-nums"] }]}>
                  {resetCooldownSeconds > 0
                    ? `Resend in ${resetCooldownSeconds}s`
                    : "Reset Password"}
                </AppText>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* DANGER ZONE - ACCOUNT DELETION */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.destructive, borderWidth: 1.5 }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: colors.destructiveBg }]}>
              <Ionicons name="warning-outline" size={18} color={colors.destructive} />
            </View>
            <AppText style={[styles.cardTitle, { color: colors.destructive }]}>Danger Zone</AppText>
          </View>
          {isPendingDeletion ? (
            <>
              <AppText style={[styles.dangerSub, { color: colors.textSecondary }]}>
                {formattedDeletionDate
                  ? `Your account is scheduled for permanent deletion on ${formattedDeletionDate}. Cancel below to keep your account active.`
                  : "Your account is scheduled for permanent deletion within 30 days. Cancel below to keep your account active."}
              </AppText>
              {securityError ? (
                <AppText style={{ color: colors.destructive, fontSize: 12.5, lineHeight: 17 }}>
                  {securityError}
                </AppText>
              ) : null}
              <TouchableOpacity
                style={[styles.safeBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
                onPress={handleCancelDeletion}
                disabled={isCancellingDeletion}
                activeOpacity={0.75}
              >
                {isCancellingDeletion ? (
                  <ActivityIndicator size="small" color={colors.primaryText} />
                ) : (
                  <AppText style={[styles.deleteBtnText, { color: colors.primaryText }]}>
                    Cancel Scheduled Deletion
                  </AppText>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              <AppText style={[styles.dangerSub, { color: colors.textSecondary }]}>
                Deleting your account starts a 30-day grace period before permanent removal. You can cancel at any time by signing back in before the grace period ends. If you subscribe via Google Play, please cancel your subscription separately in the Google Play Store.
              </AppText>
              {securityError ? (
                <AppText style={{ color: colors.destructive, fontSize: 12.5, lineHeight: 17 }}>
                  {securityError}
                </AppText>
              ) : null}
              <TouchableOpacity
                style={[styles.deleteBtn, { backgroundColor: colors.destructiveBg }]}
                onPress={handleDeleteAccount}
                disabled={isDeleting}
                activeOpacity={0.75}
              >
                {isDeleting ? (
                  <ActivityIndicator size="small" color={colors.destructive} />
                ) : (
                  <View style={styles.btnRow}>
                    <Ionicons name="trash-outline" size={16} color={colors.destructive} style={{ marginRight: 6 }} />
                    <AppText style={[styles.deleteBtnText, { color: colors.destructive }]}>Delete Account</AppText>
                  </View>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}


const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 14 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, justifyContent: "center", alignItems: "center" },
  cardTitle: { fontSize: 16, fontWeight: "800", letterSpacing: -0.2 },
  feedbackBanner: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 12, borderWidth: 1 },
  feedbackText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontWeight: "600" },
  safeBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 14, borderRadius: 14, borderWidth: 1 },
  safeBtnText: { fontSize: 15, fontWeight: "700" },
  dangerSub: { fontSize: 13, lineHeight: 18 },
  deleteBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 14, borderRadius: 14 },
  deleteBtnText: { fontSize: 14, fontWeight: "800" },
  btnRow: { flexDirection: "row", alignItems: "center" },
});

