export type SubscriptionTier = 'free' | 'pro' | 'athlete';

export type TrainerModuleKey =
  | 'smart_kitchen'
  | 'coach_automation'
  | 'adaptive_performance';

export type GranularAddonFeatureKey =
  | 'smart_label_scanner'
  | 'web_recipe_importer'
  | 'cooking_mode'
  | 'ai_meal_planner'
  | 'grocery_analytics'
  | 'flex_stack_builder'
  | 'telemetry_flags'
  | 'push_triggers'
  | 'intelligent_coach_chat'
  | 'adaptive_training_blueprint'
  | 'dynamic_activity_level';

export const TRAINER_MODULE_FEATURES: Record<
  TrainerModuleKey,
  readonly GranularAddonFeatureKey[]
> = {
  smart_kitchen: [
    'smart_label_scanner',
    'web_recipe_importer',
    'cooking_mode',
    'ai_meal_planner',
    'grocery_analytics',
    'flex_stack_builder',
  ],
  coach_automation: [
    'telemetry_flags',
    'push_triggers',
    'intelligent_coach_chat',
  ],
  adaptive_performance: [
    'adaptive_training_blueprint',
    'dynamic_activity_level',
  ],
};

export interface SubscriptionTierConfig {
  name: string;
  maxCatalogSwipesDaily: number;
  maxShoppingListWeekly: number;
  canUploadPtPlan: boolean;
  hasTimeOfDaySort: boolean;
  hasDeepAnalytics: boolean;
  priceMonthly: number;
}

export const SUBSCRIPTION_TIERS: Record<SubscriptionTier, SubscriptionTierConfig> = {
  free: {
    name: 'Free',
    maxCatalogSwipesDaily: 0,
    maxShoppingListWeekly: 2,
    canUploadPtPlan: false,
    hasTimeOfDaySort: false,
    hasDeepAnalytics: false,
    priceMonthly: 0,
  },
  pro: {
    name: 'Pro',
    maxCatalogSwipesDaily: 5,
    maxShoppingListWeekly: Infinity,
    canUploadPtPlan: true,
    hasTimeOfDaySort: true,
    hasDeepAnalytics: true,
    priceMonthly: 9.99,
  },
  // Kept for v2/backend compatibility; v1 mobile UI folds all capabilities into Pro.
  athlete: {
    name: 'Pro',
    maxCatalogSwipesDaily: 5,
    maxShoppingListWeekly: Infinity,
    canUploadPtPlan: true,
    hasTimeOfDaySort: true,
    hasDeepAnalytics: true,
    priceMonthly: 9.99,
  },
};

export function getTierLimits(tier: string | null | undefined): SubscriptionTierConfig {
  const normalized = (tier || 'free').toLowerCase() as SubscriptionTier;
  return SUBSCRIPTION_TIERS[normalized] || SUBSCRIPTION_TIERS.free;
}
