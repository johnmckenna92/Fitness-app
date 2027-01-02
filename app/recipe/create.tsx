import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { AutomationPausedBanner } from "../../components/maintenance/AutomationPausedBanner";
import {
  IngredientPickerModal,
  RecipeIngredientItem,
} from "../../components/recipes/IngredientPickerModal";
import { AppText } from "../../components/ui/AppText";
import { OfflineNoticeBanner } from "../../components/ui/OfflineNoticeBanner";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { useAuth } from "../../ctx/AuthContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { uploadRecipeImage } from "../../lib/storage";
import { supabase } from "../../lib/supabase";
import {
  createCustomRecipe,
  fetchRecipeById,
  invalidateRecipeCache,
  updateRecipe,
} from "../../services/recipeService";
import { parseEdgeFunctionError } from "../../utils/edgeFunctionError";
import { triggerHaptic } from "../../utils/haptics";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import { prepareImageForUpload } from "../../utils/mediaUpload";

const MEAL_TYPE_OPTIONS = ["Breakfast", "Lunch", "Dinner", "Snack"] as const;
const CREATE_DRAFT_PREFIX = "@create_recipe_draft_v1_";

interface CreateRecipeDraft {
  title: string;
  servings: number;
  prepMins: string;
  cookMins: string;
  mealTypes: string[];
  ingredients: RecipeIngredientItem[];
  steps: string[];
  photoPreviewUri: string | null;
  updatedAt: number;
}

export default function CreateRecipeScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId?: string }>();
  const isEditMode = Boolean(recipeId);
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { profile, suppressLockForPicker } = useAuth();
  const { status: systemStatus, markAiPausedLocally } = useSystemStatus();
  const { hasFeature, shouldShowPaywall, isActiveTrainerLinked } = useEntitlements();
  const { isOffline } = useNetworkStatus();
  const hasVoiceFeature = hasFeature("smart_label_scanner");

  const [isInitialLoading, setIsInitialLoading] = useState(isEditMode);
  const [title, setTitle] = useState("");
  const [servings, setServings] = useState(1);
  const [prepMins, setPrepMins] = useState("");
  const [cookMins, setCookMins] = useState("");
  const [mealTypes, setMealTypes] = useState<string[]>([]);
  const [ingredients, setIngredients] = useState<RecipeIngredientItem[]>([]);
  const [steps, setSteps] = useState<string[]>([]);
  const [newStepInput, setNewStepInput] = useState("");

  // Photo state
  const [existingImageUrl, setExistingImageUrl] = useState<string | null>(null);
  const [photoPreviewUri, setPhotoPreviewUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState("image/jpeg");
  const [photoRemoved, setPhotoRemoved] = useState(false);

  // Macro override / legacy preservation state
  const [manualMacrosEnabled, setManualMacrosEnabled] = useState(false);
  const [legacyTotalMacros, setLegacyTotalMacros] = useState({
    calories: 0,
    protein: 0,
    carbs: 0,
    fats: 0,
  });
  const [overrideCal, setOverrideCal] = useState("");
  const [overrideProt, setOverrideProt] = useState("");
  const [overrideCarbs, setOverrideCarbs] = useState("");
  const [overrideFats, setOverrideFats] = useState("");

  // Modals & Voice state
  const [pickerVisible, setPickerVisible] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [listeningTarget, setListeningTarget] = useState<"ingredients" | "steps">("ingredients");
  const [isParsingVoice, setIsParsingVoice] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [stepVoiceError, setStepVoiceError] = useState<string | null>(null);
  const [deletedIngredientUndo, setDeletedIngredientUndo] = useState<{
    item: RecipeIngredientItem;
    index: number;
  } | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const finalTranscriptRef = useRef("");
  const voiceTargetRef = useRef<"ingredients" | "steps">("ingredients");
  const isMountedRef = useRef(true);
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const draftHydratedRef = useRef(isEditMode);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // Ignore if not started
      }
    };
  }, []);

  // Restore local draft in create mode
  useEffect(() => {
    if (isEditMode || !profile?.id) {
      draftHydratedRef.current = true;
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(`${CREATE_DRAFT_PREFIX}${profile.id}`);
        if (!raw || cancelled) return;
        const parsed = JSON.parse(raw) as Partial<CreateRecipeDraft>;
        if (!parsed || typeof parsed !== "object") return;
        const hasContent =
          Boolean(parsed.title?.trim()) ||
          (Array.isArray(parsed.ingredients) && parsed.ingredients.length > 0) ||
          (Array.isArray(parsed.steps) && parsed.steps.length > 0) ||
          Boolean(parsed.photoPreviewUri);
        if (!hasContent) return;

        if (typeof parsed.title === "string") setTitle(parsed.title);
        if (typeof parsed.servings === "number" && parsed.servings >= 1) {
          setServings(Math.min(20, Math.round(parsed.servings)));
        }
        if (typeof parsed.prepMins === "string") setPrepMins(parsed.prepMins);
        if (typeof parsed.cookMins === "string") setCookMins(parsed.cookMins);
        if (Array.isArray(parsed.mealTypes)) setMealTypes(parsed.mealTypes.map(String));
        if (Array.isArray(parsed.ingredients)) setIngredients(parsed.ingredients);
        if (Array.isArray(parsed.steps)) setSteps(parsed.steps.map(String));
        if (typeof parsed.photoPreviewUri === "string" && parsed.photoPreviewUri.trim()) {
          const info = await FileSystem.getInfoAsync(parsed.photoPreviewUri).catch(() => ({ exists: false }));
          if (info.exists && !cancelled) {
            setPhotoPreviewUri(parsed.photoPreviewUri);
          }
        }
        if (!cancelled) setDraftRestored(true);
      } catch {
        // Ignore corrupt draft
      } finally {
        if (!cancelled) draftHydratedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEditMode, profile?.id]);

  // Debounced auto-save draft in create mode
  useEffect(() => {
    if (isEditMode || !draftHydratedRef.current || !profile?.id) return;
    const draftKey = `${CREATE_DRAFT_PREFIX}${profile.id}`;
    const hasContent =
      Boolean(title.trim()) ||
      Boolean(prepMins.trim()) ||
      Boolean(cookMins.trim()) ||
      mealTypes.length > 0 ||
      ingredients.length > 0 ||
      steps.length > 0 ||
      Boolean(photoPreviewUri);

    const timer = setTimeout(() => {
      if (!hasContent) {
        void AsyncStorage.removeItem(draftKey).catch(() => {});
        return;
      }
      const payload: CreateRecipeDraft = {
        title,
        servings,
        prepMins,
        cookMins,
        mealTypes,
        ingredients,
        steps,
        photoPreviewUri,
        updatedAt: Date.now(),
      };
      void AsyncStorage.setItem(draftKey, JSON.stringify(payload)).catch(() => {});
    }, 500);

    return () => clearTimeout(timer);
  }, [
    isEditMode,
    profile?.id,
    title,
    servings,
    prepMins,
    cookMins,
    mealTypes,
    ingredients,
    steps,
    photoPreviewUri,
  ]);

  const handleClearDraft = async () => {
    setTitle("");
    setServings(1);
    setPrepMins("");
    setCookMins("");
    setMealTypes([]);
    setIngredients([]);
    setSteps([]);
    setNewStepInput("");
    setPhotoPreviewUri(null);
    setPhotoBase64(null);
    setPhotoRemoved(false);
    setDraftRestored(false);
    setFormError(null);
    setTitleError(null);
    if (profile?.id) {
      await AsyncStorage.removeItem(`${CREATE_DRAFT_PREFIX}${profile.id}`).catch(() => {});
    }
  };

  useEffect(() => {
    if (!recipeId) return;
    let cancelled = false;
    (async () => {
      setIsInitialLoading(true);
      try {
        const rec = await fetchRecipeById(recipeId);
        if (!rec || cancelled) return;
        setTitle(rec.title || "");
        const recServings = Math.min(20, Math.max(1, Math.round(Number(rec.servings) || 1)));
        setServings(recServings);
        const pDigits = String(rec.prep_time || "").replace(/[^0-9]/g, "");
        const cDigits = String(rec.cook_time || "").replace(/[^0-9]/g, "");
        setPrepMins(pDigits);
        setCookMins(cDigits);
        setMealTypes(Array.isArray(rec.meal_types) ? rec.meal_types : []);
        const rawIngs = Array.isArray(rec.ingredients) ? rec.ingredients : [];
        setIngredients(
          rawIngs.map((txt, idx) => ({
            id: `legacy-${idx}-${Date.now()}`,
            display_text: String(txt),
            calories: null,
            protein: null,
            carbs: null,
            fats: null,
            macro_source: "legacy",
          }))
        );
        setSteps(Array.isArray(rec.instructions) ? rec.instructions.map(String) : []);
        setExistingImageUrl(
          typeof rec.image_url === "string" && rec.image_url.trim() ? rec.image_url.trim() : null
        );
        // Stored recipes hold per-serving macros in recipes table; preserve total = perServing * servings
        const totCal = Math.round((Number(rec.calories) || 0) * recServings);
        const totProt = Math.round((Number(rec.protein) || 0) * recServings);
        const totCarbs = Math.round((Number(rec.carbs) || 0) * recServings);
        const totFats = Math.round((Number(rec.fats) || 0) * recServings);
        setLegacyTotalMacros({ calories: totCal, protein: totProt, carbs: totCarbs, fats: totFats });
        setOverrideCal(String(Math.round(Number(rec.calories) || 0)));
        setOverrideProt(String(Math.round(Number(rec.protein) || 0)));
        setOverrideCarbs(String(Math.round(Number(rec.carbs) || 0)));
        setOverrideFats(String(Math.round(Number(rec.fats) || 0)));
      } catch {
        setFormError("Could not load this recipe for editing.");
      } finally {
        if (!cancelled) setIsInitialLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recipeId]);

  const parseDictatedTranscript = useCallback(
    async (transcriptText: string) => {
      const cleaned = transcriptText.trim();
      if (!cleaned) return;
      if (systemStatus.ai_paused || isOffline) {
        setVoiceError("Voice parsing requires an active internet connection.");
        return;
      }

      setIsParsingVoice(true);
      setVoiceError(null);
      try {
        const { data, error } = await supabase.functions.invoke("parse-recipe-ingredients", {
          body: { transcript: cleaned.slice(0, 1500) },
        });

        if (error) {
          const parsed = await parseEdgeFunctionError(error);
          if (parsed.status === 503 && parsed.code === "MAINTENANCE_PAUSED") {
            markAiPausedLocally();
            return;
          }
          setVoiceError(parsed.message);
          return;
        }

        if (data?.error) {
          setVoiceError(String(data.error));
          return;
        }

        const parsedList = Array.isArray(data?.ingredients) ? data.ingredients : [];
        if (parsedList.length === 0) {
          setVoiceError("No ingredients were detected. Please try speaking clearly.");
          return;
        }

        const mapped: RecipeIngredientItem[] = parsedList.map((ing: any, idx: number) => ({
          id: `voice-${Date.now()}-${idx}`,
          display_text: String(ing.display_text || "Ingredient"),
          calories: Math.max(0, Math.round(Number(ing.calories) || 0)),
          protein: Math.max(0, Math.round((Number(ing.protein) || 0) * 10) / 10),
          carbs: Math.max(0, Math.round((Number(ing.carbs) || 0) * 10) / 10),
          fats: Math.max(0, Math.round((Number(ing.fats) || 0) * 10) / 10),
          macro_source: ing.macro_source === "cofid" ? "cofid" : "estimated",
        }));

        setIngredients((prev) => [...prev, ...mapped]);
        if (!title.trim() && typeof data?.title === "string" && data.title.trim()) {
          setTitle(data.title.trim().slice(0, 120));
        }
        if (typeof data?.servings === "number" && data.servings >= 1 && data.servings <= 20 && servings === 1) {
          setServings(Math.round(data.servings));
        }
        if (Array.isArray(data?.instructions) && data.instructions.length > 0) {
          setSteps((prev) => [...prev, ...data.instructions.map((s: unknown) => String(s).trim()).filter(Boolean)]);
        }
        setVoiceTranscript("");
        triggerHaptic("success");
      } catch {
        setVoiceError("Could not parse spoken ingredients right now. Please try again.");
      } finally {
        if (isMountedRef.current) setIsParsingVoice(false);
      }
    },
    [systemStatus.ai_paused, isOffline, markAiPausedLocally, title, servings]
  );

  useSpeechRecognitionEvent("result", (event) => {
    const text = event.results?.[0]?.transcript || "";
    setVoiceTranscript(text);
    if (event.isFinal) {
      finalTranscriptRef.current = text;
    }
  });

  useSpeechRecognitionEvent("end", () => {
    setIsListening(false);
    const toParse = (finalTranscriptRef.current || voiceTranscript).trim();
    finalTranscriptRef.current = "";
    if (!toParse) return;
    if (voiceTargetRef.current === "steps") {
      const spokenSteps = toParse
        .split(/(?<=[.!?])\s+|\bthen\b/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
      if (spokenSteps.length > 0) {
        setSteps((prev) => [...prev, ...spokenSteps]);
        triggerHaptic("success");
      }
      setVoiceTranscript("");
      return;
    }
    void parseDictatedTranscript(toParse);
  });

  useSpeechRecognitionEvent("error", (event) => {
    setIsListening(false);
    if (event.error !== "aborted" && event.error !== "no-speech") {
      const msg = "Voice recognition is unavailable on this device. You can type manually instead.";
      if (voiceTargetRef.current === "steps") {
        setStepVoiceError(msg);
      } else {
        setVoiceError(msg);
      }
    }
  });

  const handleMicPress = async (target: "ingredients" | "steps" = "ingredients") => {
    if (isListening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        setIsListening(false);
      }
      return;
    }

    if (!hasVoiceFeature) {
      triggerHaptic("warning");
      if (shouldShowPaywall()) {
        router.push({ pathname: "/subscription", params: { feature: "voice_recipe" } } as any);
      } else {
        showAppAlert("Tool Unavailable", "This tool is not currently enabled on your account.");
      }
      return;
    }

    if (target === "ingredients" && (systemStatus.ai_paused || isOffline)) {
      setVoiceError("Voice dictation requires an active internet connection.");
      return;
    }

    setVoiceError(null);
    setStepVoiceError(null);
    voiceTargetRef.current = target;
    setListeningTarget(target);
    try {
      const available = ExpoSpeechRecognitionModule.isRecognitionAvailable();
      if (!available) {
        const msg = "Speech recognition is not available on this device.";
        if (target === "steps") setStepVoiceError(msg);
        else setVoiceError(msg);
        return;
      }

      suppressLockForPicker();
      setIsIntentionalBackground(true);
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        const msg = "Microphone permission is required for voice dictation.";
        if (target === "steps") setStepVoiceError(msg);
        else setVoiceError(msg);
        return;
      }

      finalTranscriptRef.current = "";
      setVoiceTranscript("");
      setIsListening(true);
      ExpoSpeechRecognitionModule.start({
        lang: "en-GB",
        interimResults: true,
        continuous: false,
        recordingOptions: { persist: false },
      });
      triggerHaptic("light");
    } catch {
      setIsListening(false);
      const msg = "Could not start voice dictation. Please type manually instead.";
      if (target === "steps") setStepVoiceError(msg);
      else setVoiceError(msg);
    }
  };

  const handlePickPhoto = async (source: "camera" | "gallery") => {
    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      let res: ImagePicker.ImagePickerResult;

      if (source === "camera") {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          showAppAlert("Camera Permission", "Please allow camera access in settings to photograph your meal.");
          return;
        }
        res = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [16, 9],
          quality: 0.8,
        });
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          showAppAlert("Photo Library Permission", "Please allow photo library access in settings to choose a meal photo.");
          return;
        }
        res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [16, 9],
          quality: 0.8,
        });
      }

      if (!res.canceled && res.assets?.[0]) {
        const asset = res.assets[0];
        const prepared = await prepareImageForUpload(asset.uri, {
          maxWidth: 1600,
          compress: 0.78,
          reportedSize: asset.fileSize,
        });
        setPhotoPreviewUri(prepared.uri);
        setPhotoBase64(prepared.base64);
        setPhotoMimeType(prepared.mimeType);
        setPhotoRemoved(false);
        triggerHaptic("light");
      }
    } catch {
      showAppAlert("Photo Error", "Could not process that photo. Please try a smaller image.");
    }
  };

  const perServingMacros = useMemo(() => {
    if (manualMacrosEnabled) {
      return {
        calories: Math.max(0, Math.round(Number(overrideCal) || 0)),
        protein: Math.max(0, Math.round(Number(overrideProt) || 0)),
        carbs: Math.max(0, Math.round(Number(overrideCarbs) || 0)),
        fats: Math.max(0, Math.round(Number(overrideFats) || 0)),
      };
    }

    const hasLegacyItems = ingredients.some((i) => i.macro_source === "legacy");
    const addedCal = ingredients.reduce((sum, i) => sum + (i.calories ?? 0), 0);
    const addedProt = ingredients.reduce((sum, i) => sum + (i.protein ?? 0), 0);
    const addedCarbs = ingredients.reduce((sum, i) => sum + (i.carbs ?? 0), 0);
    const addedFats = ingredients.reduce((sum, i) => sum + (i.fats ?? 0), 0);

    const totalCal = (hasLegacyItems ? legacyTotalMacros.calories : 0) + addedCal;
    const totalProt = (hasLegacyItems ? legacyTotalMacros.protein : 0) + addedProt;
    const totalCarbs = (hasLegacyItems ? legacyTotalMacros.carbs : 0) + addedCarbs;
    const totalFats = (hasLegacyItems ? legacyTotalMacros.fats : 0) + addedFats;

    const div = Math.max(1, servings);
    return {
      calories: Math.round(totalCal / div),
      protein: Math.round(totalProt / div),
      carbs: Math.round(totalCarbs / div),
      fats: Math.round(totalFats / div),
    };
  }, [manualMacrosEnabled, overrideCal, overrideProt, overrideCarbs, overrideFats, ingredients, legacyTotalMacros, servings]);

  const handleSave = async () => {
    if (isOffline) {
      setFormError("Connect to the internet to save your recipe.");
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setTitleError("Please enter a recipe title.");
      setFormError(null);
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    setTitleError(null);
    if (ingredients.length === 0) {
      setFormError("Please add at least one ingredient.");
      return;
    }

    setFormError(null);
    setIsSaving(true);
    try {
      let effectiveBase64 = photoBase64;
      let effectiveMime = photoMimeType;
      if (!effectiveBase64 && photoPreviewUri && !photoRemoved) {
        const info = await FileSystem.getInfoAsync(photoPreviewUri).catch(() => ({ exists: false }));
        if (info.exists) {
          try {
            const prepared = await prepareImageForUpload(photoPreviewUri, {
              maxWidth: 1600,
              compress: 0.78,
            });
            effectiveBase64 = prepared.base64;
            effectiveMime = prepared.mimeType;
          } catch {
            effectiveBase64 = null;
          }
        }
      }

      let uploadedUri: string | null | undefined = undefined;
      if (effectiveBase64 && profile?.id) {
        const resUri = await uploadRecipeImage(profile.id, effectiveBase64, effectiveMime);
        if (!resUri) {
          setFormError("Could not upload your meal photo. Please try again.");
          setIsSaving(false);
          return;
        }
        uploadedUri = resUri;
      } else if (photoRemoved) {
        uploadedUri = null;
      }

      const prepStr = prepMins.trim() ? `${prepMins.trim()} mins` : "N/A";
      const cookStr = cookMins.trim() ? `${cookMins.trim()} mins` : "N/A";
      const totalNumeric = (parseInt(prepMins, 10) || 0) + (parseInt(cookMins, 10) || 0);
      const totalStr = totalNumeric > 0 ? `${totalNumeric} mins` : prepStr;
      const ingredientStrings = ingredients.map((i) => i.display_text);

      if (isEditMode && recipeId) {
        const { data, error } = await updateRecipe(recipeId, {
          title: trimmedTitle,
          servings,
          prep_time: prepStr,
          cook_time: cookStr,
          total_time: totalStr,
          meal_types: mealTypes,
          ingredients: ingredientStrings,
          ingredient_quantities: ingredientStrings,
          instructions: steps,
          calories: perServingMacros.calories,
          protein: perServingMacros.protein,
          carbs: perServingMacros.carbs,
          fats: perServingMacros.fats,
          ...(uploadedUri !== undefined ? { image_url: uploadedUri } : {}),
        });
        if (error || !data) {
          setFormError(error || "Could not update recipe right now.");
          return;
        }
        if (profile?.id) await invalidateRecipeCache(profile.id);
        triggerSaveTick();
        triggerHaptic("success");
        router.back();
        return;
      }

      const { data: created, error } = await createCustomRecipe({
        title: trimmedTitle,
        servings,
        prep_time: prepStr,
        cook_time: cookStr,
        total_time: totalStr,
        meal_types: mealTypes,
        ingredients: ingredientStrings,
        ingredient_quantities: ingredientStrings,
        instructions: steps,
        calories: perServingMacros.calories,
        protein: perServingMacros.protein,
        carbs: perServingMacros.carbs,
        fats: perServingMacros.fats,
        image_url: uploadedUri ?? null,
        images: uploadedUri ? [uploadedUri] : [],
        has_valid_image: Boolean(uploadedUri),
      });

      if (error || !created) {
        setFormError(error || "Could not save recipe right now.");
        return;
      }

      if (profile?.id) {
        await invalidateRecipeCache(profile.id);
        await AsyncStorage.removeItem(`${CREATE_DRAFT_PREFIX}${profile.id}`).catch(() => {});
      }
      triggerSaveTick();
      triggerHaptic("success");
      router.replace({
        pathname: "/recipe/[id]",
        params: { id: String(created.id) },
      } as any);
    } catch {
      setFormError("Unable to save recipe right now. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveIngredient = (ing: RecipeIngredientItem, index: number) => {
    setIngredients((prev) => prev.filter((x) => x.id !== ing.id));
    setDeletedIngredientUndo({ item: ing, index });
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setDeletedIngredientUndo(null);
      undoTimerRef.current = null;
    }, 5000);
  };

  const handleUndoIngredientDelete = () => {
    if (!deletedIngredientUndo) return;
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { item, index } = deletedIngredientUndo;
    setIngredients((prev) => {
      if (prev.some((x) => x.id === item.id)) return prev;
      const next = [...prev];
      const safeIdx = Math.max(0, Math.min(index, next.length));
      next.splice(safeIdx, 0, item);
      return next;
    });
    setDeletedIngredientUndo(null);
  };

  const displayPhotoUri = photoRemoved ? null : photoPreviewUri || existingImageUrl;

  if (isInitialLoading) {
    return (
      <View style={[st.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <AppText style={{ marginTop: 10, fontSize: 13, color: colors.textSecondary }}>
          Loading recipe...
        </AppText>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[st.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 12}
    >
      <ScreenHeader
        title={isEditMode ? "Edit Recipe" : "Create Recipe"}
        onBack={() => {
          if (!isSaving) router.back();
        }}
      />

      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[st.scrollContent, { paddingBottom: insets.bottom + 120 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {systemStatus.ai_paused && <AutomationPausedBanner />}
        {isOffline && (
          <OfflineNoticeBanner message="You are offline. You can build your recipe manually, and connect to search UK foods, use voice, or save." />
        )}
        {!isEditMode && draftRestored && (
          <View style={[st.draftBanner, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
            <AppText style={[st.draftBannerText, { color: colors.textSecondary }]}>
              Draft restored from your last session
            </AppText>
            <TouchableOpacity onPress={() => void handleClearDraft()} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
              <AppText style={[st.draftClearText, { color: colors.destructive }]}>Clear Draft</AppText>
            </TouchableOpacity>
          </View>
        )}

        {/* Recipe Details Card */}
        <View style={[st.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>RECIPE TITLE</AppText>
          <TextInput
            value={title}
            onChangeText={(t) => {
              setTitle(t);
              setTitleError(null);
              setFormError(null);
            }}
            placeholder="e.g. High-Protein Chicken Rice Bowl"
            placeholderTextColor={colors.textMuted}
            maxLength={120}
            style={[
              st.input,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: titleError ? colors.destructive : colors.cardBorder,
                color: colors.text,
              },
            ]}
          />
          {titleError ? (
            <AppText style={[st.inlineError, { color: colors.destructive }]}>{titleError}</AppText>
          ) : null}

          <View style={st.rowThree}>
            <View style={{ flex: 1.2 }}>
              <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>SERVINGS</AppText>
              <View style={[st.stepper, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                <TouchableOpacity
                  onPress={() => setServings((s) => Math.max(1, s - 1))}
                  style={st.stepBtn}
                >
                  <Ionicons name="remove" size={16} color={colors.text} />
                </TouchableOpacity>
                <AppText style={[st.stepVal, { color: colors.text }]}>{servings}</AppText>
                <TouchableOpacity
                  onPress={() => setServings((s) => Math.min(20, s + 1))}
                  style={st.stepBtn}
                >
                  <Ionicons name="add" size={16} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>PREP (MINS)</AppText>
              <TextInput
                value={prepMins}
                onChangeText={(t) => setPrepMins(t.replace(/[^0-9]/g, ""))}
                keyboardType="numeric"
                placeholder="10"
                placeholderTextColor={colors.textMuted}
                maxLength={4}
                style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
              />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>COOK (MINS)</AppText>
              <TextInput
                value={cookMins}
                onChangeText={(t) => setCookMins(t.replace(/[^0-9]/g, ""))}
                keyboardType="numeric"
                placeholder="15"
                placeholderTextColor={colors.textMuted}
                maxLength={4}
                style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
              />
            </View>
          </View>

          <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>MEAL TYPES</AppText>
          <View style={st.chipRow}>
            {MEAL_TYPE_OPTIONS.map((mt) => {
              const active = mealTypes.includes(mt);
              return (
                <TouchableOpacity
                  key={mt}
                  onPress={() =>
                    setMealTypes((prev) =>
                      prev.includes(mt) ? prev.filter((x) => x !== mt) : [...prev, mt]
                    )
                  }
                  style={[
                    st.chip,
                    {
                      backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                      borderColor: active ? colors.primaryBorder : colors.cardBorder,
                    },
                  ]}
                >
                  <AppText style={[st.chipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                    {mt}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>

          <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>MEAL PHOTO (OPTIONAL)</AppText>
          {displayPhotoUri ? (
            <View style={st.photoWrap}>
              <Image source={{ uri: displayPhotoUri }} style={st.photoImg} contentFit="cover" />
              <TouchableOpacity
                onPress={() => {
                  setPhotoPreviewUri(null);
                  setPhotoBase64(null);
                  setPhotoRemoved(true);
                }}
                style={[st.removePhotoBtn, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}
              >
                <Ionicons name="trash-outline" size={14} color={colors.destructive} />
                <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.destructive }}>Remove</AppText>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={st.photoBtnRow}>
              <TouchableOpacity
                onPress={() => handlePickPhoto("camera")}
                style={[st.photoActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
              >
                <Ionicons name="camera-outline" size={16} color={colors.primaryText} />
                <AppText style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>Camera</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handlePickPhoto("gallery")}
                style={[st.photoActionBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
              >
                <Ionicons name="images-outline" size={16} color={colors.primaryText} />
                <AppText style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>Gallery</AppText>
              </TouchableOpacity>
            </View>
          )}
        </View>


        {/* Per-Serving Macro Summary */}
        <View style={[st.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <View style={st.sectionHeaderRow}>
            <AppText style={[st.cardTitle, { color: colors.text }]}>Per Serving Macros</AppText>
            <TouchableOpacity
              onPress={() => {
                if (!manualMacrosEnabled) {
                  setOverrideCal(String(perServingMacros.calories));
                  setOverrideProt(String(perServingMacros.protein));
                  setOverrideCarbs(String(perServingMacros.carbs));
                  setOverrideFats(String(perServingMacros.fats));
                }
                setManualMacrosEnabled((v) => !v);
              }}
            >
              <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.primaryText }}>
                {manualMacrosEnabled ? "Auto-calculate" : "Edit manually"}
              </AppText>
            </TouchableOpacity>
          </View>

          {manualMacrosEnabled ? (
            <View style={st.macroEditRow}>
              <View style={st.macroEditCol}>
                <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>KCAL</AppText>
                <TextInput
                  value={overrideCal}
                  onChangeText={(t) => setOverrideCal(t.replace(/[^0-9]/g, ""))}
                  keyboardType="numeric"
                  maxLength={5}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
              <View style={st.macroEditCol}>
                <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>P (G)</AppText>
                <TextInput
                  value={overrideProt}
                  onChangeText={(t) => setOverrideProt(t.replace(/[^0-9]/g, ""))}
                  keyboardType="numeric"
                  maxLength={4}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
              <View style={st.macroEditCol}>
                <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>C (G)</AppText>
                <TextInput
                  value={overrideCarbs}
                  onChangeText={(t) => setOverrideCarbs(t.replace(/[^0-9]/g, ""))}
                  keyboardType="numeric"
                  maxLength={4}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
              <View style={st.macroEditCol}>
                <AppText style={[st.sectionLabel, { color: colors.textSecondary }]}>F (G)</AppText>
                <TextInput
                  value={overrideFats}
                  onChangeText={(t) => setOverrideFats(t.replace(/[^0-9]/g, ""))}
                  keyboardType="numeric"
                  maxLength={4}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
            </View>
          ) : (
            <View style={st.macroGrid}>
              <View style={st.macroBox}>
                <AppText style={[st.macroVal, { color: colors.text }]}>{perServingMacros.calories}</AppText>
                <AppText style={[st.macroLbl, { color: colors.textSecondary }]}>kcal</AppText>
              </View>
              <View style={st.macroBox}>
                <AppText style={[st.macroVal, { color: colors.text }]}>{perServingMacros.protein}g</AppText>
                <AppText style={[st.macroLbl, { color: colors.textSecondary }]}>Protein</AppText>
              </View>
              <View style={st.macroBox}>
                <AppText style={[st.macroVal, { color: colors.text }]}>{perServingMacros.carbs}g</AppText>
                <AppText style={[st.macroLbl, { color: colors.textSecondary }]}>Carbs</AppText>
              </View>
              <View style={st.macroBox}>
                <AppText style={[st.macroVal, { color: colors.text }]}>{perServingMacros.fats}g</AppText>
                <AppText style={[st.macroLbl, { color: colors.textSecondary }]}>Fats</AppText>
              </View>
            </View>
          )}
        </View>


        {/* Ingredients Card */}
        <View style={[st.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <View style={st.sectionHeaderRow}>
            <AppText style={[st.cardTitle, { color: colors.text }]}>
              Ingredients ({ingredients.length})
            </AppText>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {(!isActiveTrainerLinked || hasVoiceFeature) && (
                <TouchableOpacity
                  onPress={() => void handleMicPress("ingredients")}
                  disabled={isParsingVoice}
                  activeOpacity={0.8}
                  style={[
                    st.addSmallBtn,
                    {
                      backgroundColor:
                        isListening && listeningTarget === "ingredients"
                          ? colors.destructiveBg
                          : colors.surfaceSubtle,
                      borderColor:
                        isListening && listeningTarget === "ingredients"
                          ? colors.destructive
                          : colors.cardBorder,
                    },
                  ]}
                  accessibilityLabel={
                    isListening && listeningTarget === "ingredients"
                      ? "Stop ingredient voice dictation"
                      : "Dictate ingredients"
                  }
                >
                  {isParsingVoice ? (
                    <ActivityIndicator size="small" color={colors.primaryText} />
                  ) : (
                    <Ionicons
                      name={isListening && listeningTarget === "ingredients" ? "stop" : "mic-outline"}
                      size={14}
                      color={
                        isListening && listeningTarget === "ingredients"
                          ? colors.destructive
                          : colors.primaryText
                      }
                    />
                  )}
                  <AppText
                    style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color:
                        isListening && listeningTarget === "ingredients"
                          ? colors.destructive
                          : colors.text,
                    }}
                  >
                    {isListening && listeningTarget === "ingredients" ? "Stop" : "Voice"}
                  </AppText>
                  {!hasVoiceFeature &&
                    !isActiveTrainerLinked &&
                    !(isListening && listeningTarget === "ingredients") && (
                      <View style={[st.proPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                        <AppText style={[st.proPillText, { color: colors.primaryText }]}>PRO</AppText>
                      </View>
                    )}
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => setPickerVisible(true)}
                style={[st.addSmallBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              >
                <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.primaryText }}>Add</AppText>
              </TouchableOpacity>
            </View>
          </View>

          {(isListening && listeningTarget === "ingredients") || (voiceTranscript && listeningTarget === "ingredients") ? (
            <View style={[st.transcriptBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, marginBottom: 8 }]}>
              <AppText style={{ fontSize: 12, color: colors.text }}>
                {voiceTranscript || "Listening for ingredients..."}
              </AppText>
            </View>
          ) : null}

          {voiceError ? (
            <AppText style={[st.inlineError, { color: colors.destructive, marginBottom: 8 }]}>{voiceError}</AppText>
          ) : null}

          {deletedIngredientUndo && (
            <View style={[st.undoBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}>
              <AppText style={[st.undoText, { color: colors.text }]} numberOfLines={1}>
                Removed {deletedIngredientUndo.item.display_text}
              </AppText>
              <TouchableOpacity
                onPress={handleUndoIngredientDelete}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              >
                <AppText style={[st.undoBtnText, { color: colors.primaryText }]}>Undo</AppText>
              </TouchableOpacity>
            </View>
          )}

          {ingredients.length === 0 ? (
            <AppText style={{ fontSize: 13, color: colors.textSecondary, paddingVertical: 8 }}>
              Add ingredients from the UK food database, barcode scan, manual entry, or voice dictation.
            </AppText>
          ) : (
            ingredients.map((ing, idx) => (
              <View key={ing.id} style={[st.ingRow, { borderBottomColor: colors.borderSubtle }]}>
                <View style={{ flex: 1 }}>
                  <View style={st.ingTitleRow}>
                    <AppText style={[st.ingName, { color: colors.text }]}>{ing.display_text}</AppText>
                    {ing.macro_source === "estimated" && (
                      <View style={[st.estBadge, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
                        <AppText style={[st.estBadgeText, { color: colors.textSecondary }]}>Estimated</AppText>
                      </View>
                    )}
                  </View>
                  {ing.calories !== null && (
                    <AppText style={[st.ingMeta, { color: colors.textSecondary }]}>
                      {ing.calories} kcal · P {ing.protein ?? 0}g · C {ing.carbs ?? 0}g · F {ing.fats ?? 0}g
                    </AppText>
                  )}
                </View>
                <TouchableOpacity
                  onPress={() => handleRemoveIngredient(ing, idx)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={`Remove ${ing.display_text}`}
                >
                  <Ionicons name="close-circle-outline" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ))
          )}
        </View>

        {/* Optional Method Steps Card */}
        <View style={[st.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <View style={st.sectionHeaderRow}>
            <AppText style={[st.cardTitle, { color: colors.text }]}>
              Method Steps (Optional)
            </AppText>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {(!isActiveTrainerLinked || hasVoiceFeature) && (
                <TouchableOpacity
                  onPress={() => void handleMicPress("steps")}
                  activeOpacity={0.8}
                  style={[
                    st.addSmallBtn,
                    {
                      backgroundColor:
                        isListening && listeningTarget === "steps"
                          ? colors.destructiveBg
                          : colors.surfaceSubtle,
                      borderColor:
                        isListening && listeningTarget === "steps"
                          ? colors.destructive
                          : colors.cardBorder,
                    },
                  ]}
                  accessibilityLabel={
                    isListening && listeningTarget === "steps"
                      ? "Stop step voice dictation"
                      : "Dictate cooking step"
                  }
                >
                  <Ionicons
                    name={isListening && listeningTarget === "steps" ? "stop" : "mic-outline"}
                    size={14}
                    color={
                      isListening && listeningTarget === "steps"
                        ? colors.destructive
                        : colors.primaryText
                    }
                  />
                  <AppText
                    style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color:
                        isListening && listeningTarget === "steps"
                          ? colors.destructive
                          : colors.text,
                    }}
                  >
                    {isListening && listeningTarget === "steps" ? "Stop" : "Voice"}
                  </AppText>
                  {!hasVoiceFeature &&
                    !isActiveTrainerLinked &&
                    !(isListening && listeningTarget === "steps") && (
                      <View style={[st.proPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                        <AppText style={[st.proPillText, { color: colors.primaryText }]}>PRO</AppText>
                      </View>
                    )}
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => {
                  const s = newStepInput.trim();
                  if (!s) return;
                  setSteps((prev) => [...prev, s]);
                  setNewStepInput("");
                }}
                style={[st.addSmallBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
              >
                <AppText style={{ fontSize: 12, fontWeight: "700", color: colors.primaryText }}>Add</AppText>
              </TouchableOpacity>
            </View>
          </View>
          {steps.map((step, idx) => (
            <View key={`step-${idx}`} style={[st.stepRow, { borderBottomColor: colors.borderSubtle }]}>
              <AppText style={[st.stepNum, { color: colors.primaryText }]}>{idx + 1}.</AppText>
              <TextInput
                value={step}
                onChangeText={(txt) =>
                  setSteps((prev) => prev.map((s, i) => (i === idx ? txt : s)))
                }
                maxLength={300}
                multiline
                style={[st.stepEditInput, { color: colors.text }]}
              />
              <TouchableOpacity
                onPress={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close-circle-outline" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          ))}
          <View style={st.addStepRow}>
            <TextInput
              value={newStepInput}
              onChangeText={setNewStepInput}
              onSubmitEditing={() => {
                const s = newStepInput.trim();
                if (!s) return;
                setSteps((prev) => [...prev, s]);
                setNewStepInput("");
              }}
              returnKeyType="done"
              onFocus={() => {
                setTimeout(() => {
                  scrollViewRef.current?.scrollToEnd({ animated: true });
                }, 150);
              }}
              placeholder="Add a cooking step..."
              placeholderTextColor={colors.textMuted}
              maxLength={300}
              style={[st.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
            />
          </View>
          {(isListening && listeningTarget === "steps") || (voiceTranscript && listeningTarget === "steps") ? (
            <View style={[st.transcriptBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}>
              <AppText style={{ fontSize: 12, color: colors.text }}>
                {voiceTranscript || "Listening for cooking step..."}
              </AppText>
            </View>
          ) : null}
          {stepVoiceError ? (
            <AppText style={[st.inlineError, { color: colors.destructive }]}>{stepVoiceError}</AppText>
          ) : null}
        </View>


        {formError ? (
          <AppText style={[st.inlineError, { color: colors.destructive, marginBottom: 12 }]}>
            {formError}
          </AppText>
        ) : null}
      </ScrollView>

      {/* Bottom Save Bar */}
      <View
        style={[
          st.bottomBar,
          {
            paddingBottom: Math.max(insets.bottom, 12) + 8,
            backgroundColor: colors.background,
            borderTopColor: colors.cardBorder,
          },
        ]}
      >
        <TouchableOpacity
          onPress={handleSave}
          disabled={isSaving || isOffline}
          activeOpacity={0.85}
          style={[
            st.saveBtn,
            { backgroundColor: isOffline ? colors.surfaceSubtle : colors.primary, opacity: isSaving ? 0.7 : 1 },
          ]}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <AppText style={[st.saveBtnText, { color: isOffline ? colors.textMuted : colors.onPrimary }]}>
              {isEditMode ? "Save Changes" : "Save Private Recipe"}
            </AppText>
          )}
        </TouchableOpacity>
      </View>

      <IngredientPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onAddIngredient={(item) => setIngredients((prev) => [...prev, item])}
      />
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  scrollContent: { paddingHorizontal: 16, paddingTop: 14, gap: 14 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16 },
  cardTitle: { fontSize: 15, fontWeight: "800" },
  cardSub: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  voiceHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  voiceTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  proPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  proPillText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  micBtn: { width: 46, height: 46, borderRadius: 23, justifyContent: "center", alignItems: "center" },
  transcriptBox: { marginTop: 10, padding: 10, borderRadius: 10, borderWidth: 1 },
  inlineError: { fontSize: 12, fontWeight: "600", marginTop: 8 },
  sectionLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.4, marginTop: 10, marginBottom: 5 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  rowThree: { flexDirection: "row", gap: 10, marginTop: 4 },
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderRadius: 10, height: 42, paddingHorizontal: 6 },
  stepBtn: { width: 28, height: 28, justifyContent: "center", alignItems: "center" },
  stepVal: { fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  chipText: { fontSize: 12, fontWeight: "700" },
  draftBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  draftBannerText: { fontSize: 12, fontWeight: "600", flex: 1 },
  draftClearText: { fontSize: 12, fontWeight: "800" },
  undoBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    marginBottom: 4,
  },
  undoText: { fontSize: 12.5, fontWeight: "600", flex: 1 },
  undoBtnText: { fontSize: 12.5, fontWeight: "800" },
  photoBtnRow: { flexDirection: "row", gap: 10 },
  photoActionBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 10, borderWidth: 1 },
  photoWrap: { position: "relative", borderRadius: 12, overflow: "hidden" },
  photoImg: { width: "100%", height: 150, borderRadius: 12 },
  removePhotoBtn: { position: "absolute", top: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  sectionHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  macroGrid: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  macroBox: { alignItems: "center", flex: 1 },
  macroVal: { fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] },
  macroLbl: { fontSize: 11, marginTop: 2 },
  macroEditRow: { flexDirection: "row", gap: 8 },
  macroEditCol: { flex: 1 },
  addSmallBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  ingRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: 1 },
  ingTitleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  ingName: { fontSize: 14, fontWeight: "600" },
  ingMeta: { fontSize: 12, marginTop: 2, fontVariant: ["tabular-nums"] },
  estBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  estBadgeText: { fontSize: 10, fontWeight: "700" },
  stepRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 8, borderBottomWidth: 1 },
  stepNum: { fontSize: 13, fontWeight: "800", marginTop: 4, fontVariant: ["tabular-nums"] },
  stepEditInput: { flex: 1, fontSize: 13, paddingVertical: 2 },
  addStepRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  addStepBtn: { width: 42, height: 42, borderRadius: 10, borderWidth: 1, justifyContent: "center", alignItems: "center" },
  bottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 10 },
  saveBtn: { height: 50, borderRadius: 14, justifyContent: "center", alignItems: "center" },
  saveBtnText: { fontSize: 15, fontWeight: "800" },
});
