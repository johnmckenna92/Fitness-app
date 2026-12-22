import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  escapeHtml,
  renderBrandedEmail,
  sendTransactionalEmail,
} from "../_shared/email.ts";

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
    if (authErr || !user || !user.email) {
      return jsonResponse({ error: "Unauthorised" }, 401);
    }

    const payload = await req.json().catch(() => null);
    const event = typeof payload?.event === "string" ? payload.event.trim() : "";
    if (event !== "account_deletion_scheduled") {
      return jsonResponse({ error: "Unsupported security email event." }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: profile, error: profErr } = await adminDb
      .from("profiles")
      .select("id, full_name, is_banned, account_status, deleted_at")
      .eq("id", user.id)
      .maybeSingle();

    if (profErr) {
      return jsonResponse({ error: "Unable to verify account status." }, 503);
    }
    if (!profile) {
      return jsonResponse({ error: "Account not found." }, 404);
    }
    if (profile.is_banned === true) {
      return jsonResponse({ error: "Account suspended." }, 403);
    }
    if (profile.account_status !== "pending_deletion" || !profile.deleted_at) {
      return jsonResponse({ error: "Account deletion is not currently scheduled." }, 409);
    }

    const { data: allowed, error: rateErr } = await adminDb.rpc("increment_rate_limit", {
      p_user_id: user.id,
      p_endpoint: "security_email_deletion",
      p_limit: 2,
      p_window_seconds: 86400,
    });

    if (rateErr) {
      console.error("[send-security-email] Rate limit RPC error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable." }, 503);
    }
    if (!allowed) {
      return jsonResponse({ error: "Security confirmation email already sent recently." }, 429);
    }

    const parsedDate = new Date(profile.deleted_at);
    const formattedDate = Number.isNaN(parsedDate.getTime())
      ? "30 days from now"
      : parsedDate.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });

    const firstName = String(profile.full_name || "").trim().split(/\s+/)[0];
    const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : "Hello,";

    const { html, text } = renderBrandedEmail({
      preheader: "Your MacroStack account deletion has been scheduled (30-day grace window).",
      heading: "Account deletion scheduled",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">${greeting}</p>
        <p style="margin:0 0 12px 0;">
          Your MacroStack account has been scheduled for permanent deletion on <strong>${escapeHtml(formattedDate)}</strong> (following our 30-day grace window).
        </p>
        <p style="margin:0 0 12px 0;">
          If you change your mind before then, simply sign back into MacroStack in the app or web portal and your scheduled deletion will be cancelled automatically.
        </p>
        <p style="margin:0;color:#64748b;font-size:13px;">
          If you did not request this change, please sign in immediately or contact support@macrostack.co.uk.
        </p>
      `,
      ctaLabel: "Sign In to Cancel",
      ctaUrl: "https://macrostack.co.uk/login",
      footerNote: "MacroStack Security Notice",
    });

    const result = await sendTransactionalEmail({
      to: user.email,
      from: "MacroStack <noreply@macrostack.co.uk>",
      replyTo: "support@macrostack.co.uk",
      subject: "MacroStack account deletion scheduled",
      html,
      text,
    });

    return jsonResponse({
      sent: result.ok,
      skipped: Boolean(result.skipped),
    });
  } catch (err) {
    console.error("[send-security-email] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
