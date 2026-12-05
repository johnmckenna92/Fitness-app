import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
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
import { supabase } from "../../../lib/supabase";
import { TrainerBrandingCard } from "../../../components/profile/TrainerBrandingCard";
import { TrainerConsentModal } from "../../../components/profile/TrainerConsentModal";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { syncScreenCaptureSecurity } from "../../../utils/screenSecurity";

const BIOMETRICS_STORAGE_KEY = "@app_prefs_biometrics_enabled";

export default function AccountSecurityScreen() {
  const router = useRouter();
  const { session, profile, signOut, refreshProfile, isPro } = useAuth();
  const { colors, isDark } = useTheme();

  const [isDeleting, setIsDeleting] = useState(false);
  const [isLinking, setIsLinking] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [consentModalVisible, setConsentModalVisible] = useState(false);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);
  const [biometricsEnabled, setBiometricsEnabled] = useState(false);
  const [techExpanded, setTechExpanded] = useState(false);
  const [trainerData, setTrainerData] = useState<any>(
    Array.isArray(profile?.trainer) ? profile.trainer[0] : (profile?.trainer ?? null)
  );

  const trainerId = profile?.trainer_id || trainerData?.id;
  const isCoachLinked = Boolean(trainerId && profile?.client_state !== "deactivated");
  const isProUser = Boolean(isPro || profile?.subscription_status === "pro" || profile?.is_pro);

  useEffect(() => {
    AsyncStorage.getItem(BIOMETRICS_STORAGE_KEY).then((val) => {
      setBiometricsEnabled(val === "true");
    });
  }, []);

  useEffect(() => {
    let isMounted = true;
    async function fetchTrainerJoin() {
      if (!session?.user?.id) return;
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("*, trainer:trainer_id(id, full_name, avatar_url, trainer_bio)")
          .eq("id", session.user.id)
          .single();

        if (!error && data && isMounted) {
          const rawTrainer = (data as any)?.trainer;
          const resolved = Array.isArray(rawTrainer) ? rawTrainer[0] : rawTrainer;
          if (resolved) setTrainerData(resolved);
        }
      } catch (err) {
        console.warn("[AccountSecurity] Error fetching trainer join:", err);
      }
    }
    fetchTrainerJoin();
    return () => {
      isMounted = false;
    };
  }, [session?.user?.id, profile?.trainer_id]);

  const handleToggleBiometrics = async (val: boolean) => {
    setBiometricsEnabled(val);
    try {
      await AsyncStorage.setItem(BIOMETRICS_STORAGE_KEY, val ? "true" : "false");
      await syncScreenCaptureSecurity(val);
      triggerSaveTick();
    } catch (err) {
      console.warn("Error updating biometrics pref:", err);
    }
  };

  const handleUnlinkCoach = () => {
    showAppAlert(
      "Unlink from Coach",
      "Are you sure you want to sever your coaching relationship? You will return to self-guided nutrition targets.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: async () => {
            const userId = session?.user?.id;
            if (!userId) return;
            try {
              setIsUnlinking(true);
              const { error } = await supabase
                .from("profiles")
                .update({
                  client_state: "deactivated",
                } as any)
                .eq("id", userId);

              if (error) throw error;

              await refreshProfile();
              triggerSaveTick();
            } catch (err: any) {
              console.error("[AccountSecurity] Unlink coach error:", err);
              Toast.show({
                type: "error",
                text1: "Action Failed",
                text2: err?.message || "Could not unlink coach.",
              });
            } finally {
              setIsUnlinking(false);
            }
          },
        },
      ]
    );
  };

  const handleSignOut = () => {
    showAppAlert("Sign Out", "Are you sure you want to sign out?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          await signOut();
          router.replace("/(auth)/login");
        },
      },
    ]);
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

  const handleLinkCoach = () => {
    const cleanSuffix = inviteCode
      .replace(/^MS-/i, "")
      .replace(/^KL-/i, "")
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .trim();

    if (!cleanSuffix || cleanSuffix.length < 5 || cleanSuffix.length > 12) {
      Toast.show({
        type: "error",
        text1: "Invalid Code",
        text2: "Please enter a valid coach invite code (e.g., MS-AB12CD34).",
      });
      return;
    }

    setPendingInviteCode(`MS-${cleanSuffix}`);
    setConsentModalVisible(true);
  };

  const handleAcceptConsentAndLink = async () => {
    const fullCode = pendingInviteCode;
    const userId = session?.user?.id;
    if (!fullCode || !userId) return;

    const consentedAt = new Date().toISOString();
    try {
      setIsLinking(true);
      const { error } = await supabase.rpc("consume_trainer_invite", {
        p_invite_code: fullCode,
        p_user_id: userId,
        p_consented_at: consentedAt,
      } as any);

      if (error) throw error;

      // Ensure consent timestamp is persisted even if RPC hasn't been updated yet
      await supabase
        .from("profiles")
        .update({ trainer_data_sharing_consented_at: consentedAt } as any)
        .eq("id", userId);

      await refreshProfile();
      setConsentModalVisible(false);
      setPendingInviteCode(null);
      setInviteCode("");
      triggerSaveTick();
    } catch (err: any) {
      console.error("[AccountSecurity] Coach link error:", err);
      Toast.show({ type: "error", text1: "Link Failed", text2: err?.message || "Could not link to coach." });
    } finally {
      setIsLinking(false);
    }
  };

  const handleDeclineConsent = () => {
    setConsentModalVisible(false);
    setPendingInviteCode(null);
    Toast.show({
      type: "info",
      text1: "Link Cancelled",
      text2: "Coach linkage requires data-sharing consent.",
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* COACH LINKAGE SECTION */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.12)" }]}>
              <Ionicons name="link-outline" size={18} color={colors.primary} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Coach Linkage</Text>
          </View>

          {isCoachLinked ? (
            <View style={{ gap: 14 }}>
              {trainerData ? (
                <TrainerBrandingCard
                  trainerId={trainerId}
                  trainer={trainerData}
                  isProUser={isProUser}
                />
              ) : null}

              <TouchableOpacity
                style={[styles.unlinkBtn, { backgroundColor: colors.destructiveBg, borderColor: isDark ? "rgba(239, 68, 68, 0.4)" : "rgba(239, 68, 68, 0.2)" }]}
                onPress={handleUnlinkCoach}
                disabled={isUnlinking}
                activeOpacity={0.7}
              >
                {isUnlinking ? (
                  <ActivityIndicator size="small" color={colors.destructive} />
                ) : (
                  <View style={styles.btnRow}>
                    <Ionicons name="link-outline" size={16} color={colors.destructive} style={{ marginRight: 6 }} />
                    <Text style={[styles.unlinkBtnText, { color: colors.destructive }]}>Unlink from Coach</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <View style={[styles.coachBox, { backgroundColor: isDark ? colors.background : "#f8fafc", borderColor: colors.borderSubtle }]}>
                <View style={[styles.statusDot, { backgroundColor: colors.textMuted }]} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.coachTitle, { color: colors.text }]}>Self-Guided (No Coach Linked)</Text>
                  <Text style={[styles.coachSub, { color: colors.textSecondary }]}>Your nutrition and workout targets are self-calibrated.</Text>
                </View>
              </View>

              <View style={[styles.linkBox, { backgroundColor: isDark ? "#262626" : "#f1f5f9", borderColor: colors.borderSubtle }]}>
                <Text style={[styles.linkBoxTitle, { color: colors.text }]}>Link to a Coach</Text>
                <Text style={[styles.linkBoxSub, { color: colors.textSecondary }]}>Enter the invite code provided by your trainer.</Text>

                <View style={styles.inputRow}>
                  <View style={[styles.lockedInputContainer, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                    <View style={[styles.prefixBadge, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.12)" : "rgba(16, 185, 129, 0.08)", borderRightColor: colors.borderSubtle }]}>
                      <Text style={[styles.prefixText, { color: colors.primary }]}>MS-</Text>
                    </View>
                    <TextInput
                      style={[styles.lockedInput, { color: colors.text }]}
                      placeholder="XXXXXXXX"
                      placeholderTextColor={colors.textMuted}
                      value={inviteCode}
                      onChangeText={(text) => {
                        const clean = text
                          .replace(/^MS-/i, "")
                          .replace(/^KL-/i, "")
                          .replace(/[^A-Za-z0-9]/g, "")
                          .toUpperCase()
                          .slice(0, 12);
                        setInviteCode(clean);
                      }}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      maxLength={12}
                    />
                  </View>
                  <TouchableOpacity
                    style={[styles.submitBtn, { backgroundColor: colors.primary }]}
                    onPress={handleLinkCoach}
                    disabled={isLinking}
                    activeOpacity={0.7}
                  >
                    {isLinking ? (
                      <ActivityIndicator size="small" color="#0a0a0a" />
                    ) : (
                      <Text style={styles.submitBtnText}>Submit</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        </View>

        {/* BIOMETRICS & APP LOCK */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.12)" }]}>
              <Ionicons name="finger-print-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>Biometric Unlock</Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                {biometricsEnabled
                  ? "On — Biometrics with Device PIN fallback active"
                  : "Off — Device PIN protection active by default"}
              </Text>
            </View>
            <Switch
              value={biometricsEnabled}
              onValueChange={handleToggleBiometrics}
              trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
              thumbColor={biometricsEnabled ? "#ffffff" : "#64748b"}
            />
          </View>
        </View>

        {/* SESSION ACTIONS */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.12)" }]}>
              <Ionicons name="log-out-outline" size={18} color={colors.primary} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Session</Text>
          </View>
          <TouchableOpacity
            style={[styles.safeBtn, { backgroundColor: isDark ? "#262626" : "#f1f5f9", borderColor: colors.borderSubtle }]}
            onPress={handleSignOut}
            activeOpacity={0.7}
          >
            <Ionicons name="log-out-outline" size={18} color={colors.destructive} style={{ marginRight: 8 }} />
            <Text style={[styles.safeBtnText, { color: colors.destructive }]}>Sign Out</Text>
          </TouchableOpacity>
        </View>

        {/* DANGER ZONE - ACCOUNT DELETION */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.destructive, borderWidth: 1.5 }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(244, 63, 94, 0.15)" : "rgba(239, 68, 68, 0.1)" }]}>
              <Ionicons name="warning-outline" size={18} color={colors.destructive} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.destructive }]}>Danger Zone</Text>
          </View>
          <Text style={[styles.dangerSub, { color: colors.textSecondary }]}>
            Your account is scheduled for deletion in 3 days. Sign in before then to cancel.
          </Text>
          <TouchableOpacity
            style={[styles.deleteBtn, { backgroundColor: colors.destructiveBg }]}
            onPress={handleDeleteAccount}
            disabled={isDeleting}
            activeOpacity={0.7}
          >
            {isDeleting ? (
              <ActivityIndicator size="small" color={colors.destructive} />
            ) : (
              <View style={styles.btnRow}>
                <Ionicons name="trash-outline" size={16} color={colors.destructive} style={{ marginRight: 6 }} />
                <Text style={[styles.deleteBtnText, { color: colors.destructive }]}>Delete Account</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* TECHNICAL DETAILS ACCORDION */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <TouchableOpacity
            onPress={() => setTechExpanded((prev) => !prev)}
            activeOpacity={0.75}
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            <Text style={[styles.cardTitle, { color: colors.textSecondary, fontSize: 14 }]}>
              Technical Details
            </Text>
            <Ionicons
              name={techExpanded ? "chevron-up" : "chevron-down"}
              size={18}
              color={colors.textMuted}
            />
          </TouchableOpacity>

          {techExpanded && (
            <View style={{ gap: 6, paddingTop: 4 }}>
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                Account ID: {(profile as any)?.account_number || "Pending Assignment"}
              </Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                Account State: {profile?.client_state || "active"} · Status: {profile?.account_status || "active"}
              </Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                App Version: 1.0.0 · MacroStack Mobile
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
      <TrainerConsentModal
        visible={consentModalVisible}
        isSubmitting={isLinking}
        onAccept={handleAcceptConsentAndLink}
        onDecline={handleDeclineConsent}
      />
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

