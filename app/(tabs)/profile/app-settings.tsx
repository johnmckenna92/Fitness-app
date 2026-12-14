import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { useAppStore } from "../../../store/useAppStore";
import { resetQuickStartState } from "../../../components/home/QuickStartCard";
import { AppSettingsCard } from "../../../components/profile/AppSettingsCard";
import { PermissionsAndAlertsCard } from "../../../components/profile/PermissionsAndAlertsCard";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import {
  openHealthConnectDataManagement,
  openWearablePermissionsSettings,
} from "../../../utils/wearableSync";

const NOTIF_STORAGE_PREFIX = "@app_prefs_notif_";

export default function AppSettingsScreen() {
  const { session, profile } = useAuth();
  const { colors } = useTheme();
  const isTrainerLinked = Boolean(
    profile?.trainer_id && profile?.client_state !== "deactivated"
  );
  const {
    stepsRAG,
    isSyncingHealth,
    syncHealth,
    healthSyncError,
    healthSyncStatus,
    healthDataOrigins,
  } = useAppStore();

  const [pushEnabled, setPushEnabled] = useState(true);
  const [mealRemindersEnabled, setMealRemindersEnabled] = useState(true);
  const [coachAlertsEnabled, setCoachAlertsEnabled] = useState(true);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const [savedPush, savedMeals, savedCoach] = await Promise.all([
          AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}push`),
          AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}meals`),
          AsyncStorage.getItem(`${NOTIF_STORAGE_PREFIX}coach`),
        ]);
        if (savedPush !== null) setPushEnabled(savedPush === "true");
        if (savedMeals !== null) setMealRemindersEnabled(savedMeals === "true");
        if (savedCoach !== null) setCoachAlertsEnabled(savedCoach === "true");
      } catch (e) {
        console.warn("Error loading settings preferences:", e);
      }
    };
    loadSettings();
  }, []);

  const togglePush = async (val: boolean) => {
    setPushEnabled(val);
    await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}push`, String(val));
  };

  const toggleMeals = async (val: boolean) => {
    setMealRemindersEnabled(val);
    await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}meals`, String(val));
  };

  const toggleCoach = async (val: boolean) => {
    setCoachAlertsEnabled(val);
    await AsyncStorage.setItem(`${NOTIF_STORAGE_PREFIX}coach`, String(val));
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <AppSettingsCard />

        <PermissionsAndAlertsCard
          pushEnabled={pushEnabled}
          mealRemindersEnabled={mealRemindersEnabled}
          coachAlertsEnabled={coachAlertsEnabled}
          isTrainerLinked={isTrainerLinked}
          onTogglePush={togglePush}
          onToggleMeals={toggleMeals}
          onToggleCoach={toggleCoach}
          isSyncingHealth={isSyncingHealth}
          stepsRAG={stepsRAG}
          healthSyncError={healthSyncError}
          healthSyncStatus={healthSyncStatus}
          healthDataOrigins={healthDataOrigins}
          onOpenSettings={openWearablePermissionsSettings}
          onOpenDataManagement={openHealthConnectDataManagement}
          onSyncHealth={() => {
            if (session?.user?.id) {
              syncHealth(session.user.id, profile?.step_goal ?? 10000, { interactive: true });
            }
          }}
        />

        {session?.user?.id && (
          <TouchableOpacity
            style={[
              styles.resetQuickStartBtn,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
              },
            ]}
            onPress={async () => {
              await resetQuickStartState(session.user.id);
              triggerSaveTick();
            }}
            activeOpacity={0.75}
          >
            <Ionicons name="refresh-outline" size={18} color={colors.primary} />
            <Text style={[styles.resetQuickStartText, { color: colors.text }]}>
              Reset Quick Start
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  resetQuickStartBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  resetQuickStartText: {
    fontSize: 14,
    fontWeight: "700",
  },
});
