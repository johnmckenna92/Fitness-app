import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";

export default function CookingModeBanner() {
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();
  const { colors, isDark } = useTheme();

  const isUnlocked = hasFeature("cooking_mode");

  // Trainer-Linked clients without add-on: hide completely
  if (isActiveTrainerLinked && !isUnlocked) {
    return null;
  }

  // Standalone Free users: locked card at bottom with PRO badge
  if (!isUnlocked) {
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push("/subscription" as any)}
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
          <View style={styles.headerRow}>
            <View style={styles.titleGroup}>
              <View
                style={[
                  styles.iconCircle,
                  { backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(22, 163, 74, 0.1)" },
                ]}
              >
                <Ionicons name="flame-outline" size={16} color={colors.primaryText} />
              </View>
              <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
                INTERACTIVE COOKING MODE
              </Text>
            </View>

            <View
              style={[
                styles.proBadge,
                {
                  backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(22, 163, 74, 0.1)",
                  borderColor: colors.primary,
                },
              ]}
            >
              <Ionicons name="lock-closed" size={10} color={colors.primaryText} />
              <Text style={[styles.proBadgeText, { color: colors.primaryText }]}>PRO</Text>
            </View>
          </View>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Hands-free step audio, ingredient timers, and awake display.
          </Text>

          <View
            style={[
              styles.ctaBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <Ionicons name="lock-open-outline" size={15} color={colors.primaryText} />
            <Text style={[styles.ctaBtnText, { color: colors.text }]}>
              Unlock with Pro
            </Text>
          </View>
        </TouchableOpacity>
    );
  }

  // Unlocked users: clean card with zero tier badge
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <View
            style={[
              styles.iconCircle,
              { backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(22, 163, 74, 0.1)" },
            ]}
          >
            <Ionicons name="restaurant-outline" size={16} color={colors.primaryText} />
          </View>
          <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
            INTERACTIVE COOKING MODE
          </Text>
        </View>
      </View>

      <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
        Hands-free step audio, ingredient timers, and awake display.
      </Text>

      <TouchableOpacity
        style={[
          styles.ctaBtn,
          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
        ]}
        onPress={() => router.push("/(tabs)/recipes" as any)}
        activeOpacity={0.8}
      >
        <Ionicons name="flame-outline" size={16} color={colors.primaryText} />
        <Text style={[styles.ctaBtnText, { color: colors.text }]}>
          Open Recipes
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 0.7,
  },
  proBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  proBadgeText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  subtitle: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  ctaBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  ctaBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
});

