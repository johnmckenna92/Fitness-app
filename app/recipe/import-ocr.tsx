import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { triggerHaptic } from "../../utils/haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { AutomationPausedBanner } from "../../components/maintenance/AutomationPausedBanner";
import { AppText as Text } from "../../components/ui/AppText";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { ToolUnavailableView } from "../../components/ui/ToolUnavailableView";
import { useAuth } from "../../ctx/AuthContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { supabase } from "../../lib/supabase";
import { createCustomRecipe, invalidateRecipeCache } from "../../services/recipeService";
import { prepareImageForUpload } from "../../utils/mediaUpload";
import { parseEdgeFunctionError } from "../../utils/edgeFunctionError";
import { setIsIntentionalBackground } from "../_layout";

const LOADING_MESSAGES = [
  "Scanning screenshots for text...",
  "Identifying ingredients & quantities...",
  "Converting measurements to UK metrics...",
  "Calculating macro split & calories...",
  "Structuring step-by-step instructions...",
];

interface SelectedImageItem {
  uri: string;
  base64: string;
}

export default function ImportOcrModal() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { profile, suppressLockForPicker } = useAuth();
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();
  const { hasFeature, shouldShowPaywall, isActiveTrainerLinked } = useEntitlements();
  const { isOffline } = useNetworkStatus();
  const hasScannerFeature = hasFeature("smart_label_scanner");

  const [selectedImages, setSelectedImages] = useState<SelectedImageItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessageIndex, setLoadingMessageIndex] = useState(0);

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

  if (isActiveTrainerLinked && !hasScannerFeature) {
    return <ToolUnavailableView title="Smart Recipe Scanner" />;
  }

  const handleDismiss = () => {
    if (router.canDismiss()) {
      router.dismiss();
    } else {
      router.back();
    }
  };

  const checkEntitlement = (): boolean => {
    if (!hasScannerFeature) {
      triggerHaptic("warning");
      if (shouldShowPaywall()) {
        router.push("/subscription" as any);
      } else {
        showAppAlert(
          "Smart Kitchen Suite",
          "Smart Recipe Scanner is included with the Smart Kitchen coaching suite. Speak with your coach in Coach Hub to enable it."
        );
      }
      return false;
    }
    return true;
  };

  const handleTakePhoto = async () => {
    if (!checkEntitlement()) return;

    if (selectedImages.length >= 5) {
      showAppAlert("Maximum Reached", "You can upload up to 5 photos per recipe.");
      return;
    }

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);

      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showAppAlert(
          "Camera Permission",
          "Please grant camera access in your device settings to photograph a recipe or nutrition label."
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        try {
          const prepared = await prepareImageForUpload(asset.uri, {
            maxWidth: 1600,
            compress: 0.75,
            reportedSize: asset.fileSize,
          });
          setSelectedImages((prev) => [...prev, { uri: prepared.uri, base64: prepared.base64 }].slice(0, 5));
          triggerHaptic("light");
        } catch {
          showAppAlert("Upload Limit", "Image exceeds the 5 MB upload limit.");
        }
      }
    } catch {
      showAppAlert("Camera Error", "Could not capture the photo. Please try again.");
    }
  };

  const handlePickImages = async () => {
    if (!checkEntitlement()) return;

    if (selectedImages.length >= 5) {
      showAppAlert("Maximum Reached", "You can upload up to 5 screenshots per recipe.");
      return;
    }

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);

      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showAppAlert(
          "Photo Library Permission",
          "Please grant photo library access in your device settings to select screenshots."
        );
        return;
      }

      const remainingSlots = 5 - selectedImages.length;
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: remainingSlots,
        quality: 0.8,
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const newImages: SelectedImageItem[] = [];
        for (const asset of result.assets) {
          try {
            const prepared = await prepareImageForUpload(asset.uri, {
              maxWidth: 1600,
              compress: 0.75,
              reportedSize: asset.fileSize,
            });
            newImages.push({
              uri: prepared.uri,
              base64: prepared.base64,
            });
          } catch (sizeErr: any) {
            showAppAlert("Upload Limit", sizeErr?.message || "Image exceeds the 5 MB upload limit.");
          }
        }

        if (newImages.length === 0) {
          showAppAlert(
            "Image Load Error",
            "Could not read the selected image files. Please try again."
          );
          return;
        }

        setSelectedImages((prev) => {
          const combined = [...prev, ...newImages];
          return combined.slice(0, 5);
        });

        triggerHaptic("light");
      }
    } catch (pickerErr: any) {
      showAppAlert(
        "Picker Error",
        pickerErr?.message || "An unexpected error occurred while selecting images."
      );
    }
  };

  const handleRemoveImage = (indexToRemove: number) => {
    setSelectedImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    triggerHaptic("light");
  };

  const handleAnalyze = async () => {
    if (systemStatus.ai_paused || isOffline) return;
    if (!hasScannerFeature) {
      triggerHaptic("warning");
      if (shouldShowPaywall()) {
        router.push("/subscription" as any);
      } else {
        showAppAlert(
          "Smart Kitchen Suite",
          "Smart Recipe Scanner is included with the Smart Kitchen coaching suite. Speak with your coach in Coach Hub to enable it."
        );
      }
      return;
    }

    if (selectedImages.length === 0) {
      showAppAlert(
        "No Screenshots Selected",
        "Please select 1 to 5 screenshots of a recipe before analysing."
      );
      return;
    }

    setIsLoading(true);
    setLoadingMessageIndex(0);

    try {
      const base64Array = selectedImages
        .map((img) => img.base64)
        .filter((b): b is string => Boolean(b && b.trim().length > 0));

      if (base64Array.length === 0) {
        showAppAlert(
          "Invalid Images",
          "None of the selected screenshots contain valid image data. Please select them again."
        );
        setIsLoading(false);
        return;
      }

      const totalEstimatedBytes = base64Array.reduce((acc, b) => acc + b.length * 0.75, 0);
      if (totalEstimatedBytes > 15 * 1024 * 1024) {
        showAppAlert(
          "Oversized Images",
          "Selected screenshots exceed 15MB total. Please select fewer or smaller images to scan."
        );
        setIsLoading(false);
        return;
      }

      const { data, error } = await supabase.functions.invoke("extract-recipe-ocr", {
        body: { images: base64Array },
      });

      if (error) {
        const parsed = await parseEdgeFunctionError(error);
        if (parsed.status === 503 && parsed.code === "MAINTENANCE_PAUSED") {
          markAiPausedLocally();
          return;
        }
        if (parsed.isExpectedGuard) {
          console.warn("[import-ocr] Guardrail:", parsed.status, parsed.message);
          showAppAlert("Service Notice", parsed.message);
          return;
        }
        const errorMsg = error.message || "";
        const isTimeout =
          errorMsg.toLowerCase().includes("timeout") || error.name === "AbortError";
        const isOversized =
          parsed.status === 413 ||
          errorMsg.includes("413") ||
          errorMsg.toLowerCase().includes("payload too large") ||
          errorMsg.toLowerCase().includes("entity too large");
        const isUnreadable =
          errorMsg.toLowerCase().includes("unreadable") ||
          errorMsg.toLowerCase().includes("parse") ||
          errorMsg.toLowerCase().includes("no text");

        if (isTimeout) {
          showAppAlert(
            "Request Timed Out",
            "The image analysis took too long. Please ensure your connection is stable and try again."
          );
        } else if (isOversized) {
          showAppAlert(
            "Images Too Large",
            "The combined image size is too large for extraction. Try choosing fewer or cropped screenshots."
          );
        } else if (isUnreadable) {
          showAppAlert(
            "Unreadable Recipe Text",
            "Could not detect clear recipe text or ingredients from the screenshots. Please ensure text is well-lit and in focus."
          );
        } else {
          showAppAlert("Analysis Failed", parsed.message);
        }
        return;
      }

      if (data?.error) {
        const dataErr = String(data.error);
        if (
          dataErr.toLowerCase().includes("unreadable") ||
          dataErr.toLowerCase().includes("parse")
        ) {
          showAppAlert(
            "Unreadable Recipe Text",
            "We couldn't detect legible recipe ingredients or instructions. Please upload clearer screenshots."
          );
        } else {
          showAppAlert("Extraction Error", dataErr);
        }
        return;
      }

      if (!data || typeof data !== "object") {
        showAppAlert(
          "Extraction Error",
          "Extraction service returned an unexpected response. Please try again."
        );
        return;
      }

      const ingredients = Array.isArray(data.ingredients) ? data.ingredients.map(String) : [];
      const instructions = Array.isArray(data.instructions) ? data.instructions.map(String) : [];

      if (ingredients.length === 0 && instructions.length === 0) {
        showAppAlert(
          "Unreadable Text",
          "No ingredients or instructions were detected in the screenshots. Please verify the images contain recipe details."
        );
        return;
      }

      const generatedId = Date.now();
      const detectedImageType: "screenshot" | "book_page" | "actual_food" =
        data.image_type === "actual_food" || data.image_type === "book_page"
          ? data.image_type
          : "screenshot";

      // Always save custom recipe privately with zero persisted screenshot URI (screenshots are strictly transient)
      const parsedServings = Number(data.servings);
      const safeServings = Number.isFinite(parsedServings)
        ? Math.min(20, Math.max(1, Math.round(parsedServings)))
        : 1;

      const { data: inserted, error: insertError } = await createCustomRecipe({
        id: generatedId,
        image_type: detectedImageType,
        title:
          typeof data.title === "string" && data.title.trim().length > 0
            ? data.title.trim()
            : "Scanned Recipe",
        prep_time:
          data.prep_time !== undefined && data.prep_time !== null
            ? String(data.prep_time)
            : "15 mins",
        cook_time: "N/A",
        total_time:
          data.prep_time !== undefined && data.prep_time !== null
            ? String(data.prep_time)
            : "15 mins",
        ingredients,
        instructions,
        calories: Math.max(0, Math.round(Number(data.calories) || 0)),
        protein: Math.max(0, Math.round(Number(data.protein) || 0)),
        carbs: Math.max(0, Math.round(Number(data.carbs) || 0)),
        fats: Math.max(0, Math.round(Number(data.fats) || 0)),
        saturated_fats: 0,
        cholesterol: 0,
        sodium: 0,
        fiber: 0,
        sugar: 0,
        servings: safeServings,
        image_url: null,
        images: [],
        has_valid_image: false,
      });

      if (insertError) {
        showAppAlert(
          "Save Notice",
          "Could not save scanned recipe to your library. Please try again."
        );
        return;
      }

      // Immediately discard transient screenshot buffers after saving
      setSelectedImages([]);

      if (profile?.id) {
        await invalidateRecipeCache(profile.id);
      }

      triggerHaptic("success");

      const newRecipeId = inserted?.id ?? generatedId;

      router.replace({
        pathname: "/recipe/[id]",
        params: { id: String(newRecipeId) },
      } as any);
    } catch (err: any) {
      const isTimeout =
        err?.message?.toLowerCase().includes("timeout") || err?.name === "AbortError";

      showAppAlert(
        isTimeout ? "Request Timed Out" : "Analysis Failed",
        isTimeout
          ? "Processing took too long to complete. Please check your internet connection and try again."
          : "An unexpected error occurred while analysing screenshots. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Smart Recipe Scanner"
        onBack={() => {
          if (!isLoading) handleDismiss();
        }}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 100 },
        ]}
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
              { backgroundColor: colors.primaryMuted },
            ]}
          >
            <Ionicons name="camera-outline" size={28} color={colors.primaryText} />
          </View>
          <Text style={[styles.heroTitle, { color: colors.text }]}>
            Smart Recipe Scanner
          </Text>

          {/* Punchy Bullet Points */}
          <View style={styles.bulletList}>
            <View style={styles.bulletItem}>
              <Ionicons name="images-outline" size={15} color={colors.primaryText} />
              <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                Scan nutrition labels, handwritten notes, or meal summary screenshots
              </Text>
            </View>
            <View style={styles.bulletItem}>
              <Ionicons name="receipt-outline" size={15} color={colors.primaryText} />
              <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                Extracts factual ingredients &amp; per-serving macros privately
              </Text>
            </View>
            <View style={styles.bulletItem}>
              <Ionicons name="calculator-outline" size={15} color={colors.primaryText} />
              <Text style={[styles.bulletText, { color: colors.textSecondary }]}>
                Standardises to UK metrics &amp; auto-computes macros
              </Text>
            </View>
          </View>

          {/* Entitlement Status Badge */}
          <View
            style={[
              styles.quotaBadge,
              {
                backgroundColor: hasScannerFeature ? colors.primarySoft : colors.surfaceSubtle,
                borderColor: hasScannerFeature ? colors.primaryBorder : colors.borderSubtle,
              },
            ]}
          >
            <Ionicons
              name={hasScannerFeature ? "flash" : "lock-closed"}
              size={14}
              color={hasScannerFeature ? colors.primaryText : colors.textSecondary}
            />
            <Text
              style={[
                styles.quotaText,
                { color: hasScannerFeature ? colors.primaryText : colors.textSecondary },
              ]}
            >
              {hasScannerFeature
                ? isActiveTrainerLinked
                  ? "Coach-Enabled Scanner Active (10/day)"
                  : "Pro Scanner Active (10/day)"
                : isActiveTrainerLinked
                ? "Included with Smart Kitchen Suite"
                : "MacroStack Pro Feature"}
            </Text>
          </View>
        </View>

        {/* Selected Images / Picker Section */}
        {!systemStatus.ai_paused && isOffline && (
          <OfflineNoticeBanner message="Connect to the internet to scan screenshots. Your selected images are kept safely below." />
        )}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            Screenshots ({selectedImages.length}/5)
          </Text>
          {selectedImages.length > 0 && selectedImages.length < 5 && (
            <TouchableOpacity
              onPress={handlePickImages}
              disabled={isLoading}
              style={[
                styles.addMoreBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder },
              ]}
            >
              <Ionicons name="add" size={14} color={colors.primary} />
              <Text style={[styles.addMoreBtnText, { color: colors.primary }]}>Add More</Text>
            </TouchableOpacity>
          )}
        </View>

        {selectedImages.length === 0 ? (
          <View style={styles.pickerActionRow}>
            <TouchableOpacity
              onPress={handleTakePhoto}
              disabled={isLoading}
              activeOpacity={0.75}
              style={[
                styles.pickerActionCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.emptyPickerIconCircle,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder },
                ]}
              >
                <Ionicons name="camera-outline" size={24} color={colors.primaryText} />
              </View>
              <Text style={[styles.emptyPickerTitle, { color: colors.text }]}>
                Take Photo
              </Text>
              <Text style={[styles.emptyPickerSubtitle, { color: colors.textSecondary }]}>
                Labels or handwritten notes
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handlePickImages}
              disabled={isLoading}
              activeOpacity={0.75}
              style={[
                styles.pickerActionCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.emptyPickerIconCircle,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder },
                ]}
              >
                <Ionicons name="images-outline" size={24} color={colors.primaryText} />
              </View>
              <Text style={[styles.emptyPickerTitle, { color: colors.text }]}>
                Choose Gallery
              </Text>
              <Text style={[styles.emptyPickerSubtitle, { color: colors.textSecondary }]}>
                1 to 5 screenshots
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.galleryContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.galleryScroll}
            >
              {selectedImages.map((img, index) => (
                <View
                  key={`img-${index}-${img.uri}`}
                  style={[
                    styles.thumbnailCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                >
                  <Image
                    source={{ uri: img.uri }}
                    style={styles.thumbnailImage}
                    contentFit="cover"
                    transition={200}
                  />

                  {/* Image Badge Counter */}
                  <View style={styles.thumbnailIndexBadge}>
                    <Text style={styles.thumbnailIndexText}>{index + 1}</Text>
                  </View>

                  {/* Remove Button */}
                  {!isLoading && (
                    <TouchableOpacity
                      onPress={() => handleRemoveImage(index)}
                      style={[styles.removeImageBtn, { backgroundColor: colors.surface }]}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={`Remove screenshot ${index + 1}`}
                    >
                      <Ionicons name="close-circle" size={24} color={colors.destructive} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}

              {/* Add slot placeholder if < 5 */}
              {selectedImages.length < 5 && (
                <TouchableOpacity
                  onPress={handlePickImages}
                  disabled={isLoading}
                  style={[
                    styles.addSlotCard,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                >
                  <Ionicons name="add-circle-outline" size={28} color={colors.primaryText} />
                  <Text style={[styles.addSlotText, { color: colors.textSecondary }]}>
                    Gallery
                  </Text>
                </TouchableOpacity>
              )}
              {selectedImages.length < 5 && (
                <TouchableOpacity
                  onPress={handleTakePhoto}
                  disabled={isLoading}
                  style={[
                    styles.addSlotCard,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                >
                  <Ionicons name="camera-outline" size={26} color={colors.primaryText} />
                  <Text style={[styles.addSlotText, { color: colors.textSecondary }]}>
                    Camera
                  </Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>
        )}

        {/* Dynamic Loading State */}
        {isLoading && (
          <View
            style={[
              styles.loadingCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.primary,
              },
            ]}
          >
            <ActivityIndicator size="large" color={colors.primary} style={styles.spinner} />
            <Animated.Text
              style={[
                styles.loadingTitle,
                { color: colors.text, opacity: pulseAnim },
              ]}
            >
              Analysing Screenshots
            </Animated.Text>
            <Text style={[styles.loadingSubtitle, { color: colors.primaryText }]}>
              {LOADING_MESSAGES[loadingMessageIndex]}
            </Text>
          </View>
        )}

        {/* Entitlement Locked Card */}
        {!hasScannerFeature && (
          <View
            style={[
              styles.upgradePromptCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.cardBorder,
              },
            ]}
          >
            <Ionicons name="lock-closed-outline" size={24} color={colors.primaryText} style={{ marginBottom: 6 }} />
            <Text style={[styles.upgradeTitle, { color: colors.text }]}>
              {isActiveTrainerLinked ? "Smart Kitchen Suite" : "MacroStack Pro Feature"}
            </Text>
            <Text style={[styles.upgradeBody, { color: colors.textSecondary }]}>
              {isActiveTrainerLinked
                ? "Smart Recipe Scanner is included with the Smart Kitchen coaching suite. Speak with your coach in Coach Hub to enable it."
                : "Upgrade to MacroStack Pro to scan cookbook pages, screenshots, and nutrition labels into private recipes with UK metrics."}
            </Text>
            {shouldShowPaywall() && (
              <TouchableOpacity
                style={[styles.upgradeInlineBtn, { backgroundColor: colors.primary }]}
                onPress={() => router.push("/subscription" as any)}
                activeOpacity={0.8}
              >
                <Text style={[styles.upgradeInlineBtnText, { color: colors.onPrimary }]}>Upgrade to Pro</Text>
                <Ionicons name="arrow-forward" size={16} color={colors.onPrimary} />
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>

      {/* Floating Bottom Action Bar */}
      <View
        style={[
          styles.bottomBar,
          {
            paddingBottom: insets.bottom + 16,
            backgroundColor: colors.background,
            borderTopColor: colors.cardBorder,
          },
        ]}
      >
        <TouchableOpacity
          style={[
            styles.primaryBtn,
            {
              backgroundColor:
                !hasScannerFeature || systemStatus.ai_paused || isOffline || selectedImages.length === 0
                  ? colors.surfaceSubtle
                  : colors.primary,
              borderColor:
                !hasScannerFeature || systemStatus.ai_paused || isOffline || selectedImages.length === 0
                  ? colors.cardBorder
                  : "transparent",
              borderWidth: !hasScannerFeature || systemStatus.ai_paused || isOffline || selectedImages.length === 0 ? 1 : 0,
              opacity: isLoading || systemStatus.ai_paused || isOffline ? 0.7 : 1,
            },
          ]}
          onPress={
            !hasScannerFeature
              ? checkEntitlement
              : selectedImages.length === 0
              ? handlePickImages
              : handleAnalyze
          }
          disabled={isLoading || systemStatus.ai_paused || (selectedImages.length > 0 && isOffline)}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <View style={styles.btnLoadingRow}>
              <ActivityIndicator size="small" color={colors.onPrimary} />
              <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>ANALYSING RECIPE...</Text>
            </View>
          ) : !hasScannerFeature ? (
            <View style={styles.btnContentRow}>
              <Ionicons name="lock-closed" size={18} color={colors.textSecondary} />
              <Text style={[styles.primaryBtnText, { color: colors.textSecondary }]}>
                {shouldShowPaywall() ? "UPGRADE TO PRO TO SCAN" : "COACH SUITE REQUIRED"}
              </Text>
            </View>
          ) : selectedImages.length === 0 ? (
            <View style={styles.btnContentRow}>
              <Ionicons name="images-outline" size={18} color={colors.text} />
              <Text style={[styles.primaryBtnText, { color: colors.text }]}>SELECT SCREENSHOTS</Text>
            </View>
          ) : (
            <View style={styles.btnContentRow}>
              <Ionicons name="scan" size={18} color={colors.onPrimary} />
              <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                ANALYSE {selectedImages.length} {selectedImages.length === 1 ? "PHOTO" : "PHOTOS"}
              </Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTextContainer: {
    alignItems: "center",
  },
  headerPreTitle: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.2,
    marginBottom: 2,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  headerRightPlaceholder: {
    width: 36,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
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
  sectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  addMoreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  addMoreBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  pickerActionRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 20,
  },
  pickerActionCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: "dashed",
    paddingVertical: 22,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyPickerIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  emptyPickerTitle: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 4,
  },
  emptyPickerSubtitle: {
    fontSize: 12,
    textAlign: "center",
    lineHeight: 16,
  },
  galleryContainer: {
    marginBottom: 20,
  },
  galleryScroll: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 4,
  },
  thumbnailCard: {
    width: 120,
    height: 160,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  thumbnailImage: {
    width: "100%",
    height: "100%",
  },
  thumbnailIndexBadge: {
    position: "absolute",
    bottom: 6,
    left: 6,
    backgroundColor: "rgba(0, 0, 0, 0.75)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  thumbnailIndexText: {
    fontSize: 11,
    fontWeight: "800",
  },
  removeImageBtn: {
    position: "absolute",
    top: 4,
    right: 4,
    borderRadius: 12,
    elevation: 2,
  },
  addSlotCard: {
    width: 100,
    height: 160,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: "dashed",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  addSlotText: {
    fontSize: 11,
    fontWeight: "600",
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
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 6,
  },
  loadingSubtitle: {
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
    lineHeight: 17,
  },
  perksCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  perkRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  perkText: {
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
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
  },
});

