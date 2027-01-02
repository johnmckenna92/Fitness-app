import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import { showAppAlert } from "../../components/CustomAlert";
import { validateHttpsCertUrl } from "../../components/profile/CoachBioModal";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { buildAvatarCacheKey } from "../../lib/storage";
import { supabase } from "../../lib/supabase";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";

export default function MyCoachScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ returnTo?: string | string[] }>();
  const returnTo = Array.isArray(params.returnTo) ? params.returnTo[0] : params.returnTo;
  const { profile, session, refreshProfile, resolvedTrainerAvatarUrl } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);

  const handleBack = () => {
    if (returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")) {
      router.replace(returnTo as any);
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/profile" as any);
    }
  };

  const trainer = Array.isArray(profile?.trainer) ? profile.trainer[0] : profile?.trainer;
  const avatarUri = resolvedTrainerAvatarUrl || trainer?.avatar_url || null;

  const handleUnlinkCoach = () => {
    setUnlinkError(null);
    showAppAlert(
      "Unlink from Coach",
      "Are you sure you want to sever your coaching relationship? You will return to self-guided nutrition targets.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: async () => {
            const userId = session?.user?.id;
            if (!userId) return;
            try {
              setIsUnlinking(true);
              const { error } = await (supabase as any).rpc("unlink_from_coach");
              if (error) throw error;
              await refreshProfile();
              triggerSaveTick();
              router.replace("/profile" as any);
            } catch (err: unknown) {
              setUnlinkError(sanitiseUserFacingError(err, "Could not unlink coach."));
            } finally {
              setIsUnlinking(false);
            }
          },
        },
      ]
    );
  };

  if (!isActiveTrainerLinked || !trainer) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHeader
          title="My Coach"
          onBack={handleBack}
        />
        <View style={[styles.emptyWrap, { backgroundColor: colors.background }]}>
          <Ionicons name="person-outline" size={38} color={colors.textMuted} />
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>No Active Coach Linked</AppText>
          <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
            Link with a coach using an invite code to view their bio, credentials, and protocol notes here.
          </AppText>
          <TouchableOpacity
            onPress={() => router.replace("/profile/link-coach" as any)}
            activeOpacity={0.85}
            style={[styles.linkCtaBtn, { backgroundColor: colors.primary }]}
          >
            <AppText style={[styles.linkCtaText, { color: colors.onPrimary }]}>Link a Coach</AppText>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const credentials: string[] = Array.isArray(trainer.credentials)
    ? trainer.credentials.filter((c: unknown): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  const certLinks: { label: string; url: string }[] = Array.isArray(trainer.certification_links)
    ? trainer.certification_links
        .map((item: any) => ({ label: item?.label?.trim() || "View Verification", url: validateHttpsCertUrl(item?.url) }))
        .filter((item: { label: string; url: string | null }): item is { label: string; url: string } => Boolean(item.url))
    : [];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="My Coach"
        onBack={handleBack}
      />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.heroCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          {avatarUri ? (
            <Image
              source={{
                uri: avatarUri,
                cacheKey: buildAvatarCacheKey(trainer.id || profile?.trainer_id, trainer.avatar_url),
              }}
              style={styles.avatar}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          ) : (
            <View style={[styles.avatar, { backgroundColor: colors.surfaceSubtle, alignItems: "center", justifyContent: "center" }]}>
              <AppText style={[styles.avatarInitial, { color: colors.primaryText }]}>
                {(trainer.full_name || "C").charAt(0).toUpperCase()}
              </AppText>
            </View>
          )}
          <AppText style={[styles.name, { color: colors.text }]}>{trainer.full_name || "Coach"}</AppText>
          <AppText style={[styles.coachingTitle, { color: colors.textSecondary }]}>
            {trainer.coaching_title?.trim() || "Personal Trainer"}
          </AppText>
          <TouchableOpacity
            onPress={() => router.push("/coach-hub" as any)}
            activeOpacity={0.85}
            style={[styles.hubBtn, { backgroundColor: colors.primary }]}
          >
            <Ionicons name="folder-open-outline" size={16} color={colors.onPrimary} />
            <AppText style={[styles.hubBtnText, { color: colors.onPrimary }]}>Open Coach Hub</AppText>
          </TouchableOpacity>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionEyebrow, { color: colors.primaryText }]}>COACH BIO</AppText>
          <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
            {trainer.trainer_bio?.trim() || "Your coach has not added a bio yet."}
          </AppText>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionEyebrow, { color: colors.primaryText }]}>CREDENTIALS & CERTIFICATIONS</AppText>
          {credentials.length === 0 && certLinks.length === 0 ? (
            <AppText style={[styles.bodyText, { color: colors.textMuted }]}>No certifications listed yet.</AppText>
          ) : (
            <View style={{ gap: 8 }}>
              {credentials.map((cred, idx) => (
                <AppText key={idx} style={[styles.bodyText, { color: colors.text }]}>• {cred}</AppText>
              ))}
              {certLinks.map((link, idx) => (
                <TouchableOpacity
                  key={`cert-${idx}`}
                  onPress={() => {
                    if (!link.url.startsWith("https://")) return;
                    setIsIntentionalBackground(true);
                    void WebBrowser.openBrowserAsync(link.url).catch(() => {});
                  }}
                  style={[styles.certLinkBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                >
                  <Ionicons name="open-outline" size={15} color={colors.primaryText} />
                  <AppText style={[styles.certLinkText, { color: colors.primaryText }]}>{link.label}</AppText>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {(trainer.protocol_notes || profile?.pt_notes) ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.sectionEyebrow, { color: colors.primaryText }]}>ACTIVE PT PLAN & PROTOCOL NOTES</AppText>
            {trainer.protocol_notes ? <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{trainer.protocol_notes}</AppText> : null}
            {profile?.pt_notes ? <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{profile.pt_notes}</AppText> : null}
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.unlinkBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}
          onPress={handleUnlinkCoach}
          disabled={isUnlinking}
          activeOpacity={0.8}
        >
          {isUnlinking ? (
            <ActivityIndicator size="small" color={colors.destructive} />
          ) : (
            <>
              <Ionicons name="link-outline" size={16} color={colors.destructive} />
              <AppText style={[styles.unlinkBtnText, { color: colors.destructive }]}>Unlink from Coach</AppText>
            </>
          )}
        </TouchableOpacity>
        {unlinkError ? (
          <AppText style={{ color: colors.destructive, fontFamily: FONT_FAMILY.semibold, fontSize: 12.5, textAlign: "center" }}>
            {unlinkError}
          </AppText>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  linkCtaBtn: { marginTop: 8, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 14 },
  linkCtaText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  heroCard: { borderRadius: 22, borderWidth: 1, padding: 22, alignItems: "center", gap: 8 },
  avatar: { width: 80, height: 80, borderRadius: 40, marginBottom: 4 },
  avatarInitial: { fontFamily: FONT_FAMILY.extrabold, fontSize: 30 },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  badgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  name: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20 },
  coachingTitle: { fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 8 },
  sectionEyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  bodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  certLinkBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  certLinkText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  hubBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 18, height: 42, borderRadius: 12, marginTop: 6 },
  hubBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  unlinkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 48, borderRadius: 14, borderWidth: 1 },
  unlinkBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
