import React from "react";
import { StyleSheet, View } from "react-native";
import { WifiOff } from "lucide-react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";

interface OfflineNoticeBannerProps {
  title?: string;
  message?: string;
}

export function OfflineNoticeBanner({
  title = "You're offline",
  message = "Connect to the internet to use this feature. Your draft is kept safely below.",
}: OfflineNoticeBannerProps) {
  const { colors } = useTheme();

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.borderSubtle,
        },
      ]}
    >
      <WifiOff size={17} color={colors.textSecondary} style={styles.icon} />
      <View style={styles.textWrap}>
        <AppText style={[styles.title, { color: colors.text }]}>{title}</AppText>
        <AppText style={[styles.body, { color: colors.textSecondary }]}>{message}</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
  },
  icon: {
    marginTop: 2,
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
