import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { CustomAlert } from "../../components/CustomAlert";
import { AddToPlannerSheet } from "../../components/planner/AddToPlannerSheet";
import { AppText as Text } from "../../components/ui/AppText";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { uploadRecipeImage } from "../../lib/storage";
import { loadBookmarkedRecipes, toggleBookmark } from "../../services/bookmarkService";
import {
  getLocalDateString,
  insertDailyLog,
} from "../../services/dailyLogsService";
import { addMealsToPlanner, getWeekStartDate } from "../../services/mealPlannerService";
import { capitalizeBaseCategory, DEFAULT_USER_MEAL_SLOTS } from "../../services/mealSlotsService";
import { fetchRecipeById, updateRecipe } from "../../services/recipeService";
import { useAppStore } from "../../store/useAppStore";
import { MealType, Recipe, UserMealSlot } from "../../types/database";
import { getCombinedTotalTime, getMacrosPerServing } from "../../utils/formatters";
import { prepareImageForUpload } from "../../utils/mediaUpload";
import { setIsIntentionalBackground } from "../_layout";

export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { profile, suppressLockForPicker } = useAuth();
  const { colors, isDark } = useTheme();
  const { limits: tierLimits, getLimitReachedMessage } = useEntitlements();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const loadUserMealSlots = useAppStore((s) => s.loadUserMealSlots);

  useEffect(() => {
    if (profile?.id) {
      void loadUserMealSlots(profile.id);
    }
  }, [profile?.id, loadUserMealSlots]);

  const activeMealSlots = useMemo<UserMealSlot[]>(() => {
    if (userMealSlots.length > 0) return userMealSlots;
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({
      ...s,
      user_id: profile?.id || "",
    }));
  }, [userMealSlots, profile?.id]);

  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [alert, setAlert] = useState({ visible: false, title: "", message: "" });
  const [isPlannerSheetOpen, setIsPlannerSheetOpen] = useState(false);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [isLogSheetOpen, setIsLogSheetOpen] = useState(false);
  const [isLoggingMeal, setIsLoggingMeal] = useState(false);
  const [logServingsInput, setLogServingsInput] = useState("1");

  // Inline Edit Mode State
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editPrepTime, setEditPrepTime] = useState("");
  const [editCookTime, setEditCookTime] = useState("");
  const [editServings, setEditServings] = useState("");
  const [editIngredients, setEditIngredients] = useState("");
  const [editImagePreviewUri, setEditImagePreviewUri] = useState<string | null>(null);
  const [editImageBase64, setEditImageBase64] = useState<string | null>(null);
  const [editImageMimeType, setEditImageMimeType] = useState<string>("image/jpeg");
  const [isPhotoPickerOpen, setIsPhotoPickerOpen] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  useEffect(() => {
    async function loadRecipe() {
      if (!id) return;
      setIsLoading(true);
      try {
        const data = await fetchRecipeById(id);
        if (!data) throw new Error("Recipe not found.");
        setRecipe(data);
      } catch (err: any) {
        setAlert({
          visible: true,
          title: "RECIPE ERROR",
          message: err?.message || "Unable to retrieve recipe details.",
        });
      } finally {
        setIsLoading(false);
      }
    }
    loadRecipe();
  }, [id]);

  useEffect(() => {
    if (!profile?.id || !id) return;
    loadBookmarkedRecipes(profile.id).then((list) => {
      setIsBookmarked(list.some((r) => String(r.id) === String(id)));
    });
  }, [profile?.id, id]);

  const handleToggleBookmark = async () => {
    if (!profile?.id || !recipe) return;
    const res = await toggleBookmark(profile.id, recipe);
    setIsBookmarked(res.bookmarked);
    triggerSaveTick();
  };

  const handleLogToToday = async (slot: UserMealSlot) => {
    if (!profile?.id || !recipe) return;
    const { calories: cal, protein: prot, carbs: carb, fats: fat } = getMacrosPerServing(recipe);
    const parsedServings = parseFloat(logServingsInput.replace(",", "."));
    const servingsCount = Number.isFinite(parsedServings) && parsedServings > 0 ? parsedServings : 1;
    const dbMealType = capitalizeBaseCategory(slot.base_category) as MealType;
    const slotId = slot.id.startsWith("default-") ? null : slot.id;

    setIsLoggingMeal(true);
    try {
      await insertDailyLog(profile.id, {
        meal_type: dbMealType,
        slot_id: slotId,
        slot_label: slot.name,
        food_name: recipe.title || "Recipe Meal",
        calories: Math.round(cal * servingsCount),
        protein: Math.round(prot * servingsCount),
        carbs: Math.round(carb * servingsCount),
        fats: Math.round(fat * servingsCount),
        serving_size: servingsCount,
        serving_unit: "serving",
      });
      await useAppStore.getState().loadDailyLogsForDate(profile.id, getLocalDateString(), true);
      setIsLogSheetOpen(false);
      setLogServingsInput("1");
      triggerSaveTick();
    } catch (err: any) {
      Toast.show({
        type: "error",
        text1: "Log Failed",
        text2: err?.message || "Could not log recipe.",
      });
    } finally {
      setIsLoggingMeal(false);
    }
  };

  const handleConfirmAddToPlanner = async ({
    dayIndices,
    mealType,
    slotId,
    slotLabel,
    servings: chosenServings,
  }: {
    dayIndices: number[];
    mealType: MealType;
    slotId?: string | null;
    slotLabel?: string | null;
    servings: number;
  }) => {
    if (!recipe || !profile?.id || dayIndices.length === 0) return;
    try {
      if (tierLimits.maxShoppingListWeekly !== Infinity) {
        const AsyncStorage = (await import("@react-native-async-storage/async-storage")).default;
        const now = new Date();
        const yearStart = new Date(now.getFullYear(), 0, 1);
        const weekNum = Math.ceil(((now.getTime() - yearStart.getTime()) / 86400000 + yearStart.getDay() + 1) / 7);
        const key = `@weekly_recipes_added_${profile.id}_${now.getFullYear()}-W${weekNum}`;
        const raw = await AsyncStorage.getItem(key);
        const addedIds: string[] = raw ? JSON.parse(raw).map(String) : [];
        const recIdStr = String(recipe.id);
        if (!addedIds.includes(recIdStr)) {
          if (addedIds.length >= tierLimits.maxShoppingListWeekly) {
            setIsPlannerSheetOpen(false);
            setAlert({
              visible: true,
              title: "TIER LIMIT REACHED",
              message: getLimitReachedMessage("recipes", tierLimits.maxShoppingListWeekly),
            });
            return;
          }
          await AsyncStorage.setItem(key, JSON.stringify([...addedIds, recIdStr]));
        }
      }

      const macros = getMacrosPerServing(recipe);
      const rawIngs =
        recipe.ingredients.length > 0 ? recipe.ingredients : [`${recipe.title} ingredients`];

      await addMealsToPlanner(
        profile.id,
        getWeekStartDate(),
        dayIndices.map((dayIndex) => ({
          recipeId: String(recipe.id),
          title: recipe.title || "Meal",
          dayIndex,
          mealType,
          slotId: slotId ?? null,
          slotLabel: slotLabel ?? null,
          servings: chosenServings,
          calories: macros.calories,
          protein: macros.protein,
          carbs: macros.carbs,
          fats: macros.fats,
          ingredients: rawIngs,
          image_url: recipe.images?.[0] || recipe.image_url || null,
        }))
      );

      setIsPlannerSheetOpen(false);
      triggerSaveTick();
    } catch {
      Toast.show({
        type: "error",
        text1: "Planner Error",
        text2: "Failed to add recipe to weekly planner.",
      });
    }
  };

  const handleOpenEdit = () => {
    if (!recipe) return;
    setEditTitle(recipe.title || "");
    setEditPrepTime(recipe.prep_time || "");
    setEditCookTime(recipe.cook_time || "");
    setEditServings(String(recipe.servings || 1));
    setEditIngredients((recipe.ingredients || []).join("\n"));
    setEditImagePreviewUri(null);
    setEditImageBase64(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditImagePreviewUri(null);
    setEditImageBase64(null);
  };

  const handlePickRecipePhoto = async (source: "camera" | "library") => {
    setIsPhotoPickerOpen(false);
    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);

      let pickerResult: ImagePicker.ImagePickerResult;
      if (source === "camera") {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== "granted") {
          Toast.show({
            type: "error",
            text1: "Permission Required",
            text2: "Camera access is needed to take a recipe photo.",
          });
          return;
        }
        pickerResult = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [16, 9],
          quality: 0.8,
        });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== "granted") {
          Toast.show({
            type: "error",
            text1: "Permission Required",
            text2: "Photo library access is needed to select a recipe photo.",
          });
          return;
        }
        pickerResult = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [16, 9],
          quality: 0.8,
        });
      }

      if (!pickerResult.canceled && pickerResult.assets?.[0]) {
        const asset = pickerResult.assets[0];
        const prepared = await prepareImageForUpload(asset.uri, {
          maxWidth: 1600,
          compress: 0.78,
          reportedSize: asset.fileSize,
        });
        setEditImagePreviewUri(prepared.uri);
        setEditImageBase64(prepared.base64);
        setEditImageMimeType(prepared.mimeType);
      }
    } catch (err: any) {
      Toast.show({
        type: "error",
        text1: "Photo Error",
        text2: err?.message || "Could not process the selected photo.",
      });
    }
  };

  const handleSaveEdit = async () => {
    if (!recipe || !id) return;
    if (!editTitle.trim()) {
      setAlert({
        visible: true,
        title: "VALIDATION ERROR",
        message: "Recipe title cannot be empty.",
      });
      return;
    }

    setIsSavingEdit(true);
    try {
      let uploadedImageUrl: string | undefined;
      if (editImageBase64 && profile?.id) {
        const url = await uploadRecipeImage(profile.id, editImageBase64, editImageMimeType);
        if (!url) {
          throw new Error("Could not upload the new recipe photo. Please try again.");
        }
        uploadedImageUrl = url;
      }

      const parsedIngredients = editIngredients
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      const parsedServings = Math.max(1, parseInt(editServings, 10) || 1);

      const { data, error } = await updateRecipe(id, {
        title: editTitle.trim(),
        prep_time: editPrepTime.trim() || "N/A",
        cook_time: editCookTime.trim() || "N/A",
        servings: parsedServings,
        ingredients: parsedIngredients,
        ...(uploadedImageUrl ? { image_url: uploadedImageUrl } : {}),
      });

      if (error || !data) {
        throw new Error(error || "Failed to update recipe in database.");
      }

      setRecipe((prev) =>
        prev
          ? {
              ...prev,
              title: editTitle.trim(),
              prep_time: editPrepTime.trim() || "N/A",
              cook_time: editCookTime.trim() || "N/A",
              servings: parsedServings,
              ingredients: parsedIngredients,
              ...(uploadedImageUrl
                ? {
                    image_url: uploadedImageUrl,
                    images: [uploadedImageUrl],
                    has_valid_image: true,
                  }
                : {}),
            }
          : data
      );

      setIsEditing(false);
      setEditImagePreviewUri(null);
      setEditImageBase64(null);
      triggerSaveTick();
    } catch (err: any) {
      setAlert({
        visible: true,
        title: "UPDATE ERROR",
        message: err?.message || "Failed to save recipe edits.",
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  if (isLoading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>LOADING RECIPE INTEL...</Text>
      </View>
    );
  }

  if (!recipe) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
        <Text style={styles.errorTitle}>RECIPE UNAVAILABLE</Text>
        <TouchableOpacity style={styles.backBtnFallback} onPress={() => router.back()}>
          <Text style={styles.backBtnText}>RETURN TO DISCOVERY</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const rawCover = recipe.images?.[0] || recipe.image_url;
  const coverImage = editImagePreviewUri
    ? editImagePreviewUri
    : typeof rawCover === "string" && rawCover.trim().length > 0
      ? rawCover.trim()
      : null;
  const timeFormatted = getCombinedTotalTime(recipe.prep_time, recipe.cook_time, recipe.total_time);
  const { calories, protein, carbs, fats, servings } = getMacrosPerServing(recipe);
  const isOwner = Boolean(recipe.user_id && profile?.id && recipe.user_id === profile.id);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.heroContainer}>
          {coverImage ? (
            <Image
              source={{ uri: coverImage }}
              style={styles.heroImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={200}
            />
          ) : (
            <View style={styles.heroFallback}>
              <Ionicons name="fast-food-outline" size={64} color={colors.textMuted} />
            </View>
          )}

          <TouchableOpacity
            style={[styles.floatingBackBtn, { top: insets.top + 10 }]}
            onPress={() => (isEditing ? handleCancelEdit() : router.back())}
            activeOpacity={0.8}
            accessibilityLabel={isEditing ? "Cancel editing" : "Back to recipes"}
          >
            <Ionicons name={isEditing ? "close" : "arrow-back"} size={22} color={colors.text} />
          </TouchableOpacity>

          {isOwner ? (
            isEditing ? (
              <View style={[styles.floatingEditActions, { top: insets.top + 10 }]}>
                <TouchableOpacity
                  style={styles.headerActionCancelBtn}
                  onPress={handleCancelEdit}
                  disabled={isSavingEdit}
                  activeOpacity={0.8}
                >
                  <Text style={styles.headerActionCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.headerActionSaveBtn, isSavingEdit && styles.btnDisabled]}
                  onPress={handleSaveEdit}
                  disabled={isSavingEdit}
                  activeOpacity={0.85}
                >
                  {isSavingEdit ? (
                    <ActivityIndicator size="small" color={colors.background} />
                  ) : (
                    <Text style={styles.headerActionSaveText}>Save</Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.floatingEditBtn, { top: insets.top + 10, right: 82 }]}
                  onPress={handleToggleBookmark}
                  activeOpacity={0.8}
                  accessibilityLabel={isBookmarked ? "Remove bookmark" : "Bookmark recipe"}
                >
                  <Ionicons
                    name={isBookmarked ? "bookmark" : "bookmark-outline"}
                    size={18}
                    color={isBookmarked ? colors.primary : colors.text}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.floatingEditPill, { top: insets.top + 10 }]}
                  onPress={handleOpenEdit}
                  activeOpacity={0.8}
                  accessibilityLabel="Edit recipe"
                >
                  <Ionicons name="pencil" size={14} color={colors.text} />
                  <Text style={styles.floatingEditPillText}>Edit</Text>
                </TouchableOpacity>
              </>
            )
          ) : (
            <TouchableOpacity
              style={[styles.floatingEditBtn, { top: insets.top + 10 }]}
              onPress={handleToggleBookmark}
              activeOpacity={0.8}
              accessibilityLabel={isBookmarked ? "Remove bookmark" : "Bookmark recipe"}
            >
              <Ionicons
                name={isBookmarked ? "bookmark" : "bookmark-outline"}
                size={18}
                color={isBookmarked ? colors.primary : colors.text}
              />
            </TouchableOpacity>
          )}

          {isEditing ? (
            <TouchableOpacity
              style={styles.changePhotoBtn}
              onPress={() => setIsPhotoPickerOpen(true)}
              activeOpacity={0.85}
            >
              <Ionicons name="camera-outline" size={15} color={colors.text} />
              <Text style={styles.changePhotoBtnText}>Change photo</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.heroBadge}>
              <Ionicons name="time-outline" size={14} color={isDark ? colors.text : colors.onPrimary} />
              <Text style={[styles.heroBadgeText, { color: isDark ? colors.text : colors.onPrimary }]}>{timeFormatted}</Text>
            </View>
          )}
        </View>

        {isEditing ? (
          <View style={styles.inlineEditSection}>
            <Text style={styles.inputLabel}>RECIPE TITLE</Text>
            <TextInput
              style={styles.input}
              value={editTitle}
              onChangeText={setEditTitle}
              placeholder="Recipe Title"
              placeholderTextColor={colors.textMuted}
              maxLength={120}
            />

            <View style={styles.modalRow}>
              <View style={styles.modalHalfCol}>
                <Text style={styles.inputLabel}>PREP TIME</Text>
                <TextInput
                  style={styles.input}
                  value={editPrepTime}
                  onChangeText={setEditPrepTime}
                  placeholder="e.g. 15 mins"
                  placeholderTextColor={colors.textMuted}
                  maxLength={32}
                />
              </View>

              <View style={styles.modalHalfCol}>
                <Text style={styles.inputLabel}>COOK TIME</Text>
                <TextInput
                  style={styles.input}
                  value={editCookTime}
                  onChangeText={setEditCookTime}
                  placeholder="e.g. 30 mins"
                  placeholderTextColor={colors.textMuted}
                  maxLength={32}
                />
              </View>
            </View>

            <Text style={styles.inputLabel}>SERVINGS</Text>
            <TextInput
              style={styles.input}
              value={editServings}
              onChangeText={setEditServings}
              placeholder="4"
              keyboardType="numeric"
              placeholderTextColor={colors.textMuted}
              maxLength={4}
            />

            <Text style={styles.inputLabel}>INGREDIENTS (ONE PER LINE)</Text>
            <TextInput
              style={[styles.input, styles.multilineInput]}
              value={editIngredients}
              onChangeText={setEditIngredients}
              placeholder="400g Chicken breast&#10;1 tbsp Olive oil&#10;..."
              placeholderTextColor={colors.textMuted}
              multiline
              numberOfLines={8}
              textAlignVertical="top"
              maxLength={4000}
            />
          </View>
        ) : (
          <>
        <View style={styles.header}>
          <Text style={styles.title}>{recipe.title}</Text>

          <View style={styles.servingsRow}>
            <View style={styles.servingsTag}>
              <Ionicons name="people-outline" size={14} color={colors.textSecondary} />
              <Text style={styles.servingsText}>{servings} {servings === 1 ? "Serving" : "Servings"}</Text>
            </View>
            {recipe.prep_time && recipe.prep_time !== "N/A" && (
              <View style={styles.servingsTag}>
                <Ionicons name="timer-outline" size={14} color={colors.textSecondary} />
                <Text style={styles.servingsText}>Prep: {recipe.prep_time}</Text>
              </View>
            )}
            {recipe.cook_time && recipe.cook_time !== "N/A" && (
              <View style={styles.servingsTag}>
                <Ionicons name="flame-outline" size={14} color={colors.textSecondary} />
                <Text style={styles.servingsText}>Cook: {recipe.cook_time}</Text>
              </View>
            )}
          </View>

          <View style={styles.macroGrid}>
            <View style={styles.macroCard}>
              <Text style={styles.macroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{calories}</Text>
              <Text style={styles.macroLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>CALORIES</Text>
            </View>
            <View style={[styles.macroCard, styles.proteinCard]}>
              <Text style={[styles.macroValue, styles.proteinValue]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{protein}g</Text>
              <Text style={[styles.macroLabel, styles.proteinLabel]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>PROTEIN</Text>
            </View>
            <View style={styles.macroCard}>
              <Text style={styles.macroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{carbs}g</Text>
              <Text style={styles.macroLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>CARBS</Text>
            </View>
            <View style={styles.macroCard}>
              <Text style={styles.macroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{fats}g</Text>
              <Text style={styles.macroLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>FATS</Text>
            </View>
          </View>
        </View>

        <View style={styles.actionSection}>
          <TouchableOpacity
            style={[styles.addToListBtn, { backgroundColor: colors.primary }]}
            onPress={() => setIsLogSheetOpen(true)}
            activeOpacity={0.85}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.onPrimary} />
            <Text style={[styles.addToListBtnText, { color: colors.onPrimary }]} numberOfLines={1}>
              Log Meal
            </Text>
          </TouchableOpacity>

          <View style={{ flexDirection: "row", gap: 10 }}>
            <TouchableOpacity
              style={[styles.addToListBtn, styles.editRecipeBtn, { flex: 1, paddingHorizontal: 10 }]}
              onPress={() => setIsPlannerSheetOpen(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="calendar-outline" size={17} color={colors.text} />
              <Text style={[styles.addToListBtnText, styles.editRecipeBtnText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                Add to Planner
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.addToListBtn, styles.editRecipeBtn, { flex: 1, paddingHorizontal: 10 }]}
              onPress={() => router.push({ pathname: "/recipe/cooking-mode", params: { id } })}
              activeOpacity={0.8}
            >
              <Ionicons name="flame-outline" size={17} color={colors.primary} />
              <Text style={[styles.addToListBtnText, styles.editRecipeBtnText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                Cook Mode
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="basket-outline" size={18} color={colors.primary} />
            <Text style={styles.sectionTitle}>INGREDIENTS</Text>
            <Text style={styles.sectionCounter}>({recipe.ingredients.length})</Text>
          </View>

          <View style={styles.ingredientsBox}>
            {recipe.ingredients.length > 0 ? (
              recipe.ingredients.map((ingredient, index) => (
                <View key={index} style={styles.ingredientRow}>
                  <View style={styles.bullet} />
                  <Text style={styles.ingredientText}>{ingredient}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.emptyText}>Standard pantry staples required.</Text>
            )}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="reader-outline" size={18} color={colors.primary} />
            <Text style={styles.sectionTitle}>PREPARATION METHOD</Text>
            <Text style={styles.sectionCounter}>({recipe.instructions.length} Steps)</Text>
          </View>

          <View style={styles.instructionsBox}>
            {recipe.instructions.length > 0 ? (
              recipe.instructions.map((step, index) => (
                <View key={index} style={styles.instructionStep}>
                  <View style={styles.stepBadge}>
                    <Text style={styles.stepBadgeText}>{index + 1}</Text>
                  </View>
                  <Text style={styles.stepText}>{step}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.emptyText}>Cook and prepare to preference.</Text>
            )}
          </View>
        </View>
          </>
        )}
      </ScrollView>

      <BottomSheetModal
        visible={isPhotoPickerOpen}
        onClose={() => setIsPhotoPickerOpen(false)}
      >
        <View
          style={[
            styles.photoPickerSheet,
            { paddingBottom: Math.max(insets.bottom, 12) + 16 },
          ]}
        >
          <Text style={styles.photoPickerTitle}>Change Recipe Photo</Text>
          <TouchableOpacity
            style={styles.photoPickerOpt}
            onPress={() => handlePickRecipePhoto("camera")}
            activeOpacity={0.75}
          >
            <Ionicons name="camera-outline" size={22} color={colors.primary} />
            <Text style={styles.photoPickerOptText}>Take a Photo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.photoPickerOpt}
            onPress={() => handlePickRecipePhoto("library")}
            activeOpacity={0.75}
          >
            <Ionicons name="image-outline" size={22} color={colors.primary} />
            <Text style={styles.photoPickerOptText}>Choose from Library</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.photoPickerCancelBtn}
            onPress={() => setIsPhotoPickerOpen(false)}
            activeOpacity={0.75}
          >
            <Text style={styles.photoPickerCancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      <BottomSheetModal
        visible={isLogSheetOpen}
        onClose={() => setIsLogSheetOpen(false)}
      >
        <View style={styles.logSheetContainer}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              padding: 20,
              paddingBottom: Math.max(insets.bottom, 12) + 20,
            }}
          >
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>LOG MEAL</Text>
            <TouchableOpacity
              onPress={() => setIsLogSheetOpen(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          <Text style={styles.inputLabel}>SERVINGS</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 }}>
            {[0.5, 1, 1.5, 2].map((preset) => {
              const parsed = parseFloat(logServingsInput.replace(",", ".")) || 1;
              const active = Math.abs(parsed - preset) < 0.01;
              return (
                <TouchableOpacity
                  key={preset}
                  onPress={() => setLogServingsInput(String(preset))}
                  style={{
                    flex: 1,
                    minHeight: 42,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: active ? colors.primary : colors.cardBorder,
                    backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontWeight: "800", fontSize: 12, color: active ? colors.onPrimary : colors.text }}>
                    {preset}x
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
            <Text style={[styles.inputLabel, { marginTop: 0, marginBottom: 0 }]}>CUSTOM SERVINGS</Text>
            <TextInput
              style={[styles.input, { width: 88, textAlign: "center", fontWeight: "800" }]}
              value={logServingsInput}
              onChangeText={setLogServingsInput}
              keyboardType="decimal-pad"
              placeholder="1"
              placeholderTextColor={colors.textMuted}
            />
          </View>

          {(() => {
            const mult = Math.max(0.1, parseFloat(logServingsInput.replace(",", ".")) || 1);
            return (
              <Text style={[styles.inputLabel, { marginTop: 0, marginBottom: 12 }]}>
                {mult} {mult === 1 ? "SERVING" : "SERVINGS"} · {Math.round(calories * mult)} KCAL · {Math.round(protein * mult)}G PROTEIN · {Math.round(carbs * mult)}G CARBS · {Math.round(fats * mult)}G FAT
              </Text>
            );
          })()}

          <View style={{ gap: 10 }}>
            {activeMealSlots.map((slot) => (
              <TouchableOpacity
                key={slot.id}
                disabled={isLoggingMeal}
                onPress={() => handleLogToToday(slot)}
                activeOpacity={0.8}
                style={[
                  styles.addToListBtn,
                  { backgroundColor: colors.surfaceSubtle, borderWidth: 1, borderColor: colors.cardBorder },
                ]}
              >
                <Ionicons name="restaurant-outline" size={16} color={colors.primaryText} />
                <Text style={[styles.addToListBtnText, { color: colors.text }]}>
                  Add to {slot.name}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          </ScrollView>
        </View>
      </BottomSheetModal>

      <AddToPlannerSheet
        visible={isPlannerSheetOpen}
        recipe={recipe}
        onClose={() => setIsPlannerSheetOpen(false)}
        onConfirm={handleConfirmAddToPlanner}
      />

      <CustomAlert
        visible={alert.visible}
        title={alert.title}
        message={alert.message}
        buttonText="CONTINUE"
        onClose={() => setAlert({ visible: false, title: "", message: "" })}
      />
    </KeyboardAvoidingView>
  );
}

const { width: SCREEN_WIDTH } = Dimensions.get("window");

const createStyles = (colors: any, isDark: boolean) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: { flexGrow: 1 },
    center: {
      flex: 1,
      backgroundColor: colors.background,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 24,
    },
    loadingText: {
      marginTop: 14,
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 1,
    },
    errorTitle: {
      marginTop: 12,
      fontSize: 16,
      fontWeight: "800",
      color: colors.text,
      letterSpacing: 0.5,
    },
    backBtnFallback: {
      marginTop: 20,
      backgroundColor: colors.primary,
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 8,
    },
    backBtnText: {
      color: colors.onPrimary,
      fontSize: 12,
      fontWeight: "800",
    },
    heroContainer: {
      width: SCREEN_WIDTH,
      height: 260,
      backgroundColor: colors.surfaceSubtle,
      position: "relative",
    },
    heroImage: {
      width: "100%",
      height: "100%",
    },
    heroFallback: {
      width: "100%",
      height: "100%",
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: colors.surfaceSubtle,
    },
    floatingBackBtn: {
      position: "absolute",
      left: 16,
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: isDark ? "rgba(10, 10, 10, 0.75)" : "rgba(255, 255, 255, 0.85)",
      borderWidth: 1,
      borderColor: colors.cardBorder,
      justifyContent: "center",
      alignItems: "center",
      zIndex: 10,
    },
    floatingEditBtn: {
      position: "absolute",
      right: 16,
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: isDark ? "rgba(10, 10, 10, 0.75)" : "rgba(255, 255, 255, 0.85)",
      borderWidth: 1,
      borderColor: colors.cardBorder,
      justifyContent: "center",
      alignItems: "center",
      zIndex: 10,
    },
    heroBadge: {
      position: "absolute",
      bottom: 14,
      right: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(2, 6, 23, 0.78)",
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.16)",
    },
    heroBadgeText: {
      fontSize: 12,
      fontWeight: "800",
    },
    header: {
      padding: 20,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderSubtle,
      backgroundColor: colors.background,
    },
    title: {
      fontSize: 22,
      fontWeight: "900",
      color: colors.text,
      lineHeight: 28,
    },
    servingsRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      marginTop: 10,
      gap: 10,
    },
    servingsTag: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.surfaceSubtle,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.cardBorder,
    },
    servingsText: {
      color: colors.textSecondary,
      fontSize: 11,
      fontWeight: "700",
    },
    macroGrid: {
      flexDirection: "row",
      gap: 8,
      marginTop: 18,
    },
    macroCard: {
      flex: 1,
      backgroundColor: colors.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      paddingVertical: 10,
      paddingHorizontal: 4,
      alignItems: "center",
    },
    macroValue: {
      fontSize: 16,
      fontWeight: "900",
      color: colors.text,
    },
    macroLabel: {
      fontSize: 9,
      fontWeight: "800",
      color: colors.textMuted,
      marginTop: 3,
      letterSpacing: 0.4,
    },
    proteinCard: {
      borderColor: colors.primaryBorder,
      backgroundColor: colors.primarySoft,
    },
    proteinValue: { color: colors.primaryText },
    proteinLabel: { color: colors.primaryText },
    actionSection: {
      paddingHorizontal: 20,
      marginTop: 16,
      gap: 10,
    },
    addToListBtn: {
      backgroundColor: colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 14,
      borderRadius: 12,
      gap: 8,
    },
    startCookingBtn: {
      backgroundColor: "#facc15",
    },
    editRecipeBtn: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.cardBorder,
    },
    editRecipeBtnText: {
      color: colors.text,
    },
    addToListBtnText: {
      fontSize: 13,
      fontWeight: "900",
      letterSpacing: 0.5,
    },
    btnDisabled: { opacity: 0.6 },
    section: {
      paddingHorizontal: 20,
      marginTop: 24,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 12,
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.text,
      letterSpacing: 0.8,
    },
    sectionCounter: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textMuted,
    },
    ingredientsBox: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      padding: 16,
      gap: 12,
    },
    ingredientRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    bullet: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.primary,
      marginTop: 7,
    },
    ingredientText: {
      flex: 1,
      fontSize: 13,
      color: colors.text,
      lineHeight: 20,
      fontWeight: "500",
    },
    instructionsBox: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      padding: 16,
      gap: 16,
    },
    instructionStep: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
    },
    stepBadge: {
      minWidth: 28,
      minHeight: 28,
      paddingHorizontal: 6,
      borderRadius: 14,
      backgroundColor: colors.primaryMuted,
      borderWidth: 1,
      borderColor: colors.primary,
      justifyContent: "center",
      alignItems: "center",
      marginTop: 2,
    },
    stepBadgeText: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.primaryText,
    },
    stepText: {
      flex: 1,
      fontSize: 13,
      color: colors.text,
      lineHeight: 20,
      fontWeight: "500",
    },
    emptyText: {
      fontSize: 12,
      color: colors.textMuted,
      fontStyle: "italic",
    },

    // Modal Styles
    modalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0, 0, 0, 0.6)",
      justifyContent: "flex-end",
    },
    modalContent: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderWidth: 1,
      borderColor: colors.cardBorder,
      padding: 20,
      maxHeight: "85%",
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderSubtle,
    },
    modalTitle: {
      fontSize: 16,
      fontWeight: "900",
      color: colors.text,
      letterSpacing: 0.5,
    },
    modalFormContent: {
      paddingTop: 12,
      paddingBottom: 24,
    },
    modalRow: {
      flexDirection: "row",
      gap: 12,
    },
    modalHalfCol: {
      flex: 1,
    },
    inputLabel: {
      fontSize: 11,
      fontWeight: "800",
      color: colors.textSecondary,
      marginTop: 14,
      marginBottom: 6,
      letterSpacing: 0.5,
    },
    input: {
      backgroundColor: colors.inputBg,
      borderColor: colors.inputBorder,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 14,
    },
    multilineInput: {
      minHeight: 120,
      lineHeight: 20,
    },
    modalBtnRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 24,
    },
    modalCancelBtn: {
      flex: 1,
      paddingVertical: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.card,
    },
    modalCancelBtnText: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.textSecondary,
      letterSpacing: 0.5,
    },
    modalSaveBtn: {
      flex: 1.5,
      paddingVertical: 14,
      borderRadius: 10,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    modalSaveBtnText: {
      fontSize: 13,
      fontWeight: "900",
      color: colors.onPrimary,
      letterSpacing: 0.5,
    },
    floatingEditPill: {
      position: "absolute",
      right: 16,
      minHeight: 40,
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderRadius: 20,
      backgroundColor: isDark ? "rgba(10, 10, 10, 0.78)" : "rgba(255, 255, 255, 0.9)",
      borderWidth: 1,
      borderColor: colors.cardBorder,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      zIndex: 10,
    },
    floatingEditPillText: {
      color: colors.text,
      fontSize: 13,
      fontWeight: "800",
    },
    floatingEditActions: {
      position: "absolute",
      right: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      zIndex: 10,
    },
    headerActionCancelBtn: {
      minHeight: 38,
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderRadius: 19,
      backgroundColor: isDark ? "rgba(10, 10, 10, 0.8)" : "rgba(255, 255, 255, 0.92)",
      borderWidth: 1,
      borderColor: colors.cardBorder,
      justifyContent: "center",
      alignItems: "center",
    },
    headerActionCancelText: {
      color: colors.text,
      fontSize: 13,
      fontWeight: "700",
    },
    headerActionSaveBtn: {
      height: 38,
      paddingHorizontal: 16,
      borderRadius: 19,
      backgroundColor: colors.primary,
      justifyContent: "center",
      alignItems: "center",
      minWidth: 68,
    },
    headerActionSaveText: {
      color: colors.onPrimary,
      fontSize: 13,
      fontWeight: "800",
    },
    changePhotoBtn: {
      position: "absolute",
      bottom: 14,
      right: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: isDark ? "rgba(10, 10, 10, 0.85)" : "rgba(255, 255, 255, 0.92)",
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.cardBorder,
    },
    changePhotoBtnText: {
      color: colors.text,
      fontSize: 12,
      fontWeight: "800",
    },
    inlineEditSection: {
      padding: 20,
      gap: 4,
    },
    logSheetContainer: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.cardBorder,
    },
    photoPickerSheet: {
      backgroundColor: colors.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.cardBorder,
      padding: 20,
      gap: 10,
    },
    photoPickerTitle: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.text,
      textAlign: "center",
      marginBottom: 6,
    },
    photoPickerOpt: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 12,
      gap: 12,
    },
    photoPickerOptText: {
      fontSize: 15,
      fontWeight: "600",
      color: colors.text,
    },
    photoPickerCancelBtn: {
      marginTop: 4,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: colors.surfaceSubtle,
      alignItems: "center",
    },
    photoPickerCancelText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.textSecondary,
    },
  });
