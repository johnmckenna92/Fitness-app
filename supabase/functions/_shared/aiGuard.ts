import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@^2";

export type AiFeatureKey =
  | "coach"
  | "vision_meal"
  | "help_assistant"
  | "shopping_optimiser"
  | "monthly_review"
  | "moderation";

export type EffectiveTier = "free" | "pro" | "athlete";

const TIER_DAILY_LIMITS: Record<
  Exclude<AiFeatureKey, "moderation">,
  Record<EffectiveTier, number>
> = {
  coach: { free: 3, pro: 20, athlete: 60 },
  vision_meal: { free: 2, pro: 10, athlete: 20 },
  help_assistant: { free: 5, pro: 20, athlete: 20 },
  shopping_optimiser: { free: 2, pro: 5, athlete: 10 },
  monthly_review: { free: 3, pro: 10, athlete: 20 },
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

function resolveEffectiveTier(profile: any): EffectiveTier {
  if (!profile) return "free";

  const nowMs = Date.now();
  const trialTier = String(profile.trial_tier || "").toLowerCase();
  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at).getTime() : 0;
  const activeTrial =
    (trialTier === "pro" || trialTier === "athlete") && trialEnds > nowMs
      ? (trialTier as EffectiveTier)
      : null;

  const rawTier = String(
    profile.subscription_tier || profile.subscription_status || "free"
  ).toLowerCase();

  let tier: EffectiveTier = "free";
  if (rawTier === "athlete" || activeTrial === "athlete") {
    tier = "athlete";
  } else if (
    rawTier === "pro" ||
    activeTrial === "pro" ||
    profile.is_pro === true
  ) {
    tier = "pro";
  }

  const isTrainerLinked = Boolean(
    profile.trainer_id && profile.client_state !== "deactivated"
  );

  // Enforce Play Billing expiry with a 24-hour renewal grace buffer
  if (
    !isTrainerLinked &&
    profile.billing_provider === "google_play" &&
    profile.subscription_expires_at &&
    activeTrial === null
  ) {
    const expMs = new Date(profile.subscription_expires_at).getTime();
    if (!Number.isNaN(expMs) && Date.now() > expMs + 24 * 60 * 60 * 1000) {
      tier = "free";
    }
  }

  if (isTrainerLinked && tier === "free") {
    tier = "pro";
  }

  if (String(profile.role || "").toLowerCase() === "trainer" && tier === "free") {
    tier = "pro";
  }

  return tier;
}

export async function enforceAiGuard(params: {
  req: Request;
  corsHeaders: Record<string, string>;
  feature: AiFeatureKey;
  userClient?: SupabaseClient | null;
  userId?: string | null;
  requireAuth?: boolean;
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

    tier = resolveEffectiveTier(profile);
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
