import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { MealSlotsCard } from "../../components/profile/MealSlotsCard";
import { WeekdayPillSelector } from "../../components/training/WeekdayPillSelector";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";
import { setProfileDirtyState } from "../../utils/profileDirtyState";

export default function MealSlotsAndTrainingScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { profile, session, refreshProfile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();

  const [prevProfile, setPrevProfile] = useState(profile);
  const [slotsDirty, setSlotsDirty] = useState(false);
  const [trainingDays, setTrainingDays] = useState<number[]>(() =>
    Array.isArray(profile?.training_days) ? profile.training_days : [1, 3, 5]
  );
  const [trainingDayMode, setTrainingDayMode] = useState<"manual" | "adaptive">(() =>
    profile?.training_day_mode === "adaptive" ? "adaptive" : "manual"
  );
  const [isSavingTraining, setIsSavingTraining] = useState(false);
  const [trainingError, setTrainingError] = useState<string | null>(null);
  const [adaptiveNote, setAdaptiveNote] = useState<string | null>(null);

  const isCoachLocked = Boolean(
    isActiveTrainerLinked && !profile?.self_managed_macros
  );
  const canUseAdaptive = hasFeature("adaptive_training_blueprint");

  const resetTrainingToProfile = useCallback(() => {
    if (!profile) return;
    setTrainingDays(Array.isArray(profile.training_days) ? profile.training_days : [1, 3, 5]);
    setTrainingDayMode(profile.training_day_mode === "adaptive" ? "adaptive" : "manual");
  }, [profile]);

  if (profile !== prevProfile) {
    setPrevProfile(profile);
    if (profile) {
      setTrainingDays(Array.isArray(profile.training_days) ? profile.training_days : [1, 3, 5]);
      setTrainingDayMode(profile.training_day_mode === "adaptive" ? "adaptive" : "manual");
    }
  }

  const trainingDirty = useMemo(() => {
    if (!profile || isCoachLocked) return false;
    const baseDays = Array.isArray(profile.training_days) ? profile.training_days : [1, 3, 5];
    const baseMode = profile.training_day_mode === "adaptive" ? "adaptive" : "manual";
    return (
      trainingDayMode !== baseMode ||
      JSON.stringify([...trainingDays].sort()) !== JSON.stringify([...baseDays].sort())
    );
  }, [profile, isCoachLocked, trainingDays, trainingDayMode]);

  const hasUnsavedChanges = slotsDirty || trainingDirty;

  useEffect(() => {
    setProfileDirtyState(hasUnsavedChanges);
    return () => setProfileDirtyState(false);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    const unsub = (navigation as any).addListener("beforeRemove", (e: any) => {
      if (!hasUnsavedChanges) return;
      e.preventDefault();
      showAppAlert(
        "Discard unsaved changes?",
        "You have unsaved changes to your meal slots or training schedule. Are you sure you want to leave?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard & Leave",
            style: "destructive",
            onPress: () => {
              resetTrainingToProfile();
              setProfileDirtyState(false);
              setSlotsDirty(false);
              navigation.dispatch(e.data.action);
            },
          },
        ]
      );
    });
    return unsub;
  }, [navigation, hasUnsavedChanges, resetTrainingToProfile]);

  const toggleTrainingDay = (dayId: number) => {
    if (isCoachLocked) return;
    setTrainingDays((prev) =>
      prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId].sort((a, b) => a - b)
    );
  };

  const handleToggleAdaptiveMode = (val: boolean) => {
    if (isCoachLocked) return;
    setAdaptiveNote(null);
    if (val && !canUseAdaptive) {
      if (!isActiveTrainerLinked) {
        router.push("/subscription" as any);
      } else {
        setAdaptiveNote("Ask your coach to enable Adaptive Training Blueprint.");
      }
      return;
    }
    setTrainingDayMode(val ? "adaptive" : "manual");
  };

  const handleSaveTraining = async () => {
    if (!session?.user?.id || isCoachLocked || isSavingTraining) return;
    setTrainingError(null);
    setIsSavingTraining(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          training_days: trainingDays,
          training_day_mode: canUseAdaptive ? trainingDayMode : "manual",
          updated_at: new Date().toISOString(),
        } as any)
        .eq("id", session.user.id);
      if (error) throw error;
      if (!slotsDirty) {
        setProfileDirtyState(false);
      }
      await refreshProfile();
      triggerSaveTick();
    } catch (err: unknown) {
      setTrainingError(sanitiseUserFacingError(err, "Could not save training schedule."));
    } finally {
      setIsSavingTraining(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Meal Slots & Schedule"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <MealSlotsCard
          userId={session?.user?.id}
          isCoachLocked={isCoachLocked}
          onDirtyChange={setSlotsDirty}
        />

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.headerRow}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>WEEKLY TRAINING SCHEDULE</AppText>
            {isCoachLocked && (
              <View style={[styles.badge, { backgroundColor: colors.primaryMuted }]}>
                <Ionicons name="lock-closed" size={10} color={colors.success} style={{ marginRight: 4 }} />
                <AppText style={[styles.badgeText, { color: colors.success }]}>COACH MANAGED</AppText>
              </View>
            )}
          </View>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            Select your scheduled training days to drive your Daily Blueprint calorie and carb shifts.
          </AppText>
          <WeekdayPillSelector
            selectedDays={trainingDays}
            onToggleDay={toggleTrainingDay}
            disabled={isCoachLocked}
          />
          {(!isActiveTrainerLinked || canUseAdaptive) && (
            <>
              <View style={[styles.adaptiveRow, { borderTopColor: colors.borderSubtle, opacity: isCoachLocked ? 0.55 : 1 }]}>
                <View style={{ flex: 1, marginRight: 12 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <AppText style={[styles.adaptiveTitle, { color: colors.text }]}>Adaptive Training Blueprint</AppText>
                    {!canUseAdaptive && !isActiveTrainerLinked && (
                      <View style={[styles.badge, { backgroundColor: colors.primarySoft }]}>
                        <AppText style={[styles.badgeText, { color: colors.primaryText }]}>PRO</AppText>
                      </View>
                    )}
                  </View>
                  <AppText style={[styles.adaptiveSub, { color: colors.textSecondary }]}>
                    Auto-detect training days from your on-device wearable activity
                  </AppText>
                </View>
                <Switch
                  value={canUseAdaptive && trainingDayMode === "adaptive"}
                  onValueChange={handleToggleAdaptiveMode}
                  disabled={isCoachLocked}
                  trackColor={{ false: colors.surfaceSubtle, true: colors.primary }}
                  thumbColor={
                    canUseAdaptive && trainingDayMode === "adaptive"
                      ? isDark
                        ? colors.text
                        : colors.onPrimary
                      : colors.textMuted
                  }
                />
              </View>
              {adaptiveNote ? (
                <AppText style={[styles.inlineError, { color: colors.textSecondary }]}>
                  {adaptiveNote}
                </AppText>
              ) : null}
            </>
          )}
          {!isCoachLocked && (
            <>
              <TouchableOpacity
                onPress={handleSaveTraining}
                disabled={isSavingTraining || !trainingDirty}
                activeOpacity={0.85}
                style={[styles.saveBtn, { backgroundColor: trainingDirty ? colors.primary : colors.surfaceSubtle, borderWidth: trainingDirty ? 0 : 1, borderColor: colors.borderSubtle }]}
              >
                {isSavingTraining ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <AppText style={[styles.saveBtnText, { color: trainingDirty ? colors.onPrimary : colors.textSecondary }]}>
                    {trainingDirty ? "Save Training Schedule" : "Training Schedule Saved"}
                  </AppText>
                )}
              </TouchableOpacity>
              {trainingError ? (
                <AppText style={[styles.inlineError, { color: colors.destructive }]}>
                  {trainingError}
                </AppText>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20, paddingBottom: 40, gap: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, justifyContent: "center", alignItems: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  badge: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  badgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  weekdayRow: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
  weekdayPill: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  weekdayText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  adaptiveRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 12, borderTopWidth: 1 },
  adaptiveTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  adaptiveSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2, lineHeight: 16 },
  saveBtn: { height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 4 },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  inlineError: { fontFamily: FONT_FAMILY.medium, fontSize: 12, lineHeight: 16 },
});
