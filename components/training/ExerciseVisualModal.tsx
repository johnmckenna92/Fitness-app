import * as WebBrowser from "expo-web-browser";
import { Video, X } from "lucide-react-native";
import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { isValidExternalFormUrl } from "../../services/trainingService";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";
import { ExerciseThumbnail } from "./ExerciseThumbnail";

export interface ExerciseVisualPreviewTarget {
  name: string;
  primaryMuscle?: string | null;
  equipment?: string | null;
  imageUrl?: string | null;
  coachCue?: string | null;
  externalFormUrl?: string | null;
}

interface ExerciseVisualModalProps {
  visible: boolean;
  exercise: ExerciseVisualPreviewTarget | null;
  onClose: () => void;
}

export function ExerciseVisualModal({ visible, exercise, onClose }: ExerciseVisualModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  if (!exercise) {
    return (
      <BottomSheetModal visible={false} onClose={onClose}>
        <View />
      </BottomSheetModal>
    );
  }

  const hasFormUrl = isValidExternalFormUrl(exercise.externalFormUrl);

  const handleOpenFormVideo = async () => {
    if (!hasFormUrl || !exercise.externalFormUrl) return;
    setIsIntentionalBackground(true);
    await WebBrowser.openBrowserAsync(exercise.externalFormUrl);
  };

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.surface,
            borderColor: colors.cardBorder,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.titleWrap}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>EXERCISE GUIDE</AppText>
            <AppText numberOfLines={2} style={[styles.title, { color: colors.text }]}>
              {exercise.name}
            </AppText>
          </View>
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.75}
            accessibilityLabel="Close exercise guide"
            style={[styles.closeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <X size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View style={styles.previewWrap}>
          <ExerciseThumbnail uri={exercise.imageUrl} size="preview" alt={exercise.name} />
        </View>

        <View style={styles.pillRow}>
          {exercise.primaryMuscle ? (
            <View style={[styles.pill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <AppText style={[styles.pillText, { color: colors.primaryText }]}>{exercise.primaryMuscle}</AppText>
            </View>
          ) : null}
          {exercise.equipment ? (
            <View style={[styles.pill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <AppText style={[styles.pillText, { color: colors.textSecondary, textTransform: "capitalize" }]}>
                {exercise.equipment}
              </AppText>
            </View>
          ) : null}
        </View>

        {exercise.coachCue ? (
          <View style={[styles.cueBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <AppText style={[styles.cueLabel, { color: colors.textMuted }]}>COACH CUE</AppText>
            <AppText style={[styles.cueText, { color: colors.textSecondary }]}>{exercise.coachCue}</AppText>
          </View>
        ) : null}

        {hasFormUrl ? (
          <TouchableOpacity
            onPress={() => void handleOpenFormVideo()}
            activeOpacity={0.85}
            style={[styles.formBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
          >
            <Video size={16} color={colors.primaryText} />
            <AppText style={[styles.formBtnText, { color: colors.primaryText }]}>Watch Form Guide</AppText>
          </TouchableOpacity>
        ) : null}
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20, gap: 14 },
  header: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  titleWrap: { flex: 1, gap: 2 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10.5, letterSpacing: 0.9 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  closeBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  previewWrap: { alignItems: "center", justifyContent: "center", paddingVertical: 4 },
  pillRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  pill: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  cueBox: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  cueLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  cueText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  formBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 12, borderWidth: 1 },
  formBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5 },
});
