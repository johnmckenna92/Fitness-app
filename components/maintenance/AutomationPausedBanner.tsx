import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";

interface AutomationPausedBannerProps {
  message?: string;
}

export function AutomationPausedBanner({ message }: AutomationPausedBannerProps) {
  const { colors } = useTheme();

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.warning,
        },
      ]}
    >
      <Ionicons name="pause-circle-outline" size={18} color={colors.warning} />
      <View style={styles.textWrap}>
        <AppText style={[styles.title, { color: colors.text }]}>
          Smart Features Temporarily Paused
        </AppText>
        <AppText style={[styles.body, { color: colors.textSecondary }]}>
          {message ||
            "Smart features are temporarily paused for maintenance. Core food logging, Meal Planner, Shopping List, and Coach Hub remain available."}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
});
