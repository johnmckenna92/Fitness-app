import { createClient } from "jsr:@supabase/supabase-js@^2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const NOTIFICATION_BODY = "Time to train your feed! Swipe 5 recipes to lock in tomorrow's meal plan.";
const NOTIFICATION_TITLE = "MacroStack";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";

    if (!supabaseUrl || !serviceRoleKey || !cronSecret) {
      console.error("[swipe-reminder-push] Missing required environment variables");
      return Response.json({ error: "Server configuration error" }, { status: 500 });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const providedCron = req.headers.get("x-cron-secret") ?? authHeader.replace(/^Bearer\s+/i, "").trim();
    const isValidCron = providedCron.length > 0 && (timingSafeEqual(providedCron, cronSecret) || timingSafeEqual(providedCron, serviceRoleKey));
    if (!isValidCron) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const now = new Date();
    const cutoffDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const { data: rawProfiles, error: fetchError } = await supabaseAdmin
      .from("profiles")
      .select("id, expo_push_token, account_status")
      .eq("account_status", "active")
      .eq("is_banned", false);

    if (fetchError) {
      console.error("[swipe-reminder-push] Query error:", fetchError.message);
      return Response.json({ error: "Failed to query active profiles." }, { status: 500 });
    }

    const profiles = (rawProfiles || []) as Array<{ id: string; expo_push_token: string | null; account_status: string }>;
    if (profiles.length === 0) {
      return Response.json({ success: true, eligibleCount: 0, sentCount: 0 });
    }

    const userIds = profiles.map((p) => p.id);
    const [{ data: rawPrefs }, { data: rawTokens }] = await Promise.all([
      supabaseAdmin.from("user_preferences").select("user_id, last_swipe_timestamp").in("user_id", userIds),
      supabaseAdmin.from("push_tokens").select("user_id, token").eq("is_active", true).in("user_id", userIds),
    ]);

    const prefsMap = new Map<string, string | null>();
    for (const pref of rawPrefs || []) prefsMap.set(pref.user_id, pref.last_swipe_timestamp);

    const tokenMap = new Map<string, Set<string>>();
    for (const row of rawTokens || []) {
      const t = String(row.token || "").trim();
      if (t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken[")) {
        if (!tokenMap.has(row.user_id)) tokenMap.set(row.user_id, new Set());
        tokenMap.get(row.user_id)!.add(t);
      }
    }
    for (const p of profiles) {
      const legacy = String(p.expo_push_token || "").trim();
      if (legacy.startsWith("ExponentPushToken[") || legacy.startsWith("ExpoPushToken[")) {
        if (!tokenMap.has(p.id)) tokenMap.set(p.id, new Set());
        tokenMap.get(p.id)!.add(legacy);
      }
    }

    const eligibleUsers = profiles.filter((profile) => {
      if (!tokenMap.get(profile.id)?.size) return false;
      const lastSwipeTimestamp = prefsMap.get(profile.id);
      if (!lastSwipeTimestamp) return true;
      return new Date(lastSwipeTimestamp).getTime() <= cutoffDate.getTime();
    });

    if (eligibleUsers.length === 0) {
      return Response.json({ success: true, eligibleCount: 0, sentCount: 0 });
    }

    const messages = eligibleUsers.flatMap((u) =>
      Array.from(tokenMap.get(u.id) ?? []).map((to) => ({
        to, sound: "default", title: NOTIFICATION_TITLE, body: NOTIFICATION_BODY,
        data: { route: "/(tabs)/recipes", action: "swipe_feed" },
      }))
    );

    const expoHeaders: Record<string, string> = {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json",
    };
    const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
    if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

    let sentCount = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const batch = messages.slice(i, i + 100);
      try {
        const expoRes = await fetch(EXPO_PUSH_URL, {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: expoHeaders,
          body: JSON.stringify(batch),
        });
        if (expoRes.ok) sentCount += batch.length;
        else console.error("[swipe-reminder-push] Expo push error:", expoRes.status);
      } catch (expoErr) {
        console.error("[swipe-reminder-push] Network error:", expoErr);
      }
    }

    await supabaseAdmin.from("notifications").insert(
      eligibleUsers.map((u) => ({
        user_id: u.id,
        type: "swipe_reminder",
        title: NOTIFICATION_TITLE,
        message: NOTIFICATION_BODY,
        action_payload: { route: "/(tabs)/recipes" },
        is_read: false,
      }))
    ).then(() => {}, (e) => console.warn("[swipe-reminder-push] In-app log skipped:", e));

    return Response.json({
      success: true,
      eligibleCount: eligibleUsers.length,
      sentCount,
      executedAt: now.toISOString(),
    });
  } catch (error: unknown) {
    console.error("[swipe-reminder-push] Fatal exception:", error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
});
