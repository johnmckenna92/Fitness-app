import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Switch, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../../constants/Typography";
import { useTheme } from "../../../ctx/ThemeContext";
import { useEntitlements } from "../../../hooks/useEntitlements";

const NOTIF_STORAGE_PREFIX = "@app_prefs_notif_";

export default function NotificationsRemindersScreen() {
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();

  const [pushEnabled, setPushEnabled] = useState(true);
  const [mealRemindersEnabled, setMealRemindersEnabled] = useState(true);
  const [coachAlertsEnabled, setCoachAlertsEnabled] = useState(true);

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}push`),
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}meals`),
      AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}coach`),
    ])
      .then(([savedPush, savedMeals, savedCoach]) => {
        if (savedPush !== null) setPushEnabled(savedPush === "true");
        if (savedMeals !== null) setMealRemindersEnabled(savedMeals === "true");
        if (savedCoach !== null) setCoachAlertsEnabled(savedCoach === "true");
      })
      .catch(() => {});
  }, []);

  const togglePref = async (key: string, setter: (v: boolean) => void, val: boolean) => {
    setter(val);
    await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}${key}`, String(val));
    triggerSaveTick();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.headerRow}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name="notifications-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>Notifications &amp; Reminders</AppText>
              <AppText style={[styles.cardSub, { color: colors.textSecondary }]}>
                Control push alerts and daily meal logging reminders
              </AppText>
            </View>
          </View>

          <View style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <AppText style={[styles.rowTitle, { color: colors.text }]}>Push Notifications</AppText>
              <AppText style={[styles.rowSub, { color: colors.textSecondary }]}>
                Allow MacroStack to send protocol updates and weigh-in alerts
              </AppText>
            </View>
            <Switch
              value={pushEnabled}
              onValueChange={(v) => void togglePref("push", setPushEnabled, v)}
              trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
              thumbColor={pushEnabled ? "#ffffff" : "#64748b"}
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
              trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
              thumbColor={mealRemindersEnabled ? "#ffffff" : "#64748b"}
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
                trackColor={{ false: isDark ? "#262626" : "#cbd5e1", true: colors.primary }}
                thumbColor={coachAlertsEnabled ? "#ffffff" : "#64748b"}
              />
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  iconCircle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 14, borderTopWidth: 1 },
  rowTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14.5 },
  rowSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2, lineHeight: 17 },
});
