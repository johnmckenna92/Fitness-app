import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Stack, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { triggerHaptic } from "../../utils/haptics";
import { AppText as Text } from "../../components/ui/AppText";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { showAppAlert } from "../../components/CustomAlert";
import { FormattedMarkdown } from "../../components/FormattedMarkdown";
import { ConsentDisclosureModal } from "../../components/health/ConsentDisclosureModal";
import { FONT_FAMILY } from "../../constants/Typography";
import { isActiveTrainerLinkedProfile, useAuth } from "../../ctx/AuthContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { useTheme } from "../../ctx/ThemeContext";
import { AutomationPausedBanner } from "../../components/maintenance/AutomationPausedBanner";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { ToolUnavailableView } from "../../components/ui/ToolUnavailableView";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { supabase } from "../../lib/supabase";
import { getLocalDateString, summarizeDailyLogs } from "../../services/dailyLogsService";
import { buildLocalHealthRagSnapshot } from "../../services/localHealthRagService";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";
import { useAppStore } from "../../store/useAppStore";
import { buildCoachQuickPrompts, CoachQuickPrompt } from "../../utils/coachPrompts";
import { EdgeFunctionError, parseEdgeFunctionError } from "../../utils/edgeFunctionError";

export type CoachResponseMode = "short" | "detailed";

export interface ChatMessage {
  id: string;
  dbId?: string | null;
  role: "user" | "assistant" | "model";
  content: string;
  created_at?: string;
  responseMode?: CoachResponseMode;
  expanded?: boolean;
}

interface ChatSessionSummary {
  id: string;
  title: string;
  updated_at: string;
}

const RESPONSE_MODE_PREFIX = "@coach_response_mode_v1_";

function createUuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function buildSessionTitle(message: string): string {
  const singleLine = message.replace(/\s+/g, " ").trim();
  if (!singleLine) return "Coaching Session";
  return singleLine.length > 48 ? `${singleLine.slice(0, 45).trimEnd()}...` : singleLine;
}

function formatSessionTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const WELCOME_MESSAGE: ChatMessage = {
  id: "welcome-1",
  role: "assistant",
  content:
    "Welcome to **MacroStack Coach**. Ask about your remaining macros, quick UK meal swaps, or workout fuelling, or tap a prompt below to get started.",
};

export default function CoachChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile, refreshProfile, isOfflineMode } = useAuth();
  const { isOffline } = useNetworkStatus();
  const isOnlineBlocked = isOffline || isOfflineMode;
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();
  const { colors } = useTheme();
  const { hasFeature } = useEntitlements();
  const { effectiveTargets, isTrainingDay } = useDailyBlueprint();

  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const localSteps = useAppStore((s) => s.localSteps);
  const dailyStepsByDate = useAppStore((s) => s.dailyStepsByDate);
  const healthSyncStatus = useAppStore((s) => s.healthSyncStatus);

  const todayDateStr = getLocalDateString();
  const todayLogs = useMemo(
    () => dailyLogsByDate[todayDateStr] ?? [],
    [dailyLogsByDate, todayDateStr]
  );
  const { totals: todayConsumed } = useMemo(() => summarizeDailyLogs(todayLogs), [todayLogs]);

  const userId = profile?.id ?? null;
  const stepGoal = profile?.step_goal ?? 10000;
  const kcalDelta = Math.round(effectiveTargets.calories - todayConsumed.calories);
  const proteinDelta = Math.round(effectiveTargets.protein - todayConsumed.protein);
  const healthConnected = healthSyncStatus === "synced" || localSteps > 0;

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [inputText, setInputText] = useState("");
  const [responseMode, setResponseMode] = useState<CoachResponseMode>("short");
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const activeSessionRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

  // 3-State Entitlement Gate
  const isActiveTrainerLinked = isActiveTrainerLinkedProfile(profile);
  const hasCoachAccess = hasFeature("intelligent_coach_chat");
  const isFreePreview = Boolean(profile && !hasCoachAccess && !isActiveTrainerLinked);
  const isCoachLocked = Boolean(profile && !hasCoachAccess && isActiveTrainerLinked);
  const enhancedEnabled = Boolean((profile as any)?.enhanced_coach_context_enabled);

  // Load persisted responseMode per user
  useEffect(() => {
    if (!userId) return;
    let mounted = true;
    AsyncStorage.getItem(`${RESPONSE_MODE_PREFIX}${userId}`)
      .then((saved) => {
        if (!mounted) return;
        if (saved === "short" || saved === "detailed") {
          setResponseMode(saved);
        } else {
          setResponseMode("short");
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [userId]);

  const handleSelectResponseMode = useCallback(
    (nextMode: CoachResponseMode) => {
      if (nextMode === responseMode) return;
      setResponseMode(nextMode);
      triggerHaptic("selection");
      if (userId) {
        AsyncStorage.setItem(`${RESPONSE_MODE_PREFIX}${userId}`, nextMode).catch(() => {});
      }
    },
    [userId, responseMode]
  );

  const loadSessionMessages = useCallback(
    async (targetSessionId: string) => {
      if (!userId) return;
      activeSessionRef.current = targetSessionId;
      setSessionId(targetSessionId);
      setIsLoadingHistory(true);
      try {
        const { data: historyMsgs, error: msgsErr } = await supabase
          .from("chat_messages")
          .select("id, role, content, created_at")
          .eq("session_id", targetSessionId)
          .eq("user_id", userId)
          .order("created_at", { ascending: true });

        if (activeSessionRef.current !== targetSessionId) return;

        if (msgsErr) {
          console.warn("Error loading chat messages:", msgsErr);
          setMessages([WELCOME_MESSAGE]);
        } else if (historyMsgs && historyMsgs.length > 0) {
          setMessages(
            historyMsgs.map((m) => ({
              id: m.id,
              dbId: m.id,
              role: m.role as "user" | "assistant" | "model",
              content: m.content,
              created_at: m.created_at ?? undefined,
            }))
          );
        } else {
          setMessages([WELCOME_MESSAGE]);
        }
      } catch {
        if (activeSessionRef.current !== targetSessionId) return;
        showAppAlert("Could Not Load Chat", "Unable to load this chat session right now.");
      } finally {
        if (activeSessionRef.current === targetSessionId) {
          setIsLoadingHistory(false);
        }
      }
    },
    [userId]
  );

  const fetchUserSessions = useCallback(async () => {
    if (!userId) return [] as ChatSessionSummary[];
    setIsLoadingSessions(true);
    try {
      const { data, error } = await supabase
        .from("chat_sessions")
        .select("id, title, updated_at")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(20);

      if (error) {
        console.warn("Error fetching chat sessions:", error);
        return [];
      }
      const list = (data ?? []).map((s) => ({
        id: s.id,
        title: s.title || "Coaching Session",
        updated_at: s.updated_at || new Date().toISOString(),
      }));
      setSessions(list);
      return list;
    } finally {
      setIsLoadingSessions(false);
    }
  }, [userId]);

  // Initial Load (Entitled Users Only)
  useEffect(() => {
    if (!userId || !hasCoachAccess) {
      return;
    }

    let isMounted = true;

    const init = async () => {
      try {
        const list = await fetchUserSessions();
        if (!isMounted) return;

        if (list.length > 0) {
          await loadSessionMessages(list[0].id);
        } else {
          activeSessionRef.current = null;
          setSessionId(null);
          setMessages([WELCOME_MESSAGE]);
          setIsLoadingHistory(false);
        }
      } catch {
        if (!isMounted) return;
        showAppAlert("Could Not Load Chat", "Unable to load coaching history right now.");
        setIsLoadingHistory(false);
      }
    };

    void init();

    return () => {
      isMounted = false;
    };
  }, [userId, hasCoachAccess, fetchUserSessions, loadSessionMessages]);

  const scrollToBottom = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      flatListRef.current?.scrollToEnd({ animated });
    });
  }, []);

  const handleStartNewChat = useCallback(() => {
    requestIdRef.current += 1;
    activeSessionRef.current = null;
    setSessionId(null);
    setMessages([WELCOME_MESSAGE]);
    setIsSending(false);
    setHistoryOpen(false);
    triggerHaptic("selection");
  }, []);

  const handleOpenHistory = useCallback(() => {
    setHistoryOpen(true);
    void fetchUserSessions();
  }, [fetchUserSessions]);

  const handleSelectSession = useCallback(
    (targetId: string) => {
      setHistoryOpen(false);
      if (targetId === sessionId) return;
      requestIdRef.current += 1;
      setIsSending(false);
      void loadSessionMessages(targetId);
    },
    [sessionId, loadSessionMessages]
  );

  // Send Message & Invoke Edge Function
  const handleSendMessage = useCallback(
    async (overrideText?: string) => {
      const trimmed = (overrideText ?? inputText).trim();
      if (!trimmed || isSending || !userId || !hasCoachAccess || systemStatus.ai_paused || isOnlineBlocked) return;

      if (!overrideText) {
        setInputText("");
      }

      const isBrandNewSession = !sessionId;
      const targetSessionId = sessionId ?? createUuid();
      if (isBrandNewSession) {
        activeSessionRef.current = targetSessionId;
        setSessionId(targetSessionId);
      }

      const currentReqId = ++requestIdRef.current;
      const tempUserId = `temp-${Date.now()}`;
      const userMsg: ChatMessage = {
        id: tempUserId,
        role: "user",
        content: trimmed,
      };

      setMessages((prev) => {
        const cleaned = prev.filter((m) => m.id !== WELCOME_MESSAGE.id);
        return [...cleaned, userMsg];
      });
      setIsSending(true);
      scrollToBottom(true);

      try {
        const localDate = getLocalDateString();
        const enhancedContext = enhancedEnabled
          ? await buildLocalHealthRagSnapshot(userId, stepGoal, {
              todaySteps: localSteps,
              dailyStepsByDate,
            })
          : undefined;

        const { data, error } = await supabase.functions.invoke("ai-coach-chat", {
          body: {
            session_id: targetSessionId,
            message: trimmed,
            responseMode,
            local_date: localDate,
            timezone_offset_minutes: new Date().getTimezoneOffset(),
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
          throw new Error("Received an empty response from MacroStack Coach.");
        }

        // Auto-title new session cleanly on first user message
        if (isBrandNewSession) {
          const nextTitle = buildSessionTitle(trimmed);
          void supabase
            .from("chat_sessions")
            .update({ title: nextTitle, updated_at: new Date().toISOString() })
            .eq("id", targetSessionId)
            .eq("user_id", userId)
            .then(() => {
              setSessions((prev) => [
                { id: targetSessionId, title: nextTitle, updated_at: new Date().toISOString() },
                ...prev.filter((s) => s.id !== targetSessionId),
              ]);
            });
        }

        // Ignore stale response if user switched session or started a new chat
        if (requestIdRef.current !== currentReqId || activeSessionRef.current !== targetSessionId) {
          return;
        }

        const aiMsg: ChatMessage = {
          id: data?.assistant_message_id || `ai-${Date.now()}`,
          dbId: data?.assistant_message_id ?? null,
          role: "assistant",
          content: aiText,
          responseMode,
          expanded: responseMode === "detailed",
        };

        setMessages((prev) => [...prev, aiMsg]);
        scrollToBottom(true);
        triggerHaptic("light");
      } catch (err: any) {
        if (requestIdRef.current !== currentReqId || activeSessionRef.current !== targetSessionId) {
          return;
        }

        const isExpectedGuard = Boolean(err?.isExpectedGuard);
        if (isExpectedGuard) {
          console.warn("[coach/chat] Guardrail response:", err?.status, err?.message);
        } else {
          console.error("MacroStack Coach invocation failed:", err);
        }

        if (
          err instanceof EdgeFunctionError &&
          err.status === 503 &&
          err.code === "MAINTENANCE_PAUSED"
        ) {
          markAiPausedLocally();
          setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
          setInputText(trimmed);
          return;
        }

        const fallbackText =
          err instanceof EdgeFunctionError
            ? err.message
            : sanitiseUserFacingError(err, "Something went wrong. Please try again.");

        const aiErrMsg: ChatMessage = {
          id: `ai-err-${Date.now()}`,
          role: "assistant",
          content: fallbackText,
        };
        setMessages((prev) => [...prev, aiErrMsg]);
        scrollToBottom(true);
      } finally {
        if (requestIdRef.current === currentReqId) {
          setIsSending(false);
        }
      }
    },
    [
      inputText,
      isSending,
      userId,
      stepGoal,
      hasCoachAccess,
      sessionId,
      enhancedEnabled,
      localSteps,
      dailyStepsByDate,
      responseMode,
      scrollToBottom,
      systemStatus.ai_paused,
      isOnlineBlocked,
      markAiPausedLocally,
    ]
  );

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

  const quickPrompts = useMemo<CoachQuickPrompt[]>(() => {
    return buildCoachQuickPrompts({
      remainingKcal: kcalDelta,
      remainingProtein: proteinDelta,
      targetCalories: effectiveTargets.calories,
      targetProtein: effectiveTargets.protein,
      isTrainingDay,
      logsCount: todayLogs.length,
      localSteps,
      stepGoal,
      healthConnected,
      enhancedEnabled,
    });
  }, [
    kcalDelta,
    proteinDelta,
    effectiveTargets.calories,
    effectiveTargets.protein,
    isTrainingDay,
    todayLogs.length,
    localSteps,
    stepGoal,
    healthConnected,
    enhancedEnabled,
  ]);

  const [reduceMotion, setReduceMotion] = useState(false);
  const [previewStage, setPreviewStage] = useState<"typing" | "streaming" | "done">("typing");
  const [previewChars, setPreviewChars] = useState(0);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const previewRemainingKcal = kcalDelta > 0 ? kcalDelta : 520;
  const previewRemainingProtein = proteinDelta > 0 ? proteinDelta : 48;
  const previewSteps = localSteps > 0 ? localSteps : 7420;

  const previewShortContent = useMemo(
    () =>
      `With ${previewRemainingKcal.toLocaleString("en-GB")} kcal, ${previewRemainingProtein}g protein left and ${previewSteps.toLocaleString("en-GB")} steps today, grab a Tesco Chargrilled Chicken Breast Pack (160g) with 125g microwave wholegrain rice and 150g Skyr yoghurt (460 kcal, 52g protein). That keeps you inside your calorie ceiling while hitting protein for overnight recovery.`,
    [previewRemainingKcal, previewRemainingProtein, previewSteps]
  );

  const previewDetailedContent = useMemo(
    () =>
      `Evening Supper Strategy (${previewRemainingKcal.toLocaleString("en-GB")} kcal · ${previewRemainingProtein}g P left · ${previewSteps.toLocaleString("en-GB")} steps)\n\n` +
      `1. Tesco Grab-and-Go (Zero Prep)\n` +
      `• Chargrilled Chicken Slices (160g) + 125g wholegrain rice + 150g natural Skyr: 460 kcal · 52g P · 41g C · 6g F\n\n` +
      `2. Quick 10-Min Cook\n` +
      `• Lemon & Herb Chicken Pitta: 180g grilled chicken breast, 1 wholemeal pitta (60g), 40g 0% Greek yoghurt, cucumber & rocket: 445 kcal · 49g P · 42g C · 7g F`,
    [previewRemainingKcal, previewRemainingProtein, previewSteps]
  );

  const activePreviewReply =
    responseMode === "detailed" ? previewDetailedContent : previewShortContent;

  useEffect(() => {
    if (hasCoachAccess) return;
    let streamTimer: ReturnType<typeof setInterval> | null = null;

    if (reduceMotion) {
      const doneTimer = setTimeout(() => {
        setPreviewStage("done");
        setPreviewChars(activePreviewReply.length);
      }, 0);
      return () => clearTimeout(doneTimer);
    }

    const resetTimer = setTimeout(() => {
      setPreviewStage("typing");
      setPreviewChars(0);
    }, 0);

    const typingTimer = setTimeout(() => {
      setPreviewStage("streaming");
      const total = activePreviewReply.length;
      const stepSize = Math.max(4, Math.ceil(total / 26));
      let cursor = 0;
      streamTimer = setInterval(() => {
        cursor = Math.min(total, cursor + stepSize);
        setPreviewChars(cursor);
        if (cursor >= total && streamTimer) {
          clearInterval(streamTimer);
          streamTimer = null;
          setPreviewStage("done");
        }
      }, 45);
    }, 500);

    return () => {
      clearTimeout(resetTimer);
      clearTimeout(typingTimer);
      if (streamTimer) clearInterval(streamTimer);
    };
  }, [hasCoachAccess, reduceMotion, activePreviewReply]);

  const handleExpandReply = useCallback(
    async (targetMsg: ChatMessage) => {
      if (!targetMsg.dbId || !sessionId || !userId || isSending || systemStatus.ai_paused) {
        return;
      }
      const currentReqId = ++requestIdRef.current;
      const targetSessionId = sessionId;
      setIsSending(true);
      scrollToBottom(true);

      try {
        const localDate = getLocalDateString();
        const enhancedContext = enhancedEnabled
          ? await buildLocalHealthRagSnapshot(userId, stepGoal, {
              todaySteps: localSteps,
              dailyStepsByDate,
            })
          : undefined;

        const { data, error } = await supabase.functions.invoke("ai-coach-chat", {
          body: {
            session_id: targetSessionId,
            expand_message_id: targetMsg.dbId,
            responseMode: "detailed",
            local_date: localDate,
            timezone_offset_minutes: new Date().getTimezoneOffset(),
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
          throw new Error("Empty response");
        }

        if (requestIdRef.current !== currentReqId || activeSessionRef.current !== targetSessionId) {
          return;
        }

        setMessages((prev) => [
          ...prev.map((m) => (m.id === targetMsg.id ? { ...m, expanded: true } : m)),
          {
            id: data?.assistant_message_id || `ai-${Date.now()}`,
            dbId: data?.assistant_message_id ?? null,
            role: "assistant",
            content: aiText,
            responseMode: "detailed",
            expanded: true,
          },
        ]);
        scrollToBottom(true);
        triggerHaptic("light");
      } catch (err: any) {
        if (requestIdRef.current !== currentReqId || activeSessionRef.current !== targetSessionId) {
          return;
        }
        if (
          err instanceof EdgeFunctionError &&
          err.status === 503 &&
          err.code === "MAINTENANCE_PAUSED"
        ) {
          markAiPausedLocally();
          return;
        }
        const fallbackText =
          err instanceof EdgeFunctionError
            ? err.message
            : sanitiseUserFacingError(err, "Something went wrong. Please try again.");
        setMessages((prev) => [
          ...prev,
          { id: `ai-err-${Date.now()}`, role: "assistant", content: fallbackText },
        ]);
        scrollToBottom(true);
      } finally {
        if (requestIdRef.current === currentReqId) {
          setIsSending(false);
        }
      }
    },
    [
      sessionId,
      userId,
      isSending,
      systemStatus.ai_paused,
      scrollToBottom,
      enhancedEnabled,
      stepGoal,
      localSteps,
      dailyStepsByDate,
      markAiPausedLocally,
    ]
  );

  if (isCoachLocked) {
    return <ToolUnavailableView title="MacroStack Coach" />;
  }

  if (!profile) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.background,
        }}
      >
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
      content: "I'm going to Tesco, what should I have for supper?",
    },
    {
      id: "preview-assistant",
      role: "assistant",
      content:
        previewStage === "typing"
          ? "..."
          : activePreviewReply.slice(0, previewStage === "done" ? activePreviewReply.length : previewChars),
    },
  ];

  const isWelcomeOnly =
    hasCoachAccess &&
    messages.length === 1 &&
    messages[0]?.id === WELCOME_MESSAGE.id;

  const lastMessageId = messages[messages.length - 1]?.id;

  const renderItem = ({ item }: { item: ChatMessage }) => {
    const isUser = item.role === "user";
    const isPreviewAssistant = !hasCoachAccess && item.id === "preview-assistant";
    const showExpand =
      hasCoachAccess &&
      !isUser &&
      !isSending &&
      item.id === lastMessageId &&
      item.responseMode === "short" &&
      !item.expanded &&
      Boolean(item.dbId);

    return (
      <View style={[styles.messageRow, isUser ? styles.userRow : styles.assistantRow]}>
        <View style={{ maxWidth: isUser ? "82%" : "92%", alignItems: isUser ? "flex-end" : "flex-start" }}>
          <View
            style={[
              styles.messageBubble,
              isUser
                ? [styles.userBubble, { backgroundColor: colors.primary, maxWidth: "100%" }]
                : [styles.assistantBubble, { backgroundColor: colors.card, borderColor: colors.cardBorder, maxWidth: "100%" }],
            ]}
          >
            {!isUser && (
              <View style={styles.assistantLabelRow}>
                <View style={[styles.coachDot, { backgroundColor: colors.primarySoft }]}>
                  <Ionicons name="shield-checkmark" size={11} color={colors.primaryText} />
                </View>
                <Text style={[styles.assistantLabel, { color: colors.primaryText }]}>
                  MacroStack Coach
                </Text>
              </View>
            )}
            {isUser ? (
              <Text style={[styles.userText, { color: colors.onPrimary }]}>{item.content}</Text>
            ) : isPreviewAssistant ? (
              <View style={{ gap: 8 }}>
                {previewStage === "typing" ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[styles.typingText, { color: colors.textSecondary, marginLeft: 0 }]}>
                      Checking your macros...
                    </Text>
                  </View>
                ) : (
                  <Text style={[styles.previewBodyText, { color: colors.text }]}>
                    {item.content}
                  </Text>
                )}
                {responseMode === "short" && previewStage === "done" && (
                  <Text style={[styles.previewHintText, { color: colors.textMuted }]}>
                    Tap Detailed for a fuller breakdown
                  </Text>
                )}
              </View>
            ) : (
              <FormattedMarkdown compact>{item.content}</FormattedMarkdown>
            )}
          </View>

          {showExpand && (
            <TouchableOpacity
              onPress={() => void handleExpandReply(item)}
              disabled={isOnlineBlocked || systemStatus.ai_paused}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Expand this reply"
              style={[styles.inlineExpandBtn, (isOnlineBlocked || systemStatus.ai_paused) && { opacity: 0.45 }]}
            >
              <Ionicons name="expand-outline" size={13} color={colors.primaryText} />
              <Text style={[styles.inlineExpandText, { color: colors.primaryText }]}>
                Expand
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  const renderFooter = () => {
    const showWelcomePills = isWelcomeOnly && !isSending && quickPrompts.length > 0;

    return (
      <View>
        {showWelcomePills && (
          <View style={styles.welcomePillsWrap}>
            <Text style={[styles.welcomePillsLabel, { color: colors.textMuted }]}>
              QUICK SUGGESTIONS
            </Text>
            <View style={styles.welcomePillsGrid}>
              {quickPrompts.map((pill) => (
                <TouchableOpacity
                  key={pill.id}
                  disabled={isOnlineBlocked || systemStatus.ai_paused}
                  activeOpacity={0.8}
                  style={[
                    styles.quickPill,
                    { backgroundColor: colors.surface, borderColor: colors.primaryBorder },
                    (isOnlineBlocked || systemStatus.ai_paused) && { opacity: 0.45 },
                  ]}
                  onPress={() => {
                    if (isOnlineBlocked || systemStatus.ai_paused) return;
                    triggerHaptic("light");
                    void handleSendMessage(pill.prompt);
                  }}
                >
                  <Text style={[styles.quickPillText, { color: colors.primaryText }]}>
                    {pill.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {isSending && (
          <View style={[styles.messageRow, styles.assistantRow]}>
            <View
              style={[
                styles.messageBubble,
                styles.assistantBubble,
                styles.typingBubble,
                { backgroundColor: colors.card, borderColor: colors.cardBorder },
              ]}
            >
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.typingText, { color: colors.textSecondary }]}>
                Reviewing your macros...
              </Text>
            </View>
          </View>
        )}
      </View>
    );
  };

  const calChipLabel =
    kcalDelta > 0
      ? `${kcalDelta} kcal left`
      : kcalDelta === 0
      ? "Calories hit"
      : `+${Math.abs(kcalDelta)} kcal over`;

  const calChipColor =
    kcalDelta > 0
      ? colors.primaryText
      : kcalDelta === 0
      ? colors.success
      : colors.warning;

  const proChipLabel = proteinDelta > 0 ? `${proteinDelta}g P left` : "Protein hit";
  const proChipColor = proteinDelta > 0 ? colors.text : colors.success;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <Stack.Screen options={{ headerShown: false }} />

      {/* 2-Row Responsive Header */}
      <View
        style={[
          styles.headerWrap,
          {
            paddingTop: insets.top + 6,
            backgroundColor: colors.surface,
            borderBottomColor: colors.borderSubtle,
          },
        ]}
      >
        <View style={styles.headerRowTop}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Ionicons name="arrow-back" size={22} color={colors.text} />
          </TouchableOpacity>

          <View style={styles.headerTitleCol}>
            <Text numberOfLines={1} style={[styles.headerTitle, { color: colors.text }]}>
              MacroStack Coach
            </Text>
            <Text numberOfLines={1} style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
              Instant macro & meal guidance
            </Text>
          </View>

          <View style={styles.headerRightActions}>
            {hasCoachAccess ? (
              <>
                <TouchableOpacity
                  onPress={handleStartNewChat}
                  activeOpacity={0.75}
                  accessibilityLabel="New chat"
                  accessibilityRole="button"
                  style={[
                    styles.headerActionBtn,
                    { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Ionicons name="add" size={18} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleOpenHistory}
                  activeOpacity={0.75}
                  accessibilityLabel="Chat history"
                  accessibilityRole="button"
                  style={[
                    styles.headerActionBtn,
                    { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Ionicons name="time-outline" size={18} color={colors.text} />
                </TouchableOpacity>
              </>
            ) : (
              <View
                style={[
                  styles.previewTag,
                  { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                ]}
              >
                <Text style={[styles.previewTagText, { color: colors.primaryText }]}>
                  SAMPLE PREVIEW
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.headerRowControls}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Response length"
              style={[
                styles.segmentedWrap,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              <TouchableOpacity
                accessibilityRole="radio"
                accessibilityState={{ selected: responseMode === "short" }}
                onPress={() => handleSelectResponseMode("short")}
                activeOpacity={0.85}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 2 }}
                style={[styles.segmentBtn, responseMode === "short" && { backgroundColor: colors.primary }]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.segmentText,
                    { color: responseMode === "short" ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  Short
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="radio"
                accessibilityState={{ selected: responseMode === "detailed" }}
                onPress={() => handleSelectResponseMode("detailed")}
                activeOpacity={0.85}
                hitSlop={{ top: 6, bottom: 6, left: 2, right: 4 }}
                style={[styles.segmentBtn, responseMode === "detailed" && { backgroundColor: colors.primary }]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.segmentText,
                    { color: responseMode === "detailed" ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  Detailed
                </Text>
              </TouchableOpacity>
            </View>
            {hasCoachAccess && (
              <Text style={[styles.modeCaption, { color: colors.textMuted }]}>
                Applies to next reply
              </Text>
            )}
          </View>

          {hasCoachAccess && (
            <TouchableOpacity
              onPress={() => {
                if (enhancedEnabled) void handleToggleEnhancedContext(false);
                else setConsentOpen(true);
              }}
              activeOpacity={0.8}
              style={[
                styles.contextPill,
                {
                  backgroundColor: enhancedEnabled ? colors.primarySoft : colors.surfaceSubtle,
                  borderColor: enhancedEnabled ? colors.primaryBorder : colors.borderSubtle,
                },
              ]}
            >
              <Ionicons
                name="pulse-outline"
                size={13}
                color={enhancedEnabled ? colors.primaryText : colors.textMuted}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.contextPillText,
                  { color: enhancedEnabled ? colors.primaryText : colors.textMuted },
                ]}
              >
                {enhancedEnabled ? "Context On" : "Context Off"}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Pinned Live Context Bar */}
      <View
        style={[
          styles.contextBar,
          { backgroundColor: colors.surfaceSubtle, borderBottomColor: colors.borderSubtle },
        ]}
      >
        <View style={styles.contextMetricItem}>
          <Text style={[styles.contextMetricText, styles.tabularNums, { color: calChipColor }]}>
            {calChipLabel}
          </Text>
        </View>
        <Text style={[styles.contextSep, { color: colors.textMuted }]}>·</Text>
        <View style={styles.contextMetricItem}>
          <Text style={[styles.contextMetricText, styles.tabularNums, { color: proChipColor }]}>
            {proChipLabel}
          </Text>
        </View>
        {healthConnected && (
          <>
            <Text style={[styles.contextSep, { color: colors.textMuted }]}>·</Text>
            <View style={styles.contextMetricItem}>
              <Text style={[styles.contextMetricText, styles.tabularNums, { color: colors.textSecondary }]}>
                {`${localSteps.toLocaleString("en-GB")} steps`}
              </Text>
            </View>
          </>
        )}
      </View>

      {/* Messages */}
      {isLoadingHistory && Boolean(userId && hasCoachAccess) ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading coaching session...
          </Text>
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={hasCoachAccess ? messages : previewMessages}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListFooterComponent={hasCoachAccess ? renderFooter : undefined}
          contentContainerStyle={[styles.listContent, { paddingBottom: 16 }]}
          onContentSizeChange={() => scrollToBottom(true)}
          onLayout={() => scrollToBottom(false)}
          keyboardShouldPersistTaps="handled"
        />
      )}

      {/* Docked Quick Prompts (Active Thread) */}
      {hasCoachAccess &&
        !isWelcomeOnly &&
        !keyboardVisible &&
        !isSending &&
        quickPrompts.length > 0 && (
          <View
            style={[
              styles.dockedPromptsWrap,
              { backgroundColor: colors.background, borderTopColor: colors.borderSubtle },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.dockedPromptsScroll}
              keyboardShouldPersistTaps="handled"
            >
              {quickPrompts.map((pill) => (
                <TouchableOpacity
                  key={pill.id}
                  disabled={isOnlineBlocked || systemStatus.ai_paused}
                  activeOpacity={0.8}
                  style={[
                    styles.dockedPill,
                    { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    (isOnlineBlocked || systemStatus.ai_paused) && { opacity: 0.45 },
                  ]}
                  onPress={() => {
                    if (isOnlineBlocked || systemStatus.ai_paused) return;
                    triggerHaptic("light");
                    void handleSendMessage(pill.prompt);
                  }}
                >
                  <Text style={[styles.dockedPillText, { color: colors.primaryText }]}>
                    {pill.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

      {/* 3-State Bottom Composer / Preview / Coach-Locked */}
      {isFreePreview ? (
        <View
          style={[
            styles.lockedFooter,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.borderSubtle,
              paddingBottom: Math.max(insets.bottom, 14),
            },
          ]}
        >
          <View
            style={[
              styles.lockedInputBar,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <Text numberOfLines={1} style={[styles.lockedInputText, { color: colors.textMuted }]}>
              Ask about macros, meals or swaps...
            </Text>
            <View style={[styles.proOnlyBadge, { backgroundColor: colors.primarySoft }]}>
              <Text style={[styles.proOnlyText, { color: colors.primaryText }]}>PRO ONLY</Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={() => router.push("/subscription" as any)}
            activeOpacity={0.85}
            style={[styles.unlockBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.unlockBtnText, { color: colors.onPrimary }]}>
              Unlock MacroStack Pro ({'\u00A3'}9.99/mo)
            </Text>
          </TouchableOpacity>
        </View>
      ) : isCoachLocked ? (
        <View
          style={[
            styles.lockedFooter,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.borderSubtle,
              paddingBottom: Math.max(insets.bottom, 14),
            },
          ]}
        >
          <View
            style={[
              styles.coachLockedBox,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <Ionicons name="lock-closed-outline" size={16} color={colors.textSecondary} />
            <Text style={[styles.coachLockedText, { color: colors.textSecondary }]}>
              MacroStack Coach is not currently active on your account. Contact your coach in Coach Hub.
            </Text>
          </View>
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
          {systemStatus.ai_paused && (
            <View style={{ width: "100%", marginBottom: 4 }}>
              <AutomationPausedBanner />
            </View>
          )}
          {!systemStatus.ai_paused && isOnlineBlocked && (
            <View style={{ width: "100%" }}>
              <OfflineNoticeBanner message="Connect to the internet to message MacroStack Coach. Your draft is kept safely below." />
            </View>
          )}
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10, width: "100%" }}>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.inputBorder,
                  color: colors.text,
                },
              ]}
              placeholder="Ask about macros, meals or swaps..."
              placeholderTextColor={colors.textMuted}
              value={inputText}
              onChangeText={setInputText}
              multiline
              maxLength={1000}
              editable={!isSending && !systemStatus.ai_paused}
            />
            <TouchableOpacity
              style={[
                styles.sendButton,
                {
                  backgroundColor:
                    inputText.trim() && !isSending && !systemStatus.ai_paused && !isOnlineBlocked
                      ? colors.primary
                      : colors.border,
                },
              ]}
              onPress={() => {
                void handleSendMessage();
              }}
              disabled={!inputText.trim() || isSending || systemStatus.ai_paused || isOnlineBlocked}
              activeOpacity={0.8}
              accessibilityLabel="Send message"
              accessibilityRole="button"
            >
              {isSending ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Ionicons name="arrow-up" size={20} color={colors.onPrimary} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Session History Picker */}
      <BottomSheetModal visible={historyOpen} onClose={() => setHistoryOpen(false)}>
        <View
          style={[
            styles.historySheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 20),
            },
          ]}
        >
          <View style={styles.historyHeader}>
            <Text style={[styles.historyTitle, { color: colors.text }]}>Recent Chats</Text>
            <TouchableOpacity
              onPress={handleStartNewChat}
              activeOpacity={0.8}
              style={[styles.newChatChip, { backgroundColor: colors.primarySoft }]}
            >
              <Ionicons name="add" size={15} color={colors.primaryText} />
              <Text style={[styles.newChatChipText, { color: colors.primaryText }]}>New Chat</Text>
            </TouchableOpacity>
          </View>

          {isLoadingSessions ? (
            <View style={styles.historyEmpty}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : sessions.length === 0 ? (
            <View style={styles.historyEmpty}>
              <Text style={[styles.historyEmptyText, { color: colors.textSecondary }]}>
                No previous conversations yet.
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.historyList} showsVerticalScrollIndicator={false}>
              {sessions.map((item) => {
                const isActive = item.id === sessionId;
                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.8}
                    onPress={() => handleSelectSession(item.id)}
                    style={[
                      styles.historyItem,
                      {
                        backgroundColor: isActive ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: isActive ? colors.primaryBorder : colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.historyItemTextCol}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.historyItemTitle,
                          { color: isActive ? colors.primaryText : colors.text },
                        ]}
                      >
                        {item.title}
                      </Text>
                      <Text style={[styles.historyItemDate, { color: colors.textMuted }]}>
                        {formatSessionTimestamp(item.updated_at)}
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={isActive ? colors.primaryText : colors.textMuted}
                    />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
        </View>
      </BottomSheetModal>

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
  container: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  loadingText: { marginTop: 12, fontSize: 14, fontFamily: FONT_FAMILY.medium },
  headerWrap: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  headerRowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  backButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", marginLeft: -4 },
  headerTitleCol: { flex: 1, minWidth: 0 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: FONT_FAMILY.medium, fontSize: 12, marginTop: 1 },
  headerRightActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  headerActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerActionSpacer: { width: 36 },
  previewTag: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  previewTagText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  headerRowControls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  segmentedWrap: { flexDirection: "row", alignItems: "center", borderRadius: 999, borderWidth: 1, padding: 2 },
  segmentBtn: { paddingHorizontal: 12, minHeight: 30, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  segmentText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  contextPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    minHeight: 34,
    borderRadius: 999,
    borderWidth: 1,
  },
  contextPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  contextBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  contextMetricItem: { flexDirection: "row", alignItems: "center" },
  contextMetricText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  tabularNums: { fontVariant: ["tabular-nums"] },
  contextSep: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  listContent: { paddingHorizontal: 14, paddingTop: 14 },
  messageRow: { flexDirection: "row", marginBottom: 14 },
  userRow: { justifyContent: "flex-end" },
  assistantRow: { justifyContent: "flex-start" },
  messageBubble: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: 18 },
  userBubble: { maxWidth: "82%", borderBottomRightRadius: 4 },
  assistantBubble: { maxWidth: "92%", borderBottomLeftRadius: 4, borderWidth: 1 },
  assistantLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  coachDot: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  assistantLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.3 },
  userText: { fontFamily: FONT_FAMILY.medium, fontSize: 15, lineHeight: 21 },
  previewBodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  previewHintText: { fontFamily: FONT_FAMILY.medium, fontSize: 11.5 },
  inlineExpandBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginTop: 2,
  },
  inlineExpandText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  modeCaption: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  typingBubble: { flexDirection: "row", alignItems: "center", paddingVertical: 12 },
  typingText: { marginLeft: 8, fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  welcomePillsWrap: { marginTop: 4, marginBottom: 12, gap: 8 },
  welcomePillsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  welcomePillsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quickPill: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1 },
  quickPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  dockedPromptsWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  dockedPromptsScroll: { paddingHorizontal: 14, gap: 8 },
  dockedPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  dockedPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inputContainer: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 120,
    borderRadius: 21,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    fontFamily: FONT_FAMILY.regular,
    fontSize: 15,
    marginRight: 10,
  },
  sendButton: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  lockedFooter: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  lockedInputBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    minHeight: 44,
    gap: 8,
  },
  lockedInputText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 13 },
  proOnlyBadge: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  proOnlyText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10 },
  unlockBtn: { minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  unlockBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  coachLockedBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  coachLockedText: { flex: 1, fontFamily: FONT_FAMILY.medium, fontSize: 13, lineHeight: 19 },
  historySheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 18,
    maxHeight: 460,
  },
  historyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  historyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  newChatChip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  newChatChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  historyList: { maxHeight: 340 },
  historyItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
    gap: 10,
  },
  historyItemTextCol: { flex: 1, minWidth: 0 },
  historyItemTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  historyItemDate: { fontFamily: FONT_FAMILY.regular, fontSize: 11, marginTop: 2 },
  historyEmpty: { paddingVertical: 28, alignItems: "center", justifyContent: "center" },
  historyEmptyText: { fontFamily: FONT_FAMILY.medium, fontSize: 13 },
});

