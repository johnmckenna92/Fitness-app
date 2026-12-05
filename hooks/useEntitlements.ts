import { useAuth, isActiveTrainerLinkedProfile } from '../ctx/AuthContext';
import { SubscriptionTier, getTierLimits, SubscriptionTierConfig } from '../constants/subscriptions';
import { useAppStore } from '../store/useAppStore';

export type FeatureKey =
  | 'adaptive_training_blueprint'
  | 'dynamic_activity_level'
  | 'cooking_mode'
  | 'intelligent_coach_chat'
  | 'smart_label_scanner'
  | 'web_recipe_importer';

const TIER_FEATURE_MATRIX: Record<SubscriptionTier, FeatureKey[]> = {
  free: [],
  pro: [
    'adaptive_training_blueprint',
    'cooking_mode',
    'intelligent_coach_chat',
    'smart_label_scanner',
    'web_recipe_importer',
  ],
  athlete: [
    'adaptive_training_blueprint',
    'dynamic_activity_level',
    'cooking_mode',
    'intelligent_coach_chat',
    'smart_label_scanner',
    'web_recipe_importer',
  ],
};

export interface EntitlementsResult {
  hasProAccess: boolean;
  isTrainerLinked: boolean;
  isActiveTrainerLinked: boolean;
  tier: SubscriptionTier;
  limits: SubscriptionTierConfig;
  hasFeature: (key: FeatureKey) => boolean;
  shouldShowPaywall: (featureRequiredTier?: SubscriptionTier) => boolean;
  getLimitReachedMessage: (limitType?: 'swipes' | 'recipes' | 'general', count?: number) => string;
}

/**
 * Hook to govern paywall bypass and feature entitlements for clients.
 * - Standalone users (`!isActiveTrainerLinked`): resolved by subscription_tier ('free' | 'pro' | 'athlete').
 * - Active Trainer-linked clients (`trainer_id && client_state !== 'deactivated'`):
 *   resolved by trainer_licenses.add_ons (Marketplace add-ons) and bypass consumer paywalls.
 */
export function useEntitlements(): EntitlementsResult {
  const { profile, isPro } = useAuth();
  const trainerAddOns = useAppStore((s) => s.trainerAddOns);

  const isActiveTrainerLinked = isActiveTrainerLinkedProfile(profile);

  const activeTrialTier = (() => {
    const t = (profile?.trial_tier || '').toLowerCase();
    const ends = profile?.trial_ends_at;
    if ((t === 'pro' || t === 'athlete') && ends && new Date(ends).getTime() > Date.now()) {
      return t as SubscriptionTier;
    }
    return null;
  })();

  // Trainer-linked clients automatically inherit Pro access and bypass consumer paywalls
  const hasProAccess = Boolean(
    isPro ||
    profile?.is_pro ||
    (profile as any)?.subscription_tier === 'pro' ||
    (profile as any)?.subscription_tier === 'athlete' ||
    profile?.subscription_status === 'pro' ||
    profile?.subscription_status === 'athlete' ||
    activeTrialTier ||
    isActiveTrainerLinked
  );

  const rawTier = ((profile as any)?.subscription_tier || profile?.subscription_status || 'free').toLowerCase();
  const baseTier: SubscriptionTier =
    rawTier === 'athlete' || activeTrialTier === 'athlete'
      ? 'athlete'
      : rawTier === 'pro' || activeTrialTier === 'pro' || isPro || profile?.is_pro
        ? 'pro'
        : 'free';

  // Effective tier calculation: trainer-linked users are at least 'pro'
  const tier: SubscriptionTier = isActiveTrainerLinked && baseTier !== 'athlete'
    ? 'pro'
    : baseTier;

  const limits = getTierLimits(tier);

  const hasFeature = (key: FeatureKey): boolean => {
    if (isActiveTrainerLinked) {
      return trainerAddOns.includes(key);
    }
    const tierFeatures = TIER_FEATURE_MATRIX[tier] || TIER_FEATURE_MATRIX.free;
    return tierFeatures.includes(key);
  };

  /**
   * Determine whether a paywall or upsell should be displayed.
   * If isActiveTrainerLinked is true, this always returns false.
   */
  const shouldShowPaywall = (featureRequiredTier: SubscriptionTier = 'pro'): boolean => {
    if (isActiveTrainerLinked) return false;
    if (featureRequiredTier === 'athlete') {
      return tier !== 'athlete';
    }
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
      return 'Daily limit reached. Check back tomorrow or contact your coach.';
    }
    if (limitType === 'recipes' && count !== undefined) {
      return `You have reached your weekly limit of ${count} recipes added to your shopping list. Upgrade your plan to expand your grocery capacity!`;
    }
    if (limitType === 'swipes') {
      return 'Daily Limit Reached. Come back tomorrow to load more, or Upgrade for higher limits.';
    }
    return 'Daily limit reached. Upgrade for higher limits.';
  };

  return {
    hasProAccess,
    isTrainerLinked: isActiveTrainerLinked,
    isActiveTrainerLinked,
    tier,
    limits,
    hasFeature,
    shouldShowPaywall,
    getLimitReachedMessage,
  };
}
