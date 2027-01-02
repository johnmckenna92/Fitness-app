import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RecipeSwipeDeck } from "../../components/RecipeSwipeDeck";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import {
  calculateMifflinTargets,
  serializeProfileGoals,
} from "../../constants/goalsAndActivity";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useOnboarding } from "../../ctx/OnboardingContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import {
  fetchSwipeDeck,
  getUserPreferences,
  invalidateRecipeCache,
  recordRecipeSwipe,
} from "../../services/recipeService";
import {
  buildBalancedTasteDeck,
  markCalibrationCompleted,
} from "../../services/tasteCalibrationService";
import { Database, UnifiedRecipe } from "../../types/database";
import { standardizeHeight, standardizeWeight } from "../../utils/conversions";
import { TASTE_ENGINE_STORAGE_KEY } from "./taste-profile";

type ProfileUpdate = Database["public"]["Tables"]["profiles"]["Update"];

export default function TargetsAndTasteScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session, profile, refreshProfile } = useAuth();
  const { isActiveTrainerLinked } = useEntitlements();
  const { data, setHideStepBar } = useOnboarding();
  const { colors } = useTheme();

  const isCoachLocked = Boolean(isActiveTrainerLinked && !profile?.self_managed_macros);
  const coachName = profile?.trainer?.full_name?.trim() || "Your Coach";
  const hasCoachAssignedTargets = Boolean(
    profile?.target_calories && profile?.target_protein != null && profile?.target_carbs != null && profile?.target_fats != null
  );

  const computed = useMemo(() => {
    const heightCm = standardizeHeight(data.heightState);
    const weightKg = standardizeWeight(data.weightState);
    const parsedAge = data.age ? parseInt(data.age, 10) : null;
    return calculateMifflinTargets({
      weightKg,
      heightCm,
      age: parsedAge,
      sex: data.sex,
      activityLevel: data.activityLevel,
      primaryGoal: data.primaryGoal,
    });
  }, [data.heightState, data.weightState, data.age, data.sex, data.activityLevel, data.primaryGoal]);

  const [calories, setCalories] = useState(() =>
    data.targetCalories || String(computed.calories)
  );
  const [protein, setProtein] = useState(() =>
    data.targetProtein || String(computed.protein)
  );
  const [carbs, setCarbs] = useState(() =>
    data.targetCarbs || String(computed.carbs)
  );
  const [fats, setFats] = useState(() =>
    data.targetFats || String(computed.fats)
  );
  const [showAdjust, setShowAdjust] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [macroErrors, setMacroErrors] = useState<{
    calories?: string;
    protein?: string;
    carbs?: string;
    fats?: string;
  }>({});
  const [phase, setPhase] = useState<"targets" | "taste">("targets");

  useEffect(() => {
    setHideStepBar(phase === "taste");
    return () => setHideStepBar(false);
  }, [phase, setHideStepBar]);

  const [deckLoading, setDeckLoading] = useState(false);
  const [deckRecipes, setDeckRecipes] = useState<UnifiedRecipe[]>([]);
  const [swipedCount, setSwipedCount] = useState(0);
  const [isFinishing, setIsFinishing] = useState(false);

  useEffect(() => {
    if (phase !== "taste") return;
    let active = true;
    const loadTasteDeck = async () => {
      setDeckLoading(true);
      try {
        const [rawDeck, prefs] = await Promise.all([
          fetchSwipeDeck(100, undefined, {
            dietaryPreferences: data.dietaryPreferences,
            hardExclusions: data.hardExclusions,
            strictDietaryFilter: true,
            varietySeed: session?.user?.id || "guest",
            tieredVariety: true,
          }),
          getUserPreferences(session?.user?.id),
        ]);
        if (!active) return;
        const swipedIds = new Set([
          ...(prefs?.liked_recipe_ids || []).map(String),
          ...(prefs?.disliked_recipe_ids || []).map(String),
        ]);
        const eligible = rawDeck.filter((r) => {
          if (session?.user?.id && r.user_id === session.user.id) return false;
          if (swipedIds.has(String(r.id))) return false;
          return true;
        });
        setDeckRecipes(buildBalancedTasteDeck(eligible, 2));
      } catch (err) {
        console.warn("[onboarding/targets] Taste deck load warning:", err);
        if (active) setDeckRecipes([]);
      } finally {
        if (active) setDeckLoading(false);
      }
    };
    void loadTasteDeck();
    return () => {
      active = false;
    };
  }, [phase, data.dietaryPreferences, data.hardExclusions, session?.user?.id]);


  const handleSaveTargetsAndContinue = async () => {
    const userId = session?.user?.id;
    if (!userId || isSaving) return;

    setSaveError(null);
    if (!isCoachLocked) {
      const calVal = parseInt(calories, 10);
      const protVal = parseInt(protein, 10);
      const carbVal = parseInt(carbs, 10);
      const fatVal = parseInt(fats, 10);
      const nextMacroErrors: {
        calories?: string;
        protein?: string;
        carbs?: string;
        fats?: string;
      } = {};
      if (!Number.isFinite(calVal) || calVal < 1200) nextMacroErrors.calories = "Min 1200 kcal";
      if (!Number.isFinite(protVal) || protVal < 40) nextMacroErrors.protein = "Min 40g";
      if (!Number.isFinite(carbVal) || carbVal < 20) nextMacroErrors.carbs = "Min 20g";
      if (!Number.isFinite(fatVal) || fatVal < 20) nextMacroErrors.fats = "Min 20g";
      if (Object.keys(nextMacroErrors).length > 0) {
        setMacroErrors(nextMacroErrors);
        setShowAdjust(true);
        setSaveError("Please check the highlighted macro targets above.");
        return;
      }
      setMacroErrors({});
    }

    setIsSaving(true);
    try {
      const stdHeightCm = standardizeHeight(data.heightState);
      const stdWeightKg = standardizeWeight(data.weightState);
      const parsedAge = data.age ? parseInt(data.age, 10) : null;
      const serializedGoals = serializeProfileGoals(data.primaryGoal, data.focusAreas);
      const normalizedPrefs = Array.from(
        new Set(data.dietaryPreferences.map((s) => s.trim()).filter(Boolean))
      );
      const normalizedExcl = Array.from(
        new Set(data.hardExclusions.map((s) => s.trim().toLowerCase()).filter(Boolean))
      );

      const updatePayload: ProfileUpdate = {
        full_name: data.firstName.trim() || undefined,
        height: stdHeightCm,
        weight: stdWeightKg,
        age: parsedAge,
        sex: data.sex || null,
        activity_level: data.activityLevel || null,
        training_days: data.trainingDays,
        goals: serializedGoals,
        dietary_preferences: normalizedPrefs,
        hard_exclusions: normalizedExcl,
      };

      if (!isCoachLocked) {
        updatePayload.target_calories = Math.max(1200, parseInt(calories, 10) || computed.calories);
        updatePayload.target_protein = Math.max(40, parseInt(protein, 10) || computed.protein);
        updatePayload.target_carbs = Math.max(20, parseInt(carbs, 10) || computed.carbs);
        updatePayload.target_fats = Math.max(20, parseInt(fats, 10) || computed.fats);
        updatePayload.meals_per_day = parseInt(data.mealsPerDay, 10) || 4;
      }

      const { error } = await supabase.from("profiles").update(updatePayload).eq("id", userId);
      if (error) throw error;

      if (stdWeightKg > 0 && stdWeightKg < 500) {
        const { count } = await (supabase as any)
          .from("weight_logs")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId);
        if ((count ?? 0) === 0) {
          await (supabase as any).from("weight_logs").insert({
            user_id: userId,
            weight_kg: stdWeightKg,
            logged_at: new Date().toISOString(),
          });
        }
      }

      await supabase.auth.updateUser({
        data: {
          full_name: data.firstName.trim(),
          age: parsedAge,
          sex: data.sex,
          activity_level: data.activityLevel,
        },
      });

      await invalidateRecipeCache(userId);
      await refreshProfile();
      triggerSaveTick();
      setPhase("taste");
    } catch (err) {
      console.error("[onboarding/targets] Save targets error:", err);
      setSaveError("Could not save your profile right now. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const finishOnboarding = async (status: "completed" | "dismissed") => {
    const userId = session?.user?.id;
    setIsFinishing(true);
    try {
      if (userId) {
        await Promise.all([
          AsyncStorage.setItem(`${TASTE_ENGINE_STORAGE_KEY}_${userId}`, status),
          markCalibrationCompleted(userId),
          invalidateRecipeCache(userId),
        ]);
        void refreshProfile();
      }
      if (status === "completed") triggerSaveTick();
    } catch (err) {
      console.warn("[onboarding/targets] Finish calibration warning:", err);
    }
    setTimeout(() => {
      router.replace("/(onboarding)/permissions" as any);
    }, status === "completed" ? 650 : 150);
  };

  const handleSwipe = async (recipe: UnifiedRecipe, action: "like" | "dislike") => {
    await recordRecipeSwipe(recipe, action);
    const nextCount = swipedCount + 1;
    setSwipedCount(nextCount);
    if (nextCount >= deckRecipes.length) {
      void finishOnboarding("completed");
    }
  };

  if (phase === "taste") {
    if (deckLoading) {
      return (
        <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
          <ActivityIndicator size="large" color={colors.primary} />
          <AppText style={[styles.loadingText, { color: colors.textSecondary }]}>
            Preparing your 8-dish taste check-in...
          </AppText>
        </View>
      );
    }

    if (isFinishing) {
      return (
        <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
          <View
            style={[
              styles.checkmarkCircle,
              { borderColor: colors.primary, backgroundColor: colors.primarySoft },
            ]}
          >
            <Ionicons name="checkmark-sharp" size={38} color={colors.primaryText} />
          </View>
          <AppText style={[styles.finishingTitle, { color: colors.text }]}>
            You&apos;re All Set
          </AppText>
          <AppText style={[styles.finishingSub, { color: colors.textSecondary }]}>
            Your targets and meal preferences are ready.
          </AppText>
        </View>
      );
    }

    const totalCards = deckRecipes.length;
    const progressRatio = totalCards > 0 ? Math.min(1, swipedCount / totalCards) : 0;

    return (
      <View
        style={[
          styles.tasteContainer,
          { backgroundColor: colors.background, paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        <View style={styles.tasteHeader}>
          <View style={styles.tasteHeaderTop}>
            <View style={{ flex: 1, flexShrink: 1 }}>
              <AppText style={[styles.title, { color: colors.text }]}>
                Quick Taste Check-In
              </AppText>
              <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                Swipe right on meals you fancy, left to pass (2 Breakfast, 2 Lunch, 2 Dinner, 2 Snacks).
              </AppText>
            </View>
            <TouchableOpacity
              onPress={() => void finishOnboarding("dismissed")}
              activeOpacity={0.75}
              style={[styles.skipBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <AppText style={[styles.skipBtnText, { color: colors.textSecondary }]}>
                Skip for now
              </AppText>
            </TouchableOpacity>
          </View>

          {totalCards > 0 && (
            <View style={styles.counterRow}>
              <View style={[styles.progressBg, { backgroundColor: colors.surfaceSubtle }]}>
                <View
                  style={[
                    styles.progressFill,
                    { backgroundColor: colors.primary, width: `${progressRatio * 100}%` },
                  ]}
                />
              </View>
              <AppText style={[styles.counterText, { color: colors.primaryText }]}>
                {swipedCount}/{totalCards}
              </AppText>
            </View>
          )}
        </View>

        <View style={styles.deckContainer}>
          {deckRecipes.length > 0 && swipedCount < deckRecipes.length ? (
            <RecipeSwipeDeck
              recipes={deckRecipes}
              onSwipeRight={(r) => void handleSwipe(r, "like")}
              onSwipeLeft={(r) => void handleSwipe(r, "dislike")}
              onDeckEmpty={() => void finishOnboarding("completed")}
            />
          ) : (
            <View style={styles.fallbackEmpty}>
              <AppText style={[styles.fallbackTitle, { color: colors.text }]}>
                Ready for your dashboard
              </AppText>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                onPress={() => void finishOnboarding("completed")}
                activeOpacity={0.8}
              >
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Continue to Dashboard
                </AppText>
                <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <AppText style={[styles.title, { color: colors.text }]}>
            {isCoachLocked ? "Your Coach's Assigned Targets" : "Your Daily Targets"}
          </AppText>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            {isCoachLocked
              ? "Your coach manages your daily calorie and macro targets."
              : "Calculated from your stats and goal. You can fine-tune these anytime."}
          </AppText>
        </View>

        {isCoachLocked ? (
          <View style={[styles.coachCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.coachHeaderRow}>
              <View style={[styles.coachIconCircle, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name="shield-checkmark-outline" size={22} color={colors.primaryText} />
              </View>
              <View style={{ flex: 1, flexShrink: 1 }}>
                <AppText style={[styles.coachTitle, { color: colors.text }]}>
                  Managed by {coachName}
                </AppText>
                <AppText style={[styles.coachBadge, { color: colors.primaryText }]}>
                  COACH-LINKED ACCOUNT
                </AppText>
              </View>
            </View>
            {hasCoachAssignedTargets ? (
              <>
                <AppText style={[styles.kcalDisplay, { color: colors.text }]}>
                  {profile?.target_calories} kcal
                </AppText>
                <View style={styles.macroSummaryRow}>
                  <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <AppText style={[styles.macroPillVal, { color: colors.text }]}>{profile?.target_protein}g</AppText>
                    <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Protein</AppText>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <AppText style={[styles.macroPillVal, { color: colors.text }]}>{profile?.target_carbs}g</AppText>
                    <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Carbs</AppText>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <AppText style={[styles.macroPillVal, { color: colors.text }]}>{profile?.target_fats}g</AppText>
                    <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Fats</AppText>
                  </View>
                </View>
              </>
            ) : (
              <AppText style={[styles.coachDesc, { color: colors.textSecondary }]}>
                Your coach will set your targets shortly.
              </AppText>
            )}
            <AppText style={[styles.coachDesc, { color: colors.textSecondary }]}>
              Next up is a quick 8-dish taste check-in to tailor your recipe ideas.
            </AppText>
          </View>
        ) : (
          <View style={[styles.targetsCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.targetsTopRow}>
              <View style={{ flex: 1, flexShrink: 1 }}>
                <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                  RECOMMENDED DAILY BASELINE
                </AppText>
                <AppText style={[styles.kcalDisplay, { color: colors.text }]}>
                  {calories} kcal
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setShowAdjust((prev) => !prev)}
                activeOpacity={0.75}
                style={[styles.adjustToggle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <Ionicons name={showAdjust ? "chevron-up" : "options-outline"} size={15} color={colors.primaryText} />
                <AppText style={[styles.adjustToggleText, { color: colors.primaryText }]}>
                  {showAdjust ? "Done" : "Adjust numbers"}
                </AppText>
              </TouchableOpacity>
            </View>

            <View style={styles.macroSummaryRow}>
              <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.macroPillVal, { color: colors.text }]}>{protein}g</AppText>
                <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Protein</AppText>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.macroPillVal, { color: colors.text }]}>{carbs}g</AppText>
                <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Carbs</AppText>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <AppText style={[styles.macroPillVal, { color: colors.text }]}>{fats}g</AppText>
                <AppText style={[styles.macroPillLabel, { color: colors.textSecondary }]}>Fats</AppText>
              </View>
            </View>
            {showAdjust && (
              <View style={[styles.adjustGrid, { borderTopColor: colors.borderSubtle }]}>
                {[
                  { key: "calories" as const, label: "Calories (kcal)", val: calories, set: setCalories, err: macroErrors.calories },
                  { key: "protein" as const, label: "Protein (g)", val: protein, set: setProtein, err: macroErrors.protein },
                  { key: "carbs" as const, label: "Carbs (g)", val: carbs, set: setCarbs, err: macroErrors.carbs },
                  { key: "fats" as const, label: "Fats (g)", val: fats, set: setFats, err: macroErrors.fats },
                ].map((item) => (
                  <View key={item.label} style={styles.adjustCol}>
                    <AppText style={[styles.adjustLabel, { color: colors.textSecondary }]}>{item.label}</AppText>
                    <TextInput
                      style={[
                        styles.adjustInput,
                        {
                          backgroundColor: colors.inputBg,
                          borderColor: item.err ? colors.destructive : colors.inputBorder,
                          color: colors.text,
                        },
                      ]}
                      value={item.val}
                      onChangeText={(t) => {
                        if (item.err) {
                          setMacroErrors((prev) => ({ ...prev, [item.key]: undefined }));
                        }
                        if (saveError) setSaveError(null);
                        item.set(t.replace(/[^0-9]/g, ""));
                      }}
                      keyboardType="numeric"
                      maxLength={5}
                    />
                    {item.err ? (
                      <AppText style={[styles.adjustErrorText, { color: colors.destructive }]}>
                        {item.err}
                      </AppText>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <View
        style={[
          styles.footer,
          {
            backgroundColor: colors.background,
            borderTopColor: colors.borderSubtle,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        {saveError ? (
          <View
            style={[
              styles.inlineErrorBox,
              { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
            ]}
          >
            <Ionicons name="alert-circle" size={16} color={colors.destructive} />
            <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>{saveError}</AppText>
          </View>
        ) : null}

        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => router.back()}
            disabled={isSaving}
            activeOpacity={0.75}
          >
            <Ionicons name="arrow-back" size={18} color={colors.textSecondary} />
            <AppText style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Back</AppText>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 2, backgroundColor: colors.primary }]}
            onPress={() => void handleSaveTargetsAndContinue()}
            disabled={isSaving}
            activeOpacity={0.8}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <>
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Continue to Taste Check-In
                </AppText>
                <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 20, gap: 18 },
  header: { gap: 6 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, lineHeight: 30 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  coachCard: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 12 },
  coachHeaderRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  coachIconCircle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  coachTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, lineHeight: 22 },
  coachBadge: { fontFamily: FONT_FAMILY.bold, fontSize: 11, letterSpacing: 0.5, marginTop: 2 },
  coachDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  targetsCard: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 14 },
  targetsTopRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6 },
  kcalDisplay: { fontFamily: FONT_FAMILY.extrabold, fontSize: 28, lineHeight: 34, fontVariant: ["tabular-nums"], marginTop: 2 },
  adjustToggle: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1 },
  adjustToggleText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  macroSummaryRow: { flexDirection: "row", gap: 8 },
  macroPill: { flex: 1, minHeight: 62, borderRadius: 14, borderWidth: 1, padding: 10, alignItems: "center", justifyContent: "center", gap: 2 },
  macroPillVal: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, fontVariant: ["tabular-nums"] },
  macroPillLabel: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  adjustGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 14, borderTopWidth: 1 },
  adjustCol: { width: "48%", flexGrow: 1, gap: 6 },
  adjustLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  adjustInput: { minHeight: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, fontFamily: FONT_FAMILY.bold, fontSize: 16, fontVariant: ["tabular-nums"] },
  adjustErrorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 11.5, lineHeight: 15 },
  footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, gap: 10 },
  inlineErrorBox: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  inlineErrorText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 12.5, lineHeight: 17 },
  buttonRow: { flexDirection: "row", gap: 12 },
  primaryBtn: { minHeight: 50, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15, flexShrink: 1 },
  secondaryBtn: { minHeight: 50, borderWidth: 1, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  secondaryBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
  tasteContainer: { flex: 1 },
  tasteHeader: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 8, gap: 10 },
  tasteHeaderTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  skipBtn: { minHeight: 40, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, justifyContent: "center" },
  skipBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  counterRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  progressBg: { flex: 1, height: 6, borderRadius: 3, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 3 },
  counterText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, fontVariant: ["tabular-nums"], minWidth: 32, textAlign: "right" },
  deckContainer: { flex: 1, position: "relative" },
  centerContainer: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 24, gap: 12 },
  loadingText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  checkmarkCircle: { width: 76, height: 76, borderRadius: 38, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  finishingTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, textAlign: "center" },
  finishingSub: { fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlign: "center", maxWidth: 280, lineHeight: 20 },
  fallbackEmpty: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 16 },
  fallbackTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, textAlign: "center" },
});
