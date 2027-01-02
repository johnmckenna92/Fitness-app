import { router } from "expo-router";
import { Dumbbell, Pause, Play, Timer, X } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import {
  ActiveWorkoutDraft,
  getActiveWorkoutDraft,
  saveActiveWorkoutDraft,
  subscribeActiveWorkoutDraftChanges,
} from "../../services/localWorkoutStore";
import {
  cancelWorkoutRestNotification,
  scheduleWorkoutRestNotification,
  syncOngoingWorkoutFromDraft,
} from "../../services/pushNotificationService";
import { AppText } from "../ui/AppText";

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function ActiveWorkoutBar() {
  const { profile } = useAuth();
  const { colors } = useTheme();
  const userId = profile?.id ?? "";

  const [draft, setDraft] = useState<ActiveWorkoutDraft | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [restRemaining, setRestRemaining] = useState(0);
  const draftRef = useRef<ActiveWorkoutDraft | null>(null);
  const prevRestRemainingRef = useRef<number>(0);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const syncTimers = useCallback(() => {
    const cur = draftRef.current;
    if (!cur) {
      prevRestRemainingRef.current = 0;
      setElapsedSeconds(0);
      setRestRemaining(0);
      return;
    }
    const startMs = new Date(cur.started_at).getTime();
    if (Number.isFinite(startMs)) {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }
    let nextRest = 0;
    if (typeof cur.rest_paused_remaining_seconds === "number" && cur.rest_paused_remaining_seconds > 0) {
      nextRest = Math.ceil(cur.rest_paused_remaining_seconds);
    } else if (cur.rest_end_timestamp_ms && cur.rest_end_timestamp_ms > Date.now()) {
      nextRest = Math.ceil((cur.rest_end_timestamp_ms - Date.now()) / 1000);
    }
    if (prevRestRemainingRef.current > 0 && nextRest === 0 && !cur.rest_paused_remaining_seconds) {
      void cancelWorkoutRestNotification();
      syncOngoingWorkoutFromDraft({
        ...cur,
        rest_end_timestamp_ms: null,
        rest_paused_remaining_seconds: null,
      });
    }
    prevRestRemainingRef.current = nextRest;
    setRestRemaining(nextRest);
  }, []);

  const refreshDraft = useCallback(async () => {
    if (!userId) {
      setDraft(null);
      return;
    }
    const latest = await getActiveWorkoutDraft(userId).catch(() => null);
    setDraft(latest);
    draftRef.current = latest;
    syncTimers();
  }, [userId, syncTimers]);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void refreshDraft();
    }, 0);
    const unsub = subscribeActiveWorkoutDraftChanges(() => {
      void refreshDraft();
    });
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshDraft().then(() => {
          if (draftRef.current) {
            syncOngoingWorkoutFromDraft(draftRef.current);
          }
        });
      }
    });
    const interval = setInterval(syncTimers, 1000);
    return () => {
      clearTimeout(initTimer);
      unsub();
      appSub.remove();
      clearInterval(interval);
    };
  }, [refreshDraft, syncTimers]);

  const activeExerciseName = useMemo(() => {
    if (!draft) return "";
    const nextEx = draft.exercises.find((ex) => ex.sets.some((s) => !s.is_completed));
    return nextEx?.exercise_name || draft.title || "Active Workout";
  }, [draft]);

  if (!userId || !draft) return null;

  const isPaused =
    typeof draft.rest_paused_remaining_seconds === "number" &&
    draft.rest_paused_remaining_seconds > 0;
  const hasRest = restRemaining > 0;

  const handleTogglePauseRest = async () => {
    if (!draft || !userId) return;
    if (isPaused) {
      const rem = Math.max(1, draft.rest_paused_remaining_seconds || restRemaining);
      const nextEnd = Date.now() + rem * 1000;
      const nextDraft: ActiveWorkoutDraft = {
        ...draft,
        rest_end_timestamp_ms: nextEnd,
        rest_paused_remaining_seconds: null,
      };
      await saveActiveWorkoutDraft(userId, nextDraft);
      void scheduleWorkoutRestNotification(rem, activeExerciseName);
      syncOngoingWorkoutFromDraft(nextDraft, activeExerciseName);
    } else if (restRemaining > 0) {
      const nextDraft: ActiveWorkoutDraft = {
        ...draft,
        rest_end_timestamp_ms: null,
        rest_paused_remaining_seconds: restRemaining,
      };
      await saveActiveWorkoutDraft(userId, nextDraft);
      void cancelWorkoutRestNotification();
      syncOngoingWorkoutFromDraft(nextDraft, activeExerciseName);
    }
  };

  const handleSkipRest = async () => {
    if (!draft || !userId) return;
    const nextDraft: ActiveWorkoutDraft = {
      ...draft,
      rest_end_timestamp_ms: null,
      rest_paused_remaining_seconds: null,
    };
    await saveActiveWorkoutDraft(userId, nextDraft);
    setRestRemaining(0);
    void cancelWorkoutRestNotification();
    syncOngoingWorkoutFromDraft(nextDraft, activeExerciseName);
  };

  return (
    <View style={styles.outerWrap} pointerEvents="box-none">
      <View
        style={[
          styles.bar,
          {
            backgroundColor: colors.surface,
            borderColor: colors.primaryBorder,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push("/workout/live?resume=1" as any)}
          accessibilityRole="button"
          accessibilityLabel={`Resume ${draft.title}`}
          style={styles.mainTapArea}
        >
          <View
            style={[
              styles.iconBadge,
              { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
            ]}
          >
            <Dumbbell size={15} color={colors.primaryText} />
          </View>
          <View style={styles.textCol}>
            <View style={styles.topRow}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                ACTIVE WORKOUT
              </AppText>
              <AppText style={[styles.clock, { color: colors.textSecondary }]}>
                · {formatClock(elapsedSeconds)}
              </AppText>
            </View>
            <AppText numberOfLines={1} style={[styles.title, { color: colors.text }]}>
              {activeExerciseName}
            </AppText>
          </View>
        </TouchableOpacity>

        {hasRest ? (
          <View style={styles.restControls}>
            <View
              style={[
                styles.restPill,
                {
                  backgroundColor: isPaused ? colors.surfaceSubtle : colors.primarySoft,
                  borderColor: isPaused ? colors.borderSubtle : colors.primaryBorder,
                },
              ]}
            >
              <Timer size={12} color={isPaused ? colors.textSecondary : colors.primaryText} />
              <AppText
                style={[
                  styles.restText,
                  { color: isPaused ? colors.textSecondary : colors.primaryText },
                ]}
              >
                {formatClock(restRemaining)}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={() => void handleTogglePauseRest()}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              accessibilityLabel={isPaused ? "Resume rest timer" : "Pause rest timer"}
              style={[
                styles.miniBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              {isPaused ? (
                <Play size={12} color={colors.primaryText} />
              ) : (
                <Pause size={12} color={colors.text} />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void handleSkipRest()}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
              accessibilityLabel="Skip rest timer"
              style={[
                styles.miniBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
            >
              <X size={12} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    paddingHorizontal: 12,
    paddingBottom: 6,
    marginBottom: 22,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 8,
    elevation: 4,
  },
  mainTapArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minWidth: 0,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  clock: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10.5,
    fontVariant: ["tabular-nums"],
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
  restControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  restPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  restText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  miniBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
