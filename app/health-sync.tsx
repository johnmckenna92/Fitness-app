import AsyncStorage from "@react-native-async-storage/async-storage";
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
import { showAppAlert } from "../components/CustomAlert";
import { ConsentDisclosureModal, HealthConsentMode } from "../components/health/ConsentDisclosureModal";
import { AppText as Text } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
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
  const { colors, isDark, isHighContrast } = useTheme();
  const offTrackColor = isHighContrast ? colors.borderSubtle : colors.border;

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
  const [inlineNotice, setInlineNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);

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
    setInlineNotice(null);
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
        if (isActiveTrainerLinked && !shareWithCoach) {
          const promptKey = `@coach_activity_share_prompted_${userId}`;
          const alreadyPrompted = await AsyncStorage.getItem(promptKey).catch(() => null);
          if (!alreadyPrompted) {
            await AsyncStorage.setItem(promptKey, "true").catch(() => {});
            setDisclosureMode("coach_share");
          }
        }
      } else {
        await checkHealthStatus();
        setInlineNotice({
          tone: "info",
          text: "Enable Health Connect access in your device settings if the prompt did not appear.",
        });
      }
    } finally {
      setConnecting(false);
    }
  };

  const updateConsent = async (mode: HealthConsentMode, nextVal: boolean) => {
    if (!userId) return;
    setInlineNotice(null);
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
      setInlineNotice({ tone: "error", text: error.message || "Could not update sharing preference." });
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
      "This permanently removes all daily activity totals previously shared with your coach. Your on-device history stays untouched.",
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
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Health Sync & Privacy"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {inlineNotice ? (
          <View
            style={[
              styles.noticeBox,
              {
                backgroundColor:
                  inlineNotice.tone === "error" ? colors.destructiveBg : colors.surfaceSubtle,
                borderColor:
                  inlineNotice.tone === "error" ? colors.destructive : colors.borderSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.noticeText,
                { color: inlineNotice.tone === "error" ? colors.destructive : colors.textSecondary },
              ]}
            >
              {inlineNotice.text}
            </Text>
          </View>
        ) : null}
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
              How we use your health data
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

          {!isActiveTrainerLinked && (
            <View style={styles.toggleRow}>
              <View style={styles.toggleCopy}>
                <Text style={[styles.toggleTitle, { color: colors.text }]}>
                  Enhanced Context in MacroStack Coach
                </Text>
                <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                  Shares a brief 7-day summary of your steps, workouts, and sleep with MacroStack Coach and Fix My Meal while you chat. Nothing is saved on our servers.
                </Text>
              </View>
              <Switch
                value={enhancedContext}
                onValueChange={handleToggleEnhanced}
                trackColor={{ false: offTrackColor, true: colors.primary }}
                thumbColor={enhancedContext ? colors.onPrimary : isDark ? colors.text : colors.surface}
                ios_backgroundColor={offTrackColor}
              />
            </View>
          )}

          {isActiveTrainerLinked && (
            <>
              <View
                style={styles.toggleRow}
              >
                <View style={styles.toggleCopy}>
                  <Text style={[styles.toggleTitle, { color: colors.text }]}>
                    Share Daily Activity Summaries with My Coach
                  </Text>
                  <Text style={[styles.toggleSub, { color: colors.textSecondary }]}>
                    Shares your daily step, workout, and sleep totals with your coach.
                  </Text>
                </View>
                <Switch
                  value={shareWithCoach}
                  onValueChange={handleToggleCoachShare}
                  trackColor={{ false: offTrackColor, true: colors.primary }}
                  thumbColor={shareWithCoach ? colors.onPrimary : isDark ? colors.text : colors.surface}
                  ios_backgroundColor={offTrackColor}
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
        coachName={(Array.isArray(profile?.trainer) ? profile?.trainer[0]?.full_name : profile?.trainer?.full_name) ?? null}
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
  noticeBox: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  noticeText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12.5,
    lineHeight: 18,
  },
});
