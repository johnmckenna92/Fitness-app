import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { AppState, Linking, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { countDistinctWeightDaysLast7, getLocalDateString, hasWeightLogForDate } from "../../services/dailyLogsService";
import {
  deactivateDevicePushToken,
  getOsNotificationPermissionStatus,
  registerDevicePushTokenWithStatus,
  requestOsNotificationPermission,
  syncLocalWeighInReminder,
} from "../../services/pushNotificationService";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import {
  getLocalWeighInSchedule,
  resolveWeighInScheduleConfig,
} from "../../utils/weighInSchedule";

const NOTIF_STORAGE_PREFIX = "@app_notif_prefs_";

export default function NotificationsRemindersScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { session, profile, refreshProfile } = useAuth();
  const { isActiveTrainerLinked, hasProAccess } = useEntitlements();

  const [osStatus, setOsStatus] = useState<"granted" | "denied" | "undetermined" | "unavailable">("undetermined");
  const [pushEnabled, setPushEnabled] = useState(false);
  const [mealRemindersEnabled, setMealRemindersEnabled] = useState(false);
  const [coachAlertsEnabled, setCoachAlertsEnabled] = useState(false);
  const [muteWhenDaily, setMuteWhenDaily] = useState(
    Boolean(profile?.mute_scheduled_weigh_in_when_daily)
  );
  const [savingMutePref, setSavingMutePref] = useState(false);
  const [marketingPushOptIn, setMarketingPushOptIn] = useState(
    Boolean(profile?.marketing_push_opt_in)
  );
  const [marketingEmailOptIn, setMarketingEmailOptIn] = useState(
    Boolean(profile?.marketing_email_opt_in)
  );
  const [savingMarketing, setSavingMarketing] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const [prevMutePref, setPrevMutePref] = useState(profile?.mute_scheduled_weigh_in_when_daily);
  if (profile?.mute_scheduled_weigh_in_when_daily !== prevMutePref) {
    setPrevMutePref(profile?.mute_scheduled_weigh_in_when_daily);
    setMuteWhenDaily(Boolean(profile?.mute_scheduled_weigh_in_when_daily));
  }

  const [prevMarketingPrefs, setPrevMarketingPrefs] = useState({
    push: profile?.marketing_push_opt_in,
    email: profile?.marketing_email_opt_in,
  });
  if (
    profile?.marketing_push_opt_in !== prevMarketingPrefs.push ||
    profile?.marketing_email_opt_in !== prevMarketingPrefs.email
  ) {
    setPrevMarketingPrefs({
      push: profile?.marketing_push_opt_in,
      email: profile?.marketing_email_opt_in,
    });
    setMarketingPushOptIn(Boolean(profile?.marketing_push_opt_in));
    setMarketingEmailOptIn(Boolean(profile?.marketing_email_opt_in));
  }

  const userId = session?.user?.id;

  const hydrateFromOsAndStorage = useCallback(async () => {
    const [status, savedPush, savedMeals, savedCoach] = await Promise.all([
      getOsNotificationPermissionStatus(),
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}push`),
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}meals`),
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}coach`),
    ]);
    setOsStatus(status);
    if (status !== "granted") {
      setPushEnabled(false);
      setMealRemindersEnabled(false);
      setCoachAlertsEnabled(false);
      return;
    }
    const pushOn = savedPush === "true";
    setPushEnabled(pushOn);
    setMealRemindersEnabled(savedMeals === "true");
    setCoachAlertsEnabled(savedCoach === "true");

    if (pushOn && userId) {
      void registerDevicePushTokenWithStatus(userId, { requestPermission: false }).then((res) => {
        if (res.status !== "registered") {
          setInlineError(
            res.status === "fcm_config_missing"
              ? "Push registration pending: device messaging configuration unavailable (code: fcm_config_missing)."
              : res.status === "rpc_rejected"
              ? "Push registration could not be saved for this account (code: rpc_rejected)."
              : res.status === "network_error"
              ? "Push registration deferred until network connection is stable (code: network_error)."
              : null
          );
        }
      });
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      const [status, savedPush, savedMeals, savedCoach] = await Promise.all([
        getOsNotificationPermissionStatus(),
        AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}push`),
        AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}meals`),
        AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}coach`),
      ]);
      if (!active) return;
      setOsStatus(status);
      if (status !== "granted") {
        setPushEnabled(false);
        setMealRemindersEnabled(false);
        setCoachAlertsEnabled(false);
        return;
      }
      setPushEnabled(savedPush === "true");
      setMealRemindersEnabled(savedMeals === "true");
      setCoachAlertsEnabled(savedCoach === "true");
    })();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void hydrateFromOsAndStorage();
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [hydrateFromOsAndStorage]);

  const togglePref = async (
    key: "push" | "meals" | "coach",
    setter: (v: boolean) => void,
    nextVal: boolean
  ) => {
    setInlineError(null);
    let justGranted = false;
    if (nextVal && osStatus !== "granted") {
      const granted = await requestOsNotificationPermission();
      const updatedStatus = await getOsNotificationPermissionStatus();
      setOsStatus(updatedStatus);
      if (!granted) {
        setter(false);
        setInlineError("Enable notifications in device settings to turn on alerts.");
        return;
      }
      justGranted = true;
    }

    if (key === "push" && session?.user?.id) {
      if (nextVal) {
        const res = await registerDevicePushTokenWithStatus(session.user.id, { requestPermission: false });
        if (res.status !== "registered") {
          setter(false);
          await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}push`, "false");
          setInlineError(
            res.status === "fcm_config_missing"
              ? "Push notifications could not register on this build yet. Check notification configuration and try again."
              : res.status === "permission_denied"
              ? "Notification permission is required to register this device."
              : "Could not register this device for push notifications. Check your connection and try again."
          );
          return;
        }
      } else {
        await deactivateDevicePushToken(session.user.id);
      }
    } else if (nextVal && justGranted && session?.user?.id) {
      void registerDevicePushTokenWithStatus(session.user.id, { requestPermission: false });
    }

    setter(nextVal);
    await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}${key}`, String(nextVal));
    triggerSaveTick();
  };

  const toggleMuteWhenDaily = async (nextVal: boolean) => {
    const userId = session?.user?.id;
    if (!userId || savingMutePref) return;
    setInlineError(null);
    const prev = muteWhenDaily;
    setMuteWhenDaily(nextVal);
    setSavingMutePref(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ mute_scheduled_weigh_in_when_daily: nextVal } as any)
        .eq("id", userId);
      if (error) throw error;

      const [localDays, hasLoggedToday, daysLast7] = await Promise.all([
        getLocalWeighInSchedule(userId),
        hasWeightLogForDate(userId, getLocalDateString()),
        countDistinctWeightDaysLast7(userId),
      ]);
      const { days, time } = resolveWeighInScheduleConfig({
        profile,
        isActiveTrainerLinked,
        hasProAccess,
        localCustomDays: localDays,
      });
      await syncLocalWeighInReminder({
        userId,
        days,
        time,
        hasLoggedToday,
        muteWhenWeighingDaily: nextVal,
        weighInDaysLast7: daysLast7,
      });
      await refreshProfile();
      triggerSaveTick();
    } catch {
      setMuteWhenDaily(prev);
      setInlineError("Could not save reminder preference. Please try again.");
    } finally {
      setSavingMutePref(false);
    }
  };

  const toggleMarketingPref = async (channel: "push" | "email", nextVal: boolean) => {
    const uid = session?.user?.id;
    if (!uid || savingMarketing || isActiveTrainerLinked) return;
    setInlineError(null);

    if (channel === "push" && nextVal && osStatus !== "granted") {
      const granted = await requestOsNotificationPermission();
      const updatedStatus = await getOsNotificationPermissionStatus();
      setOsStatus(updatedStatus);
      if (!granted) {
        setMarketingPushOptIn(false);
        setInlineError("Enable notifications in device settings to receive promotional push offers.");
        return;
      }
    }

    if (channel === "push" && nextVal) {
      const regRes = await registerDevicePushTokenWithStatus(uid, { requestPermission: false });
      if (regRes.status !== "registered") {
        setMarketingPushOptIn(false);
        setInlineError("Could not register this device for push notifications. Check your connection and try again.");
        return;
      }
    }

    const prevPush = marketingPushOptIn;
    const prevEmail = marketingEmailOptIn;
    if (channel === "push") setMarketingPushOptIn(nextVal);
    else setMarketingEmailOptIn(nextVal);
    setSavingMarketing(true);

    try {
      const nowIso = new Date().toISOString();
      const updates =
        channel === "push"
          ? {
              marketing_push_opt_in: nextVal,
              marketing_push_updated_at: nowIso,
              marketing_consent_source: "mobile_settings",
            }
          : {
              marketing_email_opt_in: nextVal,
              marketing_email_updated_at: nowIso,
              marketing_consent_source: "mobile_settings",
            };
      const { error } = await supabase.from("profiles").update(updates as any).eq("id", uid);
      if (error) throw error;
      await refreshProfile();
      triggerSaveTick();
    } catch {
      setMarketingPushOptIn(prevPush);
      setMarketingEmailOptIn(prevEmail);
      setInlineError("Could not update promotional preferences. Please try again.");
    } finally {
      setSavingMarketing(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Notifications & Reminders"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>ALERTS &amp; REMINDERS</AppText>

          <View style={[styles.row, { borderTopWidth: 0, paddingTop: 4 }]}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <AppText style={[styles.rowTitle, { color: colors.text }]}>Push Notifications</AppText>
              <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                Allow MacroStack to send plan updates and weigh-in reminders
              </AppText>
            </View>
            <Switch
              value={pushEnabled}
              onValueChange={(v) => void togglePref("push", setPushEnabled, v)}
              trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
              thumbColor={pushEnabled ? colors.onPrimary : colors.textMuted}
            />
          </View>

          <View style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <AppText style={[styles.rowTitle, { color: colors.text }]}>Meal Log Reminders</AppText>
              <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                Gentle daily prompts to keep your macro diary up to date
              </AppText>
            </View>
            <Switch
              value={mealRemindersEnabled}
              onValueChange={(v) => void togglePref("meals", setMealRemindersEnabled, v)}
              trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
              thumbColor={mealRemindersEnabled ? colors.onPrimary : colors.textMuted}
            />
          </View>

          {isActiveTrainerLinked && (
            <View style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <AppText style={[styles.rowTitle, { color: colors.text }]}>Coach Check-In Alerts</AppText>
                <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                  Receive notifications when your coach sends check-ins or plan updates
                </AppText>
              </View>
              <Switch
                value={coachAlertsEnabled}
                onValueChange={(v) => void togglePref("coach", setCoachAlertsEnabled, v)}
                trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
                thumbColor={coachAlertsEnabled ? colors.onPrimary : colors.textMuted}
              />
            </View>
          )}
          <View style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <AppText style={[styles.rowTitle, { color: colors.text }]}>
                Mute scheduled reminders when weighing daily
              </AppText>
              <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                Automatically pauses weekly weigh-in reminders when you log weight on 5 or more of the last 7 days
              </AppText>
            </View>
            <Switch
              value={muteWhenDaily}
              disabled={savingMutePref}
              onValueChange={(v) => void toggleMuteWhenDaily(v)}
              trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
              thumbColor={muteWhenDaily ? colors.onPrimary : colors.textMuted}
            />
          </View>

          {inlineError ? (
            <View
              style={[
                styles.osDeniedBox,
                { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
              ]}
            >
              <AppText style={[styles.rowSub, { color: colors.destructive, marginTop: 0 }]}>
                {inlineError}
              </AppText>
            </View>
          ) : null}

          {osStatus === "denied" && (
            <View style={[styles.osDeniedBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <AppText style={[styles.rowSub, { color: colors.textSecondary, marginTop: 0 }]}>
                System notification permissions are currently off. Enable them in your device settings to receive reminders.
              </AppText>
              <TouchableOpacity
                onPress={() => {
                  setIsIntentionalBackground(true);
                  void Linking.openSettings();
                }}
                activeOpacity={0.8}
                style={[styles.settingsBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              >
                <AppText style={[styles.settingsBtnText, { color: colors.primaryText }]}>
                  Open Device Settings
                </AppText>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {!isActiveTrainerLinked && (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>PROMOTIONAL OFFERS &amp; UPDATES</AppText>

            <View style={[styles.row, { borderTopWidth: 0, paddingTop: 4 }]}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <AppText style={[styles.rowTitle, { color: colors.text }]}>Promotional Push Offers</AppText>
                <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                  Receive occasional seasonal offers and feature updates via push notification
                </AppText>
              </View>
              <Switch
                value={osStatus === "granted" && marketingPushOptIn}
                disabled={savingMarketing}
                onValueChange={(v) => void toggleMarketingPref("push", v)}
                trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
                thumbColor={osStatus === "granted" && marketingPushOptIn ? colors.onPrimary : colors.textMuted}
              />
            </View>

            <View style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <AppText style={[styles.rowTitle, { color: colors.text }]}>Email Updates &amp; Offers</AppText>
                <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                  Receive occasional MacroStack product news and seasonal offers by email
                </AppText>
              </View>
              <Switch
                value={marketingEmailOptIn}
                disabled={savingMarketing}
                onValueChange={(v) => void toggleMarketingPref("email", v)}
                trackColor={{ false: isDark ? colors.surfaceSubtle : colors.border, true: colors.primary }}
                thumbColor={marketingEmailOptIn ? colors.onPrimary : colors.textMuted}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  iconCircle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 14, borderTopWidth: 1 },
  rowTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14.5 },
  rowSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2, lineHeight: 17 },
  osDeniedBox: { marginTop: 6, padding: 12, borderRadius: 14, borderWidth: 1, gap: 10 },
  settingsBtn: { alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  settingsBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5 },
});
