import { Ionicons } from "@expo/vector-icons";
import BottomSheet, { BottomSheetView } from "@gorhom/bottom-sheet";
import { useScrollToTop } from "@react-navigation/native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { Check, ChevronDown, Trash2 } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { showAppAlert } from "../../components/CustomAlert";
import { EditFoodLogSheet } from "../../components/home/EditFoodLogSheet";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { useAppStore } from "../../store/useAppStore";
import { getLocalDateString, updateDailyLog } from "../../services/dailyLogsService";
import { DailyLog } from "../../types/database";

import Toast from "react-native-toast-message";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useDailyBlueprint } from "../../hooks/useDailyBlueprint";
import { supabase } from "../../lib/supabase";
import { UnifiedRecipe } from "../../types/recipe";
import {
  isCircuitBreakerOpen,
  recordCircuitFailure,
  recordCircuitSuccess,
} from "../../utils/circuitBreaker";
import { formatMetricAmount } from "../../utils/formatters";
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
    return { calories: 0, fats: 0, carbs: 0, protein: 0, grams: 100 };
  }
  const calMatch = desc.match(/Calories:\s*([\d.]+)\s*kcal/i);
  const fatMatch = desc.match(/Fat:\s*([\d.]+)g/i);
  const carbMatch = desc.match(/Carbs:\s*([\d.]+)g/i);
  const protMatch = desc.match(/Protein:\s*([\d.]+)g/i);
  const gramMatch = desc.match(/Per\s*([\d.]+)\s*g/i);

  return {
    calories: calMatch ? Math.round(parseFloat(calMatch[1])) : 0,
    fats: fatMatch ? parseFloat(fatMatch[1]) : 0,
    carbs: carbMatch ? parseFloat(carbMatch[1]) : 0,
    protein: protMatch ? parseFloat(protMatch[1]) : 0,
    grams: gramMatch ? parseFloat(gramMatch[1]) : 100,
  };
}

export default function LogFoodScreen({
  initialRecipe,
  recipe,
  onLogRecipe,
}: LogFoodScreenProps = {}) {
  const insets = useSafeAreaInsets();
  const mainScrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const navigation = useNavigation();
  void navigation;
  try {
    useScrollToTop(mainScrollRef);
  } catch {
    // Graceful fallback if navigation container is not yet mounted
  }

  const { session, suppressLockForPicker } = useAuth();
  const { effectiveTargets: targets } = useDailyBlueprint();
  const { colors, isDark } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<FatSecretFoodOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [editingLogItem, setEditingLogItem] = useState<DailyLog | null>(null);
  const [isScannerActive, setIsScannerActive] = useState(false);
  const [isSheetOpen, setIsSheetOpen] = useState(() =>
    Boolean(initialRecipe || recipe),
  );
  const [selectedMealCategory, setSelectedMealCategory] = useState<
    string | null
  >(null);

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
  const [isSaving, setIsSaving] = useState(false);
  const [isServingPickerOpen, setIsServingPickerOpen] = useState(false);
  const [todayLogs, setTodayLogs] = useState<DailyLogItem[]>([]);

  const [dailyConsumed, setDailyConsumed] = useState({
    calories: 0,
    protein: 0,
    carbs: 0,
    fats: 0,
  });

  const bottomSheetRef = useRef<BottomSheet>(null);

  useEffect(() => {
    if (initialRecipe || recipe) {
      bottomSheetRef.current?.expand();
    }
  }, [initialRecipe, recipe]);
  const snapPoints = useMemo(() => ["76%"], []);

  // Fetch today's consumed macros and itemized logs
  const fetchTodayLogs = useCallback(async () => {
    if (!session?.user?.id) return;
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from("daily_logs")
        .select("id, meal_type, food_name, serving_size, calories, protein, carbs, fats, logged_at")
        .eq("user_id", session.user.id)
        .gte("logged_at", today.toISOString())
        .order("logged_at", { ascending: true });

      if (error) {
        console.error("Failed to load today's daily logs:", error);
        return;
      }

      if (data) {
        const items = data as DailyLogItem[];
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
        const todayStr = getLocalDateString();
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
      }
    } catch (e) {
      console.error("Error fetching logs:", e);
    }
  }, [session]);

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
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

      try {
        const { error } = await supabase
          .from("daily_logs")
          .delete()
          .eq("id", item.id)
          .eq("user_id", session.user.id);

        if (error) throw error;
      } catch (err: any) {
        console.error("Failed to delete log item:", err);
        setTodayLogs(previousLogs);
        setDailyConsumed(previousConsumed);
        Toast.show({
          type: "error",
          text1: "Delete Failed",
          text2: err?.message || "Could not remove food log.",
        });
      }
    },
    [session, todayLogs, dailyConsumed],
  );

  useFocusEffect(
    useCallback(() => {
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      void fetchTodayLogs();

      return () => {
        setSearchQuery("");
        setSearchResults([]);
      };
    }, [fetchTodayLogs]),
  );

  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    if (text.trim().length < 2) {
      setSearchResults([]);
      setIsSearching(false);
    }
  }, []);

  // Debounced live autocomplete search using FatSecret with Circuit Breaker Protection
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      return;
    }

    const breakerStatus = isCircuitBreakerOpen("fatsecret");
    if (breakerStatus.isOpen) {
      console.warn(
        "[FatSecret Breaker Open] Skipping live autocomplete:",
        breakerStatus.reason,
      );
      return;
    }

    const handler = setTimeout(async () => {
      setIsSearching(true);
      try {
        const { data, error } = await supabase.functions.invoke(
          "fatsecret-lookup",
          {
            body: { query: trimmed },
          },
        );

        if (error || data?.error) {
          recordCircuitFailure("fatsecret", error || data);
          console.warn("[Food Search Error]", error || data?.error);
          setSearchResults([]);
          Toast.show({
            type: "info",
            position: "bottom",
            bottomOffset: 95,
            text1: "Search Unavailable",
            text2: data?.error || "Could not reach food database. Please try again.",
            visibilityTime: 2500,
          });
          return;
        }

        recordCircuitSuccess("fatsecret");

        if (data?.foods?.food) {
          const list = Array.isArray(data.foods.food)
            ? data.foods.food
            : [data.foods.food];
          setSearchResults(list);
        } else {
          setSearchResults([]);
        }
      } catch (err: any) {
        recordCircuitFailure("fatsecret", err);
        console.warn("Search lookup error:", err);
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 500);

    return () => {
      clearTimeout(handler);
    };
  }, [searchQuery]);

  const handleBarcodeScanned = useCallback(
    async ({ data }: { data: string }) => {
      if (!isScannerActive) return;
      setIsScannerActive(false);

      const cleanBarcode = (data || "").trim();
      if (!cleanBarcode) {
        showAppAlert("Invalid Barcode", "Could not read barcode format.");
        return;
      }

      const breakerStatus = isCircuitBreakerOpen("fatsecret");
      if (breakerStatus.isOpen) {
        showAppAlert(
          "Service Unavailable",
          "Food lookup is temporarily paused to prevent server throttling. Please try again shortly.",
        );
        return;
      }

      Toast.show({
        type: "info",
        text1: "Barcode Scanned",
        text2: "Looking up product details...",
        visibilityTime: 1800,
      });

      try {
        const { data: result, error } = await supabase.functions.invoke(
          "fatsecret-lookup",
          {
            body: { barcode: cleanBarcode, region: "GB" },
          },
        );

        if (error) {
          recordCircuitFailure("fatsecret", error);
          showAppAlert("API Error", error.message || "Failed to lookup barcode");
          return;
        }

        if (result?.error) {
          recordCircuitFailure("fatsecret", result);
          showAppAlert("API Error", result.error + "\n" + (result.details || ""));
          return;
        }

        if (!result) {
          showAppAlert(
            "Food Not Found",
            "Food not found in database for this barcode.",
          );
          return;
        }

        recordCircuitSuccess("fatsecret");

        const food = result.food;
        if (!food || (!food.food_name && !food.name)) {
          showAppAlert(
            "Food Not Found",
            "Food not found in database for this barcode.",
          );
          return;
        }

        const rawServings = food.servings?.serving;
        const servingsArray: FatSecretServing[] = Array.isArray(rawServings)
          ? rawServings
          : rawServings
            ? [rawServings]
            : [];
        const primaryServing =
          servingsArray.length > 0 ? servingsArray[0] : null;

        const foodItem: ScannedFoodItem = {
          name: food.food_name || food.name,
          baseCalories: Math.round(Number(primaryServing?.calories) || 0),
          baseProtein: Number(primaryServing?.protein) || 0,
          baseCarbs: Number(primaryServing?.carbohydrate) || 0,
          baseFats: Number(primaryServing?.fat) || 0,
          baseGrams: Number(primaryServing?.metric_serving_amount) || 100,
          imageUrl: result.image_url || food.image_url || undefined,
          barcode: data,
          availableServings:
            servingsArray.length > 0 ? servingsArray : undefined,
        };

        const defaultServing: FatSecretServing = primaryServing || {
          serving_id: "default",
          serving_description: `${foodItem.baseGrams}g`,
          metric_serving_amount: foodItem.baseGrams,
          calories: foodItem.baseCalories,
          protein: foodItem.baseProtein,
          carbohydrate: foodItem.baseCarbs,
          fat: foodItem.baseFats,
        };

        setSelectedFood(foodItem);
        setSelectedServing(defaultServing);
        setQuantity(1);
        setIsSheetOpen(true);
        bottomSheetRef.current?.expand();
      } catch (err: any) {
        recordCircuitFailure("fatsecret", err);
        console.warn("Barcode lookup failed:", err);
        showAppAlert("Lookup Failed", "Food not found in database.");
      }
    },
    [isScannerActive],
  );

  const handleSelectSearchResult = async (item: FatSecretFoodOption) => {
    Keyboard.dismiss();
    const parsed = parseNutritionFromDescription(item.food_description);

    const defaultServing: FatSecretServing = {
      serving_id: "default",
      serving_description: `${parsed.grams || 100}g`,
      measurement_description: "serving",
      metric_serving_amount: parsed.grams || 100,
      calories: parsed.calories,
      protein: parsed.protein,
      carbohydrate: parsed.carbs,
      fat: parsed.fats,
    };

    const initialItem: ScannedFoodItem = {
      name: item.food_name,
      baseCalories: parsed.calories,
      baseProtein: parsed.protein,
      baseCarbs: parsed.carbs,
      baseFats: parsed.fats,
      baseGrams: parsed.grams || 100,
      imageUrl: item.image_url || undefined,
      availableServings: [defaultServing],
    };

    setSelectedFood(initialItem);
    setSelectedServing(defaultServing);
    setQuantity(1);
    setSearchResults([]);
    setSearchQuery("");
    setIsSheetOpen(true);
    bottomSheetRef.current?.expand();

    // Background enrichment with full nutritional profile if food_id is available
    if (item.food_id) {
      try {
        const { data } = await supabase.functions.invoke("fatsecret-lookup", {
          body: { food_id: item.food_id },
        });

        if (data?.error) {
          showAppAlert("API Error", data.error + "\n" + (data.details || ""));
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
              Number(primaryServing.calories) || parsed.calories,
            );
            const sProt = Number(primaryServing.protein) || parsed.protein;
            const sCarb = Number(primaryServing.carbohydrate) || parsed.carbs;
            const sFat = Number(primaryServing.fat) || parsed.fats;
            const sGrams =
              Number(primaryServing.metric_serving_amount) ||
              parsed.grams ||
              100;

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
    if (!trimmed) return;

    Keyboard.dismiss();

    const breakerStatus = isCircuitBreakerOpen("fatsecret");
    if (breakerStatus.isOpen) {
      showAppAlert(
        "Search Temporarily Unavailable",
        "Food lookup is temporarily paused to prevent server throttling. Please try again shortly.",
      );
      return;
    }

    setIsSearching(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        "fatsecret-lookup",
        {
          body: { query: trimmed },
        },
      );

      if (error) {
        recordCircuitFailure("fatsecret", error);
        showAppAlert(
          "API Error",
          error.message || "Failed to search food database.",
        );
        setSearchResults([]);
        return;
      }

      if (data?.error) {
        recordCircuitFailure("fatsecret", data);
        showAppAlert("API Error", data.error + "\n" + (data.details || ""));
        setSearchResults([]);
        return;
      }

      if (!data) {
        setSearchResults([]);
        return;
      }

      recordCircuitSuccess("fatsecret");

      const list = data?.foods?.food
        ? Array.isArray(data.foods.food)
          ? data.foods.food
          : [data.foods.food]
        : [];

      if (list.length === 0) {
        Toast.show({
          type: "info",
          position: "bottom",
          bottomOffset: 95,
          text1: "No Foods Found",
          text2: `No food items found matching "${trimmed}". Try another search term.`,
          visibilityTime: 2500,
        });
        setSearchResults([]);
      } else {
        setSearchResults(list);
      }
    } catch (err: any) {
      recordCircuitFailure("fatsecret", err);
      console.warn("Manual search error:", err);
      Toast.show({
        type: "info",
        position: "bottom",
        bottomOffset: 95,
        text1: "Search Notice",
        text2: "Food database temporarily unreachable. Please try again.",
        visibilityTime: 2500,
      });
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  }, [searchQuery]);

  const handleCloseSheet = useCallback(() => {
    bottomSheetRef.current?.close();
    setIsServingPickerOpen(false);
    setIsSheetOpen(false);
    setSelectedFood(null);
    setSelectedServing(null);
    setQuantity(1);
  }, []);

  const handleSaveToMeal = async (mealTypeLabel: string) => {
    if (!selectedFood || !session?.user?.id) return;
    setIsSaving(true);

    try {
      const dbMealType = mealTypeLabel === "Snacks" ? "Snack" : mealTypeLabel;
      const calories = computedCalories;
      const protein = Number(computedProtein);
      const carbs = Number(computedCarbs);
      const fats = Number(computedFats);

      const metricAmount =
        Number(selectedServing?.metric_serving_amount) ||
        selectedFood.baseGrams ||
        100;
      const servingSize = Math.max(1, Math.round(metricAmount * quantity));

      // Fixed: Schema requires 'serving_size' instead of 'grams'
      const { error } = await supabase.from("daily_logs").insert({
        user_id: session.user.id,
        meal_type: dbMealType,
        food_name: selectedFood.name,
        calories,
        protein,
        carbs,
        fats,
        serving_size: servingSize,
        barcode: selectedFood.barcode || null,
      });

      if (error) throw error;

      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});

      triggerSaveTick();

      handleCloseSheet();
      setSearchQuery("");
      setSearchResults([]);
      await fetchTodayLogs();
      // NOTE: Persistent logging flow: no router.back() redirect
    } catch (err: any) {
      console.error("Save meal error:", err);
      Toast.show({
        type: "error",
        text1: "Logging Failed",
        text2: err?.message || "Could not save food log.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const selectedServingMacros = useMemo(() => {
    if (!selectedFood) return { calories: 0, protein: 0, carbs: 0, fats: 0 };
    if (selectedServing) {
      return {
        calories:
          Number(selectedServing.calories) || selectedFood.baseCalories || 0,
        protein:
          Number(selectedServing.protein) || selectedFood.baseProtein || 0,
        carbs:
          Number(selectedServing.carbohydrate) || selectedFood.baseCarbs || 0,
        fats: Number(selectedServing.fat) || selectedFood.baseFats || 0,
      };
    }
    return {
      calories: selectedFood.baseCalories,
      protein: selectedFood.baseProtein,
      carbs: selectedFood.baseCarbs,
      fats: selectedFood.baseFats,
    };
  }, [selectedFood, selectedServing]);

  const computedCalories = Math.round(
    selectedServingMacros.calories * quantity,
  );
  const computedProtein = (selectedServingMacros.protein * quantity).toFixed(1);
  const computedCarbs = (selectedServingMacros.carbs * quantity).toFixed(1);
  const computedFats = (selectedServingMacros.fats * quantity).toFixed(1);

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.background }}
      edges={["bottom"]}
    >
      <GestureHandlerRootView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        {/* Top Header Bar */}
        <View style={[styles.headerBar, { paddingTop: insets.top + 8 }]}>
          <TouchableOpacity
            style={[
              styles.closeButton,
              {
                backgroundColor: isScannerActive
                  ? isDark
                    ? "rgba(15, 23, 42, 0.85)"
                    : "rgba(255, 255, 255, 0.92)"
                  : colors.card,
                borderColor: isScannerActive
                  ? isDark
                    ? "rgba(255, 255, 255, 0.15)"
                    : "rgba(15, 23, 42, 0.12)"
                  : colors.cardBorder,
              },
            ]}
            onPress={() => {
              if (isScannerActive) {
                setIsScannerActive(false);
              } else {
                router.back();
              }
            }}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={22} color={colors.text} />
          </TouchableOpacity>
          <Text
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
            {isScannerActive ? "SCAN BARCODE" : "LOG FOOD"}
          </Text>
          <View style={{ width: 40 }} />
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
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                onBarcodeScanned={
                  isScannerActive ? handleBarcodeScanned : undefined
                }
                barcodeScannerSettings={{
                  barcodeTypes: ["ean13", "upc_a", "upc_e", "code128", "qr"],
                }}
              >
                <View style={styles.viewfinderOverlay}>
                  <View style={styles.boundingFrame}>
                    <View style={[styles.corner, styles.cornerTL]} />
                    <View style={[styles.corner, styles.cornerTR]} />
                    <View style={[styles.corner, styles.cornerBL]} />
                    <View style={[styles.corner, styles.cornerBR]} />
                    <View style={styles.scanLaser} />
                  </View>
                  <Text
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
                  </Text>
                </View>
              </CameraView>
            ) : (
              <View
                style={[
                  styles.permissionFallback,
                  { backgroundColor: colors.background },
                ]}
              >
                <Ionicons name="camera-outline" size={54} color={colors.primary} />
                <Text style={[styles.permissionTitle, { color: colors.text }]}>
                  Camera Access Required
                </Text>
                <Text
                  style={[
                    styles.permissionText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Camera permission is needed to scan food barcodes directly.
                </Text>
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
                  <Text style={styles.permissionButtonText}>
                    Grant Permission
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.cancelScannerBtn,
                {
                  bottom: Math.max(insets.bottom + 20, 40),
                  backgroundColor: isDark
                    ? "rgba(15, 23, 42, 0.9)"
                    : "rgba(255, 255, 255, 0.94)",
                  borderColor: isDark
                    ? "rgba(255, 255, 255, 0.2)"
                    : "rgba(15, 23, 42, 0.14)",
                },
              ]}
              onPress={() => setIsScannerActive(false)}
              activeOpacity={0.8}
            >
              <Ionicons
                name="close-circle"
                size={20}
                color={colors.text}
                style={{ marginRight: 8 }}
              />
              <Text style={[styles.cancelScannerText, { color: colors.text }]}>
                Cancel Scanner
              </Text>
            </TouchableOpacity>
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
                    placeholder="Search food name or brand..."
                    placeholderTextColor={colors.textMuted}
                    value={searchQuery}
                    onChangeText={handleSearchChange}
                    onSubmitEditing={handleManualSearch}
                    returnKeyType="search"
                    autoCorrect={false}
                    maxLength={100}
                  />
                  {isSearching ? (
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

                <TouchableOpacity
                  style={[
                    styles.scanBarcodeButton,
                    { backgroundColor: colors.primary, shadowColor: colors.primary },
                  ]}
                  onPress={() => {
                    if (!permission?.granted) {
                      suppressLockForPicker();
                      setIsIntentionalBackground(true);
                      void requestPermission();
                    }
                    setIsScannerActive(true);
                  }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="barcode-outline" size={24} color="#ffffff" />
                </TouchableOpacity>
              </View>
            </View>

            {/* STEP 3: SEARCH RESULTS DROPDOWN (Rendered below search bar when searchResults > 0 & sheet closed) */}
            {searchResults.length > 0 && !isSheetOpen ? (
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
                              name="fast-food-outline"
                              size={18}
                              color={colors.primary}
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
                            style={[styles.resultItemSubtitle, { color: colors.textSecondary }]}
                            numberOfLines={1}
                          >
                            {item.brand_name ? `${item.brand_name} • ` : ""}
                            {parsed.calories > 0
                              ? `${parsed.calories} kcal`
                              : "Nutritional info"}
                            {parsed.protein > 0
                              ? ` • ${parsed.protein}g P`
                              : ""}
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

                {/* Quick Select Categories */}
                <View style={styles.quickSelectHeader}>
                  <Text style={[styles.mealSelectPrompt, { color: colors.textSecondary }]}>
                    Quick Select Meal Category
                  </Text>
                </View>

                <View style={styles.mealGrid}>
                  {[
                    {
                      label: "Breakfast",
                      icon: "sunny-outline",
                      color: "#f59e0b",
                    },
                    {
                      label: "Lunch",
                      icon: "restaurant-outline",
                      color: "#38bdf8",
                    },
                    { label: "Dinner", icon: "moon-outline", color: colors.primary },
                    { label: "Snacks", icon: "cafe-outline", color: "#ec4899" },
                  ].map((meal) => {
                    const isSelected = selectedMealCategory === meal.label;
                    return (
                      <TouchableOpacity
                        key={meal.label}
                        style={[
                          styles.mealCard,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.cardBorder,
                          },
                          isSelected && {
                            borderColor: meal.color,
                            backgroundColor: `${meal.color}15`,
                          },
                        ]}
                        activeOpacity={0.7}
                        onPress={() => {
                          setSelectedMealCategory((prev) =>
                            prev === meal.label ? null : meal.label
                          );
                        }}
                      >
                        <View
                          style={[
                            styles.mealIconWrapper,
                            { backgroundColor: `${meal.color}20` },
                          ]}
                        >
                          <Ionicons
                            name={meal.icon as any}
                            size={22}
                            color={meal.color}
                          />
                        </View>
                        <Text
                          style={[
                            styles.mealCardTitle,
                            { color: colors.text },
                            isSelected && { color: meal.color },
                          ]}
                        >
                          {meal.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Today's Protocol Breakdown */}
                <View style={styles.breakdownSection}>
                  <View style={styles.breakdownSectionHeader}>
                    <Text style={[styles.macroSectionTitle, { color: colors.textSecondary }]}>
                      TODAY&apos;S PROTOCOL BREAKDOWN
                    </Text>
                    <Text style={[styles.breakdownCountText, { color: colors.textMuted }]}>
                      {todayLogs.length} {todayLogs.length === 1 ? "item" : "items"}
                    </Text>
                  </View>

                  {[
                    { dbType: "Breakfast", label: "Breakfast", accent: "#f59e0b" },
                    { dbType: "Lunch", label: "Lunch", accent: "#38bdf8" },
                    { dbType: "Dinner", label: "Dinner", accent: colors.primary },
                    { dbType: "Snack", label: "Snacks", accent: "#ec4899" },
                  ].map((group) => {
                    const groupItems = todayLogs.filter((it) => it.meal_type === group.dbType);
                    const subtotals = groupItems.reduce(
                      (acc, it) => ({
                        calories: acc.calories + (Number(it.calories) || 0),
                        protein: acc.protein + (Number(it.protein) || 0),
                        carbs: acc.carbs + (Number(it.carbs) || 0),
                        fats: acc.fats + (Number(it.fats) || 0),
                      }),
                      { calories: 0, protein: 0, carbs: 0, fats: 0 },
                    );

                    return (
                      <View
                        key={group.dbType}
                        style={[styles.breakdownCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      >
                        <View style={styles.breakdownCardHeader}>
                          <View style={styles.breakdownTitleRow}>
                            <View style={[styles.breakdownAccentDot, { backgroundColor: group.accent }]} />
                            <Text style={[styles.breakdownMealTitle, { color: colors.text }]}>{group.label}</Text>
                            <View style={[styles.breakdownCountBadge, { backgroundColor: colors.surfaceSubtle }]}>
                              <Text style={[styles.breakdownCountBadgeText, { color: colors.textSecondary }]}>
                                {groupItems.length}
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

                        {groupItems.length === 0 ? (
                          <Text style={[styles.breakdownEmptyText, { color: colors.textMuted }]}>No items logged</Text>
                        ) : (
                          <View style={[styles.breakdownItemsList, { borderTopColor: colors.borderSubtle }]}>
                            {groupItems.map((item, idx) => {
                              const isServing = item.serving_unit === "serving" || (Number(item.serving_size) > 0 && Number(item.serving_size) <= 10 && !item.barcode);
                              const portionText = isServing
                                ? `${Number(item.serving_size) || 1} ${Number(item.serving_size) === 1 ? "serving" : "servings"}`
                                : `${item.serving_size}g`;
                              return (
                                <TouchableOpacity
                                  key={item.id}
                                  activeOpacity={0.75}
                                  onPress={() => setEditingLogItem(item as unknown as DailyLog)}
                                  style={[
                                    styles.breakdownItemRow,
                                    idx > 0 && { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
                                  ]}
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
                                    onPress={() => handleDeleteLogItem(item)}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    style={[styles.breakdownDeleteBtn, { backgroundColor: colors.destructiveBg }]}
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
                </View>
              </ScrollView>
            )}
          </View>
        )}

        {/* Sleek Bottom Sheet for Portion & Meal Logging */}
        <BottomSheet
          ref={bottomSheetRef}
          index={-1}
          snapPoints={snapPoints}
          bottomInset={insets.bottom}
          enablePanDownToClose
          onChange={(index) => {
            const open = index >= 0;
            setIsSheetOpen(open);
            if (!open) {
              setSelectedFood(null);
            }
          }}
          onClose={handleCloseSheet}
          backgroundStyle={[
            styles.bottomSheetBackground,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
          handleIndicatorStyle={[styles.sheetIndicator, { backgroundColor: colors.border }]}
        >
          <BottomSheetView style={[styles.sheetContent, { paddingBottom: Math.max(insets.bottom + 12, 24) }]}>
            {selectedFood && (
              <>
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
                        name="fast-food-outline"
                        size={24}
                        color={colors.primary}
                      />
                    </View>
                  )}
                  <View style={styles.sheetHeaderDetails}>
                    <Text style={[styles.sheetFoodTitle, { color: colors.text }]} numberOfLines={1}>
                      {selectedFood.name}
                    </Text>
                    <Text style={[styles.sheetFoodSubtitle, { color: colors.textSecondary }]}>
                      Baseline: {selectedFood.baseCalories} kcal per{" "}
                      {formatMetricAmount(selectedFood.baseGrams)}g
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={handleCloseSheet}
                    style={[styles.sheetCloseBtn, { backgroundColor: colors.surfaceSubtle }]}
                  >
                    <Ionicons name="close" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                {/* Dynamic FatSecret Serving Sizes & Quantity Stepper */}
                <View style={[styles.portionBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.portionLabel, { color: colors.textSecondary }]}>SERVING SIZE</Text>

                  {/* Serving Size Dropdown Trigger */}
                  {(() => {
                    const rawServingLabel =
                      selectedServing?.serving_description ||
                      selectedServing?.measurement_description ||
                      `${formatMetricAmount(selectedServing?.metric_serving_amount || selectedFood.baseGrams || 100)}g`;
                    const activeServingLabel = formatMetricAmount(rawServingLabel);
                    const activeServingCalories = Math.round(
                      Number(selectedServing?.calories ?? selectedFood.baseCalories) || 0,
                    );
                    const activeMetricAmount = formatMetricAmount(selectedServing?.metric_serving_amount);
                    const activeMetricUnit = selectedServing?.metric_serving_unit || "g";

                    return (
                      <TouchableOpacity
                        style={[
                          styles.servingDropdownTrigger,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          Keyboard.dismiss();
                          setIsServingPickerOpen(true);
                        }}
                        activeOpacity={0.75}
                      >
                        <View style={styles.servingDropdownTextWrap}>
                          <Text
                            style={[styles.servingDropdownTitle, { color: colors.text }]}
                            numberOfLines={2}
                          >
                            {activeServingLabel}
                          </Text>
                          <Text
                            style={[
                              styles.servingDropdownSub,
                              { color: colors.primaryText },
                            ]}
                          >
                            {activeServingCalories} kcal
                            {activeMetricAmount
                              ? ` · ${activeMetricAmount}${activeMetricUnit}`
                              : ""}
                          </Text>
                        </View>
                        <ChevronDown size={18} color={colors.textSecondary} />
                      </TouchableOpacity>
                    );
                  })()}

                  {/* Quantity Input / Stepper */}
                  <View style={[styles.quantityRow, { borderTopColor: colors.borderSubtle }]}>
                    <Text style={[styles.quantityLabel, { color: colors.textSecondary }]}>Quantity</Text>
                    <View style={[styles.portionStepper, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                      <TouchableOpacity
                        style={[styles.portionStepBtn, { backgroundColor: colors.surfaceSubtle }]}
                        onPress={() =>
                          setQuantity((q) =>
                            Math.max(
                              0.25,
                              Math.round((q - (q > 1 ? 1 : 0.25)) * 100) / 100,
                            ),
                          )
                        }
                        activeOpacity={0.7}
                      >
                        <Ionicons name="remove" size={20} color={colors.text} />
                      </TouchableOpacity>

                      <View style={styles.portionDisplay}>
                        <TextInput
                          style={[styles.quantityInput, { color: colors.text }]}
                          keyboardType="decimal-pad"
                          value={String(quantity)}
                          onChangeText={(txt) => {
                            const val = parseFloat(txt);
                            if (!isNaN(val) && val >= 0) {
                              setQuantity(val);
                            } else if (txt === "" || txt === ".") {
                              setQuantity(0);
                            }
                          }}
                          selectTextOnFocus
                        />
                        <Text style={[styles.portionUnit, { color: colors.textMuted }]}>servings</Text>
                      </View>

                      <TouchableOpacity
                        style={[styles.portionStepBtn, { backgroundColor: colors.surfaceSubtle }]}
                        onPress={() =>
                          setQuantity(
                            (q) =>
                              Math.round((q + (q >= 1 ? 1 : 0.25)) * 100) / 100,
                          )
                        }
                        activeOpacity={0.7}
                      >
                        <Ionicons name="add" size={20} color={colors.text} />
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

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
                <Text style={[styles.sheetPrompt, { color: colors.textSecondary }]}>
                  Select Meal to Confirm & Save
                </Text>
                <View style={styles.sheetMealGrid}>
                  {["Breakfast", "Lunch", "Dinner", "Snacks"].map((meal) => {
                    const isPreselected = selectedMealCategory === meal;
                    return (
                      <TouchableOpacity
                        key={meal}
                        style={[
                          styles.sheetMealButton,
                          {
                            backgroundColor: isPreselected
                              ? colors.primary
                              : colors.surfaceSubtle,
                            borderWidth: 1,
                            borderColor: isPreselected
                              ? colors.primary
                              : colors.cardBorder,
                          },
                        ]}
                        onPress={() => handleSaveToMeal(meal)}
                        disabled={isSaving}
                        activeOpacity={0.8}
                      >
                        {isSaving ? (
                          <ActivityIndicator size="small" color={isPreselected ? "#0a0a0a" : colors.text} />
                        ) : (
                          <Text
                            style={[
                              styles.sheetMealButtonText,
                              {
                                color: isPreselected ? "#0a0a0a" : colors.text,
                              },
                              isPreselected &&
                                styles.sheetMealButtonTextHighlighted,
                            ]}
                          >
                            {meal}
                          </Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}
          </BottomSheetView>
        </BottomSheet>

        {/* Serving Size Picker BottomSheetModal */}
        <BottomSheetModal
          visible={isServingPickerOpen && Boolean(selectedFood)}
          onClose={() => setIsServingPickerOpen(false)}
        >
          <View
            style={[
              styles.servingPickerSheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.cardBorder,
                paddingBottom: Math.max(insets.bottom + 16, 28),
              },
            ]}
          >
            <View
              style={[
                styles.servingPickerHeader,
                { borderBottomColor: colors.borderSubtle },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.servingPickerTitle, { color: colors.text }]}>
                  Select Serving Size
                </Text>
                {selectedFood ? (
                  <Text
                    style={[
                      styles.servingPickerSubtitle,
                      { color: colors.textSecondary },
                    ]}
                    numberOfLines={1}
                  >
                    {selectedFood.name}
                  </Text>
                ) : null}
              </View>
              <TouchableOpacity
                onPress={() => setIsServingPickerOpen(false)}
                style={[styles.sheetCloseBtn, { backgroundColor: colors.surfaceSubtle }]}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.servingPickerScroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {(selectedFood?.availableServings &&
              selectedFood.availableServings.length > 0
                ? selectedFood.availableServings
                : selectedServing
                  ? [selectedServing]
                  : selectedFood
                    ? [
                        {
                          serving_id: "default",
                          serving_description: `${selectedFood.baseGrams || 100}g`,
                          calories: selectedFood.baseCalories,
                          protein: selectedFood.baseProtein,
                          carbohydrate: selectedFood.baseCarbs,
                          fat: selectedFood.baseFats,
                        },
                      ]
                    : []
              ).map((srv, idx) => {
                const isSelected =
                  selectedServing?.serving_id === srv.serving_id ||
                  (!selectedServing && idx === 0) ||
                  (selectedServing?.serving_description === srv.serving_description &&
                    selectedServing?.calories === srv.calories);
                const rawLabel =
                  srv.serving_description ||
                  srv.measurement_description ||
                  `${formatMetricAmount(srv.metric_serving_amount || 100)}g`;
                const label = formatMetricAmount(rawLabel);
                const srvCals = Math.round(Number(srv.calories) || 0);
                const srvProt = Number(srv.protein) || 0;
                const srvCarbs = Number(srv.carbohydrate) || 0;
                const srvFat = Number(srv.fat) || 0;

                return (
                  <TouchableOpacity
                    key={srv.serving_id || `srv-opt-${idx}`}
                    style={[
                      styles.servingPickerOption,
                      {
                        backgroundColor: isSelected
                          ? "rgba(74, 222, 128, 0.12)"
                          : colors.card,
                        borderColor: isSelected ? colors.primary : colors.cardBorder,
                      },
                    ]}
                    onPress={() => {
                      setSelectedServing(srv);
                      setIsServingPickerOpen(false);
                      void Haptics.selectionAsync().catch(() => {});
                    }}
                    activeOpacity={0.75}
                  >
                    <View style={styles.servingPickerOptionBody}>
                      <Text
                        style={[
                          styles.servingPickerOptionTitle,
                          { color: isSelected ? colors.primaryText : colors.text },
                        ]}
                      >
                        {label}
                      </Text>
                      <Text
                        style={[
                          styles.servingPickerOptionMeta,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {srvCals} kcal · {srvProt}g P · {srvCarbs}g C · {srvFat}g F
                      </Text>
                    </View>
                    {isSelected ? (
                      <Check size={18} color={colors.primaryText} />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </BottomSheetModal>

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
      </GestureHandlerRootView>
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
    borderColor: "#10b981",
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
    backgroundColor: "#10b981",
    shadowColor: "#10b981",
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
    backgroundColor: "#10b981",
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
    backgroundColor: "#10b981",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#10b981",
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
    color: "#10b981",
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
  clearCategoryText: {
    color: "#10b981",
    fontSize: 11,
    fontWeight: "700",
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
    paddingTop: 8,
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
  servingScrollContainer: {
    marginBottom: 10,
  },
  servingScrollContent: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 2,
  },
  servingPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#262626",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  servingPillSelected: {
    backgroundColor: "rgba(74, 222, 128, 0.15)",
    borderColor: "#10b981",
  },
  servingPillText: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "700",
  },
  servingPillTextSelected: {
    color: "#10b981",
    fontWeight: "800",
  },
  servingPillCalText: {
    color: "#64748b",
    fontSize: 10,
    fontWeight: "600",
    marginTop: 2,
  },
  servingPillCalTextSelected: {
    color: "#86efac",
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
    backgroundColor: "#171717",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  portionStepBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#262626",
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
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "800",
    minWidth: 28,
    textAlign: "center",
    padding: 0,
  },
  portionNumber: {
    color: "#f8fafc",
    fontSize: 26,
    fontWeight: "800",
  },
  portionUnit: {
    color: "#64748b",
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
    backgroundColor: "#0a0a0a",
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: "center",
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: "#262626",
  },
  macroPreviewVal: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 3,
  },
  macroPreviewLabel: {
    color: "#64748b",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  sheetPrompt: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 10,
    textAlign: "center",
  },
  sheetMealGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  sheetMealButton: {
    flex: 1,
    backgroundColor: "#262626",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    marginHorizontal: 3,
  },
  sheetMealButtonHighlighted: {
    backgroundColor: "#10b981",
  },
  sheetMealButtonText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "700",
  },
  sheetMealButtonTextHighlighted: {
    color: "#0a0a0a",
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
    maxHeight: "75%",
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
