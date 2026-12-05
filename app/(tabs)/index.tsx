import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Bell, RefreshCw, Scale } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  AppState,
  AppStateStatus,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WidgetRenderer from "../../components/home/WidgetRenderer";
import { QuickStartCard } from "../../components/home/QuickStartCard";
import { QuickWeightLogSheet } from "../../components/home/QuickWeightLogSheet";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { hasWeightLogForDate } from "../../services/dailyLogsService";
import { getUnreadCount } from "../../services/notificationService";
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
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked, hasProAccess } = useEntitlements();
  const {
    fetchDynamicConfig,
    syncHealth,
    isLoadingConfig,
    selectedDate,
    loadDailyLogsForDate,
    loadWeightLogsForDate,
    prefetchAdjacentDays,
  } = useAppStore();
  const [refreshing, setRefreshing] = useState(false);
  const [needsCalibration, setNeedsCalibration] = useState(false);
  const [localWeighInDays, setLocalWeighInDays] = useState<number[] | null>(null);
  const [hasLoggedWeightToday, setHasLoggedWeightToday] = useState<boolean>(true);
  const [isWeightSheetOpen, setIsWeightSheetOpen] = useState(false);
  const [quickStartRefresh, setQuickStartRefresh] = useState(0);

  useEffect(() => {
    if (!profile?.id) {
      return;
    }
    let active = true;
    AsyncStorage.getItem(`@taste_engine_calibrated_${profile.id}`).then((val) => {
      if (active) {
        setNeedsCalibration(val !== "completed" && val !== "dismissed" && val !== "true");
      }
    });
    return () => {
      active = false;
    };
  }, [profile?.id]);

  const dismissCalibration = async () => {
    setNeedsCalibration(false);
    if (profile?.id) {
      await AsyncStorage.setItem(`@taste_engine_calibrated_${profile.id}`, "dismissed");
    }
  };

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
      const count = await getUnreadCount(userId);
      setUnreadCount(count);
    } catch (err) {
      console.error("Failed to query unread notification count:", err);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      fetchDynamicConfig(trainerId);
      if (userId) {
        const currentSelectedDate = useAppStore.getState().selectedDate;
        syncHealth(userId, stepGoal, { interactive: false });
        void loadDailyLogsForDate(userId, currentSelectedDate, true);
        void loadWeightLogsForDate(userId, currentSelectedDate, true);
        void fetchUnreadBadge();
        void checkWeighInStatus();
        setQuickStartRefresh((c) => c + 1);
      }
    }, [userId, trainerId, stepGoal, fetchDynamicConfig, syncHealth, loadDailyLogsForDate, loadWeightLogsForDate, fetchUnreadBadge, checkWeighInStatus]),
  );

  useEffect(() => {
    if (profile?.id && selectedDate) {
      void loadDailyLogsForDate(profile.id, selectedDate);
      void loadWeightLogsForDate(profile.id, selectedDate);
      prefetchAdjacentDays(profile.id, selectedDate);
    }
  }, [profile?.id, selectedDate, loadDailyLogsForDate, loadWeightLogsForDate, prefetchAdjacentDays]);

  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (nextAppState: AppStateStatus) => {
        if (nextAppState === "active") {
          fetchDynamicConfig(profile?.trainer_id);
          if (profile?.id) {
            const currentSelectedDate = useAppStore.getState().selectedDate;
            syncHealth(profile.id, profile.step_goal ?? 10000, { interactive: false });
            void loadDailyLogsForDate(profile.id, currentSelectedDate, true);
            void loadWeightLogsForDate(profile.id, currentSelectedDate, true);
            void fetchUnreadBadge();
            void checkWeighInStatus();
          }
        }
      },
    );

    return () => {
      subscription.remove();
    };
  }, [profile?.id, profile?.trainer_id, profile?.step_goal, fetchDynamicConfig, syncHealth, loadDailyLogsForDate, loadWeightLogsForDate, fetchUnreadBadge, checkWeighInStatus]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      fetchDynamicConfig(profile?.trainer_id),
      profile?.id
        ? syncHealth(profile.id, profile.step_goal ?? 10000, { interactive: false })
        : Promise.resolve(),
      profile?.id
        ? loadDailyLogsForDate(profile.id, selectedDate, true)
        : Promise.resolve(),
      profile?.id
        ? loadWeightLogsForDate(profile.id, selectedDate, true)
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
        <View>
          <Text style={[styles.headerSubtitle, { color: colors.primaryText }]}>
            COMMAND CENTRE
          </Text>
          <Text style={[styles.headerTitle, { color: colors.text }]}>
            Welcome, {clientName}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/notifications" as any)}
            style={[
              styles.headerIconBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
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
                <Text style={[styles.bellBadgeText, { color: colors.surface }]}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/coach/chat" as any)}
            style={[
              styles.headerIconBtn,
              {
                backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(22, 163, 74, 0.1)",
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={20} color={colors.primaryText} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/(tabs)/profile" as any)}
            className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 items-center justify-center"
          >
            <Ionicons name="person-outline" size={18} color={colors.text} />
          </TouchableOpacity>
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
                    backgroundColor: isDark
                      ? "rgba(74, 222, 128, 0.14)"
                      : "rgba(16, 185, 129, 0.12)",
                  },
                ]}
              >
                <Scale size={20} color={colors.primaryText} />
              </View>
              <View style={styles.weighInTextGroup}>
                <Text style={[styles.weighInEyebrow, { color: colors.primaryText }]}>
                  SCHEDULED CHECK-IN
                </Text>
                <Text style={[styles.weighInTitle, { color: colors.text }]}>
                  Weigh-In Due Today
                </Text>
                <Text style={[styles.weighInSub, { color: colors.textSecondary }]}>
                  Log your morning weight to keep your protocol on track.
                </Text>
              </View>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setIsWeightSheetOpen(true)}
              style={[styles.weighInBtn, { backgroundColor: colors.primary }]}
            >
              <Text
                style={[
                  styles.weighInBtnText,
                  { color: isDark ? colors.background : colors.text },
                ]}
              >
                Log Weight
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Taste Engine Calibration Prompt (Non-blocking) */}
        {needsCalibration && (
          <View
            style={[
              styles.calibrationBanner,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
              },
            ]}
          >
            <View style={styles.calibrationTopRow}>
              <View style={[styles.calibrationBadge, { backgroundColor: colors.primaryLight + "25" }]}>
                <Ionicons name="flash" size={12} color={colors.primaryDark} style={{ marginRight: 4 }} />
                <Text style={[styles.calibrationBadgeText, { color: colors.primaryDark }]}>TASTE CALIBRATION</Text>
              </View>
              <TouchableOpacity onPress={dismissCalibration} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.calibrationTitle, { color: colors.text }]}>Train Your Smart Discovery Engine</Text>
            <Text style={[styles.calibrationSubtitle, { color: colors.textSecondary }]}>
              Swipe 10 quick meals so MacroStack tailors recipe suggestions and grocery lists to your exact palate.
            </Text>

            <TouchableOpacity
              activeOpacity={0.8}
              style={[styles.calibrationBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.push("/(onboarding)/taste-profile" as any)}
            >
              <Ionicons name="flame" size={16} color={colors.background} style={{ marginRight: 6 }} />
              <Text style={styles.calibrationBtnText}>Calibrate Taste Profile</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Slim Collapsible Quick Start Card */}
        <QuickStartCard profile={profile} refreshTrigger={quickStartRefresh} />

        {/* Compact Fix My Meal Entry Point */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push("/fix-meal" as any)}
          style={[
            styles.fixMealCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View
            style={[
              styles.fixMealIcon,
              {
                backgroundColor: isDark
                  ? "rgba(74, 222, 128, 0.14)"
                  : "rgba(16, 185, 129, 0.12)",
              },
            ]}
          >
            <RefreshCw size={16} color={colors.primaryText} />
          </View>
          <View style={styles.fixMealTextGroup}>
            <Text style={[styles.fixMealTitle, { color: colors.text }]} numberOfLines={1}>
              Fix My Meal
            </Text>
            <Text style={[styles.fixMealSub, { color: colors.textSecondary }]} numberOfLines={1}>
              Re-engineer any meal for higher protein
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </TouchableOpacity>

        {/* Primary Dashboard Widgets (Day selector, daily targets, insights, meal breakdown, weight, steps) */}
        <WidgetRenderer />
      </ScrollView>
      <QuickWeightLogSheet
        visible={isWeightSheetOpen}
        onClose={() => setIsWeightSheetOpen(false)}
        selectedDate={selectedDate}
        onSaved={() => {
          setHasLoggedWeightToday(true);
        }}
      />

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
    color: "#10b981",
    letterSpacing: 1.5,
  },
  headerTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 24,
    color: "#f8fafc",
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
  fixMealCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
    gap: 12,
  },
  fixMealIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  fixMealTextGroup: {
    flex: 1,
    gap: 1,
  },
  fixMealTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
  fixMealSub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
  },
});
