import { create } from "zustand";
import { AppState as RNAppState, AppStateStatus } from "react-native";
import { supabase } from "../lib/supabase";
import { DailyLog, UserMealSlot } from "../types/database";
import { fetchUserMealSlots } from "../services/mealSlotsService";
import {
  WeightLogEntry,
  deleteDailyLog,
  fetchDailyLogs,
  fetchWeightLogsUpToDate,
  getLocalDateString,
  parseLocalDateString,
  updateDailyLog,
} from "../services/dailyLogsService";
import { StepsRAGStatus, syncHealthRAGToCloud } from "../utils/healthSync";
import { WearableSyncStatus } from "../utils/wearableSync";

export type DashboardWidgetType =
  | "TodayOverviewWidget"
  | "DaySelectorWidget"
  | "MacrosWidget"
  | "CoachInsightWidget"
  | "MealBreakdownWidget"
  | "WeightProgressWidget"
  | "StepsRAGWidget"
  | "CookingModeBanner"
  | "RecentMealsWidget"
  | "MeetCoachWidget"
  | "NotesFromCoachWidget"
  | "ActiveShopWidget"
  | "WeeklyReviewWidget";

export interface UIWidgetConfig {
  id: string;
  type: DashboardWidgetType | string;
  title?: string;
  order: number;
  visible: boolean;
  isPinned?: boolean;
  props: Record<string, any>;
  requiredAddon?: string;
}

export const DEFAULT_HOME_LAYOUT: UIWidgetConfig[] = [
  {
    id: "today_overview",
    type: "TodayOverviewWidget",
    order: 0,
    visible: true,
    isPinned: true,
    props: {},
  },
  {
    id: "meet_coach",
    type: "MeetCoachWidget",
    order: 1,
    visible: true,
    props: {},
  },
  {
    id: "meal_breakdown",
    type: "MealBreakdownWidget",
    order: 2,
    visible: true,
    props: { defaultExpanded: false, showRagBadges: true },
  },
  {
    id: "weekly_review",
    type: "WeeklyReviewWidget",
    order: 3,
    visible: true,
    props: {},
  },
  {
    id: "active_shop",
    type: "ActiveShopWidget",
    order: 4,
    visible: true,
    props: { compact: true },
  },
];

interface AppState {
  homeLayout: UIWidgetConfig[];
  trainerAddOns: string[];
  stepsRAG: StepsRAGStatus | null;
  localSteps: number;
  dailyStepsByDate: Record<string, number>;
  isLoadingConfig: boolean;
  isSyncingHealth: boolean;
  healthSyncStatus: WearableSyncStatus | "idle";
  healthSyncError: string | null;
  healthDataOrigins: string[];
  error: string | null;
  currentTrainerId: string | null;

  // Date-aware Historical Logs State
  selectedDate: string;
  lastActiveCalendarDate: string;
  dailyLogsByDate: Record<string, DailyLog[]>;
  weightLogsByDate: Record<string, WeightLogEntry[]>;
  loadedLogDates: Record<string, boolean>;
  loadedWeightDates: Record<string, boolean>;
  isLoadingLogs: boolean;
  userMealSlots: UserMealSlot[];

  loadUserMealSlots: (userId: string) => Promise<UserMealSlot[]>;
  setUserMealSlots: (slots: UserMealSlot[]) => void;

  setSelectedDate: (dateStr: string) => void;
  syncCalendarDayOnResume: () => void;
  loadDailyLogsForDate: (userId: string, dateStr?: string, forceRefresh?: boolean) => Promise<DailyLog[]>;
  loadWeightLogsForDate: (userId: string, dateStr?: string, forceRefresh?: boolean) => Promise<WeightLogEntry[]>;
  prefetchAdjacentDays: (userId: string, dateStr: string) => void;
  removeDailyLogOptimistic: (userId: string, dateStr: string, logId: string) => Promise<void>;
  updateDailyLogOptimistic: (
    userId: string,
    dateStr: string,
    logId: string,
    patch: {
      meal_type?: DailyLog["meal_type"];
      calories?: number;
      protein?: number;
      carbs?: number;
      fats?: number;
      serving_size?: number;
    }
  ) => Promise<void>;

  fetchDynamicConfig: (trainerId?: string | null) => Promise<void>;
  syncHealth: (
    userId: string,
    targetSteps?: number,
    options?: { interactive?: boolean }
  ) => Promise<void>;
  setLocalSteps: (steps: number) => void;
  resetStore: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  homeLayout: DEFAULT_HOME_LAYOUT,
  trainerAddOns: [],
  stepsRAG: null,
  localSteps: 0,
  dailyStepsByDate: {},
  isLoadingConfig: false,
  isSyncingHealth: false,
  healthSyncStatus: "idle",
  healthSyncError: null,
  healthDataOrigins: [],
  error: null,
  currentTrainerId: null,

  selectedDate: getLocalDateString(),
  lastActiveCalendarDate: getLocalDateString(),
  dailyLogsByDate: {},
  weightLogsByDate: {},
  loadedLogDates: {},
  loadedWeightDates: {},
  isLoadingLogs: false,
  userMealSlots: [],

  loadUserMealSlots: async (userId: string) => {
    if (!userId) return [];
    const slots = await fetchUserMealSlots(userId);
    set({ userMealSlots: slots });
    return slots;
  },

  setUserMealSlots: (slots: UserMealSlot[]) => {
    set({ userMealSlots: slots });
  },

  setSelectedDate: (dateStr: string) => {
    set({ selectedDate: dateStr });
  },

  syncCalendarDayOnResume: () => {
    const todayStr = getLocalDateString();
    const prevCalendarDate = get().lastActiveCalendarDate;
    if (prevCalendarDate !== todayStr) {
      set({
        selectedDate: todayStr,
        lastActiveCalendarDate: todayStr,
      });
    }
  },

  loadDailyLogsForDate: async (userId: string, dateStr?: string, forceRefresh = false) => {
    const targetDate = dateStr || get().selectedDate || getLocalDateString();
    if (!userId) return [];

    const hasCached = Boolean(get().loadedLogDates[targetDate]);
    if (!hasCached && !forceRefresh) {
      set({ isLoadingLogs: true });
    }

    try {
      const logs = await fetchDailyLogs(userId, targetDate);
      set((state) => ({
        dailyLogsByDate: {
          ...state.dailyLogsByDate,
          [targetDate]: logs,
        },
        loadedLogDates: {
          ...state.loadedLogDates,
          [targetDate]: true,
        },
        isLoadingLogs: false,
      }));
      return logs;
    } catch (err: any) {
      console.warn("[useAppStore] Failed loading daily logs:", err?.message);
      set({ isLoadingLogs: false });
      return get().dailyLogsByDate[targetDate] ?? [];
    }
  },

  loadWeightLogsForDate: async (userId: string, dateStr?: string, forceRefresh = false) => {
    const targetDate = dateStr || get().selectedDate || getLocalDateString();
    if (!userId) return [];

    const hasCached = Boolean(get().loadedWeightDates[targetDate]);
    if (hasCached && !forceRefresh) {
      // Stale-while-revalidate: refresh silently in background
      void fetchWeightLogsUpToDate(userId, targetDate, 14).then((entries) => {
        set((state) => ({
          weightLogsByDate: {
            ...state.weightLogsByDate,
            [targetDate]: entries,
          },
          loadedWeightDates: {
            ...state.loadedWeightDates,
            [targetDate]: true,
          },
        }));
      }).catch(() => {});
      return get().weightLogsByDate[targetDate] ?? [];
    }

    try {
      const entries = await fetchWeightLogsUpToDate(userId, targetDate, 14);
      set((state) => ({
        weightLogsByDate: {
          ...state.weightLogsByDate,
          [targetDate]: entries,
        },
        loadedWeightDates: {
          ...state.loadedWeightDates,
          [targetDate]: true,
        },
      }));
      return entries;
    } catch {
      return get().weightLogsByDate[targetDate] ?? [];
    }
  },

  prefetchAdjacentDays: (userId: string, dateStr: string) => {
    if (!userId || !dateStr) return;
    const todayStr = getLocalDateString();
    const base = parseLocalDateString(dateStr);

    for (const offset of [-1, 1]) {
      const d = new Date(base);
      d.setDate(base.getDate() + offset);
      const adjStr = getLocalDateString(d);
      if (adjStr > todayStr) continue;

      const state = get();
      if (!state.loadedLogDates[adjStr]) {
        void state.loadDailyLogsForDate(userId, adjStr);
      }
      if (!state.loadedWeightDates[adjStr]) {
        void state.loadWeightLogsForDate(userId, adjStr);
      }
    }
  },

  removeDailyLogOptimistic: async (userId: string, dateStr: string, logId: string) => {
    const prevLogs = get().dailyLogsByDate[dateStr] ?? [];
    const nextLogs = prevLogs.filter((l) => l.id !== logId);

    set((state) => ({
      dailyLogsByDate: {
        ...state.dailyLogsByDate,
        [dateStr]: nextLogs,
      },
    }));

    try {
      await deleteDailyLog(userId, logId);
    } catch (err) {
      // Rollback on failure
      set((state) => ({
        dailyLogsByDate: {
          ...state.dailyLogsByDate,
          [dateStr]: prevLogs,
        },
      }));
      throw err;
    }
  },

  updateDailyLogOptimistic: async (userId, dateStr, logId, patch) => {
    const prevLogs = get().dailyLogsByDate[dateStr] ?? [];
    const nextLogs = prevLogs.map((l) =>
      l.id === logId
        ? {
            ...l,
            ...patch,
            calories: patch.calories !== undefined ? Math.round(patch.calories) : l.calories,
            protein: patch.protein !== undefined ? Math.round(patch.protein) : l.protein,
            carbs: patch.carbs !== undefined ? Math.round(patch.carbs) : l.carbs,
            fats: patch.fats !== undefined ? Math.round(patch.fats) : l.fats,
          }
        : l
    );

    set((state) => ({
      dailyLogsByDate: {
        ...state.dailyLogsByDate,
        [dateStr]: nextLogs,
      },
    }));

    try {
      await updateDailyLog(userId, logId, patch);
    } catch (err) {
      set((state) => ({
        dailyLogsByDate: {
          ...state.dailyLogsByDate,
          [dateStr]: prevLogs,
        },
      }));
      throw err;
    }
  },

  fetchDynamicConfig: async (trainerId?: string | null) => {
    const effectiveTrainerId = trainerId !== undefined ? (trainerId ?? null) : get().currentTrainerId;
    set({ currentTrainerId: effectiveTrainerId, isLoadingConfig: true, error: null });

    // If client has no trainer assigned, use the default layout immediately
    if (!effectiveTrainerId) {
      set({
        homeLayout: DEFAULT_HOME_LAYOUT,
        trainerAddOns: [],
        isLoadingConfig: false,
      });
      return;
    }

    try {
      // 1. Fetch trainer UI layout config
      const { data: configData, error: configError } = await supabase
        .from("trainer_ui_configs")
        .select("home_layout")
        .eq("trainer_id", effectiveTrainerId)
        .maybeSingle();

      if (configError) throw configError;

      // 2. Fetch trainer license add-ons
      const { data: licenseData, error: licenseError } = await supabase
        .from("trainer_licenses")
        .select("add_ons")
        .eq("trainer_id", effectiveTrainerId)
        .maybeSingle();

      if (licenseError) throw licenseError;

      // Parse and order layout
      let parsedLayout: UIWidgetConfig[] = DEFAULT_HOME_LAYOUT;
      if (configData?.home_layout && Array.isArray(configData.home_layout) && configData.home_layout.length > 0) {
        parsedLayout = (configData.home_layout as unknown as UIWidgetConfig[])
          .slice()
          .sort((a, b) => a.order - b.order);
      }

      const addOns = Array.isArray(licenseData?.add_ons)
        ? (licenseData.add_ons as unknown as string[])
        : [];

      set({
        homeLayout: parsedLayout,
        trainerAddOns: addOns,
        isLoadingConfig: false,
      });
    } catch (err: any) {
      console.warn("[useAppStore] Config sync fallback to default:", err?.message);
      set({
        homeLayout: DEFAULT_HOME_LAYOUT,
        trainerAddOns: [],
        error: err?.message ?? "Failed to load custom trainer dashboard config",
        isLoadingConfig: false,
      });
    }
  },

  syncHealth: async (
    userId: string,
    targetSteps: number = 10000,
    options: { interactive?: boolean } = {}
  ) => {
    if (get().isSyncingHealth && !options.interactive) return;
    set({ isSyncingHealth: true, healthSyncError: null });
    try {
      const { rag, steps, dailySteps, status, dataOrigins, error } = await syncHealthRAGToCloud(
        userId,
        targetSteps,
        options
      );
      set((state) => ({
        stepsRAG: rag,
        localSteps: steps,
        dailyStepsByDate:
          Object.keys(dailySteps).length > 0
            ? { ...state.dailyStepsByDate, ...dailySteps }
            : state.dailyStepsByDate,
        healthSyncStatus: status,
        healthDataOrigins: dataOrigins,
        isSyncingHealth: false,
        healthSyncError: error ?? null,
      }));
    } catch (err: any) {
      console.error("[useAppStore] Health sync error:", err);
      set({
        isSyncingHealth: false,
        healthSyncStatus: "error",
        healthSyncError: err?.message || "Health sync failed",
      });
    }
  },

  setLocalSteps: (steps: number) => {
    set({ localSteps: steps });
  },

  resetStore: () => {
    set({
      homeLayout: DEFAULT_HOME_LAYOUT,
      trainerAddOns: [],
      stepsRAG: null,
      localSteps: 0,
      dailyStepsByDate: {},
      isLoadingConfig: false,
      isSyncingHealth: false,
      healthSyncStatus: "idle",
      healthSyncError: null,
      healthDataOrigins: [],
      error: null,
      currentTrainerId: null,
      selectedDate: getLocalDateString(),
      lastActiveCalendarDate: getLocalDateString(),
      dailyLogsByDate: {},
      weightLogsByDate: {},
      loadedLogDates: {},
      loadedWeightDates: {},
      isLoadingLogs: false,
      userMealSlots: [],
    });
  },
}));

// Automatically trigger fetchDynamicConfig when app returns to active foreground
if (typeof RNAppState !== "undefined" && RNAppState.addEventListener) {
  RNAppState.addEventListener("change", (nextAppState: AppStateStatus) => {
    if (nextAppState === "active") {
      const state = useAppStore.getState();
      state.fetchDynamicConfig(state.currentTrainerId);
    }
  });
}

