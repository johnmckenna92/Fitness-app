import { PauseCircle } from "lucide-react-native";
import React from "react";
import { StyleSheet, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";

export function PausedCoachingBanner() {
  const { profile } = useAuth();
  const { colors } = useTheme();

  const isPausedCoachClient = Boolean(
    profile?.trainer_id && profile?.client_state === "frozen"
  );

  if (!isPausedCoachClient) {
    return null;
  }

  return (
    <View
      accessibilityRole="text"
      style={[
        styles.banner,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.warning,
        },
      ]}
    >
      <View style={styles.leftRow}>
        <PauseCircle size={18} color={colors.warning} style={styles.icon} />
        <View style={styles.textWrap}>
          <AppText style={[styles.title, { color: colors.text }]}>
            Coaching Paused
          </AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            Your coach has paused coaching tools and check-ins. Your personal food and weight logs remain available. Contact your coach to resume.
          </AppText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  leftRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  icon: {
    marginTop: 1,
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12.5,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
});
