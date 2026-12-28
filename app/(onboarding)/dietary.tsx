import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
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
import { DietaryAllergensForm } from "../../components/dietary/DietaryAllergensForm";
import { AppText } from "../../components/ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useOnboarding } from "../../ctx/OnboardingContext";
import { useTheme } from "../../ctx/ThemeContext";

export default function OnboardingDietaryScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { data, updateData } = useOnboarding();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>(data.dietaryPreferences);
  const [hardExclusions, setHardExclusions] = useState<string[]>(data.hardExclusions);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [isExclusionFocused, setIsExclusionFocused] = useState(false);
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const scrollExclusionsIntoView = useCallback(() => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 120);
  }, []);

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", () => {
      setIsKeyboardVisible(true);
      if (isExclusionFocused) {
        scrollExclusionsIntoView();
      }
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setIsKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [isExclusionFocused, scrollExclusionsIntoView]);

  const handleNext = () => {
    updateData({
      dietaryPreferences: Array.from(new Set(dietaryPreferences.map((s) => s.trim()).filter(Boolean))),
      hardExclusions: Array.from(new Set(hardExclusions.map((s) => s.trim().toLowerCase()).filter(Boolean))),
    });
    router.push("/(onboarding)/targets" as any);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: isKeyboardVisible ? Math.max(insets.bottom, 24) + 36 : 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <AppText style={[styles.title, { color: colors.text }]}>Dietary &amp; Allergens</AppText>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            Any recipes matching these preferences or allergens are hidden automatically. You can update these anytime.
          </AppText>
        </View>

        <DietaryAllergensForm
          userId={session?.user?.id}
          dietaryPreferences={dietaryPreferences}
          onChangeDietaryPreferences={setDietaryPreferences}
          hardExclusions={hardExclusions}
          onChangeHardExclusions={setHardExclusions}
          onFocusExclusionInput={() => {
            setIsExclusionFocused(true);
            scrollExclusionsIntoView();
          }}
          onBlurExclusionInput={() => setIsExclusionFocused(false)}
          onSuggestionsLayout={() => {
            if (isExclusionFocused) {
              scrollExclusionsIntoView();
            }
          }}
        />
      </ScrollView>

      {!isKeyboardVisible && (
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
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 20, gap: 18 },
  header: { gap: 6 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, lineHeight: 30 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1 },
  buttonRow: { flexDirection: "row", gap: 12 },
  primaryBtn: { minHeight: 50, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  secondaryBtn: { minHeight: 50, borderWidth: 1, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  secondaryBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
});
