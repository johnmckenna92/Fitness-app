import { createClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";
import { getCorsHeaders } from "../_shared/cors.ts";

const ALLOWED_ORIGINS = new Set([
  "https://macrostack.co.uk",
  "https://www.macrostack.co.uk",
  "https://app.macrostack.co.uk",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const ALLOWED_RETURN_PATHS = new Set(["/client-dashboard", "/add-ons", "/plan", "/roster"]);

const LEGACY_ADDON_SUITE_ALIASES: Record<string, string> = {
  recipe_ocr: "smart_kitchen",
  smart_label_scanner: "smart_kitchen",
  web_recipe_importer: "smart_kitchen",
  cooking_mode: "smart_kitchen",
  ai_meal_planner: "smart_kitchen",
  grocery_analytics: "smart_kitchen",
  telemetry_flags: "coach_automation",
  push_triggers: "coach_automation",
  intelligent_coach_chat: "coach_automation",
  adaptive_training_blueprint: "adaptive_performance",
  dynamic_activity_level: "adaptive_performance",
};

function normaliseSuiteKey(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  return LEGACY_ADDON_SUITE_ALIASES[cleaned] ?? cleaned;
}

const PRICE_CONFIG: Record<string, { purchase_type: "tier" | "addon" | "seats"; tier?: string; addon_key?: string }> = {
  price_1UafjLKWNmTjTb7F2pdeCWv8: { purchase_type: "tier", tier: "pro" },
  price_1Ul9DRKWNmTjTb7FE0ITPjDt: { purchase_type: "seats", addon_key: "client_seats_10" },
  price_1Ul9DkKWNmTjTb7FhFaDpHnD: { purchase_type: "seats", addon_key: "client_seats_25" },
  price_1Ul9E3KWNmTjTb7FMA4o6F4h: { purchase_type: "seats", addon_key: "client_seats_unlimited" },
  price_1Ul9BSKWNmTjTb7F7QQWlcx8: { purchase_type: "addon", addon_key: "smart_kitchen" },
  price_1Ul9BwKWNmTjTb7FJ12TUPat: { purchase_type: "addon", addon_key: "coach_automation" },
  price_1Ul9ChKWNmTjTb7FpdXqY6H4: { purchase_type: "addon", addon_key: "adaptive_performance" },
};

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return jsonResponse({ error: "Missing Authorization header" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !stripeSecretKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: { user }, error: authError } = await userClient.auth.getUser(token);
    if (authError || !user) return jsonResponse({ error: "Unauthorized: Invalid token" }, 401);

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== "object") return jsonResponse({ error: "Invalid JSON request payload" }, 400);

    const priceId = typeof payload.price_id === "string" ? payload.price_id.trim() : "";
    const config = PRICE_CONFIG[priceId];
    if (!config) return jsonResponse({ error: "Invalid or unsupported price_id" }, 400);

    const safeReturnPath =
      typeof payload.return_path === "string" && ALLOWED_RETURN_PATHS.has(payload.return_path)
        ? payload.return_path
        : "/client-dashboard";

    const reqOrigin = req.headers.get("origin") ?? "";
    const safeOrigin = ALLOWED_ORIGINS.has(reqOrigin) ? reqOrigin : "https://macrostack.co.uk";

    const adminDb = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: profile, error: profErr } = await adminDb
      .from("profiles")
      .select("stripe_customer_id, is_banned, role, trainer_id, client_state, account_status, billing_provider, is_pro, subscription_expires_at")
      .eq("id", user.id)
      .maybeSingle();

    if (profErr) {
      console.error("[stripe-checkout] Profile lookup error:", profErr.message);
      return jsonResponse({ error: "Unable to verify account status." }, 500);
    }

    if (profile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted." }, 403);
    }

    if (profile?.account_status && profile.account_status !== "active") {
      return jsonResponse({ error: "Subscriptions cannot be activated while account deletion is scheduled." }, 403);
    }

    if (config.purchase_type === "tier") {
      if (profile?.trainer_id && profile?.client_state !== "deactivated") {
        return jsonResponse({ error: "Coach-linked accounts inherit capabilities from their coach." }, 403);
      }
      const hasActiveGooglePlay =
        profile?.billing_provider === "google_play" &&
        profile?.is_pro === true &&
        (!profile.subscription_expires_at ||
          Date.parse(String(profile.subscription_expires_at)) + 24 * 60 * 60 * 1000 > Date.now());
      if (hasActiveGooglePlay) {
        return jsonResponse({ error: "Your Pro plan is already active via Google Play." }, 409);
      }
    }

    if (config.purchase_type !== "tier" && profile?.role !== "trainer") {
      return jsonResponse({ error: "Trainer workspace licences require a coach account." }, 403);
    }

    if (config.purchase_type === "addon" && config.addon_key) {
      const { data: licenseRow, error: licErr } = await adminDb
        .from("trainer_licenses")
        .select("add_ons, is_active")
        .eq("trainer_id", user.id)
        .maybeSingle();

      if (licErr) {
        console.error("[stripe-checkout] License lookup error:", licErr.message);
        return jsonResponse({ error: "Unable to verify existing bolt-ons." }, 500);
      }

      const activeSuites = Array.isArray(licenseRow?.add_ons)
        ? (licenseRow.add_ons as unknown[])
            .filter((item): item is string => typeof item === "string")
            .map(normaliseSuiteKey)
        : [];

      if (licenseRow?.is_active !== false && activeSuites.includes(normaliseSuiteKey(config.addon_key))) {
        return jsonResponse(
          { error: "This bolt-on is already active on your account. Use Manage Billing to make changes." },
          409
        );
      }
    }

    const stripe = new Stripe(stripeSecretKey, { apiVersion: "2025-03-31.basil", httpClient: Stripe.createFetchHttpClient() });

    const sharedMetadata: Record<string, string> = { userId: user.id, purchase_type: config.purchase_type, price_id: priceId };
    if (config.tier) sharedMetadata.tier = config.tier;
    if (config.addon_key) sharedMetadata.addon_key = config.addon_key;

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: user.id,
      success_url: `${safeOrigin}${safeReturnPath}?payment=success`,
      cancel_url: `${safeOrigin}${safeReturnPath}`,
      metadata: sharedMetadata,
      subscription_data: { metadata: sharedMetadata },
    };

    if (profile?.stripe_customer_id && String(profile.stripe_customer_id).startsWith("cus_")) {
      const existingCustomerId = String(profile.stripe_customer_id);
      const existingSubs = await stripe.subscriptions.list({
        customer: existingCustomerId,
        status: "all",
        limit: 100,
      });
      const hasDuplicateSku = existingSubs.data.some(
        (sub) =>
          (sub.status === "active" || sub.status === "trialing") &&
          sub.items.data.some((item) => item.price?.id === priceId)
      );
      if (hasDuplicateSku) {
        return jsonResponse(
          { error: "You already have an active subscription for this plan." },
          409
        );
      }
      sessionParams.customer = existingCustomerId;
    } else if (user.email) {
      sessionParams.customer_email = user.email;
    }

    const session = await stripe.checkout.sessions.create(sessionParams);
    if (!session.url) return jsonResponse({ error: "Failed to generate checkout URL" }, 500);

    return jsonResponse({ checkout_url: session.url, session_id: session.id }, 200);
  } catch (err: unknown) {
    console.error("[stripe-checkout] Error creating checkout session:", err);
    return jsonResponse({ error: "Unable to initiate checkout. Please try again." }, 500);
  }
});
