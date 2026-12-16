import { useNavigation } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import Toast from "react-native-toast-message";
import { showAppAlert } from "../../../components/CustomAlert";
import { DIETARY_PREFERENCE_OPTIONS } from "../../../components/profile/NutritionTargetsCard";
import { AppText } from "../../../components/ui/AppText";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../../constants/Typography";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { supabase } from "../../../lib/supabase";
import { invalidateRecipeCache } from "../../../services/recipeService";
import { setProfileDirtyState } from "../../../utils/profileDirtyState";

function sameSet(a: string[], b: string[]): boolean {
  const na = Array.from(new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  const nb = Array.from(new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
  return na.length === nb.length && na.every((v, i) => v === nb[i]);
}

export default function DietaryAllergensScreen() {
  const navigation = useNavigation();
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>(
    Array.isArray(profile?.dietary_preferences) ? profile.dietary_preferences : []
  );
  const [hardExclusions, setHardExclusions] = useState<string[]>(
    Array.isArray(profile?.hard_exclusions) ? profile.hard_exclusions : []
  );
  const [exclusionInput, setExclusionInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const resetToProfile = useCallback(() => {
    setDietaryPreferences(
      Array.isArray(profile?.dietary_preferences) ? profile.dietary_preferences : []
    );
    setHardExclusions(
      Array.isArray(profile?.hard_exclusions) ? profile.hard_exclusions : []
    );
  }, [profile?.dietary_preferences, profile?.hard_exclusions]);

  const hasUnsavedChanges = useMemo(() => {
    const basePrefs = Array.isArray(profile?.dietary_preferences) ? profile.dietary_preferences : [];
    const baseExcl = Array.isArray(profile?.hard_exclusions) ? profile.hard_exclusions : [];
    return !sameSet(dietaryPreferences, basePrefs) || !sameSet(hardExclusions, baseExcl);
  }, [profile?.dietary_preferences, profile?.hard_exclusions, dietaryPreferences, hardExclusions]);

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

  const togglePref = (pref: string) => {
    setDietaryPreferences((prev) =>
      prev.some((p) => p.toLowerCase() === pref.toLowerCase())
        ? prev.filter((p) => p.toLowerCase() !== pref.toLowerCase())
        : [...prev, pref]
    );
  };

  const addExclusion = () => {
    const parts = exclusionInput.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (parts.length === 0) return;
    setHardExclusions((prev) => Array.from(new Set([...prev, ...parts])));
    setExclusionInput("");
  };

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
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>DIETARY PREFERENCES</AppText>
          <View style={styles.chipsWrap}>
            {DIETARY_PREFERENCE_OPTIONS.map((opt) => {
              const active = dietaryPreferences.some((p) => p.toLowerCase() === opt.toLowerCase());
              return (
                <TouchableOpacity
                  key={opt}
                  onPress={() => togglePref(opt)}
                  style={[styles.chip, { backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
                >
                  <AppText style={[styles.chipText, { color: active ? colors.primaryText : colors.textSecondary }]}>{opt}</AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>HARD ALLERGEN & INGREDIENT EXCLUSIONS</AppText>
          <View style={styles.inputRow}>
            <TextInput
              value={exclusionInput}
              onChangeText={setExclusionInput}
              placeholder="e.g. peanuts, shellfish, coriander"
              placeholderTextColor={colors.textMuted}
              onSubmitEditing={addExclusion}
              style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
            />
            <TouchableOpacity onPress={addExclusion} style={[styles.addBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <AppText style={[styles.addBtnText, { color: colors.primaryText }]}>Add</AppText>
            </TouchableOpacity>
          </View>
          {hardExclusions.length > 0 && (
            <View style={styles.chipsWrap}>
              {hardExclusions.map((term) => (
                <TouchableOpacity
                  key={term}
                  onPress={() => setHardExclusions((prev) => prev.filter((x) => x !== term))}
                  style={[styles.chip, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}
                >
                  <AppText style={[styles.chipText, { color: colors.destructive }]}>{term} ×</AppText>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        <TouchableOpacity onPress={handleSave} disabled={isSaving} style={[styles.saveBtn, { backgroundColor: colors.primary }]}>
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <AppText style={[styles.saveBtnText, { color: colors.onPrimary }]}>Save Preferences</AppText>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inputRow: { flexDirection: "row", gap: 8 },
  input: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  addBtn: { paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  addBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  saveBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
