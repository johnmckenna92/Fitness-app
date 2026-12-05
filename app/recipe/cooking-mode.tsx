import { Ionicons } from "@expo/vector-icons";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Speech from "expo-speech";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchRecipeById } from "../../services/recipeService";
import { Recipe } from "../../types/recipe";

export { ErrorBoundary } from "expo-router";

export default function CookingModeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);

  useEffect(() => {
    activateKeepAwakeAsync();
    return () => {
      deactivateKeepAwake();
      Speech.stop().catch(() => {});
    };
  }, []);

  useEffect(() => {
    async function loadRecipe() {
      if (!id) return;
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

  if (isLoading) {
    return (
      <View style={[styles.loadingContainer, { paddingTop: insets.top }]}>
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color="#000000" />
        <Text style={styles.loadingText}>PREPARING COOKING MODE...</Text>
      </View>
    );
  }

  if (!recipe) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <StatusBar style="dark" />
        <Ionicons name="alert-circle-outline" size={56} color="#000000" />
        <Text style={styles.errorTitle}>RECIPE NOT FOUND</Text>
        <TouchableOpacity style={styles.exitBtn} onPress={handleClose}>
          <Text style={styles.exitBtnText}>CLOSE COOKING MODE</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const instructions = recipe.instructions || [];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />

      {/* Header bar */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.modeBadge}>COOKING MODE • HANDS FREE</Text>
          <Text style={styles.recipeTitle} numberOfLines={1}>
            {recipe.title}
          </Text>
        </View>

        <TouchableOpacity
          style={styles.closeBtn}
          onPress={handleClose}
          accessibilityLabel="Exit cooking mode"
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="close" size={28} color="#000000" />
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
          <Ionicons name="volume-medium-outline" size={20} color="#000000" />
          <Text style={styles.bannerText}>
            Tap any step to read it aloud. Tap again to stop.
          </Text>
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
                    <Text style={styles.stepNumberText}>STEP {index + 1}</Text>
                  </View>

                  {isSpeaking && (
                    <View style={styles.speakingIndicator}>
                      <Ionicons name="volume-high" size={18} color="#000000" />
                      <Text style={styles.speakingIndicatorText}>READING ALOUD</Text>
                    </View>
                  )}
                </View>

                <Text style={styles.stepInstructionText}>{step}</Text>

                <View style={styles.stepFooterRow}>
                  <Ionicons
                    name={isSpeaking ? "stop-circle" : "play-circle-outline"}
                    size={24}
                    color="#000000"
                  />
                  <Text style={styles.stepFooterHint}>
                    {isSpeaking ? "Tap to stop voice" : "Tap to read aloud"}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        ) : (
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>
              No specific preparation steps recorded for this recipe.
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: "900",
    color: "#000000",
    letterSpacing: 1,
  },
  errorContainer: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  errorTitle: {
    marginTop: 16,
    fontSize: 20,
    fontWeight: "900",
    color: "#000000",
    letterSpacing: 0.5,
  },
  exitBtn: {
    marginTop: 24,
    backgroundColor: "#000000",
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
  },
  exitBtnText: {
    color: "#FFFFFF",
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
    borderBottomWidth: 2,
    borderBottomColor: "#000000",
    backgroundColor: "#FFFFFF",
  },
  headerTitleWrap: {
    flex: 1,
    marginRight: 16,
  },
  modeBadge: {
    fontSize: 11,
    fontWeight: "900",
    color: "#000000",
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  recipeTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: "#000000",
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F1F5F9",
    borderWidth: 2,
    borderColor: "#000000",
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
    backgroundColor: "#F1F5F9",
    borderWidth: 1.5,
    borderColor: "#000000",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  bannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "800",
    color: "#000000",
    letterSpacing: 0.2,
  },
  stepCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    borderWidth: 3,
    borderColor: "#E2E8F0",
    padding: 24,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  stepCardSpeaking: {
    borderColor: "#000000",
    backgroundColor: "#F8FAFC",
    borderWidth: 3.5,
    shadowOpacity: 0.15,
  },
  stepHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  stepNumberBadge: {
    backgroundColor: "#000000",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  stepNumberText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.8,
  },
  speakingIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FEF08A",
    borderWidth: 1.5,
    borderColor: "#000000",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  speakingIndicatorText: {
    fontSize: 11,
    fontWeight: "900",
    color: "#000000",
    letterSpacing: 0.5,
  },
  stepInstructionText: {
    fontSize: 26,
    fontWeight: "800",
    color: "#000000",
    lineHeight: 38,
    letterSpacing: -0.3,
  },
  stepFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1.5,
    borderTopColor: "#E2E8F0",
  },
  stepFooterHint: {
    fontSize: 13,
    fontWeight: "800",
    color: "#000000",
    letterSpacing: 0.3,
  },
  emptyContainer: {
    padding: 32,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#E2E8F0",
    borderRadius: 16,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: "700",
    color: "#64748B",
    textAlign: "center",
  },
});
