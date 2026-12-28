import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { NUDGE_TEMPLATES, type NudgeTemplateId } from "../_shared/nudgeTemplates.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type BulkAction = "praise_weekly_wins" | "nudge_overdue_checkins";

interface EvaluatedAlertClient {
  client_id: string;
  flags?: Array<{ rule_key: string; category?: string }>;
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

    const action = typeof payload.action === "string" ? payload.action.trim() : "";
    if (action !== "praise_weekly_wins" && action !== "nudge_overdue_checkins") {
      return jsonResponse({ error: "Invalid bulk action." }, 400);
    }
    const bulkAction = action as BulkAction;

    const rawIds = Array.isArray(payload.client_ids) ? payload.client_ids : [];
    const clientIds = Array.from(
      new Set(
        rawIds
          .filter((id: unknown): id is string => typeof id === "string" && UUID_RE.test(id.trim()))
          .map((id: string) => id.trim())
      )
    );
    if (clientIds.length === 0 || clientIds.length > 50) {
      return jsonResponse({ error: "Select between 1 and 50 clients." }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [{ data: callerProfile, error: callerErr }, { data: hasLicence, error: licErr }] =
      await Promise.all([
        adminDb
          .from("profiles")
          .select("role, is_banned, is_super_admin")
          .eq("id", user.id)
          .maybeSingle(),
        adminDb.rpc("trainer_has_coach_automation", { p_trainer_id: user.id }),
      ]);

    if (callerErr || licErr) {
      return jsonResponse({ error: "Unable to verify account status. Please try again." }, 503);
    }
    if (callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted." }, 403);
    }
    if (callerProfile?.role !== "trainer" && callerProfile?.is_super_admin !== true) {
      return jsonResponse({ error: "Forbidden: Coach access required." }, 403);
    }
    if (!hasLicence && callerProfile?.is_super_admin !== true) {
      return jsonResponse({ error: "Coach Automation bolt-on is required for bulk actions." }, 403);
    }

    const { data: rateAllowed, error: rateLimitErr } = await adminDb.rpc("increment_rate_limit", {
      p_user_id: user.id,
      p_endpoint: "coach-bulk-nudge",
      p_limit: 10,
      p_window_seconds: 3600,
    });
    if (rateLimitErr) {
      console.error("[coach-bulk-nudge] Rate limit RPC error:", rateLimitErr.message);
      return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
    }
    if (rateAllowed === false) {
      return jsonResponse({ error: "Bulk action limit reached. Please try again shortly." }, 429);
    }
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    const oneDayAgoMs = Date.now() - 86400 * 1000;

    const [{ data: alertsRes, error: alertsErr }, { data: recentLogs, error: logsErr }] =
      await Promise.all([
        adminDb.rpc("evaluate_trainer_roster_alerts", { p_trainer_id: user.id }),
        adminDb
          .from("trainer_automation_logs")
          .select("client_id, template_id, sent_at")
          .eq("trainer_id", user.id)
          .eq("status", "sent")
          .gte("sent_at", sevenDaysAgoIso),
      ]);

    if (alertsErr || logsErr) {
      return jsonResponse({ error: "Unable to evaluate eligible clients right now." }, 503);
    }

    const alertMap = new Map<string, string[]>();
    const evaluatedClients: EvaluatedAlertClient[] = Array.isArray(alertsRes?.clients)
      ? (alertsRes.clients as EvaluatedAlertClient[])
      : [];
    for (const entry of evaluatedClients) {
      const rules = (entry.flags || []).map((f) => f.rule_key).filter(Boolean);
      alertMap.set(entry.client_id, rules);
    }

    const praisedLast7d = new Set<string>();
    const overdueNudged24h = new Set<string>();
    for (const row of recentLogs || []) {
      if (!row.client_id) continue;
      if (
        row.template_id === "praise_streak" ||
        row.template_id === "praise_pb" ||
        row.template_id === "consistency_kudos"
      ) {
        praisedLast7d.add(row.client_id);
      }
      if (
        row.template_id === "overdue_checkin" &&
        row.sent_at &&
        new Date(row.sent_at).getTime() >= oneDayAgoMs
      ) {
        overdueNudged24h.add(row.client_id);
      }
    }

    const expoHeaders: Record<string, string> = {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json",
    };
    const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
    if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

    let sentCount = 0;
    let skippedCount = 0;
    let skippedNoTokenCount = 0;
    const sentClientIds: string[] = [];

    for (const clientId of clientIds) {
      const flags = alertMap.get(clientId) || [];

      let templateId: NudgeTemplateId | null = null;
      const winRules: string[] = [];
      if (bulkAction === "praise_weekly_wins") {
        if (flags.includes("new_gym_pb")) winRules.push("new_gym_pb");
        if (flags.includes("consistency_streak")) winRules.push("consistency_streak");
        if (winRules.length === 0 || praisedLast7d.has(clientId)) {
          skippedCount += 1;
          continue;
        }
        templateId = winRules.includes("new_gym_pb") ? "praise_pb" : "praise_streak";
      } else {
        if (!flags.includes("overdue_checkin") || overdueNudged24h.has(clientId)) {
          skippedCount += 1;
          continue;
        }
        templateId = "overdue_checkin";
      }

      const { data: rateRes, error: notifLimitErr } = await adminDb.rpc(
        "check_and_increment_coach_notification_limits",
        {
          p_coach_id: user.id,
          p_client_id: clientId,
          p_notif_type: templateId,
        }
      );
      if (notifLimitErr) {
        console.error("[coach-bulk-nudge] Notification limit RPC error:", notifLimitErr.message);
        return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
      }
      if (!rateRes || rateRes.allowed === false) {
        skippedCount += 1;
        continue;
      }

      const { data: tokenRows, error: tokenErr } = await adminDb
        .from("push_tokens")
        .select("token")
        .eq("user_id", clientId)
        .eq("is_active", true);

      if (tokenErr) {
        skippedCount += 1;
        continue;
      }

      const tokens = Array.from(
        new Set(
          (tokenRows || [])
            .map((r: { token?: string }) => String(r.token || "").trim())
            .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["))
        )
      );

      if (tokens.length === 0) {
        skippedNoTokenCount += 1;
        skippedCount += 1;
        continue;
      }

      const tpl = NUDGE_TEMPLATES[templateId];
      try {
        const expoRes = await fetch(EXPO_PUSH_URL, {
          method: "POST",
          signal: AbortSignal.timeout(8000),
          headers: expoHeaders,
          body: JSON.stringify(
            tokens.map((to) => ({
              to,
              sound: "default",
              title: tpl.title,
              body: tpl.body,
              data: { route: tpl.route, action: "coach_nudge", template_id: templateId },
            }))
          ),
        });
        if (!expoRes.ok) {
          skippedCount += 1;
          continue;
        }
      } catch {
        skippedCount += 1;
        continue;
      }

      const sideEffects: Array<PromiseLike<unknown>> = [
        adminDb.from("notifications").insert({
          user_id: clientId,
          type: "coach_nudge",
          title: tpl.title,
          message: tpl.body,
          action_payload: { route: tpl.route, template_id: templateId },
          is_read: false,
        }),
        adminDb.from("trainer_automation_logs").insert({
          trainer_id: user.id,
          client_id: clientId,
          rule_key: bulkAction === "praise_weekly_wins" ? winRules[0] : "overdue_checkin",
          channel: "bulk_nudge",
          template_id: templateId,
          status: "sent",
        }),
      ];

      if (bulkAction === "praise_weekly_wins") {
        const dismissUntil = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
        for (const winRule of winRules) {
          sideEffects.push(
            adminDb.from("trainer_alert_dismissals").upsert(
              {
                trainer_id: user.id,
                client_id: clientId,
                rule_key: winRule,
                dismissed_until: dismissUntil,
              },
              { onConflict: "trainer_id,client_id,rule_key" }
            )
          );
        }
      }

      await Promise.allSettled(sideEffects);
      sentCount += 1;
      sentClientIds.push(clientId);
    }

    return jsonResponse(
      {
        sent_count: sentCount,
        skipped_count: skippedCount,
        skipped_no_token_count: skippedNoTokenCount,
        sent_client_ids: sentClientIds,
      },
      200
    );
  } catch (err) {
    console.error("[coach-bulk-nudge] Unexpected error:", err);
    return jsonResponse({ error: "Unable to dispatch bulk messages right now." }, 500);
  }
});