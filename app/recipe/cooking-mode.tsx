import { Ionicons } from "@expo/vector-icons";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Speech from "expo-speech";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ToolUnavailableView } from "../../components/ui/ToolUnavailableView";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { fetchRecipeById } from "../../services/recipeService";
import { Recipe } from "../../types/recipe";

export { ErrorBoundary } from "expo-router";

export default function CookingModeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();
  const hasCookModeAccess = hasFeature("cooking_mode");
  const isCookingLocked = isActiveTrainerLinked && !hasCookModeAccess;
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!isActiveTrainerLinked && !hasCookModeAccess) {
      router.replace({
        pathname: "/subscription",
        params: { feature: "cooking_mode" },
      } as any);
    }
  }, [isActiveTrainerLinked, hasCookModeAccess]);

  useEffect(() => {
    activateKeepAwakeAsync();
    return () => {
      deactivateKeepAwake();
      Speech.stop().catch(() => {});
    };
  }, []);

  useEffect(() => {
    async function loadRecipe() {
      if (!id) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const data = await fetchRecipeById(id);
        setRecipe(data);
      } catch (err) {
        console.error("[CookingMode] Error loading recipe:", err);
      } finally {
        setIsLoading(false);
      }
    }
    loadRecipe();
  }, [id]);

  const handleStepPress = async (stepText: string, index: number) => {
    try {
      await Speech.stop();
    } catch {}

    if (speakingIndex === index) {
      setSpeakingIndex(null);
      return;
    }

    setSpeakingIndex(index);
    Speech.speak(stepText, {
      language: "en-GB",
      onDone: () => setSpeakingIndex(null),
      onStopped: () => setSpeakingIndex(null),
      onError: () => setSpeakingIndex(null),
    });
  };

  const handleClose = async () => {
    try {
      await Speech.stop();
    } catch {}
    deactivateKeepAwake();
    router.back();
  };

  if (isCookingLocked) {
    return <ToolUnavailableView title="Cook Mode" />;
  }

  if (!hasCookModeAccess) {
    return null;
  }

  if (isLoading) {
    return (
      <View style={[styles.loadingContainer, { paddingTop: insets.top }]}>
        <StatusBar style={isDark ? "light" : "dark"} />
        <ActivityIndicator size="large" color={colors.primary} />
        <AppText style={styles.loadingText}>PREPARING COOK MODE...</AppText>
      </View>
    );
  }

  if (!recipe) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <StatusBar style={isDark ? "light" : "dark"} />
        <Ionicons name="alert-circle-outline" size={56} color={colors.destructive} />
        <AppText style={styles.errorTitle}>RECIPE NOT FOUND</AppText>
        <TouchableOpacity style={styles.exitBtn} onPress={handleClose}>
          <AppText style={styles.exitBtnText}>CLOSE COOK MODE</AppText>
        </TouchableOpacity>
      </View>
    );
  }

  const instructions = recipe.instructions || [];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style={isDark ? "light" : "dark"} />

      {/* Header bar */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <AppText style={styles.modeBadge}>COOK MODE • HANDS FREE</AppText>
          <AppText style={styles.recipeTitle} numberOfLines={1}>
            {recipe.title}
          </AppText>
        </View>

        <TouchableOpacity
          style={styles.closeBtn}
          onPress={handleClose}
          accessibilityLabel="Exit cooking mode"
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="close" size={28} color={colors.text} />
        </TouchableOpacity>
      </View>

      {/* Instruction Steps */}
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 40 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.banner}>
          <Ionicons name="volume-medium-outline" size={20} color={colors.primaryText} />
          <AppText style={styles.bannerText}>
            Tap any step to read it aloud. Tap again to stop.
          </AppText>
        </View>

        {instructions.length > 0 ? (
          instructions.map((step, index) => {
            const isSpeaking = speakingIndex === index;
            return (
              <TouchableOpacity
                key={index}
                style={[
                  styles.stepCard,
                  isSpeaking && styles.stepCardSpeaking,
                ]}
                activeOpacity={0.7}
                onPress={() => handleStepPress(step, index)}
              >
                <View style={styles.stepHeaderRow}>
                  <View style={styles.stepNumberBadge}>
                    <AppText style={styles.stepNumberText}>STEP {index + 1}</AppText>
                  </View>

                  {isSpeaking && (
                    <View style={styles.speakingIndicator}>
                      <Ionicons name="volume-high" size={18} color={colors.primaryText} />
                      <AppText style={styles.speakingIndicatorText}>READING ALOUD</AppText>
                    </View>
                  )}
                </View>

                <AppText style={styles.stepInstructionText}>{step}</AppText>

                <View style={styles.stepFooterRow}>
                  <Ionicons
                    name={isSpeaking ? "stop-circle" : "play-circle-outline"}
                    size={24}
                    color={isSpeaking ? colors.primaryText : colors.text}
                  />
                  <AppText style={styles.stepFooterHint}>
                    {isSpeaking ? "Tap to stop voice" : "Tap to read aloud"}
                  </AppText>
                </View>
              </TouchableOpacity>
            );
          })
        ) : (
          <View style={styles.emptyContainer}>
            <AppText style={styles.emptyText}>
              No specific preparation steps recorded for this recipe.
            </AppText>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: any) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    loadingContainer: {
      flex: 1,
      backgroundColor: colors.background,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 24,
    },
    loadingText: {
      marginTop: 16,
      fontSize: 16,
      fontWeight: "900",
      color: colors.text,
      letterSpacing: 1,
    },
    errorContainer: {
      flex: 1,
      backgroundColor: colors.background,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 24,
    },
    errorTitle: {
      marginTop: 16,
      fontSize: 20,
      fontWeight: "900",
      color: colors.text,
      letterSpacing: 0.5,
    },
    exitBtn: {
      marginTop: 24,
      backgroundColor: colors.primary,
      paddingHorizontal: 24,
      paddingVertical: 14,
      borderRadius: 12,
    },
    exitBtnText: {
      color: colors.onPrimary,
      fontWeight: "900",
      fontSize: 14,
      letterSpacing: 0.5,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderSubtle,
      backgroundColor: colors.surface,
    },
    headerTitleWrap: {
      flex: 1,
      marginRight: 16,
    },
    modeBadge: {
      fontSize: 11,
      fontWeight: "900",
      color: colors.primaryText,
      letterSpacing: 1.2,
      marginBottom: 4,
    },
    recipeTitle: {
      fontSize: 20,
      fontWeight: "900",
      color: colors.text,
      letterSpacing: -0.3,
    },
    closeBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.surfaceSubtle,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      justifyContent: "center",
      alignItems: "center",
    },
    scrollContent: {
      padding: 20,
      gap: 20,
    },
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: colors.surfaceSubtle,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    bannerText: {
      flex: 1,
      fontSize: 13,
      fontWeight: "800",
      color: colors.text,
      letterSpacing: 0.2,
    },
    stepCard: {
      backgroundColor: colors.card,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: colors.cardBorder,
      padding: 24,
    },
    stepCardSpeaking: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySoft,
      borderWidth: 2,
    },
    stepHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 16,
    },
    stepNumberBadge: {
      backgroundColor: colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
    },
    stepNumberText: {
      color: colors.onPrimary,
      fontSize: 13,
      fontWeight: "900",
      letterSpacing: 0.8,
    },
    speakingIndicator: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.primarySoft,
      borderWidth: 1,
      borderColor: colors.primaryBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 8,
    },
    speakingIndicatorText: {
      fontSize: 11,
      fontWeight: "900",
      color: colors.primaryText,
      letterSpacing: 0.5,
    },
    stepInstructionText: {
      fontSize: 24,
      fontWeight: "800",
      color: colors.text,
      lineHeight: 34,
      letterSpacing: -0.3,
    },
    stepFooterRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 18,
      paddingTop: 14,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
    },
    stepFooterHint: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.textSecondary,
      letterSpacing: 0.3,
    },
    emptyContainer: {
      padding: 32,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      borderRadius: 16,
      backgroundColor: colors.card,
    },
    emptyText: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.textSecondary,
      textAlign: "center",
    },
  });
