import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { sendAdminSecurityAlertEmail } from "../_shared/email.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_CRITERIA_KEYS = new Set([
  "min_account_age_days",
  "min_active_days_last_30",
  "min_inactive_days",
  "sample_limit",
]);

type CampaignAction = "list" | "create" | "update" | "dry_run" | "dispatch" | "pause" | "end";

interface AudienceRow {
  user_id: string;
  marketing_push_opt_in: boolean;
}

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

function sanitiseCriteria(raw: unknown): { ok: true; criteria: Record<string, number> } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, criteria: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Targeting criteria must be an object." };
  }
  const obj = raw as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_CRITERIA_KEYS.has(key)) {
      return { ok: false, error: `Unsupported targeting field: ${key}` };
    }
    const val = obj[key];
    if (val === undefined || val === null || val === "") continue;
    const num = Number(val);
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
      return { ok: false, error: `${key} must be a non-negative integer.` };
    }
    if (key === "min_account_age_days" && num > 3650) {
      return { ok: false, error: "min_account_age_days must be <= 3650." };
    }
    if (key === "min_active_days_last_30" && num > 30) {
      return { ok: false, error: "min_active_days_last_30 must be <= 30." };
    }
    if (key === "min_inactive_days" && num > 365) {
      return { ok: false, error: "min_inactive_days must be <= 365." };
    }
    if (key === "sample_limit" && (num < 1 || num > 50000)) {
      return { ok: false, error: "sample_limit must be between 1 and 50000." };
    }
    out[key] = num;
  }
  return { ok: true, criteria: out };
}

async function sendExpoPushBatch(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>
): Promise<{ sent: number; failed: number }> {
  const validTokens = tokens
    .map((t) => t.trim())
    .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["));
  if (validTokens.length === 0) return { sent: 0, failed: 0 };

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (expoAccessToken) headers["Authorization"] = `Bearer ${expoAccessToken}`;

  let sent = 0;
  let failed = 0;
  for (let i = 0; i < validTokens.length; i += 100) {
    const chunk = validTokens.slice(i, i + 100);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        signal: AbortSignal.timeout(8000),
        headers,
        body: JSON.stringify(chunk.map((to) => ({ to, sound: "default", title, body, data }))),
      });
      if (res.ok) sent += chunk.length;
      else failed += chunk.length;
    } catch {
      failed += chunk.length;
    }
  }
  return { sent, failed };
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
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: { user: callerUser }, error: authError } = await adminDb.auth.getUser(token);
    if (authError || !callerUser) {
      return jsonResponse({ error: "Unauthorised: Invalid session token" }, 401);
    }

    if (Deno.env.get("REQUIRE_ADMIN_MFA") !== "false") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for campaign actions." },
          403
        );
      }
    } else {
      console.warn("[admin-promo-campaigns] REQUIRE_ADMIN_MFA is explicitly set to 'false'; AAL2 enforcement disabled.");
    }

    const { data: callerProfile, error: profileErr } = await adminDb
      .from("profiles")
      .select("id, is_super_admin, is_banned")
      .eq("id", callerUser.id)
      .maybeSingle();

    if (profileErr || callerProfile?.is_super_admin !== true || callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Forbidden: Super-admin clearance required" }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: CampaignAction;
      payload?: Record<string, unknown>;
    };
    const action = body?.action;
    const payload = body?.payload ?? {};
    if (!action) return jsonResponse({ error: "Action is required" }, 400);

    const writeAuditLog = async (auditAction: string, details: Record<string, unknown>) => {
      const { error: auditErr } = await adminDb.from("admin_audit_logs").insert({
        admin_id: callerUser.id,
        action: auditAction,
        target_user_id: null,
        details,
      });
      if (auditErr) {
        console.error("[admin-promo-campaigns] Audit log error:", auditErr.message);
        throw new Error("Failed to record audit log entry");
      }
    };

    if (action === "list") {
      const { data: campaigns, error: listErr } = await adminDb
        .from("promo_campaigns")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);
      if (listErr) return jsonResponse({ error: "Failed to load promo campaigns." }, 500);
      return jsonResponse({ campaigns: campaigns ?? [] });
    }

    if (action === "create") {
      const slug = String(payload.slug ?? "").trim().toLowerCase();
      const title = String(payload.title ?? "").trim();
      const headline = String(payload.headline ?? "").trim();
      const offerBody = String(payload.body ?? "").trim();
      const trialDays = Number(payload.trial_days ?? 14);
      const maxRedemptions = Number(payload.max_redemptions ?? 500);
      const startsAtRaw = String(payload.starts_at ?? "").trim();
      const endsAtRaw = String(payload.ends_at ?? "").trim();
      const sendPush = Boolean(payload.send_push ?? false);
      const restrictToRecipients = payload.restrict_to_recipients !== false;

      if (!SLUG_REGEX.test(slug)) {
        return jsonResponse({ error: "Slug must be 4-50 lowercase letters, numbers, or hyphens." }, 400);
      }
      if (title.length < 3 || title.length > 120) {
        return jsonResponse({ error: "Title must be between 3 and 120 characters." }, 400);
      }
      if (headline.length < 3 || headline.length > 160) {
        return jsonResponse({ error: "Headline must be between 3 and 160 characters." }, 400);
      }
      if (offerBody.length < 10 || offerBody.length > 600) {
        return jsonResponse({ error: "Offer body must be between 10 and 600 characters." }, 400);
      }
      if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 30) {
        return jsonResponse({ error: "Trial duration must be between 1 and 30 days." }, 400);
      }
      if (!Number.isInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > 50000) {
        return jsonResponse({ error: "Max redemptions must be between 1 and 50,000." }, 400);
      }
      const startsMs = Date.parse(startsAtRaw);
      const endsMs = Date.parse(endsAtRaw);
      if (Number.isNaN(startsMs) || Number.isNaN(endsMs) || endsMs <= startsMs) {
        return jsonResponse({ error: "End date/time must be after start date/time." }, 400);
      }

      const critRes = sanitiseCriteria(payload.criteria);
      if (!critRes.ok) return jsonResponse({ error: critRes.error }, 400);

      const { data: created, error: createErr } = await adminDb
        .from("promo_campaigns")
        .insert({
          slug,
          title,
          headline,
          body: offerBody,
          trial_days: trialDays,
          max_redemptions: maxRedemptions,
          starts_at: new Date(startsMs).toISOString(),
          ends_at: new Date(endsMs).toISOString(),
          status: "draft",
          criteria: critRes.criteria,
          send_push: sendPush,
          restrict_to_recipients: restrictToRecipients,
          created_by: callerUser.id,
        })
        .select("*")
        .single();

      if (createErr || !created) {
        const isDup = createErr?.code === "23505";
        return jsonResponse(
          { error: isDup ? "A campaign with this slug already exists." : "Failed to create campaign." },
          isDup ? 409 : 500
        );
      }

      await writeAuditLog("create_promo_campaign", {
        campaign_id: created.id,
        slug,
        trial_days: trialDays,
        max_redemptions: maxRedemptions,
        send_push: sendPush,
        restrict_to_recipients: restrictToRecipients,
      });

      return jsonResponse({ campaign: created });
    }

    if (action === "update") {
      const campaignId = String(payload.campaign_id ?? "").trim();
      if (!UUID_REGEX.test(campaignId)) {
        return jsonResponse({ error: "Invalid campaign_id." }, 400);
      }

      const { data: existing, error: fetchErr } = await adminDb
        .from("promo_campaigns")
        .select("*")
        .eq("id", campaignId)
        .maybeSingle();

      if (fetchErr || !existing) {
        return jsonResponse({ error: "Campaign not found." }, 404);
      }
      if (existing.status !== "draft" || existing.dispatched_at !== null) {
        return jsonResponse({ error: "Only draft campaigns can be edited." }, 409);
      }

      const title = String(payload.title ?? "").trim();
      const headline = String(payload.headline ?? "").trim();
      const offerBody = String(payload.body ?? "").trim();
      const trialDays = Number(payload.trial_days ?? 14);
      const maxRedemptions = Number(payload.max_redemptions ?? 500);
      const startsAtRaw = String(payload.starts_at ?? "").trim();
      const endsAtRaw = String(payload.ends_at ?? "").trim();
      const sendPush = Boolean(payload.send_push ?? false);
      const restrictToRecipients = payload.restrict_to_recipients !== false;

      if (title.length < 3 || title.length > 120) {
        return jsonResponse({ error: "Title must be between 3 and 120 characters." }, 400);
      }
      if (headline.length < 3 || headline.length > 160) {
        return jsonResponse({ error: "Headline must be between 3 and 160 characters." }, 400);
      }
      if (offerBody.length < 10 || offerBody.length > 600) {
        return jsonResponse({ error: "Offer body must be between 10 and 600 characters." }, 400);
      }
      if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 30) {
        return jsonResponse({ error: "Trial duration must be between 1 and 30 days." }, 400);
      }
      if (!Number.isInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > 50000) {
        return jsonResponse({ error: "Max redemptions must be between 1 and 50,000." }, 400);
      }
      const startsMs = Date.parse(startsAtRaw);
      const endsMs = Date.parse(endsAtRaw);
      if (Number.isNaN(startsMs) || Number.isNaN(endsMs) || endsMs <= startsMs) {
        return jsonResponse({ error: "End date/time must be after start date/time." }, 400);
      }

      const critRes = sanitiseCriteria(payload.criteria);
      if (!critRes.ok) return jsonResponse({ error: critRes.error }, 400);

      const { data: updated, error: updErr } = await adminDb
        .from("promo_campaigns")
        .update({
          title,
          headline,
          body: offerBody,
          trial_days: trialDays,
          max_redemptions: maxRedemptions,
          starts_at: new Date(startsMs).toISOString(),
          ends_at: new Date(endsMs).toISOString(),
          criteria: critRes.criteria,
          send_push: sendPush,
          restrict_to_recipients: restrictToRecipients,
        })
        .eq("id", campaignId)
        .eq("status", "draft")
        .select("*")
        .single();

      if (updErr || !updated) {
        return jsonResponse({ error: "Failed to update draft campaign." }, 500);
      }

      await writeAuditLog("update_promo_campaign", {
        campaign_id: updated.id,
        slug: updated.slug,
        trial_days: trialDays,
        max_redemptions: maxRedemptions,
        send_push: sendPush,
        restrict_to_recipients: restrictToRecipients,
      });

      return jsonResponse({ campaign: updated });
    }

    if (action === "dry_run") {
      const campaignId = String(payload.campaign_id ?? "").trim();
      let criteria: Record<string, number> = {};
      let maxRedemptions = 50000;

      if (campaignId) {
        if (!UUID_REGEX.test(campaignId)) return jsonResponse({ error: "Invalid campaign_id." }, 400);
        const { data: camp, error: campErr } = await adminDb
          .from("promo_campaigns")
          .select("id, criteria, max_redemptions")
          .eq("id", campaignId)
          .maybeSingle();
        if (campErr || !camp) return jsonResponse({ error: "Campaign not found." }, 404);
        criteria = (camp.criteria ?? {}) as Record<string, number>;
        maxRedemptions = Number(camp.max_redemptions) || 50000;
      } else {
        const critRes = sanitiseCriteria(payload.criteria);
        if (!critRes.ok) return jsonResponse({ error: critRes.error }, 400);
        criteria = critRes.criteria;
        const mr = Number(payload.max_redemptions ?? 500);
        if (!Number.isInteger(mr) || mr < 1 || mr > 50000) {
          return jsonResponse({ error: "max_redemptions must be between 1 and 50,000." }, 400);
        }
        maxRedemptions = mr;
      }

      const { data: audience, error: audErr } = await adminDb.rpc("evaluate_promo_campaign_audience", {
        p_criteria: criteria,
        p_max_redemptions: maxRedemptions,
      });

      if (audErr) {
        console.error("[admin-promo-campaigns] dry_run RPC error:", audErr.message);
        return jsonResponse({ error: "Unable to evaluate campaign audience." }, 503);
      }

      const rows = (audience ?? []) as AudienceRow[];
      const matchedInboxCount = rows.length;
      const pushOptInIds = rows
        .filter((r) => r.marketing_push_opt_in === true)
        .map((r) => r.user_id);

      const activePushUserIds = new Set<string>();
      for (let i = 0; i < pushOptInIds.length; i += 500) {
        const { data: tokRows } = await adminDb
          .from("push_tokens")
          .select("user_id")
          .in("user_id", pushOptInIds.slice(i, i + 500))
          .eq("is_active", true);
        for (const row of tokRows ?? []) {
          const uid = typeof (row as { user_id?: unknown }).user_id === "string"
            ? (row as { user_id: string }).user_id
            : "";
          if (uid) activePushUserIds.add(uid);
        }
      }

      const matchedPushOptInCount = activePushUserIds.size;
      const estimatedMaxAiSpendGbp = Number((Math.min(matchedInboxCount, maxRedemptions) * 0.12).toFixed(2));

      const betaMatchedAccountNumbers: string[] = [];
      const matchedIds = rows.map((r) => r.user_id);
      for (let i = 0; i < matchedIds.length && betaMatchedAccountNumbers.length < 20; i += 500) {
        const remaining = 20 - betaMatchedAccountNumbers.length;
        const { data: betaRows } = await adminDb
          .from("profiles")
          .select("account_number")
          .in("id", matchedIds.slice(i, i + 500))
          .eq("beta_tester", true)
          .not("account_number", "is", null)
          .limit(remaining);
        for (const row of betaRows ?? []) {
          const acct = typeof (row as { account_number?: unknown }).account_number === "string"
            ? (row as { account_number: string }).account_number.trim()
            : "";
          if (acct && betaMatchedAccountNumbers.length < 20) {
            betaMatchedAccountNumbers.push(acct);
          }
        }
      }

      return jsonResponse({
        matched_inbox_count: matchedInboxCount,
        matched_push_opt_in_count: matchedPushOptInCount,
        estimated_max_ai_spend_gbp: estimatedMaxAiSpendGbp,
        beta_matched_account_numbers: betaMatchedAccountNumbers,
      });
    }

    if (action === "dispatch") {
      const campaignId = String(payload.campaign_id ?? "").trim();
      if (!UUID_REGEX.test(campaignId)) return jsonResponse({ error: "Invalid campaign_id." }, 400);

      const { data: camp, error: campErr } = await adminDb
        .from("promo_campaigns")
        .select("*")
        .eq("id", campaignId)
        .maybeSingle();

      if (campErr || !camp) return jsonResponse({ error: "Campaign not found." }, 404);
      if (camp.dispatched_at) {
        return jsonResponse({ error: "This campaign has already been dispatched." }, 409);
      }
      if (camp.status === "ended") {
        return jsonResponse({ error: "Ended campaigns cannot be dispatched." }, 400);
      }
      if (Date.parse(String(camp.ends_at)) <= Date.now()) {
        return jsonResponse({ error: "Campaign end date has already passed." }, 400);
      }

      // TODO(TD-042): PRE-LAUNCH BLOCKER — Restore 1/24h increment_rate_limit dispatch cap before commercial launch.
      // Temporarily bypassed during pre-launch QA so repeated promo dispatches can be tested without waiting 24 hours.
      // const { data: rateAllowed, error: rateErr } = await adminDb.rpc("increment_rate_limit", {
      //   p_user_id: callerUser.id,
      //   p_endpoint: "admin_promo_dispatch",
      //   p_limit: 1,
      //   p_window_seconds: 86400,
      // });
      //
      // if (rateErr) {
      //   console.error("[admin-promo-campaigns] Dispatch rate limit error:", rateErr.message);
      //   return jsonResponse({ error: "Service temporarily unavailable." }, 503);
      // }
      // if (rateAllowed === false) {
      //   return jsonResponse(
      //     { error: "Safety guardrail: maximum of 1 promo campaign dispatch per 24 hours exceeded." },
      //     429
      //   );
      // }

      const nowIso = new Date().toISOString();
      const { data: claimedCamp, error: claimErr } = await adminDb
        .from("promo_campaigns")
        .update({ status: "active", dispatched_at: nowIso })
        .eq("id", camp.id)
        .is("dispatched_at", null)
        .neq("status", "ended")
        .select("*")
        .maybeSingle();

      if (claimErr) {
        console.error("[admin-promo-campaigns] Claim campaign error:", claimErr.message);
        return jsonResponse({ error: "Failed to claim campaign for dispatch." }, 500);
      }
      if (!claimedCamp) {
        return jsonResponse({ error: "This campaign has already been dispatched." }, 409);
      }

      const { data: audience, error: audErr } = await adminDb.rpc("evaluate_promo_campaign_audience", {
        p_criteria: camp.criteria ?? {},
        p_max_redemptions: camp.max_redemptions,
      });

      if (audErr) {
        console.error("[admin-promo-campaigns] Dispatch audience error:", audErr.message);
        return jsonResponse({ error: "Failed to evaluate target audience." }, 503);
      }

      const rows = (audience ?? []) as AudienceRow[];

      if (rows.length > 0) {
        const recipientRows = rows.map((r) => ({
          campaign_id: camp.id,
          user_id: r.user_id,
          notified_at: nowIso,
        }));
        for (let i = 0; i < recipientRows.length; i += 500) {
          const { error: recErr } = await adminDb
            .from("promo_campaign_recipients")
            .upsert(recipientRows.slice(i, i + 500), {
              onConflict: "campaign_id,user_id",
              ignoreDuplicates: true,
            });
          if (recErr) {
            console.error("[admin-promo-campaigns] Recipients insert error:", recErr.message);
            return jsonResponse({ error: "Failed to record campaign recipients." }, 500);
          }
        }

        const notifRows = rows.map((r) => ({
          user_id: r.user_id,
          type: "promo_offer",
          title: camp.title,
          message: camp.headline,
          deep_link: `/offer/${camp.slug}`,
          action_payload: {
            route: `/offer/${camp.slug}`,
            campaign_id: camp.id,
            slug: camp.slug,
          },
          is_read: false,
        }));
        for (let i = 0; i < notifRows.length; i += 500) {
          const { error: notifErr } = await adminDb
            .from("notifications")
            .insert(notifRows.slice(i, i + 500));
          if (notifErr) {
            console.error("[admin-promo-campaigns] Notification insert error:", notifErr.message);
          }
        }
      }

      let pushSent = 0;
      let pushFailed = 0;
      if (camp.send_push === true) {
        const pushOptInIds = rows
          .filter((r) => r.marketing_push_opt_in === true)
          .map((r) => r.user_id);

        if (pushOptInIds.length > 0) {
          const tokens: string[] = [];
          for (let i = 0; i < pushOptInIds.length; i += 500) {
            const { data: tokRows } = await adminDb
              .from("push_tokens")
              .select("token")
              .in("user_id", pushOptInIds.slice(i, i + 500))
              .eq("is_active", true);
            for (const row of tokRows ?? []) {
              const t = String((row as { token?: string }).token ?? "").trim();
              if (t) tokens.push(t);
            }
          }
          if (tokens.length > 0) {
            const pushRes = await sendExpoPushBatch(tokens, camp.title, camp.headline, {
              route: `/offer/${camp.slug}`,
            });
            pushSent = pushRes.sent;
            pushFailed = pushRes.failed;
          }
        }
      }

      await writeAuditLog("dispatch_promo_campaign", {
        campaign_id: claimedCamp.id,
        slug: claimedCamp.slug,
        inbox_count: rows.length,
        send_push: Boolean(claimedCamp.send_push),
        push_sent: pushSent,
        push_failed: pushFailed,
      });

      void sendAdminSecurityAlertEmail({
        actionLabel: "Promo Campaign Dispatched",
        actorAdminId: callerUser.id,
        summaryLines: [
          `Campaign Slug: ${claimedCamp.slug}`,
          `Inbox Notifications Sent: ${rows.length}`,
          `Promotional Push Enabled: ${claimedCamp.send_push ? "Yes" : "No"} (sent: ${pushSent})`,
          `Redemption Cap: ${claimedCamp.max_redemptions} (${claimedCamp.trial_days} days)`,
        ],
      }).catch(() => {});

      return jsonResponse({
        campaign: claimedCamp,
        inbox_count: rows.length,
        push_sent: pushSent,
        push_failed: pushFailed,
      });
    }

    if (action === "pause" || action === "end") {
      const campaignId = String(payload.campaign_id ?? "").trim();
      if (!UUID_REGEX.test(campaignId)) return jsonResponse({ error: "Invalid campaign_id." }, 400);

      const nextStatus = action === "pause" ? "paused" : "ended";
      const { data: updated, error: updErr } = await adminDb
        .from("promo_campaigns")
        .update({ status: nextStatus })
        .eq("id", campaignId)
        .select("*")
        .maybeSingle();

      if (updErr || !updated) return jsonResponse({ error: "Failed to update campaign status." }, 500);

      await writeAuditLog(`${action}_promo_campaign`, {
        campaign_id: campaignId,
        slug: updated.slug,
        status: nextStatus,
      });

      return jsonResponse({ campaign: updated });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error("[admin-promo-campaigns] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
