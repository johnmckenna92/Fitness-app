import { createClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";
import { purgeSingleScheduledAccount } from "../_shared/accountPurge.ts";

const BATCH_LIMIT = 50;

async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";

  if (!cronSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("[purge-scheduled-accounts] Missing required server configuration");
    return Response.json({ error: "Server configuration error" }, { status: 500 });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const providedSecret =
    req.headers.get("x-cron-secret")?.trim() ||
    authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!providedSecret || !(await timingSafeEqual(providedSecret, cronSecret))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const adminDb = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const stripe = stripeSecretKey
    ? new Stripe(stripeSecretKey, {
        apiVersion: "2025-03-31.basil",
        httpClient: Stripe.createFetchHttpClient(),
      })
    : null;

  try {
    const nowIso = new Date().toISOString();
    const { data: dueUsers, error: queryErr } = await adminDb
      .from("profiles")
      .select("id, is_super_admin")
      .eq("account_status", "pending_deletion")
      .lte("deleted_at", nowIso)
      .order("deleted_at", { ascending: true })
      .limit(BATCH_LIMIT);

    if (queryErr) {
      console.error("[purge-scheduled-accounts] Query error:", queryErr.message);
      return Response.json({ error: "Failed to query scheduled accounts" }, { status: 500 });
    }

    const candidates = (dueUsers ?? []).filter((u) => u.is_super_admin !== true);
    let purged = 0;
    let failed = 0;
    let warnings = 0;

    for (const user of candidates) {
      const outcome = await purgeSingleScheduledAccount({
        adminDb,
        stripe,
        userId: user.id,
      });

      if (outcome.purged) {
        purged += 1;
        if (outcome.warningOnly) warnings += 1;
      } else {
        failed += 1;
        console.error("[purge-scheduled-accounts] Failed to purge user", {
          userId: user.id,
          error: outcome.error ?? "Unknown purge error",
        });
      }
    }

    console.log("[purge-scheduled-accounts] Completed run", {
      scanned: candidates.length,
      purged,
      failed,
      warnings,
    });

    return Response.json({
      success: true,
      scanned: candidates.length,
      purged,
      failed,
      warnings,
    });
  } catch (err: unknown) {
    console.error("[purge-scheduled-accounts] Fatal error:", err);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
});

