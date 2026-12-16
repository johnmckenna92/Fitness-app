import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import Toast from 'react-native-toast-message';
import { triggerSaveTick } from '../../components/ui/SaveTickOverlay';
import { DIETARY_PREFERENCE_OPTIONS } from '../../components/profile/NutritionTargetsCard';
import { useAuth } from '../../ctx/AuthContext';
import { useEntitlements } from '../../hooks/useEntitlements';
import { supabase } from '../../lib/supabase';
import { Database } from '../../types/database.types';
import { standardizeHeight, standardizeWeight } from '../../utils/conversions';
import { EdgeFunctionError, parseEdgeFunctionError } from '../../utils/edgeFunctionError';
import { useOnboarding } from '../../ctx/OnboardingContext';
import { useTheme } from '../../ctx/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { setIsIntentionalBackground } from '../_layout';
type ProfileUpdate = Database['public']['Tables']['profiles']['Update'];

const GOAL_OPTIONS = [
  { id: 'Build Muscle', title: 'Build Muscle', desc: 'Hypertrophy & progressive overload' },
  { id: 'Lose Fat', title: 'Lose Fat', desc: 'Caloric deficit & fat loss' },
  { id: 'Recomp', title: 'Recomposition', desc: 'Maintain weight while dropping fat' },
  { id: 'Increase Strength', title: 'Increase Strength', desc: 'Powerlifting & maximal force production' },
  { id: 'Improve Endurance', title: 'Improve Endurance', desc: 'Cardiovascular capacity & stamina' },
  { id: 'Maintenance', title: 'Maintenance', desc: 'Preserve physique & metabolic equilibrium' },
  { id: 'Postpartum Recovery', title: 'Postpartum Recovery', desc: 'Safe return to exercise & core rebuilding' },
  { id: 'Event Prep', title: 'Event Prep', desc: 'Peaking for competition, photoshoot, or race' },
  { id: 'General Health', title: 'General Health', desc: 'Long-term vitality, mobility & wellness' },
  { id: 'Injury Recovery', title: 'Injury Recovery', desc: 'Rehab, joint health & gradual reload' },
  { id: 'Athletic Performance', title: 'Athletic Performance', desc: 'Sport-specific power, agility & conditioning' },
];

export default function NutritionScreen() {
  const router = useRouter();
  const { session, refreshProfile, suppressLockForPicker } = useAuth();
  const { isActiveTrainerLinked, hasFeature } = useEntitlements();
  const { data } = useOnboarding();

  const isTrainerLinked = isActiveTrainerLinked;
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const [goals, setGoals] = useState<string[]>(data.goals);
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>(data.dietaryPreferences || []);
  const [hardExclusions, setHardExclusions] = useState<string[]>(data.hardExclusions || []);
  const [exclusionInput, setExclusionInput] = useState('');
  const [targetCalories, setTargetCalories] = useState(data.targetCalories);
  const [targetProtein, setTargetProtein] = useState(data.targetProtein);
  const [targetCarbs, setTargetCarbs] = useState(data.targetCarbs);
  const [targetFats, setTargetFats] = useState(data.targetFats);
  const [mealsPerDay, setMealsPerDay] = useState(data.mealsPerDay || '4');
  const [ptNotes, setPtNotes] = useState(data.ptNotes || '');

  const [isExtractingPT, setIsExtractingPT] = useState(false);
  const [extractedSuccess, setExtractedSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleGoal = (goalId: string) => {
    setGoals((prev) =>
      prev.includes(goalId) ? prev.filter((g) => g !== goalId) : [...prev, goalId]
    );
  };

  const toggleDietaryPreference = (pref: string) => {
    setDietaryPreferences((prev) => {
      const exists = prev.some((p) => p.toLowerCase() === pref.toLowerCase());
      if (exists) {
        return prev.filter((p) => p.toLowerCase() !== pref.toLowerCase());
      }
      return [...prev, pref];
    });
  };

  const handleAddExclusion = () => {
    const parts = exclusionInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    setHardExclusions((prev) => {
      const next = [...prev];
      for (const term of parts) {
        if (!next.some((e) => e.toLowerCase() === term)) {
          next.push(term);
        }
      }
      return next;
    });
    setExclusionInput('');
  };

  const removeHardExclusion = (term: string) => {
    setHardExclusions((prev) => prev.filter((e) => e !== term));
  };

  const handleProFeaturePress = async () => {
    if (!hasFeature('smart_label_scanner')) {
      if (!isActiveTrainerLinked) {
        router.push('/subscription' as any);
      }
      return;
    }

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      const pickerResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.7,
      });

      if (pickerResult.canceled || !pickerResult.assets || pickerResult.assets.length === 0) {
        return;
      }

      setIsExtractingPT(true);
      const asset = pickerResult.assets[0];

      const manipResult = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1200 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      if (!manipResult.base64) {
        throw new Error('Could not process document image.');
      }

      // Route external AI call strictly through Supabase Edge Function
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('pt-plan', {
        body: {
          imageBase64: manipResult.base64,
          mimeType: 'image/jpeg',
          goals: goals.length > 0 ? goals : ['Build Muscle'],
        },
      });

      if (edgeError) {
        const parsed = await parseEdgeFunctionError(edgeError);
        throw new EdgeFunctionError(parsed);
      }

      if (edgeData) {
        if (edgeData.calories) setTargetCalories(edgeData.calories.toString());
        if (edgeData.protein) setTargetProtein(edgeData.protein.toString());
        if (edgeData.carbs) setTargetCarbs(edgeData.carbs.toString());
        if (edgeData.fats) setTargetFats(edgeData.fats.toString());
        if (edgeData.meals_per_day) setMealsPerDay(edgeData.meals_per_day.toString());
        const extractedNotes = edgeData.pt_notes || edgeData.protocol_notes || edgeData.notes;
        if (extractedNotes) setPtNotes(extractedNotes);

        setExtractedSuccess(true);
        triggerSaveTick();
      }
    } catch (err: any) {
      Toast.show({
        type: 'error',
        text1: 'Extraction Failed',
        text2: err?.message || 'Could not parse document. Enter targets manually.',
      });
    } finally {
      setIsExtractingPT(false);
    }
  };

  const handleCompleteSetup = async () => {
    if (!session?.user) {
      Toast.show({ type: 'error', text1: 'Auth Error', text2: 'Please log in again.' });
      return;
    }
    if (goals.length === 0) {
      Toast.show({ type: 'error', text1: 'Select a Goal', text2: 'Pick at least one fitness goal.' });
      return;
    }

    setIsSubmitting(true);
    try {
      const stdHeightCm = standardizeHeight(data.heightState);
      const stdWeightKg = standardizeWeight(data.weightState);
      const parsedCalories = parseInt(targetCalories, 10) || 2200;
      const parsedProtein = parseInt(targetProtein, 10) || 140;
      const parsedCarbs = parseInt(targetCarbs, 10) || 200;
      const parsedFats = parseInt(targetFats, 10) || 65;
      const parsedMeals = parseInt(mealsPerDay, 10) || 4;
      const fullName = `${data.firstName} ${data.lastName}`.trim();
      const parsedAge = data.age ? parseInt(data.age, 10) : null;

      const normalizedPrefs = Array.from(
        new Set(dietaryPreferences.map((s) => s.trim()).filter(Boolean))
      );
      const normalizedExclusions = Array.from(
        new Set(hardExclusions.map((s) => s.trim().toLowerCase()).filter(Boolean))
      );

      const updatePayload: ProfileUpdate = {
        full_name: fullName || undefined,
        height: stdHeightCm,
        weight: stdWeightKg,
        age: parsedAge,
        sex: data.sex || null,
        activity_level: data.activityLevel || null,
        goals,
        avatar_url: data.avatarUrl || undefined,
        pt_notes: ptNotes.trim() || null,
        dietary_preferences: normalizedPrefs,
        hard_exclusions: normalizedExclusions,
      };

      if (!isTrainerLinked) {
        updatePayload.target_calories = parsedCalories;
        updatePayload.target_protein = parsedProtein;
        updatePayload.target_carbs = parsedCarbs;
        updatePayload.target_fats = parsedFats;
        updatePayload.meals_per_day = parsedMeals;
      }

      const { error: profileError } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', session.user.id);

      if (profileError) throw profileError;

      if (stdWeightKg && stdWeightKg > 0 && stdWeightKg < 500) {
        const { count } = await (supabase as any)
          .from('weight_logs')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.user.id);
        if ((count ?? 0) === 0) {
          await (supabase as any).from('weight_logs').insert({
            user_id: session.user.id,
            weight_kg: stdWeightKg,
            logged_at: new Date().toISOString(),
          });
        }
      }

      await supabase.auth.updateUser({
        data: {
          full_name: fullName,
          age: parsedAge,
          sex: data.sex,
          activity_level: data.activityLevel,
        },
      });

      await refreshProfile();
      triggerSaveTick();
      router.replace('/(tabs)');
    } catch (err: any) {
      Toast.show({ type: 'error', text1: 'Setup Error', text2: err?.message || 'Failed to persist settings.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.text }]}>Nutrition & PT Plan</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Define targets or let our Smart Scanner automatically extract them from your PT plan.
          </Text>
        </View>

        {/* Goals Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Primary Fitness Goals *</Text>
          <View style={styles.goalsList}>
            {GOAL_OPTIONS.map((goal) => {
              const isSelected = goals.includes(goal.id);
              return (
                <TouchableOpacity
                  key={goal.id}
                  style={[styles.goalCard, { backgroundColor: isSelected ? colors.primarySoft : colors.surface, borderColor: isSelected ? colors.primary : colors.cardBorder }]}
                  onPress={() => toggleGoal(goal.id)}
                  activeOpacity={0.7}
                >
                  <View style={styles.goalTextContainer}>
                    <Text style={[styles.goalTitle, { color: isSelected ? colors.primary : colors.text }]}>
                      {goal.title}
                    </Text>
                    <Text style={[styles.goalDesc, { color: colors.textSecondary }]}>{goal.desc}</Text>
                  </View>
                  <Ionicons
                    name={isSelected ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={isSelected ? colors.primary : '#475569'}
                  />
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

                {isTrainerLinked ? (
          <View style={[styles.trainerCard, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
            <View style={styles.trainerHeaderRow}>
              <View style={[styles.trainerIconCircle, { backgroundColor: colors.primaryMuted }]}>
                <Ionicons name="shield-checkmark" size={24} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.trainerCardTitle, { color: colors.text }]}>Coach-Managed Nutrition</Text>
                <Text style={[styles.trainerCardBadge, { color: colors.primary }]}>INVITED BY TRAINER</Text>
              </View>
            </View>
            <Text style={[styles.trainerCardDesc, { color: colors.textSecondary }]}>
              Your calorie targets, macronutrient split, and nutrition blueprints are managed exclusively by your coach. Macro collection is bypassed.
            </Text>
          </View>
        ) : (
          <>
            {/* Dietary Preferences Section */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Dietary Requirements & Allergens</Text>
              <Text style={[styles.fieldNote, { color: colors.textSecondary }]}>
                Recipes matching these dietary rules or allergens are automatically excluded from Discover and Swipe.
              </Text>
              <View style={styles.dietaryChipsWrap}>
                {DIETARY_PREFERENCE_OPTIONS.map((option) => {
                  const isSelected = dietaryPreferences.some(
                    (p) => p.toLowerCase() === option.toLowerCase()
                  );
                  return (
                    <TouchableOpacity
                      key={option}
                      style={[
                        styles.dietaryChip,
                        {
                          backgroundColor: isSelected
                            ? isDark
                              ? colors.primarySoft
                              : colors.primary
                            : colors.surfaceSubtle,
                          borderColor: isSelected ? colors.primary : colors.borderSubtle,
                        },
                      ]}
                      onPress={() => toggleDietaryPreference(option)}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                    >
                      <Text
                        style={[
                          styles.dietaryChipText,
                          {
                            color: isSelected
                              ? isDark
                                ? colors.primaryText
                                : colors.surface
                              : colors.textSecondary,
                          },
                        ]}
                      >
                        {option}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.exclusionLabel, { color: colors.textSecondary }]}>
                CUSTOM INGREDIENT EXCLUSIONS
              </Text>
              <Text style={[styles.fieldNote, { color: colors.textMuted }]}>
                Add specific ingredients you dislike or want to avoid (comma-separated or one by one).
              </Text>
              <View style={styles.exclusionInputRow}>
                <TextInput
                  style={[
                    styles.exclusionInput,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.borderSubtle,
                      color: colors.text,
                    },
                  ]}
                  value={exclusionInput}
                  onChangeText={setExclusionInput}
                  placeholder="e.g. mushrooms, coriander, tuna"
                  placeholderTextColor={colors.textMuted}
                  maxLength={40}
                  returnKeyType="done"
                  onSubmitEditing={handleAddExclusion}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  style={[
                    styles.exclusionAddBtn,
                    {
                      backgroundColor: exclusionInput.trim() ? colors.primary : colors.surfaceSubtle,
                      borderColor: exclusionInput.trim() ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                  onPress={handleAddExclusion}
                  disabled={!exclusionInput.trim()}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Add ingredient exclusion"
                >
                  <Text
                    style={[
                      styles.exclusionAddText,
                      {
                        color: exclusionInput.trim()
                          ? isDark
                            ? colors.background
                            : colors.surface
                          : colors.textMuted,
                      },
                    ]}
                  >
                    Add
                  </Text>
                </TouchableOpacity>
              </View>

              {hardExclusions.length > 0 && (
                <View style={styles.exclusionChipsWrap}>
                  {hardExclusions.map((term) => (
                    <TouchableOpacity
                      key={term}
                      style={[
                        styles.exclusionChip,
                        {
                          backgroundColor: colors.surfaceSubtle,
                          borderColor: colors.borderSubtle,
                        },
                      ]}
                      onPress={() => removeHardExclusion(term)}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${term}`}
                    >
                      <Text style={[styles.exclusionChipText, { color: colors.text }]}>{term}</Text>
                      <Ionicons name="close-circle" size={16} color={colors.textMuted} />
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            {/* Pro Feature Gate Block - PT Plan Upload for standalone users */}
            {!isTrainerLinked && (
              <View style={[styles.proCard, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
                <View style={styles.proHeaderRow}>
                  <View style={[styles.proBadge, { backgroundColor: colors.primaryLight + '25', borderColor: colors.primary }]}>
                    <Text style={[styles.proBadgeText, { color: colors.primary }]}>PRO FEATURE</Text>
                  </View>
                  <Ionicons name="star" size={18} color="#fbbf24" />
                </View>

                <Text style={[styles.proTitle, { color: colors.text }]}>Upload PT Plan for Automatic Macro Extraction</Text>
                <Text style={[styles.proSubtitle, { color: colors.textSecondary }]}>
                  Have a training and nutrition plan from an external trainer? MacroStack automatically parses your exact macros and workout protocol.
                </Text>

                {extractedSuccess && (
                  <View style={[styles.successBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.primaryText} />
                    <Text style={[styles.successBannerText, { color: colors.primaryText }]}>Targets populated from coach document!</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.proButton, { backgroundColor: colors.primary }, isExtractingPT && styles.proButtonDisabled]}
                  onPress={handleProFeaturePress}
                  disabled={isExtractingPT}
                  activeOpacity={0.8}
                >
                  {isExtractingPT ? (
                    <ActivityIndicator color={colors.background} size="small" />
                  ) : (
                    <>
                      <Ionicons name="document-text" size={18} color={colors.background} />
                      <Text style={styles.proButtonText}>
                        {extractedSuccess ? 'Re-upload PT Plan' : 'Upload PT Plan'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {/* Macro Targets Section */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Daily Targets (Manual or Extracted)</Text>
              <View style={styles.macrosGrid}>
                <View style={[styles.macroBox, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>Calories</Text>
                  <TextInput
                    style={[styles.macroInput, { color: colors.text, backgroundColor: 'transparent' }]}
                    value={targetCalories}
                    onChangeText={setTargetCalories}
                    placeholder="2200"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                  <Text style={[styles.macroSuffix, { color: colors.textMuted }]}>kcal</Text>
                </View>

                <View style={[styles.macroBox, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>Protein</Text>
                  <TextInput
                    style={[styles.macroInput, { color: colors.text, backgroundColor: 'transparent' }]}
                    value={targetProtein}
                    onChangeText={setTargetProtein}
                    placeholder="140"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                  <Text style={[styles.macroSuffix, { color: colors.textMuted }]}>g</Text>
                </View>

                <View style={[styles.macroBox, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>Carbs</Text>
                  <TextInput
                    style={[styles.macroInput, { color: colors.text, backgroundColor: 'transparent' }]}
                    value={targetCarbs}
                    onChangeText={setTargetCarbs}
                    placeholder="200"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                  <Text style={[styles.macroSuffix, { color: colors.textMuted }]}>g</Text>
                </View>

                <View style={[styles.macroBox, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.macroLabel, { color: colors.textSecondary }]}>Fats</Text>
                  <TextInput
                    style={[styles.macroInput, { color: colors.text, backgroundColor: 'transparent' }]}
                    value={targetFats}
                    onChangeText={setTargetFats}
                    placeholder="65"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                  <Text style={[styles.macroSuffix, { color: colors.textMuted }]}>g</Text>
                </View>
              </View>
            </View>
          </>
        )}

        {/* Action Buttons */}
        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => router.back()}
            disabled={isSubmitting}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={18} color="#94a3b8" />
            <Text style={styles.secondaryBtnText}>Back</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 2, backgroundColor: colors.primary }]}
            onPress={handleCompleteSetup}
            disabled={isSubmitting}
            activeOpacity={0.8}
          >
            {isSubmitting ? (
              <ActivityIndicator color={isDark ? colors.background : '#ffffff'} size="small" />
            ) : (
              <>
                <Text style={[styles.primaryBtnText, { color: isDark ? colors.background : '#ffffff' }]}>Complete Setup</Text>
                <Ionicons name="checkmark-done" size={20} color={isDark ? colors.background : '#ffffff'} />
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  scrollContent: { flexGrow: 1, padding: 24, paddingBottom: 48, gap: 24 },
  header: { marginBottom: 4 },
  title: { fontSize: 28, fontWeight: '800', color: '#f8fafc', marginBottom: 8 },
  subtitle: { fontSize: 15, color: '#94a3b8', lineHeight: 22 },
  trainerCard: {
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 18,
    gap: 12,
  },
  trainerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  trainerIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  trainerCardTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  trainerCardBadge: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginTop: 2,
  },
  trainerCardDesc: {
    fontSize: 14,
    lineHeight: 20,
  },
  section: { gap: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#f8fafc' },
  fieldNote: { fontSize: 13, color: '#94a3b8', marginTop: -4 },
  goalsList: { gap: 10 },
  goalCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#171717',
    borderWidth: 1.5,
    borderColor: '#262626',
    borderRadius: 14,
    padding: 16,
  },
  goalCardSelected: {},
  goalTextContainer: { flex: 1, paddingRight: 12 },
  goalTitle: { fontSize: 16, fontWeight: '700', color: '#f8fafc', marginBottom: 2 },
  goalTitleSelected: {},
  goalDesc: { fontSize: 13, color: '#94a3b8' },
  textArea: {
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 12,
    padding: 16,
    color: '#f8fafc',
    fontSize: 15,
    minHeight: 80,
  },
  proCard: {
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  proHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  proBadge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  proBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#0a0a0a',
    letterSpacing: 1,
  },
  proTitle: { fontSize: 17, fontWeight: '800', color: '#f8fafc' },
  proSubtitle: { fontSize: 13, color: '#cbd5e1', lineHeight: 19 },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  successBannerText: { fontSize: 12, fontWeight: '600' },
  proButton: {
    backgroundColor: '#fbbf24',
    borderRadius: 12,
    paddingVertical: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  proButtonDisabled: { opacity: 0.6 },
  proButtonText: { fontSize: 15, fontWeight: '700', color: '#0a0a0a' },
  macrosGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  macroBox: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 12,
    padding: 12,
    position: 'relative',
  },
  macroLabel: { fontSize: 12, fontWeight: '600', color: '#94a3b8', marginBottom: 4 },
  macroInput: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: '700',
    paddingVertical: 4,
  },
  macroSuffix: {
    position: 'absolute',
    right: 12,
    bottom: 14,
    fontSize: 13,
    fontWeight: '600',
    color: '#64748b',
  },
  buttonRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  primaryBtn: {
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { fontSize: 16, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: { fontSize: 15, fontWeight: '600', color: '#94a3b8' },
  dietaryChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dietaryChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  dietaryChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  exclusionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 4,
  },
  exclusionInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  exclusionInput: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  exclusionAddBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exclusionAddText: {
    fontSize: 13,
    fontWeight: '800',
  },
  exclusionChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  exclusionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  exclusionChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});









