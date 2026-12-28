import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@^2";
import {
  PLAY_PACKAGE_NAME,
  PLAY_PRO_SKU,
  fetchPlaySubscriptionV2,
  reconcilePlaySubscriptionToProfile,
  sha256Hex,
} from "../_shared/playBilling.ts";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ALLOWED_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const HANDLED_NOTIFICATION_TYPES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 20]);

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface PubSubEnvelope {
  message?: {
    data?: string;
    messageId?: string;
  };
  subscription?: string;
}

interface PlayRtdnPayload {
  version?: string;
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: {
    version?: string;
    notificationType?: number;
    purchaseToken?: string;
    subscriptionId?: string;
  };
  testNotification?: {
    version?: string;
  };
}

let cachedJwks: { keys: GoogleJwk[]; fetchedAt: number } | null = null;

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(segment);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && cachedJwks && Date.now() - cachedJwks.fetchedAt < 5 * 60 * 1000) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL, {
    method: "GET",
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS (${res.status})`);
  }
  const json = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(json?.keys) ? json.keys : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

async function verifyPubSubOidcJwt(
  authHeader: string,
  expectedAudience: string,
  expectedEmail: string
): Promise<boolean> {
  if (!authHeader.startsWith("Bearer ")) return false;
  const jwt = authHeader.slice(7).trim();
  const parts = jwt.split(".");
  if (parts.length !== 3) return false;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    email?: string;
    email_verified?: boolean;
    exp?: number;
    iat?: number;
  }>(payloadB64);

  if (!header || !payload) return false;
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.iss || !ALLOWED_ISSUERS.has(payload.iss)) return false;
  if (payload.aud !== expectedAudience) return false;
  if (typeof payload.email !== "string" || payload.email.toLowerCase() !== expectedEmail.toLowerCase()) {
    return false;
  }
  if (payload.email_verified !== true) return false;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 60) return false;
  if (typeof payload.iat === "number" && payload.iat > nowSec + 300) return false;

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) return false;

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signingBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signatureBytes = base64UrlToUint8Array(sigB64);
  return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signatureBytes, signingBytes);
}

async function recordRtdnEvent(
  adminClient: SupabaseClient,
  entry: {
    message_id: string;
    notification_type?: number | null;
    subscription_id?: string | null;
    purchase_token_hash?: string | null;
    user_id?: string | null;
    outcome:
      | "processed"
      | "ignored_test"
      | "ignored_unknown_user"
      | "ignored_non_play_provider"
      | "ignored_pending_deletion"
      | "ignored_non_subscription"
      | "ignored_invalid_payload";
  }
): Promise<void> {
  const { error } = await adminClient.from("play_rtdn_events").upsert(
    {
      message_id: entry.message_id,
      notification_type: entry.notification_type ?? null,
      subscription_id: entry.subscription_id ?? null,
      purchase_token_hash: entry.purchase_token_hash ?? null,
      user_id: entry.user_id ?? null,
      outcome: entry.outcome,
      processed_at: new Date().toISOString(),
    },
    { onConflict: "message_id", ignoreDuplicates: true }
  );
  if (error) {
    throw error;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const serviceAccountJson = Deno.env.get("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON") ?? "";
  const expectedAudience = (Deno.env.get("GOOGLE_PLAY_RTDN_AUDIENCE") ?? "").trim();
  const expectedEmail = (Deno.env.get("GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL") ?? "").trim();

  if (!supabaseUrl || !serviceRoleKey || !serviceAccountJson || !expectedAudience || !expectedEmail) {
    console.error("[play-rtdn-webhook] Missing required server configuration.");
    return Response.json({ error: "Server configuration incomplete." }, { status: 500 });
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const isVerified = await verifyPubSubOidcJwt(authHeader, expectedAudience, expectedEmail);
    if (!isVerified) {
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    }
  } catch (authErr) {
    console.error("[play-rtdn-webhook] OIDC verification failed:", authErr instanceof Error ? authErr.message : String(authErr));
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const envelope = (await req.json().catch(() => null)) as PubSubEnvelope | null;
    const messageId = typeof envelope?.message?.messageId === "string" ? envelope.message.messageId.trim() : "";
    const encodedData = typeof envelope?.message?.data === "string" ? envelope.message.data.trim() : "";

    if (!messageId || !encodedData) {
      return Response.json({ status: "ignored_invalid_payload" }, { status: 200 });
    }

    const { data: existingEvent, error: existingErr } = await adminClient
      .from("play_rtdn_events")
      .select("message_id")
      .eq("message_id", messageId)
      .maybeSingle();

    if (existingErr) throw existingErr;
    if (existingEvent) {
      return Response.json({ status: "duplicate_ignored" }, { status: 200 });
    }

    let rtdn: PlayRtdnPayload | null = null;
    try {
      const decodedJson = atob(encodedData);
      rtdn = JSON.parse(decodedJson) as PlayRtdnPayload;
    } catch {
      await recordRtdnEvent(adminClient, { message_id: messageId, outcome: "ignored_invalid_payload" });
      return Response.json({ status: "ignored_invalid_payload" }, { status: 200 });
    }

    if (!rtdn || rtdn.packageName !== PLAY_PACKAGE_NAME) {
      await recordRtdnEvent(adminClient, { message_id: messageId, outcome: "ignored_invalid_payload" });
      return Response.json({ status: "ignored_invalid_payload" }, { status: 200 });
    }

    if (rtdn.testNotification) {
      await recordRtdnEvent(adminClient, { message_id: messageId, outcome: "ignored_test" });
      return Response.json({ status: "ignored_test" }, { status: 200 });
    }

    const subNotif = rtdn.subscriptionNotification;
    if (!subNotif) {
      await recordRtdnEvent(adminClient, { message_id: messageId, outcome: "ignored_non_subscription" });
      return Response.json({ status: "ignored_non_subscription" }, { status: 200 });
    }

    const notificationType = Number(subNotif.notificationType);
    const purchaseToken = typeof subNotif.purchaseToken === "string" ? subNotif.purchaseToken.trim() : "";
    const subscriptionId = typeof subNotif.subscriptionId === "string" ? subNotif.subscriptionId.trim() : PLAY_PRO_SKU;

    if (!purchaseToken || !HANDLED_NOTIFICATION_TYPES.has(notificationType) || subscriptionId !== PLAY_PRO_SKU) {
      await recordRtdnEvent(adminClient, {
        message_id: messageId,
        notification_type: Number.isFinite(notificationType) ? notificationType : null,
        subscription_id: subscriptionId || null,
        outcome: "ignored_invalid_payload",
      });
      return Response.json({ status: "ignored_invalid_payload" }, { status: 200 });
    }

    const tokenHash = await sha256Hex(purchaseToken);
    const playResult = await fetchPlaySubscriptionV2({
      serviceAccountJson,
      packageName: PLAY_PACKAGE_NAME,
      purchaseToken,
    });

    if (!playResult.ok) {
      if (playResult.status >= 400 && playResult.status < 500 && playResult.status !== 429) {
        await recordRtdnEvent(adminClient, {
          message_id: messageId,
          notification_type: notificationType,
          subscription_id: subscriptionId,
          purchase_token_hash: tokenHash,
          outcome: "ignored_invalid_payload",
        });
        return Response.json({ status: "ignored_invalid_payload" }, { status: 200 });
      }
      return Response.json({ error: "Upstream verification temporarily unavailable." }, { status: 500 });
    }

    let userId: string | null = null;
    const { data: tokenRow, error: tokenLookupErr } = await adminClient
      .from("play_billing_events")
      .select("user_id")
      .eq("purchase_token_hash", tokenHash)
      .maybeSingle();
    if (tokenLookupErr) throw tokenLookupErr;

    if (tokenRow?.user_id) {
      userId = tokenRow.user_id;
    } else if (typeof playResult.data.linkedPurchaseToken === "string" && playResult.data.linkedPurchaseToken.trim()) {
      const linkedHash = await sha256Hex(playResult.data.linkedPurchaseToken.trim());
      const { data: linkedRow, error: linkedErr } = await adminClient
        .from("play_billing_events")
        .select("user_id")
        .eq("purchase_token_hash", linkedHash)
        .maybeSingle();
      if (linkedErr) throw linkedErr;
      if (linkedRow?.user_id) {
        userId = linkedRow.user_id;
      }
    }

    if (!userId) {
      await recordRtdnEvent(adminClient, {
        message_id: messageId,
        notification_type: notificationType,
        subscription_id: subscriptionId,
        purchase_token_hash: tokenHash,
        outcome: "ignored_unknown_user",
      });
      return Response.json({ status: "ignored_unknown_user" }, { status: 200 });
    }

    const reconcileOutcome = await reconcilePlaySubscriptionToProfile({
      adminClient,
      userId,
      purchaseToken,
      tokenHash,
      playData: playResult.data,
      fallbackProductId: subscriptionId,
      forceRevoke: notificationType === 12,
    });

    const outcome =
      reconcileOutcome.status === "ignored_non_play_provider" ||
      reconcileOutcome.status === "ignored_trainer_linked"
        ? "ignored_non_play_provider"
        : reconcileOutcome.status === "ignored_pending_deletion"
          ? "ignored_pending_deletion"
          : "processed";

    await recordRtdnEvent(adminClient, {
      message_id: messageId,
      notification_type: notificationType,
      subscription_id: subscriptionId,
      purchase_token_hash: tokenHash,
      user_id: userId,
      outcome,
    });

    return Response.json({ status: outcome }, { status: 200 });
  } catch (err) {
    console.error("[play-rtdn-webhook] Processing error:", err instanceof Error ? err.message : String(err));
    return Response.json({ error: "Temporary processing error." }, { status: 500 });
  }
});
