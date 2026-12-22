import { type SupabaseClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";
import { renderBrandedEmail, sendTransactionalEmail } from "./email.ts";

export interface PurgeOutcome {
  purged: boolean;
  warningOnly?: boolean;
  error?: string;
}

const STANDARD_USER_BUCKETS = ["progress-photos", "avatars", "pt-notes", "pt-plans"] as const;

function sanitiseFailureMessage(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? "Unknown purge error");
  return msg
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b(sk_live|sk_test|whsec|eyJ)[A-Za-z0-9_.-]+\b/g, "[redacted-token]")
    .replace(/\b(supabase|gemini)\b/gi, "platform")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500) || "Account purge step failed.";
}

function isBucketNotFoundError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  return msg.includes("bucket not found") || msg.includes("not found");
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

      if (error) {
        if (isBucketNotFoundError(error)) return paths;
        throw new Error(`Storage list failed for ${bucket}: ${error.message}`);
      }
      if (!data || data.length === 0) break;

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
    if (error && !isBucketNotFoundError(error)) {
      throw new Error(`Storage delete failed for ${bucket}: ${error.message}`);
    }
  }
}

async function purgeUserStorage(
  adminDb: SupabaseClient,
  user: { id: string; role: string | null; trainer_id: string | null }
): Promise<void> {
  for (const bucket of STANDARD_USER_BUCKETS) {
    const paths = await listAllPathsUnderPrefix(adminDb, bucket, user.id);
    if (paths.length > 0) {
      await removeBucketPaths(adminDb, bucket, paths);
    }
  }

  if (user.role === "trainer") {
    const brandPaths = await listAllPathsUnderPrefix(adminDb, "brand-assets", user.id);
    if (brandPaths.length > 0) {
      await removeBucketPaths(adminDb, "brand-assets", brandPaths);
    }

    const trainerDocPaths = await listAllPathsUnderPrefix(adminDb, "coach-documents", user.id);
    if (trainerDocPaths.length > 0) {
      await removeBucketPaths(adminDb, "coach-documents", trainerDocPaths);
    }
    return;
  }

  const clientSafePaths = new Set<string>();

  const { data: clientDocs, error: docsErr } = await adminDb
    .from("coach_documents")
    .select("storage_path, library_document_id")
    .eq("client_id", user.id)
    .is("library_document_id", null);

  if (docsErr) {
    throw new Error(`Failed to query client documents: ${docsErr.message}`);
  }

  for (const row of clientDocs ?? []) {
    const p = typeof row.storage_path === "string" ? row.storage_path.trim() : "";
    if (p && !p.includes("/library/")) {
      clientSafePaths.add(p);
    }
  }

  if (user.trainer_id) {
    const prefixPaths = await listAllPathsUnderPrefix(
      adminDb,
      "coach-documents",
      `${user.trainer_id}/${user.id}`
    );
    for (const p of prefixPaths) {
      if (!p.includes("/library/")) {
        clientSafePaths.add(p);
      }
    }
  }

  if (clientSafePaths.size > 0) {
    await removeBucketPaths(adminDb, "coach-documents", Array.from(clientSafePaths));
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


async function scrubAuditLogPii(adminDb: SupabaseClient, userId: string): Promise<void> {
  const { data: logs, error: fetchErr } = await adminDb
    .from("admin_audit_logs")
    .select("id, details")
    .eq("target_user_id", userId);

  if (fetchErr) {
    throw new Error(`Audit log lookup failed: ${fetchErr.message}`);
  }

  const piiKeys = ["email", "target_email", "user_email", "confirm_email", "full_name"];
  for (const row of logs ?? []) {
    const currentDetails =
      row.details && typeof row.details === "object" && !Array.isArray(row.details)
        ? { ...(row.details as Record<string, unknown>) }
        : {};
    let changed = currentDetails.pii_scrubbed !== true;
    for (const key of piiKeys) {
      if (key in currentDetails) {
        delete currentDetails[key];
        changed = true;
      }
    }
    if (!changed) continue;
    currentDetails.pii_scrubbed = true;
    const { error: updErr } = await adminDb
      .from("admin_audit_logs")
      .update({ details: currentDetails })
      .eq("id", row.id);
    if (updErr) {
      throw new Error(`Audit log PII scrub failed: ${updErr.message}`);
    }
  }
}

async function upsertFailureRecord(
  adminDb: SupabaseClient,
  targetUserId: string,
  failedStep: string,
  rawError: unknown
): Promise<void> {
  const sanitised = sanitiseFailureMessage(rawError);
  const nowIso = new Date().toISOString();

  const { data: existing } = await adminDb
    .from("compliance_job_failures")
    .select("id, attempt_count")
    .eq("job_type", "account_purge")
    .eq("target_user_id", targetUserId)
    .eq("status", "failed")
    .maybeSingle();

  if (existing?.id) {
    await adminDb
      .from("compliance_job_failures")
      .update({
        failed_step: failedStep,
        sanitised_error: sanitised,
        attempt_count: (existing.attempt_count ?? 1) + 1,
        last_attempted_at: nowIso,
      })
      .eq("id", existing.id);
    return;
  }

  await adminDb.from("compliance_job_failures").insert({
    job_type: "account_purge",
    target_user_id: targetUserId,
    status: "failed",
    failed_step: failedStep,
    sanitised_error: sanitised,
    attempt_count: 1,
    first_failed_at: nowIso,
    last_attempted_at: nowIso,
  });
}

async function resolveActiveFailureRecords(
  adminDb: SupabaseClient,
  targetUserId: string,
  resolvedByAdminId?: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  await adminDb
    .from("compliance_job_failures")
    .update({
      status: "resolved",
      resolved_at: nowIso,
      target_user_id: null,
      ...(resolvedByAdminId ? { resolved_by: resolvedByAdminId } : {}),
    })
    .eq("job_type", "account_purge")
    .eq("target_user_id", targetUserId)
    .eq("status", "failed");
}

async function sendPostDeletionEmail(
  recipientEmail: string
): Promise<{ ok: boolean; error?: string }> {
  const { html, text } = renderBrandedEmail({
    preheader: "Your MacroStack account and personal data have been permanently deleted.",
    heading: "Account permanently deleted",
    bodyHtml: `
      <p style="margin:0 0 12px 0;">Hello,</p>
      <p style="margin:0 0 12px 0;">
        Your MacroStack account and associated personal data have now been permanently deleted following the 30-day grace period.
      </p>
      <p style="margin:0 0 12px 0;">
        Any active web Stripe subscriptions linked to your account have been cancelled. If you subscribed via Google Play, please ensure you also cancel your subscription in the Google Play Store.
      </p>
      <p style="margin:0;color:#64748b;font-size:13px;">
        Billing records required under UK HMRC rules are retained securely with no ongoing account access.
      </p>
    `,
    footerNote: "MacroStack Data Protection Notice",
  });

  const res = await sendTransactionalEmail({
    to: recipientEmail,
    from: "MacroStack <noreply@macrostack.co.uk>",
    replyTo: "privacy@macrostack.co.uk",
    subject: "MacroStack account permanently deleted",
    html,
    text,
  });

  if (!res.ok && !res.skipped) {
    return { ok: false, error: res.error || "Confirmation email dispatch failed." };
  }
  return { ok: true };
}

export async function purgeSingleScheduledAccount(params: {
  adminDb: SupabaseClient;
  stripe: Stripe | null;
  userId: string;
  resolvedByAdminId?: string;
}): Promise<PurgeOutcome> {
  const { adminDb, stripe, userId, resolvedByAdminId } = params;
  let currentStep = "eligibility_check";

  try {
    const { data: profile, error: profErr } = await adminDb
      .from("profiles")
      .select("id, role, trainer_id, stripe_customer_id, is_super_admin, account_status, deleted_at")
      .eq("id", userId)
      .maybeSingle();

    if (profErr) throw profErr;
    if (!profile) {
      throw new Error("Target profile not found.");
    }
    if (profile.is_super_admin === true) {
      throw new Error("Super-admin accounts cannot be purged.");
    }
    if (profile.account_status !== "pending_deletion" || !profile.deleted_at) {
      throw new Error("Account is not pending deletion.");
    }
    if (Date.parse(profile.deleted_at) > Date.now()) {
      throw new Error("Account deletion grace period has not elapsed.");
    }

    currentStep = "capture_email";
    const { data: authData } = await adminDb.auth.admin.getUserById(userId);
    const inMemoryEmail = authData?.user?.email?.trim() || null;

    currentStep = "storage_purge";
    await purgeUserStorage(adminDb, {
      id: profile.id,
      role: profile.role ?? null,
      trainer_id: profile.trainer_id ?? null,
    });

    currentStep = "stripe_cancel";
    await cancelActiveStripeSubscriptions(stripe, profile.stripe_customer_id ?? null);

    currentStep = "audit_log_scrub";
    await scrubAuditLogPii(adminDb, userId);

    currentStep = "auth_delete";
    const { error: deleteErr } = await adminDb.auth.admin.deleteUser(userId);
    if (deleteErr) {
      throw deleteErr;
    }

    await adminDb.rpc("cleanup_orphaned_custom_exercises").then(
      () => {},
      () => {}
    );

    await resolveActiveFailureRecords(adminDb, userId, resolvedByAdminId);

    if (inMemoryEmail) {
      const emailRes = await sendPostDeletionEmail(inMemoryEmail);
      if (!emailRes.ok) {
        await adminDb.from("compliance_job_failures").insert({
          job_type: "account_purge",
          target_user_id: null,
          status: "warning_only",
          failed_step: "confirmation_email",
          sanitised_error: sanitiseFailureMessage(emailRes.error),
          attempt_count: 1,
          first_failed_at: new Date().toISOString(),
          last_attempted_at: new Date().toISOString(),
        });
        return { purged: true, warningOnly: true };
      }
    }

    return { purged: true };
  } catch (err: unknown) {
    const sanitised = sanitiseFailureMessage(err);
    await upsertFailureRecord(adminDb, userId, currentStep, err).catch(() => {});
    return { purged: false, error: sanitised };
  }
}

