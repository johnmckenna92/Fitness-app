import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_SUITES = new Set(["smart_kitchen", "adaptive_performance"]);

type SuiteKey = "smart_kitchen" | "adaptive_performance";

interface AccessUpdateInput {
  client_id: string;
  suite_key: SuiteKey;
  enabled: boolean;
}

interface UnlockedClientRow {
  client_id: string;
  unlocked_suites: SuiteKey[];
}

function buildUnlockNotificationCopy(suites: SuiteKey[], coachName?: string | null): {
  title: string;
  body: string;
  route: string;
} {
  const unique = Array.from(new Set(suites)).filter((s): s is SuiteKey => VALID_SUITES.has(s));
  const actor = typeof coachName === "string" && coachName.trim() ? coachName.trim() : "Your coach";

  if (unique.length === 1) {
    const only = unique[0];
    if (only === "smart_kitchen") {
      return {
        title: "New kitchen tools unlocked",
        body: `${actor} has unlocked Label Scanner, Voice Recipe Creator, Recipe Supercharge, Cook Mode, and full Stack tools for you.`,
        route: "/(tabs)/recipes",
      };
    }
    return {
      title: "Adaptive training tools unlocked",
      body: `${actor} has unlocked automatic training-day and activity target scaling for you.`,
      route: "/daily-blueprint",
    };
  }

  return {
    title: "New tools unlocked by your coach",
    body: `${actor} has unlocked Smart Kitchen tools and Adaptive Training on your account.`,
    route: "/(tabs)/index",
  };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration error." }, 500);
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
      return jsonResponse({ error: "Unauthorized." }, 401);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerProfile, error: callerErr } = await adminDb
      .from("profiles")
      .select("role, is_banned, full_name")
      .eq("id", user.id)
      .maybeSingle();

    if (callerErr) {
      return jsonResponse({ error: "Unable to verify account status. Please try again." }, 503);
    }
    if (callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted." }, 403);
    }
    if (callerProfile?.role !== "trainer") {
      return jsonResponse({ error: "Forbidden: Coach access required." }, 403);
    }

    const { data: rateAllowed, error: rateErr } = await adminDb.rpc("increment_rate_limit", {
      p_user_id: user.id,
      p_endpoint: "coach_update_client_access",
      p_limit: 20,
      p_window_seconds: 60,
    });
    if (rateErr) {
      console.error("[coach-update-client-access] Rate limit RPC error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable. Please try again." }, 503);
    }
    if (rateAllowed === false) {
      return jsonResponse({ error: "Too many access updates. Please wait a moment and try again." }, 429);
    }

    const payload = await req.json().catch(() => null);
    const rawUpdates = payload && typeof payload === "object" ? (payload as Record<string, unknown>).updates : null;
    if (!Array.isArray(rawUpdates) || rawUpdates.length === 0 || rawUpdates.length > 500) {
      return jsonResponse({ error: "Please provide between 1 and 500 access updates." }, 400);
    }
    const updates: AccessUpdateInput[] = [];
    const seenPairs = new Set<string>();
    for (const entry of rawUpdates) {
      if (!entry || typeof entry !== "object") {
        return jsonResponse({ error: "Invalid access update item." }, 400);
      }
      const item = entry as Record<string, unknown>;
      const clientId = typeof item.client_id === "string" ? item.client_id.trim() : "";
      const suiteKey = typeof item.suite_key === "string" ? item.suite_key.trim().toLowerCase() : "";
      const enabled = item.enabled;

      if (!UUID_RE.test(clientId) || !VALID_SUITES.has(suiteKey) || typeof enabled !== "boolean") {
        return jsonResponse({ error: "Invalid client_id, suite_key, or enabled value." }, 400);
      }
      const pairKey = `${clientId}:${suiteKey}`;
      if (seenPairs.has(pairKey)) {
        return jsonResponse({ error: "Duplicate client and feature entry in batch." }, 400);
      }
      seenPairs.add(pairKey);
      updates.push({ client_id: clientId, suite_key: suiteKey as SuiteKey, enabled });
    }

    const rawDismiss = (payload as Record<string, unknown>).dismiss_rollout_suites;
    const dismissSuites: SuiteKey[] = Array.isArray(rawDismiss)
      ? rawDismiss
          .map((s) => String(s || "").trim().toLowerCase())
          .filter((s): s is SuiteKey => VALID_SUITES.has(s))
      : [];

    const { data: rpcResult, error: rpcErr } = await userClient.rpc(
      "set_trainer_client_suite_access",
      { p_updates: updates }
    );

    if (rpcErr) {
      console.error("[coach-update-client-access] RPC error:", rpcErr.message);
      const isForbidden = rpcErr.code === "42501" || /forbidden|unauthorized/i.test(rpcErr.message || "");
      return jsonResponse(
        {
          error: isForbidden
            ? "You do not have permission to update one or more selected clients or features."
            : "Could not save client access changes right now.",
        },
        isForbidden ? 403 : 400
      );
    }

    if (dismissSuites.length > 0) {
      await userClient
        .rpc("dismiss_pending_rollout_suites", { p_suites: dismissSuites })
        .then(undefined, (e) => console.warn("[coach-update-client-access] Dismiss rollout skipped:", e));
    }

    const unlockedByClient = Array.isArray(rpcResult?.unlocked_by_client)
      ? (rpcResult.unlocked_by_client as UnlockedClientRow[])
      : [];

    let notificationsSent = 0;
    let pushesSent = 0;

    if (unlockedByClient.length > 0) {
      const clientIds = unlockedByClient
        .map((r) => String(r.client_id || "").trim())
        .filter((id) => UUID_RE.test(id));

      const tenMinutesAgoIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();

      const [{ data: recentNotifs }, { data: activeTokenRows }] = await Promise.all([
        adminDb
          .from("notifications")
          .select("user_id, deep_link")
          .in("user_id", clientIds)
          .eq("type", "coach_tools_unlocked")
          .gte("created_at", tenMinutesAgoIso),
        adminDb
          .from("push_tokens")
          .select("user_id, token")
          .in("user_id", clientIds)
          .eq("is_active", true),
      ]);

      const recentSet = new Set<string>();
      for (const row of recentNotifs || []) {
        recentSet.add(`${row.user_id}:${row.deep_link || ""}`);
      }

      const tokensByClient = new Map<string, Set<string>>();
      for (const row of activeTokenRows || []) {
        const uid = String(row.user_id || "");
        const t = String(row.token || "").trim();
        if (!uid || (!t.startsWith("ExponentPushToken[") && !t.startsWith("ExpoPushToken["))) {
          continue;
        }
        const set = tokensByClient.get(uid) ?? new Set<string>();
        set.add(t);
        tokensByClient.set(uid, set);
      }

      const notifRowsToInsert: Record<string, unknown>[] = [];
      const pushMessages: Record<string, unknown>[] = [];

      for (const row of unlockedByClient) {
        const clientId = String(row.client_id || "").trim();
        const unlockedSuites = Array.isArray(row.unlocked_suites)
          ? row.unlocked_suites.filter((s): s is SuiteKey => VALID_SUITES.has(s))
          : [];
        if (!UUID_RE.test(clientId) || unlockedSuites.length === 0) continue;

        const copy = buildUnlockNotificationCopy(unlockedSuites, callerProfile?.full_name);
        if (recentSet.has(`${clientId}:${copy.route}`)) {
          continue;
        }

        notifRowsToInsert.push({
          user_id: clientId,
          type: "coach_tools_unlocked",
          title: copy.title,
          message: copy.body,
          deep_link: copy.route,
          action_payload: { route: copy.route, unlocked_tools: unlockedSuites },
          is_read: false,
        });

        const clientTokens = tokensByClient.get(clientId);
        if (clientTokens && clientTokens.size > 0) {
          for (const to of clientTokens) {
            pushMessages.push({
              to,
              sound: "default",
              title: copy.title,
              body: copy.body,
              data: { route: copy.route, action: "coach_tools_unlocked" },
            });
          }
        }
      }

      if (notifRowsToInsert.length > 0) {
        const { error: notifErr } = await adminDb.from("notifications").insert(notifRowsToInsert);
        if (notifErr) {
          console.warn("[coach-update-client-access] Notification insert skipped:", notifErr.message);
        } else {
          notificationsSent = notifRowsToInsert.length;
        }
      }

      if (pushMessages.length > 0) {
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
          body: JSON.stringify(pushMessages),
        }).catch((e) => {
          console.warn("[coach-update-client-access] Expo push skipped:", e);
          return null;
        });

        if (expoRes?.ok) {
          pushesSent = pushMessages.length;
        } else if (expoRes) {
          console.warn("[coach-update-client-access] Expo push HTTP status:", expoRes.status);
        }
      }
    }

    return jsonResponse(
      {
        updated_count: Number(rpcResult?.updated_count ?? updates.length),
        notifications_sent: notificationsSent,
        pushes_sent: pushesSent,
      },
      200
    );
  } catch (err: unknown) {
    console.error("[coach-update-client-access] Unexpected error:", err);
    return jsonResponse({ error: "Could not save client access changes right now." }, 500);
  }
});
