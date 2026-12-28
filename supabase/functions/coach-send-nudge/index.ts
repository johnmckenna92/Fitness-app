import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  formatNudgeBody,
  isNudgeTemplateId,
  NUDGE_TEMPLATES,
} from "../_shared/nudgeTemplates.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COACH_AUTOMATION_KEYS = new Set([
  "coach_automation",
  "telemetry_flags",
  "push_triggers",
  "intelligent_coach_chat",
]);

function hasCoachAutomationEntitlement(addOns: unknown): boolean {
  if (!Array.isArray(addOns)) return false;
  return addOns.some(
    (item) => typeof item === "string" && COACH_AUTOMATION_KEYS.has(item.trim().toLowerCase())
  );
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
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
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
    if (authErr || !user) return jsonResponse({ error: "Unauthorized" }, 401);

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    const clientId = typeof payload.client_id === "string" ? payload.client_id.trim() : "";
    const templateId = typeof payload.template_id === "string" ? payload.template_id.trim() : "";

    if (!UUID_RE.test(clientId)) {
      return jsonResponse({ error: "Valid client_id is required." }, 400);
    }
    if (!isNudgeTemplateId(templateId)) {
      return jsonResponse({ error: "Invalid nudge template." }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [{ data: callerProfile, error: callerErr }, { data: license }, { data: clientProfile, error: clientErr }] =
      await Promise.all([
        adminDb
          .from("profiles")
          .select("role, is_banned, is_super_admin, full_name")
          .eq("id", user.id)
          .maybeSingle(),
        adminDb
          .from("trainer_licenses")
          .select("add_ons, is_active, expires_at")
          .eq("trainer_id", user.id)
          .maybeSingle(),
        adminDb
          .from("profiles")
          .select("id, trainer_id, client_state, is_banned, trainer_data_sharing_consented_at")
          .eq("id", clientId)
          .maybeSingle(),
      ]);

    if (callerErr || clientErr) {
      return jsonResponse({ error: "Unable to verify account status. Please try again." }, 503);
    }
    if (callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted." }, 403);
    }
    if (callerProfile?.role !== "trainer" && callerProfile?.is_super_admin !== true) {
      return jsonResponse({ error: "Forbidden: Coach access required." }, 403);
    }

    const isSuperAdmin = callerProfile?.is_super_admin === true;
    const notExpired =
      !license?.expires_at || new Date(license.expires_at).getTime() > Date.now();
    const hasEntitlement =
      isSuperAdmin ||
      (license?.is_active !== false && notExpired && hasCoachAutomationEntitlement(license?.add_ons));
    if (!hasEntitlement) {
      return jsonResponse({ error: "Coach Automation bolt-on is required to send nudges." }, 403);
    }

    if (
      !clientProfile ||
      clientProfile.trainer_id !== user.id ||
      clientProfile.client_state === "deactivated" ||
      clientProfile.is_banned === true ||
      !clientProfile.trainer_data_sharing_consented_at
    ) {
      return jsonResponse({ error: "Client is not actively linked or has not consented to data sharing." }, 403);
    }

    // Fail-closed 3-tier coach notification rate limit:
    // 1) max 1 per type per client per 24h
    // 2) max 5 total per client per 24h
    // 3) max 25 total per coach per hour
    const { data: rateResult, error: rateErr } = await adminDb.rpc(
      "check_and_increment_coach_notification_limits",
      {
        p_coach_id: user.id,
        p_client_id: clientId,
        p_notif_type: templateId,
      }
    );
    if (rateErr) {
      console.error("[coach-send-nudge] Rate limit RPC error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
    }
    if (!rateResult || rateResult.allowed === false) {
      const reason =
        typeof rateResult?.reason === "string" && rateResult.reason.trim()
          ? rateResult.reason
          : "Notification limit reached for this client. Please try again later.";
      return jsonResponse({ error: reason }, 429);
    }

    const { data: activeTokenRows, error: tokenErr } = await adminDb
      .from("push_tokens")
      .select("token")
      .eq("user_id", clientId)
      .eq("is_active", true);

    if (tokenErr) {
      console.error("[coach-send-nudge] Token lookup error:", tokenErr.message);
      return jsonResponse({ error: "Unable to look up client notification tokens." }, 503);
    }

    const tokens = new Set<string>();
    for (const row of activeTokenRows || []) {
      const t = String(row.token || "").trim();
      if (t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken[")) {
        tokens.add(t);
      }
    }

    if (tokens.size === 0) {
      return jsonResponse(
        {
          error: "This client has not enabled push notifications on their device yet.",
          sent: 0,
        },
        422
      );
    }

    const template = NUDGE_TEMPLATES[templateId];
    const formattedBody = formatNudgeBody(template, callerProfile?.full_name);
    const messages = Array.from(tokens).map((to) => ({
      to,
      sound: "default",
      title: template.title,
      body: formattedBody,
      data: { route: template.route, action: "coach_nudge", template_id: templateId },
    }));

    const expoHeaders: Record<string, string> = {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json",
    };
    const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
    if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

    const expoRes = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: expoHeaders,
      body: JSON.stringify(messages),
    });

    if (!expoRes.ok) {
      console.error("[coach-send-nudge] Expo push HTTP error:", expoRes.status);
      return jsonResponse({ error: "Unable to deliver notification right now. Please try again." }, 502);
    }

    await Promise.all([
      adminDb
        .from("notifications")
        .insert({
          user_id: clientId,
          type: "coach_nudge",
          title: template.title,
          message: formattedBody,
          action_payload: { route: template.route, template_id: templateId },
          is_read: false,
        })
        .then(() => {}, (e) => console.warn("[coach-send-nudge] In-app log skipped:", e)),
      adminDb
        .from("trainer_automation_logs")
        .insert({
          trainer_id: user.id,
          client_id: clientId,
          rule_key: "manual_nudge",
          channel: "manual_nudge",
          template_id: templateId,
          status: "sent",
        })
        .then(() => {}, (e) => console.warn("[coach-send-nudge] Audit log skipped:", e)),
    ]);

    return jsonResponse(
      {
        sent: messages.length,
        message: `Sent "${template.title}" to your client's device.`,
      },
      200
    );
  } catch (err: unknown) {
    console.error("[coach-send-nudge] Unexpected error:", err);
    return jsonResponse({ error: "Unable to send notification right now. Please try again." }, 500);
  }
});
