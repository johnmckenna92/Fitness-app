import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@^2";

export type AiFeatureKey =
  | "coach"
  | "vision_meal"
  | "help_assistant"
  | "shopping_optimiser"
  | "monthly_review"
  | "moderation";

export type EffectiveTier = "free" | "trial_pro" | "pro" | "athlete";

const TIER_DAILY_LIMITS: Record<
  Exclude<AiFeatureKey, "moderation">,
  Record<EffectiveTier, number>
> = {
  coach: { free: 0, trial_pro: 5, pro: 20, athlete: 60 },
  vision_meal: { free: 2, trial_pro: 2, pro: 10, athlete: 20 },
  help_assistant: { free: 5, trial_pro: 10, pro: 20, athlete: 20 },
  shopping_optimiser: { free: 2, trial_pro: 3, pro: 5, athlete: 10 },
  monthly_review: { free: 3, trial_pro: 5, pro: 10, athlete: 20 },
};

export interface AiGuardResult {
  allowed: boolean;
  response?: Response;
  tier?: EffectiveTier;
  userId?: string | null;
}

export function createServiceClient(): SupabaseClient | null {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function resolveEffectiveTier(
  profile: any,
  hasActivePaidTrainerSuite: boolean = false
): EffectiveTier {
  if (!profile) return "free";

  const nowMs = Date.now();
  const trialTier = String(profile.trial_tier || "").toLowerCase();
  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at).getTime() : 0;
  const hasActiveTrial =
    (trialTier === "pro" || trialTier === "athlete") && trialEnds > nowMs;

  const rawTier = String(
    profile.subscription_tier || profile.subscription_status || "free"
  ).toLowerCase();

  let tier: EffectiveTier = "free";
  if (rawTier === "athlete") {
    tier = "athlete";
  } else if (rawTier === "pro" || profile.is_pro === true) {
    tier = "pro";
  }

  const isTrainerLinked = Boolean(
    profile.trainer_id && profile.client_state !== "deactivated"
  );

  // Enforce Play Billing expiry with a 24-hour renewal grace buffer
  if (
    !isTrainerLinked &&
    profile.billing_provider === "google_play" &&
    profile.subscription_expires_at
  ) {
    const expMs = new Date(profile.subscription_expires_at).getTime();
    if (!Number.isNaN(expMs) && Date.now() > expMs + 24 * 60 * 60 * 1000) {
      tier = "free";
    }
  }

  if (isTrainerLinked && tier === "free" && hasActivePaidTrainerSuite) {
    tier = "pro";
  }

  if (String(profile.role || "").toLowerCase() === "trainer" && tier === "free" && hasActivePaidTrainerSuite) {
    tier = "pro";
  }

  // Standalone free accounts with an active trial resolve to capped trial_pro
  if (tier === "free" && !isTrainerLinked && hasActiveTrial) {
    tier = "trial_pro";
  }

  return tier;
}

export type CanonicalSuiteKey =
  | "smart_kitchen"
  | "coach_automation"
  | "adaptive_performance";

const LEGACY_KEY_TO_SUITE: Record<string, CanonicalSuiteKey> = {
  smart_kitchen: "smart_kitchen",
  smart_label_scanner: "smart_kitchen",
  recipe_ocr: "smart_kitchen",
  web_recipe_importer: "smart_kitchen",
  cooking_mode: "smart_kitchen",
  ai_meal_planner: "smart_kitchen",
  grocery_analytics: "smart_kitchen",
  flex_stack_builder: "smart_kitchen",
  coach_automation: "coach_automation",
  telemetry_flags: "coach_automation",
  push_triggers: "coach_automation",
  intelligent_coach_chat: "coach_automation",
  adaptive_performance: "adaptive_performance",
  adaptive_training_blueprint: "adaptive_performance",
  dynamic_activity_level: "adaptive_performance",
};

export function normalizeOwnedSuites(addOns: unknown): Set<CanonicalSuiteKey> {
  const out = new Set<CanonicalSuiteKey>();
  if (!Array.isArray(addOns)) return out;
  for (const item of addOns) {
    const key = LEGACY_KEY_TO_SUITE[String(item || "").trim().toLowerCase()];
    if (key) out.add(key);
  }
  return out;
}

export async function hasEffectiveClientSuite(
  adminClient: SupabaseClient,
  trainerId: string,
  clientId: string,
  requiredSuite: string,
  legacyKeys: string[] = []
): Promise<{ allowed: boolean; error: boolean }> {
  const { data: licenseRow, error: licErr } = await adminClient
    .from("trainer_licenses")
    .select("add_ons, is_active, expires_at")
    .eq("trainer_id", trainerId)
    .eq("is_active", true)
    .maybeSingle();

  if (licErr) {
    console.error("[aiGuard] Effective suite license error:", licErr.message);
    return { allowed: false, error: true };
  }

  const notExpired =
    !licenseRow?.expires_at || new Date(licenseRow.expires_at).getTime() > Date.now();
  if (!licenseRow || !notExpired) {
    return { allowed: false, error: false };
  }

  const ownedSuites = normalizeOwnedSuites(licenseRow.add_ons);
  const candidateSuites = new Set<CanonicalSuiteKey>();
  const directCanonical = LEGACY_KEY_TO_SUITE[requiredSuite.trim().toLowerCase()];
  if (directCanonical) candidateSuites.add(directCanonical);
  for (const lk of legacyKeys) {
    const mapped = LEGACY_KEY_TO_SUITE[lk.trim().toLowerCase()];
    if (mapped) candidateSuites.add(mapped);
  }

  const matchingOwned = Array.from(candidateSuites).filter((s) => ownedSuites.has(s));
  if (matchingOwned.length === 0) {
    return { allowed: false, error: false };
  }

  const { data: accessRows, error: accErr } = await adminClient
    .from("trainer_client_suite_access")
    .select("suite_key")
    .eq("trainer_id", trainerId)
    .eq("client_id", clientId)
    .eq("enabled", true)
    .in("suite_key", matchingOwned)
    .limit(1);

  if (accErr) {
    console.error("[aiGuard] Effective suite access error:", accErr.message);
    return { allowed: false, error: true };
  }

  return { allowed: Array.isArray(accessRows) && accessRows.length > 0, error: false };
}

export interface FeatureEntitlementResult {
  allowed: boolean;
  response?: Response;
  userId?: string;
  effectiveTier?: EffectiveTier;
  isTrainerLinked?: boolean;
}

export async function enforceFeatureEntitlement(params: {
  req: Request;
  corsHeaders: Record<string, string>;
  requiredSuite: string;
  legacyKeys?: string[];
  allowStandalonePro?: boolean;
  standaloneOnly?: boolean;
  featureLabel: string;
  userId?: string | null;
}): Promise<FeatureEntitlementResult> {
  const {
    req,
    corsHeaders,
    requiredSuite,
    legacyKeys = [],
    allowStandalonePro = true,
    standaloneOnly = false,
    featureLabel,
  } = params;

  const adminClient = createServiceClient();
  if (!adminClient) {
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  let userId = params.userId ?? null;
  if (!userId) {
    const authHeader = req.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      const { data } = await adminClient.auth.getUser(token).catch(() => ({ data: { user: null } }));
      userId = data?.user?.id ?? null;
    }
  }

  if (!userId) {
    return {
      allowed: false,
      response: Response.json(
        { error: "Unauthorized: Valid authentication token required." },
        { status: 401, headers: corsHeaders }
      ),
    };
  }

  const { data: profile, error: profErr } = await adminClient
    .from("profiles")
    .select(
      "role, is_banned, banned_reason, subscription_tier, subscription_status, is_pro, trainer_id, client_state, trial_tier, trial_ends_at, billing_provider, subscription_expires_at"
    )
    .eq("id", userId)
    .maybeSingle();

  if (profErr) {
    console.error("[aiGuard] Entitlement profile error:", profErr.message);
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  if (profile?.is_banned) {
    return {
      allowed: false,
      response: Response.json(
        {
          error:
            profile.banned_reason ||
            "Your account has been suspended. Please contact support.",
        },
        { status: 403, headers: corsHeaders }
      ),
    };
  }

  const isTrainerLinked = Boolean(
    profile?.trainer_id && profile?.client_state !== "deactivated"
  );

  if (isTrainerLinked && profile?.trainer_id) {
    if (standaloneOnly) {
      return {
        allowed: false,
        response: Response.json(
          { error: "This tool is not currently enabled on your account." },
          { status: 403, headers: corsHeaders }
        ),
      };
    }

    const { allowed, error: suiteErr } = await hasEffectiveClientSuite(
      adminClient,
      profile.trainer_id,
      userId,
      requiredSuite,
      legacyKeys
    );

    if (suiteErr) {
      return {
        allowed: false,
        response: Response.json(
          { error: "Service temporarily unavailable. Please try again shortly." },
          { status: 503, headers: corsHeaders }
        ),
      };
    }

    if (!allowed) {
      return {
        allowed: false,
        response: Response.json(
          { error: "This tool is not currently enabled on your account." },
          { status: 403, headers: corsHeaders }
        ),
      };
    }

    return { allowed: true, userId, effectiveTier: "pro", isTrainerLinked: true };
  }

  const standaloneTier = resolveEffectiveTier(profile, false);
  const isTrainerAccount = String(profile?.role || "").toLowerCase() === "trainer";

  if (isTrainerAccount) {
    if (standaloneOnly) {
      const hasConsumerPro = standaloneTier === "pro" || standaloneTier === "athlete";
      if (!hasConsumerPro) {
        return {
          allowed: false,
          response: Response.json(
            { error: `${featureLabel} requires an active MacroStack Pro plan.` },
            { status: 403, headers: corsHeaders }
          ),
        };
      }
      return { allowed: true, userId, effectiveTier: standaloneTier };
    }

    const { data: trainerLic, error: licErr } = await adminClient
      .from("trainer_licenses")
      .select("add_ons, is_active, expires_at")
      .eq("trainer_id", userId)
      .eq("is_active", true)
      .maybeSingle();

    if (licErr) {
      console.error("[aiGuard] Trainer license lookup error:", licErr.message);
      return {
        allowed: false,
        response: Response.json(
          { error: "Service temporarily unavailable. Please try again shortly." },
          { status: 503, headers: corsHeaders }
        ),
      };
    }

    const notExpired =
      !trainerLic?.expires_at || new Date(trainerLic.expires_at).getTime() > Date.now();
    const ownedSuites =
      trainerLic && notExpired ? normalizeOwnedSuites(trainerLic.add_ons) : new Set<CanonicalSuiteKey>();

    const candidateSuites = new Set<CanonicalSuiteKey>();
    const directCanonical = LEGACY_KEY_TO_SUITE[requiredSuite.trim().toLowerCase()];
    if (directCanonical) candidateSuites.add(directCanonical);
    for (const lk of legacyKeys) {
      const mapped = LEGACY_KEY_TO_SUITE[lk.trim().toLowerCase()];
      if (mapped) candidateSuites.add(mapped);
    }

    const hasRequiredSuite = Array.from(candidateSuites).some((s) => ownedSuites.has(s));
    const hasConsumerPro =
      allowStandalonePro && (standaloneTier === "pro" || standaloneTier === "athlete");

    if (!hasRequiredSuite && !hasConsumerPro) {
      return {
        allowed: false,
        response: Response.json(
          { error: `${featureLabel} requires an active coach suite or MacroStack Pro plan.` },
          { status: 403, headers: corsHeaders }
        ),
      };
    }

    return { allowed: true, userId, effectiveTier: "pro" };
  }

  const isProOrAthlete =
    standaloneTier === "pro" ||
    standaloneTier === "athlete" ||
    standaloneTier === "trial_pro";

  if (!allowStandalonePro || !isProOrAthlete) {
    return {
      allowed: false,
      response: Response.json(
        { error: `${featureLabel} requires an active MacroStack Pro plan.` },
        { status: 403, headers: corsHeaders }
      ),
    };
  }

  return { allowed: true, userId, effectiveTier: standaloneTier };
}

export async function enforceAiGuard(params: {
  req: Request;
  corsHeaders: Record<string, string>;
  feature: AiFeatureKey;
  userClient?: SupabaseClient | null;
  userId?: string | null;
  requireAuth?: boolean;
  effectiveTier?: EffectiveTier;
}): Promise<AiGuardResult> {
  const { req, corsHeaders, feature, userClient, requireAuth = true } = params;
  const adminClient = createServiceClient();
  const db = adminClient || userClient;

  // Resolve userId if not passed
  let userId = params.userId ?? null;
  if (!userId && userClient) {
    const { data } = await userClient.auth.getUser().catch(() => ({ data: { user: null } }));
    userId = data?.user?.id ?? null;
  } else if (!userId && adminClient) {
    const authHeader = req.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      const { data } = await adminClient.auth.getUser(token).catch(() => ({ data: { user: null } }));
      userId = data?.user?.id ?? null;
    }
  }

  if (requireAuth && !userId) {
    return {
      allowed: false,
      response: Response.json(
        { error: "Unauthorized: Valid authentication token required." },
        { status: 401, headers: corsHeaders }
      ),
    };
  }

  if (!db) {
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  // 1 & 2. Parallelise global kill switch + ban/tier lookup (fail closed on DB errors)
  let tier: EffectiveTier = "free";
  try {
    const [cfgRes, profileRes] = await Promise.all([
      db
        .from("system_config")
        .select("value")
        .eq("key", "ai_enabled")
        .maybeSingle(),
      userId
        ? db
            .from("profiles")
            .select(
              "role, is_banned, banned_reason, subscription_tier, subscription_status, is_pro, trainer_id, client_state, trial_tier, trial_ends_at, billing_provider, subscription_expires_at"
            )
            .eq("id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (cfgRes.error || profileRes.error) {
      console.error("[aiGuard] Guardrail lookup failed:", cfgRes.error?.message || profileRes.error?.message);
      return {
        allowed: false,
        response: Response.json(
          { error: "Service temporarily unavailable. Please try again shortly." },
          { status: 503, headers: corsHeaders }
        ),
      };
    }

    const cfg = cfgRes?.data;
    if (cfg && (cfg.value === false || cfg.value === "false")) {
      return {
        allowed: false,
        response: Response.json(
          {
            code: "MAINTENANCE_PAUSED",
            message:
              "Smart features are temporarily paused for maintenance. Please try again shortly.",
            error:
              "Smart features are temporarily paused for maintenance. Please try again shortly.",
          },
          { status: 503, headers: corsHeaders }
        ),
      };
    }

    const profile = profileRes?.data;
    if (profile?.is_banned) {
      return {
        allowed: false,
        response: Response.json(
          {
            error:
              profile.banned_reason ||
              "Your account has been suspended. Please contact support.",
          },
          { status: 403, headers: corsHeaders }
        ),
      };
    }

    let hasActivePaidTrainerSuite = false;
    const isLinkedClient = Boolean(
      profile?.trainer_id && profile?.client_state !== "deactivated"
    );
    const isTrainerAccount = String(profile?.role || "").toLowerCase() === "trainer";

    if (isLinkedClient && profile?.trainer_id && userId) {
      const { data: lic } = await db
        .from("trainer_licenses")
        .select("add_ons, is_active, expires_at")
        .eq("trainer_id", profile.trainer_id)
        .eq("is_active", true)
        .maybeSingle();
      const licValid =
        lic && (!lic.expires_at || new Date(lic.expires_at).getTime() > Date.now());
      const ownedSuites = licValid
        ? Array.from(normalizeOwnedSuites(lic.add_ons)).filter(
            (s) => s === "smart_kitchen" || s === "adaptive_performance"
          )
        : [];
      if (ownedSuites.length > 0) {
        const { data: enabledRows } = await db
          .from("trainer_client_suite_access")
          .select("suite_key")
          .eq("trainer_id", profile.trainer_id)
          .eq("client_id", userId)
          .eq("enabled", true)
          .in("suite_key", ownedSuites)
          .limit(1);
        hasActivePaidTrainerSuite = Array.isArray(enabledRows) && enabledRows.length > 0;
      }
    } else if (isTrainerAccount && userId) {
      const { data: lic } = await db
        .from("trainer_licenses")
        .select("add_ons, is_active, expires_at")
        .eq("trainer_id", userId)
        .eq("is_active", true)
        .maybeSingle();
      const licValid =
        lic && (!lic.expires_at || new Date(lic.expires_at).getTime() > Date.now());
      if (licValid && normalizeOwnedSuites(lic.add_ons).size > 0) {
        hasActivePaidTrainerSuite = true;
      }
    }

    tier = params.effectiveTier ?? resolveEffectiveTier(profile, hasActivePaidTrainerSuite);
  } catch (err) {
    console.error("[aiGuard] Unexpected guardrail error:", err);
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  if (feature === "moderation") {
    return { allowed: true, tier, userId };
  }

  // 3. Atomic server-side daily quota check (fail closed if adminClient unavailable or RPC fails)
  const dailyLimit = TIER_DAILY_LIMITS[feature][tier];
  if (dailyLimit <= 0) {
    return {
      allowed: false,
      tier,
      userId,
      response: Response.json(
        { error: "This feature requires an active MacroStack Pro plan." },
        { status: 403, headers: corsHeaders }
      ),
    };
  }
  if (!adminClient) {
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  try {
    const { data: quotaRows, error: quotaErr } = await adminClient.rpc(
      "increment_ai_usage_daily",
      {
        p_user_id: userId,
        p_feature: feature,
        p_limit: dailyLimit,
      }
    );

    if (quotaErr) {
      console.error("[aiGuard] Quota RPC error:", quotaErr.message);
      return {
        allowed: false,
        response: Response.json(
          { error: "Service temporarily unavailable. Please try again shortly." },
          { status: 503, headers: corsHeaders }
        ),
      };
    }

    if (Array.isArray(quotaRows) && quotaRows.length > 0) {
      const row = quotaRows[0];
      if (row && row.allowed === false) {
        return {
          allowed: false,
          tier,
          userId,
          response: Response.json(
            {
              error: `You have reached your daily allowance (${dailyLimit}/day) for this feature. Your quota resets automatically at midnight UTC.`,
            },
            { status: 429, headers: corsHeaders }
          ),
        };
      }
    }
  } catch (err) {
    console.error("[aiGuard] Quota check exception:", err);
    return {
      allowed: false,
      response: Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  return { allowed: true, tier, userId };
}
