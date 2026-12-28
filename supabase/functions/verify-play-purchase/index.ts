import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  PLAY_PACKAGE_NAME,
  PLAY_PRO_SKU,
  fetchPlaySubscriptionV2,
  reconcilePlaySubscriptionToProfile,
  sha256Hex,
} from "../_shared/playBilling.ts";

interface VerifyRequestBody {
  purchaseToken?: string;
  productId?: string;
  packageName?: string;
  orderId?: string;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return Response.json({ error: "Method not allowed." }, { status: 405, headers: corsHeaders });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return Response.json({ error: "Missing Authorization header." }, { status: 401, headers: corsHeaders });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const serviceAccountJson = Deno.env.get("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON") ?? "";

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return Response.json({ error: "Server configuration incomplete." }, { status: 500, headers: corsHeaders });
    }
    if (!serviceAccountJson) {
      return Response.json(
        { error: "Play Billing verification is not configured on this environment." },
        { status: 503, headers: corsHeaders }
      );
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers: corsHeaders });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: profile, error: profErr } = await adminClient
      .from("profiles")
      .select("id, is_banned, trainer_id, client_state, account_status, billing_provider, stripe_subscription_id, subscription_status")
      .eq("id", user.id)
      .single();

    if (profErr || !profile) {
      return Response.json({ error: "Profile not found." }, { status: 404, headers: corsHeaders });
    }
    if (profile.is_banned) {
      return Response.json({ error: "Account suspended." }, { status: 403, headers: corsHeaders });
    }
    if (profile.account_status === "pending_deletion") {
      return Response.json(
        { error: "Accounts scheduled for deletion cannot activate subscriptions." },
        { status: 403, headers: corsHeaders }
      );
    }
    if (profile.trainer_id && profile.client_state !== "deactivated") {
      return Response.json(
        { error: "Coach-managed accounts inherit capabilities from their assigned coach." },
        { status: 400, headers: corsHeaders }
      );
    }
    if (
      profile.billing_provider === "stripe" &&
      profile.stripe_subscription_id &&
      profile.subscription_status !== "cancelled"
    ) {
      return Response.json(
        { error: "Your Pro subscription is already managed via web billing." },
        { status: 409, headers: corsHeaders }
      );
    }

    const body: VerifyRequestBody = await req.json().catch(() => ({}));
    const purchaseToken = typeof body.purchaseToken === "string" ? body.purchaseToken.trim() : "";
    const productId = typeof body.productId === "string" ? body.productId.trim() : PLAY_PRO_SKU;
    const packageName = typeof body.packageName === "string" && body.packageName.trim()
      ? body.packageName.trim()
      : PLAY_PACKAGE_NAME;

    if (!purchaseToken || packageName !== PLAY_PACKAGE_NAME || productId !== PLAY_PRO_SKU) {
      return Response.json({ error: "Invalid Play purchase payload." }, { status: 400, headers: corsHeaders });
    }

    const tokenHash = await sha256Hex(purchaseToken);

    const { data: existingTokenRow } = await adminClient
      .from("play_billing_events")
      .select("user_id")
      .eq("purchase_token_hash", tokenHash)
      .maybeSingle();

    if (existingTokenRow && existingTokenRow.user_id !== user.id) {
      return Response.json(
        { error: "This Google Play purchase token is already linked to another account." },
        { status: 409, headers: corsHeaders }
      );
    }

    const playResult = await fetchPlaySubscriptionV2({
      serviceAccountJson,
      packageName,
      purchaseToken,
    });

    if (!playResult.ok) {
      return Response.json({ error: "Unable to verify purchase with Google Play." }, { status: 502, headers: corsHeaders });
    }

    const lineItem = Array.isArray(playResult.data?.lineItems) ? playResult.data.lineItems[0] : null;
    const verifiedProductId = lineItem?.productId || productId;
    if (verifiedProductId !== PLAY_PRO_SKU) {
      return Response.json({ error: "Unexpected Play product SKU." }, { status: 400, headers: corsHeaders });
    }

    const fallbackOrderId = typeof body.orderId === "string" ? body.orderId.trim() : null;
    const outcome = await reconcilePlaySubscriptionToProfile({
      adminClient,
      userId: user.id,
      purchaseToken,
      tokenHash,
      playData: playResult.data,
      fallbackProductId: productId,
      fallbackOrderId,
    });

    if (outcome.status !== "updated") {
      return Response.json(
        { error: "Subscription state could not be updated for this account." },
        { status: 409, headers: corsHeaders }
      );
    }

    return Response.json(
      { verified: true, active: outcome.granted, subscriptionState: outcome.subscriptionState, expiresAt: outcome.expiryTime },
      { status: 200, headers: corsHeaders }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[verify-play-purchase] Unexpected error:", message);
    return Response.json({ error: "Failed to verify Google Play purchase." }, { status: 500, headers: corsHeaders });
  }
});