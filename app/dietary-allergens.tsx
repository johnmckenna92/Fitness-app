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
import { showAppAlert } from "../components/CustomAlert";
import { DietaryAllergensForm } from "../components/dietary/DietaryAllergensForm";
import { AppText } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { supabase } from "../lib/supabase";
import { sanitiseUserFacingError } from "../services/offlineSyncEngine";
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
  const [saveError, setSaveError] = useState<string | null>(null);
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
    setSaveError(null);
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
      setSaveError(sanitiseUserFacingError(err, "Could not save preferences. Please try again."));
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={0}
    >
      <ScreenHeader
        title="Dietary & Allergens"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
      />

      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 36 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <DietaryAllergensForm
          userId={profile?.id}
          dietaryPreferences={dietaryPreferences}
          onChangeDietaryPreferences={(next) => {
            if (saveError) setSaveError(null);
            setDietaryPreferences(next);
          }}
          hardExclusions={hardExclusions}
          onChangeHardExclusions={(next) => {
            if (saveError) setSaveError(null);
            setHardExclusions(next);
          }}
          onFocusExclusionInput={() => {
            setIsExclusionFocused(true);
            scrollExclusionsIntoView();
          }}
          onBlurExclusionInput={() => setIsExclusionFocused(false)}
        />

        {saveError ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
            ]}
          >
            <AppText style={[styles.errorBannerText, { color: colors.destructive }]}>
              {saveError}
            </AppText>
          </View>
        ) : null}

        <TouchableOpacity
          onPress={handleSave}
          disabled={isSaving || !hasUnsavedChanges}
          activeOpacity={0.8}
          style={[
            styles.saveBtn,
            hasUnsavedChanges
              ? { backgroundColor: colors.primary }
              : {
                  backgroundColor: colors.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: colors.border,
                },
          ]}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <AppText
              style={[
                styles.saveBtnText,
                { color: hasUnsavedChanges ? colors.onPrimary : colors.textMuted },
              ]}
            >
              Save Changes
            </AppText>
          )}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16 },
  errorBanner: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12.5,
    lineHeight: 18,
  },
  saveBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
