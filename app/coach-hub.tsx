import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../components/CustomAlert";
import { validateHttpsCertUrl } from "../components/profile/CoachBioModal";
import { AppText } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { buildAvatarCacheKey, getSecureAvatarUrl } from "../lib/storage";
import {
  fetchCoachDocuments,
  fetchCoachQaMessages,
  getSignedCoachDocumentUrl,
  markCoachDocumentsViewed,
  markCoachQaRead,
  sendClientQuestion,
} from "../services/coachHubService";
import {
  CoachDocument,
  CoachDocumentCategory,
  CoachQaMessage,
} from "../types/database";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";

type HubTab = "info" | "documents" | "qa";

const DAY_LABELS: { day: number; label: string }[] = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

const CATEGORY_LABELS: Record<CoachDocumentCategory, string> = {
  training_plan: "Training Plan",
  nutrition_guide: "Nutrition Guide",
  check_in: "Check-In",
  protocol: "Protocol",
  general: "General",
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTabParam(raw?: string | string[]): HubTab {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "documents" || val === "qa" || val === "info") {
    return val;
  }
  return "info";
}

export default function CoachHubScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const { profile, resolvedTrainerAvatarUrl } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();

  const rawTrainer = profile?.trainer;
  const trainer = Array.isArray(rawTrainer) ? rawTrainer[0] : rawTrainer;
  const trainerId = trainer?.id || profile?.trainer_id || null;
  const userId = profile?.id || null;

  const rawTabParam = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const [tabOverride, setTabOverride] = useState<{
    param: string | undefined;
    tab: HubTab;
  } | null>(null);
  const activeTab: HubTab =
    tabOverride && tabOverride.param === rawTabParam
      ? tabOverride.tab
      : parseTabParam(rawTabParam);
  const setActiveTab = (tab: HubTab) => {
    setTabOverride({ param: rawTabParam, tab });
  };

  const [fetchedAvatarUri, setFetchedAvatarUri] = useState<string | null>(
    trainer?.avatar_url || null
  );
  const avatarUri = resolvedTrainerAvatarUrl || fetchedAvatarUri;

  const [documents, setDocuments] = useState<CoachDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{ title: string; url: string } | null>(null);

  const [messages, setMessages] = useState<CoachQaMessage[]>([]);
  const [loadingQa, setLoadingQa] = useState(false);
  const [questionBody, setQuestionBody] = useState("");
  const [sendingQuestion, setSendingQuestion] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const qaScrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardVisible(true);
      requestAnimationFrame(() => {
        qaScrollRef.current?.scrollToEnd({ animated: true });
      });
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (resolvedTrainerAvatarUrl) {
      return;
    }
    let mounted = true;
    async function loadAvatar() {
      if (trainer?.avatar_url) {
        try {
          const url = await getSecureAvatarUrl(trainer.avatar_url);
          if (mounted) setFetchedAvatarUri(url || trainer.avatar_url);
        } catch {
          if (mounted) setFetchedAvatarUri(trainer.avatar_url);
        }
      } else if (mounted) {
        setFetchedAvatarUri(null);
      }
    }
    void loadAvatar();
    return () => {
      mounted = false;
    };
  }, [trainer?.avatar_url, resolvedTrainerAvatarUrl]);

  const loadDocuments = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId || !trainerId) return;
    setLoadingDocs(true);
    try {
      const list = await fetchCoachDocuments(userId, trainerId);
      setDocuments(list);
    } catch {
      showAppAlert("Could Not Load Documents", "Please pull down to try again.");
    } finally {
      setLoadingDocs(false);
    }
  }, [isActiveTrainerLinked, userId, trainerId]);

  const loadQa = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId || !trainerId) return;
    setLoadingQa(true);
    try {
      const list = await fetchCoachQaMessages(userId, trainerId);
      setMessages(list);
    } catch {
      showAppAlert("Could Not Load Q&A", "Please pull down to try again.");
    } finally {
      setLoadingQa(false);
    }
  }, [isActiveTrainerLinked, userId, trainerId]);

  useFocusEffect(
    useCallback(() => {
      if (!isActiveTrainerLinked || !userId || !trainerId) return;
      void loadDocuments();
      void loadQa();
    }, [isActiveTrainerLinked, userId, trainerId, loadDocuments, loadQa])
  );

  useFocusEffect(
    useCallback(() => {
      if (!isActiveTrainerLinked || !userId) return;
      if (activeTab === "documents") {
        void markCoachDocumentsViewed().catch(() => {});
      } else if (activeTab === "qa") {
        void markCoachQaRead(userId).catch(() => {});
      }
    }, [activeTab, isActiveTrainerLinked, userId])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadDocuments(), loadQa()]);
    setRefreshing(false);
  };

  const handleOpenDocument = async (doc: CoachDocument) => {
    setOpeningDocId(doc.id);
    try {
      const signedUrl = await getSignedCoachDocumentUrl(doc.storage_path);
      if (doc.mime_type === "application/pdf") {
        setIsIntentionalBackground(true);
        await WebBrowser.openBrowserAsync(signedUrl);
      } else {
        setImagePreview({ title: doc.title, url: signedUrl });
      }
    } catch {
      showAppAlert("Could Not Open Document", "Unable to load this document right now.");
    } finally {
      setOpeningDocId(null);
    }
  };

  const handleSendQuestion = async () => {
    if (!userId || !trainerId) return;
    const trimmed = questionBody.trim().slice(0, 2000);
    if (!trimmed) return;
    setSendingQuestion(true);
    try {
      const created = await sendClientQuestion(userId, trainerId, trimmed);
      setMessages((prev) => [...prev, created]);
      setQuestionBody("");
    } catch {
      showAppAlert("Message Not Sent", "Please check your connection and try again.");
    } finally {
      setSendingQuestion(false);
    }
  };

  const coachName = trainer?.full_name?.trim() || "Your Coach";
  const coachFirstName = coachName.split(/\s+/)[0] || "Coach";

  if (!isActiveTrainerLinked || !trainerId) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHeader title="Coach Hub" />
        <View style={styles.emptyCenter}>
          <Ionicons name="person-outline" size={40} color={colors.textMuted} />
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>
            No Active Coach Linked
          </AppText>
          <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
            Link with a personal trainer using an invite code to access their profile, shared documents, and Q&amp;A.
          </AppText>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.replace("/(tabs)/profile/link-coach" as any)}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              Link a Coach
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const checkInDays = Array.isArray(trainer?.coach_check_in_days)
    ? trainer.coach_check_in_days
    : [];
  const credentials: string[] = Array.isArray(trainer?.credentials)
    ? trainer.credentials.filter((c: unknown): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  const certLinks: { label: string; url: string }[] = Array.isArray(trainer?.certification_links)
    ? trainer.certification_links
        .map((item: any) => ({
          label: item?.label?.trim() || item?.title?.trim() || "View Verification",
          url: validateHttpsCertUrl(item?.url),
        }))
        .filter((item: { label: string; url: string | null }): item is { label: string; url: string } => Boolean(item.url))
    : [];

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <ScreenHeader title={`${coachName} · Your PT`} />

      {/* 3-Tab Segmented Bar */}
      <View style={[styles.tabBarWrap, { borderBottomColor: colors.borderSubtle }]}>
        <View style={[styles.tabBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          {(
            [
              { key: "info", label: "Coach" },
              { key: "documents", label: "Documents" },
              { key: "qa", label: "Q&A" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.8}
                onPress={() => setActiveTab(tab.key)}
                style={[
                  styles.tabItem,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <AppText
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  {tab.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>



      {activeTab === "info" && (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          <View style={[styles.card, styles.heroCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            {avatarUri ? (
              <Image
                source={{ uri: avatarUri, cacheKey: buildAvatarCacheKey(trainerId, trainer?.avatar_url) }}
                style={styles.heroAvatar}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
              />
            ) : (
              <View style={[styles.heroAvatar, styles.heroAvatarFallback, { backgroundColor: colors.primarySoft }]}>
                <AppText style={[styles.heroInitial, { color: colors.primaryText }]}>
                  {coachFirstName.charAt(0).toUpperCase()}
                </AppText>
              </View>
            )}
            <View style={[styles.verifiedPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <Ionicons name="shield-checkmark" size={12} color={colors.primaryText} />
              <AppText style={[styles.verifiedText, { color: colors.primaryText }]}>VERIFIED COACH</AppText>
            </View>
            <AppText style={[styles.heroName, { color: colors.text }]}>{coachName}</AppText>
            {trainer?.coach_working_hours?.trim() ? (
              <AppText style={[styles.workingHours, { color: colors.textSecondary }]}>
                Hours: {trainer.coach_working_hours.trim()}
              </AppText>
            ) : null}
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CHECK-IN DAYS</AppText>
            {checkInDays.length === 0 ? (
              <AppText style={[styles.bodyText, { color: colors.textMuted }]}>
                No fixed check-in days set yet.
              </AppText>
            ) : (
              <View style={styles.dayRow}>
                {DAY_LABELS.map(({ day, label }) => {
                  const active = checkInDays.includes(day);
                  return (
                    <View
                      key={day}
                      style={[
                        styles.dayChip,
                        {
                          backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                          borderColor: active ? colors.primary : colors.borderSubtle,
                        },
                      ]}
                    >
                      <AppText style={[styles.dayChipText, { color: active ? colors.primaryText : colors.textMuted }]}>
                        {label}
                      </AppText>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>COACH BIO</AppText>
            <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
              {trainer?.trainer_bio?.trim() || "Your coach has not added a bio yet."}
            </AppText>
          </View>

          {(trainer?.protocol_notes || profile?.pt_notes) ? (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>PROTOCOL NOTES</AppText>
              {trainer?.protocol_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{trainer.protocol_notes}</AppText>
              ) : null}
              {profile?.pt_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{profile.pt_notes}</AppText>
              ) : null}
            </View>
          ) : null}

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CREDENTIALS</AppText>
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
                    onPress={() => void Linking.openURL(link.url)}
                    style={[styles.certBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                  >
                    <Ionicons name="open-outline" size={15} color={colors.primaryText} />
                    <AppText style={[styles.certBtnText, { color: colors.primaryText }]}>{link.label}</AppText>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/progress-photos" as any)}
            style={[styles.manageLinkBtn, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="camera-outline" size={17} color={colors.primaryText} />
              <AppText style={[styles.manageLinkText, { color: colors.text }]}>Progress Photos</AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() =>
              router.push({
                pathname: "/(tabs)/profile/my-coach",
                params: { returnTo: "/coach-hub" },
              } as any)
            }
            style={[styles.manageLinkBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <AppText style={[styles.manageLinkText, { color: colors.textSecondary }]}>Manage Coach Link</AppText>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        </ScrollView>
      )}

      {activeTab === "documents" && (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          {loadingDocs && documents.length === 0 ? (
            <View style={styles.centerState}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : documents.length === 0 ? (
            <View style={[styles.card, styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Ionicons name="document-text-outline" size={34} color={colors.textMuted} />
              <AppText style={[styles.emptyTitle, { color: colors.text }]}>No Documents Yet</AppText>
              <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
                Plans, guides, and check-in files shared by {coachFirstName} will appear here.
              </AppText>
            </View>
          ) : (
            documents.map((doc) => {
              const isPdf = doc.mime_type === "application/pdf";
              const isOpening = openingDocId === doc.id;
              return (
                <TouchableOpacity
                  key={doc.id}
                  activeOpacity={0.8}
                  onPress={() => void handleOpenDocument(doc)}
                  disabled={isOpening}
                  style={[styles.docCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                >
                  <View style={[styles.docIconWrap, { backgroundColor: colors.primarySoft }]}>
                    <Ionicons
                      name={isPdf ? "document-text-outline" : "image-outline"}
                      size={20}
                      color={colors.primaryText}
                    />
                  </View>
                  <View style={styles.docMeta}>
                    <AppText style={[styles.docTitle, { color: colors.text }]} numberOfLines={2}>
                      {doc.title}
                    </AppText>
                    <AppText style={[styles.docSub, { color: colors.textSecondary }]} numberOfLines={1}>
                      {CATEGORY_LABELS[doc.category]} · {formatFileSize(doc.file_size_bytes)} ·{" "}
                      {new Date(doc.created_at).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </AppText>
                  </View>
                  {isOpening ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons name="open-outline" size={18} color={colors.textMuted} />
                  )}
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      )}

      {activeTab === "qa" && (
        <View style={styles.qaContainer}>
          <ScrollView
            ref={qaScrollRef}
            contentContainerStyle={[styles.scroll, { paddingBottom: 16 }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (keyboardVisible) {
                qaScrollRef.current?.scrollToEnd({ animated: true });
              }
            }}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
            }
          >
            <View style={[styles.qaHeaderCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                ASK {coachFirstName.toUpperCase()}
              </AppText>
              <AppText style={[styles.qaHint, { color: colors.textSecondary }]}>
                Send a question to your coach. Replies appear here and in your notifications.
              </AppText>
            </View>

            {loadingQa && messages.length === 0 ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : messages.length === 0 ? (
              <View style={[styles.card, styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Ionicons name="chatbox-ellipses-outline" size={34} color={colors.textMuted} />
                <AppText style={[styles.emptyTitle, { color: colors.text }]}>No Questions Yet</AppText>
                <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
                  Ask {coachFirstName} about your targets, meals, or weekly check-in below.
                </AppText>
              </View>
            ) : (
              messages.map((msg) => {
                const isClient = msg.sender_role === "client";
                return (
                  <View
                    key={msg.id}
                    style={[
                      styles.qaBubble,
                      {
                        alignSelf: isClient ? "flex-end" : "flex-start",
                        backgroundColor: isClient ? colors.primarySoft : colors.card,
                        borderColor: isClient ? colors.primaryBorder : colors.cardBorder,
                      },
                    ]}
                  >
                    <AppText style={[styles.qaMeta, { color: isClient ? colors.primaryText : colors.textMuted }]}>
                      {isClient ? "You" : coachFirstName} ·{" "}
                      {new Date(msg.created_at).toLocaleString("en-GB", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </AppText>
                    <AppText style={[styles.qaBody, { color: colors.text }]}>{msg.body}</AppText>
                  </View>
                );
              })
            )}
          </ScrollView>

          <View
            style={[
              styles.composerWrap,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.borderSubtle,
                paddingBottom: keyboardVisible ? 8 : Math.max(insets.bottom, 12),
              },
            ]}
          >
            <TextInput
              value={questionBody}
              onChangeText={setQuestionBody}
              placeholder={`Ask ${coachFirstName} a question...`}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={2000}
              style={[
                styles.composerInput,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  color: colors.text,
                },
              ]}
            />
            <View style={styles.composerFooter}>
              <AppText style={[styles.charCount, { color: colors.textMuted }]}>
                {questionBody.length}/2000
              </AppText>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void handleSendQuestion()}
                disabled={sendingQuestion || !questionBody.trim()}
                style={[
                  styles.sendBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity: sendingQuestion || !questionBody.trim() ? 0.5 : 1,
                  },
                ]}
              >
                {sendingQuestion ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <AppText style={[styles.sendBtnText, { color: colors.onPrimary }]}>
                    Send Question
                  </AppText>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      <Modal
        visible={Boolean(imagePreview)}
        transparent
        animationType="fade"
        onRequestClose={() => setImagePreview(null)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { paddingTop: insets.top + 8, borderBottomColor: colors.borderSubtle }]}>
            <AppText style={[styles.modalTitle, { color: colors.text }]} numberOfLines={1}>
              {imagePreview?.title || "Document"}
            </AppText>
            <TouchableOpacity
              onPress={() => setImagePreview(null)}
              style={[styles.modalCloseBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              accessibilityLabel="Close document preview"
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </TouchableOpacity>
          </View>
          {imagePreview?.url ? (
            <Image
              source={{ uri: imagePreview.url }}
              style={styles.modalImage}
              contentFit="contain"
              transition={150}
            />
          ) : null}
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBarWrap: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1 },
  tabBar: { flexDirection: "row", borderRadius: 14, borderWidth: 1, padding: 4, gap: 4 },
  tabItem: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  tabLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  scroll: { padding: 16, gap: 14 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 8 },
  heroCard: { alignItems: "center", paddingVertical: 20 },
  heroAvatar: { width: 72, height: 72, borderRadius: 36, marginBottom: 4 },
  heroAvatarFallback: { alignItems: "center", justifyContent: "center" },
  heroInitial: { fontFamily: FONT_FAMILY.extrabold, fontSize: 28 },
  verifiedPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  verifiedText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  heroName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 19, textAlign: "center" },
  workingHours: { fontFamily: FONT_FAMILY.medium, fontSize: 12, textAlign: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  bodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  dayRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  dayChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  certBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  certBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  manageLinkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, minHeight: 46, borderRadius: 14, borderWidth: 1 },
  manageLinkText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  centerState: { paddingVertical: 48, alignItems: "center", justifyContent: "center" },
  emptyCenter: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 },
  emptyCard: { alignItems: "center", paddingVertical: 28 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  primaryBtn: { marginTop: 6, paddingHorizontal: 22, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  docCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, borderWidth: 1, padding: 14 },
  docIconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  docMeta: { flex: 1, gap: 2 },
  docTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  docSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  qaContainer: { flex: 1 },
  qaHeaderCard: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 4 },
  qaHint: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17 },
  qaBubble: { maxWidth: "86%", borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, gap: 4 },
  qaMeta: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  qaBody: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  composerWrap: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, gap: 8 },
  composerInput: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, minHeight: 54, maxHeight: 120, fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlignVertical: "top" },
  composerFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  charCount: { fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  sendBtn: { paddingHorizontal: 16, minHeight: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  sendBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  modalOverlay: { flex: 1 },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 12 },
  modalTitle: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  modalCloseBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  modalImage: { flex: 1, width: "100%" },
});
