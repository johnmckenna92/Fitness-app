import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as LocalAuthentication from "expo-local-authentication";
import { router } from "expo-router";
import { Bell, ShieldCheck } from "lucide-react-native";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import {
  getOsNotificationPermissionStatus,
  registerDevicePushToken,
  requestOsNotificationPermission,
} from "../../services/pushNotificationService";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

const NOTIF_PUSH_KEY = "@app_notif_prefs_push";
const BIOMETRICS_ENABLED_KEY = "@app_prefs_biometrics_enabled";
const BIOMETRICS_PROMPTED_KEY = "@app_prefs_biometrics_prompted";

export default function PostOnboardingPermissionsScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { session } = useAuth();
  const userId = session?.user?.id;

  const [notifChoice, setNotifChoice] = useState<"pending" | "allowed" | "skipped">("pending");
  const [requestingNotif, setRequestingNotif] = useState(false);

  const [biometricsAvailable, setBiometricsAvailable] = useState(false);
  const [biometricsEnabled, setBiometricsEnabled] = useState(false);
  const [togglingBiometrics, setTogglingBiometrics] = useState(false);
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [osStatus, hasHardware, isEnrolled] = await Promise.all([
          getOsNotificationPermissionStatus(),
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
        ]);
        if (!active) return;
        if (osStatus === "granted") {
          setNotifChoice("allowed");
        }
        setBiometricsAvailable(Boolean(hasHardware && isEnrolled));
      } catch {
        // Non-blocking
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleAllowNotifications = async () => {
    if (requestingNotif) return;
    setRequestingNotif(true);
    try {
      const granted = await requestOsNotificationPermission();
      await AsyncStorage.setItem(NOTIF_PUSH_KEY, String(granted));
      if (granted) {
        setNotifChoice("allowed");
        if (userId) {
          void registerDevicePushToken(userId, { requestPermission: false });
        }
        triggerSaveTick();
      } else {
        setNotifChoice("skipped");
      }
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleSkipNotifications = async () => {
    setNotifChoice("skipped");
    await AsyncStorage.setItem(NOTIF_PUSH_KEY, "false").catch(() => {});
  };

  const handleToggleBiometrics = async (nextVal: boolean) => {
    if (togglingBiometrics) return;
    if (!nextVal) {
      setBiometricsEnabled(false);
      await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, "false").catch(() => {});
      return;
    }

    setTogglingBiometrics(true);
    try {
      setIsIntentionalBackground(true);
      const authRes = await LocalAuthentication.authenticateAsync({
        promptMessage: "Confirm biometric unlock",
        fallbackLabel: "Use Device Passcode",
      });
      if (authRes.success) {
        setBiometricsEnabled(true);
        await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, "true");
        await AsyncStorage.setItem(BIOMETRICS_PROMPTED_KEY, "true");
        triggerSaveTick();
      } else {
        setBiometricsEnabled(false);
        await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, "false");
      }
    } catch {
      setBiometricsEnabled(false);
    } finally {
      setTogglingBiometrics(false);
    }
  };

  const handleContinue = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      await AsyncStorage.setItem(BIOMETRICS_PROMPTED_KEY, "true");
    } catch {
      // Non-blocking
    }
    router.replace("/(tabs)");
  };

  const ctaTextColor = isDark ? colors.background : "#ffffff";

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: 28, paddingBottom: Math.max(insets.bottom + 24, 36) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerBlock}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
            FINAL STEP
          </AppText>
          <AppText style={[styles.title, { color: colors.text }]}>
            Tailor Your Preferences
          </AppText>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            Both options are completely optional and can be changed anytime in Profile.
          </AppText>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.cardTopRow}>
            <View style={[styles.iconBadge, { backgroundColor: colors.primarySoft }]}>
              <Bell size={20} color={colors.primaryText} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>
                Notifications
              </AppText>
              <AppText style={[styles.cardDesc, { color: colors.textSecondary }]}>
                Morning weigh-ins and coach updates
              </AppText>
            </View>
          </View>

          {notifChoice === "allowed" ? (
            <View
              style={[
                styles.statusPill,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
              ]}
            >
              <Ionicons name="checkmark-circle" size={16} color={colors.primaryText} />
              <AppText style={[styles.statusText, { color: colors.primaryText }]}>
                Notifications enabled
              </AppText>
            </View>
          ) : (
            <View style={styles.actionRow}>
              <TouchableOpacity
                onPress={() => void handleSkipNotifications()}
                activeOpacity={0.8}
                style={[
                  styles.secondaryBtn,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <AppText style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>
                  {notifChoice === "skipped" ? "Skipped" : "Not now"}
                </AppText>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => void handleAllowNotifications()}
                disabled={requestingNotif}
                activeOpacity={0.85}
                style={[styles.allowBtn, { backgroundColor: colors.primary }]}
              >
                {requestingNotif ? (
                  <ActivityIndicator size="small" color={ctaTextColor} />
                ) : (
                  <AppText style={[styles.allowBtnText, { color: ctaTextColor }]}>
                    Allow
                  </AppText>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>

        {biometricsAvailable && (
          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}
          >
            <View style={styles.cardToggleRow}>
              <View style={[styles.iconBadge, { backgroundColor: colors.primarySoft }]}>
                <ShieldCheck size={20} color={colors.primaryText} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  Biometric Lock
                </AppText>
                <AppText style={[styles.cardDesc, { color: colors.textSecondary }]}>
                  Require Face ID or Fingerprint when reopening MacroStack
                </AppText>
              </View>
              <Switch
                value={biometricsEnabled}
                disabled={togglingBiometrics}
                onValueChange={(v) => void handleToggleBiometrics(v)}
                trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
                thumbColor={biometricsEnabled ? "#ffffff" : "#64748b"}
              />
            </View>
          </View>
        )}

        <TouchableOpacity
          onPress={() => void handleContinue()}
          disabled={finishing}
          activeOpacity={0.85}
          style={[styles.continueBtn, { backgroundColor: colors.primary }]}
        >
          {finishing ? (
            <ActivityIndicator size="small" color={ctaTextColor} />
          ) : (
            <>
              <AppText style={[styles.continueBtnText, { color: ctaTextColor }]}>
                Continue to Dashboard
              </AppText>
              <Ionicons name="arrow-forward" size={18} color={ctaTextColor} />
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: 20, gap: 18, flexGrow: 1 },
  headerBlock: { gap: 6, marginBottom: 4 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.9 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 26, letterSpacing: -0.4 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 14 },
  cardTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  cardToggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconBadge: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  cardDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18, marginTop: 2 },
  actionRow: { flexDirection: "row", gap: 10 },
  secondaryBtn: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  secondaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  allowBtn: { flex: 1, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  allowBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  statusText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  continueBtn: { marginTop: "auto", height: 52, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  continueBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
});
