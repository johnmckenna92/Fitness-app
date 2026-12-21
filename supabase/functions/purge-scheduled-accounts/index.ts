import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";

const BATCH_LIMIT = 50;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function listAllPathsUnderPrefix(
  adminDb: SupabaseClient,
  bucket: string,
  prefix: string
): Promise<string[]> {
  const paths: string[] = [];
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
  if (!cleanPrefix) return paths;

  const queue: string[] = [cleanPrefix];
  while (queue.length > 0) {
    const currentDir = queue.shift()!;
    let offset = 0;
    const limit = 100;

    while (true) {
      const { data, error } = await adminDb.storage
        .from(bucket)
        .list(currentDir, { limit, offset });

      if (error || !data || data.length === 0) break;

      for (const item of data) {
        const fullPath = `${currentDir}/${item.name}`;
        if (item.id === null) {
          queue.push(fullPath);
        } else {
          paths.push(fullPath);
        }
      }

      if (data.length < limit) break;
      offset += limit;
    }
  }

  return paths;
}

async function removeBucketPaths(
  adminDb: SupabaseClient,
  bucket: string,
  paths: string[]
): Promise<void> {
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    if (batch.length === 0) continue;
    const { error } = await adminDb.storage.from(bucket).remove(batch);
    if (error) {
      throw new Error(`Storage delete failed for ${bucket}: ${error.message}`);
    }
  }
}

async function purgeUserStorage(
  adminDb: SupabaseClient,
  user: { id: string; role: string | null; trainer_id: string | null }
): Promise<void> {
  for (const bucket of ["progress-photos", "avatars", "pt-notes"]) {
    const paths = await listAllPathsUnderPrefix(adminDb, bucket, user.id);
    if (paths.length > 0) {
      await removeBucketPaths(adminDb, bucket, paths);
    }
  }

  if (user.role === "trainer") {
    const trainerDocPaths = await listAllPathsUnderPrefix(adminDb, "coach-documents", user.id);
    if (trainerDocPaths.length > 0) {
      await removeBucketPaths(adminDb, "coach-documents", trainerDocPaths);
    }
  } else if (user.trainer_id) {
    const clientDocPaths = await listAllPathsUnderPrefix(
      adminDb,
      "coach-documents",
      `${user.trainer_id}/${user.id}`
    );
    if (clientDocPaths.length > 0) {
      await removeBucketPaths(adminDb, "coach-documents", clientDocPaths);
    }
  }
}

async function cancelActiveStripeSubscriptions(
  stripe: Stripe | null,
  customerId: string | null
): Promise<void> {
  if (!stripe || !customerId || !customerId.startsWith("cus_")) return;
  const subs = await stripe.subscriptions.list({
    customer: customerId,
    status: "all",
    limit: 100,
  });

  for (const sub of subs.data) {
    if (
      sub.status === "active" ||
      sub.status === "trialing" ||
      sub.status === "past_due" ||
      sub.status === "unpaid"
    ) {
      try {
        await stripe.subscriptions.cancel(sub.id);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes("no such subscription")) {
          throw err;
        }
      }
    }
  }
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

  if (!providedSecret || !timingSafeEqual(providedSecret, cronSecret)) {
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
      .select("id, role, trainer_id, stripe_customer_id, is_super_admin")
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

    for (const user of candidates) {
      try {
        await purgeUserStorage(adminDb, {
          id: user.id,
          role: user.role ?? null,
          trainer_id: user.trainer_id ?? null,
        });

        await cancelActiveStripeSubscriptions(stripe, user.stripe_customer_id ?? null);

        const { error: deleteErr } = await adminDb.auth.admin.deleteUser(user.id);
        if (deleteErr) {
          throw deleteErr;
        }

        purged += 1;
      } catch (err: unknown) {
        failed += 1;
        console.error("[purge-scheduled-accounts] Failed to purge user", {
          userId: user.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    console.log("[purge-scheduled-accounts] Completed run", {
      scanned: candidates.length,
      purged,
      failed,
    });

    return Response.json({
      success: true,
      scanned: candidates.length,
      purged,
      failed,
    });
  } catch (err: unknown) {
    console.error("[purge-scheduled-accounts] Fatal error:", err);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
});

