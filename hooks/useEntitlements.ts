import { useAuth } from '../ctx/AuthContext';
import {
  SubscriptionTier,
  SubscriptionTierConfig,
  TRAINER_MODULE_FEATURES,
  TrainerModuleKey,
  getTierLimits,
} from '../constants/subscriptions';
import { useAppStore } from '../store/useAppStore';
import { getEffectiveTier } from '../utils/entitlements';

export type FeatureKey =
  | 'adaptive_training_blueprint'
  | 'dynamic_activity_level'
  | 'cooking_mode'
  | 'intelligent_coach_chat'
  | 'smart_label_scanner'
  | 'web_recipe_importer' // Legacy compatibility key
  | 'ai_meal_planner'
  | 'grocery_analytics'
  | 'flex_stack_builder'
  | 'telemetry_flags'
  | 'push_triggers'
  | TrainerModuleKey;

const LEGACY_ADDON_ALIASES: Partial<Record<FeatureKey, readonly string[]>> = {
  smart_label_scanner: ['recipe_ocr'],
};

const TIER_FEATURE_MATRIX: Record<SubscriptionTier, FeatureKey[]> = {
  free: [],
  pro: [
    'adaptive_training_blueprint',
    'dynamic_activity_level',
    'cooking_mode',
    'intelligent_coach_chat',
    'smart_label_scanner',
    'web_recipe_importer',
    'ai_meal_planner',
    'grocery_analytics',
    'flex_stack_builder',
    'smart_kitchen',
    'coach_automation',
    'adaptive_performance',
  ],
  athlete: [
    'adaptive_training_blueprint',
    'dynamic_activity_level',
    'cooking_mode',
    'intelligent_coach_chat',
    'smart_label_scanner',
    'web_recipe_importer',
    'ai_meal_planner',
    'grocery_analytics',
    'flex_stack_builder',
    'smart_kitchen',
    'coach_automation',
    'adaptive_performance',
  ],
};

export interface EntitlementsResult {
  hasProAccess: boolean;
  isTrainerLinked: boolean;
  isActiveTrainerLinked: boolean;
  tier: 'free' | 'pro';
  isTrial: boolean;
  trialEndsAt: string | null;
  tierDisplayLabel: string;
  limits: SubscriptionTierConfig;
  hasFeature: (key: FeatureKey) => boolean;
  shouldShowPaywall: (featureRequiredTier?: SubscriptionTier) => boolean;
  getLimitReachedMessage: (limitType?: 'swipes' | 'recipes' | 'general', count?: number) => string;
}

/**
 * Hook to govern paywall bypass and feature entitlements for clients.
 * - Standalone users (`!isActiveTrainerLinked`): resolved via `getEffectiveTier(profile)` ('free' | 'pro').
 * - Active Trainer-linked clients (`trainer_id && client_state !== 'deactivated'`):
 *   resolved by trainer_licenses.add_ons (Marketplace add-ons) and bypass consumer paywalls.
 */
export function useEntitlements(): EntitlementsResult {
  const { profile, isPro } = useAuth();
  const trainerAddOns = useAppStore((s) => s.trainerAddOns);

  const effective = getEffectiveTier(profile);
  const isActiveTrainerLinked = effective.isActiveTrainerLinked;
  const hasProAccess = Boolean(effective.isPro || isPro);
  const tier: 'free' | 'pro' = hasProAccess ? 'pro' : 'free';
  const limits = getTierLimits(tier);

  const hasFeature = (key: FeatureKey): boolean => {
    if (isActiveTrainerLinked) {
      if (key === 'intelligent_coach_chat' || key === 'coach_automation') {
        return false;
      }
      if (trainerAddOns.includes(key)) {
        return true;
      }

      const legacyAliases = LEGACY_ADDON_ALIASES[key];
      if (legacyAliases?.some((alias) => trainerAddOns.includes(alias))) {
        return true;
      }

      if (key in TRAINER_MODULE_FEATURES) {
        const moduleFeatures = TRAINER_MODULE_FEATURES[key as TrainerModuleKey];
        return moduleFeatures.some(
          (granularKey) =>
            trainerAddOns.includes(granularKey) ||
            (LEGACY_ADDON_ALIASES[granularKey]?.some((alias) =>
              trainerAddOns.includes(alias)
            ) ??
              false)
        );
      }

      return (Object.keys(TRAINER_MODULE_FEATURES) as TrainerModuleKey[]).some(
        (moduleKey) =>
          trainerAddOns.includes(moduleKey) &&
          (TRAINER_MODULE_FEATURES[moduleKey] as readonly string[]).includes(key)
      );
    }
    const tierFeatures = TIER_FEATURE_MATRIX[tier] || TIER_FEATURE_MATRIX.free;
    return tierFeatures.includes(key);
  };

  /**
   * Determine whether a paywall or upsell should be displayed.
   * If isActiveTrainerLinked is true, this always returns false.
   */
  const shouldShowPaywall = (_featureRequiredTier: SubscriptionTier = 'pro'): boolean => {
    if (isActiveTrainerLinked) return false;
    return !hasProAccess;
  };

  /**
   * Neutral fallback notification for trainer-linked clients vs upsell text for standalone users.
   */
  const getLimitReachedMessage = (
    limitType: 'swipes' | 'recipes' | 'general' = 'general',
    count?: number
  ): string => {
    if (isActiveTrainerLinked) {
      return `You have used all ${count ?? "daily"} discovery swipes for today. Come back tomorrow for fresh matches, or browse the recipe grid now.`;
    }
    if (limitType === 'recipes' && count !== undefined) {
      return `You have reached your weekly limit of ${count} recipes added to your shopping list. Upgrade to Pro to unlock unlimited recipes.`;
    }
    if (limitType === 'swipes') {
      return `You have used all ${count ?? "daily"} discovery swipes for today. Come back tomorrow for fresh matches, or browse the recipe grid now.`;
    }
    return 'You have reached your daily limit. Upgrade to Pro for higher limits.';
  };

  return {
    hasProAccess,
    isTrainerLinked: isActiveTrainerLinked,
    isActiveTrainerLinked,
    tier,
    isTrial: effective.isTrial,
    trialEndsAt: effective.trialEndsAt,
    tierDisplayLabel: effective.displayLabel,
    limits,
    hasFeature,
    shouldShowPaywall,
    getLimitReachedMessage,
  };
}
