import { type SupabaseClient } from "jsr:@supabase/supabase-js@^2";

export const PLAY_PACKAGE_NAME = "uk.co.macrostack.app";
export const PLAY_PRO_SKU = "macrostack_pro_monthly";

export interface PlaySubscriptionV2 {
  subscriptionState?: string;
  latestOrderId?: string;
  linkedPurchaseToken?: string;
  lineItems?: Array<{
    productId?: string;
    expiryTime?: string;
  }>;
  [key: string]: unknown;
}

export type ReconcilePlayOutcome =
  | {
      status: "updated";
      granted: boolean;
      subscriptionState: string;
      productId: string;
      expiryTime: string | null;
      latestOrderId: string | null;
    }
  | {
      status: "ignored_trainer_linked" | "ignored_non_play_provider" | "ignored_pending_deletion";
      subscriptionState: string;
      productId: string;
      expiryTime: string | null;
      latestOrderId: string | null;
    };

export function base64UrlEncode(input: Uint8Array | string): string {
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

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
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

export async function fetchPlaySubscriptionV2(params: {
  serviceAccountJson: string;
  packageName: string;
  purchaseToken: string;
}): Promise<{ ok: true; data: PlaySubscriptionV2 } | { ok: false; status: number }> {
  const googleToken = await getGoogleAccessToken(params.serviceAccountJson);
  const verifyUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
    params.packageName
  )}/purchases/subscriptionsv2/tokens/${encodeURIComponent(params.purchaseToken)}`;

  const playRes = await fetch(verifyUrl, {
    method: "GET",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${googleToken}` },
  });

  if (!playRes.ok) {
    const errText = await playRes.text().catch(() => "");
    console.warn("[playBilling] Play API error:", playRes.status, errText.slice(0, 300));
    return { ok: false, status: playRes.status };
  }

  const data = (await playRes.json()) as PlaySubscriptionV2;
  return { ok: true, data };
}

export async function reconcilePlaySubscriptionToProfile(params: {
  adminClient: SupabaseClient;
  userId: string;
  purchaseToken: string;
  tokenHash: string;
  playData: PlaySubscriptionV2;
  fallbackProductId?: string;
  fallbackOrderId?: string | null;
  forceRevoke?: boolean;
}): Promise<ReconcilePlayOutcome> {
  const {
    adminClient,
    userId,
    purchaseToken,
    tokenHash,
    playData,
    fallbackProductId = PLAY_PRO_SKU,
    fallbackOrderId = null,
    forceRevoke = false,
  } = params;

  const subState =
    typeof playData?.subscriptionState === "string" && playData.subscriptionState
      ? playData.subscriptionState
      : "SUBSCRIPTION_STATE_UNSPECIFIED";
  const lineItem = Array.isArray(playData?.lineItems) ? playData.lineItems[0] : null;
  const verifiedProductId =
    typeof lineItem?.productId === "string" && lineItem.productId
      ? lineItem.productId
      : fallbackProductId;
  const rawExpiryTime = typeof lineItem?.expiryTime === "string" ? lineItem.expiryTime : null;
  const latestOrderId =
    typeof playData?.latestOrderId === "string" && playData.latestOrderId
      ? playData.latestOrderId
      : fallbackOrderId;

  const { data: profile, error: profErr } = await adminClient
    .from("profiles")
    .select(
      "id, is_banned, trainer_id, client_state, account_status, billing_provider, stripe_subscription_id, subscription_status"
    )
    .eq("id", userId)
    .maybeSingle();

  if (profErr) throw profErr;
  if (!profile) {
    throw new Error("Target profile not found during Play reconciliation.");
  }

  // Guard 1: Active coach-linked accounts inherit capabilities from their coach.
  if (profile.trainer_id && profile.client_state !== "deactivated") {
    return {
      status: "ignored_trainer_linked",
      subscriptionState: subState,
      productId: verifiedProductId,
      expiryTime: rawExpiryTime,
      latestOrderId,
    };
  }

  // Guard 2: Never overwrite or downgrade an active Stripe-billed subscription.
  if (
    profile.billing_provider === "stripe" &&
    profile.stripe_subscription_id &&
    profile.subscription_status !== "cancelled"
  ) {
    return {
      status: "ignored_non_play_provider",
      subscriptionState: subState,
      productId: verifiedProductId,
      expiryTime: rawExpiryTime,
      latestOrderId,
    };
  }

  const expiryMs = rawExpiryTime ? Date.parse(rawExpiryTime) : NaN;
  const notExpired = !rawExpiryTime || (Number.isFinite(expiryMs) && expiryMs > Date.now());
  const isActiveOrGrace =
    subState === "SUBSCRIPTION_STATE_ACTIVE" ||
    subState === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD";
  const isCanceledWithinPeriod = subState === "SUBSCRIPTION_STATE_CANCELED" && notExpired;

  const granted = !forceRevoke && (isActiveOrGrace || isCanceledWithinPeriod) && notExpired;
  const effectiveExpiry = forceRevoke ? new Date().toISOString() : rawExpiryTime;

  // Guard 3: Pending-deletion accounts cannot be granted/upgraded, but revocations/expiries still downgrade.
  if (profile.account_status === "pending_deletion" && granted) {
    return {
      status: "ignored_pending_deletion",
      subscriptionState: subState,
      productId: verifiedProductId,
      expiryTime: effectiveExpiry,
      latestOrderId,
    };
  }

  const eventKey = `${tokenHash}:${forceRevoke ? "SUBSCRIPTION_REVOKED" : subState}:${latestOrderId || "none"}`;
  const { error: eventErr } = await adminClient.from("play_billing_events").upsert(
    {
      event_key: eventKey,
      user_id: userId,
      product_id: verifiedProductId,
      purchase_token_hash: tokenHash,
      purchase_token: purchaseToken,
      order_id: latestOrderId,
      purchase_state: forceRevoke ? "SUBSCRIPTION_REVOKED" : subState,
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
        subscription_status: isCanceledWithinPeriod ? "cancelled" : "active",
        billing_provider: "google_play",
        play_product_id: verifiedProductId,
        play_order_id: latestOrderId,
        subscription_expires_at: effectiveExpiry,
      }
    : {
        subscription_tier: "free",
        is_pro: false,
        subscription_status: "cancelled",
        billing_provider: "google_play",
        play_product_id: verifiedProductId,
        play_order_id: latestOrderId,
        subscription_expires_at: effectiveExpiry,
      };

  const { error: updateErr } = await adminClient
    .from("profiles")
    .update(profilePatch)
    .eq("id", userId);
  if (updateErr) throw updateErr;

  return {
    status: "updated",
    granted,
    subscriptionState: subState,
    productId: verifiedProductId,
    expiryTime: effectiveExpiry,
    latestOrderId,
  };
}
