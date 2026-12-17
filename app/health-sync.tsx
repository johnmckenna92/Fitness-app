import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { ChevronRight, Shield, ShieldCheck, Trash2 } from "lucide-react-native";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { showAppAlert } from "../components/CustomAlert";
import { ConsentDisclosureModal, HealthConsentMode } from "../components/health/ConsentDisclosureModal";
import { AppText as Text } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { supabase } from "../lib/supabase";
import {
  deleteSharedDailyActivitySummaries,
  syncDailyActivitySummariesIfConsented,
} from "../utils/healthSync";
import {
  fetchLiveWearableData,
  openWearablePermissionsSettings,
  requestAllHealthConnectPermissions,
  syncFullHealthConnectToLocalStore,
  WearableSyncStatus,
} from "../utils/wearableSync";

export default function HealthSyncPrivacyScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile, refreshProfile } = useAuth();
  const { colors, isDark } = useTheme();

  const userId = profile?.id || "";
  const isActiveTrainerLinked = Boolean(
    profile?.trainer_id && profile?.client_state !== "deactivated"
  );

  const [sdkStatus, setSdkStatus] = useState<WearableSyncStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);

  const [prevProfile, setPrevProfile] = useState(profile);
  const [enhancedContext, setEnhancedContext] = useState<boolean>(
    Boolean((profile as any)?.enhanced_coach_context_enabled)
  );
  const [shareWithCoach, setShareWithCoach] = useState<boolean>(
    Boolean((profile as any)?.share_activity_with_coach)
  );
  const [disclosureMode, setDisclosureMode] = useState<HealthConsentMode | null>(null);

  if (profile !== prevProfile) {
    setPrevProfile(profile);
    setEnhancedContext(Boolean((profile as any)?.enhanced_coach_context_enabled));
    setShareWithCoach(Boolean((profile as any)?.share_activity_with_coach));
  }

  const checkHealthStatus = useCallback(async () => {
    setCheckingStatus(true);
    try {
      const res = await fetchLiveWearableData({ interactive: false });
      setSdkStatus(res.status);
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchLiveWearableData({ interactive: false }).then((res) => {
      if (!active) return;
      setSdkStatus(res.status);
      setCheckingStatus(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleConnectHealthConnect = async () => {
    if (connecting) return;
    setConnecting(true);
    try {
      const granted = await requestAllHealthConnectPermissions();
      if (granted && userId) {
        await syncFullHealthConnectToLocalStore(userId, { interactive: false, days: 14 });
        if (shareWithCoach && profile) {
          await syncDailyActivitySummariesIfConsented(userId, profile as any);
        }
        await checkHealthStatus();
        triggerSaveTick();
      } else {
        await checkHealthStatus();
        Toast.show({
          type: "info",
          text1: "Permissions Needed",
          text2: "Enable Health Connect access in Settings if the prompt did not appear.",
        });
      }
    } finally {
      setConnecting(false);
    }
  };

  const updateConsent = async (mode: HealthConsentMode, nextVal: boolean) => {
    if (!userId) return;
    const nowIso = new Date().toISOString();
    const patch =
      mode === "enhanced_context"
        ? {
            enhanced_coach_context_enabled: nextVal,
            enhanced_coach_context_consented_at: nextVal ? nowIso : null,
          }
        : {
            share_activity_with_coach: nextVal,
            share_activity_with_coach_consented_at: nextVal ? nowIso : null,
          };

    const { error } = await supabase.from("profiles").update(patch as any).eq("id", userId);
    if (error) {
      Toast.show({ type: "error", text1: "Update Failed", text2: error.message });
      return;
    }

    if (mode === "enhanced_context") {
      setEnhancedContext(nextVal);
    } else {
      setShareWithCoach(nextVal);
      if (nextVal) {
        await syncDailyActivitySummariesIfConsented(userId, {
          ...(profile as any),
          share_activity_with_coach: true,
        });
      }
    }
    await refreshProfile();
    triggerSaveTick();
  };

  const handleToggleEnhanced = (nextVal: boolean) => {
    if (nextVal) setDisclosureMode("enhanced_context");
    else void updateConsent("enhanced_context", false);
  };

  const handleToggleCoachShare = (nextVal: boolean) => {
    if (nextVal) setDisclosureMode("coach_share");
    else void updateConsent("coach_share", false);
  };

  const handleDeleteCloudSummaries = () => {
    if (!userId) return;
    showAppAlert(
      "Delete Synced Summaries?",
      "This permanently removes all daily activity rollups previously shared with your coach. Your on-device history remains intact.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Synced Summaries",
          style: "destructive",
          onPress: async () => {
            const ok = await deleteSharedDailyActivitySummaries(userId);
            if (ok) {
              triggerSaveTick();
            }
          },
        },
      ]
    );
  };
  const statusMeta = (() => {
    if (checkingStatus) {
      return {
        label: "Checking...",
        bg: colors.surfaceSubtle,
        border: colors.borderSubtle,
        text: colors.textSecondary,
      };
    }
    if (sdkStatus === "synced") {
      return {
        label: "Connected",
        bg: colors.primarySoft,
        border: colors.primaryBorder,
        text: colors.primaryText,
      };
    }
    if (sdkStatus === "permission_required") {
      return {
        label: "Permissions Needed",
        bg: colors.surfaceSubtle,
        border: colors.borderSubtle,
        text: colors.textSecondary,
      };
    }
    if (sdkStatus === "provider_update_required") {
      return {
        label: "Update Required",
        bg: colors.destructiveBg,
        border: colors.destructive,
        text: colors.destructive,
      };
    }
    return {
      label: Platform.OS === "ios" ? "Apple Health" : "Unavailable",
      bg: colors.surfaceSubtle,
      border: colors.borderSubtle,
      text: colors.textSecondary,
    };
  })();

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/profile" as any))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
        >
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Health Sync & Privacy</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.rowCenter}>
              <ShieldCheck size={16} color={colors.primaryText} />
              <Text style={[styles.eyebrow, { color: colors.primaryText }]}>HEALTH CONNECT</Text>
            </View>
            <View
              style={[
                styles.statusBadge,
                { backgroundColor: statusMeta.bg, borderColor: statusMeta.border },
              ]}
            >
              <Text style={[styles.statusBadgeText, { color: statusMeta.text }]}>
                {statusMeta.label}
              </Text>
            </View>
          </View>

          <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>
            Steps, workouts, heart rate, and sleep are stored strictly on your device. Grant read access to sync your wearable metrics locally.
          </Text>

          {Platform.OS === "android" && sdkStatus !== "synced" && (
            <TouchableOpacity
              onPress={() => void handleConnectHealthConnect()}
              disabled={connecting}
              activeOpacity={0.85}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              {connecting ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Connect Health Connect
                </Text>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            onPress={() => void openWearablePermissionsSettings()}
            activeOpacity={0.8}
            style={[
              styles.secondaryBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
              Open Health Connect Settings
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push("/health-permissions-rationale" as any)}
            activeOpacity={0.75}
            style={[styles.rationaleRow, { borderTopColor: colors.borderSubtle }]}
          >
            <Text style={[styles.rationaleText, { color: colors.primaryText }]}>
              View Permissions & Data Rationale
            </Text>
            <ChevronRight size={16} color={colors.primaryText} />
          </TouchableOpacity>
        </View>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.rowCenter}>
            <Shield size={15} color={colors.primaryText} />
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
              PRIVACY & DATA SHARING (OFF BY DEFAULT)
            </Text>
          </View>

          <View style={styles.toggleRow}>
            <View style={styles.toggleCopy}>
              <Text style={[styles.toggleTitle, { color: colors.text }]}>
                Enhanced Context in MacroStack Coach
              </Text>
              <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                Includes a minimised 7-day activity & recovery summary transiently in MacroStack Coach and Fix My Meal. Never stored on servers.
              </Text>
            </View>
            <Switch
              value={enhancedContext}
              onValueChange={handleToggleEnhanced}
              trackColor={{ false: colors.surfaceSubtle, true: colors.primary }}
              thumbColor={isDark ? colors.text : colors.onPrimary}
            />
          </View>

          {isActiveTrainerLinked && (
            <>
              <View
                style={[
                  styles.toggleRow,
                  { borderTopWidth: 1, borderTopColor: colors.borderSubtle, paddingTop: 14 },
                ]}
              >
                <View style={styles.toggleCopy}>
                  <Text style={[styles.toggleTitle, { color: colors.text }]}>
                    Share Daily Activity Summaries with My Coach
                  </Text>
                  <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                    Syncs daily step, workout, and recovery rollups to your assigned coach.
                  </Text>
                </View>
                <Switch
                  value={shareWithCoach}
                  onValueChange={handleToggleCoachShare}
                  trackColor={{ false: colors.surfaceSubtle, true: colors.primary }}
                  thumbColor={isDark ? colors.text : colors.onPrimary}
                />
              </View>

              <TouchableOpacity
                onPress={handleDeleteCloudSummaries}
                activeOpacity={0.8}
                style={[
                  styles.deleteCloudBtn,
                  { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
                ]}
              >
                <Trash2 size={15} color={colors.destructive} />
                <Text style={[styles.deleteCloudText, { color: colors.destructive }]}>
                  Delete Synced Summaries
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>

      <ConsentDisclosureModal
        visible={Boolean(disclosureMode)}
        mode={disclosureMode || "enhanced_context"}
        onCancel={() => setDisclosureMode(null)}
        onConfirm={() => {
          const mode = disclosureMode;
          setDisclosureMode(null);
          if (mode) void updateConsent(mode, true);
        }}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  headerSpacer: { width: 38 },
  scroll: { padding: 20, gap: 16 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowCenter: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7, flexShrink: 1 },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  cardDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  secondaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  rationaleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 12,
    borderTopWidth: 1,
  },
  rationaleText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  toggleCopy: { flex: 1 },
  toggleTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17, marginTop: 3 },
  deleteCloudBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  deleteCloudText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
});
