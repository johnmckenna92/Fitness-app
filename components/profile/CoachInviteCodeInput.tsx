import React from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";

export function normaliseCoachInviteSuffix(raw: string): string {
  return raw
    .trim()
    .replace(/^MS-?/i, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 12);
}

export function formatFullCoachInviteCode(rawOrSuffix: string): string {
  const clean = normaliseCoachInviteSuffix(rawOrSuffix);
  return clean ? `MS-${clean}` : "";
}

interface CoachInviteCodeInputProps {
  value: string;
  onChangeSuffix: (nextSuffix: string) => void;
  hasError?: boolean;
  editable?: boolean;
  placeholder?: string;
}

export function CoachInviteCodeInput({
  value,
  onChangeSuffix,
  hasError = false,
  editable = true,
  placeholder = "AB12CD34",
}: CoachInviteCodeInputProps) {
  const { colors } = useTheme();

  return (
    <View
      style={[
        styles.lockedInputContainer,
        {
          backgroundColor: colors.inputBg,
          borderColor: hasError ? colors.destructive : colors.inputBorder,
          opacity: editable ? 1 : 0.65,
        },
      ]}
    >
      <View
        style={[
          styles.prefixBadge,
          {
            backgroundColor: colors.primarySoft,
            borderRightColor: colors.borderSubtle,
          },
        ]}
      >
        <AppText style={[styles.prefixText, { color: colors.primaryText }]}>MS-</AppText>
      </View>
      <TextInput
        style={[styles.lockedInput, { color: colors.text }]}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        value={normaliseCoachInviteSuffix(value)}
        onChangeText={(text) => onChangeSuffix(normaliseCoachInviteSuffix(text))}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={24}
        editable={editable}
        accessibilityLabel="Coach invite code suffix"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  lockedInputContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 50,
    overflow: "hidden",
  },
  prefixBadge: {
    paddingHorizontal: 14,
    alignSelf: "stretch",
    justifyContent: "center",
    alignItems: "center",
    borderRightWidth: 1,
  },
  prefixText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  lockedInput: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 14,
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    letterSpacing: 1.2,
  },
});
