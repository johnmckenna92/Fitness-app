import React, { useState } from "react";
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { router } from "expo-router";
import Toast from "react-native-toast-message";
import { AppText } from "../ui/AppText";
import { triggerSaveTick } from "../ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { EdgeFunctionError, parseEdgeFunctionError } from "../../utils/edgeFunctionError";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

export interface ExtractedPlanTargets {
  calories?: string;
  protein?: string;
  carbs?: string;
  fats?: string;
}

interface PtPlanImportCardProps {
  goals: string[];
  onApplyTargets: (targets: ExtractedPlanTargets) => void;
  highlighted?: boolean;
}

export function PtPlanImportCard({
  goals,
  onApplyTargets,
  highlighted = false,
}: PtPlanImportCardProps) {
  const { suppressLockForPicker } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked, hasFeature } = useEntitlements();

  const [isExtracting, setIsExtracting] = useState(false);
  const [extractedSuccess, setExtractedSuccess] = useState(false);

  if (isActiveTrainerLinked) {
    return null;
  }

  const canImportPlan = hasFeature("smart_label_scanner");

  const handleImportPress = async () => {
    if (!canImportPlan) {
      router.push("/subscription" as any);
      return;
    }

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Toast.show({
          type: "error",
          text1: "Permission Required",
          text2: "Photo library access is needed to select your plan.",
        });
        return;
      }

      const pickerResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        quality: 0.7,
      });

      if (pickerResult.canceled || !pickerResult.assets?.length) {
        return;
      }

      setIsExtracting(true);
      const asset = pickerResult.assets[0];
      const manipResult = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1200 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      if (!manipResult.base64) {
        throw new Error("Could not read the selected image.");
      }

      const { data: edgeData, error: edgeError } = await supabase.functions.invoke("pt-plan", {
        body: {
          imageBase64: manipResult.base64,
          mimeType: "image/jpeg",
          goals: goals.length > 0 ? goals : ["Maintain & Perform"],
        },
      });

      if (edgeError) {
        const parsed = await parseEdgeFunctionError(edgeError);
        throw new EdgeFunctionError(parsed);
      }

      if (edgeData) {
        onApplyTargets({
          calories: edgeData.calories != null ? String(edgeData.calories) : undefined,
          protein: edgeData.protein != null ? String(edgeData.protein) : undefined,
          carbs: edgeData.carbs != null ? String(edgeData.carbs) : undefined,
          fats: edgeData.fats != null ? String(edgeData.fats) : undefined,
        });
        setExtractedSuccess(true);
        triggerSaveTick();
        Toast.show({
          type: "success",
          text1: "Plan Imported",
          text2: "Review your targets below and tap Save Changes.",
        });
      }
    } catch (err: any) {
      Toast.show({
        type: "error",
        text1: "Import Failed",
        text2: err?.message || "Could not read your plan. Please enter targets manually.",
      });
    } finally {
      setIsExtracting(false);
    }
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: highlighted ? colors.primary : colors.cardBorder,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
            <Ionicons name="document-text-outline" size={18} color={colors.primaryText} />
          </View>
          <View style={styles.titleCol}>
            <AppText style={[styles.title, { color: colors.text }]}>
              Import PT Nutrition Plan
            </AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
              Upload a screenshot or photo of an external plan to pre-fill your targets.
            </AppText>
          </View>
        </View>
        {!canImportPlan && (
          <View style={[styles.proBadge, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <AppText style={[styles.proBadgeText, { color: colors.primaryText }]}>PRO</AppText>
          </View>
        )}
      </View>

      {extractedSuccess && (
        <View style={[styles.successBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
          <Ionicons name="checkmark-circle" size={16} color={colors.primaryText} />
          <AppText style={[styles.successText, { color: colors.primaryText }]}>
            Targets populated above — tap Save Changes to apply.
          </AppText>
        </View>
      )}

      <TouchableOpacity
        onPress={handleImportPress}
        disabled={isExtracting}
        activeOpacity={0.8}
        accessibilityRole="button"
        style={[
          styles.actionBtn,
          {
            backgroundColor: canImportPlan ? colors.primary : colors.surfaceSubtle,
            borderColor: canImportPlan ? colors.primary : colors.borderSubtle,
          },
        ]}
      >
        {isExtracting ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <>
            <Ionicons
              name={canImportPlan ? "cloud-upload-outline" : "lock-closed-outline"}
              size={18}
              color={canImportPlan ? colors.onPrimary : colors.primaryText}
            />
            <AppText
              style={[
                styles.actionBtnText,
                { color: canImportPlan ? colors.onPrimary : colors.primaryText },
              ]}
            >
              {canImportPlan ? (extractedSuccess ? "Re-upload PT Plan" : "Upload PT Plan Image") : "Unlock with Pro"}
            </AppText>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12, flex: 1 },
  iconCircle: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  titleCol: { flex: 1, flexShrink: 1, gap: 3 },
  title: { fontFamily: FONT_FAMILY.bold, fontSize: 15, lineHeight: 20 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17 },
  proBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  proBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.4 },
  successBanner: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 10, borderWidth: 1 },
  successText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 12, lineHeight: 16 },
  actionBtn: { minHeight: 46, borderRadius: 12, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  actionBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
});
