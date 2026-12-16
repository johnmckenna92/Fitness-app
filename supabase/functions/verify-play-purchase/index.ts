import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const PLAY_PACKAGE_NAME = "uk.co.macrostack.app";
const PLAY_PRO_SKU = "macrostack_pro_monthly";

interface VerifyRequestBody {
  purchaseToken?: string;
  productId?: string;
  packageName?: string;
  orderId?: string;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
  const creds = JSON.parse(serviceAccountJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(creds.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Google OAuth token exchange failed (${tokenRes.status})`);
  }

  const tokenJson = await tokenRes.json();
  if (!tokenJson?.access_token) {
    throw new Error("Google OAuth response missing access_token");
  }
  return tokenJson.access_token;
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
      .select("id, is_banned, trainer_id, client_state")
      .eq("id", user.id)
      .single();

    if (profErr || !profile) {
      return Response.json({ error: "Profile not found." }, { status: 404, headers: corsHeaders });
    }
    if (profile.is_banned) {
      return Response.json({ error: "Account suspended." }, { status: 403, headers: corsHeaders });
    }
    if (profile.trainer_id && profile.client_state !== "deactivated") {
      return Response.json(
        { error: "Coach-managed accounts inherit capabilities from their assigned coach." },
        { status: 400, headers: corsHeaders }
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

    const googleToken = await getGoogleAccessToken(serviceAccountJson);
    const verifyUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
      packageName
    )}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;

    const playRes = await fetch(verifyUrl, {
      method: "GET",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${googleToken}` },
    });

    if (!playRes.ok) {
      const errText = await playRes.text().catch(() => "");
      console.warn("[verify-play-purchase] Google Play API error:", playRes.status, errText);
      return Response.json({ error: "Unable to verify purchase with Google Play." }, { status: 502, headers: corsHeaders });
    }

    const playData = await playRes.json();
    const subState: string = playData?.subscriptionState || "SUBSCRIPTION_STATE_UNSPECIFIED";
    const lineItem = Array.isArray(playData?.lineItems) ? playData.lineItems[0] : null;
    const verifiedProductId: string = lineItem?.productId || productId;
    const expiryTime: string | null = typeof lineItem?.expiryTime === "string" ? lineItem.expiryTime : null;
    const latestOrderId: string | null =
      typeof playData?.latestOrderId === "string"
        ? playData.latestOrderId
        : typeof body.orderId === "string"
        ? body.orderId.trim()
        : null;

    if (verifiedProductId !== PLAY_PRO_SKU) {
      return Response.json({ error: "Unexpected Play product SKU." }, { status: 400, headers: corsHeaders });
    }

    const isActiveState =
      subState === "SUBSCRIPTION_STATE_ACTIVE" ||
      subState === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD";
    const notExpired = !expiryTime || new Date(expiryTime).getTime() > Date.now();
    const granted = isActiveState && notExpired;

    const eventKey = `${tokenHash}:${subState}:${latestOrderId || "none"}`;
    const { error: eventErr } = await adminClient.from("play_billing_events").upsert(
      {
        event_key: eventKey,
        user_id: user.id,
        product_id: verifiedProductId,
        purchase_token_hash: tokenHash,
        purchase_token: purchaseToken,
        order_id: latestOrderId,
        purchase_state: subState,
        raw_status: playData,
        processed_at: new Date().toISOString(),
      },
      { onConflict: "purchase_token_hash" }
    );

    if (eventErr) throw eventErr;

    const profilePatch = granted
      ? {
          subscription_tier: "pro",
          is_pro: true,
          subscription_status: "active",
          billing_provider: "google_play",
          play_product_id: verifiedProductId,
          play_order_id: latestOrderId,
          subscription_expires_at: expiryTime,
        }
      : {
          subscription_tier: "free",
          is_pro: false,
          subscription_status: "cancelled",
          billing_provider: "google_play",
          play_product_id: verifiedProductId,
          play_order_id: latestOrderId,
          subscription_expires_at: expiryTime,
        };

    const { error: updateErr } = await adminClient
      .from("profiles")
      .update(profilePatch)
      .eq("id", user.id);

    if (updateErr) throw updateErr;

    return Response.json(
      { verified: true, active: granted, subscriptionState: subState, expiresAt: expiryTime },
      { status: 200, headers: corsHeaders }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[verify-play-purchase] Unexpected error:", message);
    return Response.json({ error: "Failed to verify Google Play purchase." }, { status: 500, headers: corsHeaders });
  }
});