import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { RecipeSwipeDeck } from "../../components/RecipeSwipeDeck";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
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
import { UnifiedRecipe } from "../../types/database";
import { useTheme } from "../../ctx/ThemeContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../../ctx/AuthContext";
import AsyncStorage from "@react-native-async-storage/async-storage";

export const TASTE_ENGINE_STORAGE_KEY = "@taste_engine_calibrated";

export default function TasteProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const isWeeklyMode = params.mode === "weekly";
  const targetSwipes = isWeeklyMode ? 5 : 8;

  const { session, profile, refreshProfile } = useAuth();
  const [recipes, setRecipes] = useState<UnifiedRecipe[]>([]);
  const [swipedCount, setSwipedCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isFinishing, setIsFinishing] = useState(false);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let isMounted = true;
    async function loadDiverseDeck() {
      try {
        setIsLoading(true);
        const [deck, prefs] = await Promise.all([
          fetchSwipeDeck(targetSwipes, undefined, {
            dietaryPreferences: profile?.dietary_preferences ?? null,
            hardExclusions: profile?.hard_exclusions ?? null,
            strictDietaryFilter: true,
          }),
          getUserPreferences(session?.user?.id),
        ]);
        if (isMounted) {
          const swipedIds = new Set([
            ...(prefs?.liked_recipe_ids || []).map(String),
            ...(prefs?.disliked_recipe_ids || []).map(String),
          ]);
          const seen = new Set<string>();
          const filtered = deck.filter((r) => {
            const idStr = String(r.id);
            if (seen.has(idStr)) return false;
            seen.add(idStr);
            if (session?.user?.id && r.user_id === session.user.id) return false;
            if (swipedIds.has(idStr)) return false;
            return true;
          });
          setRecipes(isWeeklyMode ? filtered.slice(0, targetSwipes) : buildBalancedTasteDeck(filtered, 2));
        }
      } catch (err) {
        console.error("[taste-profile] Failed to load calibration deck:", err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    loadDiverseDeck();
    return () => {
      isMounted = false;
    };
  }, [profile?.dietary_preferences, profile?.hard_exclusions, session?.user?.id, targetSwipes, isWeeklyMode]);

  const handleSwipe = async (recipe: UnifiedRecipe, action: "like" | "dislike") => {
    await recordRecipeSwipe(recipe, action);
    const nextCount = swipedCount + 1;
    setSwipedCount(nextCount);
    if (nextCount >= targetSwipes || nextCount >= recipes.length) {
      completeTasteCalibration();
    }
  };

  const completeTasteCalibration = async () => {
    setIsFinishing(true);
    try {
      if (session?.user?.id) {
        await Promise.all([
          AsyncStorage.setItem(`${TASTE_ENGINE_STORAGE_KEY}_${session.user.id}`, "completed"),
          markCalibrationCompleted(session.user.id),
          invalidateRecipeCache(session.user.id),
        ]);
      }
      triggerSaveTick();
    } catch (e) {
      console.warn("Error saving calibration flag:", e);
    }
    if (session?.user?.id) { void (async () => { await refreshProfile(); })(); }
    if (!isWeeklyMode) {
      setTimeout(() => {
        router.replace("/(tabs)");
      }, 700);
    }
  };

  const handleSkip = async () => {
    try {
      if (session?.user?.id) {
        await AsyncStorage.setItem(`${TASTE_ENGINE_STORAGE_KEY}_${session.user.id}`, "dismissed");
      }
    } catch (e) {
      console.warn("Error saving calibration flag:", e);
    }
    router.replace("/(tabs)");
  };

  if (isLoading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <AppText style={[styles.loadingText, { color: colors.textSecondary }]}>Curating your calibration deck...</AppText>
      </View>
    );
  }

  if (isFinishing) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <View style={[styles.checkmarkCircle, { borderColor: colors.primary, backgroundColor: colors.primaryMuted }]}>
          <Ionicons name="checkmark-sharp" size={40} color={colors.primary} />
        </View>
        <AppText style={[styles.finishingTitle, { color: colors.text }]}>
          {isWeeklyMode ? "5/5 Taste Check-In Complete" : "Taste Profile Calibrated"}
        </AppText>
        <AppText style={[styles.finishingSub, { color: colors.textSecondary }]}>
          Your recipe recommendations have been updated for your palate.
        </AppText>
        {isWeeklyMode && (
          <TouchableOpacity
            style={[styles.continueBtn, { backgroundColor: colors.primary, marginTop: 20 }]}
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/recipes"))}
          >
            <AppText style={[styles.continueBtnText, { color: colors.onPrimary }]}>Back to Recipes</AppText>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  const totalCards = recipes.length;
  const remaining = Math.max(0, totalCards - swipedCount);
  const progressRatio = totalCards > 0 ? Math.min(1, swipedCount / totalCards) : 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Ionicons name="arrow-back" size={20} color={colors.text} />
            <AppText style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>Back</AppText>
          </TouchableOpacity>
          <AppText style={[styles.badge, { color: colors.primary }]}>
            {isWeeklyMode ? "WEEKLY CHECK-IN" : "TASTE CALIBRATION"}
          </AppText>
          {!isWeeklyMode ? (
            <TouchableOpacity onPress={handleSkip} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <AppText style={{ fontSize: 13, fontWeight: '700', color: colors.textSecondary }}>Skip</AppText>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 44 }} />
          )}
        </View>
        <AppText style={[styles.title, { color: colors.text }]}>
          {isWeeklyMode ? "Weekly Taste Check-In" : "Train Your Engine"}
        </AppText>
        <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
          {totalCards > 0
            ? `Swipe right if this fits your palate, left to pass. ${remaining} swipe${remaining === 1 ? "" : "s"} remaining.`
            : "Your palate preferences are up to date for your dietary profile."}
        </AppText>

        {totalCards > 0 && (
          <View style={styles.counterRow}>
            <View style={[styles.progressBarBg, { backgroundColor: colors.surfaceSubtle }]}>
              <View style={[styles.progressBarFill, { backgroundColor: colors.primary, width: `${progressRatio * 100}%` }]} />
            </View>
            <AppText style={[styles.counterText, { color: colors.primary }]}>
              {swipedCount}/{totalCards}
            </AppText>
          </View>
        )}
      </View>

      <View style={styles.deckContainer}>
        {recipes.length > 0 && swipedCount < recipes.length ? (
          <RecipeSwipeDeck
            recipes={recipes}
            onSwipeRight={(r) => handleSwipe(r, "like")}
            onSwipeLeft={(r) => handleSwipe(r, "dislike")}
            onDeckEmpty={completeTasteCalibration}
          />
        ) : (
          <View style={styles.fallbackEmpty}>
            <AppText style={[styles.fallbackText, { color: colors.text }]}>
              {totalCards === 0
                ? "You have rated all available dishes for your dietary profile."
                : "All meals calibrated!"}
            </AppText>
            <TouchableOpacity
              style={[styles.continueBtn, { backgroundColor: colors.primary }]}
              onPress={() =>
                isWeeklyMode
                  ? router.canGoBack()
                    ? router.back()
                    : router.replace("/(tabs)/recipes")
                  : router.replace("/(tabs)")
              }
            >
              <AppText style={[styles.continueBtnText, { color: colors.onPrimary }]}>
                {isWeeklyMode ? "Back to Recipes" : "Continue to Dashboard"}
              </AppText>
              <Ionicons name="arrow-forward" size={16} color={colors.onPrimary} />
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerContainer: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 24 },
  loadingText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14, marginTop: 16 },
  checkmarkCircle: { width: 80, height: 80, borderRadius: 40, borderWidth: 2, alignItems: "center", justifyContent: "center", marginBottom: 20 },
  finishingTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, marginBottom: 8, textAlign: "center" },
  finishingSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", maxWidth: 280, lineHeight: 18 },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10 },
  badge: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 1.5, marginBottom: 4 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, letterSpacing: -0.3 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, marginTop: 4, lineHeight: 18 },
  counterRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12 },
  progressBarBg: { flex: 1, height: 6, borderRadius: 3, overflow: "hidden" },
  progressBarFill: { height: "100%", borderRadius: 3 },
  counterText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, fontVariant: ["tabular-nums"], minWidth: 36, textAlign: "right" },
  deckContainer: { flex: 1, position: "relative" },
  fallbackEmpty: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  fallbackText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginBottom: 16, textAlign: "center" },
  continueBtn: { flexDirection: "row", alignItems: "center", paddingVertical: 14, paddingHorizontal: 24, borderRadius: 12, gap: 8 },
  continueBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});




