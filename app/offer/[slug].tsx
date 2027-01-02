import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CheckCircle2, Clock, ShieldCheck, Tag } from "lucide-react-native";
import { AppText } from "../../components/ui/AppText";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { ToolUnavailableView } from "../../components/ui/ToolUnavailableView";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { supabase } from "../../lib/supabase";

type OfferStatus = "eligible" | "already_claimed" | "sold_out" | "expired" | "ineligible";
type OfferReason =
  | "coach_linked"
  | "not_found"
  | "restricted"
  | "already_pro"
  | "active_trial"
  | "cooldown"
  | "draft"
  | "expired"
  | "already_redeemed";

interface OfferStatusPayload {
  status: OfferStatus;
  reason?: OfferReason;
  title?: string;
  headline?: string;
  body?: string;
  trial_days?: number;
  ends_at?: string;
  redeemed_trial_ends_at?: string;
}

export default function PromoOfferScreen() {
  const { slug } = useLocalSearchParams<{ slug?: string }>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { refreshProfile } = useAuth();
  const { isActiveTrainerLinked } = useEntitlements();
  const { isOffline } = useNetworkStatus();

  const cleanSlug = typeof slug === "string" ? slug.trim().toLowerCase() : "";

  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [offer, setOffer] = useState<OfferStatusPayload | null>(null);
  const [claimedEndsAt, setClaimedEndsAt] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (isActiveTrainerLinked) {
      Promise.resolve().then(() => {
        if (!active) return;
        setOffer({ status: "ineligible", reason: "coach_linked" });
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }
    if (!cleanSlug) {
      Promise.resolve().then(() => {
        if (!active) return;
        setOffer({ status: "ineligible", reason: "not_found" });
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }
    if (isOffline) {
      Promise.resolve().then(() => {
        if (!active) return;
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }

    (async () => {
      try {
        const { data, error } = await (supabase.rpc as any)("get_promo_offer_status", {
          p_slug: cleanSlug,
        });
        if (!active) return;
        if (error || !data) {
          setOffer({ status: "ineligible", reason: "not_found" });
        } else {
          setOffer(data as OfferStatusPayload);
        }
      } catch {
        if (active) {
          setInlineError("Unable to load offer details right now. Please try again.");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [cleanSlug, isActiveTrainerLinked, isOffline]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)" as any);
    }
  };

  const handleClaim = async () => {
    if (!cleanSlug || claiming || isOffline || isActiveTrainerLinked) return;
    setClaiming(true);
    setInlineError(null);
    try {
      const { data, error } = await (supabase.rpc as any)("redeem_promo_offer", {
        p_slug: cleanSlug,
      });
      if (error) {
        setInlineError("Could not claim this offer right now. Please try again.");
        return;
      }
      const res = (data ?? {}) as { success?: boolean; code?: OfferStatus; trial_ends_at?: string };
      if (!res.success) {
        setOffer((prev) => ({
          ...(prev ?? {}),
          status: res.code ?? "ineligible",
        }));
        return;
      }

      setClaimedEndsAt(res.trial_ends_at ?? null);
      await refreshProfile();
      triggerSaveTick();
      setOffer((prev) => ({
        ...(prev ?? {}),
        status: "already_claimed",
        redeemed_trial_ends_at: res.trial_ends_at,
      }));
    } catch {
      setInlineError("Could not claim this offer right now. Please try again.");
    } finally {
      setClaiming(false);
    }
  };

  if (isActiveTrainerLinked || (!loading && offer?.reason === "coach_linked")) {
    return <ToolUnavailableView title="Offer" />;
  }

  const unavailableBody = (() => {
    if (offer?.status === "sold_out") {
      return "All spaces for this offer have now been claimed.";
    }
    if (offer?.reason === "already_pro" || offer?.reason === "active_trial") {
      return "You already have Pro access on this account.";
    }
    if (
      offer?.reason === "not_found" ||
      offer?.reason === "restricted" ||
      offer?.reason === "cooldown" ||
      offer?.status === "ineligible"
    ) {
      return "This offer is not available for your account.";
    }
    return "This offer has ended or is no longer active.";
  })();

  const trialDays = offer?.trial_days ?? 14;
  const effectiveClaimEnd = claimedEndsAt ?? offer?.redeemed_trial_ends_at ?? null;
  const formattedClaimEnd = effectiveClaimEnd
    ? new Date(effectiveClaimEnd).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Offer" onBack={handleBack} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        {isOffline && <OfflineNoticeBanner />}

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : offer?.status === "eligible" ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.badgeRow, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <Tag size={14} color={colors.primaryText} />
              <AppText style={[styles.badgeText, { color: colors.primaryText }]}>
                {trialDays} Days of MacroStack Pro · Free
              </AppText>
            </View>

            <AppText style={[styles.title, { color: colors.text }]}>
              {offer.title || `${trialDays} Days of MacroStack Pro`}
            </AppText>
            <AppText style={[styles.headline, { color: colors.textSecondary }]}>
              {offer.headline}
            </AppText>
            {offer.body ? (
              <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
                {offer.body}
              </AppText>
            ) : null}

            <View style={[styles.disclosureBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <ShieldCheck size={16} color={colors.primaryText} />
              <AppText style={[styles.disclosureText, { color: colors.textSecondary }]}>
                No payment card required. Your account automatically returns to Free when the trial ends and all your saved data stays intact.
              </AppText>
            </View>

            {inlineError ? (
              <AppText style={[styles.errorText, { color: colors.destructive }]}>{inlineError}</AppText>
            ) : null}

            <TouchableOpacity
              onPress={() => void handleClaim()}
              disabled={claiming || isOffline}
              activeOpacity={0.8}
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primary },
                (claiming || isOffline) && { opacity: 0.5 },
              ]}
            >
              {claiming ? (
                <ActivityIndicator color={colors.onPrimary} />
              ) : (
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Claim Offer
                </AppText>
              )}
            </TouchableOpacity>
          </View>
        ) : offer?.status === "already_claimed" ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.iconBox, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <CheckCircle2 size={24} color={colors.primaryText} />
            </View>
            <AppText style={[styles.title, { color: colors.text }]}>Offer Active</AppText>
            <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
              {formattedClaimEnd
                ? `Your ${trialDays}-day MacroStack Pro trial is active until ${formattedClaimEnd}.`
                : `Your ${trialDays}-day MacroStack Pro trial is active on your account.`}
            </AppText>
            <TouchableOpacity
              onPress={() => router.replace("/profile/features-guide" as any)}
              activeOpacity={0.8}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                Explore Pro
              </AppText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.replace("/(tabs)" as any)}
              activeOpacity={0.8}
              style={[styles.secondaryBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <AppText style={[styles.secondaryBtnText, { color: colors.text }]}>
                Back to Dashboard
              </AppText>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.iconBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Clock size={22} color={colors.textSecondary} />
            </View>
            <AppText style={[styles.title, { color: colors.text }]}>
              {offer?.status === "sold_out" ? "Offer Fully Claimed" : "Offer Unavailable"}
            </AppText>
            <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
              {unavailableBody}
            </AppText>
            <TouchableOpacity
              onPress={() => router.replace("/(tabs)" as any)}
              activeOpacity={0.8}
              style={[styles.secondaryBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <AppText style={[styles.secondaryBtnText, { color: colors.text }]}>
                Back to Dashboard
              </AppText>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, flexGrow: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 80 },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 14,
  },
  badgeRow: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, lineHeight: 28 },
  headline: { fontFamily: FONT_FAMILY.semibold, fontSize: 15, lineHeight: 22 },
  bodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 21, fontVariant: ["tabular-nums"] },
  disclosureBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  disclosureText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 18 },
  errorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  primaryBtn: {
    height: 50,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  primaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  secondaryBtn: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
});
