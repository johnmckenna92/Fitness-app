import { Ionicons } from "@expo/vector-icons";
import { prepareImageForUpload } from "../../../utils/mediaUpload";
import * as ImagePicker from "expo-image-picker";
import { useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Toast from "react-native-toast-message";
import { showAppAlert } from "../../../components/CustomAlert";
import { saveQuickStartState } from "../../../components/home/QuickStartCard";
import { NutritionTargetsCard } from "../../../components/profile/NutritionTargetsCard";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { useEntitlements } from "../../../hooks/useEntitlements";
import { supabase } from "../../../lib/supabase";
import { invalidateRecipeCache } from "../../../services/recipeService";
import { EdgeFunctionError, parseEdgeFunctionError } from "../../../utils/edgeFunctionError";
import { Database } from "../../../types/database.types";
import { setProfileDirtyState } from "../../../utils/profileDirtyState";
import { setIsIntentionalBackground } from "../../_layout";

const WEEKDAY_OPTIONS = [
  { id: 1, label: "Mon" },
  { id: 2, label: "Tue" },
  { id: 3, label: "Wed" },
  { id: 4, label: "Thu" },
  { id: 5, label: "Fri" },
  { id: 6, label: "Sat" },
  { id: 7, label: "Sun" },
];

function normalizeStringList(val: string | string[] | null | undefined): string[] {
  if (Array.isArray(val)) {
    return val.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof val === "string") {
    return val
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function sameStringSet(a: string[], b: string[]): boolean {
  const normA = Array.from(new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  const normB = Array.from(new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  if (normA.length !== normB.length) return false;
  return normA.every((v, i) => v === normB[i]);
}

export default function NutritionalTargetsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { profile, session, refreshProfile, suppressLockForPicker, isPro } =
    useAuth();
  const { colors, isDark } = useTheme();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();

  const [calories, setCalories] = useState("2200");
  const [protein, setProtein] = useState("140");
  const [carbs, setCarbs] = useState("200");
  const [fats, setFats] = useState("65");
  const [stepGoal, setStepGoal] = useState("10000");
  const [goals, setGoals] = useState<string[]>([]);
  const [macroVariance, setMacroVariance] = useState<number>(
    profile?.macro_variance ?? 20,
  );
  const [trainingDays, setTrainingDays] = useState<number[]>([1, 3, 5]);
  const [trainingDayMode, setTrainingDayMode] = useState<"manual" | "adaptive">(
    "manual",
  );
  const [ptNotes, setPtNotes] = useState("");
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>([]);
  const [hardExclusions, setHardExclusions] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isExtractingPT, setIsExtractingPT] = useState(false);

  const rawTier = (
    profile?.subscription_tier ||
    profile?.subscription_status ||
    ""
  ).toLowerCase();
  const userTier: "CORE" | "PRO" | "ATHLETE" =
    rawTier === "athlete"
      ? "ATHLETE"
      : rawTier === "pro" || isPro || profile?.is_pro
        ? "PRO"
        : "CORE";
  const isProUser = userTier === "ATHLETE" || userTier === "PRO";
  const isTrainerLinked = isActiveTrainerLinked;
  const isCoachLocked = Boolean(
    isActiveTrainerLinked && !(profile as any)?.self_managed_macros,
  );
  const canUseAdaptive = hasFeature("adaptive_training_blueprint");

  const resetFormToProfile = useCallback(() => {
    if (!profile) return;
    setCalories(
      profile.target_calories != null ? profile.target_calories.toString() : "2200",
    );
    setProtein(
      profile.target_protein != null ? profile.target_protein.toString() : "140",
    );
    setCarbs(
      profile.target_carbs != null ? profile.target_carbs.toString() : "200",
    );
    setFats(profile.target_fats != null ? profile.target_fats.toString() : "65");
    setStepGoal(
      profile.step_goal != null ? profile.step_goal.toString() : "10000",
    );
    setPtNotes(profile.pt_notes || "");
    setMacroVariance(profile.macro_variance ?? 20);
    setGoals(Array.isArray(profile.goals) ? profile.goals : []);
    setTrainingDays(
      Array.isArray(profile.training_days) && profile.training_days.length > 0
        ? profile.training_days
        : [1, 3, 5],
    );
    setTrainingDayMode(
      profile.training_day_mode === "adaptive" ? "adaptive" : "manual",
    );
    setDietaryPreferences(normalizeStringList(profile.dietary_preferences));
    setHardExclusions(
      normalizeStringList(profile.hard_exclusions).map((s) => s.toLowerCase()),
    );
  }, [profile]);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    resetFormToProfile();
  }, [resetFormToProfile]);

  const hasUnsavedChanges = useMemo(() => {
    if (!profile) return false;
    const dietaryChanged = !sameStringSet(
      dietaryPreferences,
      normalizeStringList(profile.dietary_preferences),
    );
    const exclusionsChanged = !sameStringSet(
      hardExclusions,
      normalizeStringList(profile.hard_exclusions),
    );
    if (dietaryChanged || exclusionsChanged) return true;
    if (isCoachLocked) return false;

    const baseCal = profile.target_calories != null ? profile.target_calories.toString() : "2200";
    const baseProt = profile.target_protein != null ? profile.target_protein.toString() : "140";
    const baseCarb = profile.target_carbs != null ? profile.target_carbs.toString() : "200";
    const baseFat = profile.target_fats != null ? profile.target_fats.toString() : "65";
    const baseStep = profile.step_goal != null ? profile.step_goal.toString() : "10000";
    const baseVar = profile.macro_variance ?? 20;
    const baseMode = profile.training_day_mode === "adaptive" ? "adaptive" : "manual";
    const baseNotes = profile.pt_notes || "";
    const baseGoals = Array.isArray(profile.goals) ? profile.goals : [];
    const baseDays =
      Array.isArray(profile.training_days) && profile.training_days.length > 0
        ? profile.training_days
        : [1, 3, 5];

    return (
      calories !== baseCal ||
      protein !== baseProt ||
      carbs !== baseCarb ||
      fats !== baseFat ||
      stepGoal !== baseStep ||
      macroVariance !== baseVar ||
      trainingDayMode !== baseMode ||
      ptNotes.trim() !== baseNotes.trim() ||
      !sameStringSet(goals, baseGoals) ||
      JSON.stringify([...trainingDays].sort()) !== JSON.stringify([...baseDays].sort())
    );
  }, [
    profile,
    dietaryPreferences,
    hardExclusions,
    isCoachLocked,
    calories,
    protein,
    carbs,
    fats,
    stepGoal,
    macroVariance,
    trainingDayMode,
    ptNotes,
    goals,
    trainingDays,
  ]);

  useEffect(() => {
    setProfileDirtyState(hasUnsavedChanges, resetFormToProfile);
    return () => {
      setProfileDirtyState(false);
    };
  }, [hasUnsavedChanges, resetFormToProfile]);

  useEffect(() => {
    const unsubscribe = (navigation as any)?.addListener?.(
      "beforeRemove",
      (e: any) => {
        if (!hasUnsavedChanges || isSaving) return;
        e.preventDefault();
        showAppAlert(
          "Discard unsaved changes?",
          "You have unsaved changes on your nutritional targets. Are you sure you want to discard them?",
          [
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
          ],
        );
      },
    );
    return unsubscribe;
  }, [navigation, hasUnsavedChanges, isSaving, resetFormToProfile]);

  const toggleDietaryPreference = (pref: string) => {
    setDietaryPreferences((prev) => {
      const exists = prev.some((p) => p.toLowerCase() === pref.toLowerCase());
      if (exists) {
        return prev.filter((p) => p.toLowerCase() !== pref.toLowerCase());
      }
      return [...prev, pref];
    });
  };

  const addHardExclusion = (rawInput: string) => {
    const parts = rawInput
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    setHardExclusions((prev) => {
      const next = [...prev];
      for (const term of parts) {
        if (!next.includes(term)) {
          next.push(term);
        }
      }
      return next;
    });
  };

  const removeHardExclusion = (term: string) => {
    setHardExclusions((prev) => prev.filter((t) => t !== term));
  };

  const toggleTrainingDay = (dayId: number) => {
    if (isCoachLocked) return;
    setTrainingDays((prev) =>
      prev.includes(dayId)
        ? prev.filter((d) => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b),
    );
  };

  const handleToggleAdaptiveMode = (val: boolean) => {
    if (isCoachLocked) return;
    if (val && !canUseAdaptive) {
      if (!isActiveTrainerLinked) {
        router.push("/upgrade" as any);
      } else {
        Toast.show({
          type: "info",
          text1: "Coach Add-On Required",
          text2: "Ask your coach to enable Adaptive Training Blueprint.",
        });
      }
      return;
    }
    setTrainingDayMode(val ? "adaptive" : "manual");
  };

  const toggleGoal = (goal: string) => {
    setGoals((prev) =>
      prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal],
    );
  };

  const handleSelectVariance = (val: number) => {
    if (!isProUser && val !== 20) {
      router.push("/upgrade" as any);
      return;
    }
    setMacroVariance(val);
  };

  const handleScanPlan = async () => {
    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      const { status } =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        Toast.show({
          type: "error",
          text1: "Gallery Access Needed",
          text2: "Permission required to upload a PT plan.",
        });
        return;
      }

      const pickerResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.8,
      });

      if (pickerResult.canceled || !pickerResult.assets?.[0]?.uri) return;

      setIsExtractingPT(true);
      const asset = pickerResult.assets[0];

      const manip = await prepareImageForUpload(asset.uri, {
        maxWidth: 1600,
        compress: 0.75,
        reportedSize: asset.fileSize,
      });

      if (!manip.base64) throw new Error("Could not process document image.");

      const { data: edgeData, error: edgeError } =
        await supabase.functions.invoke("pt-plan", {
          body: {
            imageBase64: manip.base64,
            mimeType: "image/jpeg",
            goals: goals.length > 0 ? goals : ["Build Muscle"],
          },
        });

      if (edgeError) {
        const parsed = await parseEdgeFunctionError(edgeError);
        throw new EdgeFunctionError(parsed);
      }

      if (edgeData) {
        if (edgeData.calories) setCalories(edgeData.calories.toString());
        if (edgeData.protein) setProtein(edgeData.protein.toString());
        if (edgeData.carbs) setCarbs(edgeData.carbs.toString());
        if (edgeData.fats) setFats(edgeData.fats.toString());
        const extractedNotes =
          edgeData.pt_notes || edgeData.protocol_notes || edgeData.notes;
        if (extractedNotes) setPtNotes(extractedNotes);

        triggerSaveTick();
      }
    } catch (err: any) {
      if (err?.isExpectedGuard) {
        console.warn("Scan plan guardrail:", err?.status, err?.message);
      } else {
        console.error("Scan plan error:", err);
      }
      Toast.show({
        type: "error",
        text1: "Extraction Failed",
        text2: err?.message || "Could not parse document.",
      });
    } finally {
      setIsExtractingPT(false);
    }
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId) return;

    try {
      setIsSaving(true);
      const parsedCal = parseInt(calories.trim(), 10) || 2000;
      const parsedProt = parseInt(protein.trim(), 10) || 120;
      const parsedCarb = parseInt(carbs.trim(), 10) || 200;
      const parsedFat = parseInt(fats.trim(), 10) || 60;
      const rawStepGoal = parseInt(stepGoal.trim(), 10);
      const parsedStepGoal = Number.isFinite(rawStepGoal)
        ? Math.min(100000, Math.max(1000, rawStepGoal))
        : 10000;

      const normalizedPrefs = Array.from(
        new Set(dietaryPreferences.map((s) => s.trim()).filter(Boolean)),
      );
      const normalizedExclusions = Array.from(
        new Set(hardExclusions.map((s) => s.trim().toLowerCase()).filter(Boolean)),
      );

      const updatePayload: Database["public"]["Tables"]["profiles"]["Update"] = isCoachLocked
        ? {
            dietary_preferences: normalizedPrefs,
            hard_exclusions: normalizedExclusions,
            updated_at: new Date().toISOString(),
          }
        : {
            target_calories: parsedCal,
            target_protein: parsedProt,
            target_carbs: parsedCarb,
            target_fats: parsedFat,
            step_goal: parsedStepGoal,
            goals: goals.length > 0 ? goals : null,
            macro_variance: macroVariance,
            training_days: trainingDays,
            training_day_mode: canUseAdaptive ? trainingDayMode : "manual",
            pt_notes: ptNotes.trim() || null,
            dietary_preferences: normalizedPrefs,
            hard_exclusions: normalizedExclusions,
            updated_at: new Date().toISOString(),
          };

      const { error } = await supabase
        .from("profiles")
        .update(updatePayload)
        .eq("id", userId);

      if (error) throw error;

      await Promise.all([
        invalidateRecipeCache(userId),
        saveQuickStartState(userId, { dietaryVisited: true }),
      ]);
      setProfileDirtyState(false);
      await refreshProfile();
      triggerSaveTick();
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace("/(tabs)/profile" as any);
      }
    } catch (err: any) {
      console.error("Error saving nutrition targets:", err);
      Toast.show({
        type: "error",
        text1: "Save Failed",
        text2: err?.message || "Could not save targets.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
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
          onToggleGoal={toggleGoal}
          macroVariance={macroVariance}
          onSelectVariance={handleSelectVariance}
          isProUser={isProUser}
          userTier={userTier}
          isTrainerLinked={isTrainerLinked}
          dietaryPreferences={dietaryPreferences}
          onToggleDietaryPreference={toggleDietaryPreference}
          hardExclusions={hardExclusions}
          onAddHardExclusion={addHardExclusion}
          onRemoveHardExclusion={removeHardExclusion}
        />

        {/* Weekly Training Schedule & Adaptive Blueprint */}
        <View
          style={[
            styles.ptPlanCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.ptPlanHeader}>
            <View style={styles.ptPlanTitleGroup}>
              <View
                style={[
                  styles.iconCircle,
                  {
                    backgroundColor: isDark
                      ? "rgba(74, 222, 128, 0.15)"
                      : "rgba(74, 222, 128, 0.12)",
                  },
                ]}
              >
                <Ionicons
                  name="barbell-outline"
                  size={18}
                  color={colors.primary}
                />
              </View>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Weekly Training Schedule
              </Text>
            </View>
            {isCoachLocked && (
              <View
                style={[
                  styles.proBadge,
                  {
                    backgroundColor: isDark
                      ? "rgba(16, 185, 129, 0.15)"
                      : "rgba(16, 185, 129, 0.1)",
                  },
                ]}
              >
                <Ionicons
                  name="lock-closed"
                  size={10}
                  color={colors.success}
                  style={{ marginRight: 4 }}
                />
                <Text style={[styles.proBadgeText, { color: colors.success }]}>
                  MANAGED BY COACH
                </Text>
              </View>
            )}
          </View>

          <Text
            style={[styles.ptPlanSubtitle, { color: colors.textSecondary }]}
          >
            Select your scheduled training days to drive your Daily Blueprint targets.
          </Text>

          <View
            style={[styles.weekdayRow, isCoachLocked && { opacity: 0.55 }]}
            pointerEvents={isCoachLocked ? "none" : "auto"}
          >
            {WEEKDAY_OPTIONS.map((day) => {
              const isSelected = trainingDays.includes(day.id);
              return (
                <TouchableOpacity
                  key={day.id}
                  onPress={() => toggleTrainingDay(day.id)}
                  disabled={isCoachLocked}
                  activeOpacity={0.7}
                  style={[
                    styles.weekdayPill,
                    {
                      backgroundColor: isSelected
                        ? isDark
                          ? "rgba(16, 185, 129, 0.15)"
                          : "#059669"
                        : colors.surfaceSubtle,
                      borderColor: isSelected
                        ? "#10b981"
                        : colors.cardBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.weekdayText,
                      {
                        color: isSelected
                          ? isDark
                            ? "#34d399"
                            : "#ffffff"
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {day.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View
            style={[
              styles.adaptiveRow,
              {
                borderTopColor: colors.borderSubtle,
                opacity: isCoachLocked ? 0.55 : 1,
              },
            ]}
          >
            <View style={{ flex: 1, marginRight: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={[styles.adaptiveTitle, { color: colors.text }]}>
                  Adaptive Training Blueprint
                </Text>
                {!canUseAdaptive && (
                  <View
                    style={[
                      styles.proBadge,
                      { backgroundColor: colors.primaryLight + "25" },
                    ]}
                  >
                    <Text
                      style={[styles.proBadgeText, { color: colors.primaryText }]}
                    >
                      PRO
                    </Text>
                  </View>
                )}
              </View>
              <Text
                style={[styles.adaptiveSub, { color: colors.textSecondary }]}
              >
                Auto-detect training days from your on-device wearable activity
              </Text>
            </View>
            <Switch
              value={canUseAdaptive && trainingDayMode === "adaptive"}
              onValueChange={handleToggleAdaptiveMode}
              disabled={isCoachLocked}
              trackColor={{
                false: isDark ? "#262626" : "#cbd5e1",
                true: colors.primary,
              }}
              thumbColor={
                canUseAdaptive && trainingDayMode === "adaptive"
                  ? "#ffffff"
                  : "#64748b"
              }
            />
          </View>
        </View>

        {/* Smart PT Document Import Card */}
        <View
          style={[
            styles.ptPlanCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.ptPlanHeader}>
            <View style={styles.ptPlanTitleGroup}>
              <View
                style={[
                  styles.iconCircle,
                  {
                    backgroundColor: isDark
                      ? "rgba(74, 222, 128, 0.15)"
                      : "rgba(74, 222, 128, 0.12)",
                  },
                ]}
              >
                <Ionicons
                  name="document-text-outline"
                  size={18}
                  color={colors.primary}
                />
              </View>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Upload PT Plan (Smart Import)
              </Text>
            </View>
            <View
              style={[
                styles.proBadge,
                {
                  backgroundColor: isDark
                    ? "rgba(74, 222, 128, 0.15)"
                    : "rgba(74, 222, 128, 0.1)",
                },
              ]}
            >
              <Ionicons
                name="flash"
                size={11}
                color={colors.primary}
                style={{ marginRight: 3 }}
              />
              <Text style={[styles.proBadgeText, { color: colors.primary }]}>
                {userTier}
              </Text>
            </View>
          </View>

          <Text
            style={[styles.ptPlanSubtitle, { color: colors.textSecondary }]}
          >
            Upload a coaching protocol or PDF meal plan to extract target macros
            and coaching notes automatically.
          </Text>

          {ptNotes ? (
            <View
              style={[
                styles.ptNotesBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Text style={[styles.ptNotesLabel, { color: colors.textMuted }]}>
                CURRENT PROTOCOL NOTES
              </Text>
              <Text style={[styles.ptNotesText, { color: colors.text }]}>
                {ptNotes}
              </Text>
            </View>
          ) : null}

          {isProUser ? (
            <TouchableOpacity
              style={[
                styles.ptScanBtn,
                {
                  backgroundColor: isDark ? "#171717" : "#059669",
                  borderWidth: 1,
                  borderColor: "#10b981",
                },
                isExtractingPT && { opacity: 0.6 },
              ]}
              onPress={handleScanPlan}
              disabled={isExtractingPT}
              activeOpacity={0.8}
            >
              {isExtractingPT ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <View style={styles.btnRow}>
                  <Ionicons
                    name="cloud-upload-outline"
                    size={18}
                    color="#ffffff"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.ptScanBtnText}>
                    {ptNotes ? "Re-upload PT Plan" : "Upload Coach Document"}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[
                styles.ptScanBtn,
                {
                  backgroundColor: isDark ? "#171717" : "#059669",
                  borderWidth: 1,
                  borderColor: "#10b981",
                },
              ]}
              onPress={() => router.push("/upgrade" as any)}
              activeOpacity={0.8}
            >
              <Ionicons
                name="flash"
                size={18}
                color="#ffffff"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.ptScanBtnText}>
                Upgrade to Pro to Ingest PT Plan
              </Text>
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          style={[
            styles.saveBtn,
            {
              backgroundColor: isDark ? "#171717" : "#059669",
              borderWidth: 1,
              borderColor: "#10b981",
            },
          ]}
          onPress={handleSave}
          disabled={isSaving}
          activeOpacity={0.8}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <View style={styles.btnRow}>
              <Ionicons
                name="checkmark-circle-outline"
                size={20}
                color="#ffffff"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.saveBtnText}>Save Changes</Text>
            </View>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 40,
    gap: 16,
  },
  ptPlanCard: { borderRadius: 24, borderWidth: 1, padding: 20 },
  ptPlanHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  ptPlanTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: "center",
    alignItems: "center",
  },
  cardTitle: { fontSize: 16, fontWeight: "800", letterSpacing: -0.2 },
  proBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  proBadgeText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  ptPlanSubtitle: { fontSize: 13, lineHeight: 19, marginBottom: 16 },
  ptNotesBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 16,
  },
  ptNotesLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  ptNotesText: { fontSize: 13, lineHeight: 18 },
  ptScanBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 14,
  },
  ptScanBtnText: { color: "#ffffff", fontSize: 14, fontWeight: "800" },
  saveBtn: {
    height: 52,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  btnRow: { flexDirection: "row", alignItems: "center" },
  saveBtnText: { color: "#ffffff", fontSize: 16, fontWeight: "800" },
  weekdayRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 6,
    marginBottom: 16,
  },
  weekdayPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  weekdayText: {
    fontSize: 11,
    fontWeight: "800",
  },
  adaptiveRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 14,
    borderTopWidth: 1,
  },
  adaptiveTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  adaptiveSub: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
});
