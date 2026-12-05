import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";

export default function AccountSuspendedScreen() {
  const { profile, signOut } = useAuth();
  const { colors } = useTheme();

  const reason =
    profile?.banned_reason?.trim() ||
    "Your account has been suspended due to a violation of MacroStack community and platform guidelines.";

  const handleSignOut = async () => {
    await signOut();
    router.replace("/(auth)/login");
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.content}>
        <View style={[styles.iconCircle, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}>
          <Ionicons name="ban-outline" size={40} color={colors.destructive} />
        </View>
        <Text style={[styles.title, { color: colors.text }]}>Account Suspended</Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Access to MacroStack is currently restricted for this account.
        </Text>

        <View style={[styles.reasonCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[styles.reasonLabel, { color: colors.textMuted }]}>REASON</Text>
          <Text style={[styles.reasonText, { color: colors.text }]}>{reason}</Text>
        </View>

        <TouchableOpacity
          style={[styles.signOutBtn, { backgroundColor: colors.destructive }]}
          onPress={handleSignOut}
          activeOpacity={0.85}
        >
          <Ionicons name="log-out-outline" size={18} color="#ffffff" />
          <Text style={styles.signOutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    gap: 14,
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 24,
    textAlign: "center",
  },
  subtitle: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 320,
  },
  reasonCard: {
    width: "100%",
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 6,
    marginTop: 6,
  },
  reasonLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  reasonText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
    lineHeight: 20,
  },
  signOutBtn: {
    width: "100%",
    height: 52,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 10,
  },
  signOutText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    color: "#ffffff",
  },
});
