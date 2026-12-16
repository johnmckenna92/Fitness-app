import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Footprints } from "lucide-react-native";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { getLocalDateString } from "../../services/dailyLogsService";
import { useAppStore } from "../../store/useAppStore";
import { getRollingActivityCache } from "../../utils/dynamicActivity";
import { openWearablePermissionsSettings } from "../../utils/wearableSync";

interface StepsRAGWidgetProps {
  colorScheme?: string;
  stepTarget?: number;
  compact?: boolean;
}

export default function StepsRAGWidget({ stepTarget = 10000 }: StepsRAGWidgetProps) {
  const { session, profile } = useAuth();
  const { colors, isDark } = useTheme();
  const effectiveStepTarget = profile?.step_goal ?? stepTarget ?? 10000;
  const lastTargetRef = useRef<number>(effectiveStepTarget);
  const {
    stepsRAG,
    localSteps,
    dailyStepsByDate,
    isSyncingHealth,
    syncHealth,
    healthSyncError,
    healthSyncStatus,
    selectedDate,
  } = useAppStore();

  const isToday = selectedDate === getLocalDateString();
  const [historicalSteps, setHistoricalSteps] = useState<number | null>(null);

  useEffect(() => {
    if (isToday || !profile?.id || typeof dailyStepsByDate[selectedDate] === "number") {
      return;
    }
    let mounted = true;
    getRollingActivityCache(profile.id).then((cache) => {
      if (mounted) {
        const sample = cache.days[selectedDate];
        setHistoricalSteps(sample ? sample.steps : 0);
      }
    });
    return () => {
      mounted = false;
    };
  }, [isToday, selectedDate, profile?.id, dailyStepsByDate]);

  const displayedSteps = isToday
    ? localSteps
    : (dailyStepsByDate[selectedDate] ?? historicalSteps ?? 0);

  useEffect(() => {
    if (!session?.user?.id) return;
    const targetChanged = lastTargetRef.current !== effectiveStepTarget;
    if ((!stepsRAG && healthSyncStatus === "idle") || targetChanged) {
      lastTargetRef.current = effectiveStepTarget;
      syncHealth(session.user.id, effectiveStepTarget, { interactive: false });
    }
  }, [session?.user?.id, stepsRAG, effectiveStepTarget, healthSyncStatus, syncHealth]);

  const handleRefresh = (interactive: boolean = false) => {
    if (session?.user?.id) {
      syncHealth(session.user.id, effectiveStepTarget, { interactive });
    }
  };

  const isPermissionRequired =
    healthSyncStatus === "permission_required" ||
    (Boolean(healthSyncError) && !stepsRAG);

  const wearablePlatformName =
    Platform.OS === "ios" ? "Apple Health" : "Health Connect";

  const progressPct = Math.min(
    100,
    Math.max(0, Math.round((displayedSteps / Math.max(1, effectiveStepTarget)) * 100))
  );

  let statusLabel = "Behind Pace";
  let statusColor = colors.warning;
  if (isPermissionRequired && !stepsRAG) {
    statusLabel = "Not Connected";
    statusColor = colors.warning;
  } else if (displayedSteps >= effectiveStepTarget) {
    statusLabel = "Goal Hit";
    statusColor = colors.primaryText;
  } else if (stepsRAG === "green" || progressPct >= 65) {
    statusLabel = "On Track";
    statusColor = colors.primaryText;
  }

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push("/movement-activity" as any)}
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: colors.primarySoft,
              },
            ]}
          >
            <Footprints size={15} color={colors.primaryText} />
          </View>
          <Text style={[styles.eyebrow, { color: colors.textSecondary }]} numberOfLines={1}>
            DAILY MOVEMENT
          </Text>
        </View>

        <TouchableOpacity
          onPress={(e) => {
            e.stopPropagation();
            handleRefresh(isPermissionRequired);
          }}
          disabled={isSyncingHealth}
          style={[styles.syncBtn, { backgroundColor: colors.surfaceSubtle }]}
          accessibilityRole="button"
          accessibilityLabel="Refresh Movement Data"
        >
          {isSyncingHealth ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="sync" size={13} color={colors.textMuted} />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.metricBlock}>
        <Text style={[styles.stepsValue, { color: colors.text }]} numberOfLines={1}>
          {displayedSteps.toLocaleString()}
        </Text>
        <Text style={[styles.targetText, { color: colors.textMuted }]} numberOfLines={1}>
          / {effectiveStepTarget.toLocaleString()} steps
        </Text>
      </View>

      <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle }]}>
        <View
          style={[
            styles.progressFill,
            { width: `${progressPct}%`, backgroundColor: colors.primary },
          ]}
        />
      </View>

      <View style={styles.footerRow}>
        <View
          style={[
            styles.statusPill,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          <Text style={[styles.statusText, { color: statusColor }]}>{statusLabel}</Text>
        </View>

        {isPermissionRequired ? (
          <TouchableOpacity
            onPress={() => handleRefresh(true)}
            onLongPress={openWearablePermissionsSettings}
            activeOpacity={0.75}
          >
            <Text style={[styles.connectText, { color: colors.primaryText }]}>
              Connect {wearablePlatformName === "Apple Health" ? "Health" : "Sync"}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={[styles.pctText, { color: colors.textMuted }]}>{progressPct}%</Text>
        )}
      </View>
    </TouchableOpacity>
  );
}



const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: 24,
    borderWidth: 1,
    padding: 15,
    justifyContent: "space-between",
    gap: 10,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 6,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.6,
    flexShrink: 1,
  },
  syncBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  metricBlock: {
    gap: 1,
  },
  stepsValue: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 22,
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
  },
  targetText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 4,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  statusText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10,
  },
  connectText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
  },
  pctText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
});

