import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { RefreshCw } from "lucide-react-native";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { FeatureKey, useEntitlements } from "../../hooks/useEntitlements";
import { UIWidgetConfig, useAppStore } from "../../store/useAppStore";
import ActiveShopWidget from "./ActiveShopWidget";
import CoachInsightWidget from "./CoachInsightWidget";
import CookingModeBanner from "./CookingModeBanner";
import DaySelectorWidget from "./DaySelectorWidget";
import MacrosWidget from "./MacrosWidget";
import MealBreakdownWidget from "./MealBreakdownWidget";
import MeetCoachWidget from "./MeetCoachWidget";
import NotesFromCoachWidget from "./NotesFromCoachWidget";
import RecentMealsWidget from "./RecentMealsWidget";
import StepsRAGWidget from "./StepsRAGWidget";
import TodayOverviewWidget from "./TodayOverviewWidget";
import WeeklyReviewWidget from "./WeeklyReviewWidget";
import WeightProgressWidget from "./WeightProgressWidget";

const WIDGET_REGISTRY: Record<string, React.FC<any>> = {
  TodayOverviewWidget,
  ActiveShopWidget,
  DaySelectorWidget,
  MacrosWidget,
  CoachInsightWidget,
  MealBreakdownWidget,
  WeightProgressWidget,
  StepsRAGWidget,
  WeeklyReviewWidget,
  CookingModeBanner,
  RecentMealsWidget,
  MeetCoachWidget,
  NotesFromCoachWidget,
};

const ADDON_ALIAS_MAP: Record<string, FeatureKey> = {
  cooking_mode: "cooking_mode",
  intelligent_coach_chat: "intelligent_coach_chat",
  adaptive_training_blueprint: "adaptive_training_blueprint",
  dynamic_activity_level: "dynamic_activity_level",
  smart_label_scanner: "smart_label_scanner",
  recipe_ocr: "smart_label_scanner",
  web_recipe_importer: "web_recipe_importer",
  ai_meal_planner: "ai_meal_planner",
  grocery_analytics: "grocery_analytics",
  telemetry_flags: "telemetry_flags",
  push_triggers: "push_triggers",
  smart_kitchen: "smart_kitchen",
  coach_automation: "coach_automation",
  adaptive_performance: "adaptive_performance",
};

interface ErrorBoundaryProps {
  children: React.ReactNode;
  widgetId: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class WidgetErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn(
      `[WidgetErrorBoundary] Error in widget ${this.props.widgetId}:`,
      error,
    );
  }

  render() {
    if (this.state.hasError) {
      return (
        <View className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 my-2">
          <Text className="text-xs font-semibold text-red-500">
            Widget &quot;{this.props.widgetId}&quot; is temporarily unavailable.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

function FixMealEntryCard() {
  const { colors, isDark } = useTheme();
  return (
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
            backgroundColor: colors.primarySoft,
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
  );
}

export default function WidgetRenderer() {
  const { homeLayout, trainerAddOns, isLoadingConfig } = useAppStore();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();

  if (isLoadingConfig && (!homeLayout || homeLayout.length === 0)) {
    return (
      <View style={styles.centerContainer}>
        <Text className="text-xs text-zinc-400 font-medium">
          Loading command centre...
        </Text>
      </View>
    );
  }

  const rawLayout = homeLayout || [];
  const hasExplicitMeetCoach = rawLayout.some((w: UIWidgetConfig) => w.type === "MeetCoachWidget");
  const baseLayout: UIWidgetConfig[] =
    isActiveTrainerLinked && !hasExplicitMeetCoach
      ? [
          ...rawLayout,
          {
            id: "meet_coach",
            type: "MeetCoachWidget",
            order: 0.5,
            visible: true,
            props: {},
          },
        ]
      : rawLayout;

  const visibleWidgets = baseLayout
    .filter((w: UIWidgetConfig) => {
      if (!w.visible) return false;
      if (w.type === "MeetCoachWidget" || w.type === "NotesFromCoachWidget") {
        return isActiveTrainerLinked;
      }
      if (w.type === "CookingModeBanner") return true;
      if (w.requiredAddon === "bespoke_tile_editor") return true;
      if (w.requiredAddon) {
        const mappedFeature = ADDON_ALIAS_MAP[w.requiredAddon];
        return mappedFeature
          ? hasFeature(mappedFeature)
          : isActiveTrainerLinked && trainerAddOns.includes(w.requiredAddon);
      }
      return true;
    })
    .sort((a: UIWidgetConfig, b: UIWidgetConfig) => a.order - b.order);

  const hasMealBreakdown = visibleWidgets.some((w) => w.type === "MealBreakdownWidget");
  let hasRenderedFixMeal = false;

  const renderedElements: React.ReactNode[] = [];
  for (let i = 0; i < visibleWidgets.length; i++) {
    const widget = visibleWidgets[i];
    const nextWidget = visibleWidgets[i + 1];

    const isQuickStatsPair =
      (widget.type === "StepsRAGWidget" && nextWidget?.type === "WeightProgressWidget") ||
      (widget.type === "WeightProgressWidget" && nextWidget?.type === "StepsRAGWidget");

    if (isQuickStatsPair && nextWidget) {
      const LeftComp = WIDGET_REGISTRY[widget.type];
      const RightComp = WIDGET_REGISTRY[nextWidget.type];
      if (LeftComp && RightComp) {
        renderedElements.push(
          <View key={`row-${widget.id}-${nextWidget.id}`} style={styles.twoColRow}>
            <View style={styles.twoColItem}>
              <WidgetErrorBoundary widgetId={widget.id}>
                <LeftComp {...(widget.props || {})} compact />
              </WidgetErrorBoundary>
            </View>
            <View style={styles.twoColItem}>
              <WidgetErrorBoundary widgetId={nextWidget.id}>
                <RightComp {...(nextWidget.props || {})} compact />
              </WidgetErrorBoundary>
            </View>
          </View>
        );
        i++; // Skip nextWidget as it was paired
        continue;
      }
    }

    const WidgetComponent = WIDGET_REGISTRY[widget.type];
    if (!WidgetComponent) {
      console.warn(`[WidgetRenderer] Unknown widget type: ${widget.type}`);
      continue;
    }

    renderedElements.push(
      <WidgetErrorBoundary key={widget.id} widgetId={widget.id}>
        <View style={styles.widgetWrapper}>
          <WidgetComponent {...(widget.props || {})} />
        </View>
      </WidgetErrorBoundary>
    );

    if (widget.type === "MacrosWidget" && !hasMealBreakdown) {
      renderedElements.push(
        <WidgetErrorBoundary key="injected-meal-breakdown" widgetId="injected-meal-breakdown">
          <View style={styles.widgetWrapper}>
            <MealBreakdownWidget defaultExpanded={false} showRagBadges />
          </View>
        </WidgetErrorBoundary>
      );
      if (!hasRenderedFixMeal) {
        hasRenderedFixMeal = true;
        renderedElements.push(<FixMealEntryCard key="fix-meal-entry" />);
      }
    } else if (widget.type === "MealBreakdownWidget" && !hasRenderedFixMeal) {
      hasRenderedFixMeal = true;
      renderedElements.push(<FixMealEntryCard key="fix-meal-entry" />);
    }
  }

  if (!hasRenderedFixMeal) {
    renderedElements.push(<FixMealEntryCard key="fix-meal-entry" />);
  }

  return <View style={styles.container}>{renderedElements}</View>;
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
  },
  twoColRow: {
    flexDirection: "row",
    gap: 12,
    width: "100%",
    alignItems: "stretch",
  },
  twoColItem: {
    flex: 1,
  },
  widgetWrapper: {
    width: "100%",
  },
  centerContainer: {
    paddingVertical: 32,
    alignItems: "center",
  },
  fixMealCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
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
