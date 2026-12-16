import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Stack, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { showAppAlert } from "../../components/CustomAlert";
import { ConsentDisclosureModal } from "../../components/health/ConsentDisclosureModal";
import { FormattedMarkdown } from "../../components/FormattedMarkdown";
import { getLocalDateString, summarizeDailyLogs } from "../../services/dailyLogsService";
import { buildLocalHealthRagSnapshot } from "../../services/localHealthRagService";
import { useAppStore } from "../../store/useAppStore";
import { EdgeFunctionError, parseEdgeFunctionError } from "../../utils/edgeFunctionError";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "model";
  content: string;
  created_at?: string;
}

export default function CoachChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile, refreshProfile } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasProAccess, isTrainerLinked, tier } = useEntitlements();
  const { effectiveTargets } = useDailyBlueprint();
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const todayLogs = dailyLogsByDate[getLocalDateString()] ?? [];
  const { totals: todayConsumed } = summarizeDailyLogs(todayLogs);
  const remainingKcal = Math.max(0, Math.round(effectiveTargets.calories - todayConsumed.calories));
  const remainingProtein = Math.max(0, Math.round(effectiveTargets.protein - todayConsumed.protein));

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);

  const flatListRef = useRef<FlatList<ChatMessage>>(null);

  // 1. Free Preview vs Live Pro/Coach-Linked Determination (mirrors Fix My Meal)
  const isFreeTier =
    tier === "free" ||
    (!hasProAccess && (profile?.subscription_status === "free" || !profile?.subscription_status));
  const isLinkedToCoach = Boolean(profile?.trainer_id) || isTrainerLinked;
  const isFreePreview = Boolean(profile && isFreeTier && !isLinkedToCoach);
  const enhancedEnabled = Boolean((profile as any)?.enhanced_coach_context_enabled);

  // 2. Session & History Initialization (Pro / Coach-linked only)
  useEffect(() => {
    if (!profile?.id || isFreePreview) {
      setIsLoadingHistory(false);
      return;
    }

    let isMounted = true;

    const loadSessionAndHistory = async () => {
      try {
        const { data: existingSession, error: sessionErr } = await supabase
          .from("chat_sessions")
          .select("id")
          .eq("user_id", profile.id)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!isMounted) return;

        if (sessionErr) {
          console.warn("Error fetching chat session:", sessionErr);
        }

        let activeId = existingSession?.id;

        if (!activeId) {
          const { data: newSession, error: createErr } = await supabase
            .from("chat_sessions")
            .insert({
              user_id: profile.id,
              title: "Coaching Session",
            })
            .select("id")
            .single();

          if (!isMounted) return;

          if (createErr || !newSession) {
            throw new Error(createErr?.message || "Failed to create chat session.");
          }
          activeId = newSession.id;
        }

        setSessionId(activeId);

        const { data: historyMsgs, error: msgsErr } = await supabase
          .from("chat_messages")
          .select("id, role, content, created_at")
          .eq("session_id", activeId)
          .order("created_at", { ascending: true });

        if (!isMounted) return;

        if (msgsErr) {
          console.warn("Error loading chat messages:", msgsErr);
        } else if (historyMsgs && historyMsgs.length > 0) {
          setMessages(
            historyMsgs.map((m) => ({
              id: m.id,
              role: m.role as "user" | "assistant" | "model",
              content: m.content,
              created_at: m.created_at ?? undefined,
            }))
          );
        } else {
          setMessages([
            {
              id: "welcome-1",
              role: "assistant",
              content:
                "Hello! I am your Intelligent Coach. I can help you hit your nutrition goals, suggest smart meal swaps, or answer any macro questions. What's on your mind today?",
            },
          ]);
        }
      } catch (err: any) {
        if (!isMounted) return;
        console.error("Chat init error:", err);
        showAppAlert("Error", err.message || "Failed to load chat session.");
      } finally {
        if (isMounted) {
          setIsLoadingHistory(false);
        }
      }
    };

    loadSessionAndHistory();

    return () => {
      isMounted = false;
    };
  }, [profile, isFreePreview]);

  const scrollToBottom = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      flatListRef.current?.scrollToEnd({ animated });
    });
  }, []);

  // 3. Send Message & Invoke Edge Function
  const handleSendMessage = async () => {
    const trimmed = inputText.trim();
    if (!trimmed || isSending || !sessionId || !profile?.id) return;

    setInputText("");
    const tempUserId = `temp-${Date.now()}`;
    const userMsg: ChatMessage = {
      id: tempUserId,
      role: "user",
      content: trimmed,
    };

    // Optimistic UI append
    setMessages((prev) => [...prev, userMsg]);
    setIsSending(true);
    scrollToBottom(true);

    try {
      const enhancedContext = enhancedEnabled
        ? await buildLocalHealthRagSnapshot(profile.id, profile.step_goal ?? 10000)
        : undefined;

      const { data, error } = await supabase.functions.invoke("ai-coach-chat", {
        body: {
          session_id: sessionId,
          message: trimmed,
          ...(enhancedContext ? { enhanced_context: enhancedContext } : {}),
        },
      });

      if (error) {
        const parsed = await parseEdgeFunctionError(error);
        throw new EdgeFunctionError(parsed);
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      const aiText = data?.response || data?.reply || data?.message;
      if (!aiText) {
        throw new Error("Received an empty response from Intelligent Coach.");
      }

      const aiMsg: ChatMessage = {
        id: `ai-${Date.now()}`,
        role: "assistant",
        content: aiText,
      };

      setMessages((prev) => [...prev, aiMsg]);
      scrollToBottom(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (err: any) {
      const isExpectedGuard = Boolean(err?.isExpectedGuard);
      if (isExpectedGuard) {
        console.warn("[coach/chat] Guardrail response:", err?.status, err?.message);
      } else {
        console.error("Intelligent Coach invocation failed:", err);
      }

      const fallbackText =
        err instanceof EdgeFunctionError
          ? err.message
          : "Something went wrong. Please try again.";

      const aiErrMsg: ChatMessage = {
        id: `ai-err-${Date.now()}`,
        role: "assistant",
        content: fallbackText,
      };
      setMessages((prev) => [...prev, aiErrMsg]);
      scrollToBottom(true);
    } finally {
      setIsSending(false);
    }
  };

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardVisible(true);
      scrollToBottom(true);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [scrollToBottom]);

  if (!profile) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const handleToggleEnhancedContext = async (nextVal: boolean) => {
    if (!profile?.id) return;
    await supabase
      .from("profiles")
      .update({
        enhanced_coach_context_enabled: nextVal,
        enhanced_coach_context_consented_at: nextVal ? new Date().toISOString() : null,
      } as any)
      .eq("id", profile.id);
    await refreshProfile();
  };

  const previewMessages: ChatMessage[] = [
    {
      id: "preview-user",
      role: "user",
      content: `I have ${remainingKcal} kcal and ${remainingProtein}g protein left for Supper after today's lower-body session. What can I grab from Tesco or cook in 10 minutes?`,
    },
    {
      id: "preview-assistant",
      role: "assistant",
      content: `### Evening Supper Strategy (${remainingKcal} kcal · ${remainingProtein}g Protein Left)\n\nOn a training day with **45m Strength** logged, prioritising a fast-digesting, high-protein supper supports overnight recovery without overshooting your fat ceiling.\n\n**1. MacroStack Recipe (10 min prep)**\n- **Lemon & Herb Chicken Pittas**: 180g grilled chicken breast, 1 wholemeal pitta (60g), 40g 0% Greek yoghurt tzatziki, cucumber & rocket — **445 kcal · 49g P · 42g C · 7g F**\n\n**2. UK Supermarket Grab-and-Go (Tesco)**\n- **Tesco Finest Chargrilled Chicken Breast Slices (160g pack)** + **250g pouch Microwave Wholegrain Rice (half pack, 125g)** + **150g Skyr Natural Yoghurt** — **460 kcal · 52g P · 41g C · 6g F**`,
    },
  ];

  const renderItem = ({ item }: { item: ChatMessage }) => {
    const isUser = item.role === "user";

    return (
      <View
        style={[
          styles.messageRow,
          isUser ? styles.userRow : styles.assistantRow,
        ]}
      >
        {!isUser && (
          <View style={[styles.avatarContainer, { backgroundColor: isDark ? "#27272a" : "#e4e4e7" }]}>
            <Ionicons name="shield-checkmark" size={14} color={colors.primary} />
          </View>
        )}
        <View
          style={[
            styles.messageBubble,
            isUser
              ? [styles.userBubble, { backgroundColor: colors.primary }]
              : [
                  styles.assistantBubble,
                  {
                    backgroundColor: isDark ? "#27272a" : "#f4f4f5",
                    borderColor: isDark ? "#3f3f46" : "#e4e4e7",
                  },
                ],
          ]}
        >
          {isUser ? (
            <Text style={styles.userText}>{item.content}</Text>
          ) : (
            <FormattedMarkdown>{item.content}</FormattedMarkdown>
          )}
        </View>
      </View>
    );
  };

  const renderFooter = () => {
    if (!isSending) return null;
    return (
      <View style={[styles.messageRow, styles.assistantRow]}>
        <View style={[styles.avatarContainer, { backgroundColor: isDark ? "#27272a" : "#e4e4e7" }]}>
          <Ionicons name="shield-checkmark" size={14} color={colors.primary} />
        </View>
        <View
          style={[
            styles.messageBubble,
            styles.assistantBubble,
            styles.typingBubble,
            {
              backgroundColor: isDark ? "#27272a" : "#f4f4f5",
              borderColor: isDark ? "#3f3f46" : "#e4e4e7",
            },
          ]}
        >
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.typingText, { color: colors.textSecondary }]}>
            Coach is analysing...
          </Text>
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <Stack.Screen
        options={{
          headerShown: false,
        }}
      />

      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 8,
            backgroundColor: colors.surface,
            borderBottomColor: colors.borderSubtle,
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </TouchableOpacity>

        <View style={styles.headerTitleContainer}>
          <View style={styles.titleWithBadge}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>Intelligent Coach</Text>
            <View style={[styles.proBadge, { backgroundColor: colors.primaryLight + "30" }]}>
              <Text style={[styles.proBadgeText, { color: colors.primaryDark }]}>PRO</Text>
            </View>
          </View>
          <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
            Advanced Context Nutrition & Training
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => {
            if (isFreePreview) return;
            if (enhancedEnabled) void handleToggleEnhancedContext(false);
            else setConsentOpen(true);
          }}
          activeOpacity={0.8}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 999,
            backgroundColor: enhancedEnabled && !isFreePreview ? colors.primarySoft : colors.surfaceSubtle,
            borderWidth: 1,
            borderColor: enhancedEnabled && !isFreePreview ? colors.primary : colors.borderSubtle,
          }}
        >
          <Text style={{ fontSize: 10, fontWeight: "800", color: enhancedEnabled && !isFreePreview ? colors.primaryText : colors.textMuted }}>
            {isFreePreview ? "PREVIEW" : enhancedEnabled ? "CONTEXT ON" : "CONTEXT OFF"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Live Context Ribbon */}
      <View style={{ backgroundColor: colors.surfaceSubtle, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle, paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <View style={{ backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
          <Text style={{ fontSize: 11, fontWeight: "700", color: colors.primaryText }}>
            {remainingKcal} kcal · {remainingProtein}g Pro left today
          </Text>
        </View>
        {isFreePreview && (
          <>
            <View style={{ backgroundColor: colors.card, borderColor: colors.borderSubtle, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.textSecondary }}>Sample: 8,420 steps</Text>
            </View>
            <View style={{ backgroundColor: colors.card, borderColor: colors.borderSubtle, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.textSecondary }}>45m Strength</Text>
            </View>
            <View style={{ backgroundColor: colors.card, borderColor: colors.borderSubtle, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.textSecondary }}>7h 20m Sleep</Text>
            </View>
          </>
        )}
      </View>

      {/* Messages */}
      {isLoadingHistory ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading coaching session...
          </Text>
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={isFreePreview ? previewMessages : messages}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListFooterComponent={isFreePreview ? undefined : renderFooter}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: 16 },
          ]}
          onContentSizeChange={() => scrollToBottom(true)}
          onLayout={() => scrollToBottom(false)}
          keyboardShouldPersistTaps="handled"
        />
      )}

      {/* Input Bar / Locked Pro Preview CTA */}
      {isFreePreview ? (
        <View
          style={{
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 14),
            gap: 10,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: colors.surfaceSubtle,
              borderColor: colors.borderSubtle,
              borderWidth: 1,
              borderRadius: 16,
              paddingHorizontal: 14,
              height: 44,
            }}
          >
            <Text style={{ color: colors.textMuted, fontSize: 13 }}>
              Ask your coach about macros, slots or swaps...
            </Text>
            <View style={{ backgroundColor: colors.primarySoft, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
              <Text style={{ color: colors.primaryText, fontSize: 10, fontWeight: "800" }}>PRO ONLY</Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={() => router.push("/subscription" as any)}
            activeOpacity={0.85}
            style={{
              height: 48,
              borderRadius: 14,
              backgroundColor: colors.primary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: isDark ? colors.background : colors.onPrimary, fontSize: 14, fontWeight: "800" }}>
              Unlock Pro Coach — £9.99/mo
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View
          style={[
            styles.inputContainer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.borderSubtle,
              paddingBottom: keyboardVisible ? 8 : Math.max(insets.bottom, 12),
            },
          ]}
        >
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: isDark ? "#27272a" : "#f1f5f9",
                color: colors.text,
              },
            ]}
            placeholder="Ask your coach anything..."
            placeholderTextColor={colors.textMuted}
            value={inputText}
            onChangeText={setInputText}
            multiline
            maxLength={1000}
            editable={!isSending}
          />
          <TouchableOpacity
            style={[
              styles.sendButton,
              {
                backgroundColor: inputText.trim() && !isSending ? colors.primary : colors.border,
              },
            ]}
            onPress={handleSendMessage}
            disabled={!inputText.trim() || isSending}
            activeOpacity={0.8}
          >
            {isSending ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <Ionicons name="arrow-up" size={20} color="#ffffff" />
            )}
          </TouchableOpacity>
        </View>
      )}

      <ConsentDisclosureModal
        visible={consentOpen}
        mode="enhanced_context"
        onCancel={() => setConsentOpen(false)}
        onConfirm={() => {
          setConsentOpen(false);
          void handleToggleEnhancedContext(true);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitleContainer: {
    alignItems: "center",
  },
  titleWithBadge: {
    flexDirection: "row",
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  proBadge: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  proBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    fontSize: 11,
    marginTop: 2,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  messageRow: {
    flexDirection: "row",
    marginBottom: 14,
    alignItems: "flex-end",
  },
  userRow: {
    justifyContent: "flex-end",
  },
  assistantRow: {
    justifyContent: "flex-start",
  },
  avatarContainer: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
    marginBottom: 4,
  },
  messageBubble: {
    maxWidth: "80%",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
  },
  userBubble: {
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    borderBottomLeftRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  userText: {
    color: "#ffffff",
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "500",
  },
  typingBubble: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
  },
  typingText: {
    marginLeft: 8,
    fontSize: 13,
    fontStyle: "italic",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    marginRight: 10,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 1,
  },
});

