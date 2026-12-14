import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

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

function normalizeDisplayTier(
  subscriptionTier: string | null | undefined,
  trialTier: string | null | undefined,
  trialEndsAt: string | null | undefined
): "free" | "pro" | "athlete" {
  const nowMs = Date.now();
  if (trialTier && trialEndsAt && new Date(trialEndsAt).getTime() > nowMs) {
    const t = String(trialTier).toLowerCase();
    if (t === "athlete") return "athlete";
    if (t === "pro") return "pro";
  }
  const raw = String(subscriptionTier || "free").toLowerCase();
  if (raw === "athlete") return "athlete";
  if (raw === "pro") return "pro";
  return "free";
}

function getMondayOfWeek(dateInput?: string): string {
  const base = dateInput ? new Date(`${dateInput}T00:00:00Z`) : new Date();
  const day = base.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  base.setUTCDate(base.getUTCDate() + diff);
  return base.toISOString().slice(0, 10);
}

function addDaysUtc(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function sendExpoPushMessages(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>
) {
  const validTokens = tokens
    .map((t) => t.trim())
    .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["));
  if (validTokens.length === 0) return { ok: true, sent: 0, status: 200, tickets: [] };

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (expoAccessToken) headers["Authorization"] = `Bearer ${expoAccessToken}`;

  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers,
    body: JSON.stringify(validTokens.map((to) => ({ to, sound: "default", title, body, data }))),
  });
  const ticketJson = await res.json().catch(() => ({}));
  return { ok: res.ok, sent: res.ok ? validTokens.length : 0, status: res.status, tickets: ticketJson };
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
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: "Missing Supabase service configuration." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return jsonResponse({ error: "Missing Authorization header." }, 401);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerData, error: callerErr } = await admin.auth.getUser(token);
    const callerId = callerData?.user?.id;
    if (callerErr || !callerId) return jsonResponse({ error: "Invalid or expired token." }, 401);

    if (Deno.env.get("REQUIRE_ADMIN_MFA") === "true") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for operational triggers." },
          403
        );
      }
    }

    const { data: callerProfile } = await admin
      .from("profiles")
      .select("is_super_admin")
      .eq("id", callerId)
      .maybeSingle();

    if (callerProfile?.is_super_admin !== true) {
      return jsonResponse({ error: "Forbidden: Super-admin access required." }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, any>;
    const action = String(body?.action || "");
    const payload: Record<string, any> =
      body?.payload && typeof body.payload === "object" ? body.payload : body;

    const writeAuditLog = async (auditAction: string, targetUserId: string | null, details: Record<string, unknown>) => {
      await admin.from("admin_audit_logs").insert({
        admin_id: callerId,
        action: auditAction,
        target_user_id: targetUserId,
        details,
      });
    };

    if (action === "lookup_users") {
      const query = String(payload.query ?? "").trim().toLowerCase();
      const limit = Math.min(25, Math.max(1, Number(payload.limit ?? 12)));

      const emailMap = new Map<string, string | null>();
      let page = 1;
      while (true) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error || !data?.users?.length) break;
        for (const u of data.users) emailMap.set(u.id, u.email ?? null);
        if (data.users.length < 1000) break;
        page += 1;
      }

      const [profilesRes, tokensRes] = await Promise.all([
        admin.from("profiles").select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at").order("updated_at", { ascending: false, nullsFirst: false }),
        admin.from("push_tokens").select("user_id"),
      ]);
      if (profilesRes.error) return jsonResponse({ error: "Failed to lookup users." }, 500);

      const tokenCountMap = new Map<string, number>();
      for (const row of tokensRes.data ?? []) {
        const uid = String((row as { user_id: string }).user_id);
        tokenCountMap.set(uid, (tokenCountMap.get(uid) ?? 0) + 1);
      }

      const results = (profilesRes.data ?? [])
        .map((p) => ({
          id: p.id,
          email: emailMap.get(p.id) ?? null,
          full_name: p.full_name ?? null,
          role: p.role ?? "client",
          subscription_tier: (() => {
            const t = String(p.subscription_tier || "free").toLowerCase();
            return t === "standard" ? "free" : t;
          })(),
          effective_tier: normalizeDisplayTier(p.subscription_tier, p.trial_tier, p.trial_ends_at),
          trial_tier: p.trial_tier ?? null,
          trial_ends_at: p.trial_ends_at ?? null,
          push_token_count: tokenCountMap.get(p.id) ?? 0,
        }))
        .filter((u) => !query || u.id.toLowerCase().includes(query) || (u.email ?? "").toLowerCase().includes(query) || (u.full_name ?? "").toLowerCase().includes(query))
        .slice(0, limit);

      return jsonResponse({ users: results });
    }

    const targetUserId = String(payload?.target_user_id || "").trim();
    if (!targetUserId) return jsonResponse({ error: "target_user_id is required." }, 400);

    if (action === "get_user_ops_info") {
      const [profileRes, authRes, tokensRes] = await Promise.all([
        admin.from("profiles").select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at").eq("id", targetUserId).maybeSingle(),
        admin.auth.admin.getUserById(targetUserId),
        admin.from("push_tokens").select("token").eq("user_id", targetUserId),
      ]);
      if (profileRes.error || !profileRes.data) return jsonResponse({ error: "Target user profile not found." }, 404);
      const p = profileRes.data;
      return jsonResponse({
        user: {
          id: p.id, email: authRes.data?.user?.email ?? null, full_name: p.full_name ?? null,
          role: p.role ?? "client",
          subscription_tier: (() => {
            const t = String(p.subscription_tier || "free").toLowerCase();
            return t === "standard" ? "free" : t;
          })(),
          effective_tier: normalizeDisplayTier(p.subscription_tier, p.trial_tier, p.trial_ends_at),
          trial_tier: p.trial_tier ?? null, trial_ends_at: p.trial_ends_at ?? null,
          push_token_count: (tokensRes.data ?? []).length,
        },
      });
    }
    if (action === "generate_weekly_report") {
      const weekStart = getMondayOfWeek(
        typeof payload?.week_start_date === "string" ? payload.week_start_date : undefined
      );
      const weekEnd = addDaysUtc(weekStart, 6);
      const sendPush = Boolean(payload?.send_push ?? true);

      const [{ data: targetProfile }, { data: logs }, { data: weights }] = await Promise.all([
        admin.from("profiles").select("target_calories, macro_variance").eq("id", targetUserId).maybeSingle(),
        admin
          .from("daily_logs")
          .select("calories, protein, carbs, fats, logged_at")
          .eq("user_id", targetUserId)
          .gte("logged_at", `${weekStart}T00:00:00Z`)
          .lte("logged_at", `${weekEnd}T23:59:59Z`),
        admin
          .from("weight_logs")
          .select("weight_kg, logged_at")
          .eq("user_id", targetUserId)
          .gte("logged_at", `${weekStart}T00:00:00Z`)
          .lte("logged_at", `${weekEnd}T23:59:59Z`)
          .order("logged_at", { ascending: true }),
      ]);

      const dayBuckets = new Map<string, { calories: number; protein: number; carbs: number; fats: number; weight_kg: number | null }>();
      for (let i = 0; i < 7; i++) {
        dayBuckets.set(addDaysUtc(weekStart, i), { calories: 0, protein: 0, carbs: 0, fats: 0, weight_kg: null });
      }
      for (const l of logs || []) {
        const cur = dayBuckets.get(String(l.logged_at).slice(0, 10));
        if (cur) {
          cur.calories += Number(l.calories) || 0;
          cur.protein += Number(l.protein) || 0;
          cur.carbs += Number(l.carbs) || 0;
          cur.fats += Number(l.fats) || 0;
        }
      }
      for (const w of weights || []) {
        const cur = dayBuckets.get(String(w.logged_at).slice(0, 10));
        if (cur) cur.weight_kg = Number(w.weight_kg);
      }

      const dailySeries = Array.from(dayBuckets.entries()).map(([date, v]) => ({
        date, calories: Math.round(v.calories), protein: Math.round(v.protein),
        carbs: Math.round(v.carbs), fats: Math.round(v.fats), weight_kg: v.weight_kg,
      }));
      const loggedDays = dailySeries.filter((d) => d.calories > 0);
      const daysLogged = loggedDays.length;
      const avgCalories = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / daysLogged) : 0;
      const avgProtein = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / daysLogged) : 0;
      const targetCal = Number(targetProfile?.target_calories) || 2000;
      const variance = (Number(targetProfile?.macro_variance) || 20) / 100;
      const onTargetDays = loggedDays.filter((d) => Math.abs(d.calories - targetCal) / targetCal <= variance).length;
      const adherencePct = daysLogged > 0 ? Math.round((onTargetDays / daysLogged) * 100) : 0;

      const weightStartKg = weights && weights.length > 0 ? Number(weights[0].weight_kg) : null;
      const weightEndKg = weights && weights.length > 0 ? Number(weights[weights.length - 1].weight_kg) : null;
      const weightDeltaKg = weightStartKg !== null && weightEndKg !== null ? Math.round((weightEndKg - weightStartKg) * 100) / 100 : null;

      const { data: reportRow, error: upsertErr } = await admin
        .from("weekly_reports")
        .upsert({
          user_id: targetUserId, week_start_date: weekStart, avg_calories: avgCalories,
          avg_protein: avgProtein, avg_steps: 0, weight_start_kg: weightStartKg,
          weight_end_kg: weightEndKg, weight_delta_kg: weightDeltaKg, days_logged: daysLogged,
          adherence_pct: adherencePct, daily_series: dailySeries, updated_at: new Date().toISOString(),
        }, { onConflict: "user_id,week_start_date" })
        .select().single();

      if (upsertErr) return jsonResponse({ error: "Failed to save weekly report." }, 400);

      let pushResult: unknown = null;
      if (sendPush) {
        const { data: tokenRows } = await admin.from("push_tokens").select("token").eq("user_id", targetUserId);
        const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
        if (tokens.length > 0) {
          pushResult = await sendExpoPushMessages(tokens, "MacroStack", "Your weekly review is ready", {
            route: "/weekly-report", week_start_date: weekStart,
          });
        }
        await admin.from("notifications").insert({
          user_id: targetUserId, type: "weekly_report", title: "Weekly Review Ready",
          message: "Your weekly review is ready",
          action_payload: { route: "/weekly-report", week_start_date: weekStart }, is_read: false,
        });
      }

      await writeAuditLog("generate_weekly_report", targetUserId, { week_start_date: weekStart, send_push: sendPush });
      return jsonResponse({ success: true, target_user_id: targetUserId, week_start_date: weekStart, send_push: sendPush, report: reportRow, push: pushResult });
    }
    if (action === "send_test_push") {
      const title = typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim() : "MacroStack";
      const message = typeof payload?.body === "string" && payload.body.trim() ? payload.body.trim() : "Test notification from MacroStack Ops";
      const route = typeof payload?.route === "string" && payload.route.trim() ? payload.route.trim() : "/weekly-report";

      const { data: tokenRows, error: tokErr } = await admin.from("push_tokens").select("token, platform").eq("user_id", targetUserId);
      if (tokErr) return jsonResponse({ error: "Failed to fetch push tokens." }, 400);

      const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
      const expoResponse = await sendExpoPushMessages(tokens, title, message, { route });
      await writeAuditLog("send_test_push", targetUserId, { route, token_count: tokens.length, expo_status: expoResponse.status });
      return jsonResponse({ success: expoResponse.ok, token_count: tokens.length, tokenCount: tokens.length, expo_response: expoResponse.tickets, expoResponse });
    }

    if (action === "set_user_tier") {
      const requestedTier = String(payload?.tier || "").toLowerCase();
      if (!["free", "standard", "pro", "athlete"].includes(requestedTier)) {
        return jsonResponse({ error: "tier must be one of: free, pro, athlete." }, 400);
      }
      const dbTier = requestedTier === "standard" ? "free" : requestedTier;
      const displayTier = dbTier;

      const { data: updated, error: tierErr } = await admin
        .from("profiles")
        .update({
          subscription_tier: dbTier,
          subscription_status: dbTier === "free" ? "inactive" : "active",
          is_pro: dbTier !== "free",
          trial_tier: null,
          trial_ends_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetUserId)
        .select("id, subscription_tier, subscription_status, is_pro")
        .single();

      if (tierErr) return jsonResponse({ error: "Failed to update user tier." }, 400);
      await writeAuditLog("set_user_tier", targetUserId, { requested_tier: requestedTier, subscription_tier: dbTier });
      return jsonResponse({ success: true, target_user_id: targetUserId, subscription_tier: dbTier, effective_tier: displayTier, profile: updated });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error("[admin-ops-trigger] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error." }, 500);
  }
});
