import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { ArrowLeft, Bell, CheckCheck, ChevronRight, Trash2 } from "lucide-react-native";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../components/CustomAlert";
import { AppText as Text } from "../components/ui/AppText";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import {
  clearAllNotifications,
  fetchNotifications,
  markAllAsRead,
  markAsRead,
} from "../services/notificationService";
import { cancelWeeklyTasteCheckInReminder } from "../services/pushNotificationService";
import {
  getCalibrationEligibility,
  snoozeCalibrationWeek,
} from "../services/tasteCalibrationService";
import { useAppStore } from "../store/useAppStore";
import { Notification } from "../types/database";

interface NotificationTarget {
  pathname: string;
  params?: Record<string, string>;
}

const ALLOWED_ROUTE_PREFIXES = [
  "/weekly-report",
  "/monthly-review",
  "/(tabs)/",
  "/profile",
  "/(onboarding)/taste-profile",
  "/weight",
  "/progress-photos",
  "/body-measurements",
  "/movement-activity",
  "/health-sync",
  "/dietary-allergens",
  "/recipe/",
  "/coach/",
  "/coach-hub",
  "/fix-meal",
  "/subscription",
  "/workout/live",
  "/daily-blueprint",
  "/build-stack",
  "/offer/",
] as const;

function isAllowedRoute(pathname: string): boolean {
  if (!pathname.startsWith("/")) return false;
  return ALLOWED_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function extractQueryParam(
  rawCandidate: string,
  payload: Record<string, any> | null,
  paramName: string,
  payloadKey?: string
): string | null {
  const key = payloadKey ?? paramName;
  if (typeof payload?.[key] === "string" && payload[key].trim()) {
    return payload[key].trim();
  }
  const queryIdx = rawCandidate.indexOf("?");
  if (queryIdx !== -1) {
    const queryStr = rawCandidate.slice(queryIdx + 1);
    const match = new RegExp(`(?:^|&)${paramName}=([^&]+)`).exec(queryStr);
    if (match?.[1]) {
      return decodeURIComponent(match[1]);
    }
  }
  return null;
}

function resolveNotificationTarget(item: Notification): NotificationTarget | null {
  const payload =
    item.action_payload && typeof item.action_payload === "object"
      ? item.action_payload
      : null;

  const rawCandidate =
    (typeof item.deep_link === "string" && item.deep_link.trim()) ||
    (typeof payload?.deep_link === "string" && payload.deep_link.trim()) ||
    (typeof payload?.route === "string" && payload.route.trim()) ||
    "";

  const weekStartRaw =
    typeof payload?.week_start_date === "string"
      ? payload.week_start_date.trim()
      : typeof payload?.weekStart === "string"
        ? payload.weekStart.trim()
        : "";

  const isWeeklyReview =
    rawCandidate === "/weekly-report" ||
    item.type === "weekly_report" ||
    /weekly review/i.test(item.title || "");

  if (isWeeklyReview) {
    return {
      pathname: "/weekly-report",
      ...(weekStartRaw ? { params: { weekStart: weekStartRaw } } : {}),
    };
  }

  if (rawCandidate) {
    const profileNormalised =
      rawCandidate === "/(tabs)/profile" || rawCandidate.startsWith("/(tabs)/profile/")
        ? rawCandidate.replace("/(tabs)/profile", "/profile")
        : rawCandidate;
    const normalisedCandidate =
      profileNormalised.split("?")[0] === "/training"
        ? "/(tabs)/training"
        : profileNormalised;
    const cleanPath = normalisedCandidate.split("?")[0];
    if (isAllowedRoute(cleanPath)) {
      const tab = extractQueryParam(normalisedCandidate, payload, "tab");
      const requestId = extractQueryParam(normalisedCandidate, payload, "requestId", "request_id");
      const month = extractQueryParam(normalisedCandidate, payload, "month", "month_start_date");
      const mode = extractQueryParam(normalisedCandidate, payload, "mode");
      const params: Record<string, string> = {};
      if (tab) params.tab = tab;
      if (requestId) params.requestId = requestId;
      if (month) params.month = month;
      if (mode) params.mode = mode;
      return {
        pathname: cleanPath,
        ...(Object.keys(params).length > 0 ? { params } : {}),
      };
    }
  }

  switch (item.type) {
    case "monthly_review": {
      const month = extractQueryParam(rawCandidate, payload, "month", "month_start_date");
      return {
        pathname: "/monthly-review",
        ...(month ? { params: { month } } : {}),
      };
    }
    case "swipe_reminder":
      return { pathname: "/(onboarding)/taste-profile", params: { mode: "weekly" } };
    case "weigh_in":
    case "weight_reminder":
      return { pathname: "/weight" };
    case "progress_photo_request": {
      const requestId = extractQueryParam(rawCandidate, payload, "requestId", "request_id");
      return {
        pathname: "/progress-photos",
        ...(requestId ? { params: { requestId } } : {}),
      };
    }
    case "body_measurement_request": {
      const requestId = extractQueryParam(rawCandidate, payload, "requestId", "request_id");
      return {
        pathname: "/body-measurements",
        ...(requestId ? { params: { requestId } } : {}),
      };
    }
    case "meal_plan":
      return { pathname: "/(tabs)/shopping-list" };
    case "coach_document":
      return { pathname: "/coach-hub", params: { tab: "documents" } };
    case "coach_qa_reply":
    case "coach_message":
      return { pathname: "/coach-hub", params: { tab: "info" } };
    case "coach_nudge":
      return { pathname: "/coach-hub" };
    case "promo_offer": {
      const slug = typeof payload?.slug === "string" ? payload.slug.trim() : "";
      return slug ? { pathname: `/offer/${slug}` } : null;
    }
    default:
      return null;
  }
}

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const userId = profile?.id;

  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isTasteDue, setIsTasteDue] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (showSpinner = false) => {
    if (!userId) {
      setNotifications([]);
      setIsTasteDue(false);
      setIsLoading(false);
      return;
    }
    if (showSpinner) setIsLoading(true);
    try {
      const [data, tasteCheck] = await Promise.all([
        fetchNotifications(userId),
        getCalibrationEligibility({
          userId,
          dietaryPreferences: profile?.dietary_preferences,
          hardExclusions: profile?.hard_exclusions,
        }).catch(() => ({ eligible: false })),
      ]);
      setNotifications(data);
      setIsTasteDue(tasteCheck.eligible);
      const dbUnread = data.filter((n) => !n.is_read).length;
      useAppStore.getState().setUnreadNotificationCount(dbUnread + (tasteCheck.eligible ? 1 : 0));
    } catch (err) {
      console.warn("[notifications] Failed to load notifications:", err);
    } finally {
      setIsLoading(false);
    }
  }, [userId, profile]);

  useFocusEffect(
    useCallback(() => {
      void loadData(notifications.length === 0);
    }, [loadData, notifications.length])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData(false);
    setRefreshing(false);
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length + (isTasteDue ? 1 : 0);

  const handleMarkRead = async (item: Notification) => {
    if (item.is_read || !userId) return;
    setNotifications((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
    );
    try {
      await markAsRead(userId, item.id);
    } catch (err) {
      console.warn("[notifications] Failed to mark as read:", err);
    }
  };

  const handleItemPress = async (item: Notification) => {
    const target = resolveNotificationTarget(item);
    try {
      if (!item.is_read) {
        await handleMarkRead(item);
      }
    } finally {
      if (target) {
        router.replace(target as any);
      }
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!userId || unreadCount === 0) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    try {
      await markAllAsRead(userId);
    } catch (err) {
      console.warn("[notifications] Failed to mark all as read:", err);
    }
  };

  const handleConfirmClearAll = () => {
    if (!userId || notifications.length === 0) return;
    showAppAlert("Clear Notifications", "Remove all notifications from your inbox?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear All",
        style: "destructive",
        onPress: async () => {
          setNotifications([]);
          try {
            await clearAllNotifications(userId);
          } catch (err) {
            console.warn("[notifications] Failed to clear notifications:", err);
          }
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          activeOpacity={0.75}
          style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={18} color={colors.text} />
        </TouchableOpacity>
        <View style={styles.titleGroup}>
          <View
            style={[
              styles.iconBadge,
              { backgroundColor: colors.primarySoft },
            ]}
          >
            <Bell size={15} color={colors.primaryText} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Notifications</Text>
          {unreadCount > 0 && (
            <View style={[styles.unreadBadge, { backgroundColor: colors.destructiveBg }]}>
              <Text style={[styles.unreadBadgeText, { color: colors.destructive }]}>{unreadCount} new</Text>
            </View>
          )}
        </View>
        <View style={styles.headerSpacer} />
      </View>
      {notifications.length > 0 && (
        <View style={styles.actionsRow}>
          {unreadCount > 0 ? (
            <TouchableOpacity
              onPress={handleMarkAllAsRead}
              activeOpacity={0.75}
              style={[styles.actionChip, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <CheckCheck size={14} color={colors.primaryText} />
              <Text style={[styles.actionChipText, { color: colors.primaryText }]}>Mark all read</Text>
            </TouchableOpacity>
          ) : (
            <View />
          )}
          <TouchableOpacity
            onPress={handleConfirmClearAll}
            activeOpacity={0.75}
            style={[styles.actionChip, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
          >
            <Trash2 size={14} color={colors.destructive} />
            <Text style={[styles.actionChipText, { color: colors.destructive }]}>Clear all</Text>
          </TouchableOpacity>
        </View>
      )}

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 16 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        >
          {notifications.length === 0 && !isTasteDue ? (
            <View style={styles.emptyState}>
              <Ionicons name="notifications-off-outline" size={40} color={colors.textMuted} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>All caught up</Text>
              <Text style={[styles.emptySub, { color: colors.textMuted }]}>
                Updates from your coach and reminders will appear here.
              </Text>
            </View>
          ) : (
            <>
              {isTasteDue && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => router.replace("/(onboarding)/taste-profile?mode=weekly" as any)}
                  style={[
                    styles.card,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  <View style={styles.cardTopRow}>
                    <View style={styles.cardTitleWrap}>
                      <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} />
                      <Text style={[styles.cardTitle, { color: colors.text, fontFamily: FONT_FAMILY.bold }]} numberOfLines={1}>
                        Taste Check-In
                      </Text>
                    </View>
                    <View style={styles.cardTopRight}>
                      <Text style={[styles.cardDate, { color: colors.primaryText }]}>Due</Text>
                      <ChevronRight size={15} color={colors.textMuted} />
                    </View>
                  </View>
                  <Text style={[styles.cardMessage, { color: colors.textSecondary }]}>
                    5 quick swipes to keep your recipe recommendations tuned to your tastes.
                  </Text>
                  <View style={[styles.cardFooter, { justifyContent: "space-between", marginTop: 6 }]}>
                    <Text style={[styles.cardFooterText, { color: colors.primaryText }]}>
                      Start (5 swipes)
                    </Text>
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation();
                        setIsTasteDue(false);
                        useAppStore.getState().setUnreadNotificationCount(
                          notifications.filter((n) => !n.is_read).length
                        );
                        if (userId) void snoozeCalibrationWeek(userId);
                        void cancelWeeklyTasteCheckInReminder();
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={[styles.cardFooterText, { color: colors.textMuted }]}>Later</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              )}
              {notifications.map((item) => {
              const target = resolveNotificationTarget(item);
              return (
                <TouchableOpacity
                  key={item.id}
                  activeOpacity={0.75}
                  onPress={() => void handleItemPress(item)}
                  style={[
                    styles.card,
                    {
                      backgroundColor: item.is_read ? colors.surfaceSubtle : colors.card,
                      borderColor: item.is_read ? colors.borderSubtle : colors.primary,
                    },
                  ]}
                >
                  <View style={styles.cardTopRow}>
                    <View style={styles.cardTitleWrap}>
                      {!item.is_read && <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} />}
                      <Text
                        style={[
                          styles.cardTitle,
                          { color: colors.text, fontFamily: item.is_read ? FONT_FAMILY.semibold : FONT_FAMILY.bold },
                        ]}
                        numberOfLines={1}
                      >
                        {item.title}
                      </Text>
                    </View>
                    <View style={styles.cardTopRight}>
                      <Text style={[styles.cardDate, { color: colors.textMuted }]}>
                        {new Date(item.created_at).toLocaleDateString("en-GB", { month: "short", day: "numeric" })}
                      </Text>
                      {target && <ChevronRight size={15} color={colors.textMuted} />}
                    </View>
                  </View>
                  <Text style={[styles.cardMessage, { color: colors.textSecondary }]}>{item.message}</Text>
                  {!target && !item.is_read && (
                    <View style={styles.cardFooter}>
                      <Text style={[styles.cardFooterText, { color: colors.primaryText }]}>
                        Tap to mark as read
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconBadge: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18 },
  unreadBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  unreadBadgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  headerSpacer: { width: 38 },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    gap: 8,
  },
  actionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingTop: 12, gap: 10, flexGrow: 1 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 64, gap: 8 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 16, marginTop: 4 },
  emptySub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 13,
    textAlign: "center",
    paddingHorizontal: 28,
    lineHeight: 19,
  },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  cardTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTopRight: { flexDirection: "row", alignItems: "center", gap: 4 },
  cardTitleWrap: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  cardTitle: { fontSize: 14, flex: 1 },
  cardDate: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  cardMessage: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  cardFooter: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  cardFooterText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
});