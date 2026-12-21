import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { NutritionTargetsCard } from "../../components/profile/NutritionTargetsCard";
import { ExtractedPlanTargets, PtPlanImportCard } from "../../components/profile/PtPlanImportCard";
import { WeeklyFlexReserveSheet } from "../../components/stack/WeeklyFlexReserveSheet";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import {
  calculateMifflinTargets,
  parseProfileGoals,
  PrimaryNutritionGoal,
  serializeProfileGoals,
  UK_ACTIVITY_LEVELS,
} from "../../constants/goalsAndActivity";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { Database } from "../../types/database.types";
import { setProfileDirtyState } from "../../utils/profileDirtyState";

function sameStringSet(a: string[], b: string[]): boolean {
  const normA = Array.from(new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  const normB = Array.from(new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  return normA.length === normB.length && normA.every((v, i) => v === normB[i]);
}

function normalizeGoalsForCompare(raw?: string[] | null): string[] {
  const parsed = parseProfileGoals(raw);
  return serializeProfileGoals(parsed.primaryGoal, parsed.focusAreas);
}

export default function MacrosTargetsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ action?: string }>();
  const navigation = useNavigation();
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked, hasProAccess: isProUser } = useEntitlements();
  const isImportHighlighted = params.action === "import-pt-plan";

  const [prevProfile, setPrevProfile] = useState(profile);
  const [calories, setCalories] = useState(() =>
    profile?.target_calories != null ? profile.target_calories.toString() : "2200"
  );
  const [protein, setProtein] = useState(() =>
    profile?.target_protein != null ? profile.target_protein.toString() : "140"
  );
  const [carbs, setCarbs] = useState(() =>
    profile?.target_carbs != null ? profile.target_carbs.toString() : "200"
  );
  const [fats, setFats] = useState(() =>
    profile?.target_fats != null ? profile.target_fats.toString() : "65"
  );
  const [stepGoal, setStepGoal] = useState(() =>
    profile?.step_goal != null ? profile.step_goal.toString() : "10000"
  );
  const [goals, setGoals] = useState<string[]>(() =>
    Array.isArray(profile?.goals) ? profile.goals : []
  );
  const [macroVariance, setMacroVariance] = useState<number>(profile?.macro_variance ?? 20);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [recalcPromptGoal, setRecalcPromptGoal] = useState<PrimaryNutritionGoal | null>(null);
  const [flexSheetVisible, setFlexSheetVisible] = useState(false);

  const userTier: "CORE" | "PRO" = isProUser ? "PRO" : "CORE";
  const isTrainerLinked = isActiveTrainerLinked;
  const isCoachLocked = Boolean(isActiveTrainerLinked && !profile?.self_managed_macros);

  const resetFormToProfile = useCallback(() => {
    if (!profile) return;
    setCalories(profile.target_calories != null ? profile.target_calories.toString() : "2200");
    setProtein(profile.target_protein != null ? profile.target_protein.toString() : "140");
    setCarbs(profile.target_carbs != null ? profile.target_carbs.toString() : "200");
    setFats(profile.target_fats != null ? profile.target_fats.toString() : "65");
    setStepGoal(profile.step_goal != null ? profile.step_goal.toString() : "10000");
    setMacroVariance(profile.macro_variance ?? 20);
    setGoals(Array.isArray(profile.goals) ? profile.goals : []);
  }, [profile]);

  if (profile !== prevProfile) {
    setPrevProfile(profile);
    if (profile) {
      setCalories(profile.target_calories != null ? profile.target_calories.toString() : "2200");
      setProtein(profile.target_protein != null ? profile.target_protein.toString() : "140");
      setCarbs(profile.target_carbs != null ? profile.target_carbs.toString() : "200");
      setFats(profile.target_fats != null ? profile.target_fats.toString() : "65");
      setStepGoal(profile.step_goal != null ? profile.step_goal.toString() : "10000");
      setMacroVariance(profile.macro_variance ?? 20);
      setGoals(Array.isArray(profile.goals) ? profile.goals : []);
    }
  }

  const goalsDirty = useMemo(() => {
    if (!profile) return false;
    const baseGoals = normalizeGoalsForCompare(profile.goals);
    return !sameStringSet(normalizeGoalsForCompare(goals), baseGoals);
  }, [profile, goals]);

  const targetsDirty = useMemo(() => {
    if (!profile || isCoachLocked) return false;
    const baseCal = profile.target_calories != null ? profile.target_calories.toString() : "2200";
    const baseProt = profile.target_protein != null ? profile.target_protein.toString() : "140";
    const baseCarb = profile.target_carbs != null ? profile.target_carbs.toString() : "200";
    const baseFat = profile.target_fats != null ? profile.target_fats.toString() : "65";
    const baseStep = profile.step_goal != null ? profile.step_goal.toString() : "10000";
    const baseVar = profile.macro_variance ?? 20;

    return (
      calories !== baseCal ||
      protein !== baseProt ||
      carbs !== baseCarb ||
      fats !== baseFat ||
      stepGoal !== baseStep ||
      macroVariance !== baseVar
    );
  }, [profile, isCoachLocked, calories, protein, carbs, fats, stepGoal, macroVariance]);

  const hasUnsavedChanges = isCoachLocked ? goalsDirty : targetsDirty || goalsDirty;

  useEffect(() => {
    setProfileDirtyState(hasUnsavedChanges, resetFormToProfile);
    return () => setProfileDirtyState(false);
  }, [hasUnsavedChanges, resetFormToProfile]);

  useEffect(() => {
    const unsubscribe = (navigation as any)?.addListener?.("beforeRemove", (e: any) => {
      if (!hasUnsavedChanges || isSaving) return;
      e.preventDefault();
      showAppAlert("Discard unsaved changes?", "You have unsaved changes to your macros and goals. Are you sure you want to discard them?", [
        { text: "Keep Editing", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => {
            resetFormToProfile();
            setProfileDirtyState(false);
            navigation.dispatch(e.data.action);
          },
        },
      ]);
    });
    return unsubscribe;
  }, [navigation, hasUnsavedChanges, isSaving, resetFormToProfile]);

  const toggleGoal = (goal: string) => {
    setGoals((prev) => (prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal]));
  };

  const handleSelectVariance = (val: number) => {
    if (!isProUser && val !== 20) {
      router.push("/subscription" as any);
      return;
    }
    setMacroVariance(val);
  };

  const handleGoalsChange = (nextGoals: string[]) => {
    setSaveError(null);
    if (isCoachLocked) {
      const lockedPrimary = parseProfileGoals(profile?.goals).primaryGoal;
      const nextParsed = parseProfileGoals(nextGoals);
      setGoals(serializeProfileGoals(lockedPrimary, nextParsed.focusAreas));
      return;
    }
    const prevPrimary = parseProfileGoals(goals).primaryGoal;
    const nextParsed = parseProfileGoals(nextGoals);
    setGoals(nextGoals);
    if (nextParsed.primaryGoal !== prevPrimary) {
      setRecalcPromptGoal(nextParsed.primaryGoal);
    }
  };

  const handleRecalculateForGoal = () => {
    if (!recalcPromptGoal || isCoachLocked) return;
    const activityId = (profile?.activity_level || "").toLowerCase();
    const matchedLevel = UK_ACTIVITY_LEVELS.find((l) => l.id === activityId);
    const calculated = calculateMifflinTargets({
      weightKg: Number(profile?.weight) || 75,
      heightCm: Number(profile?.height) || 175,
      age: Number(profile?.age) || 30,
      sex: profile?.sex || null,
      activityMultiplier: matchedLevel?.multiplier ?? 1.55,
      primaryGoal: recalcPromptGoal,
    });
    setCalories(String(calculated.calories));
    setProtein(String(calculated.protein));
    setCarbs(String(calculated.carbs));
    setFats(String(calculated.fats));
    setRecalcPromptGoal(null);
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId || !hasUnsavedChanges) return;
    setSaveError(null);
    try {
      setIsSaving(true);
      const safeGoals = isCoachLocked
        ? serializeProfileGoals(
            parseProfileGoals(profile?.goals).primaryGoal,
            parseProfileGoals(goals).focusAreas
          )
        : goals;
      const updatePayload: Database["public"]["Tables"]["profiles"]["Update"] = isCoachLocked
        ? {
            goals: safeGoals.length > 0 ? safeGoals : null,
            updated_at: new Date().toISOString(),
          }
        : {
            target_calories: parseInt(calories.trim(), 10) || 2000,
            target_protein: parseInt(protein.trim(), 10) || 120,
            target_carbs: parseInt(carbs.trim(), 10) || 200,
            target_fats: parseInt(fats.trim(), 10) || 60,
            step_goal: Number.isFinite(parseInt(stepGoal.trim(), 10))
              ? Math.min(100000, Math.max(1000, parseInt(stepGoal.trim(), 10)))
              : 10000,
            goals: safeGoals.length > 0 ? safeGoals : null,
            macro_variance: macroVariance,
            updated_at: new Date().toISOString(),
          };
      const { error } = await supabase.from("profiles").update(updatePayload).eq("id", userId);
      if (error) throw error;
      setRecalcPromptGoal(null);
      setProfileDirtyState(false);
      await refreshProfile();
      triggerSaveTick();
    } catch {
      setSaveError("Could not save your targets right now. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Macros & Goals"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 116 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <NutritionTargetsCard
          calories={calories}
          onCaloriesChange={setCalories}
          protein={protein}
          onProteinChange={setProtein}
          carbs={carbs}
          onCarbsChange={setCarbs}
          fats={fats}
          onFatsChange={setFats}
          stepGoal={stepGoal}
          onStepGoalChange={setStepGoal}
          goals={goals}
          onChangeGoals={handleGoalsChange}
          onToggleGoal={toggleGoal}
          macroVariance={macroVariance}
          onSelectVariance={handleSelectVariance}
          isProUser={isProUser}
          userTier={userTier}
          isTrainerLinked={isCoachLocked}
        />
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setFlexSheetVisible(true)}
          style={[
            styles.flexCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <AppText style={[styles.flexTitle, { color: colors.text }]}>
              Weekly Flex Reserve
            </AppText>
            <AppText style={[styles.flexSub, { color: colors.textSecondary }]}>
              {profile?.flex_reserve_enabled && (profile?.flex_reserve_daily_kcal ?? 0) > 0
                ? `Banking ${profile?.flex_reserve_daily_kcal} kcal/day Mon–Fri for ${profile?.flex_reserve_day === "sun" ? "Sunday" : "Saturday"} (+${(profile?.flex_reserve_daily_kcal ?? 0) * 5} kcal)`
                : isCoachLocked && !profile?.allow_flex_reserve
                ? "Managed by your coach"
                : "Bank weekday calories for a weekend Stack"}
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </TouchableOpacity>
        {!isCoachLocked && recalcPromptGoal && (
          <View style={[styles.recalcBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText style={[styles.recalcTitle, { color: colors.text }]}>
                Goal changed to {recalcPromptGoal}
              </AppText>
              <AppText style={[styles.recalcSub, { color: colors.textSecondary }]}>
                Recalculate your daily calories and macros, or keep your custom targets.
              </AppText>
            </View>
            <View style={styles.recalcActions}>
              <TouchableOpacity
                onPress={handleRecalculateForGoal}
                activeOpacity={0.85}
                style={[styles.recalcPrimaryBtn, { backgroundColor: colors.primary }]}
              >
                <AppText style={[styles.recalcBtnText, { color: colors.onPrimary }]}>
                  Recalculate targets
                </AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setRecalcPromptGoal(null)}
                activeOpacity={0.8}
                style={[styles.recalcSecondaryBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <AppText style={[styles.recalcBtnText, { color: colors.textSecondary }]}>
                  Keep custom
                </AppText>
              </TouchableOpacity>
            </View>
          </View>
        )}
        {saveError ? (
          <AppText style={[styles.inlineError, { color: colors.destructive }]}>{saveError}</AppText>
        ) : null}
        {!isTrainerLinked && (
          <PtPlanImportCard
            goals={goals}
            highlighted={isImportHighlighted}
            onApplyTargets={(extracted: ExtractedPlanTargets) => {
              if (extracted.calories) setCalories(extracted.calories);
              if (extracted.protein) setProtein(extracted.protein);
              if (extracted.carbs) setCarbs(extracted.carbs);
              if (extracted.fats) setFats(extracted.fats);
            }}
          />
        )}
        <TouchableOpacity
          style={[
            styles.saveBtn,
            {
              backgroundColor: hasUnsavedChanges ? colors.primary : colors.surfaceSubtle,
              borderWidth: hasUnsavedChanges ? 0 : 1,
              borderColor: colors.borderSubtle,
            },
          ]}
          onPress={handleSave}
          disabled={!hasUnsavedChanges || isSaving}
          activeOpacity={0.85}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <View style={styles.btnRow}>
              <Ionicons
                name="checkmark-circle-outline"
                size={20}
                color={hasUnsavedChanges ? colors.onPrimary : colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <AppText style={[styles.saveBtnText, { color: hasUnsavedChanges ? colors.onPrimary : colors.textMuted }]}>
                {hasUnsavedChanges ? "Save Changes" : "Changes Saved"}
              </AppText>
            </View>
          )}
        </TouchableOpacity>
      </ScrollView>
      <WeeklyFlexReserveSheet
        visible={flexSheetVisible}
        onClose={() => setFlexSheetVisible(false)}
        onUpgradePress={() => {
          setFlexSheetVisible(false);
          router.push("/subscription" as any);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  saveBtn: { height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", marginTop: 4 },
  btnRow: { flexDirection: "row", alignItems: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  inlineError: { fontFamily: FONT_FAMILY.semibold, fontSize: 13, lineHeight: 18 },
  recalcBanner: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  recalcTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  recalcSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 17 },
  recalcActions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  recalcPrimaryBtn: { minHeight: 40, paddingHorizontal: 14, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  recalcSecondaryBtn: { minHeight: 40, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  recalcBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  flexCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  flexTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  flexSub: { fontFamily: FONT_FAMILY.medium, fontSize: 12.5, lineHeight: 17 },
});
