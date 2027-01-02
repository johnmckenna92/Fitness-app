import React from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, usePathname } from "expo-router";
import { AppText } from "../../components/ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { OnboardingProvider, useOnboarding } from "../../ctx/OnboardingContext";
import { useTheme } from "../../ctx/ThemeContext";

function ProgressBar() {
  const pathname = usePathname();
  const { colors } = useTheme();

  let progressPercent = 25;
  let stepLabel = "Step 1 of 4 · Basics & Goals";

  if (pathname.includes("targets")) {
    progressPercent = 100;
    stepLabel = "Step 4 of 4 · Targets & Taste";
  } else if (pathname.includes("dietary")) {
    progressPercent = 75;
    stepLabel = "Step 3 of 4 · Dietary & Allergens";
  } else if (pathname.includes("metrics")) {
    progressPercent = 50;
    stepLabel = "Step 2 of 4 · Body & Training";
  }

  return (
    <View
      style={[
        styles.progressContainer,
        { backgroundColor: colors.background, borderBottomColor: colors.borderSubtle },
      ]}
    >
      <View style={styles.progressLabelRow}>
        <AppText style={[styles.stepBadge, { color: colors.primaryText }]}>
          {stepLabel}
        </AppText>
        <AppText style={[styles.percentText, { color: colors.textMuted }]}>
          {progressPercent}%
        </AppText>
      </View>
      <View style={[styles.track, { backgroundColor: colors.surfaceSubtle }]}>
        <View
          style={[
            styles.fill,
            { width: `${progressPercent}%`, backgroundColor: colors.primary },
          ]}
        />
      </View>
    </View>
  );
}

function OnboardingShell() {
  const { colors } = useTheme();
  const { hideStepBar } = useOnboarding();
  const pathname = usePathname();
  const isTasteProfile = pathname.includes("taste-profile");
  const hideProgressBar = isTasteProfile || pathname.includes("permissions") || hideStepBar;

  return (
    <SafeAreaView
      edges={isTasteProfile ? [] : ["top"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      {!hideProgressBar && <ProgressBar />}
      <View style={[styles.stackContainer, { backgroundColor: colors.background }]}>
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "slide_from_right",
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="metrics" />
          <Stack.Screen name="dietary" />
          <Stack.Screen name="targets" />
          <Stack.Screen name="taste-profile" />
          <Stack.Screen name="permissions" />
        </Stack>
      </View>
    </SafeAreaView>
  );
}

export default function OnboardingLayout() {
  return (
    <OnboardingProvider>
      <OnboardingShell />
    </OnboardingProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  progressContainer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 14, borderBottomWidth: 1 },
  progressLabelRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 },
  stepBadge: { flex: 1, flexShrink: 1, fontFamily: FONT_FAMILY.extrabold, fontSize: 12, letterSpacing: 0.2 },
  percentText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 3 },
  stackContainer: { flex: 1 },
});
