import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { triggerHaptic } from "../../utils/haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { showAppAlert } from "../../components/CustomAlert";
import { AutomationPausedBanner } from "../../components/maintenance/AutomationPausedBanner";
import { useAuth } from "../../ctx/AuthContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { createCustomRecipe, invalidateRecipeCache } from "../../services/recipeService";
import { parseEdgeFunctionError } from "../../utils/edgeFunctionError";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const CAROUSEL_CARD_WIDTH = SCREEN_WIDTH - 64;

const LOADING_MESSAGES = [
  "Smart processor is reading the recipe...",
  "Stripping blog fluff & personal stories...",
  "Standardising ingredients into UK metric units...",
  "Calculating nutritional macros & portion ratios...",
];

export default function ImportUrlModal() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { profile } = useAuth();
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();
  const { hasFeature, shouldShowPaywall, isActiveTrainerLinked } = useEntitlements();
  const hasImporterFeature = hasFeature("web_recipe_importer");

  const [url, setUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessageIndex, setLoadingMessageIndex] = useState(0);

  // Review & Edit Carousel State
  const [isReviewModalVisible, setIsReviewModalVisible] = useState(false);
  const [candidateImages, setCandidateImages] = useState<string[]>([]);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [extractedRecipe, setExtractedRecipe] = useState<any>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Daily quota calculations
  const todayStr = new Date().toISOString().split("T")[0];
  const isQuotaCurrentDay = profile?.last_extraction_date === todayStr;
  const urlQuotaUsed = isQuotaCurrentDay ? (profile?.daily_url_extractions_used || 0) : 0;
  const DAILY_URL_LIMIT = 2;
  const remainingQuota = hasImporterFeature ? Infinity : Math.max(0, DAILY_URL_LIMIT - urlQuotaUsed);
  const isQuotaExhausted = !hasImporterFeature && remainingQuota <= 0;

  const [pulseAnim] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let anim: Animated.CompositeAnimation | null = null;
    if (isLoading) {
      anim = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 0.6, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      );
      anim.start();
    } else {
      pulseAnim.setValue(1);
    }
    return () => {
      if (anim) anim.stop();
    };
  }, [isLoading, pulseAnim]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isLoading) {
      interval = setInterval(() => {
        setLoadingMessageIndex((prev) => (prev + 1) % LOADING_MESSAGES.length);
      }, 2500);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isLoading]);

  const handleDismiss = () => {
    Keyboard.dismiss();
    if (router.canDismiss()) {
      router.dismiss();
    } else {
      router.back();
    }
  };

  const handleExtract = async () => {
    Keyboard.dismiss();

    if (systemStatus.ai_paused) return;

    if (isQuotaExhausted) {
      triggerHaptic("warning");
      if (shouldShowPaywall()) {
        router.push("/subscription" as any);
      } else {
        showAppAlert(
          "Daily Limit Reached",
          "You have reached your daily web import limit. Check back tomorrow or ask your coach about the Smart Kitchen Suite."
        );
      }
      return;
    }

    const trimmed = url.trim();
    if (!trimmed) {
      showAppAlert(
        "URL Required",
        "Please enter or paste a recipe URL from any food blog or cooking website."
      );
      return;
    }

    let formattedUrl = trimmed;
    if (!/^https?:\/\//i.test(formattedUrl)) {
      formattedUrl = `https://${formattedUrl}`;
    }

    try {
      const parsed = new URL(formattedUrl);
      if (!parsed.hostname || !parsed.hostname.includes(".")) {
        throw new Error("Invalid domain");
      }
    } catch {
      showAppAlert(
        "Invalid URL",
        "Please enter a valid website address (e.g. https://www.bbcgoodfood.com/recipes/...)."
      );
      return;
    }

    triggerHaptic("medium");

    setLoadingMessageIndex(0);
    setIsLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke("extract-recipe-url", {
        body: { url: formattedUrl },
      });

      if (error) {
        const parsed = await parseEdgeFunctionError(error);
        if (parsed.status === 503 && parsed.code === "MAINTENANCE_PAUSED") {
          markAiPausedLocally();
          return;
        }
        if (parsed.isExpectedGuard) {
          console.warn("[import-url] Guardrail:", parsed.status, parsed.message);
          showAppAlert("Service Notice", parsed.message);
          return;
        }
        showAppAlert(
          "Extraction Notice",
          "Could not read the recipe from this website. The webpage might be protected or structured unusually. Please try another recipe link."
        );
        return;
      }

      if (data?.error) {
        showAppAlert(
          "Recipe Parse Notice",
          "We were unable to locate clear ingredients or instructions at this web address. Please verify the link and try again."
        );
        return;
      }

      if (!data || typeof data !== "object") {
        showAppAlert(
          "Service Notice",
          "We could not process this recipe webpage. Please check your connection and try again."
        );
        return;
      }

      const candidateImgs: string[] = Array.isArray(data.candidate_images) && data.candidate_images.length > 0
        ? data.candidate_images
        : (data.image_url ? [data.image_url] : []);

      if (candidateImgs.length > 0) {
        setExtractedRecipe(data);
        setCandidateImages(candidateImgs);
        setSelectedImageIndex(0);
        setIsReviewModalVisible(true);
      } else {
        await finalizeRecipeSave(data, null);
      }
    } catch (err: any) {
      const isTimeout =
        err?.message?.toLowerCase().includes("timeout") ||
        err?.name === "AbortError";

      showAppAlert(
        isTimeout ? "Connection Timed Out" : "Extraction Notice",
        isTimeout
          ? "The recipe site took too long to respond. Please check your internet connection and try again."
          : "We encountered an issue reading this recipe link. Please try a different URL."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const finalizeRecipeSave = async (recipeData: any, chosenImageUrl: string | null) => {

    setIsSaving(true);
    try {
      const generatedId = Date.now();
      const finalImage = chosenImageUrl || recipeData?.image_url || null;
      const allImages = finalImage ? [finalImage] : [];

      const { data: inserted, error: insertError } = await createCustomRecipe({
        id: generatedId,
        title:
          typeof recipeData.title === "string" && recipeData.title.trim().length > 0
            ? recipeData.title.trim()
            : "Imported Recipe",
        prep_time:
          recipeData.prep_time !== undefined && recipeData.prep_time !== null
            ? String(recipeData.prep_time)
            : "15 mins",
        cook_time:
          typeof recipeData.cook_time === "string" && recipeData.cook_time.trim().length > 0
            ? recipeData.cook_time
            : "N/A",
        total_time:
          typeof recipeData.total_time === "string" && recipeData.total_time.trim().length > 0
            ? recipeData.total_time
            : recipeData.prep_time !== undefined && recipeData.prep_time !== null
            ? String(recipeData.prep_time)
            : "N/A",
        ingredients: Array.isArray(recipeData.ingredients)
          ? recipeData.ingredients.map(String).filter((i: string) => i.trim().length > 0)
          : [],
        ingredient_quantities: Array.isArray(recipeData.ingredient_quantities)
          ? recipeData.ingredient_quantities.map(String)
          : [],
        instructions: Array.isArray(recipeData.instructions)
          ? recipeData.instructions.map(String).filter((s: string) => s.trim().length > 0)
          : [],
        tags:
          Array.isArray(recipeData.tags) && recipeData.tags.length > 0
            ? recipeData.tags.map(String)
            : ["Imported", "Web Recipe"],
        calories: Math.round(Number(recipeData.calories) || 0),
        protein: Math.round(Number(recipeData.protein) || 0),
        carbs: Math.round(Number(recipeData.carbs) || 0),
        fats: Math.round(Number(recipeData.fats) || 0),
        saturated_fats: Math.round(Number(recipeData.saturated_fats) || 0),
        cholesterol: Math.round(Number(recipeData.cholesterol) || 0),
        sodium: Math.round(Number(recipeData.sodium) || 0),
        fiber: Math.round(Number(recipeData.fiber) || 0),
        sugar: Math.round(Number(recipeData.sugar) || 0),
        servings: Number(recipeData.servings) || 1,
        image_url: finalImage,
        images: allImages,
        has_valid_image: Boolean(finalImage),
      });

      if (insertError) {
        showAppAlert(
          "Save Error",
          "Could not save the recipe to your library. Please try again."
        );
        return;
      }

      if (profile?.id) {
        await invalidateRecipeCache(profile.id);
      }

      // Record daily quota increment
      if (profile?.id) {
        await supabase
          .from("profiles")
          .update({
            daily_url_extractions_used: urlQuotaUsed + 1,
            last_extraction_date: todayStr,
          })
          .eq("id", profile.id);
      }

      triggerHaptic("success");

      setIsReviewModalVisible(false);
      const newRecipeId = inserted?.id ?? generatedId;

      router.replace({
        pathname: "/recipe/[id]",
        params: { id: String(newRecipeId) },
      } as any);
    } catch {
      showAppAlert(
        "Save Error",
        "An unexpected error occurred while saving your recipe. Please try again."
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
      <View
        style={[
          styles.container,
          {
            backgroundColor: isDark ? "#0a0a0a" : colors.background,
            paddingTop: insets.top + 10,
            paddingBottom: insets.bottom + 16,
          },
        ]}
      >
        <View style={styles.topBar}>
          <View style={styles.topBarSpacer} />
          <Text style={[styles.headerTitle, { color: colors.text }]}>
            Import from Web
          </Text>
          <TouchableOpacity
            onPress={handleDismiss}
            style={[
              styles.closeBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.cardBorder,
              },
            ]}
            activeOpacity={0.7}
            disabled={isLoading}
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.keyboardAvoid}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {systemStatus.ai_paused && <AutomationPausedBanner />}
            {/* Hero Card with Punchy Bullet Points */}
            <View
              style={[
                styles.heroCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.heroIconBadge,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <Ionicons name="globe-outline" size={26} color={colors.primary} />
              </View>

              <Text style={[styles.heroTitle, { color: colors.text }]}>
                Universal Recipe Extractor
              </Text>

              {/* Punchy Bullet Points */}
              <View style={styles.bulletList}>
                <View style={styles.bulletItem}>
                  <Ionicons name="flash-outline" size={15} color={colors.primary} />
                  <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                    Paste any recipe link from food blogs or websites
                  </Text>
                </View>
                <View style={styles.bulletItem}>
                  <Ionicons name="filter-outline" size={15} color={colors.primary} />
                  <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                    Strips ads, popups, and endless life stories
                  </Text>
                </View>
                <View style={styles.bulletItem}>
                  <Ionicons name="calculator-outline" size={15} color={colors.primary} />
                  <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                    Converts ingredients to UK metrics & auto-computes macros
                  </Text>
                </View>
              </View>

              {/* Quota Status Badge */}
              <View
                style={[
                  styles.quotaBadge,
                  {
                    backgroundColor: isQuotaExhausted
                      ? (isDark ? "rgba(239, 68, 68, 0.15)" : "#fee2e2")
                      : colors.primarySoft,
                    borderColor: isQuotaExhausted ? "#ef4444" : colors.primary,
                  },
                ]}
              >
                <Ionicons
                  name={isQuotaExhausted ? "alert-circle" : "flash"}
                  size={14}
                  color={isQuotaExhausted ? "#ef4444" : colors.primary}
                />
                <Text
                  style={[
                    styles.quotaText,
                    { color: isQuotaExhausted ? "#ef4444" : colors.primaryText },
                  ]}
                >
                  {hasImporterFeature
                    ? isActiveTrainerLinked
                      ? "Coach-Enabled Importer Active (10/day)"
                      : "Pro Importer Active (10/day)"
                    : isQuotaExhausted
                    ? isActiveTrainerLinked
                      ? "0 of 2 Daily Imports Remaining Today"
                      : "0 of 2 Free Imports Remaining Today"
                    : isActiveTrainerLinked
                    ? `${remainingQuota} of ${DAILY_URL_LIMIT} Daily Imports Left`
                    : `${remainingQuota} of ${DAILY_URL_LIMIT} Free Daily Imports Left`}
                </Text>
              </View>
            </View>

            <View style={styles.inputSection}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                RECIPE WEB ADDRESS
              </Text>

              <View
                style={[
                  styles.inputContainer,
                  {
                    backgroundColor: colors.surface,
                    borderColor: isQuotaExhausted ? colors.cardBorder : (isLoading ? colors.borderSubtle : colors.cardBorder),
                  },
                ]}
              >
                <Ionicons
                  name="link-outline"
                  size={18}
                  color={colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  style={[styles.input, { color: colors.text }]}
                  placeholder="https://www.bbcgoodfood.com/recipes/..."
                  placeholderTextColor={colors.textMuted}
                  value={url}
                  onChangeText={setUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="go"
                  onSubmitEditing={handleExtract}
                  editable={!isLoading && !isQuotaExhausted}
                />
                {url.length > 0 && !isLoading && !isQuotaExhausted && (
                  <TouchableOpacity
                    onPress={() => setUrl("")}
                    style={styles.clearBtn}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
              </View>

              <Text style={[styles.inputHelper, { color: colors.textMuted }]}>
                Works with BBC Good Food, AllRecipes, NYT Cooking, or any food blog.
              </Text>
            </View>
            {/* Loading State Banner */}
            {isLoading && (
              <Animated.View
                style={[
                  styles.loadingCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.primary,
                    opacity: pulseAnim,
                  },
                ]}
              >
                <ActivityIndicator size="large" color={colors.primary} style={styles.spinner} />
                <Text style={[styles.loadingTitle, { color: colors.text }]}>
                  {LOADING_MESSAGES[loadingMessageIndex]}
                </Text>
                <Text style={[styles.loadingSubtitle, { color: colors.textSecondary }]}>
                  Please keep the app open while our smart processor reads the web page and structures your recipe.
                </Text>
              </Animated.View>
            )}

            {/* Quota Exhausted Upgrade Prompt */}
            {isQuotaExhausted && (
              <View
                style={[
                  styles.upgradePromptCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <Ionicons name="star" size={24} color="#f59e0b" style={{ marginBottom: 6 }} />
                <Text style={[styles.upgradeTitle, { color: colors.text }]}>
                  Daily Limit Reached
                </Text>
                <Text style={[styles.upgradeBody, { color: colors.textSecondary }]}>
                  {isActiveTrainerLinked
                    ? "You have used both of your daily recipe web extractions for today. Check back tomorrow or ask your coach about the Smart Kitchen Suite."
                    : "You have used both of your free recipe web extractions for today. Upgrade to Pro for expanded web & image imports, grocery syncing, and full macro intelligence."}
                </Text>
                {shouldShowPaywall() && (
                  <TouchableOpacity
                    style={[styles.upgradeInlineBtn, { backgroundColor: colors.primary }]}
                    onPress={() => router.push("/subscription" as any)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.upgradeInlineBtnText}>Upgrade to Pro</Text>
                    <Ionicons name="arrow-forward" size={16} color="#0a0a0a" />
                  </TouchableOpacity>
                )}
              </View>
            )}
          </ScrollView>

          {/* Bottom Primary Button */}
          <View style={styles.bottomBar}>
            <TouchableOpacity
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: isQuotaExhausted || systemStatus.ai_paused ? colors.surfaceSubtle : colors.primary,
                  borderColor: isQuotaExhausted || systemStatus.ai_paused ? colors.cardBorder : "transparent",
                  borderWidth: isQuotaExhausted || systemStatus.ai_paused ? 1 : 0,
                  opacity: isLoading || systemStatus.ai_paused ? 0.7 : 1,
                },
              ]}
              onPress={
                isQuotaExhausted
                  ? () => {
                      if (shouldShowPaywall()) {
                        router.push("/subscription" as any);
                      } else {
                        showAppAlert(
                          "Daily Limit Reached",
                          "You have reached your daily web import limit. Check back tomorrow or ask your coach about the Smart Kitchen Suite."
                        );
                      }
                    }
                  : handleExtract
              }
              disabled={isLoading || systemStatus.ai_paused}
              activeOpacity={0.85}
            >
              {isLoading ? (
                <View style={styles.btnLoadingRow}>
                  <ActivityIndicator size="small" color="#0a0a0a" />
                  <Text style={styles.primaryBtnText}>Reading Recipe...</Text>
                </View>
              ) : isQuotaExhausted ? (
                <View style={styles.btnContentRow}>
                  <Ionicons name="lock-closed" size={18} color={colors.textSecondary} />
                  <Text style={[styles.primaryBtnText, { color: colors.textSecondary }]}>
                    {shouldShowPaywall() ? "Upgrade for More Imports" : "Daily Limit Reached"}
                  </Text>
                </View>
              ) : (
                <View style={styles.btnContentRow}>
                  <Ionicons name="flash" size={18} color="#0a0a0a" />
                  <Text style={styles.primaryBtnText}>Extract Recipe</Text>
                  {!hasImporterFeature && (
                    <View style={styles.quotaPill}>
                      <Text style={styles.quotaPillText}>{remainingQuota} left</Text>
                    </View>
                  )}
                </View>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>

        {/* Review & Edit Modal: Candidate Images Carousel */}
        <BottomSheetModal
          visible={isReviewModalVisible}
          onClose={() => {
            if (!isSaving) setIsReviewModalVisible(false);
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={[
              styles.reviewModalSheet,
              {
                backgroundColor: colors.surface,
              },
            ]}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 18,
              paddingBottom: insets.bottom + 16,
            }}
          >
              <View style={styles.reviewModalHeader}>
                <View>
                  <Text style={[styles.reviewModalTitle, { color: colors.text }]}>
                    Review Recipe Photo
                  </Text>
                  <Text style={[styles.reviewModalSubtitle, { color: colors.textSecondary }]}>
                    Swipe & tap to choose the best photo for this recipe
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => !isSaving && setIsReviewModalVisible(false)}
                  style={[styles.closeReviewBtn, { backgroundColor: colors.surfaceSubtle }]}
                  disabled={isSaving}
                >
                  <Ionicons name="close" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>

              {/* Horizontal Swipeable Carousel */}
              <View style={styles.carouselContainer}>
                <ScrollView
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  snapToInterval={CAROUSEL_CARD_WIDTH + 16}
                  decelerationRate="fast"
                  contentContainerStyle={styles.carouselContent}
                  onScroll={(e) => {
                    const offsetX = e.nativeEvent.contentOffset.x;
                    const index = Math.round(offsetX / (CAROUSEL_CARD_WIDTH + 16));
                    if (index >= 0 && index < candidateImages.length && index !== selectedImageIndex) {
                      setSelectedImageIndex(index);
                    }
                  }}
                  scrollEventThrottle={16}
                >
                  {candidateImages.map((imgUrl, idx) => {
                    const isSelected = selectedImageIndex === idx;
                    return (
                      <TouchableOpacity
                        key={`${imgUrl}-${idx}`}
                        style={[
                          styles.carouselCard,
                          {
                            width: CAROUSEL_CARD_WIDTH,
                            borderColor: isSelected ? colors.primary : colors.cardBorder,
                            borderWidth: isSelected ? 3 : 1,
                          },
                        ]}
                        activeOpacity={0.9}
                        onPress={() => setSelectedImageIndex(idx)}
                      >
                        <Image
                          source={{ uri: imgUrl }}
                          style={styles.carouselImage}
                          contentFit="cover"
                          transition={200}
                        />
                        {isSelected && (
                          <View style={[styles.selectedBadge, { backgroundColor: colors.primary }]}>
                            <Ionicons name="checkmark-sharp" size={16} color="#0a0a0a" />
                            <Text style={styles.selectedBadgeText}>Selected</Text>
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {/* Pagination Dots */}
                {candidateImages.length > 1 && (
                  <View style={styles.paginationDots}>
                    {candidateImages.map((_, dotIdx) => (
                      <View
                        key={`dot-${dotIdx}`}
                        style={[
                          styles.dot,
                          {
                            backgroundColor: selectedImageIndex === dotIdx ? colors.primary : colors.cardBorder,
                            width: selectedImageIndex === dotIdx ? 18 : 6,
                          },
                        ]}
                      />
                    ))}
                  </View>
                )}
              </View>

              {/* Recipe Meta Preview */}
              {extractedRecipe && (
                <View
                  style={[
                    styles.recipePreviewBox,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                >
                  <Text style={[styles.previewTitle, { color: colors.text }]} numberOfLines={1}>
                    {extractedRecipe.title || "Imported Recipe"}
                  </Text>
                  <View style={styles.previewMacroRow}>
                    <Text style={[styles.previewMacroText, { color: colors.textSecondary }]}>
                      {extractedRecipe.calories || 0} kcal
                    </Text>
                    <Text style={[styles.previewMacroText, { color: colors.textSecondary }]}>
                      {extractedRecipe.protein || 0}g protein
                    </Text>
                    <Text style={[styles.previewMacroText, { color: colors.textSecondary }]}>
                      {extractedRecipe.prep_time || "15 mins"}
                    </Text>
                  </View>
                </View>
              )}

              {/* Action Button */}
              <TouchableOpacity
                style={[
                  styles.confirmBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity: isSaving ? 0.7 : 1,
                  },
                ]}
                onPress={() => finalizeRecipeSave(extractedRecipe, candidateImages[selectedImageIndex] || null)}
                disabled={isSaving}
                activeOpacity={0.85}
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color={colors.background} />
                ) : (
                  <Text style={[styles.confirmBtnText, { color: colors.background }]}>Save & View Recipe</Text>
                )}
              </TouchableOpacity>
          </ScrollView>
        </BottomSheetModal>
      </View>
    </TouchableWithoutFeedback>
  );
}
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  topBarSpacer: {
    width: 36,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  heroCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    alignItems: "center",
    marginBottom: 20,
  },
  heroIconBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  heroTitle: {
    fontSize: 18,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 12,
    letterSpacing: -0.3,
  },
  bulletList: {
    width: "100%",
    gap: 8,
    marginBottom: 14,
  },
  bulletItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 6,
  },
  bulletText: {
    fontSize: 13,
    fontWeight: "500",
    flex: 1,
    lineHeight: 18,
  },
  quotaBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  quotaText: {
    fontSize: 12,
    fontWeight: "700",
  },
  inputSection: {
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 52,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontSize: 14,
    height: "100%",
  },
  clearBtn: {
    padding: 4,
  },
  inputHelper: {
    fontSize: 12,
    marginTop: 7,
    lineHeight: 16,
  },
  upgradePromptCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    alignItems: "center",
    marginBottom: 20,
  },
  upgradeTitle: {
    fontSize: 16,
    fontWeight: "800",
    marginBottom: 6,
  },
  upgradeBody: {
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
    marginBottom: 14,
  },
  upgradeInlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  upgradeInlineBtnText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#0a0a0a",
  },
  loadingCard: {
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 24,
    alignItems: "center",
    marginBottom: 20,
  },
  spinner: {
    marginBottom: 14,
  },
  loadingTitle: {
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 6,
  },
  loadingSubtitle: {
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
  },
  bottomBar: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  primaryBtn: {
    height: 52,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  btnContentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btnLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0a0a0a",
    letterSpacing: 0.3,
  },
  quotaPill: {
    backgroundColor: "rgba(0, 0, 0, 0.12)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 4,
  },
  quotaPillText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#0a0a0a",
  },
  // Modal Carousel Styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },
  reviewModalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  reviewModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 16,
  },
  reviewModalTitle: {
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  reviewModalSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeReviewBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  carouselContainer: {
    marginBottom: 16,
  },
  carouselContent: {
    paddingHorizontal: 4,
    gap: 16,
  },
  carouselCard: {
    height: 220,
    borderRadius: 16,
    overflow: "hidden",
    position: "relative",
  },
  carouselImage: {
    width: "100%",
    height: "100%",
  },
  selectedBadge: {
    position: "absolute",
    top: 10,
    right: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  selectedBadgeText: {
    fontSize: 12,
    fontWeight: "800",
    color: "#0a0a0a",
  },
  paginationDots: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  dot: {
    height: 6,
    borderRadius: 3,
  },
  recipePreviewBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 16,
  },
  previewTitle: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 4,
  },
  previewMacroRow: {
    flexDirection: "row",
    gap: 14,
  },
  previewMacroText: {
    fontSize: 12,
    fontWeight: "600",
  },
  confirmBtn: {
    height: 50,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  confirmBtnText: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0a0a0a",
  },
});



