import React, { useState } from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  View,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from './BottomSheetModal';
import { AppText as Text } from './ui/AppText';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { supabase } from '../lib/supabase';
import { Profile } from '../ctx/AuthContext';
import { useTheme } from '../ctx/ThemeContext';

import {
  ActivityLevelDef,
  calculateMifflinTargets,
  parseProfileGoals,
  UK_ACTIVITY_LEVELS,
} from '../constants/goalsAndActivity';

export interface ActivityLevelOption {
  id: string;
  title: string;
  description: string;
  multiplier: number;
  icon: keyof typeof Ionicons.glyphMap;
}

export const ACTIVITY_LEVEL_OPTIONS: ActivityLevelOption[] = UK_ACTIVITY_LEVELS.map(
  (lvl: ActivityLevelDef) => ({
    id: lvl.id,
    title: lvl.title,
    description: lvl.subtitle,
    multiplier: lvl.multiplier,
    icon: lvl.iconName,
  })
);

interface ActivityLevelSelectorProps {
  visible: boolean;
  currentLevel?: string | null;
  profile: Profile | null;
  userId?: string;
  autoSave?: boolean;
  onClose: () => void;
  onSuccess: (newLevel: string, calculatedMacros: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  }) => void;
}

export function recalculateMacrosForActivity(
  profile: Profile | null,
  activityMultiplier: number
) {
  const { primaryGoal } = parseProfileGoals(profile?.goals);
  const result = calculateMifflinTargets({
    weightKg: Number(profile?.weight) || 75,
    heightCm: Number(profile?.height) || 175,
    age: Number(profile?.age) || 30,
    sex: profile?.sex || null,
    activityMultiplier,
    primaryGoal,
  });
  return {
    calories: result.calories,
    protein: result.protein,
    carbs: result.carbs,
    fats: result.fats,
  };
}

export function ActivityLevelSelector({
  visible,
  currentLevel,
  profile,
  userId,
  autoSave = false,
  onClose,
  onSuccess,
}: ActivityLevelSelectorProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const normalizedCurrent = (currentLevel || '').toLowerCase();

  const handleSelect = async (option: ActivityLevelOption) => {
    if (updatingId) return;

    const calculated = recalculateMacrosForActivity(profile, option.multiplier);

    if (!autoSave || !userId) {
      onSuccess(option.id, calculated);
      onClose();
      return;
    }

    setUpdatingId(option.id);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          activity_level: option.id,
          target_calories: calculated.calories,
          target_protein: calculated.protein,
          target_carbs: calculated.carbs,
          target_fats: calculated.fats,
        })
        .eq('id', userId);

      if (error) throw error;

      onSuccess(option.id, calculated);
      onClose();
    } catch (err: any) {
      console.error('Error updating activity level:', err);
      Toast.show({
        type: 'error',
        text1: 'Update Failed',
        text2: err?.message || 'Could not update your activity level.',
      });
    } finally {
      setUpdatingId(null);
    }
  };
  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheetContainer,
          {
            backgroundColor: colors.surface,
            borderColor: colors.cardBorder,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <View style={styles.handleContainer}>
          <View style={[styles.handleBar, { backgroundColor: colors.border }]} />
        </View>

        <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
          <View style={styles.headerTitleRow}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
              <Ionicons name="fitness-outline" size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.text }]}>Select Activity Level</Text>
              <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                Calibrates daily energy expenditure & macro blueprint.
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeButton, { backgroundColor: colors.surfaceSubtle }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.listScroll}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
        >
          {ACTIVITY_LEVEL_OPTIONS.map((item) => {
            const isSelected = normalizedCurrent === item.id ||
              (normalizedCurrent === 'moderately active' && item.id === 'active') ||
              (normalizedCurrent === 'very active' && item.id === 'athlete');
            const isItemUpdating = updatingId === item.id;

            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.optionCard,
                  {
                    backgroundColor: isSelected ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: isSelected ? colors.primary : colors.borderSubtle,
                  },
                ]}
                onPress={() => handleSelect(item)}
                disabled={Boolean(updatingId)}
                activeOpacity={0.7}
              >
                <View style={styles.optionLeft}>
                  <View style={[styles.optionIconBox, { backgroundColor: isSelected ? colors.primary : colors.card }]}>
                    <Ionicons name={item.icon} size={20} color={isSelected ? colors.onPrimary : colors.textSecondary} />
                  </View>
                  <View style={styles.optionTextContainer}>
                    <Text style={[styles.optionTitle, { color: isSelected ? colors.primaryText : colors.text }]}>
                      {item.title}
                    </Text>
                    <Text style={[styles.optionDesc, { color: colors.textSecondary }]}>
                      {item.description}
                    </Text>
                  </View>
                </View>

                <View style={styles.optionRight}>
                  {isItemUpdating ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : isSelected ? (
                    <View style={[styles.checkCircle, { backgroundColor: colors.primary }]}>
                      <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
                    </View>
                  ) : (
                    <View style={[styles.unselectedRing, { borderColor: colors.border }]} />
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </BottomSheetModal>
  );
}
const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingTop: 12,
    paddingHorizontal: 20,
    maxHeight: '88%',
    elevation: 20,
  },
  handleContainer: {
    alignItems: 'center',
    marginBottom: 12,
  },
  handleBar: {
    width: 44,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(148, 163, 184, 0.2)',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  listScroll: {
    flexShrink: 1,
  },
  listContent: {
    gap: 10,
    paddingBottom: 16,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  optionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  optionIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  optionTextContainer: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  optionDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  optionRight: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  unselectedRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
  },
});


