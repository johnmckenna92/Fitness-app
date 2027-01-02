import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { FormattedMarkdown } from "../../components/FormattedMarkdown";
import { resetQuickStartState } from "../../components/home/QuickStartCard";
import { AutomationPausedBanner } from "../../components/maintenance/AutomationPausedBanner";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { AppText } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import {
  BILLING_REFUSAL_MESSAGE,
  FAQ_CATEGORIES,
  HELP_FAQ_ITEMS,
  isBillingOrAccountEnquiry,
} from "../../constants/helpFaqData";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { askHelpAssistant } from "../../lib/gemini";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";
import { EdgeFunctionError } from "../../utils/edgeFunctionError";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

export default function HelpSupportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();
  const { isOffline } = useNetworkStatus();
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();

  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const groupedFaqs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return FAQ_CATEGORIES.map((category) => {
      const items = HELP_FAQ_ITEMS.filter((item) => {
        if (item.category !== category) return false;
        if (!q) return true;
        return (
          item.question.toLowerCase().includes(q) ||
          item.answer.toLowerCase().includes(q) ||
          item.keywords.some((k) => k.toLowerCase().includes(q))
        );
      });
      return { category, items };
    }).filter((group) => group.items.length > 0);
  }, [searchQuery]);

  const openWebUrl = async (url: string) => {
    try {
      setIsIntentionalBackground(true);
      await WebBrowser.openBrowserAsync(url);
    } catch {
      setInlineError("Unable to open browser. Please visit macrostack.co.uk directly.");
    }
  };

  const handleAsk = async () => {
    Keyboard.dismiss();
    const trimmed = question.trim();
    if (!trimmed || systemStatus.ai_paused || isOffline || isAsking) return;

    setInlineError(null);

    if (isBillingOrAccountEnquiry(trimmed)) {
      setAnswer(BILLING_REFUSAL_MESSAGE);
      return;
    }

    setIsAsking(true);
    try {
      const reply = await askHelpAssistant(trimmed);
      setAnswer(reply);
    } catch (err: any) {
      if (err instanceof EdgeFunctionError && err.status === 503 && err.code === "MAINTENANCE_PAUSED") {
        markAiPausedLocally();
        setInlineError(
          "Smart features are temporarily paused for maintenance. Your question has been kept below."
        );
      } else {
        setInlineError(
          sanitiseUserFacingError(err, "Unable to reach support right now. Please try again.")
        );
      }
    } finally {
      setIsAsking(false);
    }
  };

  const canSubmit = !isAsking && !systemStatus.ai_paused && !isOffline && question.trim().length > 0;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
    >
      <ScreenHeader
        title="Help & Support"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Features & Tools Guide */}
        <TouchableOpacity
          style={[styles.actionRowBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => router.push("/profile/features-guide" as any)}
          activeOpacity={0.8}
        >
          <Ionicons name="compass-outline" size={20} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <AppText style={[styles.actionRowTitle, { color: colors.text }]}>
              Features &amp; Tools Guide
            </AppText>
            <AppText style={[styles.actionRowSub, { color: colors.textSecondary }]}>
              See what each tool does, where to find it, and quick tips
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        </TouchableOpacity>

        {/* Top: Instant Keyword Search + Grouped FAQ Accordions */}
        <View
          style={[
            styles.searchBox,
            { backgroundColor: colors.inputBg, borderColor: colors.inputBorder },
          ]}
        >
          <Ionicons name="search-outline" size={18} color={colors.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: colors.text }]}
            placeholder="Search help topics (e.g. barcode, slots, photos)..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery("")}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Clear search"
            >
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {groupedFaqs.length === 0 ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.emptyTitle, { color: colors.text }]}>
              No matching help articles
            </AppText>
            <AppText style={[styles.cardSub, { color: colors.textSecondary }]}>
              Try another keyword or open &quot;Other - Ask a Question&quot; below.
            </AppText>
          </View>
        ) : (
          groupedFaqs.map((group) => (
            <View key={group.category} style={styles.categoryGroup}>
              <AppText style={[styles.sectionLabel, { color: colors.textMuted }]}>
                {group.category.toUpperCase()}
              </AppText>
              <View style={[styles.faqCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                {group.items.map((item, idx) => {
                  const isOpen = expandedId === item.id;
                  const isLast = idx === group.items.length - 1;
                  return (
                    <View
                      key={item.id}
                      style={!isLast ? { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle } : undefined}
                    >
                      <TouchableOpacity
                        style={styles.faqHeader}
                        activeOpacity={0.75}
                        onPress={() => setExpandedId(isOpen ? null : item.id)}
                      >
                        <AppText style={[styles.faqQuestion, { color: colors.text }]}>
                          {item.question}
                        </AppText>
                        <Ionicons
                          name={isOpen ? "chevron-up" : "chevron-down"}
                          size={18}
                          color={colors.textMuted}
                        />
                      </TouchableOpacity>
                      {isOpen && (
                        <AppText style={[styles.faqAnswer, { color: colors.textSecondary }]}>
                          {item.answer}
                        </AppText>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          ))
        )}
        {/* Middle: Legal & Data Privacy */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionLabel, { color: colors.primaryText, marginLeft: 0 }]}>
            LEGAL &amp; DATA PRIVACY
          </AppText>
          <AppText style={[styles.cardTitle, { color: colors.text }]}>
            How Your Data Is Used
          </AppText>
          <AppText style={[styles.legalText, { color: colors.textSecondary }]}>
            Biometric unlock stays strictly on-device. Progress photos strip EXIF location metadata on-device before upload and default to Private - Just Me, with separate revocable opt-in toggles for coach sharing and testimonial export.
          </AppText>

          <View style={styles.linkRow}>
            <TouchableOpacity
              style={[styles.linkPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              onPress={() => void openWebUrl("https://macrostack.co.uk/privacy")}
              activeOpacity={0.75}
            >
              <Ionicons name="shield-checkmark-outline" size={15} color={colors.primaryText} />
              <AppText style={[styles.linkPillText, { color: colors.text }]}>Privacy Policy</AppText>
              <Ionicons name="open-outline" size={13} color={colors.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.linkPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              onPress={() => void openWebUrl("https://macrostack.co.uk/terms")}
              activeOpacity={0.75}
            >
              <Ionicons name="document-text-outline" size={15} color={colors.primaryText} />
              <AppText style={[styles.linkPillText, { color: colors.text }]}>Terms of Service</AppText>
              <Ionicons name="open-outline" size={13} color={colors.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.linkPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              onPress={() => router.push("/profile/credits" as any)}
              activeOpacity={0.75}
            >
              <Ionicons name="ribbon-outline" size={15} color={colors.primaryText} />
              <AppText style={[styles.linkPillText, { color: colors.text }]}>Credits &amp; Licences</AppText>
              <Ionicons name="chevron-forward" size={13} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <View style={[styles.attributionBox, { borderTopColor: colors.borderSubtle }]}>
            <AppText style={[styles.attributionHeading, { color: colors.text }]}>
              Data Attribution
            </AppText>
            <AppText style={[styles.legalText, { color: colors.textSecondary }]}>
              UK food composition data sourced from the Composition of Foods Integrated Dataset (CoFID 2021). Contains public sector information licensed under the Open Government Licence v3.0.
            </AppText>
            <AppText style={[styles.legalText, { color: colors.textSecondary }]}>
              Packaged UK product data supplemented by Open Food Facts under the Open Database Licence (ODbL).
            </AppText>
          </View>
        </View>
        {/* Bottom: Still need help? / Other */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionLabel, { color: colors.primaryText, marginLeft: 0 }]}>
            STILL NEED HELP? / OTHER
          </AppText>

          {isActiveTrainerLinked && (
            <TouchableOpacity
              style={[styles.actionRowBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              onPress={() => router.push("/coach-hub?tab=info" as any)}
              activeOpacity={0.8}
            >
              <Ionicons name="person-circle-outline" size={18} color={colors.primaryText} />
              <View style={{ flex: 1 }}>
                <AppText style={[styles.actionRowTitle, { color: colors.text }]}>
                  Contact Your Coach in Coach Hub
                </AppText>
                <AppText style={[styles.actionRowSub, { color: colors.textSecondary }]}>
                  View your coach&apos;s contact details and shared documents
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.primaryText} />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.actionRowBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            onPress={() => void openWebUrl("https://macrostack.co.uk/support")}
            activeOpacity={0.8}
          >
            <Ionicons name="mail-outline" size={18} color={colors.primaryText} />
            <View style={{ flex: 1 }}>
              <AppText style={[styles.actionRowTitle, { color: colors.text }]}>
                Contact Support
              </AppText>
              <AppText style={[styles.actionRowSub, { color: colors.textSecondary }]}>
                General support &amp; web-managed account enquiries at macrostack.co.uk
              </AppText>
            </View>
            <Ionicons name="open-outline" size={15} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.collapseToggle, { borderTopColor: colors.borderSubtle }]}
            onPress={() => setAssistantOpen((prev) => !prev)}
            activeOpacity={0.75}
          >
            <AppText style={[styles.collapseToggleText, { color: colors.text }]}>
              Other - Ask a Question
            </AppText>
            <Ionicons
              name={assistantOpen ? "chevron-up" : "chevron-down"}
              size={18}
              color={colors.textMuted}
            />
          </TouchableOpacity>
          {assistantOpen && (
            <View style={styles.assistantWrap}>
              {systemStatus.ai_paused && <AutomationPausedBanner />}
              {!systemStatus.ai_paused && isOffline && (
                <OfflineNoticeBanner message="Connect to the internet to ask a question. Your draft is kept safely below." />
              )}
              <AppText style={[styles.cardSub, { color: colors.textSecondary }]}>
                App-usage guidance &amp; quick troubleshooting (non-medical)
              </AppText>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: inlineError ? colors.destructive : colors.inputBorder,
                    color: colors.text,
                  },
                ]}
                placeholder="Ask how to use any feature in MacroStack..."
                placeholderTextColor={colors.textMuted}
                value={question}
                onChangeText={(t) => {
                  setQuestion(t);
                  if (inlineError) setInlineError(null);
                }}
                multiline
                maxLength={400}
                editable={!isAsking}
              />
              {inlineError ? (
                <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
                  {inlineError}
                </AppText>
              ) : null}
              <TouchableOpacity
                style={[
                  styles.askBtn,
                  { backgroundColor: canSubmit ? colors.primary : colors.surfaceSubtle },
                  !canSubmit && { borderWidth: 1, borderColor: colors.borderSubtle },
                ]}
                onPress={() => void handleAsk()}
                disabled={!canSubmit}
                activeOpacity={0.85}
              >
                {isAsking ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <>
                    <Ionicons
                      name="send"
                      size={15}
                      color={canSubmit ? colors.onPrimary : colors.textMuted}
                    />
                    <AppText
                      style={[
                        styles.askBtnText,
                        { color: canSubmit ? colors.onPrimary : colors.textMuted },
                      ]}
                    >
                      Get Help
                    </AppText>
                  </>
                )}
              </TouchableOpacity>
              {answer && (
                <View
                  style={[
                    styles.answerBox,
                    { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                  ]}
                >
                  <FormattedMarkdown>{answer}</FormattedMarkdown>
                </View>
              )}
            </View>
          )}
        </View>

        {session?.user?.id && (
          <TouchableOpacity
            style={[
              styles.resetQuickStartBtn,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}
            onPress={async () => {
              await resetQuickStartState(session.user.id);
              triggerSaveTick();
              router.replace("/(tabs)" as any);
            }}
            activeOpacity={0.75}
          >
            <Ionicons name="refresh-outline" size={18} color={colors.primary} />
            <AppText style={[styles.resetQuickStartText, { color: colors.text }]}>
              Reset Quick Start
            </AppText>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  searchInput: {
    flex: 1,
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    paddingVertical: 10,
  },
  categoryGroup: { gap: 8 },
  card: { borderRadius: 24, borderWidth: 1, padding: 20, gap: 12 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 18 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 2 },
  linkPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  linkPillText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  attributionBox: { borderTopWidth: 1, paddingTop: 12, marginTop: 2, gap: 6 },
  attributionHeading: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  actionRowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  actionRowTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  actionRowSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  collapseToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    paddingTop: 14,
    marginTop: 2,
  },
  collapseToggleText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  assistantWrap: { gap: 10, marginTop: 4 },
  input: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    minHeight: 84,
    textAlignVertical: "top",
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  inlineErrorText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, lineHeight: 17 },
  askBtn: {
    height: 46,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  askBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  answerBox: { borderRadius: 14, borderWidth: 1, padding: 14 },
  sectionLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8, marginLeft: 4 },
  faqCard: { borderRadius: 24, borderWidth: 1, overflow: "hidden" },
  faqHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 12,
  },
  faqQuestion: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 14, lineHeight: 20 },
  faqAnswer: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19, paddingHorizontal: 18, paddingBottom: 16 },
  resetQuickStartBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  resetQuickStartText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  legalText: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 18 },
});