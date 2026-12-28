import React, { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HybridMetricInput } from "../../components/HybridMetricInput";
import { WeekdayPillSelector } from "../../components/training/WeekdayPillSelector";
import { AppText } from "../../components/ui/AppText";
import { ONBOARDING_ACTIVITY_LEVELS } from "../../constants/goalsAndActivity";
import { FONT_FAMILY } from "../../constants/Typography";
import { ActivityLevel, useOnboarding } from "../../ctx/OnboardingContext";
import { useTheme } from "../../ctx/ThemeContext";
import {
  HeightInputState,
  standardizeHeight,
  standardizeWeight,
  WeightInputState,
} from "../../utils/conversions";

export default function MetricsScreen() {
  const router = useRouter();
  const { data, updateData } = useOnboarding();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [prevDefaults, setPrevDefaults] = useState({
    heightState: data.heightState,
    weightState: data.weightState,
  });
  const [heightState, setHeightState] = useState<HeightInputState>(data.heightState);
  const [weightState, setWeightState] = useState<WeightInputState>(data.weightState);
  const [hasEditedMetrics, setHasEditedMetrics] = useState<boolean>(data.hasEditedMetrics);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(data.activityLevel);
  const [trainingDays, setTrainingDays] = useState<number[]>(data.trainingDays);
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  if (
    !data.hasEditedMetrics &&
    (prevDefaults.heightState !== data.heightState || prevDefaults.weightState !== data.weightState)
  ) {
    setPrevDefaults({ heightState: data.heightState, weightState: data.weightState });
    setHeightState(data.heightState);
    setWeightState(data.weightState);
  }
  const [fieldErrors, setFieldErrors] = useState<{
    height?: string;
    weight?: string;
    activityLevel?: string;
  }>({});

  const toggleTrainingDay = (dayId: number) => {
    setTrainingDays((prev) =>
      prev.includes(dayId)
        ? prev.filter((d) => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b)
    );
  };

  const handleNext = () => {
    const stdH = standardizeHeight(heightState);
    const stdW = standardizeWeight(weightState);
    const nextErrors: { height?: string; weight?: string; activityLevel?: string } = {};

    if (stdH <= 0 || isNaN(stdH)) {
      nextErrors.height = "Enter a valid height.";
    }
    if (stdW <= 0 || isNaN(stdW)) {
      nextErrors.weight = "Enter a valid weight.";
    }
    if (!activityLevel) {
      nextErrors.activityLevel = "Select your activity level for your calorie estimate.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    setFieldErrors({});
    updateData({ heightState, weightState, hasEditedMetrics, activityLevel, trainingDays });
    router.push("/(onboarding)/dietary" as any);
  };

  const hasValidationErrors = Boolean(
    fieldErrors.height || fieldErrors.weight || fieldErrors.activityLevel
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <AppText style={[styles.title, { color: colors.text }]}>Body &amp; Training</AppText>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            Choose your preferred UK or metric units, baseline activity, and weekly training days.
          </AppText>
        </View>

        <HybridMetricInput
          heightState={heightState}
          setHeightState={(next) => {
            setHasEditedMetrics(true);
            if (fieldErrors.height) {
              setFieldErrors((prev) => ({ ...prev, height: undefined }));
            }
            setHeightState(next);
          }}
          weightState={weightState}
          setWeightState={(next) => {
            setHasEditedMetrics(true);
            if (fieldErrors.weight) {
              setFieldErrors((prev) => ({ ...prev, weight: undefined }));
            }
            setWeightState(next);
          }}
          heightError={fieldErrors.height}
          weightError={fieldErrors.weight}
        />

        <View style={styles.sectionBlock}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Activity Level</AppText>
          <AppText style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
            Select the option that best matches your usual week.
          </AppText>

          <View style={styles.activityCardsList}>
            {ONBOARDING_ACTIVITY_LEVELS.map((item) => {
              const isSelected = activityLevel === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.activityCard,
                    {
                      backgroundColor: isSelected ? colors.primarySoft : colors.surface,
                      borderColor: isSelected
                        ? colors.primary
                        : fieldErrors.activityLevel
                          ? colors.destructive
                          : colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    if (fieldErrors.activityLevel) {
                      setFieldErrors((prev) => ({ ...prev, activityLevel: undefined }));
                    }
                    setActivityLevel(item.id as ActivityLevel);
                  }}
                  activeOpacity={0.75}
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={styles.iconTitleRow}>
                      <View
                        style={[
                          styles.activityIconCircle,
                          { backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle },
                        ]}
                      >
                        <Ionicons
                          name={item.iconName}
                          size={18}
                          color={isSelected ? colors.onPrimary : colors.primaryText}
                        />
                      </View>
                      <AppText
                        style={[
                          styles.activityTitle,
                          { color: isSelected ? colors.primaryText : colors.text },
                        ]}
                      >
                        {item.title}
                      </AppText>
                    </View>
                    <View
                      style={[
                        styles.radioCircle,
                        { borderColor: isSelected ? colors.primary : colors.border },
                      ]}
                    >
                      {isSelected && (
                        <View style={[styles.radioDot, { backgroundColor: colors.primary }]} />
                      )}
                    </View>
                  </View>
                  <AppText
                    style={[
                      styles.activityDesc,
                      { color: isSelected ? colors.text : colors.textSecondary },
                    ]}
                  >
                    {item.subtitle}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.sectionBlock}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Weekly Training Days</AppText>
          <AppText style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
            Tap the days you usually train (you can leave all unselected for a rest week).
          </AppText>
          <WeekdayPillSelector selectedDays={trainingDays} onToggleDay={toggleTrainingDay} />
        </View>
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
        {hasValidationErrors ? (
          <View
            style={[
              styles.inlineErrorBox,
              { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
            ]}
          >
            <Ionicons name="alert-circle" size={16} color={colors.destructive} />
            <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
              Please complete the highlighted fields above to continue.
            </AppText>
          </View>
        ) : null}

        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
            onPress={() => router.back()}
            activeOpacity={0.75}
          >
            <Ionicons name="arrow-back" size={18} color={colors.textSecondary} />
            <AppText style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Back</AppText>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 2, backgroundColor: colors.primary }]}
            onPress={handleNext}
            activeOpacity={0.8}
          >
            <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>Continue</AppText>
            <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 20, gap: 20 },
  header: { gap: 6 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, lineHeight: 30 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  sectionBlock: { gap: 10 },
  sectionTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 17, lineHeight: 22 },
  sectionSubtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18, marginTop: -4 },
  activityCardsList: { gap: 10, marginTop: 2 },
  activityCard: {
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
    gap: 6,
    minHeight: 68,
  },
  cardHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  iconTitleRow: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  activityIconCircle: { width: 34, height: 34, borderRadius: 17, justifyContent: "center", alignItems: "center" },
  activityTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15, flexShrink: 1 },
  radioCircle: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, justifyContent: "center", alignItems: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  activityDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, gap: 10 },
  inlineErrorBox: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  inlineErrorText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 12.5, lineHeight: 17 },
  buttonRow: { flexDirection: "row", gap: 12 },
  primaryBtn: { minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  secondaryBtn: { borderWidth: 1, minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  secondaryBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
});

