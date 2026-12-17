import React, { useState } from "react";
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
import Toast from "react-native-toast-message";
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

  const [heightState, setHeightState] = useState<HeightInputState>(data.heightState);
  const [weightState, setWeightState] = useState<WeightInputState>(data.weightState);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(data.activityLevel);
  const [trainingDays, setTrainingDays] = useState<number[]>(data.trainingDays);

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

    if (stdH <= 0 || isNaN(stdH)) {
      Toast.show({ type: "error", text1: "Invalid Height", text2: "Please enter a valid height." });
      return;
    }
    if (stdW <= 0 || isNaN(stdW)) {
      Toast.show({ type: "error", text1: "Invalid Weight", text2: "Please enter a valid weight." });
      return;
    }
    if (!activityLevel) {
      Toast.show({ type: "error", text1: "Select Activity Level", text2: "Needed for your calorie estimate." });
      return;
    }

    updateData({ heightState, weightState, activityLevel, trainingDays });
    router.push("/(onboarding)/dietary" as any);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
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
          setHeightState={setHeightState}
          weightState={weightState}
          setWeightState={setWeightState}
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
                      borderColor: isSelected ? colors.primary : colors.cardBorder,
                    },
                  ]}
                  onPress={() => setActivityLevel(item.id as ActivityLevel)}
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
      </ScrollView>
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
  buttonRow: { flexDirection: "row", gap: 12, marginTop: 4 },
  primaryBtn: { minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  secondaryBtn: { borderWidth: 1, minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  secondaryBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
});

