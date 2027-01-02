import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import {
  fetchPlayProProduct,
  openPlaySubscriptionManagement,
  purchasePlayProSubscription,
  restorePlayPurchases,
} from "../services/playBillingService";
import { formatTrialExpiryUk } from "../utils/entitlements";

interface TierPlan {
  id: "free" | "pro";
  name: string;
  badge?: string;
  price: string;
  period: string;
  description: string;
  features: string[];
  highlight?: boolean;
}

const FEATURE_HIGHLIGHT_MAP: Record<string, string> = {
  flex_reserve: "Pro unlocks Weekly Flex Reserve so you can bank weekday calories for weekend Stacks.",
  fit_limits: "Pro unlocks Fit My Limits to trim any Stack automatically to your macro budget.",
  stack_planner: "Pro unlocks adding custom Stacks to your Weekly Planner, Shopping List, and Share Card.",
  saved_stacks: "Pro unlocks unlimited Saved Stacks beyond your 1 free saved Stack.",
  voice_recipe: "Pro unlocks Voice Recipe Creator for hands-free ingredient and step dictation.",
  supercharge: "Pro unlocks Recipe Supercharge to boost protein while keeping calories steady.",
  cooking_mode: "Pro unlocks hands-free Cook Mode with voice step playback.",
  shopping_list: "Pro unlocks unlimited weekly meal plans and shopping list recipe additions.",
  meal_planner: "Pro unlocks Weekly Planner Auto-Fill and instant meal swaps.",
};

const CANONICAL_TIERS: TierPlan[] = [
  {
    id: "free",
    name: "Free",
    price: "£0",
    period: "forever",
    description: "Everything you need to track macros, weight, workouts, and progress every day.",
    features: [
      "Macro tracking and barcode scanning",
      "Manual weekly training days",
      "Weekly and monthly progress reviews",
      "2 weekly shopping list recipe additions",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    badge: "FULL ACCESS",
    price: "£9.99",
    period: "mo",
    description: "Full access to smart meal planning, adaptive targets, recipe tools, and MacroStack Coach.",
    features: [
      "Unlimited weekly meal plans and shopping lists",
      "Full Build Your Stack (Fit My Limits, Flex Reserve, unlimited saves)",
      "Fix My Meal and 24/7 MacroStack Coach",
      "Automatic training-day and activity target scaling",
      "Label scanner, voice recipe creator, and Recipe Supercharge",
      "Hands-free Cook Mode and 7-day rolling weight trends",
    ],
    highlight: true,
  },
];

export default function SubscriptionScreen() {
  const router = useRouter();
  const { feature } = useLocalSearchParams<{ feature?: string }>();
  const insets = useSafeAreaInsets();
  const { refreshProfile, profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked, tier: currentTier, isTrial, trialEndsAt } = useEntitlements();
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineSuccess, setInlineSuccess] = useState<string | null>(null);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [storePrice, setStorePrice] = useState<string>("£9.99");
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    if (inlineError || inlineSuccess) {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
  }, [inlineError, inlineSuccess]);

  useEffect(() => {
    if (Platform.OS !== "android" || isActiveTrainerLinked) return;
    let active = true;
    fetchPlayProProduct().then((info) => {
      if (active && info?.localizedPrice) {
        setStorePrice(info.localizedPrice);
      }
    });
    return () => {
      active = false;
    };
  }, [isActiveTrainerLinked]);

  const handleClose = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)" as any);
  };

  const handleUpgrade = async () => {
    if (isActiveTrainerLinked || isPurchasing) return;
    setInlineError(null);
    setInlineSuccess(null);
    if (Platform.OS !== "android") {
      setInlineError("In-app upgrades on this platform are managed via your App Store account.");
      return;
    }

    setIsPurchasing(true);
    try {
      const result = await purchasePlayProSubscription();
      if (result.ok) {
        await refreshProfile();
        triggerSaveTick();
        setInlineSuccess("Your MacroStack Pro membership is now active.");
      } else if (!result.cancelled && result.message) {
        setInlineError(result.message);
      }
    } finally {
      setIsPurchasing(false);
    }
  };

  const handleRestore = async () => {
    if (isActiveTrainerLinked || isRestoring) return;
    setInlineError(null);
    setInlineSuccess(null);
    setIsRestoring(true);
    try {
      const result = await restorePlayPurchases();
      if (result.ok) {
        await refreshProfile();
        triggerSaveTick();
        setInlineSuccess("Your Pro subscription has been restored.");
      } else if (result.message) {
        setInlineError(result.message);
      }
    } finally {
      setIsRestoring(false);
    }
  };

  const formattedTrialExpiry = formatTrialExpiryUk(trialEndsAt);
  const featureHighlightText =
    typeof feature === "string" && FEATURE_HIGHLIGHT_MAP[feature]
      ? FEATURE_HIGHLIGHT_MAP[feature]
      : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <View style={styles.headerSpacer} />
        <Text style={[styles.headerTitle, { color: colors.text }]}>Subscription Tiers</Text>
        <TouchableOpacity onPress={handleClose} style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]} activeOpacity={0.75} accessibilityLabel="Close">
          <Ionicons name="close" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(insets.bottom, 24) + 32 }]}
      >
        {featureHighlightText && !isActiveTrainerLinked && currentTier !== "pro" && (
          <View
            style={[
              styles.inlineErrorBanner,
              { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
            ]}
          >
            <Ionicons name="sparkles-outline" size={17} color={colors.primaryText} style={{ marginTop: 1 }} />
            <Text style={[styles.inlineErrorText, { color: colors.text }]}>{featureHighlightText}</Text>
          </View>
        )}
        {inlineSuccess && (
          <View
            style={[
              styles.inlineErrorBanner,
              { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
            ]}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.primaryText} style={{ marginTop: 1 }} />
            <Text style={[styles.inlineErrorText, { color: colors.text }]}>{inlineSuccess}</Text>
            <TouchableOpacity
              onPress={() => setInlineSuccess(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Dismiss notice"
            >
              <Ionicons name="close" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}
        {inlineError && (
          <View
            style={[
              styles.inlineErrorBanner,
              { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
            ]}
          >
            <Ionicons name="alert-circle-outline" size={18} color={colors.destructive} style={{ marginTop: 1 }} />
            <Text style={[styles.inlineErrorText, { color: colors.text }]}>{inlineError}</Text>
            <TouchableOpacity
              onPress={() => setInlineError(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Dismiss error"
            >
              <Ionicons name="close" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}
        <View style={styles.hero}>
          <View style={[styles.pill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary }]}>
            <Ionicons name="flash" size={13} color={colors.primaryText} />
            <Text style={[styles.pillText, { color: colors.primaryText }]}>MEMBERSHIP PLANS</Text>
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Choose Your Plan</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Unlock adaptive targets, hands-free cooking, smart meal tools, and unlimited planning.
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
              const isCurrent = currentTier === tierItem.id;
              const isHighlighted = Boolean(tierItem.highlight);
              const showTrialStatus = isCurrent && tierItem.id === "pro" && isTrial;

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
                    <View style={[styles.tierBadge, { backgroundColor: colors.primary }]}>
                      <Text style={[styles.tierBadgeText, { color: colors.onPrimary }]}>{tierItem.badge}</Text>
                    </View>
                  )}
                  <View style={styles.cardHeader}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={[styles.tierName, { color: colors.text }]}>{tierItem.name}</Text>
                      <Text style={[styles.tierDescription, { color: colors.textSecondary }]}>{tierItem.description}</Text>
                    </View>
                    <View style={styles.priceContainer}>
                      <Text style={[styles.priceAmount, { color: colors.text }]}>
                        {tierItem.id === "pro" ? storePrice : tierItem.price}
                      </Text>
                      <Text style={[styles.pricePeriod, { color: colors.textMuted }]}>/ {tierItem.period}</Text>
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
                    <View style={{ gap: 10 }}>
                      <View style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                        <Ionicons name="checkmark-circle" size={17} color={colors.primaryText} style={{ marginRight: 6 }} />
                        <Text style={[styles.statusBtnText, { color: colors.textSecondary }]}>
                          {showTrialStatus
                            ? `Pro (Trial)${formattedTrialExpiry ? ` · Ends ${formattedTrialExpiry}` : ""}`
                            : "Current Plan"}
                        </Text>
                      </View>
                      {tierItem.id === "pro" && Platform.OS === "android" && (profile as any)?.billing_provider === "google_play" && (
                        <TouchableOpacity
                          style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                          onPress={() => void openPlaySubscriptionManagement()}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.statusBtnText, { color: colors.primaryText }]}>
                            Manage Subscription in Google Play
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : tierItem.id === "free" ? (
                    <View style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                      <Text style={[styles.statusBtnText, { color: colors.textMuted }]}>Base Plan</Text>
                    </View>
                  ) : (
                    <View style={{ gap: 10 }}>
                      {inlineError && (
                        <View
                          style={[
                            styles.inlineErrorBanner,
                            { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
                          ]}
                        >
                          <Ionicons name="alert-circle-outline" size={18} color={colors.destructive} style={{ marginTop: 1 }} />
                          <Text style={[styles.inlineErrorText, { color: colors.text }]}>{inlineError}</Text>
                        </View>
                      )}
                      <TouchableOpacity
                        style={[
                          styles.actionBtn,
                          { backgroundColor: isDark ? colors.primary : colors.primaryDark },
                          isPurchasing && styles.btnDisabled,
                        ]}
                        onPress={handleUpgrade}
                        disabled={isPurchasing || isRestoring}
                        activeOpacity={0.85}
                      >
                        {isPurchasing ? (
                          <ActivityIndicator size="small" color={isDark ? colors.background : colors.surface} />
                        ) : (
                          <Text style={[styles.actionBtnText, { color: isDark ? colors.background : colors.surface }]}>
                            Unlock Pro ({storePrice}/mo)
                          </Text>
                        )}
                      </TouchableOpacity>
                      {Platform.OS === "android" && (
                        <TouchableOpacity
                          style={[styles.statusBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                          onPress={handleRestore}
                          disabled={isPurchasing || isRestoring}
                          activeOpacity={0.8}
                        >
                          {isRestoring ? (
                            <ActivityIndicator size="small" color={colors.textSecondary} />
                          ) : (
                            <Text style={[styles.statusBtnText, { color: colors.textSecondary }]}>
                              Restore Purchases
                            </Text>
                          )}
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}

        <Text style={[styles.disclaimer, { color: colors.textMuted }]}>
          Cancel anytime in Google Play. Access starts immediately.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  headerSpacer: { width: 38 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  inlineErrorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  inlineErrorText: {
    flex: 1,
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
    lineHeight: 18,
  },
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
  tierBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  tierName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20, marginBottom: 2 },
  tierDescription: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  priceContainer: { alignItems: "flex-end" },
  priceAmount: { fontFamily: FONT_FAMILY.extrabold, fontSize: 24, fontVariant: ["tabular-nums"] },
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
