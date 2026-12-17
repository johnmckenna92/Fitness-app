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
import Toast from "react-native-toast-message";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { showAppAlert } from "../../../components/CustomAlert";
import { AppText } from "../../../components/ui/AppText";
import { ScreenHeader } from "../../../components/ui/ScreenHeader";
import { supabase } from "../../../lib/supabase";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";

const BIOMETRICS_STORAGE_KEY = "@app_prefs_biometrics_enabled";

export default function AccountSecurityScreen() {
  const router = useRouter();
  const { session, signOut } = useAuth();
  const { colors, isDark } = useTheme();
  const [isDeleting, setIsDeleting] = useState(false);
  const [biometricsEnabled, setBiometricsEnabled] = useState(false);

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
    showAppAlert(
      "Schedule Account Deletion",
      "Your account is scheduled for deletion in 3 days. Sign in before then to cancel.",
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
              const { error } = await supabase
                .from("profiles")
                .update({
                  account_status: "pending_deletion",
                  deleted_at: new Date().toISOString(),
                } as any)
                .eq("id", userId);

              if (error) throw error;

              await signOut();
              router.replace("/(auth)/login");
              Toast.show({
                type: "success",
                text1: "Account Scheduled for Deletion",
                text2: "Sign in within 3 days to cancel.",
              });
            } catch (err: any) {
              console.error("[AccountSecurity] Deletion error:", err);
              Toast.show({ type: "error", text1: "Action Failed", text2: err?.message || "Could not schedule deletion." });
            } finally {
              setIsDeleting(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Account & Security"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/profile" as any))}
      />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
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
              trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
              thumbColor={biometricsEnabled ? "#ffffff" : "#64748b"}
            />
          </View>
        </View>

        {/* PASSWORD */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
              <Ionicons name="key-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>Password</AppText>
              <AppText style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                Send a password reset link to {session?.user?.email || "your email"}
              </AppText>
            </View>
          </View>
          <TouchableOpacity
            style={[styles.safeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            onPress={() => router.push("/(auth)/forgot-password" as any)}
            activeOpacity={0.75}
          >
            <Ionicons name="mail-outline" size={17} color={colors.primaryText} style={{ marginRight: 8 }} />
            <AppText style={[styles.safeBtnText, { color: colors.text }]}>Reset Password</AppText>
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
          <AppText style={[styles.dangerSub, { color: colors.textSecondary }]}>
            Your account is scheduled for deletion in 3 days. Sign in before then to cancel.
          </AppText>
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
  coachBox: { flexDirection: "row", alignItems: "center", padding: 14, borderRadius: 14, borderWidth: 1, gap: 12 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  coachTitle: { fontSize: 14, fontWeight: "700" },
  coachSub: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  unlinkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 12, borderRadius: 12, borderWidth: 1 },
  unlinkBtnText: { fontSize: 13, fontWeight: "700" },
  linkBox: { padding: 14, borderRadius: 14, borderWidth: 1, gap: 8 },
  linkBoxTitle: { fontSize: 14, fontWeight: "700" },
  linkBoxSub: { fontSize: 12, lineHeight: 16 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  lockedInputContainer: { flex: 1, flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, height: 44, overflow: "hidden" },
  prefixBadge: { paddingHorizontal: 10, height: "100%", justifyContent: "center", alignItems: "center", borderRightWidth: 1 },
  prefixText: { fontSize: 13, fontWeight: "800", letterSpacing: 0.5 },
  lockedInput: { flex: 1, height: "100%", paddingHorizontal: 10, fontSize: 13, fontWeight: "700", letterSpacing: 1 },
  submitBtn: { paddingHorizontal: 16, height: 44, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  submitBtnText: { color: "#0a0a0a", fontSize: 13, fontWeight: "800" },
  safeBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 14, borderRadius: 14, borderWidth: 1 },
  safeBtnText: { fontSize: 15, fontWeight: "700" },
  dangerSub: { fontSize: 13, lineHeight: 18 },
  deleteBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 14, borderRadius: 14 },
  deleteBtnText: { fontSize: 14, fontWeight: "800" },
  btnRow: { flexDirection: "row", alignItems: "center" },
});

