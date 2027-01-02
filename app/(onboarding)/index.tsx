import React, { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { GoalSelectorSection } from "../../components/profile/GoalSelectorSection";
import { AppText } from "../../components/ui/AppText";
import { FocusAreaOption, PrimaryNutritionGoal } from "../../constants/goalsAndActivity";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { SexOption, useOnboarding } from "../../ctx/OnboardingContext";
import { useTheme } from "../../ctx/ThemeContext";

export default function BasicsAndGoalsScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const { data, updateData } = useOnboarding();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const initialFirst =
    data.firstName || (profile?.full_name ? profile.full_name.trim() : "");

  const [firstName, setFirstName] = useState(initialFirst);
  const hasEditedNameRef = useRef(Boolean(data.firstName));
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const [age, setAge] = useState(data.age);
  const [sex, setSex] = useState<SexOption>(data.sex);
  const [primaryGoal, setPrimaryGoal] = useState<PrimaryNutritionGoal>(data.primaryGoal);
  const [focusAreas, setFocusAreas] = useState<FocusAreaOption[]>(data.focusAreas);
  const [fieldErrors, setFieldErrors] = useState<{
    firstName?: string;
    age?: string;
    sex?: string;
  }>({});

  useEffect(() => {
    const incoming = profile?.full_name?.trim() || "";
    if (!hasEditedNameRef.current && incoming && !firstName.trim()) {
      setFirstName(incoming);
    }
  }, [profile?.full_name, firstName]);

  const toggleFocusArea = (area: FocusAreaOption) => {
    setFocusAreas((prev) =>
      prev.includes(area) ? prev.filter((item) => item !== area) : [...prev, area]
    );
  };

  const handleSignOut = () => {
    showAppAlert("Sign Out", "Return to the sign-in screen?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: () => {
          void signOut();
        },
      },
    ]);
  };

  const handleNext = () => {
    const nextErrors: { firstName?: string; age?: string; sex?: string } = {};
    if (!firstName.trim()) {
      nextErrors.firstName = "Enter your first name.";
    }
    const parsedAge = parseInt(age, 10);
    if (!age || !Number.isFinite(parsedAge) || parsedAge < 18 || parsedAge > 120) {
      nextErrors.age = "Please enter a valid age (18 or over).";
    }
    if (!sex) {
      nextErrors.sex = "Please select your biological sex for your calorie baseline.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    setFieldErrors({});
    const metricDefaults = !data.hasEditedMetrics
      ? sex === "female"
        ? {
            heightState: { unit: "ft" as const, cm: "163", feet: "5", inches: "4" },
            weightState: { unit: "st" as const, value: "63.5", stone: "10", pounds: "0" },
          }
        : sex === "male"
          ? {
              heightState: { unit: "ft" as const, cm: "178", feet: "5", inches: "10" },
              weightState: { unit: "st" as const, value: "71.7", stone: "11", pounds: "4" },
            }
          : {
              heightState: { unit: "ft" as const, cm: "170", feet: "5", inches: "7" },
              weightState: { unit: "st" as const, value: "67.6", stone: "10", pounds: "9" },
            }
      : {};
    updateData({
      firstName: firstName.trim(),
      age: String(parsedAge),
      sex,
      primaryGoal,
      focusAreas,
      ...metricDefaults,
    });
    router.push("/(onboarding)/metrics" as any);
  };

  const hasValidationErrors = Boolean(fieldErrors.firstName || fieldErrors.age || fieldErrors.sex);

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
        <View style={styles.topActionRow}>
          <View style={styles.headerTextCol}>
            <AppText style={[styles.title, { color: colors.text }]}>
              Get Started
            </AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
              A few quick details so we can personalise your targets.
            </AppText>
          </View>
          <TouchableOpacity
            onPress={handleSignOut}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Sign Out"
            style={[
              styles.signOutBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <Ionicons name="log-out-outline" size={16} color={colors.destructive} />
            <AppText style={[styles.signOutText, { color: colors.destructive }]}>
              Sign Out
            </AppText>
          </TouchableOpacity>
        </View>

        <View style={styles.form}>
          <View style={styles.rowFields}>
            <View style={[styles.inputGroup, { flex: 2 }]}>
              <AppText style={[styles.label, { color: colors.text }]}>Your Name *</AppText>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: fieldErrors.firstName ? colors.destructive : colors.inputBorder,
                    color: colors.text,
                  },
                ]}
                value={firstName}
                onChangeText={(text) => {
                  hasEditedNameRef.current = true;
                  if (fieldErrors.firstName) {
                    setFieldErrors((prev) => ({ ...prev, firstName: undefined }));
                  }
                  setFirstName(text);
                }}
                placeholder="Alex"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                maxLength={40}
              />
              {fieldErrors.firstName ? (
                <AppText style={[styles.fieldErrorText, { color: colors.destructive }]}>
                  {fieldErrors.firstName}
                </AppText>
              ) : null}
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <AppText style={[styles.label, { color: colors.text }]}>Age *</AppText>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: fieldErrors.age ? colors.destructive : colors.inputBorder,
                    color: colors.text,
                    fontVariant: ["tabular-nums"],
                  },
                ]}
                value={age}
                onChangeText={(text) => {
                  if (fieldErrors.age) {
                    setFieldErrors((prev) => ({ ...prev, age: undefined }));
                  }
                  setAge(text.replace(/[^0-9]/g, ""));
                }}
                placeholder="28"
                placeholderTextColor={colors.textMuted}
                keyboardType="numeric"
                maxLength={3}
              />
              {fieldErrors.age ? (
                <AppText style={[styles.fieldErrorText, { color: colors.destructive }]}>
                  {fieldErrors.age}
                </AppText>
              ) : null}
            </View>
          </View>

          <View style={styles.inputGroup}>
            <AppText style={[styles.label, { color: colors.text }]}>Biological Sex *</AppText>
            <AppText style={[styles.fieldNote, { color: colors.textMuted }]}>
              Used to estimate your daily energy expenditure.
            </AppText>
            <View style={styles.sexSelector}>
              {(["male", "female", "other"] as SexOption[]).map((option) => {
                const isSelected = sex === option;
                const label = option.charAt(0).toUpperCase() + option.slice(1);
                return (
                  <TouchableOpacity
                    key={option}
                    style={[
                      styles.sexButton,
                      {
                        backgroundColor: isSelected ? colors.primary : colors.inputBg,
                        borderColor: isSelected
                          ? colors.primary
                          : fieldErrors.sex
                            ? colors.destructive
                            : colors.border,
                      },
                    ]}
                    onPress={() => {
                      if (fieldErrors.sex) {
                        setFieldErrors((prev) => ({ ...prev, sex: undefined }));
                      }
                      setSex(option);
                    }}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Ionicons
                      name={option === "male" ? "male" : option === "female" ? "female" : "person"}
                      size={17}
                      color={isSelected ? colors.onPrimary : colors.textMuted}
                    />
                    <AppText style={[styles.sexButtonText, { color: isSelected ? colors.onPrimary : colors.textSecondary }]}>
                      {label}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>
            {fieldErrors.sex ? (
              <AppText style={[styles.fieldErrorText, { color: colors.destructive }]}>
                {fieldErrors.sex}
              </AppText>
            ) : null}
          </View>

          <GoalSelectorSection
            primaryGoal={primaryGoal}
            onSelectPrimaryGoal={setPrimaryGoal}
            focusAreas={focusAreas}
            onToggleFocusArea={toggleFocusArea}
            compact
          />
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

        <TouchableOpacity
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          onPress={handleNext}
          activeOpacity={0.8}
        >
          <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>Continue</AppText>
          <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 20, gap: 18 },
  topActionRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  headerTextCol: { flex: 1, flexShrink: 1, gap: 4 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, lineHeight: 30 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  signOutBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1 },
  signOutText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  form: { gap: 16 },
  rowFields: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  inputGroup: { gap: 6 },
  label: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  fieldNote: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 16 },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, fontFamily: FONT_FAMILY.semibold, fontSize: 16 },
  fieldErrorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, lineHeight: 16 },
  sexSelector: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  sexButton: { flex: 1, minWidth: 92, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 12 },
  sexButtonText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, gap: 10 },
  inlineErrorBox: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  inlineErrorText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 12.5, lineHeight: 17 },
  primaryBtn: { minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
});



