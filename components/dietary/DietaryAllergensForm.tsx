import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import {
  fetchUnfilteredExclusionVocab,
  passesHardDietaryFilter,
} from "../../services/recipeService";
import { Recipe } from "../../types/database";

export const DIETARY_PATTERN_OPTIONS = [
  "Vegetarian",
  "Vegan",
  "Pescatarian",
] as const;

export interface UkAllergenDef {
  label: string;
  storageType: "pref" | "excl";
  token: string;
}

/**
 * UK Top-14 Food Allergens mapped 1:1 to server-side `_shared/exclusions.ts`
 * (`RESTRICTION_FORBIDDEN_TERMS` / `EXCLUSION_SYNONYMS`) and `match_recipes_vector`.
 */
export const UK_TOP_14_ALLERGENS: UkAllergenDef[] = [
  { label: "Gluten", storageType: "pref", token: "Gluten-Free" },
  { label: "Dairy", storageType: "pref", token: "Dairy-Free" },
  { label: "Eggs", storageType: "pref", token: "Egg-Free" },
  { label: "Peanuts", storageType: "excl", token: "peanut" },
  { label: "Tree Nuts", storageType: "pref", token: "Nut-Free" },
  { label: "Soya", storageType: "pref", token: "Soy-Free" },
  { label: "Fish", storageType: "excl", token: "fish" },
  { label: "Crustaceans", storageType: "pref", token: "Shellfish-Free" },
  { label: "Molluscs", storageType: "excl", token: "mollusc" },
  { label: "Celery", storageType: "excl", token: "celery" },
  { label: "Mustard", storageType: "excl", token: "mustard" },
  { label: "Sesame", storageType: "excl", token: "sesame" },
  { label: "Lupin", storageType: "excl", token: "lupin" },
  { label: "Sulphites", storageType: "excl", token: "sulphite" },
];

export function extractIngredientTokens(recipes: Recipe[]): string[] {
  const counts = new Map<string, number>();
  const skipWords = new Set([
    "fresh", "freshly", "chopped", "diced", "sliced", "minced", "large", "small", "medium",
    "tbsp", "tsp", "cup", "cups", "pack", "tinned", "tin", "grams", "gram",
    "pinch", "taste", "optional", "to", "of", "and", "or", "with", "in", "for",
    "scottish", "british", "english", "welsh", "irish", "organic", "free-range",
    "lean", "extra", "virgin", "unsweetened", "plain", "raw", "cooked", "grilled",
    "roasted", "smoked", "dried", "frozen", "ripe", "baby", "mini", "whole",
    "skinless", "boneless", "trimmed", "low-fat", "fat-free",
  ]);
  for (const r of recipes) {
    for (const rawIng of r.ingredients || []) {
      const cleaned = String(rawIng)
        .toLowerCase()
        .replace(/^\s*[\d./]+\s*(g|kg|ml|l|tbsp|tsp|oz|lb|cloves?|slices?|tins?|packs?|cans?)?\b/i, "")
        .replace(/\(.*?\)/g, "")
        .replace(/[^a-z\s-]/g, " ")
        .trim();
      if (!cleaned) continue;
      const words = cleaned.split(/\s+/).filter((w) => w.length >= 3 && !skipWords.has(w));
      if (cleaned.length >= 3 && words.length <= 3) {
        const phrase = words.join(" ");
        if (phrase) counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      }
      for (const w of words) {
        counts.set(w, (counts.get(w) ?? 0) + 1);
      }
    }
    for (const allergen of r.allergens || []) {
      const a = String(allergen).toLowerCase().trim();
      if (a.length >= 3) counts.set(a, (counts.get(a) ?? 0) + 2);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([token]) => token);
}

export function normaliseExclusionTerm(raw: string, vocabSet: Set<string>): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "";
  if (!/(.)\1{2,}/.test(clean)) return clean;

  const candSingle = clean.replace(/(.)\1{2,}/g, "$1");
  const candDouble = clean.replace(/(.)\1{2,}/g, "$1$1");

  if (vocabSet.has(candSingle)) return candSingle;
  if (vocabSet.has(candDouble)) return candDouble;
  if (vocabSet.has(`${candSingle}s`) || (candSingle.endsWith("s") && vocabSet.has(candSingle.slice(0, -1)))) {
    return candSingle;
  }
  if (vocabSet.has(`${candDouble}s`) || (candDouble.endsWith("s") && vocabSet.has(candDouble.slice(0, -1)))) {
    return candDouble;
  }
  return candSingle;
}


interface DietaryAllergensFormProps {
  userId?: string | null;
  dietaryPreferences: string[];
  onChangeDietaryPreferences: (next: string[]) => void;
  hardExclusions: string[];
  onChangeHardExclusions: (next: string[]) => void;
  onFocusExclusionInput?: () => void;
  onBlurExclusionInput?: () => void;
  onSuggestionsLayout?: () => void;
}

export function DietaryAllergensForm({
  userId,
  dietaryPreferences,
  onChangeDietaryPreferences,
  hardExclusions,
  onChangeHardExclusions,
  onFocusExclusionInput,
  onBlurExclusionInput,
  onSuggestionsLayout,
}: DietaryAllergensFormProps) {
  const { colors } = useTheme();
  const [exclusionInput, setExclusionInput] = useState("");
  const [catalogRecipes, setCatalogRecipes] = useState<Recipe[]>([]);

  const top14ExclTokens = useMemo(
    () =>
      new Set(
        UK_TOP_14_ALLERGENS.filter((a) => a.storageType === "excl").map((a) =>
          a.token.toLowerCase()
        )
      ),
    []
  );

  useEffect(() => {
    let active = true;
    const loadCatalogForVocabulary = async () => {
      const vocabRecipes = await fetchUnfilteredExclusionVocab(userId);
      if (active && vocabRecipes.length > 0) {
        setCatalogRecipes(vocabRecipes);
      }
    };
    void loadCatalogForVocabulary();
    return () => {
      active = false;
    };
  }, [userId]);

  const ingredientVocab = useMemo(() => extractIngredientTokens(catalogRecipes), [catalogRecipes]);
  const vocabSet = useMemo(() => new Set(ingredientVocab), [ingredientVocab]);

  const suggestions = useMemo(() => {
    const q = normaliseExclusionTerm(exclusionInput, vocabSet);
    if (q.length < 2) return [];
    const activeSet = new Set(hardExclusions.map((x) => x.toLowerCase()));
    return ingredientVocab
      .filter((tok) => !activeSet.has(tok) && tok.includes(q))
      .slice(0, 6);
  }, [exclusionInput, ingredientVocab, vocabSet, hardExclusions]);

  const customOnlyExclusions = useMemo(
    () => hardExclusions.filter((term) => !top14ExclTokens.has(term.toLowerCase())),
    [hardExclusions, top14ExclTokens]
  );

  const impactCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (catalogRecipes.length === 0) return map;
    for (const term of customOnlyExclusions) {
      const hidden = catalogRecipes.filter((r) => !passesHardDietaryFilter(r, null, [term])).length;
      map.set(term, hidden);
    }
    return map;
  }, [catalogRecipes, customOnlyExclusions]);

  const togglePref = (pref: string) => {
    const exists = dietaryPreferences.some((p) => p.toLowerCase() === pref.toLowerCase());
    const next = exists
      ? dietaryPreferences.filter((p) => p.toLowerCase() !== pref.toLowerCase())
      : [...dietaryPreferences, pref];
    onChangeDietaryPreferences(next);
  };

  const isAllergenActive = (allergen: UkAllergenDef): boolean => {
    const lower = allergen.token.toLowerCase();
    if (allergen.storageType === "pref") {
      return dietaryPreferences.some((p) => p.toLowerCase() === lower);
    }
    return hardExclusions.some((e) => e.toLowerCase() === lower);
  };

  const toggleAllergen = (allergen: UkAllergenDef) => {
    const lower = allergen.token.toLowerCase();
    if (allergen.storageType === "pref") {
      togglePref(allergen.token);
      return;
    }
    const exists = hardExclusions.some((e) => e.toLowerCase() === lower);
    const next = exists
      ? hardExclusions.filter((e) => e.toLowerCase() !== lower)
      : Array.from(new Set([...hardExclusions, lower]));
    onChangeHardExclusions(next);
  };

  const addExclusionTerm = (rawTerm: string) => {
    const normalised = normaliseExclusionTerm(rawTerm, vocabSet);
    if (!normalised) return;
    onChangeHardExclusions(Array.from(new Set([...hardExclusions, normalised])));
  };

  const addExclusion = () => {
    const parts = exclusionInput
      .split(",")
      .map((s) => normaliseExclusionTerm(s, vocabSet))
      .filter(Boolean);
    if (parts.length === 0) return;
    onChangeHardExclusions(Array.from(new Set([...hardExclusions, ...parts])));
    setExclusionInput("");
  };

  const removeExclusion = (term: string) => {
    onChangeHardExclusions(hardExclusions.filter((x) => x !== term));
  };


  return (
    <View style={styles.wrap}>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
          DIETARY PREFERENCES
        </AppText>
        <View style={styles.chipsWrap}>
          {DIETARY_PATTERN_OPTIONS.map((opt) => {
            const active = dietaryPreferences.some((p) => p.toLowerCase() === opt.toLowerCase());
            return (
              <TouchableOpacity
                key={opt}
                onPress={() => togglePref(opt)}
                activeOpacity={0.75}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: active ? colors.primary : colors.borderSubtle,
                  },
                ]}
              >
                <AppText style={[styles.chipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                  {opt}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
          UK TOP-14 ALLERGENS
        </AppText>
        <AppText style={[styles.helperText, { color: colors.textSecondary }]}>
          Select any allergens to exclude automatically across recipes and meal plans.
        </AppText>
        <View style={styles.chipsWrap}>
          {UK_TOP_14_ALLERGENS.map((allergen) => {
            const active = isAllergenActive(allergen);
            return (
              <TouchableOpacity
                key={allergen.label}
                onPress={() => toggleAllergen(allergen)}
                activeOpacity={0.75}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: active ? colors.primary : colors.borderSubtle,
                  },
                ]}
              >
                <AppText style={[styles.chipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                  {allergen.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
          CUSTOM INGREDIENT EXCLUSIONS
        </AppText>
        <View style={styles.inputRow}>
          <TextInput
            value={exclusionInput}
            onChangeText={setExclusionInput}
            placeholder="e.g. mushrooms, coriander, tuna"
            placeholderTextColor={colors.textMuted}
            onFocus={onFocusExclusionInput}
            onBlur={onBlurExclusionInput}
            onSubmitEditing={addExclusion}
            maxLength={80}
            returnKeyType="done"
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text },
            ]}
          />
          <TouchableOpacity
            onPress={addExclusion}
            activeOpacity={0.8}
            style={[styles.addBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
          >
            <AppText style={[styles.addBtnText, { color: colors.primaryText }]}>Add</AppText>
          </TouchableOpacity>
        </View>

        {suggestions.length > 0 && (
          <View style={styles.suggestionsBlock} onLayout={onSuggestionsLayout}>
            <AppText style={[styles.suggestionsLabel, { color: colors.textMuted }]}>
              SUGGESTED INGREDIENTS
            </AppText>
            <View style={styles.chipsWrap}>
              {suggestions.map((s) => (
                <TouchableOpacity
                  key={s}
                  onPress={() => {
                    addExclusionTerm(s);
                    setExclusionInput("");
                  }}
                  style={[styles.chip, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                >
                  <AppText style={[styles.chipText, { color: colors.primaryText }]}>+ {s}</AppText>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {customOnlyExclusions.length > 0 && (
          <View style={styles.chipsWrap}>
            {customOnlyExclusions.map((term) => {
              const hiddenCount = impactCounts.get(term);
              const countSuffix =
                catalogRecipes.length > 0 && typeof hiddenCount === "number"
                  ? ` · hides ${hiddenCount} ${hiddenCount === 1 ? "recipe" : "recipes"}`
                  : "";
              return (
                <TouchableOpacity
                  key={term}
                  onPress={() => removeExclusion(term)}
                  activeOpacity={0.75}
                  style={[styles.chip, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}
                >
                  <AppText style={[styles.chipText, { color: colors.destructive }]}>
                    {term}{countSuffix} ×
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  helperText: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17, marginTop: -4 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, justifyContent: "center" },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  inputRow: { flexDirection: "row", gap: 8 },
  input: { flex: 1, minHeight: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontFamily: FONT_FAMILY.medium, fontSize: 14 },
  addBtn: { minHeight: 46, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  addBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  suggestionsBlock: { gap: 6 },
  suggestionsLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
});
