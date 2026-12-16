import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useState } from "react";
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
import Toast from "react-native-toast-message";
import { FormattedMarkdown } from "../../../components/FormattedMarkdown";
import { resetQuickStartState } from "../../../components/home/QuickStartCard";
import { AppText } from "../../../components/ui/AppText";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../../constants/Typography";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { askHelpAssistant } from "../../../lib/gemini";

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "log-food",
    question: "How do I log meals or scan barcodes?",
    answer:
      "Tap the centre button in the bottom bar to search foods or tap the barcode icon to scan packaging. You can also tap 'Log Meal' directly on any recipe detail page and choose your number of servings.",
  },
  {
    id: "edit-meals",
    question: "Can I edit or move logged meals?",
    answer:
      "Yes. Tap any logged food or recipe in Meal Breakdown on your Command Centre or in the Log Food diary to adjust its portion size or move it between Breakfast, Lunch, Dinner, and Snacks.",
  },
  {
    id: "inline-units",
    question: "How do I switch between kg, stone, lbs, cm, and ft?",
    answer:
      "Use the inline unit pills (kg | lbs | st for weight, cm | ft for height) directly inside Personal Details and the Quick Weight Log sheet. Values convert live while staying standardised in metric under the hood.",
  },
  {
    id: "recipe-swipes",
    question: "How do Recipe Swipes and the Taste Engine work?",
    answer:
      "Swipe right on meals you like and left to pass. Your Taste Engine learns your flavour and macro preferences over time, filtering out allergens and previously swiped cards so every card is fresh.",
  },
  {
    id: "dynamic-activity",
    question: "How does Dynamic Activity adjust my calories?",
    answer:
      "Dynamic Activity averages your completed past 7 days of steps (never penalising mid-day) and gently scales daily calories and carbs within a ±300 kcal cap.",
  },
  {
    id: "shopping-list",
    question: "How does the Smart Shopping List work?",
    answer:
      "Add recipes via 'Add to List' and your ingredients are automatically grouped by UK supermarket aisle. You can also tap 'Optimise to Supermarket Packs' to combine items into standard pack sizes while keeping ticked progress.",
  },
  {
    id: "bookmarks",
    question: "Can I view my Bookmarks offline?",
    answer:
      "Yes. Bookmark any recipe from Discover or Recipe Detail, then open the 'Saved' tab in Recipes for instant offline access.",
  },
  {
    id: "biometric-privacy",
    question: "How does Biometric Privacy protect my data?",
    answer:
      "When Biometric Unlock is enabled in Account & Security, MacroStack requires Face ID, Fingerprint, or your Device PIN when unlocking after inactivity.",
  },
  {
    id: "trainer-link",
    question: "How do Trainer-Linked accounts and Data Controls work?",
    answer:
      "When linked to a coach via an invite code in Coaching, your coach manages your nutritional targets and dashboard layout. You can unlink anytime in My Coach or schedule account deletion (with a 3-day grace period) in Account & Security.",
  },
];

export default function HelpSupportScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { colors } = useTheme();
  const [expandedId, setExpandedId] = useState<string | null>("log-food");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const handleAsk = async () => {
    Keyboard.dismiss();
    const trimmed = question.trim();
    if (!trimmed) return;

    setIsAsking(true);
    try {
      const reply = await askHelpAssistant(trimmed);
      setAnswer(reply);
    } catch (err: any) {
      Toast.show({
        type: "error",
        text1: "Support Unavailable",
        text2: err?.message || "Please try again in a moment.",
      });
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.headerRow}>
            <View
              style={[
                styles.iconCircle,
                { backgroundColor: colors.primarySoft },
              ]}
            >
              <Ionicons name="help-circle-outline" size={20} color={colors.primaryText} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[styles.cardTitle, { color: colors.text }]}>Ask MacroStack Support</AppText>
              <AppText style={[styles.cardSub, { color: colors.textSecondary }]}>
                App-usage guidance &amp; quick troubleshooting (non-medical)
              </AppText>
            </View>
          </View>

          <TextInput
            style={[
              styles.input,
              { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text },
            ]}
            placeholder="Ask how to use any feature in MacroStack..."
            placeholderTextColor={colors.textMuted}
            value={question}
            onChangeText={setQuestion}
            multiline
            maxLength={400}
            editable={!isAsking}
          />

          <TouchableOpacity
            style={[
              styles.askBtn,
              { backgroundColor: colors.primary },
              (isAsking || question.trim().length === 0) && { opacity: 0.5 },
            ]}
            onPress={handleAsk}
            disabled={isAsking || question.trim().length === 0}
            activeOpacity={0.85}
          >
            {isAsking ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <>
                <Ionicons name="send" size={15} color={colors.onPrimary} />
                <AppText style={[styles.askBtnText, { color: colors.onPrimary }]}>Get Help</AppText>
              </>
            )}
          </TouchableOpacity>

          {answer && (
            <View style={[styles.answerBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <FormattedMarkdown>{answer}</FormattedMarkdown>
            </View>
          )}
        </View>

        <AppText style={[styles.sectionLabel, { color: colors.textMuted }]}>
          FREQUENTLY ASKED QUESTIONS
        </AppText>

        <View style={[styles.faqCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = expandedId === item.id;
            const isLast = idx === FAQ_ITEMS.length - 1;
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
                  <AppText style={[styles.faqQuestion, { color: colors.text }]}>{item.question}</AppText>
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

        {/* Legal & Data Attribution (UK CoFID OGL v3.0) */}
        <View style={[styles.legalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionLabel, { color: colors.primaryText, marginLeft: 0 }]}>
            LEGAL &amp; DATA ATTRIBUTION
          </AppText>
          <AppText style={[styles.legalText, { color: colors.textSecondary }]}>
            UK food composition data sourced from the Composition of Foods Integrated Dataset (CoFID).
          </AppText>
          <AppText style={[styles.legalText, { color: colors.text, fontFamily: FONT_FAMILY.semibold }]}>
            Contains public sector information licensed under the Open Government Licence v3.0
          </AppText>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  card: { borderRadius: 24, borderWidth: 1, padding: 20, gap: 14 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconCircle: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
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
  askBtn: {
    height: 46,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  askBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14, color: "#ffffff" },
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
  legalCard: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 6 },
  legalText: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 18 },
});