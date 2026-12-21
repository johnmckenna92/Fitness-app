import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
    const rawDueDate = typeof payload.due_date === "string" ? payload.due_date.trim() : "";
    const rawNote = typeof payload.note === "string" ? payload.note.trim().slice(0, 280) : "";

    if (!UUID_RE.test(clientId)) {
      return jsonResponse({ error: "Valid client_id is required." }, 400);
    }
    if (rawDueDate && !DATE_RE.test(rawDueDate)) {
      return jsonResponse({ error: "Invalid due_date format. Use YYYY-MM-DD." }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [{ data: callerProfile, error: callerErr }, { data: clientProfile, error: clientErr }] =
      await Promise.all([
        adminDb
          .from("profiles")
          .select("role, is_banned, is_super_admin, full_name")
          .eq("id", user.id)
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
    if (
      !clientProfile ||
      clientProfile.trainer_id !== user.id ||
      clientProfile.client_state === "deactivated" ||
      clientProfile.is_banned === true
    ) {
      return jsonResponse({ error: "Client is not actively linked to your roster." }, 403);
    }
    if (!clientProfile.trainer_data_sharing_consented_at) {
      return jsonResponse(
        { error: "Client has not granted data-sharing consent for progress photos." },
        403
      );
    }
    // Fail-closed 3-tier coach notification rate limit
    const { data: rateResult, error: rateErr } = await adminDb.rpc(
      "check_and_increment_coach_notification_limits",
      {
        p_coach_id: user.id,
        p_client_id: clientId,
        p_notif_type: "progress_photos",
      }
    );
    if (rateErr) {
      console.error("[coach-request-progress-photos] Rate limit RPC error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
    }
    if (!rateResult || rateResult.allowed === false) {
      const reason =
        typeof rateResult?.reason === "string" && rateResult.reason.trim()
          ? rateResult.reason
          : "Notification limit reached for this client. Please try again later.";
      return jsonResponse({ error: reason }, 429);
    }

    // Insert request row (fires trg_notify_progress_photo_request for in-app notification)
    const { data: insertedRequest, error: insertErr } = await adminDb
      .from("progress_photo_requests")
      .insert({
        trainer_id: user.id,
        client_id: clientId,
        due_date: rawDueDate || null,
        note: rawNote || null,
      })
      .select("*")
      .single();

    if (insertErr || !insertedRequest) {
      console.error("[coach-request-progress-photos] Insert error:", insertErr?.message);
      return jsonResponse({ error: "Unable to create progress photo request. Please try again." }, 500);
    }

    // Dispatch Expo push strictly to push_tokens.is_active = true
    const { data: activeTokenRows, error: tokenErr } = await adminDb
      .from("push_tokens")
      .select("token")
      .eq("user_id", clientId)
      .eq("is_active", true);

    let pushSentCount = 0;
    if (!tokenErr && Array.isArray(activeTokenRows)) {
      const tokens = new Set<string>();
      for (const row of activeTokenRows) {
        const t = String(row.token || "").trim();
        if (t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken[")) {
          tokens.add(t);
        }
      }

      if (tokens.size > 0) {
        const coachName = String(callerProfile?.full_name || "").trim() || "Your Coach";
        const body = rawDueDate
          ? `${coachName} has requested a progress photo check-in by ${rawDueDate}.`
          : `${coachName} has requested a progress photo check-in.`;

        const messages = Array.from(tokens).map((to) => ({
          to,
          sound: "default",
          title: "Progress Photo Check-In Requested",
          body,
          data: {
            route: "/progress-photos",
            action: "progress_photo_request",
            request_id: insertedRequest.id,
          },
        }));

        const expoHeaders: Record<string, string> = {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
        };
        const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
        if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

        try {
          const expoRes = await fetch(EXPO_PUSH_URL, {
            method: "POST",
            signal: AbortSignal.timeout(8000),
            headers: expoHeaders,
            body: JSON.stringify(messages),
          });
          if (expoRes.ok) {
            pushSentCount = messages.length;
          } else {
            console.warn("[coach-request-progress-photos] Expo push HTTP status:", expoRes.status);
          }
        } catch (pushErr) {
          console.warn("[coach-request-progress-photos] Expo push timeout/error:", pushErr);
        }
      }
    }

    return jsonResponse(
      {
        request: insertedRequest,
        push_sent: pushSentCount,
      },
      200
    );
  } catch (err: unknown) {
    console.error("[coach-request-progress-photos] Unexpected error:", err);
    return jsonResponse({ error: "Unable to send progress photo request right now." }, 500);
  }
});
