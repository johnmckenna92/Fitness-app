import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "./AppText";

interface ScreenHeaderProps {
  title: string;
  onBack?: () => void;
  rightElement?: React.ReactNode;
}

export function ScreenHeader({ title, onBack, rightElement }: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)" as any);
    }
  };

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + 8,
          backgroundColor: colors.background,
          borderBottomColor: colors.borderSubtle,
        },
      ]}
    >
      <TouchableOpacity
        onPress={handleBack}
        accessibilityLabel="Back"
        accessibilityRole="button"
        activeOpacity={0.75}
        style={[
          styles.iconBtn,
          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
        ]}
      >
        <Ionicons name="arrow-back" size={18} color={colors.text} />
      </TouchableOpacity>
      <AppText style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
        {title}
      </AppText>
      <View style={styles.rightWrap}>{rightElement ?? <View style={styles.spacer} />}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
  },
  rightWrap: {
    minWidth: 38,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  spacer: {
    width: 38,
    height: 38,
  },
});
