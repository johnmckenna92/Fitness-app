import { Ionicons } from "@expo/vector-icons";
import { router, useNavigation } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { showAppAlert } from "../components/CustomAlert";
import { DietaryAllergensForm } from "../components/dietary/DietaryAllergensForm";
import { AppText } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { supabase } from "../lib/supabase";
import { invalidateRecipeCache } from "../services/recipeService";
import { setProfileDirtyState } from "../utils/profileDirtyState";

function sameSet(a: string[], b: string[]): boolean {
  const na = Array.from(new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  const nb = Array.from(new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  return na.length === nb.length && na.every((v, i) => v === nb[i]);
}

export default function DietaryAllergensScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>(
    Array.isArray(profile?.dietary_preferences) ? profile.dietary_preferences : []
  );
  const [hardExclusions, setHardExclusions] = useState<string[]>(
    Array.isArray(profile?.hard_exclusions) ? profile.hard_exclusions : []
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isExclusionFocused, setIsExclusionFocused] = useState(false);
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const scrollExclusionsIntoView = useCallback(() => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 120);
  }, []);

  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      if (isExclusionFocused) {
        scrollExclusionsIntoView();
      }
    });
    return () => sub.remove();
  }, [isExclusionFocused, scrollExclusionsIntoView]);

  const savedDietaryPrefs = profile?.dietary_preferences;
  const savedHardExclusions = profile?.hard_exclusions;

  const resetToProfile = useCallback(() => {
    setDietaryPreferences(
      Array.isArray(savedDietaryPrefs) ? savedDietaryPrefs : []
    );
    setHardExclusions(
      Array.isArray(savedHardExclusions) ? savedHardExclusions : []
    );
  }, [savedDietaryPrefs, savedHardExclusions]);

  const basePrefs = Array.isArray(savedDietaryPrefs) ? savedDietaryPrefs : [];
  const baseExcl = Array.isArray(savedHardExclusions) ? savedHardExclusions : [];
  const hasUnsavedChanges =
    !sameSet(dietaryPreferences, basePrefs) || !sameSet(hardExclusions, baseExcl);

  useEffect(() => {
    setProfileDirtyState(hasUnsavedChanges, resetToProfile);
    return () => setProfileDirtyState(false);
  }, [hasUnsavedChanges, resetToProfile]);

  useEffect(() => {
    const unsub = (navigation as any).addListener("beforeRemove", (e: any) => {
      if (!hasUnsavedChanges || isSaving) return;
      e.preventDefault();
      showAppAlert(
        "Discard unsaved changes?",
        "You have unsaved dietary or allergen changes. Are you sure you want to leave?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              resetToProfile();
              setProfileDirtyState(false);
              navigation.dispatch(e.data.action);
            },
          },
        ]
      );
    });
    return unsub;
  }, [navigation, hasUnsavedChanges, isSaving, resetToProfile]);

  const handleSave = async () => {
    if (!session?.user?.id || isSaving) return;
    setIsSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ dietary_preferences: dietaryPreferences, hard_exclusions: hardExclusions })
        .eq("id", session.user.id);
      if (error) throw error;
      setProfileDirtyState(false);
      await invalidateRecipeCache(session.user.id);
      await refreshProfile();
      triggerSaveTick();
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Save Failed", text2: err?.message || "Could not save preferences." });
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={0}
    >
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          accessibilityLabel="Back"
          accessibilityRole="button"
          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
        >
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <AppText style={[styles.headerTitle, { color: colors.text }]}>Dietary & Allergens</AppText>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 36 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <DietaryAllergensForm
          userId={profile?.id}
          dietaryPreferences={dietaryPreferences}
          onChangeDietaryPreferences={setDietaryPreferences}
          hardExclusions={hardExclusions}
          onChangeHardExclusions={setHardExclusions}
          onFocusExclusionInput={() => {
            setIsExclusionFocused(true);
            scrollExclusionsIntoView();
          }}
          onBlurExclusionInput={() => setIsExclusionFocused(false)}
        />

        <TouchableOpacity onPress={handleSave} disabled={isSaving} style={[styles.saveBtn, { backgroundColor: colors.primary }]}>
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <AppText style={[styles.saveBtnText, { color: colors.onPrimary }]}>Save Changes</AppText>
          )}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  headerSpacer: { width: 38 },
  scroll: { padding: 20, gap: 16 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inputRow: { flexDirection: "row", gap: 8 },
  input: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  addBtn: { paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  addBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  suggestionsBlock: { gap: 6 },
  suggestionsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  saveBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
