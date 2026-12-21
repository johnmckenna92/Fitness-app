export type ClientVisibleTier = 'free' | 'pro';
export type RawSubscriptionTier = 'free' | 'pro' | 'athlete';

export interface EffectiveTierProfile {
  subscription_tier?: string | null;
  subscription_status?: string | null;
  is_pro?: boolean | null;
  trial_tier?: string | null;
  trial_ends_at?: string | null;
  trainer_id?: string | null;
  client_state?: string | null;
  billing_provider?: string | null;
  subscription_expires_at?: string | null;
}

export interface EffectiveTierInfo {
  /** v1 mobile UI tier: 'free' | 'pro' (legacy/v2 'athlete' folds into 'pro') */
  tier: ClientVisibleTier;
  /** Underlying tier for v2/backend awareness: 'free' | 'pro' | 'athlete' */
  rawTier: RawSubscriptionTier;
  isPro: boolean;
  isTrial: boolean;
  trialEndsAt: string | null;
  isActiveTrainerLinked: boolean;
  displayLabel: string;
}

function isActiveTrainerLinkedHelper(
  profile: Pick<EffectiveTierProfile, 'trainer_id' | 'client_state'> | null | undefined,
): boolean {
  return Boolean(profile?.trainer_id && profile?.client_state !== 'deactivated');
}

export function formatTrialExpiryUk(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Single source of truth for resolving a user's effective subscription tier on mobile.
 * Evaluates trial_ends_at > now() alongside subscription_tier, subscription_status,
 * is_pro, and active trainer-link status.
 *
 * In v1 mobile UI, 'athlete' folds into 'pro' while preserving rawTier for v2 readiness.
 */
export function getEffectiveTier(
  profile: EffectiveTierProfile | null | undefined,
): EffectiveTierInfo {
  const isActiveTrainerLinked = isActiveTrainerLinkedHelper(profile);

  if (!profile) {
    return {
      tier: 'free',
      rawTier: 'free',
      isPro: false,
      isTrial: false,
      trialEndsAt: null,
      isActiveTrainerLinked: false,
      displayLabel: 'Free',
    };
  }

  const nowMs = Date.now();
  const trialTierRaw = String(profile.trial_tier || '').toLowerCase();
  const trialEndsMs = profile.trial_ends_at ? new Date(profile.trial_ends_at).getTime() : 0;
  const hasActiveTrial =
    (trialTierRaw === 'pro' || trialTierRaw === 'athlete') &&
    !Number.isNaN(trialEndsMs) &&
    trialEndsMs > nowMs;

  const activeTrialTier: RawSubscriptionTier | null = hasActiveTrial
    ? (trialTierRaw as RawSubscriptionTier)
    : null;

  const subTier = String(profile.subscription_tier || '').toLowerCase();
  const subStatus = String(profile.subscription_status || '').toLowerCase();
  const paidTierString = subTier === 'pro' || subTier === 'athlete' ? subTier : subStatus;

  const hasPaidSubscription =
    paidTierString === 'pro' ||
    paidTierString === 'athlete' ||
    profile.is_pro === true;

  let rawTier: RawSubscriptionTier = 'free';
  if (paidTierString === 'athlete' || activeTrialTier === 'athlete') {
    rawTier = 'athlete';
  } else if (paidTierString === 'pro' || activeTrialTier === 'pro' || profile.is_pro === true) {
    rawTier = 'pro';
  } else if (isActiveTrainerLinked) {
    rawTier = 'pro';
  }

  // Enforce Play Billing expiry with a 24-hour renewal grace buffer
  if (
    !isActiveTrainerLinked &&
    profile.billing_provider === 'google_play' &&
    profile.subscription_expires_at &&
    activeTrialTier === null
  ) {
    const expMs = new Date(profile.subscription_expires_at).getTime();
    if (!Number.isNaN(expMs) && Date.now() > expMs + 24 * 60 * 60 * 1000) {
      rawTier = 'free';
    }
  }

  const isPro = rawTier === 'pro' || rawTier === 'athlete' || isActiveTrainerLinked;
  const tier: ClientVisibleTier = isPro ? 'pro' : 'free';
  const isTrial = Boolean(hasActiveTrial && !hasPaidSubscription && !isActiveTrainerLinked);

  const displayLabel = isActiveTrainerLinked
    ? 'Coach Managed'
    : isTrial
      ? 'Pro (Trial)'
      : isPro
        ? 'Pro'
        : 'Free';

  return {
    tier,
    rawTier,
    isPro,
    isTrial,
    trialEndsAt: hasActiveTrial ? (profile.trial_ends_at ?? null) : null,
    isActiveTrainerLinked,
    displayLabel,
  };
}
