import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { useAuth } from "../ctx/AuthContext";
import { useSystemStatus } from "../ctx/SystemStatusContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { fixMyMeal } from "../lib/gemini";
import { buildLocalHealthRagSnapshot } from "../services/localHealthRagService";
import { FormattedMarkdown } from "../components/FormattedMarkdown";
import { AutomationPausedBanner } from "../components/maintenance/AutomationPausedBanner";
import { AppText as AppTextComp } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { EdgeFunctionError } from "../utils/edgeFunctionError";
import { prepareImageForUpload } from "../utils/mediaUpload";
import { setIsIntentionalBackground } from "./_layout";

const SAMPLE_MEALS = [
  "2 slices pepperoni pizza & cola",
  "Double cheeseburger and large fries",
  "Creamy chicken & bacon pasta",
  "Cheese & ham toastie with crisps",
];

export default function FixMealScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { suppressLockForPicker, profile } = useAuth();
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();
  const { hasProAccess: isProUser, isActiveTrainerLinked } = useEntitlements();
  const { colors } = useTheme();
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const [input, setInput] = useState("");
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const handleSelectSample = (sample: string) => {
    setInput(sample);
  };

  const handleClear = () => {
    setInput("");
    setPhotoUri(null);
    setPhotoBase64(null);
    setResult(null);
  };

  const handlePickShopPhoto = async (source: "camera" | "library") => {
    if (!isProUser) {
      router.push("/subscription" as any);
      return;
    }

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);

      let pickerResult: ImagePicker.ImagePickerResult;
      if (source === "camera") {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== "granted") {
          Toast.show({
            type: "error",
            text1: "Permission Required",
            text2: "Camera access is needed to photograph a supermarket meal or label.",
          });
          return;
        }
        pickerResult = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          allowsEditing: false,
          quality: 0.8,
        });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== "granted") {
          Toast.show({
            type: "error",
            text1: "Permission Required",
            text2: "Photo library access is needed to select a meal photo.",
          });
          return;
        }
        pickerResult = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: false,
          quality: 0.8,
        });
      }

      if (!pickerResult.canceled && pickerResult.assets?.[0]) {
        const asset = pickerResult.assets[0];
        const prepared = await prepareImageForUpload(asset.uri, {
          maxWidth: 1600,
          compress: 0.75,
          reportedSize: asset.fileSize,
        });
        setPhotoUri(prepared.uri);
        setPhotoBase64(prepared.base64);
      }
    } catch (err: any) {
      Toast.show({
        type: "error",
        text1: "Image Error",
        text2: err?.message || "Could not process the selected photo.",
      });
    }
  };

  const handleSubmit = async () => {
    Keyboard.dismiss();

    if (systemStatus.ai_paused) return;

    if (!isProUser) {
      router.push("/subscription" as any);
      return;
    }

    const trimmed = input.trim();
    if (!trimmed && !photoBase64) {
      Toast.show({
        type: "error",
        text1: "Input Required",
        text2: "Enter a meal idea or attach a shop meal photo to fix.",
      });
      return;
    }

    setIsLoading(true);
    try {
      const enhancedContext =
        profile?.id && (profile as any)?.enhanced_coach_context_enabled
          ? await buildLocalHealthRagSnapshot(profile.id, profile.step_goal ?? 10000)
          : undefined;
      const response = await fixMyMeal(trimmed, photoBase64, "image/jpeg", enhancedContext);
      setResult(response);
      setTimeout(() => {
        scrollViewRef.current?.scrollTo({ y: 240, animated: true });
      }, 150);
    } catch (err: any) {
      if (err instanceof EdgeFunctionError && err.status === 503 && err.code === "MAINTENANCE_PAUSED") {
        markAiPausedLocally();
        return;
      }
      if (err?.isExpectedGuard) {
        console.warn("Fix meal guardrail:", err?.status, err?.message);
      } else {
        console.error("Fix meal error:", err);
      }
      Toast.show({
        type: "error",
        text1: "Failed to Fix Meal",
        text2: err?.message || "Something went wrong. Please try again.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const canSubmit = !isLoading && !systemStatus.ai_paused && (input.trim().length > 0 || Boolean(photoBase64));
  const ctaTextColor = colors.onPrimary;
  const submitBgColor = isLoading
    ? colors.surfaceSubtle
    : canSubmit
    ? colors.primary
    : colors.surfaceSubtle;
  const submitBorderColor = isLoading
    ? colors.primaryBorder
    : canSubmit
    ? colors.primary
    : colors.borderSubtle;
  const submitLabelColor = isLoading
    ? colors.primaryText
    : canSubmit
    ? colors.onPrimary
    : colors.textMuted;

  const headerPill = isActiveTrainerLinked ? undefined : isProUser ? (
    <View style={[styles.proActivePill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary }]}>
      <AppTextComp style={[styles.proActivePillText, { color: colors.primaryText }]}>PRO</AppTextComp>
    </View>
  ) : (
    <TouchableOpacity
      style={[
        styles.proLockedPill,
        { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary },
      ]}
      onPress={() => router.push("/subscription" as any)}
      activeOpacity={0.7}
    >
      <Ionicons name="lock-closed" size={11} color={colors.primaryText} />
      <AppTextComp style={[styles.proLockedPillText, { color: colors.primaryText }]}>PRO</AppTextComp>
    </TouchableOpacity>
  );

  return (
    <KeyboardAvoidingView
      style={[styles.keyboardContainer, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
    >
      <ScreenHeader title="Fix My Meal" rightElement={headerPill} />
      <ScrollView
        ref={scrollViewRef}
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingBottom: Math.max(insets.bottom + 24, 40) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.subtitle, { color: colors.textSecondary, marginBottom: 14 }]}>
          Craving something high-calorie? Re-engineer it for maximum protein,
          ideal macros, and under 20 mins prep.
        </Text>

        {/* Input Card */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          {systemStatus.ai_paused && <AutomationPausedBanner />}
          <View style={styles.cardHeader}>
            <Ionicons name="fast-food-outline" size={18} color={colors.primary} />
            <Text style={[styles.cardTitle, { color: colors.text }]}>What do you want to eat?</Text>
          </View>

          {/* Quick suggestions */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipsScroll}
            contentContainerStyle={styles.chipsContainer}
          >
            {SAMPLE_MEALS.map((sample, idx) => {
              const isSelected = input === sample;
              return (
                <TouchableOpacity
                  key={idx}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                      borderColor: isSelected ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                  onPress={() => handleSelectSample(sample)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: isSelected ? colors.onPrimary : colors.textSecondary },
                    ]}
                  >
                    {sample}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Multiline TextInput */}
          <View
            style={[
              styles.inputWrapper,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.inputBorder,
              },
            ]}
          >
            <TextInput
              style={[styles.textInput, { color: colors.text }]}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              placeholder="e.g. 2 slices of pepperoni pizza with garlic dip and a sugary fizzy drink..."
              placeholderTextColor={colors.textMuted}
              value={input}
              onChangeText={setInput}
              editable={!isLoading}
              maxLength={500}
            />
            {input.length > 0 && !isLoading && (
              <TouchableOpacity
                style={styles.inputClearButton}
                onPress={() => setInput("")}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          {/* Shop Meal / Label Photo Row */}
          <View style={styles.photoActionsRow}>
            <TouchableOpacity
              style={[styles.photoActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              onPress={() => handlePickShopPhoto("camera")}
              disabled={isLoading}
              activeOpacity={0.75}
            >
              <Ionicons name="camera-outline" size={16} color={colors.primaryText} />
              <Text style={[styles.photoActionText, { color: colors.text }]}>Snap Shop Meal</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.photoActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              onPress={() => handlePickShopPhoto("library")}
              disabled={isLoading}
              activeOpacity={0.75}
            >
              <Ionicons name="image-outline" size={16} color={colors.primaryText} />
              <Text style={[styles.photoActionText, { color: colors.text }]}>Upload Photo</Text>
            </TouchableOpacity>
          </View>

          {photoUri && (
            <View style={[styles.photoPreviewWrap, { borderColor: colors.cardBorder, backgroundColor: colors.surfaceSubtle }]}>
              <Image source={{ uri: photoUri }} style={styles.photoPreview} contentFit="cover" />
              <TouchableOpacity
                style={[styles.removePhotoBtn, { backgroundColor: colors.card }]}
                onPress={() => {
                  setPhotoUri(null);
                  setPhotoBase64(null);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={16} color={colors.text} />
              </TouchableOpacity>
            </View>
          )}

          {/* Submit / Pro-Gated Button */}
          {isProUser ? (
            <TouchableOpacity
              style={[
                styles.submitButton,
                {
                  backgroundColor: submitBgColor,
                  borderWidth: 1,
                  borderColor: submitBorderColor,
                },
              ]}
              onPress={handleSubmit}
              disabled={!canSubmit}
              activeOpacity={0.8}
            >
              {isLoading ? (
                <>
                  <ActivityIndicator size="small" color={submitLabelColor} />
                  <Text style={[styles.submitButtonText, { color: submitLabelColor }]}>
                    Re-Engineering Meal...
                  </Text>
                </>
              ) : (
                <>
                  <Ionicons name="restaurant" size={18} color={submitLabelColor} />
                  <Text style={[styles.submitButtonText, { color: submitLabelColor }]}>Fix My Meal</Text>
                </>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[
                styles.proGateButton,
                { backgroundColor: colors.primary },
              ]}
              onPress={() => router.push("/subscription" as any)}
              activeOpacity={0.85}
            >
              <View style={styles.proGateIconCircle}>
                <Ionicons name="lock-closed" size={15} color={ctaTextColor} />
              </View>
              <Text style={[styles.proGateButtonText, { color: ctaTextColor }]}>
                Unlock with Pro to Fix Meal
              </Text>
            </TouchableOpacity>
          )}

          {!isProUser && (
            <View style={styles.proHintRow}>
              <Ionicons
                name="information-circle-outline"
                size={14}
                color={colors.textMuted}
              />
              <Text style={[styles.proHintText, { color: colors.textMuted }]}>
                Pro unlocks unlimited Smart Sports Nutritionist fixes.
              </Text>
            </View>
          )}
        </View>

        {/* Loading Indicator */}
        {isLoading && (
          <View style={[styles.loadingCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.loadingTitle, { color: colors.text }]}>Re-engineering Your Meal</Text>
            <Text style={[styles.loadingSubtitle, { color: colors.textSecondary }]}>
              Maximising protein &amp; dialling in macros under 20 mins prep...
            </Text>
          </View>
        )}

        {/* Results Card */}
        {result && !isLoading && (
          <View style={[styles.resultCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.resultHeader, { borderBottomColor: colors.borderSubtle }]}>
              <View style={styles.resultTitleGroup}>
                <View style={[styles.resultIconCircle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                  <Ionicons name="checkmark-done" size={16} color={colors.primary} />
                </View>
                <Text style={[styles.resultTitle, { color: colors.text }]}>Nutritionist Breakdown</Text>
              </View>
              <TouchableOpacity
                onPress={handleClear}
                style={[styles.resetButton, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                activeOpacity={0.7}
              >
                <Ionicons name="trash-outline" size={16} color={colors.destructive} />
                <Text style={[styles.resetButtonText, { color: colors.destructive }]}>Reset</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.markdownWrapper}>
              <FormattedMarkdown>{result}</FormattedMarkdown>
            </View>

            <TouchableOpacity
              style={[
                styles.actionAgainButton,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder,
                },
              ]}
              onPress={() => {
                setInput("");
                setResult(null);
                scrollViewRef.current?.scrollTo({ y: 0, animated: true });
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="refresh" size={16} color={colors.primaryText} />
              <Text style={[styles.actionAgainButtonText, { color: colors.primaryText }]}>Fix Another Meal</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardContainer: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  headerSection: {
    marginBottom: 20,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 6,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
  },
  proActivePill: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  proActivePillText: {
    fontSize: 10,
    fontWeight: "bold",
    letterSpacing: 0.5,
  },
  proLockedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  proLockedPillText: {
    fontSize: 10,
    fontWeight: "bold",
    letterSpacing: 0.5,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 20,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  chipsScroll: {
    marginBottom: 14,
  },
  chipsContainer: {
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  inputWrapper: {
    position: "relative",
    marginBottom: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  textInput: {
    padding: 14,
    paddingRight: 36,
    fontSize: 15,
    minHeight: 104,
    lineHeight: 22,
  },
  inputClearButton: {
    position: "absolute",
    right: 12,
    top: 12,
  },
  photoActionsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
  },
  photoActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  photoActionText: {
    fontSize: 13,
    fontWeight: "600",
  },
  photoPreviewWrap: {
    position: "relative",
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 14,
    height: 150,
  },
  photoPreview: {
    width: "100%",
    height: "100%",
  },
  removePhotoBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  submitButton: {
    flexDirection: "row",
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  submitButtonDisabled: {
    opacity: 0.5,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: "bold",
  },
  proGateButton: {
    flexDirection: "row",
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  proGateIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  proGateButtonText: {
    fontSize: 15,
    fontWeight: "bold",
  },
  proHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
    justifyContent: "center",
  },
  proHintText: {
    fontSize: 12,
  },
  loadingCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  loadingTitle: {
    fontSize: 16,
    fontWeight: "bold",
    marginTop: 14,
  },
  loadingSubtitle: {
    fontSize: 13,
    marginTop: 4,
    textAlign: "center",
    lineHeight: 18,
  },
  resultCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    marginBottom: 24,
  },
  resultHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    paddingBottom: 12,
    marginBottom: 14,
  },
  resultTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  resultIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  resultTitle: {
    fontSize: 16,
    fontWeight: "bold",
  },
  resetButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  resetButtonText: {
    fontSize: 12,
  },
  markdownWrapper: {
    marginTop: 4,
  },
  actionAgainButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 18,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 10,
  },
  actionAgainButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
});

