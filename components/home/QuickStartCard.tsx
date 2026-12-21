import React, { useEffect, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { AppText as Text } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { Profile } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { loadBookmarkedRecipes } from "../../services/bookmarkService";
import { loadWeeklyMealPlan, getWeekStartDate } from "../../services/mealPlannerService";
import { useAppStore } from "../../store/useAppStore";

const QUICK_START_KEY_PREFIX = "@quick_start_state_";

export interface QuickStartPersistedState {
  collapsed: boolean;
  dismissed: boolean;
  dietaryVisited?: boolean;
}

export function getQuickStartStorageKey(userId: string): string {
  return `${QUICK_START_KEY_PREFIX}${userId}`;
}

export async function loadQuickStartState(userId: string): Promise<QuickStartPersistedState> {
  try {
    const raw = await AsyncStorage.getItem(getQuickStartStorageKey(userId));
    if (!raw) return { collapsed: false, dismissed: false, dietaryVisited: false };
    const parsed = JSON.parse(raw);
    return {
      collapsed: Boolean(parsed?.collapsed),
      dismissed: Boolean(parsed?.dismissed),
      dietaryVisited: Boolean(parsed?.dietaryVisited),
    };
  } catch {
    return { collapsed: false, dismissed: false, dietaryVisited: false };
  }
}

export async function saveQuickStartState(
  userId: string,
  patch: Partial<QuickStartPersistedState>
): Promise<QuickStartPersistedState> {
  const current = await loadQuickStartState(userId);
  const next = { ...current, ...patch };
  try {
    await AsyncStorage.setItem(getQuickStartStorageKey(userId), JSON.stringify(next));
  } catch (err) {
    console.warn("[QuickStartCard] Failed to save state:", err);
  }
  return next;
}

export async function resetQuickStartState(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(getQuickStartStorageKey(userId));
  } catch (err) {
    console.warn("[QuickStartCard] Failed to reset state:", err);
  }
}

interface QuickStartCardProps {
  profile: Profile | null;
  refreshTrigger?: number;
}

export function QuickStartCard({ profile, refreshTrigger = 0 }: QuickStartCardProps) {
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked, hasFeature } = useEntitlements();
  const canImportPtPlan = !isActiveTrainerLinked && hasFeature("smart_label_scanner");
  const userId = profile?.id;
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);

  const [loaded, setLoaded] = useState(false);
  const [persisted, setPersisted] = useState<QuickStartPersistedState>({
    collapsed: false,
    dismissed: false,
    dietaryVisited: false,
  });
  const [stepsDone, setStepsDone] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  const [welcomePackStatus, setWelcomePackStatus] = useState<{
    hasDocs: boolean;
    allViewed: boolean;
  }>({ hasDocs: false, allViewed: false });

  useEffect(() => {
    if (!userId) return;
    let active = true;

    const run = async () => {
      try {
        const [localState, weeklyPlan, bookmarks, photosCountRes, coachDocsRes] = await Promise.all([
          loadQuickStartState(userId),
          loadWeeklyMealPlan(userId, getWeekStartDate()),
          loadBookmarkedRecipes(userId).catch(() => []),
          (supabase as any)
            .from("progress_photos")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId),
          isActiveTrainerLinked
            ? (supabase as any)
                .from("coach_documents")
                .select("id, viewed_by_client_at")
                .eq("client_id", userId)
            : Promise.resolve({ data: [] }),
        ]);

        if (!active) return;
        setPersisted(localState);

        if (localState.dismissed) {
          setLoaded(true);
          return;
        }

        const coachDocs = Array.isArray(coachDocsRes?.data) ? coachDocsRes.data : [];
        const hasCoachDocs = isActiveTrainerLinked && coachDocs.length > 0;
        const allCoachDocsViewed =
          hasCoachDocs && coachDocs.every((d: any) => Boolean(d?.viewed_by_client_at));
        setWelcomePackStatus({ hasDocs: hasCoachDocs, allViewed: allCoachDocsViewed });

        const storeHasLogs = Object.values(dailyLogsByDate).some(
          (arr) => Array.isArray(arr) && arr.length > 0
        );
        let hasFoodLog = storeHasLogs;
        if (!hasFoodLog) {
          const { count } = await supabase
            .from("daily_logs")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId);
          hasFoodLog = (count ?? 0) > 0;
        }

        const hasPlannerItem = Array.isArray(weeklyPlan?.meals) && weeklyPlan.meals.length > 0;
        const hasSavedRecipe = Array.isArray(bookmarks) && bookmarks.length > 0;
        const hasProgressPhoto = (photosCountRes?.count ?? 0) > 0;

        const nextSteps: [boolean, boolean, boolean, boolean] = [
          hasFoodLog,
          hasPlannerItem,
          hasSavedRecipe,
          hasProgressPhoto,
        ];
        if (!active) return;
        setStepsDone(nextSteps);

        const allStepsComplete =
          nextSteps.every(Boolean) && (!hasCoachDocs || allCoachDocsViewed);
        if (allStepsComplete) {
          await saveQuickStartState(userId, { dismissed: true });
          if (active) {
            setPersisted((prev) => ({ ...prev, dismissed: true }));
          }
        }
      } catch (err) {
        console.warn("[QuickStartCard] Progress evaluation skipped:", err);
      } finally {
        if (active) {
          setLoaded(true);
        }
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [userId, profile, dailyLogsByDate, refreshTrigger, isActiveTrainerLinked]);

  if (!userId || !loaded || persisted.dismissed) {
    return null;
  }

  const rows = [
    ...(welcomePackStatus.hasDocs
      ? [
          {
            key: "welcome-pack",
            label: "Review your coach's welcome documents",
            done: welcomePackStatus.allViewed,
            onPress: () => router.push("/coach-hub?tab=documents" as any),
          },
        ]
      : []),
    {
      key: "log-food",
      label: "Log your first meal or scan a barcode",
      done: stepsDone[0],
      onPress: () => router.push("/(tabs)/log-food" as any),
    },
    {
      key: "planner",
      label: "Add a meal to Planner & sync your shop",
      done: stepsDone[1],
      onPress: () => router.push("/(tabs)/shopping-list" as any),
    },
    {
      key: "saved-recipe",
      label: "Save your first favourite recipe",
      done: stepsDone[2],
      onPress: () => router.push("/(tabs)/recipes" as any),
    },
    {
      key: "progress-photo",
      label: "Capture a baseline progress photo",
      done: stepsDone[3],
      onPress: () => router.push("/progress-photos" as any),
    },
  ];

  const totalSteps = rows.length;
  const completedCount = rows.filter((r) => r.done).length;
  if (completedCount === totalSteps) {
    return null;
  }

  const progressPct = Math.round((completedCount / totalSteps) * 100);

  const handleToggleCollapse = () => {
    const nextCollapsed = !persisted.collapsed;
    setPersisted((prev) => ({ ...prev, collapsed: nextCollapsed }));
    void saveQuickStartState(userId, { collapsed: nextCollapsed });
  };

  const handleDismiss = () => {
    setPersisted((prev) => ({ ...prev, dismissed: true }));
    void saveQuickStartState(userId, { dismissed: true });
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.cardBorder,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={handleToggleCollapse}
        style={styles.headerRow}
        accessibilityRole="button"
        accessibilityLabel="Toggle Quick Start checklist"
      >
        <View style={styles.headerLeft}>
          <Text style={[styles.title, { color: colors.text }]}>Quick Start</Text>
          <Text style={[styles.countText, { color: colors.primaryText }]}>
            {completedCount} of {totalSteps}
          </Text>
        </View>

        <View style={styles.headerRight}>
          <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle }]}>
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: colors.primary,
                  width: `${Math.max(8, progressPct)}%`,
                },
              ]}
            />
          </View>
          <Ionicons
            name={persisted.collapsed ? "chevron-down" : "chevron-up"}
            size={18}
            color={colors.textSecondary}
          />
        </View>
      </TouchableOpacity>

      {!persisted.collapsed && (
        <View style={styles.body}>
          {rows.map((row, idx) => (
            <TouchableOpacity
              key={row.key}
              activeOpacity={0.75}
              onPress={row.onPress}
              style={[
                styles.actionRow,
                idx > 0 && { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name={row.done ? "checkmark-circle" : "ellipse-outline"}
                size={18}
                color={row.done ? colors.success : colors.textMuted}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.rowText,
                  {
                    color: row.done ? colors.textMuted : colors.text,
                    textDecorationLine: row.done ? "line-through" : "none",
                  },
                ]}
              >
                {row.label}
              </Text>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={isDark ? colors.textMuted : colors.textSecondary}
              />
            </TouchableOpacity>
          ))}

          {canImportPtPlan && (
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => router.push("/profile/macros-targets?action=import-pt-plan" as any)}
              style={[
                styles.actionRow,
                { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
              ]}
              accessibilityRole="button"
            >
              <Ionicons name="document-text-outline" size={18} color={colors.primaryText} />
              <Text
                numberOfLines={1}
                style={[styles.rowText, { color: colors.text }]}
              >
                Import your PT nutrition plan
              </Text>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={isDark ? colors.textMuted : colors.textSecondary}
              />
            </TouchableOpacity>
          )}

          <View style={[styles.footerRow, { borderTopColor: colors.borderSubtle }]}>
            <TouchableOpacity
              onPress={handleDismiss}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
              style={styles.dismissBtn}
            >
              <Text style={[styles.dismissText, { color: colors.textMuted }]}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    letterSpacing: -0.2,
  },
  countText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  progressTrack: {
    width: 64,
    height: 5,
    borderRadius: 3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 3,
  },
  body: {
    marginTop: 10,
  },
  actionRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
  },
  rowText: {
    flex: 1,
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
  },
  footerRow: {
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 2,
    alignItems: "flex-end",
  },
  dismissBtn: {
    minHeight: 28,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  dismissText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 13,
  },
});
