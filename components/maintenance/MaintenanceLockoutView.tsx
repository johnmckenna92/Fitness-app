import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";
import { MacroStackLogo } from "../ui/MacroStackLogo";

interface MaintenanceLockoutViewProps {
  message?: string;
  endsAt?: string | null;
  checking?: boolean;
  onCheckAgain: () => void;
}

function formatUkTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function MaintenanceLockoutView({
  message,
  endsAt,
  checking = false,
  onCheckAgain,
}: MaintenanceLockoutViewProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const formattedEnd = formatUkTime(endsAt);

  const displayMessage =
    message && message.trim().length > 0
      ? message.trim()
      : "MacroStack is currently undergoing scheduled maintenance to keep your data safe and reliable.";

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
        },
      ]}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View
          style={[
            styles.iconCircle,
            { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
          ]}
        >
          <Ionicons name="construct-outline" size={28} color={colors.primaryText} />
        </View>

        <View style={{ marginBottom: 4 }}>
          <MacroStackLogo variant="wordmark" size="sm" />
        </View>
        <AppText style={[styles.title, { color: colors.text }]}>
          Scheduled Maintenance
        </AppText>
        <AppText style={[styles.body, { color: colors.textSecondary }]}>
          {displayMessage}
        </AppText>

        {formattedEnd ? (
          <View
            style={[
              styles.returnBox,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <AppText style={[styles.returnLabel, { color: colors.textSecondary }]}>
              Estimated return:{" "}
              <AppText style={[styles.returnValue, { color: colors.text }]}>
                {formattedEnd} UK
              </AppText>
            </AppText>
          </View>
        ) : null}

        <TouchableOpacity
          style={[
            styles.checkBtn,
            { backgroundColor: colors.primary },
            checking && { opacity: 0.65 },
          ]}
          onPress={onCheckAgain}
          disabled={checking}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Check Again"
        >
          {checking ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <>
              <Ionicons name="refresh" size={16} color={colors.onPrimary} />
              <AppText style={[styles.checkBtnText, { color: colors.onPrimary }]}>
                Check Again
              </AppText>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 1.2,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 22,
    textAlign: "center",
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  returnBox: {
    width: "100%",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    marginTop: 4,
  },
  returnLabel: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12.5,
  },
  returnValue: {
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
  },
  checkBtn: {
    width: "100%",
    height: 48,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 6,
  },
  checkBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
});
