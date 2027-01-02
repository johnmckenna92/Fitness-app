import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Bell, Scale } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  AppStateStatus,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WidgetRenderer from "../../components/home/WidgetRenderer";
import { QuickStartCard } from "../../components/home/QuickStartCard";
import { PausedCoachingBanner } from "../../components/coach/PausedCoachingBanner";
import { ScheduledMaintenanceBanner } from "../../components/maintenance/ScheduledMaintenanceBanner";
import { AppText } from "../../components/ui/AppText";
import { ProfileAvatarButton } from "../../components/ui/ProfileAvatarButton";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { hasWeightLogForDate } from "../../services/dailyLogsService";
import { getUnreadCount } from "../../services/notificationService";
import { getCalibrationEligibility } from "../../services/tasteCalibrationService";
import { useAppStore } from "../../store/useAppStore";
import {
  getLocalWeighInSchedule,
  isWeighInDueToday,
  resolveWeighInDays,
} from "../../utils/weighInSchedule";
import { titleCaseFirstName } from "../../utils/formatters";

export default function CommandCenterScreen() {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const lastProfileRefreshRef = useRef<number>(0);
  const { profile, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked, hasProAccess, hasFeature } = useEntitlements();
  const showCoachChatIcon = !isActiveTrainerLinked || hasFeature("intelligent_coach_chat");
  const {
    fetchDynamicConfig,
    syncHealth,
    isLoadingConfig,
    selectedDate,
    syncCalendarDayOnResume,
    loadWeekWindow,
    prefetchAdjacentDays,
  } = useAppStore();
  const [refreshing, setRefreshing] = useState(false);
  const [localWeighInDays, setLocalWeighInDays] = useState<number[] | null>(null);
  const [hasLoggedWeightToday, setHasLoggedWeightToday] = useState<boolean>(true);
  const [quickStartRefresh, setQuickStartRefresh] = useState(0);

  // Notification badge state
  const [unreadCount, setUnreadCount] = useState(0);

  const checkWeighInStatus = useCallback(async () => {
    if (!profile?.id) return;
    const [logged, localDays] = await Promise.all([
      hasWeightLogForDate(profile.id),
      getLocalWeighInSchedule(profile.id),
    ]);
    setHasLoggedWeightToday(logged);
    setLocalWeighInDays(localDays);
  }, [profile]);

  const weighInDueToday = useMemo(() => {
    const scheduledDays = resolveWeighInDays({
      profile,
      isActiveTrainerLinked,
      hasProAccess,
      localCustomDays: localWeighInDays,
    });
    return isWeighInDueToday(scheduledDays, hasLoggedWeightToday);
  }, [
    profile,
    isActiveTrainerLinked,
    hasProAccess,
    localWeighInDays,
    hasLoggedWeightToday,
  ]);

  const userId = profile?.id;
  const trainerId = profile?.trainer_id;
  const stepGoal = profile?.step_goal ?? 10000;

  const fetchUnreadBadge = useCallback(async () => {
    if (!userId) return;
    try {
      const [dbUnread, tasteCheck] = await Promise.all([
        getUnreadCount(userId),
        getCalibrationEligibility({
          userId,
          dietaryPreferences: profile?.dietary_preferences,
          hardExclusions: profile?.hard_exclusions,
        }).catch(() => ({ eligible: false })),
      ]);
      const totalUnread = dbUnread + (tasteCheck.eligible ? 1 : 0);
      setUnreadCount(totalUnread);
      useAppStore.getState().setUnreadNotificationCount(totalUnread);
    } catch (err) {
      console.error("Failed to query unread notification count:", err);
    }
  }, [userId, profile]);

  useFocusEffect(
    useCallback(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      const now = Date.now();
      if (now - lastProfileRefreshRef.current >= 15000) {
        lastProfileRefreshRef.current = now;
        void refreshProfile();
      }
      fetchDynamicConfig(trainerId);
      if (userId) {
        const currentSelectedDate = useAppStore.getState().selectedDate;
        syncHealth(userId, stepGoal, { interactive: false });
        void loadWeekWindow(userId, currentSelectedDate, { forceRefresh: true, prefetchPrior: true });
        void fetchUnreadBadge();
        void checkWeighInStatus();
        setQuickStartRefresh((c) => c + 1);
      }
    }, [userId, trainerId, stepGoal, refreshProfile, fetchDynamicConfig, syncHealth, loadWeekWindow, fetchUnreadBadge, checkWeighInStatus]),
  );

  useEffect(() => {
    if (profile?.id && selectedDate) {
      prefetchAdjacentDays(profile.id, selectedDate);
    }
  }, [profile?.id, selectedDate, prefetchAdjacentDays]);

  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (nextAppState: AppStateStatus) => {
        if (nextAppState === "active") {
          syncCalendarDayOnResume();
          fetchDynamicConfig(profile?.trainer_id);
          if (profile?.id) {
            const currentSelectedDate = useAppStore.getState().selectedDate;
            syncHealth(profile.id, profile.step_goal ?? 10000, { interactive: false });
            void loadWeekWindow(profile.id, currentSelectedDate, { forceRefresh: true, prefetchPrior: true });
            void fetchUnreadBadge();
            void checkWeighInStatus();
          }
        }
      },
    );

    return () => {
      subscription.remove();
    };
  }, [profile?.id, profile?.trainer_id, profile?.step_goal, syncCalendarDayOnResume, fetchDynamicConfig, syncHealth, loadWeekWindow, fetchUnreadBadge, checkWeighInStatus]);

  const onRefresh = async () => {
    setRefreshing(true);
    lastProfileRefreshRef.current = Date.now();
    await Promise.all([
      refreshProfile(),
      fetchDynamicConfig(profile?.trainer_id),
      profile?.id
        ? syncHealth(profile.id, profile.step_goal ?? 10000, { interactive: false })
        : Promise.resolve(),
      profile?.id
        ? loadWeekWindow(profile.id, selectedDate, { forceRefresh: true, prefetchPrior: true })
        : Promise.resolve(),
      fetchUnreadBadge(),
      checkWeighInStatus(),
    ]);
    setRefreshing(false);
  };

  const clientName = titleCaseFirstName(profile?.full_name, "Athlete");

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, backgroundColor: colors.background },
      ]}
    >
      {/* Top Header */}
      <View style={styles.header}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <AppText style={[styles.headerSubtitle, { color: colors.primaryText }]}>
            TODAY
          </AppText>
          <AppText
            style={[styles.headerTitle, { color: colors.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Hi, {clientName}
          </AppText>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/notifications" as any)}
            accessibilityLabel="Notifications"
            accessibilityRole="button"
            style={[
              styles.headerIconBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                marginRight: 6,
              },
            ]}
          >
            <Bell size={18} color={colors.text} />
            {unreadCount > 0 && (
              <View
                style={[
                  styles.bellBadge,
                  { backgroundColor: colors.destructive },
                ]}
              >
                <AppText style={[styles.bellBadgeText, { color: colors.surface }]}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </AppText>
              </View>
            )}
          </TouchableOpacity>

          {showCoachChatIcon && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => router.push("/coach/chat" as any)}
              accessibilityLabel="MacroStack Coach"
              accessibilityRole="button"
              style={[
                styles.headerIconBtn,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                  marginRight: 6,
                },
              ]}
            >
              <Ionicons name="chatbubbles-outline" size={20} color={colors.primaryText} />
            </TouchableOpacity>
          )}

          <ProfileAvatarButton />
        </View>
      </View>

      {/* Dynamic Widget Registry Engine */}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isLoadingConfig}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Weigh-In Due Banner */}
        {weighInDueToday && (
          <View
            style={[
              styles.weighInBanner,
              {
                backgroundColor: colors.card,
                borderColor: colors.primary,
              },
            ]}
          >
            <View style={styles.weighInLeft}>
              <View
                style={[
                  styles.weighInIconCircle,
                  {
                    backgroundColor: colors.primarySoft,
                  },
                ]}
              >
                <Scale size={20} color={colors.primaryText} />
              </View>
              <View style={styles.weighInTextGroup}>
                <AppText style={[styles.weighInEyebrow, { color: colors.primaryText }]}>
                  SCHEDULED CHECK-IN
                </AppText>
                <AppText style={[styles.weighInTitle, { color: colors.text }]}>
                  Weigh-In Due Today
                </AppText>
                <AppText style={[styles.weighInSub, { color: colors.textSecondary }]}>
                  Log your morning weight to keep your trend up to date.
                </AppText>
              </View>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => router.push("/weight" as any)}
              style={[styles.weighInBtn, { backgroundColor: colors.primary }]}
            >
              <AppText
                style={[
                  styles.weighInBtnText,
                  { color: colors.onPrimary },
                ]}
              >
                Log Weight
              </AppText>
            </TouchableOpacity>
          </View>
        )}

        {/* Paused Coaching Banner */}
        <PausedCoachingBanner />

        {/* Slim Scheduled Maintenance Banner */}
        <ScheduledMaintenanceBanner />

        {/* Slim Collapsible Quick Start Card */}
        <QuickStartCard profile={profile} refreshTrigger={quickStartRefresh} />

        {/* Primary Dashboard Widgets (Day selector, daily targets, meal breakdown, Fix My Meal, weight, steps) */}
        <WidgetRenderer />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 16,
  },
  headerSubtitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    letterSpacing: 1.5,
  },
  headerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 24,
    marginTop: 2,
    letterSpacing: -0.5,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
    position: "relative",
  },
  bellBadge: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  bellBadgeText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  weighInBanner: {
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 16,
    marginBottom: 16,
    gap: 12,
  },
  weighInLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  weighInIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  weighInTextGroup: {
    flex: 1,
    gap: 2,
  },
  weighInEyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  weighInTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
  },
  weighInSub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  weighInBtn: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  weighInBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
  scroll: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 48,
  },
  coachBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
  },
  calibrationBanner: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },
  calibrationTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  calibrationBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  calibrationBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  calibrationTitle: {
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  calibrationSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  calibrationBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 12,
  },
  calibrationBtnText: {
    color: "#0a0a0a",
    fontSize: 14,
    fontWeight: "700",
  },
  coachBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    marginRight: 8,
  },
  coachBannerIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  coachBannerTextContainer: {
    flex: 1,
  },
  coachBannerHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  coachBannerTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  coachBannerBadge: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  coachBannerBadgeText: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  coachBannerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
});
