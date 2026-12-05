import React, { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { upgradeSubscriptionTier } from "../services/subscriptionService";

interface TierPlan {
  id: "free" | "pro" | "athlete";
  name: string;
  badge?: string;
  price: string;
  period: string;
  description: string;
  features: string[];
  highlight?: boolean;
}

const CANONICAL_TIERS: TierPlan[] = [
  {
    id: "free",
    name: "Free",
    price: "£0",
    period: "forever",
    description: "Essential foundation for daily nutrition and fitness tracking.",
    features: [
      "Macro Tracking & Barcode Scanning",
      "Manual Weekly Training Days",
      "Weekly Review Summary",
      "2 Weekly Shopping List Recipe Additions",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    badge: "MOST POPULAR",
    price: "£9.99",
    period: "per month",
    description: "Adaptive training blueprints, smart scanning, and coaching tools.",
    features: [
      "5 Daily Discovery Swipes & 15 Weekly Recipes",
      "Adaptive Training Blueprint",
      "Smart Label & Plan Scanner",
      "Web Recipe URL Importer",
      "Hands-Free Cooking Mode & Intelligent Coach Chat",
      "Full Weekly Review Trend Graphs",
    ],
    highlight: true,
  },
  {
    id: "athlete",
    name: "Athlete",
    badge: "MAX PERFORMANCE",
    price: "£19.99",
    period: "per month",
    description: "Dynamic 7-day rolling scaling & precision analytics.",
    features: [
      "Everything in Pro Tier",
      "20 Daily Discovery Swipes & Unlimited Recipes",
      "Dynamic Activity Level (7-Day Rolling Scaling)",
      "Deep Analytics & Grocery Insights",
    ],
  },
];

export default function SubscriptionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session, profile, refreshProfile, checkProStatus } = useAuth();
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked, tier: currentTier } = useEntitlements();
  const [loadingTier, setLoadingTier] = useState<"pro" | "athlete" | null>(null);

  const handleClose = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)" as any);
  };

  const handleUpgrade = async (targetTier: "pro" | "athlete") => {
    if (!session?.user?.id) {
      Toast.show({ type: "error", text1: "Authentication Required", text2: "Please log in to upgrade your subscription." });
      return;
    }
    try {
      setLoadingTier(targetTier);
      const res = await upgradeSubscriptionTier(session.user.id, targetTier);
      if (!res.success) throw new Error(res.error || "Unable to complete upgrade.");
      await Promise.all([checkProStatus(session.user.id), refreshProfile()]);
      triggerSaveTick();
      handleClose();
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Upgrade Failed", text2: err?.message || "An error occurred while upgrading. Please try again." });
    } finally {
      setLoadingTier(null);
    }
  };

  const resolvedTier = ((profile as any)?.subscription_tier || profile?.subscription_status || currentTier || "free").toLowerCase();

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity onPress={handleClose} style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]} activeOpacity={0.75} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Subscription Tiers</Text>
        <TouchableOpacity onPress={handleClose} style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]} activeOpacity={0.75} accessibilityLabel="Close">
          <Ionicons name="close" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(insets.bottom, 20) + 16 }]}>
        <View style={styles.hero}>
          <View style={[styles.pill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary }]}>
            <Ionicons name="flash" size={13} color={colors.primaryText} />
            <Text style={[styles.pillText, { color: colors.primaryText }]}>MEMBERSHIP PLANS</Text>
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Choose Your Plan</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Unlock smart plan scanning, adaptive training blueprints, and coaching utilities.
          </Text>
        </View>
        {isActiveTrainerLinked ? (
          <View style={[styles.coachBox, { backgroundColor: colors.surface, borderColor: colors.primary }]}>
            <Ionicons name="shield-checkmark" size={24} color={colors.primaryText} />
            <Text style={[styles.coachTitle, { color: colors.text }]}>Coach-Managed Account</Text>
            <Text style={[styles.coachSub, { color: colors.textSecondary }]}>
              Your features and nutrition targets are managed through your assigned coach.
            </Text>
          </View>
        ) : (
          <View style={styles.tiersContainer}>
            {CANONICAL_TIERS.map((tierItem) => {
              const isCurrent =
                resolvedTier === tierItem.id ||
                (tierItem.id === "free" && !["pro", "athlete"].includes(resolvedTier));
              const isTierLoading = loadingTier === tierItem.id;
              const isHighlighted = Boolean(tierItem.highlight);

              return (
                <View
                  key={tierItem.id}
                  style={[
                    styles.tierCard,
                    { backgroundColor: colors.card, borderColor: isHighlighted ? colors.primary : colors.cardBorder },
                    isHighlighted && styles.highlightedCard,
                  ]}
                >
                  {tierItem.badge && (
                    <View style={[styles.tierBadge, { backgroundColor: tierItem.id === "athlete" ? colors.primaryDark : colors.primary }]}>
                      <Text style={styles.tierBadgeText}>{tierItem.badge}</Text>
                    </View>
                  )}
                  <View style={styles.cardHeader}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={[styles.tierName, { color: colors.text }]}>{tierItem.name}</Text>
                      <Text style={[styles.tierDescription, { color: colors.textSecondary }]}>{tierItem.description}</Text>
                    </View>
                    <View style={styles.priceContainer}>
                      <Text style={[styles.priceAmount, { color: colors.text }]}>{tierItem.price}</Text>
                      <Text style={[styles.pricePeriod, { color: colors.textMuted }]}>/{tierItem.period}</Text>
                    </View>
                  </View>
                  <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
                  <View style={styles.featureList}>
                    {tierItem.features.map((feature, idx) => (
                      <View key={idx} style={styles.featureRow}>
                        <View style={[styles.checkBubble, { backgroundColor: colors.surfaceSubtle }]}>
                          <Ionicons name="checkmark" size={14} color={tierItem.id === "free" ? colors.textMuted : colors.primaryText} />
                        </View>
                        <Text style={[styles.featureText, { color: colors.text }]}>{feature}</Text>
                      </View>
                    ))}
                  </View>
                  {isCurrent ? (
                    <View style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                      <Ionicons name="checkmark-circle" size={17} color={colors.primaryText} style={{ marginRight: 6 }} />
                      <Text style={[styles.statusBtnText, { color: colors.textSecondary }]}>Current Plan</Text>
                    </View>
                  ) : tierItem.id === "free" ? (
                    <View style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                      <Text style={[styles.statusBtnText, { color: colors.textMuted }]}>Base Plan</Text>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: isDark ? colors.primary : colors.primaryDark }, isTierLoading && styles.btnDisabled]}
                      onPress={() => handleUpgrade(tierItem.id as "pro" | "athlete")}
                      disabled={Boolean(loadingTier)}
                      activeOpacity={0.85}
                    >
                      {isTierLoading ? (
                        <ActivityIndicator size="small" color={isDark ? colors.background : colors.surface} />
                      ) : (
                        <Text style={[styles.actionBtnText, { color: isDark ? colors.background : colors.surface }]}>
                          Upgrade to {tierItem.name} — {tierItem.price}/mo
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </View>
        )}

        <Text style={[styles.disclaimer, { color: colors.textMuted }]}>
          Cancel anytime. Instant access to upgraded capabilities.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, letterSpacing: -0.2 },
  scrollBody: { paddingHorizontal: 20, paddingTop: 20 },
  hero: { alignItems: "center", marginBottom: 20 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20, borderWidth: 1, marginBottom: 10 },
  pillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 25, textAlign: "center", marginBottom: 6 },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlign: "center", lineHeight: 20, maxWidth: 320 },
  coachBox: { borderRadius: 20, borderWidth: 1.5, padding: 24, alignItems: "center", gap: 8, marginBottom: 20 },
  coachTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  coachSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  tiersContainer: { gap: 16, marginBottom: 18 },
  tierCard: { borderRadius: 20, borderWidth: 1, padding: 20, position: "relative" },
  highlightedCard: { borderWidth: 2 },
  tierBadge: { position: "absolute", top: -10, right: 16, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8 },
  tierBadgeText: { color: "#0a0a0a", fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  tierName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20, marginBottom: 2 },
  tierDescription: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  priceContainer: { alignItems: "flex-end" },
  priceAmount: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24 },
  pricePeriod: { fontFamily: FONT_FAMILY.semibold, fontSize: 11 },
  divider: { height: 1, marginVertical: 14 },
  featureList: { gap: 9, marginBottom: 16 },
  featureRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  checkBubble: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  featureText: { fontFamily: FONT_FAMILY.medium, fontSize: 13, flex: 1 },
  actionBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  btnDisabled: { opacity: 0.7 },
  actionBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  statusBtn: { height: 44, borderRadius: 14, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  statusBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  disclaimer: { fontFamily: FONT_FAMILY.regular, fontSize: 12, textAlign: "center" },
});
