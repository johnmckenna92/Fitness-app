import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { ArrowRight, Utensils } from "lucide-react-native";
import React, { useCallback, useMemo } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useAppStore } from "../../store/useAppStore";

interface RecentMealsWidgetProps {
  maxItems?: number;
}

export default function RecentMealsWidget({ maxItems = 3 }: RecentMealsWidgetProps) {
  const { session } = useAuth();
  const { colors } = useTheme();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const dailyLogsByDate = useAppStore((s) => s.dailyLogsByDate);
  const loadDailyLogsForDate = useAppStore((s) => s.loadDailyLogsForDate);
  const isLoading = useAppStore((s) => s.isLoadingLogs);
  const displayLimit = Math.min(maxItems, 3);

  useFocusEffect(
    useCallback(() => {
      if (session?.user?.id) {
        void loadDailyLogsForDate(session.user.id, selectedDate);
      }
    }, [session, selectedDate, loadDailyLogsForDate])
  );

  const allLogsForDate = useMemo(
    () => dailyLogsByDate[selectedDate] ?? [],
    [dailyLogsByDate, selectedDate]
  );
  const totalCount = allLogsForDate.length;
  const meals = useMemo(
    () => allLogsForDate.slice(-displayLimit).reverse(),
    [allLogsForDate, displayLimit]
  );
  const loading = isLoading && totalCount === 0;

  return (
    <View className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 shadow-sm">
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Utensils size={16} color={colors.primary} />
          <Text className="text-xs font-extrabold text-zinc-500 dark:text-zinc-400 tracking-wider">
            RECENT FOOD LOGS
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => router.push("/(tabs)/log-food" as any)}
          className="flex-row items-center gap-1 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20"
        >
          <Ionicons name="add" size={12} color={colors.primary} />
          <Text className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">Log Meal</Text>
        </TouchableOpacity>
      </View>

      {meals.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text className="text-xs text-zinc-400 text-center">
            {loading ? "Loading logs..." : "No meals logged yet today. Track your first meal!"}
          </Text>
        </View>
      ) : (
        <View style={styles.listContainer}>
          {meals.map((item) => (
            <View
              key={item.id}
              className="flex-row justify-between items-center py-2.5 border-b border-zinc-100 dark:border-zinc-800/80 last:border-b-0"
            >
              <View style={styles.mealInfo}>
                <Text
                  numberOfLines={1}
                  className="text-sm font-bold text-zinc-900 dark:text-zinc-100"
                >
                  {item.food_name}
                </Text>
                <Text className="text-[11px] text-zinc-400 mt-0.5">
                  {item.meal_type} • {item.protein}g P • {item.carbs}g C • {item.fats}g F
                </Text>
              </View>

              <View style={styles.caloriesBadge}>
                <Text className="text-xs font-black text-emerald-700 dark:text-emerald-400">
                  {item.calories} kcal
                </Text>
              </View>
            </View>
          ))}

          {totalCount > 3 && (
            <TouchableOpacity
              onPress={() => router.push("/(tabs)/log-food" as any)}
              activeOpacity={0.8}
              className="mt-3 flex-row items-center justify-center gap-2 rounded-2xl bg-zinc-950 dark:bg-zinc-950 border border-zinc-800 py-2.5 px-4"
            >
              <Text className="text-xs font-bold text-zinc-100">
                View all ({totalCount}) logged items
              </Text>
              <ArrowRight size={14} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  icon: {
    fontSize: 16,
  },
  emptyContainer: {
    paddingVertical: 16,
    alignItems: "center",
  },
  listContainer: {
    gap: 2,
  },
  mealInfo: {
    flex: 1,
    paddingRight: 10,
  },
  caloriesBadge: {
    alignItems: "flex-end",
  },
});
