import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  escapeHtml,
  renderBrandedEmail,
  sendTransactionalEmail,
  validateEmailAddress,
} from "../_shared/email.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorised" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser(token);
    if (authErr || !user) {
      return jsonResponse({ error: "Unauthorised" }, 401);
    }

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      return jsonResponse({ error: "Invalid JSON payload." }, 400);
    }

    const inviteId = typeof payload.invite_id === "string" ? payload.invite_id.trim() : "";
    const cleanRecipient = validateEmailAddress(payload.recipient_email);
    const pecrConsentConfirmed = payload.pecr_consent_confirmed === true;

    if (!UUID_RE.test(inviteId)) {
      return jsonResponse({ error: "A valid invite ID is required." }, 400);
    }
    if (!cleanRecipient) {
      return jsonResponse({ error: "Please enter a valid client email address." }, 400);
    }
    if (!pecrConsentConfirmed) {
      return jsonResponse(
        { error: "Please confirm the client has agreed to receive this invite email." },
        400
      );
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [
      { data: callerProfile, error: callerErr },
      { data: inviteRow, error: inviteErr },
      { data: contactSettings },
    ] = await Promise.all([
      adminDb
        .from("profiles")
        .select("id, full_name, role, is_banned")
        .eq("id", user.id)
        .maybeSingle(),
      adminDb
        .from("trainer_invites")
        .select("id, trainer_id, invite_code, status, used_by_id, expires_at, client_name")
        .eq("id", inviteId)
        .maybeSingle(),
      adminDb
        .from("trainer_contact_settings")
        .select("contact_email, show_email")
        .eq("trainer_id", user.id)
        .maybeSingle(),
    ]);

    if (callerErr || inviteErr) {
      return jsonResponse({ error: "Unable to verify invite details. Please try again." }, 503);
    }

    if (!callerProfile || callerProfile.is_banned === true) {
      return jsonResponse({ error: "Your account is currently suspended." }, 403);
    }
    if (callerProfile.role !== "trainer") {
      return jsonResponse({ error: "Only coaches can send client invite emails." }, 403);
    }
    if (!inviteRow || inviteRow.trainer_id !== user.id) {
      return jsonResponse({ error: "Invite code not found." }, 404);
    }
    if (inviteRow.status !== "active" || inviteRow.used_by_id) {
      return jsonResponse({ error: "This invite code is no longer active." }, 409);
    }
    const expiresMs = Date.parse(inviteRow.expires_at);
    if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
      return jsonResponse({ error: "This invite code has expired. Please create a new one." }, 409);
    }

    // Fail-closed rate limit: 20 per coach / 24h and 1 per recipient / 24h
    const { data: limitRes, error: limitErr } = await adminDb.rpc(
      "check_and_increment_invite_email_limits",
      {
        p_coach_id: user.id,
        p_recipient_email: cleanRecipient,
      }
    );

    if (limitErr) {
      console.error("[coach-send-invite-email] Rate limit RPC error:", limitErr.message);
      return jsonResponse({ error: "Email service temporarily unavailable. Please try again." }, 503);
    }
    if (!limitRes || limitRes.allowed !== true) {
      return jsonResponse(
        {
          error:
            typeof limitRes?.reason === "string"
              ? limitRes.reason
              : "Invite email limit reached. You can still copy and share the code manually.",
          code: limitRes?.code ?? "rate_limited",
        },
        429
      );
    }

    const coachName = String(callerProfile.full_name || "").trim() || "Your Coach";
    const clientFirstName = String(inviteRow.client_name || "")
      .trim()
      .split(/\s+/)[0];
    const greeting = clientFirstName ? `Hi ${escapeHtml(clientFirstName)},` : "Hello,";
    const formattedExpiry = new Date(expiresMs).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    // Public coach contact email only if explicitly opted in; never leak private auth email
    const publicReplyTo =
      contactSettings?.show_email === true
        ? validateEmailAddress(contactSettings?.contact_email) ?? "support@macrostack.co.uk"
        : "support@macrostack.co.uk";

    // GDPR Data Minimisation: strictly invite code, coach name, expiry, and setup steps (zero health/macro targets)
    const { html, text } = renderBrandedEmail({
      preheader: `${coachName} has invited you to join MacroStack.`,
      heading: "You're invited to join MacroStack",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">${greeting}</p>
        <p style="margin:0 0 16px 0;">
          <strong>${escapeHtml(coachName)}</strong> has invited you to connect with them on MacroStack.
        </p>
        <div style="margin:0 0 18px 0;padding:16px 18px;border-radius:10px;border:1px solid #d1fae5;background-color:#ecfdf5;text-align:center;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#047857;margin-bottom:6px;">
            Your Single-Use Invite Code
          </div>
          <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:22px;font-weight:800;letter-spacing:0.08em;color:#0f172a;">
            ${escapeHtml(inviteRow.invite_code)}
          </div>
        </div>
        <p style="margin:0 0 10px 0;"><strong>How to get started:</strong></p>
        <ol style="margin:0 0 14px 0;padding-left:20px;color:#334155;">
          <li style="margin-bottom:6px;">Download the MacroStack app on your phone (or open your existing account).</li>
          <li style="margin-bottom:6px;">Enter the invite code above when creating your account, or in <strong>Profile &rarr; Connect with a Coach</strong>.</li>
          <li>Review and confirm your data-sharing preferences to link with ${escapeHtml(coachName)}.</li>
        </ol>
        <p style="margin:0;font-size:13px;color:#64748b;">
          This single-use code expires on <strong>${escapeHtml(formattedExpiry)}</strong>.
        </p>
      `,
      ctaLabel: "Open Invite in MacroStack",
      ctaUrl: `https://macrostack.co.uk/auth/invite?code=${encodeURIComponent(inviteRow.invite_code)}`,
      footerNote: "Sent on behalf of your coach via MacroStack. If you weren't expecting this invite, you can ignore this email.",
    });

    const emailResult = await sendTransactionalEmail({
      to: cleanRecipient,
      from: "MacroStack <noreply@macrostack.co.uk>",
      replyTo: publicReplyTo,
      subject: `${coachName.slice(0, 60)} invited you to MacroStack`,
      html,
      text,
    });

    if (!emailResult.ok && !emailResult.skipped) {
      return jsonResponse(
        { error: "Unable to send the invite email right now. You can still copy and share the code manually." },
        502
      );
    }

    const sentAtIso = new Date().toISOString();
    await adminDb
      .from("trainer_invites")
      .update({ invited_email_sent_at: sentAtIso })
      .eq("id", inviteRow.id)
      .eq("trainer_id", user.id);

    return jsonResponse({
      success: true,
      invited_email_sent_at: sentAtIso,
      skipped: Boolean(emailResult.skipped),
    });
  } catch (err) {
    console.error("[coach-send-invite-email] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
