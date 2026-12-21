import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_SITES = new Set([
  "neck",
  "shoulders",
  "chest",
  "waist",
  "hips",
  "left_arm",
  "right_arm",
  "left_thigh",
  "right_thigh",
  "left_calf",
  "right_calf",
]);
const ALLOWED_CADENCES = new Set(["one_off", "weekly", "fortnightly", "monthly"]);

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
    const rawSites = Array.isArray(payload.sites) ? payload.sites : [];
    const sites = Array.from(
      new Set(
        rawSites
          .map((s: unknown) => (typeof s === "string" ? s.trim() : ""))
          .filter((s: string) => ALLOWED_SITES.has(s))
      )
    );
    const cadence = typeof payload.cadence === "string" ? payload.cadence.trim() : "one_off";
    const rawDueDate = typeof payload.due_date === "string" ? payload.due_date.trim() : "";
    const rawNote = typeof payload.note === "string" ? payload.note.trim().slice(0, 280) : "";

    if (!UUID_RE.test(clientId)) {
      return jsonResponse({ error: "Valid client_id is required." }, 400);
    }
    if (sites.length === 0 || sites.length > 11) {
      return jsonResponse({ error: "Select at least one body measurement zone." }, 400);
    }
    if (!ALLOWED_CADENCES.has(cadence)) {
      return jsonResponse({ error: "Invalid check-in cadence." }, 400);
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
        { error: "Client has not granted data-sharing consent for body measurements." },
        403
      );
    }

    const { data: rateResult, error: rateErr } = await adminDb.rpc(
      "check_and_increment_coach_notification_limits",
      {
        p_coach_id: user.id,
        p_client_id: clientId,
        p_notif_type: "body_measurements",
      }
    );
    if (rateErr) {
      console.error("[coach-request-body-measurements] Rate limit RPC error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
    }
    if (!rateResult || rateResult.allowed === false) {
      const reason =
        typeof rateResult?.reason === "string" && rateResult.reason.trim()
          ? rateResult.reason
          : "Notification limit reached for this client. Please try again later.";
      return jsonResponse({ error: reason }, 429);
    }

    const { data: insertedRequest, error: insertErr } = await adminDb
      .from("coach_measurement_requests")
      .insert({
        trainer_id: user.id,
        client_id: clientId,
        sites,
        cadence,
        due_date: rawDueDate || null,
        note: rawNote || null,
      })
      .select("*")
      .single();

    if (insertErr || !insertedRequest) {
      console.error("[coach-request-body-measurements] Insert error:", insertErr?.message);
      return jsonResponse({ error: "Unable to create measurement request. Please try again." }, 500);
    }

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
        const zoneLabel = sites.length === 1 ? "1 zone" : `${sites.length} zones`;
        const body = rawDueDate
          ? `${coachName} requested a body measurement check-in (${zoneLabel}) by ${rawDueDate}.`
          : `${coachName} requested a body measurement check-in (${zoneLabel}).`;

        const messages = Array.from(tokens).map((to) => ({
          to,
          sound: "default",
          title: "Body Measurement Check-In Requested",
          body,
          data: {
            route: "/body-measurements",
            action: "body_measurement_request",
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
            console.warn("[coach-request-body-measurements] Expo push HTTP status:", expoRes.status);
          }
        } catch (pushErr) {
          console.warn("[coach-request-body-measurements] Expo push timeout/error:", pushErr);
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
    console.error("[coach-request-body-measurements] Unexpected error:", err);
    return jsonResponse({ error: "Unable to send body measurement request right now." }, 500);
  }
});
