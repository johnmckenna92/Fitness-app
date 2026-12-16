import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import Toast from "react-native-toast-message";
import { showAppAlert } from "../../../components/CustomAlert";
import { NutritionTargetsCard } from "../../../components/profile/NutritionTargetsCard";
import { AppText } from "../../../components/ui/AppText";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../../constants/Typography";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { useEntitlements } from "../../../hooks/useEntitlements";
import { supabase } from "../../../lib/supabase";
import { Database } from "../../../types/database.types";
import { setProfileDirtyState } from "../../../utils/profileDirtyState";

function sameStringSet(a: string[], b: string[]): boolean {
  const normA = Array.from(new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  const normB = Array.from(new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  return normA.length === normB.length && normA.every((v, i) => v === normB[i]);
}

export default function MacrosTargetsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked, hasProAccess: isProUser } = useEntitlements();

  const [calories, setCalories] = useState("2200");
  const [protein, setProtein] = useState("140");
  const [carbs, setCarbs] = useState("200");
  const [fats, setFats] = useState("65");
  const [stepGoal, setStepGoal] = useState("10000");
  const [goals, setGoals] = useState<string[]>([]);
  const [macroVariance, setMacroVariance] = useState<number>(profile?.macro_variance ?? 20);
  const [isSaving, setIsSaving] = useState(false);

  const userTier: "CORE" | "PRO" = isProUser ? "PRO" : "CORE";
  const isTrainerLinked = isActiveTrainerLinked;
  const isCoachLocked = Boolean(isActiveTrainerLinked && !(profile as any)?.self_managed_macros);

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

  useEffect(() => {
    resetFormToProfile();
  }, [resetFormToProfile]);

  const hasUnsavedChanges = useMemo(() => {
    if (!profile || isCoachLocked) return false;
    const baseCal = profile.target_calories != null ? profile.target_calories.toString() : "2200";
    const baseProt = profile.target_protein != null ? profile.target_protein.toString() : "140";
    const baseCarb = profile.target_carbs != null ? profile.target_carbs.toString() : "200";
    const baseFat = profile.target_fats != null ? profile.target_fats.toString() : "65";
    const baseStep = profile.step_goal != null ? profile.step_goal.toString() : "10000";
    const baseVar = profile.macro_variance ?? 20;
    const baseGoals = Array.isArray(profile.goals) ? profile.goals : [];

    return (
      calories !== baseCal ||
      protein !== baseProt ||
      carbs !== baseCarb ||
      fats !== baseFat ||
      stepGoal !== baseStep ||
      macroVariance !== baseVar ||
      !sameStringSet(goals, baseGoals)
    );
  }, [profile, isCoachLocked, calories, protein, carbs, fats, stepGoal, macroVariance, goals]);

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

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId || isCoachLocked) return;
    try {
      setIsSaving(true);
      const parsedCal = parseInt(calories.trim(), 10) || 2000;
      const parsedProt = parseInt(protein.trim(), 10) || 120;
      const parsedCarb = parseInt(carbs.trim(), 10) || 200;
      const parsedFat = parseInt(fats.trim(), 10) || 60;
      const rawStepGoal = parseInt(stepGoal.trim(), 10);
      const parsedStepGoal = Number.isFinite(rawStepGoal) ? Math.min(100000, Math.max(1000, rawStepGoal)) : 10000;

      const updatePayload: Database["public"]["Tables"]["profiles"]["Update"] = {
        target_calories: parsedCal,
        target_protein: parsedProt,
        target_carbs: parsedCarb,
        target_fats: parsedFat,
        step_goal: parsedStepGoal,
        goals: goals.length > 0 ? goals : null,
        macro_variance: macroVariance,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase.from("profiles").update(updatePayload).eq("id", userId);
      if (error) throw error;
      setProfileDirtyState(false);
      await refreshProfile();
      triggerSaveTick();
      if (router.canGoBack()) router.back();
      else router.replace("/(tabs)/profile" as any);
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Save Failed", text2: err?.message || "Could not save targets." });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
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
          onToggleGoal={toggleGoal}
          macroVariance={macroVariance}
          onSelectVariance={handleSelectVariance}
          isProUser={isProUser}
          userTier={userTier}
          isTrainerLinked={isTrainerLinked}
        />
        {!isCoachLocked && (
          <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.primary }]} onPress={handleSave} disabled={isSaving} activeOpacity={0.85}>
            {isSaving ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <View style={styles.btnRow}>
                <Ionicons name="checkmark-circle-outline" size={20} color={colors.onPrimary} style={{ marginRight: 8 }} />
                <AppText style={[styles.saveBtnText, { color: colors.onPrimary }]}>Save Changes</AppText>
              </View>
            )}
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  saveBtn: { height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", marginTop: 4 },
  btnRow: { flexDirection: "row", alignItems: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});
