import { createClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";
import { getCorsHeaders } from "../_shared/cors.ts";
import { purgeSingleScheduledAccount } from "../_shared/accountPurge.ts";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const {
      data: { user: callerUser },
      error: authError,
    } = await adminDb.auth.getUser(token);
    if (authError || !callerUser) {
      return jsonResponse({ error: "Unauthorised: Invalid session token" }, 401);
    }

    if (Deno.env.get("REQUIRE_ADMIN_MFA") !== "false") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for administrative actions." },
          403
        );
      }
    } else {
      console.warn("[admin-retry-compliance-job] REQUIRE_ADMIN_MFA is explicitly set to 'false'; AAL2 enforcement disabled.");
    }

    const { data: callerProfile, error: profileErr } = await adminDb
      .from("profiles")
      .select("id, is_super_admin, is_banned")
      .eq("id", callerUser.id)
      .maybeSingle();

    if (profileErr || callerProfile?.is_super_admin !== true || callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Forbidden: Super-admin clearance required" }, 403);
    }

    const body = (await req.json().catch(() => null)) as {
      failure_id?: unknown;
      action?: unknown;
    } | null;

    const failureId = typeof body?.failure_id === "string" ? body.failure_id.trim() : "";
    const action = typeof body?.action === "string" ? body.action.trim() : "retry";

    if (!UUID_REGEX.test(failureId)) {
      return jsonResponse({ error: "A valid failure_id is required." }, 400);
    }
    if (action !== "retry" && action !== "acknowledge") {
      return jsonResponse({ error: "Unsupported compliance job action." }, 400);
    }

    const { data: failureRow, error: rowErr } = await adminDb
      .from("compliance_job_failures")
      .select("id, job_type, target_user_id, status, failed_step")
      .eq("id", failureId)
      .maybeSingle();

    if (rowErr) {
      return jsonResponse({ error: "Unable to load compliance job record." }, 500);
    }
    if (!failureRow) {
      return jsonResponse({ error: "Compliance job record not found." }, 404);
    }
    if (failureRow.status === "resolved") {
      return jsonResponse({ error: "This compliance job has already been resolved." }, 409);
    }

    if (action === "acknowledge") {
      if (failureRow.status !== "warning_only") {
        return jsonResponse({ error: "Only warning_only records can be acknowledged." }, 409);
      }

      const { error: ackErr } = await adminDb
        .from("compliance_job_failures")
        .update({
          status: "resolved",
          resolved_at: new Date().toISOString(),
          resolved_by: callerUser.id,
          target_user_id: null,
        })
        .eq("id", failureRow.id);

      if (ackErr) {
        return jsonResponse({ error: "Unable to acknowledge compliance warning." }, 500);
      }

      await adminDb.from("admin_audit_logs").insert({
        admin_id: callerUser.id,
        action: "acknowledge_compliance_warning",
        target_user_id: null,
        details: {
          failure_id: failureRow.id,
          job_type: failureRow.job_type,
          failed_step: failureRow.failed_step,
        },
      });

      return jsonResponse({ success: true, status: "resolved" });
    }

    if (failureRow.status !== "failed" || !failureRow.target_user_id) {
      return jsonResponse({ error: "This compliance job cannot be retried." }, 409);
    }

    const targetUserId = failureRow.target_user_id;
    const { data: targetProfile, error: targetErr } = await adminDb
      .from("profiles")
      .select("id, account_status, deleted_at, is_super_admin")
      .eq("id", targetUserId)
      .maybeSingle();

    if (targetErr) {
      return jsonResponse({ error: "Unable to verify target account eligibility." }, 500);
    }
    if (!targetProfile) {
      return jsonResponse({ error: "Target account no longer exists." }, 409);
    }
    if (targetProfile.is_super_admin === true) {
      return jsonResponse({ error: "Super-admin accounts cannot be purged." }, 403);
    }
    if (
      targetProfile.account_status !== "pending_deletion" ||
      !targetProfile.deleted_at ||
      Date.parse(targetProfile.deleted_at) > Date.now()
    ) {
      return jsonResponse(
        { error: "Target account is not eligible for deletion purge." },
        409
      );
    }

    const stripe = stripeSecretKey
      ? new Stripe(stripeSecretKey, {
          apiVersion: "2025-03-31.basil",
          httpClient: Stripe.createFetchHttpClient(),
        })
      : null;

    const outcome = await purgeSingleScheduledAccount({
      adminDb,
      stripe,
      userId: targetUserId,
      resolvedByAdminId: callerUser.id,
    });

    await adminDb.from("admin_audit_logs").insert({
      admin_id: callerUser.id,
      action: "retry_compliance_job",
      target_user_id: outcome.purged ? null : targetUserId,
      details: {
        failure_id: failureRow.id,
        job_type: failureRow.job_type,
        purged: outcome.purged,
        warning_only: Boolean(outcome.warningOnly),
      },
    });

    if (!outcome.purged) {
      return jsonResponse(
        { error: outcome.error || "Compliance job retry failed." },
        500
      );
    }

    return jsonResponse({
      success: true,
      purged: true,
      warning_only: Boolean(outcome.warningOnly),
    });
  } catch (err: unknown) {
    console.error("[admin-retry-compliance-job] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
