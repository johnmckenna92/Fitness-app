import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Lock } from "lucide-react-native";
import { useTheme } from "../../ctx/ThemeContext";
import { FONT_FAMILY } from "../../constants/Typography";
import { AppText } from "./AppText";
import { ScreenHeader } from "./ScreenHeader";

interface ToolUnavailableViewProps {
  title: string;
}

export function ToolUnavailableView({ title }: ToolUnavailableViewProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)" as any);
    }
  };

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.background, paddingTop: insets.top },
      ]}
    >
      <ScreenHeader title={title} onBack={handleBack} />

      <View style={styles.body}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
            },
          ]}
        >
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.cardBorder,
              },
            ]}
          >
            <Lock size={22} color={colors.textSecondary} />
          </View>
          <AppText style={[styles.heading, { color: colors.text }]}>
            Tool Not Enabled
          </AppText>
          <AppText style={[styles.message, { color: colors.textSecondary }]}>
            This tool is not currently enabled on your account.
          </AppText>
          <TouchableOpacity
            onPress={handleBack}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={[styles.backBtn, { backgroundColor: colors.primary }]}
          >
            <AppText style={[styles.backBtnText, { color: colors.onPrimary }]}>
              Back
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  body: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  heading: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 17,
    textAlign: "center",
  },
  message: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginBottom: 8,
  },
  backBtn: {
    minWidth: 140,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  backBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
});
