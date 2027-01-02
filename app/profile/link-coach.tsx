import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CoachInviteCodeInput,
  formatFullCoachInviteCode,
  normaliseCoachInviteSuffix,
} from "../../components/profile/CoachInviteCodeInput";
import { TrainerConsentModal } from "../../components/profile/TrainerConsentModal";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { supabase } from "../../lib/supabase";

export default function LinkCoachScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ code?: string }>();
  const { session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const [prevParamCode, setPrevParamCode] = useState(params.code);
  const [inviteCode, setInviteCode] = useState(() =>
    typeof params.code === "string" ? normaliseCoachInviteSuffix(params.code) : ""
  );

  if (params.code !== prevParamCode) {
    setPrevParamCode(params.code);
    if (typeof params.code === "string" && params.code.trim()) {
      setInviteCode(normaliseCoachInviteSuffix(params.code));
    }
  }
  const [consentModalVisible, setConsentModalVisible] = useState(false);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);
  const [isLinking, setIsLinking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const handleLinkCoach = () => {
    setCodeError(null);
    const cleanSuffix = normaliseCoachInviteSuffix(inviteCode);
    if (!cleanSuffix || cleanSuffix.length < 5 || cleanSuffix.length > 12) {
      setCodeError("Please enter a valid coach invite code (e.g. MS-AB12CD34).");
      return;
    }
    setPendingInviteCode(formatFullCoachInviteCode(cleanSuffix));
    setConsentModalVisible(true);
  };

  const handleAcceptConsentAndLink = async () => {
    const fullCode = pendingInviteCode;
    const userId = session?.user?.id;
    if (!fullCode || !userId) return;
    const consentedAt = new Date().toISOString();
    setCodeError(null);
    try {
      setIsLinking(true);
      const { error } = await supabase.rpc("consume_trainer_invite", {
        p_invite_code: fullCode,
        p_user_id: userId,
        p_consented_at: consentedAt,
      } as any);
      if (error) throw error;
      await refreshProfile();
      setConsentModalVisible(false);
      setPendingInviteCode(null);
      setInviteCode("");
      triggerSaveTick();
      router.replace("/profile/my-coach" as any);
    } catch {
      setConsentModalVisible(false);
      setCodeError("Could not link to your coach right now. Please check the code and try again.");
    } finally {
      setIsLinking(false);
    }
  };

  const handleDeclineConsent = () => {
    setConsentModalVisible(false);
    setPendingInviteCode(null);
    setCodeError("Coach linkage requires data-sharing consent.");
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Link a Coach"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={[styles.statusBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <View style={[styles.statusDot, { backgroundColor: colors.textMuted }]} />
            <View style={{ flex: 1 }}>
              <AppText style={[styles.statusTitle, { color: colors.text }]}>Self-Guided Mode</AppText>
              <AppText style={[styles.statusSub, { color: colors.textSecondary }]}>
                Enter the single-use invite code from your trainer so they can manage your targets, training programme, and check-ins.
              </AppText>
            </View>
          </View>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>COACH INVITE CODE</AppText>
          <View style={styles.inputRow}>
            <CoachInviteCodeInput
              value={inviteCode}
              onChangeSuffix={(suffix) => {
                setInviteCode(suffix);
                if (codeError) setCodeError(null);
              }}
              hasError={Boolean(codeError)}
              editable={!isLinking}
              placeholder="XXXXXXXX"
            />
          </View>
          {codeError ? (
            <AppText style={[styles.inlineError, { color: colors.destructive }]}>{codeError}</AppText>
          ) : null}
          <TouchableOpacity style={[styles.submitBtn, { backgroundColor: colors.primary }, isLinking && { opacity: 0.65 }]} onPress={handleLinkCoach} disabled={isLinking} activeOpacity={0.85}>
            {isLinking ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <AppText style={[styles.submitBtnText, { color: colors.onPrimary }]}>Continue</AppText>}
          </TouchableOpacity>
        </View>
      </ScrollView>
      <TrainerConsentModal visible={consentModalVisible} isSubmitting={isLinking} onAccept={handleAcceptConsentAndLink} onDecline={handleDeclineConsent} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  card: { borderRadius: 22, borderWidth: 1, padding: 20, gap: 14 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconCircle: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, marginTop: 2, lineHeight: 17 },
  statusBox: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  statusTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  statusSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2, lineHeight: 17 },
  inputLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  inputRow: { flexDirection: "row", alignItems: "center" },
  lockedInputContainer: { flex: 1, flexDirection: "row", alignItems: "center", borderRadius: 14, borderWidth: 1, height: 50, overflow: "hidden" },
  prefixBadge: { paddingHorizontal: 14, height: "100%", justifyContent: "center", alignItems: "center", borderRightWidth: 1 },
  prefixText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, letterSpacing: 0.6 },
  lockedInput: { flex: 1, height: "100%", paddingHorizontal: 14, fontFamily: FONT_FAMILY.extrabold, fontSize: 15, letterSpacing: 1.2 },
  submitBtn: { height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 4 },
  submitBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  inlineError: { fontFamily: FONT_FAMILY.semibold, fontSize: 12.5, lineHeight: 17 },
});