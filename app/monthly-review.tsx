import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Activity,
  Award,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Flame,
  Lock,
  Share2,
  Target,
  TrendingUp,
} from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { QUICK_WEIGHT_UNIT_KEY } from "../components/home/QuickWeightLogSheet";
import { CrossfadeJourneyPlayer } from "../components/progress/CrossfadeJourneyPlayer";
import { MonthlyShareCardModal } from "../components/review/MonthlyShareCardModal";
import { AppText } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import {
  getMonthlyLocalActivitySummary,
  MonthlyLocalActivitySummary,
} from "../services/localHealthStore";
import {
  buildLocalFallbackHeadline,
  computeMonthlyReview,
  fetchMonthlyReviewHeadline,
  fetchMonthProgressPhotos,
  formatUkMonthLabel,
  formatUkReleaseDate,
  getCurrentUkMonthStart,
  getMonthEndDate,
  shiftMonthStart,
  shouldFetchMonthlyHeadline,
} from "../services/monthlyReviewService";
import {
  MEASUREMENT_SITE_MAP,
  MeasurementUnit,
  formatMeasurementDelta,
  formatMeasurementValue,
} from "../constants/bodyMeasurements";
import {
  MonthlyReview,
  MonthlyReviewStatus,
  ProgressPhoto,
  ProgressPhotoAngle,
} from "../types/database";
import { kgToLbs, kgToStoneLbs, WeightUnit } from "../utils/conversions";

const CARD_TITLES = [
  "The Arc",
  "Macro Consistency",
  "Favourite & Skipped",
  "Visual Progress",
  "Next Month's Focus",
] as const;

function formatWeightValue(kg: number | null | undefined, unit: WeightUnit): string {
  if (kg === null || kg === undefined || !Number.isFinite(Number(kg)) || Number(kg) <= 0) {
    return "—";
  }
  const num = Number(kg);
  if (unit === "lbs") return `${kgToLbs(num).toFixed(1)} lbs`;
  if (unit === "st") {
    const { stone, pounds } = kgToStoneLbs(num);
    return `${stone}st ${pounds}lbs`;
  }
  return `${num.toFixed(1)} kg`;
}

function formatWeightDelta(deltaKg: number | null | undefined, unit: WeightUnit): string {
  if (deltaKg === null || deltaKg === undefined || !Number.isFinite(Number(deltaKg))) {
    return "—";
  }
  const num = Number(deltaKg);
  if (num === 0) {
    return unit === "kg" ? "0.0 kg" : "0.0 lbs";
  }
  if (unit === "lbs" || unit === "st") {
    const lbs = kgToLbs(Math.abs(num));
    const sign = num > 0 ? "+" : "-";
    return `${sign}${lbs.toFixed(1)} lbs`;
  }
  const sign = num > 0 ? "+" : "";
  return `${sign}${num.toFixed(1)} kg`;
}

function formatSleepDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs <= 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export default function MonthlyReviewScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { month } = useLocalSearchParams<{ month?: string }>();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const userId = profile?.id ?? null;

  const currentMonthStart = useMemo(() => getCurrentUkMonthStart(), []);
  const hasExplicitMonth =
    typeof month === "string" && /^\d{4}-\d{2}-01$/.test(month.trim());
  const initialMonth = useMemo(() => {
    if (hasExplicitMonth && typeof month === "string") {
      return month.trim() <= currentMonthStart ? month.trim() : currentMonthStart;
    }
    return currentMonthStart;
  }, [hasExplicitMonth, month, currentMonthStart]);

  const [selectedMonthStart, setSelectedMonthStart] = useState(initialMonth);
  const [hasResolvedInitialMonth, setHasResolvedInitialMonth] = useState(hasExplicitMonth);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [daysLogged, setDaysLogged] = useState(0);
  const [requiredDays, setRequiredDays] = useState(10);
  const [reviewStatus, setReviewStatus] = useState<MonthlyReviewStatus>("in_progress_qualifying");
  const [releaseDate, setReleaseDate] = useState<string | null>(null);
  const [daysUntilRelease, setDaysUntilRelease] = useState<number>(0);
  const [unlocked, setUnlocked] = useState(false);
  const [review, setReview] = useState<MonthlyReview | null>(null);
  const [headlineText, setHeadlineText] = useState<string>("");
  const [localActivity, setLocalActivity] = useState<MonthlyLocalActivitySummary>({
    activeDaysWithSteps: 0,
    totalSteps: 0,
    avgDailySteps: 0,
    avgStepsPerActiveDay: 0,
    workoutCount: 0,
    totalWorkoutMinutes: 0,
    workoutMinutes: 0,
    avgRestingHr: null,
    avgSleepMinutes: null,
  });
  const [monthPhotos, setMonthPhotos] = useState<ProgressPhoto[]>([]);
  const [signedPhotoUrls, setSignedPhotoUrls] = useState<Record<string, string>>({});
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("kg");
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [sinceDayOneExpanded, setSinceDayOneExpanded] = useState(false);
  const [shareModalVisible, setShareModalVisible] = useState(false);

  const deckRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const requestSeqRef = useRef(0);

  const hasCrossfadeAngle = useMemo(() => {
    const counts: Record<ProgressPhotoAngle, number> = { front: 0, side: 0, back: 0 };
    for (const p of monthPhotos) {
      if (signedPhotoUrls[p.storage_path]) {
        counts[p.angle] = (counts[p.angle] || 0) + 1;
      }
    }
    return counts.front >= 2 || counts.side >= 2 || counts.back >= 2;
  }, [monthPhotos, signedPhotoUrls]);
  const loadMonthData = useCallback(async () => {
    if (!userId) return;
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setLoadError(null);
    setActiveCardIndex(0);
    setSinceDayOneExpanded(false);

    const monthEnd = getMonthEndDate(selectedMonthStart);

    try {
      const [savedQuickUnit, savedSystemUnit, computeRes, localHealth, photoBundle] =
        await Promise.all([
          AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY).catch(() => null),
          AsyncStorage.getItem("@user_units_system").catch(() => null),
          computeMonthlyReview(selectedMonthStart),
          getMonthlyLocalActivitySummary(userId, selectedMonthStart, monthEnd),
          fetchMonthProgressPhotos(userId, selectedMonthStart, monthEnd).catch(() => ({
            photos: [] as ProgressPhoto[],
            signedUrls: {} as Record<string, string>,
          })),
        ]);

      if (requestSeqRef.current !== seq) return;

      if (savedQuickUnit === "kg" || savedQuickUnit === "lbs" || savedQuickUnit === "st") {
        setWeightUnit(savedQuickUnit);
      } else if (savedSystemUnit === "imperial") {
        setWeightUnit("lbs");
      } else {
        setWeightUnit("kg");
      }

      setLocalActivity(localHealth);
      setMonthPhotos(photoBundle.photos);
      setSignedPhotoUrls(photoBundle.signedUrls);

      setUnlocked(Boolean(computeRes?.unlocked));
      setDaysLogged(Number(computeRes?.days_logged ?? 0));
      setRequiredDays(Number(computeRes?.required_days ?? 10));
      setReviewStatus(
        computeRes?.status ??
          (computeRes?.unlocked
            ? "unlocked"
            : selectedMonthStart === currentMonthStart
            ? Number(computeRes?.days_logged ?? 0) >= 10
              ? "in_progress_qualified"
              : "in_progress_qualifying"
            : "locked_insufficient_days")
      );
      setReleaseDate(computeRes?.release_date ?? null);
      setDaysUntilRelease(Number(computeRes?.days_until_release ?? 0));

      const rev = computeRes?.review ?? null;
      setReview(rev);

      if (computeRes?.unlocked && rev) {
        const cachedHeadline = rev.headline?.trim() || "";
        if (cachedHeadline) {
          setHeadlineText(cachedHeadline);
        } else {
          setHeadlineText(buildLocalFallbackHeadline(rev));
        }

        if (shouldFetchMonthlyHeadline(rev)) {
          fetchMonthlyReviewHeadline(selectedMonthStart)
            .then((res) => {
              if (requestSeqRef.current !== seq) return;
              setHeadlineText(res.headline);
            })
            .catch(() => {
              // Keep deterministic fallback headline silently
            });
        }
      } else {
        setHeadlineText("");
      }
    } catch {
      if (requestSeqRef.current !== seq) return;
      setLoadError("Unable to load your monthly review right now. Please try again.");
    } finally {
      if (requestSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, [userId, selectedMonthStart, currentMonthStart]);

  useEffect(() => {
    if (hasResolvedInitialMonth || !userId) return;
    let cancelled = false;
    const prevMonth = shiftMonthStart(currentMonthStart, -1);

    computeMonthlyReview(prevMonth)
      .then((res) => {
        if (cancelled) return;
        if (res?.unlocked) {
          setSelectedMonthStart(prevMonth);
        }
      })
      .catch(() => {
        // Keep currentMonthStart fallback
      })
      .finally(() => {
        if (!cancelled) {
          setHasResolvedInitialMonth(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasResolvedInitialMonth, userId, currentMonthStart]);

  useFocusEffect(
    useCallback(() => {
      if (!hasResolvedInitialMonth) return;
      void loadMonthData();
    }, [hasResolvedInitialMonth, loadMonthData])
  );

  const monthLabel = useMemo(() => formatUkMonthLabel(selectedMonthStart), [selectedMonthStart]);
  const canGoNextMonth = selectedMonthStart < currentMonthStart;

  const goToCard = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(CARD_TITLES.length - 1, index));
      setActiveCardIndex(clamped);
      deckRef.current?.scrollTo({ x: clamped * windowWidth, animated: true });
    },
    [windowWidth]
  );

  const handleMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = e.nativeEvent.contentOffset.x;
      if (windowWidth > 0) {
        const nextIdx = Math.round(x / windowWidth);
        setActiveCardIndex(Math.max(0, Math.min(CARD_TITLES.length - 1, nextIdx)));
      }
    },
    [windowWidth]
  );

  const unlockPct = Math.min(100, Math.round((daysLogged / Math.max(1, requiredDays)) * 100));

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader title="Monthly Statement" />

      <View style={styles.monthBarWrap}>
        <View style={[styles.monthNavBar, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <TouchableOpacity
            onPress={() => setSelectedMonthStart((m) => shiftMonthStart(m, -1))}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Previous month"
            style={[styles.monthNavBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <ChevronLeft size={16} color={colors.text} />
          </TouchableOpacity>
          <AppText numberOfLines={1} style={[styles.monthRangeText, { color: colors.text }]}>
            {monthLabel}
          </AppText>
          <TouchableOpacity
            onPress={() => canGoNextMonth && setSelectedMonthStart((m) => shiftMonthStart(m, 1))}
            disabled={!canGoNextMonth}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Next month"
            style={[
              styles.monthNavBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                opacity: canGoNextMonth ? 1 : 0.35,
              },
            ]}
          >
            <ChevronRight size={16} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>
      {isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : loadError ? (
        <View style={styles.centerBox}>
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>
            Unable to Load Statement
          </AppText>
          <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
            {loadError}
          </AppText>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => void loadMonthData()}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              Try Again
            </AppText>
          </TouchableOpacity>
        </View>
      ) : !unlocked || !review ? (
        <ScrollView
          contentContainerStyle={[
            styles.lockedScroll,
            { paddingBottom: Math.max(insets.bottom, 20) + 20 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {(() => {
            const releaseFormatted = releaseDate
              ? formatUkReleaseDate(releaseDate)
              : formatUkReleaseDate(shiftMonthStart(selectedMonthStart, 1));
            const dayWord = daysUntilRelease === 1 ? "day" : "days";

            if (reviewStatus === "in_progress_qualified") {
              return (
                <View style={[styles.lockedCard, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}>
                  <View style={[styles.lockCircle, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <CheckCircle2 size={26} color={colors.primaryText} />
                  </View>
                  <AppText style={[styles.lockedTitle, { color: colors.text }]}>
                    {monthLabel} Statement Qualified
                  </AppText>
                  <AppText style={[styles.lockedSub, { color: colors.primaryText, fontFamily: FONT_FAMILY.bold }]}>
                    {daysLogged} logged days recorded
                  </AppText>
                  <AppText style={[styles.lockedSub, { color: colors.textSecondary }]}>
                    Ready in {daysUntilRelease} {dayWord} ({releaseFormatted}). Your full 5-card review unlocks on the 1st once the month closes.
                  </AppText>
                  <View style={[styles.countdownPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <Clock size={14} color={colors.primaryText} />
                    <AppText style={[styles.countdownPillText, { color: colors.primaryText }]}>
                      Drops {releaseFormatted}
                    </AppText>
                  </View>
                </View>
              );
            }

            if (reviewStatus === "in_progress_qualifying") {
              const cannotQualifyThisMonth =
                daysLogged + Math.max(0, daysUntilRelease) < requiredDays;
              return (
                <View style={[styles.lockedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                  <View style={[styles.lockCircle, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <Clock size={24} color={colors.primaryText} />
                  </View>
                  <AppText style={[styles.lockedTitle, { color: colors.text }]}>
                    {daysLogged} of {requiredDays} logged days recorded
                  </AppText>
                  <AppText style={[styles.lockedSub, { color: colors.textSecondary }]}>
                    {cannotQualifyThisMonth
                      ? `Fewer than ${requiredDays - daysLogged} days remain in ${monthLabel}, so this month won't reach ${requiredDays} logged days. Keep logging and your next full completed month will unlock your review automatically on the 1st.`
                      : `Log meals on at least ${requiredDays} days in ${monthLabel} to qualify. Statement ready in ${daysUntilRelease} ${dayWord} (${releaseFormatted}).`}
                  </AppText>
                  <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <View style={[styles.progressFill, { width: `${unlockPct}%`, backgroundColor: colors.primary }]} />
                  </View>
                  <AppText style={[styles.progressCaption, { color: colors.textMuted }]}>
                    {daysLogged} / {requiredDays} days logged ({unlockPct}%)
                  </AppText>
                </View>
              );
            }

            return (
              <View style={[styles.lockedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <View style={[styles.lockCircle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <Lock size={24} color={colors.textMuted} />
                </View>
                <AppText style={[styles.lockedTitle, { color: colors.text }]}>
                  {daysLogged} of {requiredDays} logged days recorded in {monthLabel}
                </AppText>
                <AppText style={[styles.lockedSub, { color: colors.textSecondary }]}>
                  At least {requiredDays} logged days are required in a completed calendar month to unlock your 5-card MacroStack review.
                </AppText>
                <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <View style={[styles.progressFill, { width: `${unlockPct}%`, backgroundColor: colors.primary }]} />
                </View>
                <AppText style={[styles.progressCaption, { color: colors.textMuted }]}>
                  {daysLogged} / {requiredDays} days logged ({unlockPct}%)
                </AppText>
              </View>
            );
          })()}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={styles.segmentWrap}>
            {CARD_TITLES.map((title, idx) => {
              const active = idx === activeCardIndex;
              const passed = idx < activeCardIndex;
              return (
                <TouchableOpacity
                  key={title}
                  activeOpacity={0.8}
                  onPress={() => goToCard(idx)}
                  accessibilityLabel={`Card ${idx + 1}: ${title}`}
                  style={[
                    styles.segmentBarItem,
                    {
                      backgroundColor: active
                        ? colors.primary
                        : passed
                        ? colors.primaryBorder
                        : colors.surfaceSubtle,
                    },
                  ]}
                />
              );
            })}
          </View>

          <ScrollView
            ref={deckRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            scrollEnabled={!(activeCardIndex === 3 && hasCrossfadeAngle)}
            onMomentumScrollEnd={handleMomentumEnd}
            style={{ flex: 1 }}
          >
            {/* CARD 1: THE ARC */}
            <ScrollView
              style={{ width: windowWidth }}
              contentContainerStyle={styles.cardPage}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.statementCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <AppText style={[styles.cardEyebrow, { color: colors.primaryText }]}>
                  01 · THE ARC
                </AppText>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  {monthLabel}
                </AppText>
                <AppText style={[styles.headlineBody, { color: colors.textSecondary }]}>
                  {headlineText}
                </AppText>
                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      START WEIGHT
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {formatWeightValue(review.weight_start_kg, weightUnit)}
                    </AppText>
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      END WEIGHT
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {formatWeightValue(review.weight_end_kg, weightUnit)}
                    </AppText>
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      WEIGHT CHANGE
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.primaryText }]}>
                      {formatWeightDelta(review.weight_delta_kg, weightUnit)}
                    </AppText>
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      LONGEST STREAK
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {review.longest_streak_days} days
                    </AppText>
                  </View>
                </View>

                {review.measurement_summary &&
                Array.isArray(review.measurement_summary.sites) &&
                review.measurement_summary.sites.length > 0 ? (
                  <View
                    style={[
                      styles.subPanel,
                      { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <View style={styles.subPanelHeader}>
                      <TrendingUp size={15} color={colors.primaryText} />
                      <AppText style={[styles.subPanelTitle, { color: colors.text }]}>
                        Body Measurements
                      </AppText>
                    </View>
                    <View style={styles.kpiGrid}>
                      {review.measurement_summary.sites.slice(0, 4).map((item) => {
                        const meta = MEASUREMENT_SITE_MAP[item.site];
                        const mUnit: MeasurementUnit = weightUnit === "kg" ? "cm" : "in";
                        const deltaLabel =
                          item.delta_cm !== null
                            ? formatMeasurementDelta(item.delta_cm, mUnit)
                            : formatMeasurementValue(item.end_cm, mUnit);
                        return (
                          <View
                            key={item.site}
                            style={[
                              styles.localMetricTile,
                              { backgroundColor: colors.card, borderColor: colors.borderSubtle },
                            ]}
                          >
                            <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                              {(meta?.shortLabel ?? item.site).toUpperCase()}
                            </AppText>
                            <AppText style={[styles.activityVal, { color: colors.text }]}>
                              {deltaLabel}
                            </AppText>
                            <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                              {item.delta_cm !== null
                                ? `${formatMeasurementValue(item.end_cm, mUnit)} end`
                                : "Single check-in"}
                            </AppText>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {review.training_summary && review.training_summary.total_sessions > 0 ? (
                  <View
                    style={[
                      styles.subPanel,
                      { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <View style={styles.subPanelHeader}>
                      <Award size={15} color={colors.primaryText} />
                      <AppText style={[styles.subPanelTitle, { color: colors.text }]}>
                        Completed Training
                      </AppText>
                    </View>
                    <View style={styles.kpiGrid}>
                      <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                        <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>SESSIONS</AppText>
                        <AppText style={[styles.activityVal, { color: colors.text }]}>
                          {review.training_summary.total_sessions}
                        </AppText>
                        <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                          {review.training_summary.resistance_sessions} resistance · {review.training_summary.class_conditioning_sessions + review.training_summary.cardio_sessions} class/cardio
                        </AppText>
                      </View>
                      <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                        <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>TRAINING TIME</AppText>
                        <AppText style={[styles.activityVal, { color: colors.text }]}>
                          {review.training_summary.total_minutes.toLocaleString("en-GB")} min
                        </AppText>
                        {review.training_summary.pb_count > 0 ? (
                          <AppText style={[styles.localMetricSub, { color: colors.primaryText }]}>
                            {review.training_summary.pb_count} personal {review.training_summary.pb_count === 1 ? "best" : "bests"}
                          </AppText>
                        ) : null}
                      </View>
                    </View>
                  </View>
                ) : null}

                <View style={[styles.subPanel, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <View style={styles.subPanelHeader}>
                    <Activity size={15} color={colors.primaryText} />
                    <AppText style={[styles.subPanelTitle, { color: colors.text }]}>
                      On-Device Health &amp; Activity
                    </AppText>
                  </View>
                  {localActivity.activeDaysWithSteps > 0 ||
                  localActivity.workoutCount > 0 ||
                  localActivity.avgRestingHr !== null ||
                  localActivity.avgSleepMinutes !== null ? (
                    <View style={styles.kpiGrid}>
                      {localActivity.activeDaysWithSteps > 0 ? (
                        <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                          <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                            AVG DAILY STEPS
                          </AppText>
                          <AppText style={[styles.activityVal, { color: colors.text }]}>
                            {localActivity.avgDailySteps.toLocaleString("en-GB")}
                          </AppText>
                          <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                            {localActivity.totalSteps.toLocaleString("en-GB")} total
                          </AppText>
                        </View>
                      ) : null}
                      {localActivity.workoutCount > 0 ? (
                        <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                          <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                            WORKOUTS
                          </AppText>
                          <AppText style={[styles.activityVal, { color: colors.text }]}>
                            {localActivity.workoutCount}
                          </AppText>
                          <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                            {localActivity.totalWorkoutMinutes.toLocaleString("en-GB")} min total
                          </AppText>
                        </View>
                      ) : null}
                      {localActivity.avgRestingHr !== null ? (
                        <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                          <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                            AVG RESTING HR
                          </AppText>
                          <AppText style={[styles.activityVal, { color: colors.text }]}>
                            {localActivity.avgRestingHr} bpm
                          </AppText>
                        </View>
                      ) : null}
                      {localActivity.avgSleepMinutes !== null ? (
                        <View style={[styles.localMetricTile, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}>
                          <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                            AVG SLEEP
                          </AppText>
                          <AppText style={[styles.activityVal, { color: colors.text }]}>
                            {formatSleepDuration(localActivity.avgSleepMinutes)}
                          </AppText>
                        </View>
                      ) : null}
                    </View>
                  ) : (
                    <AppText style={[styles.mutedBody, { color: colors.textMuted }]}>
                      No local Health Connect activity, heart rate, or sleep records on this device for {monthLabel}.
                    </AppText>
                  )}
                </View>

                {review.since_day_one ? (
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => setSinceDayOneExpanded((prev) => !prev)}
                    style={[styles.milestoneCard, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
                  >
                    <View style={styles.milestoneHeader}>
                      <View style={styles.subPanelHeader}>
                        <Award size={16} color={colors.primaryText} />
                        <AppText style={[styles.milestoneTitle, { color: colors.primaryText }]}>
                          Since Day One ({review.since_day_one.months_active} months)
                        </AppText>
                      </View>
                      {sinceDayOneExpanded ? (
                        <ChevronUp size={16} color={colors.primaryText} />
                      ) : (
                        <ChevronDown size={16} color={colors.primaryText} />
                      )}
                    </View>
                    {sinceDayOneExpanded ? (
                      <View style={styles.milestoneBody}>
                        <AppText style={[styles.milestoneDetail, { color: colors.text }]}>
                          Started {formatUkMonthLabel(review.since_day_one.first_month)} ·{" "}
                          {review.since_day_one.total_days_logged} total logged days
                        </AppText>
                        {review.since_day_one.total_weight_delta_kg !== null ? (
                          <AppText style={[styles.milestoneDetail, { color: colors.primaryText }]}>
                            Cumulative weight change:{" "}
                            {formatWeightDelta(review.since_day_one.total_weight_delta_kg, weightUnit)}
                          </AppText>
                        ) : null}
                      </View>
                    ) : null}
                  </TouchableOpacity>
                ) : null}
              </View>
            </ScrollView>
            {/* CARD 2: MACRO CONSISTENCY */}
            <ScrollView
              style={{ width: windowWidth }}
              contentContainerStyle={styles.cardPage}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.statementCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <AppText style={[styles.cardEyebrow, { color: colors.primaryText }]}>
                  02 · MACRO CONSISTENCY
                </AppText>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  Daily Targets &amp; Rhythm
                </AppText>

                <View style={[styles.heroBox, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                  <AppText style={[styles.heroPct, { color: colors.primaryText }]}>
                    {review.consistency_pct}%
                  </AppText>
                  <AppText style={[styles.heroLabel, { color: colors.text }]}>
                    Consistency ({review.on_track_days} of {review.days_logged} On-Track Days)
                  </AppText>
                </View>

                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      PROTEIN DAYS HIT
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.primaryText }]}>
                      {review.protein_hit_days} / {review.days_logged}
                    </AppText>
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      AVG DAILY KCAL
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {review.avg_calories.toLocaleString("en-GB")}
                    </AppText>
                    {review.target_deltas ? (
                      <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                        {review.target_deltas.avg_calories_delta >= 0 ? "+" : ""}
                        {review.target_deltas.avg_calories_delta} vs {review.target_deltas.target_calories.toLocaleString("en-GB")}
                      </AppText>
                    ) : null}
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      AVG DAILY PROTEIN
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {review.avg_protein} g
                    </AppText>
                    {review.target_deltas ? (
                      <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                        {review.target_deltas.avg_protein_delta >= 0 ? "+" : ""}
                        {review.target_deltas.avg_protein_delta} g vs {review.target_deltas.target_protein} g
                      </AppText>
                    ) : null}
                  </View>
                  <View style={[styles.kpiTile, { backgroundColor: colors.surfaceSubtle }]}>
                    <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>
                      DAYS LOGGED
                    </AppText>
                    <AppText style={[styles.kpiValue, { color: colors.text }]}>
                      {review.days_logged}
                    </AppText>
                  </View>
                </View>

                <View style={styles.daySplitRow}>
                  <View style={[styles.dayCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <View style={styles.subPanelHeader}>
                      <TrendingUp size={14} color={colors.primaryText} />
                      <AppText style={[styles.kpiLabel, { color: colors.primaryText }]}>
                        STRONGEST DAY
                      </AppText>
                    </View>
                    <AppText style={[styles.dayName, { color: colors.text }]}>
                      {review.weekday_stats?.strongest?.label || review.strongest_day_label || "—"}
                    </AppText>
                    {review.weekday_stats?.strongest ? (
                      <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                        {review.weekday_stats.strongest.on_track_pct}% on-track · {review.weekday_stats.strongest.avg_calories.toLocaleString("en-GB")} kcal avg
                      </AppText>
                    ) : null}
                  </View>
                  {review.weekday_stats?.uniformly_consistent ? (
                    <View style={[styles.dayCard, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                      <View style={styles.subPanelHeader}>
                        <CheckCircle2 size={14} color={colors.primaryText} />
                        <AppText style={[styles.kpiLabel, { color: colors.primaryText }]}>
                          WEEKLY RHYTHM
                        </AppText>
                      </View>
                      <AppText style={[styles.dayName, { color: colors.text }]}>
                        Consistent across the week
                      </AppText>
                      <AppText style={[styles.localMetricSub, { color: colors.textSecondary }]}>
                        No single weekday lagged behind
                      </AppText>
                    </View>
                  ) : review.trickiest_day_label ? (
                    <View style={[styles.dayCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                      <View style={styles.subPanelHeader}>
                        <Calendar size={14} color={colors.warning} />
                        <AppText style={[styles.kpiLabel, { color: colors.warning }]}>
                          TRICKIEST DAY
                        </AppText>
                      </View>
                      <AppText style={[styles.dayName, { color: colors.text }]}>
                        {review.weekday_stats?.trickiest?.label || review.trickiest_day_label}
                      </AppText>
                      {review.weekday_stats?.trickiest ? (
                        <AppText style={[styles.localMetricSub, { color: colors.textMuted }]}>
                          {review.weekday_stats.trickiest.on_track_pct}% on-track · {review.weekday_stats.trickiest.avg_calories.toLocaleString("en-GB")} kcal avg
                        </AppText>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </View>
            </ScrollView>
            {/* CARD 3: FAVOURITE & SKIPPED MEALS */}
            <ScrollView
              style={{ width: windowWidth }}
              contentContainerStyle={styles.cardPage}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.statementCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <AppText style={[styles.cardEyebrow, { color: colors.primaryText }]}>
                  03 · FAVOURITE &amp; SKIPPED MEALS
                </AppText>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  What Stuck &amp; What Fell Away
                </AppText>

                <View style={styles.listSection}>
                  <AppText style={[styles.sectionHeading, { color: colors.text }]}>
                    Most-Logged Meals
                  </AppText>
                  {review.top_meals && review.top_meals.length > 0 ? (
                    review.top_meals.map((meal, idx) => (
                      <View
                        key={`${meal.name}-${idx}`}
                        style={[styles.listRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <AppText numberOfLines={2} style={[styles.listTitle, { color: colors.text }]}>
                            {meal.name}
                          </AppText>
                          <AppText style={[styles.listMeta, { color: colors.textMuted }]}>
                            {meal.avg_calories} kcal · {meal.avg_protein}g protein avg
                          </AppText>
                        </View>
                        <View style={[styles.countPill, { backgroundColor: colors.primarySoft }]}>
                          <AppText style={[styles.countPillText, { color: colors.primaryText }]}>
                            {meal.count}x
                          </AppText>
                        </View>
                      </View>
                    ))
                  ) : (
                    <AppText style={[styles.mutedBody, { color: colors.textMuted }]}>
                      No recurring meal entries recorded this month.
                    </AppText>
                  )}
                </View>

                <View style={styles.listSection}>
                  <AppText style={[styles.sectionHeading, { color: colors.text }]}>
                    Skipped Slots &amp; Passed Recipes
                  </AppText>
                  {review.skipped_meals && review.skipped_meals.length > 0 ? (
                    review.skipped_meals.map((item, idx) => (
                      <View
                        key={`${item.kind}-${item.label}-${idx}`}
                        style={[styles.listRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <AppText numberOfLines={2} style={[styles.listTitle, { color: colors.text }]}>
                            {item.label}
                          </AppText>
                          <AppText style={[styles.listMeta, { color: colors.textMuted }]}>
                            {item.kind === "slot" ? "Unlogged meal slot" : "Passed in discovery"}
                          </AppText>
                        </View>
                        <AppText style={[styles.skipCount, { color: colors.textSecondary }]}>
                          {item.count}x
                        </AppText>
                      </View>
                    ))
                  ) : (
                    <AppText style={[styles.mutedBody, { color: colors.textMuted }]}>
                      No skipped slots or passed recipes recorded this month.
                    </AppText>
                  )}
                </View>
              </View>
            </ScrollView>
            {/* CARD 4: VISUAL PROGRESS */}
            <ScrollView
              style={{ width: windowWidth }}
              contentContainerStyle={styles.cardPage}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.statementCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <AppText style={[styles.cardEyebrow, { color: colors.primaryText }]}>
                  04 · VISUAL PROGRESS
                </AppText>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  {monthLabel} Check-Ins
                </AppText>

                {hasCrossfadeAngle ? (
                  <CrossfadeJourneyPlayer
                    photos={monthPhotos}
                    signedUrls={signedPhotoUrls}
                    weightUnit={weightUnit}
                  />
                ) : monthPhotos.length > 0 ? (
                  <View style={{ gap: 12 }}>
                    <AppText style={[styles.mutedBody, { color: colors.textSecondary }]}>
                      {monthPhotos.length} check-in {monthPhotos.length === 1 ? "photo" : "photos"} logged in {monthLabel}. Add a second photo on the same angle to unlock the crossfade player.
                    </AppText>
                    <View style={styles.thumbRow}>
                      {monthPhotos.slice(0, 4).map((p) => {
                        const uri = signedPhotoUrls[p.storage_path];
                        if (!uri) return null;
                        return (
                          <View
                            key={p.id}
                            style={[styles.thumbCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                          >
                            <Image source={{ uri }} style={styles.thumbImage} contentFit="cover" />
                            <AppText style={[styles.thumbMeta, { color: colors.textSecondary }]}>
                              {p.angle.toUpperCase()} · {p.check_in_date.slice(5)}
                            </AppText>
                          </View>
                        );
                      })}
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => router.push("/progress-photos" as any)}
                      style={[styles.secondaryBtn, { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft }]}
                    >
                      <Camera size={16} color={colors.primaryText} />
                      <AppText style={[styles.secondaryBtnText, { color: colors.primaryText }]}>
                        Open Progress Photos
                      </AppText>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={[styles.subPanel, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, alignItems: "center", paddingVertical: 22 }]}>
                    <Camera size={24} color={colors.textMuted} />
                    <AppText style={[styles.emptyTitle, { color: colors.text }]}>
                      No Check-In Photos This Month
                    </AppText>
                    <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
                      Capture front, side, or back check-in photos to compare visual changes month over month.
                    </AppText>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => router.push("/progress-photos" as any)}
                      style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 6 }]}
                    >
                      <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                        Go to Progress Photos
                      </AppText>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </ScrollView>
            {/* CARD 5: NEXT MONTH'S FOCUS */}
            <ScrollView
              style={{ width: windowWidth }}
              contentContainerStyle={styles.cardPage}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.statementCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <AppText style={[styles.cardEyebrow, { color: colors.primaryText }]}>
                  05 · NEXT MONTH&apos;S FOCUS
                </AppText>
                <AppText style={[styles.cardTitle, { color: colors.text }]}>
                  {review.next_month_focus?.title || "Keep your momentum steady"}
                </AppText>

                {review.next_month_focus?.metric_label ? (
                  <View style={[styles.focusBadge, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <Target size={15} color={colors.primaryText} />
                    <AppText style={[styles.focusBadgeText, { color: colors.primaryText }]}>
                      {review.next_month_focus.metric_label.replace(/\bConsistency\b/g, "consistency")}
                    </AppText>
                  </View>
                ) : null}

                <AppText style={[styles.headlineBody, { color: colors.textSecondary }]}>
                  {(
                    review.next_month_focus?.detail ||
                    "Repeat your highest-consistency meals and anchor protein early in the day."
                  ).replace(/(\S+\s+)Consistency\b/g, "$1consistency")}
                </AppText>

                {review.month_takeaway ? (
                  <View style={{ gap: 8 }}>
                    <View style={[styles.subPanel, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                      <AppText style={[styles.kpiLabel, { color: colors.primaryText }]}>WHAT WENT WELL</AppText>
                      <AppText style={[styles.mutedBody, { color: colors.text }]}>{review.month_takeaway.went_well}</AppText>
                    </View>
                    <View style={[styles.subPanel, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                      <AppText style={[styles.kpiLabel, { color: colors.textMuted }]}>WHERE IT SLIPPED</AppText>
                      <AppText style={[styles.mutedBody, { color: colors.textSecondary }]}>{review.month_takeaway.slipped}</AppText>
                    </View>
                    <View style={[styles.subPanel, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                      <AppText style={[styles.kpiLabel, { color: colors.primaryText }]}>FOCUS FOR NEXT MONTH</AppText>
                      <AppText style={[styles.mutedBody, { color: colors.text }]}>{review.month_takeaway.next_focus}</AppText>
                    </View>
                  </View>
                ) : null}

                <View style={[styles.subPanel, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <View style={styles.subPanelHeader}>
                    <Flame size={15} color={colors.primaryText} />
                    <AppText style={[styles.subPanelTitle, { color: colors.text }]}>
                      Share Your Monthly Numbers
                    </AppText>
                  </View>
                  <AppText style={[styles.mutedBody, { color: colors.textSecondary }]}>
                    Export a clean, stats-only review card. Progress photos are never included.
                  </AppText>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => setShareModalVisible(true)}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 4 }]}
                  >
                    <Share2 size={16} color={colors.onPrimary} />
                    <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                      Share Stats Card
                    </AppText>
                  </TouchableOpacity>
                </View>
              </View>
            </ScrollView>
          </ScrollView>

          <View
            style={[
              styles.deckFooter,
              {
                borderTopColor: colors.borderSubtle,
                backgroundColor: colors.background,
                paddingBottom: Math.max(insets.bottom, 12),
              },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.75}
              disabled={activeCardIndex === 0}
              onPress={() => goToCard(activeCardIndex - 1)}
              style={[
                styles.deckNavBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  opacity: activeCardIndex === 0 ? 0.35 : 1,
                },
              ]}
            >
              <ChevronLeft size={16} color={colors.text} />
              <AppText style={[styles.deckNavText, { color: colors.text }]}>Back</AppText>
            </TouchableOpacity>

            <AppText style={[styles.deckCounter, { color: colors.textMuted }]}>
              {activeCardIndex + 1} / {CARD_TITLES.length}
            </AppText>

            {activeCardIndex < CARD_TITLES.length - 1 ? (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => goToCard(activeCardIndex + 1)}
                style={[styles.deckNavBtn, { backgroundColor: colors.primary, borderColor: colors.primary }]}
              >
                <AppText style={[styles.deckNavText, { color: colors.onPrimary }]}>Next</AppText>
                <ChevronRight size={16} color={colors.onPrimary} />
              </TouchableOpacity>
            ) : (
              <View style={{ width: 84 }} />
            )}
          </View>
        </View>
      )}

      {review ? (
        <MonthlyShareCardModal
          visible={shareModalVisible}
          onClose={() => setShareModalVisible(false)}
          review={review}
          monthLabel={monthLabel}
        />
      ) : null}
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
    paddingVertical: 12,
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
  headerCenter: { alignItems: "center", flex: 1, paddingHorizontal: 8 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, letterSpacing: -0.2 },
  monthBarWrap: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6 },
  monthNavBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  monthNavBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  monthRangeText: {
    flex: 1,
    textAlign: "center",
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 10,
  },
  lockedScroll: { padding: 16 },
  lockedCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    alignItems: "center",
    gap: 12,
  },
  lockCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  lockedTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  lockedSub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  progressTrack: {
    width: "100%",
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    overflow: "hidden",
    marginTop: 4,
  },
  progressFill: { height: "100%", borderRadius: 5 },
  progressCaption: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  countdownPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
    marginTop: 4,
  },
  countdownPillText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  localMetricTile: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1,
    padding: 11,
    gap: 2,
  },
  localMetricSub: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11,
    marginTop: 1,
    fontVariant: ["tabular-nums"],
  },
  segmentWrap: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  segmentBarItem: {
    flex: 1,
    height: 5,
    borderRadius: 3,
  },
  cardPage: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 20,
  },
  statementCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  cardEyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8 },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, letterSpacing: -0.3 },
  headlineBody: { fontFamily: FONT_FAMILY.medium, fontSize: 15, lineHeight: 22 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  kpiTile: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  kpiLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  kpiValue: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 17,
    fontVariant: ["tabular-nums"],
  },
  subPanel: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  subPanelHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  subPanelTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  activityRow: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  activityVal: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  mutedBody: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  milestoneCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  milestoneHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  milestoneTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  milestoneBody: { gap: 4 },
  milestoneDetail: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  heroBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    alignItems: "center",
    gap: 4,
  },
  heroPct: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 36,
    fontVariant: ["tabular-nums"],
  },
  heroLabel: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  daySplitRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  dayCard: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  dayName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  listSection: { gap: 8 },
  sectionHeading: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  listRow: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  listTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  listMeta: { fontFamily: FONT_FAMILY.medium, fontSize: 12, fontVariant: ["tabular-nums"] },
  countPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  countPillText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  skipCount: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  thumbRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  thumbCard: {
    width: "48%",
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
  },
  thumbImage: { width: "100%", aspectRatio: 3 / 4 },
  thumbMeta: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
    padding: 8,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  focusBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  focusBadgeText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 14,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  secondaryBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  deckFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    gap: 10,
  },
  deckNavBtn: {
    minHeight: 44,
    minWidth: 96,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  deckNavText: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  deckCounter: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
});