import { Ionicons } from "@expo/vector-icons";
import { useScrollToTop } from "@react-navigation/native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { Check, RefreshCw, Trash2 } from "lucide-react-native";
import { triggerHaptic } from "../../utils/haptics";
import { sanitiseUkServingLabel } from "../../utils/servingSanitiser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Dimensions,
  FlatList,
  Keyboard,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { showAppAlert } from "../../components/CustomAlert";
import { EditFoodLogSheet } from "../../components/home/EditFoodLogSheet";
import { AppText, AppText as Text } from "../../components/ui/AppText";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { PendingSyncPill } from "../../components/ui/PendingSyncPill";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { getOfflineReadCache, setOfflineReadCache } from "../../services/offlineStore";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";
import { useAppStore } from "../../store/useAppStore";
import {
  deleteDailyLog,
  getLocalDateString,
  insertDailyLog,
  updateDailyLog,
} from "../../services/dailyLogsService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { loadBookmarkedRecipes } from "../../services/bookmarkService";
import {
  fetchRecipesCatalog,
  getCachedRecipes,
  passesHardDietaryFilter,
  setCachedRecipes,
} from "../../services/recipeService";
import { DailyLog, Recipe, UserMealSlot } from "../../types/database";

import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { UnifiedRecipe } from "../../types/recipe";
import {
  extractHttpStatus,
  isCircuitBreakerOpen,
  recordCircuitFailure,
  recordCircuitSuccess,
} from "../../utils/circuitBreaker";
import { formatMetricAmount, getMacrosPerServing } from "../../utils/formatters";
import { formatLoggedPortion } from "../../utils/logServingUnit";
import { setIsIntentionalBackground } from "../_layout";

export interface LogFoodScreenProps {
  initialRecipe?: UnifiedRecipe;
  recipe?: UnifiedRecipe;
  onLogRecipe?: (recipe: UnifiedRecipe) => void;
}

export interface FatSecretServing {
  serving_id?: string;
  serving_description?: string;
  measurement_description?: string;
  metric_serving_amount?: string | number;
  metric_serving_unit?: string;
  number_of_units?: string | number;
  calories?: string | number;
  protein?: string | number;
  carbohydrate?: string | number;
  fat?: string | number;
}

interface ScannedFoodItem {
  name: string;
  baseCalories: number;
  baseProtein: number;
  baseCarbs: number;
  baseFats: number;
  baseGrams: number;
  baseUnit?: "g" | "ml" | "serving";
  isRecipe?: boolean;
  imageUrl?: string;
  barcode?: string;
  availableServings?: FatSecretServing[];
}

interface FatSecretFoodOption {
  food_id: string;
  food_name: string;
  food_description?: string;
  food_type?: string;
  brand_name?: string;
  food_url?: string;
  image_url?: string;
}

interface DailyLogItem {
  id: string;
  meal_type: string;
  slot_id?: string | null;
  slot_label?: string | null;
  food_name: string;
  serving_size: number;
  serving_unit?: string | null;
  barcode?: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  logged_at: string;
}

function parseNutritionFromDescription(desc?: string) {
  if (!desc) {
    return { calories: 0, hasCalories: false, fats: 0, carbs: 0, protein: 0, grams: 100, unit: "g" as "g" | "ml" };
  }
  const calMatch = desc.match(/Calories:\s*([\d.]+)\s*kcal/i);
  const fatMatch = desc.match(/Fat:\s*([\d.]+)g/i);
  const carbMatch = desc.match(/Carbs:\s*([\d.]+)g/i);
  const protMatch = desc.match(/Protein:\s*([\d.]+)g/i);
  const gramMatch = desc.match(/Per\s*([\d.]+)\s*(ml|g)\b/i);

  return {
    calories: calMatch ? Math.round(parseFloat(calMatch[1])) : 0,
    hasCalories: Boolean(calMatch),
    fats: fatMatch ? parseFloat(fatMatch[1]) : 0,
    carbs: carbMatch ? parseFloat(carbMatch[1]) : 0,
    protein: protMatch ? parseFloat(protMatch[1]) : 0,
    grams: gramMatch ? parseFloat(gramMatch[1]) : 100,
    unit: (gramMatch?.[2]?.toLowerCase() === "ml" ? "ml" : "g") as "g" | "ml",
  };
}

function buildLiquidServings(
  calories100: number,
  protein100: number,
  carbs100: number,
  fats100: number
): FatSecretServing[] {
  const mk = (id: string, desc: string, ml: number): FatSecretServing => {
    const scale = ml / 100;
    return {
      serving_id: id,
      serving_description: desc,
      measurement_description: desc,
      metric_serving_amount: ml,
      metric_serving_unit: "ml",
      calories: Math.round(calories100 * scale),
      protein: Math.round(protein100 * scale * 10) / 10,
      carbohydrate: Math.round(carbs100 * scale * 10) / 10,
      fat: Math.round(fats100 * scale * 10) / 10,
    };
  };
  return [
    mk("330ml_can", "330ml can", 330),
    mk("500ml_bottle", "500ml bottle", 500),
    mk("250ml_glass", "250ml glass", 250),
    mk("100ml", "100ml", 100),
  ];
}

export default function LogFoodScreen({
  initialRecipe,
  recipe,
  onLogRecipe,
}: LogFoodScreenProps = {}) {
  const insets = useSafeAreaInsets();
  const mainScrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const navigation = useNavigation();
  try {
    useScrollToTop(mainScrollRef);
  } catch {
    // Graceful fallback if navigation container is not yet mounted
  }

  const { session, profile, suppressLockForPicker } = useAuth();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();
  const showFixMyMeal = !isActiveTrainerLinked || hasFeature("smart_label_scanner");
  const { isOffline } = useNetworkStatus();
  const routeParams = useLocalSearchParams<{
    slotId?: string;
    mealType?: string;
    slotLabel?: string;
  }>();
  const { effectiveTargets: targets } = useDailyBlueprint();
  const { colors, isDark } = useTheme();
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const loadUserMealSlots = useAppStore((s) => s.loadUserMealSlots);

  useEffect(() => {
    if (session?.user?.id) {
      void loadUserMealSlots(session.user.id);
    }
  }, [session?.user?.id, loadUserMealSlots]);

  const activeMealSlots = useMemo<UserMealSlot[]>(() => {
    if (userMealSlots.length > 0) return userMealSlots;
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({
      ...s,
      user_id: session?.user?.id || "",
    }));
  }, [userMealSlots, session?.user?.id]);
  const [permission, requestPermission] = useCameraPermissions();

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<FatSecretFoodOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [editingLogItem, setEditingLogItem] = useState<DailyLog | null>(null);
  const [isScannerActive, setIsScannerActive] = useState(false);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [manualBarcodeModalOpen, setManualBarcodeModalOpen] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualCalories, setManualCalories] = useState("");
  const [manualProtein, setManualProtein] = useState("");
  const [manualCarbs, setManualCarbs] = useState("");
  const [manualFats, setManualFats] = useState("");
  const [manualServingSize, setManualServingSize] = useState("100");
  const [manualServingUnit, setManualServingUnit] = useState<"g" | "ml" | "serving">("g");
  const [manualError, setManualError] = useState<string | null>(null);
  const [isSavingManual, setIsSavingManual] = useState(false);

  useEffect(() => {
    navigation.setOptions({
      tabBarStyle: isScannerActive ? { display: "none" } : undefined,
    });
    return () => {
      navigation.setOptions({ tabBarStyle: undefined });
    };
  }, [isScannerActive, navigation]);

  useFocusEffect(
    useCallback(() => {
      navigation.setOptions({
        tabBarStyle: isScannerActive ? { display: "none" } : undefined,
      });
      return () => {
        navigation.setOptions({ tabBarStyle: undefined });
      };
    }, [isScannerActive, navigation])
  );

  useEffect(() => {
    if (!isScannerActive) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setIsScannerActive(false);
      return true;
    });
    return () => sub.remove();
  }, [isScannerActive]);
  const [isSheetOpen, setIsSheetOpen] = useState(() =>
    Boolean(initialRecipe || recipe),
  );
  const [selectedMealCategory, setSelectedMealCategory] = useState<
    string | null
  >(null);
  const [sourceTab, setSourceTab] = useState<"foods" | "recipes" | "saved">("foods");
  const [catalogRecipes, setCatalogRecipes] = useState<Recipe[]>([]);
  const [savedRecipes, setSavedRecipes] = useState<Recipe[]>([]);
  const [isLoadingRecipes, setIsLoadingRecipes] = useState(false);

  const [selectedFood, setSelectedFood] = useState<ScannedFoodItem | null>(
    () => {
      const target = initialRecipe || recipe;
      if (target) {
        return {
          name: target.title || target.name || "Untitled Meal",
          baseCalories: target.calories || 0,
          baseProtein: target.protein || 0,
          baseCarbs: target.carbs || 0,
          baseFats: target.fats || 0,
          baseGrams: 100,
          imageUrl:
            target.image_url ||
            (target.images && target.images.length > 0
              ? target.images[0]
              : undefined),
          availableServings: [
            {
              serving_id: "recipe-1",
              serving_description: "1 serving",
              measurement_description: "serving",
              metric_serving_amount: 100,
              calories: target.calories || 0,
              protein: target.protein || 0,
              carbohydrate: target.carbs || 0,
              fat: target.fats || 0,
            },
          ],
        };
      }
      return null;
    },
  );

  const [selectedServing, setSelectedServing] =
    useState<FatSecretServing | null>(() => {
      const target = initialRecipe || recipe;
      if (target) {
        return {
          serving_id: "recipe-1",
          serving_description: "1 serving",
          measurement_description: "serving",
          metric_serving_amount: 100,
          calories: target.calories || 0,
          protein: target.protein || 0,
          carbohydrate: target.carbs || 0,
          fat: target.fats || 0,
        };
      }
      return null;
    });

  const [quantity, setQuantity] = useState<number>(1);
  const [customAmountInput, setCustomAmountInput] = useState<string>("");
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [todayLogs, setTodayLogs] = useState<DailyLogItem[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const autocompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequestIdRef = useRef(0);

  const [dailyConsumed, setDailyConsumed] = useState({
    calories: 0,
    protein: 0,
    carbs: 0,
    fats: 0,
  });

  // Fetch today's consumed macros and itemized logs (with SQLite 'daily_logs_today' offline fallback)
  const fetchTodayLogs = useCallback(async () => {
    const uid = session?.user?.id;
    if (!uid) return;
    const todayStr = getLocalDateString();

    const applyLogs = (items: DailyLogItem[]) => {
      setTodayLogs(items);
      const totals = items.reduce(
        (acc, item) => ({
          calories: acc.calories + (Number(item.calories) || 0),
          protein: acc.protein + (Number(item.protein) || 0),
          carbs: acc.carbs + (Number(item.carbs) || 0),
          fats: acc.fats + (Number(item.fats) || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fats: 0 },
      );
      setDailyConsumed(totals);
      useAppStore.setState((state) => ({
        dailyLogsByDate: {
          ...state.dailyLogsByDate,
          [todayStr]: items as any,
        },
        loadedLogDates: {
          ...state.loadedLogDates,
          [todayStr]: true,
        },
      }));
    };

    const loadFromOfflineFallback = async () => {
      const cached = await getOfflineReadCache<{ date?: string; logs?: DailyLogItem[] }>(
        uid,
        "daily_logs_today"
      );
      if (cached && cached.date === todayStr && Array.isArray(cached.logs)) {
        applyLogs(cached.logs);
        return;
      }
      const storeLogs = useAppStore.getState().dailyLogsByDate[todayStr];
      if (Array.isArray(storeLogs)) {
        applyLogs(storeLogs as unknown as DailyLogItem[]);
      }
    };

    if (isOffline) {
      await loadFromOfflineFallback();
      return;
    }

    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from("daily_logs")
        .select("id, meal_type, food_name, serving_size, calories, protein, carbs, fats, logged_at")
        .eq("user_id", uid)
        .gte("logged_at", today.toISOString())
        .order("logged_at", { ascending: true });

      if (error) {
        await loadFromOfflineFallback();
        return;
      }

      if (data) {
        const items = data as DailyLogItem[];
        applyLogs(items);
        void setOfflineReadCache(uid, "daily_logs_today", {
          date: todayStr,
          logs: items,
        });
      }
    } catch {
      await loadFromOfflineFallback();
    }
  }, [session, isOffline]);

  const handleDeleteLogItem = useCallback(
    async (item: DailyLogItem) => {
      if (!session?.user?.id) return;
      const previousLogs = todayLogs;
      const previousConsumed = dailyConsumed;

      const nextLogs = todayLogs.filter((log) => log.id !== item.id);
      const nextTotals = nextLogs.reduce(
        (acc, log) => ({
          calories: acc.calories + (Number(log.calories) || 0),
          protein: acc.protein + (Number(log.protein) || 0),
          carbs: acc.carbs + (Number(log.carbs) || 0),
          fats: acc.fats + (Number(log.fats) || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fats: 0 },
      );

      setTodayLogs(nextLogs);
      setDailyConsumed(nextTotals);
      triggerHaptic("light");

      try {
        const res = await deleteDailyLog(session.user.id, item.id);
        if (!res.queuedOffline) {
          useAppStore.getState().invalidateDateCache(getLocalDateString());
        } else {
          setSearchNotice("Removed on device - waiting to sync");
        }
      } catch (err: unknown) {
        console.error("Failed to delete log item:", err);
        setTodayLogs(previousLogs);
        setDailyConsumed(previousConsumed);
        showAppAlert(
          "Could Not Remove",
          sanitiseUserFacingError(err, "Could not remove food log. Please try again.")
        );
      }
    },
    [session, todayLogs, dailyConsumed],
  );

  const handleDeleteTap = useCallback(
    (item: DailyLogItem) => {
      triggerHaptic("selection");
      showAppAlert(
        "Remove Food Item",
        `Remove "${item.food_name}" from today's log?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              void handleDeleteLogItem(item);
            },
          },
        ]
      );
    },
    [handleDeleteLogItem]
  );

  const slotParamKey = `${routeParams.slotId ?? ""}|${routeParams.mealType ?? ""}|${routeParams.slotLabel ?? ""}`;
  const [prevSlotParamKey, setPrevSlotParamKey] = useState(slotParamKey);
  if (slotParamKey !== prevSlotParamKey) {
    setPrevSlotParamKey(slotParamKey);
    if (routeParams.slotId || routeParams.mealType || routeParams.slotLabel) {
      const matchedSlot = activeMealSlots.find(
        (s) =>
          (routeParams.slotId && s.id === routeParams.slotId) ||
          (routeParams.slotLabel && s.name === routeParams.slotLabel) ||
          (routeParams.mealType &&
            capitalizeBaseCategory(s.base_category).toLowerCase() ===
              routeParams.mealType.toLowerCase())
      );
      setSelectedMealCategory(
        matchedSlot?.name || routeParams.slotLabel || routeParams.mealType || null
      );
    }
  }

  useFocusEffect(
    useCallback(() => {
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      void fetchTodayLogs();

      if (routeParams.slotId || routeParams.mealType || routeParams.slotLabel) {
        const matchedSlot = activeMealSlots.find(
          (s) =>
            (routeParams.slotId && s.id === routeParams.slotId) ||
            (routeParams.slotLabel && s.name === routeParams.slotLabel) ||
            (routeParams.mealType &&
              capitalizeBaseCategory(s.base_category).toLowerCase() ===
                routeParams.mealType.toLowerCase())
        );
        setSelectedMealCategory(
          matchedSlot?.name || routeParams.slotLabel || routeParams.mealType || null
        );
      }

      return () => {
        setSearchQuery("");
        setSearchResults([]);
        setSelectedMealCategory(null);
        setIsTorchOn(false);
      };
    }, [fetchTodayLogs, routeParams.slotId, routeParams.mealType, routeParams.slotLabel, activeMealSlots]),
  );

  useEffect(() => {
    if (sourceTab === "foods" || !session?.user?.id) return;
    let cancelled = false;
    const userId = session.user.id;
    const loadSources = async () => {
      setIsLoadingRecipes(true);
      try {
        const cached = await getCachedRecipes(userId).catch(() => null);
        const [catalog, bookmarks] = await Promise.all([
          cached && cached.length > 0
            ? Promise.resolve(
                cached.filter((r) =>
                  passesHardDietaryFilter(
                    r,
                    profile?.dietary_preferences ?? null,
                    profile?.hard_exclusions ?? null
                  )
                )
              )
            : fetchRecipesCatalog({
                page: 0,
                pageSize: 150,
                sortOptions: {
                  dietaryPreferences: profile?.dietary_preferences ?? null,
                  hardExclusions: profile?.hard_exclusions ?? null,
                  strictDietaryFilter: true,
                },
              })
                .then((res) => {
                  if (res.data.length > 0) {
                    void setCachedRecipes(userId, res.data);
                  }
                  return res.data;
                })
                .catch(() => [] as Recipe[]),
          loadBookmarkedRecipes(userId).catch(() => [] as Recipe[]),
        ]);
        if (cancelled) return;
        setCatalogRecipes(catalog);
        const customOwn = catalog.filter(
          (r: Recipe) => r.user_id === userId || r.source === "user_custom"
        );
        const mergedMap = new Map<string, Recipe>();
        for (const r of [...bookmarks, ...customOwn]) {
          mergedMap.set(String(r.id), r);
        }
        setSavedRecipes(Array.from(mergedMap.values()));
      } finally {
        if (!cancelled) setIsLoadingRecipes(false);
      }
    };
    void loadSources();
    return () => {
      cancelled = true;
    };
  }, [sourceTab, session?.user?.id, profile?.dietary_preferences, profile?.hard_exclusions]);

  const handleSelectRecipeToLog = useCallback((item: Recipe) => {
    Keyboard.dismiss();
    const { calories, protein, carbs, fats } = getMacrosPerServing(item);
    const imgUrl =
      item.image_url ||
      (Array.isArray(item.images) && item.images.length > 0 ? item.images[0] : undefined);
    const servingOpt: FatSecretServing = {
      serving_id: `recipe-${item.id}`,
      serving_description: "1 serving",
      measurement_description: "serving",
      metric_serving_amount: 1,
      metric_serving_unit: "serving",
      calories,
      protein,
      carbohydrate: carbs,
      fat: fats,
    };
    setSelectedFood({
      name: item.title || item.name || "Untitled Meal",
      baseCalories: calories,
      baseProtein: protein,
      baseCarbs: carbs,
      baseFats: fats,
      baseGrams: 1,
      baseUnit: "serving",
      isRecipe: true,
      imageUrl: imgUrl || undefined,
      availableServings: [servingOpt],
    });
    setSelectedServing(servingOpt);
    setQuantity(1);
    setCustomAmountInput("");
    setSheetError(null);
    setIsSheetOpen(true);
  }, []);

  const filteredSourceRecipes = useMemo(() => {
    const list = sourceTab === "saved" ? savedRecipes : catalogRecipes;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) => (r.title || r.name || "").toLowerCase().includes(q));
  }, [sourceTab, savedRecipes, catalogRecipes, searchQuery]);

  const getFoodSearchNotice = useCallback((errorObj: any, status?: number): string => {
    if (status === 429) {
      return "You're searching a little fast. Please wait a few seconds and try again.";
    }
    if (typeof errorObj?.error === "string" && errorObj.error.toLowerCase().includes("too many requests")) {
      return "You're searching a little fast. Please wait a few seconds and try again.";
    }
    return "Food search is temporarily unavailable. Please try again in a moment.";
  }, []);

  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    setSearchNotice(null);
    if (text.trim().length < 2) {
      searchRequestIdRef.current += 1;
      setSearchResults([]);
      setIsSearching(false);
    }
  }, []);

  // Debounced live autocomplete search with Circuit Breaker Protection
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || isOffline) {
      return;
    }

    const breakerStatus = isCircuitBreakerOpen("fatsecret");
    if (breakerStatus.isOpen) {
      const noticeTimer = setTimeout(() => {
        setSearchNotice("Food search is briefly paused to let the service recover. Please try again shortly.");
      }, 0);
      return () => clearTimeout(noticeTimer);
    }

    if (autocompleteTimerRef.current) {
      clearTimeout(autocompleteTimerRef.current);
    }

    const requestId = ++searchRequestIdRef.current;
    const handler = setTimeout(async () => {
      setIsSearching(true);
      try {
        const { data, error } = await supabase.functions.invoke(
          "food-lookup",
          {
            body: { query: trimmed, source_mode: "cofid_only" },
          },
        );

        if (requestId !== searchRequestIdRef.current) return;

        if (error || data?.error) {
          const status = extractHttpStatus(error);
          recordCircuitFailure("food-lookup", error || data, { status });
          console.warn("[Food Search Error]", status ?? "", error || data?.error);
          setSearchResults([]);
          setSearchNotice(getFoodSearchNotice(data, status));
          return;
        }

        recordCircuitSuccess("food-lookup");
        setSearchNotice(null);

        if (data?.foods?.food) {
          const list = Array.isArray(data.foods.food)
            ? data.foods.food
            : [data.foods.food];
          setSearchResults(list);
        } else {
          setSearchResults([]);
        }
      } catch (err: any) {
        if (requestId !== searchRequestIdRef.current) return;
        const status = extractHttpStatus(err);
        recordCircuitFailure("fatsecret", err, { status });
        console.warn("Search lookup error:", err);
        setSearchResults([]);
        setSearchNotice(getFoodSearchNotice(err, status));
      } finally {
        if (requestId === searchRequestIdRef.current) {
          setIsSearching(false);
        }
      }
    }, 500);
    autocompleteTimerRef.current = handler;

    return () => {
      clearTimeout(handler);
      if (autocompleteTimerRef.current === handler) {
        autocompleteTimerRef.current = null;
      }
    };
  }, [searchQuery, getFoodSearchNotice, isOffline]);

  const handleBarcodeScanned = useCallback(
    async ({ data }: { data: string }) => {
      if (!isScannerActive) return;
      setIsScannerActive(false);
      setSearchNotice(null);
      setUnknownBarcode(null);

      if (isOffline) {
        setSearchNotice("Barcode scanning requires an internet connection.");
        return;
      }

      const cleanBarcode = (data || "").trim();
      if (!cleanBarcode) {
        setSearchNotice("Could not read that barcode. Please try scanning again.");
        return;
      }

      const breakerStatus = isCircuitBreakerOpen("food-lookup");
      if (breakerStatus.isOpen) {
        setSearchNotice("Food search is briefly paused to let the service recover. Please try again shortly.");
        return;
      }

      try {
        const { data: result, error } = await supabase.functions.invoke(
          "food-lookup",
          {
            body: { barcode: cleanBarcode, region: "GB" },
          },
        );

        if (error) {
          const status = extractHttpStatus(error);
          recordCircuitFailure("food-lookup", error, { status });
          if (status === 404) {
            setUnknownBarcode(cleanBarcode);
            setSearchNotice("No product found for that barcode.");
          } else {
            setSearchNotice(getFoodSearchNotice(error, status));
          }
          return;
        }

        if (result?.error) {
          recordCircuitFailure("food-lookup", result);
          const errStr = String(result.error).toLowerCase();
          if (errStr.includes("not found") || errStr.includes("no food found")) {
            setUnknownBarcode(cleanBarcode);
            setSearchNotice("No product found for that barcode.");
          } else {
            setSearchNotice(getFoodSearchNotice(result));
          }
          return;
        }

        if (!result) {
          setUnknownBarcode(cleanBarcode);
          setSearchNotice("No product found for that barcode.");
          return;
        }

        recordCircuitSuccess("food-lookup");

        const food = result.food;
        if (!food || (!food.food_name && !food.name)) {
          setUnknownBarcode(cleanBarcode);
          setSearchNotice("No product found for that barcode.");
          return;
        }

        const rawServings = food.servings?.serving;
        const servingsList: FatSecretServing[] = Array.isArray(rawServings)
          ? rawServings
          : rawServings
            ? [rawServings]
            : [];
        const servingsArray: FatSecretServing[] = servingsList.map((srv) => {
          const srvUnit = srv.metric_serving_unit === "ml" ? "ml" : "g";
          return {
            ...srv,
            serving_description: srv.serving_description
              ? sanitiseUkServingLabel(srv.serving_description, srv.metric_serving_amount, srvUnit)
              : srv.serving_description,
            measurement_description: srv.measurement_description
              ? sanitiseUkServingLabel(srv.measurement_description, srv.metric_serving_amount, srvUnit)
              : srv.measurement_description,
          };
        });
        const primaryServing =
          servingsArray.length > 0 ? servingsArray[0] : null;
        const unitFromServing =
          primaryServing?.metric_serving_unit === "ml" ? "ml" : "g";

        const foodItem: ScannedFoodItem = {
          name: food.food_name || food.name,
          baseCalories: Math.round(Number(primaryServing?.calories) || 0),
          baseProtein: Number(primaryServing?.protein) || 0,
          baseCarbs: Number(primaryServing?.carbohydrate) || 0,
          baseFats: Number(primaryServing?.fat) || 0,
          baseGrams: Number(primaryServing?.metric_serving_amount) || 100,
          baseUnit: unitFromServing,
          imageUrl: result.image_url || food.image_url || undefined,
          barcode: data,
          availableServings:
            servingsArray.length > 0 ? servingsArray : undefined,
        };

        const defaultServing: FatSecretServing = primaryServing || {
          serving_id: "default",
          serving_description: `${foodItem.baseGrams}${unitFromServing}`,
          metric_serving_amount: foodItem.baseGrams,
          metric_serving_unit: unitFromServing,
          calories: foodItem.baseCalories,
          protein: foodItem.baseProtein,
          carbohydrate: foodItem.baseCarbs,
          fat: foodItem.baseFats,
        };

        setSelectedFood(foodItem);
        setSelectedServing(defaultServing);
        setQuantity(1);
        setCustomAmountInput("");
        setSheetError(null);
        setIsSheetOpen(true);
      } catch (err: unknown) {
        recordCircuitFailure("food-lookup", err);
        console.warn("Barcode lookup failed:", err);
        setUnknownBarcode(cleanBarcode);
        setSearchNotice("No product found for that barcode.");
      }
    },
    [isScannerActive, isOffline, getFoodSearchNotice],
  );

  const handleSelectSearchResult = async (item: FatSecretFoodOption) => {
    Keyboard.dismiss();
    const parsed = parseNutritionFromDescription(item.food_description);

    const defaultServing: FatSecretServing = {
      serving_id: "default",
      serving_description: `${parsed.grams || 100}${parsed.unit}`,
      measurement_description: "serving",
      metric_serving_amount: parsed.grams || 100,
      metric_serving_unit: parsed.unit,
      calories: parsed.calories,
      protein: parsed.protein,
      carbohydrate: parsed.carbs,
      fat: parsed.fats,
    };

    const isLiquid = parsed.unit === "ml";
    const initialServings = isLiquid
      ? buildLiquidServings(parsed.calories, parsed.protein, parsed.carbs, parsed.fats)
      : [defaultServing];

    const initialItem: ScannedFoodItem = {
      name: item.food_name,
      baseCalories: parsed.calories,
      baseProtein: parsed.protein,
      baseCarbs: parsed.carbs,
      baseFats: parsed.fats,
      baseGrams: parsed.grams || 100,
      baseUnit: parsed.unit,
      imageUrl: item.image_url || undefined,
      availableServings: initialServings,
    };

    setSelectedFood(initialItem);
    setSelectedServing(initialServings[0]);
    setQuantity(1);
    setCustomAmountInput("");
    setSheetError(null);
    setIsSheetOpen(true);

    // Background enrichment with full nutritional profile if food_id is available
    if (item.food_id) {
      try {
        const { data } = await supabase.functions.invoke("food-lookup", {
          body: { food_id: item.food_id },
        });

        if (data?.error) {
          // Non-blocking inline fallback if enrichment fails
          return;
        }

        if (data?.food) {
          const food = data.food;
          const rawServings = food.servings?.serving;
          const servingsArray: FatSecretServing[] = Array.isArray(rawServings)
            ? rawServings
            : rawServings
              ? [rawServings]
              : [];

          const enrichedImageUrl =
            data.image_url || food.image_url || initialItem.imageUrl;

          if (servingsArray.length > 0) {
            const primaryServing = servingsArray[0];
            const sCals = Math.round(
              primaryServing.calories != null ? Number(primaryServing.calories) : parsed.calories,
            );
            const sProt = primaryServing.protein != null ? Number(primaryServing.protein) : parsed.protein;
            const sCarb = primaryServing.carbohydrate != null ? Number(primaryServing.carbohydrate) : parsed.carbs;
            const sFat = primaryServing.fat != null ? Number(primaryServing.fat) : parsed.fats;
            const sGrams =
              Number(primaryServing.metric_serving_amount) ||
              parsed.grams ||
              100;
            const sUnit = primaryServing.metric_serving_unit === "ml" ? "ml" : parsed.unit;

            setSelectedServing(primaryServing);
            setSelectedFood((prev) =>
              prev
                ? {
                    ...prev,
                    baseCalories: sCals,
                    baseProtein: sProt,
                    baseCarbs: sCarb,
                    baseFats: sFat,
                    baseGrams: sGrams,
                    baseUnit: sUnit,
                    imageUrl: enrichedImageUrl,
                    availableServings: servingsArray,
                  }
                : prev,
            );
          } else if (enrichedImageUrl) {
            setSelectedFood((prev) =>
              prev ? { ...prev, imageUrl: enrichedImageUrl } : prev,
            );
          }
        }
      } catch {
        // Non-blocking enrichment failure
      }
    }
  };

  const handleManualSearch = useCallback(async () => {
    const trimmed = searchQuery.trim();
    if (!trimmed || isOffline) return;

    Keyboard.dismiss();

    if (autocompleteTimerRef.current) {
      clearTimeout(autocompleteTimerRef.current);
      autocompleteTimerRef.current = null;
    }

    const breakerStatus = isCircuitBreakerOpen("food-lookup");
    if (breakerStatus.isOpen) {
      setSearchNotice("Food search is briefly paused to let the service recover. Please try again shortly.");
      return;
    }

    const requestId = ++searchRequestIdRef.current;
    setSearchNotice(null);
    setIsSearching(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        "food-lookup",
        {
          body: { query: trimmed, source_mode: "all" },
        },
      );

      if (requestId !== searchRequestIdRef.current) return;

      if (error) {
        const status = extractHttpStatus(error);
        recordCircuitFailure("food-lookup", error, { status });
        setSearchResults([]);
        setSearchNotice(getFoodSearchNotice(error, status));
        return;
      }

      if (data?.error) {
        recordCircuitFailure("food-lookup", data);
        setSearchResults([]);
        setSearchNotice(getFoodSearchNotice(data));
        return;
      }

      if (!data) {
        setSearchResults([]);
        return;
      }

      recordCircuitSuccess("food-lookup");
      setSearchNotice(null);

      const list = data?.foods?.food
        ? Array.isArray(data.foods.food)
          ? data.foods.food
          : [data.foods.food]
        : [];

      if (list.length === 0) {
        setSearchResults([]);
        setSearchNotice(`No food items found matching "${trimmed}". Try another search term.`);
      } else {
        setSearchResults(list);
      }
    } catch (err: any) {
      if (requestId !== searchRequestIdRef.current) return;
      const status = extractHttpStatus(err);
      recordCircuitFailure("fatsecret", err, { status });
      console.warn("Manual search error:", err);
      setSearchResults([]);
      setSearchNotice(getFoodSearchNotice(err, status));
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setIsSearching(false);
      }
    }
  }, [searchQuery, getFoodSearchNotice]);

  const handleCloseSheet = useCallback(() => {
    setIsSheetOpen(false);
    setSelectedFood(null);
    setSelectedServing(null);
    setQuantity(1);
    setCustomAmountInput("");
    setSheetError(null);
  }, []);

  const handleSaveToMeal = async (slotOrLabel: UserMealSlot | string) => {
    if (!selectedFood || !session?.user?.id) return;
    setIsSaving(true);

    try {
      const isSlotObj = typeof slotOrLabel !== "string";
      const mealTypeLabel = isSlotObj ? slotOrLabel.name : slotOrLabel;
      const dbMealType = isSlotObj
        ? capitalizeBaseCategory(slotOrLabel.base_category)
        : mealTypeLabel === "Snacks"
          ? "Snack"
          : mealTypeLabel;
      const slotId = isSlotObj && !slotOrLabel.id.startsWith("default-") ? slotOrLabel.id : null;
      const slotLabel = isSlotObj ? slotOrLabel.name : dbMealType;

      const calories = computedCalories;
      const protein = Number(computedProtein);
      const carbs = Number(computedCarbs);
      const fats = Number(computedFats);

      const isRecipeLog = Boolean(
        selectedFood.isRecipe || selectedServing?.metric_serving_unit === "serving"
      );
      const isLiquidLog =
        !isRecipeLog &&
        (selectedServing?.metric_serving_unit === "ml" || selectedFood.baseUnit === "ml");
      const servingUnit: "serving" | "ml" | "g" = isRecipeLog
        ? "serving"
        : isLiquidLog
          ? "ml"
          : "g";

      const parsedCustomAmount = parseFloat(customAmountInput.replace(",", ".")) || 0;
      const isCustomAmount = !isRecipeLog && parsedCustomAmount > 0;
      const metricAmount =
        Number(selectedServing?.metric_serving_amount) ||
        selectedFood.baseGrams ||
        (isRecipeLog ? 1 : 100);
      const servingSize = isRecipeLog
        ? Math.max(0.25, Math.round(quantity * 100) / 100)
        : isCustomAmount
          ? Math.max(1, Math.round(parsedCustomAmount))
          : Math.max(1, Math.round(metricAmount * quantity));

      const insertResult = await insertDailyLog(session.user.id, {
        meal_type: dbMealType as "Breakfast" | "Lunch" | "Dinner" | "Snack",
        slot_id: slotId,
        slot_label: slotLabel,
        food_name: selectedFood.name,
        barcode: selectedFood.barcode || null,
        calories,
        protein,
        carbs,
        fats,
        serving_size: servingSize,
        serving_unit: servingUnit,
      });

      triggerHaptic("success");

      triggerSaveTick();

      handleCloseSheet();
      setSearchQuery("");
      setSearchResults([]);
      if (insertResult.queuedOffline) {
        setSearchNotice("Saved on device - waiting to sync");
      } else {
        useAppStore.getState().invalidateDateCache(getLocalDateString());
      }
      await fetchTodayLogs();
      // NOTE: Persistent logging flow: no router.back() redirect
    } catch (err: unknown) {
      console.error("Save meal error:", err);
      setSheetError(sanitiseUserFacingError(err, "Could not save food log. Please try again."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenManualBarcodeEntry = () => {
    setManualName("");
    setManualCalories("");
    setManualProtein("");
    setManualCarbs("");
    setManualFats("");
    setManualServingSize("100");
    setManualServingUnit("g");
    setManualError(null);
    setManualBarcodeModalOpen(true);
  };

  const handleSaveManualBarcodeFood = async () => {
    if (!session?.user?.id || !unknownBarcode) return;
    const cleanName = manualName.trim().slice(0, 120);
    if (!cleanName) {
      setManualError("Please enter a food name.");
      return;
    }
    const cal = Number(manualCalories.replace(",", "."));
    const prot = Number((manualProtein || "0").replace(",", "."));
    const carb = Number((manualCarbs || "0").replace(",", "."));
    const fat = Number((manualFats || "0").replace(",", "."));
    const srv = Number((manualServingSize || "1").replace(",", "."));

    if (!Number.isFinite(cal) || cal < 0 || cal > 20000) {
      setManualError("Please enter valid calories.");
      return;
    }
    if (!Number.isFinite(prot) || prot < 0 || !Number.isFinite(carb) || carb < 0 || !Number.isFinite(fat) || fat < 0) {
      setManualError("Macros must be 0 or greater.");
      return;
    }

    const matchedSlot =
      activeMealSlots.find(
        (s) => s.id === selectedMealCategory || s.name === selectedMealCategory
      ) || activeMealSlots[0] || null;
    const dbMealType = matchedSlot
      ? capitalizeBaseCategory(matchedSlot.base_category)
      : "Snack";
    const slotId = matchedSlot && !matchedSlot.id.startsWith("default-") ? matchedSlot.id : null;
    const slotLabel = matchedSlot ? matchedSlot.name : dbMealType;

    setManualError(null);
    setIsSavingManual(true);
    try {
      const res = await insertDailyLog(session.user.id, {
        meal_type: dbMealType as "Breakfast" | "Lunch" | "Dinner" | "Snack",
        slot_id: slotId,
        slot_label: slotLabel,
        food_name: cleanName,
        barcode: unknownBarcode,
        calories: Math.round(cal),
        protein: Math.round(prot),
        carbs: Math.round(carb),
        fats: Math.round(fat),
        serving_size: Number.isFinite(srv) && srv > 0 ? srv : 1,
        serving_unit: manualServingUnit,
      });
      triggerHaptic("success");
      triggerSaveTick();
      setManualBarcodeModalOpen(false);
      setUnknownBarcode(null);
      if (res.queuedOffline) {
        setSearchNotice("Saved on device - waiting to sync");
      } else {
        setSearchNotice(null);
        useAppStore.getState().invalidateDateCache(getLocalDateString());
      }
      await fetchTodayLogs();
    } catch (err: unknown) {
      setManualError(sanitiseUserFacingError(err, "Could not save food log. Please try again."));
    } finally {
      setIsSavingManual(false);
    }
  };

  const selectedServingMacros = useMemo(() => {
    if (!selectedFood) return { calories: 0, protein: 0, carbs: 0, fats: 0 };
    if (selectedServing) {
      return {
        calories:
          selectedServing.calories != null ? Number(selectedServing.calories) : selectedFood.baseCalories || 0,
        protein:
          selectedServing.protein != null ? Number(selectedServing.protein) : selectedFood.baseProtein || 0,
        carbs:
          selectedServing.carbohydrate != null ? Number(selectedServing.carbohydrate) : selectedFood.baseCarbs || 0,
        fats: selectedServing.fat != null ? Number(selectedServing.fat) : selectedFood.baseFats || 0,
      };
    }
    return {
      calories: selectedFood.baseCalories,
      protein: selectedFood.baseProtein,
      carbs: selectedFood.baseCarbs,
      fats: selectedFood.baseFats,
    };
  }, [selectedFood, selectedServing]);

  const isRecipeSelected = Boolean(
    selectedFood?.isRecipe || selectedServing?.metric_serving_unit === "serving"
  );
  const parsedCustomAmount = parseFloat(customAmountInput.replace(",", ".")) || 0;
  const isCustomAmountActive = !isRecipeSelected && parsedCustomAmount > 0;
  const activeMeasureUnit: "g" | "ml" =
    selectedServing?.metric_serving_unit === "ml" || selectedFood?.baseUnit === "ml"
      ? "ml"
      : "g";

  const computedCalories = isCustomAmountActive && selectedFood
    ? Math.round(selectedFood.baseCalories * (parsedCustomAmount / Math.max(1, selectedFood.baseGrams || 100)))
    : Math.round(selectedServingMacros.calories * quantity);
  const computedProtein = isCustomAmountActive && selectedFood
    ? (selectedFood.baseProtein * (parsedCustomAmount / Math.max(1, selectedFood.baseGrams || 100))).toFixed(1)
    : (selectedServingMacros.protein * quantity).toFixed(1);
  const computedCarbs = isCustomAmountActive && selectedFood
    ? (selectedFood.baseCarbs * (parsedCustomAmount / Math.max(1, selectedFood.baseGrams || 100))).toFixed(1)
    : (selectedServingMacros.carbs * quantity).toFixed(1);
  const computedFats = isCustomAmountActive && selectedFood
    ? (selectedFood.baseFats * (parsedCustomAmount / Math.max(1, selectedFood.baseGrams || 100))).toFixed(1)
    : (selectedServingMacros.fats * quantity).toFixed(1);

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.background }}
      edges={isScannerActive ? ["bottom"] : []}
    >
      <View
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        {/* Top Header Bar */}
        <View style={[styles.headerBar, { paddingTop: insets.top + 8 }]}>
          {isScannerActive ? (
            <TouchableOpacity
              style={[
                styles.closeButton,
                {
                  backgroundColor: isDark
                    ? "rgba(15, 23, 42, 0.85)"
                    : "rgba(255, 255, 255, 0.92)",
                  borderColor: isDark
                    ? "rgba(255, 255, 255, 0.15)"
                    : "rgba(15, 23, 42, 0.12)",
                },
              ]}
              onPress={() => setIsScannerActive(false)}
              activeOpacity={0.7}
              accessibilityLabel="Close barcode scanner"
              accessibilityRole="button"
            >
              <Ionicons name="arrow-back" size={22} color={colors.text} />
            </TouchableOpacity>
          ) : (
            <View style={{ width: 96 }} />
          )}
          <AppText
            style={[
              styles.headerTitle,
              {
                color: isScannerActive ? "#ffffff" : colors.text,
                ...(isScannerActive
                  ? {
                      textShadowColor: "rgba(0, 0, 0, 0.65)",
                      textShadowOffset: { width: 0, height: 1 },
                      textShadowRadius: 4,
                    }
                  : {}),
              },
            ]}
          >
            {isScannerActive ? "SCAN BARCODE" : "ADD FOOD"}
          </AppText>
          {isScannerActive && permission?.granted ? (
            <TouchableOpacity
              onPress={() => setIsTorchOn((t) => !t)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={isTorchOn ? "Turn torch off" : "Turn torch on"}
              style={[
                styles.closeButton,
                {
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: isTorchOn ? colors.primary : "rgba(0, 0, 0, 0.6)",
                  borderColor: isTorchOn ? colors.primary : "rgba(255, 255, 255, 0.28)",
                },
              ]}
            >
              <Ionicons
                name={isTorchOn ? "flash" : "flash-outline"}
                size={20}
                color={isTorchOn ? colors.onPrimary : "#ffffff"}
              />
            </TouchableOpacity>
          ) : isScannerActive || !showFixMyMeal ? (
            <View style={{ width: 40 }} />
          ) : (
            <TouchableOpacity
              onPress={() => router.push("/fix-meal" as any)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Fix My Meal"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 10,
                minHeight: 32,
                borderRadius: 16,
                backgroundColor: colors.primarySoft,
                borderWidth: 1,
                borderColor: colors.primaryBorder,
              }}
            >
              <RefreshCw size={13} color={colors.primaryText} />
              <AppText
                numberOfLines={1}
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  color: colors.primaryText,
                }}
              >
                Fix My Meal
              </AppText>
            </TouchableOpacity>
          )}
        </View>

        {/* STATE 1: CAMERA STATE - Takes up full screen, hides targets & quick select categories */}
        {isScannerActive ? (
          <View
            style={[
              styles.fullCameraContainer,
              { paddingTop: insets.top + 60 },
            ]}
          >
            {permission?.granted ? (
              <>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  enableTorch={isTorchOn}
                  onBarcodeScanned={
                    isScannerActive ? handleBarcodeScanned : undefined
                  }
                  barcodeScannerSettings={{
                    barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "code128", "qr"],
                  }}
                />
                <View pointerEvents="none" style={styles.viewfinderOverlay}>
                  <View style={styles.boundingFrame}>
                    <View style={[styles.corner, styles.cornerTL, { borderColor: colors.primary }]} />
                    <View style={[styles.corner, styles.cornerTR, { borderColor: colors.primary }]} />
                    <View style={[styles.corner, styles.cornerBL, { borderColor: colors.primary }]} />
                    <View style={[styles.corner, styles.cornerBR, { borderColor: colors.primary }]} />
                    <View style={[styles.scanLaser, { backgroundColor: colors.primary, shadowColor: colors.primary }]} />
                  </View>
                  <AppText
                    style={[
                      styles.scanHint,
                      {
                        backgroundColor: isDark
                          ? "rgba(15, 23, 42, 0.85)"
                          : "rgba(255, 255, 255, 0.92)",
                        color: colors.text,
                      },
                    ]}
                  >
                    Align barcode within the frame
                  </AppText>
                </View>
              </>
            ) : (
              <View
                style={[
                  styles.permissionFallback,
                  { backgroundColor: colors.background },
                ]}
              >
                <Ionicons name="camera-outline" size={54} color={colors.primary} />
                <AppText style={[styles.permissionTitle, { color: colors.text }]}>
                  Camera Access Required
                </AppText>
                <AppText
                  style={[
                    styles.permissionText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Camera permission is needed to scan food barcodes directly.
                </AppText>
                <TouchableOpacity
                  style={[
                    styles.permissionButton,
                    { backgroundColor: colors.primary },
                  ]}
                  onPress={() => {
                    suppressLockForPicker();
                    setIsIntentionalBackground(true);
                    void requestPermission();
                  }}
                  activeOpacity={0.8}
                >
                  <AppText style={[styles.permissionButtonText, { color: colors.onPrimary }]}>
                    Grant Permission
                  </AppText>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : (
          /* STATE 2 & 3: NON-CAMERA (Search Bar + Dropdown or Targets/Quick Select) */
          <View style={[styles.mainLayout, { paddingTop: insets.top + 64 }]}>
            {/* Search Bar Section */}
            <View style={styles.searchSection}>
              <View style={styles.searchRow}>
                <View style={[styles.searchBarContainer, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}>
                  <Ionicons
                    name="search"
                    size={20}
                    color={colors.textMuted}
                    style={{ marginRight: 10 }}
                  />
                  <TextInput
                    style={[styles.searchInput, { color: colors.text }]}
                    placeholder={
                      sourceTab === "foods"
                        ? "Search food name or brand..."
                        : sourceTab === "recipes"
                        ? "Filter MacroStack recipes..."
                        : "Filter saved & custom recipes..."
                    }
                    placeholderTextColor={colors.textMuted}
                    value={searchQuery}
                    onChangeText={handleSearchChange}
                    onSubmitEditing={sourceTab === "foods" ? handleManualSearch : undefined}
                    returnKeyType="search"
                    autoCorrect={false}
                    maxLength={100}
                  />
                  {isSearching && !isOffline && searchQuery.trim().length >= 2 && sourceTab === "foods" ? (
                    <ActivityIndicator
                      size="small"
                      color={colors.primary}
                      style={{ marginLeft: 6 }}
                    />
                  ) : searchQuery.length > 0 ? (
                    <TouchableOpacity
                      onPress={() => handleSearchChange("")}
                      hitSlop={8}
                    >
                      <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                {sourceTab === "foods" && (
                  <TouchableOpacity
                    disabled={isOffline}
                    style={[
                      styles.scanBarcodeButton,
                      { backgroundColor: isOffline ? colors.surfaceSubtle : colors.primary, shadowColor: colors.primary },
                      isOffline && { borderWidth: 1, borderColor: colors.borderSubtle, opacity: 0.55 },
                    ]}
                    onPress={() => {
                      if (isOffline) return;
                      if (!permission?.granted) {
                        suppressLockForPicker();
                        setIsIntentionalBackground(true);
                        void requestPermission();
                      }
                      setIsScannerActive(true);
                    }}
                    activeOpacity={0.8}
                    accessibilityLabel="Scan barcode"
                    accessibilityState={{ disabled: isOffline }}
                  >
                    <Ionicons
                      name="barcode-outline"
                      size={24}
                      color={isOffline ? colors.textMuted : colors.onPrimary}
                    />
                  </TouchableOpacity>
                )}
              </View>

              {/* 3-Source Switcher: Foods & Barcode | Recipes | Saved & Custom */}
              <View
                style={{
                  flexDirection: "row",
                  marginTop: 10,
                  padding: 4,
                  borderRadius: 12,
                  borderWidth: 1,
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  gap: 4,
                }}
              >
                {(
                  [
                    { key: "foods", label: "Foods & Barcode" },
                    { key: "recipes", label: "Recipes" },
                    { key: "saved", label: "Saved & Custom" },
                  ] as const
                ).map((tab) => {
                  const active = sourceTab === tab.key;
                  return (
                    <TouchableOpacity
                      key={tab.key}
                      onPress={() => setSourceTab(tab.key)}
                      activeOpacity={0.8}
                      style={{
                        flex: 1,
                        paddingVertical: 8,
                        paddingHorizontal: 6,
                        borderRadius: 9,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: active ? colors.primary : "transparent",
                      }}
                    >
                      <AppText
                        numberOfLines={1}
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          color: active ? colors.onPrimary : colors.textSecondary,
                        }}
                      >
                        {tab.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Pending Offline Sync Pill */}
            <View style={{ marginHorizontal: 20, marginTop: 10 }}>
              <PendingSyncPill userId={session?.user?.id} />
            </View>

            {/* Offline Notice for Food Search & Barcode */}
            {sourceTab === "foods" && isOffline && !isSheetOpen ? (
              <View style={{ marginHorizontal: 20, marginTop: 12 }}>
                <OfflineNoticeBanner
                  title="You're offline"
                  message="Connect to the internet to search foods or scan barcodes. Today's logs remain readable below."
                />
              </View>
            ) : null}

            {/* Inline Food Search Notice */}
            {sourceTab === "foods" && (!isOffline || Boolean(searchNotice)) && searchNotice && !isSheetOpen ? (
              <View
                style={{
                  marginHorizontal: 20,
                  marginTop: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  borderRadius: 12,
                  borderWidth: 1,
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  gap: 10,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Ionicons name="information-circle-outline" size={18} color={colors.primaryText} />
                  <AppText style={{ flex: 1, fontSize: 13, lineHeight: 18, color: colors.textSecondary }}>
                    {searchNotice}
                  </AppText>
                </View>
                {unknownBarcode && !isOffline ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <TouchableOpacity
                      onPress={handleOpenManualBarcodeEntry}
                      activeOpacity={0.85}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: colors.primary,
                      }}
                    >
                      <AppText style={{ fontSize: 12.5, fontWeight: "700", color: colors.onPrimary }}>
                        Enter Nutrition Manually
                      </AppText>
                    </TouchableOpacity>
                    {hasFeature("smart_label_scanner") ? (
                      <TouchableOpacity
                        onPress={() => router.push("/recipe/import-ocr" as any)}
                        activeOpacity={0.85}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: colors.primaryBorder,
                          backgroundColor: colors.primarySoft,
                        }}
                      >
                        <AppText style={{ fontSize: 12.5, fontWeight: "700", color: colors.primaryText }}>
                          Scan Nutrition Label
                        </AppText>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* STEP 3: SOURCE RESULTS (Recipes / Saved & Custom / Food Search) */}
            {sourceTab !== "foods" && !isSheetOpen ? (
              <View style={styles.resultsContainer}>
                <View style={styles.resultsHeaderRow}>
                  <AppText style={[styles.resultsHeaderText, { color: colors.textSecondary }]}>
                    {sourceTab === "recipes" ? "MACROSTACK RECIPES" : "SAVED & CUSTOM RECIPES"}
                  </AppText>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    {sourceTab === "saved" && (
                      <TouchableOpacity
                        onPress={() => router.push("/recipe/create" as any)}
                        activeOpacity={0.75}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 999,
                          backgroundColor: colors.primarySoft,
                          borderWidth: 1,
                          borderColor: colors.primaryBorder,
                        }}
                      >
                        <Ionicons name="add" size={14} color={colors.primaryText} />
                        <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.primaryText }}>
                          Create Recipe
                        </AppText>
                      </TouchableOpacity>
                    )}
                    <AppText style={[styles.resultsCountBadge, { color: colors.primaryText }]}>
                      {filteredSourceRecipes.length} available
                    </AppText>
                  </View>
                </View>

                {isLoadingRecipes ? (
                  <View style={{ paddingVertical: 40, alignItems: "center" }}>
                    <ActivityIndicator size="small" color={colors.primary} />
                  </View>
                ) : filteredSourceRecipes.length === 0 ? (
                  <View style={{ paddingVertical: 36, alignItems: "center", paddingHorizontal: 24 }}>
                    <AppText style={{ fontSize: 14, fontWeight: "700", color: colors.text, textAlign: "center" }}>
                      {sourceTab === "saved" ? "No saved or custom recipes yet" : "No matching recipes found"}
                    </AppText>
                    <AppText style={{ fontSize: 12, color: colors.textSecondary, textAlign: "center", marginTop: 4 }}>
                      {sourceTab === "saved"
                        ? "Bookmark favourites or build your own custom recipe."
                        : "Try a different search term or adjust your dietary filters."}
                    </AppText>
                    {sourceTab === "saved" && (
                      <TouchableOpacity
                        onPress={() => router.push("/recipe/create" as any)}
                        activeOpacity={0.8}
                        style={{
                          marginTop: 14,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingHorizontal: 16,
                          paddingVertical: 10,
                          borderRadius: 12,
                          backgroundColor: colors.primary,
                        }}
                      >
                        <Ionicons name="add" size={16} color={colors.onPrimary} />
                        <AppText style={{ fontSize: 13, fontWeight: "700", color: colors.onPrimary }}>
                          Create Recipe
                        </AppText>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <FlatList
                    data={filteredSourceRecipes}
                    keyExtractor={(item) => String(item.id)}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={true}
                    contentContainerStyle={styles.resultsListContent}
                    renderItem={({ item }) => {
                      const macros = getMacrosPerServing(item);
                      const img =
                        item.image_url ||
                        (Array.isArray(item.images) && item.images.length > 0 ? item.images[0] : null);
                      return (
                        <TouchableOpacity
                          style={[styles.resultItemRow, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                          onPress={() => handleSelectRecipeToLog(item)}
                          activeOpacity={0.7}
                        >
                          {img ? (
                            <Image
                              source={{ uri: img }}
                              style={[styles.resultItemThumb, { backgroundColor: colors.surfaceSubtle }]}
                              contentFit="cover"
                              cachePolicy="memory-disk"
                            />
                          ) : (
                            <View style={[styles.resultItemIconFallback, { backgroundColor: colors.surfaceSubtle }]}>
                              <Ionicons name="restaurant-outline" size={18} color={colors.primary} />
                            </View>
                          )}
                          <View style={styles.resultItemDetails}>
                            <AppText style={[styles.resultItemTitle, { color: colors.text }]} numberOfLines={1}>
                              {item.title || item.name || "Untitled Meal"}
                            </AppText>
                            <AppText style={[styles.resultItemSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                              {macros.calories} kcal · {macros.protein}g P · {macros.carbs}g C · {macros.fats}g F
                            </AppText>
                          </View>
                          <Ionicons name="add-circle-outline" size={20} color={colors.primaryText} />
                        </TouchableOpacity>
                      );
                    }}
                  />
                )}
              </View>
            ) : searchResults.length > 0 && !isSheetOpen ? (
              <View style={styles.resultsContainer}>
                <View style={styles.resultsHeaderRow}>
                  <Text style={[styles.resultsHeaderText, { color: colors.textSecondary }]}>
                    FOOD SEARCH RESULTS
                  </Text>
                  <Text style={[styles.resultsCountBadge, { color: colors.primaryText }]}>
                    {searchResults.length} found
                  </Text>
                </View>

                <FlatList
                  data={searchResults}
                  keyExtractor={(item, index) => item.food_id || String(index)}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={true}
                  contentContainerStyle={styles.resultsListContent}
                  renderItem={({ item }) => {
                    const parsed = parseNutritionFromDescription(
                      item.food_description,
                    );
                    return (
                      <TouchableOpacity
                        style={[styles.resultItemRow, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() => handleSelectSearchResult(item)}
                        activeOpacity={0.7}
                      >
                        {item.image_url ? (
                          <Image
                            source={{ uri: item.image_url }}
                            style={[styles.resultItemThumb, { backgroundColor: colors.surfaceSubtle }]}
                            contentFit="cover"
                            transition={200}
                          />
                        ) : (
                          <View style={[styles.resultItemIconFallback, { backgroundColor: colors.surfaceSubtle }]}>
                            <Ionicons
                              name="restaurant-outline"
                              size={18}
                              color={colors.primaryText}
                            />
                          </View>
                        )}

                        <View style={styles.resultItemDetails}>
                          <Text
                            style={[styles.resultItemTitle, { color: colors.text }]}
                            numberOfLines={1}
                          >
                            {item.food_name}
                          </Text>
                          <Text
                            style={[styles.resultItemSubtitle, { color: colors.textSecondary, fontVariant: ["tabular-nums"] }]}
                            numberOfLines={1}
                          >
                            {item.brand_name ? `${item.brand_name} • ` : ""}
                            {parsed.hasCalories
                              ? `${parsed.calories} kcal`
                              : "Nutritional info"}
                            {parsed.protein > 0
                              ? ` • ${parsed.protein}g P`
                              : ""}
                            {` • per ${parsed.grams || 100}${parsed.unit}`}
                          </Text>
                        </View>

                        <Ionicons
                          name="chevron-forward"
                          size={18}
                          color={colors.textMuted}
                        />
                      </TouchableOpacity>
                    );
                  }}
                />
              </View>
            ) : (
              /* DEFAULT STATE: Daily Targets & Quick Select Categories */
              <ScrollView
                ref={mainScrollRef}
                contentContainerStyle={styles.defaultContentContainer}
                showsVerticalScrollIndicator={false}
              >
                {/* Daily Macro Progress Section */}
                <View style={[styles.macroProgressContainer, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                  <View style={styles.macroHeaderRow}>
                    <Text style={[styles.macroSectionTitle, { color: colors.textSecondary }]}>DAILY TARGETS</Text>
                    <Text style={[styles.macroCaloriesBadge, { color: colors.text }]}>
                      {dailyConsumed.calories} / {targets.calories} kcal
                    </Text>
                  </View>

                  {/* Progress Bar (Calories) */}
                  <View style={[styles.progressBarTrack, { backgroundColor: colors.surfaceSubtle }]}>
                    <View
                      style={[
                        styles.progressBarFill,
                        {
                          width: `${Math.min(
                            100,
                            Math.round(
                              (dailyConsumed.calories /
                                (targets.calories || 1)) *
                                100,
                            ),
                          )}%`,
                          backgroundColor: colors.primary,
                        },
                      ]}
                    />
                  </View>

                  {/* Specific Macro Breakdown Progress */}
                  <View style={styles.macroPillRow}>
                    <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, borderWidth: 1 }]}>
                      <View
                        style={[
                          styles.macroDot,
                          { backgroundColor: "#f87171" },
                        ]}
                      />
                      <Text style={[styles.macroPillLabel, { color: colors.textSecondary }]}>P:</Text>
                      <Text style={[styles.macroPillValue, { color: colors.text }]}>
                        {Math.round(dailyConsumed.protein)}/{targets.protein}g
                      </Text>
                    </View>
                    <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, borderWidth: 1 }]}>
                      <View
                        style={[
                          styles.macroDot,
                          { backgroundColor: "#38bdf8" },
                        ]}
                      />
                      <Text style={[styles.macroPillLabel, { color: colors.textSecondary }]}>C:</Text>
                      <Text style={[styles.macroPillValue, { color: colors.text }]}>
                        {Math.round(dailyConsumed.carbs)}/{targets.carbs}g
                      </Text>
                    </View>
                    <View style={[styles.macroPill, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, borderWidth: 1 }]}>
                      <View
                        style={[
                          styles.macroDot,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                      <Text style={[styles.macroPillLabel, { color: colors.textSecondary }]}>F:</Text>
                      <Text style={[styles.macroPillValue, { color: colors.text }]}>
                        {Math.round(dailyConsumed.fats)}/{targets.fats}g
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Today's Meals */}
                <View style={styles.breakdownSection}>
                  <View style={styles.breakdownSectionHeader}>
                    <Text style={[styles.macroSectionTitle, { color: colors.textSecondary }]}>
                      TODAY&apos;S MEALS
                    </Text>
                    <Text style={[styles.breakdownCountText, { color: colors.textMuted }]}>
                      {todayLogs.length} {todayLogs.length === 1 ? "item" : "items"}
                    </Text>
                  </View>

                  {activeMealSlots.map((slot, slotIdx) => {
                    const cat = capitalizeBaseCategory(slot.base_category);
                    const isPrimaryForCat = activeMealSlots.findIndex((s) => capitalizeBaseCategory(s.base_category) === cat) === slotIdx;
                    const groupItems = todayLogs.filter((it) =>
                      it.slot_id ? it.slot_id === slot.id : isPrimaryForCat && it.meal_type === cat
                    );
                    const subtotals = groupItems.reduce(
                      (acc, it) => ({
                        calories: acc.calories + (Number(it.calories) || 0),
                        protein: acc.protein + (Number(it.protein) || 0),
                        carbs: acc.carbs + (Number(it.carbs) || 0),
                        fats: acc.fats + (Number(it.fats) || 0),
                      }),
                      { calories: 0, protein: 0, carbs: 0, fats: 0 }
                    );
                    const accent = cat === "Breakfast" ? "#f59e0b" : cat === "Lunch" ? "#38bdf8" : cat === "Dinner" ? colors.primary : "#ec4899";

                    return (
                      <View
                        key={slot.id}
                        style={[styles.breakdownCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      >
                        <View style={styles.breakdownCardHeader}>
                          <View style={styles.breakdownTitleRow}>
                            <View style={[styles.breakdownAccentDot, { backgroundColor: accent }]} />
                            <Text style={[styles.breakdownMealTitle, { color: colors.text }]}>{slot.name}</Text>
                            <View style={[styles.breakdownCountBadge, { backgroundColor: colors.surfaceSubtle }]}>
                              <Text style={[styles.breakdownCountBadgeText, { color: colors.textSecondary }]}>{groupItems.length}</Text>
                            </View>
                          </View>
                          <Text style={[styles.breakdownSubtotalCal, { color: colors.primaryText }]}>
                            {Math.round(subtotals.calories)} kcal
                          </Text>
                        </View>
                        <Text style={[styles.breakdownSubtotalMacros, { color: colors.textSecondary }]}>
                          {Number(subtotals.protein.toFixed(1))}g Pro · {Number(subtotals.carbs.toFixed(1))}g Carb · {Number(subtotals.fats.toFixed(1))}g Fat
                        </Text>
                        {groupItems.length === 0 ? (
                          <Text style={[styles.breakdownEmptyText, { color: colors.textMuted }]}>No items logged</Text>
                        ) : (
                          <View style={[styles.breakdownItemsList, { borderTopColor: colors.borderSubtle }]}>
                            {groupItems.map((item, idx) => {
                              const portionText = formatLoggedPortion(item);
                              return (
                                <TouchableOpacity
                                  key={item.id}
                                  activeOpacity={0.75}
                                  onPress={() => setEditingLogItem(item as unknown as DailyLog)}
                                  style={[styles.breakdownItemRow, idx > 0 && { borderTopWidth: 1, borderTopColor: colors.borderSubtle }]}
                                >
                                  <View style={styles.breakdownItemInfo}>
                                    <Text style={[styles.breakdownItemName, { color: colors.text }]} numberOfLines={1}>{item.food_name}</Text>
                                    <Text style={[styles.breakdownItemMeta, { color: colors.textSecondary }]}>
                                      {portionText} · {Math.round(Number(item.calories) || 0)} kcal · {Number((Number(item.protein) || 0).toFixed(1))}g Pro · {Number((Number(item.carbs) || 0).toFixed(1))}g Carb · {Number((Number(item.fats) || 0).toFixed(1))}g Fat
                                    </Text>
                                  </View>
                                  <TouchableOpacity
                                    onPress={() => handleDeleteTap(item)}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    style={[
                                      styles.breakdownDeleteBtn,
                                      { backgroundColor: colors.destructiveBg, width: 32 },
                                    ]}
                                    accessibilityLabel={`Delete ${item.food_name}`}
                                  >
                                    <Trash2 size={15} color={colors.destructive} />
                                  </TouchableOpacity>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    );
                  })}

                  {(() => {
                    const matchedIds = new Set<string>();
                    activeMealSlots.forEach((slot, slotIdx) => {
                      const cat = capitalizeBaseCategory(slot.base_category);
                      const isPrimaryForCat =
                        activeMealSlots.findIndex(
                          (s) => capitalizeBaseCategory(s.base_category) === cat
                        ) === slotIdx;
                      todayLogs.forEach((it) => {
                        if (it.slot_id ? it.slot_id === slot.id : isPrimaryForCat && it.meal_type === cat) {
                          matchedIds.add(it.id);
                        }
                      });
                    });
                    const orphanedLogs = todayLogs.filter((it) => !matchedIds.has(it.id));
                    if (orphanedLogs.length === 0) return null;
                    const subtotals = orphanedLogs.reduce(
                      (acc, it) => ({
                        calories: acc.calories + (Number(it.calories) || 0),
                        protein: acc.protein + (Number(it.protein) || 0),
                        carbs: acc.carbs + (Number(it.carbs) || 0),
                        fats: acc.fats + (Number(it.fats) || 0),
                      }),
                      { calories: 0, protein: 0, carbs: 0, fats: 0 }
                    );
                    return (
                      <View
                        key="__removed_slot__"
                        style={[styles.breakdownCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      >
                        <View style={styles.breakdownCardHeader}>
                          <View style={styles.breakdownTitleRow}>
                            <View style={[styles.breakdownAccentDot, { backgroundColor: colors.textMuted }]} />
                            <Text style={[styles.breakdownMealTitle, { color: colors.text }]}>Removed slot</Text>
                            <View style={[styles.breakdownCountBadge, { backgroundColor: colors.surfaceSubtle }]}>
                              <Text style={[styles.breakdownCountBadgeText, { color: colors.textSecondary }]}>
                                {orphanedLogs.length}
                              </Text>
                            </View>
                          </View>
                          <Text style={[styles.breakdownSubtotalCal, { color: colors.primaryText }]}>
                            {Math.round(subtotals.calories)} kcal
                          </Text>
                        </View>
                        <Text style={[styles.breakdownSubtotalMacros, { color: colors.textSecondary }]}>
                          {Number(subtotals.protein.toFixed(1))}g Pro · {Number(subtotals.carbs.toFixed(1))}g Carb · {Number(subtotals.fats.toFixed(1))}g Fat
                        </Text>
                        <View style={[styles.breakdownItemsList, { borderTopColor: colors.borderSubtle }]}>
                          {orphanedLogs.map((item, idx) => {
                            const portionText = formatLoggedPortion(item);
                            return (
                              <View
                                key={item.id}
                                style={[styles.breakdownItemRow, idx > 0 && { borderTopWidth: 1, borderTopColor: colors.borderSubtle }]}
                              >
                                <View style={styles.breakdownItemInfo}>
                                  <Text style={[styles.breakdownItemName, { color: colors.text }]} numberOfLines={1}>
                                    {item.food_name}
                                  </Text>
                                  <Text style={[styles.breakdownItemMeta, { color: colors.textSecondary }]}>
                                    {portionText} · {Math.round(Number(item.calories) || 0)} kcal · {Number((Number(item.protein) || 0).toFixed(1))}g Pro · {Number((Number(item.carbs) || 0).toFixed(1))}g Carb · {Number((Number(item.fats) || 0).toFixed(1))}g Fat
                                  </Text>
                                </View>
                                <TouchableOpacity
                                  onPress={() => handleDeleteTap(item)}
                                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                  style={[
                                    styles.breakdownDeleteBtn,
                                    { backgroundColor: colors.destructiveBg, width: 32 },
                                  ]}
                                  accessibilityLabel={`Delete ${item.food_name}`}
                                >
                                  <Trash2 size={15} color={colors.destructive} />
                                </TouchableOpacity>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })()}
                </View>
              </ScrollView>
            )}
          </View>
        )}

        {/* Non-Draggable Food / Recipe Configuration Modal */}
        <Modal
          visible={isSheetOpen && Boolean(selectedFood)}
          transparent
          animationType="fade"
          onRequestClose={handleCloseSheet}
        >
          <View style={styles.foodModalBackdrop}>
            <View
              style={[
                styles.foodModalCard,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.cardBorder,
                  maxHeight: "88%",
                },
              ]}
            >
              {selectedFood && (
                <ScrollView
                  contentContainerStyle={styles.sheetContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.sheetHeader}>
                    {selectedFood.imageUrl ? (
                      <Image
                        source={{ uri: selectedFood.imageUrl }}
                        style={[styles.sheetFoodImage, { backgroundColor: colors.surfaceSubtle }]}
                        contentFit="cover"
                        transition={200}
                      />
                    ) : (
                      <View style={[styles.sheetPlaceholderIcon, { backgroundColor: colors.surfaceSubtle }]}>
                        <Ionicons
                          name="restaurant-outline"
                          size={24}
                          color={colors.primaryText}
                        />
                      </View>
                    )}
                    <View style={styles.sheetHeaderDetails}>
                      <Text style={[styles.sheetFoodTitle, { color: colors.text }]} numberOfLines={2}>
                        {selectedFood.name}
                      </Text>
                      <Text style={[styles.sheetFoodSubtitle, { color: colors.textSecondary }]}>
                        {selectedFood.isRecipe || selectedServing?.metric_serving_unit === "serving"
                          ? `Baseline: ${selectedFood.baseCalories} kcal per serving`
                          : `Baseline: ${selectedFood.baseCalories} kcal per ${formatMetricAmount(selectedFood.baseGrams)}${selectedServing?.metric_serving_unit || selectedFood.baseUnit || "g"}`}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={handleCloseSheet}
                      accessibilityLabel="Close food configuration"
                      style={[styles.sheetCloseBtn, { backgroundColor: colors.surfaceSubtle }]}
                    >
                      <Ionicons name="close" size={20} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  {/* Inline Serving Size Options & Quantity Stepper */}
                  <View style={[styles.portionBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.portionLabel, { color: colors.textSecondary }]}>SERVING SIZE</Text>

                    <View style={styles.inlineServingsList}>
                      {(selectedFood.availableServings && selectedFood.availableServings.length > 0
                        ? selectedFood.availableServings
                        : selectedServing
                          ? [selectedServing]
                          : [
                              {
                                serving_id: "default",
                                serving_description: `${selectedFood.baseGrams || 100}${selectedFood.baseUnit || "g"}`,
                                metric_serving_amount: selectedFood.baseGrams || 100,
                                metric_serving_unit: selectedFood.baseUnit || "g",
                                calories: selectedFood.baseCalories,
                                protein: selectedFood.baseProtein,
                                carbohydrate: selectedFood.baseCarbs,
                                fat: selectedFood.baseFats,
                              },
                            ]
                      ).map((srv, idx) => {
                        const isSelected =
                          !isCustomAmountActive &&
                          (selectedServing?.serving_id === srv.serving_id ||
                            (!selectedServing && idx === 0) ||
                            (selectedServing?.serving_description === srv.serving_description &&
                              selectedServing?.calories === srv.calories));
                        const unitLabel = srv.metric_serving_unit || selectedFood.baseUnit || "g";
                        const rawLabel =
                          srv.serving_description ||
                          srv.measurement_description ||
                          `${formatMetricAmount(srv.metric_serving_amount || 100)}${unitLabel}`;
                        const sanitisedLabel = sanitiseUkServingLabel(
                          rawLabel,
                          srv.metric_serving_amount || selectedFood.baseGrams || 100,
                          unitLabel
                        );
                        const label = formatMetricAmount(sanitisedLabel);
                        const srvCals = Math.round(Number(srv.calories) || 0);
                        const srvProt = Number(srv.protein) || 0;

                        return (
                          <TouchableOpacity
                            key={srv.serving_id || `srv-opt-${idx}`}
                            style={[
                              styles.inlineServingRow,
                              {
                                backgroundColor: isSelected ? colors.primarySoft : colors.card,
                                borderColor: isSelected ? colors.primary : colors.cardBorder,
                              },
                            ]}
                            onPress={() => {
                              setSelectedServing(srv);
                              setCustomAmountInput("");
                              setQuantity(1);
                              triggerHaptic("selection");
                            }}
                            activeOpacity={0.75}
                          >
                            <View style={{ flex: 1 }}>
                              <Text
                                style={[
                                  styles.servingPickerOptionTitle,
                                  { color: isSelected ? colors.primaryText : colors.text },
                                ]}
                                numberOfLines={1}
                              >
                                {label}
                              </Text>
                              <Text
                                style={[
                                  styles.servingPickerOptionMeta,
                                  { color: colors.textSecondary },
                                ]}
                              >
                                {srvCals} kcal · {srvProt}g P
                              </Text>
                            </View>
                            {isSelected ? <Check size={16} color={colors.primaryText} /> : null}
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                  {/* Quantity Input / Stepper */}
                  <View style={[styles.quantityRow, { borderTopColor: colors.borderSubtle }]}>
                    <Text style={[styles.quantityLabel, { color: colors.textSecondary }]}>Quantity</Text>
                    <View style={[styles.portionStepper, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                      <TouchableOpacity
                        style={[styles.portionStepBtn, { backgroundColor: colors.surfaceSubtle }]}
                        onPress={() => {
                          setCustomAmountInput("");
                          setQuantity((q) =>
                            Math.max(
                              0.25,
                              Math.round((q - (q > 1 ? 1 : 0.25)) * 100) / 100,
                            ),
                          );
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="remove" size={20} color={colors.text} />
                      </TouchableOpacity>

                      <View style={styles.portionDisplay}>
                        <TextInput
                          style={[styles.quantityInput, { color: colors.text }]}
                          keyboardType="decimal-pad"
                          value={String(quantity)}
                          maxLength={5}
                          onChangeText={(txt) => {
                            setCustomAmountInput("");
                            const val = parseFloat(txt);
                            if (!isNaN(val) && val >= 0) {
                              setQuantity(val);
                            } else if (txt === "" || txt === ".") {
                              setQuantity(0);
                            }
                          }}
                          selectTextOnFocus
                        />
                        <Text style={[styles.portionUnit, { color: colors.textMuted }]}>
                          {quantity === 1 ? "serving" : "servings"}
                        </Text>
                      </View>

                      <TouchableOpacity
                        style={[styles.portionStepBtn, { backgroundColor: colors.surfaceSubtle }]}
                        onPress={() => {
                          setCustomAmountInput("");
                          setQuantity(
                            (q) =>
                              Math.round((q + (q >= 1 ? 1 : 0.25)) * 100) / 100,
                          );
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="add" size={20} color={colors.text} />
                      </TouchableOpacity>
                    </View>
                  </View>

                  {!isRecipeSelected && (
                    <View style={[styles.quantityRow, { borderTopColor: colors.borderSubtle }]}>
                      <Text style={[styles.quantityLabel, { color: colors.textSecondary }]}>
                        Custom ({activeMeasureUnit})
                      </Text>
                      <View
                        style={[
                          styles.customAmountWrap,
                          {
                            backgroundColor: colors.card,
                            borderColor: isCustomAmountActive ? colors.primary : colors.cardBorder,
                          },
                        ]}
                      >
                        <TextInput
                          style={[styles.customAmountInput, { color: colors.text }]}
                          keyboardType="decimal-pad"
                          value={customAmountInput}
                          onChangeText={(txt) => {
                            setCustomAmountInput(txt.replace(/[^0-9.,]/g, ""));
                          }}
                          placeholder={`e.g. ${activeMeasureUnit === "ml" ? "250" : "150"}`}
                          placeholderTextColor={colors.textMuted}
                          maxLength={5}
                          selectTextOnFocus
                        />
                        <Text style={[styles.customAmountUnit, { color: colors.textSecondary }]}>
                          {activeMeasureUnit}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>

                {sheetError ? (
                  <View
                    style={[
                      styles.sheetErrorBox,
                      { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
                    ]}
                  >
                    <Ionicons name="alert-circle" size={16} color={colors.destructive} />
                    <Text style={[styles.sheetErrorText, { color: colors.destructive }]}>
                      {sheetError}
                    </Text>
                  </View>
                ) : null}

                {/* Dynamic Macro Preview */}
                <View style={styles.macroPreviewGrid}>
                  <View style={[styles.macroPreviewCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.macroPreviewVal, { color: colors.text }]}>
                      {computedCalories}
                    </Text>
                    <Text style={[styles.macroPreviewLabel, { color: colors.textSecondary }]}>CALORIES</Text>
                  </View>
                  <View style={[styles.macroPreviewCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Text
                      style={[styles.macroPreviewVal, { color: "#ef4444" }]}
                    >
                      {computedProtein}g
                    </Text>
                    <Text style={[styles.macroPreviewLabel, { color: colors.textSecondary }]}>PROTEIN</Text>
                  </View>
                  <View style={[styles.macroPreviewCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Text
                      style={[styles.macroPreviewVal, { color: "#0ea5e9" }]}
                    >
                      {computedCarbs}g
                    </Text>
                    <Text style={[styles.macroPreviewLabel, { color: colors.textSecondary }]}>CARBS</Text>
                  </View>
                  <View style={[styles.macroPreviewCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                    <Text
                      style={[styles.macroPreviewVal, { color: colors.primaryText }]}
                    >
                      {computedFats}g
                    </Text>
                    <Text style={[styles.macroPreviewLabel, { color: colors.textSecondary }]}>FATS</Text>
                  </View>
                </View>

                {/* Meal Selection Direct Action Buttons */}
                <AppText style={[styles.sheetPrompt, { color: colors.textSecondary }]}>
                  Select Meal to Confirm &amp; Save
                </AppText>
                <View style={styles.sheetMealGrid}>
                  {activeMealSlots.map((slot) => {
                    const catLabel = capitalizeBaseCategory(slot.base_category);
                    const isPreselected =
                      selectedMealCategory === slot.name ||
                      selectedMealCategory === catLabel ||
                      (selectedMealCategory === "Snacks" && catLabel === "Snack");
                    return (
                      <TouchableOpacity
                        key={slot.id}
                        style={[
                          styles.sheetMealButton,
                          {
                            backgroundColor: isPreselected
                              ? colors.primary
                              : colors.surfaceSubtle,
                            borderColor: isPreselected
                              ? colors.primary
                              : colors.cardBorder,
                          },
                        ]}
                        onPress={() => handleSaveToMeal(slot)}
                        disabled={isSaving}
                        activeOpacity={0.8}
                      >
                        {isSaving ? (
                          <ActivityIndicator size="small" color={isPreselected ? colors.onPrimary : colors.text} />
                        ) : (
                          <AppText
                            style={[
                              styles.sheetMealButtonText,
                              {
                                color: isPreselected ? colors.onPrimary : colors.text,
                              },
                              isPreselected &&
                                styles.sheetMealButtonTextHighlighted,
                            ]}
                          >
                            {slot.name}
                          </AppText>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TouchableOpacity
                  onPress={handleCloseSheet}
                  activeOpacity={0.75}
                  style={[styles.backToSearchBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                >
                  <Text style={[styles.backToSearchBtnText, { color: colors.textSecondary }]}>
                    Back to Search
                  </Text>
                </TouchableOpacity>
              </ScrollView>
              )}
            </View>
          </View>
        </Modal>

        {/* Private Manual Barcode Entry Sheet */}
        <BottomSheetModal
          visible={manualBarcodeModalOpen}
          onClose={() => setManualBarcodeModalOpen(false)}
        >
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              borderWidth: 1,
              borderColor: colors.cardBorder,
              padding: 20,
              paddingBottom: Math.max(insets.bottom, 16) + 12,
              gap: 12,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>
                <AppText style={{ fontSize: 16, fontWeight: "800", color: colors.text }}>
                  Enter Nutrition Manually
                </AppText>
                {unknownBarcode ? (
                  <AppText style={{ fontSize: 12, color: colors.textMuted, fontVariant: ["tabular-nums"], marginTop: 2 }}>
                    Barcode: {unknownBarcode} (private to your diary)
                  </AppText>
                ) : null}
              </View>
              <TouchableOpacity onPress={() => setManualBarcodeModalOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            {manualError ? <AppText style={{ fontSize: 12.5, color: colors.destructive }}>{manualError}</AppText> : null}
            <TextInput
              value={manualName}
              onChangeText={(t) => { setManualName(t); setManualError(null); }}
              placeholder="Food name (e.g. Protein Bar)"
              placeholderTextColor={colors.textMuted}
              maxLength={120}
              style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 }}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Calories (kcal)</AppText>
                <TextInput
                  value={manualCalories}
                  onChangeText={(t) => { setManualCalories(t); setManualError(null); }}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={6}
                  style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontVariant: ["tabular-nums"] }}
                />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Protein (g)</AppText>
                <TextInput
                  value={manualProtein}
                  onChangeText={setManualProtein}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontVariant: ["tabular-nums"] }}
                />
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Carbs (g)</AppText>
                <TextInput
                  value={manualCarbs}
                  onChangeText={setManualCarbs}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontVariant: ["tabular-nums"] }}
                />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Fat (g)</AppText>
                <TextInput
                  value={manualFats}
                  onChangeText={setManualFats}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontVariant: ["tabular-nums"] }}
                />
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ fontSize: 11, fontWeight: "700", color: colors.textSecondary }}>Serving Size</AppText>
                <TextInput
                  value={manualServingSize}
                  onChangeText={setManualServingSize}
                  keyboardType="numeric"
                  placeholder="100"
                  placeholderTextColor={colors.textMuted}
                  maxLength={6}
                  style={{ borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, color: colors.text, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontVariant: ["tabular-nums"] }}
                />
              </View>
              {(["g", "ml", "serving"] as const).map((unit) => {
                const active = manualServingUnit === unit;
                return (
                  <TouchableOpacity
                    key={unit}
                    onPress={() => setManualServingUnit(unit)}
                    activeOpacity={0.8}
                    style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: active ? colors.primary : colors.borderSubtle, backgroundColor: active ? colors.primary : colors.surfaceSubtle }}
                  >
                    <AppText style={{ fontSize: 12, fontWeight: "700", color: active ? colors.onPrimary : colors.textSecondary }}>{unit}</AppText>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity
              onPress={() => void handleSaveManualBarcodeFood()}
              disabled={isSavingManual}
              activeOpacity={0.85}
              style={{ marginTop: 4, paddingVertical: 13, borderRadius: 14, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}
            >
              {isSavingManual ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <AppText style={{ fontSize: 14, fontWeight: "800", color: colors.onPrimary }}>Save to Food Diary</AppText>}
            </TouchableOpacity>
          </View>
        </BottomSheetModal>

        {/* Removed nested Serving Size BottomSheetModal */}
        <EditFoodLogSheet
          visible={Boolean(editingLogItem)}
          entry={editingLogItem}
          onClose={() => setEditingLogItem(null)}
          onSave={async (logId, patch) => {
            if (!session?.user?.id) return;
            await updateDailyLog(session.user.id, logId, patch);
            await fetchTodayLogs();
            triggerSaveTick();
          }}
          onDelete={async (logId) => {
            const target = todayLogs.find((it) => it.id === logId);
            if (target) await handleDeleteLogItem(target);
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const { width } = Dimensions.get("window");
const FRAME_SIZE = width * 0.65;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0a0a0a",
  },
  headerBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    zIndex: 50,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(15, 23, 42, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
  },
  headerTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: 1,
  },
  fullCameraContainer: {
    flex: 1,
    position: "relative",
    backgroundColor: "#000000",
  },
  cancelScannerBtn: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.9)",
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  cancelScannerText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
  viewfinderOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  boundingFrame: {
    width: FRAME_SIZE,
    height: FRAME_SIZE * 0.75,
    borderRadius: 18,
    position: "relative",
    justifyContent: "center",
    alignItems: "center",
  },
  corner: {
    position: "absolute",
    width: 24,
    height: 24,
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 14,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 14,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 14,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 14,
  },
  scanLaser: {
    width: "85%",
    height: 2,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 6,
  },
  scanHint: {
    marginTop: 20,
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.3,
    backgroundColor: "rgba(15, 23, 42, 0.85)",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: "hidden",
  },
  permissionFallback: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
    backgroundColor: "#090d16",
  },
  permissionTitle: {
    color: "#f8fafc",
    fontSize: 18,
    fontWeight: "700",
    marginTop: 16,
    marginBottom: 8,
  },
  permissionText: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 24,
    lineHeight: 20,
  },
  permissionButton: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
  },
  permissionButtonText: {
    color: "#0a0a0a",
    fontWeight: "700",
    fontSize: 14,
  },
  mainLayout: {
    flex: 1,
  },
  searchSection: {
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  searchBarContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#171717",
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    borderWidth: 1,
    borderColor: "#262626",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    color: "#f8fafc",
    fontSize: 14,
    fontWeight: "500",
  },
  scanBarcodeButton: {
    width: 50,
    height: 50,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  resultsContainer: {
    flex: 1,
    paddingHorizontal: 20,
    marginTop: 4,
  },
  resultsHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  resultsHeaderText: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  resultsCountBadge: {
    fontSize: 12,
    fontWeight: "600",
  },
  resultsListContent: {
    paddingBottom: 40,
  },
  resultItemRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#171717",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#262626",
    marginBottom: 8,
  },
  resultItemThumb: {
    width: 42,
    height: 42,
    borderRadius: 8,
    marginRight: 12,
    backgroundColor: "#262626",
  },
  resultItemIconFallback: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: "#262626",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  resultItemDetails: {
    flex: 1,
    marginRight: 8,
  },
  resultItemTitle: {
    color: "#f8fafc",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 3,
  },
  resultItemSubtitle: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "500",
  },
  defaultContentContainer: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 40,
  },
  macroProgressContainer: {
    backgroundColor: "#171717",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#262626",
    marginBottom: 20,
  },
  macroHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  macroSectionTitle: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  macroCaloriesBadge: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "700",
  },
  progressBarTrack: {
    height: 8,
    backgroundColor: "#262626",
    borderRadius: 4,
    overflow: "hidden",
    marginBottom: 14,
  },
  progressBarFill: {
    height: "100%",
    borderRadius: 4,
  },
  macroPillRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  macroPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#262626",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  macroDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  macroPillLabel: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "700",
    marginRight: 4,
  },
  macroPillValue: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "700",
  },
  quickSelectHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  mealSelectPrompt: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  mealGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  mealCard: {
    width: "48%",
    backgroundColor: "#171717",
    borderRadius: 14,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#262626",
  },
  mealIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  mealCardTitle: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "700",
  },
  bottomSheetBackground: {
    backgroundColor: "#171717",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: "#262626",
  },
  sheetIndicator: {
    backgroundColor: "#475569",
    width: 40,
  },
  sheetContent: {
    padding: 20,
    paddingTop: 18,
  },
  foodModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.58)",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  foodModalCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: "hidden",
  },
  inlineServingsList: {
    gap: 8,
    marginBottom: 10,
  },
  inlineServingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  backToSearchBtn: {
    marginTop: 12,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  backToSearchBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  customAmountWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 40,
    minWidth: 132,
  },
  customAmountInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    textAlign: "right",
    paddingRight: 6,
  },
  customAmountUnit: {
    fontSize: 12,
    fontWeight: "700",
  },
  sheetErrorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  sheetErrorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    lineHeight: 17,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 18,
  },
  sheetFoodImage: {
    width: 50,
    height: 50,
    borderRadius: 12,
    marginRight: 14,
    backgroundColor: "#262626",
  },
  sheetPlaceholderIcon: {
    width: 50,
    height: 50,
    borderRadius: 12,
    backgroundColor: "#262626",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  sheetHeaderDetails: {
    flex: 1,
  },
  sheetFoodTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 3,
  },
  sheetFoodSubtitle: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "500",
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#262626",
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 10,
  },
  portionBox: {
    backgroundColor: "#0a0a0a",
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#262626",
  },
  portionLabel: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  quantityRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.06)",
  },
  quantityLabel: {
    color: "#94a3b8",
    fontSize: 13,
    fontWeight: "700",
  },
  portionControlRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
  },
  portionStepper: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  portionStepBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  portionDisplay: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    minWidth: 70,
    paddingHorizontal: 6,
    gap: 4,
  },
  quantityInput: {
    fontSize: 16,
    fontWeight: "800",
    minWidth: 28,
    textAlign: "center",
    padding: 0,
    fontVariant: ["tabular-nums"],
  },
  portionNumber: {
    fontSize: 26,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  portionUnit: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  macroPreviewGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 18,
  },
  macroPreviewCard: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: "center",
    marginHorizontal: 4,
    borderWidth: 1,
  },
  macroPreviewVal: {
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 3,
    fontVariant: ["tabular-nums"],
  },
  macroPreviewLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  sheetPrompt: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 10,
    textAlign: "center",
  },
  sheetMealGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  sheetMealButton: {
    minWidth: "47%",
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetMealButtonText: {
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  sheetMealButtonTextHighlighted: {
    fontWeight: "800",
  },
  servingDropdownTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 10,
    gap: 10,
  },
  servingDropdownTextWrap: {
    flex: 1,
  },
  servingDropdownTitle: {
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 19,
  },
  servingDropdownSub: {
    fontSize: 12,
    fontWeight: "700",
    marginTop: 2,
  },
  servingPickerSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
  },
  servingPickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 14,
    marginBottom: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  servingPickerTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  servingPickerSubtitle: {
    fontSize: 12,
    fontWeight: "500",
    marginTop: 2,
  },
  servingPickerScroll: {
    maxHeight: 360,
  },
  servingPickerOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    gap: 10,
  },
  servingPickerOptionBody: {
    flex: 1,
  },
  servingPickerOptionTitle: {
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 19,
  },
  servingPickerOptionMeta: {
    fontSize: 12,
    fontWeight: "500",
    marginTop: 3,
  },
  breakdownSection: {
    marginTop: 14,
    gap: 10,
  },
  breakdownSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 2,
  },
  breakdownCountText: {
    fontSize: 12,
    fontWeight: "600",
  },
  breakdownCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  breakdownCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  breakdownTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  breakdownAccentDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  breakdownMealTitle: {
    fontSize: 15,
    fontWeight: "800",
  },
  breakdownCountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  breakdownCountBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  breakdownSubtotalCal: {
    fontSize: 14,
    fontWeight: "800",
  },
  breakdownSubtotalMacros: {
    fontSize: 11,
    fontWeight: "600",
    marginTop: 4,
  },
  breakdownEmptyText: {
    fontSize: 12,
    fontStyle: "italic",
    marginTop: 8,
  },
  breakdownItemsList: {
    marginTop: 10,
    borderTopWidth: 1,
  },
  breakdownItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    gap: 10,
  },
  breakdownItemInfo: {
    flex: 1,
  },
  breakdownItemName: {
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 2,
  },
  breakdownItemMeta: {
    fontSize: 11,
    fontWeight: "500",
  },
  breakdownDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
});
